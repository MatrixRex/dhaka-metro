// The counter and what stands on it.
import { jar } from '../round.ts'
import type { Kit } from './ctx.ts'
import type { SurfaceName } from '../shared'

/** The counter's top board, from `back` to `front`. */
export function counterTop(k: Kit, o: { x0: number; x1: number; y0: number; y1: number; back: number; front: number; surface?: SurfaceName; colour: string; faces: string }) {
  k.block(o.x0, o.x1, o.y0, o.y1, o.back, o.front, o.surface ?? 'redwood', o.colour, { deep: 0.1 }, o.faces)
}

/**
 * One stretch of the counter's front at `z`, painted as the shop's frame: a glass case (rails and posts over a
 * picture of its stock), horizontal boards, or a sunk panel.
 */
export function counterFront(k: Kit, o: { x0: number; x1: number; y0: number; y1: number; z: number; key: 'case' | 'boards' | 'panel'; stock: number; surface: SurfaceName; colour: string; boards: string }) {
  const { x0, x1, y0, y1, z, surface, colour } = o
  /** five painted boards, fitted to the height; `from` slides the picture so neighbours differ */
  const planks = (a: number, c: number, at: number, deep: number) => {
    const l = k.shared.layers.planks
    k.b.card(a, c, y0, y1, at, k.surf('planks', o.boards, a + o.stock * 0.23, 0, c - a, l.h, { deep }))
  }
  const wood = (a: number, c: number, lo: number, hi: number, at = z, deep = 0.1) => k.block(a, c, lo, hi, at - 0.025, at, surface, colour, { deep }, 'f')
  if (o.key === 'boards') return planks(x0, x1, z - 0.004, 0.1)
  const post = 0.055
  const [foot, head] = [o.key === 'case' ? 0.09 : 0.11, o.key === 'case' ? 0.05 : 0.09]
  if (o.key === 'case') k.b.card(x0, x1, y0, y1, z - 0.045, k.pic(k.sub(`stock${o.stock}`), { colour: '#dedbd7' }))
  else planks(x0, x1, z - 0.02, 0.25)
  wood(x0, x1, y0, y0 + foot)
  wood(x0, x1, y1 - head, y1)
  const posts = [x0, x1 - post, ...(o.key === 'case' && x1 - x0 > 1 ? [(x0 + x1 - post) / 2] : [])]
  for (const a of posts) wood(a, a + post, y0 + foot, y1 - head, z + 0.002)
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
