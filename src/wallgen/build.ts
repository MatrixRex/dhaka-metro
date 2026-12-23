// Wall geometry from a plan: a cross-section swept along the line (mitred at gentle bends, broken
// at corner posts), square posts with a cap, three levels of detail. Every vertex carries what the
// architecture shader reads (aArchLayer, aAO, aSeed, aUnder, colour, UVs in metres) plus aPart and the
// two overlay items of its panel face (aOverlayA/B: local u, local v, atlas cell, seed; cell -1 = none).
//
// Each band of the section is split at the same stations per panel (the panel's ends, its middle and
// the line's points in between), so bands that meet share their vertices: no T-junctions. The sweep
// has no end caps and no bottom: every open end is inside a post, inside the wall it abuts, or buried.
import * as T from 'three'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { bakeBevel } from '../bevel/bake.ts'
import { ARCH_LAYER_INDEX } from './layers.ts'
import { faceKey, hash3, layoutOverlays, mulberry, type OverlayItem } from './overlays.ts'
import { onSeg, planWall, segAt, segDir, type PanelPlan, type PostPlan, type SpanPlan, type WallPlan } from './plan.ts'
import { PART, WALL_TYPE_DEFS, type PartName, type WallLod, type WallPiece, type WallSpec, type WallgenParams } from './types.ts'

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
  private seed: number
  constructor(seed: number) {
    this.seed = seed
  }
  private vert(v: Vtx, f: Face) {
    this.pos.push(v.x, v.y, v.z)
    this.uv.push(v.u, v.v)
    this.col.push(...f.col)
    this.layer.push(f.layer)
    this.ao.push(v.ao)
    this.under.push(v.under)
    this.part.push(PART[f.part])
    this.ovA.push(...v.a)
    this.ovB.push(...v.b)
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
  geometry(): T.BufferGeometry {
    const g = new T.BufferGeometry()
    const n = this.pos.length / 3
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aArchLayer', new T.Float32BufferAttribute(this.layer, 1))
    g.setAttribute('aAO', new T.Float32BufferAttribute(this.ao, 1))
    g.setAttribute('aSeed', new T.Float32BufferAttribute(new Array(n).fill(this.seed), 1))
    g.setAttribute('aUnder', new T.Float32BufferAttribute(this.under, 1))
    g.setAttribute('aPart', new T.Float32BufferAttribute(this.part, 1))
    g.setAttribute('aOverlayA', new T.Float32BufferAttribute(this.ovA, 4))
    g.setAttribute('aOverlayB', new T.Float32BufferAttribute(this.ovB, 4))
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
  }
}

function emitSweep(buf: Buf, plan: WallPlan, panel: PanelPlan, span: SpanPlan, lod: WallLod, bands: Band[], faces: Record<PartName, Face>, ox: number, oz: number, ov: Map<number, OverlayItem[]>) {
  const stations = panelStations(plan, panel, lod)
  for (const side of [0, 1] as const) {
    const sg = side === 0 ? 1 : -1
    const items = ov.get(faceKey(panel.index, side))
    for (const band of bands) {
      if (band.both && side === 1) continue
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
        const col = lod === 0 && isPanel ? columnAo(panel, s) : 1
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
  const pieces: WallPiece[] = []
  for (const piece of plan.pieces) {
    const s0 = Math.max(0, Math.min(plan.len, piece.s0))
    const i = segAt(plan.vs, s0)
    const [x0, z0] = onSeg(spec.line, plan.vs, i, s0)
    const ox = Math.round(x0),
      oz = Math.round(z0)
    const lods = ([0, 1, 2] as WallLod[]).map((lod) => {
      const buf = new Buf(seed)
      const bands = bandsFor(lod, spec, plan, bury)
      for (const k of piece.panels) {
        const panel = plan.panels[k]
        const span = plan.spans.find((sp) => sp.s0 <= panel.s0 + 1e-4 && panel.s1 <= sp.s1 + 1e-4)
        if (span) emitSweep(buf, plan, panel, span, lod, bands, faces, ox, oz, overlays)
      }
      if (lod < 2) for (const k of piece.posts) emitPost(buf, plan.posts[k], plan, lod, faces, ox, oz, bury)
      let g = toCreasedNormals(buf.geometry(), CREASE)
      if (lod === 0) g = bakeBevel(g, { maxWidth: 0.03 }).geometry
      g.computeBoundingBox()
      g.computeBoundingSphere()
      return g
    }) as [T.BufferGeometry, T.BufferGeometry, T.BufferGeometry]
    const tris = lods.map((g) => (g.index ? g.index.count : g.getAttribute('position').count) / 3) as [number, number, number]
    const bounds = lods[0].boundingBox!.clone()
    bounds.min.x += ox
    bounds.max.x += ox
    bounds.min.z += oz
    bounds.max.z += oz
    pieces.push({ lods, tris, bounds, origin: [ox, oz] })
  }
  let items = 0
  for (const list of overlays.values()) items += list.length
  return { pieces, plan, overlays, items }
}

export function buildWall(spec: WallSpec, params: WallgenParams, opts: { bury?: number } = {}): WallPiece[] {
  return buildWallDetailed(spec, params, opts).pieces
}
