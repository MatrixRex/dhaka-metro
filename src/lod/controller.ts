// Shared runtime LOD & HLOD controller for discrete and chunked scene objects.
// Evaluates camera-to-bounds distance (or logical screen size), applies quality scaling,
// enforces timer-based transitions (zero stuck double-renders), and drives a shared debug view.
import * as T from 'three'
import { clearLodFade, setLodFade } from './dither.ts'
import {
  createFadeState,
  fadeDitherPair,
  getActiveProfile,
  getFadeDuration,
  logicalProjScale,
  onQualityChange,
  pickDistanceLod,
  pickScreenPxLod,
  pickThresholdsLod,
  resolveClassRule,
  screenPx,
  stepFade,
} from './policy.ts'
import type { LodClass, LodFadeState, LodLevel, LodQualityProfile } from './types.ts'

export type LodBounds = T.Box3 | T.Box3[] | T.Sphere

export interface LodItemSpec {
  id: string
  lodClass: LodClass
  /** Level objects ordered LOD0, LOD1, (optional) LOD2. */
  levels: T.Object3D[]
  bounds: LodBounds
  /** Measurement mode: 'distance' (camera to bounds, default) or 'screen' (projected px). */
  mode?: 'distance' | 'screen'
  /** Required for 'screen' mode: bounding sphere radius (metres). */
  radius?: number
  /** Pixel switch thresholds for 'screen' mode (LOD0->LOD1, LOD1->LOD2). */
  pxThresholds?: number[]
  /** Optional explicit distance thresholds overriding the size class defaults. */
  switchDistances?: number[]
  /** Optional explicit cull distance (null = never cull). */
  cullDistance?: number | null
  /**
   * Timer-based cross-fade (default false = snap with hysteresis). The two levels are dithered
   * against each other with the trees' screen-door noise (./dither.ts): their materials need
   * withLodDither(), else both simply show for the fade's length.
   */
  fade?: boolean
  /** Optional triangle counts per level for diagnostics. */
  triangles?: number[]
  /** Optional dynamic minimum LOD level (e.g. skip LOD0 on Low/iGPU for very heavy assets). */
  minLod?: () => number
  /** Whether to manage castShadow automatically using class/quality shadowMaxLod. */
  manageShadows?: boolean
}

export interface HlodGroupSpec {
  id: string
  /** Single merged far-distance proxy mesh (HLOD using LOD2-level silhouette only). */
  far: T.Object3D
  /** Mid-distance chunk groups (hand over from `far`). */
  mid: T.Object3D[]
  /** Bounds covering the full HLOD region. */
  bounds: LodBounds
  /** Distance below which `far` splits into `mid` (metres, scaled by quality). */
  switchFar: number
  /** Distance below which `mid` hands over to individual close objects (metres, scaled by quality). */
  switchMid?: number
  /** Individual close-range object groups shown under `switchMid` (no HLOD). */
  near?: T.Object3D[]
  /** Hysteresis fraction (defaults to `large` class hysteresis). */
  hysteresis?: number
}

interface InternalItem {
  spec: LodItemSpec
  level: number
  fade: LodFadeState
  distance: number
  origMaterials: Map<T.Mesh, T.Material | T.Material[]>
  origShadows: Map<T.Mesh, boolean>
  /** A dithered cross-fade was applied last update (so the end of it puts the materials back). */
  dithering: boolean
}

interface InternalHlod {
  spec: HlodGroupSpec
  tier: number // 0 = near, 1 = mid, 2 = far
  distance: number
}

export interface LodControllerStats {
  items: number
  hlodGroups: number
  culled: number
  fading: number
  byLevel: [number, number, number]
  triangles: number
}

const DEBUG_COLORS = ['#33c25b', '#f2c230', '#e5483d']
const _eye = new T.Vector3()
const _pt = new T.Vector3()

function distanceToBounds(bounds: LodBounds, point: T.Vector3): number {
  if (Array.isArray(bounds)) {
    let best = Infinity
    for (const b of bounds) {
      const d = b.distanceToPoint(point)
      if (d < best) best = d
    }
    return best
  }
  if (bounds instanceof T.Sphere) {
    return Math.max(0, bounds.center.distanceTo(point) - bounds.radius)
  }
  return bounds.distanceToPoint(point)
}

function centerOfBounds(bounds: LodBounds, out: T.Vector3): T.Vector3 {
  if (Array.isArray(bounds)) {
    out.set(0, 0, 0)
    if (!bounds.length) return out
    const tmp = new T.Vector3()
    for (const b of bounds) {
      b.getCenter(tmp)
      out.add(tmp)
    }
    return out.divideScalar(bounds.length)
  }
  if (bounds instanceof T.Sphere) return out.copy(bounds.center)
  return bounds.getCenter(out)
}

export class LodController {
  private items = new Map<string, InternalItem>()
  private hlods = new Map<string, InternalHlod>()
  private debugOn = false
  private debugMats: T.MeshLambertMaterial[] = []
  private unsubQuality: () => void
  private snapNext = true

  /** Force a specific LOD level across all managed items (null = automatic). */
  forceLod: LodLevel | null = null
  /** Optional quality override (e.g. for Studio preview). Null uses global active quality. */
  qualityOverride: LodQualityProfile | null = null

  constructor() {
    this.unsubQuality = onQualityChange(() => {
      this.snapNext = true
    })
  }

  private profile(): LodQualityProfile {
    return this.qualityOverride ?? getActiveProfile()
  }

  register(spec: LodItemSpec): () => void {
    const origMaterials = new Map<T.Mesh, T.Material | T.Material[]>()
    const origShadows = new Map<T.Mesh, boolean>()
    spec.levels.forEach((root, L) => {
      root.traverse((obj) => {
        const mesh = obj as T.Mesh
        if (mesh.isMesh) {
          origMaterials.set(mesh, mesh.material)
          origShadows.set(mesh, mesh.castShadow)
          if (this.debugOn) {
            mesh.material = this.getDebugMat(L)
          }
        }
      })
    })

    const item: InternalItem = {
      spec,
      level: -2,
      fade: createFadeState(-2),
      distance: Infinity,
      origMaterials,
      origShadows,
      dithering: false,
    }
    this.items.set(spec.id, item)
    return () => this.unregister(spec.id)
  }

  unregister(id: string): void {
    const item = this.items.get(id)
    if (!item) return
    this.clearFade(item)
    if (this.debugOn) {
      for (const [mesh, mat] of item.origMaterials) mesh.material = mat
    }
    this.items.delete(id)
  }

  registerHlod(spec: HlodGroupSpec): () => void {
    const hlod: InternalHlod = {
      spec,
      tier: -1,
      distance: Infinity,
    }
    this.hlods.set(spec.id, hlod)
    return () => {
      this.hlods.delete(spec.id)
    }
  }

  /**
   * Updates every registered item and HLOD group.
   * Returns `true` while any timer-based transition is still running so a parked
   * renderer knows to keep redrawing until it settles to a single draw.
   */
  update(camera: T.Camera, origin?: T.Vector3, dt = 0, logicalHeightPx = 720): boolean {
    camera.updateMatrixWorld()
    _eye.setFromMatrixPosition(camera.matrixWorld)
    if (origin) _eye.add(origin)

    const prof = this.profile()
    const snap = this.snapNext
    this.snapNext = false
    const fadeDur = getFadeDuration()
    const fovRad =
      camera instanceof T.PerspectiveCamera ? T.MathUtils.degToRad(camera.fov) : Math.PI / 3
    const pScale = logicalProjScale(fovRad, logicalHeightPx)
    let animating = false

    for (const item of this.items.values()) {
      const { spec } = item
      const levelCount = spec.levels.length
      if (levelCount === 0) continue

      const dist = distanceToBounds(spec.bounds, _eye)
      item.distance = dist

      const rule = resolveClassRule(spec.lodClass, prof)
      let target: number
      if (this.forceLod !== null) {
        target = Math.min(this.forceLod, levelCount - 1)
      } else if (spec.mode === 'screen' && spec.pxThresholds && spec.radius !== undefined) {
        const centerDist = _eye.distanceTo(centerOfBounds(spec.bounds, _pt))
        const px = screenPx(spec.radius, centerDist, pScale, false)
        const dec = pickScreenPxLod(
          px,
          item.fade.to,
          spec.pxThresholds,
          rule.hysteresis,
          prof,
          rule.minLod,
          levelCount,
        )
        const cull = spec.cullDistance === undefined ? rule.cull : spec.cullDistance !== null ? spec.cullDistance * prof.cullScale : null
        target = cull !== null && dist > cull * (item.fade.to === -1 ? 1 - rule.hysteresis / 2 : 1 + rule.hysteresis / 2) ? -1 : dec
      } else if (spec.switchDistances) {
        const scaledSwitch = spec.switchDistances.map((d) => d * prof.distanceScale)
        const cull =
          spec.cullDistance === undefined
            ? rule.cull
            : spec.cullDistance === null
              ? null
              : spec.cullDistance * prof.cullScale
        target = pickThresholdsLod(
          dist,
          item.fade.to,
          scaledSwitch,
          rule.hysteresis,
          levelCount,
          rule.minLod,
          cull,
        ).level
      } else {
        target = pickDistanceLod(dist, item.fade.to, spec.lodClass, levelCount, prof).level
      }
      if (target >= 0 && spec.minLod && this.forceLod === null) {
        const floor = spec.minLod()
        if (target < floor) target = Math.min(floor, levelCount - 1)
      }

      const isActive = stepFade(
        item.fade,
        target,
        dt,
        spec.fade ? fadeDur : 0,
        snap || this.forceLod !== null,
      )
      if (isActive) animating = true

      const visibleA = item.fade.to
      const visibleB = item.fade.active ? item.fade.from : -1
      spec.levels.forEach((obj, i) => {
        const vis = i === visibleA || i === visibleB
        obj.visible = vis
        if (vis && spec.manageShadows) {
          const allowShadow = i <= rule.shadowMaxLod
          obj.traverse((child) => {
            const m = child as T.Mesh
            if (m.isMesh) {
              const orig = item.origShadows.get(m) ?? false
              m.castShadow = allowShadow && orig
            }
          })
        }
      })
      // The dither: from-level at +t, to-level at -t (or alone, fading to or from culled).
      if (spec.fade && !this.debugOn && (item.fade.active || item.dithering)) {
        const pair = fadeDitherPair(item.fade)
        spec.levels.forEach((obj, i) => {
          const value = !item.fade.active ? 0 : i === pair.primary ? pair.primaryFade : i === pair.secondary ? pair.secondaryFade : 0
          obj.traverse((child) => {
            if ((child as T.Mesh).isMesh) setLodFade(child as T.Mesh, value)
          })
        })
        item.dithering = item.fade.active
      }
      item.level = item.fade.to
    }

    // Update HLOD groups: far merged proxy -> mid chunks -> near individual items
    for (const hlod of this.hlods.values()) {
      const { spec } = hlod
      const dist = distanceToBounds(spec.bounds, _eye)
      hlod.distance = dist

      const switches =
        spec.switchMid !== undefined
          ? [spec.switchMid * prof.distanceScale, spec.switchFar * prof.distanceScale]
          : [spec.switchFar * prof.distanceScale]
      const levelCount = spec.switchMid !== undefined ? 3 : 2
      const h = spec.hysteresis ?? 0.1
      const decision =
        this.forceLod !== null
          ? Math.min(this.forceLod, levelCount - 1)
          : pickThresholdsLod(dist, hlod.tier, switches, h, levelCount).level

      if (decision !== hlod.tier) {
        hlod.tier = decision
        if (levelCount === 3) {
          const showNear = decision === 0
          const showMid = decision === 1
          const showFar = decision === 2
          spec.far.visible = showFar
          for (const m of spec.mid) m.visible = showMid
          if (spec.near) for (const n of spec.near) n.visible = showNear
        } else {
          spec.far.visible = decision === 1
          for (const m of spec.mid) m.visible = decision === 0
        }
      }
    }

    return animating
  }

  snapAll(): void {
    this.snapNext = true
  }

  /** Puts back an item's own materials and frees its fade copies. */
  private clearFade(item: InternalItem) {
    if (!item.spec.fade) return
    for (const root of item.spec.levels)
      root.traverse((child) => {
        if ((child as T.Mesh).isMesh) clearLodFade(child as T.Mesh)
      })
    item.dithering = false
  }

  private getDebugMat(level: number): T.MeshLambertMaterial {
    if (!this.debugMats.length) {
      this.debugMats = DEBUG_COLORS.map((color) => new T.MeshLambertMaterial({ color }))
    }
    return this.debugMats[Math.min(level, this.debugMats.length - 1)]
  }

  setDebug(on: boolean): void {
    if (on === this.debugOn) return
    this.debugOn = on
    for (const item of this.items.values()) {
      if (on) this.clearFade(item)
      item.spec.levels.forEach((root, L) => {
        root.traverse((obj) => {
          const mesh = obj as T.Mesh
          if (!mesh.isMesh) return
          if (on) mesh.material = this.getDebugMat(L)
          else {
            const orig = item.origMaterials.get(mesh)
            if (orig) mesh.material = orig
          }
        })
      })
    }
  }

  get debug(): boolean {
    return this.debugOn
  }

  stats(): LodControllerStats {
    const byLevel: [number, number, number] = [0, 0, 0]
    let culled = 0
    let fading = 0
    let triangles = 0
    for (const item of this.items.values()) {
      if (item.fade.active) fading++
      if (item.level < 0) culled++
      else if (item.level <= 2) {
        byLevel[item.level]++
        triangles += item.spec.triangles?.[item.level] ?? 0
      }
    }
    return {
      items: this.items.size,
      hlodGroups: this.hlods.size,
      culled,
      fading,
      byLevel,
      triangles,
    }
  }

  dispose(): void {
    for (const item of this.items.values()) this.clearFade(item)
    this.unsubQuality()
    this.setDebug(false)
    for (const m of this.debugMats) m.dispose()
    this.debugMats = []
    this.items.clear()
    this.hlods.clear()
  }
}
