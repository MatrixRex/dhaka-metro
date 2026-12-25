// Walls and footbridges follow the roads. When a road is bent, moved or made wider, what stands beside it
// keeps its distance to the footpath, and what crosses it stays over it. Worked out from the road data alone,
// before and after an edit, so it is part of the same step and shows while the road is being dragged.
// Pure and tested.
import { METRO, PRESETS } from '../roads/presets.ts'
import { armTo, wrap } from './footbridge-edit.ts'
import { middleWidth } from './nose.ts'
import { simplify } from './outline.ts'
import { sidesAt, type Sides } from './roadwidth.ts'
import { chain, lineOf, placeAt, project, spanAt, towards, type Place, type RoadEdit, type RoadNet } from './roadedit.ts'
import { junctionLandings } from './spatial.ts'
import type { Footbridge, JunctionFootbridge, Ring, Road, RoadNode, RoadSpan, StraightFootbridge, Wall } from './types.ts'
import { reshapeWall } from './wall-edit.ts'
import { lineCrosses, turnsDeg } from './walls.ts'

/** What stands within this many metres of the back of a footpath belongs to that road. */
export const BESIDE = 4
/** No road is wider than this from its middle to the back of its footpath, metres. */
export const WIDEST = 40
/** The heading of a road at a place is taken over this much of it either way. */
const LOOK = 3
/** A road that is gone may have become another one that runs within this many metres. */
const HEIR = 15
/** Along a road a wall is looked at every so many metres, and gets points where it no longer is straight by more than the second. */
const STEP = 4,
  STRAIGHT = 0.1

export type Reach = { left: number; right: number }
/** From the middle of a road to the back of its footpaths as built, at a place on it; null when that is not known. */
export type Measure = (road: Road, at: Place, dir: Place) => Reach | null

const r1 = (v: number) => Math.round(v * 10) / 10
const r3 = (v: number) => Math.round(v * 1000) / 1000
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v))

const preset = (s: RoadSpan) => PRESETS[s.type as keyof typeof PRESETS] ?? PRESETS.residential
const footOf = (s: RoadSpan) => s.foot ?? (s.metro ? METRO.foot : preset(s).foot)
const widthOf = (s: RoadSpan) => s.width ?? (s.metro ? METRO.total : preset(s).width + (s.median ?? 0))
const medianOf = (s: RoadSpan) => (s.metro ? METRO.median : middleWidth(s))
/** Whether both have the same shape across: then nothing is estimated. */
const alike = (a: RoadSpan, b: RoadSpan) => a.type === b.type && a.width === b.width && a.foot === b.foot && a.median === b.median && !a.metro === !b.metro

type Line = { pts: Ring; at: number[]; length: number }
const lineFrom = (pts: Ring): Line => {
  const at = chain(pts)
  return { pts, at, length: at[at.length - 1] }
}
const headingAt = (l: Line, s: number) => towards(placeAt(l.pts, l.at, Math.max(0, s - LOOK)), placeAt(l.pts, l.at, Math.min(l.length, s + LOOK)))
function spanOf(road: Road, l: Line, s: number): RoadSpan {
  let i = 0
  while (i < l.at.length - 2 && l.at[i + 1] <= s) i++
  return spanAt(road, i)
}
/** From the middle of a road to its kerbs at a place along it, and whether that was set by hand. */
function sidesOf(road: Road, l: Line, s: number, span: RoadSpan): Sides & { set: boolean } {
  const own = sidesAt(road, l.at, s),
    half = widthOf(span) / 2
  return own ? { ...own, set: true } : { left: half, right: half, set: false }
}
/** What of a road says how wide it is and what it is made of. */
const shape = (r: Road) => JSON.stringify([r.spans, r.widths, r.breaks])
/** The median at a place along a road: none where it is cut out. */
const medianAt = (road: Road, l: Line, s: number, span: RoadSpan) => (road.breaks?.some((b) => s >= l.at[b.from] && s <= l.at[b.to]) ? 0 : medianOf(span))
/** How far the two lines are the same from their start, metres. */
function shared(a: Line, b: Line): number {
  const upTo = (l: Line, other: Line) => {
    let i = 0
    while (i < l.at.length && project(other.pts, l.pts[2 * i], l.pts[2 * i + 1]).d < 0.01) i++
    return i ? l.at[i - 1] : 0
  }
  return Math.min(upTo(a, b), upTo(b, a))
}
const turnedRound = (l: Line): Line => {
  const pts: number[] = []
  for (let i = l.pts.length - 2; i >= 0; i -= 2) pts.push(l.pts[i], l.pts[i + 1])
  return lineFrom(pts)
}

/** What an edit does to one road at a place on it. */
type Move = { /** The middle of the road there, before and after. */ from: Place; to: Place; /** Its heading, before and after. */ dir: Place; now: Place; /** How much further out its left and right side are. */ out: Reach; /** How much wider its median is. */ median: number; was: RoadSpan; is: RoadSpan; /** The road it is now. */ line: Line }
type Changed = { road: Road; line: Line; next: Road | null; after: Line | null; /** The stretch that changed: metres from the start, and from the end. */ s0: number; s1: number }
type Near = { move: Move | null; dir: Place; /** The way from the road out to the place, square to it. */ side: Place; /** Metres outside the back of the footpath; less than 0 on it. */ off: number; left: boolean; /** Metres from the middle of the road. */ d: number; line: Line }

export type Follow = {
  /** Where something at a place beside, on or over a road is after the edit; null when it stays. */
  carry(x: number, z: number): Place | null
  walls(walls: Iterable<Wall>): Wall[]
  bridges(bridges: Iterable<Footbridge>): Footbridge[]
  /** The box outside of which nothing follows. */
  box: { x0: number; z0: number; x1: number; z1: number }
}

/** What these edits of the road graph `net` do to what stands by the roads; null when they move and widen nothing. */
export function followRoads(net: RoadNet, edits: readonly RoadEdit[], measure: Measure = () => null): Follow | null {
  const nodes = new Map<string, RoadNode | null>(),
    roads = new Map<string, Road | null>()
  for (const e of edits)
    if (e.layer === 'roadNodes') nodes.set(e.id, e.after)
    else roads.set(e.id, e.after)
  for (const id of nodes.keys()) for (const r of net.at(id)) if (!roads.has(r.id)) roads.set(r.id, r)
  const then: Pick<RoadNet, 'node'> = { node: (id) => (nodes.has(id) ? (nodes.get(id) ?? undefined) : net.node(id)) }

  const changed = new Map<string, Changed>()
  const now: { road: Road; line: Line }[] = []
  for (const [id, next] of roads) {
    const pts = next && lineOf(then, next)
    const after = pts ? lineFrom(pts) : null
    if (next && after) now.push({ road: next, line: after })
    const road = net.road(id),
      old = road && lineOf(net, road)
    if (!road || !old) continue
    const line = lineFrom(old)
    const sameEnds = !!next && next.a === road.a && next.b === road.b
    const heir = sameEnds ? after : null
    const s0 = heir ? shared(line, heir) : 0
    const s1 = heir ? Math.min(shared(turnedRound(line), turnedRound(heir)), line.length - s0, heir.length - s0) : 0
    const still = heir && line.length - s0 - s1 < 0.01 && heir.length - s0 - s1 < 0.01
    if (still && shape(road) === shape(next!)) continue
    changed.set(id, { road, line, next: next ?? null, after, s0: still ? line.length : s0, s1: still ? 0 : Math.max(0, s1) })
  }
  if (!changed.size) return null

  /** The same place of the road after the edit. */
  function moveOf(c: Changed, s: number, at: Place): Move | null {
    const dir = headingAt(c.line, s),
      was = spanOf(c.road, c.line, s),
      wide = sidesOf(c.road, c.line, s, was)
    const old = s
    const place = (road: Road, line: Line, at2: number, to: Place): Move => {
      let ahead = headingAt(line, at2)
      // It may be drawn the other way round now.
      const back = road.id !== c.road.id && ahead.x * dir.x + ahead.z * dir.z < 0
      if (back) ahead = { x: -ahead.x, z: -ahead.z }
      const is = spanOf(road, line, at2)
      const out = { left: 0, right: 0 }
      let now = sidesOf(road, line, at2, is)
      if (back) now = { ...now, left: now.right, right: now.left }
      if (!alike(was, is) || now.left !== wide.left || now.right !== wide.right) {
        const built = measure(c.road, at, dir)
        for (const k of ['left', 'right'] as const) {
          const had = !wide.set && built ? built[k] - footOf(was) : wide[k]
          out[k] = now[k] - had + footOf(is) - footOf(was)
          // Of a width that nobody set, only the part that differs by the values is known.
          if (!now.set && !wide.set) out[k] = now[k] - wide[k] + footOf(is) - footOf(was)
        }
      }
      return { from: at, to, dir, now: ahead, out, median: medianAt(road, line, at2, is) - medianAt(c.road, c.line, old, was), was, is, line }
    }
    // Where a road still runs, nothing moved: it was split, joined, or bent somewhere else.
    if (c.after && c.next && (s <= c.s0 + 1e-6 || s >= c.line.length - c.s1 - 1e-6)) {
      const t = s <= c.s0 + 1e-6 ? s : c.after.length - (c.line.length - s)
      if (c.next.a === c.road.a && c.next.b === c.road.b) return place(c.next, c.after, t, at)
    }
    let heir: { road: Road; line: Line; s: number; d: number; to: Place } | null = null
    for (const n of now) {
      const on = project(n.line.pts, at.x, at.z)
      if (on.d > HEIR || (heir && on.d >= heir.d)) continue
      const h = headingAt(n.line, on.s)
      if (Math.abs(h.x * dir.x + h.z * dir.z) < 0.7) continue
      heir = { ...n, s: on.s, d: on.d, to: { x: on.x, z: on.z } }
    }
    if (heir && heir.d < 0.05) return place(heir.road, heir.line, heir.s, at)
    if (c.after && c.next && c.next.a === c.road.a && c.next.b === c.road.b) {
      const long = c.line.length - c.s0 - c.s1
      const t = c.s0 + (long > 0 ? (s - c.s0) / long : 0) * (c.after.length - c.s0 - c.s1)
      return place(c.next, c.after, t, placeAt(c.after.pts, c.after.at, t))
    }
    return heir ? place(heir.road, heir.line, heir.s, heir.to) : null
  }

  const lines = new Map<string, Line | null>()
  const lineNow = (r: Road) => {
    let l = lines.get(r.id)
    if (l === undefined) {
      const pts = lineOf(net, r)
      lines.set(r.id, (l = pts ? lineFrom(pts) : null))
    }
    return l
  }
  const reaches = new Map<string, Reach>()
  const reachOf = (r: Road, l: Line, s: number, at: Place, dir: Place): Reach => {
    const k = `${r.id}:${Math.round(s / 6)}`
    let v = reaches.get(k)
    if (!v) {
      const span = spanOf(r, l, s),
        half = sidesOf(r, l, s, span),
        foot = footOf(span)
      reaches.set(k, (v = measure(r, at, dir) ?? { left: half.left + foot, right: half.right + foot }))
    }
    return v
  }
  /** The roads a place belongs to, changed or not. */
  function near(x: number, z: number): Near[] {
    const out: Near[] = []
    for (const r of net.roadsIn({ x0: x - WIDEST, z0: z - WIDEST, x1: x + WIDEST, z1: z + WIDEST })) {
      const l = lineNow(r)
      if (!l) continue
      const on = project(l.pts, x, z)
      if (on.d > WIDEST) continue
      const at = { x: on.x, z: on.z },
        dir = headingAt(l, on.s)
      // Left of the way it runs, as in src/roads/types.ts.
      const left = (x - on.x) * dir.z - (z - on.z) * dir.x > 0
      const off = on.d - reachOf(r, l, on.s, at, dir)[left ? 'left' : 'right']
      if (off > BESIDE) continue
      const c = changed.get(r.id)
      const move = c ? moveOf(c, on.s, at) : null
      // A road that is gone holds nothing.
      if (c && !move) continue
      out.push({ move, dir, side: left ? { x: dir.z, z: -dir.x } : { x: -dir.z, z: dir.x }, off, left, d: on.d, line: move?.line ?? l })
    }
    return out
  }

  /** Where one road alone would take a place. */
  function taken(m: Move, x: number, z: number, left: boolean | null): Place {
    const dx = x - m.from.x,
      dz = z - m.from.z
    const along = dx * m.dir.x + dz * m.dir.z
    let across = dx * -m.dir.z + dz * m.dir.x
    if (left !== null) across += left ? -m.out.left : m.out.right
    return { x: m.to.x + m.now.x * along - m.now.z * across, z: m.to.z + m.now.z * along + m.now.x * across }
  }
  /** The step that is by[k] along v[k], as nearly as the weights w[k] let all of them be. */
  function step(wants: { v: Place; w: number; by: number }[]): Place {
    let a = 0,
      b = 0,
      c = 0,
      p = 0,
      q = 0
    for (const { v, w, by } of wants) {
      a += w * v.x * v.x
      b += w * v.x * v.z
      c += w * v.z * v.z
      p += w * v.x * by
      q += w * v.z * by
    }
    const det = a * c - b * b
    return { x: (p * c - q * b) / det, z: (q * a - p * b) / det }
  }
  /**
   * Each road says how far the place moves square to it, and hardly how far along it: so a corner of two
   * roads stays at its distance from both. The nearer road counts for more.
   */
  function shift(x: number, z: number, all: Near[]): Place | null {
    if (!all.some((n) => n.move)) return null
    const weight = (n: Near) => 1 / (Math.max(0, n.off) + 0.5) ** 2
    const by = step(
      all.flatMap((n) => {
        const to = n.move ? taken(n.move, x, z, n.left) : { x, z }
        const w = weight(n)
        return [[n.side, w] as const, [n.dir, w * 0.02] as const].map(([v, w]) => ({ v, w, by: (to.x - x) * v.x + (to.z - z) * v.z }))
      }),
    )
    const at = { x: x + by.x, z: z + by.z }
    // In a bend the way square to the road is not the shortest: put right until the distances are what they were.
    for (let k = 0; k < 3; k++) {
      const wants = all.flatMap((n) => {
        const on = project(n.line.pts, at.x, at.z)
        if (on.d < 0.5) return []
        const v = { x: (at.x - on.x) / on.d, z: (at.z - on.z) / on.d }
        const w = weight(n)
        return [
          { v, w, by: n.d + (n.move ? n.move.out[n.left ? 'left' : 'right'] : 0) - on.d },
          { v: { x: -v.z, z: v.x }, w: w * 0.02, by: 0 },
        ]
      })
      if (!wants.length) break
      const more = step(wants)
      at.x += more.x
      at.z += more.z
      if (Math.hypot(more.x, more.z) < 0.02) break
    }
    return Math.hypot(at.x - x, at.z - z) < 0.05 ? null : at
  }
  const carry = (x: number, z: number) => shift(x, z, near(x, z))

  function wall(w: Wall): Wall | null {
    const out: number[] = []
    let moved = false
    const n = w.line.length / 2
    const put = (x: number, z: number, to: Place | null) => {
      if (to) moved = true
      out.push(to ? to.x : x, to ? to.z : z)
    }
    /** Where the points of the wall itself are in `out`: those stay points of it. */
    const own: number[] = []
    for (let i = 0; i < n; i++) {
      const x = w.line[2 * i],
        z = w.line[2 * i + 1]
      own.push(out.length)
      put(x, z, carry(x, z))
      if (i === n - 1) break
      const dx = w.line[2 * i + 2] - x,
        dz = w.line[2 * i + 3] - z,
        length = Math.hypot(dx, dz)
      const m = Math.ceil(length / STEP)
      for (let k = 1; k < m; k++) {
        const px = x + (dx * k) / m,
          pz = z + (dz * k) / m
        const all = near(px, pz)
        // Only where it runs along a road that moves: the side of a yard stays straight.
        if (all.some((v) => v.move && Math.abs(v.dir.x * dx + v.dir.z * dz) > 0.82 * length)) put(px, pz, shift(px, pz, all))
      }
    }
    if (!moved) return null
    const tidy = (pts: number[]) => {
      const kept: number[] = []
      for (let i = 0; i < pts.length; i += 2) {
        const p = [r1(pts[i]), r1(pts[i + 1])]
        if (kept.length && Math.hypot(p[0] - kept[kept.length - 2], p[1] - kept[kept.length - 1]) < 0.3) {
          // The last point stays, whatever is just before it.
          if (i < pts.length - 2 || kept.length < 4) continue
          kept.length -= 2
        }
        kept.push(...p)
      }
      return kept
    }
    // The points of a wall somebody drew stay; a generated one has none that mean anything.
    const bent = w.gen
      ? [...simplify(out, STRAIGHT)]
      : own.slice(1).flatMap((to, i) => {
          const part = [...simplify(out.slice(own[i], to + 2), STRAIGHT)]
          return i ? part.slice(2) : part
        })
    // Where a road is pushed together the points can come to lie behind one another: those that fold the wall back go.
    const most = Math.max(100, ...turnsDeg(w.line).map((t) => Math.abs(t) + 10))
    const unfolded = (pts: number[]) => {
      for (;;) {
        const turns = turnsDeg(pts).map(Math.abs)
        let k = -1
        for (let i = 1; i < turns.length - 1; i++) if (turns[i] > most && (k < 0 || turns[i] > turns[k])) k = i
        if (k < 0) return pts
        pts.splice(2 * k, 2)
      }
    }
    let line = unfolded(tidy(bent))
    if (lineCrosses(line)) line = unfolded(tidy(own.flatMap((i) => [out[i], out[i + 1]])))
    if (line.length < 4 || lineCrosses(line) || String(line) === String(w.line)) return null
    return reshapeWall(w, line, (x, z) => carry(x, z) ?? { x, z })
  }

  function straight(f: StraightFootbridge): StraightFootbridge | null {
    // The road it stands on, not one beside it.
    let best: { c: Changed | null; s: number; d: number; at: Place } | null = null
    for (const r of net.roadsIn({ x0: f.x - WIDEST, z0: f.z - WIDEST, x1: f.x + WIDEST, z1: f.z + WIDEST })) {
      const l = lineNow(r)
      if (!l) continue
      const on = project(l.pts, f.x, f.z)
      const h = headingAt(l, on.s)
      // Square to it, more or less.
      if (on.d > 12 || (best && on.d >= best.d) || Math.abs(h.x * Math.cos(f.dir) + h.z * Math.sin(f.dir)) > 0.8) continue
      best = { c: changed.get(r.id) ?? null, s: on.s, d: on.d, at: { x: on.x, z: on.z } }
    }
    const m = best?.c && moveOf(best.c, best.s, best.at)
    if (!m) return null
    const to = taken(m, f.x, f.z, null)
    const turn = Math.atan2(m.dir.x * m.now.z - m.dir.z * m.now.x, m.dir.x * m.now.x + m.dir.z * m.now.z)
    const median = m.median,
      foot = footOf(m.is) - footOf(m.was)
    // Its left is the left of the road when it runs square to the right of it.
    const same = Math.cos(f.dir) * -m.dir.z + Math.sin(f.dir) * m.dir.x > 0
    const [l, r] = same ? [m.out.left, m.out.right] : [m.out.right, m.out.left]
    const next: StraightFootbridge = {
      ...f,
      x: r1(to.x),
      z: r1(to.z),
      dir: r3(wrap(f.dir + turn)),
      left: r1(clamp(f.left + l - foot - median / 2, [2, 20])),
      right: r1(clamp(f.right + r - foot - median / 2, [2, 20])),
      median: r1(clamp(f.median + median, [0, 10])),
      footLeft: r1(clamp(f.footLeft + foot, [0.5, 8])),
      footRight: r1(clamp(f.footRight + foot, [0.5, 8])),
    }
    return JSON.stringify(next) === JSON.stringify(f) ? null : next
  }

  /** A footbridge over a crossing keeps its middle where it was put; its landings go with the footpaths, and so do the stairs. */
  function junction(f: JunctionFootbridge): JunctionFootbridge | null {
    let moved = false
    const arms = junctionLandings(f).map((l, i) => {
      const arm = f.arms[i]
      const all = near(l.x, l.z)
      const to = shift(l.x, l.z, all)
      if (!to && !all.some((n) => n.move)) return arm
      const stairs = arm.stairs.map((h) => {
        // Each stair runs along one of the roads: it turns with that one.
        const [cx, cz] = [Math.cos(h + f.dir), Math.sin(h + f.dir)]
        const by = [...all].sort((a, b) => Math.abs(b.dir.x * cx + b.dir.z * cz) - Math.abs(a.dir.x * cx + a.dir.z * cz))[0]
        const m = by?.move
        return m ? r3(wrap(h + Math.atan2(m.dir.x * m.now.z - m.dir.z * m.now.x, m.dir.x * m.now.x + m.dir.z * m.now.z))) : h
      })
      const next = to ? { ...armTo(f, to), stairs } : { ...arm, stairs }
      if (JSON.stringify(next) !== JSON.stringify(arm)) moved = true
      return next
    })
    return moved ? { ...f, arms } : null
  }

  const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  for (const { line, s0, s1, next, road } of changed.values()) {
    const all = !next || shape(next) !== shape(road)
    // The stretch that changed, a place every so many metres and both its ends.
    const [from, to] = all ? [0, line.length] : [s0, line.length - s1]
    const n = Math.max(1, Math.ceil((to - from) / 10))
    for (let k = 0; k <= n; k++) {
      const { x, z } = placeAt(line.pts, line.at, from + ((to - from) * k) / n)
      box.x0 = Math.min(box.x0, x - WIDEST)
      box.x1 = Math.max(box.x1, x + WIDEST)
      box.z0 = Math.min(box.z0, z - WIDEST)
      box.z1 = Math.max(box.z1, z + WIDEST)
    }
  }
  const each = <V>(list: Iterable<V>, one: (v: V) => V | null): V[] => [...list].flatMap((v) => one(v) ?? [])
  return {
    carry,
    box,
    walls: (list) => each(list, wall),
    bridges: (list) => each(list, (f): Footbridge | null => (f.kind === 'junction' ? junction(f) : straight(f))),
  }
}
