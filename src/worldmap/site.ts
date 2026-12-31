// What stands where: the clearance rules for buildings and trees against the track, and a Site, which
// answers "is this spot taken by a building or a road" for the generators in zones.ts and scatter.ts.
// Pure; the checks of validate.ts and the generators use the same code.
import { PRESETS } from '../roads/presets.ts'
import { drain } from '../steps.ts'
import { line6 } from '../route.ts'
import { DIMS_SIDE } from '../stationgen/types.ts'
import { centreS, halfOf } from '../stationsite.ts'
import { CLEAR, START, STATION_REACH, STEP, VIADUCT, centroid, inside, nearTrack, samples } from './layout.ts'
import { netOf, roadPath } from './bend.ts'
import { SpatialHash, lineDistance } from './spatial.ts'
import type { Box } from './spatial.ts'
import type { Layers, Ring } from './types.ts'

/** Clearance thresholds sit this much inside the original, for coordinates stored to 0.1 m. */
const SLACK = 0.1

/** Whether a ring has two edges that cross each other. */
export function crosses(ring: Ring): boolean {
  const n = ring.length / 2
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const ax = ring[2 * i],
        az = ring[2 * i + 1]
      const rx = ring[2 * ((i + 1) % n)] - ax,
        rz = ring[2 * ((i + 1) % n) + 1] - az
      const bx = ring[2 * j],
        bz = ring[2 * j + 1]
      const qx = ring[2 * ((j + 1) % n)] - bx,
        qz = ring[2 * ((j + 1) % n) + 1] - bz
      const den = rx * qz - rz * qx
      if (Math.abs(den) < 1e-9) continue
      const t = ((bx - ax) * qz - (bz - az) * qx) / den,
        w = ((bx - ax) * rz - (bz - az) * rx) / den
      if (t > 1e-6 && t < 1 - 1e-6 && w > 1e-6 && w < 1 - 1e-6) return true
    }
  return false
}

type StationBand = { at: number; length: number; model?: 'uttara'; kind?: 'island' }
const stations: StationBand[] = line6.stations

/** Whether a building outline stands on the line or in a station: the clearance rules of the old bake. */
export function clearance(outer: Ring, tall: number): { onLine: boolean; inStation: boolean } {
  const c = centroid(outer)
  const at = nearTrack(c[0], c[1])
  const n = outer.length / 2
  let radius = 0
  for (let i = 0; i < n; i++) radius = Math.max(radius, Math.hypot(outer[2 * i] - c[0], outer[2 * i + 1] - c[1]))
  let onLine = false,
    inStation = false
  if (at.d < radius + 30) {
    for (let i = 0; i < n && !onLine; i++) {
      const j = (i + 1) % n
      const ax = outer[2 * i],
        az = outer[2 * i + 1],
        bx = outer[2 * j],
        bz = outer[2 * j + 1]
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)))
      for (let k = 0; k < m; k++) {
        const q = nearTrack(ax + ((bx - ax) * k) / m, az + ((bz - az) * k) / m, 64)
        const across = Math.abs(q.u - VIADUCT)
        if (q.d < 40 && across < CLEAR - SLACK) onLine = true
        if (q.d < 40 && tall > 10 && stations.some((s) => across < (s.model || s.kind === 'island' ? halfOf(s) : STATION_REACH) - SLACK && Math.abs(q.s - centreS(s.at)) < 72 + (s.length - DIMS_SIDE.length) / 2))
          inStation = true
      }
    }
    // A footprint that the track runs right through may have no outline point close to it.
    if (!onLine)
      for (let k = Math.max(0, Math.floor((at.s - START - radius) / STEP)); k < samples.length; k++) {
        if (START + k * STEP > at.s + radius) break
        if (inside(samples[k][0], samples[k][1], outer)) onLine = true
      }
  }
  return { onLine, inStation }
}

/** Whether a tree stands on the viaduct. */
export function treeOnLine(x: number, z: number): boolean {
  const at = nearTrack(x, z)
  return at.d < 40 && Math.abs(at.u - VIADUCT) < CLEAR - SLACK
}

const I16 = 32767
/** Whether every point of the ring is within Int16 decimetres of the chunk origin. */
export const inRange = (ring: Ring, ox: number, oz: number) => {
  for (let i = 0; i < ring.length; i += 2)
    if (Math.abs(Math.round((ring[i] - ox) * 10)) > I16 || Math.abs(Math.round((ring[i + 1] - oz) * 10)) > I16) return false
  return true
}

const ringBox = (ring: Ring): Box => {
  const b = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  for (let i = 0; i < ring.length; i += 2) {
    b.x0 = Math.min(b.x0, ring[i])
    b.x1 = Math.max(b.x1, ring[i])
    b.z0 = Math.min(b.z0, ring[i + 1])
    b.z1 = Math.max(b.z1, ring[i + 1])
  }
  return b
}

/** Whether segments a-b and c-d cross at a point inside both. */
function segmentsCross(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const rx = bx - ax,
    rz = bz - az,
    qx = dx - cx,
    qz = dz - cz
  const den = rx * qz - rz * qx
  if (Math.abs(den) < 1e-12) return false
  const t = ((cx - ax) * qz - (cz - az) * qx) / den,
    w = ((cx - ax) * rz - (cz - az) * rx) / den
  return t > 1e-9 && t < 1 - 1e-9 && w > 1e-9 && w < 1 - 1e-9
}

/** Whether two polygons overlap: a corner of one inside the other, or edges that cross. */
export function polygonsOverlap(a: Ring, b: Ring): boolean {
  const na = a.length / 2,
    nb = b.length / 2
  for (let i = 0; i < na; i++) if (inside(a[2 * i], a[2 * i + 1], b)) return true
  for (let i = 0; i < nb; i++) if (inside(b[2 * i], b[2 * i + 1], a)) return true
  for (let i = 0; i < na; i++) {
    const i2 = (i + 1) % na
    for (let j = 0; j < nb; j++) {
      const j2 = (j + 1) % nb
      if (segmentsCross(a[2 * i], a[2 * i + 1], a[2 * i2], a[2 * i2 + 1], b[2 * j], b[2 * j + 1], b[2 * j2], b[2 * j2 + 1])) return true
    }
  }
  return false
}

export type Site = {
  /** Whether the ring overlaps a building. */
  blocked(ring: Ring): boolean
  /** Whether the point is on a road, its footpaths included, or within margin metres of one; without `streets`, not counting the old ones. */
  onRoad(x: number, z: number, margin: number, streets?: boolean): boolean
  /** Records a building the generators placed. */
  addBuilding(ring: Ring): void
}

/** A site as another one has it, with buildings added that the other does not get. */
export function siteOver(base: Site): Site {
  const extra = new SpatialHash()
  const rings: Ring[] = []
  return {
    blocked(ring) {
      const box = ringBox(ring)
      return base.blocked(ring) || extra.query(box.x0, box.z0, box.x1, box.z1).some((k) => polygonsOverlap(ring, rings[Number(k)]))
    },
    onRoad: base.onRoad,
    addBuilding(ring) {
      extra.insert(String(rings.length), ringBox(ring))
      rings.push(ring)
    },
  }
}

/**
 * The buildings and roads of the map as a Site. extra are building rings that are not in the state
 * yet. Roads count with their footpaths (a paired carriageway: its side and half the gap), the
 * frozen streets with a metre either side.
 */
export function makeSite(state: Layers, extra: Ring[] = []): Site {
  return drain(siteSteps(state, extra))
}

/** Features between two places where the work may be left. */
const PER_STEP = 100

/** `makeSite` a few features at a time. */
export function* siteSteps(state: Layers, extra: Ring[] = []): Generator<void, Site> {
  let done = 0
  const buildings = new SpatialHash()
  const rings: Ring[] = []
  const addBuilding = (ring: Ring) => {
    buildings.insert('b' + rings.length, ringBox(ring))
    rings.push(ring)
  }
  for (const b of state.buildings.features) {
    if (b.rings?.[0]?.length >= 6) addBuilding(b.rings[0])
    if (++done % (4 * PER_STEP) === 0) yield
  }
  for (const r of extra) addBuilding(r)

  const segments = new SpatialHash()
  const data: [number, number, number, number, number][] = []
  /** The old streets come after the roads. */
  let roadSegments = 0
  const addSegment = (ax: number, az: number, bx: number, bz: number, half: number) => {
    segments.insert('s' + data.length, {
      x0: Math.min(ax, bx) - half,
      z0: Math.min(az, bz) - half,
      x1: Math.max(ax, bx) + half,
      z1: Math.max(az, bz) + half,
    })
    data.push([ax, az, bx, bz, half])
  }
  yield
  const bends = netOf(state.roadNodes.features, state.roads.features)
  yield
  for (const road of state.roads.features) {
    if (++done % PER_STEP === 0) yield
    const path = roadPath(bends, road)
    if (!path) continue
    const preset = PRESETS[road.type] ?? PRESETS.residential,
      ends = [road.ends?.a, road.ends?.b]
    const half = Math.max(...ends.flatMap((e) => [e?.left ?? preset.width / 2, e?.right ?? preset.width / 2])) + Math.max(...ends.map((e) => e?.foot ?? preset.foot))
    for (let i = 0; i + 3 < path.length; i += 2) addSegment(path[i], path[i + 1], path[i + 2], path[i + 3], half)
  }
  roadSegments = data.length
  for (const s of state.streets.features) {
    if (!s.line || s.line.length < 4) continue
    for (let i = 0; i + 3 < s.line.length; i += 2) addSegment(s.line[i], s.line[i + 1], s.line[i + 2], s.line[i + 3], s.width / 2 + 1)
  }

  return {
    blocked(ring) {
      const box = ringBox(ring)
      for (const k of buildings.query(box.x0, box.z0, box.x1, box.z1)) if (polygonsOverlap(ring, rings[Number(k.slice(1))])) return true
      return false
    },
    onRoad(x, z, margin, streets = true) {
      for (const k of segments.query(x - margin, z - margin, x + margin, z + margin)) {
        const i = Number(k.slice(1))
        if (!streets && i >= roadSegments) continue
        const [ax, az, bx, bz, half] = data[i]
        if (lineDistance(x, z, [ax, az, bx, bz], false) <= half + margin) return true
      }
      return false
    },
    addBuilding,
  }
}
