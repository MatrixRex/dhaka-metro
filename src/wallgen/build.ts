// Wall geometry from a plan: a cross-section swept along the line (mitred at gentle bends, broken
// at corner posts), square posts with a cap, three levels of detail. Every vertex carries what the
// architecture shader reads (aArchLayer, aAO, aSeed, aUnder, colour, UVs in metres) plus aPart and the
// two overlay items of its panel face (aOverlayA/B: local u, local v, atlas cell, seed; cell -1 = none).
//
// Each band of the section is split at the same stations per panel (the panel's ends, its middle and
// the line's points in between), so bands that meet share their vertices: no T-junctions. The sweep
// has no end caps and no bottom: every open end is inside a post, inside the wall it abuts, or buried.
//
// A type with a railing (WALL_TYPE_DEFS railing) gets it on the coping, in the same mesh: round bars
// (6 sides, bent over in pairs) and flat rails at LOD0, square bars at LOD1, none at LOD2. The railing
// carries its own smooth normals and no bevel; it is added after the wall's creased normals and bevel.
import * as T from 'three'
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { bakeBevel } from '../bevel/bake.ts'
import { ARCH_LAYER_INDEX } from './layers.ts'
import { faceKey, hash3, layoutOverlays, mulberry, type OverlayItem } from './overlays.ts'
import { onSeg, planWall, segAt, segDir, type PanelPlan, type PiecePlan, type PostPlan, type SpanPlan, type WallPlan } from './plan.ts'
import { PART, WALL_TYPE_DEFS, type FenceParams, railTopRail, type PartName, type RailingParams, type WallLod, type WallPiece, type WallSpec, type WallgenParams } from './types.ts'

const EPS = 1e-6
const CREASE = T.MathUtils.degToRad(35)
/** Rise of the coping's top from its edge to the ridge, and of the post cap's pyramid. */
const COPING_RISE = 0.03,
  CAP_RISE = 0.05
/** The panel's lower row ends this far above the plinth (AO gradient). */
const ROW = 0.3
/** The share of light a panel gets on average next to its posts: LOD1 and LOD2 carry it flat. */
const COLUMN_AO = 0.95

type Vtx = { x: number; y: number; z: number; u: number; v: number; ao: number; under: number; a: number[]; b: number[] }
type V3 = [number, number, number]
type Face = { part: PartName; layer: number; col: [number, number, number] }
const NONE = [0, 0, -1, 0]

class Buf {
  pos: number[] = []
  uv: number[] = []
  col: number[] = []
  layer: number[] = []
  ao: number[] = []
  under: number[] = []
  part: number[] = []
  ovA: number[] = []
  ovB: number[] = []
  /** aPanel per vertex: the panel face it belongs to (faceKey: panel * 2 + side), -1 for posts, caps, railings, kerbs. */
  pnl: number[] = []
  /** The panel face the next vertices belong to (set by emitSweep). */
  face = -1
  /** Explicit normals (the railing); empty for the wall, whose normals are creased afterwards. */
  nrm: number[] = []
  private seed: number
  constructor(seed: number) {
    this.seed = seed
  }
  private vert(v: Vtx, f: Face, n?: V3) {
    if (n) this.nrm.push(n[0], n[1], n[2])
    this.pos.push(v.x, v.y, v.z)
    this.uv.push(v.u, v.v)
    this.col.push(...f.col)
    this.layer.push(f.layer)
    this.ao.push(v.ao)
    this.under.push(v.under)
    this.part.push(PART[f.part])
    this.ovA.push(...v.a)
    this.ovB.push(...v.b)
    this.pnl.push(this.face)
  }
  tri(a: Vtx, b: Vtx, c: Vtx, f: Face, hint?: [number, number, number]) {
    if (hint) {
      const ux = b.x - a.x,
        uy = b.y - a.y,
        uz = b.z - a.z
      const vx = c.x - a.x,
        vy = c.y - a.y,
        vz = c.z - a.z
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx
      if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) [b, c] = [c, b]
    }
    this.vert(a, f)
    this.vert(b, f)
    this.vert(c, f)
  }
  /** a b c d around the quad; turned so its normal points along hint. */
  quad(a: Vtx, b: Vtx, c: Vtx, d: Vtx, f: Face, hint: [number, number, number]) {
    const ux = b.x - a.x,
      uy = b.y - a.y,
      uz = b.z - a.z
    const vx = d.x - a.x,
      vy = d.y - a.y,
      vz = d.z - a.z
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) [b, d] = [d, b]
    this.vert(a, f)
    this.vert(b, f)
    this.vert(c, f)
    this.vert(a, f)
    this.vert(c, f)
    this.vert(d, f)
  }
  /** A quad with a normal at each corner, turned so it faces along the corners' normals. */
  quadN(a: Vtx, b: Vtx, c: Vtx, d: Vtx, na: V3, nb: V3, nc: V3, nd: V3, f: Face) {
    const ux = b.x - a.x,
      uy = b.y - a.y,
      uz = b.z - a.z
    const vx = d.x - a.x,
      vy = d.y - a.y,
      vz = d.z - a.z
    const gx = uy * vz - uz * vy,
      gy = uz * vx - ux * vz,
      gz = ux * vy - uy * vx
    const mx = na[0] + nb[0] + nc[0] + nd[0],
      my = na[1] + nb[1] + nc[1] + nd[1],
      mz = na[2] + nb[2] + nc[2] + nd[2]
    if (gx * mx + gy * my + gz * mz < 0) {
      ;[b, d] = [d, b]
      ;[nb, nd] = [nd, nb]
    }
    this.vert(a, f, na)
    this.vert(b, f, nb)
    this.vert(c, f, nc)
    this.vert(a, f, na)
    this.vert(c, f, nc)
    this.vert(d, f, nd)
  }
  /** A flat quad facing along hint, with its own face normal. */
  quadFlat(a: Vtx, b: Vtx, c: Vtx, d: Vtx, f: Face, hint: V3) {
    const ux = b.x - a.x,
      uy = b.y - a.y,
      uz = b.z - a.z
    const vx = d.x - a.x,
      vy = d.y - a.y,
      vz = d.z - a.z
    let nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    const m = Math.hypot(nx, ny, nz) || 1
    const n: V3 = [nx / m, ny / m, nz / m]
    this.quadN(a, b, c, d, n, n, n, n, f)
  }
  /** A flat triangle facing along hint, with its own face normal (for a buffer with explicit normals). */
  triFlat(a: Vtx, b: Vtx, c: Vtx, f: Face, hint: V3) {
    let nx = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y),
      ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z),
      nz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      ;[b, c] = [c, b]
      nx = -nx
      ny = -ny
      nz = -nz
    }
    const m = Math.hypot(nx, ny, nz) || 1
    const n: V3 = [nx / m, ny / m, nz / m]
    this.vert(a, f, n)
    this.vert(b, f, n)
    this.vert(c, f, n)
  }
  get empty() {
    return this.pos.length === 0
  }
  geometry(): T.BufferGeometry {
    const g = new T.BufferGeometry()
    const n = this.pos.length / 3
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    if (this.nrm.length) {
      // Every vertex of a buffer with explicit normals needs one (quadN, quadFlat, triFlat; never tri or quad).
      if (this.nrm.length !== this.pos.length) throw new Error('wallgen: explicit normals out of step with positions')
      g.setAttribute('normal', new T.Float32BufferAttribute(this.nrm, 3))
    }
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aArchLayer', new T.Float32BufferAttribute(this.layer, 1))
    g.setAttribute('aAO', new T.Float32BufferAttribute(this.ao, 1))
    g.setAttribute('aSeed', new T.Float32BufferAttribute(new Array(n).fill(this.seed), 1))
    g.setAttribute('aUnder', new T.Float32BufferAttribute(this.under, 1))
    g.setAttribute('aPart', new T.Float32BufferAttribute(this.part, 1))
    g.setAttribute('aOverlayA', new T.Float32BufferAttribute(this.ovA, 4))
    g.setAttribute('aOverlayB', new T.Float32BufferAttribute(this.ovB, 4))
    g.setAttribute('aPanel', new T.Float32BufferAttribute(this.pnl, 1))
    return g
  }
}

/** One band of the cross-section for side 0 (w >= 0): from and to as (w, y), and its vertex AO and aUnder at each end. */
type Band = { part: PartName; w0: number; y0: number; w1: number; y1: number; ao0: number; ao1: number; un0?: number; un1?: number; both?: boolean }

function bandsFor(lod: WallLod, spec: WallSpec, plan: WallPlan, bury: number): Band[] {
  const p = plan.p
  const a = spec.t / 2,
    h = spec.h
  const ph = Math.min(p.plinthHeight, h * 0.5),
    ch = Math.min(p.copingHeight, h * 0.25)
  const pp = p.plinthProud,
    co = p.copingOver
  if (lod === 0) {
    const c = Math.min(0.02, ph * 0.5)
    const row = ph + ROW < h - ch - 0.1
    const out: Band[] = [
      { part: 'plinth', w0: a + pp, y0: -bury, w1: a + pp, y1: ph - c, ao0: 0.72, ao1: 0.96 },
      { part: 'plinth', w0: a + pp, y0: ph - c, w1: a, y1: ph, ao0: 0.96, ao1: 0.92 },
    ]
    if (row)
      out.push(
        { part: 'panel', w0: a, y0: ph, w1: a, y1: ph + ROW, ao0: 0.86, ao1: 1 },
        { part: 'panel', w0: a, y0: ph + ROW, w1: a, y1: h - ch, ao0: 1, ao1: 0.8, un1: 1 },
      )
    else out.push({ part: 'panel', w0: a, y0: ph, w1: a, y1: h - ch, ao0: 0.86, ao1: 0.8, un1: 1 })
    out.push(
      { part: 'coping', w0: a, y0: h - ch, w1: a + co, y1: h - ch, ao0: 0.8, ao1: 0.9 },
      { part: 'coping', w0: a + co, y0: h - ch, w1: a + co, y1: h - COPING_RISE, ao0: 1, ao1: 1 },
      { part: 'coping', w0: a + co, y0: h - COPING_RISE, w1: 0, y1: h, ao0: 1, ao1: 1 },
    )
    return out
  }
  if (lod === 1) {
    const top = h - COPING_RISE / 2
    return [
      { part: 'plinth', w0: a, y0: -bury, w1: a, y1: ph, ao0: 0.72, ao1: 0.92 },
      { part: 'panel', w0: a, y0: ph, w1: a, y1: h - ch, ao0: 0.95 * COLUMN_AO, ao1: 0.85 * COLUMN_AO, un1: 1 },
      { part: 'coping', w0: a, y0: h - ch, w1: a + co, y1: h - ch, ao0: 0.8, ao1: 0.9 },
      { part: 'coping', w0: a + co, y0: h - ch, w1: a + co, y1: top, ao0: 1, ao1: 1 },
      { part: 'coping', w0: a + co, y0: top, w1: -(a + co), y1: top, ao0: 1, ao1: 1, both: true },
    ]
  }
  return [
    { part: 'plinth', w0: a, y0: -bury, w1: a, y1: ph, ao0: 0.72, ao1: 0.92 },
    { part: 'panel', w0: a, y0: ph, w1: a, y1: h, ao0: 0.95 * COLUMN_AO, ao1: 0.88 * COLUMN_AO },
    { part: 'coping', w0: a, y0: h, w1: -a, y1: h, ao0: 1, ao1: 1, both: true },
  ]
}

/** Where the sweep of a span is at s, offset w along n = (-dirZ, dirX): mitred at the line's points inside the span. */
export function sweepPoint(plan: WallPlan, span: SpanPlan, s: number, w: number): [number, number] {
  const { vs, spec } = plan
  const line = spec.line
  const n = vs.length
  const i = segAt(vs, s, span.s0, span.s1)
  const key = (k: number, station: number): [number, number, number] => {
    // [x, z, s] of the key point at offset w: a mitred line point when inside the span, else the span's own end.
    const inside = k >= 1 && k <= n - 2 && vs[k] > span.s0 + EPS && vs[k] < span.s1 - EPS
    if (inside) {
      const [ax, az] = segDir(line, k - 1),
        [bx, bz] = segDir(line, k)
      let mx = -az - bz,
        mz = ax + bx
      const m = Math.hypot(mx, mz) || 1
      mx /= m
      mz /= m
      const cos = mx * -bz + mz * bx
      const f = w / Math.max(cos, 0.2)
      return [line[2 * k] + mx * f, line[2 * k + 1] + mz * f, vs[k]]
    }
    const [dx, dz] = segDir(line, i)
    const [x, z] = onSeg(line, vs, i, station)
    return [x - dz * w, z + dx * w, station]
  }
  const L = key(i, span.s0)
  const R = key(i + 1, span.s1)
  const f = R[2] - L[2] > EPS ? (s - L[2]) / (R[2] - L[2]) : 0
  return [L[0] + (R[0] - L[0]) * f, L[1] + (R[1] - L[1]) * f]
}

function panelStations(plan: WallPlan, panel: PanelPlan, lod: WallLod): number[] {
  const out = [panel.s0, panel.s1]
  if (lod === 0) out.push((panel.s0 + panel.s1) / 2)
  plan.vs.forEach((v, k) => {
    if (k >= 1 && k <= plan.vs.length - 2 && v > panel.s0 + 0.01 && v < panel.s1 - 0.01) out.push(v)
  })
  return out.sort((x, y) => x - y).filter((v, i, arr) => i === 0 || v - arr[i - 1] > 1e-4)
}

/** AO along a panel at LOD0: lower toward the posts, 1 in the middle (about 0.88 at a post's face). */
function columnAo(panel: PanelPlan, s: number): number {
  const mid = (panel.s0 + panel.s1) / 2
  const half = Math.max(0.01, (panel.s1 - panel.s0) / 2)
  const end = (inset: number) => {
    if (inset <= 0) return 1
    const r = Math.min(0.9, inset / half)
    return Math.max(0.55, (0.88 - r) / (1 - r))
  }
  const c = s < mid ? end(panel.inset0) : end(panel.inset1)
  const f = Math.min(1, Math.abs(s - mid) / half)
  return 1 + (c - 1) * f
}

function overlayAt(items: OverlayItem[] | undefined, k: number, u: number, v: number): number[] {
  const it = items?.[k]
  if (!it) return NONE
  return [(u - it.u0) / it.w, (v - it.v0) / it.h, it.cell, it.seed]
}

type Colours = Record<PartName, [number, number, number]>

function wallColours(spec: WallSpec, plan: WallPlan): Colours {
  const p = plan.p
  const rnd = mulberry(hash3(spec.seed, 7, 11))
  const pick = rnd()
  // Mostly off-white and cream, now and then the pale green.
  const base = new T.Color(pick < 0.45 ? p.tintA : pick < 0.8 ? p.tintB : p.tintC)
  const k = 1 + (rnd() - 0.5) * 2 * p.tintVar
  const warm = (rnd() - 0.5) * p.tintVar
  const wall: [number, number, number] = [base.r * k * (1 + warm), base.g * k, base.b * k * (1 - warm)]
  const plinth = new T.Color(p.plinthTint)
  const coping = new T.Color(p.copingTint)
  const kp = 1 + (rnd() - 0.5) * p.tintVar
  return {
    panel: wall,
    post: wall,
    plinth: [plinth.r * kp, plinth.g * kp, plinth.b * kp],
    coping: [coping.r, coping.g, coping.b],
    cap: [coping.r, coping.g, coping.b],
    railing: [1, 1, 1],
  }
}

function emitSweep(buf: Buf, plan: WallPlan, panel: PanelPlan, span: SpanPlan, lod: WallLod, bands: Band[], faces: Record<PartName, Face>, ox: number, oz: number, ov: Map<number, OverlayItem[]>) {
  const stations = panelStations(plan, panel, lod)
  for (const side of [0, 1] as const) {
    const sg = side === 0 ? 1 : -1
    const items = ov.get(faceKey(panel.index, side))
    for (const band of bands) {
      if (band.both && side === 1) continue
      buf.face = faceKey(panel.index, side)
      const w0 = band.both ? band.w0 : sg * band.w0,
        w1 = band.both ? band.w1 : sg * band.w1
      // Outward in the section: (dy, -dw) for side 0, mirrored in w for side 1.
      const hw = (band.y1 - band.y0) * sg,
        hy = band.both ? 1 : -(band.w1 - band.w0)
      const vertical = Math.abs(band.y1 - band.y0) >= Math.abs(band.w1 - band.w0)
      const isPanel = band.part === 'panel'
      const make = (s: number, w: number, y: number, ao: number, un: number): Vtx => {
        const [x, z] = sweepPoint(plan, span, s, w)
        const u = vertical ? sg * s : s
        const v = vertical ? y : w
        const col = lod === 0 && isPanel && !plan.piered ? columnAo(panel, s) : 1
        return {
          x: x - ox,
          y,
          z: z - oz,
          u,
          v,
          ao: ao * col,
          under: un,
          a: isPanel ? overlayAt(items, 0, sg * s, y) : NONE,
          b: isPanel ? overlayAt(items, 1, sg * s, y) : NONE,
        }
      }
      for (let k = 0; k + 1 < stations.length; k++) {
        const s0 = stations[k],
          s1 = stations[k + 1]
        const [mx, mz] = sweepPoint(plan, span, (s0 + s1) / 2, 0)
        const [px, pz] = sweepPoint(plan, span, (s0 + s1) / 2, 1)
        const nx = px - mx,
          nz = pz - mz
        const hint: [number, number, number] = [nx * hw, hy, nz * hw]
        buf.quad(
          make(s0, w0, band.y0, band.ao0, band.un0 ?? 0),
          make(s1, w0, band.y0, band.ao0, band.un0 ?? 0),
          make(s1, w1, band.y1, band.ao1, band.un1 ?? 0),
          make(s0, w1, band.y1, band.ao1, band.un1 ?? 0),
          faces[band.part],
          hint,
        )
      }
    }
  }
  buf.face = -1
}

function emitPost(buf: Buf, post: PostPlan, plan: WallPlan, lod: WallLod, faces: Record<PartName, Face>, ox: number, oz: number, bury: number) {
  const p = plan.p
  const ax = post.dirX,
    az = post.dirZ
  const nx = -az,
    nz = ax
  const cx = post.x - ox,
    cz = post.z - oz
  const at = (al: number, ac: number, y: number, ao: number, under: number, u: number, v: number): Vtx => ({
    x: cx + ax * al + nx * ac,
    y,
    z: cz + az * al + nz * ac,
    u,
    v,
    ao,
    under,
    a: NONE,
    b: NONE,
  })
  const capH = Math.min(p.capHeight, 0.3)
  const yApex = post.top
  if (plan.piered) {
    // A brick pier: four sides from the ground up into the coping (its top is hidden there); over it a
    // pier cap a little proud of the coping, which also closes the coping's open ends at corners, ends
    // and gates. LOD0 and LOD1 (the pier also closes the wall's open ends); the cap's underside LOD0 only.
    if (lod > 1) return
    const ha = post.along / 2,
      hc = post.across / 2
    const { h, t } = plan.spec
    const ch = Math.min(p.copingHeight, h * 0.25),
      ph = Math.min(p.plinthHeight, h * 0.5)
    let ka = ha + p.copingOver,
      kc = Math.max(hc, t / 2) + p.copingOver + 0.01
    if (post.kind === 'corner') ka = kc = Math.max(ka, kc)
    const y0 = h - ch - 0.01,
      y1 = h + 0.01
    const rim: [number, number][] = [
      [ka, kc],
      [-ka, kc],
      [-ka, -kc],
      [ka, -kc],
    ]
    for (let k = 0; k < 4; k++) {
      const [a0, c0] = rim[k],
        [a1, c1] = rim[(k + 1) % 4]
      const hint: [number, number, number] = [ax * (a0 + a1) + nx * (c0 + c1), 0, az * (a0 + a1) + nz * (c0 + c1)]
      const w = Math.hypot(a1 - a0, c1 - c0)
      buf.quad(at(a0, c0, y0, 0.9, 1, 0, y0), at(a1, c1, y0, 0.9, 1, w, y0), at(a1, c1, y1, 1, 0, w, y1), at(a0, c0, y1, 1, 0, 0, y1), faces.cap, hint)
    }
    buf.quad(at(ka, kc, y1, 1, 0, ka, kc), at(-ka, kc, y1, 1, 0, -ka, kc), at(-ka, -kc, y1, 1, 0, -ka, -kc), at(ka, -kc, y1, 1, 0, ka, -kc), faces.cap, [0, 1, 0])
    if (lod === 0) buf.quad(at(ka, kc, y0, 0.8, 1, ka, kc), at(-ka, kc, y0, 0.8, 1, -ka, kc), at(-ka, -kc, y0, 0.8, 1, -ka, -kc), at(ka, -kc, y0, 0.8, 1, ka, -kc), faces.cap, [0, -1, 0])
    const corners: [number, number][] = [
      [ha, hc],
      [-ha, hc],
      [-ha, -hc],
      [ha, -hc],
    ]
    for (let k = 0; k < 4; k++) {
      const [a0, c0] = corners[k],
        [a1, c1] = corners[(k + 1) % 4]
      const hint: [number, number, number] = [ax * (a0 + a1) + nx * (c0 + c1), 0, az * (a0 + a1) + nz * (c0 + c1)]
      // Brick UVs run on from the wall's faces (u = s on side 0, -s on side 1), so the courses and bond line up.
      const uOf = (a: number, c: number) => (k === 0 ? post.s + a : k === 2 ? -(post.s + a) : k === 1 ? post.s - ha + (hc - c) : post.s + ha - (hc - c))
      // Under the plinth line the pier is cement like the plinth (which stands in front of it at LOD0).
      buf.quad(
        at(a0, c0, -bury, 0.72, 0, uOf(a0, c0), -bury),
        at(a1, c1, -bury, 0.72, 0, uOf(a1, c1), -bury),
        at(a1, c1, ph, 0.92, 0, uOf(a1, c1), ph),
        at(a0, c0, ph, 0.92, 0, uOf(a0, c0), ph),
        faces.plinth,
        hint,
      )
      buf.quad(
        at(a0, c0, ph, 0.9, 0, uOf(a0, c0), ph),
        at(a1, c1, ph, 0.9, 0, uOf(a1, c1), ph),
        at(a1, c1, yApex, 0.8, 1, uOf(a1, c1), yApex),
        at(a0, c0, yApex, 0.8, 1, uOf(a0, c0), yApex),
        faces.post,
        hint,
      )
    }
    return
  }
  const yCap = lod === 0 ? yApex - CAP_RISE : yApex - CAP_RISE / 2
  const yShaft = lod === 0 ? yCap - capH : yCap
  /** Four sides of a box from y0 to y1, half sizes ha (along) and hc (across). */
  const box = (ha: number, hc: number, y0: number, y1: number, ao0: number, ao1: number, un1: number, face: Face) => {
    const corners: [number, number][] = [
      [ha, hc],
      [-ha, hc],
      [-ha, -hc],
      [ha, -hc],
    ]
    for (let k = 0; k < 4; k++) {
      const [a0, c0] = corners[k],
        [a1, c1] = corners[(k + 1) % 4]
      const ma = (a0 + a1) / 2,
        mc = (c0 + c1) / 2
      const hint: [number, number, number] = [ax * ma + nx * mc, 0, az * ma + nz * mc]
      const w = Math.hypot(a1 - a0, c1 - c0)
      const u0 = post.s * (k % 2 ? 1 : -1)
      buf.quad(
        at(a0, c0, y0, ao0, 0, u0, y0),
        at(a1, c1, y0, ao0, 0, u0 + w, y0),
        at(a1, c1, y1, ao1, un1, u0 + w, y1),
        at(a0, c0, y1, ao1, un1, u0, y1),
        face,
        hint,
      )
    }
  }
  const ha = post.along / 2,
    hc = post.across / 2
  box(ha, hc, -bury, yShaft, 0.72, lod === 0 ? 0.82 : 1, lod === 0 ? 1 : 0, faces.post)
  if (lod === 0) {
    const ka = ha + p.capOver,
      kc = hc + p.capOver
    box(ka, kc, yShaft, yCap, 1, 1, 0, faces.cap)
    // Underside of the cap, over the open top of the shaft.
    buf.quad(at(ka, kc, yShaft, 0.85, 0, ka, kc), at(-ka, kc, yShaft, 0.85, 0, -ka, kc), at(-ka, -kc, yShaft, 0.85, 0, -ka, -kc), at(ka, -kc, yShaft, 0.85, 0, ka, -kc), faces.cap, [0, -1, 0])
    // Four-sided pyramid top.
    const apex = at(0, 0, yApex, 1, 0, 0, 0)
    const rim: [number, number][] = [
      [ka, kc],
      [-ka, kc],
      [-ka, -kc],
      [ka, -kc],
    ]
    for (let k = 0; k < 4; k++) {
      const [a0, c0] = rim[k],
        [a1, c1] = rim[(k + 1) % 4]
      const ma = (a0 + a1) / 2,
        mc = (c0 + c1) / 2
      buf.tri(at(a0, c0, yCap, 1, 0, a0, c0), at(a1, c1, yCap, 1, 0, a1, c1), apex, faces.cap, [ax * ma + nx * mc, 0.5, az * ma + nz * mc])
    }
  } else {
    buf.quad(at(ha, hc, yShaft, 1, 0, ha, hc), at(-ha, hc, yShaft, 1, 0, -ha, hc), at(-ha, -hc, yShaft, 1, 0, -ha, -hc), at(ha, -hc, yShaft, 1, 0, ha, -hc), faces.cap, [0, 1, 0])
  }
}

/**
 * The railing on the coping of one piece, standing on the coping's top (y = h) at every level so it
 * meets the card. Real geometry: a post at each wall post (and just inside a bare end), the bottom and
 * top rail from post centre to post centre (mitred like the wall). LOD0: 8-sided posts with a low cap
 * and 8-sided rails; LOD1: square posts, rails as their front and back faces only; LOD2: none. The bars
 * and their loops are a card per bay (into card, the same at every level): from post centre to post
 * centre on the wall's centre line, following its bends, from inside the coping to the posts' tops,
 * once facing each way; the card material draws the bars from its UVs (u along from the bay's first
 * post, v up from the coping's top, metres; aCardL the bay's length) and the posts and rails too.
 */
function emitRailing(buf: Buf, card: MeshBuf, plan: WallPlan, piece: PiecePlan, lod: WallLod, rp: RailingParams, face: Face, ox: number, oz: number) {
  const h = plan.spec.h
  const y0 = h - 0.03
  const yTop = h + rp.height
  const postTop = yTop + rp.postRise
  const ps = rp.postSize / 2
  const rr = rp.railRadius
  const v = (x: number, y: number, z: number, u: number, vv: number, ao = 1): Vtx => ({ x: x - ox, y, z: z - oz, u, v: vv, ao, under: 0, a: NONE, b: NONE })
  const posts = new Map<string, [number, number, number, number]>()
  for (const k of piece.panels) {
    const panel = plan.panels[k]
    const span = plan.spans.find((s) => s.s0 <= panel.s0 + 1e-4 && panel.s1 <= s.s1 + 1e-4)
    if (!span) continue
    // Railing posts at the wall's posts (panel ends with inset), else just inside a bare end.
    const c0 = panel.inset0 > 0 ? panel.s0 : panel.s0 + ps
    const c1 = panel.inset1 > 0 ? panel.s1 : panel.s1 - ps
    if (c1 - c0 < 2 * ps + 2 * rp.barRadius) continue
    const dirAt = (s: number): [number, number] => {
      const [ax, az] = sweepPoint(plan, span, Math.max(span.s0, s - 0.01), 0)
      const [bx, bz] = sweepPoint(plan, span, Math.min(span.s1, s + 0.01), 0)
      const m = Math.hypot(bx - ax, bz - az) || 1
      return [(bx - ax) / m, (bz - az) / m]
    }
    for (const [s, inset] of [
      [c0, panel.inset0],
      [c1, panel.inset1],
    ] as const) {
      const post = inset > 0 ? plan.posts.find((q) => Math.abs(q.s - s) < 1e-4) : undefined
      const [x, z] = post ? [post.x, post.z] : sweepPoint(plan, span, s, 0)
      const [dx, dz] = post ? [post.dirX, post.dirZ] : dirAt(s)
      posts.set(`${x.toFixed(3)},${z.toFixed(3)}`, [x, z, dx, dz])
    }
    const stations = panelStations(plan, panel, 1).map((s) => Math.min(c1, Math.max(c0, s)))
    stations[0] = c0
    stations[stations.length - 1] = c1
    const line = stations.filter((s, i) => i === 0 || s - stations[i - 1] > 1e-4)
    const on = line.map((s) => sweepPoint(plan, span, s, 0))
    // The card, one quad per straight stretch, once facing each way.
    const loc = (x: number, y: number, z: number): V3 => [x - ox, y, z - oz]
    const L = c1 - c0
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, az] = on[i],
        [bx, bz] = on[i + 1]
      const m = Math.hypot(bx - ax, bz - az) || 1
      const n: V3 = [-(bz - az) / m, 0, (bx - ax) / m]
      const ua = line[i] - c0,
        ub = line[i + 1] - c0
      const A = loc(ax, y0, az),
        B = loc(bx, y0, bz),
        C = loc(bx, postTop, bz),
        D = loc(ax, postTop, az)
      const uA: [number, number] = [ua, y0 - h],
        uB: [number, number] = [ub, y0 - h],
        uC: [number, number] = [ub, postTop - h],
        uD: [number, number] = [ua, postTop - h]
      card.quad(A, B, C, D, uA, uB, uC, uD, n, L)
      card.quad(A, D, C, B, uA, uD, uC, uB, [-n[0], 0, -n[2]], L)
    }
    if (lod === 2) continue
    // Rails, post centre to post centre.
    for (const y of [h + rp.bottomRail, h + railTopRail(rp)]) {
      if (lod === 0) {
        tube(
          buf,
          on.map(([x, z]) => [x, y, z] as V3),
          [0, 1, 0],
          rr,
          face,
          ox,
          oz,
          8,
        )
        continue
      }
      for (let i = 0; i + 1 < line.length; i++) {
        const sa = line[i],
          sb = line[i + 1]
        const P = (s: number, w: number, yy: number) => {
          const [x, z] = sweepPoint(plan, span, s, w)
          return v(x, yy, z, s, yy)
        }
        const [mx, mz] = sweepPoint(plan, span, (sa + sb) / 2, 0)
        const [qx, qz] = sweepPoint(plan, span, (sa + sb) / 2, 1)
        const nx = qx - mx,
          nz = qz - mz
        buf.quadFlat(P(sa, rr, y - rr), P(sb, rr, y - rr), P(sb, rr, y + rr), P(sa, rr, y + rr), face, [nx, 0, nz])
        buf.quadFlat(P(sa, -rr, y - rr), P(sb, -rr, y - rr), P(sb, -rr, y + rr), P(sa, -rr, y + rr), face, [-nx, 0, -nz])
      }
    }
  }
  if (lod === 2) return
  for (const [x, z, dx, dz] of posts.values()) {
    const side: V3 = [-dz, 0, dx]
    if (lod === 0) {
      // Round, with a low cap.
      tube(buf, [[x, y0, z], [x, postTop, z]], side, ps, face, ox, oz, 8)
      const apex = v(x, postTop + ps * 0.6, z, 0, 0)
      for (let j = 0; j < 8; j++) {
        const ring = (t: number) => v(x + ps * (side[0] * Math.cos(t) + dx * Math.sin(t)), postTop, z + ps * (side[2] * Math.cos(t) + dz * Math.sin(t)), t * ps, 0)
        buf.triFlat(ring((j / 8) * Math.PI * 2), ring(((j + 1) / 8) * Math.PI * 2), apex, face, [0, 1, 0])
      }
      continue
    }
    // Square, with a top.
    const nx = -dz,
      nz = dx
    const c: [number, number][] = [
      [ps, ps],
      [-ps, ps],
      [-ps, -ps],
      [ps, -ps],
    ]
    const at = (a: number, cc: number, y: number, u: number, ao = 1) => v(x + dx * a + nx * cc, y, z + dz * a + nz * cc, u, y, ao)
    for (let k = 0; k < 4; k++) {
      const [a0, b0] = c[k],
        [a1, b1] = c[(k + 1) % 4]
      const hint: V3 = [dx * (a0 + a1) + nx * (b0 + b1), 0, dz * (a0 + a1) + nz * (b0 + b1)]
      buf.quadFlat(at(a0, b0, y0, k * ps, 0.85), at(a1, b1, y0, (k + 1) * ps, 0.85), at(a1, b1, postTop, (k + 1) * ps), at(a0, b0, postTop, k * ps), face, hint)
    }
    buf.quadFlat(at(ps, ps, postTop, ps), at(-ps, ps, postTop, -ps), at(-ps, -ps, postTop, -ps), at(ps, -ps, postTop, ps), face, [0, 1, 0])
  }
}

/**
 * A tube of N sides (6 by default) along a path whose points lie in the plane normal to side (a unit
 * vector); smooth normals, rings mitred at the bends (widened in the plane so the tube keeps its
 * thickness), open ends. closed: the last point joins the first.
 */
function tube(buf: Buf, path: V3[], side: V3, r: number, face: Face, ox: number, oz: number, N = 6, closed = false) {
  const rings: { p: V3[]; n: V3[] }[] = []
  let len = 0
  const us: number[] = []
  const m = path.length
  const dir = (a: V3, b: V3): V3 => {
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2]
    const l = Math.hypot(x, y, z) || 1
    return [x / l, y / l, z / l]
  }
  for (let i = 0; i < m; i++) {
    const hasPrev = closed || i > 0,
      hasNext = closed || i < m - 1
    const tin = hasPrev ? dir(path[(i - 1 + m) % m], path[i]) : dir(path[i], path[i + 1])
    const tout = hasNext ? dir(path[i], path[(i + 1) % m]) : tin
    let tx = tin[0] + tout[0],
      ty = tin[1] + tout[1],
      tz = tin[2] + tout[2]
    const tm = Math.hypot(tx, ty, tz) || 1
    tx /= tm
    ty /= tm
    tz /= tm
    const widen = 1 / Math.max(0.3, tx * tin[0] + ty * tin[1] + tz * tin[2])
    // In-plane normal m = t x side.
    const mx = ty * side[2] - tz * side[1],
      my = tz * side[0] - tx * side[2],
      mz = tx * side[1] - ty * side[0]
    const p: V3[] = [],
      n: V3[] = []
    for (let k = 0; k < N; k++) {
      const th = (k / N) * Math.PI * 2
      const c = Math.cos(th),
        s = Math.sin(th)
      n.push([side[0] * c + mx * s, side[1] * c + my * s, side[2] * c + mz * s])
      const sw = s * widen
      p.push([path[i][0] + (side[0] * c + mx * sw) * r, path[i][1] + (side[1] * c + my * sw) * r, path[i][2] + (side[2] * c + mz * sw) * r])
    }
    if (i > 0) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2])
    us.push(len)
    rings.push({ p, n })
  }
  if (closed) {
    rings.push(rings[0])
    us.push(len + Math.hypot(path[0][0] - path[m - 1][0], path[0][1] - path[m - 1][1], path[0][2] - path[m - 1][2]))
  }
  const vt = (q: V3, u: number, vv: number, ao: number): Vtx => ({ x: q[0] - ox, y: q[1], z: q[2] - oz, u, v: vv, ao, under: 0, a: NONE, b: NONE })
  const step = (2 * Math.PI * r) / N
  for (let i = 0; i + 1 < rings.length; i++) {
    const A = rings[i],
      B = rings[i + 1]
    const aoA = !closed && i === 0 ? 0.85 : 1,
      aoB = !closed && i + 1 === rings.length - 1 ? 0.85 : 1
    for (let k = 0; k < N; k++) {
      const k1 = (k + 1) % N
      buf.quadN(vt(A.p[k], us[i], k * step, aoA), vt(A.p[k1], us[i], (k + 1) * step, aoA), vt(B.p[k1], us[i + 1], (k + 1) * step, aoB), vt(B.p[k], us[i + 1], k * step, aoB), A.n[k], A.n[k1], B.n[k1], B.n[k], face)
    }
  }
}

/** The railing's geometry made to merge with the wall's: same indexing, zero bevel where the wall has one. */
function withRailing(wall: T.BufferGeometry, rail: T.BufferGeometry): T.BufferGeometry {
  const n = rail.getAttribute('position').count
  for (const name of Object.keys(wall.attributes)) {
    if (rail.getAttribute(name)) continue
    const a = wall.getAttribute(name) as T.BufferAttribute
    const Ctor = a.array.constructor as new (n: number) => T.TypedArray
    rail.setAttribute(name, new T.BufferAttribute(new Ctor(n * a.itemSize), a.itemSize, a.normalized))
  }
  for (const name of Object.keys(rail.attributes)) if (!wall.getAttribute(name)) rail.deleteAttribute(name)
  if (wall.index && !rail.index) rail.setIndex([...Array(n).keys()])
  if (!wall.index && rail.index) rail = rail.toNonIndexed()
  for (const name of Object.keys(wall.attributes)) {
    const a = wall.getAttribute(name) as T.BufferAttribute,
      b = rail.getAttribute(name) as T.BufferAttribute
    if (a.array.constructor !== b.array.constructor) rail.setAttribute(name, new T.BufferAttribute(new (a.array.constructor as new (x: ArrayLike<number>) => T.TypedArray)(b.array), b.itemSize, a.normalized))
  }
  return mergeGeometries([wall, rail]) ?? wall
}

/** See-through cards (fence mesh panels, railing bars): position, normal, uv, and for railings aCardL. */
class MeshBuf {
  pos: number[] = []
  nrm: number[] = []
  uv: number[] = []
  cardL: number[] = []
  /** A flat quad a b c d (counter-clockwise seen from n's side) with normal n; l: the bay's length (railings). */
  quad(a: V3, b: V3, c: V3, d: V3, ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number], n: V3, l?: number) {
    for (const [p, u] of [
      [a, ua],
      [b, ub],
      [c, uc],
      [a, ua],
      [c, uc],
      [d, ud],
    ] as [V3, [number, number]][]) {
      this.pos.push(...p)
      this.nrm.push(...n)
      this.uv.push(...u)
      if (l !== undefined) this.cardL.push(l)
    }
  }
  geometry(): T.BufferGeometry {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    if (this.cardL.length) g.setAttribute('aCardL', new T.Float32BufferAttribute(this.cardL, 1))
    g.computeBoundingBox()
    g.computeBoundingSphere()
    return g
  }
}

/** Where the kerb of a fence runs: per run between gates, past end posts by kerbEnd, mitred round corners. */
function kerbSpans(plan: WallPlan, fp: FenceParams): SpanPlan[] {
  const { spec, len } = plan
  const [e0, e1] = spec.ends
  return plan.runs.map(([a, b]) => ({
    s0: a < EPS ? (e0.post ? -fp.kerbEnd : -e0.ext) : a,
    s1: b > len - EPS ? (e1.post ? len + fp.kerbEnd : len + e1.ext) : b,
  }))
}

/**
 * One level of a fence piece. kerb: the brick kerb (creased normals, bevel at LOD0 like a wall); rail:
 * posts and frames (explicit normals); mesh: the mesh panels, once per side.
 * LOD0: 8-sided posts with a cap, 6-sided frames, clamps to the posts. LOD1: 4-sided posts and frames.
 * LOD2: 4-sided posts, no frames. The mesh panels are the same at every level.
 */
function emitFence(plan: WallPlan, piece: PiecePlan, pieceIndex: number, lod: WallLod, fp: FenceParams, faces: Record<PartName, Face>, ox: number, oz: number, bury: number, kerb: Buf, rail: Buf, mesh: MeshBuf) {
  const { spec, p } = plan
  const a = spec.t / 2
  const kh = Math.min(p.plinthHeight, spec.h * 0.3)
  const c = lod === 0 ? Math.min(fp.kerbChamfer, a * 0.5, kh * 0.5) : 0
  const lo = pieceIndex === 0 ? -Infinity : piece.s0
  const hi = pieceIndex === plan.pieces.length - 1 ? Infinity : piece.s1
  // Kerb section for side 0 (w >= 0), as in bandsFor.
  const bands: Band[] =
    lod === 0
      ? [
          { part: 'plinth', w0: a, y0: -bury, w1: a, y1: kh - c, ao0: 0.72, ao1: 0.95 },
          { part: 'plinth', w0: a, y0: kh - c, w1: a - c, y1: kh, ao0: 0.95, ao1: 1 },
          { part: 'plinth', w0: a - c, y0: kh, w1: -(a - c), y1: kh, ao0: 1, ao1: 1, both: true },
        ]
      : [
          { part: 'plinth', w0: a, y0: -bury, w1: a, y1: kh, ao0: 0.72, ao1: 0.95 },
          { part: 'plinth', w0: a, y0: kh, w1: -a, y1: kh, ao0: 1, ao1: 1, both: true },
        ]
  for (const span of kerbSpans(plan, fp)) {
    const r0 = Math.max(span.s0, lo),
      r1 = Math.min(span.s1, hi)
    if (r1 - r0 < 1e-4) continue
    const stations = [r0, r1]
    plan.vs.forEach((v, k) => {
      if (k >= 1 && k <= plan.vs.length - 2 && v > r0 + 0.01 && v < r1 - 0.01) stations.push(v)
    })
    stations.sort((x, y) => x - y)
    for (const side of [0, 1] as const) {
      const sg = side === 0 ? 1 : -1
      for (const band of bands) {
        if (band.both && side === 1) continue
        const w0 = band.both ? band.w0 : sg * band.w0,
          w1 = band.both ? band.w1 : sg * band.w1
        const hw = (band.y1 - band.y0) * sg,
          hy = band.both ? 1 : -(band.w1 - band.w0)
        const vertical = Math.abs(band.y1 - band.y0) >= Math.abs(band.w1 - band.w0)
        const make = (s: number, w: number, y: number, ao: number): Vtx => {
          const [x, z] = sweepPoint(plan, span, s, w)
          return { x: x - ox, y, z: z - oz, u: vertical ? sg * s : s, v: vertical ? y : w, ao, under: 0, a: NONE, b: NONE }
        }
        for (let k = 0; k + 1 < stations.length; k++) {
          const s0 = stations[k],
            s1 = stations[k + 1]
          const [mx, mz] = sweepPoint(plan, span, (s0 + s1) / 2, 0)
          const [qx, qz] = sweepPoint(plan, span, (s0 + s1) / 2, 1)
          kerb.quad(make(s0, w0, band.y0, band.ao0), make(s1, w0, band.y0, band.ao0), make(s1, w1, band.y1, band.ao1), make(s0, w1, band.y1, band.ao1), faces[band.part], [(qx - mx) * hw, hy, (qz - mz) * hw])
        }
      }
    }
    // End faces where the kerb stops (not where the piece is cut).
    const section: [number, number][] = c > 0 ? [[a, -bury], [a, kh - c], [a - c, kh], [-(a - c), kh], [-a, kh - c], [-a, -bury]] : [[a, -bury], [a, kh], [-a, kh], [-a, -bury]]
    for (const [s, out] of [
      [span.s0, -1],
      [span.s1, 1],
    ] as const) {
      if (s < lo || s > hi) continue
      const [px, pz] = sweepPoint(plan, span, s, 0)
      const [qx, qz] = sweepPoint(plan, span, s + out * 0.01, 0)
      const hint: V3 = [qx - px, 0, qz - pz]
      const vtx = ([w, y]: [number, number]): Vtx => {
        const [x, z] = sweepPoint(plan, span, s, w)
        return { x: x - ox, y, z: z - oz, u: w, v: y, ao: y < 0.05 ? 0.8 : 1, under: 0, a: NONE, b: NONE }
      }
      for (let k = 1; k + 1 < section.length; k++) kerb.tri(vtx(section[0]), vtx(section[k]), vtx(section[k + 1]), faces.plinth, hint)
    }
  }

  // Posts: round, from inside the kerb to postRise over the frames.
  const R = p.postWidth / 2
  for (const k of piece.posts) {
    const post = plan.posts[k]
    const side: V3 = [-post.dirZ, 0, post.dirX]
    const N = lod === 0 ? 8 : 4
    const top = lod === 0 ? post.top - p.capHeight : post.top
    tube(rail, [[post.x, kh - 0.04, post.z], [post.x, top, post.z]], side, R, faces.post, ox, oz, N)
    if (lod === 0) {
      // Cap: a short sleeve a little wider than the post and a low dome.
      const rc = R + p.capOver
      tube(rail, [[post.x, top, post.z], [post.x, post.top, post.z]], side, rc, faces.cap, ox, oz, N)
      const apex: Vtx = { x: post.x - ox, y: post.top + rc * 0.5, z: post.z - oz, u: 0, v: 0, ao: 1, under: 0, a: NONE, b: NONE }
      for (let j = 0; j < N; j++) {
        const t0 = (j / N) * Math.PI * 2,
          t1 = ((j + 1) / N) * Math.PI * 2
        const ring = (t: number): Vtx => ({ x: post.x - ox + rc * (side[0] * Math.cos(t) + post.dirX * Math.sin(t)), y: post.top, z: post.z - oz + rc * (side[2] * Math.cos(t) + post.dirZ * Math.sin(t)), u: t * rc, v: 0, ao: 1, under: 0, a: NONE, b: NONE })
        rail.triFlat(ring(t0), ring(t1), apex, faces.cap, [0, 1, 0])
      }
    } else if (lod === 1) {
      const apex: Vtx = { x: post.x - ox, y: post.top + R * 0.5, z: post.z - oz, u: 0, v: 0, ao: 1, under: 0, a: NONE, b: NONE }
      for (let j = 0; j < 4; j++) {
        const ring = (t: number): Vtx => ({ x: post.x - ox + R * (side[0] * Math.cos(t) + post.dirX * Math.sin(t)), y: post.top, z: post.z - oz + R * (side[2] * Math.cos(t) + post.dirZ * Math.sin(t)), u: t * R, v: 0, ao: 1, under: 0, a: NONE, b: NONE })
        rail.triFlat(ring((j * Math.PI) / 2), ring(((j + 1) * Math.PI) / 2), apex, faces.cap, [0, 1, 0])
      }
    }
  }

  // Panels: a straight frame from post to post with the mesh inside.
  const fr = fp.frameRadius
  const yb = kh + fp.bottomGap + fr,
    yt = spec.h - fr
  if (yt - yb < 0.2) return
  for (const k of piece.panels) {
    const panel = plan.panels[k]
    const A = onSeg(spec.line, plan.vs, segAt(plan.vs, panel.s0), panel.s0)
    const B = onSeg(spec.line, plan.vs, segAt(plan.vs, panel.s1, panel.s0, panel.s1), panel.s1)
    const L = Math.hypot(B[0] - A[0], B[1] - A[1])
    if (L < 0.3) continue
    const dx = (B[0] - A[0]) / L,
      dz = (B[1] - A[1]) / L
    const n: V3 = [-dz, 0, dx]
    const x0 = panel.inset0 > 0 ? R + fp.frameGap + fr : fr + 0.01
    const x1 = L - (panel.inset1 > 0 ? R + fp.frameGap + fr : fr + 0.01)
    if (x1 - x0 < 0.2) continue
    const P = (x: number, y: number): V3 => [A[0] + dx * x, y, A[1] + dz * x]
    if (lod < 2) tube(rail, [P(x0, yb), P(x1, yb), P(x1, yt), P(x0, yt)], n, fr, faces.railing, ox, oz, lod === 0 ? 6 : 4, true)
    if (lod === 0) {
      // Clamps from the posts to the frame's uprights, near the top and the bottom.
      for (const [inset, xa, xb] of [
        [panel.inset0, R - 0.004, x0 - fr * 0.5],
        [panel.inset1, L - R + 0.004, x1 + fr * 0.5],
      ] as const)
        if (inset > 0) for (const y of [yb + 0.08, yt - 0.08]) tube(rail, [P(xa, y), P(xb, y)], [0, 1, 0], 0.009, faces.railing, ox, oz, 4)
    }
    // The mesh, on the frame's centre plane, once facing each way.
    const L0 = P(x0, yb),
      L1 = P(x1, yb),
      U1 = P(x1, yt),
      U0 = P(x0, yt)
    const loc = (q: V3): V3 => [q[0] - ox, q[1], q[2] - oz]
    const u0: [number, number] = [panel.s0 + x0, yb],
      u1: [number, number] = [panel.s0 + x1, yb],
      u2: [number, number] = [panel.s0 + x1, yt],
      u3: [number, number] = [panel.s0 + x0, yt]
    // Along d then up turns to d x up = n: L0 L1 U1 U0 faces +n, the reverse faces -n.
    mesh.quad(loc(L0), loc(L1), loc(U1), loc(U0), u0, u1, u2, u3, n)
    mesh.quad(loc(L0), loc(U0), loc(U1), loc(L1), u0, u3, u2, u1, [-n[0], 0, -n[2]])
  }
}

export type BuildOptions = { bury?: number; params?: WallgenParams }
export type BuiltWall = { pieces: WallPiece[]; plan: WallPlan; overlays: Map<number, OverlayItem[]>; items: number }

/** Build a wall: pieces cut at posts (each up to params.maxPiece long), three levels each. */
export function buildWallDetailed(spec: WallSpec, params: WallgenParams, opts: { bury?: number } = {}): BuiltWall {
  const p = params.types[spec.type] ?? params.types['plastered-concrete']
  const plan = planWall(spec, p, params.maxPiece)
  const bury = opts.bury ?? p.bury
  const overlays = layoutOverlays(plan, spec, params.overlays)
  const def = WALL_TYPE_DEFS[spec.type] ?? WALL_TYPE_DEFS['plastered-concrete']
  const colours = wallColours(spec, plan)
  const faces = Object.fromEntries(
    (Object.keys(PART) as PartName[]).map((part) => [part, { part, layer: ARCH_LAYER_INDEX[def.layers[part]], col: colours[part] }]),
  ) as Record<PartName, Face>
  const seed = (((spec.seed * 0.6180339) % 1) + 1) % 1
  const rp = def.railing ? params.railings?.[def.railing] : undefined
  if (rp) {
    const c = new T.Color(rp.tint)
    faces.railing = { ...faces.railing, col: [c.r, c.g, c.b] }
  }
  const railTris: [number, number, number][] = []
  const fp = plan.construction === 'fence' && def.fence ? params.fences?.[def.fence] : undefined
  if (fp) {
    const c = new T.Color(fp.tint)
    for (const part of ['post', 'cap', 'railing'] as const) faces[part] = { ...faces[part], col: [c.r, c.g, c.b] }
    faces.plinth = { ...faces.plinth, col: colours.panel }
  }
  const pieces: WallPiece[] = []
  for (const piece of plan.pieces) {
    const s0 = Math.max(0, Math.min(plan.len, piece.s0))
    const i = segAt(plan.vs, s0)
    const [x0, z0] = onSeg(spec.line, plan.vs, i, s0)
    const ox = Math.round(x0),
      oz = Math.round(z0)
    const meshes: T.BufferGeometry[] = []
    const lods = ([0, 1, 2] as WallLod[]).map((lod) => {
      if (fp) {
        const kerb = new Buf(seed),
          rail = new Buf(seed),
          mesh = new MeshBuf()
        emitFence(plan, piece, pieces.length, lod, fp, faces, ox, oz, bury, kerb, rail, mesh)
        let g = toCreasedNormals(kerb.geometry(), CREASE)
        if (lod === 0) g = bakeBevel(g, { maxWidth: 0.03 }).geometry
        if (!rail.empty) g = withRailing(g, rail.geometry())
        g.computeBoundingBox()
        g.computeBoundingSphere()
        meshes.push(mesh.geometry())
        return g
      }
      const buf = new Buf(seed)
      const bands = bandsFor(lod, spec, plan, bury)
      if (lod === 0) {
        for (const k of piece.panels) {
          const panel = plan.panels[k]
          const span = plan.spans.find((sp) => sp.s0 <= panel.s0 + 1e-4 && panel.s1 <= sp.s1 + 1e-4)
          if (span) emitSweep(buf, plan, panel, span, lod, bands, faces, ox, oz, overlays)
        }
      } else {
        // LOD1/LOD2: merge contiguous panels in the same span into one swept wall run (metres UVs repeat identically).
        const emptyOv = new Map<number, OverlayItem[]>()
        const runs: { panel: PanelPlan; span: SpanPlan }[] = []
        for (const k of piece.panels) {
          const panel = plan.panels[k]
          const span = plan.spans.find((sp) => sp.s0 <= panel.s0 + 1e-4 && panel.s1 <= sp.s1 + 1e-4)
          if (!span) continue
          const prev = runs[runs.length - 1]
          if (prev && prev.span === span && Math.abs(prev.panel.s1 - panel.s0) < 1e-3) {
            prev.panel.s1 = panel.s1
            prev.panel.inset1 = panel.inset1
          } else {
            runs.push({ panel: { ...panel }, span })
          }
        }
        for (const r of runs) emitSweep(buf, plan, r.panel, r.span, lod, bands, faces, ox, oz, emptyOv)
      }
      if (lod < 2) for (const k of piece.posts) emitPost(buf, plan.posts[k], plan, lod, faces, ox, oz, bury)
      let g = toCreasedNormals(buf.geometry(), CREASE)
      if (lod === 0) g = bakeBevel(g, { maxWidth: 0.03 }).geometry
      if (rp) {
        const rb = new Buf(seed),
          card = new MeshBuf()
        emitRailing(rb, card, plan, piece, lod, rp, faces.railing, ox, oz)
        meshes.push(card.geometry())
        railTris[pieces.length] ??= [0, 0, 0]
        railTris[pieces.length][lod] = rb.pos.length / 9
        if (!rb.empty) g = withRailing(g, rb.geometry())
      }
      g.computeBoundingBox()
      g.computeBoundingSphere()
      return g
    }) as [T.BufferGeometry, T.BufferGeometry, T.BufferGeometry]
    const meshTris = meshes.map((g) => g.getAttribute('position').count / 3) as [number, number, number]
    const tris = lods.map((g, l) => (g.index ? g.index.count : g.getAttribute('position').count) / 3 + (meshTris[l] ?? 0)) as [number, number, number]
    const bounds = lods[0].boundingBox!.clone()
    if (meshes.length) bounds.union(meshes[0].boundingBox!)
    bounds.min.x += ox
    bounds.max.x += ox
    bounds.min.z += oz
    bounds.max.z += oz
    const meshStyle = fp ? 'fences.' + def.fence : rp ? 'railings.' + def.railing : undefined
    const extra = meshes.length ? { mesh: meshes as [T.BufferGeometry, T.BufferGeometry, T.BufferGeometry], meshTris, meshStyle } : {}
    pieces.push({ lods, tris, bounds, origin: [ox, oz], railTris: railTris[pieces.length], ...extra })
  }
  let items = 0
  for (const list of overlays.values()) items += list.length
  return { pieces, plan, overlays, items }
}

export function buildWall(spec: WallSpec, params: WallgenParams, opts: { bury?: number } = {}): WallPiece[] {
  return buildWallDetailed(spec, params, opts).pieces
}
