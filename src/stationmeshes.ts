// The meshes of a station of the line as plain arrays: built by the kit (src/stationgen), cut into lengths
// and bent onto the route. Pure, so that a worker can make them (tools/studio/world3d/viaduct-build.worker.ts)
// as the game and the page do themselves; src/stations.ts makes meshes of them.
import * as T from 'three'
import type { MatKey } from './stationgen/geom'
import { buildStationSteps, kitEntrances, stationSpec, uttaraSpec, UTTARA, type SignAtlas, type SignNames, type StationMaterials, type StationSpec } from './stationgen/index'
import { siteOf, dimsOf } from './stationsite'
import { bendGeometry, bendMoving } from './stationbend'
import { stations } from './sim'

export type StationRecord = {
  /** The kit's scene group, e.g. 'roof', 'entrances_LOD1' or 'uttara_LOD2'. */
  part: string
  name: string
  mat: MatKey | 'surfaceBevel'
  cast: boolean
  receive: boolean
  order: number
  culled: boolean
  /** name, array, item size, normalized */
  attributes: [string, T.TypedArray, number, boolean][]
  index: Uint16Array | Uint32Array
  /** Centre and radius of the bounding sphere, or null to have it worked out when asked for. */
  sphere: [number, number, number, number] | null
}

export function namesOf(index: number): SignNames {
  const { en, bn } = stations[index],
    first = stations[0],
    last = stations[stations.length - 1]
  return { en, bn, north: { en: first.en, bn: first.bn }, south: { en: last.en, bn: last.bn } }
}

export function specOf(index: number): StationSpec {
  const site = siteOf(stations[index]),
    { entrances, length } = stations[index]
  let spec: StationSpec
  if (site.model) spec = uttaraSpec(namesOf(index), UTTARA, length)
  else {
    spec = stationSpec(site.kind, namesOf(index), dimsOf(stations[index]), site.lifts)
    spec.roofType = site.roofType
    spec.roofEdge = site.roofEdge
  }
  // What the map data has is built as it is (mapdata/metro-stations.json).
  if (entrances) spec.entrances = kitEntrances(entrances)
  return spec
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
        const from = a.array as T.TypedArray,
          size = a.itemSize,
          to = new (from.constructor as new (n: number) => T.TypedArray)(used.size * size)
        for (const [v, n] of used) for (let k = 0; k < size; k++) to[n * size + k] = from[v * size + k]
        slab.setAttribute(name, new T.BufferAttribute(to, size, (a as T.BufferAttribute).normalized))
      }
      slab.setIndex(used.size > 65535 ? new T.Uint32BufferAttribute(local, 1) : new T.Uint16BufferAttribute(local, 1))
      return slab
    })
  g.dispose()
  return out
}

function recordOf(part: string, mesh: T.Mesh, mat: StationRecord['mat'], g: T.BufferGeometry): StationRecord {
  const s = g.boundingSphere
  return {
    part,
    name: mesh.name,
    mat,
    cast: mesh.castShadow,
    receive: mesh.receiveShadow,
    order: mesh.renderOrder,
    culled: mesh.frustumCulled,
    attributes: Object.entries(g.attributes).map(([name, a]) => [name, a.array as T.TypedArray, a.itemSize, (a as T.BufferAttribute).normalized]),
    index: g.index!.array as Uint16Array | Uint32Array,
    sphere: s && [s.center.x, s.center.y, s.center.z, s.radius],
  }
}

/**
 * The station at `index`, standing relative to `origin`, a record at a time (undefined: a step that
 * made none). Comes to the triangles of the entrances at their three levels. A station with its own
 * model is built whole at each of the three levels, the records of the far ones in 'uttara_LOD1' and
 * 'uttara_LOD2'; its bevel is baked only when `materials` has a `surfaceBevel`.
 */
export function* stationRecords(
  index: number,
  origin: T.Vector3,
  materials: Record<MatKey, T.Material> & { setTime: StationMaterials['setTime']; surfaceBevel?: T.Material },
  atlas: SignAtlas,
): Generator<StationRecord | undefined, number[]> {
  const { at } = stations[index]
  const spec = specOf(index)
  const keys = (['surface', 'surfaceBevel', 'glass', 'sign', 'glow', 'move'] as const).map((k) => [materials[k], k] as const)
  const matOf = new Map<unknown, StationRecord['mat']>(keys)
  const own = spec.variant === 'uttara'
  let triangles: number[] = []
  // Build 3 levels for Uttara North (0,1,2) and 4 full-station levels for standard stations (0,1,2,3).
  for (const lod of own ? ([0, 1, 2] as const) : ([0, 1, 2, 3] as const)) {
    const steps = buildStationSteps(spec, materials, atlas, {
      ground: false,
      approach: false,
      concourse: false,
      lods: false,
      lod,
    })
    let next = steps.next()
    while (!next.done) {
      yield undefined
      next = steps.next()
    }
    const station = next.value
    yield undefined
    for (const [part, meshes] of station.parts)
      for (const mesh of [...meshes.children] as T.Mesh[]) {
        const mat = matOf.get(mesh.material)!
        const surface = mat === 'surface' || mat === 'surfaceBevel'
        if (mat === 'move') {
          bendMoving(mesh.geometry, at, origin)
          yield recordOf(part, mesh, mat, mesh.geometry)
        } else
          // the far levels are small: nothing is gained by cutting them into slabs or tiny bend slices
          for (const piece of surface && !lod ? slabs(mesh.geometry, spec.dims.length) : [mesh.geometry]) {
            // cutting and bending a large mesh are each a step of their own
            if (own) yield undefined
            const bendStep = lod === 0 ? undefined : lod === 1 ? 15 : lod === 2 ? 30 : 90
            yield recordOf(part, mesh, mat, bendGeometry(piece, at, origin, bendStep))
          }
      }
    if (!own) {
      if (lod === 0) triangles = [0, 0, 0, 0]
      else triangles[lod] = station.stats.triangles
    }
  }
  return triangles
}

/** What a builder sends for a station. */
export type StationMade = { records: StationRecord[]; triangles: number[] }
/** Builds a station elsewhere; false when it takes no more now. `done` gets null when it could not be built. */
export type StationSource = (index: number, origin: T.Vector3, done: (made: StationMade | null) => void) => boolean
