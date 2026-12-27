// What both views share: what is derived from a model, where its handles are and what dragging
// each of them does.
import { frameAt, nearest, type Sampled } from '../../../src/metro/spline.ts'
import { dimsFor } from '../../../src/stationgen/types.ts'
import { layoutLine, type Placed } from '../../../src/viaductgen/layout.ts'
import { planSupport, type SupportPlan } from '../../../src/viaductgen/road.ts'
import { supportTop } from '../../../src/viaductgen/piers.ts'
import { DIM } from '../../../src/viaductgen/kit.ts'
import type { PieceSpec, Support } from '../../../src/viaductgen/types.ts'
import { halfAt } from '../../../src/metro/spread.ts'
import type { TrackLayout } from '../../../src/metro/tracks.ts'
import { addTrackPoint, COLUMN, cutSpan, frameApproaches, hasTracks, LEG, moveEntrance, movePoint, sampled, setApproach, setLength, setLink, setPillar, setTrackEnd, setTrackPoint, shiftStation, slideStation, spreadsOf, type DemoModel, type Entrance } from './model.ts'
import { piecesOf, type Pillar, type SpanRange, NEAR } from './pieces.ts'

// a median wide enough for the heavy block (4.6 m and its clearance)
export const ROAD = { width: 24, median: 6 }
/** Outer face of the station, from the line centre. */
export const halfOf = (m: DemoModel) => dimsFor(m.station.kind).half

/** The track centres either side of the line at arc length s. */
export const trackAt = (m: DemoModel, s: number) => halfAt(spreadsOf(m.station, derive(m).centre), s)

/** The deck's left and right edges at s, one pair for each girder; none under the station. */
export function edgesAt(m: DemoModel, s: number): [number, number][] {
  const p = derive(m).pieces.find((q) => s <= q.s1 + 1e-6)
  return (p?.girders ?? []).map((g) => {
    const b = g.params(Math.min(g.b, Math.max(g.a, s)))
    return [b.c - b.e, b.c + b.e]
  })
}

/** Where an approach's far end stands: the handle that sets its length. */
export function approachEnd(m: DemoModel, side: 'north' | 'south'): number | null {
  const split = m.station[side]
  if (m.station.kind !== 'island' || !split) return null
  const d = derive(m)
  const s = d.centre + (side === 'north' ? -1 : 1) * (m.station.length / 2 + split.apart + split.length)
  return Math.min(d.curve.length, Math.max(0, s))
}

export type Derived = {
  curve: Sampled
  specs: PieceSpec[]
  centre: number
  spans: SpanRange[]
  pieces: Placed[]
  layout: TrackLayout
  supports: { sup: Support; plan: SupportPlan }[]
  /** every pillar standing, with what is built for it */
  pillars: (Pillar & { sup: Support; plan: SupportPlan })[]
  masts: { s: number; piece: Placed }[]
}

const cache = new WeakMap<DemoModel, Derived>()
export function derive(m: DemoModel): Derived {
  let d = cache.get(m)
  if (d) return d
  const curve = sampled(m)
  const { specs, centre, spans, pillars: laid, layout } = piecesOf(m, curve)
  const pieces = layoutLine(specs, 0, hasTracks(m) ? layout : undefined)
  const supports = pieces.flatMap((p) =>
    p.supports
      .filter((sup) => sup.kind !== 'none' && sup.bearings.length)
      .map((sup) => ({ sup, plan: planSupport(sup, ROAD, DIM.ground, supportTop(sup), sup.choice) })),
  )
  const pillars = laid.flatMap((p) => {
    const found = supports.find((x) => Math.abs(x.sup.s - p.s) < 0.01)
    return found ? [{ ...p, ...found }] : []
  })
  const masts = pieces.flatMap((p) => p.masts.map((s) => ({ s, piece: p })))
  cache.set(m, (d = { curve, specs, centre, spans, pieces, layout, supports, pillars, masts }))
  return d
}

/** World point at arc length s, u metres right of travel. */
export function at(c: Sampled, s: number, u = 0) {
  const f = frameAt(c, s)
  return { x: f.x - f.dz * u, z: f.z + f.dx * u, dx: f.dx, dz: f.dz }
}

export function entrancePlace(d: Derived, e: Entrance) {
  return at(d.curve, d.centre + e.along, e.side * e.out)
}

const within = (d: Derived, i: number, s: number) => {
  const r = d.spans[i]
  return s >= r.s0 - 0.01 && (s < r.s1 - 0.01 || (i === d.spans.length - 1 && s <= r.s1 + 0.01))
}

export const pillarOf = (d: Derived, i: number, k: number) => d.pillars.find((p) => p.i === i && p.k === k)

/** How far the outer leg on a side stands from the line centre now. */
export const legDistance = (legs: number[], side: -1 | 1) => side * (side < 0 ? legs[0] : legs[legs.length - 1])

export function spanCounts(d: Derived, i: number) {
  const inside = (s: number) => within(d, i, s)
  return { pillars: d.pillars.filter((p) => p.i === i).length, masts: d.masts.filter((x) => inside(x.s)).length }
}

export type Selection =
  | { type: 'span'; i: number }
  | { type: 'pillar'; i: number; k: number }
  | { type: 'point'; id: string }
  | { type: 'station' }
  | { type: 'entrance'; id: string }
  | { type: 'track'; id: string }
  | { type: 'link'; id: string }
  | null

export type Hit =
  | { kind: 'entrance'; id: string }
  | { kind: 'move' | 'station' }
  | { kind: 'end'; sign: 1 | -1 }
  | { kind: 'approach'; side: 'north' | 'south' }
  | { kind: 'point'; id: string }
  | { kind: 'control'; i: number }
  | { kind: 'pillar'; i: number; k: number }
  | { kind: 'leg'; i: number; k: number; side: -1 | 1; s: number }
  | { kind: 'column'; i: number; k: number; s: number }
  | { kind: 'track-point'; id: string; i: number }
  | { kind: 'track-end'; id: string; which: 'start' | 'end' }
  | { kind: 'link'; id: string; far?: boolean }
  | { kind: 'track'; id: string }

/** What is being edited: only its things have handles and can be picked. */
export type EditMode = 'line' | 'station' | 'tracks'
export const modeOf = (s: NonNullable<Selection>): EditMode => (s.type === 'track' || s.type === 'link' ? 'tracks' : s.type === 'station' || s.type === 'entrance' ? 'station' : 'line')
const modeOfHit = (k: Hit['kind']): EditMode => (k === 'track' || k === 'track-point' || k === 'track-end' || k === 'link' ? 'tracks' : k === 'point' || k === 'control' || k === 'pillar' || k === 'leg' || k === 'column' ? 'line' : 'station')

/** The handles of a mode; a track's dots show only while it or its crossover is selected. */
export function handlesIn(m: DemoModel, mode: EditMode, sel: Selection) {
  return handles(m).filter(({ hit }) => modeOfHit(hit.kind) === mode && (hit.kind !== 'pillar' || (sel?.type === 'pillar' && sel.i === hit.i && sel.k === hit.k)) && (mode !== 'tracks' || ((sel?.type === 'track' || sel?.type === 'link') && 'id' in hit && sel.id === hit.id)))
}

/** A drag that moves only tracks: the rest follows when it is let go. */
export const isTrackHit = (hit: Hit) => hit.kind === 'track' || hit.kind === 'track-point' || hit.kind === 'track-end' || hit.kind === 'link'

/** The extra track or crossover within `tol` metres of a map point. */
export function trackNear(m: DemoModel, x: number, z: number, tol: number): Hit | null {
  if (!hasTracks(m)) return null
  const d = derive(m)
  const n = nearest(d.curve, x, z),
    u = n.side * n.d
  let best = tol,
    hit: Hit | null = null
  for (const t of d.layout.tracks) {
    if (typeof t.id === 'number' || n.s < t.s0 - 0.5 || n.s > t.s1 + 0.5) continue
    const gap = Math.abs(t.u(n.s) - u)
    if (gap < best) {
      best = gap
      hit = t.link ? { kind: 'link', id: t.id } : { kind: 'track', id: t.id }
    }
  }
  return hit
}

export type Handle = { hit: Hit; x: number; z: number; y: number }

/** Every round handle, in the order they are picked. */
export function handles(m: DemoModel): Handle[] {
  const d = derive(m)
  const c = d.centre,
    half = m.station.length / 2
  const out: Handle[] = m.station.entrances.map((e) => ({ hit: { kind: 'entrance', id: e.id }, ...entrancePlace(d, e), y: -3 }))
  const wide = halfOf(m)
  out.push({ hit: { kind: 'move' }, ...at(d.curve, c, -(wide + 7)), y: 1 })
  for (const sign of [-1, 1] as const) out.push({ hit: { kind: 'end', sign }, ...at(d.curve, c + sign * half, wide + 3), y: 1 })
  for (const side of ['north', 'south'] as const) {
    const s = approachEnd(m, side)
    if (s !== null) out.push({ hit: { kind: 'approach', side }, ...at(d.curve, s, -(wide - 1)), y: 1 })
  }
  const place = (s: number, u: number) => at(d.curve, Math.min(d.curve.length, Math.max(0, s)), u)
  for (const t of m.tracks) {
    t.points.forEach((p, i) => out.push({ hit: { kind: 'track-point', id: t.id, i }, ...place(c + p.at, p.u), y: 0.6 }))
    const laid = d.layout.tracks.find((q) => q.id === t.id)
    for (const which of ['start', 'end'] as const) {
      const e = t[which]
      if (e.kind !== 'join' && e.kind !== 'buffer') continue
      const u = laid ? laid.u(c + e.at) : t.points[which === 'start' ? 0 : t.points.length - 1].u
      out.push({ hit: { kind: 'track-end', id: t.id, which }, ...place(c + e.at, u), y: 0.6 })
    }
  }
  for (const l of m.links) {
    const laid = d.layout.tracks.find((q) => q.id === l.id) ?? d.layout.tracks.find((q) => q.id === l.from)
    out.push({ hit: { kind: 'link', id: l.id }, ...place(c + l.at, laid ? laid.u(c + l.at) : 0), y: 0.6 })
    // the far toe: dragging it sets the length
    if (laid?.link) out.push({ hit: { kind: 'link', id: l.id, far: true }, ...place(laid.s1, laid.u(laid.s1)), y: 0.6 })
  }
  for (const p of m.points) out.push({ hit: { kind: 'point', id: p.id }, x: p.x, z: p.z, y: 0.4 })
  for (const { i, k, s, plan } of d.pillars) {
    const y = DIM.ground + 2.5
    if (plan.type === 'pier' && plan.l) out.push({ hit: { kind: 'column', i, k, s }, ...at(d.curve, s, plan.x), y })
    if (plan.type !== 'portal') continue
    for (const side of [-1, 1] as const) out.push({ hit: { kind: 'leg', i, k, side, s }, ...at(d.curve, s, side * legDistance(plan.legs, side)), y })
  }
  // the selected pillar's own dot, to slide it along
  // an L pillar's dot stands on the line: its column has a dot of its own
  for (const { i, k, s, plan } of d.pillars) out.push({ hit: { kind: 'pillar', i, k }, ...at(d.curve, s, plan.type === 'pier' && !plan.l ? plan.x : 0), y: DIM.ground + 2.5 })
  return out
}

function segment(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax,
    dz = bz - az,
    l = dx * dx + dz * dz
  const f = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0
  return Math.hypot(x - ax - dx * f, z - az - dz * f)
}

/** The mode's pillar, control piece, track or station body under a map point. */
export function areaHit(m: DemoModel, x: number, z: number, tol: number, mode: EditMode): Hit | null {
  if (mode === 'tracks') return trackNear(m, x, z, Math.max(1, tol))
  if (mode === 'station') {
    const d = derive(m)
    const n = nearest(d.curve, x, z)
    return n.d < halfOf(m) && Math.abs(n.s - d.centre) < m.station.length / 2 ? { kind: 'station' } : null
  }
  const found = pillarAt(m, x, z)
  if (found) return { kind: 'pillar', i: found.i, k: found.k }
  let best = tol,
    i = -1
  m.points.slice(1).forEach((b, k) => {
    const d = segment(x, z, m.points[k].x, m.points[k].z, b.x, b.z)
    if (d < best) {
      best = d
      i = k
    }
  })
  return i >= 0 ? { kind: 'control', i } : null
}

/** The pillar standing at a map point: across its footprint, or anywhere along a portal's beam. */
export function pillarAt(m: DemoModel, x: number, z: number, along = 1.5) {
  const d = derive(m)
  const n = nearest(d.curve, x, z),
    u = n.side * n.d
  return d.pillars.find((p) => Math.abs(p.s - n.s) <= along && (p.plan.type === 'portal' ? [p.plan.top] : [...p.plan.footprints, p.plan.top]).some(([a, b]) => u >= a - 0.3 && u <= b + 0.3))
}

/** The span under a map point near the line. */
export function spanAt(m: DemoModel, x: number, z: number): number {
  const d = derive(m)
  const { s } = nearest(d.curve, x, z)
  const i = d.spans.findIndex((r) => s <= r.s1)
  return i < 0 ? d.spans.length - 1 : i
}

export type Drag = {
  /** The model with the pointer at this map point. */
  to(x: number, z: number): DemoModel
  selection: Selection
  /** What releasing adds, too slow or too jumpy to follow the pointer. */
  done?(m: DemoModel): DemoModel
}

/** A drag of what was hit at (x0, z0), from the model as it was then. */
export function startDrag(start: DemoModel, hit: Hit, x0: number, z0: number): Drag {
  const d = derive(start)
  const delta = (x: number, z: number) => [x - x0, z - z0]
  /** Where along from the station centre, and across, the pointer's movement takes (at0, u0). */
  const moved = (at0: number, u0: number, x: number, z: number) => {
    const p = at(d.curve, Math.min(d.curve.length, Math.max(0, d.centre + at0)), u0)
    const n = nearest(d.curve, p.x + x - x0, p.z + z - z0)
    return { at: n.s - d.centre, u: n.side * n.d }
  }
  switch (hit.kind) {
    case 'track':
    case 'track-point': {
      let from = start,
        i: number
      if (hit.kind === 'track') {
        const n = nearest(d.curve, x0, z0)
        from = addTrackPoint(start, hit.id, n.s - d.centre, n.side * n.d)
        const added = from.tracks.find((t) => t.id === hit.id)!
        i = added.points.findIndex((p) => Math.abs(p.at - (n.s - d.centre)) < 0.5)
      } else i = hit.i
      const p = from.tracks.find((t) => t.id === hit.id)!.points[i]
      return {
        selection: { type: 'track', id: hit.id },
        to: (x, z) => {
          if (!p) return from
          const q = moved(p.at, p.u, x, z)
          return setTrackPoint(from, hit.id, i, { at: q.at, u: q.u })
        },
        done: frameApproaches,
      }
    }
    case 'track-end': {
      const e = start.tracks.find((t) => t.id === hit.id)![hit.which] as { kind: 'join' | 'buffer'; at: number }
      return {
        selection: { type: 'track', id: hit.id },
        to: (x, z) => setTrackEnd(start, hit.id, hit.which, { ...e, at: moved(e.at, 0, x, z).at } as typeof e & { kind: 'buffer' }),
        done: frameApproaches,
      }
    }
    case 'link': {
      const l = start.links.find((q) => q.id === hit.id)!
      const laid = d.layout.tracks.find((q) => q.id === l.id)
      const length = l.length ?? (laid ? laid.s1 - laid.s0 : 0)
      return {
        selection: { type: 'link', id: l.id },
        to: hit.far ? (x, z) => setLink(start, l.id, { length: moved(l.at + length, 0, x, z).at - l.at }) : (x, z) => setLink(start, l.id, { at: moved(l.at, 0, x, z).at }),
        done: frameApproaches,
      }
    }
    case 'point': {
      const p = start.points.find((q) => q.id === hit.id)!
      return { selection: { type: 'point', id: p.id }, to: (x, z) => movePoint(start, p.id, p.x + x - x0, p.z + z - z0) }
    }
    case 'control': {
      const cut = cutSpan(start, hit.i, x0, z0)
      const p = cut.points[hit.i + 1]
      return { selection: { type: 'point', id: p.id }, to: (x, z) => movePoint(cut, p.id, x, z) }
    }
    case 'pillar': {
      // along the line only, between its neighbours; the line's end pillars stay
      const p = pillarOf(d, hit.i, hit.k)!,
        j = d.pillars.indexOf(p),
        s0 = d.spans[hit.i].s0
      const lo = (d.pillars[j - 1]?.s ?? 0) + NEAR,
        hi = (d.pillars[j + 1]?.s ?? d.curve.length) - NEAR
      const held = nearest(d.curve, x0, z0).s,
        ends = p.s <= 1e-6 || p.s >= d.curve.length - 1e-6
      return {
        selection: { type: 'pillar', i: hit.i, k: hit.k },
        to: (x, z) => {
          const s = Math.max(lo, Math.min(hi, p.s + nearest(d.curve, x, z).s - held))
          return ends || Math.abs(s - p.s) < 0.05 ? start : setPillar(start, hit.i, hit.k, { at: Math.round((s - s0) * 10) / 10 })
        },
      }
    }
    case 'leg':
    case 'column': {
      const f = frameAt(d.curve, hit.s)
      const { plan } = pillarOf(d, hit.i, hit.k)!
      // metres right of travel where the drag took hold
      const from = plan.type === 'pier' ? plan.x : plan.type === 'portal' && hit.kind === 'leg' ? hit.side * legDistance(plan.legs, hit.side) : 0
      return {
        selection: { type: 'pillar', i: hit.i, k: hit.k },
        to: (x, z) => {
          const [dx, dz] = delta(x, z)
          const u = from - dx * f.dz + dz * f.dx
          const tenth = (v: number, range: { min: number; max: number }) => Math.round(Math.min(range.max, Math.max(range.min, v)) * 10) / 10
          if (hit.kind === 'column') return setPillar(start, hit.i, hit.k, { side: u < 0 ? -1 : 1, out: tenth(Math.abs(u), COLUMN) })
          return setPillar(start, hit.i, hit.k, { [hit.side < 0 ? 'legLeft' : 'legRight']: tenth(hit.side * u, LEG) })
        },
      }
    }
    case 'entrance': {
      const e = start.station.entrances.find((q) => q.id === hit.id)!
      const p = entrancePlace(d, e)
      return {
        selection: { type: 'entrance', id: e.id },
        to: (x, z) => {
          const [dx, dz] = delta(x, z)
          const n = nearest(d.curve, p.x + dx, p.z + dz)
          return moveEntrance(start, e.id, { along: n.s - d.centre, out: n.d, side: n.side })
        },
      }
    }
    case 'station': {
      const s0 = nearest(d.curve, x0, z0).s
      return { selection: { type: 'station' }, to: (x, z) => slideStation(start, d.centre + nearest(d.curve, x, z).s - s0) }
    }
    case 'move': {
      const f = frameAt(d.curve, d.centre)
      return {
        selection: { type: 'station' },
        to: (x, z) => {
          const [dx, dz] = delta(x, z)
          const along = dx * f.dx + dz * f.dz,
            across = -dx * f.dz + dz * f.dx
          // a small sideways wobble while sliding does not bend the line
          const u = Math.abs(across) < 1 ? 0 : across
          const m = u ? shiftStation(start, -f.dz * u, f.dx * u) : start
          return slideStation(m, derive(m).centre + along)
        },
      }
    }
    case 'approach': {
      const s0 = nearest(d.curve, x0, z0).s,
        length = start.station[hit.side]!.length,
        away = hit.side === 'north' ? -1 : 1
      return {
        selection: { type: 'station' },
        to: (x, z) => setApproach(start, hit.side, { length: Math.round(length + away * (nearest(d.curve, x, z).s - s0)) }),
        done: frameApproaches,
      }
    }
    case 'end': {
      const s0 = nearest(d.curve, x0, z0).s
      return {
        selection: { type: 'station' },
        to: (x, z) => setLength(start, Math.round(start.station.length + 2 * hit.sign * (nearest(d.curve, x, z).s - s0))),
      }
    }
  }
}

/** How far the new curve is from the old one at most. */
export function shiftOf(from: Sampled, to: Sampled) {
  let max = 0
  for (let i = 0; i < to.xz.length; i += 10) max = Math.max(max, nearest(from, to.xz[i], to.xz[i + 1]).d)
  return max
}
