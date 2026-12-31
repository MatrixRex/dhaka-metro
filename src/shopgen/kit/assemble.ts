// Builds planned shops side by side into one geometry per level of detail, from the kit's modules.
import type * as T from 'three'
import type { ShopArt } from '../assets'
import { Builder } from '../build.ts'
import { KIND } from '../kinds.ts'
import type { ShopSurfaces } from '../shared'
import { backWall, INSIDE, roomSides } from './back.ts'
import { drinksCooler, icebox } from './coolers.ts'
import { counterFront, counterTop, shopJar } from './counter.ts'
import { createKit, type Kit, type TargetMeta } from './ctx.ts'
import { boxed, flourSack, lpg, riceOrLentil, waterJug, waterPack } from './front.ts'
import { strip } from './hanging.ts'
import { BAY_DEPTH, SHOP_H } from '../../buildingkit/types.ts'
import { centres, COUNTER_Z, ROOM_Z, STEP_FRONT, type Good, type KitShop } from './plan.ts'
import { awningTimber, bulbFitting, frame, frontWall, shutter, signboard, slabAwning, tinAwning, tubeFitting } from './shell.ts'

export type SignRect = [number, number, number, number]

const BACK = -5

/** Walls, step and what closes the volume; `left` and `right` are the neighbours' heights, 0 for none. */
export function shell(k: Kit, s: KitShop, left: number, right: number) {
  const { b, flat, block, sheet } = k
  const [x0, x1, H] = [-s.width / 2, s.width / 2, s.height]
  const mid = s.sign.y + s.sign.h
  const paint = { surface: 'plaster' as const, colour: s.wall }
  frontWall(k, { x0, x1, openL: s.openL, openR: s.openR, openTop: s.openTop, mid, top: H, left: paint, right: paint, over: paint, band: s.upper })
  // ledge along the top; its ends show only above a lower neighbour
  block(x0, x1, H - 0.09, H, 0, 0.08, s.upper.surface, s.upper.colour, {}, `ftb${left < H - 0.001 ? 'l' : ''}${right < H - 0.001 ? 'r' : ''}`)
  b.box(x0, x1, 0, H, BACK, 0, flat('#8a857a'), ['back', 'top'])
  if (H > left) sheet([x0, left, BACK], [0, 0, -BACK], [0, H - left, 0], 'plaster', s.wall)
  if (H > right) sheet([x1, right, 0], [0, 0, BACK], [0, H - right, 0], 'plaster', s.wall)
  block(x0, x1, 0, s.step, -0.9, STEP_FRONT, 'plaster', '#d2d0cb', {}, `ft${left ? '' : 'l'}${right ? '' : 'r'}`)
}

export function front(k: Kit, s: KitShop, rect: SignRect) {
  const { sign, openL, openR, openTop, step } = s
  const half = s.width / 2
  const [u0, v0, u1, v1] = rect
  const [sx0, sx1, sy0, sy1] = [sign.x - sign.w / 2, sign.x + sign.w / 2, sign.y, sign.y + sign.h]
  const face = { kind: KIND.sign, tile: [u0, v1, u1, v0] as [number, number, number, number], data: sign.fade, tint: sign.painted ? 2 : sign.lightbox ? 1 : 0, seed: (sign.seed % 991) / 991 }
  // paint on the wall itself: nothing stands off it, and it keeps the wall's own seed so the same runs cross both
  if (sign.painted) k.b.card(sx0, sx1, sy0, sy1, 0.004, { ...face, seed: undefined })
  else signboard(k, { x0: sx0, x1: sx1, y0: sy0, y1: sy1, z: 0.09, face, sides: k.flat('#4b4d50') })
  frame(k, {
    lintel: { x0: openL - 0.05, x1: openR + 0.05, y0: openTop, y1: openTop + 0.06 },
    jambs: [{ x0: openL, x1: openL + 0.07 }, { x0: openR - 0.07, x1: openR }],
    y0: step, y1: openTop, colour: s.frame.colour, jambColour: s.frame.colour, surface: s.frame.surface,
  })
  if (s.post !== null) k.block(s.post - 0.055, s.post + 0.055, step, openTop, -0.09, 0.02, s.frame.surface, s.frame.colour, {}, 'flr')
  if (s.shutter) {
    shutter(k, { x0: openL, x1: openR, y0: s.shutter.y0, y1: openTop, z: -0.05, colour: s.shutter.colour })
    // the roll it winds onto
    if (k.near && s.state === 'half') k.b.box(openL, openR, openTop - 0.13, openTop, -0.15, -0.055, { colour: '#6f7174', lit: 0.5 }, ['front', 'bottom'])
  }

  const a = s.awning
  const [x0, x1] = [-half + 0.02, half - 0.02]
  if (a.kind === 'tin') {
    tinAwning(k, { x0, x1, wallY: a.wallY, lipY: a.lipY, out: a.out, tints: a.tints })
    const braceAt = (a.out - 0.1) * 0.75
    // the brace stays about as long as it reaches
    const braceFoot = a.lipY - braceAt
    awningTimber(k, { x0, x1, wallY: a.wallY, lipY: a.lipY, out: a.out, rafters: [], braces: [x0 + 0.24, x1 - 0.24], braceFoot, braceAt })
  } else if (a.kind === 'slab') slabAwning(k, { x0, x1, y: a.lipY, out: a.out, colour: s.wall })
}

function room(k: Kit, s: KitShop) {
  const { pic, sub } = k
  const top = s.openTop + 0.04
  backWall(k, {
    floor: s.step, top, z: ROOM_Z,
    bays: s.room.bays.map((bay) => ({
      x0: bay.x0,
      x1: bay.x1,
      look: pic(sub('shelves', bay.crop[0], 0.09, bay.crop[0] + bay.crop[1], 0.8), { ...INSIDE, colour: bay.colour }),
    })),
  })
  roomSides(k, { openL: s.openL, openR: s.openR, floor: s.step, top, room: ROOM_Z, front: -0.08, ceilingFront: -0.02 })
}

function counter(k: Kit, s: KitShop) {
  const c = s.counter
  if (!c) return
  const { surface, colour } = s.frame
  const [y0, y1] = [s.step, c.top - 0.035]
  for (const p of c.panels) counterFront(k, { x0: p.x0, x1: p.x1, y0, y1, z: COUNTER_Z, key: p.key, stock: p.stock, surface, colour, boards: s.frame.boards })
  for (const [a, b] of c.runs) {
    // an end standing free of the jambs shows its side
    const [left, right] = [a > s.openL + 0.01, b < s.openR - 0.01]
    counterTop(k, { x0: a, x1: b, y0: y1, y1: c.top, back: -0.5, front: COUNTER_Z + 0.02, surface, colour, faces: `ftb${left ? 'l' : ''}${right ? 'r' : ''}` })
    if (left) k.block(a, a + 0.03, y0, y1, -0.5, COUNTER_Z, surface, colour, { deep: 0.15 }, 'fl')
    if (right) k.block(b - 0.03, b, y0, y1, -0.5, COUNTER_Z, surface, colour, { deep: 0.15 }, 'fr')
  }
  for (const jar of s.jars) shopJar(k, jar)
}

function good(k: Kit, g: Good) {
  const { b } = k
  if (g.kind === 'jug') return waterJug(k, { x: g.x, y: g.y, z: g.z, w: g.w, h: g.h, yaw: g.yaw })
  if (g.kind === 'gas') return lpg(k, { x: g.x, y: g.y, z: g.z, w: g.w, h: g.h, yaw: g.yaw })
  if (g.kind === 'sack-rice' || g.kind === 'sack-lentil') return riceOrLentil(k, g.kind, { x: g.x, y: g.y, z: g.z, w: g.w / 1.12, h: g.h, seed: g.seed })
  if (g.kind === 'icebox' || g.kind === 'cooler') {
    const put = g.kind === 'icebox' ? icebox : drinksCooler
    return b.turned(g.x, g.z, g.yaw, () => put(k, { x0: g.x - g.w / 2, x1: g.x + g.w / 2, z0: g.z - g.d / 2, z1: g.z + g.d / 2, tint: g.tint ?? 0 }))
  }
  const each = g.h / g.stack.length
  g.stack.forEach((p, i) => {
    const [x, z] = [g.x + p.dx, g.z + p.dz]
    b.turned(x, z, p.yaw, () =>
      boxed(k, g.kind === 'crates' ? 'crate-green' : 'carton', x - g.w / 2, x + g.w / 2, g.y + i * each, g.y + (i + 1) * each, z + g.d / 2, g.d, ['front', 'left', 'right', 'top', 'back'], 'front', p.tint),
    )
  })
  const last = g.stack[g.stack.length - 1]
  const [x, z, y] = [g.x + last.dx, g.z + last.dz, g.y + g.h]
  if (g.top === 'waterpack') b.turned(x, z, last.yaw, () => waterPack(k, x - 0.145, x + 0.145, y, y + 0.187, z + 0.12, 0.24))
  if (g.top === 'sack') flourSack(k, { x, y, z, w: 0.22, h: 0.24, seed: g.seed })
}

/** All that stands in and on the face. */
function inside(k: Kit, s: KitShop, rect: SignRect) {
  front(k, s, rect)
  if (s.state === 'closed') return
  room(k, s)
  counter(k, s)
  for (const t of s.strips) strip(k, t)
  for (const g of s.goods) good(k, g)
  const bulb = s.lamps[0]
  bulbFitting(k, bulb)
  // on the wall it needs an arm to hang from
  if (k.near && s.awning.kind !== 'tin') k.b.box(bulb.x - 0.012, bulb.x + 0.012, bulb.y + 0.1, bulb.y + 0.118, 0, bulb.z + 0.03, { colour: '#4a4c50', lit: 0.35 }, ['front', 'top', 'bottom', 'left', 'right'])
  tubeFitting(k, s.lamps[1], s.lamps[1].len / 2)
}

/** The face of a shop in a building's bay: the wall round its opening up to SHOP_H, and its step. */
export function bayFace(k: Kit, s: KitShop) {
  const [x0, x1] = [-s.width / 2, s.width / 2]
  const paint = { surface: 'plaster' as const, colour: s.wall }
  frontWall(k, { x0, x1, openL: s.openL, openR: s.openR, openTop: s.openTop, mid: s.sign.y + s.sign.h, top: SHOP_H, left: paint, right: paint, over: paint, band: paint })
  k.block(x0, x1, 0, s.step, -BAY_DEPTH, STEP_FRONT, 'plaster', '#d2d0cb', {}, 'ftlr')
}

/** A grocery as one bay of a building: its face up to SHOP_H and its room, nothing above, behind or beside. */
export function groceryBay(k: Kit, s: KitShop, rect: SignRect) {
  bayFace(k, s)
  inside(k, s, rect)
}

export function buildRow(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, shops: KitShop[], rects: SignRect[], lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(art.meta)
  const kit = createKit(b, meta, shared, lod)
  const at = centres(shops)
  shops.forEach((s, i) => {
    b.unit = i
    b.seed = s.seed
    b.shift = at[i]
    shell(kit, s, shops[i - 1]?.height ?? 0, shops[i + 1]?.height ?? 0)
    inside(kit, s, rects[i])
  })
  return b.build()
}
