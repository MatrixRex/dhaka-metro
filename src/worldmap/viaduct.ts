// Viaduct sections: the stretches of the viaduct with a chosen kind of support (mapdata/viaduct-sections.json).
// Pure: ranges, lookups, seeding from the planner and the edits of the 2D editor. Only .ts imports.
import { line6 } from '../route.ts'
import { dimsFor } from '../stationgen/types.ts'
import { centreS } from '../stationsite.ts'
import { VIADUCT, nearTrack } from './layout.ts'
import type { ViaductSection, ViaductType } from './types.ts'

/** The shortest section: a pier, a portal or a heavy pier needs this much of its own. */
export const MIN_SECTION = 10
/** Bridge sections run 40-120 m. */
export const BRIDGE_RANGE = [40, 120] as const
/** Slack for 0.1 m rounding of boundaries and of the run ends. */
export const EDGE = 0.06
/** The viaduct runs this far before the first station. */
export const RUN_IN = 420
/** ... and this far after the last one. */
export const RUN_OUT = 270

const round1 = (v: number) => Math.round(v * 10) / 10

/** The ranges between stations (and the run-in and run-out), in chainage: the 17 station-free stretches. */
export function runSpans(): [number, number][] {
  const half = dimsFor('side').length / 2
  const st = line6.stations
  const out: [number, number][] = []
  let from = -RUN_IN
  for (const { at } of st) {
    out.push([from, centreS(at) - half])
    from = centreS(at) + half
  }
  out.push([from, from + RUN_OUT])
  return out
}

/** The chainage ranges the stations cover (what no section may touch). */
export function stationRanges(): [number, number][] {
  const half = dimsFor('side').length / 2
  return line6.stations.map(({ at }): [number, number] => [centreS(at) - half, centreS(at) + half])
}

/** The run (index and range) that holds chainage s, or -1. */
export function runOf(s: number, runs = runSpans()): number {
  return runs.findIndex(([a, b]) => s >= a - EDGE && s <= b + EDGE)
}

/**
 * The section at chainage s. Sections are half-open [start, end); the end of a section with no
 * neighbour (the last of a run, or before a gap) counts as in it, within the rounding slack.
 */
export function sectionAt<T extends { start: number; end: number }>(list: readonly T[], s: number): T | undefined {
  for (const f of list) if (s >= f.start && s < f.end) return f
  for (const f of list) if (s >= f.end && s - f.end <= EDGE) return f
  for (const f of list) if (s < f.start && f.start - s <= EDGE) return f
  return undefined
}

/** Chainage of the nearest point of the track. */
export function chainageAt(x: number, z: number): number {
  return nearTrack(x, z).s
}

/**
 * The outline of a section on the ground: a strip `half` metres either side of the viaduct centre
 * (2.15 m right of the track), sampled every 10 m, as flat x, z pairs.
 */
export function sectionRing(start: number, end: number, half = 5): number[] {
  const at: number[] = []
  for (let s = start; s < end - 1e-6; s += 10) at.push(s)
  at.push(end)
  const side = (u: number) =>
    at.map((s) => {
      const f = line6.frame(s)
      return [f.x - f.dirZ * u, f.z + f.dirX * u]
    })
  const right = side(VIADUCT + half),
    left = side(VIADUCT - half).reverse()
  return [...right, ...left].flat().map((v) => round1(v))
}

/** What the seed needs of a planned segment: its run, its supports with the plan type, its pieces. */
export type SeedSegment = {
  start: number
  end: number
  pieces?: { spec: { type: string } }[]
  plans: { s: number; plan: { type: string } }[]
}

/**
 * Sections that reproduce a plan: consecutive supports of one kind are one section, boundaries lie
 * midway between the last support of one and the first of the next (to 0.1 m), and each run is
 * covered from its start to its end. Throws on a bridge piece (not built yet).
 */
export function seedSections(segments: readonly SeedSegment[]): ViaductSection[] {
  const out: ViaductSection[] = []
  for (const seg of segments) {
    if (seg.pieces?.some((p) => p.spec.type === 'bridge')) throw new Error('seedSections: a bridge piece cannot be seeded')
    const sup = [...seg.plans].sort((a, b) => a.s - b.s)
    const groups: { type: ViaductType; first: number; last: number }[] = []
    for (const { s, plan } of sup) {
      if (plan.type !== 'pier' && plan.type !== 'portal' && plan.type !== 'heavy') throw new Error('seedSections: unknown support type ' + plan.type)
      const g = groups[groups.length - 1]
      if (g && g.type === plan.type) g.last = s
      else groups.push({ type: plan.type, first: s, last: s })
    }
    if (!groups.length) groups.push({ type: 'pier', first: seg.start, last: seg.end })
    groups.forEach((g, k) => {
      const start = k === 0 ? round1(seg.start) : round1((groups[k - 1].last + g.first) / 2)
      const end = k === groups.length - 1 ? round1(seg.end) : round1((g.last + groups[k + 1].first) / 2)
      out.push({ id: '', type: g.type, start, end })
    })
  }
  return out.map((f, i) => ({ ...f, id: 'v' + (i + 1) }))
}

export type SectionEdit = { layer: 'viaductSections'; id: string; after: ViaductSection | null }
/** The edits of one action and the id counter after it (new sections take v<nextId>, v<nextId + 1>, ...). */
export type EditResult = { edits: SectionEdit[]; nextId: number }

const none = (nextId: number): EditResult => ({ edits: [], nextId })
const set = (f: ViaductSection): SectionEdit => ({ layer: 'viaductSections', id: f.id, after: f })

/** Splits a section at chainage `at` into two of the same type; refuses when a part would be under MIN_SECTION. */
export function splitSection(list: readonly ViaductSection[], id: string, at: number, nextId: number): EditResult {
  const f = list.find((x) => x.id === id)
  const cut = round1(at)
  if (!f || cut - f.start < MIN_SECTION - 1e-9 || f.end - cut < MIN_SECTION - 1e-9) return none(nextId)
  const tail: ViaductSection = { id: 'v' + nextId, type: f.type, start: cut, end: f.end }
  return { edits: [set({ ...f, end: cut }), set(tail)], nextId: nextId + 1 }
}

/**
 * Moves the start or end of a section to chainage `to`. A neighbour that touches there moves with
 * it; neither part may get under MIN_SECTION (the move is clamped to that, or refused).
 */
export function moveBoundary(list: readonly ViaductSection[], id: string, edge: 'start' | 'end', to: number): SectionEdit[] {
  const f = list.find((x) => x.id === id)
  if (!f) return []
  const here = edge === 'start' ? f.start : f.end
  const other = list.find((g) => g !== f && Math.abs((edge === 'start' ? g.end : g.start) - here) <= EDGE)
  let lo = -Infinity,
    hi = Infinity
  const mine = edge === 'start' ? [-Infinity, f.end - MIN_SECTION] : [f.start + MIN_SECTION, Infinity]
  lo = Math.max(lo, mine[0])
  hi = Math.min(hi, mine[1])
  if (other) {
    const theirs = edge === 'start' ? [other.start + MIN_SECTION, Infinity] : [-Infinity, other.end - MIN_SECTION]
    lo = Math.max(lo, theirs[0])
    hi = Math.min(hi, theirs[1])
  }
  // Stay inside the run, and out of the neighbours that do not touch.
  const runs = runSpans()
  const run = runs[runOf((f.start + f.end) / 2, runs)]
  if (run) {
    lo = Math.max(lo, run[0])
    hi = Math.min(hi, run[1])
  }
  for (const g of list) {
    if (g === f || g === other) continue
    if (edge === 'start' && g.end <= f.start + EDGE) lo = Math.max(lo, g.end)
    if (edge === 'end' && g.start >= f.end - EDGE) hi = Math.min(hi, g.start)
  }
  if (lo > hi) return []
  const target = round1(Math.min(hi, Math.max(lo, to)))
  if (Math.abs(target - here) < 1e-9) return []
  const edits = [set(edge === 'start' ? { ...f, start: target } : { ...f, end: target })]
  if (other) edits.push(set(edge === 'start' ? { ...other, end: target } : { ...other, start: target }))
  return edits
}

/**
 * Paints [start, end] with a type: the sections it covers are deleted, the ones it overlaps are
 * trimmed or split around it, and a leftover under MIN_SECTION is absorbed into the painted part.
 * The painted range stays inside one run and must be at least MIN_SECTION long.
 */
export function paintSection(list: readonly ViaductSection[], type: ViaductType, start: number, end: number, nextId: number): EditResult {
  const runs = runSpans()
  const k = runOf((start + end) / 2, runs)
  if (k < 0) return none(nextId)
  let a = round1(Math.max(Math.min(start, end), runs[k][0])),
    b = round1(Math.min(Math.max(start, end), runs[k][1]))
  if (b - a < MIN_SECTION - 1e-9) return none(nextId)
  // Absorb leftovers that would be too short, until nothing changes.
  for (let again = true; again; ) {
    again = false
    for (const f of list) {
      if (f.end <= a || f.start >= b) continue
      if (f.start < a && a - f.start < MIN_SECTION - 1e-9) {
        a = f.start
        again = true
      }
      if (f.end > b && f.end - b < MIN_SECTION - 1e-9) {
        b = f.end
        again = true
      }
    }
  }
  const edits: SectionEdit[] = []
  let next = nextId
  for (const f of list) {
    if (f.end <= a + 1e-9 || f.start >= b - 1e-9) continue
    const left = f.start < a - 1e-9,
      right = f.end > b + 1e-9
    if (left && right) {
      edits.push(set({ ...f, end: a }))
      edits.push(set({ id: 'v' + next++, type: f.type, start: b, end: f.end }))
    } else if (left) edits.push(set({ ...f, end: a }))
    else if (right) edits.push(set({ ...f, start: b }))
    else edits.push({ layer: 'viaductSections', id: f.id, after: null })
  }
  edits.push(set({ id: 'v' + next++, type, start: a, end: b }))
  return { edits, nextId: next }
}
