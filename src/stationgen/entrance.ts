// Street entrances, after the Farmgate side elevation (farmgate-streetview-side.png) and the
// Agargaon street view (agargaon-streetview-entrance.png), with ext004, ext027, ext034, int081:
// a straight stair on the footpath running along the station and coming down towards its middle.
// At the foot a low green arched canopy over a collapsible lattice gate and the green station sign
// with the exit letter; the canopy rises in a hump over the flight on slanted white posts; solid
// light-grey panels close the lower sides. At the top a covered landing (brick parapet, white
// posts, flat green roof) and a short footbridge, also with a brick parapet band and a flat roof,
// to the glazed doors in the facade. A brick lift tower stands just beyond the landing.
// The other types are made of the same parts: a flight down each way from the landing, a pair of
// escalators in place of the stair, or a lift tower alone at the end of the footbridge.
// LOD0 is everything; LOD1 has the flights as solid ramps and no rails or lattice; LOD2 is the
// outline with a coarser canopy, three-sided posts and no small things.
import { Ctx, v3 } from './geom'
import { C } from './kit'
import type { Entrance, StationSpec } from './types'
import type { SignAtlas, SignKey } from './signs'
import { escalator, liftShaft, side, stairRun } from './vertical'
import { DOOR_TOP } from './facade'
import { APRON, BRIDGE_W, ESC, EXIT_LETTERS, LANDING, LIFT, STAIR_W, STAIR_X, halfWidth, runLength } from './entrance-shape'

export type EntranceLod = 0 | 1 | 2

/** Height of the grey side panels and how far up the flight they run. */
const PANEL = { h: 2.2, to: 5.0 }
/** A footbridge longer than this stands on columns of its own, no further apart than PIER_EVERY. */
const LONG_BRIDGE = 14
const PIER_EVERY = 12

/** Smooth maximum (rounded corner of radius ≈ k). */
const smax = (a: number, b: number, k: number) => (a + b + Math.sqrt((a - b) * (a - b) + k * k)) / 2

const exitSign = (atlas: SignAtlas, letter: string) => atlas.rect[('entry' + (EXIT_LETTERS.includes(letter) ? letter : 'A')) as SignKey]

/**
 * Arched canopy over a run. Each station: z, spring height of the arch, foot of its posts. The
 * posts lean back along the run and lattice struts cross between neighbouring frames.
 */
function canopy(ctx: Ctx, w: number, stations: [number, number, number][], lod: EntranceLod, rise = 0.75) {
  const half = w / 2 + 0.25
  const segs = [10, 5, 4][lod]
  const sides = [6, 4, 3][lod]
  const arch = (y: number, z: number) => {
    const pts = []
    for (let i = 0; i <= segs; i++) {
      const t = i / segs
      pts.push(v3(-half + 2 * half * t, y + Math.sin(Math.PI * t) * rise, z))
    }
    return pts
  }
  stations.forEach(([z, y, foot], i) => {
    if (!lod) ctx.pipe(arch(y, z), 0.06, C.steelWhiteOut, 6)
    // far off only the posts at the ends are left
    if (lod === 2 && i && i !== stations.length - 1) return
    for (const s of [-1, 1]) {
      // slanted post: its foot a little further down the run than its head
      const lean = Math.min(0.7, (y - foot) * 0.18)
      ctx.tube(v3(s * half, foot, z - lean), v3(s * half, y, z), 0.06, C.steelWhiteOut, sides, !lod)
      const n = stations[i + 1]
      if (n && !lod) ctx.tube(v3(s * half, foot + 0.15, z), v3(s * half, n[1] - 0.05, n[0]), 0.035, C.steelWhiteOut, 5, false)
    }
  })
  // sheeting between frames (green corrugated top, grey underside)
  for (let i = 0; i < stations.length - 1; i++) {
    const [za, ya] = stations[i],
      [zb, yb] = stations[i + 1]
    const A = arch(ya + 0.08, za),
      B = arch(yb + 0.08, zb)
    const dn = v3(0, 0.05, 0)
    for (let k = 0; k < A.length - 1; k++) {
      ctx.quad(A[k], B[k], B[k + 1], A[k + 1], C.greenOut)
      if (lod < 2) ctx.quad(A[k].clone().sub(dn), A[k + 1].clone().sub(dn), B[k + 1].clone().sub(dn), B[k].clone().sub(dn), C.roofUnder)
    }
  }
}

/** Collapsible lattice gate across x0..x1 at z (agargaon-streetview-entrance.png). */
function latticeGate(ctx: Ctx, x0: number, x1: number, z: number, lod: EntranceLod, h = 2.3) {
  const st = C.steelGrey
  ctx.box(x0, x1, h - 0.08, h, z - 0.06, z + 0.06, st)
  if (!lod) {
    ctx.box(x0, x1, 0, 0.05, z - 0.06, z + 0.06, st)
    const n = Math.round((x1 - x0) / 0.3)
    const dx = (x1 - x0) / n
    const rows = 5
    const dy = (h - 0.1) / rows
    for (let i = 0; i <= n; i++) ctx.box(x0 + i * dx - 0.015, x0 + i * dx + 0.015, 0.05, h - 0.08, z - 0.02, z + 0.02, st, 'ny py')
    for (let i = 0; i < n; i++)
      for (let r = 0; r < rows; r++) {
        const xa = x0 + i * dx,
          ya = 0.05 + r * dy
        ctx.beam(v3(xa, ya, z), v3(xa + dx, ya + dy, z), 0.02, 0.02, st)
        ctx.beam(v3(xa + dx, ya, z), v3(xa, ya + dy, z), 0.02, 0.02, st)
      }
  }
  for (const x of [x0, x1]) ctx.box(x - 0.07, x + 0.07, 0, h, z - 0.07, z + 0.07, C.steelWhiteOut, 'ny')
}

/** The pitch line of the stair (vertical.ts stairRun with these flights), as [z, y]. */
function stairLine(height: number): [number, number][] {
  const n = Math.max(1, Math.round(height / 0.155))
  const per = Math.ceil(n / Math.ceil(n / 24))
  const line: [number, number][] = [[0, 0]]
  let z = 0,
    done = 0
  while (done < n) {
    const k = Math.min(per, n - done)
    z += k * 0.3
    done += k
    line.push([z, (done / n) * height])
    if (done < n) line.push([(z += 1.8), (done / n) * height])
  }
  return line
}

/**
 * One way up from the street in its own frame: the apron, gate and sign at its foot, the stair or the
 * pair of escalators rising along +z from the origin, and the canopy. It ends at the landing, at z = len.
 */
function flight(ctx: Ctx, atlas: SignAtlas, e: Entrance, H: number, roofY: number, lod: EntranceLod) {
  const escalators = e.type === 'escalator'
  const hw = halfWidth(e.type)
  const len = runLength(e.type, H)
  const run = H / Math.tan(ESC.angle)
  let line: [number, number][]
  // apron slab under the foot canopy
  if (lod < 2) ctx.box(-hw - 0.3, hw + 0.3, -0.02, 0.06, -APRON, 0, C.stoneOut, 'ny')
  if (escalators) {
    line = [[0, 0], [ESC.landing, 0], [ESC.landing + run, H], [len, H]]
    // one up and one down
    if (!lod) for (const s of [-1, 1] as const) escalator(ctx, (s * ESC.width) / 2, H, true, s)
    else {
      side(ctx, [[0, 0], [ESC.landing, 0], [ESC.landing + run, H], [len, H], [len, H - 1.1], [ESC.landing + run + 0.8, H - 1.1], [ESC.landing + 0.4, -1.0], [0, -1.0]], -hw, hw, C.stainlessOut)
      for (const s of [-1, 1]) {
        const x = (s * ESC.width) / 2
        side(ctx, [[ESC.landing, -0.05], [ESC.landing + run, H - 0.05], [ESC.landing + run, H + 0.02], [ESC.landing, 0.02]], x - 0.5, x + 0.5, C.steelGrey)
      }
    }
  } else if (!lod) {
    const stair = stairRun(ctx, { x0: -hw, x1: hw, height: H, maxFlight: 24, landing: 1.8, tread: C.stoneOut, outdoor: true })
    line = stair.line
  } else {
    line = stairLine(H)
    side(ctx, [...line, ...line.map(([z, y]) => [z, y - 0.45] as [number, number]).reverse()], -hw, hw, C.stoneOut)
  }
  const pitch = (z: number) => {
    if (z <= line[0][0]) return 0
    for (let i = 0; i < line.length - 1; i++) if (z <= line[i + 1][0]) return line[i][1] + ((line[i + 1][1] - line[i][1]) * (z - line[i][0])) / (line[i + 1][0] - line[i][0])
    return H
  }
  for (const sx of [-1, 1]) {
    // steel stringers
    if (!escalators && !lod)
      for (let i = 0; i < line.length - 1; i++) {
        const [za, ya] = line[i],
          [zb, yb] = line[i + 1]
        ctx.beam(v3(sx * (hw + 0.12), ya - 0.2, za), v3(sx * (hw + 0.12), yb - 0.2, zb), 0.18, 0.5, C.steelWhiteOut)
      }
    // solid light-grey panels along the lower sides (agargaon-streetview-entrance.png)
    const px = sx * (hw + 0.28)
    ctx.box(px - 0.05, px + 0.05, 0, PANEL.h, -APRON + 0.15, PANEL.to, C.panelGrey, 'ny')
    if (lod < 2) ctx.box(px - 0.07, px + 0.07, PANEL.h, PANEL.h + 0.06, -APRON + 0.15, PANEL.to, C.steelWhiteOut)
  }
  // supports under the upper part
  const supports: [number, number][] = escalators
    ? [0.55, 0.9].map((t) => {
        const z = ESC.landing + 0.4 + (run + 0.4) * t
        return [z, -1 + (H - 0.1) * t + 0.15]
      })
    : line.slice(1).map(([z, y]) => [z, y - 0.45])
  // far off the solid ramp stands for them
  if (lod < 2) for (const [z, y] of supports) for (const sx of [-1, 1]) ctx.tube(v3(sx * (hw - 0.3), 0, z), v3(sx * (hw - 0.3), y, z), 0.14, C.steelWhiteOut, lod ? 4 : 8, !lod)
  // canopy: low over the apron and the foot, rising in a hump to follow the flight
  // straight along the whole run (no dip at the mid landing), as on the Farmgate stairs
  const LOW = 3.0,
    CLEAR = 3.05
  const slope = (z: number) => (Math.max(0, Math.min(len, z)) / len) * H
  let zs: number[]
  if (!lod) {
    zs = []
    for (let z = -APRON; z < len - 0.5; z += 1.9) zs.push(z)
    zs.push(len)
  } else zs = lod === 1 ? [-APRON, -0.5, 1, 2.5, PANEL.to, len] : [-APRON, 3, len]
  canopy(
    ctx,
    hw * 2,
    zs.map((z) => {
      const y = Math.min(smax(LOW, slope(z) + CLEAR, 1.0), roofY - 0.8)
      const foot = z < PANEL.to - 0.2 ? PANEL.h + 0.06 : pitch(z) - 0.2
      return [z, y, Math.min(foot, y - 0.4)]
    }),
    lod,
  )
  // gate across the apron, green station sign with the exit letter above it
  if (lod === 2) return
  latticeGate(ctx, -hw - 0.2, hw + 0.2, -APRON + 0.15, lod)
  // the sign stands on the gate's head
  for (const x of [-0.8, 0.8]) ctx.box(x - 0.04, x + 0.04, 2.28, 2.49, -APRON + 0.03, -APRON + 0.12, C.steelGrey, 'ny py')
  ctx.push().translate(0, 2.72, -APRON + 0.02).rotateY(Math.PI)
  ctx.box(-0.92, 0.92, -0.25, 0.25, -0.06, 0, C.steelGrey)
  ctx.card(0, 0, 0.002, 1.8, 0.45, exitSign(atlas, e.letter), C.signWhite)
  ctx.pop()
}

/** A brick lift tower at (x, z) from the street, with concrete corners and a cap (aer009). */
function tower(ctx: Ctx, atlas: SignAtlas, x: number, z: number, H: number, d: number, street: number, upper: number, lod: EntranceLod) {
  const w = LIFT.w
  if (!lod)
    liftShaft(ctx, x, z, 0, H + 3.6, [
      { y: 0, yaw: street },
      { y: H, yaw: upper },
    ], C.brick, { door: atlas.rect.liftDoor, sign: atlas.rect.lift }, w, d)
  else {
    ctx.box(x - w / 2, x + w / 2, 0, H + 3.6, z - d / 2, z + d / 2, C.brick, 'ny py')
    if (lod === 1) ctx.at(x, 0, z, street, () => ctx.card(0, 1.08, (Math.abs(Math.sin(street)) > 0.5 ? w : d) / 2 + 0.02, 1.1, 2.1, atlas.rect.liftDoor, C.signWhite))
  }
  if (lod < 2) for (const cx of [-1, 1]) for (const cz of [-1, 1]) ctx.box(x + (cx * w) / 2 - 0.18, x + (cx * w) / 2 + 0.18, 0, H + 3.75, z + (cz * d) / 2 - 0.18, z + (cz * d) / 2 + 0.18, C.concrete, 'ny')
  ctx.box(x - w / 2 - 0.2, x + w / 2 + 0.2, H + 3.6, H + 3.9, z - d / 2 - 0.2, z + d / 2 + 0.2, C.greenOut)
}

/** A parapet on the landing or the footbridge, H the floor. */
function parapet(ctx: Ctx, x0: number, x1: number, z0: number, z1: number, H: number, lod: EntranceLod) {
  if (lod) return ctx.box(x0, x1, H, H + 1.06, z0, z1, C.brick, 'ny')
  ctx.box(x0, x1, H, H + 1.0, z0, z1, C.brick)
  ctx.box(x0 - 0.03, x1 + 0.03, H + 1.0, H + 1.06, z0 - 0.03, z1 + 0.03, C.concrete)
}

/**
 * The landing at concourse level from z = len, with its flat roof just over the facade doors, and the
 * lifts beside it. `outX`: which local x is away from the station.
 */
function landing(ctx: Ctx, atlas: SignAtlas, e: Entrance, H: number, roofY: number, outX: number, lod: EntranceLod) {
  const hw = halfWidth(e.type)
  const len = runLength(e.type, H)
  const both = e.type === 'double-stair'
  const lifts = both ? Math.min(1, e.lifts) : e.lifts
  const lx0 = -hw - 0.3,
    lx1 = hw + 0.3,
    mid = len + LANDING / 2
  ctx.box(lx0, lx1, H - 0.6, H, len, len + LANDING, C.concrete)
  if (!lod) ctx.box(lx0, lx1, H - 0.01, H, len, len + LANDING, C.stoneOut)
  if (lod === 2) ctx.box(-hw, hw, 0, H - 0.6, mid - 0.4, mid + 0.4, C.concrete, 'ny py')
  else for (const sx of [-1, 1]) for (const z of [len + 0.3, len + LANDING - 0.3]) ctx.box(sx * hw - 0.25, sx * hw + 0.25, 0, H - 0.6, z - 0.25, z + 0.25, C.concrete, 'ny py')
  // the outer side, open where a lift stands beside a double stair
  const outer: [number, number] = outX > 0 ? [lx1 - 0.24, lx1] : [lx0, lx0 + 0.24]
  if (both && lifts) {
    parapet(ctx, ...outer, len, mid - 0.8, H, lod)
    parapet(ctx, ...outer, mid + 0.8, len + LANDING, H, lod)
  } else parapet(ctx, ...outer, len, len + LANDING, H, lod)
  // the far end, open onto the lift doors (a double stair has its other flight there)
  if (!both) {
    const z0 = len + LANDING - 0.24,
      z1 = len + LANDING
    if (!lifts) parapet(ctx, lx0, lx1, z0, z1, H, lod)
    else if (lifts === 1) for (const sx of [-1, 1]) parapet(ctx, sx > 0 ? 0.8 : lx0, sx > 0 ? lx1 : -0.8, z0, z1, H, lod)
    else parapet(ctx, -0.8, 0.8, z0, z1, H, lod)
  }
  for (const sx of [-1, 1]) for (const z of [len + 0.12, len + LANDING - 0.12]) ctx.tube(v3(sx * (hw + 0.18), H, z), v3(sx * (hw + 0.18), roofY, z), 0.06, C.steelWhiteOut, [6, 4, 3][lod], !lod)
  const end = len + LANDING + (both ? 0.3 : 0.25)
  ctx.box(lx0 - 0.25, lx1 + 0.25, roofY, roofY + 0.12, len - 0.3, end, C.greenOut)
  if (lod < 2) ctx.box(lx0 - 0.25, lx1 + 0.25, roofY - 0.07, roofY, len - 0.3, end, C.roofUnder)
  if (both) {
    if (lifts) tower(ctx, atlas, outX * (lx1 + LIFT.w / 2 - 0.05), mid, H, LIFT.d, (outX * Math.PI) / 2, (-outX * Math.PI) / 2, lod)
  } else
    // lift towers just beyond the landing (Farmgate): a door onto the landing, a street door outwards
    for (let i = 0; i < lifts; i++) tower(ctx, atlas, (i - (lifts - 1) / 2) * LIFT.gap, len + LANDING + LIFT.d / 2 - 0.05, H, LIFT.d, 0, Math.PI, lod)
}

/** Footbridge from xa (the facade) to xb, at z: brick parapet band, white posts, flat roof. */
function bridge(ctx: Ctx, spec: StationSpec, xa: number, xb: number, z: number, lod: EntranceLod) {
  const d = spec.dims
  const lo = Math.min(xa, xb),
    hi = Math.max(xa, xb)
  const y = d.yConcourse
  const top = DOOR_TOP + 0.15
  ctx.box(lo, hi, y - 0.7, y, z - BRIDGE_W / 2, z + BRIDGE_W / 2, C.concrete)
  if (!lod) ctx.box(lo, hi, y - 0.01, y, z - BRIDGE_W / 2 + 0.25, z + BRIDGE_W / 2 - 0.25, C.stoneOut)
  if (lod < 2) ctx.box(lo, hi, y - 1.25, y - 0.7, z - 0.3, z + 0.3, C.steelWhiteOut)
  for (const sz of [-1, 1]) {
    const pz = z + sz * (BRIDGE_W / 2 - 0.12)
    parapet(ctx, lo, hi, pz - 0.12, pz + 0.12, y, lod)
    const posts: number[] = []
    for (let x = lo + 0.3; x <= hi - 0.2; x += 1.8) posts.push(x)
    for (const x of lod === 2 ? [posts[0], posts[posts.length - 1]] : lod === 1 ? posts.filter((_, i) => i % 2 === 0) : posts)
      if (x !== undefined) ctx.tube(v3(x, y + 1.0, pz), v3(x, top, pz), 0.06, C.steelWhiteOut, [6, 4, 3][lod], !lod)
    if (!lod) ctx.tube(v3(lo, y + 1.35, pz - sz * 0.05), v3(hi, y + 1.35, pz - sz * 0.05), 0.025, C.stainlessOut, 6)
  }
  ctx.box(lo, hi, top, top + 0.12, z - BRIDGE_W / 2 - 0.3, z + BRIDGE_W / 2 + 0.3, C.greenOut)
  if (lod < 2) ctx.box(lo, hi, top - 0.07, top, z - BRIDGE_W / 2 - 0.3, z + BRIDGE_W / 2 + 0.3, C.roofUnder)
  // a stair set far out: columns under the long bridge
  if (hi - lo > LONG_BRIDGE) {
    const n = Math.ceil((hi - lo) / PIER_EVERY)
    for (let i = 1; i < n; i++) {
      const x = lo + ((hi - lo) * i) / n
      ctx.box(x - 0.25, x + 0.25, d.yGround, y - 1.2, z - 0.25, z + 0.25, C.concrete, 'ny')
    }
  }
}

function entrance(ctx: Ctx, spec: StationSpec, atlas: SignAtlas, e: Entrance, lod: EntranceLod) {
  const d = spec.dims
  const H = d.yConcourse - d.yGround
  const s = e.side
  const out = e.x ?? STAIR_X
  const X = s * out
  // flat roofs over the landing and the footbridge, just over the facade doors
  const roofY = DOOR_TOP + 0.15 - d.yGround
  const from = s * ((spec.doorAt ?? d.half) + 0.06)

  if (e.type === 'lift') {
    ctx.push().translate(X, d.yGround, e.z)
    const street = (s * Math.PI) / 2
    tower(ctx, atlas, 0, 0, H, LIFT.alone, street, -street, lod)
    if (lod === 2) {
      ctx.pop()
      bridge(ctx, spec, from, s * (out - LIFT.w / 2 + 0.05), e.z, lod)
      return
    }
    ctx.box(Math.min(0, s * 2.3), Math.max(0, s * 2.3), -0.02, 0.06, -1.8, 1.8, C.stoneOut, 'ny')
    // the station sign with the exit letter over the street door, under a small awning
    ctx.push().translate(s * (LIFT.w / 2 + 0.07), 3.25, 0).rotateY(street)
    ctx.box(-0.92, 0.92, -0.25, 0.25, -0.08, 0, C.steelGrey)
    ctx.card(0, 0, 0.002, 1.8, 0.45, exitSign(atlas, e.letter), C.signWhite)
    ctx.pop()
    ctx.box(Math.min(s * LIFT.w / 2, s * (LIFT.w / 2 + 1)), Math.max(s * LIFT.w / 2, s * (LIFT.w / 2 + 1)), 3.6, 3.72, -1.2, 1.2, C.greenOut)
    ctx.pop()
    bridge(ctx, spec, from, s * (out - LIFT.w / 2 + 0.05), e.z, lod)
    return
  }

  const len = runLength(e.type, H)
  // the landing is centred on the footbridge; the stair comes down from it towards the middle
  const zFoot = e.z - e.dir * (LANDING / 2 + len)
  // flight, built rising along +z from its foot, turned half round when it rises towards -z
  ctx.push().translate(X, d.yGround, zFoot)
  if (e.dir < 0) ctx.rotateY(Math.PI)
  flight(ctx, atlas, e, H, roofY, lod)
  // which local x is away from the station: the stair frame is turned when dir < 0
  landing(ctx, atlas, e, H, roofY, s * (e.dir < 0 ? -1 : 1), lod)
  if (e.type === 'double-stair') {
    ctx.push().translate(0, 0, 2 * len + LANDING).rotateY(Math.PI)
    flight(ctx, atlas, e, H, roofY, lod)
    ctx.pop()
  }
  ctx.pop()
  bridge(ctx, spec, from, s * (out - halfWidth(e.type) - 0.3), e.z, lod)
}

/** The entrances at one level of detail, into the scene group `group`. */
export function entrances(ctx: Ctx, spec: StationSpec, atlas: SignAtlas, lod: EntranceLod = 0, group = 'entrances') {
  ctx.group = group
  for (const e of spec.entrances) entrance(ctx, spec, atlas, e, lod)
}

export const ENTRANCE = { STAIR_X, STAIR_W, APRON, LANDING }
