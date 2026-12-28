// The stations of the line: the kit of src/stationgen built at each stop and bent onto the route.
import * as T from 'three'
import {
  createSignAtlas,
  createStationMaterials,
  CENTRE_X,
  STAIR_X,
  ESC_SPEED,
  STEP_PITCH,
  type SignNames,
  type StationMaterials,
} from './stationgen/index'
import type { MatKey } from './stationgen/geom'
import { centreS } from './stationsite'
import { namesOf, specOf, stationRecords, type StationMade, type StationRecord } from './stationmeshes'
import { LodController } from './lod/index'
import { line6 } from './route'
import { stations } from './sim'

let materials: StationMaterials | undefined
/** Switches the entrances' levels of detail; every station's are one item. */
const lods = new LodController()
const lodCamera = new T.PerspectiveCamera()
let madeCount = 0

/** Picks the entrances' levels for an eye in surveyed metres; true while one is still changing. */
export function presentEntrances(eye: T.Vector3, dt = 0) {
  lodCamera.position.copy(eye)
  return lods.update(lodCamera, undefined, dt)
}

type Lettering = { atlas: ReturnType<typeof createSignAtlas>; rec: ReturnType<StationMaterials['withAtlas']>; uses: number }
/** The signs of each name and its materials: a station built anew takes those of the one still shown. */
const lettering = new Map<string, Lettering>()
function takeLettering(mats: StationMaterials, names: SignNames) {
  const key = JSON.stringify(names)
  let held = lettering.get(key)
  if (!held) {
    const atlas = createSignAtlas(names)
    const rec = mats.withAtlas(atlas.texture)
    // Freed here, when the last station that wears them goes (scenery.ts frees a mesh's own).
    rec.sign.userData.own = rec.glow.userData.own = false
    lettering.set(key, (held = { atlas, rec, uses: 0 }))
  }
  held.uses++
  const drop = () => {
    if (--held.uses) return
    lettering.delete(key)
    mats.release(held.rec)
  }
  return { ...held, drop }
}

/** Builds the station at `index` into `group`, whose meshes then stand relative to `origin`; from `made` when a builder sent that. */
export function* buildKitStation(group: T.Object3D, index: number, origin: T.Vector3, made?: StationMade) {
  const { en, at } = stations[index]
  const mats = (materials ??= createStationMaterials())
  const spec = specOf(index)
  const { atlas, rec, drop } = takeLettering(mats, namesOf(index))
  let unregister: (() => void) | undefined
  group.userData.release = () => {
    unregister?.()
    drop()
  }
  let done = false
  try {
    yield
    group.position.copy(origin)
    const levels = [0, 1, 2].map((l) => {
      const level = new T.Group()
      level.name = 'entrances_LOD' + l
      level.visible = l === 0
      level.userData.noSpot = true
      return level
    })
    const add = (r: StationRecord) => {
      const level = r.part.startsWith('entrances') ? levels[+(r.part.split('_LOD')[1] ?? 0)] : undefined
      const geometry = new T.BufferGeometry()
      for (const [name, array, size] of r.attributes) geometry.setAttribute(name, new T.BufferAttribute(array, size))
      geometry.setIndex(new T.BufferAttribute(r.index, 1))
      if (r.sphere) geometry.boundingSphere = new T.Sphere(new T.Vector3(r.sphere[0], r.sphere[1], r.sphere[2]), r.sphere[3])
      const mesh = new T.Mesh(geometry, rec[r.mat])
      mesh.name = level ? level.name + r.name.slice(r.name.indexOf(':')) : r.name
      mesh.castShadow = r.cast
      mesh.receiveShadow = r.receive
      mesh.renderOrder = r.order
      mesh.frustumCulled = r.culled
      const surface = r.mat === 'surface'
      // Reflect the whole station shell (canopy, trusses, facade, entrances, platforms).
      const shell = surface || r.part === 'roof' || r.part === 'facade' || r.part === 'structure' || !!level
      if (shell) mesh.layers.enable(7)
      if (r.part === 'roof' || r.part === 'facade' || r.part === 'structure' || level) mesh.userData.noSpot = true
      // Small things that are not missed from far off (scenery.ts).
      if (r.part === 'circulation' || (r.part === 'platform' && !surface)) mesh.userData.detail = true
      ;(level ?? group).add(mesh)
    }
    let triangles: number[]
    if (made) {
      for (const r of made.records) {
        add(r)
        yield
      }
      triangles = made.triangles
    } else {
      const work = stationRecords(index, origin, { ...rec, setTime: mats.setTime }, atlas)
      let next = work.next()
      while (!next.done) {
        if (next.value) add(next.value)
        yield
        next = work.next()
      }
      triangles = next.value
    }
    if (levels[0].children.length) {
      // One box per entrance, in surveyed metres like the eye: the nearest of them sets the level.
      const bounds = spec.entrances.map((e) => {
        const f = line6.frame(centreS(at) + -e.z),
          u = CENTRE_X + e.side * (e.x ?? STAIR_X)
        const c = new T.Vector3(f.x - f.dirZ * u, (spec.dims.yGround + spec.dims.yConcourse) / 2, f.z + f.dirX * u)
        return new T.Box3().setFromCenterAndSize(c, new T.Vector3(30, 14, 30))
      })
      group.add(...levels)
      unregister = lods.register({ id: en + ' ' + madeCount++, lodClass: 'large', levels, bounds, manageShadows: true, triangles })
    }
    done = true
  } finally {
    if (!done) group.userData.release()
  }
}

/** Clocks, escalators and lamps of every station. The game's clock runs sixty times fast. */
export function updateStations(hour: number, realSeconds: number, lamps: number) {
  if (!materials) return
  materials.setNight(lamps)
  materials.setTime(hour * 3600)
  materials.look.hands.value.z = (Math.floor(realSeconds % 60) / 60) * Math.PI * 2
  materials.look.escShift.value = (realSeconds * ESC_SPEED) % STEP_PITCH
}
