// What every module of the kit draws with: the builder, the atlas pictures and the shared surfaces. Metres;
// x runs along the street, y up from the pavement, z = 0 is the facade and the shop runs to -z.
import * as T from 'three'
import type { Rect } from '../assets'
import type { Builder, Look } from '../build.ts'
import { KIND } from '../material.ts'
import type { ShopSurfaces, SurfaceName } from '../shared'

export type { Look }
export type V = [number, number, number]

export interface TargetMeta {
  atlas: { w: number; h: number }
  items: Record<string, Rect>
}

/** Sides of a block: front, left, right, top, bottom. */
export type BlockFaces = string

export function createKit(b: Builder, meta: TargetMeta, shared: ShopSurfaces, lod: 0 | 1) {
  const near = lod === 0

  /** Part of a picture, as fractions of it. */
  const sub = (key: string, fx0 = 0, fy0 = 0, fx1 = 1, fy1 = 1): Rect => {
    const r = meta.items[key]
    return { x: r.x + r.w * fx0, y: r.y + r.h * fy0, w: r.w * (fx1 - fx0), h: r.h * (fy1 - fy0) }
  }
  const pic = (uv: Rect, extra: Look = {}): Look => ({ kind: KIND.art, uv, lit: 0.35, ...extra })
  /** A keyed picture: what was magenta is cut away. */
  const cut = (uv: Rect, extra: Look = {}) => pic(uv, { kind: KIND.sprite, ...extra })
  const flat = (colour: string, extra: Look = {}): Look => ({ colour, lit: 0.35, ...extra })

  /** A shared tiling surface, from the repeat at (`s`, `t`) over `ds` by `dt` metres. */
  const surf = (name: SurfaceName, colour: string, s: number, t: number, ds: number, dt: number, extra: Look = {}): Look => {
    const l = shared.layers[name]
    return { kind: KIND.surf, tint: l.layer, colour, lit: 0.35, tile: [s / l.w, t / l.h, (s + ds) / l.w, (t + dt) / l.h], ...extra }
  }
  /** A flat face from corner `o` along `u` and `v` (metres). */
  const sheet = (o: V, u: V, v: V, name: SurfaceName, colour: string, extra: Look = {}) => {
    const lu = Math.hypot(...u)
    const lv = Math.hypot(...v)
    // the picture is fixed to the world, so neighbouring faces continue each other
    const along = (d: V, l: number) => (o[0] * d[0] + o[1] * d[1] + o[2] * d[2]) / l
    const at = (a: number, c: number): V => [0, 1, 2].map((i) => o[i] + u[i] * a + v[i] * c) as V
    b.quad(at(0, 0), at(1, 0), at(1, 1), at(0, 1), surf(name, colour, along(u, lu), along(v, lv), lu, lv, extra))
  }
  /** A wall facing the street. */
  const wall = (x0: number, x1: number, y0: number, y1: number, z: number, name: SurfaceName, colour: string, extra: Look = {}) =>
    sheet([x0, y0, z], [x1 - x0, 0, 0], [0, y1 - y0, 0], name, colour, extra)
  /** A block's visible faces, all of one surface. */
  const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, name: SurfaceName, colour: string, extra: Look = {}, faces: BlockFaces = 'flrtb') => {
    if (faces.includes('f')) wall(x0, x1, y0, y1, z1, name, colour, extra)
    if (faces.includes('l')) sheet([x0, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], name, colour, extra)
    if (faces.includes('r')) sheet([x1, y0, z1], [0, 0, z0 - z1], [0, y1 - y0, 0], name, colour, extra)
    if (faces.includes('t')) sheet([x0, y1, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], name, colour, extra)
    if (faces.includes('b')) sheet([x0, y0, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], name, colour, extra)
  }

  const surfAlong = (look: Look, long: number, t: number): Look => ({ ...look, tile: [0, 0, long / shared.layers.timber.w, t / shared.layers.timber.h] })

  /** A square bar from a to c: rafters and struts. LOD0 only. */
  const bar = (a: V, c: V, t: number, look: Look) => {
    if (!near) return
    const d = new T.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]).normalize()
    const s = new T.Vector3().crossVectors(d, Math.abs(d.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize().multiplyScalar(t / 2)
    const u = new T.Vector3().crossVectors(s, d).normalize().multiplyScalar(t / 2)
    const ring = (p: V): V[] => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [p[0] + s.x * i + u.x * j, p[1] + s.y * i + u.y * j, p[2] + s.z * i + u.z * j])
    const p = ring(a)
    const q = ring(c)
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      // u runs along the bar, so a wood picture's grain does too
      const long = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2])
      b.quad(p[i], q[i], q[j], p[j], look.kind === KIND.surf ? surfAlong(look, long, t) : look)
    }
    // both ends closed
    const end = look.kind === KIND.surf ? surfAlong(look, t, t) : look
    b.quad(p[0], p[1], p[2], p[3], end)
    b.quad(q[0], q[3], q[2], q[1], end)
  }

  return { b, meta, shared, lod, near, sub, pic, cut, flat, surf, sheet, wall, block, bar }
}

export type Kit = ReturnType<typeof createKit>

/** -1..1, the same for the same pair. */
export const jitter = (a: number, c: number) => {
  const s = Math.sin(a * 12.9898 + c * 78.233) * 43758.5453
  return (s - Math.floor(s)) * 2 - 1
}
