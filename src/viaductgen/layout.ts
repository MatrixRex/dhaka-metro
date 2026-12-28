// Lays pieces end to end: chainage ranges, track positions, supports (piers and frames, with the
// bearings the girders put on them), girder runs and OHE mast positions. Pure data, no geometry.
import { ease } from '../metro/spread'
import { groupEdges, type TrackLayout, type TrackRef } from '../metro/tracks'
import { dimsFor } from '../stationgen/types'
import { DIM } from './kit'
import { boxProfile, commonBox, singleBox, wideBox, type BoxParams } from './sections'
import { smooth, type Profile } from './sweep'
import type { OheStyle, PieceSpec, PierStyle, Support, SupportAt, SupportKind } from './types'

export interface GirderRun {
  /** structural start and end (support lines) */
  a: number
  b: number
  /** swept extent (inset by half the joint gap at capped ends) */
  from: number
  to: number
  capA: boolean
  capB: boolean
  params: (s: number) => BoxParams
  /** places the sweep must have a section at */
  breaks?: number[]
  /** track index for single-track girders (their section is centred on the track) */
  track?: number
  /** a deck piece's girder: the tracks it carries */
  tracks?: TrackRef[]
  /** the girders before it end elsewhere: no joint seal to lay across */
  noSeal?: boolean
}

export interface Placed {
  spec: PieceSpec
  i: number
  s0: number
  s1: number
  /** track centre offset from the line centre (tracks at ∓T(s)) */
  T(s: number): number
  deck: 'double' | 'single' | 'none'
  ohe: OheStyle
  oheSide: 1 | -1
  /** supports this piece draws (its start and interior ones; the last piece also its end) */
  supports: Support[]
  girders: GirderRun[]
  /** OHE mast chainages */
  masts: number[]
  /** track ends shortened where a station's own trackway runs on (stationgen trackway: +0.2 m) */
  trackFrom: number
  trackTo: number
  prevStation: boolean
  nextStation: boolean
  /** the track layout a deck piece reads */
  layout?: TrackLayout
}

export function pieceLength(p: PieceSpec) {
  switch (p.type) {
    case 'common':
      return p.spans * (p.span ?? DIM.span)
    case 'transition':
      return p.length ?? 45
    case 'bridge':
      return (p.spans ?? [80]).reduce((a, b) => a + b, 0)
    case 'split':
      return p.length ?? 90
    case 'portal':
      return p.spans * (p.span ?? DIM.span)
    case 'crossover':
      return (p.spans ?? 3) * (p.span ?? DIM.span)
    case 'deck':
    case 'station':
      return p.length
  }
}

/** Depth of a transition span at fraction t from its common end (flat, then a curved haunch). */
export function transitionDepth(t: number) {
  const t0 = 0.35
  const h = t < t0 ? 0 : ((t - t0) / (1 - t0)) ** 2
  return DIM.commonDepth + (DIM.bridgeDepthPier - DIM.commonDepth) * h
}

/** Depth of a bridge span at fraction t between two heavy piers (parabolic soffit). */
export function bridgeDepth(t: number) {
  return DIM.bridgeDepthMid + (DIM.bridgeDepthPier - DIM.bridgeDepthMid) * (2 * t - 1) ** 2
}

const STACK_DROP = 1.4
/** Half the flat length of soffit over a flush heavy pier (the pier's half thickness). */
export const PIER_TABLE = 1.7

/** An exact piece stands a frame only where one is asked for. */
const asked = (p: PieceSpec) => p.type !== 'station' && (!p.exact || p.support === 'portal')

/** Start kind of a piece's first support (before neighbour rules). */
function startKind(p: PieceSpec, T: number): SupportKind {
  switch (p.type) {
    case 'common':
    case 'crossover':
      return 'common'
    case 'transition':
      return p.dir === 'deepen' ? 'common' : 'heavy'
    case 'bridge':
      return 'heavy'
    case 'split':
      return asked(p) && T > 3.4 ? 'portal' : 'common'
    case 'portal':
    case 'deck':
      return asked(p) ? 'portal' : 'common'
    case 'station':
      return 'none'
  }
}
function endKind(p: PieceSpec, T: number): SupportKind {
  if (p.type === 'transition') return p.dir === 'deepen' ? 'heavy' : 'common'
  return startKind(p, T)
}

export function layoutLine(specs: PieceSpec[], start = 0, tracks?: TrackLayout): Placed[] {
  const out: Placed[] = []
  let s = start
  specs.forEach((spec, i) => {
    const L = pieceLength(spec)
    const s0 = s,
      s1 = s + L
    s = s1
    let T: (s: number) => number
    switch (spec.type) {
      case 'station':
        T = () => (spec.kind === 'island' ? DIM.islandTrack : DIM.track)
        break
      case 'split': {
        const to = spec.to ?? DIM.islandTrack
        const [a, b] = spec.dir === 'split' ? [DIM.track, to] : [to, DIM.track]
        const e = spec.ease
        T = e ? (q) => a + (b - a) * ease(e[0] + ((e[1] - e[0]) * (q - s0)) / L) : (q) => a + (b - a) * smooth((q - s0) / L)
        break
      }
      case 'portal': {
        const t = spec.track ?? DIM.islandTrack
        T = () => t
        break
      }
      case 'deck': {
        const right = tracks!.tracks.find((t) => t.id === 1)!
        T = (q) => right.u(q)
        break
      }
      default:
        T = () => DIM.track
    }
    const deck = spec.type === 'station' ? 'none' : spec.type === 'portal' ? 'single' : 'double'
    const ohe: OheStyle = spec.type === 'station' ? 'none' : spec.ohe ?? (spec.type === 'transition' || spec.type === 'bridge' || spec.type === 'crossover' ? 'portal' : 'cantilever')
    out.push({
      spec,
      i,
      s0,
      s1,
      T,
      deck,
      ohe,
      oheSide: spec.type === 'station' ? 1 : spec.oheSide ?? 1,
      supports: [],
      girders: [],
      masts: [],
      trackFrom: s0,
      trackTo: s1,
      prevStation: false,
      nextStation: false,
      ...(spec.type === 'deck' && { layout: tracks }),
    })
  })
  const n = out.length
  for (const p of out) {
    p.prevStation = p.i > 0 && out[p.i - 1].spec.type === 'station'
    p.nextStation = p.i < n - 1 && out[p.i + 1].spec.type === 'station'
    if (p.prevStation) p.trackFrom += 0.2
    if (p.nextStation) p.trackTo -= 0.2
  }

  // ---- supports
  for (const p of out) {
    const sp = p.spec
    const pier: PierStyle = sp.type === 'common' || sp.type === 'transition' || sp.type === 'deck' ? sp.pier ?? 'street' : 'street'
    const legs = sp.type === 'portal' ? sp.legs ?? 2 : 2
    const choice = sp.type === 'station' ? 'auto' : sp.support ?? 'auto'
    const flush = (sp.type === 'transition' || sp.type === 'bridge') && sp.flush
    // a heavy block asked for stands under girder ends like any pier, so the joint stays
    const add = (q: number, kind: SupportKind, through = false, own?: SupportAt) => {
      const at = sp.type === 'station' ? undefined : (own ?? sp)
      const want = own ? own.support ?? 'auto' : choice
      p.supports.push({
        s: q,
        kind: want === 'heavy' && kind === 'common' ? 'heavy' : kind,
        pier,
        legs,
        joint: kind !== 'heavy' && !through,
        piece: p.i,
        bearings: [],
        choice: want,
        ...(at?.legsAt && { legsAt: at.legsAt }),
        ...(at?.column && { column: at.column }),
        ...(at?.x !== undefined && { x: at.x }),
        ...(at?.width !== undefined && { width: at.width }),
        ...(sp.type !== 'station' && sp.exact && { exact: true }),
        ...(flush && kind === 'heavy' && { flush }),
      })
    }
    const lines = supportLines(p)
    lines.forEach((q, k) => {
      let kind = startKind(sp, p.T(q))
      if (k === 0 && (p.prevStation || (sp.type !== 'station' && sp.noStart))) kind = 'none'
      // a crossover's girder runs continuously over its interior supports (no joint under a turnout)
      add(q, kind, sp.type === 'crossover' && k > 0, k > 0 && sp.type === 'crossover' ? sp.inner?.[k - 1] : undefined)
    })
    const end = sp.type === 'station' ? undefined : sp.endSupport
    if (p.i === n - 1) add(p.s1, end?.none ? 'none' : endKind(end ? ({ ...sp, support: end.support } as PieceSpec) : sp, p.T(p.s1)), false, end)
  }
  // a stacked portal piece's lowered beam also lowers the beam where it starts
  // (handled at build time from the bearings: the beam sits under the lowest girder)

  // ---- girders
  const gap = DIM.jointGap / 2
  for (const p of out) {
    const sp = p.spec
    if (sp.type === 'station') continue
    const first = p.i === 0,
      last = p.i === n - 1
    const inset = (cap: boolean, atStation: boolean, lineEnd: boolean) => (cap && !atStation && !lineEnd ? gap : 0)
    const lines = [...supportLines(p), p.s1]
    const run = (a: number, b: number, capA: boolean, capB: boolean, params: (s: number) => BoxParams, track?: number) => {
      const atA = Math.abs(a - p.s0) < 1e-6,
        atB = Math.abs(b - p.s1) < 1e-6
      p.girders.push({
        a,
        b,
        from: a + inset(capA, atA && p.prevStation, atA && first),
        to: b - inset(capB, atB && p.nextStation, atB && last),
        capA,
        capB,
        params,
        track,
      })
    }
    switch (sp.type) {
      case 'common':
        for (let k = 0; k < lines.length - 1; k++) run(lines[k], lines[k + 1], true, true, () => commonBox())
        break
      case 'transition': {
        const L = p.s1 - p.s0
        const deepen = sp.dir === 'deepen'
        const f = sp.flush ? PIER_TABLE : 0
        run(p.s0, p.s1, deepen || first, !deepen || last, (q) => commonBox(transitionDepth(Math.min(1, (deepen ? q - p.s0 : p.s1 - q) / (L - f)))))
        if (f) p.girders.at(-1)!.breaks = [deepen ? p.s1 - f : p.s0 + f]
        break
      }
      case 'bridge': {
        const ls = lines
        const f = sp.flush ? PIER_TABLE : 0
        run(p.s0, p.s1, first, last, (q) => {
          let k = 0
          while (k < ls.length - 2 && q > ls[k + 1]) k++
          return commonBox(bridgeDepth(Math.max(0, Math.min(1, (q - ls[k] - f) / (ls[k + 1] - ls[k] - 2 * f)))))
        })
        if (f) p.girders.at(-1)!.breaks = ls.slice(1).flatMap((b, k) => [ls[k] + f, b - f])
        break
      }
      case 'split':
        for (let k = 0; k < lines.length - 1; k++) run(lines[k], lines[k + 1], true, true, (q) => wideBox(p.T(q)))
        break
      case 'crossover':
        run(p.s0, p.s1, true, true, () => commonBox())
        break
      case 'portal':
        for (let k = 0; k < lines.length - 1; k++)
          for (const t of [0, 1]) {
            const D = DIM.single.depth + (sp.stacked && t === 0 ? STACK_DROP : 0)
            run(lines[k], lines[k + 1], true, true, (q) => singleBox((t ? 1 : -1) * p.T(q), D), t)
          }
        break
      case 'deck':
        for (const ids of sp.girders) {
          run(p.s0, p.s1, true, true, (q) => {
            const [l, r] = groupEdges(tracks!, ids, q)
            const c = (l + r) / 2,
              e = (r - l) / 2
            return ids.length === 1 ? singleBox(c) : { ...commonBox(), c, e, b: e - 2.485, w: e - 1.485 }
          })
          p.girders.at(-1)!.tracks = ids
        }
        break
    }
  }
  // a low stretch cut without a pillar (plan.ts): no joint there, unless the girders differ
  for (const p of out.slice(1)) {
    const prev = out[p.i - 1]
    if (p.spec.type !== 'deck' || prev.spec.type !== 'deck' || !p.spec.noStart) continue
    for (const g of p.girders) {
      g.from = g.a
      const bp = g.params(g.a)
      const same = prev.girders.find((h) => {
        const q = h.params(h.b)
        return Math.abs(q.c - bp.c) < 0.01 && Math.abs(q.e - bp.e) < 0.01 && Math.abs(q.b - bp.b) < 0.01
      })
      if (same) g.capA = same.capB = false
    }
    for (const h of prev.girders) h.to = h.b
  }
  // the seal at a joint would show where the girders before it end elsewhere
  if (tracks)
    for (const p of out.slice(1)) {
      const prev = out[p.i - 1]
      if (p.spec.type !== 'deck' && prev.spec.type !== 'deck') continue
      for (const g of p.girders) {
        const bp = g.params(g.a)
        g.noSeal = !prev.girders.some((h) => Math.abs(h.b - g.a) < 0.05 && Math.abs(h.params(h.b).c - bp.c) < 0.05 && Math.abs(h.params(h.b).e - bp.e) < 0.05)
      }
    }

  // ---- bearings: every capped girder end on its support, continuous girders over heavy piers
  const all = out.flatMap((p) => p.supports)
  const supportAt = (q: number) => all.find((x) => Math.abs(x.s - q) < 0.5)
  for (const p of out)
    for (const g of p.girders) {
      const put = (q: number, sAt: number) => {
        const sup = supportAt(q)
        if (!sup || sup.kind === 'none') return
        const bp = g.params(sAt)
        const half = bp.b > 1.5 ? bp.b - 0.9 : bp.b - 0.55
        // a wide deck's box stands on more than two, at most 6 m apart
        const n = g.tracks ? Math.max(1, Math.ceil((2 * half) / 6 - 1e-6)) : 1
        for (let k = 0; k <= n; k++) {
          const u = bp.c - half + (2 * half * k) / n
          // a continuous girder over a heavy pier is seen by both pieces that meet there
          if (sup.bearings.some((x) => Math.abs(x.s - sAt) < 0.05 && Math.abs(x.u - u) < 0.05)) continue
          sup.bearings.push({ s: sAt, u, y: bp.yT - bp.D, w: 0.8 })
        }
      }
      if (g.capA) put(g.a, g.a + 0.55)
      if (g.capB) put(g.b, g.b - 0.55)
      // (heavy piers, and a crossover's interior supports: both have no joint)
      for (const sup of all) if (!sup.joint && sup.s > g.a - 1e-6 && sup.s < g.b + 1e-6) put(sup.s, sup.s)
    }

  // a deck girder outside the station box has no station to sit on: a pier of its own by the face
  for (const p of out) {
    if (p.spec.type !== 'deck' || !(p.prevStation || p.nextStation)) continue
    const sp = p.spec
    for (const [near, q, face] of [
      [p.prevStation, p.s0 + 1.2, p.s0],
      [p.nextStation, p.s1 - 1.2, p.s1],
    ] as const) {
      if (!near) continue
      const station = out[p.i + (face === p.s0 ? -1 : 1)].spec
      const half = (station.type === 'station' ? station.half : undefined) ?? dimsFor(station.type === 'station' ? station.kind : 'side').half
      for (const g of p.girders) {
        const bp = g.params(face)
        if (Math.abs(bp.c) + bp.e <= half + 0.01) continue
        const at = g.params(q)
        const reach = at.b > 1.5 ? at.b - 0.9 : at.b - 0.55
        const n = Math.max(1, Math.ceil((2 * reach) / 6 - 1e-6))
        p.supports.push({
          s: q,
          kind: 'common',
          pier: sp.pier ?? 'street',
          legs: 2,
          joint: false,
          piece: p.i,
          choice: 'auto',
          exact: true,
          bearings: Array.from({ length: n + 1 }, (_, k) => ({ s: q, u: at.c - reach + (2 * reach * k) / n, y: at.yT - at.D, w: 0.8 })),
        })
      }
    }
  }

  // ---- OHE masts: on each support (just past a joint), more on long spans
  // a chosen mast spacing runs on through the pieces that share it: the next place and its spacing
  let run: { gap: number; s: number } | null = null
  for (const p of out) {
    const gap = 'mastGap' in p.spec ? p.spec.mastGap : undefined
    if (p.ohe === 'none') {
      run = null
      continue
    }
    if (gap) {
      let q: number = run?.gap === gap ? run.s : p.s0 + 1.5
      if (p.prevStation) q = Math.max(q, p.s0 + 6)
      const end = p.nextStation ? p.s1 - 1.5 : p.s1 - 1e-6
      const joints = [...supportLines(p), p.s1]
      // masts stand anywhere on the deck; one falling on a girder joint moves just past it
      for (; q <= end; q += gap) {
        const joint = joints.find((j) => Math.abs(j - q) < 0.6)
        p.masts.push(joint === undefined ? q : Math.min(joint + 0.6, p.s1 - 0.6))
      }
      run = { gap, s: q }
      // the wires are anchored at the end of the line
      if (p.i === n - 1 && !(p.masts.at(-1)! > p.s1 - 4)) p.masts.push(p.s1 - 1.5)
      continue
    }
    run = null
    // gantries over a crossover stand close (Tejgaon photo), every 15 m at most
    const maxGap = p.spec.type === 'split' ? 16 : p.spec.type === 'crossover' || (p.spec.type === 'deck' && p.spec.gantry) ? 15 : 32
    const lines = [...supportLines(p), p.s1]
    for (let k = 0; k < lines.length - 1; k++) {
      const a = lines[k],
        b = lines[k + 1]
      const m = Math.max(1, Math.ceil((b - a) / maxGap - 1e-6))
      for (let j = 0; j < m; j++) {
        let q = a + ((b - a) * j) / m
        // over a crossover all of a bay's are moved along, so that none are further apart
        if (j === 0 || (p.spec.type === 'deck' && p.spec.gantry)) q += 1.5 // clear of the girder joint over the pier
        if (p.prevStation && q < p.s0 + 6) continue
        p.masts.push(q)
      }
    }
    if (p.i === n - 1) p.masts.push(p.s1 - 1.5)
  }
  return out
}

/**
 * Where the mast at s stands across the line (metres right of the centre) and what each of its booms
 * reaches from and to. The 3D masts (ohe.ts) and the World Map's plan of them both use this.
 */
export function mastReach(p: Placed, s: number): { poles: number[]; arms: [number, number][] } {
  if (p.layout) {
    const reaches = deckMasts(p, s)
    return { poles: reaches.flatMap((r) => r.poles), arms: reaches.flatMap((r) => r.arms) }
  }
  const t1 = p.T(s),
    t0 = -t1,
    off = DIM.mastOffset
  if (p.spec.type === 'crossover' && p.ohe === 'portal') return { poles: [t0 - off, t1 + off], arms: [[t0 - off, t1 + off]] }
  // one pole on each track's outer side, boom over its own track
  if (p.deck === 'single' || p.spec.type === 'split') {
    const arms: [number, number][] = [
      [t0 - off, t0 + 0.75],
      [t1 + off, t1 - 0.75],
    ]
    return { poles: arms.map((a) => a[0]), arms }
  }
  if (p.ohe === 'portal') return { poles: [t0 - off, t1 + off], arms: [[t0 - off, t1 + off]] }
  const side = p.oheSide
  const near = side > 0 ? t1 : t0,
    far = side > 0 ? t0 : t1
  return { poles: [near + side * off], arms: [[near + side * off, far - side * 0.9]] }
}

/** What stands at s for each of a deck piece's girders. */
export type DeckMast = {
  /** a portal over a group with extra tracks, a pole beside a lone track, or the plain running pair */
  kind: 'portal' | 'pole' | 'pair'
  /** the tracks there, left to right */
  tracks: { id: TrackRef; u: number }[]
  poles: number[]
  arms: [number, number][]
}

export function deckMasts(p: Placed, s: number): DeckMast[] {
  const off = DIM.mastOffset
  return (p.spec as Extract<PieceSpec, { type: 'deck' }>).girders.flatMap((ids): DeckMast[] => {
    const tracks = ids
      .map((id) => p.layout!.tracks.find((t) => t.id === id)!)
      .filter((t) => s >= t.s0 - 0.01 && s <= t.s1 + 0.01)
      .map((t) => ({ id: t.id, u: t.u(s) }))
      .sort((a, b) => a.u - b.u)
    if (!tracks.length) return []
    const t0 = tracks[0].u,
      t1 = tracks[tracks.length - 1].u
    if (tracks.length === 1) {
      const o = t0 < 0 ? -1 : 1
      return [{ kind: 'pole', tracks, poles: [t0 + o * off], arms: [[t0 + o * off, t0 - o * 0.75]] }]
    }
    const pair = tracks.length === 2 && tracks.every((t) => typeof t.id === 'number')
    if (!pair || p.ohe === 'portal') return [{ kind: pair ? 'pair' : 'portal', tracks, poles: [t0 - off, t1 + off], arms: [[t0 - off, t1 + off]] }]
    const side = p.oheSide
    const near = side > 0 ? t1 : t0,
      far = side > 0 ? t0 : t1
    return [{ kind: 'pair', tracks, poles: [near + side * off], arms: [[near + side * off, far - side * 0.9]] }]
  })
}

/** Support lines a piece draws: its start and interior pier lines. */
export function supportLines(p: Placed): number[] {
  const sp = p.spec
  const L = p.s1 - p.s0
  switch (sp.type) {
    case 'common':
    case 'portal': {
      const span = sp.span ?? DIM.span
      return Array.from({ length: sp.spans }, (_, k) => p.s0 + k * span)
    }
    case 'crossover': {
      if (sp.inner) return [p.s0, ...sp.inner.map((x) => p.s0 + x.at)]
      const span = sp.span ?? DIM.span
      return Array.from({ length: sp.spans ?? 3 }, (_, k) => p.s0 + k * span)
    }
    case 'bridge': {
      const out = [p.s0]
      for (const x of (sp.spans ?? [80]).slice(0, -1)) out.push(out[out.length - 1] + x)
      return out
    }
    case 'split': {
      const k = Math.max(1, Math.round(L / (sp.span ?? DIM.span)))
      return Array.from({ length: k }, (_, j) => p.s0 + (L * j) / k)
    }
    case 'transition':
    case 'deck':
    case 'station':
      return [p.s0]
  }
}

/** Profile of a girder run at s. */
export function girderProfile(g: GirderRun): (s: number) => Profile {
  return (s) => boxProfile(g.params(s))
}
