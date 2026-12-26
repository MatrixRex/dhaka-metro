// Supports, drawn from the plans made in road.ts: single piers (street: fluted shaft flaring into
// the head; plain: straight shaft and a tapered cap; either may stand off-centre with the head
// reaching over to the bearings), heavy piers of the bridge-like unit (grooved, with a drain pipe),
// portal frames (2 or more fluted legs, rounded haunches, a crossbeam as deep as the span needs),
// bearing pedestals and pads. No street dressing: the road system owns the ground.
import * as T from 'three'
import type { Ctx, Style } from '../stationgen/geom'
import { v3 } from '../stationgen/geom'
import { DIM, V } from './kit'
import { PIER_TABLE } from './layout'
import type { Path } from './path'
import { PIER, planSupport, type HeavyPlan, type PierPlan, type PortalPlan, type SupportPlan } from './road'
import { portalOutline } from './sections'
import { atFrame, roundedRect, sweep, tint, upMapper, zMapper, type P2, type Profile } from './sweep'
import type { RoadSection, Support, SupportChoice } from './types'
import { lodOf } from './lod'

/** Top of the support: under its lowest bearing by the pedestal height, or just into a girder sitting on it. */
export function supportTop(sup: Support) {
  return Math.min(...sup.bearings.map((b) => b.y)) + (sup.flush ? 0.02 : -DIM.bearing)
}

/** Pedestals and pads from the support top up to each girder soffit (local frame at sup.s). */
function bearings(ctx: Ctx, sup: Support, top: number) {
  for (const b of sup.bearings) {
    const z = -(b.s - sup.s)
    const h = b.y - 0.06 - top
    // tall ones (a girder sitting higher than its neighbours) are broad plinth blocks
    const w = h > 0.8 ? 1.5 : b.w,
      d = h > 0.8 ? 1.0 : 0.8
    ctx.boxC(b.u, top + h / 2, z, w, h, d, V.plinth, 'ny')
    ctx.boxC(b.u, b.y - 0.035, z, b.w * 0.8, 0.05, d * 0.8, V.pad, 'ny')
  }
}

// Flutes are grooves cut into the concrete. roundedRect's flat faces are runs 1 (+x), 3 (+z),
// 5 (-x) and 7 (-z).
interface Notch {
  run: number
  /** groove centres: x on the z faces, z on the x faces */
  at: number[]
  w: number
  depth: number
}

/** Positions that fit on a face from lo to hi without the grooves touching. */
function fit(at: number[], w: number, lo: number, hi: number) {
  let last = -Infinity
  return at.filter((x) => {
    const ok = x - w / 2 > lo + 0.01 && x + w / 2 < hi - 0.01 && x - w / 2 > last + 0.02
    if (ok) last = x + w / 2
    return ok
  })
}

/**
 * A shaft section with grooves in its flat faces, from height y0 to y1: the notched sweep and the
 * two flat ends of every groove. The texture runs on as on the plain shaft above and below.
 */
function groovedShaft(ctx: Ctx, base: Profile, notches: Notch[], y0: number, y1: number, style: Style) {
  const prof: Profile = []
  const us: number[][] = []
  const inner = new Set<number>()
  const ends: P2[][] = []
  let len = 0
  base.forEach((run, r) => {
    const a = run[0],
      b = run[run.length - 1]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = notches.find((q) => q.run === r)
    if (!n) {
      let l = len
      prof.push(run)
      us.push(run.map((p, j) => (l += j ? Math.hypot(p[0] - run[j - 1][0], p[1] - run[j - 1][1]) : 0)))
      len = l
      return
    }
    const dx = (b[0] - a[0]) / L,
      dy = (b[1] - a[1]) / L
    const k = Math.abs(dx) > Math.abs(dy) ? 0 : 1
    const sign = k ? dy : dx
    const lo = Math.min(a[k], b[k]),
      hi = Math.max(a[k], b[k])
    // distances along the run of the groove centres, in travel order
    const ts = fit([...n.at].sort((p, q) => p - q), n.w, lo, hi)
      .map((x) => (x - a[k]) * sign)
      .sort((p, q) => p - q)
    // the outline runs counter-clockwise, so into the concrete is to the left
    const pt = (t: number, d: number): P2 => [a[0] + dx * t - dy * d, a[1] + dy * t + dx * d]
    let from = 0
    const push = (t0: number, d0: number, t1: number, d1: number, u0: number, u1: number) => {
      prof.push([pt(t0, d0), pt(t1, d1)])
      us.push([len + u0, len + u1])
    }
    for (const t of ts) {
      const p = t - n.w / 2,
        q = t + n.w / 2
      push(from, 0, p, 0, from, p)
      inner.add(prof.length).add(prof.length + 1).add(prof.length + 2)
      push(p, 0, p, n.depth, p - n.depth, p)
      push(p, n.depth, q, n.depth, p, q)
      push(q, n.depth, q, 0, q, q + n.depth)
      ends.push([pt(p, 0), pt(q, 0), pt(q, n.depth), pt(p, n.depth)])
      from = q
    }
    push(from, 0, L, 0, from, L)
    len += L
  })
  const dark = tint(style, 0.82)
  sweep(ctx, upMapper(ctx), () => prof, [y0, y1], { style, u: us, caps: [false, false], runStyle: (r) => (inner.has(r) ? dark : undefined) })
  for (const q of ends)
    for (const [y, up] of [[y0, true], [y1, false]] as const) {
      const pts = q.map(([x, z]) => v3(x, y, z))
      const ny = new T.Vector3().subVectors(pts[1], pts[0]).cross(new T.Vector3().subVectors(pts[2], pts[0])).y
      ctx.poly(ny > 0 === up ? pts : pts.reverse(), dark)
    }
}

/** The inside of a groove cut into a face at z = faceZ that looks towards `dir`. */
function recess(ctx: Ctx, x0: number, x1: number, y0: number, y1: number, faceZ: number, dir: 1 | -1, depth: number, s: Style) {
  const zb = faceZ - dir * depth
  const q = (...p: [number, number, number][]) => {
    const pts = p.map(([x, y, z]) => v3(x, y, z))
    ctx.poly(dir > 0 ? pts : pts.reverse(), s)
  }
  const [l, r] = dir > 0 ? [x0, x1] : [x1, x0]
  q([x0, y0, zb], [x1, y0, zb], [x1, y1, zb], [x0, y1, zb]) // floor
  q([l, y0, faceZ], [l, y0, zb], [l, y1, zb], [l, y1, faceZ])
  q([r, y0, zb], [r, y0, faceZ], [r, y1, faceZ], [r, y1, zb])
  q([x0, y0, faceZ], [x1, y0, faceZ], [x1, y0, zb], [x0, y0, zb]) // sill
  q([x0, y1, zb], [x1, y1, zb], [x1, y1, faceZ], [x0, y1, faceZ]) // head
}

function linspace(a: number, b: number, n: number) {
  return Array.from({ length: n }, (_, i) => (n === 1 ? (a + b) / 2 : a + ((b - a) * i) / (n - 1)))
}

const shiftX = (p: Profile, dx: number): Profile => p.map((run) => run.map(([x, z]) => [x + dx, z] as [number, number]))

/** Single pier: shaft at plan.x, flaring (street) or tapering (plain) into the head over the bearings. */
function singlePier(ctx: Ctx, sup: Support, plan: PierPlan, ground: number, top: number) {
  const lod = lodOf(ctx)
  // corner rounding and flare stations (mid and far: fewer; far: no flutes)
  const rn = [3, 2, 1][lod]
  const street = sup.pier === 'street'
  const st = PIER[sup.pier]
  const shaftX = st.shaft,
    shaftZ = 1.0
  const headC = (plan.head[0] + plan.head[1]) / 2,
    headX = (plan.head[1] - plan.head[0]) / 2
  const headZ = 1.15
  const A = headX - shaftX
  const off = headC - plan.x
  // an L pillar: the same shaft, its head an arm with a curved haunch, deeper as it reaches further
  const arm = plan.l ? Math.max(plan.x - shaftX - plan.head[0], plan.head[1] - plan.x - shaftX) : 0
  const curved = street || plan.l
  const headBand = plan.l ? 0.9 + Math.max(0, arm - 6) * 0.1 : street ? 0.7 : 1.0
  // an off-centre shaft gets a taller flare so that the head leans over gently
  const B = plan.l ? Math.min(3.5, Math.max(1.9, 1.6 + 0.2 * arm)) : street ? Math.min(3.2 + Math.abs(off) * 0.5, Math.max(1.5 * A, 1.2 * Math.abs(off) + 0.8)) : 0.7 + 0.6 * Math.abs(off)
  const flareTop = top - headBand,
    flareBot = flareTop - B
  const prof = (y: number) => {
    let hx = shaftX,
      hz = shaftZ,
      cx = plan.x
    if (y > flareBot) {
      const t = Math.min(1, (y - flareBot) / B)
      // street: quarter ellipse, vertical at the shaft and flat where it meets the head band
      const k = curved ? 1 - Math.sqrt(Math.max(0, 1 - t * t)) : t
      hx = shaftX + A * k
      hz = shaftZ + (headZ - shaftZ) * k
      // same easing as the width, so neither edge of the shaft turns back inwards
      cx = plan.x + off * k
    }
    return shiftX(roundedRect(hx, hz, 0.14, rn), cx)
  }
  const map = upMapper(ctx)
  const st0: number[] = [ground - 0.3, flareBot]
  const n0 = curved ? 10 + Math.ceil(Math.abs(off) * 2) : 2 + Math.ceil(Math.abs(off) * 2)
  const n = lod ? Math.max(2, Math.ceil(n0 * (lod === 1 ? 0.6 : 0.35))) : n0
  for (let i = 1; i <= n; i++) st0.push(flareBot + B * (curved ? Math.sin(((i / n) * Math.PI) / 2) : i / n))
  // flutes on the faces seen along the road, a few on the narrow faces (far: none)
  const g0 = ground + 0.9,
    g1 = flareBot - 0.3
  if (street && lod < 2 && g1 > g0 + 0.2) {
    const broad = linspace(plan.x - 0.85, plan.x + 0.85, 8),
      narrow = linspace(-0.55, 0.55, 4)
    const flute = { w: 0.09, depth: 0.05 }
    const base = prof(g0)
    sweep(ctx, map, prof, [ground - 0.3, g0], { style: V.pier, caps: [false, false] })
    groovedShaft(ctx, base, [{ run: 1, at: narrow, ...flute }, { run: 3, at: broad, ...flute }, { run: 5, at: narrow, ...flute }, { run: 7, at: broad, ...flute }], g0, g1, V.pier)
    st0.splice(0, 1, g1)
  }
  sweep(ctx, map, prof, st0, { style: V.pier, caps: [false, false] })
  sweep(ctx, map, () => shiftX(roundedRect(headX, headZ, 0.14, rn), headC), [flareTop, top], { style: V.pier, caps: [false, true] })
}

/** The pier of a haunched girder (Bijoy Sarani): a smooth block up into the soffit, its drain pipe on the face. */
function flushPier(ctx: Ctx, plan: HeavyPlan, ground: number, top: number) {
  const hx = (plan.x1 - plan.x0) / 2,
    cx = (plan.x0 + plan.x1) / 2
  const shaft = shiftX(roundedRect(hx, PIER_TABLE, 0.3, [4, 2, 1][lodOf(ctx)]), cx)
  sweep(ctx, upMapper(ctx), () => shaft, [ground - 0.3, top], { style: V.pier, caps: [false, true] })
  const x = cx - hx * 0.25,
    z = PIER_TABLE + 0.12,
    r = 0.11
  drainPipe(ctx, x, z, top - 0.8, ground, 1, r)
  // the offset near the top, into the soffit
  ctx.pipe([v3(x, top - 0.8, z), v3(x + 0.3, top - 0.35, z), v3(x + 0.3, top + 0.1, z)], r, V.pipe, 8)
}

/** Heavy rectangular pier of the bridge-like unit (bridge-curved-roundabout). */
function heavyPier(ctx: Ctx, plan: HeavyPlan, ground: number, top: number) {
  const lod = lodOf(ctx)
  const hx = (plan.x1 - plan.x0) / 2,
    cx = (plan.x0 + plan.x1) / 2,
    hz = 1.7
  const shaft = shiftX(roundedRect(hx, hz, 0.1, lod ? 1 : 2), cx)
  const map = upMapper(ctx)
  const g0 = ground + 0.5,
    g1 = top - 0.9
  // shallow grooves in two bands, stopping short of the top
  if (lod < 2 && g1 > g0 + 0.2) {
    const at = [...linspace(plan.x0 + 0.35, plan.x0 + 1.55, 7), ...linspace(plan.x1 - 1.15, plan.x1 - 0.35, 5)]
    const groove = { at, w: 0.07, depth: 0.035 }
    sweep(ctx, map, () => shaft, [ground - 0.3, g0], { style: V.pier, caps: [false, false] })
    groovedShaft(ctx, shaft, [{ run: 3, ...groove }, { run: 7, ...groove }], g0, g1, V.pier)
    sweep(ctx, map, () => shaft, [g1, top], { style: V.pier, caps: [false, true] })
  } else sweep(ctx, map, () => shaft, [ground - 0.3, top], { style: V.pier, caps: [false, true] })
  // drain pipe down the face from the deck to a pit at the foot
  drainPipe(ctx, plan.x1 - 0.25, hz + 0.12, top + 0.25, ground, 1)
}

/** Vertical rainwater pipe with brackets, offset from a face, elbow into the ground. */
function drainPipe(ctx: Ctx, x: number, z: number, yTop: number, ground: number, dir: 1 | -1, r = 0.075) {
  ctx.tube(v3(x, ground + 0.35, z), v3(x, yTop, z), r, V.pipe, 8, true)
  ctx.pipe([v3(x, ground + 0.35, z), v3(x, ground + 0.12, z + dir * 0.12), v3(x, ground + 0.02, z + dir * 0.35)], r, V.pipe, 8)
  if (lodOf(ctx) < 2) for (let y = ground + 1.5; y < yTop - 0.5; y += 2.5) ctx.boxC(x, y, z - dir * 0.08, 0.2, 0.06, 0.12, V.pipeDark, '')
}

/** Portal frame across the road: legs, haunches, crossbeam (special-portal-frames). */
function portalFrame(ctx: Ctx, plan: PortalPlan, ground: number, top: number) {
  const { legs, a, depth, haunch: R } = plan
  const half = plan.heavy ? 1.6 : 1.1
  const yBot = top - depth
  const lod = lodOf(ctx)
  const outline = portalOutline(legs, a, ground - 0.3, yBot, top, R, [6, 4, 3][lod])
  // flutes on the legs' broad faces, cut out of both end caps
  const fl = Math.min(0.62, a - 0.33)
  const g0 = ground + 0.9,
    g1 = yBot - R - 0.4
  const xs = lod < 2 && g1 > g0 + 0.2 ? legs.flatMap((x) => fit(linspace(x - fl, x + fl, 5), 0.09, x - a, x + a)) : []
  const holes = xs.map((x): P2[] => [[x - 0.045, g0], [x + 0.045, g0], [x + 0.045, g1], [x - 0.045, g1]])
  sweep(ctx, zMapper(ctx), () => outline, [-half, half], { style: V.pier, caps: [true, true], holes })
  for (const x of xs) for (const dir of [-1, 1] as const) recess(ctx, x - 0.045, x + 0.045, g0, g1, dir * half, dir, 0.05, tint(V.pier, 0.82))
  const xr = legs[legs.length - 1]
  drainPipe(ctx, xr + a + 0.12, 0.55, yBot + 0.4, ground, 1)
}

/** Draws one support over the road and returns its plan (null where the support is not drawn). */
export function support(ctx: Ctx, path: Path, sup: Support, road: RoadSection | null, choice: SupportChoice = 'auto'): SupportPlan | null {
  if (sup.kind === 'none' || !sup.bearings.length) return null
  const f = path.frame(sup.s)
  const ground = DIM.ground - f.y
  const top = supportTop(sup)
  const plan = planSupport(sup, road, ground, top, choice)
  atFrame(ctx, path, sup.s, 0, 0, () => {
    ctx.group = 'piers'
    if (plan.type === 'heavy' && sup.flush) flushPier(ctx, plan, ground, top)
    else if (plan.type === 'heavy') heavyPier(ctx, plan, ground, top)
    else if (plan.type === 'portal') portalFrame(ctx, plan, ground, top)
    else singlePier(ctx, sup, plan, ground, top)
    if (!sup.flush) bearings(ctx, sup, top)
  })
  return plan
}
