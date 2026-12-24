// Moving a footbridge along its road and dragging the ends of its span, on the map and in the 3D view.
// Pure and tested; every function hands back a new footbridge.
import type { Place } from './roadedit.ts'
import { junctionLandings } from './spatial.ts'
import { JUNCTION_LIMITS } from './types.ts'
import type { JunctionFootbridge, StraightFootbridge } from './types.ts'

/** What the road under a footbridge gives it, square across: see StraightFootbridge. */
export type RoadFit = Pick<StraightFootbridge, 'x' | 'z' | 'dir' | 'left' | 'right' | 'median' | 'footLeft' | 'footRight' | 'road'>

/** The road nearest within this many metres takes a footbridge that is being moved. */
export const SLIDE_REACH = 15
/** Nearer to square than this an end that is dragged makes the footbridge square, degrees. */
export const SQUARE = 4
/** No footbridge is turned further from square than this. */
const MOST_SKEW = Math.PI / 4
/** The same limits as the checks (validate.ts). */
const SIDE = [2, 20] as const,
  MEDIAN = [0, 10] as const,
  FOOT = [0.5, 8] as const

const r1 = (v: number) => Math.round(v * 10) / 10
const r3 = (v: number) => Math.round(v * 1000) / 1000
const within = (v: number, [lo, hi]: readonly [number, number]) => r1(Math.min(hi, Math.max(lo, v)))
/** An angle as -π to π. */
export const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/** The same fit with its left on the side a footbridge that runs along `dir` has it: roads change direction from piece to piece. */
export function facing(fit: RoadFit, dir: number): RoadFit {
  if (Math.cos(fit.dir - dir) >= 0) return fit
  return { ...fit, dir: r3(wrap(fit.dir + Math.PI)), left: fit.right, right: fit.left, footLeft: fit.footRight, footRight: fit.footLeft }
}

/** The road's widths as a span turned `skew` from square crosses them. */
function across(fit: RoadFit, skew: number) {
  const k = 1 / Math.cos(Math.min(MOST_SKEW, Math.abs(skew)))
  return { left: within(fit.left * k, SIDE), right: within(fit.right * k, SIDE), median: within(fit.median * k, MEDIAN) }
}

/**
 * The footbridge `orig` moved to `to`. On a road it stands on the middle of it with the road's widths;
 * how far it is turned from square and how far out its landings stand is kept. `last` is how it was shown
 * just before, which tells its sides apart; `was` is the road where it stood. Without a road it only moves.
 */
export function slideBridge(orig: StraightFootbridge, last: StraightFootbridge, to: Place, fit: RoadFit | null, was: RoadFit | null): StraightFootbridge {
  if (!fit) return { ...last, x: r1(to.x), z: r1(to.z) }
  const now = facing(fit, last.dir)
  // Where it did not stand on a road there is nothing to keep.
  const then = was && Math.hypot(was.x - orig.x, was.z - orig.z) <= 3 ? facing(was, orig.dir) : null
  const skew = then ? wrap(orig.dir - then.dir) : 0
  return {
    ...orig,
    x: now.x,
    z: now.z,
    dir: r3(wrap(now.dir + skew)),
    ...across(now, skew),
    footLeft: within(now.footLeft + (then ? orig.footLeft - then.footLeft : 0), FOOT),
    footRight: within(now.footRight + (then ? orig.footRight - then.footRight : 0), FOOT),
    ...(now.road === undefined ? {} : { road: now.road }),
  }
}

/**
 * The end of the span on the left (-1) or right (1) dragged to `to`: the footbridge turns about its middle
 * and that landing moves out or in. It is held square to the road when nearly so, unless `free`.
 */
export function dragBridgeEnd(orig: StraightFootbridge, side: -1 | 1, to: Place, fit: RoadFit | null, free: boolean): StraightFootbridge {
  const dx = (to.x - orig.x) * side,
    dz = (to.z - orig.z) * side
  if (Math.hypot(dx, dz) < 1) return orig
  let dir = Math.atan2(dz, dx)
  const road = fit && facing(fit, orig.dir)
  if (road) {
    const skew = Math.min(MOST_SKEW, Math.max(-MOST_SKEW, wrap(dir - road.dir)))
    dir = !free && Math.abs(skew) < (SQUARE * Math.PI) / 180 ? road.dir : road.dir + skew
  }
  dir = r3(wrap(dir))
  // Turned, it crosses more of the road; not turned, widths set by hand stay.
  const turned = Math.abs(wrap(dir - orig.dir)) > 0.005
  const sides = road && turned ? across(road, wrap(dir - road.dir)) : { left: orig.left, right: orig.right, median: orig.median }
  const reach = dx * Math.cos(dir) + dz * Math.sin(dir) - sides.median / 2 - (side < 0 ? sides.left : sides.right)
  return { ...orig, dir, ...sides, [side < 0 ? 'footLeft' : 'footRight']: within(reach, FOOT) }
}

/** Degrees from square to the road, for the label; null away from any road. */
export const skewOf = (f: StraightFootbridge, fit: RoadFit | null): number | null => (fit ? Math.round((Math.abs(wrap(f.dir - facing(fit, f.dir).dir)) * 180) / Math.PI) : null)

// --- Over a crossing ---

/** A road by a landing: its heading, the way from it out to the landing, and how much further out the middle of its footpath is. */
export type Way = { heading: number; side: Place; mid: number }
/** A landing within this many metres of the middle of a footpath is put on it, and stairs within this many degrees of its direction along it. */
const ON_PATH = 1.2,
  ALONG = 8
/** Stairs keep this far from the deck and from each other, or the landing grows to make room (radians). */
const APART = Math.PI / 4
/** Where the point to turn stairs by is, metres from the landing. */
export const STAIR_POINT = 7

/** The angle and length of an arm whose landing is at this place. */
export function armTo(f: Pick<JunctionFootbridge, 'x' | 'z' | 'dir'>, to: Place): { angle: number; length: number } {
  const [lo, hi] = JUNCTION_LIMITS.length
  return { angle: r3(wrap(Math.atan2(to.z - f.z, to.x - f.x) - f.dir)), length: r1(Math.min(hi, Math.max(lo, Math.hypot(to.x - f.x, to.z - f.z)))) }
}

/** The middle moved to `to`; the landings stay where they are. */
export function moveMiddle(f: JunctionFootbridge, to: Place): JunctionFootbridge {
  const next = { ...f, x: r1(to.x), z: r1(to.z) }
  return { ...next, arms: junctionLandings(f).map((l, i) => ({ ...f.arms[i], ...armTo(next, l) })) }
}

/** The direction of one of the roads, either way along it, that is nearest to a heading; null when none is within `most`. */
function runs(ways: readonly Way[], heading: number, most: number): number | null {
  let best: number | null = null
  for (const w of ways)
    for (const h of [w.heading, w.heading + Math.PI]) {
      const off = Math.abs(wrap(h - heading))
      if (off <= most && (best === null || off < Math.abs(wrap(best - heading)))) best = h
    }
  return best
}

/**
 * The landing of an arm dragged to `to`: the arm turns and gets longer or shorter. Near the middle of a footpath
 * it is put on it, and its stairs go on along the road there as they ran along the one it left, unless `free`.
 * `was` and `ways` are the roads by the landing where it was, and by a place.
 */
export function dragLanding(f: JunctionFootbridge, arm: number, to: Place, was: readonly Way[], ways: (x: number, z: number) => Way[], free: boolean): JunctionFootbridge {
  let at = to,
    stairs = f.arms[arm].stairs
  if (!free) {
    const here = ways(to.x, to.z).sort((a, b) => Math.abs(a.mid) - Math.abs(b.mid))
    const on = here.filter((w) => Math.abs(w.mid) < ON_PATH)
    // On a corner that is the footpath of both roads.
    const other = on.find((w) => Math.abs(Math.sin(w.heading - on[0].heading)) > 0.5)
    for (const w of on.length ? [on[0], ...(other ? [other] : [])] : []) at = { x: at.x + w.side.x * w.mid, z: at.z + w.side.z * w.mid }
    stairs = stairs.map((s) => {
      const h = s + f.dir
      const then = runs(was, h, Math.PI / 4),
        now = runs(here, h, Math.PI / 3)
      return now === null ? s : r3(wrap(now + (then === null ? 0 : wrap(h - then)) - f.dir))
    })
    // Two that would run the same way stay as they are.
    if (stairs.some((a, i) => stairs.some((b, k) => k < i && Math.abs(wrap(a - b)) < APART - 0.01))) stairs = f.arms[arm].stairs
  }
  return { ...f, arms: f.arms.map((a, i) => (i === arm ? { ...a, ...armTo(f, at), stairs } : a)) }
}

/** One of the stairs of a landing turned towards `to`, along the footpath when nearly so, unless `free`. */
export function turnStair(f: JunctionFootbridge, arm: number, stair: number, to: Place, ways: readonly Way[], free: boolean): JunctionFootbridge {
  const l = junctionLandings(f)[arm],
    a = f.arms[arm]
  if (Math.hypot(to.x - l.x, to.z - l.z) < 0.5) return f
  let h = Math.atan2(to.z - l.z, to.x - l.x)
  if (!free) h = runs(ways, h, (ALONG * Math.PI) / 180) ?? h
  h = wrap(h - f.dir)
  for (const other of [...a.stairs.filter((_, i) => i !== stair), a.angle + Math.PI]) {
    const off = wrap(h - other)
    if (Math.abs(off) < APART) h = wrap(other + (off < 0 ? -APART : APART))
  }
  return { ...f, arms: f.arms.map((v, i) => (i === arm ? { ...a, stairs: a.stairs.map((s, k) => (k === stair ? r3(h) : s)) } : v)) }
}
