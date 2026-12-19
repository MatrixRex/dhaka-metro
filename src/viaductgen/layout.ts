// Lays pieces end to end: chainage ranges, track positions, supports (piers and frames, with the
// bearings the girders put on them), girder runs and OHE mast positions. Pure data, no geometry.
import { DIM } from './kit'
import { boxProfile, commonBox, singleBox, wideBox, type BoxParams } from './sections'
import { smooth, type Profile } from './sweep'
import type { OheStyle, PieceSpec, PierStyle, Support, SupportKind } from './types'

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
  /** track index for single-track girders (their section is centred on the track) */
  track?: number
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
      return T > 3.4 ? 'portal' : 'common'
    case 'portal':
      return 'portal'
    case 'station':
      return 'none'
  }
}
function endKind(p: PieceSpec, T: number): SupportKind {
  if (p.type === 'transition') return p.dir === 'deepen' ? 'heavy' : 'common'
  return startKind(p, T)
}

export function layoutLine(specs: PieceSpec[], start = 0): Placed[] {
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
        T = (q) => a + (b - a) * smooth((q - s0) / L)
        break
      }
      case 'portal': {
        const t = spec.track ?? DIM.islandTrack
        T = () => t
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
    const pier: PierStyle = sp.type === 'common' || sp.type === 'transition' ? sp.pier ?? 'street' : 'street'
    const legs = sp.type === 'portal' ? sp.legs ?? 2 : 2
    const choice = sp.type === 'station' ? 'auto' : sp.support ?? 'auto'
    const add = (q: number, kind: SupportKind, through = false) =>
      p.supports.push({ s: q, kind, pier, legs, joint: kind !== 'heavy' && !through, piece: p.i, bearings: [], choice })
    const lines = supportLines(p)
    lines.forEach((q, k) => {
      let kind = startKind(sp, p.T(q))
      if (k === 0 && p.prevStation) kind = 'none'
      // a crossover's girder runs continuously over its interior supports (no joint under a turnout)
      add(q, kind, sp.type === 'crossover' && k > 0)
    })
    if (p.i === n - 1) add(p.s1, sp.type === 'split' ? (p.T(p.s1) > 3.4 ? 'portal' : 'common') : endKind(sp, p.T(p.s1)))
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
        run(p.s0, p.s1, deepen || first, !deepen || last, (q) => commonBox(transitionDepth(deepen ? (q - p.s0) / L : (p.s1 - q) / L)))
        break
      }
      case 'bridge': {
        const ls = lines
        run(p.s0, p.s1, first, last, (q) => {
          let k = 0
          while (k < ls.length - 2 && q > ls[k + 1]) k++
          return commonBox(bridgeDepth((q - ls[k]) / (ls[k + 1] - ls[k])))
        })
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
        for (const sg of [-1, 1]) {
          const u = bp.c + sg * half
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

  // ---- OHE masts: on each support (just past a joint), more on long spans
  for (const p of out) {
    if (p.ohe === 'none') continue
    // gantries over a crossover stand close (Tejgaon photo), every 15 m at most
    const maxGap = p.spec.type === 'split' ? 16 : p.spec.type === 'crossover' ? 15 : 32
    const lines = [...supportLines(p), p.s1]
    for (let k = 0; k < lines.length - 1; k++) {
      const a = lines[k],
        b = lines[k + 1]
      const m = Math.max(1, Math.ceil((b - a) / maxGap - 1e-6))
      for (let j = 0; j < m; j++) {
        let q = a + ((b - a) * j) / m
        if (j === 0) q += 1.5 // clear of the girder joint over the pier
        if (p.prevStation && q < p.s0 + 6) continue
        p.masts.push(q)
      }
    }
    if (p.i === n - 1) p.masts.push(p.s1 - 1.5)
  }
  return out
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
    case 'station':
      return [p.s0]
  }
}

/** Profile of a girder run at s. */
export function girderProfile(g: GirderRun): (s: number) => Profile {
  return (s) => boxProfile(g.params(s))
}
