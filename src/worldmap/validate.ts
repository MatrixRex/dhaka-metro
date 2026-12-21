// Checks of the map data. Errors stop the bake; warnings are shown and left alone.
import { PRESETS } from '../roads/presets.ts'
import { line6 } from '../route.ts'
import {
  CLEAR,
  CLIP,
  REACH,
  START,
  STATION_REACH,
  STEP,
  VIADUCT,
  area,
  centroid,
  chunkLayout,
  chunkOfArea,
  chunkOfBuilding,
  chunkOfStreet,
  chunkOfTree,
  inside,
  nearTrack,
  samples,
} from './layout.ts'
import { LAYERS } from './types.ts'
import type { Layers, LayerFile, LayerName, Ring } from './types.ts'

export type Issue = { level: 'error' | 'warning'; layer: string; id: string; msg: string; x: number; z: number }

/** The landmark kinds src/landmarks.ts can build. */
export const LANDMARK_KINDS = ['stadium', 'conference', 'sonargaon', 'museum', 'curzon', 'mosque']

/** Clearance thresholds sit this much inside the original, for coordinates stored to 0.1 m. */
const SLACK = 0.1
/** Two points closer than this are one. */
const TOO_CLOSE = 0.05

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isRing = (v: unknown): v is Ring => Array.isArray(v) && v.length % 2 === 0 && v.every(finite)

function crosses(ring: Ring): boolean {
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

class Report {
  issues: Issue[] = []
  layer: string
  constructor(layer: string) {
    this.layer = layer
  }
  add(level: Issue['level'], id: unknown, msg: string, x = NaN, z = NaN) {
    this.issues.push({ level, layer: this.layer, id: String(id), msg, x, z })
  }
  error(id: unknown, msg: string, x?: number, z?: number) {
    this.add('error', id, msg, x, z)
  }
  warn(id: unknown, msg: string, x?: number, z?: number) {
    this.add('warning', id, msg, x, z)
  }
}

/** Closed ring checks shared by buildings, areas and zones. */
function checkRing(r: Report, id: string, ring: unknown, what: string): ring is Ring {
  if (!isRing(ring)) {
    r.error(id, `${what}: not a list of x, z pairs of finite numbers`)
    return false
  }
  const n = ring.length / 2
  if (n < 3) {
    r.error(id, `${what}: fewer than 3 points`, ring[0], ring[1])
    return false
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const d = Math.hypot(ring[2 * j] - ring[2 * i], ring[2 * j + 1] - ring[2 * i + 1])
    if (d < TOO_CLOSE) {
      r.error(id, j === 0 ? `${what}: closing point repeated` : `${what}: points ${i} and ${j} are ${d.toFixed(3)} m apart`, ring[2 * i], ring[2 * i + 1])
      return false
    }
  }
  return true
}

function checkIds(r: Report, name: LayerName, file: LayerFile<any>) {
  const seen = new Set<string>()
  const { prefix } = LAYERS[name]
  if (!Number.isInteger(file.nextId) || file.nextId < 1) r.error('-', `nextId ${file.nextId} is not a positive integer`)
  for (const f of file.features) {
    const id = f?.id
    if (typeof id !== 'string') {
      r.error('-', 'feature without an id')
      continue
    }
    if (seen.has(id)) r.error(id, 'duplicate id')
    seen.add(id)
    if (name === 'landmarks') {
      if (!/^lm-[a-z0-9-]+$/.test(id)) r.error(id, 'landmark id is not lm-<kind>')
      continue
    }
    const m = new RegExp('^' + prefix + '(\\d+)$').exec(id)
    if (!m) r.error(id, `id does not start with ${prefix}`)
    else if (Number(m[1]) >= file.nextId) r.error(id, `id is at or beyond nextId ${file.nextId}`)
  }
}

/** Checks of one layer on its own: shape, numbers, ids and the geometry of each feature. */
export function validateLayer(name: LayerName, file: LayerFile<any>, changedIds?: Set<string>): Issue[] {
  const r = new Report(name)
  if (!file || file.layer !== LAYERS[name].layer || file.version !== 1 || !Array.isArray(file.features)) {
    r.error('-', 'not a layer file of this layer')
    return r.issues
  }
  checkIds(r, name, file)
  for (const f of file.features) {
    if (!f || typeof f !== 'object') {
      r.error('-', 'feature is not an object')
      continue
    }
    if (changedIds && !changedIds.has(f.id)) continue
    const id = f.id as string
    switch (name) {
      case 'buildings': {
        if (!finite(f.h) || f.h <= 0 || f.h > 150) r.error(id, `h ${f.h} is outside (0, 150]`)
        if (!Number.isInteger(f.style) || f.style < 0 || f.style > 6) r.error(id, `style ${f.style} is not 0-6`)
        if (!Number.isInteger(f.tint) || f.tint < 0 || f.tint > 9) r.error(id, `tint ${f.tint} is not 0-9`)
        if (!Array.isArray(f.rings) || !f.rings.length) {
          r.error(id, 'no rings')
          break
        }
        f.rings.forEach((ring: unknown, k: number) => {
          if (!checkRing(r, id, ring, k ? `hole ${k}` : 'outer ring')) return
          const a = area(ring)
          if (k === 0 && a >= 0) r.error(id, 'outer ring is not clockwise', ring[0], ring[1])
          if (k > 0 && a <= 0) r.error(id, `hole ${k} is not counter-clockwise`, ring[0], ring[1])
          if (k === 0 && crosses(ring)) r.error(id, 'outer ring crosses itself', ring[0], ring[1])
        })
        break
      }
      case 'areas': {
        if (f.kind !== 'green' && f.kind !== 'water') r.error(id, `kind ${JSON.stringify(f.kind)} is not green or water`)
        if (!Array.isArray(f.rings) || !f.rings.length) {
          r.error(id, 'no rings')
          break
        }
        f.rings.forEach((ring: unknown, k: number) => checkRing(r, id, ring, k ? `hole ${k}` : 'outer ring'))
        break
      }
      case 'trees':
        if (!finite(f.x) || !finite(f.z)) r.error(id, 'x or z is not a finite number')
        if (typeof f.park !== 'boolean') r.error(id, 'park is not true or false')
        break
      case 'streets': {
        if (!Number.isInteger(f.rank) || f.rank < 0 || f.rank > 4) r.error(id, `rank ${f.rank} is not 0-4`)
        if (!finite(f.width) || f.width <= 0 || f.width > 40) r.error(id, `width ${f.width} is outside (0, 40]`)
        if (!isRing(f.line) || f.line.length < 4) r.error(id, 'line needs at least 2 points of finite numbers')
        break
      }
      case 'roadNodes':
        if (!finite(f.x) || !finite(f.z)) r.error(id, 'x or z is not a finite number')
        break
      case 'roads': {
        if (typeof f.a !== 'string' || typeof f.b !== 'string') r.error(id, 'a or b is not a node id')
        if (!isRing(f.pts)) {
          r.error(id, 'pts is not a list of x, z pairs of finite numbers')
          break
        }
        const count = f.pts.length / 2 + 2
        if (!Array.isArray(f.spans) || !f.spans.length) {
          r.error(id, 'no spans', f.pts[0], f.pts[1])
          break
        }
        f.spans.forEach((s: any, k: number) => {
          if (!PRESETS[s?.type]) r.error(id, `unknown road type ${JSON.stringify(s?.type)}`, f.pts[0], f.pts[1])
          if (!Number.isInteger(s?.from) || s.from < 0 || s.from >= count) r.error(id, `span ${k} starts at ${s?.from}, outside the ${count} points`, f.pts[0], f.pts[1])
          else if (k === 0 && s.from !== 0) r.error(id, 'first span does not start at 0', f.pts[0], f.pts[1])
          else if (k > 0 && !(s.from > f.spans[k - 1].from)) r.error(id, `span ${k} is not after span ${k - 1}`, f.pts[0], f.pts[1])
        })
        if (f.sep !== undefined) {
          if (!Array.isArray(f.sep) || f.sep.length !== count) r.error(id, `sep has ${f.sep?.length} entries for ${count} points`, f.pts[0], f.pts[1])
          else if (f.sep.some((v: unknown) => v !== null && !finite(v))) r.error(id, 'sep holds something other than numbers and null', f.pts[0], f.pts[1])
        }
        break
      }
      case 'landmarks':
        if (!LANDMARK_KINDS.includes(f.kind)) r.error(id, `unknown landmark kind ${JSON.stringify(f.kind)}`, f.x, f.z)
        for (const k of ['x', 'z', 'yaw', 'w', 'd', 'h', 's', 'dist'])
          if (!finite(f[k])) r.error(id, `${k} is not a finite number`, f.x, f.z)
        break
      case 'zones':
        checkRing(r, id, f.ring, 'ring')
        break
      case 'footbridges':
        if (!isRing(f.line) || f.line.length < 4) r.error(id, 'line needs at least 2 points of finite numbers')
        if (!finite(f.width) || f.width <= 0) r.error(id, 'width is not a positive number')
        break
    }
  }
  return r.issues
}

type StationBand = { at: number }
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
        if (q.d < 40 && across < STATION_REACH - SLACK && tall > 10 && stations.some((s) => q.s > s.at - 132 && q.s < s.at + 12))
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
const inRange = (ring: Ring, ox: number, oz: number) => {
  for (let i = 0; i < ring.length; i += 2)
    if (Math.abs(Math.round((ring[i] - ox) * 10)) > I16 || Math.abs(Math.round((ring[i + 1] - oz) * 10)) > I16) return false
  return true
}

/**
 * Every check: each layer on its own, then references between layers, the corridor's chunk and
 * Int16 limits and the clearance of buildings and trees from the track. With changedIds only the
 * features with those ids are looked at again.
 */
export function validateAll(state: Layers, changedIds?: Set<string>): Issue[] {
  const issues: Issue[] = []
  for (const name of Object.keys(LAYERS) as LayerName[]) issues.push(...validateLayer(name, state[name], changedIds))
  const mine = (f: { id: string }) => !changedIds || changedIds.has(f.id)

  const nodes = new Set(state.roadNodes.features.map((n) => n.id))
  const r = new Report('roads')
  for (const road of state.roads.features) {
    if (!mine(road)) continue
    for (const end of [road.a, road.b])
      if (!nodes.has(end)) r.error(road.id, `node ${end} does not exist`, road.pts?.[0], road.pts?.[1])
  }
  issues.push(...r.issues)

  const { origins } = chunkLayout()
  const b = new Report('buildings')
  for (const f of state.buildings.features) {
    if (!mine(f) || !f.rings?.length || !isRing(f.rings[0]) || f.rings[0].length < 6) continue
    const [cx, cz] = centroid(f.rings[0])
    const j = chunkOfBuilding(f.rings)
    if (!f.rings.every((ring) => isRing(ring) && inRange(ring, origins[j][0], origins[j][1])))
      b.error(f.id, `a point is out of Int16 range of chunk ${j}`, cx, cz)
    const { onLine, inStation } = clearance(f.rings[0], f.h)
    if (onLine) b.error(f.id, 'stands on the line (clearance)', cx, cz)
    if (inStation) b.error(f.id, 'stands in a station envelope (clearance)', cx, cz)
    if (Math.abs(area(f.rings[0])) < 6) b.warn(f.id, 'footprint under 6 m2', cx, cz)
    if (nearTrack(cx, cz).d > REACH) b.warn(f.id, 'more than 300 m off the track', cx, cz)
  }
  issues.push(...b.issues)

  const t = new Report('trees')
  for (const f of state.trees.features) {
    if (!mine(f) || !finite(f.x) || !finite(f.z)) continue
    const j = chunkOfTree(f.x, f.z)
    if (!inRange([f.x, f.z], origins[j][0], origins[j][1])) t.error(f.id, `out of Int16 range of chunk ${j}`, f.x, f.z)
    if (treeOnLine(f.x, f.z)) t.error(f.id, 'stands on the line (clearance)', f.x, f.z)
    if (nearTrack(f.x, f.z).d > REACH) t.warn(f.id, 'more than 300 m off the track', f.x, f.z)
  }
  issues.push(...t.issues)

  const s = new Report('streets')
  for (const f of state.streets.features) {
    if (!mine(f) || !isRing(f.line) || f.line.length < 4) continue
    const j = chunkOfStreet(f.line)
    if (!inRange(f.line, origins[j][0], origins[j][1])) s.error(f.id, `a point is out of Int16 range of chunk ${j}`, f.line[0], f.line[1])
  }
  issues.push(...s.issues)

  const a = new Report('areas')
  for (const f of state.areas.features) {
    if (!mine(f) || !f.rings?.length || !f.rings.every(isRing) || f.rings[0].length < 6) continue
    const j = chunkOfArea(f.rings)
    const [ox, oz] = origins[j]
    const cut = f.rings.some((ring) => {
      for (let i = 0; i < ring.length; i += 2) if (Math.abs(ring[i] - ox) > CLIP || Math.abs(ring[i + 1] - oz) > CLIP) return true
      return false
    })
    if (cut) a.warn(f.id, 'reaches beyond the clip box of its chunk; the bake will cut it', f.rings[0][0], f.rings[0][1])
  }
  issues.push(...a.issues)
  return issues
}
