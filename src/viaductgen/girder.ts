// Box girders swept along the path: precast segments of slightly different tone with a darker
// joint line between them (the segment joints read on the parapets and webs in every photo),
// a thin open gap and end faces at the simply supported span ends, a separate deck-top tone.
import type { Ctx } from '../stationgen/geom'
import { PILLAR_FROM, RAIL_HEIGHT } from '../metro/height.ts'
import { DIM, V } from './kit'
import type { GirderRun, Placed } from './layout'
import type { Path } from './path'
import { DECK_RUNS, PARAPET_RUNS, boxProfile } from './sections'
import { pathMapper, sweep, tint, type Profile } from './sweep'
import { lodOf } from './lod'

function hash(i: number, k: number) {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453
  return x - Math.floor(x)
}

const JOINT = 0.04

export function girderRun(ctx: Ctx, path: Path, g: GirderRun, seed: number) {
  const lod = lodOf(ctx)
  // segment boundaries from the structural start of the span (far: no joint strips, the segments
  // keep their tones)
  const stations: number[] = [g.from]
  const kinds: ('seg' | 'joint')[] = []
  const segIndex: number[] = []
  let k = 0
  for (let x = g.a + DIM.segment; x < g.b - DIM.segment * 0.5; x += DIM.segment) {
    if (x - JOINT / 2 <= g.from + 0.1 || x + JOINT / 2 >= g.to - 0.1) continue
    if (lod === 2) {
      stations.push(x)
      kinds.push('seg')
      segIndex.push(k++)
      continue
    }
    stations.push(x - JOINT / 2)
    kinds.push('seg')
    segIndex.push(k++)
    stations.push(x + JOINT / 2)
    kinds.push('joint')
    segIndex.push(-1)
  }
  stations.push(g.to)
  kinds.push('seg')
  segIndex.push(k)
  for (const x of g.breaks ?? []) {
    const i = stations.findIndex((q) => q > x)
    if (i < 1 || x - stations[i - 1] < 0.01 || stations[i] - x < 0.01) continue
    stations.splice(i, 0, x)
    kinds.splice(i, 0, kinds[i - 1])
    segIndex.splice(i, 0, segIndex[i - 1])
  }
  const map = pathMapper(path)
  const base = V.girder
  const jointStyle = V.joint
  const deck = V.deckTop
  const par = V.parapet
  sweep(ctx, map, (s) => boxProfile(g.params(s), lod), stations, {
    style: (i) => (kinds[i] === 'joint' ? jointStyle : tint(base, 0.95 + 0.08 * hash(seed, segIndex[i]))),
    caps: [g.capA, g.capB],
    runStyle: (r, i) => {
      if (DECK_RUNS.includes(r)) return kinds[i] === 'joint' ? tint(deck, 0.9) : deck
      if (PARAPET_RUNS.includes(r)) return kinds[i] === 'joint' ? tint(par, 0.62) : tint(par, 0.95 + 0.08 * hash(seed + 5, segIndex[i]))
      return undefined
    },
  })
}

/** Rail level under which the girder stands on a solid ramp. */
const RAMP_UNDER = PILLAR_FROM - RAIL_HEIGHT

/** The parts of from..to where the line is low, their ends found to a few centimetres. */
function lowParts(path: Path, from: number, to: number): [number, number][] {
  const low = (s: number) => path.frame(s).y < RAMP_UNDER
  const n = Math.max(1, Math.ceil((to - from) / 2))
  const out: [number, number][] = []
  let start: number | null = low(from) ? from : null
  for (let i = 1, a = from; i <= n; i++) {
    const b = from + ((to - from) * i) / n
    if (low(b) !== (start !== null)) {
      let lo = a,
        hi = b
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) / 2
        if (low(mid) === (start !== null)) lo = mid
        else hi = mid
      }
      if (start === null) start = hi
      else {
        out.push([start, lo])
        start = null
      }
    }
    a = b
  }
  if (start !== null) out.push([start, to])
  return out
}

/**
 * The solid ramp under a girder where the line is too low for pillars: retaining walls just inside the
 * parapets' faces, from under the ground up into the deck. Near the ground it is all buried.
 */
export function ramp(ctx: Ctx, path: Path, g: GirderRun, caps: [boolean, boolean] = [true, true]) {
  for (const [a, b] of lowParts(path, g.from, g.to)) {
    if (b - a < 0.1) continue
    const n = Math.max(1, Math.ceil((b - a) / (lodOf(ctx) === 0 ? DIM.segment : 3 * DIM.segment)))
    const stations = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)
    const profile = (s: number): Profile => {
      const { c, e, yT } = g.params(s)
      const x0 = c - e + 0.06,
        x1 = c + e - 0.06,
        y0 = DIM.ground - path.frame(s).y - 0.3,
        y1 = yT - 0.2
      return [
        [[x0, y0], [x1, y0]],
        [[x1, y0], [x1, y1]],
        [[x1, y1], [x0, y1]],
        [[x0, y1], [x0, y0]],
      ]
    }
    sweep(ctx, pathMapper(path), profile, stations, { style: V.pier, caps: [a > g.from + 1e-6 || caps[0], b < g.to - 1e-6 || caps[1]] })
  }
}

export function girders(ctx: Ctx, path: Path, p: Placed) {
  ctx.group = 'girder'
  p.girders.forEach((g, j) => {
    girderRun(ctx, path, g, p.i * 31 + j)
    ramp(ctx, path, g)
    // (not where a merge's wide box starts behind two single girders: there it would show between them)
    const mergeStart = p.spec.type === 'split' && p.spec.dir === 'merge' && Math.abs(g.a - p.s0) < 1e-6
    if (g.capA && g.from > g.a + 1e-6 && !mergeStart && !g.noSeal && lodOf(ctx) < 2) seal(ctx, path, g)
  })
}

/**
 * The expansion joint at the start of a simply supported span: a dark seal recessed in the gap,
 * so the joint reads as a dark line (and the sky does not show through it).
 */
export function seal(ctx: Ctx, path: Path, g: GirderRun) {
  const bp = g.params(g.a)
  const section = { ...bp, e: bp.e - 0.05, b: bp.b - 0.05, w: bp.w - 0.05, D: bp.D - 0.08, top: bp.top - 0.05, yT: bp.yT - 0.015 }
  sweep(ctx, pathMapper(path), () => boxProfile(section, lodOf(ctx)), [g.a - (g.from - g.a) - 0.002, g.from + 0.002], { style: V.pad, caps: [true, true] })
}
