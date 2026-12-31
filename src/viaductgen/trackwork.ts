// The trackway of a line with hand-set extra tracks and crossovers (../metro/tracks.ts), in place of
// track.ts's: every track's rails as true offsets of its centre line, drawn as plain rail on its
// plinths, and through each turnout zone as the crossover's rail plan. The plain rail and the zones
// read the same graph, so their end rings are shared. Chainage is the line's arc length.
import type { Ctx } from '../stationgen/geom'
import type { LaidTrack, TrackLayout, TrackRef } from '../metro/tracks'
import { drawRailPlan, Graph, planMapper, railPlan, type Pt, type RailInput, type RailPlan, type RailSwitch } from './crossover'
import { DIM, V } from './kit'
import type { Placed } from './layout'
import { lodOf, setAnchor } from './lod'
import type { Path } from './path'
import { rectProfile } from './sections'
import type { PointState } from './types'
import { atFrame, pathMapper, sweep } from './sweep'
import { baseplates, GAUGE_HALF, plinthRail } from './track'

export interface TrackPlans {
  /** each track's left and right rail, u(s) */
  rails: Map<TrackRef, [Graph, Graph]>
  zones: { z0: number; z1: number; plan: RailPlan }[]
  warnings: string[]
}

type Span = [number, number]

function railsOf(t: LaidTrack): [Graph, Graph] {
  const n = Math.max(1, Math.ceil((t.s1 - t.s0) / 0.5))
  const at = Array.from({ length: n + 1 }, (_, i) => {
    const x = t.s0 + ((t.s1 - t.s0) * i) / n
    const q = Math.min(t.s1 - 0.05, Math.max(t.s0 + 0.05, x))
    return { x, u: t.u(x), h: Math.atan((t.u(q + 0.05) - t.u(q - 0.05)) / 0.1) }
  })
  return [-GAUGE_HALF, GAUGE_HALF].map((a) => {
    const pts: Pt[] = at.map((p) => [p.x - a * Math.sin(p.h), p.u + a * Math.cos(p.h)])
    // the ends stay at the track's own, where a toe or a zone expects them
    pts[0][0] = t.s0
    pts[pts.length - 1][0] = t.s1
    return Graph.of(pts)
  }) as [Graph, Graph]
}

/** The rail plan of every turnout zone, worked out once for all levels of detail. */
export function trackPlans(layout: TrackLayout, set: (i: number) => PointState = () => 'straight'): TrackPlans {
  const rails = new Map(layout.tracks.map((t) => [t.id, railsOf(t)]))
  const names = new Map(layout.tracks.map((t, i) => [t.id, `t${i}`]))
  const byName = new Map(layout.tracks.map((t) => [names.get(t.id)!, t]))
  const warnings: string[] = []
  const zones = layout.zones.map(([z0, z1]) => {
    const input: RailInput[] = []
    const extent = new Map<TrackRef, Span>()
    for (const t of layout.tracks) {
      const a = Math.max(z0, t.s0),
        b = Math.min(z1, t.s1)
      if (b - a < 0.5) continue
      extent.set(t.id, [a, b])
      const name = names.get(t.id)!,
        [l, r] = rails.get(t.id)!
      input.push({ name: `${name}:L`, route: name, gamma: 1, a, b, f: l.at }, { name: `${name}:R`, route: name, gamma: -1, a, b, f: r.at })
    }
    const switches: RailSwitch[] = []
    for (const [i, sw] of layout.switches.entries()) {
      const main = extent.get(sw.main),
        branch = extent.get(sw.branch)
      if (sw.toe < z0 || sw.toe > z1) continue
      const starts = branch && Math.abs((sw.dir > 0 ? branch[0] : branch[1]) - sw.toe) < 0.01
      if (!main || !starts || main[0] > sw.toe - 0.5 || main[1] < sw.toe + 0.5) {
        warnings.push(`turnout at s ${sw.toe.toFixed(0)}: its track does not run past the toe, drawn without points`)
        continue
      }
      switches.push({ main: names.get(sw.main)!, branch: names.get(sw.branch)!, toe: sw.toe, dir: sw.dir, sigma: sw.sigma, state: set(i) })
    }
    return { z0, z1, plan: railPlan({ rails: input, switches, x0: z0, x1: z1, centreOf: (name, x) => byName.get(name)!.u(x) }) }
  })
  return { rails, zones, warnings }
}

function subtract(spans: Span[], a: number, b: number): Span[] {
  return spans.flatMap(([x0, x1]): Span[] => {
    if (b <= x0 || a >= x1) return [[x0, x1]]
    const out: Span[] = []
    if (a - x0 > 0.05) out.push([x0, a])
    if (x1 - b > 0.05) out.push([b, x1])
    return out
  })
}

/** Stations from a to b: 3 m apart, half that where the track moves across. */
function stationsOf(u: (s: number) => number, a: number, b: number) {
  const out = [a]
  const moving = (s: number) => Math.abs(u(s + 0.5) - u(s - 0.5)) > 0.003
  for (let x = a; ; ) {
    x += moving(x + 0.5) || moving(x + 3) ? 1.5 : 3
    if (x >= b - 0.4) break
    out.push(x)
  }
  out.push(b)
  return out
}

/**
 * A buffer stop where a track ends; `dir` +1: the track comes from lower chainage. `foot` is how far
 * under the rail head its stays reach: the deck, or the top of a ballast bed.
 */
export function bufferStop(ctx: Ctx, path: Path, s: number, u: number, dir: 1 | -1, foot = -0.54) {
  setAnchor(ctx, s)
  atFrame(ctx, path, s, u, 0, () => {
    const z = -dir * 0.1
    if (lodOf(ctx) === 2) return void ctx.box(-1.2, 1.2, -0.18, 0.9, z - 0.18, z + 0.18, V.galvDark, 'ny')
    for (const x of [-GAUGE_HALF, GAUGE_HALF]) {
      ctx.boxC(x, 0.24, z, 0.18, 0.84, 0.28, V.galvDark, 'ny')
      // the stay behind the post, down to the deck
      ctx.box(x - 0.06, x + 0.06, foot, -0.1, z - dir * 0.7, z - dir * 0.02, V.galvDark, 'ny')
      ctx.boxC(x, (foot - 0.18) / 2 + (foot > -0.3 ? 0.05 : 0), z - dir * 0.02, 0.22, Math.max(0.12, -0.18 - foot), 0.3, V.galvDark, 'ny')
    }
    ctx.boxC(0, 0.76, z, 2.5, 0.32, 0.34, V.boardBlack)
    ctx.boxC(0, 0.76, z + dir * 0.176, 2.3, 0.18, 0.012, V.boardYellow)
  })
}

type Trough = { a: number; b: number; side: -1 | 1; u: (s: number) => number }

/** Covered cable troughs outside each girder's outermost tracks. */
function troughs(ctx: Ctx, path: Path, pieces: Placed[], layout: TrackLayout, lineStart: number, lineEnd: number) {
  const list: Trough[] = []
  for (const p of pieces) {
    if (p.deck === 'none' || p.spec.type === 'crossover') continue
    if (p.spec.type !== 'deck') {
      for (const k of [0, 1] as const) list.push({ a: p.trackFrom, b: p.trackTo, side: k ? 1 : -1, u: (s) => (k ? 1 : -1) * p.T(s) })
      continue
    }
    for (const g of p.girders) {
      const tracks = g.tracks!.map((id) => layout.tracks.find((t) => t.id === id)!)
      const a = Math.max(g.a, p.trackFrom),
        b = Math.min(g.b, p.trackTo)
      const outer = (s: number, side: -1 | 1) => {
        const here = tracks.filter((t) => s >= t.s0 - 0.01 && s <= t.s1 + 0.01)
        return side * Math.max(...(here.length ? here : tracks).map((t) => side * t.u(s)))
      }
      // a lone track has its walkway on its outer side only
      const sides: (-1 | 1)[] = tracks.length > 1 ? [-1, 1] : [tracks[0].u((a + b) / 2) < 0 ? -1 : 1]
      for (const side of sides) list.push({ a, b, side, u: (s) => outer(s, side) })
    }
  }
  const off = (t: Trough, s: number) => t.u(s) + t.side * 1.75
  const joined = (t: Trough, s: number) => list.some((o) => o !== t && (Math.abs(o.a - s) < 0.3 || Math.abs(o.b - s) < 0.3) && Math.abs(off(o, s) - off(t, s)) < 0.1)
  const map = pathMapper(path)
  for (const t of list) {
    const at = (s: number) => off(t, s)
    sweep(ctx, map, (s) => rectProfile(at(s) - 0.3, at(s) + 0.3, DIM.deckTop, -0.22), stationsOf(at, t.a, t.b), {
      style: (i) => (i % 2 ? V.troughLid : V.walkway),
      caps: [Math.abs(t.a - lineStart) < 0.1 || !joined(t, t.a), Math.abs(t.b - lineEnd) < 0.1 || !joined(t, t.b)],
    })
  }
}

export function trackwork(ctx: Ctx, path: Path, pieces: Placed[], layout: TrackLayout, plans: TrackPlans) {
  ctx.group = 'track'
  const first = pieces[0].s0,
    last = pieces[pieces.length - 1].s1
  const map = pathMapper(path)
  for (const t of layout.tracks) {
    let spans: Span[] = [[t.s0, t.s1]]
    for (const [z0, z1] of layout.zones) spans = subtract(spans, z0, z1)
    // the station lays its own running lines; a crossover piece draws its own
    if (typeof t.id === 'number')
      for (const p of pieces) {
        if (p.spec.type === 'station') spans = subtract(spans, p.s0 - 0.2, p.s1 + 0.2)
        else if (p.spec.type === 'crossover') spans = subtract(spans, p.s0, p.s1)
      }
    const rails = plans.rails.get(t.id)!
    for (const [a, b] of spans) {
      const st = stationsOf((s) => t.u(s), a, b)
      const open = (s: number) => Math.abs(s - t.s0) < 0.01 && (Math.abs(s - first) < 0.01 || typeof t.id !== 'number')
      const shut = (s: number) => Math.abs(s - t.s1) < 0.01 && (Math.abs(s - last) < 0.01 || typeof t.id !== 'number')
      for (const g of rails) plinthRail(ctx, map, g.at, st, [open(a), shut(b)])
      baseplates(ctx, path, a, b, (s) => t.u(s))
    }
    if (t.start === 'buffer') bufferStop(ctx, path, t.s0, t.u(t.s0), -1)
    if (t.end === 'buffer') bufferStop(ctx, path, t.s1, t.u(t.s1), 1)
  }
  const joints = pieces.map((p) => p.s0)
  for (const { z0, z1, plan } of plans.zones)
    drawRailPlan(ctx, planMapper(path, 0), plan, { joints: joints.filter((s) => s > z0 + 0.2 && s < z1 - 0.2), lineStart: Math.abs(z0 - first) < 0.01, lineEnd: Math.abs(z1 - last) < 0.01 })
  troughs(ctx, path, pieces, layout, first, last)
}
