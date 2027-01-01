import { stage } from './loading'
import * as T from 'three'
import { loadSurfaces, tiledBox } from './materials'
import { bend, guideway } from './guideway'
import { mergeSteps, type Part } from './merge'
import { stations } from './sim'
import { loadCorridor } from './corridor'
import { cityStream } from './stream'
import { createGameRoads, getRoadsMode, type GameRoads, type RoadSource, type RoadsMode } from './roads/game'
import { loadRoads } from './roads/network'
import { createRoadSections, type RoadSections } from './roads/section'
import type { RoadNetwork } from './roads/types'
import { createGameViaduct, getViaductMode, type GameViaduct, type ViaductMode } from './viaductgen/game'
import { planLine6 } from './viaductgen/plan'
import { metroPlanData } from './metro/pillars.data'
import { yardData, yardLine } from './metro/yard.data'
import { lineCurve } from './metro/yard-edit'
import { layYard } from './metro/yard'
import { portsOf, type PortStation } from './metro/ports'
import { createYard } from './viaductgen/yard'
import { night, patch } from './nightlight'
import { createTerrainMaterial } from './terrain/material'
import { buildKitStation, updateStations } from './stations'
import type { StationMade, StationSource } from './stationmeshes'
import { siteOf, stationSpan } from './stationsite'
import { alike, lineStretch } from './linefollow'
import type { Corridor } from './corridor'
import type { FleetKit } from './kits'
import { LOD_CONFIG, getActiveProfile, pickThresholdsLod } from './lod/index.ts'

const STATION_LOD = LOD_CONFIG.overrides.stations

let seed = 601
function rand() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}
function pick<T>(a: T[]) {
  return a[Math.floor(rand() * a.length)]
}
const box = new T.BoxGeometry(),
  cyl = new T.CylinderGeometry(0.5, 0.5, 1, 12)
const solid = new T.MeshLambertMaterial()
export const bulbs = new T.MeshBasicMaterial()
const head = new T.SphereGeometry(0.5, 8, 6)
let concrete: T.Material, trackBed: T.Material, platform: T.Material
let corridor: Corridor
const up = new T.Vector3(0, 1, 0)
const turn = new T.Quaternion(),
  yaw = new T.Quaternion(),
  euler = new T.Euler()
/** Collects parts laid out in straight-line coordinates and bends them onto the route. */
class Batch {
  items = new Map<T.Material, Part[]>()
  origin: T.Vector3
  /** The z that a rigid object is placed at; without it, each part follows the line by itself. */
  anchor: number | undefined
  constructor(origin: T.Vector3) {
    this.origin = origin
  }
  private point(x: number, z: number) {
    const p = bend(x, this.anchor ?? z),
      back = z - (this.anchor ?? z)
    return { x: p.x + Math.sin(p.heading) * back, z: p.z + Math.cos(p.heading) * back, heading: p.heading }
  }
  add(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: string,
    m: T.Material = solid,
    g: T.BufferGeometry = box,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    // Long rigid-less boxes are cut into chords of the curve.
    const long = this.anchor === undefined && d > 9
    const count = long ? Math.ceil(d / 7) : 1,
      length = d / count
    const geometry = g === box && m.userData.metric ? tiledBox(w, h, length) : g
    for (let i = 0; i < count; i++) {
      const mid = z - d / 2 + (i + 0.5) * length
      let p = this.point(x, mid),
        stretched = length
      if (long) {
        const a = this.point(x, mid - length / 2),
          b = this.point(x, mid + length / 2)
        p = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, heading: Math.atan2(b.x - a.x, b.z - a.z) }
        stretched = Math.hypot(b.x - a.x, b.z - a.z)
      }
      turn.setFromEuler(euler.set(rx, ry, rz)).premultiply(yaw.setFromAxisAngle(up, p.heading))
      const matrix = new T.Matrix4().compose(
        new T.Vector3(p.x, y, p.z).sub(this.origin),
        turn,
        new T.Vector3(w, h, stretched),
      )
      this.push(m, geometry, matrix, col)
    }
  }
  push(m: T.Material, geometry: T.BufferGeometry, matrix: T.Matrix4, col: string) {
    if (!this.items.has(m)) this.items.set(m, [])
    this.items.get(m)!.push({ geometry, matrix, color: new T.Color(col) })
  }
  beam(a: number[], b: number[], w: number, d: number, color: string) {
    const [A, B] = [a, b].map(([x, y, z]) => {
      const p = this.point(x, z)
      return new T.Vector3(p.x, y, p.z).sub(this.origin)
    })
    turn.setFromUnitVectors(up, B.clone().sub(A).normalize())
    const matrix = new T.Matrix4().compose(
      A.clone().lerp(B, 0.5),
      turn,
      new T.Vector3(w, A.distanceTo(B), d),
    )
    this.push(solid, box, matrix, color)
  }
  *finish(group: T.Object3D, shadows = true, station = false, cast = shadows) {
    group.position.copy(this.origin)
    for (const [material, parts] of this.items) {
      const mesh = new T.Mesh(yield* mergeSteps(parts), material)
      mesh.castShadow = cast && (!station || material === solid)
      mesh.receiveShadow = shadows
      // The low-cost reflection pass includes the station shell and the city blocks.
      if (station) mesh.layers.enable(7)
      group.add(mesh)
      yield
    }
  }
}
const base = -14
/** What a station's meshes stand relative to. */
function originOf(index: number) {
  const centre = bend(2.15, 60 - stations[index].at)
  return new T.Vector3(centre.x, 0, centre.z)
}
function* station(scene: T.Object3D, index: number, made?: StationMade) {
  seed = seedFor(1000 + index)
  const { at } = stations[index],
    z = 60 - at,
    origin = originOf(index),
    // Small fittings receive shadows but stay out of the shadow pass.
    fittings = new Batch(origin),
    fit = fittings.add.bind(fittings)
  yield* buildKitStation(scene, index, origin, made)
  // On an island they wait clear of the stair wells and face out to the track on their own side.
  const island = siteOf(stations[index]).kind === 'island'
  for (const s of [-1, 1]) {
    const facing = island ? -s : s
    for (let j = 0; j < 23; j++) {
      const px = 2.15 + s * (island ? 3.45 + rand() * 0.5 : 4.45 + rand() * 0.6),
        pz = T.MathUtils.clamp(z - 61 + j * 5.4 + rand() * 1.6, z - 61, z + 61)
      const clothing = pick(['#d8d1bc', '#cd5839', '#286870', '#c2903e', '#544873', '#c74d63', '#20364b'])
      const ht = 0.86 + rand() * 0.21
      const skin = pick(['#995d40', '#c0845b', '#744634'])
      const person = (
        dx: number,
        y: number,
        dz: number,
        w: number,
        h: number,
        d: number,
        color: string,
        geo: T.BufferGeometry = cyl,
      ) => fit(px + dx, 1.095 + y * ht, pz + dz, w, h * ht, d, color, solid, geo)
      for (let leg of [-1, 1]) {
        person(0, 0.42, 0.112 * leg, 0.174, 0.79, 0.169, '#2c3541')
        person(-facing * 0.055, 0.047, 0.112 * leg, 0.28, 0.092, 0.16, '#1e2829', box)
        person(0, 1.075, 0.246 * leg, 0.115, 0.525, 0.134, clothing)
        person(0, 0.813, 0.246 * leg, 0.113, 0.125, 0.108, skin, head)
      }
      person(0, 1.08, 0, 0.28, 0.716, 0.43, clothing)
      person(0, 1.43, 0, 0.27, 0.21, 0.425, clothing, head)
      person(0, 1.59, 0, 0.244, 0.317, 0.216, skin, head)
      person(0.026 * facing, 1.672, 0, 0.244, 0.205, 0.238, '#302825', head)
    }
    yield
  }
  yield* fittings.finish(scene, true, true, false)
  // Passengers and fittings cast into the station's own lights only (lights.ts).
  scene.userData.station = true
  for (const o of scene.children)
    if ((o as T.Mesh).material === solid && !o.castShadow) o.userData.spotCaster = true
}
function seedFor(n: number) {
  return Math.imul(n + 601, 2654435761) >>> 0
}
const CHUNK = 144
const BEHIND = 600,
  AHEAD = 900,
  KEEP = 300

// One 144 m slice of viaduct, covering chainage 144j - 144 to 144j.
function* chunk(railGroup: T.Group, j: number) {
  seed = seedFor(j)
  const z = -CHUNK * j
  const centre = bend(2.15, z + CHUNK / 2),
    rails = new Batch(new T.Vector3(centre.x, 0, centre.z))
  yield* guideway(rails, CHUNK * (j - 1), CHUNK * j, { concrete, trackBed, paint: solid })
  yield* rails.finish(railGroup)
}

type Piece = {
  from: number
  to: number
  rail: boolean
  groups: T.Group[]
  build: (group: T.Group) => Generator
  /** A station: what it is built of and where it lies, and that of the one shown. */
  shape?: () => unknown
  made?: unknown
  /** Built from a line that has changed since: shown until the new one is ready. */
  stale?: boolean
  /** Which station, when a builder may make it; what was asked of it, what came back, and whether it could not. */
  index?: number
  asked?: unknown
  got?: { shape: unknown; made: StationMade }
  failed?: boolean
}

/** Bytes of a station that go to the graphics card in one frame (prevents upload hitches while driving). */
const UPLOAD = 1e6

/** Lets a few more of the meshes be uploaded, from `at` on; where it got to. */
function reveal(meshes: T.Mesh[], at: number) {
  for (let bytes = 0; at < meshes.length && bytes < UPLOAD; at++) {
    const { geometry } = (meshes[at].visible = true, meshes[at])
    for (const a of Object.values(geometry.attributes)) bytes += a.array.byteLength
    bytes += geometry.index?.array.byteLength ?? 0
  }
  return at
}

/** Builds the line around the train a few milliseconds at a time and drops what falls behind. */
function stream(scene: T.Object3D, includeLegacyGuideway = true) {
  const pieces: Piece[] = []
  const piece = (from: number, to: number, rail: boolean, build: (group: T.Group) => Generator) => {
    const p: Piece = { from, to, rail, groups: [], build }
    pieces.push(p)
    return p
  }
  const end = stations[stations.length - 1].at + 250
  if (includeLegacyGuideway) {
    for (let j = -3; j <= Math.ceil((end + AHEAD) / CHUNK); j++)
      piece(CHUNK * (j - 1), CHUNK * j, true, (group) => chunk(group, j))
  }
  stations.forEach((st, i) => {
    const p = piece(...stationSpan(st), false, (group) => {
      const made = p.got?.made
      p.got = undefined
      return station(group, i, made)
    })
    p.index = i
    p.shape = () => {
      const { at, ...own } = stations[i]
      return [JSON.stringify(own.entrances), own, stations[0].en, stations.at(-1)!.en, lineStretch(...stationSpan(stations[i]))]
    }
  })

  const built = new Set<Piece>()
  /** `upload`: built, and in the scene with nothing drawn until all of it is on the graphics card. */
  let job: { piece: Piece; work: Generator; group: T.Group; made: unknown; upload?: { meshes: T.Mesh[]; at: number } } | undefined
  let source: StationSource | undefined
  /** Whether p can be started on: with a builder, a station only once that has sent it, which is asked for here. */
  function ready(p: Piece, budget: number) {
    if (p.index === undefined || !source || budget <= 0 || p.failed) return true
    const shape = p.shape!()
    if (p.got && alike(p.got.shape, shape)) return true
    p.got = undefined
    if (p.asked === undefined) {
      const taken = source(p.index, originOf(p.index), (made) => {
        const asked = p.asked
        p.asked = undefined
        if (!made) p.failed = true
        else if (alike(asked, p.shape!())) p.got = { shape: asked, made }
      })
      if (taken) p.asked = shape
    }
    return false
  }
  const near = (p: Piece, at: number, keep: number) =>
    p.to >= at - BEHIND - keep && p.from <= at + AHEAD + keep
  const wanted = (p: Piece) => !built.has(p) || !!p.stale
  function next(at: number, budget: number) {
    const gap = (p: Piece) => Math.abs((p.from + p.to) / 2 - at)
    const due = pieces.filter((p) => wanted(p) && near(p, at, 0)).sort((a, b) => gap(a) - gap(b))
    return due.find((p) => ready(p, budget))
  }
  function free(group: T.Group) {
    scene.remove(group)
    group.userData.release?.()
    group.traverse((child) => {
      const mesh = child as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>
      if (!mesh.isMesh) return
      // Materials are shared, apart from each station's banner.
      if (mesh.material.userData.own) {
        mesh.material.map!.dispose()
        mesh.material.dispose()
      }
      mesh.geometry.dispose()
    })
  }
  /** Gives up what is being put together, and frees what it took. */
  function abandon() {
    if (!job) return
    if (job.upload) free(job.group)
    else job.work.return(undefined)
    job = undefined
  }
  function dispose(p: Piece) {
    p.groups.forEach(free)
    built.delete(p)
    p.stale = false
    p.got = undefined
  }
  function update(at: number, budget: number) {
    for (const p of built) if (!near(p, at, p.stale ? 0 : KEEP)) dispose(p)
    if (job && !near(job.piece, at, KEEP)) abandon()
    if (budget < 0) return
    const start = performance.now()
    do {
      if (!job) {
        const p = next(at, budget)
        if (!p) return
        const group = new T.Group()
        group.userData.layer = p.rail ? 'deck' : 'stations'
        job = { piece: p, group, made: p.shape?.(), work: p.build(group) }
      }
      if (job.upload) {
        const { meshes, at: from } = job.upload
        // One lot a frame.
        if (from < meshes.length) return void (job.upload.at = reveal(meshes, from))
        for (const mesh of meshes) mesh.geometry.setDrawRange(0, Infinity)
      } else {
        if (!job.work.next().done) continue
        // Stagger GPU mesh upload during play (and Studio replacements) so a full station never stalls one frame.
        if (budget > 0) {
          const meshes: T.Mesh[] = []
          job.group.traverse((o) => {
            const mesh = o as T.Mesh
            if (!mesh.isMesh || !mesh.visible) return
            mesh.visible = false
            mesh.geometry.setDrawRange(0, 0)
            meshes.push(mesh)
          })
          scene.add(job.group)
          job.upload = { meshes, at: 0 }
          continue
        }
      }
      const { piece: p, group, made } = job
      if (built.has(p)) dispose(p)
      p.groups = [group]
      p.made = made
      scene.add(group)
      built.add(p)
      job = undefined
    } while (performance.now() - start < budget)
  }
  /** The line is another now: the stations that lie elsewhere or are built otherwise are built again. */
  function reline() {
    for (const p of pieces) {
      if (!p.shape) continue
      const i = pieces.filter((q) => q.shape).indexOf(p)
      ;[p.from, p.to] = stationSpan(stations[i])
      const now = p.shape()
      p.stale = built.has(p) && !alike(p.made, now)
      if (job?.piece === p && !alike(job.made, now)) abandon()
    }
  }
  const pending = (at: number) => pieces.filter((p) => wanted(p) && near(p, at, 0)).length
  /** Stations are built by this from now on, except where `update` has no budget. */
  const useBuilder = (next: StationSource) => void (source = next)
  return { built, update, pending, reline, useBuilder }
}

/** An edited map to show in place of the baked one: no traffic, and the roads worked out elsewhere. */
export type LiveData = {
  corridor: Corridor
  network: RoadNetwork
  sections: RoadSections
  roads: RoadSource
  /** Materials whose meshes come later: their shaders can be built meanwhile. */
  warm(materials: T.Material[]): void
}

export async function scenery(
  scene: T.Scene,
  world: T.Object3D,
  start: number,
  fleet: Promise<FleetKit>,
  clock = { hour: 12 },
  roadsMode: RoadsMode = getRoadsMode(),
  viaductMode: ViaductMode = getViaductMode(),
  /** Told as each loading step ends; `parallel` for one of several running side by side. */
  mark: (step: string, parallel?: boolean) => void = () => {},
  /**
   * Builds only what is nearest `start` (one station section, one viaduct segment, four road
   * meshes) and leaves the rest to updateScene. For the Studio; the game builds it all.
   */
  nearOnly = false,
  /** The world's data from somewhere else than the baked files (the Studio's live view). */
  live?: LiveData,
) {
  const timed = <V>(step: string, work: Promise<V>) => work.then((value) => (mark(step, true), value))
  const [surfaces, lineData, vehicles] = await Promise.all([
    timed('surface textures', loadSurfaces()),
    timed('corridor data', live ? Promise.resolve(live.corridor) : loadCorridor()),
    fleet,
  ])
  mark('scenery: surfaces + corridor')
  corridor = lineData
  concrete = surfaces.concrete
  platform = surfaces.platform
  trackBed = surfaces.track
  let sharedNetwork: Awaited<ReturnType<typeof loadRoads>> | undefined
  let sharedSections: ReturnType<typeof createRoadSections> | undefined
  if (roadsMode !== 'old' || viaductMode === 'new') {
    await stage(43, 'Loading road network…', roadsMode === 'mirpur' ? 'Mirpur 10' : 'MRT Line 6')
    sharedNetwork = live?.network ?? (await loadRoads('./route/roads.bin.gz'))
    mark('loadRoads (fetch + decode)')
    sharedSections = live?.sections ?? createRoadSections(sharedNetwork)
    mark('createRoadSections')
  }
  const viaductPlan = viaductMode === 'new' ? planLine6(sharedSections, metroPlanData) : undefined
  mark('planLine6')
  let roads: GameRoads | undefined
  if (roadsMode !== 'old') {
    await stage(44, 'Preparing roads…', roadsMode === 'mirpur' ? 'Mirpur 10' : 'MRT Line 6')
    roads = await createGameRoads(world, roadsMode, {
      network: sharedNetwork,
      sections: sharedSections,
      pillars: viaductPlan?.footprints,
      source: live?.roads,
    })
    live?.warm(roads.materials)
    mark('createGameRoads (islands, split, road textures)')
  }
  let viaduct: GameViaduct | undefined
  if (viaductMode === 'new') {
    await stage(44, 'Loading viaduct materials…', 'MRT Line 6')
    viaduct = await createGameViaduct(world, sharedSections, viaductPlan, start)
    mark('createGameViaduct (textures, materials)')
  }
  // The drawn tracks beside the line, in the viaduct's own material.
  const yard = viaduct && createYard(world, viaduct.materials)
  yard?.setPlan(viaduct!.plan.segments)
  const yardStations = (yardLine as { stations?: PortStation[] }).stations ?? []
  const yardCurve = lineCurve(yardLine.points, yardLine.spans, yardStations)
  yard?.set(layYard(yardData, undefined, yardCurve, false, yardLine.links, portsOf(yardStations, yardCurve)))
  yard?.update()
  await stage(45, 'Building city scenery…', 'Map data © OpenStreetMap contributors')
  const skipRoad = roads ? (roads.mode === 'new' ? 'all' : roads.covers) : undefined
  const roadData =
    roads?.mode === 'new'
      ? { network: roads.network, groundAt: roads.sections.groundAt, islands: roads.islands, medianBushes: roads.medianBushes }
      : undefined
  const city = cityStream(world, corridor, surfaces.asphalt, vehicles, skipRoad, roadData, clock, !live)
  // Kinds of land the map has none of yet may be drawn on it.
  live?.warm(city.landMaterials)
  // Merged chunks carry their tints per vertex.
  for (const m of [solid, bulbs, concrete, platform, trackBed, surfaces.asphalt])
    (m as T.MeshLambertMaterial).vertexColors = true
  for (const m of [solid, concrete, platform, trackBed]) patch(m, { station: true })
  const ground = new T.Mesh(
    new T.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2),
    // Pushed back in depth so the roads and parks lying on it always win.
    createTerrainMaterial({ variant: 'ground', polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 }),
  )
  ground.name = 'ground'
  ground.receiveShadow = true
  // Drawn after the city, so that hidden stretches of it cost nothing.
  ground.renderOrder = 1
  // Include the ground plane in reflection probes so downward rays never see blue sky.
  ground.layers.enable(7)
  scene.add(ground)
  // The building worker gets going at once, alongside the rest of the loading.
  city.buildings.prefetch(start)
  const line = stream(world, viaductMode === 'old')
  mark('city scenery (areas, shore, landmarks, trees, traffic)')
  const total = line.pending(start)
  /** For the timings: how many of `all` were built. */
  const built = (done: number, all: number) => (nearOnly ? `${done} of ${all}` : `${all}`)
  for (let done = 0; line.pending(start) && !(nearOnly && done); done++) {
    await stage(
      49 + Math.floor((18 * done) / total),
      viaductMode === 'new' ? 'Building the stations…' : 'Building the route…',
      done + 1 + ' of ' + total + ' sections',
    )
    // A zero budget advances one step, so finish a section before the next paint.
    const left = line.pending(start)
    while (line.pending(start) === left) line.update(start, 0)
  }
  mark(`stations (${built(total - line.pending(start), total)} sections)`)
  if (viaduct) {
    const vTotal = viaduct.pending(start)
    let done = 0
    while (viaduct.pending(start) && !(nearOnly && done)) {
      await stage(64, 'Building the viaduct…', ++done + ' of ' + vTotal + ' sections')
      viaduct.update(start, 1000, 0)
    }
    if (!nearOnly) viaduct.update(start, 1000, 0)
    mark(`viaduct segments (${built(done, vTotal)})`)
  }
  const sections = city.pending(start)
  while (city.pending(start)) {
    await stage(68, 'Building the city…', sections - city.pending(start) + 1 + ' of ' + sections + ' blocks')
    const left = city.pending(start)
    while (city.pending(start) === left) city.update(start, 1000, 0)
  }
  mark(`city road blocks (${sections})`)
  if (roads) {
    const roadTotal = roads.pending(start)
    let done = 0
    // Near only: the four nearest meshes, the chunk at `start` at every LOD and the next one.
    while (roads.pending(start) && !(nearOnly && done >= 4)) {
      await stage(68, 'Building the roads…', ++done + ' of ' + roadTotal + ' chunks')
      roads.update(start, 1000, 0)
    }
    if (!nearOnly) roads.update(start, 1000, 0)
    mark(`road chunks (${built(done, roadTotal)} LOD meshes)`)
  }
  let stationDebugOn = false
  let stationDebugMats: T.MeshLambertMaterial[] | undefined
  const applyStationDebug = (group: T.Object3D, rail: boolean) => {
    if (rail) return
    if (!stationDebugMats) {
      stationDebugMats = [
        new T.MeshLambertMaterial({ color: '#33c25b' }),
        new T.MeshLambertMaterial({ color: '#f2c230' }),
      ]
    }
    for (const o of group.children) {
      o.traverse((child) => {
        const m = child as T.Mesh
        if (!m.isMesh) return
        if (!m.userData.origMat) m.userData.origMat = m.material
        const isDetail = !!o.userData.detail
        m.material = stationDebugOn
          ? stationDebugMats![isDetail ? 0 : 1]
          : (m.userData.origMat as T.Material)
      })
    }
  }
  return {
    corridor,
    roads,
    viaduct,
    yard,
    vehicles,
    traffic: city.traffic,
    trafficDebug: city.trafficDebug,
    trees: city.trees,
    setLand: city.setLand,
    footbridges: city.footbridges,
    walls: city.walls,
    buildings: city.buildings,
    steel: surfaces.steel,
    /** Station and guideway sections still to be built around chainage `at`. */
    linePending: line.pending,
    /** The line was edited while the world stands (the Studio). */
    relineStations: line.reline,
    useStationBuilder: line.useBuilder,
    setStationDebug(on: boolean) {
      if (on === stationDebugOn) return
      stationDebugOn = on
      for (const { rail, groups } of line.built) {
        for (const group of groups) applyStationDebug(group, rail)
      }
    },
    stationLodCounts() {
      let near = 0,
        mid = 0
      for (const { rail, groups } of line.built) {
        if (rail) continue
        for (const group of groups) {
          if (!group.visible) continue
          if (group.userData.detailShown === false) mid++
          else near++
        }
      }
      return { near, mid }
    },
    updateScene: (
      p: number,
      far: number,
      budget = 3,
      eye?: { x: number; z: number },
      opts?: { hideOuterCity?: boolean; hiddenInteriors?: Set<number> },
    ) => {
      // The ground stays under the train, in render space.
      const here = bend(0, -p)
      // Far from the line (the depot, seen in the Studio) it is under the eye instead: it only reaches so far.
      const at = eye && Math.hypot(eye.x - here.x, eye.z - here.z) > 600 ? eye : here
      ground.position.set(at.x + world.position.x, base - 0.01, at.z + world.position.z)
      const began = performance.now()
      const left = () => (budget <= 0 ? budget : budget - (performance.now() - began))
      // Pass -1 (visibility/dispose only) once this frame's streaming budget is spent so systems never pile up.
      const allow = (b: number) => (budget <= 0 ? b : b > 0.25 ? b : -1)
      line.update(p, budget)
      viaduct?.update(p, far, allow(left()))
      city.update(p, far, allow(left()))
      roads?.update(p, far, allow(left()))
      if (budget <= 0 || left() > 0.25) yard?.update(Math.max(0, left()))
      // Stations are open-sided above the parapet: on Low, hide unseen street-level roads & walls,
      // while keeping Buildings and Landmarks visible through the open arches.
      const showStreet = !opts?.hideOuterCity
      if (roads) roads.setVisible(showStreet)
      for (const child of world.children) {
        if (child.name === 'Walls') {
          child.visible = showStreet
        } else if (child.name === 'Buildings' || child.name === 'Landmarks') {
          child.visible = true
        }
      }
      const prof = getActiveProfile()
      const stationDetailRange = prof.distanceScale < 0.65 ? 65 : STATION_LOD.detailRange * prof.distanceScale
      const stationHyst = LOD_CONFIG.classes.large.hysteresis
      for (const { index, from, to, rail, groups } of line.built) {
        const gap = Math.abs((from + to) / 2 - p),
          visible = gap < far + (rail ? 70 : 120)
        const portalHidden = index !== undefined && !!opts?.hiddenInteriors?.has(index)
        for (const group of groups) {
          group.visible = visible
          if (!rail && visible) {
            const cur = group.userData.detailShown === false ? 1 : 0
            const next = pickThresholdsLod(gap, cur, [stationDetailRange], stationHyst, 2).level
            const showDetail = !portalHidden && next === 0
            group.userData.detailShown = showDetail
            for (const o of group.children) {
              if (o.userData.detail) o.visible = showDetail
              // Hide distant station passengers/fittings behind opaque outside-in fog cards (never the shell).
              else if (o.userData.spotCaster) o.visible = !portalHidden
            }
            if (stationDebugOn) applyStationDebug(group, rail)
          }
        }
      }
      updateStations(clock.hour, performance.now() / 1000, night.uLamps.value)
    },
  }
}
