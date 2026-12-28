// What a food shop sets out: snacks lying loose on shelves and big trays, the glass case, the bench, and the
// tables inside. Nothing is arranged: each shelf or tray is strewn with single pieces from a few pictures.
// A plump piece is shot from SHOT degrees above, about where the train looks from, and stands on a card leaning
// back to face that way; a flat one is shot from straight above and lies flat, turned any way. Magenta is cut away.
import type { Rect } from '../assets'
import { jitter, type Kit, type Look, type V } from './ctx.ts'

/** How far above level the plump pieces were photographed. */
const SHOT = (35 * Math.PI) / 180

/** width across in metres, whether it lies flat, and how much of its width its neighbours may cover */
const PIECES = {
  singara: { w: 0.092, flat: false, pack: 0.78 },
  samosa: { w: 0.105, flat: false, pack: 0.76 },
  piyaju: { w: 0.068, flat: false, pack: 0.8 },
  porota: { w: 0.19, flat: true, pack: 0.66 },
  jilapi: { w: 0.1, flat: true, pack: 0.72 },
  beguni: { w: 0.15, flat: true, pack: 0.62 },
} as const

export type Food = keyof typeof PIECES
/** pictures of each kind */
const KINDS = 3
/** nothing set out is as bright as its picture: it sits in the shop's shade and under a day's dust */
const DUSTY = '#b9ae9f'
/** and no two batches fried alike: paler, browner, redder */
const TINTS = [DUSTY, '#c4b6a2', '#a89888', '#b7a18c', '#aca595']

export interface Strewn {
  /** the patch it lies on, and its height */
  x0: number
  x1: number
  z0: number
  z1: number
  y: number
  food: Food
  seed: number
  /** under the case's bulbs */
  inner?: 'warm'
}

export function scatter(k: Kit, o: Strewn) {
  const { b, near, sub } = k
  const piece = PIECES[o.food]
  // far off, fewer and bigger pieces cover the same patch
  const w = piece.w * (near ? 1 : 1.7)
  const pitch = w * piece.pack
  const cols = Math.max(1, Math.floor((o.x1 - o.x0 - w) / pitch) + 1)
  const deep = piece.flat ? w : w * 0.7
  const rows = Math.max(1, Math.floor((o.z1 - o.z0 - deep) / (deep * piece.pack)) + 1)
  const [cw, cd] = [(o.x1 - o.x0) / cols, (o.z1 - o.z0) / rows]
  const [cos, sin] = [Math.cos(SHOT), Math.sin(SHOT)]
  const r = (a: number, i: number) => jitter(o.seed * 31 + a * 7.3 + i, a * 3.1 + i * 11.7)
  const cells = rows * cols
  // one to a cell but well off its middle, then a few more dropped anywhere on top of the others
  const strays = near && cells > 3 ? Math.round(cells * 0.18) : 0
  for (let n = 0; n < cells + strays; n++) {
    const stray = n >= cells
    // a few gaps: some have been sold
    if (near && !stray && cells > 3 && r(n, 1) > 0.66) continue
    const size = w * (1 + r(n, 2) * 0.14)
    const across = stray ? ((r(n, 3) + 1) / 2) * (o.x1 - o.x0) : cw * ((n % cols) + 0.5 + r(n, 3) * 0.45)
    const back = stray ? ((r(n, 4) + 1) / 2) * (o.z1 - o.z0) : cd * (Math.floor(n / cols) + 0.5 + r(n, 4) * 0.45)
    const x = Math.min(o.x1 - size / 2, Math.max(o.x0 + size / 2, o.x0 + across))
    const z = Math.min(o.z1 - deep / 2, Math.max(o.z0 + deep / 2, o.z0 + back))
    const rect = sub(`bit-${o.food}${Math.min(KINDS - 1, Math.floor(((r(n, 5) + 1) / 2) * KINDS))}`)
    const tall = (size * rect.h) / rect.w
    // every other one mirrored, so the same picture does not show twice the same way
    const uv = r(n, 7) > 0 ? { x: rect.x + rect.w, y: rect.y, w: -rect.w, h: rect.h } : rect
    // in the shade of the case like what hangs in the grocery, further back darker, and no two quite as bright
    const rear = (o.z1 - z) / Math.max(0.01, o.z1 - o.z0)
    const bright = stray ? 1 : 0.8 + 0.2 * Math.abs(r(n, 8))
    const look: Look = { ...k.cut(uv), colour: TINTS[Math.floor(Math.abs(r(n, 9)) * TINTS.length) % TINTS.length], lit: 0.45, deep: 0.08 + 0.3 * rear, inner: o.inner }
    // no two pieces at quite the same height, or where they overlap they would flicker
    const y = o.y + 0.003 + (n % 9) * 0.0012 + (stray ? (piece.flat ? 0.012 : 0.022) : 0)
    // a flat piece lies any way round; a plump one only twists a little, or its picture would give it away
    const yaw = piece.flat ? r(n, 6) * (o.food === 'beguni' ? 1.2 : Math.PI) : r(n, 6) * 0.45
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)]
    if (piece.flat) {
      const at = (u: number, v: number): V => [x + (u * size * c + v * tall * s) / 2, y, z + (u * size * s - v * tall * c) / 2]
      // its far side lies under the next one
      b.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), { ...look, shade: [bright, bright, bright * 0.68, bright * 0.68] })
    } else {
      const [hx, hz, up, lean] = [(size / 2) * c, (size / 2) * s, tall * cos, tall * sin]
      const front = z + lean / 2
      // dark where it sits among the others, light on top
      const foot = bright * 0.38
      b.quad([x - hx, y, front - hz], [x + hx, y, front + hz], [x + hx, y + up, front + hz - lean], [x - hx, y + up, front - hz - lean], { ...look, shade: [foot, foot, bright, bright] })
    }
  }
}

/** A level surface with a picture on it, darker toward the back. */
function ground(k: Kit, x0: number, x1: number, y: number, z0: number, z1: number, rect: Rect, extra: Look = {}) {
  k.b.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], { ...k.pic(rect, extra), shade: [0.9, 0.9, 0.55, 0.55] })
}

const STEEL: Look = { colour: '#8f9293', lit: 0.45 }

/** A shallow round steel tray, flattened front to back where the shelf is narrow. */
export function tray(k: Kit, x: number, y: number, z: number, r: number, squash = 1) {
  const metal = k.pic(k.sub('case_alu', 0.05, 0.25, 0.95, 0.75), { lit: 0.4, colour: '#a8a8a6' })
  k.b.lathe(x, y, z, [[r * 0.9, 0], [r, 0.022]], k.near ? 12 : 6, metal, { repeat: 2, squash, cap: { ...STEEL, colour: '#6e7071' } })
}

/** A big rectangular steel tray with a low rim. */
export function rectTray(k: Kit, x0: number, x1: number, y: number, z0: number, z1: number) {
  const { b, near, pic, sub } = k
  b.box(x0, x1, y, y + 0.006, z0, z1, STEEL, ['front'])
  ground(k, x0, x1, y + 0.006, z0, z1, sub('tray_floor'), { lit: 0.45, colour: '#b4b4b0' })
  if (!near) return
  const t = 0.008
  const rim = pic(sub('case_alu', 0, 0.3, 1, 0.5), { lit: 0.5, colour: '#c4c4c2' })
  b.box(x0, x1, y, y + 0.028, z1 - t, z1, rim, ['front', 'top', 'back'])
  b.box(x0, x1, y, y + 0.028, z0, z0 + t, rim, ['front', 'top'])
  b.box(x0, x0 + t, y, y + 0.028, z0 + t, z1 - t, rim, ['left', 'top', 'right'])
  b.box(x1 - t, x1, y, y + 0.028, z0 + t, z1 - t, rim, ['left', 'top', 'right'])
}

/**
 * The glass case on the step: an aluminium frame and a solid foot, and on its shelves whatever it is given, top
 * shelf first. The glass itself is not drawn.
 */
export function glassCase(k: Kit, o: { x0: number; x1: number; z0: number; z1: number; floor: number; foot: number; top: number; shelves: number[]; stock: Food[][]; seed: number }) {
  const { b, near, flat, pic, sub } = k
  const { x0, x1, z0, z1, floor, foot, top } = o
  const alu = pic(sub('case_alu', 0, 0.3, 1, 0.5), { lit: 0.5 })
  type Side = 'front' | 'left' | 'right' | 'top' | 'back' | 'bottom'
  const bar = (ax: number, bx: number, ay: number, by: number, az: number, bz: number, faces: Side[], look: Look = alu) => b.box(ax, bx, ay, by, az, bz, look, faces)
  const t = 0.028
  const posts: [number, number][] = [[x0, z0], [x1 - t, z0], [x0, z1 - t], [x1 - t, z1 - t]]
  for (const [x, z] of posts) bar(x, x + t, floor, top, z, z + t, near ? ['front', 'left', 'right'] : ['front'])
  // the foot: a panel all round, standing clear of the ground
  bar(x0, x1, floor + 0.07, foot, z0, z1, ['left', 'right', 'top'], flat('#a9a294', { lit: 0.45 }))
  b.card(x0, x1, floor + 0.07, foot, z1, pic(sub('case_foot'), { lit: 0.45 }))
  // the rails round the top and its lid
  bar(x0, x1, top - 0.035, top, z1 - t, z1, ['front', 'top', 'bottom'])
  if (near) for (const x of [x0, x1 - t]) bar(x, x + t, top - 0.035, top, z0, z1, ['left', 'right', 'top', 'bottom'])
  bar(x0, x1, top - 0.006, top, z0, z1, ['top'])
  // the bulbs' strip, tucked behind the top rail: plain yellow plastic by day
  b.box(x0 + t, x1 - t, top - 0.055, top - 0.037, z1 - 0.05, z1 - 0.032, flat('#c9b98c', { lit: 0.5, inner: 'warm' }), ['front', 'bottom'])
  const width = x1 - x0 - t * 2
  o.shelves.forEach((y, row) => {
    bar(x0 + t, x1 - t, y - 0.016, y, z0, z1 - 0.01, ['front'])
    const foods = o.stock[row] ?? []
    const each = width / foods.length
    // straight on the shelf, each kind in its own stretch of it
    foods.forEach((food, i) => scatter(k, { x0: x0 + t + each * i + 0.006, x1: x0 + t + each * (i + 1) - 0.006, z0: z0 + 0.02, z1: z1 - 0.02, y, food, seed: o.seed + row * 5 + i, inner: 'warm' }))
    ground(k, x0 + t, x1 - t, y, z0, z1 - 0.01, sub('shelf_glass'), { lit: 0.55, colour: '#c2c3bc', inner: 'warm' })
  })
  // behind the food: the shaded back of the case
  // darker under each shelf than over it
  const heights = [foot, ...[...o.shelves].sort((p, q) => p - q), top]
  for (let i = 0; i + 1 < heights.length; i++)
    b.quad([x0, heights[i], z0], [x1, heights[i], z0], [x1, heights[i + 1], z0], [x0, heights[i + 1], z0], { ...pic(sub('shelf_glass'), { lit: 0.45, deep: 0.1, colour: '#a0a29c', inner: 'warm' }), shade: [1, 1, 0.55, 0.55] })
}

/** A wooden table or bench: a board on four legs, with a rail between the legs up close. */
export function trestle(k: Kit, o: { x0: number; x1: number; z0: number; z1: number; floor: number; top: number; colour?: string; extra?: Look }) {
  const { near, block } = k
  const { x0, x1, z0, z1, floor, top, extra = {} } = o
  const colour = o.colour ?? '#c9b6a4'
  block(x0, x1, top - 0.04, top, z0, z1, 'timber', colour, extra, 'flrtb')
  const t = 0.045
  for (const x of [x0 + 0.04, x1 - 0.04 - t])
    for (const z of near ? [z0 + 0.03, z1 - 0.03 - t] : [z1 - 0.03 - t]) block(x, x + t, floor, top - 0.04, z, z + t, 'timber', colour, extra, near ? 'flr' : 'f')
  if (!near) return
  block(x0 + 0.08, x1 - 0.08, floor + 0.12, floor + 0.16, z1 - 0.06, z1 - 0.04, 'timber', colour, extra, 'ft')
}
