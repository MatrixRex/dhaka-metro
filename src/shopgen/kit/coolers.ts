// The two coolers a Dhaka grocery puts out: the ice cream chest under curved sliding glass, and the upright drinks
// cooler with a glass door. Neither glass is drawn: what is behind it lies open inside the frame.
import type { Kit, Look, V } from './ctx.ts'

const GREY = '#565b60'
const DARK = '#35383b'
// Their pictures are clean product shots and both stand out on the pavement, so they are dusted down and the shop's
// lamps barely reach them. What is inside shows a little brighter, and after dark it glows.
const OUT: Look = { colour: '#b9b4ab', lit: 0.3 }
const INSIDE: Look = { inner: 'cool', colour: '#cbc6bd', lit: 0.4 }

export interface Cooler {
  /** left and right, back and front */
  x0: number
  x1: number
  z0: number
  z1: number
  /** 0 the maker's colour; 4 and 5 recolour the ice cream chest, 6 and 7 the drinks cooler */
  tint: number
  /** the floor it stands on and, for the drinks cooler, how tall it is */
  y?: number
  top?: number
}

/** The door's opening in the drinks cooler's front picture, as fractions from its left and top. */
const DOOR = { u0: 0.071, u1: 0.929, v0: 0.162, v1: 0.817 }

export function icebox(k: Kit, o: Cooler) {
  const { b, near } = k
  const { x0, x1, z0, z1, tint } = o
  const [foot, lip, high, rim] = [0.09, 0.7, 0.87, 0.055]
  const wrap = (key: string) => k.pic(k.sub(key), { ...OUT, tint })
  const grey: Look = k.flat(GREY, { lit: OUT.lit })
  const dark: Look = k.flat(DARK, { lit: OUT.lit })
  if (near) for (const x of [x0 + 0.07, x1 - 0.07]) for (const z of [z0 + 0.08, z1 - 0.08]) b.box(x - 0.03, x + 0.03, 0, foot, z - 0.035, z + 0.035, dark, ['front', 'left', 'right'])
  else b.box(x0 + 0.05, x1 - 0.05, 0, foot, z0 + 0.05, z1 - 0.05, dark, ['front', 'left', 'right'])
  b.box(x0, x1, foot, lip, z0, z1, wrap('icebox_front'), ['front', 'back'])
  b.box(x0, x1, foot, lip, z0, z1, wrap('icebox_side'), ['left', 'right'])
  b.box(x0, x1, lip, lip + 0.05, z1 - rim, z1, grey, ['front', 'top'])
  b.box(x0, x1, lip, high, z0, z0 + rim, grey, ['front', 'top', 'back', 'left', 'right'])
  // the lid's frame climbs in a curve from the front rail to the back
  const n = near ? 6 : 1
  const at = (i: number): [number, number] => [z1 - ((z1 - z0 - rim) * i) / n, lip + 0.05 + (high - lip - 0.05) * Math.sin((i / n) * (Math.PI / 2))]
  // the curve's own normal, so the panes and rails shade as one bend rather than as flats
  const normal = (i: number): V => {
    const [up, along] = [z1 - z0 - rim, (high - lip - 0.05) * (Math.PI / 2) * Math.cos((i / n) * (Math.PI / 2))]
    const l = Math.hypot(up, along)
    return [0, up / l, along / l]
  }
  for (let i = 0; i < n; i++) {
    const [za, ya] = at(i)
    const [zb, yb] = at(i + 1)
    const bend = [normal(i), normal(i), normal(i + 1), normal(i + 1)]
    // the ice cream seen through the panes: just under the frame, following its curve
    const sink = 0.035
    b.quad([x0 + rim, ya - sink, za], [x1 - rim, ya - sink, za], [x1 - rim, yb - sink, zb], [x0 + rim, yb - sink, zb], k.pic(k.sub('icebox_top', 0, 1 - (i + 1) / n, 1, 1 - i / n), INSIDE), bend)
    const rail = (xa: number, xb: number) => b.quad([xa, ya, za], [xb, ya, za], [xb, yb, zb], [xa, yb, zb], grey, bend)
    rail(x0, x0 + rim)
    rail(x1 - rim, x1)
    // the cheeks under the outer rails, outside and in
    const left = (x: number) => b.quad([x, lip, zb], [x, lip, za], [x, ya, za], [x, yb, zb], grey)
    const right = (x: number) => b.quad([x, lip, za], [x, lip, zb], [x, yb, zb], [x, ya, za], grey)
    left(x0)
    right(x1)
    if (near) {
      right(x0 + rim)
      left(x1 - rim)
    }
  }
}

export function drinksCooler(k: Kit, o: Cooler) {
  const { b, near } = k
  const { x0, x1, z0, z1, tint } = o
  const [y, deep] = [o.y ?? 0, 0.06]
  const [foot, top] = [y + 0.07, y + (o.top ?? 1.86)]
  const grey: Look = k.flat(GREY, { lit: OUT.lit })
  b.box(x0 + 0.04, x1 - 0.04, y, foot, z0 + 0.04, z1 - 0.04, k.flat(DARK, { lit: OUT.lit }), ['front', 'left', 'right'])
  b.box(x0, x1, foot, top, z0, z1, k.pic(k.sub('cooler_side'), { ...OUT, tint }), ['left', 'right'])
  b.box(x0, x1, foot, top, z0, z1, grey, ['top', 'back'])
  const [a, c] = [x0 + (x1 - x0) * DOOR.u0, x0 + (x1 - x0) * DOOR.u1]
  const [hi, lo] = [top - (top - foot) * DOOR.v0, top - (top - foot) * DOOR.v1]
  // a little over the opening each way, so no gap shows at a slant
  b.card(a - 0.008, c + 0.008, lo - 0.008, hi + 0.008, z1 - deep, k.pic(k.sub('cooler_inside'), INSIDE))
  b.card(x0, x1, foot, top, z1, k.cut(k.sub('cooler_front', 0.006, 0.004, 0.994, 0.996), { ...OUT, tint }))
  if (!near) return
  const back = z1 - deep
  const quad = (p: V, q: V, r: V, s: V) => b.quad(p, q, r, s, grey)
  quad([a, lo, z1], [a, lo, back], [a, hi, back], [a, hi, z1])
  quad([c, lo, back], [c, lo, z1], [c, hi, z1], [c, hi, back])
  quad([a, lo, z1], [c, lo, z1], [c, lo, back], [a, lo, back])
  quad([a, hi, back], [c, hi, back], [c, hi, z1], [a, hi, z1])
}
