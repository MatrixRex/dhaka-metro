// Draws one planned glass-and-aluminium front into its bay. No glass is drawn: the frame, the door, the vinyl stuck
// to the panes and the goods standing behind them say it is there.
import type { SignRect } from './assemble.ts'
import { INSIDE } from './back.ts'
import type { Kit, Look, V } from './ctx.ts'
import type { Decal, Dummy, GlassShop } from './glassplan.ts'
import { disc, drum, ring, tube } from './hardwaregeo.ts'
import { aspect, bayShell, pictureRoom, tubes } from './mobilebase.ts'

/** the glazing's plane */
const PANE = -0.04

function dummy(k: Kit, d: Dummy, foot: number, look: Look) {
  const key = `dummy${d.key}`
  const w = d.h / aspect(k, key)
  k.b.card(d.x - w / 2, d.x + w / 2, foot, foot + d.h, d.z, k.cut(k.sub(key), look))
}

function decal(k: Kit, d: Decal) {
  const { flat, b, near } = k
  const z = PANE + 0.02
  const look = flat(d.colour, { lit: 0.6 })
  if (d.shape === 'specs') {
    const r = d.r * 0.62
    for (const s of [-1, 1]) tube(k, ring(d.x + s * d.r * 0.8, d.y, z, r, near ? 24 : 10, true, 0.78), 0.016, near ? 6 : 3, look, true)
    tube(k, [[d.x - d.r * 0.2, d.y + r * 0.2, z], [d.x, d.y + r * 0.34, z], [d.x + d.r * 0.2, d.y + r * 0.2, z]], 0.012, near ? 5 : 3, look)
    for (const s of [-1, 1]) tube(k, [[d.x + s * d.r * 1.38, d.y + r * 0.2, z], [d.x + s * d.r * 1.7, d.y + r * 0.45, z]], 0.012, 4, look)
    return
  }
  // a burst or a round of coloured film, with a paler heart
  const points = d.shape === 'tag' ? 4 : near ? 24 : 8
  const fan = (radius: (i: number) => number, at: number, colour: Look) => {
    const white = [b.white.x, b.white.y]
    const n: V = [0, 0, 1]
    const local = [0.5, 0.5, 1, 1]
    const p = (i: number): V => {
      const a = (i / points) * Math.PI * 2 + (d.shape === 'tag' ? 0.2 : 0)
      return [d.x + Math.cos(a) * radius(i), d.y + Math.sin(a) * radius(i), at]
    }
    for (let i = 0; i < points; i++) b.tri([[d.x, d.y, at], p(i), p(i + 1)], [n, n, n], [white, white, white], [local, local, local], colour)
  }
  fan((i) => d.r * (d.shape === 'star' && i % 2 ? 0.72 : 1), z, look)
  fan(() => d.r * 0.5, z + 0.002, flat('#f6f0de', { lit: 0.6 }))
  b.box(d.x - d.r * 0.34, d.x + d.r * 0.34, d.y - d.r * 0.08, d.y + d.r * 0.08, z + 0.003, z + 0.004, look, ['front'])
}

function glazing(k: Kit, s: GlassShop) {
  const { b, flat, near } = k
  const { openL, openR, openTop, step, transom } = s
  const metal = flat(s.metal, { lit: 0.65 })
  const [d0, d1] = s.door
  const bar = (x0: number, x1: number, y0: number, y1: number, z0 = PANE - 0.035, z1 = PANE + 0.035) => b.box(x0, x1, y0, y1, z0, z1, metal, near ? ['front', 'left', 'right', 'top', 'bottom'] : ['front'])
  // the head and the rail over the door; the sill and a kick panel under the fixed panes
  bar(openL, openR, openTop - 0.05, openTop)
  bar(openL, openR, transom - 0.025, transom + 0.025, PANE - 0.033, PANE + 0.033)
  for (const x of s.mullions) bar(x - 0.028, x + 0.028, step, openTop - 0.04, PANE - 0.034, PANE + 0.034)
  for (const [a, c] of [[openL, d0], [d1, openR]]) {
    if (c - a < 0.1) continue
    b.box(a, c, step, step + 0.3, PANE - 0.03, PANE + 0.02, flat(s.frame.boards, { lit: 0.5 }), ['front', 'top'])
    bar(a, c, step + 0.3, step + 0.345, PANE - 0.032, PANE + 0.032)
    bar(a, c, step, step + 0.05, PANE - 0.031, PANE + 0.031)
    if (s.band) {
      const { y, h, colour, stripe } = s.band
      b.card(a, c, y, y + h, PANE + 0.012, flat(colour, { lit: 0.55 }))
      b.card(a, c, y - 0.045, y - 0.015, PANE + 0.012, flat(stripe, { lit: 0.55 }))
      // diamonds cut out of the frost
      if (near) for (let x = a + 0.12; x < c - 0.1; x += 0.17) b.quad([x - 0.035, y + h / 2, PANE + 0.015], [x, y + h / 2 - 0.035, PANE + 0.015], [x + 0.035, y + h / 2, PANE + 0.015], [x, y + h / 2 + 0.035, PANE + 0.015], flat(stripe, { lit: 0.55 }))
    }
  }
  // the door, hinged on its left post and perhaps standing open into the shop
  const [w, top] = [d1 - d0 - 0.075, transom - 0.035]
  const x0 = d0 + 0.038
  const door = () => {
    const rail = (ax: number, bx: number, ay: number, by: number) => bar(ax, bx, ay, by, PANE - 0.05, PANE - 0.005)
    rail(x0, x0 + 0.055, step + 0.01, top)
    rail(x0 + w - 0.055, x0 + w, step + 0.01, top)
    rail(x0 + 0.055, x0 + w - 0.055, top - 0.06, top)
    rail(x0 + 0.055, x0 + w - 0.055, step + 0.01, step + 0.17)
    rail(x0 + 0.055, x0 + w - 0.055, step + 0.98, step + 1.03)
    const hx = x0 + w - 0.11
    tube(k, [[hx, step + 0.86, PANE - 0.004], [hx, step + 0.88, PANE + 0.04], [hx, step + 1.24, PANE + 0.04], [hx, step + 1.26, PANE - 0.004]], 0.016, near ? 8 : 4, flat('#d9dbde', { lit: 0.7 }))
    if (near) b.card(x0 + w * 0.3, x0 + w * 0.62, step + 1.32, step + 1.42, PANE - 0.02, flat('#c8202a', { lit: 0.6 }))
  }
  // turned about the hinge: a positive yaw swings the free edge back
  if (s.swing) b.turned(x0, PANE - 0.03, s.swing, door)
  else door()
}

/** A rail of shirts and kurtas along the back. */
function garments(k: Kit, s: GlassShop) {
  if (!s.garments.length) return
  const { flat, cut, sub, near, b } = k
  const y = s.openTop - 0.34
  tube(k, [[s.openL, y, -0.7], [s.openR, y, -0.7]], 0.018, near ? 8 : 4, flat('#b9bcc0', INSIDE))
  s.garments.forEach((g, i) => {
    if (!near && i % 3) return
    const key = `dummy${g.key}`
    const h = g.h
    // the body of the dummy's clothes, without the head or the feet
    const w = (h / (aspect(k, key) * 0.4)) * 0.8
    b.card(g.x - w / 2, g.x + w / 2, y - h - 0.02, y - 0.02, -0.68 + (i % 4) * 0.016, cut(sub(key, 0.1, 0.17, 0.9, 0.57), { lit: 0.9, deep: 0.3, colour: g.shade }))
  })
}

/** A tailor's cutting table with bolts of cloth on and under it. */
function table(k: Kit, s: GlassShop) {
  if (s.kind !== 'tailor') return
  const { b, flat, near } = k
  const [d0, d1] = s.door
  const [a, c] = d0 - s.openL > s.openR - d1 ? [s.openL, d0] : [d1, s.openR]
  if (c - a < 0.6) return
  const [x0, x1] = [a + (c - a) * 0.34, c - 0.06]
  const top = s.step + 0.82
  const wood = flat('#8a5a34', { lit: 0.7 })
  b.box(x0, x1, top - 0.06, top, -0.62, -0.18, wood, ['front', 'top', 'left', 'right', 'bottom'])
  for (const x of [x0 + 0.02, x1 - 0.08]) b.box(x, x + 0.06, s.step, top - 0.06, -0.3, -0.24, wood, ['front', 'left', 'right'])
  const cloth = ['#1f2a44', '#5a1f28', '#7a7f86', '#2f4a3a', '#c9b48c', '#24242a', '#8a9ab8', '#e8e4da']
  const pick = (i: number) => cloth[(i + Math.round(s.seed * 50)) % cloth.length]
  // bolts lying end on to the street, stacked unevenly
  let n = 0
  for (const [y, from, gap] of [[top, x0 + 0.08, 0.135], [top + 0.1, x0 + 0.15, 0.17], [s.step + 0.07, x0 + 0.16, 0.15]] as const) {
    for (let x = from; x < x1 - 0.08; x += gap, n++) {
      tube(k, [[x, y + 0.055, -0.55], [x + Math.sin(n * 3.3) * 0.02, y + 0.055, -0.22]], 0.052 + (n % 3) * 0.006, near ? 12 : 6, flat(pick(n), { lit: 0.7 }))
      if (near) tube(k, [[x, y + 0.055, -0.24], [x, y + 0.055, -0.205]], 0.016, 8, flat('#a88a62', { lit: 0.7 }))
    }
  }
}

/** An optician's counter, its top set out with frames on little stands. */
function optics(k: Kit, s: GlassShop) {
  if (s.kind !== 'optical') return
  const { b, flat, pic, sub, near } = k
  const [d0, d1] = s.door
  for (const [a, c] of [[s.openL, d0], [d1, s.openR]]) {
    if (c - a < 0.45) continue
    const [x0, x1, top] = [a + 0.06, c - 0.06, s.step + 0.86]
    b.box(x0, x1, s.step, top - 0.16, -0.5, -0.2, flat('#e4e2dc', { lit: 0.6 }), ['front', 'left', 'right'])
    b.card(x0, x1, top - 0.16, top - 0.02, -0.2, pic(sub('in_optic', 0.1, 0.3, Math.min(0.9, 0.1 + (x1 - x0) / 3), 0.45), { lit: 0.9, inner: 'cool' }))
    b.box(x0 - 0.01, x1 + 0.01, top - 0.02, top, -0.52, -0.18, flat(s.metal, { lit: 0.7 }), ['front', 'top', 'left', 'right', 'bottom'])
    let n = 0
    for (let x = x0 + 0.1; near && x < x1 - 0.08; x += 0.19, n++) {
      const z = -0.28 - (n % 2) * 0.12
      const h = 0.05 + (n % 3) * 0.028
      drum(k, x, top, z, 0.016, h, flat('#f2f2ee'), flat('#f2f2ee'), { segments: 6 })
      const rim = flat(['#141518', '#6a3a1c', '#b9bcc0', '#8a1c24'][n % 4], { lit: 0.7 })
      for (const side of [-1, 1]) tube(k, ring(x + side * 0.039, top + h + 0.026, z, 0.032, near ? 10 : 6, true, 0.75), 0.006, near ? 4 : 3, rim, true)
      tube(k, [[x - 0.008, top + h + 0.032, z], [x + 0.008, top + h + 0.032, z]], 0.005, 3, rim)
    }
  }
}

export function buildGlassfront(k: Kit, s: GlassShop, rect: SignRect) {
  bayShell(k, s, rect)
  const { b, flat, pic, sub, block } = k
  const { openL, openR, step } = s
  const half = s.width / 2
  // a second, lower step in front of the door, tiled
  const [d0, d1] = s.door
  block(-half + 0.04, half - 0.04, 0, 0.11, 0.16, 0.36 + (d1 - d0 > 0.82 ? 0.04 : 0), 'plaster', '#c4bfb4', {}, 'ftlr')
  if (s.cladding) {
    const tile = flat(s.cladding, { lit: 0.5 })
    for (const [x0, x1] of [[-half + 0.012, openL - 0.012], [openR + 0.012, half - 0.012]]) {
      // tiles up the piers, a joint between each
      for (let y = 0.02; y < s.openTop - 0.05; y += 0.42) b.box(x0, x1, y, Math.min(y + 0.4, s.openTop), 0, 0.022, tile, ['front', 'left', 'right', 'top', 'bottom'])
    }
  }
  if (s.state === 'closed') return
  pictureRoom(k, s, s.kind === 'optical' ? 'in_optic' : s.kind === 'tailor' ? 'in_tailor' : 'in_clothes', '#dfe4e6')
  // the shop's floor, polished
  b.quad([openL, step + 0.003, PANE], [openR, step + 0.003, PANE], [openR, step + 0.003, -0.85], [openL, step + 0.003, -0.85], flat('#b8b0a0', INSIDE))
  garments(k, s)
  for (const d of s.dummies) {
    drum(k, d.x, step, d.z - 0.012, 0.15, 0.05, flat('#3a3c40', INSIDE), flat('#55575c', INSIDE), { segments: k.near ? 16 : 8 })
    dummy(k, d, step + 0.05, { lit: 0.9, deep: 0.25, colour: '#dedbd6' })
  }
  table(k, s)
  optics(k, s)
  glazing(k, s)
  for (const d of s.decals) decal(k, d)
  if (s.outside) {
    const d = s.outside
    drum(k, d.x, 0.11, d.z - 0.015, 0.16, 0.05, flat('#3a3c40'), flat('#55575c'), { segments: k.near ? 16 : 8 })
    dummy(k, d, 0.16, { lit: 0.6, colour: '#d8d4ce' })
  }
  // a doormat
  b.box((d0 + d1) / 2 - 0.26, (d0 + d1) / 2 + 0.26, step, step + 0.01, 0.01, 0.14, pic(sub(s.kind === 'optical' ? 'in_optic' : 'in_clothes', 0.2, 0.2, 0.4, 0.3), { colour: '#6a4a44' }), ['top', 'front'])
  disc(k, (d0 + d1) / 2, s.openTop - 0.001, -0.4, 0.09, 16, { kind: 5, colour: '#fff4dc' }, -1)
  tubes(k, s)
}
