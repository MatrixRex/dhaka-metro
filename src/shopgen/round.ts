// Closed low-poly round props with wrap-around pictures: water jug, LPG cylinder, open and tied sacks.
// A `side` picture is the surface unrolled once round (bottom edge = bottom, its middle faces +z at yaw 0);
// `top` is a disc seen from above.
import type { Rect } from './assets'
import type { Builder, Look } from './build.ts'
import { KIND } from './material.ts'

type V = [number, number, number]

export interface RoundArt {
  side: Rect
  top: Rect
  /** `side` is half a turn, starting this far round the whole wrap: it goes round twice */
  half?: number
}

export interface RoundProp {
  x: number
  /** where it stands */
  y: number
  z: number
  /** width across and height */
  w: number
  h: number
  art: RoundArt
  lod: 0 | 1
  yaw?: number
  seed?: number
  look?: Look
}

/**
 * One ring of a profile, `r` out from the axis at height `y` (metres). The rest says how the band reaching it from
 * the ring below is covered: the side picture (default), its bottom edge, the top disc (`disc` is its radius) or paint.
 */
interface Ring {
  r: number
  y: number
  foot?: boolean
  disc?: number
  paint?: string
  /** height in the side picture, 0..1, instead of the distance along the profile */
  v?: number
}

interface Shape {
  x: number
  y: number
  z: number
  segments: number
  art: RoundArt
  look: Look
  squash?: number
  yaw?: number
  /** sideways lean, metres per metre of height */
  lean?: number
  /** pushes one vertex out (fraction of its radius) and up (metres) */
  wobble?: (ring: number, seg: number) => [number, number]
  /** side picture left above the profile's top, metres */
  spare?: number
}

const noise = (a: number, b: number, seed: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + seed * 37.719) * 43758.5453
  return (s - Math.floor(s)) * 2 - 1
}

const angle = (seg: number, segments: number, yaw: number) => -Math.PI + (seg / segments) * Math.PI * 2 + yaw

/** Where segment `s` of `n` starts in the side picture, and how much of it the segment takes. */
function span(art: RoundArt, s: number, n: number): [number, number] {
  if (art.half === undefined) return [s / n, 1 / n]
  const h = n / 2
  return [((((s - Math.round(art.half * n)) % h) + h) % h) / h, 1 / h]
}

const sub = (r: Rect, u0: number, v0: number, u1: number, v1: number): Rect => ({ x: r.x + r.w * u0, y: r.y + r.h * (1 - v1), w: r.w * (u1 - u0), h: r.h * (v1 - v0) })

/** A profile turned all the way round. Outward is to the right of the way the profile runs: out, up, then back in. */
function surface(b: Builder, rings: Ring[], o: Shape) {
  const n = o.segments
  const squash = o.squash ?? 1
  const yaw = o.yaw ?? 0
  const radius = Math.max(...rings.map((p) => p.r))
  const P: V[][] = rings.map((ring, i) =>
    Array.from({ length: n }, (_, s) => {
      const [out, up] = ring.r > 0 ? (o.wobble?.(i, s) ?? [0, 0]) : [0, o.wobble?.(i, 0)[1] ?? 0]
      const a = angle(s, n, yaw)
      const r = ring.r * (1 + out)
      return [o.x + Math.sin(a) * r + (o.lean ?? 0) * ring.y, o.y + ring.y + up, o.z + Math.cos(a) * r * squash]
    }),
  )
  const unit = (v: V): V => {
    const l = Math.hypot(...v) || 1
    return [v[0] / l, v[1] / l, v[2] / l]
  }
  const faces: V[][] = []
  for (let i = 0; i + 1 < rings.length; i++)
    faces.push(
      Array.from({ length: n }, (_, s) => {
        const [a, bb, c, d] = [P[i][s], P[i][(s + 1) % n], P[i + 1][(s + 1) % n], P[i + 1][s]]
        const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
        const v = [d[0] - bb[0], d[1] - bb[1], d[2] - bb[2]]
        return unit([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]])
      }),
    )
  // smooth all over: every vertex takes the average of the faces round it
  const normal = (ring: number, seg: number): V => {
    const sum: V = [0, 0, 0]
    for (const band of [ring - 1, ring]) {
      if (!faces[band]) continue
      const around = rings[ring].r > 0 ? [(seg + n - 1) % n, seg % n] : faces[band].map((_, s) => s)
      for (const s of around) for (let k = 0; k < 3; k++) sum[k] += faces[band][s][k]
    }
    return unit(sum)
  }

  const along = [0]
  for (let i = 1; i < rings.length; i++) {
    const flatBand = rings[i].foot || rings[i].disc !== undefined
    along.push(along[i - 1] + (flatBand ? 0 : Math.hypot(rings[i].r - rings[i - 1].r, rings[i].y - rings[i - 1].y)))
  }
  const total = along[along.length - 1] + (o.spare ?? 0) || 1
  const around = Math.PI * 2 * radius
  const { side, top } = o.art

  for (let i = 0; i + 1 < rings.length; i++) {
    const band = rings[i + 1]
    const look: Look = band.paint ? { ...o.look, kind: KIND.paint, uv: undefined, colour: band.paint } : { ...o.look, kind: KIND.art, uv: side }
    const white = b.white
    for (let s = 0; s < n; s++) {
      const corners = [[i, s], [i, s + 1], [i + 1, s + 1], [i + 1, s]]
      const at = corners.map(([r, c]) => P[r][c % n])
      const normals = corners.map(([r, c]) => normal(r, c % n))
      const [u0, du] = span(o.art, s, n)
      const uvs = corners.map(([r, c], k) => {
        if (band.paint) return [white.x, white.y]
        if (band.disc !== undefined) {
          const dx = (at[k][0] - o.x - (o.lean ?? 0) * rings[r].y) / band.disc
          const dz = (at[k][2] - o.z) / (band.disc * squash)
          const l = Math.max(1, Math.hypot(dx, dz))
          return [top.x + top.w * (0.5 + (dx / l) * 0.49), top.y + top.h * (0.5 + (dz / l) * 0.49)]
        }
        const v = band.foot ? (r === i ? 0.01 : 0.04) : (rings[r].v ?? along[r] / total)
        return [side.x + 0.5 + (side.w - 1) * (u0 + (c - s) * du), side.y + 0.5 + (side.h - 1) * (1 - v)]
      })
      const local = corners.map(([r, c]) => [(c / n) * around, along[r], around, total])
      for (const f of [[0, 1, 2], [0, 2, 3]]) {
        const [p, q, r] = f.map((k) => at[k])
        // the fan at a pole is one triangle a segment
        if ([[p, q], [q, r], [r, p]].some(([g, h]) => Math.hypot(g[0] - h[0], g[1] - h[1], g[2] - h[2]) < 1e-6)) continue
        b.tri(f.map((k) => at[k]), f.map((k) => normals[k]), f.map((k) => uvs[k]), f.map((k) => local[k]), look)
      }
    }
  }
}

/** A thin closed square rod. */
function rod(b: Builder, a: V, c: V, t: number, look: Look) {
  const d: V = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const l = Math.hypot(...d)
  const [dx, dy, dz] = [d[0] / l, d[1] / l, d[2] / l]
  // two half widths square to the rod, with s x u pointing along it
  const flat = Math.hypot(dx, dz)
  const s: V = flat > 1e-3 ? [(dz / flat) * (t / 2), 0, (-dx / flat) * (t / 2)] : [t / 2, 0, 0]
  const u: V = [dy * s[2] - dz * s[1], dz * s[0] - dx * s[2], dx * s[1] - dy * s[0]]
  const ring = (p: V): V[] => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [p[0] + s[0] * i + u[0] * j, p[1] + s[1] * i + u[1] * j, p[2] + s[2] * i + u[2] * j])
  const p = ring(a)
  const q = ring(c)
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    b.quad(p[i], p[j], q[j], q[i], look)
  }
  b.quad(q[0], q[1], q[2], q[3], look)
  b.quad(p[3], p[2], p[1], p[0], look)
}

/**
 * A shop jar: the painted wall turned round (contents and clear plastic together) under a two-step screw lid.
 * Height is to the top of the lid.
 */
export function jar(b: Builder, p: Omit<RoundProp, 'art'> & { wall: Rect; lid: string }) {
  const near = p.lod === 0
  const at = (r: number, y: number, extra: Partial<Ring> = {}): Ring => ({ r: r * p.w, y: y * p.h, v: y / 0.87, ...extra })
  const lid = (r: number, y: number): Ring => at(r, y, { paint: p.lid, v: 1 })
  const wall = near
    ? [at(0, 0.008), at(0.45, 0, { foot: true }), at(0.5, 0.05), at(0.5, 0.64), at(0.47, 0.73), at(0.39, 0.81), at(0.33, 0.845), at(0.33, 0.87)]
    : [at(0, 0), at(0.46, 0, { foot: true }), at(0.5, 0.06), at(0.5, 0.66), at(0.34, 0.85)]
  const top = near ? [lid(0.39, 0.87), lid(0.39, 0.945), lid(0.3, 0.955), lid(0.29, 0.995), lid(0, 1)] : [lid(0.38, 0.87), lid(0.34, 0.99), lid(0, 1)]
  surface(b, [...wall, ...top], { ...p, art: { side: p.wall, top: p.wall }, segments: near ? 10 : 6, look: p.look ?? {} })
}

/** A twenty-litre water jug: ribbed body, shoulder, neck and cap. */
export function jug(b: Builder, p: RoundProp) {
  const near = p.lod === 0
  const profile: [number, number][] = near
    ? [[0.82, 0], [0.96, 0.03], [1, 0.075], [1, 0.26], [0.92, 0.29], [1, 0.32], [1, 0.5], [0.92, 0.53], [1, 0.56], [0.98, 0.69], [0.83, 0.765], [0.5, 0.825], [0.25, 0.857], [0.25, 0.93], [0.32, 0.933], [0.32, 0.99], [0.27, 1]]
    : [[0.96, 0], [1, 0.68], [0.27, 0.85], [0.27, 1]]
  const r = p.w / 2
  const rings: Ring[] = [
    { r: 0, y: p.h * (near ? 0.015 : 0) },
    ...profile.map(([k, y], i) => ({ r: k * r, y: y * p.h, foot: i === 0 })),
    { r: 0, y: p.h, disc: profile[profile.length - 1][0] * r },
  ]
  surface(b, rings, { ...p, segments: near ? 10 : 6, look: p.look ?? {} })
}

/** A 12 kg LPG cylinder: foot ring, body, domed shoulder, valve and open guard collar. Height is to the collar's top. */
export function gasCylinder(b: Builder, p: RoundProp) {
  const near = p.lod === 0
  const n = near ? 10 : 6
  const look = p.look ?? {}
  const R = p.w / 2
  const k = p.h / 0.6
  const collar = R * 0.66
  const shape = { ...p, segments: n, look }
  const at = (r: number, y: number, extra: Partial<Ring> = {}): Ring => ({ r: r * R, y: y * k, ...extra })
  const foot: Ring[] = near
    ? [at(0, 0.045), at(0.74, 0.04, { foot: true }), at(0.72, 0, { foot: true }), at(0.83, 0, { foot: true }), at(0.83, 0.045), at(0.95, 0.065), at(1, 0.092), at(1, 0.39), at(0.95, 0.43), at(0.81, 0.46)]
    : [at(0, 0), at(0.83, 0, { foot: true }), at(1, 0.09), at(1, 0.39), at(0.81, 0.46)]
  const shoulder: Ring = { r: collar, y: 0.478 * k }
  // the collar takes the top of the side picture
  const spare = p.h * 0.2
  surface(b, [...foot, shoulder, { r: R * 0.34, y: 0.49 * k, disc: collar }, { r: 0, y: 0.493 * k, disc: collar }], { ...shape, spare })
  const hoop = (y: number, v: number, r: number, extra: Partial<Ring> = {}): Ring => ({ r, y: y * k, v, ...extra })
  if (!near) {
    surface(b, [hoop(0.47, 0.86, collar), hoop(0.6, 1, collar), hoop(0.6, 1, 0, { disc: collar })], shape)
    return
  }
  const [r0, r1] = [collar - 0.008 * k, collar]
  surface(b, [hoop(0.542, 0.9, r1), hoop(0.6, 1, r1), hoop(0.6, 1, r0), hoop(0.542, 0.9, r0), hoop(0.542, 0.9, r1)], shape)
  // the legs the hoop stands on, leaving the valve open to the front
  const side = p.art.side
  for (const s of [0, 2, 7, 9]) {
    const [a0, a1] = [angle(s, n, p.yaw ?? 0), angle(s + 1, n, p.yaw ?? 0)]
    const v = (a: number, r: number, y: number): V => [p.x + Math.sin(a) * r, p.y + y * k, p.z + Math.cos(a) * r]
    const [u0, du] = span(p.art, s, n)
    const skin: Look = { ...look, kind: KIND.art, uv: sub(side, u0, 0.82, u0 + du, 0.9) }
    const [lo, hi] = [0.465, 0.545]
    // shaded round, like the hoop they carry
    const leg = (corners: [number, number, number][], sign: number) => {
      const at = corners.map(([a, r, y]) => v(a, r, y))
      const normals = corners.map(([a]): V => [Math.sin(a) * sign, 0, Math.cos(a) * sign])
      const r = skin.uv!
      const uvs = [[r.x, r.y + r.h], [r.x + r.w, r.y + r.h], [r.x + r.w, r.y], [r.x, r.y]]
      for (const f of [[0, 1, 2], [0, 2, 3]]) b.tri(f.map((i) => at[i]), f.map((i) => normals[i]), f.map((i) => uvs[i]), f.map(() => [0.5, 0.5, 1, 1]), skin)
    }
    leg([[a0, r1, lo], [a1, r1, lo], [a1, r1, hi], [a0, r1, hi]], 1)
    leg([[a1, r0, lo], [a0, r0, lo], [a0, r0, hi], [a1, r0, hi]], -1)
    b.quad(v(a0, r0, lo), v(a0, r1, lo), v(a0, r1, hi), v(a0, r0, hi), skin)
    b.quad(v(a1, r1, lo), v(a1, r0, lo), v(a1, r0, hi), v(a1, r1, hi), skin)
  }
  const brass: Look = { ...look, colour: '#a8873f' }
  const stem = (r: number, y: number, extra: Partial<Ring> = {}): Ring => ({ r: r * k, y: y * k, paint: '#a8873f', ...extra })
  surface(b, [stem(0.028, 0.488), stem(0.028, 0.515), stem(0.017, 0.522), stem(0.017, 0.552), stem(0.027, 0.556), stem(0.027, 0.576), stem(0, 0.578)], { ...shape, segments: 7 })
  rod(b, [p.x, p.y + 0.535 * k, p.z + 0.01], [p.x, p.y + 0.535 * k, p.z + 0.048 * k], 0.018 * k, brass)
}

/** An open sack of grain: slumped body, rolled rim and the heap inside it. */
export function openSack(b: Builder, p: RoundProp) {
  const near = p.lod === 0
  const seed = p.seed ?? 1
  const n = near ? 10 : 6
  const { w, h } = p
  const at = (r: number, y: number, extra: Partial<Ring> = {}): Ring => ({ r: r * w, y: y * h, ...extra })
  const grain = 0.375 * w
  const rings: Ring[] = near
    ? [at(0, 0.015), at(0.41, 0, { foot: true }), at(0.5, 0.06), at(0.515, 0.19), at(0.47, 0.39), at(0.425, 0.58), at(0.405, 0.74), at(0.46, 0.79), at(0.475, 0.87), at(0.445, 0.93), at(0.4, 0.92), at(0.375, 0.84), at(0.23, 0.91, { disc: grain }), at(0, 0.945, { disc: grain })]
    : [at(0, 0), at(0.44, 0, { foot: true }), at(0.51, 0.18), at(0.41, 0.72), at(0.46, 0.92), at(0.375, 0.85), at(0, 0.94, { disc: grain })]
  const rim = near ? [7, 11] : [4, 5]
  const body = near ? [2, 6] : [2, 3]
  surface(b, rings, {
    ...p,
    segments: n,
    look: p.look ?? {},
    squash: 0.78,
    lean: Math.sin(seed * 5.7) * 0.04,
    wobble: (i, s) => {
      // the roll keeps its section: all its rings go in and out, up and down together
      if (i >= rim[0] && i <= rim[1]) return [noise(99, s, seed) * 0.06, noise(57, s, seed) * 0.035 * h]
      if (i >= body[0] && i <= body[1]) return [noise(i, s, seed) * 0.045 + noise(7, s, seed) * 0.03, noise(i + 20, s, seed) * 0.015 * h]
      return i > rim[1] ? [noise(i + 40, s, seed) * 0.05, noise(i + 60, s, seed) * 0.02 * h] : [0, 0]
    },
  })
}

/** A filled sack tied shut: bulging body, gathered neck, cord and the frill above it. */
export function tiedSack(b: Builder, p: RoundProp) {
  const near = p.lod === 0
  const seed = p.seed ?? 1
  const n = near ? 10 : 6
  const { w, h } = p
  const cord = '#96805a'
  const at = (r: number, y: number, extra: Partial<Ring> = {}): Ring => ({ r: r * w, y: y * h, ...extra })
  const mouth = 0.23 * w
  const rings: Ring[] = near
    ? [at(0, 0.012), at(0.41, 0, { foot: true }), at(0.49, 0.07), at(0.505, 0.22), at(0.47, 0.42), at(0.39, 0.57), at(0.25, 0.68), at(0.1, 0.755), at(0.13, 0.762, { paint: cord }), at(0.13, 0.795, { paint: cord }), at(0.095, 0.802, { paint: cord }), at(0.17, 0.9), at(0.23, 0.99), at(0.18, 0.975, { disc: mouth }), at(0, 0.87, { disc: mouth })]
    : [at(0, 0), at(0.44, 0, { foot: true }), at(0.5, 0.2), at(0.36, 0.6), at(0.1, 0.77), at(0.23, 0.99), at(0, 0.88, { disc: mouth })]
  // how deeply each ring is folded
  const pleat = near ? [0, 0, 0, 0, 0.025, 0.07, 0.14, 0, 0, 0, 0, 0.06, 0.08, 0.08, 0] : [0, 0, 0, 0.06, 0, 0.11, 0]
  surface(b, rings, {
    ...p,
    segments: n,
    look: p.look ?? {},
    squash: 0.8,
    wobble: (i, s) => {
      const fold = pleat[i] * (s % 2 ? 1 : -1)
      if (near && i >= 11 && i <= 13) return [fold + noise(5, s, seed) * 0.07, noise(9, s, seed) * 0.05 * h]
      if (i >= 2 && i <= (near ? 5 : 3)) return [fold + noise(i, s, seed) * 0.045, noise(i + 20, s, seed) * 0.012 * h]
      return [fold, 0]
    },
  })
  if (!near) return
  const look: Look = { ...p.look, colour: cord }
  const knot: V = [p.x + 0.012, p.y + 0.775 * h, p.z + 0.125 * w * 0.8 + 0.006]
  rod(b, [knot[0] - 0.012, knot[1], knot[2]], [knot[0] + 0.012, knot[1] + 0.004, knot[2]], 0.018, look)
  rod(b, knot, [knot[0] - 0.028, knot[1] - 0.045, knot[2] + 0.024], 0.006, look)
  rod(b, knot, [knot[0] + 0.022, knot[1] - 0.038, knot[2] + 0.022], 0.006, look)
}
