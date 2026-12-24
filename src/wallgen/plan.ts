// Where the parts of a wall go, before any geometry: the runs between gates, the continuous sweeps
// (broken at corner posts), the posts, the panels between posts and the pieces the wall is cut into.
// Everything is in s, metres along the wall's line (a sweep may run on past either end at a T join).
import { openRuns, turnsDeg, vertexS } from '../worldmap/walls.ts'
import { WALL_TYPE_DEFS, type WallConstruction, type WallSpec, type WallTypeParams } from './types.ts'

export type PostKind = 'end' | 'gate' | 'corner' | 'mid'
export type PostPlan = {
  s: number
  x: number
  z: number
  /** Unit direction of the post's along axis. */
  dirX: number
  dirZ: number
  /** Size along dir and across it, metres. */
  along: number
  across: number
  /** Height of the cap's apex over the base. */
  top: number
  kind: PostKind
}
/** A bay of wall between two posts (or a post and a postless end). inset = half the post at that end, 0 for none. */
export type PanelPlan = { index: number; s0: number; s1: number; inset0: number; inset1: number }
/** A continuous sweep from s0 to s1, mitred at the line's points between. */
export type SpanPlan = { s0: number; s1: number }
export type PiecePlan = { s0: number; s1: number; posts: number[]; panels: number[] }
export type WallPlan = {
  spec: WallSpec
  p: WallTypeParams
  len: number
  /** Arc length at each point and the signed turn there, degrees. */
  vs: number[]
  turns: number[]
  runs: [number, number][]
  spans: SpanPlan[]
  posts: PostPlan[]
  panels: PanelPlan[]
  pieces: PiecePlan[]
  /**
   * postProud as used. Pilastered: at least max(plinthProud, copingOver) + 0.01, so post faces never sit
   * in a wall face's plane. Piered: under copingOver (the coping covers the pier's top) and 5 mm clear of plinthProud.
   */
  proud: number
  /** Piers under the coping instead of posts standing above the wall. */
  piered: boolean
  construction: WallConstruction
}

const EPS = 1e-6

/** The segment of the line that s lies on, with s kept inside (lo, hi) so that ends pick their own side. */
export function segAt(vs: number[], s: number, lo = -Infinity, hi = Infinity): number {
  const n = vs.length
  const q = Math.min(Math.max(s, lo + EPS), hi - EPS)
  let i = 0
  while (i < n - 2 && vs[i + 1] < q) i++
  return i
}

/** Unit direction of segment i. */
export function segDir(line: number[], i: number): [number, number] {
  const dx = line[2 * i + 2] - line[2 * i],
    dz = line[2 * i + 3] - line[2 * i + 1]
  const len = Math.hypot(dx, dz) || 1
  return [dx / len, dz / len]
}

/** The point at s on segment i's line (runs on past the ends of the wall). */
export function onSeg(line: number[], vs: number[], i: number, s: number): [number, number] {
  const [dx, dz] = segDir(line, i)
  const f = s - vs[i]
  return [line[2 * i] + dx * f, line[2 * i + 1] + dz * f]
}

export function postSize(p: WallTypeParams, proud: number, t: number): number {
  return Math.max(p.postWidth, t + 2 * proud)
}

/** How far a brick pier stands out: below the coping's overhang, never in the plinth's plane. */
export function pierProud(p: WallTypeParams): number {
  const hi = Math.max(0.005, p.copingOver - 0.005)
  let proud = Math.min(hi, Math.max(0.005, p.postProud))
  if (Math.abs(proud - p.plinthProud) < 0.004) proud = p.plinthProud - 0.005 >= 0.005 ? p.plinthProud - 0.005 : Math.min(hi, p.plinthProud + 0.005)
  return proud
}

export function planWall(spec: WallSpec, p: WallTypeParams, maxPiece = 120): WallPlan {
  const line = spec.line
  const vs = vertexS(line)
  const len = vs[vs.length - 1]
  const turns = turnsDeg(line)
  const construction = (WALL_TYPE_DEFS[spec.type] ?? WALL_TYPE_DEFS['plastered-concrete']).construction
  const piered = construction === 'piered'
  const fence = construction === 'fence'
  const proud = fence ? 0 : piered ? pierProud(p) : Math.max(p.postProud, Math.max(p.plinthProud, p.copingOver) + 0.01)
  const runs = openRuns(line, spec.gates)
  /** A post's size along the wall and across it for a wall t thick, and its top for a wall h high. */
  // A fence's posts are round tubes postWidth across, standing postRise over the frames.
  const sizeFor = (t: number) => (fence || piered ? p.postWidth : postSize(p, proud, t))
  const acrossFor = (t: number) => (fence ? p.postWidth : piered ? t + 2 * proud : postSize(p, proud, t))
  const topFor = (h: number) => (piered ? h - Math.min(p.copingHeight, h * 0.25) + 0.01 : h + p.postRise)
  const own = sizeFor(spec.t)
  const ownAcross = acrossFor(spec.t)
  const spans: SpanPlan[] = []
  const posts: PostPlan[] = []
  const panels: PanelPlan[] = []

  const makePost = (s: number, kind: PostKind, size: number, top: number, dir?: [number, number], across = size): PostPlan => {
    const i = segAt(vs, s)
    const [x, z] = onSeg(line, vs, i, s)
    const [dirX, dirZ] = dir ?? segDir(line, i)
    return { s, x, z, dirX, dirZ, along: size, across, top, kind }
  }

  for (const [a, b] of runs) {
    const atStart = a < EPS,
      atEnd = b > len - EPS
    const e0 = spec.ends[0],
      e1 = spec.ends[1]
    // Stations: [s, post or null]; the sweep runs from the first to the last.
    type Station = { s: number; post: PostPlan | null }
    const fixed: Station[] = []
    if (atStart) {
      if (e0.post) fixed.push({ s: 0, post: makePost(0, 'end', sizeFor(Math.max(spec.t, e0.t)), topFor(Math.max(spec.h, e0.h)), undefined, acrossFor(Math.max(spec.t, e0.t))) })
      else fixed.push({ s: -e0.ext, post: null })
    } else fixed.push({ s: a + own / 2, post: makePost(a + own / 2, 'gate', own, topFor(spec.h), undefined, ownAcross) })
    for (let i = 1; i < vs.length - 1; i++) {
      if (Math.abs(turns[i]) <= p.cornerAngle || vs[i] <= fixed[0].s + EPS || vs[i] >= b - EPS) continue
      const [ax, az] = segDir(line, i - 1),
        [bx, bz] = segDir(line, i)
      const turn = Math.abs(turns[i])
      // A right angle keeps the post square to both walls; any other corner turns it to the bisector.
      let dir: [number, number] = [ax, az]
      if (turn < 75 || turn > 105) {
        const mx = ax + bx,
          mz = az + bz
        const m = Math.hypot(mx, mz) || 1
        dir = [mx / m, mz / m]
      }
      fixed.push({ s: vs[i], post: makePost(vs[i], 'corner', own, topFor(spec.h), dir, ownAcross) })
    }
    if (atEnd) {
      if (e1.post) fixed.push({ s: len, post: makePost(len, 'end', sizeFor(Math.max(spec.t, e1.t)), topFor(Math.max(spec.h, e1.h)), undefined, acrossFor(Math.max(spec.t, e1.t))) })
      else fixed.push({ s: len + e1.ext, post: null })
    } else fixed.push({ s: b - own / 2, post: makePost(b - own / 2, 'gate', own, topFor(spec.h), undefined, ownAcross) })
    // Too short a run for its own posts: merge any that would touch.
    for (let i = 0; i + 1 < fixed.length; i++) {
      const u = fixed[i],
        v = fixed[i + 1]
      if (!u.post || !v.post) continue
      const gap = v.s - v.post.along / 2 - (u.s + u.post.along / 2)
      if (gap >= 0.1) continue
      const from = Math.min(u.s - u.post.along / 2, v.s - v.post.along / 2),
        to = Math.max(u.s + u.post.along / 2, v.s + v.post.along / 2)
      const keep = u.post.kind === 'corner' ? u.post : v.post.kind === 'corner' ? v.post : null
      const mid = (from + to) / 2
      const merged = keep ?? makePost(mid, u.post.kind, 0, 0)
      merged.along = keep ? 2 * Math.max(keep.s - from, to - keep.s) : to - from
      merged.across = Math.max(u.post.across, v.post.across)
      merged.top = Math.max(u.post.top, v.post.top)
      fixed.splice(i, 2, { s: keep ? keep.s : mid, post: merged })
      i--
    }
    if (fixed.length < 2) {
      // A single post covers the whole run.
      if (fixed[0].post) posts.push(fixed[0].post)
      continue
    }
    // Sweeps, broken at corner posts.
    let from = fixed[0].s
    for (const st of fixed.slice(1)) {
      if (st.post?.kind === 'corner' || st === fixed[fixed.length - 1]) {
        if (st.s - from > EPS) spans.push({ s0: from, s1: st.s })
        from = st.s
      }
    }
    // Posts evenly between the fixed ones, then the panels between all of them.
    const all: Station[] = [fixed[0]]
    for (let k = 0; k + 1 < fixed.length; k++) {
      const s0 = fixed[k].s,
        s1 = fixed[k + 1].s
      const n = Math.max(1, Math.ceil((s1 - s0) / p.postSpacing - 1e-6))
      for (let m = 1; m < n; m++) {
        const s = s0 + ((s1 - s0) * m) / n
        all.push({ s, post: makePost(s, 'mid', own, topFor(spec.h), undefined, ownAcross) })
      }
      all.push(fixed[k + 1])
    }
    for (const st of all) if (st.post) posts.push(st.post)
    for (let k = 0; k + 1 < all.length; k++) {
      const u = all[k],
        v = all[k + 1]
      panels.push({ index: panels.length, s0: u.s, s1: v.s, inset0: u.post ? u.post.along / 2 : 0, inset1: v.post ? v.post.along / 2 : 0 })
    }
  }

  // Pieces, cut at mid posts that are not on a point of the line, each up to maxPiece long.
  const lo = Math.min(...spans.map((s) => s.s0), ...posts.map((q) => q.s - q.along / 2), 0)
  const hi = Math.max(...spans.map((s) => s.s1), ...posts.map((q) => q.s + q.along / 2), len)
  const cuts: number[] = []
  let start = lo,
    prev: number | undefined
  const candidates = posts.filter((q) => q.kind === 'mid' && vs.every((v) => Math.abs(v - q.s) > 0.01)).map((q) => q.s)
  for (const s of [...candidates, Infinity]) {
    const at = Math.min(s, hi)
    if (at - start > maxPiece && prev !== undefined && prev > start + EPS) {
      cuts.push(prev)
      start = prev
    }
    prev = s
  }
  const bounds = [lo, ...cuts, hi]
  const pieces: PiecePlan[] = []
  for (let k = 0; k + 1 < bounds.length; k++) pieces.push({ s0: bounds[k], s1: bounds[k + 1], posts: [], panels: [] })
  const pieceOf = (s: number) => {
    for (let k = 0; k < pieces.length; k++) if (s <= pieces[k].s1 + EPS) return k
    return pieces.length - 1
  }
  posts.forEach((q, i) => pieces[pieceOf(q.s)].posts.push(i))
  panels.forEach((q, i) => pieces[pieceOf((q.s0 + q.s1) / 2)].panels.push(i))
  return { spec, p, len, vs, turns, runs, spans, posts, panels, pieces, proud, piered, construction }
}
