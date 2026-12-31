// Builds planned food shops side by side into one geometry per level of detail, from the kit's modules.
import type * as T from 'three'
import type { ShopArt } from '../assets'
import { Builder } from '../build.ts'
import { KIND } from '../kinds.ts'
import type { ShopSurfaces } from '../shared'
import type { SignRect } from './assemble.ts'
import { SHOP_H } from '../../buildingkit/types.ts'
import { INSIDE } from './back.ts'
import { clothTable, dekchi, plasticBin, pole, tarpAwning } from './biryani.ts'
import { drinksCooler } from './coolers.ts'
import { createKit, type Kit, type TargetMeta } from './ctx.ts'
import { glassCase, rectTray, scatter, tray, trestle } from './food.ts'
import { ROOM, STEP_OUT, type FoodPlan, type Stand } from './foodplan.ts'
import { grillMachine } from './grill.ts'
import { centres } from './plan.ts'
import { basin, cashDesk, diningTable, foldedGate, stool } from './rice.ts'
import { awningTimber, frame, frontWall, shutter, signboard, slabAwning, tinAwning, tubeFitting } from './shell.ts'

const BACK = -5

/** Walls, step and what closes the volume; `left` and `right` are the neighbours' heights, 0 for none. */
function shell(k: Kit, s: FoodPlan, left: number, right: number) {
  const { b, flat, sheet } = k
  const [x0, x1, H] = [-s.width / 2, s.width / 2, s.height]
  const paint = { surface: 'plaster' as const, colour: s.wall }
  const mid = s.sign.y + s.sign.h
  frontWall(k, { x0, x1, openL: s.openL, openR: s.openR, openTop: s.openTop, mid, top: H, left: paint, right: paint, over: { surface: 'plaster', colour: '#8f8a80' }, band: paint })
  b.box(x0, x1, 0, H, BACK, ROOM - 0.05, flat('#8a857a'), ['back', 'top'])
  b.quad([x0, H, ROOM - 0.05], [x0, H, 0], [x1, H, 0], [x1, H, ROOM - 0.05], flat('#8a857a'))
  // the sides of the room's depth, only where no taller or equal neighbour hides them
  if (H > left) sheet([x0, left, BACK], [0, 0, -BACK], [0, H - left, 0], 'plaster', s.wall)
  if (H > right) sheet([x1, right, 0], [0, 0, BACK], [0, H - right, 0], 'plaster', s.wall)
  const ends: ('left' | 'right')[] = []
  if (!left) ends.push('left')
  if (!right) ends.push('right')
  b.box(x0, x1, 0, s.step, ROOM, STEP_OUT, flat('#8f8b82', { lit: 0.5 }), ['front', 'top', ...ends])
}

function room(k: Kit, s: FoodPlan) {
  const { b, near, flat, pic, sub } = k
  const { openL, openR, step } = s
  const back = s.room ?? ROOM
  const inside = { ...INSIDE, deep: 0.2 }
  const roof = s.openTop + 0.05
  const paint = flat(s.paint, inside)
  b.card(openL, openR, step, roof, back, paint)
  b.quad([openL, step, 0], [openL, step, back], [openL, roof, back], [openL, roof, 0], paint)
  b.quad([openR, step, back], [openR, step, 0], [openR, roof, 0], [openR, roof, back], paint)
  b.quad([openL, roof, back], [openR, roof, back], [openR, roof, 0], [openL, roof, 0], flat('#3f3a2c', INSIDE))
  b.quad([openL, step + 0.003, -0.02], [openR, step + 0.003, -0.02], [openR, step + 0.003, back], [openL, step + 0.003, back], flat('#6c675e', inside))

  // tiles to waist height round three sides, every other bay mirrored
  const dado = step + 0.9
  const tiles = (flip: boolean) => pic(flip ? sub(s.tiles, 1, 0, 0, 1) : sub(s.tiles), { ...inside, lit: 0.6, colour: '#bcb8ae' })
  const bays = near ? Math.max(2, Math.round((openR - openL) / (s.tiles === 'mosaic' ? 0.8 : 1.6))) : 2
  const wide = (openR - openL) / bays
  for (let i = 0; i < bays; i++) b.card(openL + wide * i, openL + wide * (i + 1), step, dado, back + 0.006, tiles(i % 2 === 1))
  const deep = near ? 2 : 1
  for (let i = 0; i < deep; i++) {
    const [za, zc] = [back - (back * i) / deep, back - (back * (i + 1)) / deep]
    b.quad([openL + 0.006, step, zc], [openL + 0.006, step, za], [openL + 0.006, dado, za], [openL + 0.006, dado, zc], tiles(i % 2 === 1))
    b.quad([openR - 0.006, step, za], [openR - 0.006, step, zc], [openR - 0.006, dado, zc], [openR - 0.006, dado, za], tiles(i % 2 === 0))
  }

  // pictures hung on the back wall, clear of the middle where the basin or fridge stands
  s.decor.forEach((key, i) => {
    const rect = sub(key)
    const w = key === 'calendar' ? 0.3 : key === 'wall_menu' ? 0.5 : 0.34
    const h = (w * rect.h) / rect.w
    const x = i === 0 ? openL + (openR - openL) * 0.24 : openL + (openR - openL) * 0.76
    const y = Math.min(roof - 0.12 - h, dado + 0.12)
    b.card(x - w / 2, x + w / 2, y, y + h, back + 0.012, pic(rect, { ...inside, lit: 0.6, colour: '#c4c0b6' }))
  })
  if (s.basin) basin(k, 0, step + 0.8, back, step, inside)

  // tables along both walls, going back
  s.tables.forEach((count, side) => {
    const wall = side ? openR : openL
    const dir = side ? -1 : 1
    for (let i = 0; i < count; i++) {
      const [a, c] = [wall + dir * 0.28, wall + dir * 0.98]
      const [x0, x1] = [Math.min(a, c), Math.max(a, c)]
      const z = -0.3 - i * 0.68
      diningTable(k, { x0, x1, z0: z - 0.3, z1: z, floor: step, extra: inside, jug: [(x0 + x1) / 2 + 0.12, z - 0.15] })
      trestle(k, { x0: x0 + 0.02, x1: x1 - 0.02, z0: z + 0.05, z1: z + 0.19, floor: step, top: step + 0.42, colour: '#a9855f', extra: inside })
    }
  })
  for (const p of s.stools) stool(k, p.x, step, p.z, p.colour, inside)
}

function stand(k: Kit, s: FoodPlan, o: Stand) {
  const step = s.step
  const [x0, x1] = [o.x, o.x + o.w]
  if (o.kind === 'case') {
    const top = step + 0.98
    glassCase(k, { x0, x1, z0: 0.02, z1: 0.46, floor: step, foot: step + 0.14, top, shelves: [step + 0.68, step + 0.42, step + 0.165], stock: o.stock, seed: s.seed * 100 })
    tray(k, x0 + o.w * 0.3, top, 0.25, 0.13)
  } else if (o.kind === 'trays') {
    const top = step + 0.5
    trestle(k, { x0, x1, z0: 0.06, z1: 0.6, floor: step, top, colour: '#b9a48e' })
    const each = o.w / o.foods.length
    o.foods.forEach((food, i) => {
      const [a, c, z0, z1] = [x0 + each * i + 0.008, x0 + each * (i + 1) - 0.008, 0.09 + (i % 2) * 0.025, 0.58 + (i % 2) * 0.015]
      scatter(k, { x0: a + 0.01, x1: c - 0.01, z0: z0 + 0.01, z1: z1 - 0.01, y: top + 0.006, food, seed: s.seed * 100 + i })
      rectTray(k, a, c, top, z0, z1)
    })
  } else if (o.kind === 'pots') {
    const top = step + 0.42
    clothTable(k, { x0, x1, z0: -0.02, z1: 0.6, top })
    const each = (o.w - 0.16) / o.pots
    for (let i = 0; i < o.pots; i++) dekchi(k, x0 + 0.08 + each * (i + 0.5), top + 0.004, 0.29 + (i % 2) * 0.02, Math.min(o.radius, each / 2 - 0.02), s.seed + i * 0.37)
  } else if (o.kind === 'desk') cashDesk(k, { x0, x1, z0: 0.08, z1: 0.56, floor: step, top: step + 0.73 })
  else if (o.kind === 'grill') grillMachine(k, { x0, z0: 0.05, floor: step, seed: s.seed * 100 })
  else if (o.kind === 'cooler') drinksCooler(k, { x0, x1, z0: 0.04, z1: 0.5, tint: o.tint, y: step, top: 1.55 })
  else plasticBin(k, x0 + o.w / 2, step, 0.4, 0.17, 0.5, o.colour)
}

function front(k: Kit, s: FoodPlan, rect: SignRect) {
  const { sign, openL, openR, openTop, step, awning: a } = s
  const half = s.width / 2
  const [u0, v0, u1, v1] = rect
  const sz = 0.07
  signboard(k, {
    x0: sign.x - sign.w / 2, x1: sign.x + sign.w / 2, y0: sign.y, y1: sign.y + sign.h, z: sz,
    face: { kind: KIND.sign, tile: [u0, v1, u1, v0], data: sign.fade, tint: sign.lightbox ? 1 : 0, seed: (sign.seed % 991) / 991 },
    sides: k.flat('#4b4d50'),
  })
  frame(k, {
    lintel: { x0: openL - 0.05, x1: openR + 0.05, y0: openTop, y1: openTop + 0.07 },
    jambs: [{ x0: openL, x1: openL + 0.07 }, { x0: openR - 0.07, x1: openR }],
    y0: step, y1: openTop, colour: s.frame, jambColour: s.frame, surface: 'timber',
  })
  if (s.gates) for (const [x0, x1] of [[openL + 0.07, openL + 0.23], [openR - 0.23, openR - 0.07]]) foldedGate(k, { x0, x1, y0: step, y1: openTop, z: -0.06 })
  if (s.shutter) {
    shutter(k, { x0: openL, x1: openR, y0: s.shutter.y0, y1: openTop, z: -0.05, colour: s.shutter.colour })
    // the roll it winds onto
    if (k.near && s.state === 'half') k.b.box(openL, openR, openTop - 0.13, openTop, -0.15, -0.055, { colour: '#6f7174', lit: 0.5 }, ['front', 'bottom'])
  }
  const [x0, x1] = [-half + 0.02, half - 0.02]
  if (a.kind === 'tin') {
    tinAwning(k, { x0, x1, wallY: a.wallY, lipY: a.lipY, out: a.out, tints: a.tints })
    awningTimber(k, { x0, x1, wallY: a.wallY, lipY: a.lipY, out: a.out, rafters: [], braces: [x0 + 0.08, x1 - 0.08], braceFoot: a.lipY - a.out * 0.7, braceAt: a.out * 0.7 })
  } else if (a.kind === 'slab') slabAwning(k, { x0, x1, y: a.lipY, out: a.out, colour: s.wall })
  else {
    const reach = half - 0.05
    tarpAwning(k, { x0: -reach, x1: reach, wallY: a.wallY, lipY: a.lipY, out: a.out, poles: [-reach, reach] })
    // two bamboos only, leaning out from the foot of the wall to the outer corners
    for (const x of [-reach + 0.02, reach - 0.02]) pole(k, [x, 0, 0.12], [x, a.lipY - 0.02, a.out - 0.015], 0.028)
  }
}

/** A food shop as one bay of a building: its face up to SHOP_H and its room, nothing above, behind or beside. */
export function foodBay(k: Kit, s: FoodPlan, rect: SignRect) {
  const [x0, x1] = [-s.width / 2, s.width / 2]
  const paint = { surface: 'plaster' as const, colour: s.wall }
  frontWall(k, { x0, x1, openL: s.openL, openR: s.openR, openTop: s.openTop, mid: s.sign.y + s.sign.h, top: SHOP_H, left: paint, right: paint, over: { surface: 'plaster', colour: '#8f8a80' }, band: paint })
  k.b.box(x0, x1, 0, s.step, s.room ?? ROOM, STEP_OUT, k.flat('#8f8b82', { lit: 0.5 }), ['front', 'top', 'left', 'right'])
  inside(k, s, rect)
}

/** All that stands in and on the face. */
function inside(k: Kit, s: FoodPlan, rect: SignRect) {
  front(k, s, rect)
  if (s.state === 'closed') return
  room(k, s)
  for (const o of s.stands) stand(k, s, o)
  tubeFitting(k, s.lamps[0], 0.28)
}

export function buildFoodRow(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, shops: FoodPlan[], rects: SignRect[], lod: 0 | 1): T.BufferGeometry {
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
