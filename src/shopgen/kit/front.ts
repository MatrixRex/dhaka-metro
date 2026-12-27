// The goods standing in front: boxes carrying their painted unwraps, the water pack and the round things.
import type { Rect } from '../assets'
import { gasCylinder, jug, openSack, tiedSack, type RoundArt, type RoundProp } from '../round.ts'
import type { Kit, Look, V } from './ctx.ts'

export const FRONT: Look = { lit: 0.8 }

type Face = 'front' | 'left' | 'right' | 'top' | 'back'

/** A box carrying its painted unwrap, `name`_front and so on. `z` is its front, `d` its depth. */
export function boxed(k: Kit, name: string, x0: number, x1: number, y0: number, y1: number, z: number, d: number, faces: Face[] = ['front', 'left', 'right', 'top', 'back'], back: Face = 'front', tint = 0) {
  // the far side and the back are the near side and the front over again
  for (const face of faces) k.b.box(x0, x1, y0, y1, z - d, z, k.pic(k.sub(`${name}_${face === 'right' ? 'left' : face === 'back' ? back : face}`), { ...FRONT, tint }), [face])
}

/**
 * The shrink-wrapped water pack: top edges and corners bevelled all round. Each vertex takes the normal of the flat
 * side it borders, so the sides stay flat and the bevels shade softly between them.
 */
export function waterPack(k: Kit, x0: number, x1: number, y0: number, y1: number, z: number, d: number) {
  const { b, sub, pic } = k
  const c = 0.035
  const ys = y1 - c
  const zb = z - d
  const cutAt = c / (y1 - y0)
  const SIDES = ['front', 'right', 'back', 'left'] as const
  const NORMAL: Record<(typeof SIDES)[number], V> = { front: [0, 0, 1], right: [1, 0, 0], back: [0, 0, -1], left: [-1, 0, 0] }
  const [mx, mz] = [(x0 + x1) / 2, (z + zb) / 2]
  // twelve points round, anticlockwise from above: three to a side (its middle is where the picture folds)
  const ring = (y: number, inset: number, r: number): V[] => {
    const [a, e, f, g] = [x0 + inset, x1 - inset, z - inset, zb + inset]
    return [[a + r, y, f], [mx, y, f], [e - r, y, f], [e, y, f - r], [e, y, mz], [e, y, g + r], [e - r, y, g], [mx, y, g], [a + r, y, g], [a, y, g + r], [a, y, mz], [a, y, f - r]]
  }
  const foot = ring(y0, 0, c)
  const shoulder = ring(ys, 0, c)
  const crown = ring(y1, c, c * 0.41)
  const up: V = [0, 1, 0]
  const down: V = [0, -1, 0]
  const tri = (at: V[], n: V[], uvs: number[][], look: Look) => b.tri(at, n, uvs, at.map(() => [0.5, 0.5, 1, 1]), look)
  /** 0 at the near edge, 1 in the middle, 0 again at the far edge: half a picture, mirrored */
  const fold = (p: number, from: number, to: number) => {
    const t = Math.min(1, Math.max(0, (p - from) / (to - from)))
    return 1 - Math.abs(2 * t - 1)
  }
  // all four sides carry the one half of the front
  const half = 'waterpack_front'
  for (let i = 0; i < 12; i++) {
    const j = (i + 1) % 12
    // every third step is a corner bevel
    const s = Math.floor(i / 3)
    const corner = i % 3 === 2
    const na = NORMAL[SIDES[s]]
    const nb = NORMAL[SIDES[corner ? (s + 1) % 4 : s]]
    const along = s % 2 === 0 ? (p: V) => fold(p[0], x0, x1) : (p: V) => fold(p[2], zb, z)
    const uv = (r: Rect, p: V, v: number) => [r.x + r.w * along(p), r.y + r.h * v]
    const wall = pic(sub(half, 0, cutAt, 1, 1), FRONT)
    const slope = pic(sub(half, 0, 0, 1, cutAt), FRONT)
    for (const [look, lo, hi, nlo, nhi] of [
      [wall, foot, shoulder, [na, nb], [na, nb]],
      [slope, shoulder, crown, [na, nb], [up, up]],
    ] as [Look, V[], V[], V[], V[]][]) {
      const r = look.uv!
      const at = [lo[i], lo[j], hi[j], hi[i]]
      const n = [nlo[0], nlo[1], nhi[1], nhi[0]]
      const uvs = [uv(r, lo[i], 1), uv(r, lo[j], 1), uv(r, hi[j], 0), uv(r, hi[i], 0)]
      for (const f of [[0, 1, 2], [0, 2, 3]]) tri(f.map((p) => at[p]), f.map((p) => n[p]), f.map((p) => uvs[p]), look)
    }
  }
  // a quarter of the top, mirrored both ways; fans from the middle keep each triangle within its quarter
  const lid = sub('waterpack_top')
  const onTop = (p: V) => [lid.x + lid.w * fold(p[0], x0, x1), lid.y + lid.h * fold(p[2], zb, z)]
  const over: V = [mx, y1, mz]
  const under: V = [mx, y0, mz]
  for (let i = 0; i < 12; i++) {
    const j = (i + 1) % 12
    const t = [over, crown[i], crown[j]]
    tri(t, [up, up, up], t.map(onTop), pic(lid, FRONT))
    const u = [under, foot[j], foot[i]]
    tri(u, [down, down, down], u.map(onTop), pic(lid, FRONT))
  }
}

// the same numbers as in pack.mjs: where the kept half of each wrap starts
const HALF: Record<string, number> = { jug: 0.25, gas: 0, 'sack-rice': 0, 'sack-lentil': 0.5, 'sack-tied': 0.25 }
const roundArt = (k: Kit, name: string): RoundArt => ({ side: k.sub(`${name}_side`), top: k.sub(`${name}_top`), half: HALF[name] })

type Placed = Omit<RoundProp, 'art' | 'lod' | 'look'>
const placed = (k: Kit, name: string, p: Placed): RoundProp => ({ ...p, art: roundArt(k, name), lod: k.lod, look: FRONT })

export const riceOrLentil = (k: Kit, name: 'sack-rice' | 'sack-lentil', p: Placed) => openSack(k.b, placed(k, name, p))
export const flourSack = (k: Kit, p: Placed) => tiedSack(k.b, placed(k, 'sack-tied', p))
export const waterJug = (k: Kit, p: Placed) => jug(k.b, placed(k, 'jug', p))
export const lpg = (k: Kit, p: Placed) => gasCylinder(k.b, placed(k, 'gas', p))
