// Checks of the metro layers (mapdata/metro-*.json). Pure.
import { dimsFor } from '../stationgen/types.ts'
import { ENTRANCE_TYPES, METRO_LIMITS, METRO_PIERS, PILLAR_TYPES } from '../worldmap/types.ts'
import type { MetroPillar, MetroPoint, MetroSpan, MetroStation } from '../worldmap/types.ts'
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

/** The six-car train, metres (src/sim.ts). */
const TRAIN = 120
export type MetroIssue = { level: 'error' | 'warning'; layer: 'metroPoints' | 'metroSpans' | 'metroStations' | 'metroPillars'; id: string; msg: string; x: number; z: number }

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const within = (v: unknown, [lo, hi]: readonly [number, number]) => finite(v) && v >= lo && v <= hi

export function checkMetro(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[], pillars: readonly MetroPillar[] = []): MetroIssue[] {
  const issues: MetroIssue[] = []
  const add = (level: MetroIssue['level'], layer: MetroIssue['layer'], id: string, msg: string, x = NaN, z = NaN) => issues.push({ level, layer, id, msg, x, z })
  for (const p of points) if (!finite(p.x) || !finite(p.z)) add('error', 'metroPoints', p.id, 'x or z is not a finite number')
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
    if (st.roof !== 'vault' && st.roof !== 'shells') bad(`unknown roof ${JSON.stringify(st.roof)}`)
    if (st.edge !== 'red' && st.edge !== 'green') bad(`unknown roof edge ${JSON.stringify(st.edge)}`)
    if (!Number.isInteger(st.lifts) || st.lifts < 0) bad(`lifts ${st.lifts} is not a whole number`)
    for (const p of [...(st.north ?? []), ...(st.south ?? [])]) {
      if (p.type === 'split' ? !(finite(p.length) && p.length > 0) : p.type !== 'crossover' || p.kind !== 'scissors' || !(finite(p.gap) && p.gap >= 0) || !(Number.isInteger(p.spans) && p.spans > 0))
        bad('an approach piece is not a split {length} or a crossover {kind, gap, spans}')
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
  const at =stations.map((st) => ({ st, ...nearest(curve, st.x, st.z) })).sort((p, q) => p.s - q.s)
  at.forEach(({ st, s, d }, i) => {
    if (d > 5) add('error', 'metroStations', st.id, `${d.toFixed(1)} m off the line`, st.x, st.z)
    else if (d > 0.5) add('warning', 'metroStations', st.id, `${d.toFixed(1)} m off the line`, st.x, st.z)
    const next = at[i + 1]
    if (next && next.s - s < (st.length + next.st.length) / 2) add('error', 'metroStations', st.id, `overlaps ${next.st.id}`, st.x, st.z)
    const warn = (msg: string) => add('warning', 'metroStations', st.id, msg, st.x, st.z)
    if (s - st.length / 2 < -0.5 || s + st.length / 2 > curve.length + 0.5) warn('reaches past the end of the line')
    const platform = 2 * dimsFor('side', st.length).platformHalf
    if (platform < TRAIN) warn(`its platforms are ${Math.round(platform)} m, shorter than the ${TRAIN} m train`)
    if (st.kind === 'island') warn('island platforms are not built yet: it gets side platforms')
  })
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
