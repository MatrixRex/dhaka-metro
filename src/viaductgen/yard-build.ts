// The drawn tracks (metro/yard.ts) on the ground: rails on sleepers on a ballast bed, a buffer stop
// at each free end. A track is cut into pieces of fixed length along it and the pieces are gathered
// into square cells, each built on its own. Heights as in the viaduct kit: the ground is y = -14 and
// a rail head h above it is y = h - 14.
//
// Where two beds would overlap, each stops at the line half way between the tracks; closer than their
// tops are wide, the track listed first keeps its top and the other gives way, so no two surfaces lie
// on each other.
//
// Where a track leaves another the two share a turnout zone: the rails there, their blades,
// crossings, check rails and long sleepers are the crossover's rail plan (crossover.ts), in the
// frame of the parent, and the tracks' plain rails stop at its end planes with the same end rings.
import * as T from 'three'
import { drawRailPlan, Graph, planMapper, railPlan, type Pt, type RailInput, type RailPlan, type RailSwitch } from './crossover'
import { GAUGE_HALF, railSweep } from './track'
import { bufferStop } from './trackwork'
import { railProfile } from './sections'
import { sweep, pathMapper, tint, type Mapper, type P2, type Profile } from './sweep'
import { DIM, V } from './kit'
import type { Detail, VCtx } from './lod'
import type { Path } from './path'
import { planStructures, subtract, type Interval, type StructurePart, type Structures, type YardZone } from './yard-structure.ts'
import { handedOver, seamed, type Handovers, type Seam } from './yard-handover.ts'
import { heightAt, RAIL_HEIGHT } from '../metro/height'
import { frameAt } from '../metro/spline'
import { PORT_GAP, PORT_U } from '../metro/ports'
import { line6 } from '../route'
import { frameAt as lineAt } from '../stationbend'
import { centreS } from '../stationsite'
import { footOn, placeOn, ZONE_PAD, type LinkRoute, type Yard, type YardLead, type YardTrack } from '../metro/yard'

export const CELL = 64
/** An open port's buffer stop stands this far inside the station's end. */
const STOP_IN = 1.2
/** The line's centre, right of the surveyed track. */
const CENTRE = 2.15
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
export type Cell = { key: string; ox: number; oz: number; pieces: Piece[]; turnouts: Turnout[]; parts: StructurePart[]; stops: Stop[]; sign: number }
/** A buffer stop on a station's service line with no track drawn on from it; `dx`, `dz`: out of the station. */
type Stop = { x: number; z: number; dx: number; dz: number }
/** Where a track's plain rail gives way to a turnout zone. `cutA`, `cutB`: that end is the zone's
 *  end plane at `x` of its frame, where the track's left and right rail stand `u` across. */
type Cut = { x: number; u: [number, number] }
type Gap = { a: number; b: number; root: YardTrack; cutA?: Cut; cutB?: Cut }
/** One cluster of turnouts: its rail plan along `root`. */
export type Turnout = { root: YardTrack; plan: RailPlan; switches: number; zone: YardZone; sign: number }
export type YardPlan = { cells: Map<string, Cell>; near: Near; gaps: Map<string, Gap[]>; turnouts: Turnout[]; structures: Structures; seams: Handovers['seams'] }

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

type Turn = { main: YardTrack; branch: YardTrack; lead: YardLead; at: [YardTrack, number, number][] }

/** The turnouts of the joins between drawn tracks, those whose zones overlap taken together. A join
 *  at the very end of a track is only a continuation of it. */
function clustersOf(yard: Yard): Turn[][] {
  const turns: Turn[] = []
  for (const branch of yard.tracks.values())
    for (const lead of branch.leads) {
      const main = typeof lead.to === 'string' ? yard.tracks.get(lead.to) : undefined
      if (!main || lead.toe < 1 || lead.toe > main.curve.length - 1) continue
      const far = lead.toe + lead.dir * lead.length,
        reach = lead.length + ZONE_PAD,
        L = branch.curve.length
      turns.push({
        main,
        branch,
        lead,
        at: [
          [main, Math.min(lead.toe, far) - ZONE_PAD, Math.max(lead.toe, far) + ZONE_PAD],
          lead.end === 'start' ? [branch, 0, Math.min(L, reach)] : [branch, Math.max(0, L - reach), L],
        ],
      })
    }
  const group = turns.map((_, i) => i)
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])))
  for (let i = 0; i < turns.length; i++)
    for (let j = 0; j < i; j++)
      if (turns[i].at.some(([t, a, b]) => turns[j].at.some(([o, c, d]) => o === t && a <= d && c <= b))) group[find(i)] = find(j)
  const out = new Map<number, Turn[]>()
  turns.forEach((t, i) => {
    const list = out.get(find(i))
    if (list) list.push(t)
    else out.set(find(i), [t])
  })
  return [...out.values()]
}

/** The rail plan of one cluster and what it takes out of the plain track. */
function turnoutOf(turns: Turn[], gaps: Map<string, Gap[]>): Turnout {
  const tracks = [...new Set(turns.flatMap((t) => [t.main, t.branch]))]
  const root = tracks.find((t) => turns.every((o) => o.branch !== t)) ?? turns[0].main
  /** (x along the root, u right of it) of a world place. */
  const project = (x: number, z: number): Pt => {
    const f = footOn(root.curve, x, z)
    return [f.s + f.along, f.u]
  }
  const along = (t: YardTrack, s: number) => {
    const f = frameAt(t.curve, s)
    return project(f.x, f.z)[0]
  }
  const toes = turns.map(({ main, lead }) => {
    const x = project(...placeOn(main.curve, lead.toe, 0))[0]
    const dir: 1 | -1 = project(...placeOn(main.curve, lead.toe + lead.dir * lead.length, 0))[0] < x ? -1 : 1
    return { x, dir }
  })

  const names = new Map(tracks.map((t, i) => [t, `t${i}`]))
  const input: RailInput[] = []
  const centres = new Map<string, Graph>()
  const extent = new Map<YardTrack, [number, number]>()
  /** Where the plain rail takes over, by route: the rails there are left open. */
  const open = new Map<string, number[]>()
  for (const t of tracks) {
    const c = t.curve
    const spans = turns.flatMap((o) => o.at).filter(([o]) => o === t)
    const from = Math.max(0, Math.min(...spans.map((s) => s[1]))),
      to = Math.min(c.length, Math.max(...spans.map((s) => s[2])))
    // Which way along the frame the track runs.
    const way = along(t, to) < along(t, from) ? -1 : 1
    const toeAt = (end: 'start' | 'end') => turns.findIndex((o) => o.branch === t && o.lead.end === end)
    /** An end of the zone on this track: a plane of the frame, but not at the track's own end. */
    const lo = { s: from, plane: from > 0.01 ? along(t, from) : undefined },
      hi = { s: to, plane: to < c.length - 0.01 ? along(t, to) : undefined }
    // The rails a little past the ends, to read them at the planes.
    const n = Math.max(2, Math.ceil((hi.s - lo.s + 2) / 0.25))
    const sides: [Pt[], Pt[]] = [[], []],
      centre: Pt[] = []
    for (let i = 0; i <= n; i++) {
      const s = Math.max(0, Math.min(c.length, lo.s - 1 + ((hi.s - lo.s + 2) * i) / n))
      const f = frameAt(c, s)
      centre.push(project(f.x, f.z))
      for (const k of [0, 1]) {
        const g = k ? GAUGE_HALF : -GAUGE_HALF
        sides[k].push(project(f.x - f.dz * g, f.z + f.dx * g))
      }
    }
    if (way < 0) for (const list of [centre, ...sides]) list.reverse()
    const graphs = sides.map(Graph.of)
    const endX = (r: { s: number; plane?: number }, end: 'start' | 'end') => r.plane ?? (toeAt(end) >= 0 ? toes[toeAt(end)].x : along(t, r.s))
    const xLo = endX(lo, 'start'),
      xHi = endX(hi, 'end')
    const [a, b] = way > 0 ? [xLo, xHi] : [xHi, xLo]
    extent.set(t, [a, b])
    const name = names.get(t)!
    centres.set(name, Graph.of(centre))
    // Left is the lesser u, whichever way the track runs.
    const left = graphs[0].at((a + b) / 2) < graphs[1].at((a + b) / 2) ? 0 : 1
    input.push({ name: `${name}:L`, route: name, gamma: 1, a, b, f: graphs[left].at }, { name: `${name}:R`, route: name, gamma: -1, a, b, f: graphs[1 - left].at })
    open.set(name, [lo.plane, hi.plane].filter((x) => x !== undefined))
    const cut = (x: number | undefined): Cut | undefined => (x === undefined ? undefined : { x, u: [graphs[0].at(x), graphs[1].at(x)] })
    let list = gaps.get(t.id)
    if (!list) gaps.set(t.id, (list = []))
    list.push({ a: lo.s, b: hi.s, root, cutA: cut(lo.plane), cutB: cut(hi.plane) })
  }

  const switches: RailSwitch[] = []
  turns.forEach((o, i) => {
    const { x, dir } = toes[i]
    const main = names.get(o.main)!,
      branch = names.get(o.branch)!
    const m = extent.get(o.main)!,
      b = extent.get(o.branch)!
    if (m[0] > x - 0.5 || m[1] < x + 0.5 || Math.abs((dir > 0 ? b[0] : b[1]) - x) > 1e-6) return
    const far = x + dir * o.lead.length
    const sigma: 1 | -1 = centres.get(branch)!.at(far) < centres.get(main)!.at(far) ? -1 : 1
    switches.push({ main, branch, toe: x, dir, sigma, state: 'straight' })
  })
  const x0 = Math.min(...input.map((r) => r.a)),
    x1 = Math.max(...input.map((r) => r.b))
  const plan = railPlan({ rails: input, switches, x0, x1, centreOf: (name, x) => centres.get(name)!.at(x) })
  for (const seg of plan.segments) {
    const meets = (x: number) => open.get(plan.chains[seg.chain].rail(x).split(':')[0])?.some((o) => Math.abs(o - x) < 1e-6)
    if (meets(seg.g.a)) seg.capA = false
    if (meets(seg.g.b)) seg.capB = false
  }
  let sign = hash(hash(2166136261, Math.round(x0 * 100)), Math.round(x1 * 100))
  for (const r of input)
    for (let x = r.a; x <= r.b; x += 1) sign = hash(hash(sign, Math.round(x * 100)), Math.round(r.f(x) * 100))
  for (const s of switches) sign = hash(hash(sign, Math.round(s.toe * 100)), s.dir * 2 + s.sigma)
  for (let x = x0; x <= x1; x += 4) {
    const f = frameAt(root.curve, x)
    sign = hash(hash(hash(sign, Math.round(f.x * 100)), Math.round(f.z * 100)), Math.round(heightAt(root.curve, x) * 100))
  }
  const zone = { owner: root.id, a: x0, b: x1, tracks: tracks.flatMap((t) => gaps.get(t.id)?.map((g) => ({ id: t.id, a: g.a, b: g.b })) ?? []) }
  return { root, plan, switches: switches.length, zone, sign }
}

const kept = new WeakMap<YardLead, { of: YardTrack[]; turnout: Turnout; gaps: [string, Gap][] }>()

/** `turnoutOf`, not worked out again while none of its tracks has changed. */
function keptTurnout(turns: Turn[], gaps: Map<string, Gap[]>): Turnout {
  const of = turns.flatMap((t) => [t.main, t.branch])
  let made = kept.get(turns[0].lead)
  if (!made || made.of.length !== of.length || made.of.some((t, i) => t !== of[i])) {
    const own = new Map<string, Gap[]>()
    const turnout = turnoutOf(turns, own)
    made = { of, turnout, gaps: [...own].flatMap(([id, list]) => list.map((g): [string, Gap] => [id, g])) }
    kept.set(turns[0].lead, made)
  }
  for (const [id, gap] of made.gaps) {
    const list = gaps.get(id)
    if (list) list.push(gap)
    else gaps.set(id, [gap])
  }
  return made.turnout
}

const routed = new WeakMap<LinkRoute, YardTrack>()

/** The yard as it is drawn: each link between drawn tracks as tracks of its own, after the real
 *  ones, so that its turnouts are made and its bed gives way like theirs. */
function withLinks(yard: Yard, gone: Handovers['gone']): Yard {
  const links = [...yard.links.values()].filter((l) => typeof l.from === 'string' && typeof l.to === 'string' && l.routes.length && !handedOver(l, gone))
  if (!links.length) return yard
  const tracks = new Map(yard.tracks)
  for (const link of links)
    for (const route of link.routes) {
      let t = routed.get(route)
      if (!t) routed.set(route, (t = { id: route.id, curve: route.curve, radius: link.radius, leads: [route.start, route.end], of: link.of, on: link.on, faults: [], link: link.id }))
      tracks.set(route.id, t)
    }
  return { ...yard, tracks }
}

/** Which cells there are, what is in each, and a number that changes when what it shows changes. */
/** The ports of the line's stations that no track starts from. */
function openPorts(yard: Yard): Stop[] {
  const used = [...yard.tracks.values()].flatMap((t) =>
    (t.ports ?? []).map((p) => {
      const i = p.end === 'start' ? 0 : t.curve.xz.length - 2
      return [t.curve.xz[i], t.curve.xz[i + 1]]
    }),
  )
  return line6.stations.flatMap((st) => {
    if (!st.model) return []
    return [-1, 1].flatMap((dir) => {
      const f = lineAt(centreS(st.at) + dir * (st.length / 2 + PORT_GAP))
      return [-1, 1].flatMap((side) => {
        const u = CENTRE + side * PORT_U
        const x = f.x - f.dz * u,
          z = f.z + f.dx * u
        return used.some(([a, b]) => Math.hypot(a - x, b - z) < 3) ? [] : [{ x, z, dx: f.dx * dir, dz: f.dz * dir }]
      })
    })
  })
}

export function planYard(laid: Yard, { gone, seams }: Handovers = { gone: new Map(), seams: new Map() }): YardPlan {
  const yard = withLinks(laid, gone)
  const near = new Near(),
    cells = new Map<string, Cell>()
  for (const t of yard.tracks.values()) near.add(t)
  const cellAt = (x: number, z: number) => {
    const cx = Math.floor(x / CELL),
      cz = Math.floor(z / CELL),
      key = cx + ',' + cz
    let cell = cells.get(key)
    if (!cell) cells.set(key, (cell = { key, ox: (cx + 0.5) * CELL, oz: (cz + 0.5) * CELL, pieces: [], turnouts: [], parts: [], stops: [], sign: 0 }))
    return cell
  }
  const gaps = new Map<string, Gap[]>()
  const turnouts = clustersOf(yard).map((turns) => {
    const made = keptTurnout(turns, gaps)
    // It belongs to the cell of its first toe.
    const [x, z] = placeOn(turns[0].main.curve, turns[0].lead.toe, 0)
    cellAt(x, z).turnouts.push(made)
    return made
  })
  near.tracks.forEach((t, order) => {
    // What the line's deck carries is not drawn here.
    for (const [from, to] of subtract([0, t.curve.length], gone.get(t.id) ?? [])) {
      if (to - from < 0.01) continue
      const n = Math.max(1, Math.round((to - from) / PIECE))
      for (let k = 0; k < n; k++) {
        const a = from + ((to - from) * k) / n,
          b = k === n - 1 ? to : from + ((to - from) * (k + 1)) / n,
          m = frameAt(t.curve, (a + b) / 2)
        cellAt(m.x, m.z).pieces.push({ t, order, a, b })
      }
    }
  })
  const structures = planStructures(
    yard,
    turnouts.map((t) => t.zone),
    gone,
    {
      map: (t, side, a, b, ox, oz) => railMapper({ ox, oz }, t, gaps.get(t.id) ?? [], side, a, b, seams.get(t.id)),
      sign: (id, a, b) =>
        (gaps.get(id) ?? []).flatMap((g) =>
          [g.cutA && Math.abs(b - g.a) < 1e-6 ? g.cutA : undefined, g.cutB && Math.abs(a - g.b) < 1e-6 ? g.cutB : undefined].flatMap((c) => (c ? [c.x, ...c.u] : [])),
        ),
    },
    seams,
  )
  for (const part of structures.parts) cellAt(part.x, part.z).parts.push(part)
  for (const stop of openPorts(yard)) cellAt(stop.x, stop.z).stops.push(stop)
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
    for (const p of cell.pieces) {
      h = hash(hash(hash(h, p.order), Math.round(p.a * 100)), Math.round(p.b * 100))
      for (const e of seams.get(p.t.id) ?? []) for (const v of [e.s, e.x, e.z, e.dx, e.dz]) h = hash(h, Math.round(v * 1000))
      for (const run of structures.bankRuns(p.t.id, p.a, p.b)) h = hash(hash(h, Math.round(run[0] * 100)), Math.round(run[1] * 100))
      for (const g of gaps.get(p.t.id) ?? []) {
        if (g.a >= p.b || g.b <= p.a) continue
        h = hash(hash(h, Math.round(g.a * 100)), Math.round(g.b * 100))
        for (const c of [g.cutA, g.cutB]) if (c) h = hash(hash(hash(h, Math.round(c.x * 100)), Math.round(c.u[0] * 1000)), Math.round(c.u[1] * 1000))
      }
    }
    for (const t of cell.turnouts) h = hash(hash(h, t.sign), +onDeck(structures, t))
    for (const part of cell.parts) h = hash(h, part.sign)
    for (const s of cell.stops) for (const v of [s.x, s.z, s.dx, s.dz]) h = hash(h, Math.round(v * 1000))
    cell.sign = h
  }
  return { cells, near, gaps, turnouts, structures, seams }
}

/** Whether a turnout lies on a deck rather than on ballast, by its middle. */
const onDeck = (structures: Structures, t: Turnout) => structures.onDeck(t.root.id, (t.zone.a + t.zone.b) / 2)

function pathOf(t: YardTrack, ox: number, oz: number, seams?: readonly Seam[]): Path {
  return {
    frame(s, out = { x: 0, y: 0, z: 0, dx: 0, dz: -1 }) {
      const f = seamed(t, s, seams)
      out.x = f.x - ox
      out.y = GROUND + heightAt(t.curve, s)
      out.z = f.z - oz
      out.dx = f.dx
      out.dz = f.dz
      return out
    },
  }
}

/**
 * How far the bed of a track may reach to its left and right at s. Beside another, the one listed
 * first keeps its top and the other starts where that ends: a negative reach is a side that starts
 * beyond the track's own centre. All of it changes evenly as two tracks part, as the strips do.
 */
function limits(near: Near, p: Piece, s: number): [number, number] {
  const f = frameAt(p.t.curve, s),
    h = heightAt(p.t.curve, s)
  const d: [number, number] = [Infinity, Infinity]
  near.each(p.order, f.x, f.z, APART, (o, x, z, i) => {
    const vx = x - f.x,
      vz = z - f.z
    // Only what is abreast, and at about the same height; how far across, so both sides agree.
    if (Math.hypot(vx, vz) >= APART || Math.abs(vx * f.dx + vz * f.dz) > 0.4) return
    const c = near.tracks[o].curve
    if (Math.abs(heightAt(c, i * c.step) - h) > 1.5) return
    const across = vz * f.dx - vx * f.dz,
      dist = Math.abs(across),
      first = o > p.order
    // The first of two on one spot keeps all its bed, slopes too.
    if (first && dist < 0.01) return
    const lim = dist >= 2 * TOP ? dist / 2 : first ? TOP : dist - TOP
    let side = across >= 0 ? 1 : 0
    // On one spot, the other lies on the side this one does not go on to.
    if (dist < 0.01) {
      const g = frameAt(p.t.curve, s + (s < p.t.curve.length / 2 ? 6 : -6))
      side = (g.z - f.z) * f.dx - (g.x - f.x) * f.dz > 0 ? 0 : 1
    }
    d[side] = Math.min(d[side], lim)
  })
  return d
}

/** Whether a bed with these reaches has any width. */
const some = ([l, r]: [number, number]) => Math.min(TOP, l) + Math.min(TOP, r) > 0.002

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

/** The parts of a..b outside the turnout zones. */
function outside(gaps: readonly Gap[], a: number, b: number): [number, number][] {
  return gaps.reduce<[number, number][]>(
    (spans, g) => spans.flatMap(([x, y]): [number, number][] => (g.b <= x || g.a >= y ? [[x, y]] : [...(g.a - x > 0.01 ? [[x, g.a] as [number, number]] : []), ...(y - g.b > 0.01 ? [[g.b, y] as [number, number]] : [])])),
    [[a, b]],
  )
}

/** A rail's mapper along its track, its ring at a zone's end plane sheared onto that plane. */
function railMapper(cell: Pick<Cell, 'ox' | 'oz'>, t: YardTrack, gaps: readonly Gap[], side: 0 | 1, a: number, b: number, seams?: readonly Seam[]): Mapper {
  const plain = pathMapper(pathOf(t, cell.ox, cell.oz, seams))
  const ends: [number, Mapper, Cut][] = []
  for (const g of gaps)
    for (const [s, at, cut] of [
      [a, g.b, g.cutB],
      [b, g.a, g.cutA],
    ] as const)
      if (cut && Math.abs(s - at) < 1e-6) ends.push([s, planMapper(pathOf(g.root, cell.ox, cell.oz), 0), cut])
  if (!ends.length) return plain
  const r = side ? GAUGE_HALF : -GAUGE_HALF
  const map: Mapper = (s, u, y, out) => {
    const end = ends.find((e) => s === e[0])
    return end ? end[1](end[2].x, end[2].u[side] + u - r, y, out) : plain(s, u, y, out)
  }
  map.along = 0
  return map
}

/** The structures, turnouts, bed, rails and buffer stops of a cell, around its centre, at the ctx's level.
 *  It stops after each of them: a cell can be built over several frames. */
export function* buildCell(ctx: VCtx, plan: YardPlan, cell: Cell) {
  const lod: Detail = ctx.lod
  const [turn, step, beside] = STEPS[lod]
  const ballast = lod === 2 ? tint(V.ballast, 0.82) : V.ballast
  ctx.group = 'track'
  for (const part of cell.parts) {
    part.draw(ctx, cell.ox, cell.oz)
    yield
  }
  for (const s of cell.stops) {
    ctx.group = 'track'
    // Station rail level, on the end of the station's own track bed.
    const path: Path = { frame: (at) => ({ x: s.x - cell.ox + s.dx * (at - STOP_IN), y: 0, z: s.z - cell.oz + s.dz * (at - STOP_IN), dx: s.dx, dz: s.dz }) }
    bufferStop(ctx, path, 0, 0, 1)
    yield
  }
  ctx.anchor = 0
  for (const t of cell.turnouts) {
    ctx.group = 'track'
    drawRailPlan(ctx, planMapper(pathOf(t.root, cell.ox, cell.oz), 0), t.plan, { bed: onDeck(plan.structures, t) ? 'deck' : 'ballast' })
    yield
  }
  for (const p of cell.pieces) {
    yield
    ctx.group = 'track'
    const { t, a, b } = p
    const path = pathOf(t, cell.ox, cell.oz, plan.seams.get(t.id))
    const map = pathMapper(path)
    const shared = [0, 0.25, 0.5, 0.75, 1].some((k) => {
      const f = frameAt(t.curve, a + (b - a) * k)
      return crowded(plan.near, p.order, f.x, f.z, APART, false)
    })
    const width = shared ? beside : step
    const limitsAt = (s: number) => (shared ? limits(plan.near, p, s) : ([Infinity, Infinity] as [number, number]))
    const banks = plan.structures.bankRuns(t.id, a, b)
    for (const [p0, p1] of banks) {
      const stations = stationsOf(t, p0, p1, turn, width)
      const lims = stations.map(limitsAt)
      // Runs of strips with any bed of their own.
      const has = (i: number) => some(lims[i])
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
          // Two earlier tracks, one on each side, may leave less than nothing.
          return [mix(0), Math.max(mix(1), -Math.min(TOP, mix(0)))]
        }
        sweep(ctx, map, (s) => bed(GROUND + heightAt(t.curve, s), lim(s)), run, { style: ballast, open: true })
        i = j
      }
    }
    const gaps = plan.gaps.get(t.id) ?? []
    for (const [bankA, bankB] of banks)
      for (const [from, to] of outside(gaps, bankA, bankB)) {
        const at = stationsOf(t, from, to, turn, width)
        const shut: [boolean, boolean] = [from < 1e-3, to > t.curve.length - 1e-3]
        for (const side of [0, 1] as const) sweep(ctx, railMapper(cell, t, gaps, side, from, to, plan.seams.get(t.id)), () => railProfile(side ? GAUGE_HALF : -GAUGE_HALF, lod), at, railSweep(lod, shut))
      }
    const caps: [boolean, boolean] = [a < 1e-3, b > t.curve.length - 1e-3]
    for (const [end, s, dir] of [
      [caps[0], 0, -1],
      [caps[1], t.curve.length, 1],
    ] as const) {
      if (!end) continue
      const at = dir > 0 ? 'end' : 'start'
      const joined = t.leads.some((l) => l.end === at) || !!t.ports?.some((l) => l.end === at)
      const f = frameAt(t.curve, s)
      if (!joined && crowded(plan.near, p.order, f.x, f.z, 1.5, false)) continue
      const deck = plan.structures.onDeck(t.id, s)
      ctx.group = 'track'
      if (!joined) bufferStop(ctx, path, s, 0, dir, deck ? DIM.deckTop : -UNDER)
      // The end of the bed, closed.
      const lim = limitsAt(s)
      if (deck || !some(lim)) continue
      const [first, , last] = bed(GROUND + heightAt(t.curve, s), [Math.min(9, lim[0]), Math.min(9, lim[1])])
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
      if (plan.structures.onDeck(t.id, s) || plan.gaps.get(t.id)?.some((g) => s >= g.a && s <= g.b) || crowded(plan.near, order, f.x, f.z, 1.3, true)) continue
      out.push(f.x - cell.ox, GROUND + heightAt(t.curve, s) - 0.17, f.z - cell.oz, Math.atan2(-f.dx, -f.dz))
    }
  }
  return out
}
