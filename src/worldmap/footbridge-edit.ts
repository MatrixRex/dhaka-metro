// Moving a footbridge along its road and dragging the ends of its span, on the map and in the 3D view.
// Pure and tested; every function hands back a new footbridge.
import type { Place } from './roadedit.ts'
import type { StraightFootbridge } from './types.ts'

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
