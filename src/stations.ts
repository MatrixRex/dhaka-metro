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
import { centreS, dimsOf, halfOf } from './stationsite'
import { namesOf, specOf, stationRecords, type StationMade, type StationRecord } from './stationmeshes'
import { getActiveProfile, LodController } from './lod/index'
import { line6 } from './route'
import { stations } from './sim'

/** The bevel on the stations that have their own model; off builds them with the plain surface (the benchmark). */
const BEVEL = true

let materials: StationMaterials | undefined
/** Switches the levels of detail: of the entrances, and of a station with its own model, the whole of it. */
const lods = new LodController()
const lodCamera = new T.PerspectiveCamera()
let madeCount = 0

/** The parts of such a station that are only seen from near: its second item, with nothing further off. */
const INSIDE = ['platform', 'circulation', 'concourse']

/** Picks the levels for an eye in surveyed metres; true while one is still changing. */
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
  const { en, at, model } = stations[index]
  const mats = (materials ??= createStationMaterials())
  const spec = specOf(index)
  const { atlas, rec, drop } = takeLettering(mats, namesOf(index))
  const unregister: (() => void)[] = []
  group.userData.release = () => {
    for (const undo of unregister) undo()
    drop()
  }
  let done = false
  try {
    yield
    group.position.copy(origin)
    /** The LOD levels of one item (3 for Uttara North, 4 for standard stations). */
    const levelsOf = (name: string, spot: boolean, count: number) =>
      Array.from({ length: count }, (_, l) => {
        const level = new T.Group()
        level.name = name + '_LOD' + l
        level.visible = l === 0
        // the pass of the station's own lights reads this on the station's children (lights.ts)
        if (!spot) level.userData.noSpot = true
        return level
      })
    const shell = levelsOf(model ? 'uttara' : 'station', false, model ? 3 : 4)
    const inside = model ? levelsOf('uttara_inside', true, 3) : []
    const triangles = [shell.map(() => 0), inside.map(() => 0)]
    const add = (r: StationRecord) => {
      const lod = +(r.part.split('_LOD')[1] ?? 0)
      const near = !!model && INSIDE.includes(r.part)
      const entrance = !model && r.part.startsWith('entrances')
      const geometry = new T.BufferGeometry()
      for (const [name, array, size, normalized] of r.attributes) geometry.setAttribute(name, new T.BufferAttribute(array, size, normalized))
      geometry.setIndex(new T.BufferAttribute(r.index, 1))
      if (r.sphere) geometry.boundingSphere = new T.Sphere(new T.Vector3(r.sphere[0], r.sphere[1], r.sphere[2]), r.sphere[3])
      const mesh = new T.Mesh(geometry, rec[r.mat])
      mesh.name = entrance ? 'entrances_LOD' + lod + r.name.slice(r.name.indexOf(':')) : r.name
      mesh.castShadow = r.cast && lod <= 1
      mesh.receiveShadow = r.receive && lod <= 2
      mesh.renderOrder = r.order
      mesh.frustumCulled = r.culled
      const surface = r.mat === 'surface' || r.mat === 'surfaceBevel'
      const solid = model ? !near : r.part === 'roof' || r.part === 'facade' || r.part === 'structure' || entrance || lod > 0
      // Reflect the whole station shell (canopy, trusses, facade, entrances, platforms).
      if (surface || solid) mesh.layers.enable(7)
      if (solid) mesh.userData.noSpot = true
      // Small things that are not missed from far off (scenery.ts).
      if (r.part === 'circulation' || (r.part === 'platform' && !surface)) mesh.userData.detail = true
      triangles[near ? 1 : 0][lod] += r.index.length / 3
      ;(near ? inside[lod] : shell[lod]).add(mesh)
    }
    if (made) {
      for (const r of made.records) {
        add(r)
        yield
      }
    } else {
      const work = stationRecords(index, origin, { ...rec, surfaceBevel: BEVEL ? rec.surfaceBevel : undefined, setTime: mats.setTime }, atlas)
      let next = work.next()
      while (!next.done) {
        if (next.value) add(next.value)
        yield
        next = work.next()
      }
    }
    // One box, or several, in surveyed metres like the eye: the nearest of them sets the level.
    const box = (along: number, u: number, width: number, long: number, height = 14) => {
      const f = line6.frame(centreS(at) + along)
      const c = new T.Vector3(f.x - f.dirZ * u, (spec.dims.yGround + spec.dims.yConcourse) / 2, f.z + f.dirX * u)
      return new T.Box3().setFromCenterAndSize(c, new T.Vector3(width, height, long))
    }
    const ways = () => spec.entrances.map((e) => box(-e.z, CENTRE_X + e.side * (e.x ?? STAIR_X), 30, 30))
    const item = (
      levels: T.Group[],
      bounds: T.Box3[],
      counts: number[],
      minLod?: () => number,
      switchDistances?: number[],
    ) => {
      group.add(...levels)
      unregister.push(
        lods.register({
          id: en + ' ' + madeCount++,
          lodClass: 'large',
          levels,
          bounds,
          manageShadows: true,
          triangles: counts,
          minLod,
          switchDistances,
          cullDistance: null,
        }),
      )
    }
    const lowMinLod = () => (getActiveProfile().distanceScale < 0.65 ? 1 : 0)
    const { length } = dimsOf(stations[index]),
      wide = 2 * halfOf(stations[index])
    const bounds = [-1.5, -0.5, 0.5, 1.5].map((k) => {
      const b = box((k * length) / 4, CENTRE_X, wide, length / 4)
      b.min.y = spec.dims.yGround
      b.max.y = spec.dims.yCrest
      return b
    })
    bounds.push(...ways())
    if (model) {
      // Uttara North LOD0 is 425k tris (36-sided columns, bolted shoes, 12-sided struts);
      // use its clean LOD1 shell (8-sided columns, 5-sided struts) on Low/iGPU.
      item(shell, bounds, triangles[0], lowMinLod)
      item(inside, bounds, triangles[1], lowMinLod)
    } else {
      // Standard stations: 4 full-station levels matching buildingkit (LOD0..LOD3).
      item(shell, bounds, triangles[0], lowMinLod, [65, 190, 460])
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
