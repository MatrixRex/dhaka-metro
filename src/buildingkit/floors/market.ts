// A market's upper floor: coloured glass nobody sees through, a grid of bars, and every trader's own board.
import type { BayCtx, BayModule } from '../types.ts'
import { block, building, condenser, glass, GLASS, paint, piers, slab } from './common.ts'

const BOARDS = ['#c8262c', '#1d4f9e', '#f0b21c', '#12835a', '#e9e5da', '#d0521c', '#6b2a86', '#0e8b9a', '#1c1f26']

/** One trader's board: a ground, a picture (roundel, phone, sunburst, garment) and strokes of lettering. */
function board(c: BayCtx, x0: number, x1: number, y0: number, y1: number, z: number) {
  const k = c.kit
  const bg = c.rng.pick(BOARDS)
  const light = bg === '#e9e5da' || bg === '#f0b21c'
  const ink = light ? c.rng.pick(['#a8202a', '#173f7c', '#0f6b47']) : c.rng.pick(['#f4f1e6', '#ffd23c'])
  const second = c.rng.pick(BOARDS.filter((b) => b !== bg))
  const look = (colour: string) => paint(c, colour, { inner: 'cool' })
  if (!k.near) {
    k.b.card(x0, x1, y0, y1, z, look(bg))
    k.b.card(x0 + (x1 - x0) * 0.35, x1 - 0.08, y0 + (y1 - y0) * 0.4, y1 - (y1 - y0) * 0.25, z + 0.01, look(ink))
    return
  }
  k.b.box(x0, x1, y0, y1, z - 0.05, z, look(bg), ['front', 'left', 'right', 'top', 'bottom'])
  const w = x1 - x0
  const h = y1 - y0
  const s = Math.min(h * 0.72, w * 0.34)
  const flip = c.rng.chance(0.4)
  const cx = flip ? x1 - 0.06 - s / 2 : x0 + 0.06 + s / 2
  const cy = (y0 + y1) / 2
  const r = s / 2
  const f = z + 0.006
  const kind = c.rng.int(0, 3)
  const q = k.b
  if (kind === 0) {
    const t = r * 0.42
    const disc = (rr: number, tt: number, zz: number, colour: string) => {
      q.quad([cx - tt, cy - rr, zz], [cx + tt, cy - rr, zz], [cx + rr, cy - tt, zz], [cx - rr, cy - tt, zz], look(colour))
      q.card(cx - rr, cx + rr, cy - tt, cy + tt, zz, look(colour))
      q.quad([cx - rr, cy + tt, zz], [cx + rr, cy + tt, zz], [cx + tt, cy + rr, zz], [cx - tt, cy + rr, zz], look(colour))
    }
    disc(r, t, f, second)
    disc(r * 0.55, t * 0.55, f + 0.004, ink)
  } else if (kind === 1) {
    // a phone
    q.card(cx - r * 0.55, cx + r * 0.55, cy - r, cy + r, f, look('#15181d'))
    q.card(cx - r * 0.42, cx + r * 0.42, cy - r * 0.72, cy + r * 0.78, f + 0.004, look(second))
    q.quad([cx - r * 0.42, cy - r * 0.72, f + 0.008], [cx + r * 0.42, cy - r * 0.1, f + 0.008], [cx + r * 0.42, cy + r * 0.3, f + 0.008], [cx - r * 0.42, cy - r * 0.3, f + 0.008], look(ink))
  } else if (kind === 2) {
    // a sunburst
    q.quad([cx, cy - r, f], [cx + r * 0.28, cy, f], [cx, cy + r, f], [cx - r * 0.28, cy, f], look(ink))
    q.quad([cx - r, cy, f + 0.004], [cx, cy - r * 0.28, f + 0.004], [cx + r, cy, f + 0.004], [cx, cy + r * 0.28, f + 0.004], look(ink))
    q.card(cx - r * 0.35, cx + r * 0.35, cy - r * 0.35, cy + r * 0.35, f + 0.008, look(second))
  } else {
    // a panjabi on its hanger
    q.quad([cx - r * 0.7, cy - r, f], [cx + r * 0.7, cy - r, f], [cx + r * 0.42, cy + r * 0.75, f], [cx - r * 0.42, cy + r * 0.75, f], look(second))
    q.quad([cx - r, cy + r * 0.1, f + 0.004], [cx + r, cy + r * 0.1, f + 0.004], [cx + r * 0.5, cy + r * 0.75, f + 0.004], [cx - r * 0.5, cy + r * 0.75, f + 0.004], look(second))
    q.card(cx - r * 0.08, cx + r * 0.08, cy - r * 0.2, cy + r * 0.75, f + 0.008, look(ink))
  }
  // lettering as blocks of strokes: a big line, a small one of words, and a foot stripe
  const a = flip ? x0 + 0.06 : x0 + s + 0.12
  const b = flip ? x1 - s - 0.12 : x1 - 0.06
  if (b - a > 0.15) {
    let x = a
    while (x < b - 0.08) {
      const len = Math.min(b - x, c.rng.range(0.12, 0.34))
      q.card(x, x + len, y0 + h * 0.48, y0 + h * 0.76, f, look(ink))
      x += len + 0.035
    }
    q.card(a, a + (b - a) * c.rng.range(0.55, 0.95), y0 + h * 0.24, y0 + h * 0.36, f, look(light ? '#2a2a2e' : '#dcd8cc'))
  }
  q.card(x0, x1, y0, y0 + h * 0.11, f + 0.002, look(second))
}

export const marketFloor: BayModule = (c) => {
  const k = c.kit
  const r = building(c.style, 'market')
  const film = r.pick(['#2f63b0', '#2c8f86', '#9a7a3c', '#3f8a52', '#3a4f9c'])
  const other = r.pick([film, film, '#2c8f86', '#44607c'])
  const clad = r.chance(0.5) ? r.pick(['#d5d2c8', '#b9bec0']) : c.style.wall
  const w = c.width / 2
  const h = c.height
  const [y0, y1] = [0.2, h - 0.38]
  k.wall(-w, w, 0, h, 0, 'plaster', clad, { lit: 0 })
  const z = k.near ? 0.05 : 0.02
  const n = Math.max(2, Math.round((c.width - 0.22) / 0.72))
  glass(c, -w + 0.11, w - 0.11, y0, y1, z, GLASS.market, c.rng.chance(0.25) ? other : film, (c.width - 0.22) / n)
  piers(c, 0.11, 0.14, clad)
  slab(c, clad, 0.14, y0)
  block(c, -w, w, y1, h, 0, 0.11, clad, 'fb')
  if (k.near) {
    const metal = paint(c, '#c2c6c6')
    for (let i = 1; i < n; i++) {
      const x = -w + 0.11 + ((c.width - 0.22) * i) / n
      k.b.box(x - 0.018, x + 0.018, y0, y1, z, z + 0.035, metal, ['front', 'left', 'right'])
    }
  }
  // the boards: a long one over the glass, small ones hung on it
  if (c.rng.chance(0.85)) board(c, -w + 0.14, w - 0.14, y1 - 0.08, h - 0.02, 0.19)
  const cols = c.width > 2.9 ? 2 : 1
  const each = (c.width - 0.34) / cols
  for (let i = 0; i < cols; i++) {
    if (!c.rng.chance(0.8)) continue
    const x = -w + 0.17 + i * each
    const bw = each * c.rng.range(0.65, 0.95)
    const bh = c.rng.range(0.45, 0.75)
    const y = c.rng.pick([0.28, 0.28, 1.0, 1.55])
    board(c, x + 0.02, x + bw, y, y + bh, 0.17)
  }
  // a narrow one standing on end at a pier, over the rest
  if (c.rng.chance(0.35)) {
    const x = c.rng.chance(0.5) ? -w + 0.14 : w - 0.56
    board(c, x, x + 0.42, 0.75, 2.25, 0.21)
  }
  if (c.rng.chance(0.2)) condenser(c, c.rng.jitter(w - 0.6), 1.05, z)
}
