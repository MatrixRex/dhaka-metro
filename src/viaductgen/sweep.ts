// Sweeps and lofts for the viaduct kit, writing into the station kit's Ctx buffers (same vertex
// layout and materials as src/stationgen, so a line and a station share one set of draw calls).
//
// A profile is a list of runs of 2D points (u across, y up). Inside a run normals are smooth; a
// new run starts a sharp corner (its first point repeats the last point of the previous run).
// Profiles are made counter-clockwise automatically. A `Mapper` places a profile point at a
// station s: along a Path for girders and tracks, or up a local axis for pier shafts.
import * as T from 'three'
import { Ctx, type Style } from '../stationgen/geom'
import { heading, type Path, type Frame } from './path'
import { VCtx, breaksBetween } from './lod'

export type P2 = [number, number]
export type Profile = P2[][]
/**
 * Places profile point (u, y) at station s. A mapper along the path says where its s is in chainage
 * (`along` + s): a sweep then gets cut at the chunk bounds and each strip is anchored to its own
 * chainage (lod.ts); other sweeps (pier shafts) keep the anchor of what they belong to.
 */
export type Mapper = ((s: number, u: number, y: number, out: T.Vector3) => T.Vector3) & { along?: number }

function shadeFor(n: T.Vector3) {
  return n.y < -0.5 ? 0.78 : n.y > 0.5 ? 1 : 0.94
}

export function tint(s: Style, f: number): Style {
  return { color: s.color.clone().multiplyScalar(f), part: s.part, lit: s.lit }
}

/** Signed area of the profile's outline (positive: counter-clockwise). */
function area(p: Profile) {
  const pts = outline(p)
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i],
      [bx, by] = pts[(i + 1) % pts.length]
    a += ax * by - bx * ay
  }
  return a / 2
}

/** All points once, in order (drops the repeated corner points). */
export function outline(p: Profile): P2[] {
  const out: P2[] = []
  for (const run of p) for (const q of run) if (!out.length || Math.hypot(out[out.length - 1][0] - q[0], out[out.length - 1][1] - q[1]) > 1e-6) out.push(q)
  if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop()
  return out
}

function reverse(p: Profile): Profile {
  return p.map((r) => [...r].reverse()).reverse()
}

const tA = new T.Vector3(),
  tB = new T.Vector3(),
  tC = new T.Vector3(),
  tD = new T.Vector3(),
  tN = new T.Vector3(),
  tO = new T.Vector3()

export interface SweepOpts {
  /** style of strip i (between stations i and i + 1) */
  style: Style | ((i: number) => Style)
  /** end caps at the first and last station (closed profiles only) */
  caps?: [boolean, boolean]
  /** profile is open (no caps, no orientation fix) */
  open?: boolean
  /** texture u per run and point, instead of the length along the profile (notched shafts) */
  u?: number[][]
  /** rectangles or other loops cut out of both end caps */
  holes?: P2[][]
  /** flip the sides for an open profile */
  flip?: boolean
  /** per-run override (run index after orientation fix, strip index) */
  runStyle?: (run: number, strip: number) => Style | undefined
}

/**
 * Sweeps `prof(s)` (same point count at every s) through `stations` (increasing). Each strip
 * between two stations gets its own vertices, so strips can differ in tint (precast segments,
 * joint lines) without any coplanar overlap.
 */
export function sweep(ctx: Ctx, map: Mapper, prof: (s: number) => Profile, given: number[], opts: SweepOpts) {
  if (given.length < 2) return
  const buf = ctx.buf('surface')
  // cut at the chunk bounds along the path; strip i of the cut list is strip orig[i] of the given one
  const vc = ctx instanceof VCtx ? ctx : null
  const along = map.along
  let stations = given
  let orig = given.slice(1).map((_, i) => i)
  if (vc && along !== undefined && vc.breaks.length) {
    stations = [given[0]]
    orig = []
    for (let i = 0; i < given.length - 1; i++) {
      for (const b of breaksBetween(vc, along + given[i], along + given[i + 1], 1e-3)) {
        stations.push(b - along)
        orig.push(i)
      }
      stations.push(given[i + 1])
      orig.push(i)
    }
  }
  const anchor0 = vc?.anchor ?? 0
  const anchorAt = (s: number) => {
    if (vc && along !== undefined) vc.anchor = along + s
  }
  const styleOf0 = typeof opts.style === 'function' ? opts.style : () => opts.style as Style
  const styleOf = (i: number) => styleOf0(orig[i])
  const fix = (p: Profile) => (opts.open ? (opts.flip ? reverse(p) : p) : area(p) < 0 ? reverse(p) : p)
  const eps = 0.02
  // per station: profile, positions and normals per run
  const rings = stations.map((s) => {
    const p = fix(prof(s))
    const pa = fix(prof(s - eps)),
      pb = fix(prof(s + eps))
    let run0 = 0
    return {
      s,
      p,
      runs: p.map((run, r) => {
        const pos: T.Vector3[] = [],
          nrm: T.Vector3[] = [],
          uv: number[] = []
        let len = run0
        for (let j = 0; j < run.length; j++) {
          const [u, y] = run[j]
          if (j > 0) len += Math.hypot(u - run[j - 1][0], y - run[j - 1][1])
          uv.push(opts.u?.[r][j] ?? len)
          pos.push(map(s, u, y, new T.Vector3()))
          // across: within the run
          const j0 = Math.max(0, j - 1),
            j1 = Math.min(run.length - 1, j + 1)
          map(s, run[j0][0], run[j0][1], tA)
          map(s, run[j1][0], run[j1][1], tB)
          const across = tB.sub(tA)
          // along: same point at s ± eps
          map(s - eps, pa[r][j][0], pa[r][j][1], tC)
          map(s + eps, pb[r][j][0], pb[r][j][1], tD)
          const along = tD.sub(tC)
          const n = new T.Vector3().crossVectors(across, along).normalize()
          // outward in 2D: (dy, -du) of the run direction
          const du = run[j1][0] - run[j0][0],
            dy = run[j1][1] - run[j0][1]
          const l = Math.hypot(du, dy) || 1
          map(s, u + (dy / l) * 0.05, y - (du / l) * 0.05, tO).sub(pos[j])
          if (n.dot(tO) < 0) n.negate()
          nrm.push(n)
        }
        run0 = len
        return { pos, nrm, uv }
      }),
    }
  })
  for (let i = 0; i < rings.length - 1; i++) {
    const st0 = styleOf(i)
    const A = rings[i],
      B = rings[i + 1]
    anchorAt((A.s + B.s) / 2)
    for (let r = 0; r < A.runs.length; r++) {
      const ra = A.runs[r],
        rb = B.runs[r]
      const st = opts.runStyle?.(r, orig[i]) ?? st0
      const base = buf.count
      for (let j = 0; j < ra.pos.length; j++) {
        buf.vert(ra.pos[j], ra.nrm[j], A.s, ra.uv[j], st, shadeFor(ra.nrm[j]))
        buf.vert(rb.pos[j], rb.nrm[j], B.s, rb.uv[j], st, shadeFor(rb.nrm[j]))
      }
      for (let j = 0; j < ra.pos.length - 1; j++) {
        const a = base + j * 2,
          b = a + 1,
          c = a + 3,
          d = a + 2
        // wind so that the face agrees with the vertex normals
        tN.crossVectors(tA.subVectors(rb.pos[j], ra.pos[j]), tB.subVectors(ra.pos[j + 1], ra.pos[j]))
        if (tN.lengthSq() < 1e-14) tN.crossVectors(tA.subVectors(rb.pos[j + 1], ra.pos[j + 1]), tB.subVectors(ra.pos[j + 1], ra.pos[j]))
        const ok = tN.dot(tC.copy(ra.nrm[j]).add(ra.nrm[j + 1])) > 0
        if (ok) buf.idx.push(a, b, c, a, c, d)
        else buf.idx.push(a, c, b, a, d, c)
      }
    }
  }
  const caps = opts.open ? [false, false] : opts.caps ?? [true, true]
  for (const end of [0, 1] as const) {
    if (!caps[end]) continue
    const R = end ? rings[rings.length - 1] : rings[0]
    const st = styleOf(end ? rings.length - 2 : 0)
    anchorAt(R.s + (end ? -1e-3 : 1e-3))
    const pts = outline(R.p)
    const holes = opts.holes ?? []
    const tris = T.ShapeUtils.triangulateShape(
      pts.map(([u, y]) => new T.Vector2(u, y)),
      holes.map((h) => h.map(([u, y]) => new T.Vector2(u, y))),
    )
    pts.push(...holes.flat())
    // facing away from the swept body
    map(R.s + 0.05, 0, 0, tA)
    map(R.s - 0.05, 0, 0, tB)
    const n = new T.Vector3().subVectors(tA, tB).normalize()
    if (!end) n.negate()
    const base = buf.count
    for (const [u, y] of pts) buf.vert(map(R.s, u, y, new T.Vector3()), n, u, y, st, shadeFor(n))
    for (const [a, b, c] of tris) {
      const pa = map(R.s, pts[a][0], pts[a][1], tA),
        pb = map(R.s, pts[b][0], pts[b][1], tB).sub(pa),
        pc = map(R.s, pts[c][0], pts[c][1], tC).sub(pa)
      if (tN.crossVectors(pb, pc).dot(n) > 0) buf.idx.push(base + a, base + b, base + c)
      else buf.idx.push(base + a, base + c, base + b)
    }
  }
  if (vc) vc.anchor = anchor0
}

/** Mapper along a path: (s, u across, y up) relative to the path's centre line. */
export function pathMapper(path: Path, offset: (s: number) => { u: number; y: number } = () => ({ u: 0, y: 0 })): Mapper {
  const f: Frame = { x: 0, y: 0, z: 0, dx: 0, dz: -1 }
  const map: Mapper = (s, u, y, out) => {
    path.frame(s, f)
    const o = offset(s)
    const uu = u + o.u
    return out.set(f.x - f.dz * uu, f.y + y + o.y, f.z + f.dx * uu)
  }
  map.along = 0
  return map
}

/** Mapper in the Ctx's current local frame, sweeping up local y: profile (x, z) at height s. */
export function upMapper(ctx: Ctx): Mapper {
  return (s, u, v, out) => ctx.world(u, s, v, out)
}

/** Mapper in the Ctx's current local frame, sweeping along local z: profile (x, y) at depth s. */
export function zMapper(ctx: Ctx): Mapper {
  return (s, u, y, out) => ctx.world(u, y, s, out)
}

/**
 * Runs `f` in a local frame at chainage s on the path, at across offset u and height h: local
 * x is to the right of travel, y up, -z along travel (the station kit's convention). `yawExtra`
 * turns the frame (e.g. to follow a diverging track).
 */
export function atFrame(ctx: Ctx, path: Path, s: number, u: number, h: number, f: () => void, yawExtra = 0) {
  const fr = path.frame(s)
  ctx.at(fr.x - fr.dz * u, fr.y + h, fr.z + fr.dx * u, heading(fr) + yawExtra, f)
}

/** Arc points from angle a0 to a1 (radians) around (cx, cy), n segments. */
export function arc(cx: number, cy: number, r: number, a0: number, a1: number, n: number): P2[] {
  const out: P2[] = []
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r])
  }
  return out
}

/** Rounded rectangle centred at 0 (half sizes hx, hy, corner radius r) as runs: flat faces sharp-free. */
export function roundedRect(hx: number, hy: number, r: number, n = 3): Profile {
  r = Math.min(r, hx * 0.95, hy * 0.95)
  const runs: Profile = []
  const corners: [number, number, number][] = [
    [hx - r, -hy + r, -Math.PI / 2],
    [hx - r, hy - r, 0],
    [-hx + r, hy - r, Math.PI / 2],
    [-hx + r, -hy + r, Math.PI],
  ]
  for (let k = 0; k < 4; k++) {
    const [cx, cy, a] = corners[k]
    const c = arc(cx, cy, r, a, a + Math.PI / 2, n)
    runs.push(c)
    const nx = corners[(k + 1) % 4]
    const next = arc(nx[0], nx[1], r, nx[2], nx[2] + Math.PI / 2, n)
    runs.push([c[c.length - 1], next[0]])
  }
  return runs
}

/** Station list from a to b with at most `step` between, always including the given breaks. */
export function stationsBetween(a: number, b: number, step: number, breaks: number[] = []) {
  const set = [a, b, ...breaks.filter((x) => x > a + 1e-4 && x < b - 1e-4)].sort((p, q) => p - q)
  const out: number[] = []
  for (let i = 0; i < set.length - 1; i++) {
    const n = Math.max(1, Math.ceil((set[i + 1] - set[i]) / step - 1e-6))
    for (let k = 0; k < n; k++) out.push(set[i] + ((set[i + 1] - set[i]) * k) / n)
  }
  out.push(b)
  return out
}

/** Smoothstep 0..1. */
export function smooth(t: number) {
  t = Math.min(1, Math.max(0, t))
  return t * t * (3 - 2 * t)
}
