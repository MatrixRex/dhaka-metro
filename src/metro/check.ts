// Checks of the metro layers (mapdata/metro-*.json). Pure.
import { drain } from '../steps.ts'
import { dimsFor } from '../stationgen/types.ts'
import { EXIT_LETTERS, footprint, kitEntrances } from '../stationgen/entrance-shape.ts'
import { ENTRANCE_TYPES, METRO_LIMITS, METRO_PIERS, PILLAR_TYPES } from '../worldmap/types.ts'
import type { MetroPillar, MetroPoint, MetroSpan, MetroStation } from '../worldmap/types.ts'
import { heightAt, MAX_GRADE, RAIL_HEIGHT } from './height.ts'
import { centreCurve, chainPoints } from './line.ts'
import { frameAt, nearest, type Sampled } from './spline.ts'

/** A curve tighter than this is warned about, metres. The line as surveyed has none under 145 m. */
export const MIN_RADIUS = 140
/** The radius is that of the circle through the places this far either side. */
const CHORD = 10

function radiusAt(c: Sampled, s: number): number {
  const a = frameAt(c, s - CHORD),
    b = frameAt(c, s),
    d = frameAt(c, s + CHORD)
  const cross = Math.abs((b.x - a.x) * (d.z - a.z) - (b.z - a.z) * (d.x - a.x))
  return cross > 1e-6 ? (Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(d.x - b.x, d.z - b.z) * Math.hypot(d.x - a.x, d.z - a.z)) / (2 * cross) : Infinity
}

function inside(x: number, z: number, ring: readonly number[]) {
  let odd = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    if (ring[i + 1] > z !== ring[j + 1] > z && x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) odd = !odd
  return odd
}

type Outline = { ring: readonly number[]; x0: number; z0: number; x1: number; z1: number }

/** The buildings within reach of a station at arc `mid`, each with the box of its outline. */
function outlinesNear(curve: Sampled, mid: number, buildings: readonly { rings: readonly (readonly number[])[] }[]): Outline[] {
  const c = frameAt(curve, mid)
  return buildings.flatMap((b) => {
    const ring = b.rings[0]
    if (!(Math.hypot(ring[0] - c.x, ring[1] - c.z) < 300)) return []
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i])
      x1 = Math.max(x1, ring[i])
      z0 = Math.min(z0, ring[i + 1])
      z1 = Math.max(z1, ring[i + 1])
    }
    return [{ ring, x0, z0, x1, z1 }]
  })
}

/** Whether any of these station-space rectangles, of a station at arc `mid`, lies in a building. */
function standsIn(curve: Sampled, mid: number, rects: { x0: number; x1: number; z0: number; z1: number }[], near: readonly Outline[]) {
  if (!near.length) return false
  return rects.some(({ x0, x1, z0, z1 }) => {
    const nx = Math.ceil((x1 - x0) / 0.7),
      nz = Math.ceil((z1 - z0) / 0.7)
    for (let k = 0; k <= nz; k++) {
      const f = frameAt(curve, mid - (z0 + ((z1 - z0) * k) / nz))
      for (let i = 0; i <= nx; i++) {
        const u = x0 + ((x1 - x0) * i) / nx
        const x = f.x - f.dz * u,
          z = f.z + f.dx * u
        if (near.some((b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && inside(x, z, b.ring))) return true
      }
    }
    return false
  })
}

/** The six-car train, metres (src/sim.ts). */
const TRAIN = 120
export type MetroIssue = { level: 'error' | 'warning'; layer: 'metroPoints' | 'metroSpans' | 'metroStations' | 'metroPillars'; id: string; msg: string; x: number; z: number }

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const within = (v: unknown, [lo, hi]: readonly [number, number]) => finite(v) && v >= lo && v <= hi

export function checkMetro(...of: Parameters<typeof checkMetroSteps>): MetroIssue[] {
  return drain(checkMetroSteps(...of))
}

/** `checkMetro` a part at a time: the curve, then a station at a time. */
export function* checkMetroSteps(
  points: readonly MetroPoint[],
  spans: readonly MetroSpan[],
  stations: readonly MetroStation[],
  pillars: readonly MetroPillar[] = [],
  /** Outlines of buildings, for the entrances that stand in one. */
  buildings: readonly { rings: readonly (readonly number[])[] }[] = [],
): Generator<void, MetroIssue[]> {
  const issues: MetroIssue[] = []
  const add = (level: MetroIssue['level'], layer: MetroIssue['layer'], id: string, msg: string, x = NaN, z = NaN) => issues.push({ level, layer, id, msg, x, z })
  for (const p of points) {
    if (!finite(p.x) || !finite(p.z)) add('error', 'metroPoints', p.id, 'x or z is not a finite number')
    if (p.h !== undefined && !within(p.h, METRO_LIMITS.height)) add('error', 'metroPoints', p.id, `height ${p.h} is outside ${METRO_LIMITS.height.join('-')} m`)
  }
  for (const s of spans) {
    const bad = (msg: string) => add('error', 'metroSpans', s.id, msg)
    if (s.pier !== undefined && !METRO_PIERS.includes(s.pier)) bad(`unknown pier ${JSON.stringify(s.pier)}`)
    if (s.pierStyle !== undefined && s.pierStyle !== 'plain') bad(`unknown pier style ${JSON.stringify(s.pierStyle)}`)
    if (s.ohe !== undefined && s.ohe !== 'portal' && s.ohe !== 'none') bad(`unknown catenary ${JSON.stringify(s.ohe)}`)
    for (const k of ['spacing', 'oheSpacing', 'limit'] as const)
      if (s[k] !== undefined && !within(s[k], METRO_LIMITS[k])) bad(`${k} ${s[k]} is outside ${METRO_LIMITS[k].join('-')}`)
  }
  const spanIds = new Set(spans.map((s) => s.id))
  for (const p of pillars) {
    const bad = (msg: string) => add('error', 'metroPillars', p.id, msg)
    if (!spanIds.has(p.span)) bad(`span ${p.span} does not exist`)
    if (!finite(p.along)) bad('along is not a finite number')
    if (!PILLAR_TYPES.includes(p.type)) bad(`unknown type ${JSON.stringify(p.type)}`)
    for (const v of [p.x, p.left, p.right, ...(p.mid ?? [])])
      if (v !== undefined && !(finite(v) && Math.abs(v) <= METRO_LIMITS.offset[1])) bad(`distance ${v} is over ${METRO_LIMITS.offset[1]} m`)
    if (p.width !== undefined && !(finite(p.width) && p.width > 0)) bad(`width ${p.width} is not above 0`)
    const frame = p.left !== undefined && p.right !== undefined
    if (p.type === 'portal' && !frame) bad('a portal needs left and right')
    if (p.type === 'L' && !((p.side === 1 || p.side === -1) && within(p.dist, METRO_LIMITS.offset))) bad('an L pillar needs side and dist')
  }
  for (const st of stations) {
    const bad = (msg: string) => add('error', 'metroStations', st.id, msg, st.x, st.z)
    if (!st.en || !st.bn) bad('a name is missing')
    if (!finite(st.x) || !finite(st.z)) bad('x or z is not a finite number')
    if (!within(st.length, METRO_LIMITS.length)) bad(`length ${st.length} is outside ${METRO_LIMITS.length.join('-')} m`)
    if (st.kind !== 'side' && st.kind !== 'island') bad(`unknown kind ${JSON.stringify(st.kind)}`)
    if (st.model !== undefined && st.model !== 'uttara') bad(`unknown model ${JSON.stringify(st.model)}`)
    if (st.roof !== 'vault' && st.roof !== 'shells') bad(`unknown roof ${JSON.stringify(st.roof)}`)
    if (st.edge !== 'red' && st.edge !== 'green') bad(`unknown roof edge ${JSON.stringify(st.edge)}`)
    if (!Number.isInteger(st.lifts) || st.lifts < 0) bad(`lifts ${st.lifts} is not a whole number`)
    for (const v of [st.split?.north, st.split?.south])
      if (v && !(finite(v.length) && v.length > 0 && finite(v.apart))) bad('a split needs a length above 0 and a distance apart')
    for (const p of [...(st.north ?? []), ...(st.south ?? [])]) {
      if (p.type !== 'split' || !(finite(p.length) && p.length > 0)) bad('an approach piece is not a split {length}')
    }
    const seen = new Set<string>()
    for (const e of st.entrances ?? []) {
      if (seen.has(e.id)) bad(`two entrances are called ${e.id}`)
      seen.add(e.id)
      if ((e.side !== 1 && e.side !== -1) || (e.dir !== 1 && e.dir !== -1) || !finite(e.along) || !within(e.out, METRO_LIMITS.out) || !ENTRANCE_TYPES.includes(e.type) || !Number.isInteger(e.lifts) || e.lifts < 0)
        bad(`entrance ${e.id} is not right`)
    }
  }
  if (issues.length) return issues
  if (points.length < 4) add('error', 'metroPoints', '-', 'the metro line needs at least 4 points')
  if (!stations.length) add('error', 'metroStations', '-', 'the metro line has no station')
  if (issues.length) return issues
  let chain: MetroPoint[]
  try {
    chain = chainPoints(points, spans)
  } catch (e) {
    add('error', 'metroSpans', '-', (e as Error).message)
    return issues
  }
  // The control line must not double back, which would fold the curve.
  for (let i = 1; i + 1 < chain.length; i++) {
    const [a, b, c] = [chain[i - 1], chain[i], chain[i + 1]]
    if ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z) <= 0) add('error', 'metroPoints', b.id, 'the control line doubles back here', b.x, b.z)
  }
  const curve = centreCurve(chain)
  yield
  // Too tight a curve: the worst place of each stretch, at the control point beside it.
  let worst: { r: number; s: number } | null = null
  for (let s = CHORD; s <= curve.length - CHORD + 5; s += 5) {
    const r = s <= curve.length - CHORD ? radiusAt(curve, s) : Infinity
    if (r < MIN_RADIUS) {
      if (!worst || r < worst.r) worst = { r, s }
    } else if (worst) {
      const near = chain.reduce((best, p, i) => (Math.abs(curve.sAt[i] - worst!.s) < Math.abs(curve.sAt[best] - worst!.s) ? i : best), 0)
      const f = frameAt(curve, worst.s)
      add('warning', 'metroPoints', chain[near].id, `the curve has a radius of ${Math.round(worst.r)} m here, under ${MIN_RADIUS} m`, f.x, f.z)
      worst = null
    }
  }
  // Too steep: the steepest place of each stretch, at the control point beside it.
  if (curve.h) {
    let steep: { g: number; s: number } | null = null
    for (let s = CHORD; s <= curve.length - CHORD + 5; s += 5) {
      const g = s <= curve.length - CHORD ? Math.abs(heightAt(curve, s + CHORD) - heightAt(curve, s - CHORD)) / (2 * CHORD) : 0
      if (g > MAX_GRADE) {
        if (!steep || g > steep.g) steep = { g, s }
      } else if (steep) {
        const near = chain.reduce((best, p, i) => (Math.abs(curve.sAt[i] - steep!.s) < Math.abs(curve.sAt[best] - steep!.s) ? i : best), 0)
        const f = frameAt(curve, steep.s)
        add('warning', 'metroPoints', chain[near].id, `the line climbs ${(steep.g * 100).toFixed(1)}% here, over ${MAX_GRADE * 100}%`, f.x, f.z)
        steep = null
      }
    }
  }
  const at =stations.map((st) => ({ st, ...nearest(curve, st.x, st.z) })).sort((p, q) => p.s - q.s)
  for (const [i, { st, s, d }] of at.entries()) {
    yield
    if (d > 5) add('error', 'metroStations', st.id, `${d.toFixed(1)} m off the line`, st.x, st.z)
    else if (d > 0.5) add('warning', 'metroStations', st.id, `${d.toFixed(1)} m off the line`, st.x, st.z)
    const next = at[i + 1]
    if (next && next.s - s < (st.length + next.st.length) / 2) add('error', 'metroStations', st.id, `overlaps ${next.st.id}`, st.x, st.z)
    const warn = (msg: string) => add('warning', 'metroStations', st.id, msg, st.x, st.z)
    if ([-0.5, -0.25, 0, 0.25, 0.5].some((k) => Math.abs(heightAt(curve, s + k * st.length) - RAIL_HEIGHT) > 0.2))
      warn(`the line is not ${RAIL_HEIGHT} m high here: stations are built at that height only`)
    if (s - st.length / 2 < -0.5 || s + st.length / 2 > curve.length + 0.5) warn('reaches past the end of the line')
    const island = st.kind === 'island' && !st.model
    const platform = 2 * dimsFor(island ? 'island' : 'side', st.length, st.model).platformHalf
    if (platform < TRAIN) warn(`its platforms are ${Math.round(platform)} m, shorter than the ${TRAIN} m train`)
    if (st.kind === 'island' && st.model) warn('an island with a model of its own is built as the model is')
    if (island) {
      warn('island: built in the World Map; the game gets side platforms until phase 6')
      for (const [name, dir, other] of [['north', -1, at[i - 1]], ['south', 1, next]] as const) {
        const v = st.split?.[name]
        if (!v) {
          if (other) warn(`its ${name} side has no approach: it takes the usual one`)
          continue
        }
        for (const [value, limits, what] of [[v.length, METRO_LIMITS.approach, 'approach'], [v.apart, METRO_LIMITS.apart, 'distance apart']] as const)
          if (!within(value, limits)) warn(`the ${name} ${what} of ${value} m is outside ${limits.join('-')} m`)
        if (other && st.length / 2 + v.apart + v.length > dir * (other.s - s) - other.st.length / 2) warn(`the ${name} approach runs into ${other.st.en}`)
      }
    }
    // Entrances are built as they are written: nothing moves them or takes them away, so say what is wrong.
    const dims = dimsFor(island ? 'island' : 'side', st.length, st.model)
    const taken: { id: string; x0: number; x1: number; z0: number; z1: number }[] = []
    let near: Outline[] | undefined
    for (const e of st.entrances ?? []) {
      if (!EXIT_LETTERS.includes(e.id)) warn(`entrance ${e.id}: exits are lettered ${EXIT_LETTERS[0]} to ${EXIT_LETTERS.at(-1)}`)
      if (Math.abs(e.along) > st.length / 2 - 2.5) warn(`entrance ${e.id}: its footbridge misses the station`)
      const rects = footprint(kitEntrances([e])[0], dims)
      if (rects.some((r) => r.part === 'way' && Math.min(Math.abs(r.x0), Math.abs(r.x1)) < dims.half)) warn(`entrance ${e.id} stands in the station box`)
      const other = taken.find((t) => rects.some((r) => r.x0 < t.x1 - 0.2 && r.x1 > t.x0 + 0.2 && r.z0 < t.z1 - 0.2 && r.z1 > t.z0 + 0.2))
      if (other) warn(`entrances ${other.id} and ${e.id} run into each other`)
      taken.push(...rects.map((r) => ({ id: e.id, ...r })))
      if (standsIn(curve, s, rects, (near ??= outlinesNear(curve, s, buildings)))) warn(`entrance ${e.id} stands in a building`)
    }
  }
  const index = new Map(chain.map((p, i) => [p.id, i]))
  const starts = new Map(spans.map((v) => [v.id, curve.sAt[index.get(v.a)!]]))
  for (const p of pillars) {
    const arc = starts.get(p.span)! + p.along
    const inside = at.find((e) => Math.abs(e.s - arc) < e.st.length / 2 - 1)
    if (!inside) continue
    const f = frameAt(curve, arc)
    add('warning', 'metroPillars', p.id, `stands inside ${inside.st.en} station: not built`, f.x, f.z)
  }
  return issues
}
