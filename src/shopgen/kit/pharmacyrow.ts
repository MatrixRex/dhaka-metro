// Builds planned pharmacies side by side into one geometry per level of detail, on the grocery's shell and front.
import type * as T from 'three'
import type { ShopArt } from '../assets'
import { Builder } from '../build.ts'
import type { ShopSurfaces } from '../shared'
import { bayFace, front, shell, type SignRect } from './assemble.ts'
import { INSIDE } from './back.ts'
import { createKit, type Kit, type Look, type TargetMeta, type V } from './ctx.ts'
import { COUNTER_H, type Carton, type PharmacyShop, type Poster } from './pharmacyplan.ts'
import { centres, ROOM_Z } from './plan.ts'
import { tubeFitting } from './shell.ts'

/** the counter's face, just back from the facade */
const FACE = -0.02
const SHELVES = { alu: 'shelves_pale', wood: 'shelves_wood' }
/** the glass cabinets keep the tidier shelves */
const CABINET = { alu: 'cabinet_pale', wood: 'cabinet_wood' }
const COUNTER = { alu: 'counter_alu', wood: 'counter_wood' }
const EDGE = { alu: '#9a9c9a', wood: '#6e4526' }

/** Shelves round three walls, and the dark overhead. */
function room(k: Kit, s: PharmacyShop) {
  const { b, flat, pic, sub, near } = k
  const { openL, openR, step } = s
  const top = s.openTop + 0.04
  const key = SHELVES[s.shelves]
  const inside: Look = { ...INSIDE, deep: 0.3, colour: '#eeebe4' }
  const shelf = (from: number, to: number, flip: boolean, colour = inside.colour) =>
    pic(flip ? sub(key, to, 0, from, 1) : sub(key, from, 0, to, 1), { ...inside, colour })
  // how many metres of wall the whole picture covers at this height: every crop keeps that scale, so no carton stretches
  const full = ((top - step) * k.meta.items[key].w) / k.meta.items[key].h
  const bays = Math.ceil((openR - openL) / full)
  const wide = (openR - openL) / bays
  const frac = wide / full
  const off = (s.seed * 7.31) % 1
  for (let i = 0; i < bays; i++) {
    const from = (1 - frac) * ((off + i * 0.43) % 1)
    b.card(openL + wide * i, openL + wide * (i + 1), step, top, ROOM_Z, shelf(from, from + frac, (i + s.seed) % 2 === 1))
  }
  const deep = Math.min(1, (-0.1 - ROOM_Z) / full)
  const start = (1 - deep) * off
  const side = shelf(start, start + deep, false, '#d2cfc7')
  b.quad([openL, step, -0.08], [openL, step, ROOM_Z], [openL, top, ROOM_Z], [openL, top, -0.08], side)
  b.quad([openR, step, ROOM_Z], [openR, step, -0.08], [openR, top, -0.08], [openR, top, ROOM_Z], side)
  b.quad([openL, top, ROOM_Z], [openR, top, ROOM_Z], [openR, top, -0.02], [openL, top, -0.02], flat('#55524a', INSIDE))

  // the glass-doored cabinets at the jambs, standing on the counter's ends
  const y0 = step + COUNTER_H
  const frame: Look = flat('#8f8a7e', { lit: 0.4 })
  for (const [x0, x1, inner] of [[openL + 0.07, openL + 0.31, 'right'], [openR - 0.31, openR - 0.07, 'left']] as const) {
    b.box(x0, x1, y0, top - 0.06, -0.3, -0.12, frame, ['front', inner])
    b.card(x0 + 0.025, x1 - 0.025, y0 + 0.03, top - 0.09, -0.118, pic(sub(CABINET[s.shelves], 0.05, 0.02, 0.17, 0.98), { lit: 0.8, deep: 0.3 }))
    if (near) b.box((x0 + x1) / 2 - 0.006, (x0 + x1) / 2 + 0.006, y0 + 0.03, top - 0.09, -0.118, -0.11, frame, ['front'])
  }

  if (s.fridge !== null) {
    const [x0, x1, y1, z1] = [s.fridge - 0.26, s.fridge + 0.26, step + 1.24, ROOM_Z + 0.34]
    b.box(x0, x1, step, y1, ROOM_Z, z1, flat('#c6c6c0', { lit: 0.8, deep: 0.4 }), ['left', 'right', 'top'])
    b.card(x0, x1, step, y1, z1, pic(sub('fridge'), { lit: 0.8, deep: 0.35, colour: '#d8d8d4' }))
    if (near) {
      carton(k, { x: s.fridge - 0.08, y: 0, z: z1 - 0.14, w: 0.2, h: 0.09, d: 0.12, yaw: 0.15, face: 1 }, y1)
      carton(k, { x: s.fridge - 0.06, y: 0.09, z: z1 - 0.14, w: 0.15, h: 0.07, d: 0.1, yaw: -0.2, face: 4 }, y1)
      carton(k, { x: s.fridge + 0.15, y: 0, z: z1 - 0.12, w: 0.14, h: 0.12, d: 0.1, yaw: -0.3, face: 2 }, y1)
    }
  }
}

/** One pasted paper, leaning a little, just off the face. */
function paste(k: Kit, p: Poster, i: number) {
  const [c, s] = [Math.cos(p.tilt), Math.sin(p.tilt)]
  const at = (u: number, v: number): V => [p.x + (u * p.w * c - v * p.h * s) / 2, p.y + (u * p.w * s + v * p.h * c) / 2, FACE + 0.003 + i * 0.0006]
  k.b.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), k.cut(k.sub(p.key), { lit: 0.55, colour: '#c9c4ba' }))
}

/** Solid from jamb to jamb: its face, its top, the shaded gap under it, its posters and the boxes at its ends. */
function counter(k: Kit, s: PharmacyShop) {
  const { b, flat, pic, sub } = k
  const [x0, x1] = [s.openL + 0.06, s.openR - 0.06]
  const [foot, top] = [s.step + 0.05, s.step + COUNTER_H]
  const key = COUNTER[s.finish]
  b.card(x0, x1, foot, top - 0.03, FACE, pic(sub(key), { lit: 0.55, colour: '#d2cec6' }))
  b.box(x0 + 0.03, x1 - 0.03, s.step, foot, -0.3, -0.07, flat('#201d18', { deep: 0.4 }), ['front'])
  const edge = flat(EDGE[s.finish], { lit: 0.6 })
  b.box(x0 - 0.02, x1 + 0.02, top - 0.03, top, -0.46, FACE + 0.03, edge, ['front', 'top', 'bottom', 'left', 'right'])
  s.posters.forEach((p, i) => paste(k, p, i))

  for (const c of s.cartons) carton(k, c, top)
}

/** One box, turned where it was set down: its printed face to the street and on top, plain ends. */
function carton(k: Kit, c: Carton, on: number) {
  const { b, pic, sub, near } = k
  const key = c.face < 0 ? 'saline' : `med${c.face}`
  const lit = { lit: 0.6, colour: '#d6d2c9' }
  const plain = c.face < 0 ? sub(key, 0.06, 0.06, 0.45, 0.3) : sub(key, 0.02, 0.1, 0.14, 0.9)
  const [y0, y1] = [on + c.y, on + c.y + c.h]
  const [x0, x1, z0, z1] = [c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2]
  b.turned(c.x, c.z, c.yaw, () => {
    b.card(x0, x1, y0, y1, z1, pic(sub(key), lit))
    b.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], pic(c.face < 0 ? plain : sub(key), lit))
    if (!near) return
    b.box(x0, x1, y0, y1, z0, z1, pic(plain, { ...lit, colour: '#b4b0a8' }), ['left', 'right', 'back'])
  })
}

/** All that stands in and on the face. */
function inside(k: Kit, s: PharmacyShop, rect: SignRect) {
  front(k, s, rect)
  if (s.state === 'closed') return
  room(k, s)
  counter(k, s)
  for (const lamp of s.lamps) if (lamp.kind === 'tube') tubeFitting(k, lamp, lamp.len / 2)
}

/** A pharmacy as one bay of a building: its face up to SHOP_H and its room, nothing above, behind or beside. */
export function pharmacyBay(k: Kit, s: PharmacyShop, rect: SignRect) {
  bayFace(k, s)
  inside(k, s, rect)
}

export function buildPharmacyRow(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, shops: PharmacyShop[], rects: SignRect[], lod: 0 | 1): T.BufferGeometry {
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
