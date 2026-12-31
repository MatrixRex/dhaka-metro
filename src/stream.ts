// Keeps the mapped city around the train: its roads and ground, buildings, trees and traffic.
import * as T from 'three'
import { cityMeshes } from './city'
import type { Corridor } from './corridor'
import { createLandmarks } from './landmarks'
import { createBuildings } from './buildings'
import { createKitBuildings } from './buildingkit/game/stream'
import { createTraffic } from './traffic'
import { createTraffic as createDhakaTraffic } from './traffic/index.ts'
import type { IslandObstacle } from './traffic/types'
import { createTrees } from './trees'
import { createFootbridges } from './footbridges'
import { createWalls } from './walls'
import { presentEntrances } from './stations'
import { createTreeline } from './treeline'
import type { FleetKit, View } from './kits'
import {
  LOD_CONFIG,
  getActiveProfile,
  scaleStreamWindow,
  type LodQualityProfile,
} from './lod/index.ts'
import type { Ground } from './roads/section'
import type { RoadNetwork } from './roads/types'
import type { MedianSpot } from './roads/props'

// Live references into src/lod/classes.json, scaled by the active quality profile.
const BASE_ROADS = LOD_CONFIG.overrides.roadsLegacy,
  BLOCK = 5

const noTraffic = {
  update(_at: number) {},
  present(_view: View) {},
  setQuality(_next: LodQualityProfile) {},
  setLow(_low: boolean) {},
  setDebug(_on: boolean) {},
  lodCounts: () => ({ near: 0, mid: 0, far: 0 }),
}

type Chunk = {
  s: number
  near?: T.Group
  far?: T.Group
}

export function cityStream(
  scene: T.Object3D,
  corridor: Corridor,
  asphalt: T.Material,
  vehicles: FleetKit,
  skipRoad?: 'all' | ((x: number, z: number) => boolean),
  roadData?: { network: RoadNetwork; groundAt: (x: number, z: number) => Ground; islands: IslandObstacle[]; medianBushes?: MedianSpot[] },
  clock = { hour: 12 },
  /** False leaves the streets empty (the Studio's live view, whose roads change under the traffic). */
  withTraffic = true,
) {
  const build = cityMeshes(corridor, asphalt, skipRoad)
  if (build.banks) scene.add(build.banks)
  const buildings =
    vehicles.buildingKit && withTraffic
      ? createKitBuildings(scene, corridor, vehicles.buildingKit.assets, vehicles.buildings.far, vehicles.buildingKit.workers)
      : createBuildings(scene, corridor, vehicles.buildings, vehicles.builders, !withTraffic)
  createLandmarks(scene)
  const footbridges = createFootbridges(scene, vehicles.buildings)
  const walls = createWalls(scene, roadData?.groundAt)
  const trees = createTrees(scene, corridor, vehicles.trees, roadData?.groundAt, roadData?.medianBushes)
  const treeline = createTreeline(scene, corridor, vehicles.trees)
  // The new road network has its own traffic; the old road modes keep the lane followers.
  const dhaka = roadData && withTraffic
    ? createDhakaTraffic(scene, vehicles.fleet, roadData.network, { clock, islands: roadData.islands, corridor })
    : undefined
  const traffic = dhaka ?? (withTraffic ? createTraffic(scene, corridor, vehicles.fleet) : noTraffic)
  const chunks: Chunk[] = Array.from({ length: corridor.count }, (_, j) => ({ s: corridor.middle(j) }))
  const blocks = Array.from({ length: Math.ceil(corridor.count / BLOCK) }, (_, i) => {
    const from = i * BLOCK,
      to = Math.min(corridor.count, from + BLOCK)
    const group = build.areas(from, to)
    scene.add(group)
    return { s: (corridor.middle(from) + corridor.middle(to - 1)) / 2, group }
  })

  const within = (c: Chunk, at: number, [behind, ahead]: number[], slack = 0) =>
    c.s >= at - behind - slack && c.s <= at + ahead + slack
  let profile: LodQualityProfile = getActiveProfile()
  const nearWin = () => scaleStreamWindow(BASE_ROADS.near, profile, 60)
  const farWin = () => scaleStreamWindow(BASE_ROADS.far, profile, 80)

  function dispose(group: T.Group) {
    scene.remove(group)
    group.traverse((child) => (child as T.Mesh).geometry?.dispose())
  }

  type Job = { chunk: Chunk; far: boolean; work: Generator<unknown, unknown> }
  let job: Job | undefined

  /** The nearest missing piece, main roads before all roads at the same distance. */
  function next(at: number): Job | undefined {
    if (skipRoad === 'all') return
    const NEAR = nearWin(),
      FAR = farWin()
    let best: { chunk: Chunk; far: boolean; j: number } | undefined,
      gap = Infinity
    chunks.forEach((chunk, j) => {
      for (const far of [true, false]) {
        if (far ? chunk.far : chunk.near) continue
        if (!within(chunk, at, far ? FAR : NEAR)) continue
        const d = Math.abs(chunk.s - at) + (far ? 0 : 1)
        if (d < gap) {
          gap = d
          best = { chunk, far, j }
        }
      }
    })
    if (best) return { chunk: best.chunk, far: best.far, work: best.far ? build.far(best.j) : build.near(best.j) }
  }

  const pending = (at: number) => {
    if (skipRoad === 'all') return 0
    const NEAR = nearWin(),
      FAR = farWin()
    return chunks.reduce((n, c) => n + +(!c.far && within(c, at, FAR)) + +(!c.near && within(c, at, NEAR)), 0)
  }

  /** Builds for at most the budget in milliseconds. A zero budget advances one step. */
  function step(at: number, budget: number) {
    const NEAR = nearWin(),
      FAR = farWin()
    if (job && !within(job.chunk, at, job.far ? FAR : NEAR, job.far ? FAR[2] : NEAR[2])) job = undefined
    const start = performance.now()
    do {
      job ??= next(at)
      if (!job) return
      const result = job.work.next()
      if (result.done) {
        const group = result.value as T.Group
        if (job.far) job.chunk.far = group
        else job.chunk.near = group
        scene.add(group)
        job = undefined
      }
    } while (performance.now() - start < budget)
  }

  function update(at: number, view: number, budget: number) {
    const NEAR = nearWin(),
      FAR = farWin()
    for (const c of chunks) {
      if (c.near && !within(c, at, NEAR, NEAR[2])) {
        dispose(c.near)
        c.near = undefined
      }
      if (c.far && !within(c, at, FAR, FAR[2])) {
        dispose(c.far)
        c.far = undefined
      }
    }
    step(at, budget)
    for (const c of chunks) {
      const visible = Math.abs(c.s - at) < view + 150
      if (c.near) c.near.visible = visible
      // The main roads alone, where the chunk has nothing fuller.
      if (c.far) c.far.visible = visible && !c.near
    }
    // A lake can reach well beyond the chunk that holds it.
    for (const b of blocks) b.group.visible = Math.abs(b.s - at) < view + 1500
    buildings.update(at, view)
    trees.update(at, view)
    footbridges.update(at, view)
    walls.update(at, view)
    treeline.update(at, view)
    traffic.update(at)
  }

  // Everything that moves or changes detail picks what to draw once the camera is set.
  const moving = {
    present(view: View, dt = 0) {
      // Hidden only by the Studio's World 3D layers.
      if (vehicles.fleet.visible) traffic.present(view)
      // Walls always pick their levels, whatever the others report.
      const wallsMoved = walls.present(view.eye, dt)
      const entrancesMoved = presentEntrances(view.eye, dt)
      return trees.present(view, dt) || footbridges.present(view.eye, dt) || wallsMoved || entrancesMoved
    },
    setQuality(next: LodQualityProfile) {
      profile = next
      traffic.setQuality(next)
      trees.setQuality(next)
      buildings.setQuality(next)
    },
    setLow(low: boolean) {
      traffic.setLow(low)
      trees.setLow(low)
      buildings.setLow(low)
    },
    setDebug(on: boolean) {
      traffic.setDebug(on)
      trees.setDebug(on)
      footbridges.setDebug(on)
      walls.setDebug(on)
      buildings.setDebug(on)
    },
    lodCounts() {
      return {
        buildings: buildings.lodCounts(),
        trees: trees.lodCounts(),
        footbridges: footbridges.lodCounts(),
        walls: walls.lodCounts(),
        vehicles: traffic.lodCounts(),
      }
    },
  }

  /** The land or the trees of some chunks have changed (the Studio's live view, whose corridor is changed in place). */
  function setLand({ areas, trees: planted, shore }: { areas: ReadonlySet<number>; trees: ReadonlySet<number>; shore: boolean }) {
    for (const i of new Set([...areas].map((j) => Math.floor(j / BLOCK)))) {
      const b = blocks[i]
      const group = build.areas(i * BLOCK, Math.min(corridor.count, (i + 1) * BLOCK))
      group.visible = b.group.visible
      dispose(b.group)
      scene.add(group)
      b.group = group
    }
    if (shore) {
      build.reshore()
      if (build.banks && !build.banks.parent) scene.add(build.banks)
    }
    if (planted.size) trees.setLand(planted)
  }

  return { update, pending, buildings, trees, footbridges, walls, traffic: moving, trafficDebug: dhaka?.debug, setLand, landMaterials: build.materials }
}
