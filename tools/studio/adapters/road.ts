// Studio Workbench adapter for the 3D road network, decals, and roadside props.
// Ported from tools/road-preview-3d/main.ts onto the shared Studio stage.
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { BUILDING, loadCorridor, type Corridor } from '../../../src/corridor'
import { DECK_HALF, DECK_UNDERSIDE, STATION_HALF } from '../../../src/placement'
import { line6 } from '../../../src/route'
import { DECAL_NAMES, PROC_DECAL, placeDecals, type Decal } from '../../../src/roads/decals'
import { alongLine, crossbeams, pillarIslands, roadIslands, type Island, type PillarFootprint } from '../../../src/roads/islands'
import { createRoadMaterial } from '../../../src/roads/material'
import { buildRoadGeometry, splitRoads, toBufferGeometry, type Lod } from '../../../src/roads/mesh'
import { loadRoads } from '../../../src/roads/network'
import { buildPropGeometry, createPropMaterial, toPropBufferGeometry, type Obstacle } from '../../../src/roads/props'
import { LodController, clearLodFade } from '../../../src/lod/index'
import { createRoadSections } from '../../../src/roads/section'
import type { MedianType, Profile, RoadEdge, RoadNetwork } from '../../../src/roads/types'
import type { CameraPreset, StudioAdapter } from './types'

type NetworkKind = 'mirpur' | 'test'
type Pose = [[number, number, number], [number, number, number], number?]

const LODS: Lod[] = ['near', 'mid', 'far']
/** 'auto' switches each chunk by camera distance through the shared LodController; the others show one level everywhere. */
type LodChoice = 'auto' | Lod
const MIDDLE = 6920
const RADIUS = 320
const VIADUCT = 2.15
const CHUNK = 100
/** Views with the metro deck/pillars hidden so the road underneath is visible. */
const OPEN_VIEWS = new Set(['train-open', 'junction', 'top', 'close-box'])

const SAMPLES: [number, number, number][] = []
for (let s = MIDDLE - 700; s <= MIDDLE + 700; s += 10) {
  const f = line6.frame(s)
  SAMPLES.push([f.x - f.dirZ * VIADUCT, f.z + f.dirX * VIADUCT, s])
}

function onPiers(s: number, off = 0): T.Vector3 {
  const f = line6.frame(s)
  return new T.Vector3(f.x - f.dirZ * (VIADUCT + off), 0, f.z + f.dirX * (VIADUCT + off))
}

function makeTestNetwork(): RoadNetwork {
  const main = (medianType: MedianType): Profile => ({
    median: 2,
    medianType,
    left: 11.5,
    right: 11.5,
    paintedKerb: true,
    marked: true,
  })
  const makeEdge = (id: number, points: number[], along: number, rank: number, profile: Profile, foot = 5): RoadEdge => {
    const each = () => new Float32Array(points.length / 2).fill(foot)
    const heights = new Float32Array(points.length / 2)
    return { id, points: new Float32Array(points), heights, footLeft: each(), footRight: each(), along, rank, profile }
  }
  const line = (z0: number, z1: number, bend = 0) => {
    const out: number[] = []
    for (let z = z0; z < z1; z += 5) out.push(bend * Math.max(0, z - 40) ** 2, z)
    out.push(bend * Math.max(0, z1 - 40) ** 2, z1)
    return out
  }
  const arc = (cx: number, cz: number, r: number, from: number, to: number) =>
    Array.from({ length: 9 }, (_, i) => {
      const t = T.MathUtils.degToRad(from + ((to - from) * i) / 8)
      return [cx + r * Math.cos(t), cz + r * Math.sin(t)]
    }).flat()

  const circle = (cx: number, cz: number, r: number) =>
    Array.from({ length: 64 }, (_, i) => [cx + r * Math.cos((-i / 32) * Math.PI), cz + r * Math.sin((-i / 32) * Math.PI)]).flat()

  return {
    edges: [
      makeEdge(0, line(-130, -10), 1000, 0, main('metro-rail')),
      makeEdge(1, line(10, 130, 0.0022), 1140, 0, main('wall')),
      makeEdge(
        2,
        [-90, 0, -60, 0, -18.5, 0],
        0,
        2,
        { median: 0, medianType: 'none', left: 4, right: 4, paintedKerb: true, marked: false },
        2,
      ),
      // An internal road (inside a compound) that carries the side road on, behind its barrier.
      makeEdge(3, [-135, 0, -110, 0, -90, 0], 0, 2, { median: 0, medianType: 'none', left: 3, right: 3, paintedKerb: false, marked: false, internal: true, barrier: true }, 0),
      // The same lane further in, in concrete.
      makeEdge(4, [-175, 0, -155, 0, -135, 0], 0, 2, { median: 0, medianType: 'none', left: 3, right: 3, paintedKerb: false, marked: false, surface: 'concrete', internal: true }, 0),
      // A two-way road with a fence down its middle, into a roundabout.
      makeEdge(5, [-150, 70, -120, 70, -91, 70], 0, 1, { median: 0.3, medianType: 'fence', left: 5, right: 5, paintedKerb: true, marked: true }, 2),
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
      { id: 1, rank: 1, outline: new Float32Array(circle(-75, 70, 17)), corners: [] },
      { id: 2, rank: 1, outline: new Float32Array(circle(-75, 115, 17)), corners: [] },
    ],
    // One roundabout with a footpath on its island, one without.
    islands: [70, 115].map((z, i) => ({ ring: new Float32Array(circle(-75, z, 10)), circle: { x: -75, z, r: 10, ring: 7, foot: i ? 0 : 2.5 } })),
  }
}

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
  kerb: [[10, 1.2, -84], [13.5, 0.4, -72], 50],
  poles: [[3, 2, -40], [16, 7, -95], 55],
  saplings: [[-3.2, 1.6, -64], [0, 0.4, -54], 55],
  banners: [[9.2, 1.5, -58], [14.5, 0.7, -66], 50],
  'pole-foot': [[10.5, 1.8, -36], [15.5, 1.6, -42], 45],
  roundabout: [[-97, 9, 50], [-75, 0, 78], 52],
  fence: [[-124, 2.6, 66.5], [-106, 0.5, 70.5], 50],
  internal: [[-80, 5, 8], [-93, 0.8, 0], 46],
  concrete: [[-122, 6, 9], [-138, 0, 0], 46],
  board: [[-4.5, 2.2, 40], [0.2, 1.6, 47], 50],
}

function disposeGroupGeometries(group: T.Object3D) {
  const geos = new Set<T.BufferGeometry>()
  group.traverse((obj) => {
    if (obj instanceof T.Mesh && obj.geometry && !obj.geometry.userData?.shared) {
      geos.add(obj.geometry)
    }
  })
  for (const g of geos) g.dispose()
  group.clear()
}

function mergeAndDispose(parts: T.BufferGeometry[]): T.BufferGeometry | null {
  if (!parts.length) return null
  const merged = mergeGeometries(parts)
  for (const g of parts) g.dispose()
  return merged
}

export const adapter: StudioAdapter = {
  id: 'road',
  label: 'Roads 3D',
  group: 'World & Infra',
  summary: 'Mirpur 10 & test road network, decals, props',
  cameraMode: 'fly',
  hideGround: true,

  async mount(stage, panel) {
    // Temporarily ensure root-relative metroFiles overrides exist for ./route/* lookups, restored on dispose().
    const g = globalThis as { metroFiles?: Record<string, string> }
    const hadMetroFiles = Object.prototype.hasOwnProperty.call(g, 'metroFiles')
    const prevMetroFiles = g.metroFiles
    const routeOverrides: Record<string, string> = {
      './route/roads.bin.gz': '/route/roads.bin.gz',
      './route/corridor.bin.gz': '/route/corridor.bin.gz',
      '/route/roads.bin.gz': '/route/roads.bin.gz',
      '/route/corridor.bin.gz': '/route/corridor.bin.gz',
    }
    const prevEntries = new Map<string, string | undefined>()
    if (!g.metroFiles) g.metroFiles = {}
    for (const [k, v] of Object.entries(routeOverrides)) {
      prevEntries.set(k, g.metroFiles[k])
      g.metroFiles[k] = v
    }

    const restoreMetroFiles = () => {
      if (!hadMetroFiles) {
        delete g.metroFiles
      } else if (g.metroFiles) {
        for (const [k, v] of prevEntries) {
          if (v === undefined) delete g.metroFiles[k]
          else g.metroFiles[k] = v
        }
      } else {
        g.metroFiles = prevMetroFiles
      }
    }

    const roads = createRoadMaterial({ url: (file) => '/materials/road/' + file })
    const props = createPropMaterial({ url: (file) => '/materials/road/props/' + file })
    roads.material.userData.shared = true
    props.material.userData.shared = true

    const root = new T.Group()
    root.name = 'adapter-road'
    const networkRoot = new T.Group()
    networkRoot.name = 'road-network-root'

    const groundMat = new T.MeshLambertMaterial({ color: 0x7d7564 })
    groundMat.userData.shared = true
    const ground = new T.Mesh(new T.PlaneGeometry(1200, 1200), groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.03
    ground.receiveShadow = true

    const cityMat = new T.MeshStandardMaterial({ color: 0xa89d90, roughness: 0.9 })
    cityMat.userData.shared = true
    const metroMat = new T.MeshStandardMaterial({ color: 0xb4b2ac, roughness: 0.9 })
    metroMat.userData.shared = true
    const scaleMat = new T.MeshStandardMaterial({ color: 0x6b7f8c, roughness: 0.6 })
    scaleMat.userData.shared = true

    root.add(ground, networkRoot)
    stage.adapterRoot.add(root)

    const state = {
      network: 'mirpur' as NetworkKind,
      lod: 'auto' as LodChoice,
      view: 'train',
      props: true,
      wireframe: false,
    }

    let disposed = false
    let loadSeq = 0
    let activeNetwork: RoadNetwork = { edges: [], junctions: [], islands: [] }
    let centre = onPiers(MIDDLE)
    let views: Record<string, Pose> = {}
    let decalCount = 0
    let levels = {} as Record<Lod, T.Group>
    let propLevels = {} as Record<Lod, T.Group>
    // Distance LOD (AGENTS.md LOD rules): each chunk's road is one `large` item (LOD0-2, never
    // culled), its props one `medium` item (near as LOD0, mid as LOD1 and beyond, hidden at the
    // class's cull distance), so props switch on their own, apart from the road under them.
    const roadLod = new LodController()
    const propLod = new LodController()
    let lodItems: (() => void)[] = []
    /** Every chunk mesh, so that fixed levels can show them all again. */
    let chunkMeshes: T.Mesh[] = []
    let city = new T.Group()
    let metro = new T.Group()
    let deck = new T.Group()
    let scaleGroup = new T.Group()
    let cachedAllRoads: RoadNetwork | null = null
    let cachedCorridor: Corridor | null = null
    let viewBinding: { dispose(): void; refresh(): void } | null = null

    const networkBinding = panel.addBinding(state, 'network', {
      label: 'Network',
      options: {
        'Mirpur 10': 'mirpur',
        'Synthetic test': 'test',
      },
    })
    const lodBinding = panel.addBinding(state, 'lod', {
      label: 'LOD',
      options: {
        auto: 'auto',
        near: 'near',
        mid: 'mid',
        far: 'far',
      },
    })
    const propsBinding = panel.addBinding(state, 'props', { label: 'Props' })
    const wireBinding = panel.addBinding(state, 'wireframe', { label: 'Wireframe' })
    const viewsFolder = panel.addFolder({ title: 'Camera Views', expanded: true })

    const setView = (name: string, syncBinding = true) => {
      const pose = views[name]
      if (!pose) return
      const [eye, target, fov = 46] = pose
      state.view = name
      if (syncBinding) viewBinding?.refresh()
      metro.visible = !OPEN_VIEWS.has(name)
      deck.visible = !OPEN_VIEWS.has(name) && name !== 'pillar-top'
      stage.sun.shadow.needsUpdate = true
      stage.applyPreset({ label: name, eye, target, fov })
    }

    const rebuildViewDropdown = () => {
      if (viewBinding) {
        viewBinding.dispose()
        viewBinding = null
      }
      const names = Object.keys(views)
      if (!names.length) return
      if (!views[state.view]) state.view = names.includes('train') ? 'train' : names[0]
      const options = Object.fromEntries(names.map((n) => [n, n]))
      const binding = viewsFolder.addBinding(state, 'view', {
        label: 'Preset',
        options,
      })
      binding.on('change', () => setView(state.view, false))
      viewBinding = binding
    }

    const applyLod = () => {
      const auto = state.lod === 'auto'
      for (const l of LODS) {
        if (levels[l]) levels[l].visible = auto || l === state.lod
        if (propLevels[l]) propLevels[l].visible = (auto || l === state.lod) && state.props
      }
      if (auto) {
        roadLod.snapAll()
        propLod.snapAll()
        roadLod.update(stage.camera)
        propLod.update(stage.camera)
      } else
        for (const mesh of chunkMeshes) {
          // A fade cut short by leaving Auto must not leave a chunk half dithered.
          clearLodFade(mesh)
          mesh.visible = true
        }
      stage.sun.shadow.needsUpdate = true
    }

    const loadNetwork = async (kind: NetworkKind, applyCamera = true) => {
      const seq = ++loadSeq
      state.network = kind

      let nextNetwork: RoadNetwork
      let nextCentre: T.Vector3
      const piers: Obstacle[] = []
      const pillars: PillarFootprint[] = []
      let islands: Island[] = []
      let beams: Obstacle[] = []
      let underLine: ((x: number, z: number) => boolean) | undefined

      if (kind === 'test') {
        nextNetwork = makeTestNetwork()
        islands = roadIslands(nextNetwork)
        nextCentre = new T.Vector3(0, 0, 0)
        for (let z = -115; z < -10; z += 30) {
          piers.push({ x: 0, z, dx: 0, dz: 1, half: 1, halfWidth: 1 })
        }
      } else {
        nextCentre = onPiers(MIDDLE)
        if (!cachedAllRoads) cachedAllRoads = await loadRoads('/route/roads.bin.gz')
        if (!cachedCorridor) cachedCorridor = await loadCorridor('/route/corridor.bin.gz')
        if (disposed || seq !== loadSeq) return

        const inArea = (x: number, z: number) => Math.hypot(x - nextCentre.x, z - nextCentre.z) < RADIUS
        const anyInArea = (p: Float32Array) => {
          for (let i = 0; i < p.length; i += 2) if (inArea(p[i], p[i + 1])) return true
          return false
        }

        nextNetwork = {
          edges: cachedAllRoads.edges.filter((e) => anyInArea(e.points)),
          junctions: cachedAllRoads.junctions.filter((j) => anyInArea(j.outline)),
          islands: cachedAllRoads.islands.filter((i) => anyInArea(i.ring)),
        }

        const addPillar = (s: number, u: number, width: number, length = width) => {
          pillars.push({ s, u, width, length })
        }
        const station = line6.stations.find((s) => Math.abs(s.at - MIDDLE) < 200)!.at - 60
        for (let s = 6615; s <= 6705; s += 30) for (const u of [-14.4, 14.4]) addPillar(s, u, 1.9)
        for (let s = station - 76; s <= station + 80; s += 30.5) for (const u of [-10, 10]) addPillar(s, u, 1.2)
        addPillar(6905, 0, 2.7)
        addPillar(6935, 0, 2.7)
        addPillar(6935, -7, 1.9)
        addPillar(6965, 0, 4.6, 3.4)
        addPillar(6965, -19.5, 1.9)
        addPillar(7048, -14.4, 1.9)
        addPillar(7048, 14.4, 1.9)

        const sections = createRoadSections(nextNetwork)
        islands = pillarIslands(nextNetwork, sections, pillars).concat(roadIslands(nextNetwork))
        beams = crossbeams(pillars)
        underLine = alongLine(MIDDLE - RADIUS, MIDDLE + RADIUS)
      }

      if (disposed || seq !== loadSeq) return

      // Swap scene contents in place.
      disposeGroupGeometries(networkRoot)
      activeNetwork = nextNetwork
      centre = nextCentre
      roads.setOrigin(centre)
      roads.material.wireframe = state.wireframe

      city = new T.Group()
      metro = new T.Group()
      deck = new T.Group()
      scaleGroup = new T.Group()
      levels = {} as Record<Lod, T.Group>
      propLevels = {} as Record<Lod, T.Group>
      for (const off of lodItems) off()
      lodItems = []
      chunkMeshes = []
      networkRoot.add(city, metro, deck, scaleGroup)

      const addSolid = (geo: T.BufferGeometry | null, mat: T.Material, into: T.Group) => {
        if (!geo) return
        const mesh = new T.Mesh(geo, mat)
        mesh.castShadow = mesh.receiveShadow = true
        into.add(mesh)
      }

      const nextViews: Record<string, Pose> = {}
      if (kind === 'test') {
        Object.assign(nextViews, TEST_VIEWS)
        const boxes: T.BufferGeometry[] = []
        for (const p of piers) boxes.push(new T.BoxGeometry(2, 9, 2).translate(p.x, 4.5, p.z))
        addSolid(mergeAndDispose(boxes), metroMat, metro)

        for (const [w, h, d, x, z] of [
          [0.45, 1.7, 0.3, -14.5, -22],
          [1.7, 1.45, 4.2, -6, -28],
          [2.5, 3, 10, 6.5, 30],
        ]) {
          const box = new T.Mesh(new T.BoxGeometry(w, h, d), scaleMat)
          box.position.set(x, h / 2 + (w < 1 ? 0.32 : 0), z)
          box.castShadow = box.receiveShadow = true
          scaleGroup.add(box)
        }
      } else if (cachedCorridor) {
        const inArea = (x: number, z: number) => Math.hypot(x - centre.x, z - centre.z) < RADIUS
        const anyInArea = (p: Float32Array) => {
          for (let i = 0; i < p.length; i += 2) if (inArea(p[i], p[i + 1])) return true
          return false
        }

        const blocks: T.BufferGeometry[] = []
        for (let j = 0; j < cachedCorridor.count; j++) {
          for (const f of cachedCorridor.features(j)) {
            if (f.kind !== BUILDING || !anyInArea(f.rings[0])) continue
            const [outer, ...holes] = f.rings.map((ring) =>
              Array.from(
                { length: ring.length / 2 },
                (_, i) => new T.Vector2(ring[i * 2] - centre.x, centre.z - ring[i * 2 + 1]),
              ),
            )
            const shape = new T.Shape(outer)
            shape.holes = holes.map((h) => new T.Path(h))
            blocks.push(
              new T.ExtrudeGeometry(shape, { depth: f.height || 9, bevelEnabled: false }).rotateX(-Math.PI / 2),
            )
          }
        }
        addSolid(mergeAndDispose(blocks), cityMat, city)

        const boxes: T.BufferGeometry[] = []
        const span = (s0: number, s1: number, off: number, width: number, y: number, height: number) => {
          const a = onPiers(s0, off).sub(centre)
          const b = onPiers(s1, off).sub(centre)
          const geo = new T.BoxGeometry(width, height, a.distanceTo(b) + 0.05)
          geo.rotateY(Math.atan2(b.x - a.x, b.z - a.z))
          geo.translate((a.x + b.x) / 2, y + height / 2, (a.z + b.z) / 2)
          boxes.push(geo)
        }
        for (const p of pillars) span(p.s - p.length / 2, p.s + p.length / 2, p.u, p.width, 0, DECK_UNDERSIDE)
        for (const s of new Set(pillars.map((p) => p.s))) {
          const legs = pillars.filter((p) => p.s === s)
          if (legs.length < 2) continue
          const lo = Math.min(...legs.map((p) => p.u))
          const hi = Math.max(...legs.map((p) => p.u))
          span(s - 0.9, s + 0.9, (lo + hi) / 2, hi - lo + 1.9, DECK_UNDERSIDE - 2.2, 2.2)
        }
        addSolid(mergeAndDispose(boxes.splice(0)), metroMat, metro)

        for (let s = MIDDLE - RADIUS; s < MIDDLE + RADIUS; s += 5) {
          span(s, s + 5, 0, DECK_HALF * 2, DECK_UNDERSIDE, 2.2)
        }
        const stAt = line6.stations.find((s) => Math.abs(s.at - MIDDLE) < 200)!.at
        for (let s = stAt - 132; s < stAt + 12; s += 6) {
          span(s, s + 6, 0, STATION_HALF * 2, DECK_UNDERSIDE + 2.2, 5)
        }
        addSolid(mergeAndDispose(boxes), metroMat, deck)

        const at = (eye: [number, number, number], target: [number, number, number], fov = 46): Pose => {
          const toWorld = ([s, off, y]: [number, number, number]) =>
            onPiers(s, off).sub(centre).setY(y).toArray() as [number, number, number]
          return [toWorld(eye), toWorld(target), fov]
        }

        Object.assign(nextViews, {
          train: at([6885, -6.5, 15.5], [6975, -13, 0], 60),
          street: at([6968, -7, 2.6], [6900, -4, 1], 62),
          aerial: at([7190, -120, 150], [6930, 0, 0], 46),
          'junction-low': at([7048, -10, 5], [7004, 12, 0], 60),
          'metro-median': at([6940, -6.5, 3.4], [6962, 0, 0], 50),
          footpath: at([6640, 8, 4], [6668, 16, 0], 55),
          station: at([7010, 45, 42], [6820, 0, 0], 46),
          'train-open': at([6885, -2, 15.5], [6975, 0, 0], 60),
          junction: at([7062, -30, 62], [7006, 0, 0], 55),
          asphalt: at([6960, -9, 6], [6978, -7, 0], 50),
          'footpath-low': at([6650, 11, 1.7], [6690, 14.5, 0.8], 60),
          top: [[0, 200, 89], [0, 0, 88], 60],
          'pillar-median': at([6888, -6, 5], [6906, 0, 0.3], 50),
          'pillar-road': at([6920, -13, 6], [6936, -5, 0], 55),
          'pillar-footpath': at([6630, 7, 4], [6645, 14.4, 0.3], 50),
          'pillar-open': at([6950, -10, 7], [6966, -19, 0], 55),
          'pillar-station': at([6760, -2, 7], [6795, -10, 0], 60),
          'pillar-top': at([6950, -7, 46], [6950.5, -7, 0], 62),
        })

        const bends = activeNetwork.junctions
          .flatMap((j) => j.corners)
          .filter((c) => c.kerb > 4 && c.ring.length > c.kerb * 2 + 2)
        const score = ({ ring: r, kerb: k }: (typeof bends)[number]) => {
          const a = Math.hypot(r[0] - r[r.length - 2], r[1] - r[r.length - 1])
          const b = Math.hypot(r[2 * k] - r[2 * k - 2], r[2 * k + 1] - r[2 * k - 1])
          return Math.min(a, b) + Math.min(1, Math.abs(a - b)) * 2
        }
        const bend = [...bends].sort((a, b) => score(b) - score(a))[0]
        if (bend) {
          const { ring: r, kerb: k } = bend
          const x = (r[0] + r[2 * k - 2]) / 2 - centre.x
          const z = (r[1] + r[2 * k - 1]) / 2 - centre.z
          nextViews['paving-join'] = [[x, 15, z + 3], [x, 0, z], 58]
        }
        for (const [name, x, z, h] of [
          ['small-corner', -1533.2, -2924.7, 9],
          ['small-crossing', -1647.41, -2611.45, 8],
          ['large-corner', -1493.6, -2763.9, 18],
          ['tangent-cuts', -1483.3, -2659.3, 12],
        ] as const) {
          const c = bends.find(({ ring }) => Math.hypot(ring[0] - x, ring[1] - z) < 0.4)
          if (!c) continue
          const p = c.ring
          const k = 2 * c.kerb
          const cx = (p[0] + p[k - 2]) / 2 - centre.x
          const cz = (p[1] + p[k - 1]) / 2 - centre.z
          nextViews[name] = [[cx, h, cz + 0.1], [cx, 0, cz], 56]
        }

        const addCornerView = (name: string, s: number, off: number) => {
          const want = onPiers(s, off)
          let best: Float32Array | undefined
          let minD = Infinity
          for (const j of activeNetwork.junctions) {
            for (const c of j.corners) {
              const e = Math.hypot(c.ring[0] - want.x, c.ring[1] - want.z)
              if (e < minD && c.kerb > 3) {
                minD = e
                best = c.ring
              }
            }
          }
          if (!best) return
          let x = 0
          let z = 0
          for (let i = 0; i < best.length; i += 2) {
            x += (best[i] * 2) / best.length
            z += (best[i + 1] * 2) / best.length
          }
          const tgt = new T.Vector3(x - centre.x, 0.2, z - centre.z)
          const roadDir = onPiers(s).sub(centre).sub(tgt).setY(0).normalize()
          const eye = tgt.clone().addScaledVector(roadDir, 13)
          nextViews[name] = [[eye.x, 8, eye.z], tgt.toArray() as [number, number, number], 55]
        }
        addCornerView('corner', 7005, -30)
        addCornerView('side-road', 6660, 14)
      }

      // Build chunked road and prop meshes for all LODs.
      const chunkOf = (x: number, z: number) => {
        if (kind === 'test') return Math.floor((z + 2000) / CHUNK)
        let best = Infinity
        let at = 0
        for (const [px, pz, s] of SAMPLES) {
          const d = (x - px) ** 2 + (z - pz) ** 2
          if (d < best) {
            best = d
            at = s
          }
        }
        return Math.floor(at / CHUNK)
      }

      const parts = splitRoads(activeNetwork, chunkOf, islands)
      const originOf = (part: ReturnType<typeof splitRoads> extends Map<number, infer P> ? P : never): [number, number] => {
        const first = part.spans[0]
        if (!first && !part.junctions.length) {
          const isl = islands[part.islands![0]]
          return [Math.round(isl.x), Math.round(isl.z)]
        }
        const points = first ? activeNetwork.edges[first.edge].points : activeNetwork.junctions[part.junctions[0]].outline
        const at = first ? first.from : 0
        return [Math.round(points[at * 2]), Math.round(points[at * 2 + 1])]
      }

      /** Per chunk, its road and prop mesh at each level (null where a level has nothing). */
      const chunks = new Map<number, { road: (T.Mesh | null)[]; prop: (T.Mesh | null)[] }>()
      for (const lod of LODS) {
        const pGroup = new T.Group()
        const rGroup = new T.Group()
        for (const [key, part] of parts) {
          const origin = originOf(part)
          let chunk = chunks.get(key)
          if (!chunk) chunks.set(key, (chunk = { road: [], prop: [] }))
          const pData = buildPropGeometry(activeNetwork, lod, { origin, part, obstacles: piers, islands, beams, underLine })
          let pMesh: T.Mesh | null = null
          if (pData.index.length) {
            pMesh = new T.Mesh(toPropBufferGeometry(pData), props.material)
            pMesh.position.set(origin[0] - centre.x, 0, origin[1] - centre.z)
            pMesh.castShadow = lod === 'near'
            pMesh.receiveShadow = true
            pGroup.add(pMesh)
          }
          chunk.prop.push(pMesh)
          const rData = buildRoadGeometry(activeNetwork, lod, { origin, part, islands })
          let rMesh: T.Mesh | null = null
          if (rData.index.length) {
            rMesh = new T.Mesh(toBufferGeometry(rData), roads.material)
            rMesh.position.set(origin[0] - centre.x, 0, origin[1] - centre.z)
            rMesh.castShadow = lod === 'near'
            rMesh.receiveShadow = true
            rGroup.add(rMesh)
          }
          chunk.road.push(rMesh)
        }
        networkRoot.add(pGroup, rGroup)
        propLevels[lod] = pGroup
        levels[lod] = rGroup
      }
      // One LOD item per chunk for its road and one for its props, bounded by their detailed level.
      networkRoot.updateMatrixWorld(true)
      const boundsOf = (meshes: (T.Mesh | null)[]) => {
        const box = new T.Box3()
        for (const m of meshes) if (m) box.union(new T.Box3().setFromObject(m))
        return box
      }
      const tris = (m: T.Mesh | null) => (m?.geometry.index ? m.geometry.index.count / 3 : 0)
      for (const [key, chunk] of chunks) {
        for (const m of [...chunk.road, ...chunk.prop]) if (m) chunkMeshes.push(m)
        const levelsOf = (list: (T.Mesh | null)[]) => list.map((m) => m ?? new T.Object3D())
        if (chunk.road.some(Boolean))
          lodItems.push(roadLod.register({ id: `road-${key}`, lodClass: 'large', levels: levelsOf(chunk.road), bounds: boundsOf(chunk.road), triangles: chunk.road.map(tris), manageShadows: true, fade: true }))
        // Props have LOD0 and LOD1 only: the near and mid meshes.
        const pl = chunk.prop.slice(0, 2)
        if (pl.some(Boolean))
          lodItems.push(propLod.register({ id: `props-${key}`, lodClass: 'medium', levels: levelsOf(pl), bounds: boundsOf(pl), triangles: pl.map(tris), manageShadows: true, fade: true }))
      }

      // Place decals and attach close-up decal views in Mirpur 10 mode.
      const decals = placeDecals(activeNetwork, { islands })
      roads.setDecals(decals)
      decalCount = decals.length
      if (kind === 'mirpur') {
        const near = (x: number, z: number) => Math.hypot(x - centre.x, z - centre.z)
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
          for (const d of decals) {
            if (
              d.type === type &&
              d.surface === surface &&
              near(d.x, d.z) > 40 &&
              (!best || near(d.x, d.z) < near(best.x, best.z))
            ) {
              best = d
            }
          }
          if (!best) continue
          const x = best.x - centre.x
          const z = best.z - centre.z
          if (name === 'litter-b') {
            nextViews['median-gutter'] = [
              [x - 4 * best.sin - 4 * best.cos, 4.2, z + 4 * best.cos - 4 * best.sin],
              [x, 0, z],
              55,
            ]
          }
          nextViews['close-' + name] = [[x - 2.2, 2.6, z - 2.2], [x, surface ? 0.32 : 0, z], 50]
        }
        // Close-up presets for procedural road markings & directional puddles.
        for (const [label, type, back, height] of [
          ['close-zebra', PROC_DECAL.zebraStop, 10, 6.5],
          ['close-zebra-exit', PROC_DECAL.zebraOnly, 9, 6],
          ['close-box', PROC_DECAL.boxJunction, 18, 16],
          ['close-arrow-uturn', PROC_DECAL.arrowUturn, 8, 5],
          ['close-arrow-straight', PROC_DECAL.arrowStraight, 8, 5],
          ['close-puddle', PROC_DECAL.puddle, 7, 3.2],
        ] as const) {
          let best: Decal | undefined
          for (const d of decals) {
            if (d.type !== type) continue
            if (!best || near(d.x, d.z) < near(best.x, best.z)) best = d
          }
          if (!best) continue
          const x = best.x - centre.x
          const z = best.z - centre.z
          // Look along the carriageway travel direction (+u), aimed past the puddle center so downstream streaks show.
          const aimX = label === 'close-puddle' ? x + best.cos * 1.5 : x
          const aimZ = label === 'close-puddle' ? z + best.sin * 1.5 : z
          nextViews[label] = [[x - best.cos * back, height, z - best.sin * back], [aimX, 0, aimZ], 52]
        }
      }

      views = nextViews
      stage.setShadowRange(kind === 'mirpur' ? 180 : 120)
      applyLod()
      rebuildViewDropdown()
      if (applyCamera && views.train) setView('train')
    }

    const cleanup = () => {
      if (disposed) return
      disposed = true
      loadSeq++
      viewBinding?.dispose()
      viewBinding = null
      disposeGroupGeometries(networkRoot)
      for (const off of lodItems) off()
      roadLod.dispose()
      propLod.dispose()
      ground.geometry.dispose()
      groundMat.dispose()
      cityMat.dispose()
      metroMat.dispose()
      scaleMat.dispose()
      roads.dispose()
      props.dispose()
      root.removeFromParent()
      root.clear()
      restoreMetroFiles()
    }

    networkBinding.on('change', () => {
      void stage.runBusy(
        state.network === 'mirpur' ? 'Loading Mirpur 10 roads…' : 'Building test road network…',
        () => loadNetwork(state.network, true),
      )
    })
    lodBinding.on('change', () => applyLod())
    propsBinding.on('change', () => applyLod())
    wireBinding.on('change', () => {
      roads.material.wireframe = state.wireframe
    })

    // Wait for road & prop texture atlases to finish loading (best effort; placeholders render until ready).
    await Promise.all([roads.ready, props.ready])
    if (disposed) {
      cleanup()
      return { dispose: () => {} }
    }

    // Load initial network.
    await loadNetwork('mirpur', false)
    if (disposed) {
      cleanup()
      return { dispose: () => {} }
    }

    const toPreset = (label: string, viewKey: string): CameraPreset | null => {
      const p = views[viewKey]
      return p ? { label, eye: p[0], target: p[1], fov: p[2] ?? 46 } : null
    }
    const keyPresets: CameraPreset[] = [
      toPreset('Train', 'train'),
      toPreset('Street', 'street'),
      toPreset('Junction', 'junction'),
      toPreset('Aerial', 'aerial'),
      toPreset('Footpath', 'footpath'),
      toPreset('Top', 'top'),
    ].filter((p): p is CameraPreset => p !== null)

    // Sync initial visibility of metro/deck for the starting 'train' view.
    if (views.train) {
      metro.visible = !OPEN_VIEWS.has('train')
      deck.visible = !OPEN_VIEWS.has('train')
    }

    return {
      presets: keyPresets,
      update(dt) {
        if (state.lod !== 'auto') return
        // dt drives the timed, dithered cross-fade between levels (src/lod/dither.ts).
        roadLod.update(stage.camera, undefined, dt)
        propLod.update(stage.camera, undefined, dt)
      },
      stats() {
        const visibleTris = (groups: Record<Lod, T.Group>) =>
          LODS.reduce(
            (n, l) => n + (groups[l]?.visible ? groups[l].children.reduce((k, m) => k + (m.visible ? ((m as T.Mesh).geometry?.index?.count ?? 0) / 3 : 0), 0) : 0),
            0,
          )
        const label = state.network === 'mirpur' ? 'Mirpur 10' : 'Test'
        let lod = `LOD ${state.lod}`
        if (state.lod === 'auto') {
          const r = roadLod.stats(),
            p = propLod.stats()
          lod = `LOD auto · roads ${r.byLevel.join('/')} · props ${p.byLevel[0]}/${p.byLevel[1]}, ${p.culled} gone`
        }
        return `${label} · ${lod} · ${activeNetwork.edges.length} edges · ${activeNetwork.junctions.length} jct · ${Math.round(visibleTris(levels) + visibleTris(propLevels)).toLocaleString()} tris · ${decalCount.toLocaleString()} decals`
      },
      dispose: cleanup,
    }
  },
}
