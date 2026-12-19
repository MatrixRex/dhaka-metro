// Viaduct Preview: offline viewer for the modular Dhaka Metro viaduct kit (src/viaductgen).
// Shows one module or a composed line (station → common → transition → bridge-like curve →
// transition → common → split → portal frames → merge → common) with a station from
// src/stationgen at the start and the game's own six-car train for scale. Not used by the game.
// The kit draws no road: the road panel gives it a road cross-section to fit its supports to, and
// draws that road only as guide lines (kerbs and median) on a plain ground.
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { buildStation, createSignAtlas, createStationMaterials, stationSpec, dimsFor, type BuiltStation, type SignAtlas } from '../../src/stationgen/index'
import {
  buildLine,
  composedPath,
  straightPath,
  routePath,
  pointAt,
  layoutLine,
  LINE_GROUPS,
  DIM,
  carriageways,
  createViaductMaterials,
  loadViaductTextures,
  crossoverTrainPath,
  type BuiltLine,
  type Detail,
  LOD_NAMES,
  type RoadSection,
  type ViaductTextures,
  type LineGroup,
  type Path,
  type PieceSpec,
  type Placed,
} from '../../src/viaductgen/index'
import type { CrossoverKind, PointState, SwitchId } from '../../src/viaductgen/types'
import { line6 } from '../../src/route'
import { stations } from '../../src/sim'
import { createTrain } from '../../src/train'
import { createSaloon } from '../../src/saloon'
import { createDayNight } from '../../src/daynight'
import { night } from '../../src/nightlight'

declare global {
  interface Window {
    assets: Record<string, string>
    viaductPreview: unknown
  }
}

// ---------------------------------------------------------------- renderer and scene
const host = document.getElementById('view')!
const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.toneMapping = T.AgXToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFSoftShadowMap
host.appendChild(renderer.domElement)

const scene = new T.Scene()
const camera = new T.PerspectiveCamera(55, 1, 0.25, 4000)
const sun = new T.DirectionalLight(0xffe2bc, 3)
sun.castShadow = true
sun.shadow.mapSize.set(4096, 4096)
const sc = sun.shadow.camera
sc.left = sc.bottom = -140
sc.right = sc.top = 140
sc.near = 1
sc.far = 700
sun.shadow.bias = -0.0004
sun.shadow.normalBias = 0.04
scene.add(sun, sun.target)
const hemi = new T.HemisphereLight(0xbfd6e8, 0x6b6250, 1)
scene.add(hemi)
const fog = new T.FogExp2(0xc8d2d8, 0.0011)
scene.fog = fog
const pmrem = new T.PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture

const skyUniforms = { uZenith: { value: new T.Color() }, uHorizon: { value: new T.Color() }, uGround: { value: new T.Color() } }
const sky = new T.Mesh(
  new T.SphereGeometry(2000, 32, 16),
  new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader:
      'uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround; varying vec3 vDir;' +
      'void main(){ float h = vDir.y; vec3 c = h > 0.0 ? mix(uHorizon, uZenith, pow(clamp(h,0.0,1.0),0.55)) : mix(uHorizon, uGround, clamp(-h*6.0,0.0,1.0));' +
      ' gl_FragColor = vec4(c,1.0); \n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }',
  }),
)
sky.renderOrder = -10
sky.frustumCulled = false
scene.add(sky)

// plain neutral ground (preview only; the road system owns the real road)
const groundMesh = new T.Mesh(new T.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: 0x8b8781, roughness: 1 }))
groundMesh.position.y = DIM.ground - 0.03
groundMesh.receiveShadow = true
scene.add(groundMesh)

// ---------------------------------------------------------------- train
function steelMaterial() {
  const loader = new T.TextureLoader()
  const [map, normalMap, roughnessMap] = [0, 1, 2].map((i) => loader.load(window.assets['steel-' + i]))
  for (const t of [map, normalMap, roughnessMap]) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.repeat.setScalar(1 / 2.45)
    t.anisotropy = 4
  }
  map.colorSpace = T.SRGBColorSpace
  const m = new T.MeshStandardMaterial({ map, normalMap, roughnessMap, roughness: 0.8, metalness: 0.57, normalScale: new T.Vector2(0.38, 0.38) })
  m.color.setScalar(2.33)
  m.userData.metric = true
  return m
}
const trainGlass = new T.MeshStandardMaterial({ color: 0x223036, roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.55 })
const train = createTrain(steelMaterial(), trainGlass, createSaloon())
scene.add(train.group)

// ---------------------------------------------------------------- modules
type StationStart = 'side' | 'island' | 'none'
type PathKind = 'designed' | 'straight' | 'route'
const MODULES: Record<string, { label: string; specs: () => PieceSpec[] }> = {
  line: { label: 'Composed line (all types)', specs: () => composedSpecs(state.station) },
  'common-street': { label: 'Common span ×3, street piers', specs: () => [{ type: 'common', spans: 3, pier: 'street' }] },
  'common-plain': { label: 'Common span ×3, plain piers', specs: () => [{ type: 'common', spans: 3, pier: 'plain', oheSide: -1 }] },
  'common-portal-ohe': { label: 'Common span ×3, portal masts', specs: () => [{ type: 'common', spans: 3, pier: 'street', ohe: 'portal' }] },
  'transition-deepen': { label: 'Transition span (deepening)', specs: () => [{ type: 'transition', dir: 'deepen' }] },
  bridge: { label: 'Bridge-like span (80 m)', specs: () => [{ type: 'bridge', spans: [80] }] },
  'bridge-unit': { label: 'Bridge unit: transition + 80 m + transition', specs: () => [{ type: 'transition', dir: 'deepen' }, { type: 'bridge', spans: [80] }, { type: 'transition', dir: 'shallow' }] },
  split: { label: 'Split: double deck → single girders', specs: () => [{ type: 'split', dir: 'split' }] },
  merge: { label: 'Merge: single girders → double deck', specs: () => [{ type: 'split', dir: 'merge' }] },
  'portal-2': { label: 'Portal frames, 2 legs', specs: () => [{ type: 'portal', spans: 2, legs: 2 }] },
  'portal-3': { label: 'Portal frames, 3 legs', specs: () => [{ type: 'portal', spans: 2, legs: 3 }] },
  'portal-stacked': { label: 'Portal frames, stacked (girder on plinth blocks)', specs: () => [{ type: 'portal', spans: 2, legs: 3, stacked: true }] },
  'station-side': { label: 'Side station + common spans', specs: () => [{ type: 'station', kind: 'side', length: dimsFor('side').length }, { type: 'common', spans: 2 }] },
  'station-island': { label: 'Island station + portal + merge', specs: () => [{ type: 'station', kind: 'island', length: dimsFor('island').length }, { type: 'portal', spans: 2, legs: 2 }, { type: 'split', dir: 'merge' }, { type: 'common', spans: 1 }] },
  'crossover-scissors': { label: 'Crossover, scissors (Tejgaon)', specs: () => [crossoverSpec('scissors')] },
  'crossover-right': { label: 'Crossover, single right-hand', specs: () => [crossoverSpec('right')] },
  'crossover-left': { label: 'Crossover, single left-hand', specs: () => [crossoverSpec('left')] },
}

/** The crossover piece with the points set in the panel. */
function crossoverSpec(kind: CrossoverKind = 'scissors'): PieceSpec {
  return { type: 'crossover', kind, points: { ...state.points } }
}

function composedSpecs(st: StationStart): PieceSpec[] {
  const out: PieceSpec[] = []
  if (st !== 'none') out.push({ type: 'station', kind: st, length: dimsFor(st).length })
  if (st === 'island') out.push({ type: 'portal', spans: 2, legs: 2 }, { type: 'split', dir: 'merge' })
  // the scissors crossover just beyond the platform end, as at Tejgaon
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

const state = {
  module: 'line',
  station: 'side' as StationStart,
  path: 'designed' as PathKind,
  view: 'aerial',
  mode: 'orbit' as 'orbit' | 'fly',
  hour: 15.5,
  show: Object.fromEntries([...LINE_GROUPS, 'station', 'road', 'train'].map((g) => [g, true])) as Record<Extra, boolean>,
  /** road under the line (sliders); `vary`: the width swings along the line */
  road: { width: 17, offset: 0, median: 6, medianOffset: 0, vary: false },
  /** crossover point settings (all crossover pieces) */
  points: { t0s: 'straight', t0e: 'straight', t1s: 'straight', t1e: 'straight' } as Record<SwitchId, PointState>,
  /** the train runs through the first crossover on track 0 */
  run: false,
}
type Extra = LineGroup | 'station' | 'road' | 'train'

/** Levels of detail (src/viaductgen/lod.ts): switching distances, a forced level, the colour view. */
const lodState = {
  settings: { near: 60, far: 250, hysteresis: 0.1, force: null as Detail | null, chunk: 90 },
  debug: false,
}
function applyLod() {
  if (!line) return
  Object.assign(line.lod.settings, { near: lodState.settings.near, far: lodState.settings.far, hysteresis: lodState.settings.hysteresis, force: lodState.settings.force })
  line.lod.setDebug(lodState.debug)
  line.lod.update(camera)
}

/** The road the kit fits its supports to: fixed, or a width that swings ±45% every 420 m. */
function roadInput(): RoadSection | ((s: number) => RoadSection) {
  const r = state.road
  const base: RoadSection = { width: r.width, offset: r.offset, median: r.median, medianOffset: r.medianOffset }
  if (!r.vary) return base
  return (s: number) => ({ ...base, width: Math.max(0, r.width * (1 + 0.45 * Math.sin((s / 420) * Math.PI * 2))) })
}
const roadAtS = (s: number) => {
  const r = roadInput()
  return typeof r === 'function' ? r(s) : r
}

const materials = createStationMaterials()
// the line's own materials; the generated textures are inlined by build.mjs (placeholders made in
// code for any layer not generated yet)
const lineMaterials = createViaductMaterials()
let line: BuiltLine | null = null
let specs: PieceSpec[] = []
let pieces: Placed[] = []
let path: Path = straightPath()
const stationHolder = new T.Group()
scene.add(stationHolder)
let builtStation: BuiltStation | null = null
let atlas: SignAtlas | null = null
let buildMs = 0

function stationNames(kind: 'island' | 'side') {
  const i = Math.max(
    0,
    stations.findIndex((s) => s.en === (state.path === 'route' ? 'Karwan Bazar' : kind === 'island' ? 'Agargaon' : 'Kazipara')),
  )
  const s = stations[i],
    n = stations[0],
    z = stations[stations.length - 1]
  return { en: s.en, bn: s.bn, north: { en: n.en, bn: n.bn }, south: { en: z.en, bn: z.bn } }
}

function makePath(sp: PieceSpec[]): Path {
  if (state.path === 'straight' || state.module !== 'line') return straightPath()
  if (state.path === 'route') {
    const kb = stations.find((s) => s.en === 'Karwan Bazar')!
    const st = sp[0]?.type === 'station' ? sp[0].length : 0
    return routePath(line6, kb.at - 60 - st / 2)
  }
  // straight through the station and the first common spans, a 320 m curve over the bridge-like unit
  const placed = layoutLine(sp)
  const td = placed.find((p) => p.spec.type === 'transition')
  const a = td ? td.s0 : 200
  const unit = placed.filter((p) => p.spec.type === 'transition' || p.spec.type === 'bridge')
  const b = unit.length ? unit[unit.length - 1].s1 : a + 170
  return composedPath([{ length: a }, { length: b - a, radius: 320 }, { length: 3000 }])
}

function rebuild() {
  const t0 = performance.now()
  if (line) {
    scene.remove(line.group)
    line.dispose()
  }
  if (builtStation) {
    stationHolder.remove(builtStation.group)
    builtStation.dispose()
    builtStation = null
  }
  specs = MODULES[state.module].specs()
  path = makePath(specs)
  line = buildLine(specs, path, lineMaterials, { road: roadInput(), lod: { ...lodState.settings } })
  line.lod.setDebug(lodState.debug)
  pieces = line.pieces
  scene.add(line.group)
  for (const slot of line.stations) {
    const kind = slot.piece.spec.type === 'station' ? slot.piece.spec.kind : 'side'
    const nm = stationNames(kind)
    if (atlas) atlas.texture.dispose()
    atlas = createSignAtlas(nm)
    materials.setAtlas(atlas.texture)
    const spec = stationSpec(kind, nm)
    // fitted to the road: inner columns off the carriageway, street stairs past the kerbs
    spec.columns = slot.fit.columns
    for (const e of spec.entrances) e.x = e.side < 0 ? slot.fit.entranceX.left : slot.fit.entranceX.right
    // no station ground: the road system owns the street
    builtStation = buildStation(spec, materials, atlas, { approach: false, ground: false })
    builtStation.group.position.set(0, 0, 0)
    stationHolder.add(builtStation.group)
    stationHolder.position.copy(slot.position)
    stationHolder.rotation.y = slot.heading
    stationHolder.updateMatrixWorld(true)
    night.uStationBox.value[0].copy(stationHolder.matrixWorld).invert()
  }
  if (!line.stations.length) night.uStationBox.value[0].makeTranslation(1e6, 0, 0)
  night.uStationBox.value[1].makeTranslation(1e6, 0, 0)
  placeTrain()
  drawRoadGuide()
  applyShow()
  fillPieces()
  buildMs = performance.now() - t0
  refreshButtons()
}

// ---------------------------------------------------------------- road guide lines
// Thin lines on the ground at the kerbs and the median edges: a guide, not a road.
const roadGuide = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xfff2a0, fog: false }))
roadGuide.frustumCulled = false
scene.add(roadGuide)
function drawRoadGuide() {
  const pos: number[] = []
  const a = pieces[0].s0 - 60,
    b = pieces[pieces.length - 1].s1 + 60
  const edges = (s: number) => carriageways(roadAtS(s)).flat()
  let prev: number[] | null = null
  let prevS = a
  for (let s = a; s <= b + 1e-6; s += 2) {
    const e = edges(s)
    if (prev && prev.length === e.length)
      for (let i = 0; i < e.length; i++) {
        const p0 = pointAt(path, prevS, prev[i], 0),
          p1 = pointAt(path, s, e[i], 0)
        pos.push(p0.x, DIM.ground + 0.04, p0.z, p1.x, DIM.ground + 0.04, p1.z)
      }
    prev = e
    prevS = s
  }
  roadGuide.geometry.dispose()
  roadGuide.geometry = new T.BufferGeometry()
  roadGuide.geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
}

/** Where the train runs through the first crossover (entering on track 0, forwards), or null. */
let trainRoute: (ReturnType<typeof crossoverTrainPath> & { s0: number; s1: number }) | null = null

/**
 * Track 0 (the game's southbound, u = -T) position at chainage s, following the first crossover
 * with its points as set: through it the train's chainage runs along the route's own length, and
 * beyond it the train carries on along the track it left on.
 */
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
  const T = p.T(Math.min(Math.max(s, p.s0), p.s1))
  const q = pointAt(path, s, k ? T : -T, 0)
  return { x: q.x, z: q.z }
}
let trainFront = 0
function placeTrain() {
  const st = line!.stations[0]
  const L = pieces[pieces.length - 1].s1
  const cx = line!.crossovers[0]
  trainRoute = cx ? { ...crossoverTrainPath(path, cx.piece, 0, 1), s0: cx.piece.s0, s1: cx.piece.s1 } : null
  // composed line: crossing onto the bridge-like unit (as in the river photo); a station module:
  // at the platform (front at the centre + 60, as the game stops it); a crossover module: with
  // the cars spread through it
  const br = pieces.find((p) => p.spec.type === 'bridge')
  trainFront = state.module.startsWith('crossover') && cx ? cx.piece.s0 + 75 : br ? br.s1 + 40 : st ? st.s + 60 : Math.min(L, 125)
  train.place(trackPoint, trainFront, { x: 0, z: 0 })
}
/** Running the train through the crossover: front from just before it to the far side, looping. */
function runTrain(dt: number) {
  const r = trainRoute
  if (!state.run || !r) return
  const a = r.s0 - 10,
    b = r.s0 + r.length + 135
  trainFront += 9 * dt
  if (trainFront > b || trainFront < a) trainFront = a
  train.place(trackPoint, trainFront, { x: 0, z: 0 })
}

function applyShow() {
  if (!line) return
  for (const name of LINE_GROUPS) line.setGroupVisible(name, state.show[name] !== false)
  stationHolder.visible = state.show.station
  roadGuide.visible = state.show.road
  train.group.visible = state.show.train
}

function fillPieces() {
  const tb = $('pieces')
  tb.innerHTML = ''
  const row = (a: string, b: string) => {
    const tr = document.createElement('tr')
    tr.innerHTML = `<td>${a}</td><td class="n">${b}</td>`
    tb.appendChild(tr)
  }
  for (const p of line!.stats.perPiece) row(p.label, p.type === 'station' ? (builtStation ? (builtStation.stats.triangles / 1000).toFixed(0) + 'k' : '') : (p.triangles / 1000).toFixed(1) + 'k')
  row('wires (whole line)', (line!.stats.wires / 1000).toFixed(1) + 'k')
  row('<b>line total</b>', (line!.stats.triangles / 1000).toFixed(0) + 'k')
  $('supports').textContent = supportSummary()
  const w = $('warnings')
  w.textContent = line!.warnings.length ? line!.warnings.join('\n') : 'none'
  const r = trainRoute
  $('routeNote').textContent = r
    ? `train on track 0: ${r.route.id === 'right' ? 'crosses to track 1' : r.route.id === 'main0' ? 'straight through' : r.route.id}` + (r.conflict ? ` (warning: ${r.conflict})` : '')
    : 'no crossover in this line'
}
function supportSummary() {
  const n: Record<string, number> = {}
  for (const sp of line!.supports) {
    const p = sp.plan
    const k = p.type === 'portal' ? `${p.heavy ? 'heavy ' : ''}portal ${p.legs.length}-leg` : p.type === 'pier' && Math.abs(p.x) > 0.01 ? 'pier (off-centre)' : p.type
    n[k] = (n[k] ?? 0) + 1
  }
  return Object.entries(n)
    .map(([k, v]) => `${v} × ${k}`)
    .join(', ')
}

// ---------------------------------------------------------------- day and night
const day = createDayNight(state.hour, 0)
function applyLight() {
  day.set(state.hour, 0)
  const s = day.state
  sun.color.copy(s.sunColour)
  sun.intensity = s.sunPower
  hemi.color.copy(s.sky)
  hemi.groundColor.copy(s.ground)
  hemi.intensity = s.ambient
  fog.color.copy(s.fog)
  renderer.toneMappingExposure = s.exposure
  scene.environmentIntensity = 0.1 + 0.2 * s.level
  skyUniforms.uZenith.value.copy(s.zenith)
  skyUniforms.uHorizon.value.copy(s.horizon)
  skyUniforms.uGround.value.copy(s.fog)
  materials.setNight(s.lamps)
  $('hourText').textContent = String(Math.floor(state.hour)).padStart(2, '0') + ':' + String(Math.round((state.hour % 1) * 60)).padStart(2, '0')
}
function aimSun() {
  const d = day.state.light
  sun.target.position.copy(controls.target)
  sun.target.position.y = -6
  sun.position.copy(sun.target.position).addScaledVector(d, 320)
  // close up, a tighter shadow frustum: 140 m half-width gives 7 cm texels, which leave coarse
  // ragged shadow edges on the OHE tubes (60 m: 3 cm)
  const half = camera.position.distanceTo(controls.target) < 15 ? 60 : 140
  if (sc.right !== half) {
    sc.left = sc.bottom = -half
    sc.right = sc.top = half
    sc.updateProjectionMatrix()
  }
}

// ---------------------------------------------------------------- cameras
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.12
controls.maxDistance = 1500

/** World point at (chainage, across, height). */
function W(s: number, u: number, h: number) {
  const q = pointAt(path, s, u, h)
  return new T.Vector3(q.x, q.y, q.z)
}
const G = DIM.ground + 1.65
function find(type: string, k = 0) {
  return pieces.filter((p) => p.spec.type === type)[k]
}

interface Pose {
  eye: T.Vector3
  at: T.Vector3
  fov?: number
}
type ViewFn = () => Pose | null
const VIEWS: Record<string, { label: string; pose: ViewFn }> = {
  aerial: {
    label: 'Aerial',
    pose: () => {
      const L = pieces[pieces.length - 1].s1
      const s0 = pieces[0].s0
      const mid = (s0 + L) / 2
      const r = Math.min(260, Math.max(70, (L - s0) * 0.4))
      return { eye: W(mid - r * 0.35, -r * 0.8, r * 0.4), at: W(mid, 0, -6), fov: 50 }
    },
  },
  water: {
    // common-water-viaduct: high oblique from one side, the line running away across the frame
    label: 'Common, aerial (water photo)',
    pose: () => {
      const p = find('common', state.module === 'line' ? 1 : 0)
      if (!p) return null
      return { eye: W(p.s0 - 55, 40, 27), at: W(p.s0 + 85, -6, -6), fov: 42 }
    },
  },
  street: {
    // common-street-pillars: from a footbridge beside the road, looking along the piers
    label: 'Street piers (street photo)',
    pose: () => {
      const p = find('common')
      if (!p) return null
      const s = p.s0 + (p.prevStation ? 12 : -18)
      return { eye: W(s, 7.5, DIM.ground + 6.5), at: W(s + 70, -1.5, -5.5), fov: 48 }
    },
  },
  roundabout: {
    // bridge-curved-roundabout: across the roundabout at the heavy pier, the deep girder overhead
    label: 'Heavy pier (roundabout photo)',
    pose: () => {
      const p = find('bridge')
      if (!p) return null
      return { eye: W(p.s0 + 12, 15, DIM.ground + 4.5), at: W(p.s0 - 3, 0, -8), fov: 66 }
    },
  },
  trackside: {
    // transition-trackside-ohe: from above beside the deck, along the tracks and portal masts
    label: 'Trackway, portal masts (trackside photo)',
    pose: () => {
      const p = find('transition') ?? find('bridge') ?? pieces[0]
      return { eye: W(p.s0 - 6, -8, 13), at: W(p.s0 + 32, 0.5, 0), fov: 40 }
    },
  },
  river: {
    // transition-river-train: aerial from the side, the haunch deepening into the next pier
    label: 'Transition haunch (river photo)',
    pose: () => {
      const p = find('transition', 1) ?? find('transition')
      if (!p || p.spec.type !== 'transition') return null
      // keep the deep end on the right of the frame, as in the photo
      const side = p.spec.dir === 'deepen' ? 1 : -1
      const m = (p.s0 + p.s1) / 2
      return { eye: W(m + side * 6, side * 50, 24), at: W(m + side * 6, 0, -5), fov: 50 }
    },
  },
  portal: {
    // special-portal-frames: road level under the frames, looking along the road
    label: 'Portal frames from the road (portal photo)',
    pose: () => {
      const p = find('portal', state.module === 'line' ? 1 : 0) ?? find('portal')
      if (!p) return null
      return { eye: W(p.s0 - 20, 3.2, G), at: W(p.s0 + 40, -0.5, -4.5), fov: 72 }
    },
  },
  stationJoin: {
    label: 'Station end join',
    pose: () => {
      const st = pieces.find((p) => p.spec.type === 'station')
      if (!st) return null
      return { eye: W(st.s1 + 32, -22, 12), at: W(st.s1 - 2, 0, -1), fov: 50 }
    },
  },
  deck: {
    label: 'On the deck, along the track',
    pose: () => {
      const p = find('common') ?? pieces[pieces.length - 1]
      const s = p.s0 + 8
      return { eye: W(s, -(p.T(s) + 1.6), 1.8), at: W(s + 40, -p.T(s) + 0.5, 1.2), fov: 60 }
    },
  },
  tejgaon: {
    // switch-crossover-tejgaon: from the platform end, low, looking along the tracks over the crossover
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
  crossoverTop: {
    label: 'Crossover from above',
    pose: () => {
      const c = find('crossover')
      if (!c) return null
      const m = (c.s0 + c.s1) / 2
      return { eye: W(m - 38, -24, 34), at: W(m, 0, 0), fov: 50 }
    },
  },
  bridgeSide: {
    label: 'Bridge-like unit, side elevation',
    pose: () => {
      const a = find('transition'),
        b = find('transition', 1) ?? find('bridge')
      if (!a || !b) return null
      const m = (a.s0 + b.s1) / 2
      return { eye: W(m, 170, G + 4), at: W(m, 0, -5), fov: 50 }
    },
  },
}
const VIEW_KEYS = Object.keys(VIEWS)

const fly = { yaw: 0, pitch: 0, keys: new Set<string>(), floor: null as number | null }
function applyPose(p: Pose) {
  camera.fov = p.fov ?? 55
  camera.updateProjectionMatrix()
  camera.position.copy(p.eye)
  controls.target.copy(p.at)
  controls.update()
  const dir = p.at.clone().sub(p.eye).normalize()
  fly.yaw = Math.atan2(-dir.x, -dir.z)
  fly.pitch = Math.asin(dir.y)
  fly.floor = null
  camera.lookAt(p.at)
}
function setView(v: string) {
  const p = VIEWS[v]?.pose() ?? VIEWS.aerial.pose()!
  state.view = VIEWS[v]?.pose() ? v : 'aerial'
  applyPose(p)
  refreshButtons()
}
function setMode(m: 'orbit' | 'fly') {
  if (m === state.mode) return
  state.mode = m
  const dir = new T.Vector3()
  camera.getWorldDirection(dir)
  if (m === 'fly') {
    fly.yaw = Math.atan2(-dir.x, -dir.z)
    fly.pitch = Math.asin(dir.y)
    controls.enabled = false
  } else {
    controls.target.copy(camera.position).addScaledVector(dir, 15)
    controls.enabled = true
    fly.floor = null
  }
  refreshButtons()
}
let drag: { x: number; y: number } | null = null
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (state.mode === 'fly') drag = { x: e.clientX, y: e.clientY }
})
addEventListener('pointerup', () => (drag = null))
addEventListener('pointermove', (e) => {
  if (!drag || state.mode !== 'fly') return
  fly.yaw -= (e.clientX - drag.x) * 0.004
  fly.pitch = T.MathUtils.clamp(fly.pitch - (e.clientY - drag.y) * 0.004, -1.5, 1.5)
  drag = { x: e.clientX, y: e.clientY }
})
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'SELECT') return
  const k = e.key.toLowerCase()
  if (k === 'h') document.body.classList.toggle('bare')
  if (k === '1' || k === '2') {
    setMode('fly')
    fly.floor = k === '1' ? G : 1.65
    camera.position.y = fly.floor
  }
  fly.keys.add(k)
})
addEventListener('keyup', (e) => fly.keys.delete(e.key.toLowerCase()))
renderer.domElement.addEventListener('wheel', (e) => {
  if (state.mode !== 'fly') return
  const dir = new T.Vector3()
  camera.getWorldDirection(dir)
  camera.position.addScaledVector(dir, -e.deltaY * 0.02)
})
function stepFly(dt: number) {
  camera.rotation.set(fly.pitch, fly.yaw, 0, 'YXZ')
  const speed = (fly.keys.has('shift') ? 25 : 6) * dt
  const f = new T.Vector3(-Math.sin(fly.yaw), 0, -Math.cos(fly.yaw)),
    r = new T.Vector3(-f.z, 0, f.x)
  if (fly.floor === null) f.set(-Math.sin(fly.yaw) * Math.cos(fly.pitch), Math.sin(fly.pitch), -Math.cos(fly.yaw) * Math.cos(fly.pitch))
  const k = fly.keys
  if (k.has('w')) camera.position.addScaledVector(f, speed)
  if (k.has('s')) camera.position.addScaledVector(f, -speed)
  if (k.has('d')) camera.position.addScaledVector(r, speed)
  if (k.has('a')) camera.position.addScaledVector(r, -speed)
  if (k.has('e')) camera.position.y += speed
  if (k.has('q')) camera.position.y -= speed
  if (fly.floor !== null && !k.has('e') && !k.has('q')) camera.position.y = fly.floor
  if (k.has('e') || k.has('q')) fly.floor = null
}

// ---------------------------------------------------------------- panel
function $(id: string) {
  return document.getElementById(id)!
}
const moduleSel = $('module') as HTMLSelectElement
for (const [k, m] of Object.entries(MODULES)) moduleSel.add(new Option(m.label, k))
moduleSel.value = state.module
moduleSel.onchange = () => {
  state.module = moduleSel.value
  rebuild()
  setView(state.view)
}
for (const b of $('station').querySelectorAll('button'))
  b.onclick = () => {
    state.station = b.dataset.st as StationStart
    rebuild()
    setView(state.view)
  }
for (const b of $('path').querySelectorAll('button'))
  b.onclick = () => {
    state.path = b.dataset.path as PathKind
    rebuild()
    setView(state.view)
  }
for (const b of $('mode').querySelectorAll('button')) b.onclick = () => setMode(b.dataset.mode as 'orbit' | 'fly')
for (const v of VIEW_KEYS) {
  const b = document.createElement('button')
  b.textContent = VIEWS[v].label
  b.dataset.view = v
  b.onclick = () => setView(v)
  $('views').appendChild(b)
}
const TOGGLE_LABEL: Record<Extra, string> = {
  girder: 'Girders, parapets, bearings',
  piers: 'Piers, heads, portal frames',
  track: 'Rails, plinths, troughs',
  ohe: 'Masts and wires',
  station: 'Station (stationgen, no ground)',
  road: 'Road outline (kerbs, median)',
  train: 'Train (game, six cars)',
}
for (const g of [...LINE_GROUPS, 'station', 'road', 'train'] as Extra[]) {
  const l = document.createElement('label')
  const c = document.createElement('input')
  c.type = 'checkbox'
  c.checked = true
  c.dataset.group = g
  c.onchange = () => {
    state.show[g] = c.checked
    applyShow()
  }
  l.append(c, TOGGLE_LABEL[g])
  $('toggles').appendChild(l)
}
// road sliders: rebuild live (throttled to one rebuild per frame)
let roadPending = false
function roadChanged() {
  for (const k of ['width', 'offset', 'median', 'medianOffset'] as const) $(k + 'Text').textContent = state.road[k].toFixed(1) + ' m'
  if (roadPending) return
  roadPending = true
  requestAnimationFrame(() => {
    roadPending = false
    rebuild()
  })
}
for (const k of ['width', 'offset', 'median', 'medianOffset'] as const) {
  const el = $(k) as HTMLInputElement
  el.value = String(state.road[k])
  el.oninput = () => {
    state.road[k] = +el.value
    roadChanged()
  }
}
const varyInput = $('vary') as HTMLInputElement
varyInput.checked = state.road.vary
varyInput.onchange = () => {
  state.road.vary = varyInput.checked
  roadChanged()
}
// crossover points: one button per switch, route presets, run the train
const SWITCH_LABEL: Record<SwitchId, string> = { t0s: 'Track 0, near end', t0e: 'Track 0, far end', t1s: 'Track 1, near end', t1e: 'Track 1, far end' }
for (const id of Object.keys(SWITCH_LABEL) as SwitchId[]) {
  const b = document.createElement('button')
  b.dataset.sw = id
  b.onclick = () => setPoints({ [id]: state.points[id] === 'straight' ? 'diverging' : 'straight' })
  $('points').appendChild(b)
}
for (const b of $('pointPresets').querySelectorAll('button'))
  b.onclick = () => {
    const d = (x: boolean): PointState => (x ? 'diverging' : 'straight')
    const k = b.dataset.preset
    setPoints({ t0s: d(k === 'right' || k === 'all'), t1e: d(k === 'right' || k === 'all'), t1s: d(k === 'left' || k === 'all'), t0e: d(k === 'left' || k === 'all') })
  }
$('runTrain').onclick = () => {
  state.run = !state.run
  if (state.run && trainRoute) trainFront = trainRoute.s0 - 10
  refreshButtons()
}
function setPoints(p: Partial<Record<SwitchId, PointState>>) {
  Object.assign(state.points, p)
  const front = trainFront
  rebuild()
  if (state.run) trainFront = front
  refreshButtons()
}
const hourInput = $('hour') as HTMLInputElement
hourInput.value = String(state.hour)
hourInput.oninput = () => {
  state.hour = +hourInput.value
  applyLight()
}
// level of detail: forced level, switching distances, chunk colours
for (const b of $('lodForce').querySelectorAll('button'))
  b.onclick = () => {
    lodState.settings.force = b.dataset.lod === 'auto' ? null : (+b.dataset.lod! as Detail)
    applyLod()
    refreshButtons()
  }
for (const k of ['near', 'far'] as const) {
  const id = k === 'near' ? 'lodNear' : 'lodFar'
  const el = $(id) as HTMLInputElement
  el.value = String(lodState.settings[k])
  $(id + 'Text').textContent = lodState.settings[k] + ' m'
  el.oninput = () => {
    lodState.settings[k] = +el.value
    $(id + 'Text').textContent = el.value + ' m'
    applyLod()
  }
}
const lodDebugInput = $('lodDebug') as HTMLInputElement
lodDebugInput.onchange = () => {
  lodState.debug = lodDebugInput.checked
  applyLod()
}
function refreshButtons() {
  for (const b of $('lodForce').querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('on', b.dataset.lod === (lodState.settings.force === null ? 'auto' : String(lodState.settings.force)))
  for (const b of $('station').querySelectorAll('button')) b.classList.toggle('on', b.dataset.st === state.station)
  for (const b of $('path').querySelectorAll('button')) b.classList.toggle('on', b.dataset.path === state.path)
  for (const b of $('mode').querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === state.mode)
  for (const b of $('points').querySelectorAll<HTMLButtonElement>('button')) {
    const id = b.dataset.sw as SwitchId
    b.textContent = `${SWITCH_LABEL[id]}: ${state.points[id]}`
    b.classList.toggle('on', state.points[id] === 'diverging')
  }
  $('runTrain').textContent = state.run ? 'Stop the train' : 'Run the train through (track 0)'
  $('runTrain').classList.toggle('on', state.run)
  for (const b of $('views').querySelectorAll<HTMLButtonElement>('button')) {
    b.classList.toggle('on', b.dataset.view === state.view)
    b.disabled = !VIEWS[b.dataset.view!].pose()
  }
}

// ---------------------------------------------------------------- loop
function resize() {
  const w = host.clientWidth,
    h = host.clientHeight
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
new ResizeObserver(resize).observe(host)
const hud = $('hud')
let last = performance.now(),
  frames = 0,
  fpsT = last,
  fps = 0
function frame() {
  const now = performance.now(),
    dt = Math.min(0.1, (now - last) / 1000)
  last = now
  if (state.mode === 'fly') stepFly(dt)
  else controls.update()
  runTrain(dt)
  aimSun()
  sky.position.copy(camera.position)
  builtStation?.update(state.hour * 3600 + now / 1000)
  line?.lod.update(camera)
  renderer.render(scene, camera)
  frames++
  if (now - fpsT > 500) {
    fps = (frames * 1000) / (now - fpsT)
    frames = 0
    fpsT = now
    const i = renderer.info.render
    const p = camera.position
    const st = line!.stats
    hud.textContent =
      `draw calls ${i.calls}   triangles ${(i.triangles / 1000).toFixed(0)}k   ${fps.toFixed(0)} fps\n` +
      `line: ${st.meshes} meshes, ${(st.triangles / 1000).toFixed(0)}k tris (` +
      Object.entries(st.perGroup)
        .map(([k, v]) => `${k} ${(v / 1000).toFixed(0)}k`)
        .join(', ') +
      `)\n` +
      lodLine() +
      (builtStation ? `station: ${builtStation.stats.meshes} meshes, ${(builtStation.stats.triangles / 1000).toFixed(0)}k tris\n` : '') +
      `textures: ${texNote()}\n` +
      `built in ${buildMs.toFixed(0)} ms   camera ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`
  }
  requestAnimationFrame(frame)
}

/** HUD: chunks in view at each level and their triangles, geometry memory per level. */
function lodLine() {
  const st = line!.stats
  const c = line!.lod.counts(camera)
  const f = lodState.settings.force
  return (
    `LOD ${f === null ? 'auto' : 'forced ' + LOD_NAMES[f]}: chunks in view ` +
    LOD_NAMES.map((n, i) => `${n} ${c.chunks[i]} (${(c.triangles[i] / 1000).toFixed(0)}k)`).join(', ') +
    ` of ${st.chunks}\n` +
    `geometry ${(st.bytes / 1048576).toFixed(1)} MB (` +
    st.levels.map((l, i) => `${LOD_NAMES[i]} ${(l.triangles / 1000).toFixed(0)}k tris ${(l.bytes / 1048576).toFixed(1)} MB`).join(', ') +
    `)\n`
  )
}

function texNote() {
  const t = lineMaterials.textures
  return t.missing.length ? `placeholders for ${t.missing.join(', ')} (not generated yet)` : `generated, ${t.size} px`
}

async function start() {
  const font = new FontFace('Noto Sans Bengali', `url(${window.assets.font})`, { weight: '700' })
  document.fonts.add(await font.load())
  // generated viaduct textures, inlined as data URLs (missing ones: placeholders)
  const tex: ViaductTextures = await loadViaductTextures((l, m) => window.assets[`viaduct-${l}-${m}`] ?? null)
  lineMaterials.setTextures(tex)
  for (const k of ['width', 'offset', 'median', 'medianOffset'] as const) $(k + 'Text').textContent = state.road[k].toFixed(1) + ' m'
  resize()
  rebuild()
  applyLight()
  setView('aerial')
  await renderer.compileAsync(scene, camera)
  requestAnimationFrame(frame)
  api.ready = true
}

// ---------------------------------------------------------------- automation (tools/viaduct-preview/verify.mjs)
const api = {
  ready: false,
  views: VIEW_KEYS,
  modules: Object.keys(MODULES),
  setModule(m: string) {
    state.module = m
    moduleSel.value = m
    rebuild()
  },
  setStation(s: StationStart) {
    state.station = s
    rebuild()
  },
  setPath(p: PathKind) {
    state.path = p
    rebuild()
  },
  hasView: (v: string) => !!VIEWS[v]?.pose(),
  setView,
  setHour(h: number) {
    state.hour = h
    hourInput.value = String(h)
    applyLight()
  },
  show(group: Extra, on: boolean) {
    state.show[group] = on
    const c = document.querySelector<HTMLInputElement>(`input[data-group="${group}"]`)
    if (c) c.checked = on
    applyShow()
  },
  /** Road under the line: any of width, offset, median, medianOffset (m), vary (bool). Rebuilds. */
  setRoad(r: Partial<typeof state.road>) {
    Object.assign(state.road, r)
    for (const k of ['width', 'offset', 'median', 'medianOffset'] as const) {
      ;($(k) as HTMLInputElement).value = String(state.road[k])
      $(k + 'Text').textContent = state.road[k].toFixed(1) + ' m'
    }
    varyInput.checked = state.road.vary
    rebuild()
  },
  /** Weathering 0..1 and macro variation strength on the line's material. */
  setWeather(w: number, macro = 1) {
    lineMaterials.weather.value = w
    lineMaterials.macro.value = macro
  },
  textures: () => ({ missing: lineMaterials.textures.missing, size: lineMaterials.textures.size }),
  /** Camera in path coordinates: (chainage, across, height) for eye and target. */
  poseS(eye: [number, number, number], at: [number, number, number], fov = 55) {
    applyPose({ eye: W(...eye), at: W(...at), fov })
  },
  pose(eye: [number, number, number], at: [number, number, number], fov = 55) {
    applyPose({ eye: new T.Vector3(...eye), at: new T.Vector3(...at), fov })
  },
  bare(on: boolean) {
    document.body.classList.toggle('bare', on)
    resize()
  },
  render() {
    controls.update()
    aimSun()
    sky.position.copy(camera.position)
    line?.lod.update(camera)
    renderer.render(scene, camera)
    const i = renderer.info.render
    const c = line ? line.lod.counts(camera) : null
    return { calls: i.calls, triangles: i.triangles, lodChunks: c?.chunks, lodTriangles: c?.triangles }
  },
  /** Levels of detail: any of near, far, hysteresis (m, fraction), force (0 | 1 | 2 | null), debug, chunk (m, rebuilds). */
  setLod(o: Partial<typeof lodState.settings> & { debug?: boolean }) {
    const { debug, ...rest } = o
    const rebuildNeeded = rest.chunk !== undefined && rest.chunk !== lodState.settings.chunk
    Object.assign(lodState.settings, rest)
    if (debug !== undefined) lodState.debug = lodDebugInput.checked = debug
    for (const k of ['near', 'far'] as const) {
      const id = k === 'near' ? 'lodNear' : 'lodFar'
      ;($(id) as HTMLInputElement).value = String(lodState.settings[k])
      $(id + 'Text').textContent = lodState.settings[k] + ' m'
    }
    if (rebuildNeeded) rebuild()
    applyLod()
    refreshButtons()
  },
  /** Each chunk: chainage range, level shown, distance, triangles and bytes per level. */
  lodChunks: () => line!.chunks.map((c) => ({ s0: c.s0, s1: c.s1, level: c.level, distance: c.distance, triangles: c.triangles, bytes: c.bytes })),
  stats() {
    return {
      line: line!.stats,
      road: { ...state.road },
      warnings: line!.warnings,
      supports: line!.supports.map((s) => ({ s: s.s, kind: s.kind, plan: s.plan.type, legs: s.plan.type === 'portal' ? s.plan.legs : undefined, depth: s.plan.type === 'portal' ? s.plan.depth : undefined, footprints: s.plan.footprints })),
      station: builtStation ? { triangles: builtStation.stats.triangles, meshes: builtStation.stats.meshes, fit: line!.stations[0]?.fit } : null,
      pieces: pieces.map((p) => ({ type: p.spec.type, s0: p.s0, s1: p.s1, supports: p.supports.map((s) => ({ s: s.s, kind: s.kind, bearings: s.bearings.length })), masts: p.masts })),
    }
  },
  trainFront: () => trainFront,
  /** Crossover points (any of t0s, t0e, t1s, t1e: 'straight' | 'diverging'). Rebuilds. */
  setPoints(p: Partial<Record<SwitchId, PointState>>) {
    setPoints(p)
  },
  /** Puts the train's front at chainage s (it follows the first crossover as set). */
  placeTrainAt(s: number) {
    trainFront = s
    train.place(trackPoint, s, { x: 0, z: 0 })
  },
  crossovers: () =>
    line!.crossovers.map(({ piece, plan }) => ({
      s0: piece.s0,
      s1: piece.s1,
      kind: plan.kind,
      lead: plan.lead,
      switches: plan.switches.map((w) => ({ id: w.id, toe: w.toe, state: w.state })),
      crossings: plan.crossings.map((c) => ({ x: c.x, u: c.u, acute: c.acute })),
      checkRails: plan.segments.filter((g) => g.kind === 'check').length,
      skippedChecks: plan.skippedChecks,
      train: trainRoute && trainRoute.s0 === piece.s0 ? { route: trainRoute.route.id, exit: trainRoute.exit, length: trainRoute.length, conflict: trainRoute.conflict } : null,
    })),
  debug: { scene, camera, renderer, day },
}
window.viaductPreview = api
start().catch((e) => {
  console.error(e)
  $('hud').textContent = 'Failed: ' + e
})
