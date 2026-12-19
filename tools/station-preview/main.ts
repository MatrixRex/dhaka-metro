// Station Preview: offline viewer for the modular Dhaka Metro station kit (src/stationgen).
// Builds a station from a layout description, stands the game's own six-car train at the
// platform, and lets you walk through the levels. Not used by the game.
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  buildStation,
  createSignAtlas,
  createStationMaterials,
  stationSpec,
  GROUPS,
  CENTRE_X,
  type BuiltStation,
  type PlatformKind,
  type RoofEdge,
  type RoofType,
  type StationSpec,
  type StationGroup,
  type SignAtlas,
} from '../../src/stationgen/index'
import { stations } from '../../src/sim'
import { createTrain } from '../../src/train'
import { createSaloon } from '../../src/saloon'
import { createDayNight } from '../../src/daynight'
import { night } from '../../src/nightlight'

declare global {
  interface Window {
    assets: Record<string, string>
    stationPreview: unknown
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
const camera = new T.PerspectiveCamera(55, 1, 0.1, 3000)
const sun = new T.DirectionalLight(0xffe2bc, 3)
sun.castShadow = true
sun.shadow.mapSize.set(4096, 4096)
const sc = sun.shadow.camera
sc.left = sc.bottom = -120
sc.right = sc.top = 120
sc.near = 1
sc.far = 600
sun.shadow.bias = -0.0004
sun.shadow.normalBias = 0.04
scene.add(sun, sun.target)
const hemi = new T.HemisphereLight(0xbfd6e8, 0x6b6250, 1)
scene.add(hemi)
const fog = new T.FogExp2(0xc8d2d8, 0.0012)
scene.fog = fog

const pmrem = new T.PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture

// Sky dome from the day/night colours.
const skyUniforms = { uZenith: { value: new T.Color() }, uHorizon: { value: new T.Color() }, uGround: { value: new T.Color() } }
const sky = new T.Mesh(
  new T.SphereGeometry(1500, 32, 16),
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
  // Same values as loadSurfaces() in src/materials.ts.
  const m = new T.MeshStandardMaterial({ map, normalMap, roughnessMap, roughness: 0.8, metalness: 0.57, normalScale: new T.Vector2(0.38, 0.38) })
  m.color.setScalar(2.33)
  m.userData.metric = true
  return m
}
const glass = new T.MeshStandardMaterial({ color: 0x223036, roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.55 })
const train = createTrain(steelMaterial(), glass, createSaloon())
scene.add(train.group)
// The game's night fill for the platform hall lights the train at the station (src/nightlight.ts).
night.uStationBox.value[0].makeTranslation(CENTRE_X, 0, 0).invert()
night.uStationBox.value[1].makeTranslation(1e6, 0, 0)

// ---------------------------------------------------------------- state
type View = 'aerial' | 'elevation' | 'end' | 'street' | 'under' | 'entrance' | 'entranceFoot' | 'platform' | 'platformEnd' | 'roadside'
const VIEWS: View[] = ['aerial', 'elevation', 'end', 'street', 'under', 'entrance', 'entranceFoot', 'platform', 'platformEnd', 'roadside']
const VIEW_LABEL: Record<View, string> = {
  aerial: 'Aerial',
  elevation: 'Side elevation, 120 m',
  entranceFoot: 'Entrance stair foot',
  end: 'End elevation',
  street: 'Street, side',
  under: 'Under the station',
  entrance: 'Street entrance',
  platform: 'Platform, along train',
  platformEnd: 'Platform end',
  roadside: 'Road side, oblique (roof photo)',
}
const state = {
  station: stations.findIndex((s) => s.en === 'Agargaon'),
  kind: 'island' as PlatformKind,
  lifts: 1,
  edge: 'auto' as 'auto' | RoofEdge,
  roof: 'vault' as RoofType,
  view: 'aerial' as View,
  mode: 'orbit' as 'orbit' | 'fly',
  hour: 15.5,
  show: Object.fromEntries([...GROUPS, 'train', 'people'].map((g) => [g, true])) as Record<Extra, boolean>,
}
type Extra = StationGroup | 'train' | 'people'

// Clocks and escalators: the station's update(seconds) is driven by the chosen hour, then runs on
// in real time. `frozen` (automation) holds a given time.
const clock = { base: state.hour * 3600, since: performance.now(), frozen: null as number | null }
function clockSeconds() {
  return clock.frozen ?? clock.base + (performance.now() - clock.since) / 1000
}
function restartClock() {
  clock.base = state.hour * 3600
  clock.since = performance.now()
}

// ---------------------------------------------------------------- people (inspection only)
// Plain 1.7 m figures for scale: not part of the station kit. One instanced mesh, one draw call.
function personGeometry() {
  const part = (g: T.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z)
  const parts = [
    part(new T.SphereGeometry(0.105, 12, 8), 0, 1.595, 0),
    part(new T.CylinderGeometry(0.05, 0.055, 0.1, 8), 0, 1.45, 0),
    part(new T.BoxGeometry(0.38, 0.56, 0.22), 0, 1.13, 0),
    part(new T.BoxGeometry(0.15, 0.86, 0.17), -0.1, 0.43, 0),
    part(new T.BoxGeometry(0.15, 0.86, 0.17), 0.1, 0.43, 0),
    part(new T.BoxGeometry(0.09, 0.62, 0.11), -0.245, 1.1, 0),
    part(new T.BoxGeometry(0.09, 0.62, 0.11), 0.245, 1.1, 0),
  ]
  for (const g of parts) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k)
  const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!
  merged.computeBoundingSphere()
  return merged
}
const people = new T.InstancedMesh(personGeometry(), new T.MeshStandardMaterial({ roughness: 0.85 }), 64)
people.castShadow = people.receiveShadow = true
people.frustumCulled = false
scene.add(people)
const CLOTHES = [0x2f4f7f, 0x8a3b2e, 0x3d6b45, 0xd9c7a1, 0x5a5a62, 0xb5523b, 0x1f2a33, 0x6e4f8a]
/** Station-local spots (x, floor, z): on the platforms, under a clock and an LED board, and on the street. */
function placePeople() {
  const d = spec.dims
  const spots: [number, number, number][] = []
  if (spec.kind === 'island') {
    for (const [x, z] of [
      [3.9, -14.2],
      [-3.9, 18.2],
      [0.9, -31],
      [-3.4, 40],
      [3.4, 52],
      [-1.2, -50],
      [-3.6, 2.5],
      [4.4, 46.4],
    ])
      spots.push([x, d.yPlatform, z])
  } else
    for (const s of [-1, 1])
      for (const [x, z] of [
        [5.2, -14.4],
        [5.4, 30.6],
        [6.5, -40],
        [7.0, 3.5],
        [5.0, 47],
      ])
        spots.push([s * x, d.yPlatform, z])
  for (const [x, z] of [
    // on the footpaths, clear of the entrance stairs (x = ±19.6, |z| 54..74)
    [-22.5, 66],
    [-24.5, 40],
    [-19.5, -78],
    [20.0, 80],
  ])
    spots.push([x, d.yGround + 0.18, z])
  const m = new T.Matrix4(),
    q = new T.Quaternion(),
    c = new T.Color()
  spots.forEach(([x, y, z], i) => {
    q.setFromAxisAngle(new T.Vector3(0, 1, 0), (i * 2.39996) % (Math.PI * 2))
    m.compose(new T.Vector3(x + CENTRE_X, y, z), q, new T.Vector3(1, 1, 1))
    people.setMatrixAt(i, m)
    people.setColorAt(i, c.setHex(CLOTHES[i % CLOTHES.length]))
  })
  people.count = spots.length
  people.instanceMatrix.needsUpdate = true
  if (people.instanceColor) people.instanceColor.needsUpdate = true
}
if (state.station < 0) state.station = 0

const materials = createStationMaterials()
let atlas: SignAtlas | null = null
let built: BuiltStation | null = null
let spec: StationSpec

function names(i: number) {
  const s = stations[i],
    n = stations[0],
    z = stations[stations.length - 1]
  return { en: s.en, bn: s.bn, north: { en: n.en, bn: n.bn }, south: { en: z.en, bn: z.bn } }
}

function rebuild() {
  if (built) {
    scene.remove(built.group)
    built.dispose()
  }
  if (atlas) atlas.texture.dispose()
  const nm = names(state.station)
  spec = stationSpec(state.kind, nm, undefined, state.lifts)
  if (state.edge !== 'auto') spec.roofEdge = state.edge
  spec.roofType = state.roof
  atlas = createSignAtlas(nm)
  materials.setAtlas(atlas.texture)
  built = buildStation(spec, materials, atlas)
  scene.add(built.group)
  const x = CENTRE_X + spec.tracks[spec.trainTrack]
  // Front of the train at z = -60 (chainage 60 past the platform centre), as the game stops it.
  train.place((s) => ({ x, z: -s }), 60, { x: 0, z: 0 })
  placePeople()
  applyShow()
  document.getElementById('title')!.textContent = nm.en
  document.getElementById('titleBn')!.textContent = nm.bn
  refreshButtons()
}

function applyShow() {
  if (!built) return
  for (const [name, g] of built.parts) g.visible = state.show[name as StationGroup] !== false
  train.group.visible = state.show.train
  people.visible = state.show.people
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
  document.getElementById('hourText')!.textContent = String(Math.floor(state.hour)).padStart(2, '0') + ':' + String(Math.round((state.hour % 1) * 60)).padStart(2, '0')
}
function aimSun() {
  const d = day.state.light
  const c = controls.target
  sun.target.position.set(CENTRE_X, -6, T.MathUtils.clamp(c.z, -60, 60))
  sun.position.copy(sun.target.position).addScaledVector(d, 300)
}

// ---------------------------------------------------------------- cameras
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.12
controls.maxDistance = 900

const L = (x: number, y: number, z: number) => new T.Vector3(x + CENTRE_X, y, z)
function viewPose(v: View): { eye: T.Vector3; at: T.Vector3; fov?: number } {
  const d = spec.dims
  const yG = d.yGround + 1.65,
    yP = d.yPlatform + 1.65
  const train = spec.tracks[spec.trainTrack]
  // Doors open on the -X side of the train (src/train.ts), so the platform is always that way.
  const edgeX = train - (spec.dims.edge + 1.4)
  switch (v) {
    case 'aerial':
      return { eye: L(-120, 62, 150), at: L(0, -6, 5) }
    case 'elevation':
      // square-on long side from 120 m at street height (cf. farmgate-streetview-side.png)
      return { eye: L(-120, yG, 0), at: L(0, yG, 0), fov: 55 }
    case 'entranceFoot':
      // between the stair and the station, looking along the road at a stair foot
      // (cf. agargaon-streetview-entrance.png)
      return { eye: L(-13.2, yG + 0.3, -12.5), at: L(-18.5, -10.6, -40), fov: 62 }
    case 'end':
      return { eye: L(-9, yG + 0.4, -128), at: L(0, -5.5, -90), fov: 55 }
    case 'street':
      return { eye: L(-24, yG, 78), at: L(-4, -5, 8) }
    case 'under':
      return { eye: L(-7.5, yG, 42), at: L(2, -9.5, -10) }
    case 'entrance':
      return { eye: L(-36, yG + 1, -68), at: L(-19, -10, -42) }
    case 'platform':
      return { eye: L(edgeX, yP, 62), at: L(train - 0.6, yP - 0.4, 0), fov: 62 }
    case 'platformEnd':
      return { eye: L(edgeX - 2.5, yP + 0.5, -58), at: L(edgeX - 1.5, yP, 20), fov: 62 }
    case 'roadside':
      // low, from across the road, looking obliquely along the facade from near one end
      // (cf. roof-type2-vaults-streetview.png)
      return { eye: L(-42, yG, -98), at: L(-8, 5, -50), fov: 58 }
  }
}

const fly = { yaw: 0, pitch: 0, keys: new Set<string>(), floor: null as number | null }
function setView(v: View) {
  state.view = v
  const p = viewPose(v)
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
  refreshButtons()
}
function setMode(m: 'orbit' | 'fly') {
  if (m === state.mode) return
  state.mode = m
  if (m === 'fly') {
    const dir = new T.Vector3()
    camera.getWorldDirection(dir)
    fly.yaw = Math.atan2(-dir.x, -dir.z)
    fly.pitch = Math.asin(dir.y)
    controls.enabled = false
  } else {
    const dir = new T.Vector3()
    camera.getWorldDirection(dir)
    controls.target.copy(camera.position).addScaledVector(dir, 12)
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
  if (k === '1' || k === '2' || k === '3') {
    setMode('fly')
    const d = spec.dims
    fly.floor = [d.yGround, d.yConcourse, d.yPlatform][+k - 1] + 1.65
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
  const speed = (fly.keys.has('shift') ? 18 : 5) * dt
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
const $ = (id: string) => document.getElementById(id)!
const stationSel = $('station') as HTMLSelectElement
stations.forEach((s, i) => stationSel.add(new Option(s.en + ' · ' + s.bn, String(i))))
stationSel.value = String(state.station)
stationSel.onchange = () => {
  state.station = +stationSel.value
  // Only Agargaon has the split tracks and an island platform on Line 6.
  state.kind = stations[state.station].en === 'Agargaon' ? 'island' : 'side'
  rebuild()
  setView(state.view)
}
for (const b of $('layout').querySelectorAll('button'))
  b.onclick = () => {
    state.kind = b.dataset.kind as PlatformKind
    rebuild()
    setView(state.view)
  }
for (const b of $('lifts').querySelectorAll('button'))
  b.onclick = () => {
    state.lifts = +b.dataset.n!
    rebuild()
  }
for (const b of $('edge').querySelectorAll('button'))
  b.onclick = () => {
    state.edge = b.dataset.edge as 'auto' | RoofEdge
    rebuild()
  }
for (const b of $('roof').querySelectorAll('button'))
  b.onclick = () => {
    state.roof = b.dataset.roof as RoofType
    rebuild()
  }
for (const b of $('mode').querySelectorAll('button')) b.onclick = () => setMode(b.dataset.mode as 'orbit' | 'fly')
for (const v of VIEWS) {
  const b = document.createElement('button')
  b.textContent = VIEW_LABEL[v]
  b.dataset.view = v
  b.onclick = () => setView(v)
  $('views').appendChild(b)
}
const TOGGLE_LABEL: Record<string, string> = {
  roof: 'Roof and platform canopy',
  platform: 'Platform floor and track',
  circulation: 'Stairs, escalators, lifts',
  concourse: 'Concourse floor, columns, ceiling',
  facade: 'Facade walls',
  structure: 'Piers, beams, slabs',
  entrances: 'Street entrances',
  ground: 'Road and ground',
  train: 'Train',
  people: 'People, 1.7 m (scale check only)',
}
for (const g of [...GROUPS, 'train', 'people'] as Extra[]) {
  const l = document.createElement('label')
  const c = document.createElement('input')
  c.type = 'checkbox'
  c.checked = true
  c.onchange = () => {
    state.show[g] = c.checked
    applyShow()
  }
  l.append(c, TOGGLE_LABEL[g])
  $('toggles').appendChild(l)
}
const hourInput = $('hour') as HTMLInputElement
hourInput.value = String(state.hour)
hourInput.oninput = () => {
  state.hour = +hourInput.value
  restartClock()
  applyLight()
}
function refreshButtons() {
  for (const b of $('layout').querySelectorAll('button')) b.classList.toggle('on', b.dataset.kind === state.kind)
  for (const b of $('lifts').querySelectorAll('button')) b.classList.toggle('on', +b.dataset.n! === state.lifts)
  for (const b of $('edge').querySelectorAll('button')) b.classList.toggle('on', b.dataset.edge === state.edge)
  for (const b of $('roof').querySelectorAll('button')) b.classList.toggle('on', b.dataset.roof === state.roof)
  for (const b of $('mode').querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === state.mode)
  for (const b of $('views').querySelectorAll('button')) b.classList.toggle('on', b.dataset.view === state.view)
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
  aimSun()
  sky.position.copy(camera.position)
  built!.update(clockSeconds())
  renderer.render(scene, camera)
  frames++
  if (now - fpsT > 500) {
    fps = (frames * 1000) / (now - fpsT)
    frames = 0
    fpsT = now
    const i = renderer.info.render
    const p = camera.position
    hud.textContent =
      `draw calls ${i.calls}   triangles ${(i.triangles / 1000).toFixed(0)}k   ${fps.toFixed(0)} fps\n` +
      `station: ${built!.stats.meshes} meshes, ${(built!.stats.triangles / 1000).toFixed(0)}k tris\n` +
      `camera ${(p.x - CENTRE_X).toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} (station-local)\n` +
      `station clock ${clockText(clockSeconds())}`
  }
  requestAnimationFrame(frame)
}

function clockText(t: number) {
  const s = Math.floor(((t % 86400) + 86400) % 86400)
  return [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':')
}

async function start() {
  const font = new FontFace('Noto Sans Bengali', `url(${window.assets.font})`, { weight: '700' })
  document.fonts.add(await font.load())
  resize()
  rebuild()
  applyLight()
  setView('aerial')
  // Compile everything once so the first frames do not stall.
  await renderer.compileAsync(scene, camera)
  requestAnimationFrame(frame)
  api.ready = true
}

// ---------------------------------------------------------------- automation (tools/station-preview/verify.mjs)
const api = {
  ready: false,
  views: VIEWS,
  setLayout(kind: PlatformKind, station?: string) {
    if (station) state.station = Math.max(0, stations.findIndex((s) => s.en === station))
    stationSel.value = String(state.station)
    state.kind = kind
    rebuild()
  },
  setView,
  /** Roof type for the next builds: 'vault' (default) or 'shells'. */
  setRoof(r: RoofType) {
    state.roof = r
    rebuild()
  },
  setHour(h: number) {
    state.hour = h
    hourInput.value = String(h)
    restartClock()
    applyLight()
  },
  /** Holds the station clock at `seconds` since midnight (null: run in real time again). */
  setClock(seconds: number | null) {
    clock.frozen = seconds
    if (seconds === null) restartClock()
  },
  clockText: () => clockText(clockSeconds()),
  show(group: Extra, on: boolean) {
    state.show[group] = on
    applyShow()
  },
  pose(eye: [number, number, number], at: [number, number, number], fov = 55) {
    camera.fov = fov
    camera.updateProjectionMatrix()
    camera.position.copy(L(...eye))
    controls.target.copy(L(...at))
    controls.update()
  },
  bare(on: boolean) {
    document.body.classList.toggle('bare', on)
    resize()
  },
  /** Renders one frame now and returns its counts. */
  render() {
    controls.update()
    aimSun()
    sky.position.copy(camera.position)
    built!.update(clockSeconds())
    renderer.render(scene, camera)
    const i = renderer.info.render
    return { calls: i.calls, triangles: i.triangles, station: built!.stats }
  },
  spec: () => spec,
  debug: { sun, hemi, renderer, scene, camera, day },
}
window.stationPreview = api
start().catch((e) => {
  console.error(e)
  $('hud').textContent = 'Failed: ' + e
})
