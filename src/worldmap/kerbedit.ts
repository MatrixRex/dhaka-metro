// What dragging the handles of a road point makes of its numbers: the kerbs (widths), the mouth of a crossing
// and the bend radius. Pure and tested; the handles are tools/studio/worldmap/road-points.ts and select-tool.ts.
import { bendAt, jointOf, type BendNet } from './bend.ts'
import type { Sides } from './roadwidth.ts'
import { ROAD_SIDE_RANGE, ROAD_WIDTH_RANGE } from './types.ts'

const tenth = (v: number) => Math.round(v * 10) / 10
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * The kerb of one side is pulled to `out` metres from the middle line. The other side moves as much; with `one`
 * only the grabbed kerb does.
 */
export function dragKerb(old: Sides, side: 'left' | 'right', out: number, one: boolean): { left?: number; right?: number } {
  const other = side === 'left' ? 'right' : 'left'
  const v = clamp(tenth(out), ...ROAD_SIDE_RANGE)
  if (one) return { [side]: clamp(v, ROAD_WIDTH_RANGE[0] - old[other], ROAD_WIDTH_RANGE[1] - old[other]) }
  // At the widest a road may be, both kerbs stop where they are: neither comes back as the pointer goes on.
  const by = Math.min(v - old[side], (ROAD_WIDTH_RANGE[1] - old.left - old.right) / 2)
  return { [side]: clamp(tenth(old[side] + by), ...ROAD_SIDE_RANGE), [other]: clamp(tenth(old[other] + by), ...ROAD_SIDE_RANGE) }
}

/** How a mouth stands now: metres from the crossing's node to where the road begins, what is set, half its median. */
export type Mouth = { mouth: number; at?: number; half: number }
/** The solver keeps a set mouth this much beyond the nose of the median (roads-solve.mjs). */
const PAST = 0.5
/** Whether what is set only takes the median on into the crossing, the road beginning where it does by itself. */
const inside = (m: Mouth) => m.at !== undefined && m.half >= 0.4 && m.at + m.half + PAST < m.mouth - PAST
/** How far from the node the mouth point is shown. */
export const mouthShown = (m: Mouth): number => (inside(m) ? m.at! : m.mouth)
/**
 * What to store when the mouth point is dragged to `s`: further out the road begins there; nearer than it
 * begins by itself, the median runs on to there.
 */
export function mouthAt(m: Mouth, s: number): number {
  const byItself = m.at === undefined || inside(m)
  return tenth(Math.max(0, byItself && s < m.mouth - PAST ? s : s - m.half - PAST))
}

/** Where the handle of a bend is: where the arc leaves the straight of its first road, or the point itself when sharp. */
export type BendGrip = { x: number; z: number; ux: number; uz: number; turn: number; tangent: number; radius: number }
export function bendGrip(net: BendNet, nodeId: string): BendGrip | null {
  const node = net.node(nodeId)
  const list = net.at(nodeId)
  if (!node || node.roundabout || list.length !== 2 || list[0] === list[1]) return null
  const [p, q] = [...list].sort((x, y) => (x.id < y.id ? -1 : 1)).map((r) => net.node(r.a === nodeId ? r.b : r.a))
  const joint = p && q && jointOf(p, node, q, 1)
  if (!joint) return null
  const bend = bendAt(net, nodeId)
  const tangent = bend?.tangent ?? 0
  return { x: node.x + joint.ux * tangent, z: node.z + joint.uz * tangent, ux: joint.ux, uz: joint.uz, turn: joint.turn, tangent, radius: bend?.radius ?? 0 }
}
/** The radius of a bend whose arc leaves the straight `tangent` metres from the point; under `sharp` it is a sharp corner. */
export function radiusFor(turn: number, tangent: number, sharp: number): number {
  return tangent <= sharp ? 0 : tenth(tangent / Math.tan(turn / 2))
}
