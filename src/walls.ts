// The boundary walls of the map data (src/walls.data.ts), built one at a time as the train nears them.
import * as T from 'three'
import { assetUrl } from './assets'
import { GROUND } from './city'
import { registerLiveObject } from './editor/live'
import { LodController } from './lod/index.ts'
import { KERB } from './roads/mesh'
import type { Ground } from './roads/section'
import { WALLGEN_DEFAULTS, WALL_TYPE_DEFS, makeWallGroup, type WallGroupPiece, type WallgenParams } from './wallgen/index'
import { createWallMaterial } from './wallgen/material'
import { getOverlayAtlas } from './wallgen/overlay-atlas'
import { wallSites, type WallSite } from './walls.data'

/** Built when its chainage range comes within this many metres, and dropped beyond the second. */
const BUILD = 1500,
  DROP = 2000
/** Where the ground under a wall is sampled, metres along its line. */
const SAMPLE = 2

type Built = { site: WallSite; group: T.Group; pieces: WallGroupPiece[]; unregister: (() => void)[] }

/** Metres of chainage between the point and the site's range (0 inside it). */
const gapTo = (site: WallSite, at: number) => (at < site.s0 ? site.s0 - at : at > site.s1 ? at - site.s1 : 0)

/** Whether at least half of the wall's line stands on a footpath: then it sits on the kerb. */
function onFootpath(site: WallSite, groundAt: (x: number, z: number) => Ground): boolean {
  let hits = 0,
    total = 0
  const line = site.line
  for (let i = 0; i + 3 < line.length; i += 2) {
    const ax = line[i],
      az = line[i + 1],
      dx = line[i + 2] - ax,
      dz = line[i + 3] - az
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / SAMPLE))
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      total++
      if (groundAt(ax + (dx * k) / n, az + (dz * k) / n) === 'footpath') hits++
    }
  }
  return total > 0 && hits / total >= 0.5
}

export function createWalls(scene: T.Object3D, groundAt?: (x: number, z: number) => Ground, sites: WallSite[] = wallSites) {
  const root = new T.Group()
  root.name = 'Walls'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const controller = new LodController(),
    cam = new T.PerspectiveCamera(60, 1, 0.1, 5000),
    made = new Map<string, Built>()
  let debugOn = false
  let params: WallgenParams = WALLGEN_DEFAULTS
  let material: T.MeshStandardMaterial | null = null
  let loading: Promise<unknown> | null = null

  /** The one wall material, made when the first wall is needed (the overlay atlas is painted then). */
  function ready(): boolean {
    if (material) return true
    loading ??= getOverlayAtlas({}).then(({ texture }) => {
      material = createWallMaterial({ baseY: GROUND, url: (f) => assetUrl('./materials/architecture/' + f), atlas: texture })
    })
    return false
  }

  function build(site: WallSite) {
    const p = params.types[site.type] ?? params.types['plastered-concrete']
    const kerb = groundAt ? onFootpath(site, groundAt) : false
    const { group, pieces } = makeWallGroup(site, material!, params, { baseY: kerb ? GROUND + KERB : GROUND, bury: kerb ? p.bury + KERB : p.bury })
    group.updateMatrixWorld(true)
    const unregister = pieces.map((piece, k) =>
      controller.register({
        id: `${site.id}:${k}`,
        lodClass: (WALL_TYPE_DEFS[site.type] ?? WALL_TYPE_DEFS['plastered-concrete']).lodClass,
        levels: piece.levels,
        bounds: piece.bounds,
        manageShadows: true,
        triangles: piece.tris,
      }),
    )
    root.add(group)
    made.set(site.id, { site, group, pieces, unregister })
    if (debugOn) controller.setDebug(true)
  }

  function drop(m: Built) {
    for (const u of m.unregister) u()
    root.remove(m.group)
    // With a fence's mesh panels, which hang under each level.
    for (const piece of m.pieces) for (const mesh of piece.levels) mesh.traverse((o) => (o as T.Mesh).geometry?.dispose())
    made.delete(m.site.id)
  }

  if (import.meta.env.DEV) {
    // New numbers: drop every wall; update builds them again one at a time. Held through the root
    // group only, so a World 3D reload lets the old walls go.
    root.userData.onWallParams = (next: WallgenParams) => {
      params = next
      for (const m of [...made.values()]) drop(m)
    }
    registerLiveObject('wallgen', root, (r, next) => r.userData.onWallParams?.(next))
  }

  return {
    /** At most one wall is built per call. */
    update(at: number, _view: number) {
      for (const m of [...made.values()]) if (gapTo(m.site, at) > DROP) drop(m)
      let best: WallSite | undefined,
        gap = BUILD
      for (const site of sites) {
        const d = gapTo(site, at)
        if (made.has(site.id) || d >= gap) continue
        best = site
        gap = d
      }
      if (best && ready()) build(best)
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
