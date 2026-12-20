import '@fontsource/noto-sans-bengali/bengali-700.css'
import * as T from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { FolderApi } from 'tweakpane'
import {
  buildStation,
  createSignAtlas,
  createStationMaterials,
  dimsFor,
  stationSpec,
  type BuiltStation,
  type SignAtlas,
} from '../../../src/stationgen/index'
import {
  buildLine,
  carriageways,
  composedPath,
  createViaductMaterials,
  crossoverTrainPath,
  DIM,
  layoutLine,
  LINE_GROUPS,
  loadViaductTextures,
  LOD_NAMES,
  pointAt,
  routePath,
  straightPath,
  type BuiltLine,
  type Detail,
  type LineGroup,
  type Path,
  type PieceSpec,
  type Placed,
  type RoadSection,
} from '../../../src/viaductgen/index'
import type { CrossoverKind, PointState, SwitchId } from '../../../src/viaductgen/types'
import { line6 } from '../../../src/route'
import { stations } from '../../../src/sim'
import { createTrain } from '../../../src/train'
import { createSaloon } from '../../../src/saloon'
import { night } from '../../../src/nightlight'
import { buildConfigFolder } from '../../../src/editor/panel'
import { getConfig } from '../../../src/editor/store'
import type { CameraPreset, MountedAdapter, StudioAdapter, StudioStage } from './types'

type StationStart = 'side' | 'island' | 'none'
type PathKind = 'designed' | 'straight' | 'route'
type ExtraGroup = LineGroup | 'station' | 'road' | 'train'

const TOGGLE_LABELS: Record<ExtraGroup, string> = {
  girder: 'Girders, parapets, bearings',
  piers: 'Piers, heads, portal frames',
  track: 'Rails, plinths, troughs',
  ohe: 'Masts and wires',
  station: 'Station (no ground)',
  road: 'Road outline (kerbs, median)',
  train: 'Train (six cars)',
}

const SWITCH_LABELS: Record<SwitchId, string> = {
  t0s: 'Track 0, near',
  t0e: 'Track 0, far',
  t1s: 'Track 1, near',
  t1e: 'Track 1, far',
}

function makeSteelMaterial(): { material: T.MeshStandardMaterial; textures: T.Texture[] } {
  const loader = new T.TextureLoader()
  const textures = [0, 1, 2].map((i) => loader.load(`/materials/steel-${i}.webp`))
  const [map, normalMap, roughnessMap] = textures
  for (const t of textures) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.repeat.setScalar(1 / 2.45)
    t.anisotropy = 4
  }
  map.colorSpace = T.SRGBColorSpace
  const material = new T.MeshStandardMaterial({
    map,
    normalMap,
    roughnessMap,
    roughness: 0.8,
    metalness: 0.57,
    normalScale: new T.Vector2(0.38, 0.38),
  })
  material.color.setScalar(2.33)
  material.userData.metric = true
  return { material, textures }
}

interface RawPose {
  eye: T.Vector3
  at: T.Vector3
  fov?: number
}

function toPreset(label: string, pose: RawPose): CameraPreset {
  return {
    label,
    eye: [pose.eye.x, pose.eye.y, pose.eye.z],
    target: [pose.at.x, pose.at.y, pose.at.z],
    fov: pose.fov ?? 55,
  }
}

export const adapter: StudioAdapter = {
  id: 'viaduct',
  label: 'Viaduct Kit',
  group: 'World & Infra',
  summary: 'Modular spans, crossover & LineLod debug',
  cameraMode: 'orbit',
  hideGround: false,

  async mount(stage: StudioStage, panel: FolderApi): Promise<MountedAdapter> {
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready
      try {
        await document.fonts.load('700 48px "Noto Sans Bengali"')
      } catch {
        // Continue with available fonts.
      }
    }

    // Save stage state to restore cleanly on dispose.
    const prevEnv = stage.scene.environment
    const prevEnvIntensity = stage.scene.environmentIntensity
    const prevGroundY = stage.ground.position.y
    const prevMaxDist = stage.controls.maxDistance
    const prevShadowRange = Math.abs(stage.sun.shadow.camera.right) || 80
    const prevSunTarget = stage.sun.target.position.clone()
    const prevStationBox0 = night.uStationBox.value[0].clone()
    const prevStationBox1 = night.uStationBox.value[1].clone()

    const pmrem = new T.PMREMGenerator(stage.renderer)
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04)
    stage.scene.environment = envTarget.texture

    stage.setGroundY(DIM.ground - 0.03)
    stage.controls.maxDistance = 1500
    stage.setShadowRange(140)

    // Load generated viaduct textures via root-relative URLs.
    const viaductTextures = await loadViaductTextures((layer, map) => `/materials/viaduct/${layer}-${map}.webp`)
    const lineMaterials = createViaductMaterials(viaductTextures)
    const stationMaterials = createStationMaterials()

    // Train
    const { material: steelMat, textures: steelTextures } = makeSteelMaterial()
    const trainGlass = new T.MeshStandardMaterial({
      color: 0x223036,
      roughness: 0.08,
      metalness: 0.6,
      transparent: true,
      opacity: 0.55,
    })
    const train = createTrain(steelMat, trainGlass, createSaloon())
    stage.adapterRoot.add(train.group)

    // Road guide lines (kerbs and median edges)
    const roadGuideMat = new T.LineBasicMaterial({ color: 0xfff2a0, fog: false })
    const roadGuide = new T.LineSegments(new T.BufferGeometry(), roadGuideMat)
    roadGuide.name = 'viaduct-road-guide'
    roadGuide.frustumCulled = false
    stage.adapterRoot.add(roadGuide)

    const stationHolder = new T.Group()
    stationHolder.name = 'viaduct-station-holder'
    stage.adapterRoot.add(stationHolder)

    // Adapter state
    const state = {
      module: 'line',
      station: 'side' as StationStart,
      path: 'designed' as PathKind,
      show: Object.fromEntries([...LINE_GROUPS, 'station', 'road', 'train'].map((g) => [g, true])) as Record<ExtraGroup, boolean>,
      road: { width: 17, offset: 0, median: 6, medianOffset: 0, vary: false },
      points: { t0s: 'straight', t0e: 'straight', t1s: 'straight', t1e: 'straight' } as Record<SwitchId, PointState>,
      run: false,
      lodForce: 'auto' as 'auto' | '0' | '1' | '2',
      lodDebug: false,
    }

    const diag = {
      routeNote: '',
      supports: '',
      warnings: '',
      textures: '',
    }

    const crossoverSpec = (kind: CrossoverKind = 'scissors'): PieceSpec => ({
      type: 'crossover',
      kind,
      points: { ...state.points },
    })

    function composedSpecs(st: StationStart): PieceSpec[] {
      const out: PieceSpec[] = []
      if (st !== 'none') out.push({ type: 'station', kind: st, length: dimsFor(st).length })
      if (st === 'island') out.push({ type: 'portal', spans: 2, legs: 2 }, { type: 'split', dir: 'merge' })
      out.push(crossoverSpec('scissors'))
      out.push(
        { type: 'common', spans: 3, pier: 'street' },
        { type: 'transition', dir: 'deepen' },
        { type: 'bridge', spans: [80] },
        { type: 'transition', dir: 'shallow' },
        { type: 'common', spans: 3, pier: 'plain' },
        { type: 'split', dir: 'split' },
        { type: 'portal', spans: 2, legs: 2 },
        { type: 'portal', spans: 1, legs: 3 },
        { type: 'portal', spans: 2, legs: 3, stacked: true },
        { type: 'split', dir: 'merge' },
        { type: 'common', spans: 3, pier: 'street' },
      )
      return out
    }

    const MODULES: Record<string, { label: string; specs: () => PieceSpec[] }> = {
      line: { label: 'Composed line (all types)', specs: () => composedSpecs(state.station) },
      'common-street': { label: 'Common span ×3, street piers', specs: () => [{ type: 'common', spans: 3, pier: 'street' }] },
      'common-plain': { label: 'Common span ×3, plain piers', specs: () => [{ type: 'common', spans: 3, pier: 'plain', oheSide: -1 }] },
      'common-portal-ohe': { label: 'Common span ×3, portal masts', specs: () => [{ type: 'common', spans: 3, pier: 'street', ohe: 'portal' }] },
      'transition-deepen': { label: 'Transition span (deepening)', specs: () => [{ type: 'transition', dir: 'deepen' }] },
      bridge: { label: 'Bridge-like span (80 m)', specs: () => [{ type: 'bridge', spans: [80] }] },
      'bridge-unit': {
        label: 'Bridge unit: transition + 80 m + transition',
        specs: () => [{ type: 'transition', dir: 'deepen' }, { type: 'bridge', spans: [80] }, { type: 'transition', dir: 'shallow' }],
      },
      split: { label: 'Split: double deck → single girders', specs: () => [{ type: 'split', dir: 'split' }] },
      merge: { label: 'Merge: single girders → double deck', specs: () => [{ type: 'split', dir: 'merge' }] },
      'portal-2': { label: 'Portal frames, 2 legs', specs: () => [{ type: 'portal', spans: 2, legs: 2 }] },
      'portal-3': { label: 'Portal frames, 3 legs', specs: () => [{ type: 'portal', spans: 2, legs: 3 }] },
      'portal-stacked': { label: 'Portal frames, stacked', specs: () => [{ type: 'portal', spans: 2, legs: 3, stacked: true }] },
      'station-side': {
        label: 'Side station + common spans',
        specs: () => [{ type: 'station', kind: 'side', length: dimsFor('side').length }, { type: 'common', spans: 2 }],
      },
      'station-island': {
        label: 'Island station + portal + merge',
        specs: () => [
          { type: 'station', kind: 'island', length: dimsFor('island').length },
          { type: 'portal', spans: 2, legs: 2 },
          { type: 'split', dir: 'merge' },
          { type: 'common', spans: 1 },
        ],
      },
      'crossover-scissors': { label: 'Crossover, scissors (Tejgaon)', specs: () => [crossoverSpec('scissors')] },
      'crossover-right': { label: 'Crossover, single right-hand', specs: () => [crossoverSpec('right')] },
      'crossover-left': { label: 'Crossover, single left-hand', specs: () => [crossoverSpec('left')] },
    }

    let line: BuiltLine | null = null
    let pieces: Placed[] = []
    let path: Path = straightPath()
    let builtStation: BuiltStation | null = null
    let atlas: SignAtlas | null = null
    let trainRoute: (ReturnType<typeof crossoverTrainPath> & { s0: number; s1: number }) | null = null
    let trainFront = 0
    let lastElapsed = 0
    let buildMs = 0
    let disposed = false
    let roadRafId: number | null = null
    const presets: CameraPreset[] = []

    const roadInput = (): RoadSection | ((s: number) => RoadSection) => {
      const r = state.road
      const base: RoadSection = { width: r.width, offset: r.offset, median: r.median, medianOffset: r.medianOffset }
      if (!r.vary) return base
      return (s: number) => ({ ...base, width: Math.max(0, r.width * (1 + 0.45 * Math.sin((s / 420) * Math.PI * 2))) })
    }
    const roadAtS = (s: number) => {
      const r = roadInput()
      return typeof r === 'function' ? r(s) : r
    }

    function stationNames(kind: 'island' | 'side') {
      const target = state.path === 'route' ? 'Karwan Bazar' : kind === 'island' ? 'Agargaon' : 'Kazipara'
      const i = Math.max(0, stations.findIndex((s) => s.en === target))
      const s = stations[i]
      const n = stations[0]
      const z = stations[stations.length - 1]
      return { en: s.en, bn: s.bn, north: { en: n.en, bn: n.bn }, south: { en: z.en, bn: z.bn } }
    }

    function makePath(sp: PieceSpec[]): Path {
      if (state.path === 'straight' || state.module !== 'line') return straightPath()
      if (state.path === 'route') {
        const kb = stations.find((s) => s.en === 'Karwan Bazar')!
        const st = sp[0]?.type === 'station' ? sp[0].length : 0
        return routePath(line6, kb.at - 60 - st / 2)
      }
      const placed = layoutLine(sp)
      const td = placed.find((p) => p.spec.type === 'transition')
      const a = td ? td.s0 : 200
      const unit = placed.filter((p) => p.spec.type === 'transition' || p.spec.type === 'bridge')
      const b = unit.length ? unit[unit.length - 1].s1 : a + 170
      return composedPath([{ length: a }, { length: b - a, radius: 320 }, { length: 3000 }])
    }

    function trackPoint(s: number) {
      let k: 0 | 1 = 0
      const r = trainRoute
      if (r) {
        if (s >= r.s0 && s <= r.s0 + r.length) {
          const f = r.at(s - r.s0)
          return { x: f.x, z: f.z }
        }
        if (s > r.s0 + r.length) {
          s -= r.length - (r.s1 - r.s0)
          k = r.exit
        }
      }
      const p = pieces.find((q) => s >= q.s0 && s <= q.s1) ?? (s < 0 ? pieces[0] : pieces[pieces.length - 1])
      const tVal = p.T(Math.min(Math.max(s, p.s0), p.s1))
      const q = pointAt(path, s, k ? tVal : -tVal, 0)
      return { x: q.x, z: q.z }
    }

    function drawRoadGuide() {
      const pos: number[] = []
      const a = pieces[0].s0 - 60
      const b = pieces[pieces.length - 1].s1 + 60
      const edges = (s: number) => carriageways(roadAtS(s)).flat()
      let prev: number[] | null = null
      let prevS = a
      for (let s = a; s <= b + 1e-6; s += 2) {
        const e = edges(s)
        if (prev && prev.length === e.length) {
          for (let i = 0; i < e.length; i++) {
            const p0 = pointAt(path, prevS, prev[i], 0)
            const p1 = pointAt(path, s, e[i], 0)
            pos.push(p0.x, DIM.ground + 0.04, p0.z, p1.x, DIM.ground + 0.04, p1.z)
          }
        }
        prev = e
        prevS = s
      }
      roadGuide.geometry.dispose()
      roadGuide.geometry = new T.BufferGeometry()
      roadGuide.geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    }

    function W(s: number, u: number, h: number): T.Vector3 {
      const q = pointAt(path, s, u, h)
      return new T.Vector3(q.x, q.y, q.z)
    }

    function find(type: string, k = 0) {
      return pieces.filter((p) => p.spec.type === type)[k]
    }

    function buildPresets(): CameraPreset[] {
      const G = DIM.ground + 1.65
      const aerialPose = (): RawPose => {
        const L = pieces[pieces.length - 1].s1
        const s0 = pieces[0].s0
        const mid = (s0 + L) / 2
        const r = Math.min(260, Math.max(70, (L - s0) * 0.4))
        return { eye: W(mid - r * 0.35, -r * 0.8, r * 0.4), at: W(mid, 0, -6), fov: 50 }
      }
      const fallback = aerialPose()

      const viewDefs: { label: string; pose: () => RawPose | null }[] = [
        { label: 'Aerial', pose: aerialPose },
        {
          label: 'Common, aerial (water photo)',
          pose: () => {
            const p = find('common', state.module === 'line' ? 1 : 0)
            if (!p) return null
            return { eye: W(p.s0 - 55, 40, 27), at: W(p.s0 + 85, -6, -6), fov: 42 }
          },
        },
        {
          label: 'Street piers (street photo)',
          pose: () => {
            const p = find('common')
            if (!p) return null
            const s = p.s0 + (p.prevStation ? 12 : -18)
            return { eye: W(s, 7.5, DIM.ground + 6.5), at: W(s + 70, -1.5, -5.5), fov: 48 }
          },
        },
        {
          label: 'Heavy pier (roundabout photo)',
          pose: () => {
            const p = find('bridge')
            if (!p) return null
            return { eye: W(p.s0 + 12, 15, DIM.ground + 4.5), at: W(p.s0 - 3, 0, -8), fov: 66 }
          },
        },
        {
          label: 'Trackway, portal masts (trackside photo)',
          pose: () => {
            const p = find('transition') ?? find('bridge') ?? pieces[0]
            return { eye: W(p.s0 - 6, -8, 13), at: W(p.s0 + 32, 0.5, 0), fov: 40 }
          },
        },
        {
          label: 'Transition haunch (river photo)',
          pose: () => {
            const p = find('transition', 1) ?? find('transition')
            if (!p || p.spec.type !== 'transition') return null
            const side = p.spec.dir === 'deepen' ? 1 : -1
            const m = (p.s0 + p.s1) / 2
            return { eye: W(m + side * 6, side * 50, 24), at: W(m + side * 6, 0, -5), fov: 50 }
          },
        },
        {
          label: 'Portal frames from the road (portal photo)',
          pose: () => {
            const p = find('portal', state.module === 'line' ? 1 : 0) ?? find('portal')
            if (!p) return null
            return { eye: W(p.s0 - 20, 3.2, G), at: W(p.s0 + 40, -0.5, -4.5), fov: 72 }
          },
        },
        {
          label: 'Station end join',
          pose: () => {
            const st = pieces.find((p) => p.spec.type === 'station')
            if (!st) return null
            return { eye: W(st.s1 + 32, -22, 12), at: W(st.s1 - 2, 0, -1), fov: 50 }
          },
        },
        {
          label: 'On the deck, along the track',
          pose: () => {
            const p = find('common') ?? pieces[pieces.length - 1]
            const s = p.s0 + 8
            return { eye: W(s, -(p.T(s) + 1.6), 1.8), at: W(s + 40, -p.T(s) + 0.5, 1.2), fov: 60 }
          },
        },
        {
          label: 'Crossover from the platform (Tejgaon photo)',
          pose: () => {
            const c = find('crossover')
            if (!c) return null
            const st = pieces.find((p) => p.spec.type === 'station' && p.s1 <= c.s0 + 1)
            const s = st ? st.s1 - 5 : c.s0 - 20
            const u = st && st.spec.type === 'station' && st.spec.kind === 'island' ? 1.2 : DIM.track + 0.85
            return { eye: W(s, u, 2.9), at: W(c.s0 + 62, -0.6, -0.2), fov: 40 }
          },
        },
        {
          label: 'Crossover from above',
          pose: () => {
            const c = find('crossover')
            if (!c) return null
            const m = (c.s0 + c.s1) / 2
            return { eye: W(m - 38, -24, 34), at: W(m, 0, 0), fov: 50 }
          },
        },
        {
          label: 'Bridge-like unit, side elevation',
          pose: () => {
            const a = find('transition')
            const b = find('transition', 1) ?? find('bridge')
            if (!a || !b) return null
            const m = (a.s0 + b.s1) / 2
            return { eye: W(m, 170, G + 4), at: W(m, 0, -5), fov: 50 }
          },
        },
      ]

      return viewDefs.map((v) => toPreset(v.label, v.pose() ?? fallback))
    }

    function applyShow() {
      if (!line) return
      for (const name of LINE_GROUPS) line.setGroupVisible(name, state.show[name] !== false)
      stationHolder.visible = state.show.station
      roadGuide.visible = state.show.road
      train.group.visible = state.show.train
    }

    function syncNight() {
      const s = stage.getDayState()
      stage.scene.environmentIntensity = 0.1 + 0.2 * s.level
      stationMaterials.setNight(s.lamps)
    }

    let currentShadowHalf = 140
    function aimSun() {
      const s = stage.getDayState()
      stage.sun.target.position.copy(stage.controls.target)
      stage.sun.target.position.y = -6
      stage.sun.position.copy(stage.sun.target.position).addScaledVector(s.light, 320)
      const half = stage.camera.position.distanceTo(stage.controls.target) < 15 ? 60 : 140
      if (half !== currentShadowHalf) {
        currentShadowHalf = half
        stage.setShadowRange(half)
      }
    }

    function getForcedLod(): Detail | null {
      return state.lodForce === 'auto' ? null : (Number(state.lodForce) as Detail)
    }

    function applyLodState() {
      if (!line) return
      line.lod.settings.force = getForcedLod()
      line.lod.setDebug(state.lodDebug)
      line.lod.update(stage.camera)
    }

    function supportSummary(): string {
      if (!line) return ''
      const counts: Record<string, number> = {}
      for (const sp of line.supports) {
        const p = sp.plan
        const k =
          p.type === 'portal'
            ? `${p.heavy ? 'heavy ' : ''}portal ${p.legs.length}-leg`
            : p.type === 'pier' && Math.abs(p.x) > 0.01
              ? 'pier (off-centre)'
              : p.type
        counts[k] = (counts[k] ?? 0) + 1
      }
      return Object.entries(counts)
        .map(([k, v]) => `${v}× ${k}`)
        .join(', ')
    }

    let diagFolder: FolderApi | null = null

    function updateDiagnostics() {
      if (!line) return
      const r = trainRoute
      diag.routeNote = r
        ? `track 0: ${r.route.id === 'right' ? '→ track 1' : r.route.id === 'main0' ? 'straight' : r.route.id}` + (r.conflict ? ` (${r.conflict})` : '')
        : 'no crossover'
      diag.supports = supportSummary() || 'none'
      diag.warnings = line.warnings.length ? line.warnings.join(' | ') : 'none'
      const t = lineMaterials.textures
      diag.textures = t.missing.length ? `placeholders: ${t.missing.join(', ')}` : `generated ${t.size}px`
      diagFolder?.refresh()
    }

    function placeTrain(keepFront = false) {
      if (!line) return
      const st = line.stations[0]
      const L = pieces[pieces.length - 1].s1
      const cx = line.crossovers[0]
      trainRoute = cx ? { ...crossoverTrainPath(path, cx.piece, 0, 1), s0: cx.piece.s0, s1: cx.piece.s1 } : null
      if (!keepFront) {
        const br = pieces.find((p) => p.spec.type === 'bridge')
        trainFront = state.module.startsWith('crossover') && cx ? cx.piece.s0 + 75 : br ? br.s1 + 40 : st ? st.s + 60 : Math.min(L, 125)
      }
      train.place(trackPoint, trainFront, { x: 0, z: 0 })
    }

    function rebuild(keepTrainFront = false) {
      const t0 = performance.now()
      if (line) {
        stage.adapterRoot.remove(line.group)
        line.dispose()
        line = null
      }
      if (builtStation) {
        stationHolder.remove(builtStation.group)
        builtStation.dispose()
        builtStation = null
      }

      const specs = MODULES[state.module].specs()
      path = makePath(specs)
      const lodCfg = getConfig('lodClasses').overrides.viaduct
      line = buildLine(specs, path, lineMaterials, {
        road: roadInput(),
        lod: {
          near: lodCfg.near,
          far: lodCfg.far,
          hysteresis: lodCfg.hysteresis,
          force: getForcedLod(),
          chunk: 90,
        },
      })
      line.lod.setDebug(state.lodDebug)
      pieces = line.pieces
      stage.adapterRoot.add(line.group)

      for (const slot of line.stations) {
        const kind = slot.piece.spec.type === 'station' ? slot.piece.spec.kind : 'side'
        const nm = stationNames(kind)
        if (atlas) atlas.texture.dispose()
        atlas = createSignAtlas(nm)
        stationMaterials.setAtlas(atlas.texture)
        const spec = stationSpec(kind, nm)
        spec.columns = slot.fit.columns
        for (const e of spec.entrances) e.x = e.side < 0 ? slot.fit.entranceX.left : slot.fit.entranceX.right
        builtStation = buildStation(spec, stationMaterials, atlas, { approach: false, ground: false })
        builtStation.group.position.set(0, 0, 0)
        stationHolder.add(builtStation.group)
        stationHolder.position.copy(slot.position)
        stationHolder.rotation.y = slot.heading
        stationHolder.updateMatrixWorld(true)
        night.uStationBox.value[0].copy(stationHolder.matrixWorld).invert()
      }
      if (!line.stations.length) night.uStationBox.value[0].makeTranslation(1e6, 0, 0)
      night.uStationBox.value[1].makeTranslation(1e6, 0, 0)

      placeTrain(keepTrainFront)
      drawRoadGuide()
      applyShow()
      applyLodState()

      const nextPresets = buildPresets()
      presets.length = 0
      presets.push(...nextPresets)

      buildMs = performance.now() - t0
      updateDiagnostics()
      syncNight()
    }

    const rebuildBusy = (label: string, keepTrainFront = false) =>
      void stage.runBusy(label, () => {
        if (!disposed) rebuild(keepTrainFront)
      })

    function scheduleRoadRebuild() {
      if (roadRafId !== null) window.clearTimeout(roadRafId)
      roadRafId = window.setTimeout(() => {
        roadRafId = null
        if (!disposed) rebuildBusy('Rebuilding viaduct road…', state.run)
      }, 140)
    }

    // ------------------------------------------------------------ Tweakpane controls
    const moduleOptions: Record<string, string> = {}
    for (const [k, m] of Object.entries(MODULES)) {
      moduleOptions[m.label] = k
    }

    panel
      .addBinding(state, 'module', { label: 'Module', options: moduleOptions })
      .on('change', () => rebuildBusy('Rebuilding viaduct…'))
    panel
      .addBinding(state, 'station', {
        label: 'Station at start',
        options: { Side: 'side', Island: 'island', None: 'none' },
      })
      .on('change', () => rebuildBusy('Rebuilding station join…'))
    panel
      .addBinding(state, 'path', {
        label: 'Path',
        options: { 'Straight + curve': 'designed', Straight: 'straight', Survey: 'route' },
      })
      .on('change', () => rebuildBusy('Rebuilding viaduct path…'))

    // Road cross-section
    const roadFolder = panel.addFolder({ title: 'Road', expanded: false })
    roadFolder.addBinding(state.road, 'width', { label: 'Width (m)', min: 0, max: 40, step: 0.5 }).on('change', scheduleRoadRebuild)
    roadFolder.addBinding(state.road, 'offset', { label: 'Centre offset (m)', min: -12, max: 12, step: 0.5 }).on('change', scheduleRoadRebuild)
    roadFolder.addBinding(state.road, 'median', { label: 'Median (m)', min: 0, max: 14, step: 0.5 }).on('change', scheduleRoadRebuild)
    roadFolder.addBinding(state.road, 'medianOffset', { label: 'Median offset (m)', min: -8, max: 8, step: 0.5 }).on('change', scheduleRoadRebuild)
    roadFolder.addBinding(state.road, 'vary', { label: 'Width swings ±45%' }).on('change', scheduleRoadRebuild)

    // Crossover points & animated train
    const cxFolder = panel.addFolder({ title: 'Crossover', expanded: false })
    const switchBindings: { refresh: () => void }[] = []
    for (const id of Object.keys(SWITCH_LABELS) as SwitchId[]) {
      const b = cxFolder.addBinding(state.points, id, {
        label: SWITCH_LABELS[id],
        options: { Straight: 'straight', Diverging: 'diverging' },
      })
      b.on('change', () => rebuildBusy('Rebuilding crossover…', state.run))
      switchBindings.push(b)
    }
    const setPointPreset = (preset: 'straight' | 'right' | 'left' | 'all') => {
      const d = (on: boolean): PointState => (on ? 'diverging' : 'straight')
      state.points.t0s = d(preset === 'right' || preset === 'all')
      state.points.t1e = d(preset === 'right' || preset === 'all')
      state.points.t1s = d(preset === 'left' || preset === 'all')
      state.points.t0e = d(preset === 'left' || preset === 'all')
      for (const b of switchBindings) b.refresh()
      rebuildBusy('Rebuilding crossover…', state.run)
    }
    cxFolder.addButton({ title: 'All straight' }).on('click', () => setPointPreset('straight'))
    cxFolder.addButton({ title: 'Cross right (0→1)' }).on('click', () => setPointPreset('right'))
    cxFolder.addButton({ title: 'Cross left (1→0)' }).on('click', () => setPointPreset('left'))
    cxFolder.addButton({ title: 'All diverging' }).on('click', () => setPointPreset('all'))
    cxFolder.addBinding(state, 'run', { label: 'Run the train through' }).on('change', (ev) => {
      if (ev.value && trainRoute) trainFront = trainRoute.s0 - 10
    })

    // Layer visibility toggles
    const layersFolder = panel.addFolder({ title: 'Layers', expanded: true })
    for (const g of [...LINE_GROUPS, 'station', 'road', 'train'] as ExtraGroup[]) {
      layersFolder.addBinding(state.show, g, { label: TOGGLE_LABELS[g] }).on('change', () => applyShow())
    }

    // Live editable unified LOD config (persists to src/lod/classes.json) + debug controls
    const lodFolder = buildConfigFolder(panel, 'lodClasses', { expanded: false })
    const lodDebugFolder = panel.addFolder({ title: 'LOD Debug', expanded: true })
    lodDebugFolder
      .addBinding(state, 'lodForce', {
        label: 'Force LOD',
        options: { Auto: 'auto', Near: '0', Mid: '1', Far: '2' },
      })
      .on('change', () => applyLodState())
    lodDebugFolder
      .addBinding(state, 'lodDebug', {
        label: 'Colour chunks by level',
      })
      .on('change', () => applyLodState())

    // Diagnostics summary
    diagFolder = panel.addFolder({ title: 'Diagnostics', expanded: false })
    diagFolder.addBinding(diag, 'routeNote', { label: 'Route', readonly: true })
    diagFolder.addBinding(diag, 'supports', { label: 'Supports', readonly: true })
    diagFolder.addBinding(diag, 'warnings', { label: 'Warnings', readonly: true })
    diagFolder.addBinding(diag, 'textures', { label: 'Textures', readonly: true })

    rebuild()
    aimSun()

    return {
      presets,
      update(dt, elapsed) {
        lastElapsed = elapsed
        if (state.run && trainRoute) {
          const a = trainRoute.s0 - 10
          const b = trainRoute.s0 + trainRoute.length + 135
          trainFront += 9 * dt
          if (trainFront > b || trainFront < a) trainFront = a
          train.place(trackPoint, trainFront, { x: 0, z: 0 })
        }
        aimSun()
        syncNight()
        builtStation?.update(stage.getHour() * 3600 + elapsed)
        line?.lod.update(stage.camera)
      },
      onHourChange() {
        syncNight()
        builtStation?.update(stage.getHour() * 3600 + lastElapsed)
      },
      stats() {
        if (!line) return 'viaduct: none'
        const st = line.stats
        const c = line.lod.counts(stage.camera)
        const f = getForcedLod()
        const lodTag = f === null ? 'auto' : `forced ${LOD_NAMES[f]}`
        const perLevel = LOD_NAMES.map((n, i) => `${n} ${c.chunks[i]} (${(c.triangles[i] / 1000).toFixed(0)}k)`).join(', ')
        const stPart = builtStation ? ` · stn ${(builtStation.stats.triangles / 1000).toFixed(0)}k` : ''
        return `LOD ${lodTag}: ${perLevel} / ${st.chunks} chunks · ${(st.triangles / 1000).toFixed(0)}k near tris${stPart} (${buildMs.toFixed(0)} ms)`
      },
      dispose() {
        disposed = true
        if (roadRafId !== null) {
          window.clearTimeout(roadRafId)
          roadRafId = null
        }
        lodFolder.dispose()
        if (line) {
          stage.adapterRoot.remove(line.group)
          line.dispose()
          line = null
        }
        if (builtStation) {
          stationHolder.remove(builtStation.group)
          builtStation.dispose()
          builtStation = null
        }
        if (atlas) {
          atlas.texture.dispose()
          atlas = null
        }
        stage.adapterRoot.remove(stationHolder)
        stage.adapterRoot.remove(roadGuide)
        roadGuide.geometry.dispose()
        roadGuideMat.dispose()
        stage.adapterRoot.remove(train.group)
        for (const t of steelTextures) t.dispose()
        steelMat.dispose()
        trainGlass.dispose()
        lineMaterials.dispose()
        viaductTextures.dispose()
        stationMaterials.dispose()
        envTarget.dispose()
        pmrem.dispose()

        stage.scene.environment = prevEnv
        stage.scene.environmentIntensity = prevEnvIntensity
        stage.setGroundY(prevGroundY)
        stage.controls.maxDistance = prevMaxDist
        stage.setShadowRange(prevShadowRange)
        stage.sun.target.position.copy(prevSunTarget)
        night.uStationBox.value[0].copy(prevStationBox0)
        night.uStationBox.value[1].copy(prevStationBox1)
      },
    }
  },
}
