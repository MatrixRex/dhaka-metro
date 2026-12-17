// Building Preview: offline interactive viewer for the modular generic-building generator.
// Single-building inspector (family, seed, floors, footprint shape) plus a 60-building street block,
// LOD selector, sun/weathering controls, wireframe, stats readout and 1.7 m person marker.
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import {
  BuildingKit,
  BuildingBatch,
  makeBuildingMesh,
  rectFootprint,
  lFootprint,
  chamferFootprint,
  ngonFootprint,
  FAMILIES,
  FAMILY_IDS,
  Rng,
  hashSeed,
  LAYER,
  type BuildingSpec,
  type FamilyId,
  type FootprintPoint,
  type BuiltBuilding,
  type BuildingLod,
  loadBuildingMaps,
} from '../../src/buildinggen/index'

declare const BUILDING_MAPS: Record<string, string>
type Mode = 'single' | 'block'
type LodChoice = 'auto' | BuildingLod
type Shape = 'rect' | 'chamfer' | 'L' | 'hex'

interface State {
  mode: Mode
  type: FamilyId
  seed: number
  floors: number
  width: number
  depth: number
  shape: Shape
  lod: LodChoice
  sunAz: number
  sunEl: number
  weather: number
  wire: boolean
  person: boolean
}

interface CamSpec {
  target: [number, number, number]
  dist: number
  az: number
  el: number
}

const state: State = {
  mode: 'single',
  type: 'tiled-grille',
  seed: 7,
  floors: 5,
  width: 14,
  depth: 14,
  shape: 'rect',
  lod: 'auto',
  sunAz: -50,
  sunEl: 42,
  weather: 0.75,
  wire: false,
  person: true,
}

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E

// ---------------------------------------------------------------- renderer / scene

const canvas = $<HTMLCanvasElement>('view')
const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.setSize(window.innerWidth, window.innerHeight, false)
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFShadowMap
renderer.shadowMap.autoUpdate = false
renderer.toneMapping = T.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.02
renderer.outputColorSpace = T.SRGBColorSpace

const gl = renderer.getContext()
const dbg = gl.getExtension('WEBGL_debug_renderer_info')
const gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown'

const scene = new T.Scene()
const HORIZON = 0xc7d2da
scene.fog = new T.Fog(0xc3ced8, 62, 390)

// Match the horizon to the fog and keep it level when the camera orbits.
const sky = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
  depthWrite: false,
  depthTest: false,
  uniforms: { horizon: { value: scene.fog.color }, zenith: { value: new T.Color(0x4f7fb4) } },
  vertexShader: `
    varying vec3 vRay;
    void main() {
      vec3 ray = vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.0);
      vRay = ray * mat3(viewMatrix);
      gl_Position = vec4(position.xy, 1.0, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 horizon;
    uniform vec3 zenith;
    varying vec3 vRay;
    void main() {
      float t = smoothstep(0.0, 0.44, normalize(vRay).y);
      gl_FragColor = vec4(mix(horizon, zenith, sqrt(t)), 1.0);
      #include <colorspace_fragment>
    }
  `,
}))
sky.frustumCulled = false
sky.renderOrder = -100
scene.add(sky)

const camera = new T.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 900)
camera.position.set(-12, 10, 24)

const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.08
controls.minDistance = 3
controls.maxDistance = 360
controls.maxPolarAngle = Math.PI * 0.495
controls.target.set(0, 5, 0)

// lights
const hemi = new T.HemisphereLight(0xbfd6f0, 0x8f8577, 1.05)
scene.add(hemi)
const ambient = new T.AmbientLight(0x8a94a0, 0.22)
scene.add(ambient)
const sun = new T.DirectionalLight(0xfff0da, 3.15)
sun.castShadow = true
sun.shadow.mapSize.set(4096, 4096)
sun.shadow.bias = -0.00035
sun.shadow.normalBias = 0.05
sun.shadow.radius = 2.2
sun.shadow.camera.near = 1
sun.shadow.camera.far = 520
scene.add(sun)
scene.add(sun.target)

const kit = new BuildingKit(renderer)
kit.setSky(HORIZON)
// anisotropy for the building array textures
{
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  kit.materials.textures.albedo.anisotropy = aniso
  kit.materials.textures.normal.anisotropy = aniso
}

// ---------------------------------------------------------------- shared ground textures (sliced from the kit's array layers)

const albedoImg = kit.materials.textures.albedo.image as unknown as { data: Uint8Array; width: number; height: number }
function layerTexture(layer: number, wrap = true): T.DataTexture {
  const S = albedoImg.width
  const src = albedoImg.data
  const out = new Uint8Array(S * S * 4)
  out.set(src.subarray(layer * S * S * 4, (layer + 1) * S * S * 4))
  const tex = new T.DataTexture(out, S, S, T.RGBAFormat)
  tex.wrapS = tex.wrapT = wrap ? T.RepeatWrapping : T.ClampToEdgeWrapping
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  tex.colorSpace = T.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

const asphaltMat = new T.MeshStandardMaterial({ map: layerTexture(LAYER.asphalt), color: 0xb9b3aa, roughness: 0.96, metalness: 0 })
{
  asphaltMat.map!.repeat.set(290, 290)
  asphaltMat.map!.needsUpdate = true
}
const sidewalkMat = new T.MeshStandardMaterial({ map: layerTexture(LAYER.concrete), color: 0xb9b2a6, roughness: 0.94, metalness: 0 })
{
  sidewalkMat.map!.repeat.set(1.2, 1.2)
  sidewalkMat.map!.needsUpdate = true
}
const markWhite = new T.MeshStandardMaterial({ color: 0xdcdad2, roughness: 0.85 })
const markYellow = new T.MeshStandardMaterial({ color: 0xd8b13e, roughness: 0.85 })
const poleMat = new T.MeshStandardMaterial({ color: 0x5a6065, roughness: 0.6, metalness: 0.5 })
const wireMat = new T.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.9 })

// ---------------------------------------------------------------- scenes

const singleRoot = new T.Group()
const blockRoot = new T.Group()
scene.add(singleRoot, blockRoot)

let singleLodGroups: Record<BuildingLod, T.Group> | null = null
let singleBuilt: BuiltBuilding | null = null
let singleLodGroupsRoot: T.Group | null = null
let singlePerson: T.Group | null = null
let blockBatch: BuildingBatch | null = null
let blockGroup: T.Group | null = null
let blockBuiltCount = 0
let blockLodMix: Record<BuildingLod, number> = { near: 0, mid: 0, far: 0 }
let blockTris: Record<BuildingLod, number> = { near: 0, mid: 0, far: 0 }
let singleDims = { width: 14, depth: 14, height: 16 }
let resolvedLod = 'near'

// single-mode static ground + apron
const singleGround = new T.Group()
{
  const floor = asphaltMat.clone()
  floor.color.set(0xe1deda)
  floor.map = asphaltMat.map!.clone()
  floor.map.repeat.set(150, 150)
  const plane = new T.Mesh(new T.PlaneGeometry(1200, 1200), floor)
  plane.rotation.x = -Math.PI / 2
  plane.receiveShadow = true
  singleGround.add(plane)
}
scene.add(singleGround)
let singleApron: T.Mesh | null = null

function disposeGroup(g: T.Object3D | null) {
  if (!g) return
  g.removeFromParent()
  g.traverse((o) => {
    const m = o as T.Mesh
    if (m.isMesh) m.geometry?.dispose()
  })
}

function makePerson(): T.Group {
  const g = new T.Group()
  const skin = new T.MeshStandardMaterial({ color: 0x9a6b4f, roughness: 0.8 })
  const shirt = new T.MeshStandardMaterial({ color: 0x3f5c7a, roughness: 0.9 })
  const trousers = new T.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.9 })
  const hair = new T.MeshStandardMaterial({ color: 0x1b1918, roughness: 0.9 })
  const add = (geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number) => {
    const m = new T.Mesh(geo, mat)
    m.position.set(x, y, z)
    m.castShadow = true
    m.receiveShadow = true
    g.add(m)
    return m
  }
  // total height exactly 1.70 m
  add(new T.CapsuleGeometry(0.075, 0.66, 4, 8), trousers, -0.09, 0.405, 0)
  add(new T.CapsuleGeometry(0.075, 0.66, 4, 8), trousers, 0.09, 0.405, 0)
  add(new T.CapsuleGeometry(0.165, 0.36, 4, 10), shirt, 0, 1.07, 0).scale.set(1.15, 1, 0.72)
  add(new T.CapsuleGeometry(0.05, 0.5, 4, 8), shirt, -0.265, 1.02, 0)
  add(new T.CapsuleGeometry(0.05, 0.5, 4, 8), shirt, 0.265, 1.02, 0)
  add(new T.SphereGeometry(0.108, 12, 10), skin, 0, 1.535, 0)
  add(new T.SphereGeometry(0.112, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 1.545, -0.006)
  g.scale.setScalar(1.7 / 1.657)
  return g
}

// ---------------------------------------------------------------- single building

function singleSpec(): BuildingSpec {
  const { width, depth, shape, floors, seed, type } = state
  let footprint: FootprintPoint[]
  if (shape === 'rect') footprint = rectFootprint(width, depth)
  else if (shape === 'chamfer') footprint = chamferFootprint(width, depth, Math.min(width, depth) * 0.22)
  else if (shape === 'L') footprint = lFootprint(width, depth, width * 0.42, depth * 0.4)
  else footprint = ngonFootprint(1, 6, Math.PI / 6).map(p => ({ x: p.x * width / Math.sqrt(3), z: p.z * depth * 0.5 }))
  return { footprint, floors, type, seed, streetDir: { x: 0, z: 1 } }
}

function rebuildSingle() {
  disposeGroup(singleLodGroupsRoot)
  singleLodGroupsRoot = new T.Group()
  singleRoot.add(singleLodGroupsRoot)
  const spec = singleSpec()
  applyLighting()
  const built = kit.build(spec)
  singleBuilt = built
  singleLodGroups = {
    near: makeBuildingMesh(built, 'near', kit.materials),
    mid: makeBuildingMesh(built, 'mid', kit.materials),
    far: makeBuildingMesh(built, 'far', kit.materials),
  }
  for (const lod of ['near', 'mid', 'far'] as BuildingLod[]) {
    const g = singleLodGroups[lod]
    g.visible = false
    singleLodGroupsRoot.add(g)
  }
  // person marker at the front-left corner of the frontage
  let minX = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity
  for (const p of spec.footprint) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    maxZ = Math.max(maxZ, p.z)
  }
  singlePerson ??= makePerson()
  singlePerson.position.set(minX + 0.8, 0, maxZ + 1.35)
  singleRoot.add(singlePerson)
  // apron (concrete plinth ground around the building)
  disposeGroup(singleApron)
  const apW = maxX - minX + 1.2
  const apD = maxZ + Math.abs(Math.min(...spec.footprint.map((p) => p.z))) + 1.2
  singleApron = new T.Mesh(new T.BoxGeometry(apW, 0.06, apD), sidewalkMat)
  singleApron.position.set((minX + maxX) / 2, 0.03, (maxZ + Math.min(...spec.footprint.map((p) => p.z))) / 2)
  singleApron.receiveShadow = true
  singleApron.castShadow = false
  singleRoot.add(singleApron)
  singleDims = { width: maxX - minX, depth: maxD(spec.footprint), height: built.height }
  renderer.shadowMap.needsUpdate = true
  updateInfo()
}

function maxD(pts: FootprintPoint[]) {
  const zs = pts.map((p) => p.z)
  return Math.max(...zs) - Math.min(...zs)
}

// ---------------------------------------------------------------- street block

const BLOCK_FAMILIES: [FamilyId, number][] = [
  ['shop-strip', 0.17],
  ['shop-house', 0.21],
  ['tiled-grille', 0.22],
  ['ribbed', 0.15],
  ['glass-panel', 0.11],
  ['brick-infill', 0.14],
]

function pickWeighted(r: number): FamilyId {
  let acc = 0
  for (const [id, w] of BLOCK_FAMILIES) {
    acc += w
    if (r <= acc) return id
  }
  return 'tiled-grille'
}

interface BlockItem {
  built: BuiltBuilding
  bounds: T.Box3
  lod?: BuildingLod
}

function makeBlockSpecs(): BuildingSpec[] {
  const rng = new Rng(hashSeed('street-block', 2))
  const specs: BuildingSpec[] = []
  const FRONT = 9.4 // building front line (distance from road centre)

  for (const side of [1, -1] as const) {
    let x = -196
    for (let parcel = 0; parcel < 30; parcel++) {
      const type = pickWeighted(rng.next())
      const fam = FAMILIES[type]
      const w = Math.round(rng.range(type === 'shop-strip' ? 7 : 8.5, type === 'glass-panel' ? 20 : 17))

      const depth = Math.round(rng.range(10, 16))
      const floors = rng.int(fam.floors[0], fam.floors[1])
      const seed = rng.int(1, 99999)
      const zFront = side * FRONT
      const zBack = side * (FRONT + depth)
      let footprint: FootprintPoint[]
      if (rng.chance(0.14) && w > 10) {
        const cut = rng.range(1.4, 2.6)
        // chamfered corner facing the street
        footprint = [
          { x, z: zBack },
          { x: x + w, z: zBack },
          { x: x + w, z: zFront + side * cut },
          { x: x + w - cut, z: zFront },
          { x, z: zFront },
        ]
      } else {
        footprint = [
          { x, z: zFront },
          { x, z: zBack },
          { x: x + w, z: zBack },
          { x: x + w, z: zFront },
        ]
      }
      specs.push({ footprint, floors, type, seed, streetDir: { x: 0, z: -side } })
      x += w + rng.range(0.15, 1.1)
    }
  }
  return specs
}

let blockItems: BlockItem[] = []

function updateBlockLods() {
  if (!blockGroup) return
  let changed = false
  for (const item of blockItems) {
    const distance = item.bounds.distanceToPoint(camera.position)
    const lod = state.lod !== 'auto' ? state.lod : distance < 64 ? 'near' : distance < 145 ? 'mid' : 'far'
    if (item.lod !== lod) {
      item.lod = lod
      changed = true
    }
  }
  if (!changed) return
  blockBatch?.dispose()
  blockBatch = new BuildingBatch()
  blockLodMix = { near: 0, mid: 0, far: 0 }
  blockTris = { near: 0, mid: 0, far: 0 }
  for (const { built, lod } of blockItems) {
    if (!lod) continue
    blockBatch.add(built, lod)
    blockLodMix[lod]++
    blockTris[lod] += built.stats[lod]
  }
  blockGroup.add(blockBatch.build(kit.materials))
  renderer.shadowMap.needsUpdate = true
  updateInfo()
}

function rebuildBlock() {
  if (blockGroup) return
  blockGroup = new T.Group()
  blockRoot.add(blockGroup)
  blockItems = makeBlockSpecs().map(spec => {
    const built = kit.build(spec)
    return { built, bounds: built.lods.far.wall!.boundingBox! }
  })
  blockBuiltCount = blockItems.length

  // ---- road, sidewalks, markings, poles
  const road = new T.Mesh(new T.PlaneGeometry(2000, 2000), asphaltMat)
  road.rotation.x = -Math.PI / 2
  road.receiveShadow = true
  blockGroup.add(road)
  for (const side of [1, -1] as const) {
    const paving = sidewalkMat.clone()
    paving.map = sidewalkMat.map!.clone()
    paving.map.repeat.set(137, 1.6)
    const sw = new T.Mesh(new T.BoxGeometry(470, 0.16, 5.1), paving)
    sw.position.set(0, 0.08, side * (4.6 + 2.55))
    sw.receiveShadow = true
    sw.castShadow = false
    blockGroup.add(sw)
    // curb line
    const curb = new T.Mesh(new T.BoxGeometry(470, 0.02, 0.18), markWhite)
    curb.position.set(0, 0.17, side * 4.72)
    blockGroup.add(curb)
  }
  // dashed centre line + edge lines
  {
    const dashGeo = new T.PlaneGeometry(2.6, 0.14)
    dashGeo.rotateX(-Math.PI / 2)
    const inst = new T.InstancedMesh(dashGeo, markYellow, 116)
    const m = new T.Matrix4()
    for (let i = 0; i < 116; i++) {
      m.makeTranslation(-232 + i * 4, 0.012, 0)
      inst.setMatrixAt(i, m)
    }
    inst.receiveShadow = true
    blockGroup.add(inst)
    for (const z of [-3.9, 3.9]) {
      const edge = new T.Mesh(new T.PlaneGeometry(470, 0.1), markWhite)
      edge.rotation.x = -Math.PI / 2
      edge.position.set(0, 0.011, z)
      blockGroup.add(edge)
    }
  }
  // utility poles with sagging cables along the +z sidewalk
  {
    const poles: T.BufferGeometry[] = []
    const cables: T.BufferGeometry[] = []
    for (let x = -208; x <= 208; x += 26) {
      const px = x + 3.7
      poles.push(new T.CylinderGeometry(0.09, 0.12, 8.2, 8).translate(px, 4.1, 7.65))
      for (const y of [7.7, 7.1]) {
        poles.push(new T.BoxGeometry(0.07, 0.07, 1.5).translate(px, y, 7.65))
        if (x === 208) continue
        for (const dz of [-0.55, 0.55]) {
          const pts = Array.from({ length: 9 }, (_, k) => {
            const t = k / 8
            return new T.Vector3(px + t * 26, y + 0.04 - Math.sin(t * Math.PI) * (0.68 + dz * 0.23), 7.65 + dz)
          })
          cables.push(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 12, 0.018, 4, false))
        }
      }
    }
    const utilities = new T.Mesh(mergeGeometries(poles), poleMat)
    utilities.castShadow = true
    blockGroup.add(utilities, new T.Mesh(mergeGeometries(cables), wireMat))
  }
  const spots = [[-34, 6.6, 0.5], [-33.2, 6.9, 2.6], [6, 6.4, -1.2], [22, -6.5, 1.4], [-68, 6.8, 0.2], [48, 6.5, 2.9]]
  const people = new T.Group()
  const marker = makePerson()
  marker.updateMatrixWorld()
  const personParts = new Map<T.Material, T.BufferGeometry[]>()
  marker.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    if (!personParts.has(obj.material)) personParts.set(obj.material, [])
    personParts.get(obj.material)!.push(obj.geometry.applyMatrix4(obj.matrixWorld))
  })
  for (const [mat, pieces] of personParts) {
    const instances = new T.InstancedMesh(mergeGeometries(pieces), mat, spots.length)
    spots.forEach(([x, z, angle], i) => instances.setMatrixAt(i, new T.Matrix4().makeRotationY(angle).setPosition(x, 0.16, z)))
    instances.castShadow = true
    people.add(instances)
  }
  blockGroup.add(people)
  blockGroup.userData.people = [people]
  applyPerson()
  updateInfo()
}

// ---------------------------------------------------------------- LOD resolution

function applyLod() {
  if (state.mode === 'single') {
    if (!singleLodGroups) return
    let lod: BuildingLod = state.lod === 'auto' ? 'near' : state.lod
    if (state.lod === 'auto') {
      const d = singleBuilt!.lods.far.wall!.boundingBox!.distanceToPoint(camera.position)
      lod = d < Math.max(48, singleDims.height * 1.85) ? 'near' : d < 95 ? 'mid' : 'far'
    }
    if (resolvedLod !== lod) renderer.shadowMap.needsUpdate = true
    resolvedLod = lod
    for (const l of ['near', 'mid', 'far'] as BuildingLod[]) singleLodGroups[l].visible = l === lod
  } else {
    updateBlockLods()
    if (state.lod === 'auto') resolvedLod = `near ${blockLodMix.near} · mid ${blockLodMix.mid} · far ${blockLodMix.far}`
    else resolvedLod = `${state.lod} (all ${blockBuiltCount})`
  }
}

// ---------------------------------------------------------------- helpers for switching modes

function applyLighting() {
  renderer.shadowMap.needsUpdate = true
  const az = (state.sunAz * Math.PI) / 180
  const el = (state.sunEl * Math.PI) / 180
  const dir = new T.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize()
  const block = state.mode === 'block'
  const target = block ? new T.Vector3(0, 0, 0) : new T.Vector3(0, 3, 0)
  const R = block ? 320 : 160
  sun.target.position.copy(target)
  sun.position.copy(target).addScaledVector(dir, R)
  sun.target.updateMatrixWorld()
  // shadow frustum
  const sc = sun.shadow.camera
  const ext = block ? 230 : Math.max(26, state.floors * 4.7, state.width, state.depth)
  sc.left = -ext
  sc.right = ext
  sc.top = ext
  sc.bottom = -ext
  sc.near = 1
  sc.far = R + 250
  sc.updateProjectionMatrix()
  kit.materials.setSunDir(dir)
  kit.setSky(HORIZON)
  kit.setWeather(state.weather)
  // warm/cool balance with sun height
  const k = Math.max(0, Math.min(1, (state.sunEl - 8) / 50))
  sun.color.setRGB(1.0, 0.86 + 0.08 * k, 0.68 + 0.2 * k)
  sun.intensity = 2.65 + 1.65 * k
  hemi.intensity = 1.4 + 0.95 * k
  hemi.color.setRGB(0.68 + 0.07 * k, 0.8 + 0.06 * k, 0.95 - 0.03 * k)
}

function applyWire() {
  const w = state.wire
  kit.materials.wall.wireframe = w
  kit.materials.cutout.wireframe = w
  kit.materials.far.wireframe = w
}

function applyPerson() {
  renderer.shadowMap.needsUpdate = true
  if (singlePerson) singlePerson.visible = state.mode === 'single' && state.person
  const ppl = blockGroup?.userData.people as T.Group[] | undefined
  if (ppl) for (const g of ppl) g.visible = state.person
}

// ---------------------------------------------------------------- camera

function defaultCamera(kind?: string): CamSpec {
  const k = kind ?? state.mode
  if (k === 'block' || k === 'block-far') {
    if (k === 'block-far') return { target: [0, 6, 0], dist: 360, az: -0.34, el: 0.93 }
    return { target: [-1, 8, -2], dist: 43, az: -1.43, el: 0.085 }
  }
  const h = singleDims.height
  const w = singleDims.width
  const lod = k === 'near' || k === 'mid' || k === 'far' ? k : 'near'
  const az = state.shape === 'chamfer' || state.shape === 'L' ? 0.59 : -0.47
  const d = singleDims.depth
  const span = w * Math.cos(az) + d * Math.abs(Math.sin(az))
  const halfDepth = (d * Math.cos(az) + w * Math.abs(Math.sin(az))) / 2
  const dist = halfDepth + Math.max((h + 1.5) * 1.74, span * (h < 6 ? 1.34 : 1.86) / camera.aspect)
  const base: CamSpec = { target: [0, h * 0.49, 0], dist, az, el: h < 6 ? 0.10 : 0.165 }
  if (lod === 'mid') return { ...base, dist: Math.max(58, base.dist * 1.35), el: 0.14 }
  if (lod === 'far') return { ...base, dist: Math.max(105, dist * 1.4), el: 0.3, target: [0, h * 0.4, 0] }
  return base
}

function setCamera(cam: CamSpec) {
  const t = new T.Vector3(cam.target[0], cam.target[1], cam.target[2])
  const ce = Math.cos(cam.el)
  camera.position.set(t.x + Math.sin(cam.az) * ce * cam.dist, t.y + Math.sin(cam.el) * cam.dist, t.z + Math.cos(cam.az) * ce * cam.dist)
  controls.target.copy(t)
  controls.update()
  camera.updateMatrixWorld()
}

// ---------------------------------------------------------------- render + stats

const fpsEl = $('fps')
const trisEl = $('tris')
const drawsEl = $('draws')
const lodEl = $('lodres')
const lodCountsEl = $('lodcounts')
const infoEl = $('info')

let fpsFrames = 0
let fpsLast = performance.now()
let fpsValue = 0

function snapshot() {
  const info = renderer.info.render
  return {
    gpu: gpuName,
    mode: state.mode,
    lod: state.lod,
    resolvedLod,
    triangles: info.triangles,
    drawCalls: info.calls,
    fps: Math.round(fpsValue * 10) / 10,
    single: state.mode === 'single' && singleBuilt ? { type: singleBuilt.type, floors: singleBuilt.floors, height: singleBuilt.height, tris: singleBuilt.stats } : null,
    block: state.mode === 'block' ? { buildings: blockBuiltCount, batch: blockBatch?.stats, mix: { ...blockLodMix }, tris: { ...blockTris } } : null,
  }
}

function renderFrame() {
  applyLod()
  const fog = scene.fog as T.Fog
  const dist = camera.position.distanceTo(controls.target)
  fog.near = state.mode === 'single' ? dist + 25 : Math.max(48, dist * 0.72)
  fog.far = state.mode === 'single' ? dist + 165 : Math.max(230, dist * 2.8)
  renderer.render(scene, camera)
}

function updateHud() {
  const s = snapshot()
  trisEl.textContent = s.triangles.toLocaleString()
  drawsEl.textContent = String(s.drawCalls)
  lodEl.textContent = s.resolvedLod
  if (state.mode === 'single' && singleBuilt) {
    const t = singleBuilt.stats
    lodCountsEl.textContent = `near ${t.near.toLocaleString()} · mid ${t.mid.toLocaleString()} · far ${t.far}`
  } else if (state.mode === 'block') {
    lodCountsEl.textContent = `${blockBuiltCount} buildings · near ${blockTris.near.toLocaleString()} · mid ${blockTris.mid.toLocaleString()} · far ${blockTris.far.toLocaleString()}`
  }
  fpsEl.textContent = fpsValue ? String(Math.round(fpsValue)) : '—'
  fpsEl.classList.toggle('bad', fpsValue > 0 && fpsValue < 30)
}

function updateInfo() {
  if (state.mode === 'single' && singleBuilt) {
    const t = singleBuilt.stats
    infoEl.innerHTML =
      `Height <b>${singleBuilt.height.toFixed(1)} m</b> · ${singleBuilt.floors} floor${singleBuilt.floors > 1 ? 's' : ''}<br>` +
      `Building triangles · near <b>${t.near.toLocaleString()}</b> · mid <b>${t.mid.toLocaleString()}</b> · far <b>${t.far}</b>`
  } else if (state.mode === 'block') {
    infoEl.innerHTML =
      `<b>Street block</b> — <b>${blockBuiltCount}</b> mixed buildings along a 470 m road<br>` +
      `Near <b>${blockTris.near.toLocaleString()}</b> tris (${blockLodMix.near}) · mid <b>${blockTris.mid.toLocaleString()}</b> (${blockLodMix.mid}) · far <b>${blockTris.far}</b> (${blockLodMix.far})<br>` +
      `Buildings use <b>${blockBatch?.stats.drawCalls ?? 0}</b> draw calls.`
  }
}

function animate() {
  requestAnimationFrame(animate)
  controls.update()
  renderFrame()
  fpsFrames++
  const now = performance.now()
  if (now - fpsLast >= 500) {
    fpsValue = (fpsFrames * 1000) / (now - fpsLast)
    fpsFrames = 0
    fpsLast = now
    updateHud()
  }
}

// ---------------------------------------------------------------- UI wiring

function buildTypeSelect() {
  const sel = $<HTMLSelectElement>('type')
  sel.innerHTML = ''
  for (const id of FAMILY_IDS) {
    const f = FAMILIES[id]
    const o = document.createElement('option')
    o.value = id
    o.textContent = `${f.num} ${f.label}`
    sel.appendChild(o)
  }
  sel.value = state.type
  $('blurb').textContent = FAMILIES[state.type].blurb
}

function syncUi() {
  $('singleGroup').hidden = state.mode !== 'single'
  if (state.type === 'shop-strip') state.floors = 1
  ;($('type') as HTMLSelectElement).value = state.type
  $('blurb').textContent = FAMILIES[state.type].blurb
  ;($('seed') as HTMLInputElement).value = String(state.seed)
  ;($('floors') as HTMLInputElement).value = String(state.floors)
  ;($('floors') as HTMLInputElement).disabled = state.mode === 'block' || state.type === 'shop-strip'
  ;($('width') as HTMLInputElement).value = String(state.width)
  ;($('depth') as HTMLInputElement).value = String(state.depth)
  for (const b of document.querySelectorAll<HTMLButtonElement>('#modeSeg button')) b.classList.toggle('on', b.dataset.mode === state.mode)
  for (const b of document.querySelectorAll<HTMLButtonElement>('#lodSeg button')) b.classList.toggle('on', b.dataset.lod === state.lod)
  for (const b of document.querySelectorAll<HTMLButtonElement>('#shapeSeg button')) b.classList.toggle('on', b.dataset.shape === state.shape)
  ;($('sunAz') as HTMLInputElement).value = String(state.sunAz)
  ;($('sunEl') as HTMLInputElement).value = String(state.sunEl)
  ;($('weather') as HTMLInputElement).value = String(state.weather)
  ;($('sunAzOut') as HTMLOutputElement).textContent = `${state.sunAz}°`
  ;($('sunElOut') as HTMLOutputElement).textContent = `${state.sunEl}°`
  ;($('weatherOut') as HTMLOutputElement).textContent = state.weather.toFixed(2)
  ;($('wire') as HTMLInputElement).checked = state.wire
  ;($('person') as HTMLInputElement).checked = state.person
}

function wireUi() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#modeSeg button'))
    b.addEventListener('click', () => {
      const mode = b.dataset.mode as Mode
      if (mode === state.mode) return
      applyState({ mode })
    })
  for (const b of document.querySelectorAll<HTMLButtonElement>('#lodSeg button'))
    b.addEventListener('click', () => {
      state.lod = b.dataset.lod as LodChoice
      syncUi()
      applyLod()
      updateInfo()
    })
  for (const b of document.querySelectorAll<HTMLButtonElement>('#shapeSeg button'))
    b.addEventListener('click', () => {
      state.shape = b.dataset.shape as Shape
      syncUi()
      if (state.mode === 'single') {
        rebuildSingle()
        setCamera(defaultCamera())
        applyLod()
      }
    })
  $<HTMLSelectElement>('type').addEventListener('change', (e) => {
    state.type = (e.target as HTMLSelectElement).value as FamilyId
    // sensible default floors for the family
    state.floors = Math.min(FAMILIES[state.type].floors[1], Math.max(FAMILIES[state.type].floors[0], Math.round((FAMILIES[state.type].floors[0] + FAMILIES[state.type].floors[1]) / 2)))
    syncUi()
    if (state.mode === 'single') {
      rebuildSingle()
      applyLod()
      setCamera(defaultCamera())
    }
  })
  $<HTMLInputElement>('seed').addEventListener('change', (e) => {
    state.seed = Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0))
    syncUi()
    if (state.mode === 'single') {
      rebuildSingle()
      applyLod()
    }
  })
  $('seedRandom').addEventListener('click', () => {
    state.seed = Math.floor(Math.random() * 99999)
    syncUi()
    if (state.mode === 'single') {
      rebuildSingle()
      applyLod()
    }
  })
  const num = (id: string, key: 'floors' | 'width' | 'depth', min: number, max: number) => {
    $<HTMLInputElement>(id).addEventListener('change', (e) => {
      const v = Math.max(min, Math.min(max, Math.round(Number((e.target as HTMLInputElement).value) || min)))
      state[key] = v
      syncUi()
      if (state.mode === 'single') {
        rebuildSingle()
        applyLod()
        setCamera(defaultCamera())
      }
    })
  }
  num('floors', 'floors', 1, 12)
  num('width', 'width', 5, 36)
  num('depth', 'depth', 6, 30)
  $<HTMLInputElement>('sunAz').addEventListener('input', (e) => {
    state.sunAz = Number((e.target as HTMLInputElement).value)
    ;($('sunAzOut') as HTMLOutputElement).textContent = `${state.sunAz}°`
    applyLighting()
  })
  $<HTMLInputElement>('sunEl').addEventListener('input', (e) => {
    state.sunEl = Number((e.target as HTMLInputElement).value)
    ;($('sunElOut') as HTMLOutputElement).textContent = `${state.sunEl}°`
    applyLighting()
  })
  $<HTMLInputElement>('weather').addEventListener('input', (e) => {
    state.weather = Number((e.target as HTMLInputElement).value)
    ;($('weatherOut') as HTMLOutputElement).textContent = state.weather.toFixed(2)
    kit.setWeather(state.weather)
  })
  $<HTMLInputElement>('wire').addEventListener('change', (e) => {
    state.wire = (e.target as HTMLInputElement).checked
    applyWire()
  })
  $<HTMLInputElement>('person').addEventListener('change', (e) => {
    state.person = (e.target as HTMLInputElement).checked
    applyPerson()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'h' || e.key === 'H') {
      for (const id of ['panel', 'hud', 'hint']) $(id).classList.toggle('hidden')
    }
  })
  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
  })
  canvas.addEventListener('pointerdown', () => canvas.classList.add('dragging'))
  window.addEventListener('pointerup', () => canvas.classList.remove('dragging'))
}

// ---------------------------------------------------------------- public API (used by verify.mjs)

interface ApplyOpts {
  keepCamera?: boolean
}

function applyState(partial: Partial<State>, opts: ApplyOpts = {}) {
  const prevMode = state.mode
  const prevType = state.type
  const prevSpecKey = `${state.seed}|${state.floors}|${state.width}|${state.depth}|${state.shape}`
  Object.assign(state, partial)
  syncUi()
  applyLighting()
  applyWire()
  const modeChanged = state.mode !== prevMode
  const specChanged = prevSpecKey !== `${state.seed}|${state.floors}|${state.width}|${state.depth}|${state.shape}`
  if (state.mode === 'single') {
    if (modeChanged || specChanged || state.type !== prevType || !singleLodGroups) {
      singleRoot.visible = true
      singleGround.visible = true
      rebuildSingle()
    }
    blockRoot.visible = false
  } else {
    singleRoot.visible = false
    singleGround.visible = false
    blockRoot.visible = true
    if (!blockGroup) rebuildBlock()
  }
  if (singlePerson) singlePerson.visible = state.mode === 'single' && state.person
  applyPerson()
  updateInfo()
  if (!opts.keepCamera) setCamera(defaultCamera(state.mode))
  applyLod()
  renderFrame()
  updateHud()
}

const api = {
  ready: false,
  state,
  applyState,
  defaultCamera,
  setCamera,
  capture(opts: { camera?: CamSpec; ui?: boolean } = {}) {
    if (opts.camera) setCamera(opts.camera)
    applyLod()
    controls.update()
    renderFrame()
    updateHud()
    return snapshot()
  },
  measureFps(ms = 3000): Promise<number> {
    return new Promise((res) => {
      let frames = 0
      const t0 = performance.now()
      const tick = () => {
        frames++
        const dt = performance.now() - t0
        if (dt >= ms) {
          const fps = (frames * 1000) / dt
          fpsValue = fps
          updateHud()
          res(Math.round(fps * 10) / 10)
        } else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  },
  getSnapshot: snapshot,
  get singleBuilt() {
    return singleBuilt
  },
}
;(window as unknown as { buildingPreview: typeof api }).buildingPreview = api

// ---------------------------------------------------------------- boot

async function boot() {
  await loadBuildingMaps(kit.materials.textures, typeof BUILDING_MAPS === 'undefined' ? undefined : name => BUILDING_MAPS[name])
  buildTypeSelect()
  wireUi()
  syncUi()
  rebuildSingle()
  singleRoot.visible = true
  singleGround.visible = true
  blockRoot.visible = false
  applyLighting()
  applyWire()
  applyPerson()
  setCamera(defaultCamera('single'))
  applyLod()
  renderFrame()
  updateHud()
  requestAnimationFrame(() => {
    $('loading').classList.add('done')
    ;(window as unknown as { buildingPreview: { ready: boolean } }).buildingPreview.ready = true
  })
  animate()
}

boot()
