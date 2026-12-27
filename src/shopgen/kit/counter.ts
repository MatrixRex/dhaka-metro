// The counter and what stands on it.
import { jar } from '../round.ts'
import type { Kit } from './ctx.ts'

/** The counter's boards, from `back` to `front`. */
export function counterTop(k: Kit, o: { x0: number; x1: number; y0: number; y1: number; back: number; front: number; colour: string; faces: string }) {
  k.block(o.x0, o.x1, o.y0, o.y1, o.back, o.front, 'redwood', o.colour, { deep: 0.1 }, o.faces)
}

export interface JarSpec {
  x: number
  /** where it stands */
  y: number
  z: number
  w: number
  h: number
  /** which of the six pictures */
  pick: number
  lid: string
  yaw: number
}

/** A shop jar. One level down it is two cards: the middle of the same painted wall, and the lid. */
export function shopJar(k: Kit, o: JarSpec) {
  const { b, sub } = k
  const wall = sub(`jarwrap${o.pick}`)
  if (k.near) return jar(b, { x: o.x, y: o.y, z: o.z, w: o.w, h: o.h, yaw: o.yaw, wall, lid: o.lid, lod: k.lod, look: { lit: 0.35, deep: 0.12 } })
  // half the wrap faces the street; the jar's turn slides it along
  const from = 0.25 - o.yaw / (Math.PI * 2)
  const look = { lit: 0.35, deep: 0.12 }
  b.card(o.x - o.w / 2, o.x + o.w / 2, o.y, o.y + o.h * 0.87, o.z, k.pic(sub(`jarwrap${o.pick}`, from, 0, from + 0.5, 1), look))
  b.card(o.x - o.w * 0.39, o.x + o.w * 0.39, o.y + o.h * 0.87, o.y + o.h, o.z, { colour: o.lid, ...look })
}
