// The foot overbridges of the map data (src/footbridges.data.ts), built one at a time as the train nears them.
import * as T from 'three'
import type { BuildingMaterials } from './buildinggen/materials'
import { GROUND } from './city'
import { buildOverbridge, makeOverbridgeMesh, placeOverbridge, type Overbridge } from './fobgen/index'
import { footbridgeSites, type FootbridgeSite } from './footbridges.data'
import { LodController } from './lod/index.ts'

/** Built within this many metres of chainage, and dropped beyond the second. */
const BUILD = 1500,
  DROP = 2000

/** Milliseconds between two builds of bridges that are being changed: one takes about 30. */
const REBUILD = 120

type Built = { site: FootbridgeSite; built: Overbridge; group: T.Group; levels: T.Group[]; bounds: T.Box3; unregister: () => void; /** Its new shape, not built yet. */ next?: FootbridgeSite }

/** What a bridge is made of, wherever it stands. */
const shapeOf = (site: FootbridgeSite) => JSON.stringify({ ...site, x: 0, z: 0, dir: 0, s: 0 })
/** Stands the levels of a bridge at its site. */
function stand(site: FootbridgeSite, levels: T.Group[]) {
  for (const level of levels)
    if (site.kind === 'junction') {
      // The arm angles turn from +x toward +z, the opposite way to rotation.y, so the bridge is turned by -dir.
      level.position.set(site.x, GROUND, site.z)
      level.rotation.y = -site.dir
    } else placeOverbridge(level, site.x, site.z, Math.sin(site.dir), -Math.cos(site.dir), GROUND) // `dir` is along the bridge, the road's tangent is across it
}

export function createFootbridges(scene: T.Object3D, materials: BuildingMaterials, sites: FootbridgeSite[] = footbridgeSites) {
  const root = new T.Group()
  root.name = 'Footbridges'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const controller = new LodController(),
    cam = new T.PerspectiveCamera(60, 1, 0.1, 5000),
    made = new Map<string, Built>()
  let debugOn = false,
    lastBuild = 0
  const ray = new T.Raycaster()

  function build(site: FootbridgeSite) {
    const built = buildOverbridge(
      site.kind === 'junction'
        ? {
            seed: site.seed,
            arms: site.arms.map((a) => ({ angle: a.angle, length: a.length, stairs: a.stairs })),
            footpath: site.footpath,
            island: site.island,
            deckWidth: site.width,
            roof: site.roof,
          }
        : {
            seed: site.seed,
            road: { left: site.left, right: site.right, median: site.median, footLeft: site.footLeft, footRight: site.footRight },
            stairsLeft: site.stairsLeft,
            stairsRight: site.stairsRight,
            deckWidth: site.width,
            roof: site.roof,
          },
    )
    const group = new T.Group()
    group.name = 'Footbridge ' + site.id
    const levels = (['LOD0', 'LOD1', 'LOD2'] as const).map((lod, l) => {
      const level = makeOverbridgeMesh(built, lod, materials)
      level.name = 'Footbridge_LOD' + l
      level.visible = l === 0
      group.add(level)
      return level
    })
    stand(site, levels)
    group.updateMatrixWorld(true)
    const bounds = new T.Box3().setFromObject(levels[0])
    const unregister = controller.register({
      id: site.id,
      lodClass: 'large',
      levels,
      bounds,
      manageShadows: true,
      triangles: [built.lods.LOD0.tris, built.lods.LOD1.tris, built.lods.LOD2.tris],
    })
    root.add(group)
    made.set(site.id, { site, built, group, levels, bounds, unregister })
    lastBuild = performance.now()
    if (debugOn) controller.setDebug(true)
  }

  function drop(m: Built) {
    m.unregister()
    root.remove(m.group)
    for (const lod of Object.values(m.built.lods)) lod.wall?.dispose()
    made.delete(m.site.id)
  }

  return {
    /** The list was changed in place: bridges that are gone are dropped, the others moved; those of another shape are built again by update, and shown as they were until then. */
    refresh() {
      const now = new Map(sites.map((site) => [site.id, site]))
      for (const m of [...made.values()]) {
        const site = now.get(m.site.id)
        if (!site || site.kind !== m.site.kind) {
          drop(m)
          continue
        }
        m.next = shapeOf(site) === shapeOf(m.site) ? undefined : site
        if (site.x === m.levels[0].position.x && site.z === m.levels[0].position.z && site.dir === m.site.dir) {
          if (!m.next) m.site = site
          continue
        }
        stand(site, m.levels)
        // In the root's own frame, as when it was built: the root may have been moved since.
        root.remove(m.group)
        m.group.updateMatrixWorld(true)
        m.bounds.setFromObject(m.levels[0])
        root.add(m.group)
        if (!m.next) m.site = site
        else m.site = { ...m.site, x: site.x, z: site.z, dir: site.dir, s: site.s }
      }
    },
    /** The bridge a ray meets first, in the frame of the scene. */
    pick(rays: T.Raycaster): { id: string; point: T.Vector3; distance: number } | null {
      let best: { id: string; point: T.Vector3; distance: number } | null = null
      ray.set(rays.ray.origin, rays.ray.direction)
      for (const m of made.values()) {
        // The near level, whichever is shown: railings and stairs are in it.
        const hit = ray.intersectObject(m.levels[0], true)[0]
        if (hit && (!best || hit.distance < best.distance)) best = { id: m.site.id, point: hit.point, distance: hit.distance }
      }
      return best
    },
    pending: (at: number) => sites.reduce((n, site) => n + +(!made.has(site.id) && Math.abs(site.s - at) < BUILD), 0),
    /** At most one bridge is built per call. */
    update(at: number, _view: number) {
      for (const m of [...made.values()]) if (Math.abs(m.site.s - at) > DROP) drop(m)
      let best: FootbridgeSite | undefined,
        gap = BUILD
      for (const site of sites) {
        const d = Math.abs(site.s - at)
        if (made.has(site.id) || d >= gap) continue
        best = site
        gap = d
      }
      if (best) return build(best)
      const changed = [...made.values()].find((m) => m.next)
      if (!changed?.next || performance.now() - lastBuild < REBUILD) return
      const next = changed.next
      drop(changed)
      build(next)
    },
    present(eye: T.Vector3, dt = 0): boolean {
      if (!made.size) return false
      cam.position.copy(eye)
      cam.updateMatrixWorld()
      return controller.update(cam, undefined, dt)
    },
    setDebug(on: boolean) {
      debugOn = on
      controller.setDebug(on)
    },
    lodCounts() {
      const [near, mid, far] = controller.stats().byLevel
      return { near, mid, far }
    },
  }
}
