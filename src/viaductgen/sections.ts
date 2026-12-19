// Girder cross-sections. One parametric family for every deck so that any two pieces that meet
// with the same parameters share exactly the same outline (no gap, no step at the join), and a
// piece whose parameters change along its length (depth, width) blends continuously.
//
//            parapet                                              parapet
//            ┌──┐  deck top ───────────────────────────────────  ┌──┐
//   edge face│  └──────────────────────────────────────────────────┘  │
//            └─┐ wing soffit                                  ┌─┘
//              ╲__ fillet                                __╱
//                 ╲ web                                ╱
//                  ╲____________ bottom ______________╱
import type { P2, Profile } from './sweep'
import { arc } from './sweep'
import { DIM } from './kit'

export interface BoxParams {
  /** centre of the section across the line */
  c: number
  /** outer face of the edge beam/parapet, from the centre */
  e: number
  /** bottom slab half width */
  b: number
  /** half width where the web meets the wing fillet */
  w: number
  /** depth below the deck top */
  D: number
  /** deck top */
  yT: number
  /** parapet thickness and top (above rail level) */
  pT: number
  top: number
  /** wing thickness at the tip */
  tip: number
}

export function commonBox(D = DIM.commonDepth, c = 0): BoxParams {
  return { c, e: DIM.parapetOuter, b: DIM.bottomHalf, w: DIM.webTop, D, yT: DIM.deckTop, pT: DIM.parapetOuter - DIM.parapetInner, top: DIM.parapetTop, tip: 0.42 }
}

/** The double-track deck widened so that its tracks sit at ±T (split / merge). */
export function wideBox(T: number): BoxParams {
  const d = T - DIM.track
  return { ...commonBox(), e: DIM.parapetOuter + d, b: DIM.bottomHalf + d, w: DIM.webTop + d }
}

/** One track's girder (split section, portal frames). */
export function singleBox(c: number, D: number = DIM.single.depth): BoxParams {
  const s = DIM.single
  return { c, e: s.edge, b: s.bottomHalf, w: s.webTop, D, yT: DIM.deckTop, pT: s.parapet, top: DIM.parapetTop, tip: 0.35 }
}

/** Quadratic Bezier a → (via) → b, n segments, as points (a included, b included). */
function bez(a: P2, via: P2, b: P2, n: number): P2[] {
  const out: P2[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n,
      k = 1 - t
    out.push([k * k * a[0] + 2 * k * t * via[0] + t * t * b[0], k * k * a[1] + 2 * k * t * via[1] + t * t * b[1]])
  }
  return out
}

/** Runs of the right half (u ≥ 0 about the centre), from the bottom centre round to the deck top centre. */
function halfRuns(p: BoxParams, detail: number): Profile {
  const yB = p.yT - p.D
  // wing root: underside of the wing where the fillet meets the web
  const yW = p.yT - 0.85
  const tipY = p.yT - p.tip
  // web direction from the bottom corner to the wing root
  const wx = p.w - p.b,
    wy = yW - yB
  const wl = Math.hypot(wx, wy)
  const ux = wx / wl,
    uy = wy / wl
  const cr = 0.35 // bottom corner rounding
  const bottomCorner = bez([p.b - cr, yB], [p.b, yB], [p.b + ux * cr, yB + uy * cr], [3, 2, 1][detail])
  const webTop: P2 = [p.w - ux * 0.55, yW - uy * 0.55]
  // fillet into the wing soffit, which rises gently to the tip
  const wingIn: P2 = [p.w + 0.55, yW + 0.12]
  const fillet = bez(webTop, [p.w, yW], wingIn, [4, 3, 2][detail])
  const wing: P2[] = [...fillet, [p.e, tipY]]
  return [
    [
      [0, yB],
      [p.b - cr, yB],
    ],
    bottomCorner,
    [[p.b + ux * cr, yB + uy * cr], webTop],
    wing,
    [
      [p.e, tipY],
      [p.e, p.top - 0.06],
    ],
    // small chamfer on the parapet's outer top edge
    [
      [p.e, p.top - 0.06],
      [p.e - 0.06, p.top],
    ],
    [
      [p.e - 0.06, p.top],
      [p.e - p.pT, p.top],
    ],
    [
      [p.e - p.pT, p.top],
      [p.e - p.pT, p.yT],
    ],
    [
      [p.e - p.pT, p.yT],
      [0, p.yT],
    ],
  ]
}

/** Index of the deck-top run in boxProfile (for a separate deck finish style). */
export const DECK_RUNS = [8, 9]
/** Runs of the parapets (outer edge face, chamfer, top, inner face) in boxProfile. */
export const PARAPET_RUNS = [4, 5, 6, 7, 10, 11, 12, 13]

/** Closed outline of a box girder, counter-clockwise (u right, y up); fewer points on the curves at mid and far detail. */
export function boxProfile(p: BoxParams, detail = 0): Profile {
  const right = halfRuns(p, detail)
  const left = right
    .map((run) => run.map(([u, y]) => [-u, y] as P2).reverse())
    .reverse()
  const shift = (r: P2[]) => r.map(([u, y]) => [u + p.c, y] as P2)
  return [...right, ...left].map(shift)
}

/** Run of the rail head's running surface in railProfile (mid detail: RAIL_HEAD_RUN_MID). */
export const RAIL_HEAD_RUN = 6
export const RAIL_HEAD_RUN_MID = 4
export const RAIL_HEAD_RUN_FAR = 1

/**
 * Rail outline (flat-bottom rail, same as stationgen trackway): foot, web, head. Rail top y = 0.
 * Mid detail: head and web only (the 2 cm foot is under a pixel from 60 m); far detail: a flat bar
 * as tall as the rail, its sides and its running surface only (an open profile: sweep it with
 * `open`; the head is run 1). The rusty sides are what reads of a rail from far off at an angle.
 */
export function railProfile(r: number, detail = 0): Profile {
  if (detail === 2)
    return [
      [
        [r + 0.036, -0.17],
        [r + 0.036, 0],
      ],
      [
        [r + 0.036, 0],
        [r - 0.036, 0],
      ],
      [
        [r - 0.036, 0],
        [r - 0.036, -0.17],
      ],
    ]
  const pts: P2[] = detail === 1 ? [
    [r - 0.012, -0.17],
    [r + 0.012, -0.17],
    [r + 0.012, -0.05],
    [r + 0.036, -0.05],
    [r + 0.036, 0],
    [r - 0.036, 0],
    [r - 0.036, -0.05],
    [r - 0.012, -0.05],
  ] : [
    [r - 0.075, -0.17],
    [r + 0.075, -0.17],
    [r + 0.075, -0.15],
    [r + 0.012, -0.15],
    [r + 0.012, -0.05],
    [r + 0.036, -0.05],
    [r + 0.036, 0],
    [r - 0.036, 0],
    [r - 0.036, -0.05],
    [r - 0.012, -0.05],
    [r - 0.012, -0.15],
    [r - 0.075, -0.15],
  ]
  return pts.map((p, i) => [p, pts[(i + 1) % pts.length]])
}

/** Axis-aligned rectangle outline as four sharp runs. */
export function rectProfile(u0: number, u1: number, y0: number, y1: number): Profile {
  const a: P2 = [u0, y0],
    b: P2 = [u1, y0],
    c: P2 = [u1, y1],
    d: P2 = [u0, y1]
  return [
    [a, b],
    [b, c],
    [c, d],
    [d, a],
  ]
}

/** A portal frame's outline: legs at `legs` (u centres), leg half width a, beam between yBot and yTop, haunch radius R (n segments). */
export function portalOutline(legs: number[], a: number, y0: number, yBot: number, yTop: number, R: number, n = 6): Profile {
  const L = Math.min(...legs),
    Rr = Math.max(...legs)
  const ch = 0.25
  const runs: Profile = []
  const line = (p: P2, q: P2) => runs.push([p, q])
  // outer contour, clockwise from the bottom of the left leg's outer face
  line([L - a, y0], [L - a, yTop - ch])
  line([L - a, yTop - ch], [L - a + ch, yTop])
  line([L - a + ch, yTop], [Rr + a - ch, yTop])
  line([Rr + a - ch, yTop], [Rr + a, yTop - ch])
  line([Rr + a, yTop - ch], [Rr + a, y0])
  // inner contour back from right to left: each bay between two legs
  const sorted = [...legs].sort((p, q) => q - p)
  for (let i = 0; i < sorted.length; i++) {
    const x = sorted[i]
    line(i === 0 ? [Rr + a, y0] : [x + a, y0], [x - a, y0]) // leg bottom
    if (i === sorted.length - 1) break
    const nx = sorted[i + 1]
    // up the inner face of this leg, haunch, soffit, haunch, down the next leg
    line([x - a, y0], [x - a, yBot - R])
    runs.push(arc(x - a - R, yBot - R, R, 0, Math.PI / 2, n))
    line([x - a - R, yBot], [nx + a + R, yBot])
    runs.push(arc(nx + a + R, yBot - R, R, Math.PI / 2, Math.PI, n))
    line([nx + a, yBot - R], [nx + a, y0])
  }
  // close: the left leg's bottom ends at its outer face, where we started
  return runs
}
