// The hand-laid snack shop copying Docs/Features/shopfronts/art/food/target-snack.jpeg. Positions are read off the
// picture: `px, py` are its pixels at 1200 x 896 and `z` the depth, so what is built lands on the picture when seen
// from FOOD_VIEW. The pieces come from the kit (./kit).
import type * as T from 'three'
import type { ShopArt } from './assets'
import { Builder } from './build.ts'
import type { Lamp, SignPlan } from './layout'
import { KIND } from './kinds.ts'
import { INSIDE } from './kit/back.ts'
import { drinksCooler } from './kit/coolers.ts'
import { createKit, type TargetMeta } from './kit/ctx.ts'
import { glassCase, rectTray, scatter, tray, trestle, type Food } from './kit/food.ts'
import { awningTimber, frame, frontWall, signboard, tinAwning, tubeFitting } from './kit/shell.ts'
import type { ShopSurfaces } from './shared'
import type { SignRect } from './kit/assemble.ts'

/** Camera of the picture: level, at this height and distance from the wall. */
export const FOOD_VIEW = { height: 1.16, distance: 5.5, fov: 29.5, aspect: 1200 / 896 }
const PPM = 310
const CX = 600
const CY = 448
const X = (px: number, z = 0) => (((px - CX) / PPM) * (FOOD_VIEW.distance - z)) / FOOD_VIEW.distance
const Y = (py: number, z = 0) => FOOD_VIEW.height - (((py - CY) / PPM) * (FOOD_VIEW.distance - z)) / FOOD_VIEW.distance

const SIGN_Z = 0.07

export const FOOD_SIGN: SignPlan = {
  layout: 'twotone', x: 0, y: Y(152, SIGN_Z), w: X(1162, SIGN_Z) - X(30, SIGN_Z), h: Y(15, SIGN_Z) - Y(152, SIGN_Z),
  bn: 'নিউ ঢাকা হোটেল', en: 'NEW DHAKA HOTEL', line: '', lines: [], dishes: [7], bg: '#efece0', fg: '#1d4e9f', accent: '#c4261d',
  lightbox: false, fade: 0.25, seed: 5,
}

export const FOOD_LAMPS: Lamp[] = [
  { kind: 'tube', x: X(643, -1.3), y: 1.72, z: -1.28, len: 0, power: 1.8, colour: '#eef4d8' },
  { kind: 'tube', x: 1.3, y: 1.76, z: -0.55, len: 0, power: 1.3, colour: '#eef4d8' },
  // the light the shop spills onto what stands in front of it
  { kind: 'bulb', x: -0.5, y: 1.7, z: 1.1, len: 0, power: 0.7, colour: '#ffd9a8' },
]

export function buildFood(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, rect: SignRect, lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(art.meta)
  b.seed = 0.61
  const near = lod === 0
  const kit = createKit(b, meta, shared, lod)
  const { flat, wall, block, sheet } = kit

  const halfW = 1.93
  const openL = X(133)
  const openR = X(1055)
  const openTop = Y(218)
  const top = 3.0
  const step = 0.16
  const stepFront = 0.75
  const room = -1.35

  // ---------------------------------------------------------------- the building

  const old = { surface: 'plaster' as const, colour: '#c6c0b2' }
  frontWall(kit, { x0: -halfW, x1: halfW, openL, openR, openTop, mid: Y(152), top, left: old, right: old, over: { surface: 'plaster', colour: '#8f8a80' }, band: old })
  b.box(-halfW, halfW, 0, top, -5, room - 0.05, flat('#8a857a'), ['back', 'left', 'right', 'top'])
  b.quad([-halfW, top, room - 0.05], [-halfW, top, 0], [halfW, top, 0], [halfW, top, room - 0.05], flat('#8a857a'))
  sheet([-halfW, 0, room - 0.05], [0, 0, -room + 0.05], [0, top, 0], 'plaster', '#b9b4a8')
  sheet([halfW, 0, 0], [0, 0, room - 0.05], [0, top, 0], 'plaster', '#b9b4a8')
  // the neighbours' shutters showing at both edges
  for (const [a, c] of [[-halfW, X(24)], [X(1170), halfW]]) block(a, c, step, openTop, 0, 0.02, 'tin', '#8fa3a3', {}, 'f')
  // the step
  b.box(-halfW, halfW, 0, step, room, stepFront, flat('#8f8b82', { lit: 0.5 }), ['front', 'left', 'right', 'top'])

  // the frame of the opening and the post in it
  frame(kit, {
    lintel: { x0: openL - 0.05, x1: openR + 0.05, y0: openTop, y1: openTop + 0.07 },
    jambs: [{ x0: openL, x1: openL + 0.07 }, { x0: openR - 0.07, x1: openR }],
    y0: step, y1: openTop, colour: '#a8a394', jambColour: '#a8a394', surface: 'timber',
  })
  block(X(495), X(533), step, openTop, -0.09, 0.02, 'timber', '#9a9788', {}, 'flr')

  // ---------------------------------------------------------------- the room

  const inside = { ...INSIDE, deep: 0.25 }
  const ochre = flat('#a87c34', inside)
  const roof = openTop + 0.05
  b.card(openL, openR, step, roof, room, ochre)
  b.quad([openL, step, 0], [openL, step, room], [openL, roof, room], [openL, roof, 0], ochre)
  b.quad([openR, step, room], [openR, step, 0], [openR, roof, 0], [openR, roof, room], ochre)
  b.quad([openL, openTop + 0.05, room], [openR, openTop + 0.05, room], [openR, openTop + 0.05, 0], [openL, openTop + 0.05, 0], flat('#3a3022', INSIDE))
  // the floor inside is darker than the step
  b.quad([openL, step + 0.003, -0.02], [openR, step + 0.003, -0.02], [openR, step + 0.003, room], [openL, step + 0.003, room], flat('#6c675e', inside))

  // tables and their benches, along the right wall and behind the case
  const table = (x0: number, x1: number, z0: number, z1: number) => {
    trestle(kit, { x0, x1, z0, z1, floor: step, top: step + 0.74, colour: '#a58a72', extra: inside })
    trestle(kit, { x0, x1, z0: z1 + 0.03, z1: z1 + 0.2, floor: step, top: step + 0.44, colour: '#8f7664', extra: inside })
  }
  table(0.55, 1.36, -1.2, -0.85)
  table(0.66, 1.4, -0.65, -0.32)
  table(-1.35, -0.6, -1.15, -0.8)
  // jugs on them
  if (near)
    for (const [x, z] of [[1.18, -0.98], [0.72, -1.05], [1.24, -0.46]])
      b.lathe(x, step + 0.74, z, [[0.045, 0], [0.055, 0.07], [0.03, 0.13], [0.036, 0.16]], 8, kit.pic(kit.sub('case_alu', 0.1, 0.2, 0.9, 0.8), { lit: 0.4, colour: '#8d9092' }))

  // ---------------------------------------------------------------- the glass case

  const cz = 0.45
  const shelfAt = (py: number) => Y(py, cz)
  const stock: Food[][] = [
    ['samosa', 'singara', 'jilapi'],
    ['singara', 'porota'],
    ['piyaju', 'beguni', 'jilapi'],
  ]
  glassCase(kit, { x0: X(66, cz), x1: X(480, cz), z0: 0.02, z1: cz, floor: step, foot: shelfAt(668), top: shelfAt(337), shelves: [shelfAt(440), shelfAt(542), shelfAt(648)], stock, seed: 2 })
  // a basin and a tray left on the lid
  tray(kit, X(130, 0.3), shelfAt(337), 0.25, 0.11)
  tray(kit, X(415, 0.3), shelfAt(337) + 0.01, 0.25, 0.19)

  // ---------------------------------------------------------------- the bench of trays

  const bz = 0.42
  const benchTop = Y(642, bz)
  trestle(kit, { x0: X(752, bz), x1: X(1004, bz), z0: 0.06, z1: 0.6, floor: step, top: benchTop, colour: '#b9a48e' })
  // big rectangular trays side by side, each with one kind lying loose
  const trays: [number, number, Food][] = [[752, 876, 'singara'], [880, 1004, 'porota']]
  trays.forEach(([from, to, food], i) => {
    const [x0, x1, z0, z1] = [X(from, bz), X(to, bz), 0.09 + (i % 2) * 0.025, 0.58 + (i % 2) * 0.015]
    scatter(kit, { x0: x0 + 0.01, x1: x1 - 0.01, z0: z0 + 0.01, z1: z1 - 0.01, y: benchTop + 0.006, food, seed: 11 + i })
    rectTray(kit, x0, x1, benchTop, z0, z1)
  })

  // the drinks fridge out on the step, where it can be seen and reached; under the awning's brace
  drinksCooler(kit, { x0: X(1012, bz), x1: X(1170, bz), z0: 0.05, z1: 0.48, tint: 6, y: step, top: 1.36 })

  // ---------------------------------------------------------------- signboard, awning, lights

  const [u0, v0, u1, v1] = rect
  signboard(kit, {
    x0: X(30, SIGN_Z), x1: X(1162, SIGN_Z), y0: Y(152, SIGN_Z), y1: Y(15, SIGN_Z), z: SIGN_Z,
    face: { kind: KIND.sign, tile: [u0, v1, u1, v0], data: FOOD_SIGN.fade, tint: 0, seed: 0.13 },
    sides: flat('#4b4d50'),
  })
  const awning = { x0: -halfW, x1: halfW, wallY: Y(158), lipY: Y(204, 0.7), out: 0.7 }
  tinAwning(kit, { ...awning, tints: ['#d2d3d3', '#d0d1d1', '#d5d3d0', '#d8d4cf', '#d1d3d3', '#d3d3d3'] })
  awningTimber(kit, { ...awning, rafters: [], braces: [X(60), X(1145)], braceFoot: Y(330), braceAt: 0.45 })
  tubeFitting(kit, FOOD_LAMPS[0], 0.27)
  tubeFitting(kit, FOOD_LAMPS[1], 0.18)

  return b.build()
}
