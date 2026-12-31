// What the upper-floor fronts share: glass, walls with openings, slab bands, AC condensers.
import { hashSeed, Rng } from '../../buildinggen/rng.ts'
import { KIND } from '../../shopgen/kinds.ts'
import type { Look } from '../../shopgen/kit/ctx.ts'
import type { BayCtx, Style } from '../types.ts'

/** What the shader makes of a pane (Look.tint of KIND.glass). */
export const GLASS = { home: 0, office: 1, bank: 2, market: 3, showroom: 4 } as const

/** The same for every bay and floor of one building. */
export const building = (style: Style, salt: string) => new Rng(hashSeed(salt, style.wall, style.trim, style.accent, style.frame, style.grille, style.surface))

/** A pane of glass; `cell` is the width in metres between glazing bars, 0 for one sheet. */
export function glass(c: BayCtx, x0: number, x1: number, y0: number, y1: number, z: number, type: number, colour: string, cell = 0) {
  c.kit.b.card(x0, x1, y0, y1, z, { kind: KIND.glass, tint: type, colour, data: cell, seed: c.rng.next(), lit: 0 })
}

export const paint = (c: BayCtx, colour: string, extra: Look = {}): Look => c.kit.flat(colour, { lit: 0, ...extra })

/** A block in the building's paint; LOD1 keeps only its front. */
export function block(c: BayCtx, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, colour: string, faces = 'flrtb') {
  const k = c.kit
  if (k.near) k.block(x0, x1, y0, y1, z0, z1, 'plaster', colour, { lit: 0 }, faces)
  else k.b.card(x0, x1, y0, y1, z1, paint(c, colour))
}

/**
 * The wall of the whole bay round an opening, with the opening's sides `deep` into the wall. LOD1 lays the wall
 * whole, so whatever fills the opening must stand in front of it there (`face` gives its depth).
 */
export function opening(c: BayCtx, x0: number, x1: number, y0: number, y1: number, deep: number, colour = c.style.wall, surface = c.style.surface) {
  const k = c.kit
  const w = c.width / 2
  const h = c.height
  if (!k.near) {
    k.wall(-w, w, 0, h, 0, surface, colour, { lit: 0 })
    return
  }
  // darker just under the sill: years of water off it
  if (y0 > 0) k.wall(-w, w, 0, y0, 0, surface, colour, { lit: 0, shade: [1, 1, 0.8, 0.8] })
  if (y1 < h) k.wall(-w, w, y1, h, 0, surface, colour, { lit: 0 })
  if (x0 > -w) k.wall(-w, x0, y0, y1, 0, surface, colour, { lit: 0 })
  if (x1 < w) k.wall(x1, w, y0, y1, 0, surface, colour, { lit: 0 })
  if (deep <= 0) return
  const d: [number, number, number] = [0, 0, deep]
  const inner = { lit: 0, shade: [0.8, 0.8, 0.8, 0.8] as [number, number, number, number] }
  k.sheet([x0, y0, -deep], d, [0, y1 - y0, 0], surface, colour, inner)
  k.sheet([x1, y0, 0], [0, 0, -deep], [0, y1 - y0, 0], surface, colour, inner)
  k.sheet([x0, y0, 0], [x1 - x0, 0, 0], [0, 0, -deep], surface, colour, { lit: 0 })
  k.sheet([x0, y1, -deep], [x1 - x0, 0, 0], d, surface, colour, inner)
}

/** Where glass set `deep` into the wall stands at this level of detail. */
export const face = (c: BayCtx, deep: number) => (c.kit.near ? -deep : 0.02)

/** The floor slab's edge, running on from bay to bay. */
export function slab(c: BayCtx, colour: string, out = 0.1, high = 0.16) {
  const w = c.width / 2
  block(c, -w, w, 0, high, 0, out, colour, 'ftblr')
}

/** Half a pier at each side; two bays make one. */
export function piers(c: BayCtx, half: number, out: number, colour: string, y0 = 0, y1 = c.height) {
  const w = c.width / 2
  block(c, -w, -w + half, y0, y1, 0, out, colour, 'fr')
  block(c, w - half, w, y0, y1, 0, out, colour, 'fl')
}

/** An AC's outdoor unit with its base at `y`, on two brackets. */
export function condenser(c: BayCtx, x: number, y: number, z = 0) {
  const k = c.kit
  if (!k.near) {
    k.b.card(x - 0.38, x + 0.38, y, y + 0.52, z + 0.06, paint(c, '#c9c9c2'))
    return
  }
  const white = paint(c, c.rng.pick(['#d8d8d2', '#cfcabb', '#bfc3c4']))
  const front = z + 0.34
  k.b.box(x - 0.38, x + 0.38, y, y + 0.52, z + 0.04, front, white, ['front', 'left', 'right', 'top', 'bottom'])
  // the fan's guard: a dark octagon and its hub
  const [cx, cy, r, s, f] = [x - 0.1, y + 0.26, 0.2, 0.085, front + 0.006]
  const dark = paint(c, '#2b2e30')
  k.b.quad([cx - s, cy - r, f], [cx + s, cy - r, f], [cx + r, cy - s, f], [cx - r, cy - s, f], dark)
  k.b.card(cx - r, cx + r, cy - s, cy + s, f, dark)
  k.b.quad([cx - r, cy + s, f], [cx + r, cy + s, f], [cx + s, cy + r, f], [cx - s, cy + r, f], dark)
  k.b.card(cx - 0.05, cx + 0.05, cy - 0.05, cy + 0.05, f + 0.004, paint(c, '#8d9092'))
  for (const dx of [-0.26, 0.22]) k.b.box(x + dx, x + dx + 0.05, y - 0.07, y, z, front - 0.04, paint(c, '#4a4d50'), ['front', 'left', 'right', 'bottom'])
}
