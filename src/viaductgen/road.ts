// Fitting the supports to the road under the line. The road system owns the road; the kit only
// gets its cross-section (types.ts RoadSection: width, offset, median) at each chainage and keeps
// every leg, shaft and stair out of the carriageway. Pure data, no geometry: piers.ts draws the
// plans made here, and tools/viaduct-preview/roadcheck.mjs sweeps them over many roads.
//
//   single pier  where a shaft fits outside the carriageway (on the median, beside a narrow road)
//                within REACH of the middle of its bearings; the head reaches over to them
//   portal frame otherwise: outer legs just outside the carriageway (asymmetric when the road is
//                off-centre), a middle leg on the median when there is room, more legs where a
//                clear span passes MAX_SPAN and the road leaves room, crossbeam depth from the span
//   heavy pier   a broad block where the median holds it, else a heavier portal
import { INNER_COLUMNS } from '../stationgen/types.ts'
import type { RoadInput, RoadSection, Support, SupportChoice } from './types'

export const ROAD_RULES = {
  /** kept between any support face and the carriageway edge (kerb) */
  clearance: 0.5,
  /** vertical clearance kept under a crossbeam */
  headroom: 5.0,
  /** clear span between portal legs past which another leg goes in, where the road leaves room */
  maxSpan: 28,
  /** furthest a single pier's shaft may stand from the middle of its bearings */
  reach: 3.0,
  /** crossbeam depth per metre of clear span (span / 8.5: the 2.3 m beam of the 19.5 m frames) */
  depthPerSpan: 1 / 8.5,
}

export type Interval = [number, number]

export function roadAt(road: RoadInput | undefined, s: number): RoadSection | null {
  if (!road) return null
  const r = typeof road === 'function' ? road(s) : road
  return r && r.width > 0 ? r : null
}

/** Carriageways (kerb to kerb, the median left out), left to right. */
export function carriageways(r: RoadSection | null): Interval[] {
  if (!r || !(r.width > 0)) return []
  const c = r.offset ?? 0,
    h = r.width / 2
  const m = Math.max(0, Math.min(r.median ?? 0, r.width))
  if (m <= 1e-6) return [[c - h, c + h]]
  const mc = Math.min(c + h - m / 2, Math.max(c - h + m / 2, c + (r.medianOffset ?? 0)))
  return ([[c - h, mc - m / 2], [mc + m / 2, c + h]] as Interval[]).filter(([a, b]) => b - a > 1e-6)
}

/** The median as an interval, if there is one. */
export function medianOf(r: RoadSection | null): Interval | null {
  const cw = carriageways(r)
  return cw.length === 2 ? [cw[0][1], cw[1][0]] : null
}

/** Ground a support keeps off: the carriageways widened by the clearance, merged. */
export function blockedGround(r: RoadSection | null, clearance = ROAD_RULES.clearance): Interval[] {
  const out: Interval[] = []
  for (const [a, b] of carriageways(r)) {
    const lo = a - clearance,
      hi = b + clearance
    const last = out[out.length - 1]
    if (last && lo <= last[1]) last[1] = Math.max(last[1], hi)
    else out.push([lo, hi])
  }
  return out
}

/** Does the footprint [x0, x1] stay off the blocked ground? */
export function isClear(blocked: Interval[], x0: number, x1: number, eps = 1e-6) {
  return blocked.every(([a, b]) => x1 <= a + eps || x0 >= b - eps)
}

/** Centres at which a footprint reaching hl to the left and hr to the right stays clear. */
function centres(blocked: Interval[], hl: number, hr: number): Interval[] {
  const out: Interval[] = []
  let lo = -Infinity
  for (const [a, b] of blocked) {
    const hi = a - hr
    if (hi > lo) out.push([lo, hi])
    lo = Math.max(lo, b + hl)
  }
  out.push([lo, Infinity])
  return out
}

/** The allowed centre nearest x, within [lo, hi]. */
function nearest(free: Interval[], x: number, lo = -Infinity, hi = Infinity): number | null {
  let best: number | null = null
  for (const [a0, b0] of free) {
    const a = Math.max(a0, lo),
      b = Math.min(b0, hi)
    if (a > b) continue
    const q = Math.min(b, Math.max(a, x))
    if (best === null || Math.abs(q - x) < Math.abs(best - x)) best = q
  }
  return best
}

export interface PierPlan {
  type: 'pier'
  /** shaft centre and half width (flutes included) */
  x: number
  half: number
  /** head extent across the line */
  head: Interval
  /** an L pillar: one column beside the deck, its head an arm under the girder */
  l?: boolean
}
export interface HeavyPlan {
  type: 'heavy'
  /** block extent across the line */
  x0: number
  x1: number
}
export interface PortalPlan {
  type: 'portal'
  /** leg centres, left to right */
  legs: number[]
  /** leg half width */
  a: number
  /** crossbeam depth and haunch radius */
  depth: number
  haunch: number
  /** a frame standing in for a heavy pier */
  heavy: boolean
  /** clear spans between leg faces */
  spans: number[]
}
export type SupportPlan = (PierPlan | HeavyPlan | PortalPlan) & {
  /** what stands on the ground, across the line (for checks) */
  footprints: Interval[]
  /** extent of the top that carries the bearings */
  top: Interval
  warnings: string[]
}

/** Shaft and head sizes of the single piers (piers.ts draws them from these). */
export const PIER = {
  street: { shaft: 1.3, flute: 0.05, head: 2.75 },
  plain: { shaft: 1.35, flute: 0, head: 2.3 },
  heavyHalf: 2.3,
  portalLeg: 0.95,
  heavyLeg: 1.3,
  /** an L pillar's column from the line centre, where none is given (Bijoy Sarani photo) */
  columnOut: 3.5,
  /** the drain pipe beside a portal's right leg */
  pipe: 0.28,
}

/**
 * Plans one support over the road. `top` is the support top and `ground` the street level (both
 * in rail-relative metres); `choice` the piece's override.
 */
export function planSupport(sup: Support, road: RoadSection | null, ground: number, top: number, choice: SupportChoice = 'auto'): SupportPlan {
  const us = sup.bearings.map((b) => b.u)
  const bL = Math.min(...us),
    bR = Math.max(...us)
  const hc = (bL + bR) / 2
  const blocked = blockedGround(road)
  const warnings: string[] = []
  const where = `support at s ${sup.s.toFixed(1)}`

  const onRoad = (x0: number, x1: number, what: string) => {
    if (!isClear(carriageways(road), x0, x1)) warnings.push(`${where}: ${what} stands on the carriageway`)
  }
  if (choice === 'L') {
    const st = PIER[sup.pier]
    const half = st.shaft + st.flute
    const x = (sup.column?.side ?? 1) * (sup.column?.out ?? PIER.columnOut)
    const head: Interval = [Math.min(bL - 0.75, x - half), Math.max(bR + 0.75, x + half)]
    onRoad(x - half, x + half, 'L pillar column')
    return { type: 'pier', l: true, x, half, head, footprints: [[x - half, x + half]], top: head, warnings }
  }
  if (sup.exact && sup.kind === 'common' && choice !== 'portal') {
    const st = PIER[sup.pier]
    const half = st.shaft + st.flute
    const hh = Math.max(st.head, (bR - bL) / 2 + 0.75)
    const x = sup.x ?? hc
    const head: Interval = [Math.min(hc - hh, x - st.shaft - 0.4), Math.max(hc + hh, x + st.shaft + 0.4)]
    onRoad(x - half, x + half, 'pier')
    return { type: 'pier', x, half, head, footprints: [[x - half, x + half]], top: head, warnings }
  }
  // a heavy pillar with its legs given is a frame, below
  if (sup.exact && sup.kind === 'heavy' && choice !== 'portal' && sup.legsAt?.left === undefined) {
    const w = sup.width ?? Math.max(2 * PIER.heavyHalf, bR - bL + 1.2)
    const x = sup.x ?? hc
    const x0 = x - w / 2,
      x1 = x + w / 2
    onRoad(x0, x1, 'heavy pier')
    return { type: 'heavy', x0, x1, footprints: [[x0, x1]], top: [x0, x1], warnings }
  }
  if (sup.kind === 'common' && choice !== 'portal') {
    const st = PIER[sup.pier]
    const half = st.shaft + st.flute
    const x = nearest(centres(blocked, half, half), hc, hc - ROAD_RULES.reach, hc + ROAD_RULES.reach)
    if (x !== null) {
      const hh = Math.max(st.head, (bR - bL) / 2 + 0.75)
      const head: Interval = [Math.min(hc - hh, x - st.shaft - 0.4), Math.max(hc + hh, x + st.shaft + 0.4)]
      return { type: 'pier', x, half, head, footprints: [[x - half, x + half]], top: head, warnings }
    }
    if (choice === 'pier') warnings.push(`${where}: no room for a single pier outside the carriageway, portal frame instead`)
  }
  if (sup.kind === 'heavy' && choice !== 'portal' && !sup.exact) {
    // a broad block under the whole girder: needs free ground round the bearings
    const need0 = bL - 0.6,
      need1 = bR + 0.6
    const w = Math.max(2 * PIER.heavyHalf, need1 - need0)
    for (const [g0, g1] of centres(blocked, 0, 0)) {
      if (g0 > need0 + 1e-9 || g1 < need1 - 1e-9 || g1 - g0 < w - 1e-9) continue
      let x0 = Math.max(g0, Math.min(need0, hc - w / 2))
      if (x0 + w > g1) x0 = g1 - w
      return { type: 'heavy', x0, x1: x0 + w, footprints: [[x0, x0 + w]], top: [x0, x0 + w], warnings }
    }
    if (choice === 'pier' || choice === 'heavy') warnings.push(`${where}: no room for the heavy pier outside the carriageway, heavy portal instead`)
  }

  // ---- portal frame
  const heavy = sup.kind === 'heavy'
  const a = heavy ? PIER.heavyLeg : PIER.portalLeg
  const margin = sup.kind === 'portal' ? 2.9 : 1.6 + a
  const pipe = PIER.pipe
  const gapMin = 1.5
  // a leg placed by hand goes where it is put, as long as the beam still carries the bearings
  const { left, right, mid: given } = sup.legsAt ?? {}
  // an exact frame with both legs given stands just these
  const fixed = sup.exact && left !== undefined && right !== undefined
  const setL = left === undefined ? null : Math.min(-left, bL - 0.5 + a)
  const setR = right === undefined ? null : Math.max(right, bR + 0.5 - a)
  // the other leg stays where the automatic frame has it, unless the two would meet
  const autoL = nearest(centres(blocked, a, a), bL - margin, -Infinity, bL - 0.5 + a)!
  const autoR = nearest(centres(blocked, a, a + pipe), bR + margin, Math.max(bR + 0.5 - a, autoL + 2 * a + gapMin), Infinity)!
  const xL = setL ?? (setR === null ? autoL : Math.min(autoL, setR - 2 * a - gapMin))
  const xR = setR ?? (setL === null ? autoR : Math.max(autoR, setL + 2 * a + gapMin))
  const ways = carriageways(road)
  if (setL !== null && !isClear(ways, xL - a, xL + a)) warnings.push(`${where}: left leg stands on the carriageway`)
  if (setR !== null && !isClear(ways, xR - a, xR + a + pipe)) warnings.push(`${where}: right leg stands on the carriageway`)
  const legs = [xL, xR]
  const mid = centres(blocked, a, a)
  const insert = (i: number, target: number) => {
    const x = nearest(mid, target, legs[i] + 2 * a + gapMin, legs[i + 1] - 2 * a - gapMin)
    if (x === null) return false
    legs.splice(i + 1, 0, x)
    return true
  }
  if (fixed) legs.splice(1, 0, ...(given ?? []))
  else if (sup.legs === 3) insert(0, hc)
  // split clear spans that are too long, where the road leaves room for a leg
  const spans = () => legs.slice(1).map((x, i) => x - a - (legs[i] + a))
  for (let guard = 0; guard < 16 && !fixed; guard++) {
    const sp = spans()
    let done = true
    for (let i = 0; i < sp.length; i++) {
      if (sp[i] <= ROAD_RULES.maxSpan) continue
      if (insert(i, (legs[i] + legs[i + 1]) / 2)) {
        done = false
        break
      }
    }
    if (done) break
  }
  const sp = spans()
  const longest = Math.max(...sp)
  if (longest > ROAD_RULES.maxSpan) warnings.push(`${where}: clear span ${longest.toFixed(1)} m with no room for another leg`)
  const base = heavy ? 2.8 : 2.3
  const need = Math.max(base, longest * ROAD_RULES.depthPerSpan)
  const room = top - (ground + ROAD_RULES.headroom)
  let depth = Math.min(need, room)
  if (need > room + 1e-6) warnings.push(`${where}: crossbeam needs ${need.toFixed(2)} m, headroom leaves ${room.toFixed(2)} m`)
  if (depth < 1.2) depth = 1.2
  const haunch = Math.max(0.3, Math.min(2.4, 0.8 * depth, Math.min(...sp) / 2 - 0.05, top - depth - ground - 1.5))
  const footprints: Interval[] = legs.map((x, i) => [x - a, x + a + (i === legs.length - 1 ? pipe : 0)])
  return { type: 'portal', legs, a, depth, haunch, heavy, spans: sp, footprints, top: [legs[0] - a, legs[legs.length - 1] + a], warnings }
}

/**
 * Where a stationgen station's ground-level supports and street stairs go over the road:
 * inner column rows (default x' = INNER_COLUMNS) moved up to 1.5 m to clear the carriageway or dropped,
 * one put on the median if none is left; street stairs (default 19.6 out) moved out past the kerbs. The outer piers are
 * part of the station's facade and cannot move: a road wider than the station gets a warning.
 */
export function stationFit(road: RoadSection | null, half: number, s = 0) {
  const blocked = blockedGround(road)
  const warnings: string[] = []
  const colHalf = 0.625 + 0.08
  // each row moves up to 1.5 m off the carriageway, or goes
  const cfree = centres(blocked, colHalf, colHalf)
  let columns = INNER_COLUMNS.map((x) => nearest(cfree, x, x - 1.5, x + 1.5)).filter((x): x is number => x !== null)
  if (columns.length === 2 && columns[1] - columns[0] < 2 * colHalf + 2) columns = [(columns[0] + columns[1]) / 2].filter((x) => isClear(blocked, x - colHalf, x + colHalf))
  if (!columns.length) {
    const x = nearest(centres(blocked, colHalf, colHalf), 0, -half + 2, half - 2)
    if (x !== null) columns = [x]
  }
  const outer = half - 0.2,
    oh = 0.6 + 0.08
  for (const x of [-outer, outer]) if (!isClear(blocked, x - oh, x + oh)) warnings.push(`station at s ${s.toFixed(0)}: its outer piers at x ${x.toFixed(1)} stand in the carriageway (the station kit's box cannot widen)`)
  const STAIR = 19.6,
    sh = 1.9
  const free = centres(blocked, sh, sh)
  const right = nearest(free, STAIR, STAIR, Infinity)!
  const left = -nearest(free, -STAIR, -Infinity, -STAIR)!
  return { columns, entranceX: { left, right }, columnHalf: colHalf, stairHalf: sh, outer, outerHalf: oh, warnings }
}
