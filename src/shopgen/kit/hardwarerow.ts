// Draws one planned hardware and electrical shop into its bay.
import { KIND } from '../kinds.ts'
import type { SignRect } from './assemble.ts'
import type { Kit, Look, V } from './ctx.ts'
import { disc, drum, ring, tube } from './hardwaregeo.ts'
import type { Coil, HardwareShop, Hung, Stock, Tin } from './hardwareplan.ts'
import { aspect, bayShell, leaning, pictureRoom, tubes } from './mobilebase.ts'
import { ceilingFan } from './mobilerow.ts'

function hung(k: Kit, h: Hung, i: number, half: number) {
  const key = `hang${h.key}`
  // never stretched: its width follows its length, within reason
  const w = Math.min(0.44, h.h / aspect(k, key))
  const high = w * aspect(k, key)
  const z = h.z + i * 0.0006
  // a bunch by the jamb stays inside the bay, its lean included
  const x = Math.max(-half + w / 2 + 0.035, Math.min(half - w / 2 - 0.035, h.x))
  leaning(k, x, h.top - high / 2, z, w, high, h.tilt, k.cut(k.sub(key), { lit: 0.6, colour: '#d6d2c8' }))
}

/** A closed paint tin: the label round it, a bare rim and a lid. */
function tin(k: Kit, t: Tin) {
  const { flat, pic, sub, near } = k
  const lid = flat('#b9bcbf', { lit: 0.6 })
  drum(k, t.x, t.y, t.z, t.r, t.h, pic(sub(`tin${t.label}`), { lit: 0.6, colour: '#dcd8d0' }), lid, { segments: near ? 18 : 8, repeat: 2, base: t.turn })
  if (!near) return
  tube(k, ring(t.x, t.y + t.h, t.z, t.r - 0.004, 18, false), 0.006, 3, lid, true)
  disc(k, t.x, t.y + t.h + 0.003, t.z, t.r * 0.55, 16, flat('#9da1a5', { lit: 0.6 }))
}

function coil(k: Kit, c: Coil, i: number) {
  const { flat, near } = k
  const look = flat(c.colour, { lit: 0.6 })
  const around = near ? 20 : 10
  const sides = near ? 5 : 3
  if (!near) {
    // far off a stack is one fat ring
    const thick = (c.thick * c.count) / 1.3
    tube(k, ring(c.x, c.y + thick, c.z, c.r - thick / 2, around, false), thick, 5, look, true)
    return
  }
  for (let n = 0; n < c.count; n++) {
    const wob = (m: number) => Math.sin(i * 7.1 + n * m) * 0.018
    // each turn a little out of true, lying on the one below
    const r = c.r - c.thick + Math.sin(i + n * 2.3) * 0.012
    tube(k, ring(c.x + wob(3.7), c.y + c.thick * (1 + n * 1.85), c.z + wob(5.3), r, around, false), c.thick, sides, look, true)
    // a second turn inside it fills the coil
    if (n === c.count - 1) tube(k, ring(c.x + wob(2.1), c.y + c.thick * (1 + n * 1.85), c.z + wob(1.3), r - c.thick * 2.1, around, false), c.thick, sides, look, true)
  }
}

/** Buckets stacked one in the next, mouth up. */
function buckets(k: Kit, x: number, z: number, colour: string, n: number) {
  const { b, flat, near } = k
  const look = flat(colour, { lit: 0.6 })
  const seg = near ? 18 : 8
  const each = 0.062
  const count = near ? n : 1
  for (let i = 0; i < count; i++) {
    const y = i * each
    const high = near ? 0.27 : 0.27 + (n - 1) * each
    b.lathe(x, y, z, [[0.115, 0], [0.152, high]], seg, look, { open: true })
    if (near) tube(k, ring(x, y + high, z, 0.153, seg, false), 0.01, 5, look, true)
  }
  const top = (n - 1) * each + 0.27
  // the top one's dark inside
  disc(k, x, top - 0.02, z, 0.146, seg, flat('#3a3835', { lit: 0.5 }))
}

function stock(k: Kit, s: HardwareShop, c: Stock, i: number) {
  const { b, flat, pic, sub, near } = k
  const [x0, x1, z0, z1] = [c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2]
  const card = flat(['#a88a62', '#96794f', '#b59a74', '#8a7458'][i % 4], { lit: 0.6 })
  const from = (s.seed * 11 + i * 0.29) % 0.8
  b.turned(c.x, c.z, c.yaw, () => {
    b.box(x0, x1, c.y, c.y + c.h, z0, z1, card, near ? ['front', 'left', 'right', 'back'] : ['front', 'left', 'right'])
    // open at the top, full of fittings
    b.quad([x0, c.y + c.h - 0.004, z1], [x1, c.y + c.h - 0.004, z1], [x1, c.y + c.h - 0.004, z0], [x0, c.y + c.h - 0.004, z0], pic(sub(s.wallKey, from, 0.55, from + 0.14, 0.75), { lit: 0.6 }))
    if (near) b.card(x0 + c.w * 0.2, x1 - c.w * 0.2, c.y + c.h * 0.3, c.y + c.h * 0.7, z1 + 0.002, flat('#e8e2d0', { lit: 0.6 }))
  })
}

function counter(k: Kit, s: HardwareShop) {
  if (!s.counterRun) return
  const { b, flat, block } = k
  const [x0, x1] = s.counterRun
  const { surface, colour } = s.frame
  const top = s.step + 0.86
  block(x0, x1, s.step, top - 0.04, -0.46, -0.12, surface, colour, { deep: 0.15 }, 'flr')
  block(x0 - 0.02, x1 + 0.02, top - 0.04, top, -0.48, -0.09, surface, colour, {}, 'flrtb')
  // glazed bays on its face, the small stock showing, between wooden stiles
  const n = Math.max(1, Math.round((x1 - x0) / 0.55))
  const w = (x1 - x0) / n
  const stile = flat(s.frame.boards, { lit: 0.55 })
  for (let i = 0; i < n; i++) {
    const [a, c] = [x0 + w * i + 0.045, x0 + w * (i + 1) - 0.045]
    const from = (s.seed * 13 + i * 0.31) % 0.75
    b.card(a, c, s.step + 0.14, top - 0.12, -0.118, k.pic(k.sub(s.wallKey, from, 0.18, from + (c - a) / 3.4, 0.5), { lit: 0.55, colour: '#d8d4ca' }))
    for (const [y0, y1] of [[s.step + 0.11, s.step + 0.14], [top - 0.12, top - 0.09]]) b.box(a - 0.02, c + 0.02, y0, y1, -0.12, -0.103, stile, ['front', 'top', 'bottom'])
    for (const x of [a - 0.02, c]) b.box(x, x + 0.02, s.step + 0.14, top - 0.12, -0.12, -0.104, stile, ['front', 'left', 'right'])
  }
}

function pipes(k: Kit, s: HardwareShop) {
  const { flat, near } = k
  s.pipes.forEach((p, i) => {
    if (!near && i % 3) return
    const r = near ? 0.027 : 0.045
    const look: Look = flat(p.colour, { lit: 0.6 })
    const a: V = [p.x, s.step, p.z + 0.04]
    const c: V = [p.x + p.lean * p.h, s.step + Math.min(p.h, s.openTop - s.step - 0.03), p.z - 0.04]
    tube(k, [a, c], r, near ? 10 : 4, look)
    // its open end, dark
    if (near) disc(k, c[0], c[1] + 0.002, c[2], r * 0.65, 10, flat('#2a2a28'))
  })
}

function ladder(k: Kit, s: HardwareShop) {
  const l = s.ladder
  if (!l) return
  const { flat, near } = k
  const look = flat('#a8adb2', { lit: 0.6 })
  const [foot, head] = [l.z + 0.18, 0.04]
  const rail = (x: number) => tube(k, [[x, 0, foot], [x, l.h, head]], 0.024, near ? 8 : 4, look)
  rail(l.x - 0.17)
  rail(l.x + 0.17)
  if (!near) return
  for (let y = 0.28; y < l.h - 0.1; y += 0.28) {
    const z = foot + ((head - foot) * y) / l.h
    tube(k, [[l.x - 0.17, y, z], [l.x + 0.17, y, z]], 0.019, 6, look)
  }
}

export function buildHardware(k: Kit, s: HardwareShop, rect: SignRect) {
  bayShell(k, s, rect)
  if (s.state === 'closed') return
  const { b, flat, near } = k
  pictureRoom(k, s, s.wallKey, '#e8e4da')
  counter(k, s)
  s.hung.forEach((h, i) => hung(k, h, i, s.width / 2))
  // the pole the bunches are tied to
  tube(k, [[s.openL + 0.02, s.openTop - 0.03, 0.0], [s.openR - 0.02, s.openTop - 0.03, 0.0]], 0.022, near ? 8 : 4, flat('#8a7250', { lit: 0.6 }))
  s.tins.forEach((t) => tin(k, t))
  s.coils.forEach((c, i) => coil(k, c, i))
  for (const p of s.buckets) buckets(k, p.x, p.z, p.colour, p.n)
  s.cartons.forEach((c, i) => stock(k, s, c, i))
  pipes(k, s)
  ladder(k, s)
  s.ceilingFans.forEach((f, i) => ceilingFan(k, f.x, s.openTop - f.drop, -0.34 - (i % 2) * 0.08, s.openTop + 0.02, f.colour, s.seed * 9 + i * 2))
  for (const p of s.bulbs) {
    const y = s.openTop - p.drop - 0.09
    if (!near) continue
    drum(k, p.x, y + 0.07, -0.06, 0.02, p.drop + 0.02, flat('#e4e0d6'), flat('#e4e0d6'), { segments: 6 })
    b.lathe(p.x, y, -0.06, [[0.012, 0], [0.04, 0.025], [0.04, 0.05], [0.022, 0.08]], 10, { kind: KIND.lamp, colour: p.colour })
    disc(k, p.x, y, -0.06, 0.012, 10, { kind: KIND.lamp, colour: p.colour }, -1)
  }
  tubes(k, s)
}
