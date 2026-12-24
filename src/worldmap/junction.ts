// The arms of a junction footbridge built from the roads that meet at the junction. Pure: the
// editor reads the roads from the baked network and passes plain numbers.
import { JUNCTION_LIMITS } from './types.ts'
import type { JunctionArm } from './types.ts'

/** A road leaving the junction: the world angle (rad from +x toward +z) it leaves at and half its carriageway width. */
export type JunctionRoad = { angle: number; half: number }

const TAU = Math.PI * 2
const norm = (a: number) => ((a % TAU) + TAU) % TAU
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const round = (v: number, k: number) => Math.round(v * k) / k

/** Smallest gap between two consecutive roads that still gets an arm. */
export const MIN_GAP = (25 * Math.PI) / 180

/**
 * One bridge arm in the middle of the gap between each two neighbouring roads, so that its corner landing
 * stands on the footpaths of both: at (inner + foot / 2) from each road, with inner the carriageway half
 * width, the landing is (inner + max(foot / 2, 1.7)) / sin(gap / 2) from the centre (for a square four-way
 * that is the guide's (inner + foot / 2) / cos 45). `landing`, when it knows the real footpath corner of a
 * direction, or of one close to it, gives the angle and length instead. The stair runs along the footpath of the road before the gap, away
 * from the junction. Angles are in the world; a bridge with dir 0 uses them as they are.
 */
export function autoArms(roads: JunctionRoad[], foot: number, landing?: (angle: number) => { angle: number; length: number } | null): JunctionArm[] {
  const list = roads.filter((r) => Number.isFinite(r.angle) && Number.isFinite(r.half)).map((r) => ({ angle: norm(r.angle), half: r.half }))
  list.sort((a, b) => a.angle - b.angle)
  if (list.length < 2) return []
  const arms: JunctionArm[] = []
  for (let k = 0; k < list.length; k++) {
    const a = list[k],
      b = list[(k + 1) % list.length]
    const gap = list.length === 2 && k === 1 ? TAU - (list[1].angle - list[0].angle) : norm(b.angle - a.angle) || TAU
    if (gap < MIN_GAP) continue
    const angle = norm(a.angle + gap / 2)
    const inner = (a.half + b.half) / 2
    const sin = Math.max(0.35, Math.sin(Math.min(gap, TAU - gap) / 2))
    const real = landing?.(angle)
    const length = clamp(real?.length ?? (inner + Math.max(foot / 2, 1.7)) / sin, JUNCTION_LIMITS.length[0], JUNCTION_LIMITS.length[1])
    arms.push({ angle: round(real ? norm(real.angle) : angle, 1000), length: round(length, 10), stairs: [round(a.angle, 1000)] })
  }
  return arms
}

/** The default bridge when there is no junction: an X, four arms at 45 degrees, 20 m long, stairs along the axes. */
export function defaultArms(length = 20): JunctionArm[] {
  const q = Math.PI / 4
  return [q, 3 * q, 5 * q, 7 * q].map((angle) => ({
    angle: round(angle, 1000),
    length,
    stairs: [round(Math.cos(angle) > 0 ? 0 : Math.PI, 1000)],
  }))
}
