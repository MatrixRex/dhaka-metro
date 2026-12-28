// Overhead line: galvanised masts (a pole with a curved boom reaching over the tracks, or a
// rounded portal over both), insulated hangers for the messenger, registration (steady) arms
// pulling the contact wire to its stagger, and the wires themselves, run continuously over all
// pieces between stations (or line ends), with droppers and a sagging messenger.
// Each piece of steelwork carries the detail of the photos (fittings.ts): bolted flanges at the
// bends, base plates, pipe clamps with lugs and clevises, ribbed insulators, dark bent-tube
// registration frames with steady arms, conduits, junction boxes, bands and number plates.
import * as T from 'three'
import type { Ctx } from '../stationgen/geom'
import { v3 } from '../stationgen/geom'
import { DIM, V } from './kit'
import { deckMasts, mastReach } from './layout'
import type { LaidTrack, TrackLayout } from '../metro/tracks'
import type { Placed } from './layout'
import { pointAt, type Path } from './path'
import { arc, atFrame } from './sweep'
import { trackU } from './track'
import { crossoverLayout } from './crossover'
import {
  at,
  basePlate,
  conduitStrap,
  contactClamp,
  dropFoot,
  dropperClip,
  dropSaddle,
  flange,
  frameClamp,
  gland,
  hangerClamp,
  insulator,
  junctionBox,
  longInsulator,
  messengerClamp,
  numberPlate,
  place,
  termination,
  topBracket,
  fine,
} from './fittings'

const EARTH_FINE = fine(V.earth)
import type { CrossoverPiece } from './types'
import { breaksBetween, lodOf, setAnchor } from './lod'

/** Wire centre heights (stationgen roof.ts boxes: 5.25–5.274 and 5.86–5.883). */
export const CONTACT_Y = 5.262
export const MESSENGER_Y = 5.8715
const BOOM = DIM.boom
/** pole and boom tube: about 267 mm (switch-crossover-tejgaon, transition-trackside-ohe) */
const POLE_R = 0.13,
  BOOM_R = POLE_R,
  BEND = 0.65
/** gantry drop tubes (≈ 120 mm) and the cross tube at their foot (≈ 100 mm) */
const DROP_R = 0.06,
  CROSS_R = 0.05
/** ribbed insulator length */
const INS = 0.26

export interface MastPoint {
  s: number
  piece: Placed
  /** contact wire offset from each track's centre at this mast */
  stagger: [number, number]
}

/** Curvature of the path at s (1/m, + turning right). */
function curvature(path: Path, s: number) {
  const a = path.frame(s - 5),
    b = path.frame(s + 5)
  const cross = a.dx * b.dz - a.dz * b.dx
  return cross / 10
}

/** Mast list for the whole line with the stagger of each track (alternating; to the outside on curves). */
export function mastPoints(path: Path, pieces: Placed[]): MastPoint[] {
  const out: MastPoint[] = []
  let n = 0
  for (const p of pieces)
    for (const s of p.masts) {
      const k = curvature(path, s)
      const alt = n++ % 2 ? 1 : -1
      // on a curve the chord between masts cuts inside the track: register to the outside
      const st = Math.abs(k) > 1 / 2000 ? Math.sign(k) * -DIM.stagger * 1.2 : alt * DIM.stagger
      out.push({ s, piece: p, stagger: [st, st] })
    }
  return out
}

/**
 * Path through `pts` (x, y, in the plane at z) with every corner rounded to radius r; closed into
 * a loop, or open (its two ends kept as they are).
 */
function rounded(pts: [number, number][], r: number, n = 3, closed = true, z = 0) {
  const out: T.Vector3[] = []
  const k = pts.length
  if (!closed) out.push(v3(pts[0][0], pts[0][1], z))
  for (let i = closed ? 0 : 1; i < (closed ? k : k - 1); i++) {
    const [px, py] = pts[(i + k - 1) % k],
      [cx, cy] = pts[i],
      [nx, ny] = pts[(i + 1) % k]
    const la = Math.hypot(px - cx, py - cy),
      lb = Math.hypot(nx - cx, ny - cy)
    const ax = (px - cx) / la,
      ay = (py - cy) / la,
      bx = (nx - cx) / lb,
      by = (ny - cy) / lb
    const half = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by))) / 2
    const d = Math.min(r / Math.tan(half), la * 0.45, lb * 0.45)
    // quadratic Bézier between the tangent points approximates the fillet
    const s0: [number, number] = [cx + ax * d, cy + ay * d],
      s1: [number, number] = [cx + bx * d, cy + by * d]
    for (let j = 0; j <= n; j++) {
      const t = j / n
      const a = (1 - t) * (1 - t),
        b = 2 * t * (1 - t),
        c = t * t
      out.push(v3(a * s0[0] + b * cx + c * s1[0], a * s0[1] + b * cy + c * s1[1], z))
    }
  }
  if (closed) out.push(out[0].clone())
  else out.push(v3(pts[k - 1][0], pts[k - 1][1], z))
  return out
}

/** Cantilever tubes: main tube and brace radius, root insulator length. */
const CT_R = 0.038,
  CT_BRACE = 0.027,
  CT_INS = 0.45

/**
 * One registration's cantilever (switch-crossover-tejgaon): a frame of dark bent tube in the plane
 * at `z`, standing off an anchor (pole, drop tube or hanger bar; axis at x0) towards `w` (±1) over
 * the track to its loop end at xe. The top (yT) and middle (yM) tubes leave the anchor in long
 * ribbed insulators. The middle one runs on round a big rounded, slanted loop end and back as the
 * bottom tube (yB); the top one bends down into the bottom tube short of it. A brace from the anchor
 * (yD on its axis, through its own insulator) meets the middle tube dD out and carries the bottom
 * tube's root, a second brace runs parallel above it, and a V of struts stiffens the bay between.
 * Clamps at the joints, ties up to the tube overhead (underside `under`) at the x in `ties`, and
 * clamps to each drop tube (at z = 0) it passes at the x in `drops`; a tube below the drop tubes'
 * foot (the cross tube at `foot`) is tied up to the cross tube there instead.
 */
interface Cantilever {
  z: number
  x0: number
  w: number
  /** distance from the anchor's axis to its surface at height y */
  surf: (y: number) => number
  xe: number
  yT: number
  yM: number
  yB: number
  yD: number
  dD: number
  ties: number[]
  under: number
  drops: number[]
  foot?: number
}

function cantilever(ctx: Ctx, c: Cantilever) {
  const { z, x0, w, yT, yM, yB, yD, dD } = c
  const X = (d: number) => x0 + w * d
  const P = (d: number, y: number) => v3(X(d), y, z)
  const L = Math.abs(c.xe - x0)
  const along = v3(w, 0, 0)
  // a root on the anchor: lug, and a block across to it when the frame stands beside the anchor
  const root = (d: number, y: number, dir: T.Vector3) => {
    frameClamp(ctx, place(P(d - 0.01, y), dir))
    if (z) ctx.boxC(X(d / 2), y, z / 2, d, 0.06, Math.abs(z) + 0.05, V.steelDark)
  }
  // the two insulated tubes
  const ends: number[] = []
  for (const y of [yT, yM]) {
    const d = c.surf(y) + 0.015
    root(d, y, along)
    longInsulator(ctx, place(P(d, y), along), CT_INS)
    ends.push(d + CT_INS)
  }
  // lower brace through its insulator, and the bottom tube's root on it
  const k = (yM - yD) / dD
  const bdir = v3(w, k, 0).normalize()
  const b0 = c.surf(yD) + 0.015
  root(b0, yD + k * b0, bdir)
  longInsulator(ctx, place(P(b0, yD + k * b0), bdir), 0.3)
  const bi = b0 + 0.3 / Math.hypot(1, k)
  ctx.tube(P(bi, yD + k * bi), P(dD, yM), CT_BRACE, V.steelDark, 6, false)
  const dB = (yB - yD) / k
  // upper brace, parallel, up to the top tube
  const yU = yD + 0.13
  const u0 = c.surf(yU) + 0.015
  const dU = (yT - yU) / k
  root(u0, yU + k * u0, bdir)
  ctx.tube(P(u0, yU + k * u0), P(dU, yT), CT_BRACE, V.steelDark, 6, false)
  // top tube, bending down into the bottom tube short of the loop end
  ctx.pipe(
    rounded(
      [
        [X(ends[0]), yT],
        [X(L - 0.3 - 0.45 * (yT - yB)), yT],
        [X(L - 0.3), yB],
      ],
      0.1,
      3,
      false,
      z,
    ),
    CT_R,
    V.steelDark,
    6,
    false,
  )
  // middle tube round the loop end and back as the bottom tube to the lower brace
  ctx.pipe(
    rounded(
      [
        [X(ends[1]), yM],
        [X(L - Math.max(0.13, 0.45 * (yM - yB))), yM],
        [X(L), yB],
        [X(dB), yB],
      ],
      0.1,
      3,
      false,
      z,
    ),
    CT_R,
    V.steelDark,
    6,
    true,
  )
  // V of struts in the bay between the insulators and the brace's top
  const da = (ends[0] + dD) / 2 + 0.05,
    ya = yD + k * da
  const joints: [number, number][] = [
    [dD, yM],
    [dU, yT],
    [dB, yB],
    [L - 0.3, yB],
  ]
  if (ya < yM - 0.04)
    for (const s of [-0.18, 0.18]) {
      ctx.tube(P(da, ya), P(da + s, yT), 0.018, V.steelDark, 5, false)
      joints.push([da + s, yT])
    }
  for (const [d, y] of joints) frameClamp(ctx, place(P(d, y), along))
  // ties up to the tube overhead
  for (const x of c.ties) {
    ctx.tube(v3(x, yT, z), v3(x, c.under + 0.02, z), 0.016, V.steelDark, 5, false)
    ctx.boxC(x, c.under, z, 0.06, 0.05, 0.07, V.steelDark)
  }
  // clamped to the drop tubes it passes
  for (const x of c.drops) {
    const d = (x - x0) * w
    for (const y of [yT, yM, yB]) {
      if (y === yB ? d < dB || d > L : d < ends[0] || d > L - 0.3) continue
      const yc = c.foot !== undefined && y < c.foot + 0.12 ? c.foot : y
      if (yc !== y) ctx.tube(v3(x, y, z), v3(x, yc, z), 0.016, V.steelDark, 5, false)
      ctx.boxC(x, yc, z / 2, 0.06, 0.06, Math.abs(z) + 0.05, V.steelDark)
    }
  }
}

/**
 * Registration under a cantilever: a rounded rectangular loop frame of dark bent tube hung on two
 * rods from `hang` (the underside of the tube above) in the plane at z (or, `u`, a U hung under an
 * arm at height `hang`), the steady arm from a hinge
 * at its lower inner corner to the registration clamp on the contact wire at its stagger, and a
 * diagonal stay. Its lowest point stays 0.32 m above the contact wire (only the steady arm, its
 * stay and the clamp come lower over the pantograph).
 */
function steady(ctx: Ctx, t: number, stagger: number, toward: number, hang: number, z: number, contact: number, u = false) {
  const x1 = t + toward * 0.55,
    x2 = t + toward * 1.15
  const top = u ? hang : Math.min(hang - 0.12, contact + 0.6),
    bot = contact + 0.32
  const loop: [number, number][] = [
    [x1, top],
    [x2, top],
    [x2, bot],
    [x1, bot],
  ]
  // a U under an arm (its top is the arm), else a closed loop hung on two rods
  if (u) ctx.pipe(rounded([loop[1], loop[2], loop[3], loop[0]], 0.06, 2, false, z), 0.02, V.steelDark, 5, false)
  else ctx.pipe(rounded(loop, 0.07, 2, true, z), 0.02, V.steelDark, 5, false)
  for (const x of u ? [x1, x2] : [x1 + toward * 0.09, x2 - toward * 0.09]) {
    if (!u) ctx.tube(v3(x, hang + 0.01, z), v3(x, top, z), 0.016, V.steelDark, 5, false)
    ctx.boxC(x, top, z, 0.05, 0.05, 0.05, V.steelDark)
  }
  const hx = t + toward * 0.62
  const cx = t + stagger,
    cy = contact + 0.045
  ctx.boxC(hx, bot, z, 0.05, 0.045, 0.05, V.steelDark)
  ctx.tube(v3(hx, bot, z), v3(cx, cy, 0), 0.014, V.steelDark, 6, true)
  const mx = hx + (cx - hx) * 0.55,
    my = bot + (cy - bot) * 0.55
  ctx.tube(v3(t + toward * 0.78, top - 0.03, z), v3(mx, my + 0.012, z * 0.45), 0.009, V.steelDark, 5, true)
  contactClamp(ctx, at(cx, contact, 0))
}

/** Distance from a pole's axis (straight up to y0, then bent at radius rb) to its inner surface at height y. */
const bendSurf = (y0: number, rb: number, r: number) => (y: number) => {
  const s = Math.min(0.9, Math.max(0, y - y0) / rb)
  const c = Math.sqrt(1 - s * s)
  return rb * (1 - c) + r / c
}

/** Registration arm under a boom or portal beam: its height, and the brace's root on the anchor. */
const ARM_Y = 5.74,
  ARM_BRACE = 5.3

/**
 * Registration under a boom or portal beam for the track at t, standing off `toward` (±1), in the
 * lighter form of bridge-curved-roundabout and transition-trackside-ohe: the messenger on a clamp,
 * insulator and rod from the boom; a registration arm of dark tube from the pole at x `pole` (or,
 * for the track away from the pole, from a hanger bar off the boom 2.05 m out) through a long ribbed
 * insulator, out over the track and turned up at its end into a hanger (clamp and insulator) from
 * the boom; a brace from low on the pole through its own insulator; under the arm a rounded U loop
 * carrying the steady arm; and a bent bracket on top of the boom.
 */
function boomRegistration(ctx: Ctx, t: number, stagger: number, toward: number, pole: number | null) {
  const dv = hangerClamp(ctx, BOOM_R, t, BOOM, 0)
  insulator(ctx, t, BOOM - dv, 0, INS)
  ctx.tube(v3(t, BOOM - dv - INS + 0.005, 0), v3(t, MESSENGER_Y + 0.036, 0), 0.013, V.steelDark, 6, false)
  messengerClamp(ctx, at(t, MESSENGER_Y, 0))
  topBracket(ctx, BOOM_R, t - toward * 0.28, BOOM, 0, -toward)
  // the anchor
  const x0 = pole ?? t + toward * 2.05
  let surf = bendSurf(BOOM - BEND, BEND, POLE_R)
  if (pole === null) {
    const rb = 0.045
    ctx.tube(v3(x0, BOOM - BOOM_R + 0.02, 0), v3(x0, ARM_BRACE - 0.08, 0), rb, V.galv, 8, true)
    ctx.tube(v3(x0 - 0.06, BOOM, 0), v3(x0 + 0.06, BOOM, 0), BOOM_R + 0.014, V.galvDark, 12, true)
    surf = () => rb
  }
  const w = -toward
  const X = (d: number) => x0 + w * d
  const along = v3(w, 0, 0)
  // arm: root insulator, out past the track, up into its hanger from the boom
  const xe = t - toward * 0.45
  const L = Math.abs(xe - x0)
  const d0 = surf(ARM_Y) + 0.015
  frameClamp(ctx, place(v3(X(d0 - 0.01), ARM_Y, 0), along))
  longInsulator(ctx, place(v3(X(d0), ARM_Y, 0), along), CT_INS)
  const yh = BOOM - dv - INS
  hangerClamp(ctx, BOOM_R, xe, BOOM, 0)
  insulator(ctx, xe, BOOM - dv, 0, INS)
  ctx.pipe(
    rounded(
      [
        [X(d0 + CT_INS), ARM_Y],
        [X(L), ARM_Y],
        [X(L), yh + 0.005],
      ],
      0.1,
      3,
      false,
    ),
    CT_R,
    V.steelDark,
    6,
    false,
  )
  // brace from low on the anchor up to the arm
  const dD = 1.0
  const k = (ARM_Y - ARM_BRACE) / dD
  const bdir = v3(w, k, 0).normalize()
  const b0 = surf(ARM_BRACE) + 0.015
  frameClamp(ctx, place(v3(X(b0 - 0.01), ARM_BRACE + k * b0, 0), bdir))
  longInsulator(ctx, place(v3(X(b0), ARM_BRACE + k * b0, 0), bdir), 0.3)
  const bi = b0 + 0.3 / Math.hypot(1, k)
  ctx.tube(v3(X(bi), ARM_BRACE + k * bi, 0), v3(X(dD), ARM_Y, 0), CT_BRACE, V.steelDark, 6, false)
  frameClamp(ctx, place(v3(X(dD), ARM_Y, 0), along))
  steady(ctx, t, stagger, toward, ARM_Y, 0, CONTACT_Y, true)
}

/** Crossover gantry (switch-crossover-tejgaon): crossbeam height, corner bend radius, drop-tube foot, tube radius. */
export const GANTRY = { beam: 7.3, bend: 1.05, drop: 6.45, r: 0.15 }

/**
 * Everything at the foot and along the shaft of one pole at x (local frame): grout plinth, base
 * plate, earthing strap, the blue band and number plate, the cable conduit with its straps and
 * junction box (`box`), and on some masts the red conduit (`red`) running up to the bend.
 * `d` is the side the pole's arm leaves to (+1 / -1), `top` where its bend starts.
 */
function poleDress(ctx: Ctx, x: number, deck: number, d: number, r: number, top: number, plinth: number, box: boolean, red: boolean) {
  const yb = deck + 0.24
  ctx.boxC(x, deck + 0.12, 0, plinth, 0.24, plinth, V.trackPlinth, 'ny')
  // far: the plinth and the bare pole only
  if (lodOf(ctx) === 2) return
  basePlate(ctx, r, x, yb, 0)
  // earthing strap: from the base plate over the plinth's back edge and down to the deck
  const xs = x - d * 0.12,
    ze = plinth / 2 + 0.004
  ctx.beam(v3(xs, yb + 0.038, 0.2), v3(xs, yb + 0.003, ze), 0.04, 0.006, EARTH_FINE)
  ctx.beam(v3(xs, yb + 0.003, ze), v3(xs, deck + 0.01, ze), 0.04, 0.006, EARTH_FINE)
  ctx.boxC(xs, deck + 0.04, ze + 0.03, 0.06, 0.06, 0.05, fine(V.galvDark))
  // blue band and number plate facing the tracks
  ctx.tube(v3(x, deck + 1.72, 0), v3(x, deck + 1.94, 0), r + 0.004, V.band, 12, false)
  numberPlate(ctx, at(x + d * (r - 0.004), deck + 2.4, 0).multiply(new T.Matrix4().makeRotationY(d > 0 ? 0 : Math.PI)))
  // cable conduit on the back (+z) face: plinth to junction box, box to a gland under the bend
  const zc = r + 0.045
  const yj = deck + 1.3
  if (box) {
    ctx.tube(v3(x, yb, zc), v3(x, yj - 0.2, zc), 0.024, V.conduit, 6, false)
    junctionBox(ctx, at(x, yj, r - 0.005))
  }
  const y0 = box ? yj + 0.2 : yb
  ctx.tube(v3(x, y0, zc), v3(x, top - 0.42, zc), 0.024, V.conduit, 6, false)
  gland(ctx, r, at(x, top - 0.42, 0))
  for (let y = y0 + 0.45; y < top - 0.6; y += 1.35) conduitStrap(ctx, r, zc, at(x, y, 0))
  // red conduit on the front (-z) face, bending into the pole under the bend (Tejgaon)
  if (red) {
    const zr = -(r + 0.06)
    const yt = top - 0.22
    // up the pole, then a quarter bend back into it
    const pts = [v3(x, yb, zr), v3(x, yt - 0.12, zr)]
    for (let i = 1; i <= 4; i++) {
      const a = (i / 4) * (Math.PI / 2)
      pts.push(v3(x, yt - 0.12 + Math.sin(a) * 0.12, zr + (1 - Math.cos(a)) * 0.12))
    }
    pts.push(v3(x, yt, -r + 0.01))
    ctx.pipe(pts, 0.022, V.conduitRed, 6, false)
    gland(ctx, r, at(x, yt, 0).multiply(new T.Matrix4().makeRotationY(Math.PI)))
    for (let y = yb + 0.6; y < yt - 0.4; y += 1.35) conduitStrap(ctx, r, -zr, at(x, y + 0.2, 0).multiply(new T.Matrix4().makeRotationY(Math.PI)))
  }
}

/** Tall portal over both tracks with large rounded corners. */
function gantryMast(ctx: Ctx, xl: number, xr: number, deck: number, red: boolean) {
  const { beam, bend, r } = GANTRY
  poleDress(ctx, xl, deck, 1, r, beam - bend, 0.6, true, red)
  poleDress(ctx, xr, deck, -1, r, beam - bend, 0.6, false, false)
  const y0 = deck + 0.24 + 0.035
  const pts = [v3(xl, y0, 0), v3(xl, beam - bend, 0)]
  for (const [x, y] of arc(xl + bend, beam - bend, bend, Math.PI, Math.PI / 2, 8).slice(1)) pts.push(v3(x, y, 0))
  for (const [x, y] of arc(xr - bend, beam - bend, bend, Math.PI / 2, 0, 8)) pts.push(v3(x, y, 0))
  pts.push(v3(xr, y0, 0))
  ctx.pipe(pts, r, V.galv, 14)
  if (lodOf(ctx) === 2) return
  // bolted flanges at both ends of each bend
  for (const [x, dd] of [
    [xl, 1],
    [xr, -1],
  ]) {
    flange(ctx, r, at(x, beam - bend - 0.08, 0), 14)
    // just past the bend: clear of the saddle of a drop tube 0.95 m in from the running line
    flange(ctx, r, place(v3(x + dd * (bend + 0.08), beam, 0), v3(1, 0, 0)), 14)
  }
}

/** Cantilever heights on a gantry (beam 7.3, cross tubes 6.45, messenger 5.87). */
const GANTRY_FRAME = { yT: 6.92, yM: 6.68, yB: 6.2, yD: 5.75, dD: 1.5 },
  GANTRY_FRAME_X = { yT: 6.92, yM: 6.72, yB: 6.55, yD: 6.47, dD: 1.4 }

/**
 * Two drop tubes from the gantry beam and a cross tube at their foot, carrying a registration: the
 * messenger on a clamp, insulator and rod from the cross tube, the loop frame and steady arm hung
 * from it, and above it the cantilever, clamped beside the drop tubes. A running line's cantilever
 * stands off the gantry's pole at x `pole` (behind the drop tubes, z = -0.13), a crossover wire's
 * off its own outer drop tube (in front, z = 0.13) and reaches `reach` past the wire.
 */
function dropRegistration(ctx: Ctx, t: number, stagger: number, toward: number, contact: number, messenger: number, pole: number | null, reach = 1.2) {
  const { beam, drop, r, bend } = GANTRY
  const x2 = t + toward * 0.95
  for (const x of [t, x2]) {
    dropSaddle(ctx, r, DROP_R, x, beam, 0)
    ctx.tube(v3(x, beam - r - 0.02, 0), v3(x, drop + CROSS_R * 0.6, 0), DROP_R, V.galv, 10, false)
    dropFoot(ctx, CROSS_R, DROP_R, x, drop, 0)
  }
  ctx.tube(v3(t - toward * 0.16, drop, 0), v3(x2 + toward * 0.16, drop, 0), CROSS_R, V.galv, 10, true)
  topBracket(ctx, r, t + toward * 0.45, beam, 0, toward)
  const dv = hangerClamp(ctx, CROSS_R, t, drop, 0)
  insulator(ctx, t, drop - dv, 0, INS)
  ctx.tube(v3(t, drop - dv - INS + 0.005, 0), v3(t, messenger + 0.036, 0), 0.013, V.steelDark, 6, false)
  messengerClamp(ctx, at(t, messenger, 0))
  steady(ctx, t, stagger, toward, drop - CROSS_R, 0, contact)
  if (pole !== null)
    cantilever(ctx, { z: -0.13, x0: pole, w: -toward, surf: bendSurf(beam - bend, bend, r), xe: t - toward * 0.95, ...GANTRY_FRAME, ties: [t + toward * 0.5], under: beam - 0.075, drops: [t, x2], foot: drop })
  else cantilever(ctx, { z: 0.13, x0: x2, w: -toward, surf: () => DROP_R, xe: t - toward * reach, ...GANTRY_FRAME_X, ties: [], under: beam, drops: [t, x2] })
}

/** Lift of each crossover's wires over the running lines' (they cross clear of each other). */
const CROSS_LIFT = { right: 0.03, left: 0.06 }

/** Pole + bend + boom from pole x0 to the boom end x1 (local frame). */
function poleAndBoom(ctx: Ctx, x0: number, x1: number, deck: number, box: boolean, red: boolean) {
  const d = Math.sign(x1 - x0)
  poleDress(ctx, x0, deck, d, POLE_R, BOOM - BEND, 0.55, box, red)
  // the shaft, and the bend and boom as a piece of their own from the flange under the bend
  const yf = BOOM - BEND - 0.08
  ctx.pipe([v3(x0, deck + 0.24 + 0.035, 0), v3(x0, yf, 0)], POLE_R, V.galv, 12, false)
  const pts = [v3(x0, yf, 0), v3(x0, BOOM - BEND, 0)]
  for (const [x, y] of arc(x0 + d * BEND, BOOM - BEND, BEND, d > 0 ? Math.PI : 0, Math.PI / 2, 6).slice(1)) pts.push(v3(x, y, 0))
  pts.push(v3(x1, BOOM, 0))
  ctx.pipe(pts, POLE_R, V.galv, 12)
  if (lodOf(ctx) === 2) return
  flange(ctx, POLE_R, at(x0, yf, 0))
  flange(ctx, POLE_R, place(v3(x0 + d * (BEND + 0.12), BOOM, 0), v3(1, 0, 0)))
  // boom end plate
  ctx.tube(v3(x1, BOOM, 0), v3(x1 + d * 0.014, BOOM, 0), BOOM_R * 1.18, V.galvDark, 12, true)
}

function portalMast(ctx: Ctx, xl: number, xr: number, deck: number, red: boolean) {
  poleDress(ctx, xl, deck, 1, POLE_R, BOOM - BEND, 0.55, true, red)
  poleDress(ctx, xr, deck, -1, POLE_R, BOOM - BEND, 0.55, false, false)
  const y0 = deck + 0.24 + 0.035
  const pts = [v3(xl, y0, 0), v3(xl, BOOM - BEND, 0)]
  for (const [x, y] of arc(xl + BEND, BOOM - BEND, BEND, Math.PI, Math.PI / 2, 6).slice(1)) pts.push(v3(x, y, 0))
  for (const [x, y] of arc(xr - BEND, BOOM - BEND, BEND, Math.PI / 2, 0, 6)) pts.push(v3(x, y, 0))
  pts.push(v3(xr, y0, 0))
  ctx.pipe(pts, POLE_R, V.galv, 12)
  if (lodOf(ctx) === 2) return
  for (const [x, dd] of [
    [xl, 1],
    [xr, -1],
  ]) {
    flange(ctx, POLE_R, at(x, BOOM - BEND - 0.08, 0))
    flange(ctx, POLE_R, place(v3(x + dd * (BEND + 0.12), BOOM, 0), v3(1, 0, 0)))
  }
}

export function mast(ctx: Ctx, path: Path, m: MastPoint) {
  const p = m.piece
  const s = m.s
  const t0 = trackU(p, 0, s),
    t1 = trackU(p, 1, s)
  // some masts carry a red feeder conduit as well (switch-crossover-tejgaon)
  const red = Math.round(s / 1.5) % 3 === 0
  // far: plain poles, booms and gantry beams, no registrations
  const reg = lodOf(ctx) < 2
  ctx.group = 'ohe'
  const { poles, arms } = mastReach(p, s)
  atFrame(ctx, path, s, 0, 0, () => {
    const deck = DIM.deckTop
    if (p.layout) return deckMast(ctx, m, red, reg)
    const perTrack = p.deck === 'single' || p.spec.type === 'split'
    if (p.spec.type === 'crossover' && p.ohe === 'portal') {
      // gantry over both tracks, registrations on drop tubes, and one more for each crossover
      // wire where it runs clear of the running lines' wires
      gantryMast(ctx, poles[0], poles[1], deck, red)
      if (!reg) return
      dropRegistration(ctx, t0, m.stagger[0], -1, CONTACT_Y, MESSENGER_Y, t0 - DIM.mastOffset)
      dropRegistration(ctx, t1, m.stagger[1], 1, CONTACT_Y, MESSENGER_Y, t1 + DIM.mastOffset)
      const lay = crossoverLayout(p.spec, p.s1 - p.s0)
      const x = s - p.s0
      const extra: { u: number; lift: number }[] = []
      for (const r of lay.routes) {
        if (r.id === 'main0' || r.id === 'main1' || x < r.xa + 4 || x > r.xb - 4) continue
        const u = r.centre.at(x)
        if (Math.abs(u - t0) < 0.9 || Math.abs(u - t1) < 0.9 || extra.some((d) => Math.abs(d.u - u) < 0.9)) continue
        extra.push({ u, lift: CROSS_LIFT[r.id] })
      }
      for (const { u, lift } of extra) {
        // stand off towards the middle, unless another crossover registration is there: then
        // towards the running line (the two assemblies would meet in the middle)
        let toward = u > 0 ? -1 : 1
        if (extra.some((e) => e.u !== u && Math.sign(e.u - u) === toward && Math.abs(e.u - u) < 2.4)) toward = -toward
        dropRegistration(ctx, u, 0, toward, CONTACT_Y + lift, MESSENGER_Y + lift, null)
      }
    } else if (perTrack) {
      // one pole on each track's outer side, boom over its own track
      for (const [k, t] of [
        [0, t0],
        [1, t1],
      ] as const) {
        const o = k ? 1 : -1
        poleAndBoom(ctx, arms[k][0], arms[k][1], deck, k === 0, red && k === 1)
        if (reg) boomRegistration(ctx, t, m.stagger[k], o, t + o * DIM.mastOffset)
      }
    } else if (p.ohe === 'portal') {
      portalMast(ctx, poles[0], poles[1], deck, red)
      if (!reg) return
      boomRegistration(ctx, t0, m.stagger[0], -1, t0 - DIM.mastOffset)
      boomRegistration(ctx, t1, m.stagger[1], 1, t1 + DIM.mastOffset)
    } else {
      const side = p.oheSide
      const near = side > 0 ? t1 : t0,
        far = side > 0 ? t0 : t1
      poleAndBoom(ctx, arms[0][0], arms[0][1], deck, true, red)
      if (!reg) return
      // cantilevers standing off the pole side of each track: the near one from the pole, the far
      // one from a hanger bar off the boom
      boomRegistration(ctx, near, m.stagger[side > 0 ? 1 : 0], side, near + side * DIM.mastOffset)
      boomRegistration(ctx, far, m.stagger[side > 0 ? 0 : 1], side, null)
    }
  })
}

/** The masts of a deck piece: each girder's own, a registration for every track on it. */
function deckMast(ctx: Ctx, m: MastPoint, red: boolean, reg: boolean) {
  const p = m.piece,
    deck = DIM.deckTop
  for (const r of deckMasts(p, m.s)) {
    const stagger = (id: unknown) => m.stagger[id === 1 ? 1 : 0]
    if (r.kind !== 'pole' && gantried(p)) {
      gantryMast(ctx, r.poles[0], r.poles[1], deck, red)
      if (!reg) continue
      let last = -Infinity
      const held = r.tracks.flatMap((t, i) => {
        if (t.u - last < 0.9) return []
        last = t.u
        const end = i === 0 ? 0 : i === r.tracks.length - 1 ? 1 : -1
        dropRegistration(ctx, t.u, stagger(t.id), end === 0 ? -1 : end === 1 ? 1 : t.u < 0 ? -1 : 1, CONTACT_Y, MESSENGER_Y, end < 0 ? null : r.poles[end])
        return [t.u]
      })
      linkRegistrations(ctx, m, r.poles, held)
    } else if (r.kind === 'pole') {
      const [x0, x1] = r.arms[0],
        o = x0 > x1 ? 1 : -1
      poleAndBoom(ctx, x0, x1, deck, o < 0, red && o > 0)
      if (reg) boomRegistration(ctx, r.tracks[0].u, stagger(r.tracks[0].id), o, x0)
    } else if (r.kind === 'pair' && p.ohe !== 'portal') {
      const side = p.oheSide
      const near = r.tracks[side > 0 ? 1 : 0],
        far = r.tracks[side > 0 ? 0 : 1]
      poleAndBoom(ctx, r.arms[0][0], r.arms[0][1], deck, true, red)
      if (!reg) continue
      boomRegistration(ctx, near.u, stagger(near.id), side, near.u + side * DIM.mastOffset)
      boomRegistration(ctx, far.u, stagger(far.id), side, null)
    } else {
      portalMast(ctx, r.poles[0], r.poles[1], deck, red)
      if (!reg) continue
      let last = -Infinity
      r.tracks.forEach((t, i) => {
        // two tracks through a turnout share one
        if (t.u - last < 0.9) return
        last = t.u
        const end = i === 0 ? 0 : i === r.tracks.length - 1 ? 1 : -1
        boomRegistration(ctx, t.u, stagger(t.id), end === 0 ? -1 : end === 1 ? 1 : t.u < 0 ? -1 : 1, end < 0 ? null : r.poles[end])
      })
    }
  }
}

const gantried = (p: Placed) => p.spec.type === 'deck' && !!p.spec.gantry
/** Lift of the wires of the `n`th extra track or link, so that they cross clear of each other. */
const liftOf = (n: number) => (n % 2 ? 0.06 : 0.03)

/** The contact wire of an extra track or a link at s: raised as it runs into a turnout's toe. */
function wireHeight(t: LaidTrack, lift: number, s: number) {
  const toeA = !!t.link || t.start === 'join',
    toeB = !!t.link || t.end === 'join'
  return CONTACT_Y + lift + 0.22 * Math.max(0, toeA ? 1 - (s - t.s0) / 12 : 0, toeB ? 1 - (t.s1 - s) / 12 : 0)
}

/** On a gantry: one more registration for each link wire that runs clear of the `held` tracks'. */
function linkRegistrations(ctx: Ctx, m: MastPoint, poles: readonly number[], held: readonly number[]) {
  const extra: { u: number; y: number }[] = []
  m.piece.layout!.tracks.filter((t) => t.link).forEach((t, n) => {
    if (m.s <= t.s0 + 4 || m.s >= t.s1 - 4) return
    const u = t.u(m.s)
    if (u < poles[0] || u > poles[1] || held.some((v) => Math.abs(v - u) < 0.9) || extra.some((d) => Math.abs(d.u - u) < 0.9)) return
    extra.push({ u, y: wireHeight(t, liftOf(n), m.s) })
  })
  for (const { u, y } of extra) {
    // stand off towards the middle, unless another link's registration is there
    let toward = u > 0 ? -1 : 1
    if (extra.some((e) => e.u !== u && Math.sign(e.u - u) === toward && Math.abs(e.u - u) < 2.4)) toward = -toward
    dropRegistration(ctx, u, m.stagger[0], toward, y, y - CONTACT_Y + MESSENGER_Y, null)
  }
}

/**
 * Wires over the extra tracks and crossovers: registered on the masts along them, raised out of
 * running towards a turnout's toe and anchored on the mast beyond it; anchored where a track ends.
 */
export function trackWires(ctx: Ctx, path: Path, layout: TrackLayout, masts: MastPoint[]) {
  ctx.group = 'ohe'
  let n = 0
  for (const t of layout.tracks) {
    if (typeof t.id === 'number') continue
    const lift = liftOf(n++)
    const toeA = !!t.link || t.start === 'join',
      toeB = !!t.link || t.end === 'join'
    const height = (s: number) => wireHeight(t, lift, s)
    const P = (s: number, u: number, y: number) => {
      const q = pointAt(path, s, u, y)
      return new T.Vector3(q.x, q.y, q.z)
    }
    type W = { c: T.Vector3; m: T.Vector3; s: number }
    const wire = (s: number, stagger: number): W => ({ c: P(s, t.u(s) + stagger, height(s)), m: P(s, t.u(s), height(s) - CONTACT_Y + MESSENGER_Y), s })
    const anchor = (m: MastPoint, u: number): W => {
      const top = gantried(m.piece) || (m.piece.ohe === 'portal' && m.piece.spec.type === 'crossover') ? GANTRY.beam - 0.3 : BOOM - 0.3
      return { c: P(m.s, u, top), m: P(m.s, u, top + 0.06), s: m.s }
    }
    const inside = masts.filter((m) => m.s > t.s0 + 4 && m.s < t.s1 - 4).sort((a, b) => a.s - b.s)
    const before = toeA ? masts.filter((m) => m.s < t.s0 - 3 && m.s > t.s0 - 40).sort((a, b) => b.s - a.s)[0] : undefined
    const after = toeB ? masts.filter((m) => m.s > t.s1 + 3 && m.s < t.s1 + 40).sort((a, b) => a.s - b.s)[0] : undefined
    // the station's face is clear of the roof by the end of the wire
    const a = t.s0 + (t.start === 'station' ? 3 : 0.3),
      b = t.s1 - (t.end === 'station' ? 3 : 0.3)
    const pts = [...(before ? [anchor(before, t.u(t.s0))] : []), wire(toeA ? t.s0 : a, 0), ...inside.map((m) => wire(m.s, m.stagger[0])), wire(toeB ? t.s1 : b, 0), ...(after ? [anchor(after, t.u(t.s1))] : [])]
    for (let i = 0; i < pts.length - 1; i++) span(ctx, pts[i].c, pts[i + 1].c, pts[i].m, pts[i + 1].m, pts[i].s, pts[i + 1].s, i === 0, i === pts.length - 2)
  }
}

/**
 * Wires for each run of pieces between stations / line ends: contact wire (straight between
 * registrations), messenger sagging between supports, droppers about every 5 m.
 * `ends` gives the start and end chainage of each run and whether it meets a station there.
 */
export function wires(ctx: Ctx, path: Path, pieces: Placed[], masts: MastPoint[]) {
  ctx.group = 'ohe'
  for (const wire of wireSpans(path, pieces, masts)) {
    const { c0, c1, m0, m1, from, to, first, last } = wire
    span(ctx, c0, c1, m0, m1, from, to, first, last)
  }
}

/** Shared by the rendered catenary and the two moving collectors. */
export function* wireSpans(path: Path, pieces: Placed[], masts: MastPoint[]) {
  // contiguous runs of line pieces
  const runs: Placed[][] = []
  for (const p of pieces) {
    if (p.spec.type === 'station') {
      runs.push([])
      continue
    }
    if (!runs.length) runs.push([])
    runs[runs.length - 1].push(p)
  }
  for (const run of runs) {
    if (!run.length) continue
    const first = run[0],
      last = run[run.length - 1]
    const a = first.prevStation ? first.s0 + 3 : first.s0 + 0.3
    const b = last.nextStation ? last.s1 - 3 : last.s1 - 0.3
    const ms = masts.filter((m) => m.s > a && m.s < b && run.includes(m.piece)).sort((x, y) => x.s - y.s)
    const pieceAt = (s: number) => run.find((p) => s >= p.s0 - 1e-6 && s <= p.s1 + 1e-6) ?? run[0]
    for (const k of [0, 1] as const) {
      const pts = [
        { s: a, st: 0 },
        ...ms.map((m) => ({ s: m.s, st: m.stagger[k] })),
        { s: b, st: 0 },
      ]
      const P = (s: number, du: number, y: number) => {
        const q = pointAt(path, s, trackU(pieceAt(s), k, s) + du, y)
        return new T.Vector3(q.x, q.y, q.z)
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const c0 = P(pts[i].s, pts[i].st, CONTACT_Y),
          c1 = P(pts[i + 1].s, pts[i + 1].st, CONTACT_Y)
        const m0 = P(pts[i].s, 0, MESSENGER_Y),
          m1 = P(pts[i + 1].s, 0, MESSENGER_Y)
        yield { k, c0, c1, m0, m1, from: pts[i].s, to: pts[i + 1].s, first: i === 0, last: i === pts.length - 2 }
      }
    }
  }
}

/**
 * One span of catenary from chainage sA to sB: contact wire, messenger sagging between supports,
 * droppers about every 5 m with a clip at each end; a termination fitting on both wires at an
 * anchored end (`endA`, `endB`). Both wires are cut at the chunk bounds (lod.ts), each piece
 * anchored to its own chainage, so a chunk holds exactly its own length of wire.
 */
function span(ctx: Ctx, c0: T.Vector3, c1: T.Vector3, m0: T.Vector3, m1: T.Vector3, sA: number, sB: number, endA = false, endB = false) {
  const len = sB - sA
  const cuts = breaksBetween(ctx, sA, sB).map((b) => (b - sA) / len)
  const C = (t: number) => c0.clone().lerp(c1, t)
  const ct = [0, ...cuts, 1]
  for (let i = 0; i < ct.length - 1; i++) {
    setAnchor(ctx, sA + (len * (ct[i] + ct[i + 1])) / 2)
    ctx.tube(C(ct[i]), C(ct[i + 1]), 0.012, V.wireCu, 4, false)
  }
  const n = Math.max(2, Math.round(len / 5))
  // sag only between two supports (a run end is an anchor at the station or line end)
  const sag = 0.32 * Math.min(1, (len / 30) ** 2)
  const M = (t: number) => {
    const m = m0.clone().lerp(m1, t)
    m.y -= sag * 4 * t * (1 - t)
    return m
  }
  const dir = c1.clone().sub(c0).normalize()
  const up = new T.Vector3(0, 1, 0)
  const ts = [...Array.from({ length: n + 1 }, (_, j) => j / n), ...cuts].sort((a, b) => a - b)
  for (let i = 0; i < ts.length - 1; i++) {
    setAnchor(ctx, sA + (len * (ts[i] + ts[i + 1])) / 2)
    ctx.tube(M(ts[i]), M(ts[i + 1]), 0.011, V.wire, 4, false)
  }
  for (let j = 1; j < n; j++) {
    const t = j / n
    setAnchor(ctx, sA + len * t)
    const c = C(t),
      m = M(t)
    ctx.tube(c.clone().setY(c.y + 0.01), m.clone().setY(m.y - 0.01), 0.005, V.wire, 3, false)
    dropperClip(ctx, place(c.clone().setY(c.y + 0.016), up, dir))
    dropperClip(ctx, place(m.clone().setY(m.y - 0.006), up, dir))
  }
  const mdir = m1.clone().sub(m0).normalize()
  if (endA) {
    setAnchor(ctx, sA + 1e-3)
    termination(ctx, place(c0, up, dir.clone().negate()))
    termination(ctx, place(m0, up, mdir.clone().negate()))
  }
  if (endB) {
    setAnchor(ctx, sB - 1e-3)
    termination(ctx, place(c1, up, dir))
    termination(ctx, place(m1, up, mdir))
  }
}

/**
 * Extra contact and messenger wires over each crossover's diverging route: registered on the
 * gantries along it, raised out of running towards the toes, and anchored on the masts beyond.
 */
export function crossoverWires(ctx: Ctx, path: Path, pieces: Placed[], masts: MastPoint[]) {
  ctx.group = 'ohe'
  for (const p of pieces) {
    if (p.spec.type !== 'crossover') continue
    const lay = crossoverLayout(p.spec as CrossoverPiece, p.s1 - p.s0)
    for (const r of lay.routes) {
      if (r.id === 'main0' || r.id === 'main1') continue
      const lift = CROSS_LIFT[r.id]
      const uFrom = r.from ? DIM.track : -DIM.track
      const height = (x: number) => CONTACT_Y + lift + 0.22 * Math.max(0, 1 - (x - r.xa) / 12, 1 - (r.xb - x) / 12)
      const P = (x: number, u: number, y: number) => {
        const q = pointAt(path, p.s0 + x, u, y)
        return new T.Vector3(q.x, q.y, q.z)
      }
      type W = { c: T.Vector3; m: T.Vector3; s: number }
      const pts: W[] = []
      const anchor = (m: MastPoint | undefined, x: number, u: number): W => {
        const top = m ? (m.piece.spec.type === 'crossover' && m.piece.ohe === 'portal' ? GANTRY.beam - 0.3 : BOOM - 0.3) : CONTACT_Y + 0.7
        const xs = m ? m.s - p.s0 : x
        return { c: P(xs, u, top), m: P(xs, u, top + 0.06), s: p.s0 + xs }
      }
      const before = masts.filter((m) => m.s < p.s0 + r.xa - 3 && m.s > p.s0 + r.xa - 40).sort((a, b) => b.s - a.s)[0]
      const after = masts.filter((m) => m.s > p.s0 + r.xb + 3 && m.s < p.s0 + r.xb + 40).sort((a, b) => a.s - b.s)[0]
      pts.push(anchor(before, r.xa - 10, uFrom))
      const inside = masts.filter((m) => m.piece === p && m.s - p.s0 > r.xa && m.s - p.s0 < r.xb).map((m) => m.s - p.s0)
      for (const x of [r.xa, ...inside, r.xb]) pts.push({ c: P(x, r.centre.at(x), height(x)), m: P(x, r.centre.at(x), height(x) - CONTACT_Y + MESSENGER_Y), s: p.s0 + x })
      pts.push(anchor(after, r.xb + 10, -uFrom))
      for (let i = 0; i < pts.length - 1; i++) span(ctx, pts[i].c, pts[i + 1].c, pts[i].m, pts[i + 1].m, pts[i].s, pts[i + 1].s, i === 0, i === pts.length - 2)
    }
  }
}
