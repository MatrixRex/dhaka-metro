// The hand-laid rice hotel copying Docs/Features/shopfronts/art/food/target-ricehotel.jpeg: only the cash counter
// stands out front, the rest is the wide way in. `px, py` are the picture's pixels at 2212 x 1659.
import type * as T from 'three'
import type { ShopArt } from './assets'
import { Builder } from './build.ts'
import type { Lamp, SignPlan } from './layout'
import { KIND } from './kinds.ts'
import { INSIDE } from './kit/back.ts'
import { createKit, type TargetMeta } from './kit/ctx.ts'
import { trestle } from './kit/food.ts'
import { basin, cashDesk, diningTable, foldedGate, stool } from './kit/rice.ts'
import { awningTimber, frame, frontWall, signboard, tinAwning, tubeFitting } from './kit/shell.ts'
import type { ShopSurfaces } from './shared'
import type { SignRect } from './kit/assemble.ts'

export const RICE_VIEW = { height: 1.45, distance: 6, fov: 29.8, aspect: 2212 / 1659 }
const PPM = 520
const CX = 1106
const CY = 829
const X = (px: number, z = 0) => (((px - CX) / PPM) * (RICE_VIEW.distance - z)) / RICE_VIEW.distance
const Y = (py: number, z = 0) => RICE_VIEW.height - (((py - CY) / PPM) * (RICE_VIEW.distance - z)) / RICE_VIEW.distance

const SIGN_Z = 0.07

export const RICE_SIGN: SignPlan = {
  // over the awning, so higher than in the picture
  layout: 'twotone', x: 0, y: Y(505) + 0.34, w: X(2058, SIGN_Z) - X(195, SIGN_Z), h: Y(280, SIGN_Z) - Y(490, SIGN_Z),
  bn: 'মায়ের দোয়া|ভাতের হোটেল', en: 'MAYER DOA RICE HOTEL', dishes: [2, 3], line: 'এখানে সুলভ মূল্যে সুস্বাদু ও পরিষ্কার-পরিচ্ছন্ন খাবার পাওয়া যায়।', lines: [],
  bg: '#e9d9a6', fg: '#b3201a', accent: '#155079', lightbox: false, fade: 0.3, seed: 13,
}

export const RICE_LAMPS: Lamp[] = [
  { kind: 'tube', x: X(1140, -1.6), y: 1.98, z: -1.57, len: 0, power: 2, colour: '#eef4d8' },
  { kind: 'tube', x: -0.9, y: 1.95, z: -0.6, len: 0, power: 1.1, colour: '#eef4d8' },
  { kind: 'bulb', x: -0.6, y: 1.8, z: 1.2, len: 0, power: 0.6, colour: '#ffd9a8' },
]

export function buildRice(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, rect: SignRect, lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(art.meta)
  b.seed = 0.83
  const near = lod === 0
  const kit = createKit(b, meta, shared, lod)
  const { flat, block, sheet, pic, sub } = kit

  const halfW = 1.93
  const openL = X(332)
  const openR = X(1915)
  const openTop = Y(505)
  const top = 3.0
  const step = 0.24
  const room = -1.65

  // ---------------------------------------------------------------- the building

  const pink = { surface: 'plaster' as const, colour: '#c2a898' }
  frontWall(kit, { x0: -halfW, x1: halfW, openL, openR, openTop, mid: RICE_SIGN.y + RICE_SIGN.h, top, left: pink, right: pink, over: { surface: 'plaster', colour: '#6f7c7a' }, band: { surface: 'plaster', colour: '#9b958a' } })
  b.box(-halfW, halfW, 0, top, -5, room - 0.05, flat('#8a857a'), ['back', 'left', 'right', 'top'])
  b.quad([-halfW, top, room - 0.05], [-halfW, top, 0], [halfW, top, 0], [halfW, top, room - 0.05], flat('#8a857a'))
  sheet([-halfW, 0, room - 0.05], [0, 0, -room + 0.05], [0, top, 0], 'plaster', '#b9b4a8')
  sheet([halfW, 0, 0], [0, 0, room - 0.05], [0, top, 0], 'plaster', '#b9b4a8')
  // the step in two heights: the counter stands on the higher one, which runs out further under it
  const concrete = flat('#8f8b82', { lit: 0.5 })
  b.box(-halfW, halfW, 0, step, room, 0.3, concrete, ['front', 'left', 'right', 'top'])
  b.box(-halfW + 0.1, -0.35, 0, step, 0.3, 0.66, concrete, ['front', 'left', 'right', 'top'])
  b.box(-0.35, halfW - 0.1, 0, 0.11, 0.3, 0.66, concrete, ['front', 'right', 'top'])

  frame(kit, {
    lintel: { x0: openL - 0.05, x1: openR + 0.05, y0: openTop, y1: openTop + 0.09 },
    jambs: [{ x0: openL, x1: openL + 0.07 }, { x0: openR - 0.07, x1: openR }],
    y0: step, y1: openTop, colour: '#8d8a80', jambColour: '#8ea0a2', surface: 'timber',
  })

  // ---------------------------------------------------------------- the room

  const inside = { ...INSIDE, deep: 0.18 }
  const roof = openTop + 0.05
  // smooth old paint, peeling only where it gets splashed, just above the tiles
  const wallPaint = flat('#b6917f', inside)
  b.card(openL, openR, step, roof, room, wallPaint)
  b.quad([openL, step, 0], [openL, step, room], [openL, roof, room], [openL, roof, 0], wallPaint)
  b.quad([openR, step, room], [openR, step, 0], [openR, roof, 0], [openR, roof, room], wallPaint)
  sheet([openL, step + 0.9, room + 0.004], [openR - openL, 0, 0], [0, 0.16, 0], 'plaster', '#c9a291', inside)
  b.quad([openL, roof, room], [openR, roof, room], [openR, roof, 0], [openL, roof, 0], flat('#56665c', INSIDE))
  b.quad([openL, step + 0.003, -0.02], [openR, step + 0.003, -0.02], [openR, step + 0.003, room], [openL, step + 0.003, room], flat('#6c675e', inside))

  // mismatched tiles to waist height, round three sides; every other bay mirrored so no run repeats
  const dado = step + 0.9
  const tiles = (flip: boolean) => pic(flip ? sub('mosaic', 1, 0, 0, 1) : sub('mosaic'), { ...inside, lit: 0.6, colour: '#bfb9ae' })
  const bays = near ? 4 : 2
  const wide = (openR - openL) / bays
  for (let i = 0; i < bays; i++) b.card(openL + wide * i, openL + wide * (i + 1), step, dado, room + 0.006, tiles(i % 2 === 1))
  const deep = near ? 2 : 1
  for (let i = 0; i < deep; i++) {
    const [za, zc] = [room - (room * i) / deep, room - (room * (i + 1)) / deep]
    b.quad([openL + 0.006, step, zc], [openL + 0.006, step, za], [openL + 0.006, dado, za], [openL + 0.006, dado, zc], tiles(i % 2 === 1))
    b.quad([openR - 0.006, step, za], [openR - 0.006, step, zc], [openR - 0.006, dado, zc], [openR - 0.006, dado, za], tiles(i % 2 === 0))
  }

  b.card(X(885, room), X(995, room), Y(782, room), Y(645, room), room + 0.012, pic(sub('calendar'), { ...inside, lit: 0.6, colour: '#c4c0b6' }))
  basin(kit, X(1096, room), 1.06, room, step, inside)

  // ---------------------------------------------------------------- tables, benches, stools

  const bench = (x0: number, x1: number, z0: number, z1: number) => trestle(kit, { x0, x1, z0, z1, floor: step, top: step + 0.42, colour: '#a9855f', extra: inside })
  // on the left, two tables across the room, a bench before and behind
  diningTable(kit, { x0: -1.3, x1: -0.42, z0: -0.62, z1: -0.28, floor: step, extra: inside, jug: [-0.66, -0.45] })
  bench(-1.28, -0.44, -0.22, -0.06)
  diningTable(kit, { x0: -1.12, x1: -0.32, z0: -1.28, z1: -0.96, floor: step, extra: inside, jug: [-0.74, -1.12] })
  bench(-1.1, -0.34, -0.9, -0.76)
  // on the right, one long row going back, its bench along the wall
  diningTable(kit, { x0: 0.62, x1: 1.14, z0: -0.7, z1: -0.06, floor: step, extra: inside, jug: [0.94, -0.3] })
  diningTable(kit, { x0: 0.6, x1: 1.12, z0: -1.55, z1: -0.82, floor: step, extra: inside, jug: [0.82, -1.1] })
  bench(1.24, 1.42, -1.5, -0.12)

  stool(kit, 0.4, step, -0.18, '#2b5190', inside)
  stool(kit, 0.3, step, -0.56, '#8a2b23', inside)
  stool(kit, 0.36, step, -0.95, '#2b5190', inside)

  // ---------------------------------------------------------------- the gates and the cash counter

  foldedGate(kit, { x0: openL + 0.07, x1: openL + 0.24, y0: step, y1: openTop, z: -0.06 })
  foldedGate(kit, { x0: openR - 0.22, x1: openR - 0.07, y0: step, y1: openTop, z: -0.06 })

  const dz = 0.55
  const desk = { x0: X(355, dz), x1: X(835, dz), z0: 0.1, z1: dz, floor: step, top: Y(1130, dz) }
  cashDesk(kit, desk)

  // ---------------------------------------------------------------- signboard, awning, lights

  const [u0, v0, u1, v1] = rect
  signboard(kit, {
    x0: X(195, SIGN_Z), x1: X(2058, SIGN_Z), y0: RICE_SIGN.y, y1: RICE_SIGN.y + RICE_SIGN.h, z: SIGN_Z,
    face: { kind: KIND.sign, tile: [u0, v1, u1, v0], data: RICE_SIGN.fade, tint: 0, seed: 0.77 },
    sides: flat('#8a7f5e'),
  })
  const awning = { x0: -halfW, x1: halfW, wallY: openTop + 0.29, lipY: openTop + 0.07, out: 0.55 }
  tinAwning(kit, { ...awning, tints: ['#d2d3d3', '#d5cfc6', '#cbc3ba', '#d8d4cf', '#d1d3d3', '#cfc8bf'] })
  awningTimber(kit, { ...awning, rafters: [], braces: [-halfW + 0.07, halfW - 0.06], braceFoot: openTop - 0.3, braceAt: 0.42 })
  tubeFitting(kit, RICE_LAMPS[0], 0.3)

  return b.build()
}
