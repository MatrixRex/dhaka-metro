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

type Built = { site: FootbridgeSite; built: Overbridge; group: T.Group; unregister: () => void }

export function createFootbridges(scene: T.Object3D, materials: BuildingMaterials, sites: FootbridgeSite[] = footbridgeSites) {
  const root = new T.Group()
  root.name = 'Footbridges'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const controller = new LodController(),
    cam = new T.PerspectiveCamera(60, 1, 0.1, 5000),
    made = new Map<string, Built>()
  let debugOn = false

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
    const levels = (['near', 'mid', 'far'] as const).map((lod, l) => {
      const level = makeOverbridgeMesh(built, lod, materials)
      level.name = 'Footbridge_LOD' + l
      level.visible = l === 0
      if (site.kind === 'junction') {
        // The arm angles turn from +x toward +z, the opposite way to rotation.y, so the bridge is turned by -dir.
        level.position.set(site.x, GROUND, site.z)
        level.rotation.y = -site.dir
      } else placeOverbridge(level, site.x, site.z, Math.cos(site.dir), Math.sin(site.dir), GROUND)
      group.add(level)
      return level
    })
    group.updateMatrixWorld(true)
    const bounds = new T.Box3().setFromObject(levels[0])
    const unregister = controller.register({
      id: site.id,
      lodClass: 'large',
      levels,
      bounds,
      manageShadows: true,
      triangles: [built.lods.near.tris, built.lods.mid.tris, built.lods.far.tris],
    })
    root.add(group)
    made.set(site.id, { site, built, group, unregister })
    if (debugOn) controller.setDebug(true)
  }

  function drop(m: Built) {
    m.unregister()
    root.remove(m.group)
    for (const lod of Object.values(m.built.lods)) lod.wall?.dispose()
    made.delete(m.site.id)
  }

  return {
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
      if (best) build(best)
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
