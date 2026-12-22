// Game integration for the modular viaduct kit (src/viaductgen/*).
// Streams inter-station segments incrementally with a generator (no main-thread hitches),
// disposes far segments, updates LineLod relative to each segment's local origin, keeps
// world-space weathering locked across floating-origin rebases, and skips station interiors
// so src/stationgen owns them without overlaps or gaps.
import * as T from 'three'
import { assetUrl } from '../assets'
import { patch } from '../nightlight'
import { lineToWorld, type RoadSections } from '../roads/section'
import { line6 } from '../route'
import { spotless } from '../spotless'
import { crossover } from './crossover'
import { girders } from './girder'
import { LineLod, VCtx, buildChunks, chunkBounds, type Detail } from './lod'
import { createViaductMaterials } from './materials'
import { crossoverWires, mast, mastPoints, wires } from './ohe'
import { routePath } from './path'
import { support } from './piers'
import { planLine6, type Line6ViaductPlan, type ViaductSegmentPlan } from './plan'
import { viaductSections } from '../viaduct.sections.data'
import { loadViaductTextures } from './textures'
import { trackway } from './track'
import { LOD_CONFIG, getActiveProfile, scaleStreamWindow } from '../lod/index.ts'

export type ViaductMode = 'new' | 'old'

const GROUPS = ['girder', 'piers', 'track', 'ohe'] as const
const CHUNK_METRES = 120
const streamWin = () => scaleStreamWindow(LOD_CONFIG.overrides.viaduct.stream, getActiveProfile(), 120)

/** Reads `?viaduct=new|old` from the page URL. */
export function getViaductMode(fallback: ViaductMode = 'new'): ViaductMode {
  if (typeof location === 'undefined') return fallback
  const param = new URLSearchParams(location.search).get('viaduct')?.toLowerCase()
  if (param === 'new' || param === 'old') return param
  return fallback
}

type BuiltSegment = {
  plan: ViaductSegmentPlan
  group: T.Group
  origin: T.Vector3
  lod: LineLod
  triangles: number
}

export type GameViaduct = {
  mode: ViaductMode
  plan: Line6ViaductPlan
  root: T.Group
  setOrigin: (origin: { x: number; z: number }) => void
  /** Stream segments around chainage `at` within frame `budgetMs` (0 = build all pending synchronously). */
  update: (at: number, far: number, budgetMs: number) => void
  /** Update chunk LODs for the active camera and floating origin. */
  updateLod: (camera: T.Camera, origin: T.Vector3) => void
  /** Number of segments still needing to be built around `at`. */
  pending: (at: number) => number
  stats: () => { segments: number; chunks: number; warnings: number }
  setDebug: (on: boolean) => void
  lodCounts: () => { near: number; mid: number; far: number }
  dispose: () => void
}

export async function createGameViaduct(
  parent: T.Object3D,
  sections?: RoadSections,
  preplanned?: Line6ViaductPlan,
): Promise<GameViaduct> {
  const plan = preplanned ?? planLine6(sections, viaductSections)
  const textures = await loadViaductTextures(
    (layer, map) => assetUrl(`./materials/viaduct/${layer}-${map}.webp`),
    512,
  )
  const materials = createViaductMaterials(textures)
  // Match station/road lighting and disable spot-light loops so WebGL 2 stays under sampler limits.
  patch(materials.surface, { station: true })
  spotless(materials.surface, true)

  const root = new T.Group()
  root.name = 'ViaductNew'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  parent.add(root)

  const built = new Map<number, BuiltSegment>()
  const _offset = new T.Vector3()
  let job: { seg: ViaductSegmentPlan; work: Generator<void, BuiltSegment> } | undefined

  let debugOn = false
  const near = (seg: ViaductSegmentPlan, at: number, slack = 0) => {
    const [behind, ahead] = streamWin()
    return seg.end >= at - behind - slack && seg.start <= at + ahead + slack
  }

  function disposeSegment(seg: BuiltSegment) {
    root.remove(seg.group)
    seg.lod.dispose()
    built.delete(seg.plan.id)
  }

  function* buildSegment(seg: ViaductSegmentPlan): Generator<void, BuiltSegment> {
    const startWorld = lineToWorld(seg.start, 0)
    const origin = new T.Vector3(startWorld.x, 0, startWorld.z)
    const path = routePath(line6, seg.start, () => 0, 0, 0)
    const drawnPieces = seg.pieces.filter((p) => p.spec.type !== 'station')
    const bounds = chunkBounds(drawnPieces, CHUNK_METRES)
    const levels: Detail[] = [0, 1, 2]
    const masts = mastPoints(path, seg.pieces)
    const n = seg.pieces.length

    const ctxs: VCtx[] = []
    for (const lod of levels) {
      const ctx = new VCtx(lod, bounds.slice(1, -1))
      for (const p of seg.pieces) {
        if (p.spec.type === 'station') continue
        ctx.anchor = (p.s0 + p.s1) / 2
        girders(ctx, path, p)
        if (p.spec.type === 'crossover') crossover(ctx, path, p, p.i === 0, p.i === n - 1)
        else trackway(ctx, path, p, p.i === 0, p.i === n - 1)
        yield
        for (const m of masts) {
          if (m.piece === p) {
            ctx.anchor = m.s
            mast(ctx, path, m)
          }
        }
        for (const sup of p.supports) {
          if (sup.kind === 'none' || !sup.bearings.length) continue
          const road = sections?.roadSectionAt(seg.start + sup.s) ?? null
          ctx.anchor = sup.s
          support(ctx, path, sup, road, sup.choice)
        }
        yield
      }
      if (lod < 2) {
        ctx.shadow = false
        wires(ctx, path, seg.pieces, masts)
        crossoverWires(ctx, path, seg.pieces, masts)
        ctx.shadow = true
        yield
      }
      ctxs.push(ctx)
    }

    const chunks = buildChunks(ctxs, bounds, materials, GROUPS)
    const group = new T.Group()
    group.name = `viaduct-${seg.id}`
    group.position.copy(origin)
    group.matrixAutoUpdate = false
    group.updateMatrix()
    for (const c of chunks) group.add(c.group)

    const lod = new LineLod(chunks, levels.length)
    if (debugOn) lod.setDebug(true)
    const triangles = chunks.reduce((sum, c) => sum + c.triangles[0], 0)
    return { plan: seg, group, origin, lod, triangles }
  }

  function nextMissing(at: number): ViaductSegmentPlan | undefined {
    let best: ViaductSegmentPlan | undefined
    let bestGap = Infinity
    for (const seg of plan.segments) {
      if (built.has(seg.id) || !near(seg, at, 0)) continue
      const gap = Math.max(0, seg.start - at, at - seg.end)
      if (gap < bestGap) {
        bestGap = gap
        best = seg
      }
    }
    return best
  }

  function pending(at: number) {
    let n = 0
    for (const seg of plan.segments) if (!built.has(seg.id) && near(seg, at, 0)) n++
    return n
  }

  function update(at: number, far: number, budgetMs: number) {
    const keep = streamWin()[2]
    for (const seg of [...built.values()]) {
      if (!near(seg.plan, at, keep)) disposeSegment(seg)
    }
    if (job && !near(job.seg, at, keep)) job = undefined

    const started = performance.now()
    do {
      if (!job) {
        const seg = nextMissing(at)
        if (!seg) break
        job = { seg, work: buildSegment(seg) }
      }
      const res = job.work.next()
      if (res.done) {
        const seg = res.value
        root.add(seg.group)
        built.set(seg.plan.id, seg)
        job = undefined
      }
      if (budgetMs <= 0 && !job) break
    } while (budgetMs <= 0 || performance.now() - started < budgetMs)

    for (const seg of built.values()) {
      const gap = Math.max(0, seg.plan.start - at, at - seg.plan.end)
      seg.group.visible = gap < far + 150
    }
  }

  function updateLod(camera: T.Camera, origin: T.Vector3) {
    for (const seg of built.values()) {
      if (!seg.group.visible) continue
      // Convert render-space camera position into segment-local space.
      _offset.copy(origin).sub(seg.origin)
      seg.lod.update(camera, _offset)
    }
  }

  return {
    mode: 'new',
    plan,
    root,
    setOrigin(origin) {
      materials.setOrigin(origin)
    },
    update,
    updateLod,
    pending,
    stats() {
      let chunks = 0
      for (const seg of built.values()) chunks += seg.lod.chunks.length
      return { segments: built.size, chunks, warnings: plan.warnings.length }
    },
    setDebug(on: boolean) {
      if (on === debugOn) return
      debugOn = on
      for (const seg of built.values()) seg.lod.setDebug(on)
    },
    lodCounts() {
      let n = 0,
        m = 0,
        f = 0
      for (const seg of built.values()) {
        if (!seg.group.visible) continue
        for (const c of seg.lod.chunks) {
          if (c.level === 0) n++
          else if (c.level === 1) m++
          else if (c.level === 2) f++
        }
      }
      return { near: n, mid: m, far: f }
    },
    dispose() {
      for (const seg of [...built.values()]) disposeSegment(seg)
      job = undefined
      materials.dispose()
      textures.dispose()
      root.removeFromParent()
    },
  }
}
