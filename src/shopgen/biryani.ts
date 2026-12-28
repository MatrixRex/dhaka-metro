// The hand-laid biryani house copying Docs/Features/shopfronts/art/food/target-biryani-v3.jpeg, without its second
// sign: the table under the pots is covered in red cloth instead. `px, py` are the picture's pixels at 2212 x 1659.
import type * as T from 'three'
import type { ShopArt } from './assets'
import { Builder } from './build.ts'
import type { Lamp, SignPlan } from './layout'
import { KIND } from './material'
import { INSIDE } from './kit/back.ts'
import { clothTable, dekchi, plasticBin, pole, tarpAwning, waterDrum } from './kit/biryani.ts'
import { createKit, type TargetMeta } from './kit/ctx.ts'
import { trestle } from './kit/food.ts'
import { frame, frontWall, signboard, tubeFitting } from './kit/shell.ts'
import type { ShopSurfaces } from './shared'
import type { SignRect } from './kit/assemble.ts'

export const BIRYANI_VIEW = { height: 1.25, distance: 6, fov: 29.8, aspect: 2212 / 1659 }
const PPM = 520
const CX = 1106
const CY = 829
const X = (px: number, z = 0) => (((px - CX) / PPM) * (BIRYANI_VIEW.distance - z)) / BIRYANI_VIEW.distance
const Y = (py: number, z = 0) => BIRYANI_VIEW.height - (((py - CY) / PPM) * (BIRYANI_VIEW.distance - z)) / BIRYANI_VIEW.distance

const SIGN_Z = 0.07

export const BIRYANI_SIGN: SignPlan = {
  layout: 'banner', x: 0, y: Y(415, SIGN_Z), w: X(2063, SIGN_Z) - X(153, SIGN_Z), h: Y(57, SIGN_Z) - Y(415, SIGN_Z),
  bn: 'বিসমিল্লাহ বিরিয়ানী হাউজ', en: 'BISMILLAH BIRIYANI HOUSE', line: 'দোকান নং ৭, স্টেশন রোড, ঢাকা । অর্ডার সরবরাহ করা হয় । ০১০০০-০০০০০০', lines: [],
  bg: '#cf2f2a', fg: '#f4efe2', accent: '#27357a', lightbox: false, fade: 0.25, seed: 9,
}

export const BIRYANI_LAMPS: Lamp[] = [
  { kind: 'tube', x: X(1280, -1.45), y: 1.62, z: -1.43, len: 0, power: 1.8, colour: '#eef4d8' },
  { kind: 'tube', x: X(560, -0.9), y: 1.82, z: -0.9, len: 0, power: 1.2, colour: '#eef4d8' },
  { kind: 'bulb', x: -0.5, y: 1.6, z: 1.3, len: 0, power: 0.6, colour: '#ffd9a8' },
]

export function buildBiryani(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, rect: SignRect, lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(art.meta)
  b.seed = 0.27
  const near = lod === 0
  const kit = createKit(b, meta, shared, lod)
  const { flat, block, sheet, pic, sub } = kit

  const halfW = 1.93
  const openL = X(345)
  const openR = X(1885)
  const openTop = Y(645)
  const top = 3.0
  const step = 0.14
  const stepFront = 0.14
  const room = -1.5

  // ---------------------------------------------------------------- the building

  const old = { surface: 'plaster' as const, colour: '#bdb7a8' }
  frontWall(kit, { x0: -halfW, x1: halfW, openL, openR, openTop, mid: Y(420), top, left: old, right: old, over: { surface: 'plaster', colour: '#9a9384' }, band: old })
  b.box(-halfW, halfW, 0, top, -5, room - 0.05, flat('#8a857a'), ['back', 'left', 'right', 'top'])
  b.quad([-halfW, top, room - 0.05], [-halfW, top, 0], [halfW, top, 0], [halfW, top, room - 0.05], flat('#8a857a'))
  sheet([-halfW, 0, room - 0.05], [0, 0, -room + 0.05], [0, top, 0], 'plaster', '#b9b4a8')
  sheet([halfW, 0, 0], [0, 0, room - 0.05], [0, top, 0], 'plaster', '#b9b4a8')
  b.box(-halfW, halfW, 0, step, room, stepFront, flat('#8f8b82', { lit: 0.5 }), ['front', 'left', 'right', 'top'])

  frame(kit, {
    lintel: { x0: openL - 0.05, x1: openR + 0.05, y0: openTop, y1: openTop + 0.07 },
    jambs: [{ x0: openL, x1: openL + 0.07 }, { x0: openR - 0.07, x1: openR }],
    y0: step, y1: openTop, colour: '#b3ab97', jambColour: '#b3ab97', surface: 'timber',
  })
  const post = [X(1085), X(1150)]
  block(post[0], post[1], step, openTop, -0.09, 0.02, 'plaster', '#b0a892', {}, 'flr')

  // ---------------------------------------------------------------- the room

  const inside = { ...INSIDE, deep: 0.2 }
  const cream = flat('#b9ab85', inside)
  const green = flat('#2c6a3c', inside)
  const roof = openTop + 0.05
  const mid = (post[0] + post[1]) / 2
  b.card(openL, mid, step, roof, room, green)
  b.card(mid, openR, step, roof, room, cream)
  b.quad([openL, step, 0], [openL, step, room], [openL, roof, room], [openL, roof, 0], green)
  b.quad([openR, step, room], [openR, step, 0], [openR, roof, 0], [openR, roof, room], cream)
  b.quad([openL, roof, room], [openR, roof, room], [openR, roof, 0], [openL, roof, 0], flat('#4a4130', INSIDE))
  b.quad([openL, step + 0.003, -0.02], [openR, step + 0.003, -0.02], [openR, step + 0.003, room], [openL, step + 0.003, room], flat('#6c675e', inside))
  // the tiled lower wall, round three sides
  const dado = step + 0.95
  const tiles = (u0: number, u1: number) => pic(sub('wall_tiles', u0, 0, u1, 1), { ...inside, lit: 0.6, colour: '#bdbab0' })
  const backAt = room + 0.006
  const bays = near ? 2 : 1
  for (let i = 0; i < bays; i++) b.card(openL + ((openR - openL) * i) / bays, openL + ((openR - openL) * (i + 1)) / bays, step, dado, backAt, tiles(0, 1))
  b.quad([openR - 0.006, step, room], [openR - 0.006, step, 0], [openR - 0.006, dado, 0], [openR - 0.006, dado, room], tiles(0, 0.9))
  // the menu of plates and a framed picture on the green wall
  b.card(X(470, room), X(705, room), Y(850, room), Y(665, room), room + 0.012, pic(sub('wall_menu'), { ...inside, lit: 0.6, colour: '#c8c4ba' }))
  b.card(X(735, room), X(875, room), Y(840, room), Y(670, room), room + 0.012, pic(sub('wall_picture'), { ...inside, lit: 0.6, colour: '#c8c4ba' }))

  // four tables going back along the right wall, each with its bench before it
  const table = (x0: number, x1: number, z: number) => {
    trestle(kit, { x0, x1, z0: z - 0.24, z1: z, floor: step, top: step + 0.66, colour: '#a58a72', extra: inside })
    trestle(kit, { x0: x0 + 0.02, x1: x1 + 0.04, z0: z + 0.05, z1: z + 0.2, floor: step, top: step + 0.38, colour: '#8f7664', extra: inside })
  }
  table(0.52, 1.32, -0.28)
  table(0.34, 1.08, -0.78)
  table(0.2, 0.86, -1.24)
  if (near)
    for (const [x, z, h] of [[1.06, -0.4, 0.14], [1.16, -0.44, 0.08], [0.86, -0.9, 0.12], [0.66, -1.34, 0.1]])
      b.lathe(x, step + 0.66, z, [[0.035, 0], [0.042, h]], 8, pic(sub('case_alu', 0.1, 0.2, 0.9, 0.8), { lit: 0.5, colour: '#b0b3b4' }))

  waterDrum(kit, X(1225, -1.25), step, -1.25, 0.15, inside)

  // ---------------------------------------------------------------- the pots on their table

  const tz = 0.76
  const tableTop = Y(1170, 0.55)
  // wide and deep enough that both pots stand well inside its edges
  clothTable(kit, { x0: -1.72, x1: 0.02, z0: -0.02, z1: tz, top: tableTop })
  const radius = 0.37
  dekchi(kit, -1.26, tableTop + 0.004, 0.34, radius, 0.13)
  dekchi(kit, -0.43, tableTop + 0.004, 0.32, radius, 0.61)

  plasticBin(kit, 0.28, 0, 0.55, 0.17, 0.5, '#2f6b4a')

  // ---------------------------------------------------------------- signboard, tarp on bamboo, lights

  const [u0, v0, u1, v1] = rect
  signboard(kit, {
    x0: X(153, SIGN_Z), x1: X(2063, SIGN_Z), y0: Y(415, SIGN_Z), y1: Y(57, SIGN_Z), z: SIGN_Z,
    face: { kind: KIND.sign, tile: [u0, v1, u1, v0], data: BIRYANI_SIGN.fade, tint: 0, seed: 0.41 },
    sides: flat('#4b4d50'),
  })

  // a tarp is held at its two outer corners only, each by one bamboo leaning out from the foot of the wall
  const lipZ = 0.85
  const lipY = Y(590, lipZ)
  const reach = 1.88
  tarpAwning(kit, { x0: -reach, x1: reach, wallY: Y(430), lipY, out: lipZ, poles: [-reach, reach] })
  // wide of the table, and stopping under the cloth
  for (const x of [-reach + 0.02, reach - 0.02]) pole(kit, [x, 0, 0.17], [x, lipY - 0.02, lipZ - 0.015], 0.028)

  tubeFitting(kit, BIRYANI_LAMPS[0], 0.25)
  tubeFitting(kit, BIRYANI_LAMPS[1], 0.2)

  return b.build()
}
