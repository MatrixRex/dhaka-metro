// Draws one planned mobile or electronics shop into its bay.
import { KIND } from '../kinds.ts'
import type { SignRect } from './assemble.ts'
import type { Kit, Look, V } from './ctx.ts'
import { disc, drum, ring, tube } from './hardwaregeo.ts'
import { bayShell, leaning, pictureRoom, tubes } from './mobilebase.ts'
import type { Carton, Fan, MobileShop, Paper, Tv } from './mobileplan.ts'

const CARD = '#a88a62'

/** One printed carton, turned where it was set down. */
export function carton(k: Kit, c: Carton) {
  const { b, pic, sub, flat, near } = k
  const [x0, x1, z0, z1] = [c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2]
  const [y0, y1] = [c.y, c.y + c.h]
  const lit = { lit: 0.6, colour: '#d9d5cc' }
  b.turned(c.x, c.z, c.yaw, () => {
    b.card(x0, x1, y0, y1, z1, pic(sub(c.key), lit))
    b.box(x0, x1, y0, y1, z0, z1, flat(CARD, { lit: 0.6 }), ['top'])
    if (!near && c.w < 0.2) return
    // the sides carry a strip of the same print
    b.box(x0, x1, y0, y1, z0, z1, pic(sub(c.key, 0.04, 0.04, 0.3, 0.96), { ...lit, colour: '#aaa69e' }), near ? ['left', 'right', 'back'] : ['left', 'right'])
    // packing tape across the top
    if (near && c.w > 0.2) b.box(c.x - 0.03, c.x + 0.03, y1, y1 + 0.002, z0 + 0.005, z1 - 0.002, flat('#c9b58c'), ['top'])
  })
}

function paper(k: Kit, p: Paper, i: number) {
  leaning(k, p.x, p.y, p.z + i * 0.0007, p.w, p.h, p.tilt, k.pic(k.sub(p.key), { lit: 0.6, colour: '#d8d4cc' }))
}

/** A glass display counter: an aluminium frame round phones laid out under its top and behind its front. */
function counter(k: Kit, s: MobileShop) {
  if (!s.counterRun || s.focus !== 'phone') return
  const { b, flat, pic, sub, near } = k
  const [x0, x1] = s.counterRun
  const [y0, y1] = [s.step + 0.16, s.step + 0.88]
  const [z0, z1] = [-0.46, -0.03]
  const metal: Look = flat(s.trim, { lit: 0.65 })
  // the solid foot
  b.box(x0, x1, s.step, y0, z0, z1, flat(s.frame.colour, { lit: 0.5 }), ['front', 'left', 'right'])
  // the phones, seen through the front and through the top
  const bays = Math.max(1, Math.round((x1 - x0) / 0.85))
  const each = (x1 - x0) / bays
  for (let i = 0; i < bays; i++) {
    const [a, c] = [x0 + each * i, x0 + each * (i + 1)]
    const f = Math.min(0.9, each / 1.3)
    const from = (1 - f) * ((s.seed * 5.7 + i * 0.37) % 1)
    const inner: Look = { lit: 0.8, colour: '#dfe4e8', inner: 'cool' }
    b.card(a, c, y0, y1 - 0.03, z1 - 0.02, pic(sub('phones', from, i % 2 ? 0.02 : 0.3, from + f, i % 2 ? 0.68 : 0.98), inner))
    b.quad([a, y1 - 0.012, z1 - 0.02], [c, y1 - 0.012, z1 - 0.02], [c, y1 - 0.012, z0 + 0.02], [a, y1 - 0.012, z0 + 0.02], pic(sub('phones', 1 - from - f, 0.2, 1 - from, 0.85), { lit: 0.7, colour: '#e4e8ec' }))
    // posts between the panes
    if (i) b.box(a - 0.014, a + 0.014, y0, y1, z1 - 0.02, z1, metal, ['front', 'left', 'right'])
  }
  // the frame: top rails, foot rail and end posts
  const rail = (ax: number, bx: number, ay: number, by: number, az: number, bz: number) => b.box(ax, bx, ay, by, az, bz, metal, ['front', 'top', 'left', 'right', 'bottom', 'back'])
  rail(x0 - 0.012, x1 + 0.012, y1 - 0.03, y1, z1 - 0.03, z1 + 0.006)
  rail(x0 - 0.012, x1 + 0.012, y1 - 0.03, y1, z0, z0 + 0.03)
  rail(x0 - 0.012, x1 + 0.012, y0 - 0.02, y0 + 0.012, z1 - 0.03, z1 + 0.004)
  for (const x of [x0, x1 - 0.028]) {
    rail(x, x + 0.028, y1 - 0.03, y1 - 0.001, z0 + 0.03, z1 - 0.03)
    b.box(x, x + 0.028, y0, y1 - 0.03, z1 - 0.028, z1 + 0.002, metal, ['front', 'left', 'right'])
  }
  // its ends
  for (const [x, face] of [[x0, 'left'], [x1, 'right']] as const) b.box(x, x, y0, y1 - 0.03, z0, z1 - 0.02, pic(sub('phones', 0.1, 0.3, 0.4, 0.9), { lit: 0.6, colour: '#aab0b6' }), [face])
  if (!near) return
  // two or three phones on stands, their screens lit
  for (let i = 0; i < 3; i++) {
    const x = x0 + (x1 - x0) * (0.38 + i * 0.12 + 0.05 * Math.sin(s.seed * 50 + i))
    b.turned(x, -0.2, Math.sin(s.seed * 90 + i * 2) * 0.35, () => {
      b.box(x - 0.035, x + 0.035, y1, y1 + 0.02, -0.235, -0.18, flat('#d8dade'), ['front', 'top', 'left', 'right'])
      const lean = (z: number): [V, V, V, V] => [[x - 0.04, y1 + 0.018, z], [x + 0.04, y1 + 0.018, z], [x + 0.04, y1 + 0.17, z - 0.05], [x - 0.04, y1 + 0.17, z - 0.05]]
      b.quad(...lean(-0.19), flat('#17181c', { lit: 0.6 }))
      const [p, q, r, t] = lean(-0.188)
      const inset = (u: V, v: V, f: number): V => [u[0] + (v[0] - u[0]) * f, u[1] + (v[1] - u[1]) * f, u[2] + (v[2] - u[2]) * f]
      b.quad(inset(p, r, 0.08), inset(q, t, 0.08), inset(r, p, 0.08), inset(t, q, 0.08), pic(sub(`poster${(i * 2 + 1) % 6}`, 0.15, 0.2, 0.85, 0.85), { lit: 0.8, inner: 'cool' }))
    })
  }
}

/** A flat screen: rounded black bezel round a lit picture, on two feet. */
function tv(k: Kit, t: Tv) {
  const { b, flat, pic, sub, near } = k
  const h = t.w * 0.6
  const [x0, x1, y0] = [t.x - t.w / 2, t.x + t.w / 2, t.y + 0.05]
  b.turned(t.x, t.z, t.yaw, () => {
    b.box(x0, x1, y0, y0 + h, t.z - 0.045, t.z, flat('#14151a', { lit: 0.6 }), ['front', 'left', 'right', 'top', 'bottom'])
    b.card(x0 + 0.02, x1 - 0.02, y0 + 0.025, y0 + h - 0.02, t.z + 0.003, pic(sub(`poster${t.show}`, 0.04, 0.24, 0.96, 0.66), { lit: 0.8, inner: 'cool' }))
    if (near) for (const x of [x0 + t.w * 0.18, x1 - t.w * 0.18]) b.box(x - 0.025, x + 0.025, t.y, y0, t.z - 0.07, t.z + 0.03, flat('#22242a'), ['front', 'top', 'left', 'right'])
  })
}

/** The shelves the screens stand on: boards on dark uprights. */
function tvStand(k: Kit, s: MobileShop) {
  if (s.focus !== 'electro' || !s.tvs.length || !s.counterRun) return
  const { b, flat } = k
  const [x0, x1] = s.counterRun
  const wood = flat(s.frame.boards, { lit: 0.55 })
  const shelf = (y: number, z0: number, z1: number) => {
    b.box(x0, x1, y - 0.045, y, z0, z1, wood, ['front', 'top', 'bottom', 'left', 'right'])
    for (const x of [x0 + 0.03, x1 - 0.08]) b.box(x, x + 0.05, s.step, y - 0.045, z1 - 0.09, z1 - 0.04, flat('#3a3833'), ['front', 'left', 'right'])
  }
  shelf(s.step + 0.5, -0.46, -0.14)
  if (s.tvs.some((t) => t.z < -0.45)) shelf(Math.min(...s.tvs.filter((t) => t.z < -0.45).map((t) => t.y)), -0.7, -0.46)
  // small boxes crammed under the low shelf
  if (k.near) for (let x = x0 + 0.1, i = 0; x < x1 - 0.3; i++) {
    const w = 0.17 + 0.1 * ((i * 0.618 + s.seed * 9) % 1)
    carton(k, { key: (['carton_cooker', 'carton_blender', 'carton_speaker'] as const)[(i + Math.round(s.seed * 10)) % 3], x: x + w / 2, y: s.step, z: -0.3, w, h: 0.22 + 0.16 * ((i * 0.41) % 1), d: 0.2, yaw: Math.sin(i * 4.7 + s.seed * 30) * 0.12 })
    x += w + 0.03
  }
}

/** A pedestal fan: foot, column, motor, two guard rings and three blades. */
function fan(k: Kit, f: Fan) {
  const { b, flat, near } = k
  const paint = flat(f.colour, { lit: 0.6 })
  const hub = f.y + f.h
  b.turned(f.x, f.z, f.yaw, () => {
    drum(k, f.x, f.y, f.z, 0.14, 0.04, paint, paint, { segments: near ? 18 : 8 })
    drum(k, f.x, f.y + 0.04, f.z, 0.022, f.h - 0.09, flat('#9a9ea4', { lit: 0.6 }), paint, { segments: near ? 8 : 4 })
    tube(k, [[f.x, hub, f.z - 0.1], [f.x, hub, f.z + 0.03]], 0.055, near ? 12 : 6, paint)
    const r = 0.2
    tube(k, ring(f.x, hub, f.z + 0.055, r, near ? 24 : 10, true), 0.018, near ? 6 : 3, paint, true)
    if (near) tube(k, ring(f.x, hub, f.z + 0.075, r * 0.55, 18, true), 0.008, 5, paint, true)
    // the guard's struts, broad enough to read
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5
      const at = (rad: number, wide: number, z: number): V => [f.x + Math.cos(a + wide) * rad, hub + Math.sin(a + wide) * rad, z]
      // a blade, pitched
      b.quad(at(0.03, -0.6, f.z + 0.035), at(0.185, -0.55, f.z + 0.02), at(0.185, 0.5, f.z + 0.055), at(0.03, 0.6, f.z + 0.045), flat('#8fa6bd', { lit: 0.6 }))
      tube(k, [at(0.04, 1.05, f.z + 0.08), at(r, 1.05, f.z + 0.055)], 0.009, near ? 5 : 3, paint)
    }
    tube(k, [[f.x, hub, f.z + 0.03], [f.x, hub, f.z + 0.09]], 0.035, near ? 12 : 6, flat('#c03328', { lit: 0.6 }))
  })
}

/** A ceiling fan hung up to show. */
export function ceilingFan(k: Kit, x: number, y: number, z: number, top: number, colour: string, turn: number) {
  const { b, flat, near } = k
  const paint = flat(colour, { lit: 0.8 })
  drum(k, x, y + 0.05, z, 0.022, top - y - 0.05, paint, paint, { segments: near ? 8 : 4 })
  drum(k, x, y - 0.035, z, 0.11, 0.09, paint, paint, { under: true })
  disc(k, x, y - 0.037, z, 0.05, near ? 16 : 8, flat('#c9a24a', { lit: 0.8 }), -1)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + turn
    const at = (rad: number, wide: number, dy: number): V => [x + Math.cos(a + wide / rad) * rad, y + dy, z + Math.sin(a + wide / rad) * rad * 0.6]
    const blade: [V, V, V, V] = [at(0.1, -0.045, 0), at(0.1, 0.045, 0.012), at(0.46, 0.065, 0.02), at(0.46, -0.065, -0.008)]
    b.quad(...blade, paint)
    b.quad(blade[0], blade[3], blade[2], blade[1], paint)
  }
}

/** A board crowded with packets, stood by a jamb. */
function rack(k: Kit, s: MobileShop) {
  const r = s.rack
  if (!r) return
  const { b, flat, pic, sub } = k
  const [x0, x1, y0] = [r.x - r.w / 2, r.x + r.w / 2, s.step + 0.12]
  b.turned(r.x, r.z, r.yaw, () => {
    b.card(x0, x1, y0, y0 + r.h, r.z, pic(sub('wall_phone', 0.1 + (s.seed * 3) % 0.6, 0.05, 0.3 + (s.seed * 3) % 0.6, 0.98), { lit: 0.6 }))
    b.box(x0 - 0.02, x1 + 0.02, y0 + r.h, y0 + r.h + 0.04, r.z - 0.03, r.z + 0.01, flat(s.trim), ['front', 'top', 'left', 'right'])
    for (const x of [x0 - 0.02, x1]) b.box(x, x + 0.02, s.step, y0 + r.h, r.z - 0.03, r.z + 0.008, flat(s.trim), ['front', 'left', 'right'])
    b.box(x0, x1, y0, y0 + r.h, r.z - 0.02, r.z - 0.004, flat('#4a4a46'), ['back'])
  })
}

function standee(k: Kit, s: MobileShop) {
  const t = s.standee
  if (!t) return
  const { b, flat, pic, sub } = k
  b.turned(t.x, t.z, t.yaw, () => {
    b.box(t.x - 0.21, t.x + 0.21, 0.12, 0.72, t.z - 0.025, t.z - 0.002, flat('#4b4d52'), ['front', 'left', 'right', 'top', 'back'])
    b.card(t.x - 0.21, t.x + 0.21, 0.12, 0.72, t.z, pic(sub(`poster${t.poster}`), { lit: 0.6 }))
    for (const x of [t.x - 0.17, t.x + 0.13]) b.box(x, x + 0.04, 0, 0.12, t.z - 0.09, t.z + 0.05, flat('#4b4d52'), ['front', 'left', 'right', 'top'])
  })
}

export function buildMobile(k: Kit, s: MobileShop, rect: SignRect) {
  bayShell(k, s, rect)
  if (s.state === 'closed') return
  pictureRoom(k, s, s.focus === 'phone' ? 'wall_phone' : 'wall_electro')
  counter(k, s)
  tvStand(k, s)
  for (const t of s.tvs) tv(k, t)
  s.papers.forEach((p, i) => paper(k, p, i))
  for (const f of s.fans) fan(k, f)
  if (s.ceilingFan !== null) ceilingFan(k, s.ceilingFan, s.openTop - 0.3, -0.3, s.openTop, '#e6e2d8', s.seed * 9)
  for (const c of s.cartons) if (k.near || c.w > 0.2) carton(k, c)
  rack(k, s)
  standee(k, s)
  tubes(k, s)
  // phone shops burn a strip of light along the lintel
  if (k.near && s.focus === 'phone') k.b.box(s.openL + 0.08, s.openR - 0.08, s.openTop - 0.012, s.openTop + 0.006, -0.012, 0.012, { kind: KIND.lamp, colour: '#eaf4ff' }, ['front', 'bottom'])
}
