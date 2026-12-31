// Trackway on the deck: each rail on its own concrete plinth strip (transition-trackside-ohe),
// flat-bottom rails with the station kit's rail section, baseplates every 0.75 m, and a covered
// cable trough on the outer side of each track (the walkway beside the parapet).
import type { Ctx } from '../stationgen/geom'
import { DIM, V } from './kit'
import type { Placed } from './layout'
import type { Path } from './path'
import { RAIL_HEAD_RUN, RAIL_HEAD_RUN_FAR, RAIL_HEAD_RUN_MID, railProfile, rectProfile } from './sections'
import { atFrame, pathMapper, stationsBetween, sweep, tint, type Mapper } from './sweep'
import { lodOf, setAnchor } from './lod'

/** Rail sweep options at a level: the head's running surface in its own style (far: an open bar, no caps). */
export function railSweep(lod: number, caps: [boolean, boolean]) {
  const head = [RAIL_HEAD_RUN, RAIL_HEAD_RUN_MID, RAIL_HEAD_RUN_FAR][lod]
  return { style: V.railSteel, caps, open: lod === 2, runStyle: (run: number) => (run === head ? V.railHead : undefined) }
}

export const GAUGE_HALF = 0.7175
const PLINTH_FAR = tint(V.trackPlinth, 0.86)

/** Offset of track k (0: -T, 1: +T) at s. */
export function trackU(p: Placed, k: number, s: number) {
  return (k ? 1 : -1) * p.T(s)
}

/** One rail on its plinth strip, u = r(s) across the mapper's centre line. */
export function plinthRail(ctx: Ctx, map: Mapper, r: (s: number) => number, st: number[], caps: [boolean, boolean]) {
  const lod = lodOf(ctx)
  // far: no baseplates, so the plinth top takes on their share of dark
  sweep(ctx, map, (s) => rectProfile(r(s) - 0.25, r(s) + 0.25, DIM.deckTop, -0.18), st, { style: V.trackPlinth, caps, runStyle: (run) => (lod === 2 && run === 2 ? PLINTH_FAR : undefined) })
  sweep(ctx, map, (s) => railProfile(r(s), lod), st, railSweep(lod, caps))
}

/** Baseplates under the rail feet from a to b of the track centred at u(s) (mid: their tops only; far: none). */
export function baseplates(ctx: Ctx, path: Path, a: number, b: number, u: (s: number) => number) {
  const lod = lodOf(ctx)
  if (lod === 2) return
  const h = 0.5
  for (let s = Math.ceil((a + 0.3) / 0.75) * 0.75; s < b - 0.2; s += 0.75) {
    const du = (u(s + h) - u(s - h)) / (2 * h)
    setAnchor(ctx, s)
    atFrame(
      ctx,
      path,
      s,
      u(s),
      0,
      () => {
        for (const side of [-1, 1]) {
          const r = side * GAUGE_HALF
          // top just under the rail foot's top face (no coplanar faces)
          ctx.box(r - 0.17, r + 0.17, -0.18, -0.156, -0.1, 0.1, V.baseplate, lod ? 'ny px nx pz nz' : 'ny')
        }
      },
      -Math.atan(du),
    )
  }
}

export function trackway(ctx: Ctx, path: Path, p: Placed, lineStart: boolean, lineEnd: boolean) {
  if (p.deck === 'none') return
  ctx.group = 'track'
  const a = p.trackFrom,
    b = p.trackTo
  const curved = p.spec.type === 'split'
  const st = stationsBetween(a, b, curved ? 1.5 : 3)
  const caps: [boolean, boolean] = [lineStart, lineEnd]
  for (const k of [0, 1]) {
    const map = pathMapper(path, (s) => ({ u: trackU(p, k, s), y: 0 }))
    const out = k ? 1 : -1
    for (const side of [-1, 1]) plinthRail(ctx, map, () => side * GAUGE_HALF, st, caps)
    // cable trough with lids, outer side of the track
    sweep(ctx, map, () => rectProfile(out > 0 ? 1.45 : -2.05, out > 0 ? 2.05 : -1.45, DIM.deckTop, -0.22), st, {
      style: (i) => (i % 2 ? V.troughLid : V.walkway),
      caps,
    })
    baseplates(ctx, path, a, b, (s) => trackU(p, k, s))
  }
}
