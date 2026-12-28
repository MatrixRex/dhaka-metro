// The shell of a shop: walls, signboard, frame, awnings, shutter and the lamps' fittings.
import * as T from 'three'
import { KIND } from '../material.ts'
import type { Lamp } from '../layout.ts'
import type { SurfaceName } from '../shared'
import type { Kit, Look, V } from './ctx.ts'
import { underSlope } from './slope.ts'

export { underSlope }

export interface Paint {
  surface: SurfaceName
  colour: string
}

/** The wall round an opening, up to `top`: left and right of it, over it, and the band across above `mid`. */
export function frontWall(k: Kit, o: { x0: number; x1: number; openL: number; openR: number; openTop: number; mid: number; top: number; left: Paint; right: Paint; over: Paint; band: Paint }) {
  k.wall(o.x0, o.openL, 0, o.mid, 0, o.left.surface, o.left.colour)
  k.wall(o.openR, o.x1, 0, o.mid, 0, o.right.surface, o.right.colour)
  k.wall(o.openL, o.openR, o.openTop, o.mid, 0, o.over.surface, o.over.colour)
  k.wall(o.x0, o.x1, o.mid, o.top, 0, o.band.surface, o.band.colour)
}

/** A board standing `z` off the wall with `face` on its front. */
export function signboard(k: Kit, o: { x0: number; x1: number; y0: number; y1: number; z: number; face: Look; sides: Look }) {
  k.b.card(o.x0, o.x1, o.y0, o.y1, o.z, o.face)
  k.b.box(o.x0, o.x1, o.y0, o.y1, 0, o.z, o.sides, ['left', 'right', 'top', 'bottom'])
}

export interface Span {
  x0: number
  x1: number
}

/** The painted wooden frame of the opening: the lintel and the two jambs. */
export function frame(k: Kit, o: { lintel: Span & { y0: number; y1: number }; jambs: Span[]; y0: number; y1: number; colour: string; jambColour: string; surface?: SurfaceName }) {
  const l = o.lintel
  k.block(l.x0, l.x1, l.y0, l.y1, 0, 0.06, o.surface ?? 'redwood', o.colour, {}, 'flrb')
  for (const j of o.jambs) k.block(j.x0, j.x1, o.y0, o.y1, -0.08, 0.04, o.surface ?? 'redwood', o.jambColour, {}, 'flr')
}

/**
 * A corrugated sheet from the wall at `wallY` out to `lipY`; the waves run down the slope. LOD1 is one flat sheet
 * with the same picture laid the same way.
 */
export function tinAwning(k: Kit, o: { x0: number; x1: number; wallY: number; lipY: number; out: number; tints: string[] }) {
  const { near, b, shared } = k
  const { x0: ax0, x1: ax1, wallY, lipY, out } = o
  const wave = 0.1
  const perWave = near ? 4 : 0
  const steps = near ? Math.round((ax1 - ax0) / wave) * perWave : 1
  const slopeN = new T.Vector3(0, out, wallY - lipY).normalize()
  const n6 = o.tints.length
  for (let i = 0; i < steps; i++) {
    const corner = (c: number) => {
      const x = ax0 + ((ax1 - ax0) * c) / steps
      const a = (c / (perWave || 1)) * Math.PI * 2
      const lift = near ? Math.sin(a) * 0.014 : 0
      const lean = near ? -Math.cos(a) * 0.014 * ((Math.PI * 2) / wave) : 0
      const n = new T.Vector3(lean, slopeN.y, slopeN.z).normalize()
      return { x, lift, n: [n.x, n.y, n.z] as V }
    }
    const p = corner(i)
    const q = corner(i + 1)
    const mid = (p.x + q.x) / 2
    const colour = o.tints[Math.min(n6 - 1, Math.floor(((mid - ax0) / (ax1 - ax0)) * n6))]
    const l = shared.layers.tin
    const slant = Math.hypot(out, wallY - lipY)
    const pos: V[] = [[p.x, lipY + p.lift, out], [q.x, lipY + q.lift, out], [q.x, wallY + q.lift, 0], [p.x, wallY + p.lift, 0]]
    const uvs = pos.map(() => [b.white.x, b.white.y])
    const tiles = [[p.x, 0], [q.x, 0], [q.x, slant], [p.x, slant]].map(([x, up]) => [(x - ax0) / l.w, up / l.h])
    // the waves are real up close, so the picture's own relief is left off (+16)
    const look: Look = { kind: KIND.surf, tint: l.layer + (near ? 16 : 0), colour, lit: 0.35 }
    const local = [0, 1, 2, 3].map(() => [0.5, 0.5, 1, 1])
    const nTop = [p.n, q.n, q.n, p.n]
    for (const f of [[0, 1, 2], [0, 2, 3]]) {
      b.tri(f.map((j) => pos[j]), f.map((j) => nTop[j]), f.map((j) => uvs[j]), f.map((j) => local[j]), look, f.map((j) => tiles[j]))
    }
  }
  // from below it is one flat sheet with the relief in its picture: nobody on the train sees it
  const l = shared.layers.tin
  const slant = Math.hypot(out, wallY - lipY)
  const low = 0.016
  b.quad([ax0, wallY - low, 0], [ax1, wallY - low, 0], [ax1, lipY - low, out], [ax0, lipY - low, out], { kind: KIND.surf, tint: l.layer, colour: o.tints[n6 >> 1], lit: 1, tile: [0, slant / l.h, (ax1 - ax0) / l.w, 0] })
}

/** The timber under a tin awning: knee braces, and with `rafters` also those and a beam at the lip and on the wall. */
export function awningTimber(k: Kit, o: { x0: number; x1: number; wallY: number; lipY: number; out: number; rafters: number[]; braces: number[]; braceFoot: number; braceAt?: number }) {
  const { b, near, shared } = k
  const { x0: ax0, x1: ax1, out } = o
  const under = underSlope(o)
  const timber: Look = { kind: KIND.surf, tint: shared.layers.timber.layer, colour: '#e1dad4', lit: 0.35 }
  if (o.rafters.length) {
    b.box(ax0 + 0.14, ax1 - 0.1, under(out - 0.16) - 0.06, under(out - 0.16), out - 0.19, out - 0.13, timber, ['front', 'bottom', 'left', 'right', 'back'])
  b.box(ax0 + 0.22, ax1 - 0.2, under(0.02) - 0.06, under(0.02), 0, 0.05, timber, ['front', 'bottom', 'left', 'right'])
    for (const x of o.rafters) k.bar([x, under(0, 0.07), 0], [x, under(out - 0.1, 0.06), out - 0.1], 0.065, timber)
  }
  // a brace ends inside its rafter or else against the sheet, so a short awning braces closer to the wall
  const at = o.braceAt ?? 0.72
  if (near) for (const x of o.braces) k.bar([x, o.braceFoot, 0.01], [x, under(at, o.rafters.length ? 0.09 : 0.02), at], 0.04, timber)
}

/** A concrete ledge over the shop. */
export function slabAwning(k: Kit, o: { x0: number; x1: number; y: number; out: number; colour: string }) {
  k.block(o.x0, o.x1, o.y, o.y + 0.11, 0, o.out, 'plaster', o.colour, {}, k.near ? 'flrtb' : 'ftb')
}

/** A rolling shutter in tin, from `y0` up to `y1`: one flat sheet, its ribs lying flat in the picture's relief. */
export function shutter(k: Kit, o: { x0: number; x1: number; y0: number; y1: number; z: number; colour: string }) {
  const { b, near, shared } = k
  const l = shared.layers.tin
  const { x0, x1, y0, y1, z } = o
  const white = [b.white.x, b.white.y]
  const look: Look = { kind: KIND.surf, tint: l.layer + 32, colour: o.colour, lit: 0.35 }
  const local = [0.5, 0.5, 1, 1]
  const n: V = [0, 0, 1]
  const at: V[] = [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]
  // the sheet's picture on its side: its ridges run across
  const tiles = [[y0 / l.w, x0 / l.h], [y0 / l.w, x1 / l.h], [y1 / l.w, x1 / l.h], [y1 / l.w, x0 / l.h]]
  for (const f of [[0, 1, 2], [0, 2, 3]]) b.tri(f.map((j) => at[j]), [n, n, n], [white, white, white], [local, local, local], look, f.map((j) => tiles[j]))
  // the bottom rail
  b.box(x0, x1, y0, y0 + 0.07, z - 0.01, z + 0.03, { colour: '#4a4c50', lit: 0.35 }, near ? ['front', 'top', 'bottom'] : ['front'])
}

/** The bare bulb and its holder, hanging with its top at `lamp.y` + 0.1. LOD0 only. */
export function bulbFitting(k: Kit, lamp: Lamp) {
  if (!k.near) return
  k.b.lathe(lamp.x, lamp.y - 0.06, lamp.z, [[0.012, 0], [0.036, 0.025], [0.036, 0.065], [0.02, 0.09]], 6, { kind: KIND.lamp, colour: lamp.colour })
  k.b.box(lamp.x - 0.028, lamp.x + 0.028, lamp.y + 0.03, lamp.y + 0.1, lamp.z - 0.028, lamp.z + 0.028, k.flat('#d8d4cc'), ['front', 'left', 'right', 'bottom'])
}

/** A tube light `half` each side of its lamp. LOD0 only. */
export function tubeFitting(k: Kit, lamp: Lamp, half: number) {
  if (!k.near) return
  k.b.box(lamp.x - half, lamp.x + half, lamp.y, lamp.y + 0.03, lamp.z - 0.015, lamp.z + 0.015, { kind: KIND.lamp, colour: lamp.colour }, ['front', 'bottom'])
}
