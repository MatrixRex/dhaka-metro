// Vertical circulation parts: stair flights, escalators, lift shafts, and the set that links
// concourse and platform (stair beside escalators in one well, as in the Agargaon platform-stair
// photo and int025/int045/int081).
import { Ctx, MOVE, lit, v3, type Style } from './geom'
import { STEP_PITCH } from './materials'
import { C } from './kit'
import type { Circulation, StationSpec } from './types'

const ESC_W = 1.65
const ESC_ANGLE = Math.PI / 6
const ESC_LANDING = 1.6

export function rise(spec: StationSpec) {
  return spec.dims.yPlatform - spec.dims.yConcourse
}

/** Along-line length of a concourse → platform set. */
export function setLength(spec: StationSpec) {
  return ESC_LANDING * 2 + rise(spec) / Math.tan(ESC_ANGLE)
}
export function setWidth(c: Circulation) {
  return c.stairWidth + c.escalators * ESC_W
}

/** Openings through the deck and platform: wells over the upper part of each set, lift shafts. */
export function wellRects(spec: StationSpec) {
  const out: { x0: number; x1: number; z0: number; z1: number }[] = []
  const len = setLength(spec)
  for (const c of spec.circulation) {
    const w = setWidth(c) / 2 + 0.15
    const a = c.z + c.dir * 6.3,
      b = c.z + c.dir * (len + 0.05)
    out.push({ x0: c.x - w, x1: c.x + w, z0: Math.min(a, b), z1: Math.max(a, b) })
  }
  for (const l of spec.platformLifts) out.push({ x0: l.x - 1.3, x1: l.x + 1.3, z0: l.z - 1.4, z1: l.z + 1.4 })
  return out
}

/** Extrudes a side profile given in (z, y) across x0..x1. */
export function side(ctx: Ctx, prof: [number, number][], x0: number, x1: number, s: Style, smooth = false) {
  ctx.push().rotateY(-Math.PI / 2)
  ctx.prism(prof, -x1, -x0, s, { smooth })
  ctx.pop()
}

/** Glass panel in the plane x = const through points (z, y), split into convex quads along a band. */
function bandGlass(ctx: Ctx, x: number, line: [number, number][], h0: number, h1: number, s: Style = C.glass) {
  for (let i = 0; i < line.length - 1; i++) {
    const [za, ya] = line[i],
      [zb, yb] = line[i + 1]
    ctx.quad(v3(x, ya + h0, za), v3(x, yb + h0, zb), v3(x, yb + h1, zb), v3(x, ya + h1, za), s, 'glass')
  }
}

/**
 * A straight stair flight with optional mid landing, rising along +z from local origin.
 * Returns the end z. Treads granite, dark nosing strips, stringers, handrails.
 */
export function stairRun(
  ctx: Ctx,
  o: { x0: number; x1: number; height: number; going?: number; maxFlight?: number; landing?: number; tread?: Style; rails?: 'both' | 'left' | 'right' | 'none'; walls?: boolean; outdoor?: boolean },
) {
  const going = o.going ?? 0.3
  const n = Math.max(1, Math.round(o.height / 0.155))
  const r = o.height / n
  const flights = Math.ceil(n / (o.maxFlight ?? 28))
  const per = Math.ceil(n / flights)
  const landing = o.landing ?? 1.8
  const tread = o.tread ?? C.floor
  const nosing = o.outdoor ? C.yellowMark : C.rubber
  let z = 0,
    y = 0,
    done = 0
  const line: [number, number][] = [[0, 0]]
  for (let f = 0; f < flights; f++) {
    const k = Math.min(per, n - done)
    for (let i = 0; i < k; i++) {
      const top = y + r * (i + 1)
      const z0 = z + i * going,
        z1 = z0 + going
      ctx.box(o.x0, o.x1, top - r - 0.12, top, z0, z1 + (i === k - 1 ? 0 : 0.01), tread, 'ny')
      ctx.box(o.x0 + 0.05, o.x1 - 0.05, top - 0.004, top + 0.006, z0, z0 + 0.05, nosing)
    }
    // flight soffit
    const zEnd = z + (k - 1) * going
    side(ctx, [[z, y - 0.25], [zEnd + going, y + k * r - 0.25], [zEnd + going, y + k * r - 0.45], [z, y - 0.45]], o.x0, o.x1, tread.lit ? C.concreteIn : C.concrete)
    y += k * r
    z = zEnd + going
    line.push([z, y])
    done += k
    if (done < n) {
      ctx.box(o.x0, o.x1, y - 0.45, y, z, z + landing, tread)
      z += landing
      line.push([z, y])
    }
  }
  // handrails at 0.9 m over the pitch line
  const rail = (x: number) => {
    const pts = line.map(([zz, yy]) => v3(x, yy + 0.92, zz))
    ctx.pipe(pts, 0.025, o.outdoor ? C.stainlessOut : C.stainless, 6)
    for (let i = 0; i < line.length - 1; i++) {
      const [za, ya] = line[i],
        [zb, yb] = line[i + 1]
      const steps = Math.max(1, Math.round(Math.hypot(zb - za, yb - ya) / 1.5))
      for (let s = 0; s <= steps; s++) {
        const t = s / steps
        const zz = za + (zb - za) * t,
          yy = ya + (yb - ya) * t
        ctx.tube(v3(x, yy, zz), v3(x, yy + 0.92, zz), 0.02, o.outdoor ? C.stainlessOut : C.stainless, 5, false)
      }
    }
  }
  const rails = o.rails ?? 'both'
  if (rails === 'both' || rails === 'left') rail(o.x0 + 0.06)
  if (rails === 'both' || rails === 'right') rail(o.x1 - 0.06)
  if (o.walls) for (const x of [o.x0, o.x1]) bandGlass(ctx, x, line, 0.12, 0.95)
  return { length: z, line }
}

/** Flat run of steps between each comb plate and the curve to the incline. */
const ESC_FLAT = 0.8

/**
 * One escalator rising along +z from the local origin, x centred on `x`. `running`: 1 up, -1 down.
 * The steps are one strip of identical blocks on the 'move' material: the shader slides them along
 * the chain path (materials.ts, MOVE_PARS) by the shared escShift uniform. They come out from
 * under the lower comb plate, run flat for ESC_FLAT, climb, run flat again and slide under the
 * upper plate, where the chain wraps round while hidden.
 */
export function escalator(ctx: Ctx, x: number, height: number, outdoor = false, running: 1 | -1 = 1) {
  const run = height / Math.tan(ESC_ANGLE)
  const L = ESC_LANDING
  const total = L * 2 + run
  const body = outdoor ? C.stainlessOut : C.stainless
  // in the street nothing is under the station's lights
  const step = outdoor ? lit(C.steelGrey, 0) : C.steelGrey
  const rubber = outdoor ? lit(C.rubber, 0) : C.rubber
  const glass = outdoor ? lit(C.glass, 0) : C.glass
  const x0 = x - ESC_W / 2,
    x1 = x + ESC_W / 2
  // truss body and cladding (stainless underside, int045/int081)
  side(ctx, [[0, 0], [L, 0], [L + run, height], [total, height], [total, height - 1.1], [L + run + 0.8, height - 1.1], [L + 0.4, -1.0], [0, -1.0]], x0, x1, body)
  // steps: dark aluminium with yellow demarcation (int044). Each block is authored about its
  // nosing point on the chain (tread back to -z, riser at the back), placed by the shader.
  const ix0 = x - 0.5,
    ix1 = x + 0.5
  const chain = Math.ceil((2.4 + 2 * height) / STEP_PITCH - 1e-3)
  for (let i = 0; i < chain; i++)
    ctx.moving(x, 0, 0, MOVE.step, [i * STEP_PITCH, running, height], () => {
      ctx.box(-0.5, 0.5, -0.23, 0.02, -STEP_PITCH, 0, step, 'ny')
      ctx.box(-0.5, 0.5, 0.02, 0.025, -STEP_PITCH, -STEP_PITCH + 0.04, C.yellowMark, 'ny')
    })
  // comb plates at the landings: the steps pass under them
  ctx.box(ix0 - 0.1, ix1 + 0.1, -0.02, 0.03, 0, L - ESC_FLAT, body)
  ctx.box(ix0 - 0.1, ix1 + 0.1, height - 0.02, height + 0.03, L + run + ESC_FLAT, total, body)
  // yellow comb edges
  ctx.box(ix0, ix1, 0.03, 0.036, L - ESC_FLAT - 0.12, L - ESC_FLAT, C.yellowMark)
  ctx.box(ix0, ix1, height + 0.03, height + 0.036, L + run + ESC_FLAT, L + run + ESC_FLAT + 0.12, C.yellowMark)
  // skirts and decks either side, glass balustrades, rubber handrails
  const line: [number, number][] = [
    [0.4, 0],
    [L, 0],
    [L + run, height],
    [total - 0.4, height],
  ]
  for (const s of [-1, 1]) {
    const sx = x + s * 0.62
    side(ctx, [[0.2, 0], [L, 0], [L + run, height], [total - 0.2, height], [total - 0.2, height + 0.18], [L + run, height + 0.18], [L, 0.18], [0.2, 0.18]], Math.min(sx, sx + s * 0.18), Math.max(sx, sx + s * 0.18), body)
    bandGlass(ctx, sx + s * 0.09, line, 0.18, 0.92, glass)
    const hr = [v3(sx + s * 0.09, 0.85, 0.1), ...line.map(([z, y]) => v3(sx + s * 0.09, y + 0.97, z)), v3(sx + s * 0.09, height + 0.85, total - 0.1)]
    ctx.pipe(hr, 0.045, rubber, 6)
  }
}

/** Lift shaft from y0 to y1 at (x, z); doors on the faces given as yaw angles at each stop. */
export function liftShaft(ctx: Ctx, x: number, z: number, y0: number, y1: number, stops: { y: number; yaw: number }[], clad: Style, rect: { door: [number, number, number, number]; sign?: [number, number, number, number] }, w = 2.4, d = 2.6) {
  ctx.box(x - w / 2, x + w / 2, y0, y1, z - d / 2, z + d / 2, clad)
  ctx.box(x - w / 2 - 0.05, x + w / 2 + 0.05, y1, y1 + 0.15, z - d / 2 - 0.05, z + d / 2 + 0.05, C.concreteDark)
  for (const st of stops) {
    ctx.at(x, st.y, z, st.yaw, () => {
      const f = (Math.abs(Math.sin(st.yaw)) > 0.5 ? w : d) / 2 + 0.01
      // stainless portal and door leaves
      ctx.box(-0.75, 0.75, 0, 2.35, f, f + 0.06, C.stainless)
      ctx.card(0, 1.08, f + 0.065, 1.1, 2.1, rect.door, C.signWhite)
      if (rect.sign) ctx.card(0, 2.62, f + 0.02, 0.9, 0.22, rect.sign, C.signWhite)
      ctx.box(0.85, 1.0, 1.0, 1.35, f, f + 0.04, C.stainless)
    })
  }
}

/** Concourse → platform set: stair beside escalators, balustrades around the platform well. */
export function circulationSet(ctx: Ctx, spec: StationSpec, c: Circulation) {
  const d = spec.dims
  const H = rise(spec)
  const W = setWidth(c)
  const len = setLength(spec)
  ctx.push().translate(c.x, d.yConcourse, c.z)
  if (c.dir < 0) ctx.rotateY(Math.PI)
  // Rotating half a turn mirrors x; keep the stair on its requested side of the set.
  const stairSide = c.dir < 0 ? -c.stairSide : c.stairSide
  let x = -W / 2
  const parts: ('stair' | 'esc')[] = []
  for (let i = 0; i < c.escalators; i++) parts.push('esc')
  if (stairSide < 0) parts.unshift('stair')
  else parts.push('stair')
  let esc = 0
  for (const p of parts) {
    if (p === 'stair') {
      // align the stair's top step with the escalators' top landing
      const n = Math.max(1, Math.round(H / 0.155))
      const sLen = n * 0.3 + (Math.ceil(n / 28) - 1) * 1.6
      ctx.push().translate(0, 0, Math.max(0, len - sLen))
      stairRun(ctx, { x0: x + 0.08, x1: x + c.stairWidth - 0.08, height: H, maxFlight: 28, landing: 1.6, rails: 'both', walls: false })
      ctx.pop()
      x += c.stairWidth
    } else {
      escalator(ctx, x + ESC_W / 2, H, false, c.running?.[esc++] ?? 1)
      x += ESC_W
    }
  }
  // Platform well: glass balustrade on three sides (int050/int051), stainless cap rail.
  const wz0 = 6.3,
    wz1 = len
  const y = H
  const hw = W / 2 + 0.15
  for (const s of [-1, 1]) {
    ctx.quad(v3(s * hw, y, wz0), v3(s * hw, y, wz1 - 1.2), v3(s * hw, y + 1.1, wz1 - 1.2), v3(s * hw, y + 1.1, wz0), C.glass, 'glass')
    ctx.box(s * hw - 0.04, s * hw + 0.04, y + 1.08, y + 1.14, wz0, wz1 - 1.2, C.stainless)
    ctx.box(s * hw - 0.08, s * hw + 0.08, y, y + 0.1, wz0, wz1 - 1.2, C.stainless)
  }
  ctx.quad(v3(hw, y, wz0), v3(-hw, y, wz0), v3(-hw, y + 1.1, wz0), v3(hw, y + 1.1, wz0), C.glass, 'glass')
  ctx.box(-hw, hw, y + 1.08, y + 1.14, wz0 - 0.04, wz0 + 0.04, C.stainless)
  ctx.box(-hw, hw, y, y + 0.1, wz0 - 0.08, wz0 + 0.08, C.stainless)
  // well lining: the slab edge seen from below
  ctx.box(-hw, hw, d.yDeckBottom - d.yConcourse - 0.01, y - 0.06, wz0 - 0.05, wz0, C.concreteIn)
  ctx.pop()
}
