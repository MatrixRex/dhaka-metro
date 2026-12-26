// The stations of the line: the kit of src/stationgen built at each stop and bent onto the route.
import * as T from 'three'
import {
  buildStationSteps,
  createSignAtlas,
  createStationMaterials,
  stationSpec,
  ESC_SPEED,
  STEP_PITCH,
  type StationMaterials,
  type StationSpec,
} from './stationgen/index'
import { ENTRANCE } from './stationgen/entrance'
import type { Entrance } from './stationgen/types'
import { centreS, dimsOf, siteOf } from './stationsite'
import { bendGeometry, bendMoving, frameAt } from './stationbend'
import { BUILDING, type Corridor } from './corridor'
import { stations } from './sim'

let materials: StationMaterials | undefined

/** Buildings that could stand where an entrance of the station at `at` would. */
function buildingsNear(corridor: Corridor, at: number) {
  const s = centreS(at),
    c = frameAt(s)
  const out: Float32Array[] = []
  for (let j = 0; j < corridor.count; j++) {
    if (Math.abs(corridor.middle(j) - s) > 1500) continue
    for (const { kind, rings } of corridor.features(j)) {
      if (kind !== BUILDING) continue
      const ring = rings[0]
      for (let i = 0; i < ring.length; i += 2)
        if (Math.hypot(ring[i] - c.x, ring[i + 1] - c.z) < 400) {
          out.push(ring)
          break
        }
    }
  }
  return out
}

function inside(x: number, z: number, ring: Float32Array) {
  let odd = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    if (ring[i + 1] > z !== ring[j + 1] > z)
      if (x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) odd = !odd
  return odd
}

/** Whether any of the station-space rectangle lies in a building. */
function built(rings: Float32Array[], at: number, x0: number, x1: number, z0: number, z1: number) {
  const nx = Math.ceil(Math.abs(x1 - x0) / 0.7),
    nz = Math.ceil(Math.abs(z1 - z0) / 0.7)
  for (let k = 0; k <= nz; k++) {
    const f = frameAt(centreS(at) - (z0 + ((z1 - z0) * k) / nz))
    for (let i = 0; i <= nx; i++) {
      const u = 2.15 + x0 + ((x1 - x0) * i) / nx,
        x = f.x - f.dz * u,
        z = f.z + f.dx * u
      if (rings.some((ring) => inside(x, z, ring))) return true
    }
  }
  return false
}

/** How far out the entrance's stair must stand to miss the buildings, or nothing if it cannot. */
function fit(rings: Float32Array[], at: number, spec: StationSpec, e: Entrance, lifts: number) {
  const { APRON, LANDING, STAIR_W } = ENTRANCE
  const { yConcourse, yGround, half } = spec.dims
  // The stair's run, as in stationgen/entrance.ts.
  const steps = Math.round((yConcourse - yGround) / 0.155),
    run = steps * 0.3 + (Math.ceil(steps / 24) - 1) * 1.8
  const foot = e.z - e.dir * (run + LANDING / 2)
  const wide = Math.max(STAIR_W / 2 + 0.55, lifts ? (lifts - 1) * 1.6 + 1.5 : 0),
    far = run + LANDING + (lifts ? 3.15 : 0.25)
  return [ENTRANCE.STAIR_X, 21.5, 23.5].find(
    (x) =>
      !built(rings, at, e.side * (x - wide), e.side * (x + wide), foot - e.dir * APRON, foot + e.dir * far) &&
      !built(rings, at, e.side * (half + 0.3), e.side * (x - STAIR_W / 2), e.z - 2.1, e.z + 2.1),
  )
}

/** Moves the entrances clear of the mapped buildings, and drops those with no room. */
function fitEntrances(corridor: Corridor, at: number, spec: StationSpec, name: string) {
  const rings = buildingsNear(corridor, at)
  const kept: Entrance[] = [],
    notes: string[] = []
  for (const side of [-1, 1]) {
    const mine: Entrance[] = []
    let lifts = 0
    for (const e of spec.entrances.filter((en) => en.side === side)) {
      const x = fit(rings, at, spec, e, e.lifts)
      if (x === undefined) {
        lifts += e.lifts
        notes.push(e.letter + ' dropped')
      } else {
        mine.push({ ...e, x })
        if (x !== ENTRANCE.STAIR_X) notes.push(e.letter + ' at ' + x + ' m')
      }
    }
    if (lifts) {
      const moved = mine.find((e) => {
        const x = fit(rings, at, spec, e, e.lifts + lifts)
        if (x === undefined) return false
        e.x = x
        e.lifts += lifts
        return true
      })
      if (!moved) notes.push('no room for the ' + (side < 0 ? 'west' : 'east') + ' lift')
    }
    kept.push(...mine)
  }
  spec.entrances = kept
  if (notes.length) console.info(name + ' entrances: ' + notes.join(', '))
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
export function* buildKitStation(group: T.Object3D, index: number, origin: T.Vector3, corridor: Corridor) {
  const { en, bn, at } = stations[index],
    first = stations[0],
    last = stations[stations.length - 1],
    site = siteOf(stations[index])
  const names = { en, bn, north: { en: first.en, bn: first.bn }, south: { en: last.en, bn: last.bn } }
  const mats = (materials ??= createStationMaterials())
  const spec = stationSpec(site.kind, names, dimsOf(stations[index]), site.lifts)
  spec.roofType = site.roofType
  spec.roofEdge = site.roofEdge
  fitEntrances(corridor, at, spec, en)
  yield
  const atlas = createSignAtlas(names)
  const rec = mats.withAtlas(atlas.texture)
  group.userData.release = () => mats.release(rec)
  let done = false
  try {
    yield
    const station = yield* buildStationSteps(
      spec,
      { ...rec, setTime: mats.setTime },
      atlas,
      { ground: false, approach: false, concourse: false },
    )
    yield
    group.position.copy(origin)
    for (const [part, meshes] of station.parts)
      for (const mesh of [...meshes.children] as T.Mesh[]) {
        const surface = mesh.material === rec.surface
        // Reflect the whole station shell (canopy, trusses, facade, entrances, platforms).
        const shell =
          surface ||
          part === 'roof' ||
          part === 'facade' ||
          part === 'structure' ||
          part === 'entrances'
        if (shell) mesh.layers.enable(7)
        if (part === 'roof' || part === 'facade' || part === 'structure' || part === 'entrances') mesh.userData.noSpot = true
        // Small things that are not missed from far off (scenery.ts).
        if (part === 'circulation' || (part === 'platform' && !surface)) mesh.userData.detail = true
        if (mesh.material === rec.move) {
          bendMoving(mesh.geometry, at, origin)
          group.add(mesh)
          yield
        } else
          for (const piece of surface ? slabs(mesh.geometry, spec.dims.length) : [mesh.geometry]) {
            const copy = mesh.clone()
            copy.geometry = bendGeometry(piece, at, origin)
            group.add(copy)
            yield
          }
      }
    done = true
  } finally {
    if (!done) mats.release(rec)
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
