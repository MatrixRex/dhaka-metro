// How high the line runs. A control point's `h` is the rail's height above the ground there, metres;
// the profile is the same cubic B-spline as the plan, so it bends as smoothly. Pure.
import type { Sampled } from './spline.ts'

/** A point without `h`: the viaduct's usual rail height (GROUND in src/placement.ts is -RAIL_HEIGHT). */
export const RAIL_HEIGHT = 14
/** Below this no pillar stands: the deck is carried by a solid ramp, down to the track lying on the ground. */
export const PILLAR_FROM = 7
/** A steeper gradient than this is warned about. */
export const MAX_GRADE = 0.04

/** The height above ground at arc `s` of a curve with heights; the end's height beyond the ends. */
export function heightAt(c: Sampled, s: number): number {
  if (!c.h) return RAIL_HEIGHT
  const last = c.h.length - 1
  const u = Math.max(0, Math.min(last, s / c.step))
  const i = Math.min(last - 1, Math.floor(u))
  return c.h[i] + (c.h[i + 1] - c.h[i]) * (u - i)
}
