// Overbridge Preview: one bridge over a test road, with the cross-section on sliders.
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { createBuildingMaterials } from '../../src/buildinggen/materials'
import { createBuildingTextures, loadBuildingMaps } from '../../src/buildinggen/textures'
import { buildOverbridge, makeOverbridgeMesh, type Overbridge, type OverbridgeSpec, type Stairs } from '../../src/fobgen/index'

declare const BUILDING_MAPS: Record<string, string>

const state = {
  shape: 'straight', width: 25, median: 1.5, foot: 4, xStairs: 'one', cross: 90, clearance: 5.5, deck: 2.8, seed: 7,
  stairsLeft: 'back' as Stairs, stairsRight: 'forward' as Stairs, roof: true, banners: true, planters: true,
  lod: 'near' as 'near' | 'mid' | 'far', weather: 0.65, sun: 42, night: false,
}

const $ = (id: string) => document.getElementById(id) as HTMLInputElement

const renderer = new T.WebGLRenderer({ canvas: document.getElementById('view') as HTMLCanvasElement, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.setSize(innerWidth, innerHeight, false)
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFShadowMap
renderer.toneMapping = T.ACESFilmicToneMapping

const scene = new T.Scene()
const SKY = new T.Color(0xc7d2da)
scene.background = SKY
scene.fog = new T.Fog(SKY, 120, 420)
const camera = new T.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 900)
const controls = new OrbitControls(camera, renderer.domElement)
controls.maxPolarAngle = Math.PI * 0.495

const hemi = new T.HemisphereLight(0xbfd6f0, 0x8f8577, 1.1)
const sun = new T.DirectionalLight(0xfff0da, 3)
sun.castShadow = true
sun.shadow.mapSize.set(4096, 4096)
sun.shadow.bias = -0.0003
sun.shadow.normalBias = 0.04
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 250 })
scene.add(hemi, sun, sun.target)

const textures = createBuildingTextures()
const materials = createBuildingMaterials(renderer, { textures })

// ---------------------------------------------------------------- the road
const flat = (color: number) => new T.MeshStandardMaterial({ color, roughness: 0.95 })
const asphalt = flat(0x4d4c49), pavement = flat(0x9d968a), kerbDark = flat(0x2a2a28), kerbPale = flat(0xcfccc2), mark = flat(0xdcdad2), person = flat(0x3f5c7a)
let road: T.Group | null = null
let bridge: T.Group | null = null
let built: Overbridge

function slab(group: T.Group, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, material: T.Material) {
  const m = new T.Mesh(new T.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), material)
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
  m.castShadow = m.receiveShadow = true
  group.add(m)
}

function straightRoad() {
  const g = new T.Group()
  const half = state.width / 2, med = state.median / 2
  slab(g, -half, half, -0.3, 0, -160, 160, asphalt)
  for (const s of [-1, 1]) {
    const kerb = s * half, edge = s * (half + state.foot), far = s * (half + state.foot + 60)
    slab(g, Math.min(kerb, edge), Math.max(kerb, edge), -0.3, 0.15, -160, 160, pavement)
    slab(g, Math.min(edge, far), Math.max(edge, far), -0.3, 0.02, -160, 160, asphalt)
    for (let z = -60; z < 60; z += 1) slab(g, kerb - 0.12, kerb + 0.12, 0, 0.17, z, z + 1, (z & 1) === 0 ? kerbDark : kerbPale)
    const lane = s * (med + (half - med) / 2)
    for (let z = -150; z < 150; z += 6) slab(g, lane - 0.07, lane + 0.07, 0, 0.006, z, z + 3, mark)
  }
  if (med > 0) slab(g, -med, med, 0, 0.25, -160, 160, pavement)
  // a 1.7 m person on the footpath, for scale
  const body = new T.Mesh(new T.CapsuleGeometry(0.2, 1.3, 4, 10), person)
  body.position.set(half + state.foot * 0.5, 1.0, 3.5)
  body.castShadow = true
  g.add(body)
  return g
}

function junctionRoad() {
  const g = new T.Group()
  slab(g, -120, 120, -0.3, 0, -120, 120, asphalt)
  // footpath blocks in the four corners, where the arms land
  const inner = state.width / 2
  for (const x of [-1, 1])
    for (const z of [-1, 1]) slab(g, Math.min(x * inner, x * 90), Math.max(x * inner, x * 90), -0.3, 0.15, Math.min(z * inner, z * 90), Math.max(z * inner, z * 90), pavement)
  return g
}

// ---------------------------------------------------------------- the bridge
/** Far enough for the corner landing to stand on the footpath of both roads. */
function armLength() {
  const half = T.MathUtils.degToRad(state.cross) / 2
  return (state.width / 2 + Math.max(state.foot / 2, 1.7)) / Math.min(Math.cos(half), Math.sin(half))
}

function spec(): OverbridgeSpec {
  const common = { seed: state.seed, deckWidth: state.deck, clearance: state.clearance, roof: state.roof, banners: state.banners, planters: state.planters }
  if (state.shape === 'x') {
    const half = T.MathUtils.degToRad(state.cross) / 2
    const angles = [half, Math.PI - half, Math.PI + half, -half]
    return {
      ...common,
      footpath: state.foot,
      arms: angles.map((angle, i) => {
        // out along the two footpaths that meet at this corner, away from the junction
        const alongX = Math.cos(angle) > 0 ? 0 : Math.PI,
          alongZ = Math.sin(angle) > 0 ? Math.PI / 2 : -Math.PI / 2
        const stairs = state.xStairs === 'two' ? [alongX, alongZ] : [i % 2 ? alongZ : alongX]
        return { angle, length: armLength(), stairs }
      }),
    }
  }
  const side = (state.width - state.median) / 2
  return {
    ...common,
    road: { left: side, right: side, median: state.median, footLeft: state.foot, footRight: state.foot },
    stairsLeft: state.stairsLeft, stairsRight: state.stairsRight,
  }
}

function drop(g: T.Group | null) {
  if (!g) return
  g.removeFromParent()
  g.traverse((o) => (o as T.Mesh).geometry?.dispose())
}

function rebuild() {
  drop(road)
  drop(bridge)
  for (const l of built ? Object.values(built.lods) : []) { l.wall?.dispose(); l.cutout?.dispose() }
  built = buildOverbridge(spec())
  road = state.shape === 'x' ? junctionRoad() : straightRoad()
  bridge = makeOverbridgeMesh(built, state.lod, materials)
  scene.add(road, bridge)
  const l = built.lods[state.lod]
  document.getElementById('hud')!.textContent =
    `spans ${built.spans.map((s) => s.toFixed(1)).join(' + ')} m · ${built.bays} bays · deck ${built.deckY.toFixed(2)} m · ${l.tris.toLocaleString()} triangles`
}

function light() {
  const el = T.MathUtils.degToRad(state.sun), az = T.MathUtils.degToRad(35)
  sun.position.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).multiplyScalar(100)
  sun.intensity = state.night ? 0.12 : 3
  hemi.intensity = state.night ? 0.25 : 1.1
  SKY.set(state.night ? 0x131a26 : 0xc7d2da)
  ;(scene.fog as T.Fog).color.copy(SKY)
  materials.setSky(SKY)
  materials.setWeather(state.weather)
}

function view(name: string) {
  const w = state.width / 2 + state.foot
  const at: Record<string, [number[], number[]]> = state.shape === 'x'
    ? {
        three: [[30, 26, 36], [0, 3, 0]],
        top: [[0, 75, 30], [0, 0, 0]],
        roof: [[21, 14.5, 9], [10.5, 8, 10.5]],
        rest: [[21.5, 6.8, 18.5], [18.6, 4.2, 13.5]],
        hub: [[9, 13, 11], [0, 8, 0]],
        column: [[18.5, 3.2, 18], [14, 2.2, 13.5]],
        street: [[7, 1.8, 24], [0, 5.5, 0]],
        stair: [[26, 6, 4], [14, 3.5, 12]],
        deck: [[armLength() * 0.6 * Math.cos(T.MathUtils.degToRad(state.cross) / 2), built.deckY + 1.6, armLength() * 0.6 * Math.sin(T.MathUtils.degToRad(state.cross) / 2)], [0, built.deckY + 1, 0]],
      }
    : {
        three: [[-w - 10, 13, w + 14], [0, 4, 0]],
        street: [[5, 1.9, 22], [1, 5.5, 0]],
        stair: [[w + 9, 6, 17], [w - 3, 3.5, 3]],
        deck: [[state.width / 2 - 1, built.deckY + 1.65, 0.4], [-6, built.deckY + 1, -0.1]],
      }
  const [p, t] = at[name] ?? at.three
  camera.position.fromArray(p)
  controls.target.fromArray(t)
  controls.update()
}

for (const key of Object.keys(state) as (keyof typeof state)[]) {
  const el = $(key)
  if (!el) continue
  if (el.type === 'checkbox') el.checked = state[key] as boolean
  else el.value = String(state[key])
  const out = document.getElementById(key + '-out')
  if (out) out.textContent = el.value
  el.addEventListener('input', () => {
    const value = el.type === 'checkbox' ? el.checked : el.type === 'range' || el.type === 'number' ? Number(el.value) : el.value
    ;(state as Record<string, unknown>)[key] = value
    if (out) out.textContent = el.value
    if (key === 'weather' || key === 'sun' || key === 'night') light()
    else rebuild()
    if (key === 'shape') view('three')
  })
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]')) b.onclick = () => view(b.dataset.view!)

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
})

async function start() {
  await loadBuildingMaps(textures, (name) => BUILDING_MAPS[name])
  rebuild()
  light()
  view('three')
  renderer.setAnimationLoop(() => renderer.render(scene, camera))
  Object.assign(window, {
    fob: {
      ready: true,
      view,
      set(values: Partial<typeof state>) {
        Object.assign(state, values)
        for (const [key, value] of Object.entries(values)) {
          const el = $(key)
          if (!el) continue
          if (el.type === 'checkbox') el.checked = value as boolean
          else el.value = String(value)
          const out = document.getElementById(key + '-out')
          if (out) out.textContent = el.value
        }
        rebuild()
        light()
      },
      info: () => ({ spans: built.spans, bays: built.bays, deckY: built.deckY, tris: { near: built.lods.near.tris, mid: built.lods.mid.tris, far: built.lods.far.tris } }),
    },
  })
}
start()
