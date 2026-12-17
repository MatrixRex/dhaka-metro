// Tree Preview app: single-tree viewer + forest benchmark for the procedural tree generator.
import * as T from 'three'
import { atlas, files } from 'virtual:tree-assets'
import {
  TreeKit, SPECIES_IDS, SPECIES_LABEL, PRESETS,
  loadTreeTextures, Rng, hashSeed,
  LOD_PX, boundingRadius, projScale, screenPx, lodWeights, type LodPx,
  type AtlasMeta, type SpeciesId, type TreeAsset, type TreeSkeletonBundle, type LodStats,
} from '../../src/treegen/index'
import type { TreeTextureSet } from '../../src/treegen/textures'

// ------------------------------------------------------------------ tiny helpers

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const DEG = Math.PI / 180
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US')
const fmtK = (n: number) => (n >= 10000 ? (n / 1000).toFixed(1) + 'k' : String(n))

const FOV = 40
const MAX_UP = 45
const DEFAULT_SEEDS: Record<SpeciesId, number> = { mango: 7, krishnachura: 7, raintree: 7, coconut: 7, debdaru: 7 }
const DEFAULT_AZ: Record<SpeciesId, number> = { mango: 0.55, krishnachura: 2.15, raintree: 0.42, coconut: 0.62, debdaru: 0.5 }
const FOREST_SEEDS: Record<SpeciesId, number> = { mango: 101, krishnachura: 202, raintree: 303, coconut: 404, debdaru: 505 }
const FOREST_COUNT = 360

type Mode = 'single' | 'forest'
type LodSetting = 'auto' | 'near' | 'mid' | 'far'
const LOD_NAME = { near: 'LOD0', mid: 'LOD1', far: 'LOD2' } as const

interface State {
  mode: Mode
  species: SpeciesId
  seed: number
  lod: LodSetting
  wind: number
  sunAz: number
  sunEl: number
  wire: boolean
}

const state: State = {
  mode: 'single',
  species: 'mango',
  seed: DEFAULT_SEEDS.mango,
  lod: 'auto',
  wind: 0.6,
  sunAz: -55,
  sunEl: 40,
  wire: false,
}

interface CamPose {
  target: T.Vector3
  az: number
  el: number
  dist: number
}

const camSingle: CamPose = { target: new T.Vector3(0, 5.5, 0), az: 0.55, el: 0.07, dist: 19 }
const camForest: CamPose = { target: new T.Vector3(0, 7.4, 0), az: 0.38, el: 0.145, dist: 54 }

// after a texture drop the page reloads; this restores species, seed, mode and camera
let resumed = false
try {
  const r = JSON.parse(sessionStorage.getItem('treePreview.resume') || 'null')
  if (r) {
    Object.assign(state, r.state)
    for (const [cam, v] of [[camSingle, r.camSingle], [camForest, r.camForest]] as const) {
      cam.target.set(v.target.x, v.target.y, v.target.z); cam.az = v.az; cam.el = v.el; cam.dist = v.dist
    }
    resumed = true
    sessionStorage.removeItem('treePreview.resume')
  }
} catch { /* ignore */ }

let frozen = false
let windTime = 2.4

// ------------------------------------------------------------------ renderer / scene

const canvas = $<HTMLCanvasElement>('view')
const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.outputColorSpace = T.SRGBColorSpace
renderer.toneMapping = T.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.04
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFSoftShadowMap
renderer.info.autoReset = false

const scene = new T.Scene()
scene.fog = new T.Fog(0xbfd0e2, 70, 430)
const camera = new T.PerspectiveCamera(FOV, 16 / 9, 0.12, 2600)

const maxAniso = renderer.capabilities.getMaxAnisotropy()

// ---- sky dome
const skyUniforms = {
  uSunDir: { value: new T.Vector3(0, 1, 0) },
  uZenith: { value: new T.Color(0x3c76cf) },
  uHorizon: { value: new T.Color(0xc9dcee) },
  uGround: { value: new T.Color(0x9ca695) },
  uSunColor: { value: new T.Color(0xffe2b0) },
  uCloudOffset: { value: new T.Vector2(0.0, 0.0) },
}
const skyMat = new T.ShaderMaterial({
  uniforms: skyUniforms,
  side: T.BackSide,
  depthWrite: false,
  fog: false,
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = position;
      vec4 mv = modelViewMatrix * vec4( position, 1.0 );
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uSunDir;
    uniform vec3 uZenith;
    uniform vec3 uHorizon;
    uniform vec3 uGround;
    uniform vec3 uSunColor;
    uniform vec2 uCloudOffset;
    varying vec3 vDir;
    float hash21( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
    float vnoise( vec2 p ) {
      vec2 i = floor( p ), f = fract( p );
      f = f * f * ( 3.0 - 2.0 * f );
      return mix( mix( hash21( i ), hash21( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash21( i + vec2( 0.0, 1.0 ) ), hash21( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
    }
    float fbm( vec2 p ) {
      float s = 0.0, a = 0.5;
      for ( int i = 0; i < 4; i++ ) { s += a * vnoise( p ); p = p * 2.07 + vec2( 17.3, 9.1 ); a *= 0.5; }
      return s;
    }
    void main() {
      vec3 d = normalize( vDir );
      float h = clamp( d.y, -0.3, 1.0 );
      vec3 col = mix( uHorizon, uZenith, pow( clamp( h, 0.0, 1.0 ), 0.5 ) );
      if ( d.y < 0.0 ) col = mix( uHorizon, uGround, smoothstep( 0.0, -0.08, d.y ) );
      float sd = max( dot( d, uSunDir ), 0.0 );
      col += uSunColor * ( pow( sd, 1500.0 ) * 26.0 + pow( sd, 48.0 ) * 0.3 + pow( sd, 6.0 ) * 0.11 );
      if ( d.y > 0.004 ) {
        vec2 cuv = d.xz / ( d.y + 0.14 ) * 1.25 + uCloudOffset;
        float c = fbm( cuv );
        float cover = smoothstep( 0.5, 0.84, c ) * smoothstep( 0.0, 0.2, d.y ) * 0.6;
        vec3 cloudCol = mix( vec3( 0.78, 0.82, 0.88 ), vec3( 1.0, 0.96, 0.9 ), clamp( sd * 0.9 + 0.15, 0.0, 1.0 ) );
        col = mix( col, cloudCol, cover );
      }
      gl_FragColor = vec4( col, 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
})
const sky = new T.Mesh(new T.SphereGeometry(1200, 40, 20), skyMat)
sky.frustumCulled = false
sky.renderOrder = -10
scene.add(sky)

// ---- ground
function makeGroundTexture(): T.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#59643e'
  g.fillRect(0, 0, 512, 512)
  const r = new Rng(4242)
  const blob = (x: number, y: number, rx: number, ry: number, color: string, alpha: number) => {
    g.globalAlpha = alpha
    g.fillStyle = color
    for (let ox = -512; ox <= 512; ox += 512) {
      for (let oy = -512; oy <= 512; oy += 512) {
        g.beginPath()
        g.ellipse(x + ox, y + oy, rx, ry, r.range(0, 6.28), 0, 7)
        g.fill()
      }
    }
  }
  const cols = ['#6c7345', '#4a5634', '#77784f', '#616a40', '#6b5e46', '#525d39']
  for (let i = 0; i < 80; i++) blob(r.range(0, 512), r.range(0, 512), r.range(18, 68), r.range(12, 46), cols[Math.floor(r.next() * cols.length)], r.range(0.12, 0.3))
  for (let i = 0; i < 1100; i++) blob(r.range(0, 512), r.range(0, 512), r.range(1, 4), r.range(1, 3), r.pick(['#3d4a2b', '#89875b', '#55603a', '#736b4c']), r.range(0.2, 0.5))
  g.globalAlpha = 1
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.repeat.set(92, 92)
  tex.anisotropy = Math.min(8, maxAniso)
  tex.needsUpdate = true
  return tex
}
const groundMat = new T.MeshStandardMaterial({ map: makeGroundTexture(), roughness: 1, metalness: 0, color: 0xffffff })
const ground = new T.Mesh(new T.PlaneGeometry(700, 700), groundMat)
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)

// ---- 1.7 m person marker
function makePerson(): T.Group {
  const grp = new T.Group()
  const mat = (hex: number, rough = 0.85) => new T.MeshStandardMaterial({ color: hex, roughness: rough, metalness: 0 })
  const legMat = mat(0x2c3646), jacket = mat(0xb8503c), skin = mat(0xd7a37f), shoe = mat(0x1d1f24), hair = mat(0x2a211c)
  const add = (geo: T.BufferGeometry, m: T.Material, x: number, y: number, z: number, rz = 0) => {
    const mesh = new T.Mesh(geo, m)
    mesh.position.set(x, y, z)
    mesh.rotation.z = rz
    mesh.castShadow = true
    grp.add(mesh)
    return mesh
  }
  // legs (0 .. 0.82)
  add(new T.CapsuleGeometry(0.072, 0.66, 4, 10), legMat, -0.095, 0.44, 0)
  add(new T.CapsuleGeometry(0.072, 0.66, 4, 10), legMat, 0.095, 0.44, 0)
  add(new T.BoxGeometry(0.13, 0.08, 0.26), shoe, -0.095, 0.04, 0.045)
  add(new T.BoxGeometry(0.13, 0.08, 0.26), shoe, 0.095, 0.04, 0.045)
  // hips + torso (0.82 .. 1.42)
  add(new T.CapsuleGeometry(0.155, 0.12, 4, 12), legMat, 0, 0.88, 0)
  add(new T.CapsuleGeometry(0.175, 0.38, 4, 12), jacket, 0, 1.17, 0)
  // arms
  add(new T.CapsuleGeometry(0.052, 0.5, 4, 8), jacket, -0.245, 1.12, 0.01, -0.1)
  add(new T.CapsuleGeometry(0.052, 0.5, 4, 8), jacket, 0.245, 1.12, 0.01, 0.1)
  // neck + head + hair cap (top at ~1.70)
  add(new T.CylinderGeometry(0.05, 0.055, 0.1, 10), skin, 0, 1.44, 0)
  add(new T.SphereGeometry(0.112, 16, 12), skin, 0, 1.585, 0.005)
  const cap = add(new T.SphereGeometry(0.117, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 1.588, -0.005)
  cap.scale.set(1.0, 0.95, 1.02)
  grp.userData.height = 1.7
  return grp
}
const person = makePerson()
scene.add(person)

// ---- lights
const sun = new T.DirectionalLight(0xfff0d8, 3.4)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.bias = -0.0004
sun.shadow.normalBias = 0.035
sun.shadow.camera.near = 1
sun.shadow.camera.far = 180
scene.add(sun)
scene.add(sun.target)
const hemi = new T.HemisphereLight(0xd2e6ff, 0x77755e, 1.3)
scene.add(hemi)
// soft sky/bounce fill so shaded foliage does not crush to black
const ambient = new T.AmbientLight(0xc6d6c8, 0.5)
scene.add(ambient)

// ------------------------------------------------------------------ kit / assets

let kit: TreeKit
let texSet: TreeTextureSet
let singleGroup: T.Group
let forestGroup: T.Group

interface SingleSlot {
  asset: TreeAsset | null
  bundle: TreeSkeletonBundle | null
  key: string
  bakedAt: string
  folNear: T.Mesh
  barkNear: T.Mesh
  folMid: T.Mesh
  barkMid: T.Mesh
  far: T.Mesh
  ghostFol: T.Mesh
  ghostBark: T.Mesh
  resolved: 'near' | 'mid' | 'far'
}
let single: SingleSlot

const ghosts: { fol: T.MeshStandardMaterial; broad: T.MeshStandardMaterial; palm: T.MeshStandardMaterial } = {} as never

// ------------------------------------------------------------------ forest world

interface ForestTree {
  x: number
  z: number
  species: SpeciesId
  scale: number
  rot: number
  tilt: number
}
interface SpeciesInstances {
  species: SpeciesId
  asset: TreeAsset
  nearFol: T.InstancedMesh
  nearBark: T.InstancedMesh
  midFol: T.InstancedMesh
  midBark: T.InstancedMesh
  far: T.InstancedMesh
  trees: ForestTree[]
  cap: number
}
let forestTrees: ForestTree[] = []
let forestInst: SpeciesInstances[] = []
const forestCamera = new T.PerspectiveCamera(FOV, 16 / 9, 0.12, 2600)
const lodCounts = { near: 0, mid: 0, far: 0 }

function makeForestLayout(): ForestTree[] {
  const r = new Rng(20261216)
  const trees: ForestTree[] = []
  const minDist2 = 3.0 * 3.0
  let attempts = 0
  // a round grove (radius 4.5..40 m) so the orbiting camera can sit outside the canopy and
  // every one of the 360 trees stays in view
  while (trees.length < FOREST_COUNT && attempts < 60000) {
    attempts++
    const x = r.range(-40, 40), z = r.range(-40, 40)
    const rad = Math.hypot(x, z)
    if (rad > 40 || rad < 4.5) continue
    let ok = true
    for (const t of trees) {
      const dx = t.x - x, dz = t.z - z
      if (dx * dx + dz * dz < minDist2) { ok = false; break }
    }
    if (!ok) continue
    const p = r.next()
    const species: SpeciesId = p < 0.28 ? 'mango' : p < 0.46 ? 'krishnachura' : p < 0.64 ? 'raintree' : p < 0.82 ? 'coconut' : 'debdaru'
    trees.push({ x, z, species, scale: r.range(0.86, 1.14), rot: r.range(0, Math.PI * 2), tilt: 0 })
  }
  return trees
}

// ------------------------------------------------------------------ camera controls

function poseToCamera(cam: T.PerspectiveCamera, p: CamPose) {
  const ce = Math.cos(p.el), se = Math.sin(p.el)
  const x = p.target.x + p.dist * ce * Math.sin(p.az)
  const y = Math.max(0.35, p.target.y + p.dist * se)
  const z = p.target.z + p.dist * ce * Math.cos(p.az)
  cam.position.set(x, y, z)
  cam.lookAt(p.target)
  cam.updateMatrixWorld()
}
function activeCam(): T.PerspectiveCamera {
  return state.mode === 'forest' ? forestCamera : camera
}
function activePose(): CamPose {
  return state.mode === 'forest' ? camForest : camSingle
}

let drag: { button: number; shift: boolean; x: number; y: number } | null = null
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId)
  drag = { button: e.button, shift: e.shiftKey, x: e.clientX, y: e.clientY }
  canvas.classList.add('dragging')
  unfreeze()
})
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return
  const p = activePose()
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y
  drag.x = e.clientX
  drag.y = e.clientY
  if (drag.button === 2 || drag.shift) {
    const cam = activeCam()
    const hWorld = 2 * p.dist * Math.tan((FOV * DEG) / 2)
    const k = hWorld / canvas.clientHeight
    const right = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 0)
    const up = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 1)
    p.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k)
    if (state.mode === 'single') p.target.y = clamp(p.target.y, 0.3, 30)
  } else if (drag.button === 0) {
    p.az -= dx * 0.005
    p.el = clamp(p.el + dy * 0.004, -0.24, 1.45)
  }
})
const endDrag = (e: PointerEvent) => {
  if (drag) { drag = null; canvas.classList.remove('dragging') }
  try { canvas.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
}
canvas.addEventListener('pointerup', endDrag)
canvas.addEventListener('pointercancel', endDrag)
canvas.addEventListener('contextmenu', (e) => e.preventDefault())
canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  unfreeze()
  const p = activePose()
  p.dist = clamp(p.dist * Math.exp(e.deltaY * 0.0011), state.mode === 'forest' ? 6 : 1.6, 170)
}, { passive: false })

let pinch: { d: number } | null = null
canvas.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2) {
    pinch = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) }
    drag = null
  }
}, { passive: true })
canvas.addEventListener('touchmove', (e) => {
  if (e.touches.length === 2 && pinch) {
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
    const p = activePose()
    p.dist = clamp(p.dist * (pinch.d / Math.max(1, d)), 1.6, 170)
    pinch.d = d
    unfreeze()
  }
}, { passive: true })
canvas.addEventListener('touchend', () => { pinch = null })

function unfreeze() {
  frozen = false
}

// ------------------------------------------------------------------ sun / sky

const sunDirV = new T.Vector3()
function applySun() {
  const az = state.sunAz * DEG, el = state.sunEl * DEG
  sunDirV.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
  const focus = state.mode === 'forest' ? camForest.target : new T.Vector3(0, 0, 0)
  const dist = state.mode === 'forest' ? 90 : 70
  sun.position.copy(focus).addScaledVector(sunDirV, dist)
  sun.target.position.copy(focus)
  sun.target.updateMatrixWorld()
  const k = smooth(0.08, 0.7, Math.sin(el))
  sun.color.setRGB(1.0, lerp(0.8, 0.93, k), lerp(0.62, 0.84, k))
  sun.intensity = lerp(2.7, 3.4, k)
  hemi.intensity = lerp(1.0, 1.25, k)
  ambient.intensity = lerp(0.42, 0.58, k)
  skyUniforms.uSunDir.value.copy(sunDirV)
  skyUniforms.uHorizon.value.setRGB(lerp(0.95, 0.72, k), lerp(0.72, 0.82, k), lerp(0.55, 0.92, k)).multiplyScalar(1.0)
  const fogCol = new T.Color().setRGB(0.72 * 0.55 + 0.25 * k, 0.8 * 0.55 + 0.24 * k, 0.9 * 0.55 + 0.22 * k)
  const fog = scene.fog as T.Fog | null
  if (fog) fog.color.copy(fogCol)
  // shadow frustum
  const sc = sun.shadow.camera
  if (state.mode === 'forest') {
    const e = 56
    sc.left = -e; sc.right = e; sc.top = e; sc.bottom = -e
    if (sun.shadow.mapSize.x !== 4096) { sun.shadow.mapSize.set(4096, 4096); sun.shadow.map?.dispose(); sun.shadow.map = null }
    if (fog) { fog.near = 48; fog.far = 255 }
  } else {
    const a = single?.asset
    const e = a ? Math.max(11, Math.max(a.crown.rx, a.crown.rz) * 1.15 + 1.5, a.height * 0.62 + 1) : 13
    sc.left = -e; sc.right = e; sc.top = e; sc.bottom = -e
    if (sun.shadow.mapSize.x !== 2048) { sun.shadow.mapSize.set(2048, 2048); sun.shadow.map?.dispose(); sun.shadow.map = null }
    if (fog) { fog.near = 85; fog.far = 480 }
  }
  sc.near = 1
  sc.far = 200
  sc.updateProjectionMatrix()
}

// ------------------------------------------------------------------ single mode

function defaultSinglePose(asset: TreeAsset): CamPose {
  const asp = Math.max(0.6, camera.aspect)
  const vfov = FOV * DEG
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * asp)
  const width = 2 * Math.max(asset.crown.rx, asset.crown.rz) * 1.04
  const height = asset.height * 1.08
  const dist = Math.max(height / (2 * Math.tan(vfov / 2)), width / (2 * Math.tan(hfov / 2))) * 1.1
  return {
    target: new T.Vector3(0, asset.height * 0.47, 0),
    az: DEFAULT_AZ[asset.species],
    el: 0.075,
    dist,
  }
}

function makeSingleSlot(): SingleSlot {
  const grp = new T.Group()
  singleGroup = grp
  scene.add(grp)
  const mk = () => {
    const m = new T.InstancedMesh(new T.BufferGeometry(), undefined, 1)
    m.setMatrixAt(0, new T.Matrix4())
    m.castShadow = true
    m.receiveShadow = false
    m.frustumCulled = false
    m.visible = false
    grp.add(m)
    return m
  }
  const folNear = mk(), barkNear = mk(), folMid = mk(), barkMid = mk()
  barkNear.receiveShadow = true
  barkMid.receiveShadow = true
  folNear.customDepthMaterial = kit.materials.foliageDepth
  folMid.customDepthMaterial = kit.materials.foliageDepth
  const far = new T.InstancedMesh(new T.BufferGeometry(), undefined, 1)
  far.setMatrixAt(0, new T.Matrix4())
  far.frustumCulled = false
  far.castShadow = false
  far.receiveShadow = false
  far.visible = false
  grp.add(far)
  // shadow-only ghost of the near tree, used while the far impostor is shown
  const ghostFol: T.Mesh = mk(), ghostBark: T.Mesh = mk()
  ghostFol.material = ghosts.fol
  ghostFol.customDepthMaterial = kit.materials.foliageDepth
  ghostFol.receiveShadow = false
  ghostBark.receiveShadow = false
  return { asset: null, bundle: null, key: '', bakedAt: '', folNear, barkNear, folMid, barkMid, far, ghostFol, ghostBark, resolved: 'near' }
}

function rebuildSingleMesh() {
  const s = single
  const key = `${state.species}:${state.seed}`
  if (s.key !== key) {
    if (s.asset) {
      s.asset.near.foliage.dispose(); s.asset.near.bark.dispose()
      s.asset.mid.foliage.dispose(); s.asset.mid.bark.dispose()
    }
    const bundle = kit.makeBundle(state.species, state.seed)
    const asset = kit.buildAsset(state.species, state.seed, bundle)
    s.asset = asset
    s.bundle = bundle
    s.key = key
    s.bakedAt = ''
    s.folNear.geometry = asset.near.foliage
    s.barkNear.geometry = asset.near.bark
    s.folMid.geometry = asset.mid.foliage
    s.barkMid.geometry = asset.mid.bark
    s.ghostFol.geometry = asset.near.foliage
    s.ghostBark.geometry = asset.near.bark
    s.far.geometry = asset.far ? asset.far.geometry : s.far.geometry
    const barkNear = kit.barkMaterialFor(state.species)
    const barkMid = kit.barkMaterialFor(state.species)
    s.barkNear.material = barkNear
    s.barkMid.material = barkMid
    s.barkNear.customDepthMaterial = kit.barkDepthMaterialFor(state.species)
    s.barkMid.customDepthMaterial = kit.barkDepthMaterialFor(state.species)
    s.ghostBark.material = state.species === 'coconut' ? ghosts.palm : ghosts.broad
    s.ghostBark.customDepthMaterial = kit.barkDepthMaterialFor(state.species)
    s.folNear.material = kit.materials.foliage
    s.folMid.material = kit.materials.foliage
    // default framing only when the user changes species/seed interactively (capture overrides camera afterwards)
    // framed once on load; switching species or seed keeps the camera where the user left it
    if (!framedOnce) {
      framedOnce = true
      const pose = defaultSinglePose(asset)
      camSingle.target.copy(pose.target)
      camSingle.az = pose.az
      camSingle.el = pose.el
      camSingle.dist = pose.dist
    }
  }
  const sunKey = `${state.sunAz}|${state.sunEl}`
  if (s.asset && (!s.asset.far || s.bakedAt !== sunKey)) {
    kit.bakeImpostor(s.asset, { sun, hemi, ambient })
    s.asset.far!.geometry = s.asset.far!.geometry.clone()
    s.far.geometry = s.asset.far!.geometry
    s.far.material = s.asset.far!.material
    s.far.material.wireframe = state.wire
    s.bakedAt = sunKey
  }
}

type Weights = { near: number | null; mid: number | null; far: number | null }

/** Per-species switch sizes in pixels (see src/treegen/lod.ts); the sliders edit these live. */
const lodCfg: Record<SpeciesId, LodPx> = { ...LOD_PX }
for (const k of Object.keys(lodCfg) as SpeciesId[]) lodCfg[k] = { ...LOD_PX[k] }
let renderTextures: () => void = () => {}
let framedOnce = resumed
const LOD_KEY = 'treePreview.lod.v1'
function applyLodJson(j: Record<string, Partial<LodPx>>) {
  for (const k of Object.keys(lodCfg) as SpeciesId[]) {
    const v = j[k]
    if (v && Number.isFinite(v.near) && Number.isFinite(v.mid)) lodCfg[k] = { near: v.near!, mid: v.mid! }
  }
}
try { const raw = localStorage.getItem(LOD_KEY); if (raw) applyLodJson(JSON.parse(raw)) } catch { /* no storage */ }
const saveLocal = () => { try { localStorage.setItem(LOD_KEY, JSON.stringify(lodCfg)) } catch { /* ignore */ } }
let lastPx = 0
const pxScale = () => projScale(FOV * DEG, renderer.domElement.height)
const only = (lod: 'near' | 'mid' | 'far'): Weights => ({ near: null, mid: null, far: null, [lod]: 0 })

/** Give a geometry its per-instance fade attribute (once). */
function fadeAttr(g: T.BufferGeometry, cap: number): T.InstancedBufferAttribute {
  let a = g.getAttribute('aFade') as T.InstancedBufferAttribute | undefined
  if (!a || a.count < cap) {
    a = new T.InstancedBufferAttribute(new Float32Array(cap), 1)
    a.setUsage(T.DynamicDrawUsage)
    g.setAttribute('aFade', a)
  }
  return a
}
function setFade(g: T.BufferGeometry, i: number, v: number) {
  const a = fadeAttr(g, i + 1)
  a.setX(i, v)
  a.needsUpdate = true
}

function singleWeights(): Weights {
  if (state.lod !== 'auto') return only(state.lod)
  const a = single.asset
  if (!a) return only('near')
  const dist = Math.hypot(camera.position.x, camera.position.y - a.height * 0.45, camera.position.z)
  lastPx = screenPx(boundingRadius(a), dist, pxScale())
  return lodWeights(lastPx, lodCfg[a.species])
}

function refreshSingleVisibility() {
  const s = single
  const a = s.asset
  if (!a) return
  const w = singleWeights()
  const res: 'near' | 'mid' | 'far' = w.near !== null && w.near < 0.5 ? 'near' : w.mid !== null && Math.abs(w.mid) > 0 && (w.far === null || -w.far < 0.5) ? 'mid' : w.far !== null ? 'far' : w.mid !== null ? 'mid' : 'near'
  s.resolved = res
  setFade(a.near.foliage, 0, w.near ?? 0); setFade(a.near.bark, 0, w.near ?? 0)
  setFade(a.mid.foliage, 0, w.mid ?? 0); setFade(a.mid.bark, 0, w.mid ?? 0)
  if (a.far) setFade(s.far.geometry, 0, w.far ?? 0)
  const wind = kit.materials.wind
  s.folNear.visible = s.barkNear.visible = w.near !== null
  s.folMid.visible = s.barkMid.visible = w.mid !== null
  s.far.visible = w.far !== null && a.far !== undefined
  s.ghostFol.visible = s.ghostBark.visible = w.near === null && w.mid === null
  s.folNear.material = s.folMid.material = kit.materials.foliage
  s.barkNear.material = s.barkMid.material = kit.barkMaterialFor(a.species)
  s.ghostFol.material = ghosts.fol
  s.ghostBark.material = a.species === 'coconut' ? ghosts.palm : ghosts.broad
  wind.uWindTime.value = windTime
}

// ------------------------------------------------------------------ forest mode

function buildForest() {
  forestGroup = new T.Group()
  scene.add(forestGroup)
  forestTrees = makeForestLayout()
  const counts: Record<string, number> = {}
  for (const t of forestTrees) counts[t.species] = (counts[t.species] ?? 0) + 1
  for (const sp of SPECIES_IDS) {
    const bundle = kit.makeBundle(sp, FOREST_SEEDS[sp])
    const asset = kit.buildAsset(sp, FOREST_SEEDS[sp], bundle)
    kit.bakeImpostor(asset, { sun, hemi, ambient })
    const cap = counts[sp] ?? 0
    const trees = forestTrees.filter((t) => t.species === sp)
    const mkInst = (geo: T.BufferGeometry, mat: T.Material, shadow: boolean, depth?: T.Material) => {
      const m = new T.InstancedMesh(geo, mat, Math.max(1, cap))
      m.count = 0
      m.visible = false
      m.frustumCulled = false
      m.castShadow = shadow
      m.receiveShadow = shadow
      m.matrixAutoUpdate = false
      m.instanceMatrix.setUsage(T.DynamicDrawUsage)
      if (depth) m.customDepthMaterial = depth as T.MeshDepthMaterial
      forestGroup.add(m)
      return m
    }
    for (const g of [asset.near.foliage, asset.near.bark, asset.mid.foliage, asset.mid.bark]) fadeAttr(g, Math.max(1, cap))
    asset.far!.geometry = asset.far!.geometry.clone()
    fadeAttr(asset.far!.geometry, Math.max(1, cap))
    const farMesh = mkInst(asset.far!.geometry, asset.far!.material, false)
    farMesh.castShadow = false
    farMesh.receiveShadow = false
    const nearFol = mkInst(asset.near.foliage, kit.materials.foliage, true, kit.materials.foliageDepth)
    const nearBark = mkInst(asset.near.bark, kit.barkMaterialFor(sp), true, kit.barkDepthMaterialFor(sp))
    const midFol = mkInst(asset.mid.foliage, kit.materials.foliage, true, kit.materials.foliageDepth)
    const midBark = mkInst(asset.mid.bark, kit.barkMaterialFor(sp), true, kit.barkDepthMaterialFor(sp))
    nearFol.receiveShadow = false
    midFol.receiveShadow = false
    forestInst.push({ species: sp, asset, nearFol, nearBark, midFol, midBark, far: farMesh, trees, cap })
  }
  refreshForestLod(true)
}

const _m4 = new T.Matrix4()
const _q = new T.Quaternion()
const _v = new T.Vector3()
const _s = new T.Vector3()
const _up = new T.Vector3(0, 1, 0)

function refreshForestLod(force = false) {
  if (!forestGroup) return
  if (state.mode !== 'forest' && !force) {
    // still keep matrices valid when hidden
  }
  const camPos = forestCamera.position
  const ps = pxScale()
  lodCounts.near = 0; lodCounts.mid = 0; lodCounts.far = 0
  for (const si of forestInst) {
    const buckets: Record<'near' | 'mid' | 'far', number> = { near: 0, mid: 0, far: 0 }
    const h = si.asset.height, R = boundingRadius(si.asset), cfg = lodCfg[si.species]
    for (const t of si.trees) {
      const dx = t.x - camPos.x, dy = h * 0.45 * t.scale - camPos.y, dz = t.z - camPos.z
      const d = Math.hypot(dx, dy, dz)
      let w = state.lod === 'auto' ? lodWeights(screenPx(R * t.scale, d, ps), cfg) : only(state.lod)
      _v.set(t.x, 0, t.z)
      _q.setFromAxisAngle(_up, t.rot)
      _s.setScalar(t.scale)
      _m4.compose(_v, _q, _s)
      if (w.near !== null) {
        si.nearFol.setMatrixAt(buckets.near, _m4); si.nearBark.setMatrixAt(buckets.near, _m4)
        setFade(si.asset.near.foliage, buckets.near, w.near); setFade(si.asset.near.bark, buckets.near, w.near)
        buckets.near++
      }
      if (w.mid !== null) {
        si.midFol.setMatrixAt(buckets.mid, _m4); si.midBark.setMatrixAt(buckets.mid, _m4)
        setFade(si.asset.mid.foliage, buckets.mid, w.mid); setFade(si.asset.mid.bark, buckets.mid, w.mid)
        buckets.mid++
      }
      if (w.far !== null) {
        si.far.setMatrixAt(buckets.far, _m4)
        setFade(si.far.geometry, buckets.far, w.far)
        buckets.far++
      }
    }
    lodCounts.near += buckets.near; lodCounts.mid += buckets.mid; lodCounts.far += buckets.far
    const set = (m: T.InstancedMesh, n: number) => {
      m.count = n
      m.visible = n > 0
      if (n > 0) m.instanceMatrix.needsUpdate = true
    }
    set(si.nearFol, buckets.near)
    set(si.nearBark, buckets.near)
    set(si.midFol, buckets.mid)
    set(si.midBark, buckets.mid)
    set(si.far, buckets.far)
    if (si.asset.far) si.far.material = si.asset.far.material
  }
}

function rebakeForestImpostors() {
  if (!forestInst.length) return
  for (const si of forestInst) {
    kit.bakeImpostor(si.asset, { sun, hemi, ambient })
    si.asset.far!.geometry = si.far.geometry
    si.far.material = si.asset.far!.material
    si.far.material.wireframe = state.wire
  }
}

// ------------------------------------------------------------------ render mode (wireframe)


function applyRenderTweaks() {
  const m = kit.materials
  m.uSolid.value = state.wire ? 1 : 0
  for (const mat of [m.foliage, m.barkBroad, m.barkPalm]) {
    mat.polygonOffset = state.wire
    mat.polygonOffsetFactor = mat.polygonOffsetUnits = 1
  }
  for (const mat of [m.foliageDepth, m.barkBroadDepth, m.barkPalmDepth]) mat.wireframe = false
  if (single?.asset?.far) single.asset.far.material.wireframe = state.wire
  for (const si of forestInst) if (si.asset.far) si.asset.far.material.wireframe = state.wire
}

// ------------------------------------------------------------------ state application

function syncUI() {
  ;(document.querySelectorAll('#modeSeg button') as NodeListOf<HTMLButtonElement>).forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode))
  ;(document.querySelectorAll('#lodSeg button') as NodeListOf<HTMLButtonElement>).forEach((b) => b.classList.toggle('on', b.dataset.lod === state.lod))
  $<HTMLSelectElement>('species').value = state.species
  renderTextures()
  $<HTMLInputElement>('seed').value = String(state.seed)
  $<HTMLInputElement>('wind').value = String(state.wind)
  $('windOut').textContent = state.wind.toFixed(2)
  $<HTMLInputElement>('sunAz').value = String(state.sunAz)
  $('sunAzOut').textContent = `${state.sunAz}°`
  $<HTMLInputElement>('sunEl').value = String(state.sunEl)
  $('sunElOut').textContent = `${state.sunEl}°`
  const lc = lodCfg[state.species]
  $<HTMLInputElement>('lodNear').value = String(lc.near); $('lodNearOut').textContent = `${lc.near} px`
  $<HTMLInputElement>('lodMid').value = String(lc.mid); $('lodMidOut').textContent = `${lc.mid} px`
  $<HTMLInputElement>('wire').checked = state.wire
  $('wireLbl').classList.toggle('on', state.wire)
  for (const id of ['species', 'seed', 'seedRandom'] as const) {
    const el = $(id) as HTMLInputElement | HTMLButtonElement | HTMLSelectElement
    const singleOnly = id !== 'seedRandom'
    ;(el.parentElement as HTMLElement).style.opacity = singleOnly && state.mode === 'forest' ? '0.45' : '1'
    ;(el as HTMLInputElement).disabled = singleOnly && state.mode === 'forest'
  }
  ;(person.parentElement ? null : null)
}

function updateInfo() {
  const info = $('info')
  if (state.mode === 'single' && single?.asset) {
    const a = single.asset
    const st = a.stats
    info.innerHTML =
      `<b>${SPECIES_LABEL[a.species]}</b> · seed <b>${a.seed}</b> · height <b>${a.height.toFixed(1)} m</b> · crown <b>${(a.crown.rx * 2).toFixed(1)} m</b> wide<br>` +
      `LOD0 <b>${fmtInt(st.near)}</b> tris (${fmtInt(st.nearFoliage)} leaves / ${fmtInt(st.nearBark)} wood, ${st.nearCards} cards)<br>` +
      `LOD1 <b>${fmtInt(st.mid)}</b> tris (${fmtInt(st.midFoliage)} leaves / ${fmtInt(st.midBark)} wood, ${st.midCards} cards)<br>` +
      `LOD2 <b>${st.far || 2}</b> tris · billboard baked at runtime (16 views, 1024×1024)`
  } else if (state.mode === 'forest' && forestInst.length) {
    const lines = forestInst.map((si) => `${SPECIES_LABEL[si.species].split(' ')[0]} <b>${si.trees.length}</b> · LOD0 <b>${fmtK(si.asset.stats.near)}</b> / LOD1 <b>${fmtK(si.asset.stats.mid)}</b> tris`)
    info.innerHTML = `<b>${forestTrees.length} trees</b>, 4 shared species assets, instanced.<br>` + lines.join('<br>')
  } else {
    info.textContent = state.mode === 'forest' ? 'Building forest…' : ''
  }
}

function applyState(patch: Partial<State>, opts: { keepCamera?: boolean } = {}) {
  const prev = { ...state }
  Object.assign(state, patch)
  if (state.seed < 0 || !Number.isFinite(state.seed)) state.seed = 0
  // restore fog/sky/lights before anything calls applySun
  applyRenderTweaks()
  // mode switches
  if (prev.mode !== state.mode) {
    applySun()
  }
  const speciesChanged = prev.species !== state.species || prev.seed !== state.seed || prev.mode !== state.mode
  if (state.mode === 'single') {
    if (singleGroup) singleGroup.visible = true
    if (forestGroup) forestGroup.visible = false
    kit.wind.uWindStrength.value = state.wind
    applySun()
    rebuildSingleMesh()
    if (speciesChanged && !opts.keepCamera) {
      // camSingle already reframed in rebuildSingleMesh when the key changed
    }
    person.position.set(state.species === 'coconut' ? 2.4 : 2.9, 0, state.species === 'coconut' ? 1.1 : 1.7)
    person.visible = true
  } else {
    if (singleGroup) singleGroup.visible = false
    if (!forestGroup) {
      buildForest()
      updateInfo()
    }
    forestGroup.visible = true
    kit.wind.uWindStrength.value = state.wind
    applySun()
    person.position.set(2.6, 0, 27.6)
    person.visible = true
  }
  refreshSingleVisibility()
  refreshForestLod()
  syncUI()
  updateInfo()
  if (!opts.keepCamera) { /* camera poses live in camSingle / camForest */ }
}

// ------------------------------------------------------------------ render + loop

function resize() {
  const w = window.innerWidth, h = window.innerHeight
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  forestCamera.aspect = w / h
  forestCamera.updateProjectionMatrix()
  singleGroup && [single.folNear, single.folMid, single.far].forEach(() => void 0)
}

const pose = { fps: 60, fpsSmooth: 60, lastHud: 0, frameMs: 16 }
let lastT = performance.now()
let rafCount = 0

function sceneTriangles(): { tris: number; lodMixes: string } {
  if (state.mode === 'single' && single?.asset) {
    const st = single.asset.stats
    const res = single.resolved
    return { tris: res === 'near' ? st.near : res === 'mid' ? st.mid : st.far, lodMixes: res }
  }
  if (state.mode === 'forest') {
    let tris = 0
    for (const si of forestInst) {
      const n = (m: T.InstancedMesh) => (m.visible ? m.count : 0)
      tris += (n(si.nearFol) + n(si.nearBark)) * (si.asset.stats.near / 2) * 2
      tris += (n(si.midFol) + n(si.midBark)) * (si.asset.stats.mid / 2) * 2
      tris += n(si.far) * 2
    }
    return { tris, lodMixes: `LOD0 ${lodCounts.near} · LOD1 ${lodCounts.mid} · LOD2 ${lodCounts.far}` }
  }
  return { tris: 0, lodMixes: '' }
}

function sceneTrianglesExact(): number {
  if (state.mode === 'single' && single?.asset) {
    const st = single.asset.stats
    const res = single.resolved
    return res === 'near' ? st.near : res === 'mid' ? st.mid : st.far
  }
  let tris = 0
  for (const si of forestInst) {
    const st = si.asset.stats
    tris += si.nearFol.visible ? si.nearFol.count * st.near : 0
    tris += si.midFol.visible ? si.midFol.count * st.mid : 0
    tris += si.far.visible ? si.far.count * st.far : 0
  }
  return tris
}

function updateHud(now: number) {
  if (now - pose.lastHud < 180) return
  pose.lastHud = now
  $('fps').textContent = pose.fpsSmooth.toFixed(0)
  $('fps').classList.toggle('bad', pose.fpsSmooth < 30)
  const tris = sceneTrianglesExact()
  $('tris').textContent = fmtInt(tris)
  $('draws').textContent = String(renderer.info.render.calls)
  if (state.mode === 'single' && single?.asset) {
    $('lodres').textContent = LOD_NAME[single.resolved] + (state.lod === 'auto' ? ` (auto, ${Math.round(lastPx)} px)` : '')
    const st = single.asset.stats
    $('lodcounts').textContent = `LOD0 ${fmtInt(st.near)} · LOD1 ${fmtInt(st.mid)} · LOD2 ${st.far || 2} tris`
  } else if (state.mode === 'forest') {
    $('lodres').textContent = state.lod === 'auto' ? 'auto' : LOD_NAME[state.lod]
    $('lodcounts').textContent = `${lodCounts.near} near · ${lodCounts.mid} mid · ${lodCounts.far} far`
  } else {
    $('lodres').textContent = '—'
    $('lodcounts').textContent = '—'
  }
}

const edgeMat = new T.MeshBasicMaterial({ color: 0x0b0f0b, wireframe: true, side: T.DoubleSide, fog: false, toneMapped: false })

function renderFrame(now: number) {
  const cam = activeCam()
  if (state.mode === 'forest') {
    poseToCamera(forestCamera, camForest)
    refreshForestLod()
  } else {
    poseToCamera(camera, camSingle)
    refreshSingleVisibility()
  }
  kit.update(windTime)
  if (state.wire) kit.wind.uWindStrength.value = 0
  else kit.wind.uWindStrength.value = state.wind
  renderer.info.reset()
  renderer.render(scene, cam)
  if (state.wire) {
    // second pass: edges only, over the solid faces
    const hidden = [sky, ground, person].filter((o) => o.visible)
    for (const o of hidden) o.visible = false
    scene.overrideMaterial = edgeMat
    renderer.autoClear = false
    renderer.render(scene, cam)
    renderer.autoClear = true
    scene.overrideMaterial = null
    for (const o of hidden) o.visible = true
  }
  updateHud(now)
}

function loop(now: number) {
  requestAnimationFrame(loop)
  const dtMs = Math.max(0.1, now - lastT)
  lastT = now
  pose.frameMs = lerp(pose.frameMs, dtMs, 0.1)
  const inst = 1000 / Math.max(1, dtMs)
  pose.fpsSmooth = lerp(pose.fpsSmooth, inst, 0.08)
  pose.fps = inst
  if (!frozen) {
    windTime += Math.min(0.05, dtMs / 1000)
    rafCount++
  }
  renderFrame(now)
}

// ------------------------------------------------------------------ UI wiring

function wireUI() {
  ;(document.querySelectorAll('#modeSeg button') as NodeListOf<HTMLButtonElement>).forEach((b) => b.addEventListener('click', () => applyState({ mode: b.dataset.mode as Mode })))
  ;(document.querySelectorAll('#lodSeg button') as NodeListOf<HTMLButtonElement>).forEach((b) => b.addEventListener('click', () => { unfreeze(); applyState({ lod: b.dataset.lod as LodSetting }) }))
  $<HTMLSelectElement>('species').addEventListener('change', (e) => {
    unfreeze()
    const sp = (e.target as HTMLSelectElement).value as SpeciesId
    applyState({ species: sp, seed: DEFAULT_SEEDS[sp] === state.seed ? state.seed : state.seed })
  })
  $<HTMLInputElement>('seed').addEventListener('change', (e) => { unfreeze(); applyState({ seed: Math.floor(Number((e.target as HTMLInputElement).value) || 0) }) })
  $('seedRandom').addEventListener('click', () => { unfreeze(); applyState({ seed: Math.floor(Math.random() * 99999) }) })
  for (const [id, key] of [['lodNear', 'near'], ['lodMid', 'mid']] as const) {
    $<HTMLInputElement>(id).addEventListener('input', (e) => {
      lodCfg[state.species][key] = Number((e.target as HTMLInputElement).value)
      $(id + 'Out').textContent = `${lodCfg[state.species][key]} px`
      saveLocal()
    })
  }
  $('lodSave').addEventListener('click', () => {
    saveLocal()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(lodCfg, null, 2) + '\n'], { type: 'application/json' }))
    a.download = 'lod.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  })
  // ---- texture drop slots for the selected tree (need the local server: npm run tree-editor)
  const SLOTS: Record<SpeciesId, [string, string][]> = {
    mango: [['mango', 'Foliage'], ['bark-broadleaf', 'Bark (all broadleaf)']],
    krishnachura: [['krishnachura', 'Foliage: flowered'], ['krishnachura-green', 'Foliage: green'], ['bark-broadleaf', 'Bark (all broadleaf)']],
    raintree: [['raintree', 'Foliage'], ['bark-broadleaf', 'Bark (all broadleaf)']],
    debdaru: [['debdaru', 'Foliage'], ['bark-broadleaf', 'Bark (all broadleaf)']],
    coconut: [['coconut', 'Frond'], ['bark-palm', 'Bark (palm)']],
  }
  const served = location.protocol.startsWith('http')
  const dropMsg = $('dropMsg')
  let shownFor = ''
  let tpl = ''
  let topview = ''
  let frond = ''
  renderTextures = () => {
    if (shownFor === state.species) return
    shownFor = state.species
    const name = SPECIES_LABEL[state.species]
    $('texTitle').textContent = `Textures: ${name}`
    $('drops').innerHTML = ''
    dropMsg.textContent = served ? '' : 'Open this page through the server to enable drops: npm run tree-editor'
    $<HTMLInputElement>('pSpecies').value = name
    $('promptTitle').textContent = `Gemini prompt for ${name}`
    for (const [slot, label] of SLOTS[state.species]) {
      const el = document.createElement('div')
      el.className = 'drop'
      el.innerHTML = `<span>${label}</span>`
      if (served) el.style.backgroundImage = `url(/tex/${slot}?t=${Date.now()})`
      $('drops').appendChild(el)
      if (!served) continue
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over') })
      el.addEventListener('dragleave', () => el.classList.remove('over'))
      el.addEventListener('drop', async (e) => {
        e.preventDefault(); el.classList.remove('over')
        const f = e.dataTransfer?.files?.[0]
        if (!f) return
        el.classList.add('busy'); dropMsg.textContent = `${label}: repacking...`
        try {
          const r = await (await fetch(`/api/texture?slot=${slot}`, { method: 'POST', body: f })).json()
          if (!r.ok) { dropMsg.textContent = `${label}: failed at ${r.step ?? 'upload'}\n${String(r.log ?? '').slice(-400)}`; el.classList.remove('busy'); return }
          sessionStorage.setItem('treePreview.resume', JSON.stringify({ state, camSingle, camForest }))
          location.reload()
        } catch { dropMsg.textContent = `${label}: the editor server is not running. Start it with: npm run tree-editor`; el.classList.remove('busy') }
      })
    }
  }
  if (served) {
    $('promptBox').classList.add('on')
    fetch('/api/prompt').then((r) => r.json()).then((j) => { tpl = j.template; topview = j.topview; frond = j.frond }).catch(() => { /* ignore */ })
    $('pCopy').addEventListener('click', async () => {
      const v = (id: string, tag: string) => { const x = $<HTMLInputElement>(id).value.trim(); return x || tag }
      // flat leaf fans need the picture seen from above, not from the side
      let base = tpl.replaceAll('\r\n', '\n')
      const a = base.indexOf('COMPOSITION (strict)'), b = base.indexOf('BACKGROUND (strict)')
      // standing cards (mango) want the side view, hanging sprigs (debdaru) one narrow twig
      const view = PRESETS[state.species].card.spray?.view
      const block = view === 'top' ? topview : view === 'frond' ? frond : ''
      if (block && a >= 0 && b > a) base = base.slice(0, a) + block.replaceAll('\r\n', '\n') + '\n\n' + base.slice(b)
      const out = base.replaceAll('{SPECIES}', v('pSpecies', '{SPECIES}')).replaceAll('{SIZE}', v('pSize', '{SIZE}'))
        .replaceAll('{LEAVES}', v('pLeaves', '{LEAVES}')).replaceAll('{EXTRAS}', v('pExtras', '{EXTRAS}'))
        .replaceAll('{BARK}', v('pBark', '{BARK}'))
      try { await navigator.clipboard.writeText(out); dropMsg.textContent = 'Prompt copied.' } catch { dropMsg.textContent = 'Copy failed (clipboard blocked).' }
    })
  }
  renderTextures()
  // a drop anywhere else must not navigate the page to the image
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', (e) => e.preventDefault())
  $<HTMLInputElement>('age').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value)
    kit.materials.uAgeVar.value = v
    $('ageOut').textContent = v.toFixed(2)
  })
  $('lodLoad').addEventListener('click', () => $('lodFile').click())
  $<HTMLInputElement>('lodFile').addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]
    if (!f) return
    try { applyLodJson(JSON.parse(await f.text())); saveLocal(); syncUI() } catch { /* bad file */ }
    ;(e.target as HTMLInputElement).value = ''
  })
  $('lodReset').addEventListener('click', () => {
    for (const k of Object.keys(lodCfg) as SpeciesId[]) lodCfg[k] = { ...LOD_PX[k] }
    saveLocal(); syncUI()
  })
  $<HTMLInputElement>('wind').addEventListener('input', (e) => { unfreeze(); applyState({ wind: Number((e.target as HTMLInputElement).value) }) })
  $<HTMLInputElement>('sunAz').addEventListener('input', (e) => {
    unfreeze()
    applyState({ sunAz: Number((e.target as HTMLInputElement).value), }, { keepCamera: true })
    if (state.mode === 'single') { kit.bakeImpostor(single.asset!, { sun, hemi, ambient }); single.far.material = single.asset!.far!.material; single.asset!.far!.material.wireframe = state.wire }
    else { rebakeForestImpostors() }
  })
  $<HTMLInputElement>('sunEl').addEventListener('input', (e) => {
    unfreeze()
    applyState({ sunEl: Number((e.target as HTMLInputElement).value) }, { keepCamera: true })
    if (state.mode === 'single') { kit.bakeImpostor(single.asset!, { sun, hemi, ambient }); single.far.material = single.asset!.far!.material; single.asset!.far!.material.wireframe = state.wire }
    else { rebakeForestImpostors() }
  })
  $<HTMLInputElement>('wire').addEventListener('change', (e) => { unfreeze(); applyState({ wire: (e.target as HTMLInputElement).checked }) })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'h' || e.key === 'H') {
      for (const id of ['panel', 'hud', 'hint']) $(id).classList.toggle('hidden')
    }
  })
  window.addEventListener('resize', resize)
  $<HTMLInputElement>('aoView').addEventListener('change', (e) => { kit.materials.uAoView.value = (e.target as HTMLInputElement).checked ? 1 : 0 })
}

// sun slider handlers: bake impostors only on release (change) to keep dragging smooth
function wireSunBakeOnRelease() {
  for (const id of ['sunAz', 'sunEl'] as const) {
    $<HTMLInputElement>(id).addEventListener('change', () => {
      if (state.mode === 'single' && single?.asset) rebakeSingleImpostor()
      else if (state.mode === 'forest') rebakeForestImpostors()
    })
  }
}

function rebakeSingleImpostor() {
  const s = single
  if (!s.asset) return
  kit.bakeImpostor(s.asset, { sun, hemi, ambient })
  s.asset.far!.geometry = s.asset.far!.geometry.clone()
  s.far.geometry = s.asset.far!.geometry
  s.far.material = s.asset.far!.material
  s.far.material.wireframe = state.wire
  s.bakedAt = `${state.sunAz}|${state.sunEl}`
}

// ------------------------------------------------------------------ API for automated stills / verification

function snapshot() {
  const gpu = (() => {
    try {
      const gl = renderer.getContext()
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    } catch { return 'unknown' }
  })()
  const s = single
  const out: Record<string, unknown> = {
    mode: state.mode,
    species: state.species,
    seed: state.seed,
    lodSetting: state.lod,
    resolvedLod: state.mode === 'single' ? s?.resolved : 'mixed',
    triangles: sceneTrianglesExact(),
    gpuTriangles: renderer.info.render.triangles,
    drawCalls: renderer.info.render.calls,
    fps: Number(pose.fpsSmooth.toFixed(1)),
    forestCounts: { ...lodCounts },
    gpu,
    stats: s?.asset ? { near: s.asset.stats.near, mid: s.asset.stats.mid, far: s.asset.stats.far || 2, nearFoliage: s.asset.stats.nearFoliage, nearBark: s.asset.stats.nearBark, midFoliage: s.asset.stats.midFoliage, midBark: s.asset.stats.midBark, nearCards: s.asset.stats.nearCards, midCards: s.asset.stats.midCards, height: +s.asset.height.toFixed(2), crownRadius: +Math.max(s.asset.crown.rx, s.asset.crown.rz).toFixed(2) } : null,
    forestInstances: forestInst.map((si) => ({ species: si.species, trees: si.trees.length, near: si.asset.stats.near, mid: si.asset.stats.mid, far: 2 })),
    placeholderTextures: Object.values((atlas as AtlasMeta).cells).filter((c) => c.placeholder).map((c) => c.kind),
  }
  return out
}

;(window as unknown as Record<string, unknown>).__treeDbg = () => ({ renderer, single, kit, THREE: T })

interface CaptureOpts {
  state?: Partial<State>
  camera?: { az?: number; el?: number; dist?: number; target?: [number, number, number] }
  windTime?: number
}

;(window as unknown as Record<string, unknown>).treePreview = {
  ready: false,
  state,
  atlas,
  applyState: (patch: Partial<State>, opts?: { keepCamera?: boolean }) => applyState(patch, opts),
  setCamera: (c: { az?: number; el?: number; dist?: number; target?: [number, number, number] }) => {
    const p = activePose()
    if (c.az !== undefined) p.az = c.az
    if (c.el !== undefined) p.el = c.el
    if (c.dist !== undefined) p.dist = c.dist
    if (c.target) p.target.set(c.target[0], c.target[1], c.target[2])
  },
  defaultCamera: (mode: Mode, species?: SpeciesId) => {
    if (mode === 'forest') return { az: camForest.az, el: camForest.el, dist: camForest.dist, target: camForest.target.toArray() }
    const a = single.asset
    if (!a) return null
    const p = defaultSinglePose(a)
    return { az: p.az, el: p.el, dist: p.dist, target: p.target.toArray() }
  },
  capture: async (opts: CaptureOpts) => {
    frozen = true
    if (opts.state) {
      const prevKey = `${state.species}:${state.seed}`
      applyState(opts.state, { keepCamera: true })
      // for species/seed changes without an explicit camera, keep the existing camera
      void prevKey
    }
    if (opts.camera) {
      const p = activePose()
      const c = opts.camera
      if (c.az !== undefined) p.az = c.az
      if (c.el !== undefined) p.el = c.el
      if (c.dist !== undefined) p.dist = c.dist
      if (c.target) p.target.set(c.target[0], c.target[1], c.target[2])
    }
    windTime = opts.windTime ?? 2.4
    kit.update(windTime)
    // two warm-up frames so shaders/textures are compiled, then a settled frame
    for (let i = 0; i < 3; i++) {
      await new Promise<void>((res) => requestAnimationFrame(() => res()))
      renderFrame(performance.now())
    }
    return snapshot()
  },
  /** median GPU time of the main render, from timer queries */
  gpuMs: async (frames = 60) => {
    const gl = renderer.getContext() as WebGL2RenderingContext
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    if (!ext) return null
    const next = () => new Promise<void>((res) => requestAnimationFrame(() => res()))
    const times: number[] = []
    frozen = true
    for (let i = 0; i < frames; i++) {
      await next()
      const q = gl.createQuery()!
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
      renderFrame(performance.now())
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await next()
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) times.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6)
      gl.deleteQuery(q)
    }
    frozen = false
    times.sort((a, b) => a - b)
    return times[times.length >> 1]
  },
  measureFps: async (ms: number) => {
    frozen = false
    let frames = 0
    const t0 = performance.now()
    let last = t0
    let worst = 0
    let worstAvg = 0
    await new Promise<void>((res) => {
      const tick = (now: number) => {
        const d = now - last
        last = now
        frames++
        if (frames > 5) { worst = Math.max(worst, d); worstAvg = Math.max(worstAvg, pose.frameMs) }
        if (now - t0 < ms) requestAnimationFrame(tick)
        else res()
      }
      requestAnimationFrame(tick)
    })
    const elapsed = (performance.now() - t0) / 1000
    return { fps: frames / elapsed, frames, elapsed: +elapsed.toFixed(2), avgFrameMs: +(pose.frameMs).toFixed(2), worstFrameMs: +worst.toFixed(1), gpuFrameMsEstimate: +(1000 / pose.fpsSmooth).toFixed(2) }
  },
}

// ------------------------------------------------------------------ boot

async function boot() {
  const loading = $('loading')
  try {
    const atlasMeta = atlas as AtlasMeta
    texSet = await loadTreeTextures(files, maxAniso)
    kit = new TreeKit(renderer, atlasMeta, texSet, { translucent: 0.35, roughness: 0.78, normalStrength: 0.85 })
    // shadow-only ghost materials for the far single-tree preview
    ghosts.fol = kit.materials.foliage.clone()
    ghosts.fol.colorWrite = false
    ghosts.fol.depthWrite = false
    ghosts.fol.customDepthMaterial = kit.materials.foliageDepth
    ghosts.broad = kit.materials.barkBroad.clone()
    ghosts.broad.colorWrite = false
    ghosts.broad.depthWrite = false
    ghosts.palm = kit.materials.barkPalm.clone()
    ghosts.palm.colorWrite = false
    ghosts.palm.depthWrite = false
    single = makeSingleSlot()
    wireUI()
    wireSunBakeOnRelease()
    resize()
    applyState({}, { keepCamera: true })
    renderFrame(performance.now())
    const t = (window as unknown as { treePreview: { ready: boolean } }).treePreview
    t.ready = true
    loading.classList.add('done')
    requestAnimationFrame((now) => { lastT = now; loop(now) })
  } catch (err) {
    console.error('Tree preview failed to start:', err)
    $('loadingText').textContent = 'Failed to start: ' + String(err)
  }
}

void boot()
