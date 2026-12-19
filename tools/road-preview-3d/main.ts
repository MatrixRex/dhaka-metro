// Road Preview: the road meshes and material on a hand-written test network. Not used by the game.
import * as T from 'three'
import { createDayNight } from '../../src/daynight'
import { createFlycam } from '../../src/flycam'
import { createShadows } from '../../src/shadows'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { BUILDING, loadCorridor } from '../../src/corridor'
import { DECK_HALF, DECK_UNDERSIDE, STATION_HALF } from '../../src/placement'
import { line6 } from '../../src/route'
import { DECAL_NAMES, placeDecals, type Decal } from '../../src/roads/decals'
import { createRoadMaterial } from '../../src/roads/material'
import { alongLine, crossbeams, pillarIslands, type Island, type PillarFootprint } from '../../src/roads/islands'
import { loadRoads } from '../../src/roads/network'
import { createRoadSections } from '../../src/roads/section'
import { buildRoadGeometry, splitRoads, toBufferGeometry, type Lod } from '../../src/roads/mesh'
import { buildPropGeometry, createPropMaterial, toPropBufferGeometry, type Obstacle } from '../../src/roads/props'
import type { MedianType, Profile, RoadEdge, RoadNetwork } from '../../src/roads/types'

declare global {
  interface Window {
    assets: Record<string, string>
    roadPreview: unknown
  }
}

/** The hand-written network instead of the baked one round Mirpur 10. */
const TEST = location.hash.includes('test')

// ---------------------------------------------------------------- the test network
const main = (medianType: MedianType): Profile => ({
  median: 2,
  medianType,
  left: 11.5,
  right: 11.5,
  paintedKerb: true,
  marked: true,
})
function edge(id: number, points: number[], along: number, rank: number, profile: Profile, foot = 5): RoadEdge {
  const each = () => new Float32Array(points.length / 2).fill(foot)
  const heights = new Float32Array(points.length / 2)
  return { id, points: new Float32Array(points), heights, footLeft: each(), footRight: each(), along, rank, profile }
}
/** A straight run north of the junction and one that bends, south of it. */
function line(z0: number, z1: number, bend = 0) {
  const out: number[] = []
  for (let z = z0; z < z1; z += 5) out.push(bend * Math.max(0, z - 40) ** 2, z)
  out.push(bend * Math.max(0, z1 - 40) ** 2, z1)
  return out
}
function arc(cx: number, cz: number, r: number, from: number, to: number) {
  return Array.from({ length: 9 }, (_, i) => {
    const t = T.MathUtils.degToRad(from + ((to - from) * i) / 8)
    return [cx + r * Math.cos(t), cz + r * Math.sin(t)]
  }).flat()
}
let network: RoadNetwork = {
  edges: [
    edge(0, line(-130, -10), 1000, 0, main('metro-rail')),
    edge(1, line(10, 130, 0.0022), 1140, 0, main('wall')),
    edge(2, [-90, 0, -60, 0, -18.5, 0], 0, 2, {
      median: 0,
      medianType: 'none',
      left: 4,
      right: 4,
      paintedKerb: true,
      marked: false,
    }, 2),
  ],
  junctions: [
    {
      id: 0,
      rank: 0,
      outline: new Float32Array([
        12.5, 10, 12.5, -10, ...arc(-18.5, -10, 6, 0, 90), ...arc(-18.5, 10, 6, -90, 0),
      ]),
      corners: [
        { kerb: 2, ring: new Float32Array([12.5, 10, 12.5, -10, 17.5, -10, 17.5, 10]) },
        { kerb: 9, ring: new Float32Array([...arc(-18.5, -10, 6, 0, 90), -18.5, -6, -17.5, -6, -17.5, -10]) },
        { kerb: 9, ring: new Float32Array([...arc(-18.5, 10, 6, -90, 0), -17.5, 10, -17.5, 6, -18.5, 6]) },
      ],
    },
  ],
}
/** 200 m of straight road, for the counts per 200 m. */
function measureRun(medianType: MedianType) {
  const points: number[] = []
  for (let z = 0; z <= 200; z += 5) points.push(0, z)
  const run: RoadNetwork = { edges: [edge(0, points, 0, 0, main(medianType))], junctions: [] }
  return Object.fromEntries(
    (['near', 'mid', 'far'] as Lod[]).map((lod) => [lod, buildRoadGeometry(run, lod).index.length / 3]),
  )
}
/** The props on the same 200 m, with a pier every 30 m in the metro median. */
function measureProps(medianType: MedianType) {
  const points: number[] = []
  for (let z = 0; z <= 200; z += 5) points.push(0, z)
  const run: RoadNetwork = { edges: [edge(0, points, 0, 0, main(medianType))], junctions: [] }
  const piers: Obstacle[] =
    medianType === 'metro-rail' ? Array.from({ length: 7 }, (_, i) => ({ x: 0, z: 10 + i * 30, dx: 0, dz: 1, half: 1, halfWidth: 1 })) : []
  return Object.fromEntries(
    (['near', 'mid', 'far'] as Lod[]).map((lod) => {
      const g = buildPropGeometry(run, lod, { obstacles: piers })
      return [lod, { triangles: g.index.length / 3, vertices: g.position.length / 3 }]
    }),
  )
}
/** A lane of 200 m (rank 2, 1 m footpaths): poles and wires only. */
function measureLane() {
  const points: number[] = []
  for (let z = 0; z <= 200; z += 5) points.push(0, z)
  const lane: Profile = { median: 0, medianType: 'none', left: 2.5, right: 2.5, paintedKerb: false, marked: false }
  const run: RoadNetwork = { edges: [edge(0, points, 0, 2, lane, 1)], junctions: [] }
  return Object.fromEntries((['near', 'mid'] as Lod[]).map((lod) => [lod, buildPropGeometry(run, lod).index.length / 3]))
}

// ---------------------------------------------------------------- renderer and scene
const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.toneMapping = T.AgXToneMapping
document.body.appendChild(renderer.domElement)
const scene = new T.Scene()
const camera = new T.PerspectiveCamera(46, 1, 0.6, 2000)
const sun = new T.DirectionalLight(0xffe2bc, 3)
const hemi = new T.HemisphereLight(0xe0efff, 0xb8b2a9, 2.33)
scene.add(sun, sun.target, hemi)
const shadows = createShadows(renderer, scene, sun)
const fog = new T.FogExp2(0xd1deeb, 0.0022)
scene.fog = fog
const background = new T.Color()
scene.background = background

const ground = new T.Mesh(new T.PlaneGeometry(1200, 1200), new T.MeshLambertMaterial({ color: 0x7d7564 }))
ground.rotation.x = -Math.PI / 2
ground.position.y = -0.03
ground.receiveShadow = true
scene.add(ground)

const roads = createRoadMaterial({ url: (file) => window.assets[file] ?? 'data:,' })
const props = createPropMaterial({ url: (file) => window.assets['props/' + file] ?? 'data:,' })
const propMaterial = props.material
/** The test network's piers, which the props keep out of: surveyed x, z. */
const piers: Obstacle[] = []
/** Mirpur 10: example pillar footprints, as the viaduct would give them, and their islands. */
const pillars: PillarFootprint[] = []
let islands: Island[] = []
let beams: Obstacle[] = []
let underLine: ((x: number, z: number) => boolean) | undefined

// ---------------------------------------------------------------- Mirpur 10
/**
 * Chainage of the middle of the area shown (Mirpur 10; `?s=17412` shows any other place, with the
 * views `here` and `here-top`), and how far round it.
 */
const MIRPUR = 6920,
  MIDDLE = Number(new URLSearchParams(location.search).get('s')) || MIRPUR,
  RADIUS = 320
/** The pier line, metres right of the mapped track, as the bake has it. */
const VIADUCT = 2.15
/** A point by track chainage and metres right of the piers, in surveyed x, z. */
function onPiers(s: number, off = 0) {
  const f = line6.frame(s)
  return new T.Vector3(f.x - f.dirZ * (VIADUCT + off), 0, f.z + f.dirX * (VIADUCT + off))
}
/** What render space is measured from. */
const centre = TEST ? new T.Vector3() : onPiers(MIDDLE)
roads.setOrigin(centre)
const inArea = (x: number, z: number, reach = RADIUS) => Math.hypot(x - centre.x, z - centre.z) < reach
const anyInArea = (p: Float32Array, reach = RADIUS) => {
  for (let i = 0; i < p.length; i += 2) if (inArea(p[i], p[i + 1], reach)) return true
  return false
}

// Chunks of 100 m along the track, as the game would cut them.
const CHUNK = 100
const samples: [number, number, number][] = []
for (let s = MIDDLE - 700; s <= MIDDLE + 700; s += 10) {
  const p = onPiers(s)
  samples.push([p.x, p.z, s])
}
function chunkOf(x: number, z: number) {
  if (TEST) return Math.floor((z + 2000) / CHUNK)
  let best = Infinity,
    at = 0
  for (const [px, pz, s] of samples) {
    const d = (x - px) ** 2 + (z - pz) ** 2
    if (d < best) {
      best = d
      at = s
    }
  }
  return Math.floor(at / CHUNK)
}

const LODS: Lod[] = ['near', 'mid', 'far']
let decalStats = {}
const buildMs: Record<string, number> = {}
const levels = {} as Record<Lod, T.Group>
const propLevels = {} as Record<Lod, T.Group>
const chunks: Record<string, Record<string, number>> = {}
const propChunks: Record<string, Record<string, number>> = {}
function buildRoads() {
  const parts = splitRoads(network, chunkOf, islands)
  const originOf = (part: ReturnType<typeof splitRoads> extends Map<number, infer P> ? P : never): [number, number] => {
    const first = part.spans[0]
    if (!first && !part.junctions.length) return [Math.round(islands[part.islands![0]].x), Math.round(islands[part.islands![0]].z)]
    const points = first ? network.edges[first.edge].points : network.junctions[part.junctions[0]].outline
    const at = first ? first.from : 0
    return [Math.round(points[at * 2]), Math.round(points[at * 2 + 1])]
  }
  for (const lod of LODS) {
    const props = new T.Group()
    const start = performance.now()
    for (const [key, part] of parts) {
      const origin = originOf(part)
      const data = buildPropGeometry(network, lod, { origin, part, obstacles: piers, islands, beams, underLine })
      if (!data.index.length) continue
      const mesh = new T.Mesh(toPropBufferGeometry(data), propMaterial)
      mesh.position.set(origin[0] - centre.x, 0, origin[1] - centre.z)
      mesh.castShadow = lod === 'near'
      mesh.receiveShadow = true
      props.add(mesh)
      const name = TEST ? 'z ' + (key * CHUNK - 2000) : 'chainage ' + key * CHUNK
      ;(propChunks[name] ??= {})[lod] = data.index.length / 3
    }
    buildMs['props-' + lod] = performance.now() - start
    props.visible = lod === 'near'
    scene.add(props)
    propLevels[lod] = props
  }
  for (const lod of LODS) {
    const group = new T.Group()
    const start = performance.now()
    for (const [key, part] of parts) {
      const origin = originOf(part)
      const data = buildRoadGeometry(network, lod, { origin, part, islands })
      if (!data.index.length) continue
      const mesh = new T.Mesh(toBufferGeometry(data), roads.material)
      mesh.position.set(origin[0] - centre.x, 0, origin[1] - centre.z)
      mesh.castShadow = lod === 'near'
      mesh.receiveShadow = true
      group.add(mesh)
      const name = TEST ? 'z ' + (key * CHUNK - 2000) : 'chainage ' + key * CHUNK
      ;(chunks[name] ??= {})[lod] = data.index.length / 3
    }
    buildMs[lod] = performance.now() - start
    group.visible = lod === 'near'
    scene.add(group)
    levels[lod] = group
  }
}

/** Buildings, piers, deck and station as plain boxes: orientation only. */
const city = new T.Group(),
  metro = new T.Group(),
  deck = new T.Group()
scene.add(city, metro, deck)
function solid(geometry: T.BufferGeometry, colour: number, into: T.Group) {
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: colour, roughness: 0.9 }))
  mesh.castShadow = mesh.receiveShadow = true
  into.add(mesh)
}
async function buildSurroundings() {
  const corridor = await loadCorridor()
  const blocks: T.BufferGeometry[] = []
  for (let j = 0; j < corridor.count; j++)
    for (const f of corridor.features(j)) {
      if (f.kind !== BUILDING || !anyInArea(f.rings[0])) continue
      const [outer, ...holes] = f.rings.map((ring) =>
        Array.from({ length: ring.length / 2 }, (_, i) => new T.Vector2(ring[i * 2] - centre.x, centre.z - ring[i * 2 + 1])),
      )
      const shape = new T.Shape(outer)
      shape.holes = holes.map((h) => new T.Path(h))
      blocks.push(new T.ExtrudeGeometry(shape, { depth: f.height || 9, bevelEnabled: false }).rotateX(-Math.PI / 2))
    }
  if (blocks.length) solid(mergeGeometries(blocks), 0xa89d90, city)

  const boxes: T.BufferGeometry[] = []
  const span = (s0: number, s1: number, off: number, width: number, y: number, height: number) => {
    const a = onPiers(s0, off).sub(centre),
      b = onPiers(s1, off).sub(centre)
    const g = new T.BoxGeometry(width, height, a.distanceTo(b) + 0.05)
    g.rotateY(Math.atan2(b.x - a.x, b.z - a.z))
    g.translate((a.x + b.x) / 2, y + height / 2, (a.z + b.z) / 2)
    boxes.push(g)
  }
  // Each pillar, and for a portal frame its crossbeam.
  for (const p of pillars) span(p.s - p.length / 2, p.s + p.length / 2, p.u, p.width, 0, DECK_UNDERSIDE)
  for (const s of new Set(pillars.map((p) => p.s))) {
    const legs = pillars.filter((p) => p.s === s)
    if (legs.length < 2) continue
    const lo = Math.min(...legs.map((p) => p.u)),
      hi = Math.max(...legs.map((p) => p.u))
    span(s - 0.9, s + 0.9, (lo + hi) / 2, hi - lo + 1.9, DECK_UNDERSIDE - 2.2, 2.2)
  }
  solid(mergeGeometries(boxes.splice(0)), 0xb4b2ac, metro)
  for (let s = MIDDLE - RADIUS; s < MIDDLE + RADIUS; s += 5) span(s, s + 5, 0, DECK_HALF * 2, DECK_UNDERSIDE, 2.2)
  const at = line6.stations.find((s) => Math.abs(s.at - MIDDLE) < 200)?.at
  if (at !== undefined)
    for (let s = at - 132; s < at + 12; s += 6)
      span(s, s + 6, 0, STATION_HALF * 2, DECK_UNDERSIDE + 2.2, 5)
  solid(mergeGeometries(boxes), 0xb4b2ac, deck)
}

/** The baked network near Mirpur 10. */
async function loadArea() {
  const all = await loadRoads()
  network = {
    edges: all.edges.filter((e) => anyInArea(e.points)),
    junctions: all.junctions.filter((j) => anyInArea(j.outline)),
  }
  const sections = createRoadSections(network)
  examplePillars(sections)
  islands = pillarIslands(network, sections, pillars)
  beams = crossbeams(pillars)
  underLine = alongLine(MIDDLE - RADIUS, MIDDLE + RADIUS)
}

/**
 * A run of the kit's single centre piers (2.7 m shaft) on the widened median, and at Mirpur 10
 * footprints showing each case: portal legs on the footpaths, the station's outer piers in the
 * carriageway, single and heavy piers on the median, one leg in the road and one past the path.
 */
function examplePillars(sections: ReturnType<typeof createRoadSections>) {
  const add = (s: number, u: number, width: number, length = width) => pillars.push({ s, u, width, length })
  /** Every 30 m where no junction is under the deck and the median holds a pier on the line centre. */
  const centred = (from: number, to: number) => {
    for (let s = from; s <= to; s += 30) {
      const r = sections.roadSectionAt(s)
      if (r && r.median >= 3.7 && Math.abs(r.offset + r.medianOffset) < 0.6 && !sections.junctionRanges.some((j) => s > j.from - 3 && s < j.to + 3))
        add(s, 0, 2.7)
    }
  }
  if (MIDDLE !== MIRPUR) return centred(MIDDLE - 150, MIDDLE + 150)
  centred(7085, 7235)
  const station = line6.stations.find((s) => Math.abs(s.at - MIDDLE) < 200)!.at - 60
  for (let s = 6615; s <= 6705; s += 30) for (const u of [-14.4, 14.4]) add(s, u, 1.9)
  for (let s = station - 76; s <= station + 80; s += 30.5) for (const u of [-10, 10]) add(s, u, 1.2)
  add(6905, 0, 2.7)
  add(6935, 0, 2.7)
  add(6935, -7, 1.9) // in the carriageway
  add(6965, 0, 4.6, 3.4) // heavy pier
  add(6965, -19.5, 1.9) // past the footpath
  add(7048, -14.4, 1.9)
  add(7048, 14.4, 1.9)
}

// Scale only: a person of 1.7 m and a car-sized box.
const scale = new T.Group()
const grey = new T.MeshStandardMaterial({ color: 0x6b7f8c, roughness: 0.6 })
for (const [w, h, d, x, z] of [
  [0.45, 1.7, 0.3, -14.5, -22],
  [1.7, 1.45, 4.2, -6, -28],
  [2.5, 3, 10, 6.5, 30],
]) {
  const box = new T.Mesh(new T.BoxGeometry(w, h, d), grey)
  box.position.set(x, h / 2 + (w < 1 ? 0.32 : 0), z)
  box.castShadow = box.receiveShadow = true
  scale.add(box)
}
if (TEST) scene.add(scale)

// ---------------------------------------------------------------- light
const day = createDayNight(15.5, 0)
let hour = 15.5
let fogScale = 1
/** Views with the metro taken away, to see the road under it. */
const OPEN = ['train-open', 'junction', 'top']
/** Views that keep the piers and take only the deck away. */
const NO_DECK = ['pillar-top', 'widened', 'mirpur-junction', 'mirpur-kerb', 'here', 'here-top']
function applyLight() {
  day.set(hour, 0)
  const s = day.state
  sun.color.copy(s.sunColour)
  sun.intensity = s.sunPower
  hemi.color.copy(s.sky)
  hemi.groundColor.copy(s.ground)
  hemi.intensity = s.ambient
  fog.color.copy(s.fog)
  background.copy(s.fog)
  fog.density = 0.0012 * s.density * fogScale
  renderer.toneMappingExposure = s.exposure
  shadows.aim(s.light)
}

// ---------------------------------------------------------------- cameras
// The game's free camera (src/flycam.ts). It keeps its place in surveyed metres.
const fly = createFlycam()
/** What the last view picked was looking at, in render space. */
const target = new T.Vector3()
function follow() {
  camera.position.copy(fly.position).sub(centre)
  camera.quaternion.setFromEuler(fly.rotation)
}
/** Puts the camera here, looking there, and flies on from it. */
function place(eye: [number, number, number], at: [number, number, number]) {
  target.set(...at)
  camera.position.set(...eye)
  camera.lookAt(target)
  fly.exit()
  fly.enter(camera.position.clone().add(centre), camera.quaternion)
  follow()
}
let dragging = false
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault())
renderer.domElement.addEventListener('pointerdown', (e) => {
  dragging = true
  renderer.domElement.setPointerCapture(e.pointerId)
})
renderer.domElement.addEventListener('pointerup', () => (dragging = false))
renderer.domElement.addEventListener('pointercancel', () => (dragging = false))
renderer.domElement.addEventListener('pointermove', (e) => dragging && fly.look(e.movementX, e.movementY))
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    fly.wheel(e.deltaY)
  },
  { passive: false },
)
type Pose = [[number, number, number], [number, number, number], number?]
const TEST_VIEWS: Record<string, Pose> = {
  train: [[-4, 15, -75], [-3, 0, -10], 46],
  aerial: [[-55, 55, -60], [-5, 0, 5], 46],
  junction: [[9, 14, -30], [-14, 0, -1], 50],
  corner: [[-6, 7, -20], [-16, 0, -6], 46],
  'metro-median': [[6.5, 3.2, -52], [-0.5, 0.2, -38], 50],
  'wall-median': [[-7, 3.2, 28], [0.5, 0.3, 44], 50],
  footpath: [[-6.5, 4, -62], [-14, 0.2, -53], 46],
  asphalt: [[-9, 14, -70], [-6, 0, -52], 40],
  side: [[-48, 9, -12], [-20, 0, 2], 46],
  station: [[14, 24, 85], [0, 0, 20], 46],
  top: [[0, 90, 0.1], [-4, 0, 0], 46],
  // Close views of the props.
  kerb: [[10, 1.2, -84], [13.5, 0.4, -72], 50],
  poles: [[3, 2, -40], [16, 7, -95], 55],
  saplings: [[-3.2, 1.6, -64], [0, 0.4, -54], 55],
  // Textured props up close.
  banners: [[9.2, 1.5, -58], [14.5, 0.7, -66], 50],
  'pole-foot': [[10.5, 1.8, -36], [15.5, 1.6, -42], 45],
  board: [[-4.5, 2.2, 40], [0.2, 1.6, 47], 50],
}
/** A pose from track coordinates: [chainage, metres right of the piers, height] for eye and target. */
function at(eye: [number, number, number], target: [number, number, number], fov = 46): Pose {
  const place = ([s, off, y]: [number, number, number]) =>
    onPiers(s, off).sub(centre).setY(y).toArray() as [number, number, number]
  return [place(eye), place(target), fov]
}
const AREA_VIEWS: () => Record<string, Pose> = () => ({
  // Without the deck: a stretch of the widened road with its centre piers, and the two places at
  // Mirpur 10 where the kerbs used to bow into it.
  widened: at([7090, -5, 13], [7160, 0, 0], 55),
  'mirpur-junction': at([6829, 0, 85], [6830, 0, 0], 55),
  'mirpur-kerb': at([6795, -8, 9], [6835, -10, 0], 60),
  here: at([MIDDLE - 55, -14, 22], [MIDDLE + 5, 0, 0], 55),
  'here-top': at([MIDDLE - 1, 0, 85], [MIDDLE, 0, 0], 50),
  // A passenger's eye at the window side of the deck, looking down the road.
  train: at([6885, -6.5, 15.5], [6975, -13, 0], 60),
  street: at([6968, -7, 2.6], [6900, -4, 1], 62),
  aerial: at([7190, -120, 150], [6930, 0, 0], 46),
  'junction-low': at([7048, -10, 5], [7004, 12, 0], 60),
  'metro-median': at([6940, -6.5, 3.4], [6962, 0, 0], 50),
  footpath: at([6640, 8, 4], [6668, 16, 0], 55),
  station: at([7010, 45, 42], [6820, 0, 0], 46),
  // Without the deck: the road under the piers.
  'train-open': at([6885, -2, 15.5], [6975, 0, 0], 60),
  junction: at([7062, -30, 62], [7006, 0, 0], 55),
  asphalt: at([6960, -9, 6], [6978, -7, 0], 50),
  'footpath-low': at([6650, 11, 1.7], [6690, 14.5, 0.8], 60),
  top: [[0, 200, 89], [0, 0, 88], 60],
  // The islands round the example pillars.
  'pillar-median': at([6888, -6, 5], [6906, 0, 0.3], 50),
  'pillar-road': at([6920, -13, 6], [6936, -5, 0], 55),
  'pillar-footpath': at([6630, 7, 4], [6645, 14.4, 0.3], 50),
  'pillar-open': at([6950, -10, 7], [6966, -19, 0], 55),
  'pillar-station': at([6760, -2, 7], [6795, -10, 0], 60),
  'pillar-top': at([6950, -7, 46], [6950.5, -7, 0], 62),
})
let VIEWS: Record<string, Pose> = {}
/** Close views of one decal of each kind: the one nearest the middle of the area. */
function closeViews(decals: Decal[]) {
  const near = (x: number, z: number) => Math.hypot(x - centre.x, z - centre.z + 0)
  for (const [name, surface] of [
    ['pothole-a', 0],
    ['patch-a', 0],
    ['manhole', 0],
    ['drain', 0],
    ['leaves-b', 0],
    ['litter-b', 0],
    ['crack-c', 0],
    ['litter-a', 1],
  ] as const) {
    const type = DECAL_NAMES.indexOf(name)
    let best: Decal | undefined
    for (const d of decals)
      if (d.type === type && d.surface === surface && near(d.x, d.z) > 40 && (!best || near(d.x, d.z) < near(best.x, best.z))) best = d
    if (!best) continue
    const x = best.x - centre.x,
      z = best.z - centre.z
    if (name === 'litter-b') {
      VIEWS['median-gutter'] = [[x - 4 * best.sin - 4 * best.cos, 4.2, z + 4 * best.cos - 4 * best.sin], [x, 0, z], 55]
    }
    VIEWS['close-' + name] = [[x - 2.2, 2.6, z - 2.2], [x, surface ? 0.32 : 0, z], 50]
  }
}
/** A close view of the footpath corner nearest the given point of the piers. */
function cornerView(name: string, s: number, off: number) {
  const want = onPiers(s, off)
  let best: Float32Array | undefined,
    d = Infinity
  for (const j of network.junctions)
    for (const c of j.corners) {
      const e = Math.hypot(c.ring[0] - want.x, c.ring[1] - want.z)
      if (e < d && c.kerb > 3) {
        d = e
        best = c.ring
      }
    }
  if (!best) return
  let x = 0,
    z = 0
  for (let i = 0; i < best.length; i += 2) {
    x += (best[i] * 2) / best.length
    z += (best[i + 1] * 2) / best.length
  }
  const target = new T.Vector3(x - centre.x, 0.2, z - centre.z)
  // Looked at from the side of the road.
  const road = onPiers(s).sub(centre).sub(target).setY(0).normalize()
  const eye = target.clone().addScaledVector(road, 13)
  VIEWS[name] = [[eye.x, 8, eye.z], target.toArray() as [number, number, number], 55]
}
function setView(name: string) {
  if (!VIEWS[name]) return
  const [eye, at, fov = 46] = VIEWS[name]
  camera.fov = fov
  camera.updateProjectionMatrix()
  metro.visible = !OPEN.includes(name)
  deck.visible = !OPEN.includes(name) && !NO_DECK.includes(name)
  // Haze would hide the plan from high up.
  fogScale = eye[1] > 40 ? 0.2 : 1
  applyLight()
  shadows.invalidate()
  place(eye, at)
}
let current: Lod = 'near'
let propsOn = true
function setLod(lod: Lod) {
  current = lod
  for (const l of LODS) levels[l].visible = l === lod
  for (const l of LODS) propLevels[l].visible = l === lod && propsOn
  shadows.invalidate()
  for (const b of document.querySelectorAll('#lods button')) b.classList.toggle('on', b.textContent === lod)
}

const $ = (id: string) => document.getElementById(id)!
function button(into: string, label: string, onclick: () => void) {
  const b = document.createElement('button')
  b.textContent = label
  // Not left focused: Space is for flying.
  b.onclick = () => {
    b.blur()
    onclick()
  }
  $(into).appendChild(b)
}
for (const lod of LODS) button('lods', lod, () => setLod(lod))
button('networks', TEST ? 'show Mirpur 10' : 'show test network', () => {
  location.hash = TEST ? '' : 'test'
  location.reload()
})
const hourInput = $('hour') as HTMLInputElement
hourInput.value = String(hour)
hourInput.oninput = () => {
  hour = +hourInput.value
  applyLight()
}
;($('wire') as HTMLInputElement).onchange = (e) => (roads.material.wireframe = (e.target as HTMLInputElement).checked)

function resize() {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)

const origin = new T.Vector3()
function render(still = false) {
  camera.updateMatrixWorld()
  shadows.update(camera, origin, still)
  renderer.render(scene, camera)
}
/** Draw calls and triangles of the road meshes alone, without shadow passes. */
function roadCounts() {
  const hidden = [ground, scale, city, metro, deck, ...LODS.map((l) => propLevels[l])].filter((o) => o.visible)
  for (const o of hidden) o.visible = false
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = false
  renderer.render(scene, camera)
  const counts = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }
  renderer.shadowMap.autoUpdate = true
  for (const o of hidden) o.visible = true
  return counts
}
/** The same for the props alone. */
function propCounts() {
  const hidden = [ground, scale, city, metro, deck, ...LODS.map((l) => levels[l])].filter((o) => o.visible)
  for (const o of hidden) o.visible = false
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = false
  renderer.render(scene, camera)
  const counts = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }
  renderer.shadowMap.autoUpdate = true
  for (const o of hidden) o.visible = true
  return counts
}

let frames = 0,
  since = performance.now()
let ticked = performance.now()
function frame() {
  const time = performance.now()
  fly.update((time - ticked) / 1000)
  ticked = time
  follow()
  const speed = /\((\d+) m\/s\)/.exec(document.getElementById('flyhint')?.textContent ?? '')?.[1]
  $('keys').textContent =
    `WASD move · Q/E down/up (Space up) · Shift faster · drag to look · wheel speed${speed ? ` (${speed} m/s)` : ''}`
  // Moving changes what the shadows have to cover.
  if (camera.position.distanceToSquared(shadowed) > 4) {
    shadowed.copy(camera.position)
    shadows.invalidate()
  }
  render()
  frames++
  const now = performance.now()
  if (now - since > 500) {
    const i = renderer.info.render
    $('hud').textContent = `LOD ${current}   draw calls ${i.calls}   triangles ${i.triangles}   ${((frames * 1000) / (now - since)).toFixed(0)} fps`
    frames = 0
    since = now
  }
  requestAnimationFrame(frame)
}
const shadowed = new T.Vector3()

const api = {
  ready: false,
  textures: [] as string[],
  test: TEST,
  views: [] as string[],
  surroundings(on: boolean) {
    city.visible = metro.visible = deck.visible = on
    shadows.invalidate()
  },
  setView,
  setLod,
  /** Straight down over what the camera looks at, to look for repeats. */
  overhead(height: number) {
    const t = target
    api.pose([t.x, height, t.z + 0.1], [t.x, 0, t.z])
  },
  setHour(h: number) {
    hour = h
    hourInput.value = String(h)
    applyLight()
  },
  bare: (on: boolean) => document.body.classList.toggle('bare', on),
  pose(eye: [number, number, number], at: [number, number, number], fov = 46) {
    VIEWS.custom = [eye, at, fov]
    setView('custom')
  },
  render() {
    follow()
    render(true)
    const all = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }
    return { frame: all, roads: roadCounts(), props: propsOn ? propCounts() : undefined }
  },
  props(on: boolean) {
    propsOn = on
    setLod(current)
  },
  camera: () => ({ position: camera.position.toArray(), rotation: [camera.rotation.x, camera.rotation.y, camera.rotation.z] }),
  stats: () => ({
    per200m: { 'metro-rail': measureRun('metro-rail'), wall: measureRun('wall') },
    props200m: { 'metro-rail': measureProps('metro-rail'), wall: measureProps('wall'), none: measureProps('none'), lane: measureLane() },
    propChunks,
    propMeshes: Object.fromEntries(
      LODS.map((l) => [
        l,
        {
          meshes: propLevels[l].children.length,
          triangles: propLevels[l].children.reduce((n, m) => n + (m as T.Mesh).geometry.index!.count / 3, 0),
        },
      ]),
    ),
    buildMs,
    decals: decalStats,
    edges: network.edges.length,
    junctions: network.junctions.length,
    pillars: pillars.length,
    islands: Object.fromEntries(
      (['near', 'mid'] as Lod[]).map((lod) => [
        lod,
        buildRoadGeometry({ edges: [], junctions: [] }, lod, { islands }).index.length / 3,
      ]),
    ),
    chunks,
    network: Object.fromEntries(
      LODS.map((l) => [
        l,
        {
          meshes: levels[l].children.length,
          triangles: levels[l].children.reduce((n, m) => n + (m as T.Mesh).geometry.index!.count / 3, 0),
        },
      ]),
    ),
  }),
}
window.roadPreview = api

async function start() {
  api.textures = [...(await roads.ready), ...(await props.ready).map((f) => 'props/' + f)]
  if (TEST) {
    VIEWS = TEST_VIEWS
    // Piers in the metro median of the test road, as plain boxes.
    const boxes: T.BufferGeometry[] = []
    for (let z = -115; z < -10; z += 30) {
      piers.push({ x: 0, z, dx: 0, dz: 1, half: 1, halfWidth: 1 })
      boxes.push(new T.BoxGeometry(2, 9, 2).translate(0, 4.5, z))
    }
    solid(mergeGeometries(boxes), 0xb4b2ac, metro)
  } else {
    await loadArea()
    await buildSurroundings()
    VIEWS = AREA_VIEWS()
    // Regression view: a broad bend with different widths at the two mouths.
    const bends = network.junctions.flatMap(j => j.corners).filter(c => c.kerb > 4 && c.ring.length > c.kerb * 2 + 2)
    const score = ({ ring: r, kerb: k }: typeof bends[number]) => {
      const a = Math.hypot(r[0] - r[r.length - 2], r[1] - r[r.length - 1])
      const b = Math.hypot(r[2*k] - r[2*k-2], r[2*k+1] - r[2*k-1])
      return Math.min(a,b) + Math.min(1, Math.abs(a-b)) * 2
    }
    const bend = bends.sort((a,b) => score(b) - score(a))[0]
    if (bend) {
      const { ring: r, kerb: k } = bend
      const x = (r[0] + r[2*k-2]) / 2 - centre.x, z = (r[1] + r[2*k-1]) / 2 - centre.z
      VIEWS['paving-join'] = [[x, 15, z + 3], [x, 0, z], 58]
    }
    // Baked local turn, broad Mirpur sweep and asymmetric five-to-two-and-a-half metre path.
    for (const [name, x, z, h] of [
      ['small-corner', -1533.2, -2924.7, 9],
      ['small-crossing', -1647.41, -2611.45, 8],
      ['large-corner', -1493.6, -2763.9, 18],
      ['tangent-cuts', -1483.3, -2659.3, 12],
    ] as const) {
      const c = bends.find(({ring}) => Math.hypot(ring[0] - x, ring[1] - z) < 0.4)
      if (!c) continue
      const p = c.ring, k = 2 * c.kerb
      const cx = (p[0] + p[k - 2]) / 2 - centre.x, cz = (p[1] + p[k - 1]) / 2 - centre.z
      VIEWS[name] = [[cx, h, cz + 0.1], [cx, 0, cz], 56]
    }
    cornerView('corner', 7005, -30)
    cornerView('side-road', 6660, 14)
  }
  buildRoads()
  const started = performance.now()
  const decals = placeDecals(network, { islands })
  const dropped = roads.setDecals(decals)
  if (!TEST) closeViews(decals)
  decalStats = { placed: decals.length, dropped, ms: performance.now() - started }
  api.views = Object.keys(VIEWS)
  for (const name of api.views) button('views', name, () => setView(name))
  resize()
  applyLight()
  setLod('near')
  setView('train')
  await renderer.compileAsync(scene, camera)
  render(true)
  requestAnimationFrame(frame)
  api.ready = true
}
start().catch((e) => {
  console.error(e)
  $('hud').textContent = 'Failed: ' + e
})
