// Flats: grilled windows, boxed-out grilles, verandas with rails and washing, sunshades, AC units.
import type { BayCtx, BayModule } from '../types.ts'
import { block, building, condenser, face, glass, GLASS, opening, paint, slab } from './common.ts'

const CLOTH = ['#b8323c', '#d8d3c6', '#2f5e8f', '#d99a2b', '#3d7a52', '#a8477e', '#e8e4da', '#5a4a8c', '#c25a30', '#23324a']
const FRAME = '#b9bcb8'

/** One building's habits. */
function habits(c: BayCtx) {
  const r = building(c.style, 'flats')
  return {
    /** 0 upright bars, 1 bars and rails, 2 rails close set */
    grille: r.int(0, 2),
    /** how often a window's grille is boxed out, and a bay is a veranda */
    boxed: r.range(0.15, 0.55),
    veranda: r.range(0.3, 0.5),
    /** solid parapet or open rail */
    solid: r.chance(0.5),
    /** sunshade: one a window, or one running the bay */
    running: r.chance(0.35),
    shade: r.chance(0.5) ? c.style.trim : c.style.accent,
    sill: r.chance(0.6),
  }
}
type Habits = ReturnType<typeof habits>

/** Bars across x0..x1, y0..y1 at depth z. */
function bars(c: BayCtx, h: Habits, x0: number, x1: number, y0: number, y1: number, z: number) {
  const k = c.kit
  const look = paint(c, c.style.grille)
  const upright = (step: number) => {
    const n = Math.max(2, Math.round((x1 - x0) / step))
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0 - 0.028) * i) / n
      k.b.card(x, x + 0.028, y0, y1, z, look)
    }
  }
  const rails = (n: number, t: number) => {
    for (let i = 0; i <= n; i++) {
      const y = y0 + ((y1 - y0 - t) * i) / n
      k.b.card(x0, x1, y, y + t, z + 0.004, look)
    }
  }
  if (h.grille === 0) {
    upright(0.14)
    rails(2, 0.035)
  } else if (h.grille === 1) {
    upright(0.24)
    rails(4, 0.028)
  } else {
    upright(0.42)
    rails(Math.round((y1 - y0) / 0.15), 0.025)
  }
}

/** A window in an opening already cut: glass, its frame, its grille flat in the reveal or boxed out. */
function window_(c: BayCtx, h: Habits, x0: number, x1: number, y0: number, y1: number, boxed: boolean) {
  const k = c.kit
  const z = face(c, 0.14)
  glass(c, x0, x1, y0, y1, z, GLASS.home, FRAME)
  if (!k.near) {
    for (let i = 1; i < 4; i++) {
      const x = x0 + ((x1 - x0) * i) / 4
      k.b.card(x - 0.015, x + 0.015, y0, y1, z + 0.01, paint(c, c.style.grille))
    }
    if (!h.running) k.b.card(x0 - 0.1, x1 + 0.1, y1 + 0.06, y1 + 0.18, 0.04, paint(c, h.shade))
    return
  }
  // sliding leaves
  const frame = paint(c, FRAME)
  const mid = (x0 + x1) / 2
  for (const x of [x0, mid - 0.02, x1 - 0.045]) k.b.card(x, x + 0.045, y0, y1, z + 0.012, frame)
  for (const y of [y0, y1 - 0.045]) k.b.card(x0, x1, y, y + 0.045, z + 0.016, frame)
  if (boxed) {
    const out = 0.24
    const look = paint(c, c.style.grille)
    bars(c, h, x0 - 0.05, x1 + 0.05, y0 - 0.05, y1 + 0.02, out)
    for (const x of [x0 - 0.05, x1 + 0.015]) {
      // the box's cheeks and its corner posts
      k.b.box(x, x + 0.035, y0 - 0.05, y1 + 0.02, 0, out, look, ['left', 'right', 'front'])
    }
    k.b.box(x0 - 0.06, x1 + 0.06, y0 - 0.09, y0 - 0.05, 0, out + 0.01, look, ['front', 'top', 'bottom', 'left', 'right'])
    // what gets left on the ledge: pots
    const n = c.rng.int(0, 3)
    for (let i = 0; i < n; i++) {
      const x = c.rng.range(x0 + 0.1, x1 - 0.25)
      k.b.box(x, x + 0.13, y0 - 0.05, y0 + 0.1, 0.04, 0.17, paint(c, '#9a4a2c'), ['front', 'top', 'left', 'right'])
      k.b.card(x - 0.04, x + 0.17, y0 + 0.1, y0 + c.rng.range(0.18, 0.34), 0.12, paint(c, '#3f6a32'))
    }
  } else {
    bars(c, h, x0, x1, y0, y1, -0.03)
    if (h.sill) block(c, x0 - 0.06, x1 + 0.06, y0 - 0.07, y0, 0, 0.07, c.style.trim)
  }
  if (!h.running) block(c, x0 - 0.12, x1 + 0.12, y1 + 0.07, y1 + 0.15, 0, boxed ? 0.42 : 0.34, h.shade)
}

/** Washing over a line or rail: each piece a fold over the front and a little top. */
function washing(c: BayCtx, x0: number, x1: number, y: number, z: number) {
  // the pole or rail they hang over
  block(c, x0, x1, y - 0.03, y + 0.005, z - 0.035, z - 0.002, '#5d5a52', 'ftb')
  let x = x0 + c.rng.range(0, 0.3)
  while (x < x1 - 0.3) {
    const w = Math.min(x1 - x, c.rng.range(0.25, 0.75))
    const drop = c.rng.range(0.3, 0.85)
    const look = paint(c, c.rng.pick(CLOTH))
    const skew = c.rng.jitter(0.05)
    const low = c.rng.jitter(0.06)
    // shaded at the fold, and a sari's or a towel's border along the hem
    c.kit.b.quad([x + skew, y - drop, z + 0.03], [x + w + skew, y - drop + low, z + 0.03], [x + w, y, z], [x, y, z], { ...look, shade: [1, 1, 0.6, 0.6] })
    if (c.rng.chance(0.6)) c.kit.b.quad([x + skew, y - drop + 0.04, z + 0.036], [x + w + skew, y - drop + low + 0.04, z + 0.036], [x + w + skew * 0.8, y - drop + low + 0.11, z + 0.034], [x + skew * 0.8, y - drop + 0.11, z + 0.034], paint(c, c.rng.pick(CLOTH)))
    x += w + c.rng.range(0.05, 0.5)
  }
}

function windowsBay(c: BayCtx, h: Habits) {
  const w = c.width
  const y1 = 2.42
  const y0 = c.rng.chance(0.22) ? 0.55 : 1.0
  const two = w > 3.4 && c.rng.chance(0.4)
  const boxed = c.rng.chance(h.boxed)
  if (two) {
    const ww = 1.05
    const a = -w / 4 - ww / 2
    const b = w / 4 - ww / 2
    // one wall with two holes: the middle pier is laid over one wide opening
    opening(c, a, b + ww, y0, y1, 0.14)
    if (c.kit.near) c.kit.wall(a + ww, b, y0, y1, 0, c.style.surface, c.style.wall, { lit: 0 })
    else c.kit.b.card(a + ww, b, y0, y1, 0.025, paint(c, c.style.wall))
    window_(c, h, a, a + ww, y0, y1, boxed)
    window_(c, h, b, b + ww, y0, y1, boxed)
  } else {
    const ww = Math.min(w - 0.7, c.rng.pick([1.2, 1.5, 1.8, 2.1]))
    const x = c.rng.jitter((w - ww - 0.6) / 2)
    const [a, b] = [x - ww / 2, x + ww / 2]
    opening(c, a, b, y0, y1, 0.14)
    window_(c, h, a, b, y0, y1, boxed)
    // the outdoor unit beside the window, where there is room
    const room = w / 2 - Math.abs(x) - ww / 2
    const left = x > 0
    if (w / 2 + Math.abs(x) - ww / 2 > 1.0 && c.rng.chance(0.55)) condenser(c, left ? a - 0.52 : b + 0.52, c.rng.range(1.2, 1.8))
    else if (room > 0.4 && c.kit.near && c.rng.chance(0.5)) {
      // a waste pipe down the pier
      const px = left ? w / 2 - 0.22 : -w / 2 + 0.22
      c.kit.b.box(px - 0.045, px + 0.045, 0, c.height, 0, 0.1, paint(c, '#b4b1a8'), ['front', 'left', 'right'])
    }
  }
}

function verandaBay(c: BayCtx, h: Habits) {
  const k = c.kit
  const w = c.width / 2
  const [x0, x1] = [-w + 0.14, w - 0.14]
  const top = 2.72
  const deep = 0.85
  const inside = c.rng.chance(0.5) ? c.style.wall : c.style.trim
  opening(c, x0, x1, 0, top, 0)
  const caged = c.rng.chance(0.45)
  const out = 0.3
  if (k.near) {
    const dim = { lit: 0, shade: [0.55, 0.55, 0.55, 0.55] as [number, number, number, number] }
    k.wall(x0, x1, 0, top, -deep, c.style.surface, inside, { lit: 0, shade: [0.8, 0.8, 0.5, 0.5] })
    k.sheet([x0, 0, -deep], [0, 0, deep], [0, top, 0], c.style.surface, inside, dim)
    k.sheet([x1, 0, 0], [0, 0, -deep], [0, top, 0], c.style.surface, inside, dim)
    k.sheet([x0, 0.16, 0], [x1 - x0, 0, 0], [0, 0, -deep], 'plaster', '#8d887f', { lit: 0 })
    k.sheet([x0, top, -deep], [x1 - x0, 0, 0], [0, 0, deep], 'plaster', inside, dim)
  } else {
    k.b.card(x0, x1, 0.16, top, 0.015, paint(c, '#2b2826'))
  }
  // the door and the window behind
  const z = k.near ? -deep + 0.015 : 0.025
  const flip = c.rng.chance(0.5) ? 1 : -1
  const door = flip * (x1 - 0.55)
  glass(c, door - 0.42, door + 0.42, 0.16, 2.2, z, GLASS.home, FRAME)
  if (x1 - x0 > 2.2) glass(c, -door - 0.5, -door + 0.5, 1.0, 2.2, z, GLASS.home, FRAME)
  if (k.near) {
    k.b.card(door - 0.02, door + 0.02, 0.16, 2.2, z + 0.012, paint(c, FRAME))
    // washing inside, on a line under the slab
    if (c.rng.chance(0.65)) washing(c, x0 + 0.1, x1 - 0.1, c.rng.range(1.7, 2.3), -deep * 0.4)
    if (c.rng.chance(0.3)) {
      // a plastic stool or a tub
      const x = c.rng.range(x0 + 0.1, x1 - 0.5)
      k.b.box(x, x + 0.35, 0.16, 0.6, -0.5, -0.2, paint(c, c.rng.pick(['#2a62a8', '#b33a2e', '#d8d2c0'])), ['front', 'top', 'left', 'right'])
    }
  }
  // the slab carries on out under the rail
  block(c, x0 - 0.06, x1 + 0.06, -0.02, 0.18, 0, out, c.style.trim)
  const rail = 1.08
  if (h.solid) {
    const colour = c.rng.chance(0.6) ? c.style.accent : c.style.trim
    block(c, x0 - 0.04, x1 + 0.04, 0.18, rail - 0.15, out - 0.1, out - 0.02, colour)
    block(c, x0 - 0.05, x1 + 0.05, rail - 0.04, rail + 0.04, out - 0.12, out, c.style.trim)
    if (k.near) {
      const n = Math.round((x1 - x0) / 0.5)
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0 - 0.03) * i) / n
        k.b.card(x, x + 0.03, rail - 0.15, rail - 0.04, out - 0.04, paint(c, c.style.grille))
      }
    }
  } else if (k.near) {
    bars(c, { ...h, grille: 0 }, x0, x1, 0.2, rail, out - 0.05)
    block(c, x0 - 0.04, x1 + 0.04, rail, rail + 0.06, out - 0.09, out - 0.02, c.style.grille)
  } else {
    k.b.card(x0, x1, 0.18, rail, out - 0.05, paint(c, c.style.grille))
  }
  if (caged) {
    // the grille carried up to the next slab, against thieves
    if (k.near) {
      bars(c, { ...h, grille: 1 }, x0, x1, rail + 0.05, top, out - 0.05)
      for (const x of [x0 - 0.02, x1 - 0.02]) k.b.box(x, x + 0.04, 0.18, top, out - 0.09, out - 0.05, paint(c, c.style.grille), ['front', 'left', 'right'])
    } else for (let x = x0 + 0.2; x < x1; x += 0.4) k.b.card(x, x + 0.03, rail, top, out - 0.05, paint(c, c.style.grille))
  }
  if (k.near && c.rng.chance(caged ? 0.15 : 0.45)) washing(c, x0 + 0.15, x1 - 0.15, rail + 0.05, out + 0.005)
}

export const residentialFloor: BayModule = (c) => {
  const h = habits(c)
  if (c.width > 1.9 && c.role !== 'back' && c.rng.chance(h.veranda)) verandaBay(c, h)
  else windowsBay(c, h)
  slab(c, c.style.trim, 0.09, 0.14)
  if (h.running) block(c, -c.width / 2, c.width / 2, 2.72, 2.82, 0, 0.36, h.shade, 'ftblr')
}
