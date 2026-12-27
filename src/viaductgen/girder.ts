// Box girders swept along the path: precast segments of slightly different tone with a darker
// joint line between them (the segment joints read on the parapets and webs in every photo),
// a thin open gap and end faces at the simply supported span ends, a separate deck-top tone.
import type { Ctx } from '../stationgen/geom'
import { DIM, V } from './kit'
import type { GirderRun, Placed } from './layout'
import type { Path } from './path'
import { DECK_RUNS, PARAPET_RUNS, boxProfile } from './sections'
import { pathMapper, sweep, tint } from './sweep'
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

export function girders(ctx: Ctx, path: Path, p: Placed) {
  ctx.group = 'girder'
  p.girders.forEach((g, j) => {
    girderRun(ctx, path, g, p.i * 31 + j)
    // expansion joint at the start of a simply supported span: a dark seal recessed in the gap,
    // so the joint reads as a dark line (and the sky does not show through it)
    // (not where a merge's wide box starts behind two single girders: there it would show between them)
    const mergeStart = p.spec.type === 'split' && p.spec.dir === 'merge' && Math.abs(g.a - p.s0) < 1e-6
    if (g.capA && g.from > g.a + 1e-6 && !mergeStart && !g.noSeal && lodOf(ctx) < 2) {
      const bp = g.params(g.a)
      const seal = { ...bp, e: bp.e - 0.05, b: bp.b - 0.05, w: bp.w - 0.05, D: bp.D - 0.08, top: bp.top - 0.05, yT: bp.yT - 0.015 }
      sweep(ctx, pathMapper(path), () => boxProfile(seal, lodOf(ctx)), [g.a - (g.from - g.a) - 0.002, g.from + 0.002], { style: V.pad, caps: [true, true] })
    }
  })
}
