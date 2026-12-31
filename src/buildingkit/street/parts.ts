// What the street-level pieces share: walls with real openings, painted steel, grilles, and graphics made of flat
// shapes (posters, plates, icons), so none of them needs an atlas or lettering.
import type { Rng } from '../../buildinggen/rng.ts'
import type { Kit, Look, V } from '../../shopgen/kit/ctx.ts'
import { KIND } from '../../shopgen/kinds.ts'
import type { SurfaceName } from '../../shopgen/shared'
import type { Style } from '../types.ts'

export const flat = (colour: string, extra: Look = {}): Look => ({ colour, lit: 0.2, ...extra })
/** what stands back out of the daylight */
export const dim = (colour: string, deep = 0.7): Look => ({ colour, lit: 0, deep })

/** Painted sheet steel, its paint gone to rust here and there. */
export const steel = (k: Kit, colour: string, x0: number, y0: number, w: number, h: number): Look => {
  const look = k.surf('tin', colour, x0, y0, w, h)
  return { ...look, tint: k.shared.layers.tin.layer + 48 }
}

export interface Hole {
  x0: number
  x1: number
  y0?: number
  y1: number
}

/** A wall facing +z from `x0` to `x1` and `y0` to `y1`, with the hole left out of it. */
export function wallAround(k: Kit, o: { x0: number; x1: number; y0?: number; y1: number; z?: number; hole: Hole; surface: SurfaceName; colour: string }) {
  const { x0, x1, y1, hole, surface, colour } = o
  const [y0, z, h0] = [o.y0 ?? 0, o.z ?? 0, hole.y0 ?? o.y0 ?? 0]
  if (hole.x0 - x0 > 0.001) k.wall(x0, hole.x0, y0, y1, z, surface, colour)
  if (x1 - hole.x1 > 0.001) k.wall(hole.x1, x1, y0, y1, z, surface, colour)
  if (y1 - hole.y1 > 0.001) k.wall(hole.x0, hole.x1, hole.y1, y1, z, surface, colour)
  if (h0 - y0 > 0.001) k.wall(hole.x0, hole.x1, y0, h0, z, surface, colour)
}

/** The wall of one bay round its opening. */
export const bayWall = (k: Kit, width: number, height: number, style: Style, hole: Hole, colour = style.wall) =>
  wallAround(k, { x0: -width / 2, x1: width / 2, y1: height, hole, surface: style.surface, colour })

/**
 * The inside of an opening, from the facade back to `-depth`: cheeks, soffit, floor and back. `back` left out leaves
 * the back open for the caller to fill.
 */
export function recess(k: Kit, hole: Hole, depth: number, look: { side: Look; top: Look; floor: Look; back?: Look }, floorY = 0.012) {
  const { x0, x1, y1 } = hole
  const y0 = hole.y0 ?? 0
  const b = k.b
  b.quad([x0, y0, 0], [x0, y0, -depth], [x0, y1, -depth], [x0, y1, 0], look.side)
  b.quad([x1, y0, -depth], [x1, y0, 0], [x1, y1, 0], [x1, y1, -depth], look.side)
  b.quad([x0, y1, -depth], [x1, y1, -depth], [x1, y1, 0], [x0, y1, 0], look.top)
  b.quad([x0, y0 + floorY, 0], [x1, y0 + floorY, 0], [x1, y0 + floorY, -depth], [x0, y0 + floorY, -depth], look.floor)
  if (look.back) b.card(x0, x1, y0, y1, -depth, look.back)
}

/** A round of `n` (even) sides facing +z. */
export function disc(k: Kit, x: number, y: number, r: number, z: number, look: Look, n = 10) {
  const at = (i: number): V => [x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r, z]
  for (let i = 0; i < n; i += 2) k.b.quad([x, y, z], at(i), at(i + 1), at(i + 2), look)
}

/** A flat triangle facing +z, its corners anticlockwise. */
export const triangle = (k: Kit, a: V, b: V, c: V, look: Look) => k.b.quad(a, b, c, [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, a[2]], look)

/**
 * Words with a headline and strokes hanging from it, which reads as Bangla lettering from any distance it is seen
 * at. About `h` tall from `y` up.
 */
export function scrawl(k: Kit, x0: number, x1: number, y: number, h: number, z: number, look: Look, rng: Rng) {
  if (!k.near) {
    k.b.card(x0, x1, y + h * 0.15, y + h * 0.75, z, look)
    return
  }
  const t = h * 0.14
  for (let x = x0; x < x1 - h * 0.6; ) {
    const w = Math.min(x1 - x, h * rng.range(1.1, 2.8))
    k.b.card(x, x + w, y + h - t, y + h, z, look)
    const n = Math.max(2, Math.round(w / (h * 0.42)))
    const step = (w - t) / n
    for (let i = 0; i < n; i++) {
      const sx = x + t * 0.4 + step * i
      const foot = y + (rng.chance(0.2) ? 0 : h * rng.range(0.12, 0.3))
      k.b.card(sx + step * 0.45, sx + step * 0.45 + t, foot, y + h - t, z, look)
      // the body of the letter, at the foot or the middle of its stroke
      if (rng.chance(0.7)) {
        const by = foot + (rng.chance(0.6) ? 0 : h * 0.3)
        k.b.card(sx, sx + step * 0.45, by, by + t * 1.3, z, look)
      }
    }
    x += w + h * 0.32
  }
}

export type IconKind = 'phone' | 'scissors' | 'cross' | 'needle' | 'book' | 'bolt' | 'cup' | 'tooth' | 'house'
export const ICONS: IconKind[] = ['phone', 'scissors', 'cross', 'needle', 'book', 'bolt', 'cup', 'tooth']

/** A trade's mark, about `s` tall, centred on (x, y). */
export function icon(k: Kit, kind: IconKind, x: number, y: number, s: number, z: number, look: Look, ground: Look) {
  const card = (x0: number, x1: number, y0: number, y1: number, l = look, dz = 0) => k.b.card(x + x0 * s, x + x1 * s, y + y0 * s, y + y1 * s, z + dz, l)
  const tri = (a: [number, number], b: [number, number], c: [number, number]) =>
    triangle(k, [x + a[0] * s, y + a[1] * s, z], [x + b[0] * s, y + b[1] * s, z], [x + c[0] * s, y + c[1] * s, z], look)
  const bar = (ax: number, ay: number, bx: number, by: number, t: number) => {
    const l = Math.hypot(bx - ax, by - ay)
    const [nx, ny] = [(-(by - ay) / l) * t * 0.5, ((bx - ax) / l) * t * 0.5]
    k.b.quad([x + (ax - nx) * s, y + (ay - ny) * s, z], [x + (bx - nx) * s, y + (by - ny) * s, z], [x + (bx + nx) * s, y + (by + ny) * s, z], [x + (ax + nx) * s, y + (ay + ny) * s, z], look)
  }
  if (kind === 'phone') {
    card(-0.24, 0.24, -0.45, 0.45)
    card(-0.17, 0.17, -0.3, 0.34, ground, 0.002)
  } else if (kind === 'scissors') {
    bar(-0.3, -0.28, 0.32, 0.42, 0.1)
    bar(0.3, -0.28, -0.32, 0.42, 0.1)
    disc(k, x - 0.3 * s, y - 0.3 * s, 0.15 * s, z, look, 8)
    disc(k, x + 0.3 * s, y - 0.3 * s, 0.15 * s, z, look, 8)
  } else if (kind === 'cross') {
    card(-0.14, 0.14, -0.4, 0.4)
    card(-0.4, -0.14, -0.14, 0.14)
    card(0.14, 0.4, -0.14, 0.14)
  } else if (kind === 'needle') {
    bar(-0.35, -0.38, 0.35, 0.38, 0.09)
    disc(k, x - 0.12 * s, y + 0.18 * s, 0.2 * s, z - 0.001, look, 8)
  } else if (kind === 'book') {
    card(-0.45, -0.03, -0.28, 0.3)
    card(0.03, 0.45, -0.28, 0.3)
    card(-0.45, 0.45, -0.4, -0.33)
  } else if (kind === 'bolt') {
    tri([-0.22, -0.05], [0.14, -0.05], [0.18, 0.45])
    tri([-0.14, -0.45], [0.22, 0.05], [-0.18, 0.05])
  } else if (kind === 'cup') {
    card(-0.3, 0.2, -0.35, 0.1)
    card(0.2, 0.36, -0.15, 0.02)
    card(-0.18, -0.08, 0.2, 0.42)
    card(0.04, 0.14, 0.2, 0.42)
  } else if (kind === 'tooth') {
    card(-0.3, 0.3, -0.02, 0.38)
    tri([-0.3, -0.02], [-0.18, -0.42], [-0.04, -0.02])
    tri([0.04, -0.02], [0.18, -0.42], [0.3, -0.02])
  } else {
    tri([-0.45, 0.02], [0.45, 0.02], [0, 0.44])
    card(-0.3, 0.3, -0.38, 0.02)
    card(-0.08, 0.08, -0.38, -0.12, ground, 0.002)
  }
}

const PAPERS = ['#d9d3c2', '#c9b95f', '#b8c4c9', '#c98f7e', '#dcd8cf']
const INKS = ['#8c2b24', '#1f4d7a', '#2f5d3a', '#2a2826', '#7a2f63']

/** A pasted-up bill: a band of headline, a portrait or a mark, and small print; torn at the foot now and then. */
export function poster(k: Kit, x: number, y: number, w: number, h: number, z: number, rng: Rng) {
  if (!k.near) {
    k.b.card(x - w / 2, x + w / 2, y, y + h, z, flat(rng.pick(PAPERS)))
    return
  }
  const [paper, ink] = [rng.pick(PAPERS), rng.pick(INKS)]
  const [x0, x1] = [x - w / 2, x + w / 2]
  const lean = rng.range(-0.02, 0.02)
  const torn = rng.chance(0.4) ? rng.range(0.1, 0.35) * h : 0
  k.b.quad([x0, y + torn, z], [x1, y + lean, z], [x1, y + h + lean, z], [x0, y + h, z], flat(paper))
  k.b.card(x0 + w * 0.08, x1 - w * 0.08, y + h * 0.76, y + h * 0.92, z + 0.002, flat(ink))
  if (rng.chance(0.5)) {
    k.b.card(x - w * 0.22, x + w * 0.22, y + h * 0.36, y + h * 0.7, z + 0.002, flat('#6f6a5e'))
    disc(k, x, y + h * 0.56, w * 0.13, z + 0.004, flat('#a98a6c'), 8)
  } else icon(k, rng.pick(ICONS), x, y + h * 0.52, Math.min(w, h) * 0.45, z + 0.003, flat(ink), flat(paper))
  scrawl(k, x0 + w * 0.12, x1 - w * 0.12, y + h * 0.24, h * 0.06, z + 0.003, flat('#3b3934'), rng)
  scrawl(k, x0 + w * 0.2, x1 - w * 0.2, y + Math.max(h * 0.12, torn + 0.01), h * 0.045, z + 0.003, flat('#3b3934'), rng)
}

/** A house's name plate: stone in a brass rim, a mark and two lines of letters. */
export function namePlate(k: Kit, x: number, y: number, w: number, h: number, z: number, rng: Rng) {
  k.b.box(x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - 0.02, z, flat('#a98f55'), ['front', 'top', 'bottom', 'left', 'right'])
  const stone = flat(rng.pick(['#20211f', '#e3ddd0', '#3a1f1c']))
  k.b.card(x - w / 2 + 0.018, x + w / 2 - 0.018, y - h / 2 + 0.018, y + h / 2 - 0.018, z + 0.003, stone)
  if (!k.near) return
  const gold = flat('#c3a35a')
  icon(k, 'house', x - w / 2 + h * 0.5, y, h * 0.6, z + 0.006, gold, stone)
  scrawl(k, x - w / 2 + h * 0.95, x + w / 2 - 0.05, y + h * 0.04, h * 0.22, z + 0.006, gold, rng)
  scrawl(k, x - w / 2 + h * 0.95, x + w / 2 - 0.12, y - h * 0.27, h * 0.14, z + 0.006, gold, rng)
}

/** A square rod standing or lying in the plane z, drawn by the faces anyone sees. LOD0 only. */
export function rod(k: Kit, x0: number, x1: number, y0: number, y1: number, z: number, look: Look, t = 0.028) {
  if (!k.near) return
  k.b.box(x0, x1, y0, y1, z - t / 2, z + t / 2, look, x1 - x0 > y1 - y0 ? ['front', 'top', 'bottom'] : ['front', 'left', 'right'])
}

/** Upright bars across an opening with rails at `rails` heights. LOD0 only. */
export function bars(k: Kit, x0: number, x1: number, y0: number, y1: number, z: number, look: Look, pitch: number, rails: number[] = [], t = 0.028) {
  if (!k.near) return
  const n = Math.max(1, Math.round((x1 - x0) / pitch))
  for (let i = 1; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    rod(k, x - t / 2, x + t / 2, y0, y1, z, look, t)
  }
  for (const y of rails) rod(k, x0, x1, y - t / 2, y + t / 2, z + t * 0.6, look, t)
}

/**
 * One leaf of a painted steel gate, from its hinge at x = 0 towards `dir`, its face at z = 0: sheet below with raised
 * panels, open bars above with spear heads.
 */
export function gateLeaf(k: Kit, o: { w: number; h: number; dir: 1 | -1; colour: string; trim: string; y0?: number }) {
  const { w, h, colour } = o
  const [x0, x1] = o.dir > 0 ? [0, w] : [-w, 0]
  const y0 = o.y0 ?? 0.08
  const mid = y0 + (h - y0) * 0.66
  const sheet = steel(k, colour, x0, y0, w, mid - y0)
  k.b.card(x0, x1, y0, mid, 0, sheet)
  if (!k.near) {
    k.b.card(x0, x1, mid, h, 0, flat('#34322e'))
    return
  }
  k.b.box(x0, x1, mid - 0.05, mid + 0.03, -0.02, 0.025, sheet, ['front', 'top', 'bottom'])
  for (const x of [x0, x1 - 0.05]) k.b.box(x, x + 0.05, y0, h - 0.06, -0.02, 0.022, sheet, ['front', 'left', 'right', 'top'])
  k.b.box(x0, x1, h - 0.14, h - 0.09, -0.02, 0.02, sheet, ['front', 'top', 'bottom'])
  // two panels stood proud, with a boss in each
  const pw = (w - 0.2) / 2
  for (let i = 0; i < 2; i++) {
    const px = x0 + 0.08 + i * (pw + 0.04)
    k.b.box(px, px + pw, y0 + 0.16, mid - 0.18, 0, 0.018, steel(k, o.trim, px, y0, pw, mid - y0), ['front', 'top', 'bottom', 'left', 'right'])
    disc(k, px + pw / 2, (y0 + mid) / 2 - 0.02, Math.min(pw, mid - y0) * 0.18, 0.022, sheet, 8)
  }
  const iron = flat(colour)
  const n = Math.max(2, Math.round(w / 0.13))
  for (let i = 1; i < n; i++) {
    const x = x0 + (w * i) / n
    rod(k, x - 0.014, x + 0.014, mid, h, -0.005, iron)
    triangle(k, [x - 0.035, h, 0.009], [x + 0.035, h, 0.009], [x, h + 0.1, 0.009], iron)
  }
}

/** A shallow ledge over a door or window, the usual concrete sunshade. */
export function ledge(k: Kit, x0: number, x1: number, y: number, out: number, colour: string) {
  k.block(x0, x1, y, y + 0.08, 0, out, 'plaster', colour, {}, k.near ? 'flrtb' : 'ft')
}

/** A tube light on its batten, lit after dark. LOD0 only. */
export function tube(k: Kit, x: number, y: number, z: number, half: number) {
  if (!k.near) return
  k.b.box(x - half - 0.04, x + half + 0.04, y + 0.035, y + 0.07, z - 0.03, z + 0.01, flat('#8b8d8a'), ['front', 'bottom', 'left', 'right'])
  k.b.box(x - half, x + half, y, y + 0.035, z - 0.018, z + 0.018, { kind: KIND.lamp, colour: '#e4ecff' }, ['front', 'bottom', 'top'])
}
