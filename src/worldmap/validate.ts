// Checks of the map data. Errors stop the bake; warnings are shown and left alone.
import { PRESETS } from '../roads/presets.ts'
import { line6 } from '../route.ts'
import { LOOKS } from '../treeparam.ts'
import {
  CLEAR,
  CLIP,
  REACH,
  VIADUCT,
  area,
  centroid,
  chunkLayout,
  chunkOfArea,
  chunkOfBuilding,
  chunkOfStreet,
  chunkOfTree,
  nearTrack,
} from './layout.ts'
import { clearance, crosses, inRange, makeSite, treeOnLine } from './site.ts'
import { LAYERS, AREA_KINDS, BUILDING_FAMILIES, CORNER_RADIUS_RANGE, GATE_KINDS, ISLAND_ROUND_RANGE, JUNCTION_LIMITS, ROAD_FOOT_RANGE, ROAD_MEDIAN_RANGE, ROAD_SIDE_RANGE, ROAD_WIDTH_RANGE, ROUNDABOUT_RANGE, STAIRS, TREE_SPECIES, VIADUCT_TYPES, WALL_LIMITS, WALL_TYPES } from './types.ts'
import type { Layers, LayerFile, LayerName, Ring } from './types.ts'
import { NOSE_REACH } from './nose.ts'
import { BRIDGE_RANGE, EDGE, MIN_SECTION, runSpans, stationRanges } from './viaduct.ts'
import { lineCrosses, lineLength, turnsDeg, vertexS } from './walls.ts'
import { zoneLots } from './zones.ts'

export { clearance, crosses, inRange, treeOnLine }

export type Issue = { level: 'error' | 'warning'; layer: string; id: string; msg: string; x: number; z: number }

/** The landmark kinds src/landmarks.ts can build. */
export const LANDMARK_KINDS = ['stadium', 'conference', 'sonargaon', 'museum', 'curzon', 'mosque']

/** Two points closer than this are one. */
const TOO_CLOSE = 0.05

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isRing = (v: unknown): v is Ring => Array.isArray(v) && v.length % 2 === 0 && v.every(finite)
const oneOf = (list: readonly unknown[], v: unknown) => list.includes(v)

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
        if (f.family !== undefined && !oneOf(BUILDING_FAMILIES, f.family)) r.error(id, `family ${JSON.stringify(f.family)} is not one of ${BUILDING_FAMILIES.join(', ')}`)
        if (f.look !== undefined && !(Number.isInteger(f.look) && f.look >= 0 && f.look < 2 ** 31)) r.error(id, `look ${f.look} is not a whole number from 0 to 2147483647`)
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
        if (!oneOf(AREA_KINDS, f.kind)) r.error(id, `kind ${JSON.stringify(f.kind)} is not one of ${AREA_KINDS.join(', ')}`)
        if (f.trees !== undefined) {
          if (!Number.isInteger(f.trees) || f.trees < 0 || f.trees > 600) r.error(id, `trees ${f.trees} is not a whole number from 0 to 600 per hectare`)
          else if (f.trees > 300) r.warn(id, `${f.trees} trees per hectare is very dense`)
          if (f.kind === 'water' && f.trees > 0) r.error(id, 'trees on water')
        }
        if (f.species !== undefined && !oneOf(TREE_SPECIES, f.species)) r.error(id, `species ${JSON.stringify(f.species)} is not one of ${TREE_SPECIES.join(', ')}`)
        if (f.seed !== undefined && !Number.isInteger(f.seed)) r.error(id, `seed ${f.seed} is not a whole number`)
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
        if (f.look !== undefined && !(Number.isInteger(f.look) && f.look >= 0 && f.look < LOOKS)) r.error(id, `look ${f.look} is not a whole number from 0 to ${LOOKS - 1}`)
        if (f.species !== undefined && !oneOf(TREE_SPECIES, f.species)) r.error(id, `species ${JSON.stringify(f.species)} is not one of ${TREE_SPECIES.join(', ')}`)
        break
      case 'streets': {
        if (!Number.isInteger(f.rank) || f.rank < 0 || f.rank > 4) r.error(id, `rank ${f.rank} is not 0-4`)
        if (!finite(f.width) || f.width <= 0 || f.width > 40) r.error(id, `width ${f.width} is outside (0, 40]`)
        if (!isRing(f.line) || f.line.length < 4) r.error(id, 'line needs at least 2 points of finite numbers')
        break
      }
      case 'roadNodes':
        if (!finite(f.x) || !finite(f.z)) r.error(id, 'x or z is not a finite number')
        if (f.gap !== undefined && (!finite(f.gap) || f.gap < 0 || f.gap > 60)) r.error(id, `median gap ${f.gap} is outside [0, 60]`)
        if (f.roundabout !== undefined)
          for (const [k, [lo, hi]] of Object.entries(ROUNDABOUT_RANGE)) {
            const v = f.roundabout?.[k]
            if (!finite(v) || v < lo || v > hi) r.error(id, `roundabout ${k} ${v} is outside ${lo}-${hi} m`, f.x, f.z)
          }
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
        if (f.widths !== undefined && (!Array.isArray(f.widths) || !f.widths.length)) r.error(id, 'widths is not a list of width points', f.pts[0], f.pts[1])
        else for (const [k, w] of (f.widths ?? []).entries()) {
          if (!Number.isInteger(w?.at) || w.at < 0 || w.at >= count || (k && !(w.at > f.widths[k - 1].at))) r.error(id, `width point ${k} at ${w?.at} is out of order or outside the ${count} points`, f.pts[0], f.pts[1])
          for (const side of ['left', 'right'] as const)
            if (!finite(w?.[side]) || w[side] < ROAD_SIDE_RANGE[0] || w[side] > ROAD_SIDE_RANGE[1]) r.error(id, `${side} kerb ${w?.[side]} m from the middle is outside ${ROAD_SIDE_RANGE[0]}-${ROAD_SIDE_RANGE[1]} m`, f.pts[0], f.pts[1])
        }
        f.spans.forEach((s: any, k: number) => {
          if (!PRESETS[s?.type]) r.error(id, `unknown road type ${JSON.stringify(s?.type)}`, f.pts[0], f.pts[1])
          for (const [k2, [lo, hi]] of [['width', ROAD_WIDTH_RANGE], ['foot', ROAD_FOOT_RANGE], ['median', ROAD_MEDIAN_RANGE]] as const)
            if (s?.[k2] !== undefined && (!finite(s[k2]) || s[k2] < lo || s[k2] > hi)) r.error(id, `${k2} ${s[k2]} is outside ${lo}-${hi} m`, f.pts[0], f.pts[1])
          if (s?.surface !== undefined && s.surface !== 'concrete') r.error(id, `unknown surface ${JSON.stringify(s.surface)}`, f.pts[0], f.pts[1])
          for (const k2 of ['internal', 'barrier', 'fence'] as const)
            if (s?.[k2] !== undefined && typeof s[k2] !== 'boolean') r.error(id, `${k2} is not true or false`, f.pts[0], f.pts[1])
          if (s?.fence && s.median) r.error(id, 'has a fence and a median', f.pts[0], f.pts[1])
          if (!Number.isInteger(s?.from) || s.from < 0 || s.from >= count) r.error(id, `span ${k} starts at ${s?.from}, outside the ${count} points`, f.pts[0], f.pts[1])
          else if (k === 0 && s.from !== 0) r.error(id, 'first span does not start at 0', f.pts[0], f.pts[1])
          else if (k > 0 && !(s.from > f.spans[k - 1].from)) r.error(id, `span ${k} is not after span ${k - 1}`, f.pts[0], f.pts[1])
        })
        if (f.nose !== undefined) {
          const ends = Object.entries(f.nose ?? {}) as [string, any][]
          if (!ends.length || ends.some(([k, v]) => !['a', 'b'].includes(k) || !Array.isArray(v) || v.length !== 2 || !v.every(finite))) r.error(id, 'nose is not a place at end a or b', f.pts[0], f.pts[1])
          else for (const [k, v] of ends) if (Math.hypot(v[0], v[1]) > NOSE_REACH) r.error(id, `the median at end ${k} ends ${Math.hypot(v[0], v[1]).toFixed(0)} m from it, more than ${NOSE_REACH} m`, f.pts[0], f.pts[1])
        }
        if (f.breaks !== undefined && (!Array.isArray(f.breaks) || !f.breaks.length)) r.error(id, 'breaks is not a list of stretches', f.pts[0], f.pts[1])
        else for (const [k, b] of (f.breaks ?? []).entries())
          if (!Number.isInteger(b?.from) || !Number.isInteger(b?.to) || b.from < 0 || b.to >= count || !(b.from < b.to) || (k && !(b.from >= f.breaks[k - 1].to)))
            r.error(id, `median break ${k} from ${b?.from} to ${b?.to} is out of order or outside the ${count} points`, f.pts[0], f.pts[1])
        if (f.hand !== undefined && typeof f.hand !== 'boolean') r.error(id, 'hand is not true or false', f.pts[0], f.pts[1])
        break
      }
      case 'corners': {
        if (![f.ax, f.az, f.adir, f.bx, f.bz, f.bdir].every(finite)) {
          r.error(id, 'an end is not a finite point and direction')
          break
        }
        const x = (f.ax + f.bx) / 2,
          z = (f.az + f.bz) / 2,
          [lo, hi] = CORNER_RADIUS_RANGE
        if (Math.hypot(f.ax - f.bx, f.az - f.bz) < 1) r.error(id, 'the two ends of the corner are on one spot', x, z)
        if (!finite(f.r) || f.r < lo || f.r > hi) r.error(id, `radius ${f.r} is outside ${lo}-${hi} m`, x, z)
        break
      }
      case 'islands': {
        if (!checkRing(r, id, f.ring, 'ring')) break
        const [lo, hi] = ISLAND_ROUND_RANGE
        if (!finite(f.r) || f.r < lo || f.r > hi) r.error(id, `rounding ${f.r} is outside ${lo}-${hi} m`, f.ring[0], f.ring[1])
        break
      }
      case 'landmarks':
        if (!LANDMARK_KINDS.includes(f.kind)) r.error(id, `unknown landmark kind ${JSON.stringify(f.kind)}`, f.x, f.z)
        for (const k of ['x', 'z', 'yaw', 'w', 'd', 'h', 's', 'dist'])
          if (!finite(f[k])) r.error(id, `${k} is not a finite number`, f.x, f.z)
        break
      case 'zones': {
        if (f.kind !== 'buildings') r.error(id, `kind ${JSON.stringify(f.kind)} is not buildings`)
        if (checkRing(r, id, f.ring, 'ring') && crosses(f.ring)) r.error(id, 'ring crosses itself', f.ring[0], f.ring[1])
        const fl = f.floors
        if (!Array.isArray(fl) || fl.length !== 2 || !Number.isInteger(fl[0]) || !Number.isInteger(fl[1]) || fl[0] < 1 || fl[1] > 24 || fl[0] > fl[1])
          r.error(id, `floors ${JSON.stringify(fl)} is not [lowest, highest] whole numbers within 1-24`)
        if (!finite(f.density) || f.density < 0 || f.density > 1) r.error(id, `density ${f.density} is outside 0-1`)
        const lot = f.lot
        if (!Array.isArray(lot) || lot.length !== 2 || !lot.every((v: unknown) => finite(v) && v >= 4 && v <= 60)) r.error(id, `lot ${JSON.stringify(lot)} is not [frontage, depth] within 4-60 m`)
        if (!finite(f.gap) || f.gap < 0 || f.gap > 5) r.error(id, `gap ${f.gap} is outside 0-5 m`)
        if (!Array.isArray(f.styles) || !f.styles.length || !f.styles.every((v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6))
          r.error(id, `styles ${JSON.stringify(f.styles)} is not a list of whole numbers from 0 to 6`)
        if (!Number.isInteger(f.seed)) r.error(id, `seed ${f.seed} is not a whole number`)
        break
      }
      case 'footbridges': {
        if (f.kind === 'junction') {
          junctionChecks(f, r)
          break
        }
        if (f.kind !== undefined && f.kind !== 'straight') {
          r.error(id, `kind ${JSON.stringify(f.kind)} is not straight or junction`, f.x, f.z)
          break
        }
        for (const k of ['x', 'z', 'dir']) if (!finite(f[k])) r.error(id, `${k} is not a finite number`, f.x, f.z)
        const range = (k: string, lo: number, hi: number) => {
          if (!finite(f[k]) || f[k] < lo || f[k] > hi) r.error(id, `${k} ${f[k]} is outside ${lo}-${hi}`, f.x, f.z)
        }
        range('left', 2, 20)
        range('right', 2, 20)
        range('median', 0, 10)
        range('footLeft', 0.5, 8)
        range('footRight', 0.5, 8)
        range('width', 2.4, 3.8)
        for (const k of ['stairsLeft', 'stairsRight']) if (!oneOf(STAIRS, f[k])) r.error(id, `${k} ${JSON.stringify(f[k])} is not one of ${STAIRS.join(', ')}`, f.x, f.z)
        if (typeof f.roof !== 'boolean') r.error(id, 'roof is not true or false', f.x, f.z)
        if (f.road !== undefined && typeof f.road !== 'string') r.error(id, 'road is not an id', f.x, f.z)
        break
      }
      case 'viaductSections': {
        if (!oneOf(VIADUCT_TYPES, f.type)) r.error(id, `type ${JSON.stringify(f.type)} is not one of ${VIADUCT_TYPES.join(', ')}`)
        if (!finite(f.start) || !finite(f.end)) {
          r.error(id, 'start or end is not a finite number')
          break
        }
        const [x, z] = sectionMiddle(f)
        if (f.start >= f.end) {
          r.error(id, `start ${f.start} is not before end ${f.end}`, x, z)
          break
        }
        const runs = runSpans()
        if (f.start < runs[0][0] - EDGE || f.end > runs[runs.length - 1][1] + EDGE) r.error(id, `${f.start}-${f.end} m is outside the line (${runs[0][0]}-${runs[runs.length - 1][1]} m)`, x, z)
        for (const [a, b] of stationRanges())
          if (Math.min(f.end, b) - Math.max(f.start, a) > EDGE) r.error(id, `${f.start}-${f.end} m touches the station at ${a.toFixed(1)}-${b.toFixed(1)} m`, x, z)
        const length = f.end - f.start
        if (length < MIN_SECTION - 1e-9) r.error(id, `${length.toFixed(1)} m long, under ${MIN_SECTION} m`, x, z)
        if (f.type === 'bridge' && (length < BRIDGE_RANGE[0] - 1e-9 || length > BRIDGE_RANGE[1] + 1e-9))
          r.error(id, `a bridge is ${length.toFixed(1)} m long, not ${BRIDGE_RANGE[0]}-${BRIDGE_RANGE[1]} m`, x, z)
        break
      }
      case 'walls':
        wallChecks(f, r)
        break
    }
  }
  return r.issues
}

/** Gate openings may not hold a corner sharper than this (degrees): the wall turns at a post there. */
const GATE_CORNER = 20
/** Gate openings keep this far (metres) from the wall ends: the post width of src/wallgen/params.json. */
const GATE_END = 0.35

/** The checks of one wall. */
function wallChecks(f: any, r: Report) {
  const id = f.id
  const at = isRing(f.line) && f.line.length >= 2 ? [f.line[0], f.line[1]] : [NaN, NaN]
  const [x, z] = at
  if (!oneOf(WALL_TYPES, f.type)) r.error(id, `type ${JSON.stringify(f.type)} is not one of ${WALL_TYPES.join(', ')}`, x, z)
  if (!finite(f.h) || f.h < WALL_LIMITS.h[0] || f.h > WALL_LIMITS.h[1]) r.error(id, `h ${f.h} is outside ${WALL_LIMITS.h[0]}-${WALL_LIMITS.h[1]} m`, x, z)
  if (!finite(f.t) || f.t < WALL_LIMITS.t[0] || f.t > WALL_LIMITS.t[1]) r.error(id, `t ${f.t} is outside ${WALL_LIMITS.t[0]}-${WALL_LIMITS.t[1]} m`, x, z)
  if (!Number.isInteger(f.seed)) r.error(id, `seed ${f.seed} is not a whole number`, x, z)
  if (!finite(f.overlays) || f.overlays < 0 || f.overlays > 1) r.error(id, `overlays ${f.overlays} is outside 0-1`, x, z)
  if (f.gen !== undefined && f.gen !== true) r.error(id, `gen ${JSON.stringify(f.gen)} is not true`, x, z)
  if (!isRing(f.line)) {
    r.error(id, 'line: not a list of x, z pairs of finite numbers')
    return
  }
  const n = f.line.length / 2
  if (n < 2) {
    r.error(id, 'line: fewer than 2 points', x, z)
    return
  }
  for (let i = 0; i + 1 < n; i++) {
    const d = Math.hypot(f.line[2 * i + 2] - f.line[2 * i], f.line[2 * i + 3] - f.line[2 * i + 1])
    if (d < TOO_CLOSE) {
      r.error(id, `line: points ${i} and ${i + 1} are ${d.toFixed(3)} m apart`, f.line[2 * i], f.line[2 * i + 1])
      return
    }
  }
  const len = lineLength(f.line)
  if (len < 1) r.error(id, `${len.toFixed(2)} m long, under 1 m`, x, z)
  const turns = turnsDeg(f.line)
  turns.forEach((t, i) => {
    if (Math.abs(t) > WALL_LIMITS.maxTurnDeg) r.error(id, `turns ${Math.abs(t).toFixed(0)} degrees at point ${i}, more than ${WALL_LIMITS.maxTurnDeg}`, f.line[2 * i], f.line[2 * i + 1])
  })
  if (lineCrosses(f.line)) r.warn(id, 'line crosses itself', x, z)
  if (f.gates === undefined) return
  if (!Array.isArray(f.gates)) {
    r.error(id, 'gates is not a list', x, z)
    return
  }
  const post = GATE_END
  const vs = vertexS(f.line)
  const spans: [number, number][] = []
  f.gates.forEach((g: any, k: number) => {
    const what = `gate ${k + 1}`
    if (!oneOf(GATE_KINDS, g?.kind)) r.error(id, `${what}: kind ${JSON.stringify(g?.kind)} is not one of ${GATE_KINDS.join(', ')}`, x, z)
    if (!finite(g?.at) || !finite(g?.width)) {
      r.error(id, `${what}: at or width is not a finite number`, x, z)
      return
    }
    if (g.width < WALL_LIMITS.gateWidth[0] || g.width > WALL_LIMITS.gateWidth[1]) r.error(id, `${what}: width ${g.width} is outside ${WALL_LIMITS.gateWidth[0]}-${WALL_LIMITS.gateWidth[1]} m`, x, z)
    const a = g.at - g.width / 2,
      b = g.at + g.width / 2
    if (a < post - 1e-6 || b > len - post + 1e-6) r.error(id, `${what}: the opening ${a.toFixed(1)}-${b.toFixed(1)} m is not within ${post}-${(len - post).toFixed(1)} m of the wall`, x, z)
    for (let i = 1; i < n - 1; i++)
      if (vs[i] > a - post / 2 && vs[i] < b + post / 2 && Math.abs(turns[i]) > GATE_CORNER) r.error(id, `${what}: the opening holds a ${Math.abs(turns[i]).toFixed(0)} degree corner`, f.line[2 * i], f.line[2 * i + 1])
    spans.push([a, b])
  })
  spans.sort((p, q) => p[0] - q[0])
  for (let i = 0; i + 1 < spans.length; i++)
    if (spans[i + 1][0] - spans[i][1] < 0.5) r.error(id, `gates overlap or are less than 0.5 m apart at ${spans[i][1].toFixed(1)} m`, x, z)
}

/** Where the middle of a viaduct section is on the map, for the marker of an issue. */
function sectionMiddle(f: { start: number; end: number }): [number, number] {
  const fr = line6.frame((f.start + f.end) / 2)
  return [fr.x, fr.z]
}

/** The checks of one junction footbridge. */
function junctionChecks(f: any, r: Report) {
  const id = f.id
  for (const k of ['x', 'z', 'dir']) if (!finite(f[k])) r.error(id, `${k} is not a finite number`, f.x, f.z)
  const range = (k: string, v: unknown, lo: number, hi: number, what = k) => {
    if (!finite(v) || (v as number) < lo || (v as number) > hi) r.error(id, `${what} ${v} is outside ${lo}-${hi}`, f.x, f.z)
  }
  range('width', f.width, ...JUNCTION_LIMITS.width)
  range('footpath', f.footpath, ...JUNCTION_LIMITS.footpath)
  range('island', f.island, ...JUNCTION_LIMITS.island)
  if (typeof f.roof !== 'boolean') r.error(id, 'roof is not true or false', f.x, f.z)
  if (!Number.isInteger(f.seed)) r.error(id, `seed ${f.seed} is not a whole number`, f.x, f.z)
  if (!Array.isArray(f.arms) || f.arms.length < JUNCTION_LIMITS.arms[0] || f.arms.length > JUNCTION_LIMITS.arms[1]) {
    r.error(id, `needs ${JUNCTION_LIMITS.arms[0]}-${JUNCTION_LIMITS.arms[1]} arms`, f.x, f.z)
    return
  }
  const angles: number[] = []
  f.arms.forEach((a: any, k: number) => {
    const n = k + 1
    if (!finite(a?.angle)) r.error(id, `arm ${n}: angle is not a finite number`, f.x, f.z)
    else angles.push(a.angle)
    range('length', a?.length, ...JUNCTION_LIMITS.length, `arm ${n}: length`)
    if (!Array.isArray(a?.stairs) || !a.stairs.every(finite)) r.error(id, `arm ${n}: stairs is not a list of finite headings`, f.x, f.z)
  })
  const TAU = Math.PI * 2
  let near = false
  for (let i = 0; i < angles.length; i++)
    for (let j = i + 1; j < angles.length; j++) {
      const d = Math.abs((((angles[i] - angles[j]) % TAU) + TAU + Math.PI) % TAU - Math.PI)
      if (d < (15 * Math.PI) / 180) near = true
    }
  if (near) r.warn(id, 'two arms are less than 15 degrees apart', f.x, f.z)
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
    // A point that was taken out is no longer there to be looked at: its roads tell.
    if (!mine(road) && !changedIds!.has(road.a) && !changedIds!.has(road.b)) continue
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
  for (const f of state.areas.features) {
    if (!mine(f) || !finite(f.trees) || f.trees <= 0 || !f.rings?.length || !f.rings.every(isRing) || f.rings[0].length < 6) continue
    const ha = (Math.abs(area(f.rings[0])) - f.rings.slice(1).reduce((sum, hole) => sum + Math.abs(area(hole)), 0)) / 10000
    if (ha * f.trees > 5000) a.warn(f.id, `about ${Math.round(ha * f.trees)} scattered trees; the pack gets heavy above 5000`, f.rings[0][0], f.rings[0][1])
  }
  issues.push(...a.issues)

  const z = new Report('zones')
  if (state.zones.features.length) {
    const bad = new Set(issues.filter((i) => i.level === 'error' && i.layer === 'zones').map((i) => i.id))
    try {
      const site = makeSite(state)
      for (const f of state.zones.features) {
        if (bad.has(f.id)) continue
        const lots = zoneLots(f, site)
        if (mine(f) && !lots.length) z.warn(f.id, 'no lot fits: no buildings come out of this zone', f.ring[0], f.ring[1])
      }
    } catch (e) {
      z.warn('-', 'zones could not be tried: ' + (e as Error).message)
    }
  }
  issues.push(...z.issues)

  const fb = new Report('footbridges')
  for (const f of state.footbridges.features) {
    if (f.kind === 'junction') {
      if (!mine(f) || ![f.x, f.z, f.dir].every(finite) || !Array.isArray(f.arms)) continue
      for (const [k, arm] of f.arms.entries()) {
        if (!finite(arm?.angle) || !finite(arm?.length)) continue
        const m = Math.max(1, Math.ceil(arm.length / 2))
        let hit = false
        for (let i = 0; i <= m && !hit; i++) {
          const t = (arm.length * i) / m
          const px = f.x + Math.cos(arm.angle + f.dir) * t,
            pz = f.z + Math.sin(arm.angle + f.dir) * t
          const q = nearTrack(px, pz, 64)
          if (q.d < 40 && Math.abs(q.u - VIADUCT) < CLEAR) {
            fb.warn(f.id, `arm ${k + 1} passes under the viaduct: keep clear of the pier columns`, px, pz)
            hit = true
          }
        }
      }
      continue
    }
    if (!mine(f) || ![f.x, f.z, f.dir, f.left, f.right, f.median, f.footLeft, f.footRight].every(finite)) continue
    const dx = Math.cos(f.dir),
      dz = Math.sin(f.dir)
    const from = -(f.median / 2 + f.left + f.footLeft),
      to = f.median / 2 + f.right + f.footRight
    const m = Math.max(1, Math.ceil((to - from) / 2))
    for (let k = 0; k <= m; k++) {
      const t = from + ((to - from) * k) / m
      const px = f.x + dx * t,
        pz = f.z + dz * t
      const q = nearTrack(px, pz, 64)
      if (q.d < 40 && Math.abs(q.u - VIADUCT) < CLEAR) {
        fb.warn(f.id, 'passes under the viaduct: keep clear of the pier columns', px, pz)
        break
      }
    }
  }
  issues.push(...fb.issues)

  // Viaduct sections: no two overlap, and a gap leaves the planner's automatic supports.
  const vs = new Report('viaductSections')
  const secs = state.viaductSections.features.filter((f) => f && finite(f.start) && finite(f.end) && f.start < f.end).sort((p, q) => p.start - q.start)
  for (let i = 0; i + 1 < secs.length; i++) {
    const p = secs[i]
    for (let j = i + 1; j < secs.length && secs[j].start < p.end - EDGE; j++) {
      const q = secs[j]
      if (!mine(p) && !mine(q)) continue
      const [x, z] = sectionMiddle({ start: q.start, end: Math.min(p.end, q.end) })
      vs.error(mine(p) ? p.id : q.id, `overlaps ${mine(p) ? q.id : p.id} (${q.start}-${Math.min(p.end, q.end)} m)`, x, z)
    }
  }
  if (secs.length) {
    const runs = runSpans()
    for (const [a, b] of runs) {
      let at = a
      const inside = secs.filter((f) => f.end > a + EDGE && f.start < b - EDGE)
      const gaps: [number, number][] = []
      for (const f of inside) {
        if (f.start - at > EDGE) gaps.push([at, f.start])
        at = Math.max(at, f.end)
      }
      if (b - at > EDGE) gaps.push([at, b])
      for (const [g0, g1] of gaps) {
        // Not of any one feature, so always given: the editor replaces these after every edit.
        const [x, z] = sectionMiddle({ start: g0, end: g1 })
        vs.warn('-', `${g0.toFixed(1)}-${g1.toFixed(1)} m has no section: automatic supports`, x, z)
      }
    }
  }
  issues.push(...vs.issues)

  // Walls: far off the track, or across a road.
  const wl = new Report('walls')
  const walls = state.walls?.features ?? []
  if (walls.length) {
    let site: ReturnType<typeof makeSite> | null | undefined
    for (const f of walls) {
      if (!mine(f) || !isRing(f.line) || f.line.length < 4) continue
      const n = f.line.length / 2
      let near = Infinity
      for (let i = 0; i < n; i++) near = Math.min(near, nearTrack(f.line[2 * i], f.line[2 * i + 1]).d)
      if (near > REACH) wl.warn(f.id, 'more than 300 m off the track', f.line[0], f.line[1])
      if (site === undefined) {
        try {
          site = makeSite(state)
        } catch (e) {
          site = null
          wl.warn('-', 'roads could not be checked: ' + (e as Error).message)
        }
      }
      if (!site) continue
      const len = lineLength(f.line)
      const steps = Math.max(1, Math.ceil(len / 2))
      const vs = vertexS(f.line)
      for (let k = 0; k <= steps; k++) {
        const s = (len * k) / steps
        let i = 0
        while (i < n - 2 && vs[i + 1] < s) i++
        const seg = vs[i + 1] - vs[i] || 1
        const u = Math.max(0, Math.min(1, (s - vs[i]) / seg))
        const px = f.line[2 * i] + (f.line[2 * i + 2] - f.line[2 * i]) * u,
          pz = f.line[2 * i + 1] + (f.line[2 * i + 3] - f.line[2 * i + 1]) * u
        // Not the old streets: those stay where they are when a road is moved, and its walls with it.
        if (site.onRoad(px, pz, 0, false)) {
          wl.warn(f.id, 'crosses a road', px, pz)
          break
        }
      }
    }
  }
  issues.push(...wl.issues)
  return issues
}
