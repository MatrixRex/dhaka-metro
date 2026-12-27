// The drawn tracks (metro/yard.ts) on the ground: rails on sleepers on a ballast bed, a buffer stop
// at each free end. A track is cut into pieces of fixed length along it and the pieces are gathered
// into square cells, each built on its own. Heights as in the viaduct kit: the ground is y = -14 and
// a rail head h above it is y = h - 14.
//
// Where two beds would overlap, each stops at the line half way between the tracks; closer than their
// tops are wide, the track listed first keeps its top and the other gives way, so no two surfaces lie
// on each other.
import * as T from 'three'
import { GAUGE_HALF, railSweep } from './track'
import { bufferStop } from './trackwork'
import { railProfile } from './sections'
import { sweep, pathMapper, tint, type P2, type Profile } from './sweep'
import { V } from './kit'
import type { Detail, VCtx } from './lod'
import type { Path } from './path'
import { heightAt, RAIL_HEIGHT } from '../metro/height'
import { frameAt } from '../metro/spline'
import type { Yard, YardTrack } from '../metro/yard'

export const CELL = 64
/** Length of the pieces a track is cut into, along it. */
const PIECE = 16
export const SLEEPER_GAP = 0.65
/** Ballast: half-width of its top, its top under the rail head, metres across per metre down. */
const TOP = 1.6,
  UNDER = 0.2,
  BATTER = 1.5
/** Beds further apart than this do not touch (tops and both slopes of a usual height). */
const APART = 3.6
const GROUND = -RAIL_HEIGHT

type Piece = { t: YardTrack; order: number; a: number; b: number }
export type Cell = { key: string; ox: number; oz: number; pieces: Piece[]; sign: number }
export type YardPlan = { cells: Map<string, Cell>; near: Near }

/** The samples of all tracks by 4 m square. */
class Near {
  private readonly at = new Map<number, number[]>()
  readonly tracks: YardTrack[] = []
  private key(cx: number, cz: number) {
    return cx * 65536 + cz
  }
  add(t: YardTrack) {
    const order = this.tracks.push(t) - 1,
      xz = t.curve.xz
    for (let i = 0; 2 * i < xz.length; i++) {
      const k = this.key(Math.floor(xz[2 * i] / 4), Math.floor(xz[2 * i + 1] / 4))
      let list = this.at.get(k)
      if (!list) this.at.set(k, (list = []))
      list.push(order, i)
    }
  }
  /** Calls `f` for the samples of other tracks in the squares within `r` of (x, z). */
  each(order: number, x: number, z: number, r: number, f: (o: number, x: number, z: number, i: number) => void) {
    for (let cx = Math.floor((x - r) / 4); cx <= Math.floor((x + r) / 4); cx++)
      for (let cz = Math.floor((z - r) / 4); cz <= Math.floor((z + r) / 4); cz++) {
        const list = this.at.get(this.key(cx, cz))
        if (!list) continue
        for (let k = 0; k < list.length; k += 2) {
          const o = list[k]
          if (o === order) continue
          const i = list[k + 1],
            xz = this.tracks[o].curve.xz
          f(o, xz[2 * i], xz[2 * i + 1], i)
        }
      }
  }
}

const hash = (h: number, v: number) => Math.imul(h ^ (v | 0), 16777619)

/** Which cells there are, what is in each, and a number that changes when what it shows changes. */
export function planYard(yard: Yard): YardPlan {
  const near = new Near(),
    cells = new Map<string, Cell>()
  for (const t of yard.tracks.values()) near.add(t)
  near.tracks.forEach((t, order) => {
    const n = Math.max(1, Math.round(t.curve.length / PIECE))
    for (let k = 0; k < n; k++) {
      const a = (t.curve.length * k) / n,
        b = (t.curve.length * (k + 1)) / n,
        m = frameAt(t.curve, (a + b) / 2)
      const cx = Math.floor(m.x / CELL),
        cz = Math.floor(m.z / CELL),
        key = cx + ',' + cz
      let cell = cells.get(key)
      if (!cell) cells.set(key, (cell = { key, ox: (cx + 0.5) * CELL, oz: (cz + 0.5) * CELL, pieces: [], sign: 0 }))
      cell.pieces.push({ t, order, a, b })
    }
  })
  // Signed by every sample near the cell: a piece reaches half its length out, and a neighbour a bed further.
  const sign = new Map<string, number>()
  const margin = PIECE / 2 + APART + 1
  for (const t of near.tracks) {
    const c = t.curve
    let id = 0
    for (let i = 0; i < t.id.length; i++) id = hash(id, t.id.charCodeAt(i))
    for (let i = 0; 2 * i < c.xz.length; i++) {
      const x = c.xz[2 * i],
        z = c.xz[2 * i + 1]
      for (let cx = Math.floor((x - margin) / CELL); cx <= Math.floor((x + margin) / CELL); cx++)
        for (let cz = Math.floor((z - margin) / CELL); cz <= Math.floor((z + margin) / CELL); cz++) {
          const key = cx + ',' + cz
          let h = sign.get(key) ?? 2166136261
          h = hash(hash(hash(h, id), Math.round(x * 100)), Math.round(z * 100))
          h = hash(hash(h, Math.round(heightAt(c, i * c.step) * 100)), i === 0 || 2 * i + 2 >= c.xz.length ? 1 : 0)
          sign.set(key, h)
        }
    }
  }
  for (const cell of cells.values()) {
    let h = sign.get(cell.key) ?? 0
    for (const p of cell.pieces) h = hash(hash(hash(h, p.order), Math.round(p.a * 100)), Math.round(p.b * 100))
    cell.sign = h
  }
  return { cells, near }
}

function pathOf(t: YardTrack, ox: number, oz: number): Path {
  return {
    frame(s, out = { x: 0, y: 0, z: 0, dx: 0, dz: -1 }) {
      const f = frameAt(t.curve, s)
      out.x = f.x - ox
      out.y = GROUND + heightAt(t.curve, s)
      out.z = f.z - oz
      out.dx = f.dx
      out.dz = f.dz
      return out
    },
  }
}

/** How far the bed of a track may reach to its left and right at s. */
function limits(near: Near, p: Piece, s: number): [number, number] {
  const f = frameAt(p.t.curve, s),
    h = heightAt(p.t.curve, s)
  const d = [Infinity, Infinity]
  near.each(p.order, f.x, f.z, APART, (o, x, z, i) => {
    const vx = x - f.x,
      vz = z - f.z,
      dist = Math.hypot(vx, vz)
    // Only what is abreast, and at about the same height.
    if (dist >= APART || Math.abs(vx * f.dx + vz * f.dz) > 0.4) return
    const c = near.tracks[o].curve
    if (Math.abs(heightAt(c, i * c.step) - h) > 1.5) return
    const side = vz * f.dx - vx * f.dz >= 0 ? 1 : 0
    // Listed before this one.
    const v = o < p.order ? -dist - 1 : dist
    if (Math.abs(v) - (v < 0 ? 1 : 0) < Math.abs(d[side]) - (d[side] < 0 ? 1 : 0)) d[side] = v
  })
  const gives = (v: number) => v < 0 && -v - 1 < 0.05
  // On top of an earlier track: that one's bed is this one's.
  if (gives(d[0]) || gives(d[1])) return [0, 0]
  return d.map((v) => {
    if (v === Infinity) return Infinity
    const first = v >= 0,
      dist = first ? v : -v - 1
    if (dist >= 2 * TOP) return dist / 2
    if (!first) return Math.max(0, dist - TOP)
    return dist < 0.05 ? Infinity : Math.min(TOP, dist)
  }) as [number, number]
}

/** One side of the bed at rail height y: its top edge and its foot, each no further than `lim`. */
function edge(y: number, lim: number): { top: number; foot: number; fy: number } {
  const top = Math.max(y - UNDER, GROUND + 0.05)
  const reach = TOP + BATTER * (top - GROUND)
  const w = Math.min(TOP, lim),
    foot = Math.max(w + 0.001, Math.min(reach, lim))
  return { top: w, foot, fy: top - (foot - w) / BATTER }
}

function bed(y: number, lim: [number, number]): Profile {
  const top = Math.max(y - UNDER, GROUND + 0.05) - y
  const l = edge(y, lim[0]),
    r = edge(y, lim[1])
  // Heights in the profile are from the rail head, as the mapper adds it.
  const lt: P2 = [-l.top, top],
    rt: P2 = [r.top, top]
  return [
    [[r.foot, r.fy - y], rt],
    [rt, lt],
    [lt, [-l.foot, l.fy - y]],
  ]
}

/** Per level: the most a strip turns (radians), its greatest length, and its length beside another bed. */
const STEPS = [
  [(9 * Math.PI) / 180, 4, 2],
  [(18 * Math.PI) / 180, 8, 4],
  [(30 * Math.PI) / 180, 16, 8],
] as const

function stationsOf(t: YardTrack, a: number, b: number, turn: number, step: number) {
  const out = [a]
  let from = frameAt(t.curve, a),
    last = a
  for (let s = a + 0.5; s < b - 0.25; s += 0.5) {
    const f = frameAt(t.curve, s + 0.5)
    if (s - last < step - 1e-6 && Math.abs(Math.atan2(f.dx * from.dz - f.dz * from.dx, f.dx * from.dx + f.dz * from.dz)) <= turn) continue
    out.push(s)
    from = frameAt(t.curve, s)
    last = s
  }
  out.push(b)
  return out
}

/** Buffer stops and sleepers give way where another track is within `r`; true when one is. */
function crowded(near: Near, order: number, x: number, z: number, r: number, earlierOnly: boolean) {
  let hit = false
  near.each(order, x, z, r, (o, ox, oz) => {
    if ((!earlierOnly || o < order) && Math.hypot(ox - x, oz - z) < r) hit = true
  })
  return hit
}

/** The bed, rails and buffer stops of a cell, around its centre, at the ctx's level. */
export function buildCell(ctx: VCtx, plan: YardPlan, cell: Cell) {
  const lod: Detail = ctx.lod
  const [turn, step, beside] = STEPS[lod]
  const ballast = lod === 2 ? tint(V.ballast, 0.82) : V.ballast
  ctx.group = 'track'
  for (const p of cell.pieces) {
    const { t, a, b } = p
    const path = pathOf(t, cell.ox, cell.oz)
    const map = pathMapper(path)
    const shared = [0, 0.25, 0.5, 0.75, 1].some((k) => {
      const f = frameAt(t.curve, a + (b - a) * k)
      return crowded(plan.near, p.order, f.x, f.z, APART, false)
    })
    const stations = stationsOf(t, a, b, turn, shared ? beside : step)
    const lims = stations.map((s) => (shared ? limits(plan.near, p, s) : ([Infinity, Infinity] as [number, number])))
    const caps: [boolean, boolean] = [a < 1e-3, b > t.curve.length - 1e-3]
    // Runs of strips with any bed of their own.
    const has = (i: number) => lims[i][0] > 0.002 || lims[i][1] > 0.002
    for (let i = 0; i + 1 < stations.length; ) {
      if (!has(i) && !has(i + 1)) {
        i++
        continue
      }
      let j = i + 1
      while (j + 1 < stations.length && (has(j) || has(j + 1))) j++
      const run = stations.slice(i, j + 1),
        at = lims.slice(i, j + 1)
      const lim = (s: number): [number, number] => {
        let k = 0
        while (k + 2 < run.length && run[k + 1] < s) k++
        const f = Math.max(0, Math.min(1, (s - run[k]) / (run[k + 1] - run[k] || 1)))
        const mix = (side: 0 | 1) => Math.min(9, at[k][side]) + (Math.min(9, at[k + 1][side]) - Math.min(9, at[k][side])) * f
        return [mix(0), mix(1)]
      }
      sweep(ctx, map, (s) => bed(GROUND + heightAt(t.curve, s), lim(s)), run, { style: ballast, open: true })
      i = j
    }
    for (const side of [-1, 1]) sweep(ctx, map, (s) => railProfile(side * GAUGE_HALF, lod), stations, railSweep(lod, caps))
    for (const [end, s, dir] of [
      [caps[0], 0, -1],
      [caps[1], t.curve.length, 1],
    ] as const) {
      if (!end) continue
      const f = frameAt(t.curve, s)
      if (crowded(plan.near, p.order, f.x, f.z, 1.5, false)) continue
      bufferStop(ctx, path, s, 0, dir, -UNDER)
      // The end of the bed, closed.
      const i = dir > 0 ? lims.length - 1 : 0
      const [first, , last] = bed(GROUND + heightAt(t.curve, s), [Math.min(9, lims[i][0]), Math.min(9, lims[i][1])])
      const face = [...first, ...last].map(([u, y]) => map(s, u, y, new T.Vector3()))
      // Right foot, right top, left top, left foot: that way round faces back along the track.
      ctx.poly(dir > 0 ? face.reverse() : face, ballast)
    }
  }
}

/** Where the sleepers of a cell lie: x, y (top), z from the cell centre and the heading, four a sleeper. */
export function sleepersOf(plan: YardPlan, cell: Cell): number[] {
  const out: number[] = []
  for (const { t, order, a, b } of cell.pieces) {
    for (let k = Math.ceil(a / SLEEPER_GAP - 0.5 - 1e-6); (k + 0.5) * SLEEPER_GAP < b - 1e-6; k++) {
      const s = (k + 0.5) * SLEEPER_GAP,
        f = frameAt(t.curve, s)
      if (crowded(plan.near, order, f.x, f.z, 1.3, true)) continue
      out.push(f.x - cell.ox, GROUND + heightAt(t.curve, s) - 0.17, f.z - cell.oz, Math.atan2(-f.dx, -f.dz))
    }
  }
  return out
}
