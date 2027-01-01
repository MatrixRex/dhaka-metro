// Platform level: track slab, platform bodies, half-height platform screen doors with posters
// (int014, platform-5, platform-21), tactile strips, benches (int000, int089), hanging clocks and
// LED boards (platform-5, platform-10), roundel name signs, wayfinding, bins, end rooms with
// toilets and staff rooms (int008, int019, platform-10), lifts. No fans on the platforms.
import { Ctx, MOVE, rectMinus, v3 } from './geom'
import { C } from './kit'
import type { StationSpec } from './types'
import type { SignAtlas } from './signs'
import { liftShaft, wellRects } from './vertical'
import { hangTop, lightingTruss, nearestRafter } from './roof'

// Hanging heights above the platform floor, from int002, int017, int019 with people for scale.
const CLOCK_Y = 3.4,
  LED_Y = 3.2,
  SIGN_Y = 3.1
/** Underside of the lighting truss (roof.ts, lightingTruss). */
const TRUSS_BOTTOM = 6.05

const CAR = 20,
  DOORS = [3.25, 7.75, 12.25, 16.75]

/** Door centres along the platform for a six-car train stopped with its front at z = -60. */
export function doorCentres() {
  const out: number[] = []
  for (let c = 0; c < 6; c++) for (const d of DOORS) out.push(-60 + c * CAR + d)
  return out
}

/** Track slab, rails on plinths, baseplates. */
export function trackway(ctx: Ctx, t: number, y0: number, z0: number, z1: number) {
  ctx.box(t - 1.3, t + 1.3, y0, -0.26, z0, z1, C.trackBed)
  for (const s of [-1, 1]) {
    const r = t + s * 0.7175
    ctx.box(r - 0.25, r + 0.25, -0.26, -0.18, z0, z1, C.trackBed, 'ny')
    ctx.box(r - 0.075, r + 0.075, -0.17, -0.15, z0, z1, C.railSteel, 'ny')
    ctx.box(r - 0.012, r + 0.012, -0.15, -0.05, z0, z1, C.rust, 'ny')
    ctx.box(r - 0.036, r + 0.036, -0.05, 0, z0, z1, C.railSteel, 'ny')
    for (let z = z0 + 0.4; z < z1; z += 2.25) ctx.box(r - 0.17, r + 0.17, -0.18, -0.15, z - 0.1, z + 0.1, C.black, 'ny')
  }
  // drain channel between the plinths
  ctx.box(t - 0.3, t + 0.3, -0.265, -0.26, z0, z1, C.concreteDark, 'ny')
}

/** Half-height screen doors along one platform edge. `face` points to the track. */
function screenDoors(ctx: Ctx, atlas: SignAtlas, xEdge: number, face: number, zMax: number) {
  const y = 1.09
  const xf = xEdge - face * 0.1 // track-side face
  const xb = xEdge - face * 0.24 // platform-side face
  const X = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const
  const [px0, px1] = X(xf, xb)
  const doors = doorCentres()
  const ads = [atlas.rect.ad0, atlas.rect.ad1, atlas.rect.ad2, atlas.rect.ad3]
  let k = 0
  const fixed = (za: number, zb: number) => {
    if (zb - za < 0.05) return
    ctx.box(px0, px1, y, y + 1.5, za, zb, C.stainless)
    ctx.box(px0 - 0.02, px1 + 0.02, y + 1.5, y + 1.56, za, zb, C.stainless)
    // poster on the platform side, glass panel on long runs (int014)
    const w = zb - za - 0.2
    if (w > 0.6) {
      const zc = (za + zb) / 2
      ctx.push().translate(xb - face * 0.005, y + 0.78, zc).rotateY(face > 0 ? -Math.PI / 2 : Math.PI / 2)
      ctx.card(0, 0, 0, w, 1.2, ads[k++ % 4], C.signWhite)
      ctx.pop()
    }
  }
  let z = -zMax
  for (const dc of doors) {
    const a = dc - 1.0,
      b = dc + 1.0
    fixed(z, a - 0.35)
    // control posts either side of the door, with the amber status lamp on top
    for (const [p0, p1] of [
      [a - 0.35, a],
      [b, b + 0.35],
    ]) {
      ctx.box(Math.min(xf, xb - face * 0.3), Math.max(xf, xb - face * 0.3), y, y + 1.62, p0, p1, C.stainless)
      ctx.box(xb - face * 0.2 - 0.05, xb - face * 0.2 + 0.05, y + 1.62, y + 1.7, (p0 + p1) / 2 - 0.05, (p0 + p1) / 2 + 0.05, C.lamp)
    }
    // two sliding leaves: stainless frame with a glazed window
    for (const [la, lb] of [
      [a, dc],
      [dc, b],
    ]) {
      const cx = (px0 + px1) / 2
      ctx.box(cx - 0.035, cx + 0.035, y + 0.05, y + 1.5, la + 0.01, la + 0.12, C.stainless)
      ctx.box(cx - 0.035, cx + 0.035, y + 0.05, y + 1.5, lb - 0.12, lb - 0.01, C.stainless)
      ctx.box(cx - 0.035, cx + 0.035, y + 0.05, y + 0.35, la, lb, C.stainless)
      ctx.box(cx - 0.035, cx + 0.035, y + 1.38, y + 1.5, la, lb, C.stainless)
      ctx.quad(v3(cx, y + 0.35, la + 0.12), v3(cx, y + 0.35, lb - 0.12), v3(cx, y + 1.38, lb - 0.12), v3(cx, y + 1.38, la + 0.12), C.glassDark, 'glass')
    }
    // threshold
    ctx.box(Math.min(xEdge, xb), Math.max(xEdge, xb), y, y + 0.01, a, b, C.stainless)
    z = b + 0.35
  }
  fixed(z, zMax)
  // end returns
  for (const e of [-1, 1]) ctx.box(Math.min(xf, xb - face * 1.2), Math.max(xf, xb - face * 1.2), y, y + 1.56, e * zMax - 0.06, e * zMax + 0.06, C.stainless)
}

function bench(ctx: Ctx, x: number, z: number, along: boolean) {
  ctx.solid(() => benchNow(ctx, x, z, along))
}
function benchNow(ctx: Ctx, x: number, z: number, along: boolean) {
  const y = 1.09
  ctx.at(x, y, z, along ? 0 : Math.PI / 2, () => {
    for (const s of [-1, 1]) ctx.box(-0.22, 0.22, 0, 0.4, s * 0.75 - 0.15, s * 0.75 + 0.15, C.plaster)
    ctx.box(-0.27, 0.27, 0.4, 0.47, -1.05, 1.05, C.stone)
  })
}

/**
 * Two-faced clock on a rod. The hands are moving geometry: each face gets its own set, turned
 * clockwise as seen from that side by the shared hand angles (materials.ts, setTime).
 */
function hangingClock(ctx: Ctx, atlas: SignAtlas, x: number, z: number, y: number, top: number) {
  ctx.tube(v3(x, y + 0.3, z), v3(x, top, z), 0.03, C.steelGrey, 6, false)
  ctx.tube(v3(x, y, z - 0.06), v3(x, y, z + 0.06), 0.33, C.black, 20)
  ctx.disc(x, y, z + 0.065, 0.3, atlas.rect.clock, C.signWhite)
  ctx.disc(x, y, z - 0.065, 0.3, atlas.rect.clock, C.signWhite, 'sign', 24, true)
  for (const face of [0, Math.PI]) {
    // hand: [kind, length, tail, width, z in front of the face]
    for (const [kind, len, tail, w, dz] of [
      [MOVE.hour, 0.135, 0.03, 0.022, 0.071],
      [MOVE.minute, 0.205, 0.035, 0.014, 0.078],
      [MOVE.second, 0.215, 0.06, 0.005, 0.085],
    ])
      ctx.moving(x, y, z, kind, [0, 0, 0], () => ctx.box(-w / 2, w / 2, -tail, len, dz, dz + 0.005, kind === MOVE.second ? C.red : C.black, 'nz'), face)
    // centre cap, still
    ctx.push().translate(x, y, z).rotateY(face)
    ctx.tube(v3(0, 0, 0.066), v3(0, 0, 0.092), 0.012, C.black, 8)
    ctx.pop()
  }
}

/** LED departure board hanging on two rods, readable from both directions. */
function ledBoard(ctx: Ctx, atlas: SignAtlas, x: number, z: number, y: number, top: number, north: boolean) {
  const w = 1.9,
    h = 0.32
  ctx.box(x - w / 2 - 0.05, x + w / 2 + 0.05, y - h / 2 - 0.05, y + h / 2 + 0.05, z - 0.1, z + 0.1, C.black)
  ctx.card(x, y, z + 0.102, w, h, north ? atlas.rect.ledNorth : atlas.rect.ledSouth, C.signWhite, 'glow')
  ctx.push().translate(x, y, z - 0.102).rotateY(Math.PI)
  ctx.card(0, 0, 0, w, h, north ? atlas.rect.ledSouth : atlas.rect.ledNorth, C.signWhite, 'glow')
  ctx.pop()
  // hanger frame: two rods and a cross bar under the truss's bottom chord
  for (const s of [-1, 1]) ctx.tube(v3(x + s * 0.7, y + h / 2, z), v3(x + s * 0.7, top - 0.03, z), 0.02, C.steelGrey, 5, false)
  ctx.box(x - 0.73, x + 0.73, top - 0.08, top - 0.02, z - 0.03, z + 0.03, C.steelGrey)
}

/** Hanging wayfinding board (green on white), readable both ways, on rods up to the roof steel. */
function hangingSign(ctx: Ctx, spec: StationSpec, rect: [number, number, number, number], back: [number, number, number, number], x: number, z: number, y: number, w = 2.4) {
  const h = w / 5
  ctx.box(x - w / 2 - 0.03, x + w / 2 + 0.03, y - h / 2 - 0.03, y + h / 2 + 0.03, z - 0.06, z + 0.06, C.steelGrey)
  ctx.card(x, y, z + 0.062, w, h, rect, C.signWhite)
  ctx.push().translate(x, y, z - 0.062).rotateY(Math.PI)
  ctx.card(0, 0, 0, w, h, back, C.signWhite)
  ctx.pop()
  for (const s of [-1, 1]) ctx.tube(v3(x + s * w * 0.35, y + h / 2, z), v3(x + s * w * 0.35, hangTop(spec, x + s * w * 0.35, z), z), 0.015, C.steelGrey, 4, false)
}

/**
 * The station name sign (platform photo, Uttara North; the same line-wide): a flat dark green ring
 * on a wide dark post, with a white capsule plate through it that stands proud of both faces and
 * reaches well past the ring either side. Reads from both sides.
 */
const SIGN = { y: 2.0, outer: 0.72, inner: 0.555, ring: 0.045, w: 1.95, h: 0.58, plate: 0.07 }

function roundel(ctx: Ctx, atlas: SignAtlas, x: number, z: number, yaw: number) {
  ctx.solid(() => roundelNow(ctx, atlas, x, z, yaw))
}
function roundelNow(ctx: Ctx, atlas: SignAtlas, x: number, z: number, yaw: number) {
  const { y, outer, inner, ring, w, h, plate } = SIGN
  ctx.at(x, 1.09, z, yaw, () => {
    const buf = ctx.buf('surface')
    // a smooth wall from z = -d to d along a closed outline of [x, y, nx, ny]
    const wall = (line: number[][], d: number, s: typeof C.signWhite) => {
      line.forEach(([ax, ay, anx, any], i) => {
        const [bx, by, bnx, bny] = line[(i + 1) % line.length]
        const at = buf.count
        const na = ctx.worldDir(v3(anx, any, 0)),
          nb = ctx.worldDir(v3(bnx, bny, 0))
        buf.vert(ctx.world(ax, ay, -d), na, 0, 0, s)
        buf.vert(ctx.world(bx, by, -d), nb, 0.1, 0, s)
        buf.vert(ctx.world(bx, by, d), nb, 0.1, 2 * d, s)
        buf.vert(ctx.world(ax, ay, d), na, 0, 2 * d, s)
        buf.idx.push(at, at + 1, at + 2, at, at + 2, at + 3)
      })
    }
    // the ring: two flat faces and the walls round and inside it
    const n = 48
    const at = (r: number, i: number) => [Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r] as const
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [at(inner, i), at(outer, i), at(outer, i + 1), at(inner, i + 1)]
      ctx.poly([a, b, c, d].map(([px, py]) => v3(px, py, ring)), C.signRing)
      ctx.poly([d, c, b, a].map(([px, py]) => v3(px, py, -ring)), C.signRing)
    }
    const circle = (r: number, out: 1 | -1) =>
      Array.from({ length: n }, (_, i) => {
        const k = out > 0 ? i : n - i
        const [px, py] = at(r, k)
        return [px, py, (out * px) / r, (out * (py - y)) / r]
      })
    wall(circle(outer, 1), ring, C.signRing)
    wall(circle(inner, -1), ring, C.signRing)
    // the capsule plate: outline counter-clockwise, its two faces from the sign atlas
    const m = 18
    const pill = [1, -1].flatMap((side) =>
      Array.from({ length: m + 1 }, (_, i) => {
        const a = -Math.PI / 2 + (i / m) * Math.PI + (side > 0 ? 0 : Math.PI)
        const nx = Math.cos(a),
          ny = Math.sin(a)
        return [side * (w / 2 - h / 2) + (nx * h) / 2, y + (ny * h) / 2, nx, ny]
      }),
    )
    wall(pill, plate, C.signWhite)
    const [u0, v0, u1, v1] = atlas.rect.roundel
    for (const f of [1, -1]) {
      const pts = f > 0 ? pill : [...pill].reverse()
      const uv = pts.flatMap(([px, py]) => [u0 + (0.5 + (f * px) / w) * (u1 - u0), v0 + (0.5 + (py - y) / h) * (v1 - v0)])
      ctx.poly(
        pts.map(([px, py]) => v3(px, py, f * plate)),
        C.signWhite,
        'sign',
        uv,
        1,
      )
    }
    // post up into the ring, base plate, bolts
    ctx.box(-0.105, 0.105, 0, y - inner, -0.035, 0.035, C.signPost, 'ny')
    ctx.box(-0.17, 0.17, 0, 0.025, -0.1, 0.1, C.signPost, 'ny')
    for (const bx of [-0.135, 0.135]) for (const bz of [-0.07, 0.07]) ctx.tube(v3(bx, 0.025, bz), v3(bx, 0.045, bz), 0.016, C.stainless, 8)
    for (const by of [y - outer - 0.06, y - outer - 0.14, y - outer - 0.22]) for (const f of [-1, 1]) ctx.tube(v3(0, by, f * 0.035), v3(0, by, f * 0.043), 0.011, C.stainless, 8)
  })
}

function bin(ctx: Ctx, x: number, z: number) {
  ctx.solid(() => binNow(ctx, x, z))
}
function binNow(ctx: Ctx, x: number, z: number) {
  ctx.tube(v3(x, 1.09, z), v3(x, 1.95, z), 0.2, C.stainless, 10)
  ctx.tube(v3(x, 1.95, z), v3(x, 2.0, z), 0.16, C.black, 10)
}

/** A block of rooms at a platform end: tiled walls, doors, signs, a fire hose cabinet. */
function endRooms(ctx: Ctx, atlas: SignAtlas, x0: number, x1: number, zNear: number, zFar: number, toilets: boolean) {
  const y = 1.09,
    h = 3.4
  const e = Math.sign(zNear)
  ctx.box(x0, x1, y, y + h, Math.min(zNear, zFar), Math.max(zNear, zFar), C.tile)
  ctx.box(x0 - 0.05, x1 + 0.05, y + h, y + h + 0.25, Math.min(zNear, zFar) - 0.05, Math.max(zNear, zFar) + 0.05, C.plaster)
  // doors and signs on the face towards the platform
  const w = x1 - x0
  const n = Math.max(1, Math.floor(w / 3))
  for (let i = 0; i < n; i++) {
    const xc = x0 + (w * (i + 0.5)) / n
    const zf = zNear - e * 0.01
    ctx.box(xc - 0.55, xc + 0.55, y, y + 2.2, Math.min(zf, zf - e * 0.05), Math.max(zf, zf - e * 0.05), toilets && i === 0 ? C.steelGrey : C.red)
    ctx.box(xc - 0.62, xc + 0.62, y + 2.2, y + 2.28, Math.min(zf, zf - e * 0.06), Math.max(zf, zf - e * 0.06), C.stainless)
    if (toilets && i === 0) {
      ctx.push().translate(xc, y + 2.75, zf - e * 0.02)
      if (e > 0) ctx.rotateY(Math.PI)
      ctx.card(0, 0, 0, 1.6, 0.42, atlas.rect.toilet, C.signWhite)
      ctx.pop()
    }
  }
  // fire hose reel cabinet (int076, int091)
  ctx.push().translate(x1 - 0.8, y + 1.0, zNear - e * 0.03)
  if (e > 0) ctx.rotateY(Math.PI)
  ctx.box(-0.45, 0.45, -1.0, 0.9, 0, 0.06, C.red)
  ctx.pop()
}

export function platformLevel(ctx: Ctx, spec: StationSpec, atlas: SignAtlas) {
  const d = spec.dims
  const L2 = d.length / 2
  const P = d.platformHalf
  ctx.group = 'platform'
  const holes = wellRects(spec)
  // track on the deck, the full length of the box
  for (const t of spec.tracks) trackway(ctx, t, d.yDeck, -L2 - 0.2, L2 + 0.2)
  // walkway finish between the track slabs and the parapets
  for (const p of spec.platforms) {
    for (const r of rectMinus(p.x0, p.x1, -L2 + 0.3, L2 - 0.3, holes)) {
      ctx.box(r.x0, r.x1, d.yDeck, d.yPlatform - 0.05, r.z0, r.z1, C.concrete, 'py')
      ctx.box(r.x0, r.x1, d.yPlatform - 0.05, d.yPlatform, r.z0, r.z1, C.floor, 'ny')
    }
    // stone coping and warning tiles behind the screen doors
    for (const e of p.edges) {
      const xe = e > 0 ? p.x1 : p.x0
      ctx.box(Math.min(xe, xe - e * 0.32), Math.max(xe, xe - e * 0.32), d.yPlatform, d.yPlatform + 0.004, -P, P, C.stone)
      ctx.box(Math.min(xe - e * 0.5, xe - e * 1.1), Math.max(xe - e * 0.5, xe - e * 1.1), d.yPlatform, d.yPlatform + 0.006, -P + 0.5, P - 0.5, C.tactile)
      screenDoors(ctx, atlas, xe, e, P)
    }
  }

  // furniture along each platform
  const busy = (z: number, x: number) => holes.some((h) => z > h.z0 - 1.5 && z < h.z1 + 1.5 && x > h.x0 - 1 && x < h.x1 + 1)
  for (const p of spec.platforms) {
    const xc = (p.x0 + p.x1) / 2
    const towardTrack = p.edges[0]
    // seating and bins on the centre line (island) or the outer half (side)
    const xs = spec.kind === 'island' ? [xc] : [xc - towardTrack * 0.9]
    for (const x of xs)
      for (let z = -56; z <= 56; z += 8) {
        if (busy(z, x)) continue
        bench(ctx, x, z, true)
        if (z % 16 === 0) bin(ctx, x + 0.6, z + 1.6)
      }
    // roundels near the platform ends and middle
    for (const z of [-50, -34, 34, 50]) if (!busy(z, xc)) roundel(ctx, atlas, xc, z, Math.PI / 2)
    // lighting trusses over the waiting area beside each edge
    for (const e of p.edges) {
      const xe = e > 0 ? p.x1 : p.x0
      lightingTruss(ctx, spec, xe - e * 1.3, -P, P)
      // departure boards hanging from the lighting truss
      for (const z of [-46, -14, 18, 50]) ledBoard(ctx, atlas, xe - e * 1.3, z, d.yPlatform + LED_Y, TRUSS_BOTTOM, (e > 0) === (spec.kind === 'island'))
      // side platforms: clocks hang from the truss too (int017)
      if (spec.kind !== 'island') for (const z of [-30, 30]) hangingClock(ctx, atlas, xe - e * 1.3, z, d.yPlatform + CLOCK_Y, TRUSS_BOTTOM)
    }
    // island: clocks on the centre line, hung from a rafter
    if (spec.kind === 'island')
      for (const z0 of [-30, 30]) {
        const z = nearestRafter(spec, z0)
        hangingClock(ctx, atlas, xc, z, d.yPlatform + CLOCK_Y, hangTop(spec, xc, z))
      }
    // wayfinding past the top of the stair wells, hung from the nearest rafter
    for (const c of spec.circulation)
      if (c.x >= p.x0 - 0.1 && c.x <= p.x1 + 0.1) {
        const zTop = c.z + c.dir * 17.5
        hangingSign(ctx, spec, atlas.rect.exit, atlas.rect.lift, xc, nearestRafter(spec, zTop + c.dir * 3), d.yPlatform + SIGN_Y, Math.min(2.6, p.x1 - p.x0 - 1))
      }
    // end rooms: toilets at the north end, staff and plant rooms at the south end
    const rx0 = p.x0 + (p.edges.includes(-1) ? 1.2 : 0.1),
      rx1 = p.x1 - (p.edges.includes(1) ? 1.2 : 0.1)
    endRooms(ctx, atlas, rx0, rx1, -P - 1, -L2 + 0.5, true)
    endRooms(ctx, atlas, rx0, rx1, P + 1, L2 - 0.5, false)
    // women-only notice on the first car's screen doors
    ctx.push().translate(xc, 2.25, -56)
    ctx.card(0, 0, 0, 0.5, 0.5, atlas.rect.women, C.signWhite, 'sign', true)
    ctx.pop()
  }

  // lifts concourse → platform, granite-clad above the platform (platform-5)
  ctx.group = 'circulation'
  for (const l of spec.platformLifts) {
    const yawTop = spec.kind === 'island' ? Math.PI : l.x < 0 ? Math.PI / 2 : -Math.PI / 2
    liftShaft(
      ctx,
      l.x,
      l.z,
      d.yConcourse,
      // lower under the shells' eave on side platforms
      d.yPlatform + (spec.roofType === 'shells' ? 3.0 : 3.8),
      [
        { y: d.yConcourse, yaw: spec.kind === 'island' ? 0 : yawTop },
        { y: d.yPlatform, yaw: yawTop },
      ],
      C.stone,
      { door: atlas.rect.liftDoor, sign: atlas.rect.lift },
    )
  }
}
