// What the mobile, hardware and glass-front shops share: the seeded frontage, the bay's shell and closed room, and
// the Studio row that wraps bays in a plain building. Metres, x centred on the bay, z = 0 the facade.
import type * as T from 'three'
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import { SHOP_H, type ShopKit } from '../../buildingkit/types.ts'
import type { ShopArt } from '../assets'
import { Builder } from '../build.ts'
import type { SignPlan } from '../layout.ts'
import { SIGN_COLOURS } from '../names.ts'
import type { ShopSurfaces } from '../shared'
import { front, type SignRect } from './assemble.ts'
import { INSIDE } from './back.ts'
import { createKit, type Kit, type Look, type TargetMeta } from './ctx.ts'
import { centres, ROOM_Z, STEP_FRONT, type KitShop } from './plan.ts'
import { tubeFitting } from './shell.ts'

export type TradeLayout = 'mobile' | 'hardware' | 'glassfront'

export interface SignWords {
  bn: string
  en: string
  line: string
  lines: string[]
}

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** A shuffle that draws the same numbers in every engine. */
export function shuffled<T>(rng: Rng, list: readonly T[]): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const WALLS = ['#e1ddd7', '#e7dcc4', '#cfd9dc', '#cfd8c4', '#e4ccc4', '#d9c08c', '#c9c6c0', '#b9cbd6']
const SHUTTERS = ['#c4c6c4', '#3f74a8', '#3f8a5e', '#a8503f', '#d0a63a', '#2f8890', '#8a8f96']
const TIN = [['#d2d3d3', '#d0d1d1', '#d5d3d0', '#dbc9bf'], ['#c3d2dc', '#bccbd6', '#d0d1d1'], ['#d8c3b4', '#c9b3a4', '#d5d3d0']]

/** The frontage every one of these trades starts from: shell, awning, shutter and board; no goods. */
export function planBase(trade: TradeLayout, seed: number, width: number, words: (rng: Rng) => SignWords, frames: KitShop['frame'][]): KitShop {
  const rng = new Rng(hashSeed(trade, seed))
  const age = rng.next()
  const pier = rng.range(0.11, 0.2)
  const half = width / 2
  const [openL, openR] = [-half + pier, half - pier]
  const openTop = rng.range(2.24, 2.4)
  const step = 0.22
  const roll = rng.next()
  const state = roll < 0.82 ? 'open' : roll < 0.92 ? 'half' : 'closed'
  const kind = rng.pick(['tin', 'tin', 'slab', 'slab', 'none'] as const)
  const out = kind === 'slab' ? rng.range(0.28, 0.42) : rng.range(0.45, 0.6)
  const lipY = openTop + 0.08 + rng.range(0, 0.03)
  const wallY = lipY + rng.range(0.16, 0.22)
  const signY = kind === 'tin' ? wallY + 0.06 : kind === 'slab' ? lipY + 0.14 : openTop + 0.08
  const signH = Math.min(rng.range(0.66, 0.9), SHOP_H - 0.1 - signY)
  const [bg, fg, accent] = rng.pick(SIGN_COLOURS[trade])
  const painter = rng.next()
  const sign: SignPlan = {
    layout: trade,
    x: 0,
    y: signY,
    w: openR - openL + 0.1,
    h: signH,
    ...words(rng),
    bg,
    fg,
    accent,
    // some are brushed onto the wall by a sign painter, with no board
    painted: painter < 0.17 ? (painter < 0.11 ? 'panel' : 'bare') : undefined,
    lightbox: painter > 0.7,
    fade: age * 0.65,
    seed: rng.int(1, 1e6),
  }
  const tube = (side: number, z: number) => ({ kind: 'tube' as const, x: ((openR - openL) / 4) * side, y: openTop - 0.02, z, len: Math.min(1.1, (openR - openL) * 0.4), power: rng.range(1.0, 1.35), colour: rng.pick(['#e4efff', '#f2f7ff', '#e9fff4', '#fff2da']) })
  return {
    seed: (seed % 9973) / 9973,
    width,
    height: SHOP_H,
    state,
    age: { wear: 0.35 + age * 1.3, weather: 0.4 + age * 1.6 },
    openL,
    openR,
    openTop,
    step,
    wall: rng.pick(WALLS),
    upper: rng.chance(0.3) ? { surface: 'brick', colour: '#e8ddd7' } : { surface: 'plaster', colour: rng.pick(WALLS) },
    frame: rng.pick(frames),
    post: null,
    gap: [0, 0],
    sign,
    awning: { kind, wallY, lipY, out, tints: rng.pick(TIN) },
    shutter: state === 'open' ? null : { colour: rng.pick(SHUTTERS), y0: state === 'closed' ? step : openTop - rng.range(0.55, 0.75) },
    room: { bays: [] },
    counter: null,
    jars: [],
    strips: [],
    goods: [],
    lamps: state === 'closed' ? [] : [tube(-1, -0.3), tube(1, -0.3), { kind: 'bulb', x: rng.jitter(width * 0.25), y: 2.0, z: 1.45, len: 0, power: 0.85, colour: '#fff0dc' }],
  }
}

/** The bay face: the wall round the opening up to SHOP_H, the step, then frame, awning, shutter and board. */
export function bayShell(k: Kit, s: KitShop, rect: SignRect) {
  const [x0, x1] = [-s.width / 2, s.width / 2]
  const mid = s.sign.y + s.sign.h
  k.wall(x0, s.openL, 0, mid, 0, 'plaster', s.wall)
  k.wall(s.openR, x1, 0, mid, 0, 'plaster', s.wall)
  k.wall(s.openL, s.openR, s.openTop, mid, 0, 'plaster', s.wall)
  k.wall(x0, x1, mid, SHOP_H, 0, s.upper.surface, s.upper.colour)
  k.block(x0, x1, 0, s.step, -0.9, STEP_FRONT, 'plaster', '#d2d0cb', {}, 'ftlr')
  front(k, s, rect)
}

/**
 * The closed room behind the opening: `key`'s picture across the back and down both sides at its own scale, and a
 * dark ceiling. `colour` tints the pictures.
 */
export function pictureRoom(k: Kit, s: KitShop, key: string, colour = '#eeebe4') {
  const { b, flat, pic, sub } = k
  const { openL, openR, step } = s
  const top = s.openTop + 0.04
  const look: Look = { ...INSIDE, deep: 0.3, colour }
  const shelf = (from: number, to: number, flip: boolean, tint = colour) => pic(flip ? sub(key, to, 0, from, 1) : sub(key, from, 0, to, 1), { ...look, colour: tint })
  // metres the whole picture covers at this height; every crop keeps that scale
  const full = ((top - step) * k.meta.items[key].w) / k.meta.items[key].h
  const bays = Math.ceil((openR - openL) / full)
  const wide = (openR - openL) / bays
  const frac = wide / full
  const off = (s.seed * 7.31) % 1
  for (let i = 0; i < bays; i++) {
    const from = (1 - frac) * ((off + i * 0.43) % 1)
    b.card(openL + wide * i, openL + wide * (i + 1), step, top, ROOM_Z, shelf(from, from + frac, (i + Math.round(s.seed * 100)) % 2 === 1))
  }
  const deep = Math.min(1, (-0.08 - ROOM_Z) / full)
  const start = (1 - deep) * off
  const side = shelf(start, start + deep, false, '#c9c6be')
  b.quad([openL, step, -0.08], [openL, step, ROOM_Z], [openL, top, ROOM_Z], [openL, top, -0.08], side)
  b.quad([openR, step, ROOM_Z], [openR, step, -0.08], [openR, top, -0.08], [openR, top, ROOM_Z], side)
  b.quad([openL, top, ROOM_Z], [openR, top, ROOM_Z], [openR, top, -0.02], [openL, top, -0.02], flat('#4e4b45', INSIDE))
}

export function tubes(k: Kit, s: KitShop) {
  for (const lamp of s.lamps) if (lamp.kind === 'tube') tubeFitting(k, lamp, lamp.len / 2)
}

/** A pasted or hung picture leaning by `tilt` about its own middle, facing the street. */
export function leaning(k: Kit, x: number, y: number, z: number, w: number, h: number, tilt: number, look: Look) {
  const [c, s] = [Math.cos(tilt), Math.sin(tilt)]
  const at = (u: number, v: number): [number, number, number] => [x + (u * w * c - v * h * s) / 2, y + (u * w * s + v * h * c) / 2, z]
  k.b.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), look)
}

/** A picture's height over its width. */
export const aspect = (k: Kit, key: string) => k.meta.items[key].h / k.meta.items[key].w

/** A row of shops of one trade, their widths seeded between the kit's own. */
export function planRow<P>(kit: { minW: number; maxW: number; plan(seed: number, width: number): P }, trade: string, seed: number, count: number): P[] {
  return Array.from({ length: count }, (_, i) => {
    const s = hashSeed(`${trade}-row`, seed, i)
    const rng = new Rng(hashSeed('width', s))
    const width = Math.round(rng.range(kit.minW, Math.min(kit.maxW, kit.minW + 1.8)) * 20) / 20
    return kit.plan(s, width)
  })
}

/** Bays side by side in a plain building of their own: a storey above, a ledge between, and the volume closed. */
export function buildKitRow<P extends KitShop>(shop: ShopKit<P>, meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, shops: P[], rects: SignRect[], lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(art.meta)
  const k = createKit(b, meta, shared, lod)
  const at = centres(shops)
  const tops = shops.map((s) => SHOP_H + 0.7 + (Math.floor(s.seed * 977) % 9) * 0.09)
  shops.forEach((s, i) => {
    b.unit = i
    b.seed = s.seed
    b.shift = at[i]
    const [x0, x1, H] = [-s.width / 2, s.width / 2, tops[i]]
    const [left, right] = [tops[i - 1] ?? 0, tops[i + 1] ?? 0]
    k.wall(x0, x1, SHOP_H, H, 0, s.upper.surface, s.upper.colour)
    k.block(x0, x1, SHOP_H - 0.05, SHOP_H + 0.05, 0, 0.09, 'plaster', '#c9c4ba', {}, `ftb${i === 0 ? 'l' : ''}${i === shops.length - 1 ? 'r' : ''}`)
    k.block(x0, x1, H - 0.09, H, 0, 0.08, s.upper.surface, s.upper.colour, {}, `ftb${left < H - 0.001 ? 'l' : ''}${right < H - 0.001 ? 'r' : ''}`)
    b.box(x0, x1, 0, H, -5, 0, k.flat('#8a857a'), ['back', 'top'])
    if (H > left) k.sheet([x0, left, -5], [0, 0, 5], [0, H - left, 0], 'plaster', s.wall)
    if (H > right) k.sheet([x1, right, 0], [0, 0, -5], [0, H - right, 0], 'plaster', s.wall)
    // the back of the bay below, so nothing is seen through between the room and the rear
    shop.build(k, s, rects[i])
  })
  return b.build()
}
