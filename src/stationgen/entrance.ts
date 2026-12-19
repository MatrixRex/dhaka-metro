// Street entrances, after the Farmgate side elevation (farmgate-streetview-side.png) and the
// Agargaon street view (agargaon-streetview-entrance.png), with ext004, ext027, ext034, int081:
// a straight stair on the footpath running along the station and coming down towards its middle.
// At the foot a low green arched canopy over a collapsible lattice gate and the green station sign
// with the exit letter; the canopy rises in a hump over the flight on slanted white posts; solid
// light-grey panels close the lower sides. At the top a covered landing (brick parapet, white
// posts, flat green roof) and a short footbridge, also with a brick parapet band and a flat roof,
// to the glazed doors in the facade. A brick lift tower stands just beyond the landing.
import { Ctx, v3 } from './geom'
import { C } from './kit'
import type { Entrance, StationSpec } from './types'
import type { SignAtlas, SignKey } from './signs'
import { liftShaft, stairRun } from './vertical'
import { DOOR_TOP } from './facade'

const STAIR_X = 19.6 // stair centre from the line centre
const STAIR_W = 3.0
const BRIDGE_W = 3.6
/** Covered apron in front of the first step, closed by the gate. */
const APRON = 3.2
/** Landing at concourse level, along the run. */
const LANDING = 3.6
/** Height of the grey side panels and how far up the flight they run. */
const PANEL = { h: 2.2, to: 5.0 }

/** Smooth maximum (rounded corner of radius ≈ k). */
const smax = (a: number, b: number, k: number) => (a + b + Math.sqrt((a - b) * (a - b) + k * k)) / 2

/**
 * Arched canopy over a run. Each station: z, spring height of the arch, foot of its posts. The
 * posts lean back along the run and lattice struts cross between neighbouring frames.
 */
function canopy(ctx: Ctx, w: number, stations: [number, number, number][], rise = 0.75) {
  const half = w / 2 + 0.25
  const arch = (y: number, z: number) => {
    const pts = []
    for (let i = 0; i <= 10; i++) {
      const t = i / 10
      pts.push(v3(-half + 2 * half * t, y + Math.sin(Math.PI * t) * rise, z))
    }
    return pts
  }
  stations.forEach(([z, y, foot], i) => {
    ctx.pipe(arch(y, z), 0.06, C.steelWhiteOut, 6)
    for (const s of [-1, 1]) {
      // slanted post: its foot a little further down the run than its head
      const lean = Math.min(0.7, (y - foot) * 0.18)
      ctx.tube(v3(s * half, foot, z - lean), v3(s * half, y, z), 0.06, C.steelWhiteOut, 6)
      const n = stations[i + 1]
      if (n) ctx.tube(v3(s * half, foot + 0.15, z), v3(s * half, n[1] - 0.05, n[0]), 0.035, C.steelWhiteOut, 5, false)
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
      ctx.quad(A[k].clone().sub(dn), A[k + 1].clone().sub(dn), B[k + 1].clone().sub(dn), B[k].clone().sub(dn), C.roofUnder)
    }
  }
}

/** Collapsible lattice gate across x0..x1 at z (agargaon-streetview-entrance.png). */
function latticeGate(ctx: Ctx, x0: number, x1: number, z: number, h = 2.3) {
  const st = C.steelGrey
  ctx.box(x0, x1, h - 0.08, h, z - 0.06, z + 0.06, st)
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
  for (const x of [x0, x1]) ctx.box(x - 0.07, x + 0.07, 0, h, z - 0.07, z + 0.07, C.steelWhiteOut)
}

function entrance(ctx: Ctx, spec: StationSpec, atlas: SignAtlas, e: Entrance) {
  const d = spec.dims
  const H = d.yConcourse - d.yGround
  const s = e.side
  const n = Math.max(1, Math.round(H / 0.155))
  const flights = Math.ceil(n / 24)
  const len = n * 0.3 + (flights - 1) * 1.8
  // the landing is centred on the footbridge; the stair comes down from it towards the middle
  const zLand0 = e.z - e.dir * (LANDING / 2)
  const zFoot = zLand0 - e.dir * len
  const stairX = e.x ?? STAIR_X
  const X = s * stairX
  const hw = STAIR_W / 2
  ctx.group = 'entrances'

  // stair, built rising along +z from its foot, turned half round when it rises towards -z
  ctx.push().translate(X, d.yGround, zFoot)
  if (e.dir < 0) ctx.rotateY(Math.PI)
  const run = stairRun(ctx, { x0: -hw, x1: hw, height: H, maxFlight: 24, landing: 1.8, tread: C.stoneOut, outdoor: true })
  const pitch = (z: number) => {
    const L = run.line
    if (z <= L[0][0]) return 0
    for (let i = 0; i < L.length - 1; i++) if (z <= L[i + 1][0]) return L[i][1] + ((L[i + 1][1] - L[i][1]) * (z - L[i][0])) / (L[i + 1][0] - L[i][0])
    return H
  }
  // apron slab under the foot canopy
  ctx.box(-hw - 0.3, hw + 0.3, -0.02, 0.06, -APRON, 0, C.stoneOut)
  // steel stringers
  for (const sx of [-1, 1]) {
    const xs = sx * (hw + 0.12)
    const pts = run.line
    for (let i = 0; i < pts.length - 1; i++) {
      const [za, ya] = pts[i],
        [zb, yb] = pts[i + 1]
      ctx.beam(v3(xs, ya - 0.2, za), v3(xs, yb - 0.2, zb), 0.18, 0.5, C.steelWhiteOut)
    }
    // solid light-grey panels along the lower sides (agargaon-streetview-entrance.png)
    const px = sx * (hw + 0.28)
    ctx.box(px - 0.05, px + 0.05, 0, PANEL.h, -APRON + 0.15, PANEL.to, C.panelGrey)
    ctx.box(px - 0.07, px + 0.07, PANEL.h, PANEL.h + 0.06, -APRON + 0.15, PANEL.to, C.steelWhiteOut)
  }
  // supports under the upper flight
  for (const [z, y] of run.line.slice(1)) for (const sx of [-1, 1]) ctx.tube(v3(sx * 1.2, 0, z), v3(sx * 1.2, y - 0.45, z), 0.14, C.steelWhiteOut, 8)
  // flat roofs over the landing and the footbridge, just over the facade doors
  const roofY = DOOR_TOP + 0.15 - d.yGround
  // canopy: low over the apron and the foot, rising in a hump to follow the flight
  // straight along the whole run (no dip at the mid landing), as on the Farmgate stairs
  const LOW = 3.0,
    CLEAR = 3.05
  const slope = (z: number) => (Math.max(0, Math.min(len, z)) / len) * H
  const stations: [number, number, number][] = []
  const zs: number[] = []
  for (let z = -APRON; z < len - 0.5; z += 1.9) zs.push(z)
  zs.push(len)
  for (const z of zs) {
    const y = Math.min(smax(LOW, slope(z) + CLEAR, 1.0), roofY - 0.8)
    const foot = z < PANEL.to - 0.2 ? PANEL.h + 0.06 : pitch(z) - 0.2
    stations.push([z, y, Math.min(foot, y - 0.4)])
  }
  canopy(ctx, STAIR_W, stations)
  // gate across the apron, green station sign with the exit letter above it
  latticeGate(ctx, -hw - 0.2, hw + 0.2, -APRON + 0.15)
  ctx.push().translate(0, 2.72, -APRON + 0.02).rotateY(Math.PI)
  ctx.box(-0.92, 0.92, -0.25, 0.25, -0.06, 0, C.steelGrey)
  ctx.card(0, 0, 0.002, 1.8, 0.45, atlas.rect[('entry' + e.letter) as SignKey], C.signWhite)
  ctx.pop()
  // landing at concourse level: slab, legs, brick parapet on the outer sides, white posts, flat roof
  const lx0 = -hw - 0.3,
    lx1 = hw + 0.3
  ctx.box(lx0, lx1, H - 0.6, H, len, len + LANDING, C.concrete)
  ctx.box(lx0, lx1, H - 0.01, H, len, len + LANDING, C.stoneOut)
  for (const sx of [-1, 1]) for (const z of [len + 0.3, len + LANDING - 0.3]) ctx.box(sx * 1.5 - 0.25, sx * 1.5 + 0.25, 0, H - 0.6, z - 0.25, z + 0.25, C.concrete)
  // which local x is away from the station: the stair frame is turned when dir < 0
  const outX = s * (e.dir < 0 ? -1 : 1)
  const par = (x0: number, x1: number, z0: number, z1: number) => {
    ctx.box(x0, x1, H, H + 1.0, z0, z1, C.brick)
    ctx.box(x0 - 0.03, x1 + 0.03, H + 1.0, H + 1.06, z0 - 0.03, z1 + 0.03, C.concrete)
  }
  par(outX > 0 ? lx1 - 0.24 : lx0, outX > 0 ? lx1 : lx0 + 0.24, len, len + LANDING)
  if (e.lifts === 0) par(lx0, lx1, len + LANDING - 0.24, len + LANDING)
  else for (const sx of [-1, 1]) par(sx > 0 ? 0.8 : lx0, sx > 0 ? lx1 : -0.8, len + LANDING - 0.24, len + LANDING)
  for (const sx of [-1, 1]) for (const z of [len + 0.12, len + LANDING - 0.12]) ctx.tube(v3(sx * (hw + 0.18), H, z), v3(sx * (hw + 0.18), roofY, z), 0.06, C.steelWhiteOut, 6)
  ctx.box(lx0 - 0.25, lx1 + 0.25, roofY, roofY + 0.12, len - 0.3, len + LANDING + 0.25, C.greenOut)
  ctx.box(lx0 - 0.25, lx1 + 0.25, roofY - 0.07, roofY, len - 0.3, len + LANDING + 0.25, C.roofUnder)
  // lift tower just beyond the landing (Farmgate): door onto the landing, street door outwards
  for (let i = 0; i < e.lifts; i++) {
    const lx = (i - (e.lifts - 1) / 2) * 3.2
    const lz = len + LANDING + 0.15 + 1.4
    liftShaft(ctx, lx, lz, 0, H + 3.6, [
      { y: 0, yaw: 0 },
      { y: H, yaw: Math.PI },
    ], C.brick, { door: atlas.rect.liftDoor, sign: atlas.rect.lift }, 2.6, 2.8)
    // concrete corners and a cap (aer009)
    for (const cx of [-1, 1]) for (const cz of [-1, 1]) ctx.box(lx + cx * 1.3 - 0.18, lx + cx * 1.3 + 0.18, 0, H + 3.75, lz + cz * 1.4 - 0.18, lz + cz * 1.4 + 0.18, C.concrete)
    ctx.box(lx - 1.5, lx + 1.5, H + 3.6, H + 3.9, lz - 1.6, lz + 1.6, C.greenOut)
  }
  ctx.pop()

  // footbridge from the landing to the concourse door: brick parapet band, white posts, flat roof
  const xa = s * (d.half + 0.06),
    xb = s * (stairX - hw - 0.3)
  const lo = Math.min(xa, xb),
    hi = Math.max(xa, xb)
  const y = d.yConcourse
  const top = DOOR_TOP + 0.15
  ctx.box(lo, hi, y - 0.7, y, e.z - BRIDGE_W / 2, e.z + BRIDGE_W / 2, C.concrete)
  ctx.box(lo, hi, y - 0.01, y, e.z - BRIDGE_W / 2 + 0.25, e.z + BRIDGE_W / 2 - 0.25, C.stoneOut)
  ctx.box(lo, hi, y - 1.25, y - 0.7, e.z - 0.3, e.z + 0.3, C.steelWhiteOut)
  for (const sz of [-1, 1]) {
    const z = e.z + sz * (BRIDGE_W / 2 - 0.12)
    ctx.box(lo, hi, y, y + 1.0, z - 0.12, z + 0.12, C.brick)
    ctx.box(lo, hi, y + 1.0, y + 1.06, z - 0.15, z + 0.15, C.concrete)
    for (let x = lo + 0.3; x <= hi - 0.2; x += 1.8) ctx.tube(v3(x, y + 1.0, z), v3(x, top, z), 0.06, C.steelWhiteOut, 6)
    ctx.tube(v3(lo, y + 1.35, z - sz * 0.05), v3(hi, y + 1.35, z - sz * 0.05), 0.025, C.stainlessOut, 6)
  }
  ctx.box(lo, hi, top, top + 0.12, e.z - BRIDGE_W / 2 - 0.3, e.z + BRIDGE_W / 2 + 0.3, C.greenOut)
  ctx.box(lo, hi, top - 0.07, top, e.z - BRIDGE_W / 2 - 0.3, e.z + BRIDGE_W / 2 + 0.3, C.roofUnder)
}

export function entrances(ctx: Ctx, spec: StationSpec, atlas: SignAtlas) {
  for (const e of spec.entrances) entrance(ctx, spec, atlas, e)
}

export const ENTRANCE = { STAIR_X, STAIR_W, APRON, LANDING }
