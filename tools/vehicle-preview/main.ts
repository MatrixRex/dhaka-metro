import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Fleet, loadVehicleMaterials, type FleetItem } from '../../src/vehiclegen/index.ts'
import { SPECS, mulberry32, samplePalette } from '../../src/vehiclegen/specs.ts'
import { VEHICLE_TYPES, type VehicleType, type Lod, type Palette } from '../../src/vehiclegen/types.ts'

declare global {
  interface Window {
    assets: Record<string, string>
    inspectVehicle: typeof inspectVehicle
  }
}
const input = (id: string) => document.getElementById(id) as HTMLInputElement
const val = (id: string) => Number(input(id).value)
const check = (id: string) => input(id).checked
const main = document.querySelector('main')!
const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFShadowMap
main.prepend(renderer.domElement)
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(31, 1, 0.04, 650)
const controls = new OrbitControls(camera, renderer.domElement)
controls.maxPolarAngle = Math.PI * 0.496
controls.minDistance = 0.49
controls.maxDistance = 132
const sun = new T.Vector3()
const key = new T.DirectionalLight(0xffedd6, 2.08)
key.castShadow = true
key.shadow.mapSize.set(2048, 2048)
key.shadow.normalBias = 0.009
key.shadow.bias = -0.00016
key.shadow.radius = 3
scene.add(key, new T.HemisphereLight(0xecf5ff, 0xb1a28e, 1.58))
const sky = new T.Color('#d2dde3')
scene.background = sky
scene.fog = new T.Fog(sky, 16, 94)

const ground = new T.Mesh(
  new T.PlaneGeometry(1200, 1200),
  new T.MeshStandardMaterial({ color: '#afb5b5', roughness: 0.98 }),
)
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)
function pavement() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const ctx = c.getContext('2d')!,
    im = ctx.createImageData(512, 512),
    rng = mulberry32(315)
  for (let i = 0; i < im.data.length; i += 4) {
    const v = 184 + rng() * 71
    im.data[i] = im.data[i + 1] = im.data[i + 2] = v
    im.data[i + 3] = 255
  }
  ctx.putImageData(im, 0, 0)
  const t = new T.CanvasTexture(c)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.repeat.set(300, 300)
  t.anisotropy = 4
  return t
}
ground.material.map = pavement()
const road = new T.Group()
function markings(color: string, positions: number[][]) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ color }), positions.length)
  positions.forEach(([x, y, z, w, h, d], i) =>
    mesh.setMatrixAt(i, new T.Matrix4().makeScale(w, h, d).setPosition(x, y, z)),
  )
  road.add(mesh)
}
const lanes: number[][] = [],
  median: number[][] = [],
  dark: number[][] = []
for (const s of [-1, 1]) {
  lanes.push([s * 10.76, 0.003, 0, 0.12, 0.005, 520])
  for (let z = -260; z < 260; z += 6) for (const x of [3.91, 7.27]) lanes.push([s * x, 0.003, z, 0.117, 0.005, 2.88])
  for (let z = -260; z < 260; z += 1.4)
    (Math.round(z / 1.4) % 2 ? median : dark).push([s * 11.25, 0.13, z, 0.66, 0.26, 1.4])
}
for (let i = -195; i < 195; i++) (i % 2 ? median : dark).push([0, 0.159, i * 1.38, 0.83, 0.318, 1.38])
markings('#dbded8', lanes)
markings('#e5b436', median)
markings('#242927', dark)
markings(
  '#99998f',
  [-1, 1].map((s) => [s * 17, 0.076, 0, 11, 0.15, 520]),
)
scene.add(road)

const marker = new T.Group()
const markMat = new T.MeshStandardMaterial({ color: '#38675e' })
function limb(x: number, y: number, w: number, h: number, angle = 0) {
  const mesh = new T.Mesh(new T.CapsuleGeometry(w, h - 2 * w, 5, 12), markMat)
  mesh.position.set(x, y, 0)
  mesh.rotation.z = angle
  mesh.castShadow = true
  marker.add(mesh)
}
limb(0, 1.595, 0.099, 0.21)
limb(0, 1.157, 0.168, 0.684)
for (const s of [-1, 1]) {
  limb(s * 0.101, 0.469, 0.081, 0.95, -s * 0.05)
  limb(s * 0.232, 1.136, 0.059, 0.622, s * 0.125)
}
scene.add(marker)
let fleet: Fleet,
  street = false,
  items: FleetItem[] = [],
  bounds: number[] = []
let last = performance.now(),
  sample = last,
  frames = 0,
  dirty = true
const current = () => input('type').value as VehicleType
const paletteKeys = ['body', 'stripe', 'trim'] as const
function palette(p: Palette) {
  const vec = (s: string) => new T.Color(s).toArray() as [number, number, number]
  return { body: vec(p.body), stripe: vec(p.stripe), trim: vec(p.trim) }
}
for (const type of VEHICLE_TYPES) {
  const opt = document.createElement('option')
  opt.value = type
  opt.textContent = SPECS[type].label
  input('type').append(opt)
}
function resize() {
  camera.aspect = main.clientWidth / main.clientHeight
  camera.updateProjectionMatrix()
  renderer.setSize(main.clientWidth, main.clientHeight, false)
}
window.addEventListener('resize', resize)
function cameraView(view = 'front') {
  const { L, H, W } = SPECS[current()].dims
  const h = Math.max(H, 1.83)
  const side = view === 'side',
    rear = view === 'back'
  const dir = new T.Vector3(side ? 1 : 0.806, side ? 0.048 : 0.265, side ? 0 : rear ? -0.755 : 0.755).normalize()
  const width = side ? L : L * dir.x + W * Math.abs(dir.z)
  const zoom = Math.max((width + 0.12) / camera.aspect, h + Math.abs(dir.y) * L * 0.56) * 1.25
  const d = zoom / (2 * Math.tan((camera.fov * Math.PI) / 360)) + (side ? W * 0.51 : L * 0.249)
  controls.target.set(0, h * 0.49, 0)
  camera.position.copy(controls.target).addScaledVector(dir, d * (check('marker') ? 1.18 : 1))
  if (street) {
    controls.target.set(0, 0.71, 0)
    camera.position.set(side ? 26 : 8.7, side ? 5 : 6.45, rear ? -18 : 18)
  }
  controls.update()
}
function defaults() {
  const spec = SPECS[current()]
  input('weather').value = String(Math.round(spec.defaultWeather * 100))
  input('damage').value = '31'
  for (const key of paletteKeys) input(key).value = spec.palettes[0][key]
  const { L, W, H } = spec.dims
  input('dim').textContent = [L, W, H].map((n) => n.toFixed(2)).join(' × ') + ' m'
}
function update() {
  input('traffic').style.display = street ? 'flex' : 'none'
  for (const name of ['weather', 'damage', 'angle']) {
    input(name).previousElementSibling!.querySelector('output')!.textContent =
      val(name) + (name === 'angle' ? '°' : '%')
  }
  for (const key of ['street', 'single']) input(key).classList.toggle('active', street === (key === 'street'))
  const a = (val('angle') * Math.PI) / 180
  sun.set(Math.sin(a), 0.959, Math.cos(a)).normalize()
  key.position.copy(sun).multiplyScalar(street ? 68 : 19)
  const extent = street ? 33 : Math.max(3.45, SPECS[current()].dims.L * 0.8)
  Object.assign(key.shadow.camera, {
    left: -extent,
    right: extent,
    top: extent,
    bottom: -extent,
    near: 0.1,
    far: street ? 142 : 52,
  })
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.normalBias = street ? 0.038 : 0.007
  ground.material.color.set(street ? '#626566' : '#b7baba')
  road.visible = street
  marker.visible = check('marker')
  if (street) marker.position.set(11.86, 0.15, 4)
  for (const m of Object.values(fleet.materials)) m.wireframe = check('wire')
  const seed = val('seed'),
    rng = mulberry32(seed),
    selected = palette({ body: input('body').value, stripe: input('stripe').value, trim: input('trim').value })
  const previous = street && items.length === 300 && items[0].seed === seed ? items : undefined
  items = []
  bounds = []
  for (let lane = 0; lane < (street ? 6 : 1); lane++) {
    let z = 0
    const start = items.length
    for (let i = 0; i < (street ? 50 : 1); i++) {
      const type = street ? VEHICLE_TYPES[Math.floor(rng() * VEHICLE_TYPES.length)] : current()
      const spec = SPECS[type],
        id = seed + items.length
      const color = type === current() && (!street || i % 3 === 0) ? selected : palette(samplePalette(spec, id))
      const wear = street
        ? Math.min(1, spec.defaultWeather * (0.45 + rng()) * (val('weather') / 52))
        : val('weather') * 0.01
      const damage = street
        ? spec.maxDamage * Math.min(1, (rng() ** 1.45 * val('damage')) / 31)
        : spec.maxDamage * val('damage') * 0.01
      z += spec.dims.L / 2
      items.push({
        type,
        lod: 0,
        x: street ? (lane - 2.5) * 3.36 + Math.sign(lane - 2.5) * 0.55 : 0,
        y: 0,
        z: street ? z : 0,
        heading: street && lane < 3 ? Math.PI : 0,
        ...color,
        seed: id,
        lights: +check('lights'),
        weather: wear,
        damage,
      })
      z += spec.dims.L / 2 + 1.2 + rng() * 2.6
    }
    bounds.push(z)
    if (street) for (const v of items.slice(start)) v.z -= z / 2
  }
  if (previous) items.forEach((v, i) => (v.z = previous[i].z))
  input('count').textContent = String(items.length)
  input('count').nextSibling!.textContent = street ? ' vehicles' : ' vehicle'
  dirty = true
}
function mode(on: boolean) {
  street = on
  update()
  cameraView()
}
function tick(now: number) {
  const dt = Math.min(0.08, (now - last) * 0.001)
  last = now
  const moving = street && check('move')
  const lod = val('lod')
  let refresh = dirty || moving
  for (let i = 0; i < items.length; i++) {
    const v = items[i],
      lane = Math.floor(i / 50)
    if (moving) {
      const n = bounds[lane],
        speed = [1.28, 0, 0.76, 0.873, 0, 1.38][lane]
      v.z += speed * dt * (lane < 3 ? -1 : 1)
      if (v.z > n * 0.5) v.z -= n
      if (v.z < -n * 0.5) v.z += n
    }
    const d = Math.hypot(camera.position.x - v.x, camera.position.y, camera.position.z - v.z)
    const next = (lod >= 0 ? lod : !street ? 0 : d < 12 ? 0 : d < 34 ? 1 : 2) as Lod
    if (next !== v.lod) {
      v.lod = next
      refresh = true
    }
  }
  if (refresh) fleet.update(items)
  dirty = false
  if (marker.visible && !street) {
    // Keep the scale figure clear of the body as the camera orbits.
    const yaw = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z)
    const { W, L } = SPECS[current()].dims
    const rightX = Math.cos(yaw),
      rightZ = -Math.sin(yaw)
    const span = Math.abs(rightX) * W * 0.5 + Math.abs(rightZ) * L * 0.5 + 0.52
    marker.position.set(span * rightX, 0, span * rightZ)
    marker.rotation.y = yaw
  }
  renderer.render(scene, camera)
  frames++
  if (now - sample >= 600) {
    input('fps').textContent = ((frames * 1000) / (now - sample)).toFixed(1)
    frames = 0
    sample = now
  }
  input('calls').textContent = String(renderer.info.render.calls)
  input('tris').textContent = renderer.info.render.triangles.toLocaleString('en')
  requestAnimationFrame(tick)
}
function inspectVehicle(type: VehicleType | 'street', view: string, damaged: boolean, capture = true) {
  document.body.classList.toggle('capture', capture)
  resize()
  input('type').value = type === 'street' ? 'city-bus' : type
  defaults()
  if (type !== 'street') {
    input('weather').value = damaged ? '95' : '0'
    input('damage').value = damaged ? '93' : '0'
  }
  mode(type === 'street')
  cameraView(view)
}
async function start() {
  const assets = window.assets
  fleet = new Fleet(await loadVehicleMaterials(sun, assets.font, (n) => assets[n]), 300)
  scene.add(fleet)
  for (const id of ['single', 'street']) input(id).onclick = () => mode(id === 'street')
  for (const id of ['home', 'side', 'back']) input(id).onclick = () => cameraView(id)
  input('next').onclick = () => {
    input('seed').value = String((val('seed') + 1) % 100000)
    const p = samplePalette(SPECS[current()], val('seed'))
    for (const key of paletteKeys) input(key).value = '#' + new T.Color(p[key]).getHexString()
    update()
  }
  document.querySelector('aside')!.addEventListener('input', (e) => {
    if (e.target === input('type')) {
      defaults()
      cameraView()
    }
    if (e.target === input('marker')) cameraView()
    if (e.target === input('seed')) {
      const p = samplePalette(SPECS[current()], val('seed'))
      for (const key of paletteKeys) input(key).value = '#' + new T.Color(p[key]).getHexString()
    }
    update()
  })
  resize()
  defaults()
  mode(false)
  window.inspectVehicle = inspectVehicle
  input('load').hidden = true
  requestAnimationFrame(tick)
}
start().catch((e) => {
  input('load').textContent = String(e)
  console.error(e)
})
