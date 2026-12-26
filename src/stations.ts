// The stations of the line: the kit of src/stationgen built at each stop and bent onto the route.
import * as T from 'three'
import {
  buildStationSteps,
  createSignAtlas,
  createStationMaterials,
  stationSpec,
  kitEntrances,
  CENTRE_X,
  STAIR_X,
  ESC_SPEED,
  STEP_PITCH,
  type StationMaterials,
  type StationSpec,
} from './stationgen/index'
import { centreS, dimsOf, siteOf } from './stationsite'
import { bendGeometry, bendMoving } from './stationbend'
import { LodController } from './lod/index'
import { line6 } from './route'
import { stations } from './sim'

let materials: StationMaterials | undefined
/** Switches the entrances' levels of detail; every station's are one item. */
const lods = new LodController()
const lodCamera = new T.PerspectiveCamera()
let made = 0

/** Picks the entrances' levels for an eye in surveyed metres; true while one is still changing. */
export function presentEntrances(eye: T.Vector3, dt = 0) {
  lodCamera.position.copy(eye)
  return lods.update(lodCamera, undefined, dt)
}

/** Cuts a mesh into three lengths along the station, so that what is out of view is not drawn. */
function slabs(g: T.BufferGeometry, length: number) {
  const index = g.index!,
    p = g.attributes.position
  const parts: number[][] = [[], [], []]
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2)
    const z = (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3
    parts[T.MathUtils.clamp(Math.floor((z / length + 0.5) * 3), 0, 2)].push(a, b, c)
  }
  const out = parts
    .filter((part) => part.length)
    .map((part) => {
      const used = new Map<number, number>()
      const local = part.map((v) => {
        let n = used.get(v)
        if (n === undefined) used.set(v, (n = used.size))
        return n
      })
      const slab = new T.BufferGeometry()
      for (const [name, a] of Object.entries(g.attributes)) {
        const from = a.array as Float32Array,
          size = a.itemSize,
          to = new Float32Array(used.size * size)
        for (const [v, n] of used) for (let k = 0; k < size; k++) to[n * size + k] = from[v * size + k]
        slab.setAttribute(name, new T.BufferAttribute(to, size))
      }
      slab.setIndex(used.size > 65535 ? new T.Uint32BufferAttribute(local, 1) : new T.Uint16BufferAttribute(local, 1))
      return slab
    })
  g.dispose()
  return out
}

/** Builds the station at `index` into `group`, whose meshes then stand relative to `origin`. */
export function* buildKitStation(group: T.Object3D, index: number, origin: T.Vector3) {
  const { en, bn, at, entrances } = stations[index],
    first = stations[0],
    last = stations[stations.length - 1],
    site = siteOf(stations[index])
  const names = { en, bn, north: { en: first.en, bn: first.bn }, south: { en: last.en, bn: last.bn } }
  const mats = (materials ??= createStationMaterials())
  const spec = stationSpec(site.kind, names, dimsOf(stations[index]), site.lifts)
  spec.roofType = site.roofType
  spec.roofEdge = site.roofEdge
  // What the map data has is built as it is (mapdata/metro-stations.json).
  if (entrances) spec.entrances = kitEntrances(entrances)
  const atlas = createSignAtlas(names)
  const rec = mats.withAtlas(atlas.texture)
  let unregister: (() => void) | undefined
  group.userData.release = () => {
    unregister?.()
    mats.release(rec)
  }
  let done = false
  try {
    yield
    const station = yield* buildStationSteps(
      spec,
      { ...rec, setTime: mats.setTime },
      atlas,
      { ground: false, approach: false, concourse: false, lods: true },
    )
    yield
    group.position.copy(origin)
    const levels = [0, 1, 2].map((l) => {
      const level = new T.Group()
      level.name = 'entrances_LOD' + l
      level.visible = l === 0
      level.userData.noSpot = true
      return level
    })
    for (const [part, meshes] of station.parts) {
      const level = part.startsWith('entrances') ? levels[+(part.split('_LOD')[1] ?? 0)] : undefined
      const into = level ?? group
      for (const mesh of [...meshes.children] as T.Mesh[]) {
        if (level) mesh.name = level.name + mesh.name.slice(mesh.name.indexOf(':'))
        const surface = mesh.material === rec.surface
        // Reflect the whole station shell (canopy, trusses, facade, entrances, platforms).
        const shell =
          surface ||
          part === 'roof' ||
          part === 'facade' ||
          part === 'structure' ||
          !!level
        if (shell) mesh.layers.enable(7)
        if (part === 'roof' || part === 'facade' || part === 'structure' || level) mesh.userData.noSpot = true
        // Small things that are not missed from far off (scenery.ts).
        if (part === 'circulation' || (part === 'platform' && !surface)) mesh.userData.detail = true
        if (mesh.material === rec.move) {
          bendMoving(mesh.geometry, at, origin)
          into.add(mesh)
          yield
        } else
          for (const piece of surface ? slabs(mesh.geometry, spec.dims.length) : [mesh.geometry]) {
            const copy = mesh.clone()
            copy.geometry = bendGeometry(piece, at, origin)
            into.add(copy)
            yield
          }
      }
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
      const triangles = levels.map((_, l) => station.stats.perGroup[l ? 'entrances_LOD' + l : 'entrances'])
      unregister = lods.register({ id: en + ' ' + made++, lodClass: 'large', levels, bounds, manageShadows: true, triangles })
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
