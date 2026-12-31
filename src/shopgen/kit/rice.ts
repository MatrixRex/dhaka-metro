// What a rice hotel has: the cash counter out front, and inside it tables with their jugs, plastic stools, a hand
// basin and the folded grille gates.
import type { Kit, Look } from './ctx.ts'
import { trestle } from './food.ts'

const steel = (k: Kit, extra: Look = {}) => k.pic(k.sub('case_alu', 0.1, 0.2, 0.9, 0.8), { lit: 0.45, colour: '#a9acae', ...extra })

/** A writing desk used as the counter: a cupboard on the left, open legs on the right, a checked cloth on top. */
export function cashDesk(k: Kit, o: { x0: number; x1: number; z0: number; z1: number; floor: number; top: number }) {
  const { b, near, block, pic, sub } = k
  const { x0, x1, z0, z1, floor, top } = o
  const wood = '#c08a58'
  const lit: Look = { lit: 0.5 }
  const split = x0 + (x1 - x0) * 0.4
  block(x0, split, floor + 0.06, top - 0.03, z0, z1, 'timber', wood, lit, 'flr')
  const t = 0.045
  for (const x of [x0, split - t, x1 - t]) block(x, x + t, floor, x === x1 - t ? top - 0.03 : floor + 0.06, z1 - t, z1, 'timber', wood, lit, 'flr')
  if (near) {
    block(x1 - t, x1, floor, top - 0.03, z0, z0 + t, 'timber', wood, lit, 'flr')
    block(split, x1 - t, top - 0.11, top - 0.03, z1 - 0.03, z1 - 0.01, 'timber', wood, lit, 'ft')
    block(split, x1 - t, floor + 0.1, floor + 0.14, z0 + 0.06, z0 + 0.09, 'timber', wood, lit, 'ft')
  }
  block(x0, x1, top - 0.03, top, z0, z1, 'timber', wood, lit, 'flrtb')
  // the cloth: flat on top, hanging a little over the front and ends, its hem not quite level
  const e = 0.012
  const y = top + 0.004
  const cloth = (fx0: number, fy0: number, fx1: number, fy1: number, colour = '#c9c2b4') => pic(sub('check_cloth', fx0, fy0, fx1, fy1), { lit: 0.5, colour })
  b.quad([x0 - e, y, z1 + e], [x1 + e, y, z1 + e], [x1 + e, y, z0 - e], [x0 - e, y, z0 - e], cloth(0, 0, 1, 0.75))
  const n = near ? 4 : 1
  const drop = [0.09, 0.065, 0.1, 0.075, 0.115]
  for (let i = 0; i < n; i++) {
    const [a, c] = [i / n, (i + 1) / n]
    const [xa, xc] = [x0 - e + (x1 - x0 + e * 2) * a, x0 - e + (x1 - x0 + e * 2) * c]
    b.quad([xa, y - drop[i], z1 + e + 0.006], [xc, y - drop[i + 1], z1 + e + 0.006], [xc, y, z1 + e], [xa, y, z1 + e], cloth(a, 0.75, c, 1, '#b9b2a4'))
  }
  for (const [x, dir] of [[x0 - e, -1], [x1 + e, 1]] as const) {
    const [za, zc] = dir < 0 ? [z0 - e, z1 + e] : [z1 + e, z0 - e]
    b.quad([x + dir * 0.006, y - 0.07, za], [x + dir * 0.006, y - (dir < 0 ? drop[0] : drop[n]), zc], [x, y, zc], [x, y, za], cloth(0, 0.75, 0.6, 1, '#a59e92'))
  }
}

/** A dining table on thin legs with its bench or benches; `jug` sets a jug and glasses at that spot. */
export function diningTable(k: Kit, o: { x0: number; x1: number; z0: number; z1: number; floor: number; extra: Look; jug?: [number, number] }) {
  const { b, near } = k
  const { x0, x1, z0, z1, floor, extra } = o
  const top = floor + 0.7
  trestle(k, { x0, x1, z0, z1, floor, top, colour: '#c3a078', extra })
  if (!o.jug || !near) return
  const [x, z] = o.jug
  b.lathe(x, top, z, [[0.085, 0], [0.095, 0.012]], 10, steel(k, extra), { cap: { colour: '#7c7f81', lit: 0.4 } })
  b.lathe(x - 0.025, top + 0.012, z - 0.02, [[0.042, 0], [0.065, 0.065], [0.032, 0.14], [0.045, 0.175]], 8, steel(k, extra), { soft: true })
  for (const [dx, dz] of [[0.052, 0.018], [0.022, 0.058]]) b.lathe(x + dx, top + 0.012, z + dz, [[0.024, 0], [0.03, 0.085]], 6, steel(k, extra))
}

/** A moulded plastic stool. */
export function stool(k: Kit, x: number, floor: number, z: number, colour: string, extra: Look) {
  const { b, near, bar } = k
  const look: Look = { ...extra, colour, lit: 0.35 }
  const top = floor + 0.46
  const [s, f] = [0.13, 0.165]
  b.box(x - s, x + s, top - 0.06, top, z - s, z + s, look, ['front', 'left', 'right', 'top'])
  if (near) b.quad([x - s * 0.7, top + 0.002, z + s * 0.7], [x + s * 0.7, top + 0.002, z + s * 0.7], [x + s * 0.7, top + 0.002, z - s * 0.7], [x - s * 0.7, top + 0.002, z - s * 0.7], { ...look, colour: '#a5a39b' })
  else b.box(x - f, x + f, floor, top - 0.06, z, z + 0.03, look, ['front'])
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) bar([x + i * f, floor, z + j * f], [x + i * (s - 0.025), top - 0.05, z + j * (s - 0.025)], 0.035, look)
}

/** The wash basin on the back wall with its tap and drain hose. `y` is the rim. */
export function basin(k: Kit, x: number, y: number, wallZ: number, floor: number, extra: Look) {
  const { b, near, bar } = k
  const white: Look = { ...extra, colour: '#cfccc0', lit: 0.55 }
  const z = wallZ + 0.13
  b.lathe(x, y - 0.12, z, [[0.07, 0], [0.15, 0.07], [0.165, 0.12]], near ? 12 : 6, white, { squash: 0.75, soft: true, cap: { ...white, colour: '#8d8b83' } })
  if (!near) return
  bar([x + 0.07, y, wallZ], [x + 0.07, y + 0.08, wallZ + 0.07], 0.022, { colour: '#8d9092', lit: 0.5 })
  bar([x, y - 0.11, z], [x + 0.04, floor, wallZ + 0.05], 0.035, { ...extra, colour: '#6d6f70' })
}

/** A grille gate folded back against the side of the opening: its upright bars side by side. */
export function foldedGate(k: Kit, o: { x0: number; x1: number; y0: number; y1: number; z: number }) {
  const { b, near, block } = k
  const { x0, x1, y0, y1, z } = o
  const dark: Look = { colour: '#2b251f', lit: 0.3 }
  b.card(x0, x1, y0, y1, z - 0.04, dark)
  const bars = near ? 4 : 2
  const step = (x1 - x0) / bars
  for (let i = 0; i < bars; i++) block(x0 + step * i + step * 0.2, x0 + step * i + step * 0.75, y0, y1, z - 0.03, z + (i % 2) * 0.012, 'tin', '#7d6a5a', {}, near ? 'flr' : 'f')
  if (near) for (const f of [0.08, 0.5, 0.92]) block(x0, x1, y0 + (y1 - y0) * f, y0 + (y1 - y0) * f + 0.03, z, z + 0.022, 'tin', '#66564a', {}, 'ft')
}
