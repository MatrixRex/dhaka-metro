// Supports, drawn from the plans made in road.ts: single piers (street: fluted shaft flaring into
// the head; plain: straight shaft and a tapered cap; either may stand off-centre with the head
// reaching over to the bearings), heavy piers of the bridge-like unit (grooved, with a drain pipe),
// portal frames (2 or more fluted legs, rounded haunches, a crossbeam as deep as the span needs),
// bearing pedestals and pads. No street dressing: the road system owns the ground.
import type { Ctx, Style } from '../stationgen/geom'
import { v3 } from '../stationgen/geom'
import { DIM, V } from './kit'
import type { Path } from './path'
import { PIER, planSupport, type HeavyPlan, type PierPlan, type PortalPlan, type SupportPlan } from './road'
import { portalOutline } from './sections'
import { atFrame, roundedRect, sweep, upMapper, zMapper, type Profile } from './sweep'
import type { RoadSection, Support, SupportChoice } from './types'
import { lodOf } from './lod'

/** Top of the support: under its lowest bearing by the pedestal height. */
export function supportTop(sup: Support) {
  return Math.min(...sup.bearings.map((b) => b.y)) - DIM.bearing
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

function ribs(ctx: Ctx, xs: number[], faceZ: number, dir: 1 | -1, y0: number, y1: number, s: Style, w = 0.09, depth = 0.05) {
  for (const x of xs) ctx.box(x - w / 2, x + w / 2, y0, y1, faceZ, faceZ + dir * depth, s, dir > 0 ? 'ny nz' : 'ny pz')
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
  const headBand = street ? 0.7 : 1.0
  // an off-centre shaft gets a taller flare so that the head leans over gently
  const B = street ? Math.min(3.2 + Math.abs(off) * 0.5, Math.max(1.5 * A, 1.2 * Math.abs(off) + 0.8)) : 0.7 + 0.6 * Math.abs(off)
  const flareTop = top - headBand,
    flareBot = flareTop - B
  const prof = (y: number) => {
    let hx = shaftX,
      hz = shaftZ,
      cx = plan.x
    if (y > flareBot) {
      const t = Math.min(1, (y - flareBot) / B)
      // street: quarter ellipse, vertical at the shaft and flat where it meets the head band
      const k = street ? 1 - Math.sqrt(Math.max(0, 1 - t * t)) : t
      hx = shaftX + A * k
      hz = shaftZ + (headZ - shaftZ) * k
      // same easing as the width, so neither edge of the shaft turns back inwards
      cx = plan.x + off * k
    }
    return shiftX(roundedRect(hx, hz, 0.14, rn), cx)
  }
  const map = upMapper(ctx)
  const st0: number[] = [ground - 0.3, flareBot]
  const n0 = street ? 10 + Math.ceil(Math.abs(off) * 2) : 2 + Math.ceil(Math.abs(off) * 2)
  const n = lod ? Math.max(2, Math.ceil(n0 * (lod === 1 ? 0.6 : 0.35))) : n0
  for (let i = 1; i <= n; i++) st0.push(flareBot + B * (street ? Math.sin(((i / n) * Math.PI) / 2) : i / n))
  sweep(ctx, map, prof, st0, { style: V.pier, caps: [false, false] })
  sweep(ctx, map, () => shiftX(roundedRect(headX, headZ, 0.14, rn), headC), [flareTop, top], { style: V.pier, caps: [false, true] })
  if (street && lod < 2) {
    // flutes on the faces seen along the road, a few on the narrow faces
    for (const dir of [-1, 1] as const) ribs(ctx, linspace(plan.x - 0.85, plan.x + 0.85, 8), dir * shaftZ, dir, ground + 0.9, flareBot - 0.3, V.pier)
    for (const dir of [-1, 1] as const)
      for (const z of linspace(-0.55, 0.55, 4)) {
        const x = plan.x + dir * shaftX
        ctx.box(Math.min(x, x + dir * 0.05), Math.max(x, x + dir * 0.05), ground + 0.9, flareBot - 0.3, z - 0.045, z + 0.045, V.pier, dir > 0 ? 'nynx' : 'nypx')
      }
  }
}

/** Heavy rectangular pier of the bridge-like unit (bridge-curved-roundabout). */
function heavyPier(ctx: Ctx, plan: HeavyPlan, ground: number, top: number) {
  const lod = lodOf(ctx)
  const hx = (plan.x1 - plan.x0) / 2,
    cx = (plan.x0 + plan.x1) / 2,
    hz = 1.7
  sweep(ctx, upMapper(ctx), () => shiftX(roundedRect(hx, hz, 0.1, lod ? 1 : 2), cx), [ground - 0.3, top], { style: V.pier, caps: [false, true] })
  // shallow grooves in two bands (cast ribs), stopping short of the top
  if (lod < 2)
    for (const dir of [-1, 1] as const) {
      ribs(ctx, linspace(plan.x0 + 0.35, plan.x0 + 1.55, 7), dir * hz, dir, ground + 0.5, top - 0.9, V.pierDark, 0.07, 0.035)
      ribs(ctx, linspace(plan.x1 - 1.15, plan.x1 - 0.35, 5), dir * hz, dir, ground + 0.5, top - 0.9, V.pierDark, 0.07, 0.035)
    }
  // drain pipe down the face from the deck to a pit at the foot
  drainPipe(ctx, plan.x1 - 0.25, hz + 0.12, top + 0.25, ground, 1)
}

/** Vertical rainwater pipe with brackets, offset from a face, elbow into the ground. */
function drainPipe(ctx: Ctx, x: number, z: number, yTop: number, ground: number, dir: 1 | -1) {
  const r = 0.075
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
  sweep(ctx, zMapper(ctx), () => outline, [-half, half], { style: V.pier, caps: [true, true] })
  // flutes on the legs' broad faces
  const fl = Math.min(0.62, a - 0.33)
  if (lod < 2)
    for (const x of legs)
      for (const dir of [-1, 1] as const) ribs(ctx, linspace(x - fl, x + fl, 5), dir * half, dir, ground + 0.9, yBot - R - 0.4, V.pier)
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
    if (plan.type === 'heavy') heavyPier(ctx, plan, ground, top)
    else if (plan.type === 'portal') portalFrame(ctx, plan, ground, top)
    else singlePier(ctx, sup, plan, ground, top)
    bearings(ctx, sup, top)
  })
  return plan
}
