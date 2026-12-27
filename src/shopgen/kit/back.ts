// The room behind the counter: flat painted shelf layers, and plain dark surfaces closing it.
import type { Kit, Look } from './ctx.ts'

export const INSIDE: Look = { lit: 1, deep: 0.9 }

/** One stretch of the back wall: its picture, or left dark. */
export interface Bay {
  x0: number
  x1: number
  look: Look
}

export function backWall(k: Kit, o: { floor: number; top: number; z: number; bays: Bay[] }) {
  for (const bay of o.bays) k.b.card(bay.x0, bay.x1, o.floor, o.top, o.z, bay.look)
}

/** The sides and ceiling from the back wall at `room` to the front. */
export function roomSides(k: Kit, o: { openL: number; openR: number; floor: number; top: number; room: number; front: number; ceilingFront: number }) {
  const { b, flat } = k
  const { openL, openR, floor, top, room } = o
  b.quad([openL, floor, o.front], [openL, floor, room], [openL, top, room], [openL, top, o.front], flat('#4a4136', INSIDE))
  b.quad([openR, floor, room], [openR, floor, o.front], [openR, top, o.front], [openR, top, room], flat('#4a4136', INSIDE))
  b.quad([openL, top, room], [openR, top, room], [openR, top, o.ceilingFront], [openL, top, o.ceilingFront], flat('#2c2620', INSIDE))
}
