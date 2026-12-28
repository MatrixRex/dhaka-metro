// Track crossover between the two running lines (Tejgaon, refs/switch-crossover-tejgaon.png):
// a scissors crossover (two crossovers that cross in a diamond) or a single right- or left-hand
// one, at the kit's 4.3 m track centres and standard gauge.
//
// Turnouts are 1:9 (crossing angle 6°20'25") with a 190 m lead radius: a circular curve from the
// switch toe that ends 2.4 m before the common crossing, then straight through it, then the
// reverse curve into the other track, 59.7 m toe to toe. Everything is worked out in the piece's
// own plan (x along from the piece start, u across, + right of travel) and mapped through the path.
//
// Rails: every running rail is a graph u(x). Route rails (each track, each crossover) are joined
// at the switches into physical rails (the near stock rail bends into the crossover; the blades
// start at the toe). Wherever two physical rails cross, the crossing is built from the rails'
// gauge sides: the half of each rail on the other rail's gauge side is cut back at the knuckle and
// bent into a wing rail (acute crossings) or ends as a point rail (obtuse crossings in the diamond);
// the other halves meet in a cast nose (acute) or a bent knuckle (obtuse). Rails standing close to
// another (feet that would overlap) become cast blocks without a foot. The checks in
// tools/viaduct-preview/crossovercheck.mjs prove the heads never overlap, every route set by the
// points runs on continuous rail, and its flangeways are clear.
import * as T from 'three'
import type { Ctx, Style } from '../stationgen/geom'
import { DIM, V } from './kit'
import type { Placed } from './layout'
import { pointAt, type Frame, type Path } from './path'
import { lead, type Lead } from '../metro/turnout'
import { railProfile, rectProfile } from './sections'
import { atFrame, sweep, type Mapper, type Profile } from './sweep'
import { GAUGE_HALF, railSweep } from './track'
import { lodOf, setAnchor } from './lod'
import type { CrossoverKind, CrossoverPiece, PointState, SwitchId } from './types'

export const TURNOUT = {
  /** 1:N crossing (tan of the crossing angle) */
  ratio: 9,
  /** lead curve radius (1:9 metro turnouts: 190 m) */
  radius: 190,
  /** rail head width (railProfile: ±0.036) */
  head: 0.072,
  /** flangeway at crossings and check rails */
  flangeway: 0.045,
  /** switch opening at the toe */
  open: 0.115,
  /** closed blade to stock rail */
  gap: 0.002,
  /** thinnest planed blade tip */
  tip: 0.006,
  /** rail centres closer than this stand on one casting (their feet would overlap) */
  footClear: 0.16,
  /** bearer blocks along x and the drainage gaps between them */
  bearer: 1.5,
  bearerGap: 0.25,
}
const W = TURNOUT.head,
  FW = TURNOUT.flangeway,
  G = GAUGE_HALF

export type { Lead }
export type Pt = [number, number]
type Fn = (x: number) => number

/** Piecewise-linear u(x) through increasing x. */
export class Graph {
  constructor(
    readonly xs: number[],
    readonly us: number[],
  ) {}
  get a() {
    return this.xs[0]
  }
  get b() {
    return this.xs[this.xs.length - 1]
  }
  at = (x: number): number => {
    const xs = this.xs,
      n = xs.length
    if (n === 1) return this.us[0]
    let lo = 0,
      hi = n - 1
    if (x <= xs[0]) hi = 1
    else if (x >= xs[n - 1]) lo = n - 2
    else
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1
        if (xs[m] <= x) lo = m
        else hi = m
      }
    const d = xs[hi] - xs[lo]
    return this.us[lo] + (this.us[hi] - this.us[lo]) * (d > 1e-9 ? (x - xs[lo]) / d : 0)
  }
  static of(pts: Pt[]) {
    const xs: number[] = [],
      us: number[] = []
    for (const [x, u] of pts) {
      if (xs.length && x <= xs[xs.length - 1] + 1e-7) continue
      xs.push(x)
      us.push(u)
    }
    return new Graph(xs, us)
  }
}

// ------------------------------------------------------------------ layout

/** Geometry of one crossover's centre line between tracks D apart. */
export function crossoverLead(D = 2 * DIM.track, ratio = TURNOUT.ratio, R = TURNOUT.radius): Lead {
  return lead(D, ratio, R)
}

/** Centre line samples (x, u, heading) of a crossover from u0 at xa to u1. */
function centreSamples(xa: number, u0: number, u1: number, ld: Lead, step = 0.1) {
  const sg = Math.sign(u1 - u0)
  const { R, theta } = ld
  const xb = xa + ld.length
  const out: { x: number; u: number; h: number }[] = []
  const n1 = Math.max(4, Math.ceil((R * theta) / step))
  for (let i = 0; i <= n1; i++) {
    const p = (theta * i) / n1
    out.push({ x: xa + R * Math.sin(p), u: u0 + sg * R * (1 - Math.cos(p)), h: sg * p })
  }
  const n2 = Math.max(2, Math.ceil(ld.straight / Math.cos(theta) / step))
  for (let i = 1; i < n2; i++) {
    const t = i / n2
    out.push({ x: xa + ld.arc + ld.straight * t, u: u0 + sg * (ld.off + ld.straight * Math.tan(theta) * t), h: sg * theta })
  }
  for (let i = n1; i >= 0; i--) {
    const p = (theta * i) / n1
    out.push({ x: xb - R * Math.sin(p), u: u1 - sg * R * (1 - Math.cos(p)), h: sg * p })
  }
  return out
}

export type RouteId = 'main0' | 'main1' | 'right' | 'left'

/** A route through the piece in its plan: from track `from` at x = 0 to track `to` at x = L. */
export interface CrossoverRoute {
  id: RouteId
  from: 0 | 1
  to: 0 | 1
  /** centre line (x, u), x increasing */
  centre: Graph
  /** extent of the diverging part (crossovers: toe to toe) */
  xa: number
  xb: number
}

/** What the rails of one turnout need: `main` and `branch` name route rails (`<name>:L` and `:R`). */
export interface RailSwitch {
  main: string
  branch: string
  toe: number
  /** direction the switch faces (its diverging route runs this way from the toe) */
  dir: 1 | -1
  /** side the crossover leaves to (+1: +u) */
  sigma: 1 | -1
  state: PointState
}

export interface SwitchInfo extends RailSwitch {
  id: SwitchId
  track: 0 | 1
  route: 'right' | 'left'
}

export interface CrossoverLayout {
  kind: CrossoverKind
  L: number
  lead: Lead
  /** toes at the start end and the far end */
  xa: number
  xb: number
  switches: SwitchInfo[]
  routes: CrossoverRoute[]
  warnings: string[]
}

const T0 = () => -DIM.track,
  T1 = () => DIM.track

/** Toes, switches and routes of a crossover piece of length L (plan only, no geometry). */
export function crossoverLayout(spec: CrossoverPiece, L: number): CrossoverLayout {
  const kind = spec.kind ?? 'scissors'
  const lead = crossoverLead()
  const warnings: string[] = []
  const minL = lead.length + 2 * 6
  const fits = L >= lead.length + 2
  if (L < minL) warnings.push(`crossover: ${L.toFixed(0)} m is too short for 1:9 turnouts (needs ${minL.toFixed(0)} m, 3 spans of 30 m)${fits ? '' : '; built as plain track'}`)
  const xa = Math.max(1, (L - lead.length) / 2)
  const xb = xa + lead.length
  const st = (id: SwitchId): PointState => spec.points?.[id] ?? 'straight'
  const switches: SwitchInfo[] = []
  const routes: CrossoverRoute[] = [
    { id: 'main0', from: 0, to: 0, centre: new Graph([0, L], [T0(), T0()]), xa: 0, xb: L },
    { id: 'main1', from: 1, to: 1, centre: new Graph([0, L], [T1(), T1()]), xa: 0, xb: L },
  ]
  const cross = (id: 'right' | 'left', from: 0 | 1) => {
    const u0 = from ? T1() : T0(),
      u1 = from ? T0() : T1()
    const pts: Pt[] = [[0, u0], ...centreSamples(xa, u0, u1, lead).map((p) => [p.x, p.u] as Pt), [L, u1]]
    routes.push({ id, from, to: from ? 0 : 1, centre: Graph.of(pts), xa, xb })
  }
  if (fits && kind !== 'left') {
    cross('right', 0)
    switches.push({ id: 't0s', track: 0, route: 'right', main: 'main0', branch: 'right', toe: xa, dir: 1, sigma: 1, state: st('t0s') })
    switches.push({ id: 't1e', track: 1, route: 'right', main: 'main1', branch: 'right', toe: xb, dir: -1, sigma: -1, state: st('t1e') })
  }
  if (fits && kind !== 'right') {
    cross('left', 1)
    switches.push({ id: 't1s', track: 1, route: 'left', main: 'main1', branch: 'left', toe: xa, dir: 1, sigma: -1, state: st('t1s') })
    switches.push({ id: 't0e', track: 0, route: 'left', main: 'main0', branch: 'left', toe: xb, dir: -1, sigma: 1, state: st('t0e') })
  }
  return { kind, L, lead, xa, xb, switches, routes, warnings }
}

export interface RouteChoice {
  route: CrossoverRoute
  /** track the train leaves on */
  exit: 0 | 1
  /** switches passed, in travel order, with whether each is facing */
  passes: { id: SwitchId; facing: boolean; state: PointState }[]
  /** a trailing switch set against the train (it would run through it), or null */
  conflict: string | null
}

/**
 * The route a train takes through the crossover with its points as set: entering on `track`,
 * travelling forwards (dir 1, from s0) or backwards (dir -1, from s1).
 */
export function routeThrough(lay: CrossoverLayout, track: 0 | 1, dir: 1 | -1 = 1): RouteChoice {
  const end = (sw: SwitchInfo) => (dir > 0 ? sw.toe : lay.L - sw.toe)
  // switches on this track in travel order
  const on = (k: 0 | 1) => lay.switches.filter((s) => s.track === k).sort((a, b) => end(a) - end(b))
  const passes: RouteChoice['passes'] = []
  let conflict: string | null = null
  for (const sw of on(track)) {
    const facing = sw.dir === dir
    passes.push({ id: sw.id, facing, state: sw.state })
    if (facing && sw.state === 'diverging') {
      // over the crossover; its other switch is trailing
      const other = lay.switches.find((s) => s.route === sw.route && s !== sw)!
      passes.push({ id: other.id, facing: false, state: other.state })
      if (other.state !== 'diverging') conflict = `trailing switch ${other.id} is set straight: the train would run through it`
      const route = lay.routes.find((r) => r.id === sw.route)!
      return { route, exit: (1 - track) as 0 | 1, passes, conflict }
    }
    if (!facing && sw.state === 'diverging') conflict = `trailing switch ${sw.id} is set for the crossover: the train would run through it`
  }
  return { route: lay.routes.find((r) => r.id === (track ? 'main1' : 'main0'))!, exit: track, passes, conflict }
}

/**
 * The two running rails of a route (left, right) as graphs over the piece: the route's own rails
 * where it diverges, the tracks' rails before and after.
 */
export function routeRails(lay: CrossoverLayout, id: RouteId): [Graph, Graph] {
  const r = lay.routes.find((q) => q.id === id)!
  const u0 = r.from ? DIM.track : -DIM.track,
    u1 = r.to ? DIM.track : -DIM.track
  if (r.from === r.to) return [new Graph([0, lay.L], [u0 - G, u0 - G]), new Graph([0, lay.L], [u0 + G, u0 + G])]
  const cs = centreSamples(lay.xa, u0, u1, lay.lead)
  return ([-G, G] as const).map((a) =>
    Graph.of([[0, u0 + a], ...cs.map((p) => [p.x - a * Math.sin(p.h), p.u + a * Math.cos(p.h)] as Pt), [lay.L, u1 + a]]),
  ) as [Graph, Graph]
}

// ------------------------------------------------------------------ plan of the rails

interface TaperSpec {
  sw: RailSwitch
  blade: 'straight' | 'curved'
  stock: Fn
}
interface RPiece {
  name: string
  route: string
  gamma: 1 | -1
  a: number
  b: number
  f: Fn
  glueA?: RPiece
  glueB?: RPiece
  taperA?: TaperSpec
  taperB?: TaperSpec
}

export interface Chain {
  id: number
  pieces: RPiece[]
  /** gauge side: +1 the gauge face is on +u (a left rail), -1 on -u */
  gamma: 1 | -1
  a: number
  b: number
  /** extent drawn as a plain rail (the tapered blades are drawn on their own) */
  ca: number
  cb: number
  f: Fn
  /** route rail at x, e.g. 'right:L' */
  rail(x: number): string
}

export interface Taper {
  chain: number
  sw: RailSwitch
  blade: 'straight' | 'curved'
  toe: number
  /** blade extent (x0 < x1), toe at one end, full section at the other */
  x0: number
  x1: number
  xFull: number
  gamma: 1 | -1
  open: boolean
  /** lateral extent of the blade head [lo, hi] and its top at x */
  at(x: number): { lo: number; hi: number; top: number; gauge: number }
}

export interface Crossing {
  x: number
  u: number
  a: number
  b: number
  acute: boolean
  /** |slope difference| (1/9 at a turnout crossing, 2/9 in the diamond) */
  mdiff: number
  /** x side (+1 / -1) of each rail's half that is on the other rail's non-gauge side (nose limb) */
  sides: [1 | -1, 1 | -1]
}

export interface Run {
  x0: number
  x1: number
  block: boolean
}

export interface Segment {
  kind: 'rail' | 'check'
  chain: number
  g: Graph
  runs: Run[]
  capA: boolean
  capB: boolean
  /** x ranges forced to cast blocks (wing rails) */
  forced: [number, number][]
}

export interface CastPoly {
  kind: 'nose' | 'knuckle'
  pts: Pt[]
  x0: number
  x1: number
}

export interface Machine {
  sw: RailSwitch
  x0: number
  x1: number
  u0: number
  u1: number
  rod: number
}

/** Every rail, blade, crossing and check rail of a stretch of turnouts. */
export interface RailPlan {
  x0: number
  x1: number
  chains: Chain[]
  tapers: Taper[]
  crossings: Crossing[]
  segments: Segment[]
  polys: CastPoly[]
  machines: Machine[]
  /** check rails that had no room (both rails of a route crossing at the same chainage) */
  skippedChecks: number
  /** every head drawn: lateral extent at x, or null where absent (for checks and plates) */
  heads: Head[]
}

export type CrossoverPlan = CrossoverLayout & RailPlan

/** A route rail from a to b: the graph u(x) of one rail; `gamma` +1 a left rail, -1 a right one. */
export interface RailInput {
  name: string
  route: string
  gamma: 1 | -1
  a: number
  b: number
  f: Fn
}

export interface Head {
  kind: 'rail' | 'check' | 'blade' | 'nose' | 'knuckle'
  x0: number
  x1: number
  span(x: number): [number, number] | null
  /** the rail segment drawn for this head, if any */
  seg?: Segment
}

function polySpan(pts: Pt[], x: number): [number, number] | null {
  let lo = Infinity,
    hi = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const [ax, au] = pts[i],
      [bx, bu] = pts[(i + 1) % pts.length]
    if ((x < Math.min(ax, bx) - 1e-9 || x > Math.max(ax, bx) + 1e-9) || Math.abs(bx - ax) < 1e-9) {
      if (Math.abs(bx - ax) < 1e-9 && Math.abs(x - ax) < 1e-9) {
        lo = Math.min(lo, au, bu)
        hi = Math.max(hi, au, bu)
      }
      continue
    }
    const u = au + ((bu - au) * (x - ax)) / (bx - ax)
    lo = Math.min(lo, u)
    hi = Math.max(hi, u)
  }
  return lo <= hi ? [lo, hi] : null
}

function segU(s: Segment, x: number) {
  return s.g.at(x)
}

/**
 * Works out every rail, blade, crossing and check rail of a crossover piece. `x0`, `x1`: the
 * track extent in the piece (shortened next to a station).
 */
export function crossoverPlan(spec: CrossoverPiece, L: number, x0 = 0, x1 = L): CrossoverPlan {
  const lay = crossoverLayout(spec, L)
  const { xa, xb, lead } = lay
  // ---- route rails
  const rails: RailInput[] = []
  const addRail = (name: string, route: RouteId, gamma: 1 | -1, a: number, b: number, f: Fn) => rails.push({ name, route, gamma, a, b, f })
  addRail('main0:L', 'main0', 1, x0, x1, () => -DIM.track - G)
  addRail('main0:R', 'main0', -1, x0, x1, () => -DIM.track + G)
  addRail('main1:L', 'main1', 1, x0, x1, () => DIM.track - G)
  addRail('main1:R', 'main1', -1, x0, x1, () => DIM.track + G)
  for (const r of lay.routes) {
    if (r.id === 'main0' || r.id === 'main1') continue
    const u0 = r.from ? DIM.track : -DIM.track
    const cs = centreSamples(xa, u0, -u0, lead)
    for (const [side, a] of [
      ['L', -G],
      ['R', G],
    ] as const) {
      const pts: Pt[] = cs.map((p) => [p.x - a * Math.sin(p.h), p.u + a * Math.cos(p.h)])
      pts[0][0] = xa
      pts[pts.length - 1][0] = xb
      addRail(`${r.id}:${side}`, r.id, side === 'L' ? 1 : -1, xa, xb, Graph.of(pts).at)
    }
  }
  const centreOf = (route: string) => (route === 'main1' ? DIM.track : -DIM.track)
  return { ...lay, ...railPlan({ rails, switches: lay.switches, x0, x1, centreOf }) }
}

/**
 * Joins route rails at their switches into physical rails, and works out the blades, crossings,
 * check rails, castings and point machines. `centreOf`: where a route's centre stands at x.
 */
export function railPlan({ rails: input, switches, x0, x1, centreOf }: { rails: readonly RailInput[]; switches: readonly RailSwitch[]; x0: number; x1: number; centreOf(route: string, x: number): number }): RailPlan {
  const pieces = new Map<string, RPiece[]>(input.map((r) => [r.name, [{ ...r }]]))
  const split = (name: string, x: number) => {
    const list = pieces.get(name)!
    const i = list.findIndex((p) => p.a < x - 1e-6 && p.b > x + 1e-6)
    if (i < 0) return
    const p = list[i]
    list.splice(i, 1, { ...p, b: x, glueB: undefined, taperB: undefined }, { ...p, a: x, glueA: undefined, taperA: undefined })
  }
  const endingAt = (name: string, x: number) => pieces.get(name)!.find((p) => Math.abs(p.b - x) < 1e-6)!
  const startingAt = (name: string, x: number) => pieces.get(name)!.find((p) => Math.abs(p.a - x) < 1e-6)!
  const rails = (sw: RailSwitch) => {
    const m = sw.main
    const near = sw.sigma > 0 ? 'R' : 'L',
      far = sw.sigma > 0 ? 'L' : 'R'
    return { NM: `${m}:${near}`, FM: `${m}:${far}`, ND: `${sw.branch}:${near}`, FD: `${sw.branch}:${far}` }
  }
  for (const sw of switches) split(rails(sw).NM, sw.toe)
  for (const sw of switches) {
    const { NM, FM, ND, FD } = rails(sw)
    const fm = pieces.get(FM)![0].f
    if (sw.dir > 0) {
      const before = endingAt(NM, sw.toe),
        after = startingAt(NM, sw.toe),
        nd = startingAt(ND, sw.toe),
        fd = startingAt(FD, sw.toe)
      before.glueB = nd
      nd.glueA = before
      after.taperA = { sw, blade: 'straight', stock: nd.f }
      fd.taperA = { sw, blade: 'curved', stock: fm }
    } else {
      const before = startingAt(NM, sw.toe),
        after = endingAt(NM, sw.toe),
        nd = endingAt(ND, sw.toe),
        fd = endingAt(FD, sw.toe)
      nd.glueB = before
      before.glueA = nd
      after.taperB = { sw, blade: 'straight', stock: nd.f }
      fd.taperB = { sw, blade: 'curved', stock: fm }
    }
  }
  // ---- physical rails: chains of glued pieces
  const chains: Chain[] = []
  const tapers: Taper[] = []
  for (const list of pieces.values())
    for (const head of list) {
      if (head.glueA) continue
      const ps: RPiece[] = [head]
      while (ps[ps.length - 1].glueB) ps.push(ps[ps.length - 1].glueB!)
      const pick = (x: number) => ps.find((p) => x <= p.b + 1e-9) ?? ps[ps.length - 1]
      const f: Fn = (x) => pick(x).f(x)
      const c: Chain = { id: chains.length, pieces: ps, gamma: head.gamma, a: ps[0].a, b: ps[ps.length - 1].b, ca: ps[0].a, cb: ps[ps.length - 1].b, f, rail: (x) => pick(x).name }
      chains.push(c)
      const blade = (t: TaperSpec, atA: boolean) => {
        const toe = atA ? c.a : c.b
        const dir = atA ? 1 : -1
        let xf = toe
        while (Math.abs(xf - toe) < 30 && c.gamma * (f(xf) - t.stock(xf)) < TURNOUT.footClear) xf += dir * 0.02
        if (atA) c.ca = xf
        else c.cb = xf
        const len = Math.abs(xf - toe)
        const open = t.blade === 'straight' ? t.sw.state === 'diverging' : t.sw.state === 'straight'
        const g = c.gamma
        tapers.push({
          chain: c.id,
          sw: t.sw,
          blade: t.blade,
          toe,
          x0: Math.min(toe, xf),
          x1: Math.max(toe, xf),
          xFull: xf,
          gamma: g,
          open,
          at(x) {
            const tau = Math.min(1, Math.abs(x - toe) / len)
            const shift = open ? g * TURNOUT.open * (1 - tau * tau) : 0
            const sep = g * (f(x) - t.stock(x))
            let gauge: number, back: number
            if (sep - TURNOUT.gap < TURNOUT.tip) {
              back = t.stock(x) + g * (W / 2 + TURNOUT.gap)
              gauge = back + g * TURNOUT.tip
            } else {
              gauge = f(x) + (g * W) / 2
              back = gauge - g * Math.min(W, sep - TURNOUT.gap)
            }
            gauge += shift
            back += shift
            // the planed tip sits lower than the stock rail head
            const top = -0.014 * (1 - Math.min(1, Math.abs(x - toe) / 3) ** 2)
            return { lo: Math.min(gauge, back), hi: Math.max(gauge, back), top, gauge }
          },
        })
      }
      if (ps[0].taperA) blade(ps[0].taperA, true)
      if (ps[ps.length - 1].taperB) blade(ps[ps.length - 1].taperB!, false)
    }

  // ---- crossings between the plain parts
  const crossings: Crossing[] = []
  for (let i = 0; i < chains.length; i++)
    for (let j = i + 1; j < chains.length; j++) {
      const P = chains[i],
        Q = chains[j]
      const a = Math.max(P.ca, Q.ca),
        b = Math.min(P.cb, Q.cb)
      if (b - a < 0.1) continue
      const d = (x: number) => P.f(x) - Q.f(x)
      let xp = a,
        dp = d(a)
      for (let x = a + 0.05; x <= b + 1e-9; x += 0.05) {
        const dx = d(x)
        if (dp === 0 || dp * dx < 0) {
          let lo = xp,
            hi = x
          for (let k = 0; k < 40; k++) {
            const m = (lo + hi) / 2
            if (d(lo) * d(m) <= 0) hi = m
            else lo = m
          }
          const X = (lo + hi) / 2
          const mP = (P.f(X + 0.2) - P.f(X - 0.2)) / 0.4,
            mQ = (Q.f(X + 0.2) - Q.f(X - 0.2)) / 0.4
          const dQ = Q.gamma * (P.f(X + 0.3) - Q.f(X + 0.3)),
            dP = P.gamma * (Q.f(X + 0.3) - P.f(X + 0.3))
          const sideP = dQ < 0 ? 1 : -1,
            sideQ = dP < 0 ? 1 : -1
          crossings.push({ x: X, u: P.f(X), a: i, b: j, acute: sideP === sideQ, mdiff: Math.abs(mP - mQ), sides: [sideP, sideQ] })
        }
        xp = x
        dp = dx
      }
    }

  // ---- crossings: cuts, wings, noses and knuckles
  const removed = new Map<number, [number, number][]>()
  const wings: { chain: number; x: number; pts: Pt[] }[] = []
  const polys: CastPoly[] = []
  const cut = (c: number, p: number, q: number) => {
    if (!removed.has(c)) removed.set(c, [])
    removed.get(c)!.push([Math.min(p, q), Math.max(p, q)])
  }
  for (const X of crossings) {
    const [sP, sQ] = X.sides
    const P = chains[X.a],
      Q = chains[X.b]
    const md = Math.max(X.mdiff, 1e-3)
    if (X.acute) {
      const sn = sP
      const dk = (W + FW) / md,
        dne = (W + 0.03) / md,
        dtip = (W - 0.012) / md
      for (const [R, O] of [
        [P, Q],
        [Q, P],
      ] as const) {
        cut(R.id, X.x - sn * dk, X.x + sn * dne)
        // wing: the cut half bends at the knuckle and runs beside the other rail's nose limb
        const xk = X.x - sn * dk
        const s = Math.sign(R.f(xk) - O.f(xk))
        const xw = X.x + sn * (dne + 1.5)
        const pts: Pt[] = [
          [X.x, O.f(X.x) + s * (W + FW)],
          [X.x + sn * dne, O.f(X.x + sn * dne) + s * (W + FW)],
          [xw, O.f(xw) + s * (W + FW)],
          [xw + sn * 0.6, O.f(xw + sn * 0.6) + s * (W + FW + 0.07)],
        ]
        wings.push({ chain: R.id, x: xk, pts })
      }
      // nose: both limbs' heads joined from a blunt tip to where they part
      const xt = X.x - sn * dtip,
        xi = X.x + sn * (W / md),
        xe = X.x + sn * dne
      const upper = (x: number) => (P.f(xe) > Q.f(xe) ? P.f(x) : Q.f(x))
      const lower = (x: number) => (P.f(xe) > Q.f(xe) ? Q.f(x) : P.f(x))
      polys.push({
        kind: 'nose',
        pts: [
          [xt, upper(xt) + W / 2],
          [xe, upper(xe) + W / 2],
          [xe, upper(xe) - W / 2],
          [xi, upper(xi) - W / 2],
          [xe, lower(xe) + W / 2],
          [xe, lower(xe) - W / 2],
          [xt, lower(xt) - W / 2],
        ],
        x0: Math.min(xt, xe),
        x1: Math.max(xt, xe),
      })
    } else {
      const dn = (W + 0.01) / md,
        dc = (W + FW) / md
      cut(P.id, X.x - sP * dc, X.x + sP * dn)
      cut(Q.id, X.x - sQ * dc, X.x + sQ * dn)
      const xP = X.x + sP * dn,
        xQ = X.x + sQ * dn
      polys.push({
        kind: 'knuckle',
        pts: [
          [xQ, Q.f(xQ) - W / 2],
          [X.x, X.u - W / 2],
          [xP, P.f(xP) - W / 2],
          [xP, P.f(xP) + W / 2],
          [X.x, X.u + W / 2],
          [xQ, Q.f(xQ) + W / 2],
        ],
        x0: Math.min(xP, xQ),
        x1: Math.max(xP, xQ),
      })
    }
  }

  // ---- segments: the plain parts left of every chain, wings attached at the knuckles
  const segments: Segment[] = []
  for (const c of chains) {
    const cuts = (removed.get(c.id) ?? []).sort((p, q) => p[0] - q[0])
    const keep: [number, number][] = []
    let from = c.ca
    for (const [p, q] of cuts) {
      if (p > from + 1e-6) keep.push([from, Math.min(p, c.cb)])
      from = Math.max(from, q)
    }
    if (c.cb > from + 1e-6) keep.push([from, c.cb])
    for (const [i0, i1] of keep) {
      if (i1 - i0 < 0.05) continue
      const pts: Pt[] = [[i0, c.f(i0)]]
      for (let x = Math.ceil((i0 + 0.01) / 0.25) * 0.25; x < i1 - 0.01; x += 0.25) pts.push([x, c.f(x)])
      pts.push([i1, c.f(i1)])
      const forced: [number, number][] = []
      let all = pts
      for (const w of wings) {
        if (w.chain !== c.id) continue
        if (Math.abs(w.x - i1) < 1e-6) {
          all = [...all, ...w.pts]
          forced.push([i1 - 0.3, w.pts[w.pts.length - 1][0]])
        } else if (Math.abs(w.x - i0) < 1e-6) {
          all = [...[...w.pts].reverse(), ...all]
          forced.push([w.pts[w.pts.length - 1][0], i0 + 0.3])
        }
      }
      segments.push({ kind: 'rail', chain: c.id, g: Graph.of(all), runs: [], capA: !(Math.abs(i0 - x0) < 1e-6), capB: !(Math.abs(i1 - x1) < 1e-6), forced })
    }
  }

  // ---- heads drawn so far
  const heads: Head[] = []
  const segHead = (s: Segment, kind: Head['kind'], half = W / 2): Head => ({
    kind,
    seg: s,
    x0: s.g.a,
    x1: s.g.b,
    span: (x) => (x < s.g.a - 1e-9 || x > s.g.b + 1e-9 ? null : [s.g.at(x) - half, s.g.at(x) + half]),
  })
  for (const s of segments) heads.push(segHead(s, 'rail'))
  for (const p of polys) heads.push({ kind: p.kind, x0: p.x0, x1: p.x1, span: (x) => (x < p.x0 || x > p.x1 ? null : polySpan(p.pts, x)) })
  for (const t of tapers) heads.push({ kind: 'blade', x0: t.x0, x1: t.x1, span: (x) => (x < t.x0 || x > t.x1 ? null : ((r) => [r.lo, r.hi] as [number, number])(t.at(x))) })

  // ---- check rails opposite each crossing, on the other rail of each route through it
  let skippedChecks = 0
  const checks: Segment[] = []
  for (const X of crossings) {
    for (const c of [chains[X.a], chains[X.b]]) {
      const name = c.rail(X.x)
      const partner = name.endsWith(':L') ? name.slice(0, -1) + 'R' : name.slice(0, -1) + 'L'
      const ext = 3
      const seg = segments.find((s) => s.kind === 'rail' && chains[s.chain].rail(X.x) === partner && s.g.a <= X.x - ext && s.g.b >= X.x + ext && X.x >= chains[s.chain].ca && X.x <= chains[s.chain].cb)
      if (!seg) {
        skippedChecks++
        continue
      }
      const gp = chains[seg.chain].gamma
      const pts: Pt[] = []
      for (let x = X.x - ext; x <= X.x + ext + 1e-9; x += 0.25) {
        const flare = Math.max(0, Math.abs(x - X.x) - (ext - 0.6)) / 0.6
        pts.push([x, seg.g.at(x) + gp * (W + FW + 0.07 * flare)])
      }
      const g = Graph.of(pts)
      // room: clear of every other head by a flangeway
      let ok = x0 < X.x - ext && x1 > X.x + ext
      for (let x = X.x - ext; ok && x <= X.x + ext; x += 0.1) {
        const u = g.at(x)
        for (const h of heads) {
          if (h.seg === seg) continue
          const sp = h.span(x)
          if (sp && u + W / 2 > sp[0] - FW + 0.005 && u - W / 2 < sp[1] + FW - 0.005) {
            ok = false
            break
          }
        }
        for (const o of checks) {
          if (!ok) break
          if (x >= o.g.a && x <= o.g.b && Math.abs(o.g.at(x) - u) < W + 0.04) ok = false
        }
      }
      if (!ok) {
        skippedChecks++
        continue
      }
      const s: Segment = { kind: 'check', chain: seg.chain, g, runs: [{ x0: g.a, x1: g.b, block: true }], capA: true, capB: true, forced: [] }
      checks.push(s)
    }
  }
  for (const s of checks) {
    segments.push(s)
    heads.push(segHead(s, 'check'))
  }

  // ---- plain rail or cast block: blocks where another head stands closer than footClear
  for (const s of segments) {
    if (s.kind === 'check') continue
    const xs = new Set<number>(s.g.xs)
    for (let x = Math.ceil(s.g.a / 0.1) * 0.1; x < s.g.b; x += 0.1) xs.add(x)
    const list = [...xs].sort((p, q) => p - q)
    const isBlock = list.map((x) => {
      if (s.forced.some(([p, q]) => x >= Math.min(p, q) - 1e-6 && x <= Math.max(p, q) + 1e-6)) return true
      const u = s.g.at(x)
      for (const h of heads) {
        if (h.kind === 'blade') continue
        if (h.seg === s || x < h.x0 - 1e-6 || x > h.x1 + 1e-6) continue
        const sp = h.span(x)
        if (!sp) continue
        const dist = Math.max(0, sp[0] - u, u - sp[1]) + W / 2
        if (dist < TURNOUT.footClear) return true
      }
      return false
    })
    const runs: Run[] = []
    for (let i = 0; i < list.length - 1; i++) {
      const b = isBlock[i] || isBlock[i + 1]
      const last = runs[runs.length - 1]
      if (last && last.block === b) last.x1 = list[i + 1]
      else runs.push({ x0: list[i], x1: list[i + 1], block: b })
    }
    // no short plain pieces between blocks
    for (const r of runs) if (!r.block && r.x1 - r.x0 < 0.6) r.block = true
    const merged: Run[] = []
    for (const r of runs) {
      const last = merged[merged.length - 1]
      if (last && last.block === r.block) last.x1 = r.x1
      else merged.push({ ...r })
    }
    s.runs = merged
  }

  // ---- point machines: outside the far stock rail, at the first stretcher bar
  const machines: Machine[] = switches.map((sw) => {
    const uM = centreOf(sw.main, sw.toe)
    const fm = uM - sw.sigma * G
    const inner = fm - sw.sigma * (0.075 + 0.14),
      outer = inner - sw.sigma * 0.42
    const rod = sw.toe + sw.dir * 0.35
    const xm = rod + sw.dir * 0.3
    return { sw, x0: xm - 0.65, x1: xm + 0.65, u0: Math.min(inner, outer), u1: Math.max(inner, outer), rod }
  })

  return { x0, x1, chains, tapers, crossings, segments, polys, machines, skippedChecks, heads }
}

// ------------------------------------------------------------------ geometry

const tmp = { x: 0, y: 0, z: 0 }
/** Mapper from the piece's plan: (x along from s0, u across, y up). */
export function planMapper(path: Path, s0: number): Mapper {
  const map: Mapper = (x, u, y, out) => {
    pointAt(path, s0 + x, u, y, tmp)
    return out.set(tmp.x, tmp.y, tmp.z)
  }
  map.along = s0
  return map
}

const tC = new T.Vector3()

/** A planar face (world points), wound so that its normal points away from `inside`. */
function face(ctx: Ctx, pts: T.Vector3[], inside: T.Vector3, s: Style) {
  const n = new T.Vector3()
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length]
    n.x += (a.y - b.y) * (a.z + b.z)
    n.y += (a.z - b.z) * (a.x + b.x)
    n.z += (a.x - b.x) * (a.y + b.y)
  }
  const c = tC.set(0, 0, 0)
  for (const p of pts) c.add(p)
  c.divideScalar(pts.length).sub(inside)
  ctx.poly(n.dot(c) < 0 ? [...pts].reverse() : pts, s)
}

/** Box in the plan: x and u ranges, y range (faces square to the line); `topOnly`: its top face alone. */
function planBox(ctx: Ctx, map: Mapper, x0: number, x1: number, u0: number, u1: number, y0: number, y1: number, s: Style, top?: Style, skipBottom = true, topOnly = false) {
  setAnchor(ctx, (map.along ?? 0) + (x0 + x1) / 2)
  const P = (x: number, u: number, y: number) => map(x, u, y, new T.Vector3())
  const c = P((x0 + x1) / 2, (u0 + u1) / 2, (y0 + y1) / 2)
  const q = (a: [number, number, number][], st: Style) =>
    face(
      ctx,
      a.map(([x, u, y]) => P(x, u, y)),
      c,
      st,
    )
  q([[x0, u0, y1], [x1, u0, y1], [x1, u1, y1], [x0, u1, y1]], top ?? s)
  if (topOnly) return
  if (!skipBottom) q([[x0, u0, y0], [x1, u0, y0], [x1, u1, y0], [x0, u1, y0]], s)
  q([[x0, u0, y0], [x1, u0, y0], [x1, u0, y1], [x0, u0, y1]], s)
  q([[x0, u1, y0], [x1, u1, y0], [x1, u1, y1], [x0, u1, y1]], s)
  q([[x0, u0, y0], [x0, u1, y0], [x0, u1, y1], [x0, u0, y1]], s)
  q([[x1, u0, y0], [x1, u1, y0], [x1, u1, y1], [x1, u0, y1]], s)
}

/** A plan polygon extruded from y0 to y1 (cast crossing noses and knuckles). */
function planPrism(ctx: Ctx, map: Mapper, pts: Pt[], y0: number, y1: number, side: Style, top: Style) {
  const up = new T.Vector3()
  const P = (p: Pt, y: number) => map(p[0], p[1], y, new T.Vector3())
  let cx = 0,
    cu = 0
  for (const p of pts) (cx += p[0]), (cu += p[1])
  setAnchor(ctx, (map.along ?? 0) + cx / pts.length)
  const centre = P([cx / pts.length, cu / pts.length], (y0 + y1) / 2)
  // sides: outward from the polygon's own interior (checked per edge in plan)
  let area = 0
  for (let i = 0; i < pts.length; i++) area += pts[i][0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * pts[i][1]
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length]
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-7) continue
    // a point just inside this edge
    const ex = b[0] - a[0],
      eu = b[1] - a[1],
      l = Math.hypot(ex, eu)
    const sgn = area > 0 ? 1 : -1
    const ins: Pt = [(a[0] + b[0]) / 2 - (sgn * eu) / l * 0.01, (a[1] + b[1]) / 2 + (sgn * ex) / l * 0.01]
    face(ctx, [P(a, y0), P(b, y0), P(b, y1), P(a, y1)], P(ins, (y0 + y1) / 2), side)
  }
  const tris = T.ShapeUtils.triangulateShape(
    pts.map(([x, u]) => new T.Vector2(x, u)),
    [],
  )
  for (const [i, j, k] of tris) {
    const below = up.copy(centre)
    below.y -= 10
    face(ctx, [P(pts[i], y1), P(pts[j], y1), P(pts[k], y1)], below, top)
  }
}

/** Station list along a polyline: its vertices where it bends, at most `step` apart. */
function stationsOf(g: Graph, a: number, b: number, step = 3) {
  const out = [a]
  const xs = g.xs.filter((x) => x > a + 1e-6 && x < b - 1e-6)
  let last = a
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i]
    const next = i + 1 < xs.length ? xs[i + 1] : b
    // keep a vertex where the line bends (more than 1 mm off the chord to the next kept one)
    const u0 = g.at(last),
      u1 = g.at(next)
    const off = Math.abs(g.at(x) - (u0 + ((u1 - u0) * (x - last)) / (next - last)))
    if (off > 0.0008 || x - last > step || next - last > step) {
      out.push(x)
      last = x
    }
  }
  out.push(b)
  return out
}

const BLOCK_BOT = -0.17
/** Long sleepers: their spacing (the plain track's) and how far past a rail head they reach. */
const LONG = { gap: 0.65, out: 1.25 - GAUGE_HALF - W / 2 }

function railRun(ctx: Ctx, map: Mapper, g: Graph, r: Run, caps: [boolean, boolean], top = 0, headStyle: Style = V.railHead) {
  const st = stationsOf(g, r.x0, r.x1)
  const lod = lodOf(ctx)
  if (r.block) {
    sweep(ctx, map, (x) => rectProfile(g.at(x) - W / 2, g.at(x) + W / 2, BLOCK_BOT, top), st, {
      style: V.railSteel,
      caps,
      runStyle: (run) => (run === 2 ? headStyle : undefined),
    })
  } else {
    sweep(ctx, map, (x) => railProfile(g.at(x), lod), st, railSweep(lod, caps))
  }
}

/** Draws a crossover piece's trackway, switches, crossings and lineside equipment (group 'track'). */
export function crossover(ctx: Ctx, path: Path, p: Placed, lineStart: boolean, lineEnd: boolean): CrossoverPlan {
  const spec = p.spec as CrossoverPiece
  const L = p.s1 - p.s0
  const x0 = p.trackFrom - p.s0,
    x1 = p.trackTo - p.s0
  const plan = crossoverPlan(spec, L, x0, x1)
  const map = planMapper(path, p.s0)
  ctx.group = 'track'
  drawRailPlan(ctx, map, plan, { lineStart, lineEnd })

  // ---- cable troughs with lids along both tracks, as on the plain trackway
  troughs(ctx, path, p, x0, x1, lineStart, lineEnd)

  // ---- lineside: signals before the facing switches, speed board, warning board, cabinet
  equipment(ctx, path, plan, p.s0)
  setAnchor(ctx, (p.s0 + p.s1) / 2)
  return plan
}

/**
 * The rails, blades, castings, switch fittings, bearers and baseplates of a rail plan. `joints`:
 * girder joints the bearers leave open. `lineStart`, `lineEnd`: the plan's end is the line's end.
 * `bed`: what it lies on: the deck (bearers), or ballast (long sleepers on the plain track's grid).
 */
export function drawRailPlan(ctx: Ctx, map: Mapper, plan: RailPlan, { joints = [], lineStart = false, lineEnd = false, bed = 'deck' }: { joints?: number[]; lineStart?: boolean; lineEnd?: boolean; bed?: 'deck' | 'ballast' } = {}) {
  const { x0, x1 } = plan
  const lod = lodOf(ctx)

  // ---- rails
  for (const s of plan.segments) {
    const top = s.kind === 'check' ? 0.015 : 0
    s.runs.forEach((r, i) => {
      const atA = Math.abs(r.x0 - x0) < 1e-6,
        atB = Math.abs(r.x1 - x1) < 1e-6
      const capA = i === 0 ? s.capA || (atA && lineStart) : true
      const capB = i === s.runs.length - 1 ? s.capB || (atB && lineEnd) : true
      railRun(ctx, map, s.g, r, [capA, capB], top, s.kind === 'check' ? V.railSteel : V.railHead)
    })
  }
  for (const c of plan.polys) planPrism(ctx, map, c.pts, BLOCK_BOT, 0, V.railSteel, V.railHead)
  for (const t of plan.tapers) {
    const st: number[] = []
    const n = Math.max(6, Math.ceil((t.x1 - t.x0) / 0.35))
    for (let i = 0; i <= n; i++) st.push(t.x0 + ((t.x1 - t.x0) * i) / n)
    sweep(ctx, map, (x) => {
      const r = t.at(x)
      return rectProfile(r.lo, r.hi, -0.14, r.top)
    }, st, { style: V.railSteel, caps: [true, true], runStyle: (run) => (run === 2 ? V.railHead : undefined) })
  }

  // ---- switch fittings: stretcher bars, drive rods (not far), point machines
  for (const m of plan.machines) {
    const sw = m.sw
    const bl = plan.tapers.filter((t) => t.sw === sw)
    for (const d of lod < 2 ? [0.35, 2.2, 4.6] : []) {
      const x = sw.toe + sw.dir * d
      const ex = bl.map((t) => t.at(x))
      if (ex.length < 2) continue
      const u0 = Math.min(...ex.map((e) => e.lo)),
        u1 = Math.max(...ex.map((e) => e.hi))
      planBox(ctx, map, x - 0.035, x + 0.035, u0 - 0.02, u1 + 0.02, -0.148, -0.118, V.galvDark)
    }
    // drive rod under the far stock rail to the nearer (curved) blade, then up to the stretcher
    const curved = bl.find((t) => t.blade === 'curved')
    if (curved && lod < 2) {
      const e = curved.at(m.rod)
      const ub = sw.sigma > 0 ? e.lo : e.hi
      const um = sw.sigma > 0 ? m.u1 : m.u0
      // under the far rail: above the ballast, or deeper down between the bearers
      const [y0, y1] = bed === 'ballast' ? [-0.198, -0.172] : [-0.24, -0.205]
      planBox(ctx, map, m.rod - 0.03, m.rod + 0.03, Math.min(ub, um), Math.max(ub, um), y0, y1, V.galvDark)
      planBox(ctx, map, m.rod - 0.03, m.rod + 0.03, ub - 0.025, ub + 0.025, y1, -0.148, V.galvDark)
    }
    planBox(ctx, map, m.x0, m.x1, m.u0, m.u1, -0.18, 0.12, V.pointMachine, V.pointMachine)
    planBox(ctx, map, m.x0 + 0.08, m.x1 - 0.08, m.u0 + 0.05, m.u1 - 0.05, 0.12, 0.16, V.galvDark)
  }

  const forcedGaps = [...plan.machines.map((m) => m.rod), ...joints]
  const occupied = (xa: number, xb: number, pad: number) => {
    const iv: [number, number][] = []
    for (const h of plan.heads) {
      if (h.x1 < xa || h.x0 > xb) continue
      let lo = Infinity,
        hi = -Infinity
      for (let q = Math.max(xa, h.x0); q <= Math.min(xb, h.x1) + 1e-9; q += Math.max(0.05, (Math.min(xb, h.x1) - Math.max(xa, h.x0)) / 6)) {
        const sp = h.span(q)
        if (sp) (lo = Math.min(lo, sp[0])), (hi = Math.max(hi, sp[1]))
      }
      if (lo <= hi) iv.push([lo - pad, hi + pad])
    }
    return iv
  }
  const merge = (iv: [number, number][], gap: number) => {
    iv.sort((p, q) => p[0] - q[0])
    const out: [number, number][] = []
    for (const r of iv) {
      const last = out[out.length - 1]
      if (last && r[0] < last[1] + gap) last[1] = Math.max(last[1], r[1])
      else out.push([...r])
    }
    return out
  }
  if (bed === 'ballast') {
    // ---- long sleepers: as wide as the rails above them, each with its plates (near only)
    for (let k = Math.ceil(x0 / LONG.gap - 0.5); (k + 0.5) * LONG.gap < x1; k++) {
      const q = (k + 0.5) * LONG.gap
      if (lod === 2 || q - 0.125 < x0 || q + 0.125 > x1 || forcedGaps.some((g) => Math.abs(q - g) < 0.18)) continue
      const iv = occupied(q - 0.125, q + 0.125, LONG.out)
      for (const m of plan.machines) if (m.x1 > q - 0.125 && m.x0 < q + 0.125) iv.push([m.u0 - 0.07, m.u1 + 0.07])
      for (const [u0, u1] of merge(iv, 0.55)) planBox(ctx, map, q - 0.125, q + 0.125, u0, u1, -0.37, -0.17, V.sleeper)
      if (lod === 0) for (const [u0, u1] of merge(occupied(q - 0.08, q + 0.08, 0.13 - W / 2), 0.02)) planBox(ctx, map, q - 0.08, q + 0.08, u0, u1, -0.17, -0.156, V.clip)
    }
    return
  }

  // ---- bearers: transverse blocks under all rails standing close together, with drainage gaps
  const slots: [number, number][] = []
  let x = x0
  while (x < x1 - 1e-6) {
    for (const g of forcedGaps) if (x > g - 0.15 && x < g + 0.15) x = g + 0.15
    let e = Math.min(x1, x + TURNOUT.bearer)
    if (x1 - e < 0.8) e = x1
    for (const g of forcedGaps) if (g - 0.15 > x && g - 0.15 < e) e = g - 0.15
    slots.push([x, e])
    let nx = e + TURNOUT.bearerGap
    for (const g of forcedGaps) if (Math.abs(e - (g - 0.15)) < 1e-6) nx = g + 0.15
    x = e >= x1 ? x1 : nx
  }
  for (const [a, b] of slots) {
    const iv = occupied(a, b, 0.25 - W / 2)
    for (const m of plan.machines) if (m.x1 > a && m.x0 < b) iv.push([m.u0 - 0.07, m.u1 + 0.07])
    for (const [u0, u1] of merge(iv, 0.55)) planBox(ctx, map, a, b, u0, u1, DIM.deckTop, -0.18, V.trackPlinth)
  }
  // baseplates and slide chairs on the bearers, one plate under rails standing close together
  // (mid: their tops only; far: none)
  if (lod < 2)
    for (let q = Math.ceil((x0 + 0.3) / 0.75) * 0.75; q < x1 - 0.2; q += 0.75) {
      if (!slots.some(([a, b]) => q - 0.12 > a && q + 0.12 < b)) continue
      const iv = occupied(q - 0.1, q + 0.1, 0.17 - W / 2)
      for (const [u0, u1] of merge(iv, 0.02)) planBox(ctx, map, q - 0.1, q + 0.1, u0, u1, -0.18, -0.156, V.baseplate, undefined, true, lod > 0)
    }
}

function troughs(ctx: Ctx, path: Path, p: Placed, x0: number, x1: number, lineStart: boolean, lineEnd: boolean) {
  const map = planMapper(path, p.s0)
  const st: number[] = []
  for (let x = x0; x < x1 - 1e-6; x += 3) st.push(x)
  st.push(x1)
  for (const k of [-1, 1]) {
    const t = k * DIM.track
    sweep(ctx, map, () => rectProfile(k > 0 ? t + 1.45 : t - 2.05, k > 0 ? t + 2.05 : t - 1.45, DIM.deckTop, -0.22), st, {
      style: (i) => (i % 2 ? V.troughLid : V.walkway),
      caps: [lineStart, lineEnd],
    })
  }
}

/** Seven-segment digits as small boxes on a board face (local x right, y up, face at z). */
function digits(ctx: Ctx, text: string, cx: number, cy: number, z: number, h: number, s: Style) {
  const w = h * 0.55,
    t = h * 0.13
  const SEG: Record<string, string> = { '0': 'abcdef', '1': 'bc', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '3': 'abgcd' }
  const n = text.length
  text.split('').forEach((ch, i) => {
    const x = cx + (i - (n - 1) / 2) * (w + t * 1.6)
    for (const sg of SEG[ch] ?? '') {
      const [x0, x1, y0, y1] = {
        a: [x - w / 2, x + w / 2, cy + h / 2 - t, cy + h / 2],
        g: [x - w / 2, x + w / 2, cy - t / 2, cy + t / 2],
        d: [x - w / 2, x + w / 2, cy - h / 2, cy - h / 2 + t],
        f: [x - w / 2, x - w / 2 + t, cy, cy + h / 2],
        e: [x - w / 2, x - w / 2 + t, cy - h / 2, cy],
        b: [x + w / 2 - t, x + w / 2, cy, cy + h / 2],
        c: [x + w / 2 - t, x + w / 2, cy - h / 2, cy],
      }[sg as 'a']
      ctx.box(x0, x1, y0, y1, z, z + 0.008, s, 'nz')
    }
  })
}

/** The signals, speed board and cabinet of a crossover between the running lines; `s0` is the
 *  chainage the plan's x is measured from. */
export function equipment(ctx: Ctx, path: Path, plan: Pick<CrossoverPlan, 'xa' | 'xb' | 'x0' | 'x1'> & { switches: readonly Pick<SwitchInfo, 'track' | 'dir' | 'toe'>[] }, s0: number) {
  const deck = DIM.deckTop
  // far: no lens hoods or board figures
  const fine = lodOf(ctx) < 2
  const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
  const at = (x: number, u: number, back: boolean, f: () => void) => {
    if (x < plan.x0 + 0.5 || x > plan.x1 - 0.5) return
    setAnchor(ctx, s0 + x)
    atFrame(ctx, path, s0 + x, u, 0, f, back ? Math.PI : 0)
  }
  // a colour-light signal on a post, facing trains that approach the facing switches (local +z)
  const signal = (x: number, u: number, back: boolean, aspect: 'green' | 'red') => {
    at(x, u, back, () => {
      ctx.boxC(0, deck + 0.15, 0, 0.36, 0.3, 0.36, V.trackPlinth, 'ny')
      ctx.tube(v(0, deck + 0.3, 0), v(0, 3.3, 0), 0.06, V.galv, 8, true)
      ctx.boxC(0, 3.55, 0.12, 0.34, 0.9, 0.16, V.signal)
      ctx.boxC(0, 3.55, 0.205, 0.5, 1.0, 0.012, V.signal)
      const lit = aspect === 'green' ? 0 : 1
      ;[3.8, 3.55, 3.3].forEach((y, i) => {
        ctx.tube(v(0, y, 0.2), v(0, y, 0.24), 0.065, i === lit ? (aspect === 'green' ? V.lensGreen : V.lensRed) : V.lensDark, 10, true)
        if (fine) ctx.box(-0.09, 0.09, y + 0.07, y + 0.085, 0.2, 0.33, V.signal)
      })
    })
  }
  // signals stand before the first facing switch of each running line
  const facing0 = plan.switches.filter((s) => s.track === 0 && s.dir > 0)
  const facing1 = plan.switches.filter((s) => s.track === 1 && s.dir < 0)
  const t0 = facing0.length ? facing0[0].toe : plan.switches.find((s) => s.track === 0)?.toe ?? plan.xa
  const t1 = facing1.length ? facing1[0].toe : plan.switches.find((s) => s.track === 1)?.toe ?? plan.xb
  // outside the trains' envelope, on the walkway between the trough and the parapet (as the masts)
  const uOut = DIM.track + DIM.mastOffset
  signal(t0 - 9, -uOut, false, 'green')
  signal(t1 + 9, uOut, true, 'green')
  // speed board (40 km/h over the crossover) on the track 0 side
  at(t0 - 3.5, -uOut, false, () => {
    ctx.boxC(0, deck + 0.12, 0, 0.3, 0.24, 0.3, V.trackPlinth, 'ny')
    ctx.tube(v(0, deck + 0.24, 0), v(0, 1.75, 0), 0.04, V.galv, 6, true)
    ctx.boxC(0, 1.95, 0.06, 0.48, 0.48, 0.03, V.boardBlack)
    if (fine) digits(ctx, '40', 0, 1.95, 0.075, 0.28, V.boardWhite)
  })
  // yellow and black lineside board between the tracks before the crossover
  at(Math.min(t0, t1) - 4.5, 0, false, () => {
    for (const x of [-0.33, 0.33]) ctx.tube(v(x, deck, 0), v(x, 0.62, 0), 0.025, V.galv, 6, true)
    ctx.boxC(0, 0.5, 0.04, 0.9, 0.3, 0.025, V.boardYellow)
    for (let i = 0; i < 3; i++) ctx.box(-0.3 + i * 0.22, -0.18 + i * 0.22, 0.41, 0.59, 0.053, 0.06, V.boardBlack, 'nz')
    ctx.box(-0.45, 0.45, 0.35, 0.37, 0.053, 0.06, V.boardBlack, 'nz')
  })
  // signalling equipment cabinet on the walkway beside track 0
  at(t0 - 6.5, -(DIM.parapetInner - 0.3), false, () => {
    ctx.boxC(0, deck + 0.05, 0, 0.6, 0.1, 1.0, V.trackPlinth, 'ny')
    ctx.boxC(0, deck + 0.1 + 0.75, 0, 0.45, 1.5, 0.9, V.cabinet, 'ny')
    ctx.boxC(0.23, deck + 0.85, 0, 0.012, 1.3, 0.8, V.galvDark)
    ctx.boxC(0, deck + 1.62, 0, 0.52, 0.05, 0.98, V.cabinet)
  })
}

// ------------------------------------------------------------------ train routing

/**
 * The world path a train follows through a crossover piece with its points as set, entering on
 * `track` and travelling forwards (dir 1, from s0) or backwards (dir -1, from s1). `at(t)` gives
 * the rail-level centre line t metres from the entry end; `points` the centre line as a polyline.
 */
export function crossoverTrainPath(path: Path, p: Placed, track: 0 | 1, dir: 1 | -1 = 1) {
  const L = p.s1 - p.s0
  const lay = crossoverLayout(p.spec as CrossoverPiece, L)
  const ch = routeThrough(lay, track, dir)
  const c = ch.route.centre
  // arc length along the plan centre line
  const ts: number[] = [0]
  for (let i = 1; i < c.xs.length; i++) ts.push(ts[i - 1] + Math.hypot(c.xs[i] - c.xs[i - 1], c.us[i] - c.us[i - 1]))
  const length = ts[ts.length - 1]
  const xAt = (t: number) => {
    t = Math.min(length, Math.max(0, dir > 0 ? t : length - t))
    let lo = 0,
      hi = ts.length - 1
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (ts[m] <= t) lo = m
      else hi = m
    }
    return c.xs[lo] + (c.xs[hi] - c.xs[lo]) * ((t - ts[lo]) / (ts[hi] - ts[lo] || 1))
  }
  const at = (t: number, out: Frame = { x: 0, y: 0, z: 0, dx: 0, dz: -1 }) => {
    const x = xAt(t)
    const q = pointAt(path, p.s0 + x, c.at(x), 0)
    const xn = xAt(t + 0.5),
      xp = xAt(t - 0.5)
    const qn = pointAt(path, p.s0 + xn, c.at(xn), 0, { x: 0, y: 0, z: 0 }),
      qp = pointAt(path, p.s0 + xp, c.at(xp), 0, { x: 0, y: 0, z: 0 })
    out.x = q.x
    out.y = q.y
    out.z = q.z
    const l = Math.hypot(qn.x - qp.x, qn.z - qp.z) || 1
    out.dx = (qn.x - qp.x) / l
    out.dz = (qn.z - qp.z) / l
    return out
  }
  const points: T.Vector3[] = []
  for (let t = 0; t <= length + 1e-6; t += 1) {
    const q = at(t)
    points.push(new T.Vector3(q.x, q.y, q.z))
  }
  return { ...ch, length, at, points }
}

