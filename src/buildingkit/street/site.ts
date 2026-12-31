// What stands round a building: the boundary wall and gate of a set-back plot, and the base of a raised ground
// floor with its stairs and parking ramp.
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import type { Kit, V } from '../../shopgen/kit/ctx.ts'
import { KIND } from '../../shopgen/kinds.ts'
import type { Style } from '../types.ts'
import { bars, dim, disc, flat, gateLeaf, namePlate, poster, rod, scrawl, wallAround } from './parts.ts'

const PAINT = ['#4d7a6c', '#8f443c', '#46648c', '#6f706c', '#9a6f46']
const WALL_H = 1.9
const THICK = 0.22

/** A length of the plot's wall: brick or plaster, piers along it, a coping and iron on top. */
function run(k: Kit, x0: number, x1: number, style: Style, rng: Rng, ends: { l: boolean; r: boolean }) {
  if (x1 - x0 < 0.05) return
  const [surface, colour] = style.surface === 'brick' ? (['brick', '#e3cfc2'] as const) : (['plaster', style.wall] as const)
  const len = x1 - x0
  k.wall(x0, x1, 0, WALL_H, 0, surface, colour)
  k.sheet([x1, 0, -THICK], [-len, 0, 0], [0, WALL_H, 0], surface, colour)
  if (ends.l) k.sheet([x0, 0, -THICK], [0, 0, THICK], [0, WALL_H, 0], surface, colour)
  if (ends.r) k.sheet([x1, 0, 0], [0, 0, -THICK], [0, WALL_H, 0], surface, colour)
  // the coping
  k.block(x0, x1, WALL_H, WALL_H + 0.09, -THICK - 0.03, 0.04, 'plaster', style.trim, {}, k.near ? 'flrtb' : 'ft')
  if (!k.near) return
  k.block(x0, x1, 0, 0.3, 0, 0.025, 'plaster', '#7d766a', {}, 'ft')
  const bays = Math.max(1, Math.round(len / 2.4))
  for (let i = 0; i <= bays; i++) {
    const at = Math.min(x1 - 0.14, Math.max(x0 + 0.14, x0 + (len * i) / bays))
    k.block(at - 0.14, at + 0.14, 0, WALL_H, 0, 0.05, surface, colour, {}, 'flr')
    k.block(at - 0.17, at + 0.17, WALL_H + 0.09, WALL_H + 0.17, -THICK - 0.05, 0.08, 'plaster', style.trim, {}, 'flrtb')
  }
  // the iron on the coping, with its points
  const iron = flat(style.grille)
  const n = Math.round(len / 0.15)
  for (let i = 0; i < n; i++) {
    const at = x0 + (len * (i + 0.5)) / n
    rod(k, at - 0.013, at + 0.013, WALL_H + 0.09, WALL_H + 0.45, -THICK / 2, iron, 0.026)
    k.b.quad([at - 0.035, WALL_H + 0.43, -THICK / 2 + 0.015], [at, WALL_H + 0.45, -THICK / 2 + 0.015], [at + 0.035, WALL_H + 0.43, -THICK / 2 + 0.015], [at, WALL_H + 0.53, -THICK / 2 + 0.015], iron)
  }
  rod(k, x0, x1, WALL_H + 0.34, WALL_H + 0.375, -THICK / 2 + 0.02, iron)
  // bills pasted along it, and a line or two of paint
  for (let at = x0 + 0.5; at < x1 - 0.5; at += rng.range(0.7, 1.9)) {
    if (rng.chance(0.55)) poster(k, at, rng.range(0.55, 1.05), rng.range(0.34, 0.55), rng.range(0.45, 0.65), 0.056, rng)
  }
  if (len > 2 && rng.chance(0.7)) scrawl(k, x0 + 0.3, x0 + Math.min(len - 0.3, 2.6), 1.62, 0.18, 0.058, flat(rng.pick(['#8c2b24', '#1f4d7a', '#2a2826'])), rng)
}

/** The guard's hut just inside the gate. */
function booth(k: Kit, x0: number, style: Style) {
  const [x1, z0, z1, h] = [x0 + 1.15, -1.55, -THICK - 0.04, 2.3]
  k.block(x0, x1, 0, h, z0, z1, 'plaster', style.wall, {}, 'flr')
  k.sheet([x1, 0, z0], [x0 - x1, 0, 0], [0, h, 0], 'plaster', style.wall)
  k.b.card(x0 + 0.2, x1 - 0.2, 1.25, 2.0, z1 + 0.006, dim('#2a3338', 0.3))
  // its tin roof, pitched to the back
  const tin = { ...k.surf('tin', '#8c9498', 0, 0, 1.35, 1.5), kind: KIND.surf }
  k.b.quad([x0 - 0.1, h + 0.06, z1 + 0.12], [x1 + 0.1, h + 0.06, z1 + 0.12], [x1 + 0.1, h + 0.2, z0 - 0.1], [x0 - 0.1, h + 0.2, z0 - 0.1], tin)
  k.b.card(x0 - 0.1, x1 + 0.1, h, h + 0.06, z1 + 0.12, flat('#565a5c'))
  // the gables closed under the pitch
  for (const [at, dir] of [[x0, -1], [x1, 1]]) {
    const [a, b, c, d]: V[] = [[at, h, z1], [at, h, z0], [at, h + 0.19, z0], [at, h + 0.08, z1]]
    if (dir > 0) k.b.quad(a, b, c, d, flat(style.wall))
    else k.b.quad(b, a, d, c, flat(style.wall))
  }
}

/** Along x from -width/2 to width/2, its face at z = 0, with a gate centred at `gateX`. */
export function boundaryWall(k: Kit, o: { width: number; gateX: number; gateW: number; seed: number; style: Style; booth?: boolean }) {
  const [x0, x1] = [-o.width / 2, o.width / 2]
  const rng = new Rng(hashSeed(o.seed, 'boundary'))
  const pw = 0.4
  const [g0, g1] = [o.gateX - o.gateW / 2, o.gateX + o.gateW / 2]
  run(k, x0, g0 - pw, o.style, rng, { l: true, r: false })
  run(k, g1 + pw, x1, o.style, rng, { l: false, r: true })

  // the gate posts, capped, with a globe on each
  const h = 2.45
  for (const at of [g0 - pw / 2, g1 + pw / 2]) {
    k.block(at - pw / 2, at + pw / 2, 0, h, -THICK - 0.08, 0.1, 'plaster', o.style.trim, {}, 'flr')
    k.sheet([at + pw / 2, 0, -THICK - 0.08], [-pw, 0, 0], [0, h, 0], 'plaster', o.style.trim)
    k.block(at - pw / 2 - 0.05, at + pw / 2 + 0.05, h, h + 0.12, -THICK - 0.13, 0.15, 'plaster', o.style.wall, {}, 'flrtb')
    if (k.near) k.b.lathe(at, h + 0.12, -0.1, [[0.05, 0], [0.11, 0.08], [0.11, 0.16], [0.05, 0.23]], 9, { kind: KIND.lamp, colour: '#f3e6c4' }, { soft: true })
  }
  namePlate(k, g0 - pw / 2, 1.6, pw - 0.04, 0.24, 0.122, rng)

  const colour = rng.pick(PAINT)
  const leaf = o.gateW / 2 - 0.012
  const ajar = rng.chance(0.5) ? rng.range(0.2, 0.6) : 0
  for (const dir of [1, -1] as const)
    k.b.placed(dir > 0 ? g0 : g1, 0, -0.08, dir > 0 ? ajar : 0, () => gateLeaf(k, { w: leaf, h: 2.02, dir, colour, trim: colour }))
  k.block(g0, g1, 0, 0.04, -THICK, 0.06, 'plaster', '#8d877d', {}, 't')

  if ((o.booth ?? rng.chance(0.5)) && x1 - (g1 + pw) > 1.3) booth(k, g1 + pw + 0.05, o.style)
}

const STAIR_W = 1.3
const RAMP_W = 2.8
const LANDING = 0.5

/** The steps up to a raised floor: a landing against the wall, the flight straight out from it, rails both sides. */
function flight(k: Kit, x: number, lift: number, out: number, style: Style) {
  const [x0, x1] = [x - STAIR_W / 2, x + STAIR_W / 2]
  const n = Math.max(4, Math.round(lift / 0.2))
  const rise = lift / n
  const tread = Math.min(0.27, (out - LANDING) / (n - 1))
  const end = LANDING + tread * (n - 1)
  const stone = '#bdb6a8'
  const side = '#968e81'
  k.sheet([x0, lift, LANDING], [STAIR_W, 0, 0], [0, 0, -LANDING], 'plaster', stone)
  const cheek = (za: number, zb: number, y: number) => {
    k.sheet([x0, 0, za], [0, 0, zb - za], [0, y, 0], 'plaster', side)
    k.sheet([x1, 0, zb], [0, 0, za - zb], [0, y, 0], 'plaster', side)
  }
  cheek(0, LANDING, lift)
  if (!k.near) {
    // one slope for the treads, and the triangles under it
    k.sheet([x0, 0, end + tread], [STAIR_W, 0, 0], [0, lift, -(end + tread - LANDING)], 'plaster', stone)
    for (const [at, dir] of [[x0, 1], [x1, -1]]) {
      const [a, b, c]: V[] = [[at, 0, LANDING], [at, 0, end + tread], [at, lift, LANDING]]
      const mid: V = [at, lift / 2, (LANDING + end + tread) / 2]
      const look = flat(side)
      if (dir > 0) k.b.quad(a, b, mid, c, look)
      else k.b.quad(b, a, c, mid, look)
    }
    return
  }
  k.wall(x0, x1, lift - rise, lift, LANDING, 'plaster', side)
  for (let i = 1; i < n; i++) {
    const y = lift - rise * i
    const [za, zb] = [LANDING + tread * (i - 1), LANDING + tread * i]
    k.sheet([x0, y, zb], [STAIR_W, 0, 0], [0, 0, za - zb], 'plaster', stone)
    k.wall(x0, x1, y - rise, y, zb, 'plaster', side)
    cheek(za, zb, y)
    k.b.box(x0, x1, y - 0.03, y + 0.004, zb - 0.015, zb + 0.015, flat('#d3ccbc'), ['front', 'top', 'bottom'])
  }
  // rails: posts inside the edges, so no step runs through them
  const paint = flat(style.grille)
  const rail = 0.9
  for (const at of [x0 + 0.04, x1 - 0.04]) {
    k.bar([at, lift + rail, 0.02], [at, lift + rail, LANDING], 0.055, paint)
    k.bar([at, lift + rail, LANDING], [at, rise + rail, end - tread / 2], 0.055, paint)
    for (const z of [0.06, LANDING / 2 + 0.03, LANDING - 0.04]) k.bar([at, lift, z], [at, lift + rail, z], 0.03, paint)
    for (let i = 1; i < n; i++) {
      const y = lift - rise * i
      const z = LANDING + tread * (i - 0.5)
      const top = lift + rail - (lift - rise) * ((z - LANDING) / (end - tread / 2 - LANDING))
      k.bar([at, y, z], [at, top, z], i === n - 1 ? 0.06 : 0.03, paint)
    }
    k.bar([at, lift + rail * 0.45, 0.02], [at, lift + rail * 0.45, LANDING], 0.028, paint)
    k.bar([at, lift + rail * 0.45, LANDING], [at, rise + rail * 0.45, end - tread / 2], 0.028, paint)
  }
}

/** The way down to the parking: a hump at the lip to keep the rain out, then down into the dark, between low walls. */
function ramp(k: Kit, x: number, lift: number, out: number) {
  const [x0, x1] = [x - RAMP_W / 2, x + RAMP_W / 2]
  const head = lift - 0.16
  const hump = 0.24
  const b = k.b
  const concrete = k.surf('plaster', '#8b857b', x0, 0, RAMP_W, out)
  // up from the road to the lip
  b.quad([x0, 0.012, out], [x1, 0.012, out], [x1, hump, 0], [x0, hump, 0], concrete)
  if (!k.near) {
    b.card(x0, x1, hump, head, 0, dim('#181614', 0.8))
  } else {
    // and down inside, losing the light as it goes
    const depth = 0.88
    b.quad([x0, hump, 0], [x1, hump, 0], [x1, 0.012, -depth], [x0, 0.012, -depth], { ...concrete, deep: 0.7, lit: 0, shade: [1, 1, 0.35, 0.35] })
    b.card(x0, x1, 0.012, head, -depth, dim('#121110', 0.95))
    b.quad([x0, 0, 0], [x0, 0, -depth], [x0, head, -depth], [x0, head, 0], dim('#57514a', 0.75))
    b.quad([x1, 0, -depth], [x1, 0, 0], [x1, head, 0], [x1, head, -depth], dim('#57514a', 0.75))
    b.quad([x0, head, -depth], [x1, head, -depth], [x1, head, 0], [x0, head, 0], dim('#34302b', 0.9))
    // the grooves that give tyres a grip, and the drain at the lip
    for (let z = 0.2; z < out - 0.05; z += 0.17) {
      const y = (a: number) => hump + (0.012 - hump) * (a / out)
      b.quad([x0 + 0.12, y(z + 0.035) + 0.004, z + 0.035], [x1 - 0.12, y(z + 0.035) + 0.004, z + 0.035], [x1 - 0.12, y(z) + 0.004, z], [x0 + 0.12, y(z) + 0.004, z], flat('#5b564f'))
    }
    b.box(x0, x1, hump - 0.02, hump + 0.012, -0.03, 0.09, flat('#2b2a28'), ['front', 'top'])
  }
  // black and yellow over the mouth
  const n = 14
  for (let i = 0; i < n; i++) b.card(x0 + (RAMP_W * i) / n, x0 + (RAMP_W * (i + 1)) / n, head, lift - 0.02, 0.012, flat(i % 2 ? '#1f1e1b' : '#c9a227'))
  // the low walls, their tops falling with the road
  for (const [a, c] of [[x0 - 0.22, x0], [x1, x1 + 0.22]]) {
    const [hi, lo] = [0.6, 0.28]
    b.quad([a, hi, 0], [a, lo, out], [c, lo, out], [c, hi, 0], flat('#c3bcae'))
    k.wall(a, c, 0, lo, out, 'plaster', '#aaa396')
    b.quad([a, 0, 0], [a, 0, out], [a, lo, out], [a, hi, 0], flat('#968e81'))
    b.quad([c, 0, out], [c, 0, 0], [c, hi, 0], [c, lo, out], flat('#968e81'))
    if (k.near) b.card(a + 0.03, c - 0.03, 0.06, 0.2, out + 0.006, flat('#c9a227'))
  }
}

/**
 * The plinth under a raised street side, y from 0 to `lift`, its face at z = 0: steps up to the floor at each of
 * `stairs`, and a ramp down to parking centred at `rampX` when there is one. `out` is how far the steps and ramp may
 * reach from the face.
 */
export function raisedBase(k: Kit, o: { width: number; lift: number; stairs: number[]; rampX: number | null; style: Style; out?: number }) {
  const [x0, x1] = [-o.width / 2, o.width / 2]
  const out = o.out ?? 2.2
  const { lift, rampX } = o
  const colour = '#a39d92'
  if (rampX === null) k.wall(x0, x1, 0, lift, 0, 'plaster', colour)
  else wallAround(k, { x0, x1, y1: lift, hole: { x0: rampX - RAMP_W / 2, x1: rampX + RAMP_W / 2, y1: lift - 0.16 }, surface: 'plaster', colour })
  // the slab's edge, a little proud, broken where the ramp's stripes run
  const cuts: [number, number][] = rampX === null ? [[x0, x1]] : [[x0, rampX - RAMP_W / 2], [rampX + RAMP_W / 2, x1]]
  for (const [a, b] of cuts) if (b - a > 0.02) k.block(a, b, lift - 0.12, lift, 0, 0.05, 'plaster', o.style.trim, {}, k.near ? 'fbtlr' : 'ft')

  // each flight keeps inside the width and clear of the ramp and of the flight before it
  const taken: [number, number][] = rampX === null ? [] : [[rampX - RAMP_W / 2 - 0.22, rampX + RAMP_W / 2 + 0.22]]
  const room = STAIR_W / 2 + 0.02
  for (const want of o.stairs) {
    const clear = (x: number) => x - room >= x0 - 0.05 && x + room <= x1 + 0.05 && taken.every(([a, b]) => x + room <= a || x - room >= b)
    const tries = [want, ...taken.flatMap(([a, b]) => [a - room, b + room]), x0 + room, x1 - room]
    const x = tries.filter(clear).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0]
    if (x === undefined) continue
    taken.push([x - room, x + room])
    flight(k, x, lift, out, o.style)
  }
  if (rampX !== null) ramp(k, rampX, lift, Math.min(out, 1.9))

  if (!k.near) return
  // vents to the basement and bills along the plinth
  const rng = new Rng(hashSeed(Math.round(o.width * 100), 'base'))
  for (let x = x0 + 0.7; x < x1 - 0.7; x += 1.7) {
    if (taken.some(([a, b]) => x + 0.35 > a && x - 0.35 < b)) continue
    if (rng.chance(0.5)) {
      k.b.card(x - 0.3, x + 0.3, lift * 0.45, lift * 0.72, 0.006, flat('#1c1a18'))
      bars(k, x - 0.3, x + 0.3, lift * 0.45, lift * 0.72, 0.022, flat(o.style.grille), 0.1)
      disc(k, x, lift * 0.2, 0.05, 0.007, flat('#4a4238'), 8)
    } else poster(k, x, rng.range(0.35, 0.6), 0.45, 0.55, 0.008, rng)
  }
}
