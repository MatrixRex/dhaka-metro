// Procedural mesh toolkit: triangle/quad builder with orthographic atlas projection,
// auto-smooth normals with crease angle, lofted sections, rounded boxes, tubes, ellipsoids.
import { type AtlasLayout, cellUV, cellPx, FLAT_CELLS } from './layout.ts'
import type { MeshData } from './types.ts'

export const CLS = { paint: 0, glass: 1, rubber: 2, chrome: 3, fabric: 4, literal: 5, mannequin: 6 } as const
export const EMIT = { none: 0, head: 1, tail: 2, amber: 3, marker: 4 } as const

export type Vec3 = [number, number, number]
export type Vec2 = [number, number]

export interface TriOpts {
  /** explicit atlas uvs per corner (otherwise orthographic projection picks the cell) */
  uv?: [Vec2, Vec2, Vec2]
  /** explicit normals per corner */
  n?: [Vec3, Vec3, Vec3]
  cls?: number
  light?: number
  col?: Vec3 | [Vec3, Vec3, Vec3]
}

type ProjMode = 'sideL' | 'sideR' | 'top' | 'front' | 'rear' | 'bottom'

export class Builder {
  layout: AtlasLayout
  // corner data
  px: number[] = []
  py: number[] = []
  pz: number[] = []
  u: number[] = []
  v: number[] = []
  nx: number[] = []
  ny: number[] = []
  nz: number[] = []
  hasN: number[] = []
  cls: number[] = []
  light: number[] = []
  cr: number[] = []
  cg: number[] = []
  cb: number[] = []
  tris: number[] = []
  /** Axle (height, z) of the wheel being added, which its corners turn about. (0, 0): fixed. */
  axle: Vec2 = [0, 0]
  /** Steering pivot (x, z, enabled) for front wheels, forks and handlebars. */
  steerPivot: Vec3 = [0, 0, 0]
  private ay: number[] = []
  private az: number[] = []
  private spx: number[] = []
  private spz: number[] = []
  private spe: number[] = []

  constructor(layout: AtlasLayout) {
    this.layout = layout
  }

  private flatUV(name: string): Vec2 {
    const c = this.layout.cells[name]
    return [(c.x + c.w / 2) / this.layout.size, (c.y + c.h / 2) / this.layout.size]
  }

  private autoUV(p: Vec3[], fn: Vec3): [Vec2, Vec2, Vec2] {
    const ax = Math.abs(fn[0])
    const ay = Math.abs(fn[1])
    const az = Math.abs(fn[2])
    let mode: ProjMode
    if (ax >= ay && ax >= az) mode = fn[0] > 0 ? 'sideL' : 'sideR'
    else if (ay >= az) mode = fn[1] > 0 ? 'top' : 'bottom'
    else mode = fn[2] > 0 ? 'front' : 'rear'
    const L = this.layout
    if (mode === 'bottom') {
      const f = this.flatUV('flatDark')
      return [f, f, f]
    }
    if (mode === 'top') {
      return p.map((q) => cellUV(L, 'top', q[0], q[2])) as [Vec2, Vec2, Vec2]
    }
    if (mode === 'sideL' || mode === 'sideR') {
      return p.map((q) => cellUV(L, mode, q[2], q[1])) as [Vec2, Vec2, Vec2]
    }
    return p.map((q) => cellUV(L, mode, q[0], q[1])) as [Vec2, Vec2, Vec2]
  }

  /** explicit uv for flat-coloured helper geometry */
  uvFlat(
    name: 'flatBody' | 'flatStripe' | 'flatTrim' | 'flatDark' | 'flatLight' | 'flatWhite' | 'flatChrome' | 'flatFabric',
  ): Vec2 {
    return this.flatUV(name)
  }

  addTri(p0: Vec3, p1: Vec3, p2: Vec3, o: TriOpts = {}) {
    const e1x = p1[0] - p0[0],
      e1y = p1[1] - p0[1],
      e1z = p1[2] - p0[2]
    const e2x = p2[0] - p0[0],
      e2y = p2[1] - p0[1],
      e2z = p2[2] - p0[2]
    let fnx = e1y * e2z - e1z * e2y
    let fny = e1z * e2x - e1x * e2z
    let fnz = e1x * e2y - e1y * e2x
    const len = Math.hypot(fnx, fny, fnz)
    if (len < 1e-10) return
    fnx /= len
    fny /= len
    fnz /= len
    const pts: Vec3[] = [p0, p1, p2]
    const uv = o.uv ?? this.autoUV(pts, [fnx, fny, fnz])
    const c = o.cls ?? CLS.paint
    const li = o.light ?? EMIT.none
    const base = this.px.length
    for (let i = 0; i < 3; i++) {
      const p = pts[i]
      this.px.push(p[0])
      this.py.push(p[1])
      this.pz.push(p[2])
      this.ay.push(this.axle[0])
      this.az.push(this.axle[1])
      this.spx.push(this.steerPivot[0])
      this.spz.push(this.steerPivot[1])
      this.spe.push(this.steerPivot[2])
      this.u.push(uv[i][0])
      this.v.push(uv[i][1])
      if (o.n) {
        const n = o.n[i]
        this.nx.push(n[0])
        this.ny.push(n[1])
        this.nz.push(n[2])
        this.hasN.push(1)
      } else {
        this.nx.push(0)
        this.ny.push(0)
        this.nz.push(0)
        this.hasN.push(0)
      }
      this.cls.push(c)
      this.light.push(li)
      if (o.col) {
        const col = typeof o.col[0] === 'number' ? (o.col as Vec3) : (o.col as Vec3[])[i]
        this.cr.push(col[0])
        this.cg.push(col[1])
        this.cb.push(col[2])
      } else {
        this.cr.push(1)
        this.cg.push(1)
        this.cb.push(1)
      }
    }
    this.tris.push(base, base + 1, base + 2)
  }

  /** quad p0→p1→p2→p3 counter-clockwise as seen from the front; per-corner opts supported via arrays */
  addQuad(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, o: QuadOpts = {}) {
    const n = o.n
    const uv = o.uv
    const col = o.col
    const pickCol = (i: number): Vec3 | undefined => {
      if (!col) return undefined
      return typeof col[0] === 'number' ? (col as Vec3) : (col as Vec3[])[i]
    }
    // split along 0-2 to keep triangles consistent with per-corner attrs
    const triA: TriOpts = { cls: o.cls, light: o.light }
    if (n) triA.n = [n[0], n[1], n[2]]
    if (uv) triA.uv = [uv[0], uv[1], uv[2]]
    const cA = pickCol(0)
    if (cA) triA.col = cA
    this.addTri(p0, p1, p2, triA)
    const triB: TriOpts = { cls: o.cls, light: o.light }
    if (n) triB.n = [n[0], n[2], n[3]]
    if (uv) triB.uv = [uv[0], uv[2], uv[3]]
    const cB = pickCol(2)
    if (cB) triB.col = cB
    this.addTri(p0, p2, p3, triB)
  }

  finalize(creaseDeg = 48): MeshData {
    const nTris = this.tris.length / 3
    const faceN = new Float32Array(nTris * 3)
    const faceA = new Float32Array(nTris)
    const keys: string[] = new Array(nTris)
    const posMap = new Map<string, number[]>()
    const q = (x: number, k: number) => Math.round(x * k)
    for (let t = 0; t < nTris; t++) {
      const i0 = this.tris[t * 3],
        i1 = this.tris[t * 3 + 1],
        i2 = this.tris[t * 3 + 2]
      const e1x = this.px[i1] - this.px[i0],
        e1y = this.py[i1] - this.py[i0],
        e1z = this.pz[i1] - this.pz[i0]
      const e2x = this.px[i2] - this.px[i0],
        e2y = this.py[i2] - this.py[i0],
        e2z = this.pz[i2] - this.pz[i0]
      let ax = e1y * e2z - e1z * e2y,
        ay = e1z * e2x - e1x * e2z,
        az = e1x * e2y - e1y * e2x
      const len = Math.hypot(ax, ay, az) || 1e-12
      faceN[t * 3] = ax / len
      faceN[t * 3 + 1] = ay / len
      faceN[t * 3 + 2] = az / len
      faceA[t] = len * 0.5
      for (const ci of [i0, i1, i2]) {
        const k = `${q(this.px[ci], 20000)},${q(this.py[ci], 20000)},${q(this.pz[ci], 20000)}`
        keys[ci] = k
        let arr = posMap.get(k)
        if (!arr) {
          arr = []
          posMap.set(k, arr)
        }
        // each corner slot maps to its triangle: corner index / 3
        arr.push(Math.floor(ci / 3))
      }
    }
    const cosT = Math.cos((creaseDeg * Math.PI) / 180)
    // output
    const outIdx: number[] = []
    const oPos: number[] = []
    const oNrm: number[] = []
    const oUv: number[] = []
    const oCol: number[] = []
    const oCls: number[] = []
    const oLight: number[] = []
    const oAxle: number[] = []
    const oSteerPivot: number[] = []
    const vmap = new Map<string, number>()
    const nCorners = this.px.length
    for (let ci = 0; ci < nCorners; ci++) {
      const t = Math.floor(ci / 3)
      let n0x: number, n0y: number, n0z: number
      if (this.hasN[ci]) {
        n0x = this.nx[ci]
        n0y = this.ny[ci]
        n0z = this.nz[ci]
        const l = Math.hypot(n0x, n0y, n0z) || 1
        n0x /= l
        n0y /= l
        n0z /= l
      } else {
        const fx = faceN[t * 3],
          fy = faceN[t * 3 + 1],
          fz = faceN[t * 3 + 2]
        let sx = 0,
          sy = 0,
          sz = 0
        const arr = posMap.get(keys[ci])!
        for (const tj of arr) {
          const dx = faceN[tj * 3],
            dy = faceN[tj * 3 + 1],
            dz = faceN[tj * 3 + 2]
          if (dx * fx + dy * fy + dz * fz >= cosT) {
            const w = faceA[tj]
            sx += dx * w
            sy += dy * w
            sz += dz * w
          }
        }
        const l = Math.hypot(sx, sy, sz) || 1
        n0x = sx / l
        n0y = sy / l
        n0z = sz / l
      }
      const key =
        `${q(this.px[ci], 20000)},${q(this.py[ci], 20000)},${q(this.pz[ci], 20000)}|` +
        `${q(n0x, 1000)},${q(n0y, 1000)},${q(n0z, 1000)}|` +
        `${q(this.u[ci], 100000)},${q(this.v[ci], 100000)}|${this.cls[ci]}|${this.light[ci]}|` +
        `${q(this.cr[ci], 255)},${q(this.cg[ci], 255)},${q(this.cb[ci], 255)}|` +
        `${q(this.ay[ci], 1000)},${q(this.az[ci], 1000)}` +
        `|${q(this.spx[ci], 1000)},${q(this.spz[ci], 1000)},${this.spe[ci]}`
      let vi = vmap.get(key)
      if (vi === undefined) {
        vi = oPos.length / 3
        vmap.set(key, vi)
        oPos.push(this.px[ci], this.py[ci], this.pz[ci])
        oNrm.push(n0x, n0y, n0z)
        oUv.push(this.u[ci], this.v[ci])
        oCol.push(this.cr[ci], this.cg[ci], this.cb[ci])
        oCls.push(this.cls[ci])
        oLight.push(this.light[ci])
        oAxle.push(this.ay[ci], this.az[ci])
        oSteerPivot.push(this.spx[ci], this.spz[ci], this.spe[ci])
      }
      outIdx.push(vi)
    }
    return {
      position: new Float32Array(oPos),
      normal: new Float32Array(oNrm),
      uv: new Float32Array(oUv),
      color: new Float32Array(oCol),
      cls: new Float32Array(oCls),
      light: new Float32Array(oLight),
      axle: new Float32Array(oAxle),
      steerPivot: new Float32Array(oSteerPivot),
      index: new Uint32Array(outIdx),
    }
  }
}

export type QuadOpts = Omit<TriOpts, 'uv' | 'n' | 'col'> & {
  uv?: [Vec2, Vec2, Vec2, Vec2]
  n?: [Vec3, Vec3, Vec3, Vec3]
  col?: Vec3 | [Vec3, Vec3, Vec3, Vec3]
}

// ---------------------------------------------------------------- math helpers
export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: Vec3) => Math.hypot(a[0], a[1], a[2]),
  norm: (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1
    return [a[0] / l, a[1] / l, a[2] / l]
  },
}

export function addRoundedBox(
  b: Builder,
  center: Vec3,
  size: Vec3,
  r: number,
  o: { cls?: number; col?: Vec3; uv?: Vec2; light?: number; segs?: number; edge?: number; n?: boolean } = {},
) {
  const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2]
  const rr = Math.min(r, hx - 1e-4, hy - 1e-4, hz - 1e-4)
  const nIn = o.segs ?? 1
  const nEdge = o.edge ?? 3
  const axisCoords = (h: number): number[] => {
    if (!rr) return [-h, h]
    const inner = h - rr
    const arr: number[] = []
    for (let i = 0; i < nEdge; i++) arr.push(-h + (rr * i) / nEdge)
    for (let i = 0; i < nIn; i++) arr.push(-inner + (2 * inner * i) / nIn)
    for (let i = 0; i < nEdge; i++) arr.push(inner + (rr * i) / nEdge)
    arr.push(h)
    return arr
  }
  const xs = axisCoords(hx),
    ys = axisCoords(hy),
    zs = axisCoords(hz)
  const uv = o.uv ?? b.uvFlat('flatBody')
  const cls = o.cls ?? CLS.paint
  const col = o.col
  const round = (p: Vec3): { p: Vec3; n: Vec3 } => {
    const inner: Vec3 = [
      Math.max(-(hx - rr), Math.min(hx - rr, p[0])),
      Math.max(-(hy - rr), Math.min(hy - rr, p[1])),
      Math.max(-(hz - rr), Math.min(hz - rr, p[2])),
    ]
    const d: Vec3 = [p[0] - inner[0], p[1] - inner[1], p[2] - inner[2]]
    const l = Math.hypot(d[0], d[1], d[2])
    if (l < 1e-9) return { p: v3.add(p, center), n: [0, 1, 0] }
    const n: Vec3 = [d[0] / l, d[1] / l, d[2] / l]
    const q: Vec3 = [
      center[0] + inner[0] + n[0] * rr,
      center[1] + inner[1] + n[1] * rr,
      center[2] + inner[2] + n[2] * rr,
    ]
    return { p: q, n }
  }
  const face = (grid: (u: number, v: number) => Vec3, uList: number[], vList: number[], flip: boolean) => {
    for (let i = 0; i < uList.length - 1; i++) {
      for (let j = 0; j < vList.length - 1; j++) {
        const c00 = round(grid(uList[i], vList[j]))
        const c10 = round(grid(uList[i + 1], vList[j]))
        const c11 = round(grid(uList[i + 1], vList[j + 1]))
        const c01 = round(grid(uList[i], vList[j + 1]))
        const quad = flip ? [c00, c01, c11, c10] : [c00, c10, c11, c01]
        // two triangles
        const t1: TriOpts = { cls, light: o.light }
        const t2: TriOpts = { cls, light: o.light }
        if (rr && o.n !== false) {
          t1.n = [quad[0].n, quad[1].n, quad[2].n]
          t2.n = [quad[0].n, quad[2].n, quad[3].n]
        }
        t1.uv = [uv, uv, uv]
        t2.uv = [uv, uv, uv]
        if (col) {
          t1.col = col
          t2.col = col
        }
        b.addTri(quad[0].p, quad[1].p, quad[2].p, t1)
        b.addTri(quad[0].p, quad[2].p, quad[3].p, t2)
      }
    }
  }
  // +Z, -Z faces (u = x, v = y)
  face((u, v) => [u, v, hz], xs, ys, false)
  face((u, v) => [u, v, -hz], xs, ys, true)
  // +X, -X faces (u = z, v = y)
  face((u, v) => [hx, v, u], zs, ys, true)
  face((u, v) => [-hx, v, u], zs, ys, false)
  // +Y, -Y faces (u = x, v = z)
  face((u, v) => [u, hy, v], xs, zs, true)
  face((u, v) => [u, -hy, v], xs, zs, false)
  void col
}

type Tri = [Vec3, Vec3, Vec3]

/** UV-sphere / ellipsoid with explicit normals */
export function addEllipsoid(
  b: Builder,
  center: Vec3,
  radii: Vec3,
  o: {
    segs?: number
    rings?: number
    cls?: number
    col?: Vec3
    uv?: Vec2
    light?: number
    rotZ?: number
    rotX?: number
  } = {},
) {
  const segs = o.segs ?? 10
  const rings = o.rings ?? 6
  const uv = o.uv ?? b.uvFlat('flatBody')
  const cls = o.cls ?? CLS.paint
  const rz = o.rotZ ?? 0
  const rx = o.rotX ?? 0
  const rot = (p: Vec3): Vec3 => {
    let [x, y, z] = p
    if (rz) {
      const c = Math.cos(rz),
        s = Math.sin(rz)
      ;[x, y] = [x * c - y * s, x * s + y * c]
    }
    if (rx) {
      const c = Math.cos(rx),
        s = Math.sin(rx)
      ;[y, z] = [y * c - z * s, y * s + z * c]
    }
    return [x, y, z]
  }
  const P = (i: number, j: number): { p: Vec3; n: Vec3 } => {
    const th = (i / segs) * Math.PI * 2
    const ph = (j / rings) * Math.PI
    const sx = Math.sin(ph) * Math.cos(th)
    const sy = Math.cos(ph)
    const sz = Math.sin(ph) * Math.sin(th)
    const p = v3.add(center, rot([sx * radii[0], sy * radii[1], sz * radii[2]]))
    const n0: Vec3 = [sx / radii[0], sy / radii[1], sz / radii[2]]
    const n = v3.norm(rot(n0))
    return { p, n }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = P(i, j),
        bb = P(i + 1, j),
        c = P(i + 1, j + 1),
        d = P(i, j + 1)
      const attr = { cls, uv: [uv, uv, uv] as [Vec2, Vec2, Vec2], col: o.col, light: o.light }
      if (j > 0) b.addTri(a.p, bb.p, c.p, { ...attr, n: [a.n, bb.n, c.n] })
      if (j < rings - 1) b.addTri(a.p, c.p, d.p, { ...attr, n: [a.n, c.n, d.n] })
    }
  }
}

/** tube swept along a polyline (parallel transport frames), round cross-section */
export function addTube(
  b: Builder,
  pts: Vec3[],
  r: number | ((t: number) => number),
  o: { segs?: number; cls?: number; col?: Vec3; uv?: Vec2; cap?: boolean; light?: number; closed?: boolean } = {},
) {
  const segs = o.segs ?? 6
  const uv = o.uv ?? b.uvFlat('flatBody')
  const cls = o.cls ?? CLS.paint
  const n = pts.length
  // tangents
  const tans: Vec3[] = []
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)],
      c = pts[Math.min(n - 1, i + 1)]
    tans.push(v3.norm(v3.sub(c, a)))
  }
  // initial normal
  let ref: Vec3 = Math.abs(tans[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
  let nrm = v3.norm(v3.cross(tans[0], ref))
  const frames: { nrm: Vec3; bin: Vec3; r: number; p: Vec3 }[] = []
  for (let i = 0; i < n; i++) {
    const t = tans[i]
    // re-orthogonalise nrm against tangent
    nrm = v3.norm(v3.sub(nrm, v3.scale(t, v3.dot(nrm, t))))
    const bin = v3.cross(t, nrm)
    const rad = typeof r === 'function' ? r(i / (n - 1)) : r
    frames.push({ nrm, bin, r: rad, p: pts[i] })
  }
  const ring = (f: (typeof frames)[number], k: number): { p: Vec3; n: Vec3 } => {
    const a = (k / segs) * Math.PI * 2
    const dir: Vec3 = [
      f.nrm[0] * Math.cos(a) + f.bin[0] * Math.sin(a),
      f.nrm[1] * Math.cos(a) + f.bin[1] * Math.sin(a),
      f.nrm[2] * Math.cos(a) + f.bin[2] * Math.sin(a),
    ]
    return { p: [f.p[0] + dir[0] * f.r, f.p[1] + dir[1] * f.r, f.p[2] + dir[2] * f.r], n: dir }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < segs; k++) {
      const a = ring(frames[i], k),
        a1 = ring(frames[i], k + 1)
      const c = ring(frames[i + 1], k),
        c1 = ring(frames[i + 1], k + 1)
      b.addTri(a.p, c1.p, c.p, { cls, n: [a.n, c1.n, c.n], uv: [uv, uv, uv], col: o.col, light: o.light })
      b.addTri(a.p, a1.p, c1.p, { cls, n: [a.n, a1.n, c1.n], uv: [uv, uv, uv], col: o.col, light: o.light })
    }
  }
  if (o.cap) {
    const capEnd = (f: (typeof frames)[number], flip: boolean) => {
      const t = v3.scale(tans[flip ? n - 1 : 0], flip ? 1 : -1)
      for (let k = 0; k < segs; k++) {
        const a = ring(f, k),
          a1 = ring(f, k + 1)
        if (!flip) b.addTri(f.p, a1.p, a.p, { cls, n: [t, t, t], uv: [uv, uv, uv], col: o.col, light: o.light })
        else b.addTri(f.p, a.p, a1.p, { cls, n: [t, t, t], uv: [uv, uv, uv], col: o.col, light: o.light })
      }
    }
    capEnd(frames[0], false)
    capEnd(frames[n - 1], true)
  }
}

/** flat disc / fan facing +Z in local frame given by centre, axis & up */
export function addDisc(
  b: Builder,
  center: Vec3,
  normal: Vec3,
  radius: number,
  o: { segs?: number; cls?: number; col?: Vec3; uv?: (r: number, ang: number) => Vec2; light?: number } = {},
) {
  const segs = o.segs ?? 12
  const uv = o.uv ? o.uv(0, 0) : b.uvFlat('flatDark')
  const nrm = v3.norm(normal)
  const ux = Math.abs(nrm[1]) < 0.9 ? v3.norm(v3.cross(nrm, [0, 1, 0])) : v3.norm(v3.cross(nrm, [1, 0, 0]))
  const uy = v3.cross(nrm, ux)
  const at = (ang: number): Vec3 => [
    center[0] + (ux[0] * Math.cos(ang) + uy[0] * Math.sin(ang)) * radius,
    center[1] + (ux[1] * Math.cos(ang) + uy[1] * Math.sin(ang)) * radius,
    center[2] + (ux[2] * Math.cos(ang) + uy[2] * Math.sin(ang)) * radius,
  ]
  const cls = o.cls ?? CLS.paint
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * Math.PI * 2
    const a1 = ((k + 1) / segs) * Math.PI * 2
    const p1 = at(a0),
      p2 = at(a1)
    if (o.uv) {
      b.addTri(center, p1, p2, {
        cls,
        n: [nrm, nrm, nrm],
        uv: [o.uv(0, 0), o.uv(1, a0), o.uv(1, a1)],
        col: o.col,
        light: o.light,
      })
    } else {
      b.addTri(center, p1, p2, { cls, n: [nrm, nrm, nrm], uv: [uv, uv, uv], col: o.col, light: o.light })
    }
  }
}

/** convenience: disc uv mapper for atlas wheel element cells (uv-space, uses layout 'wheel' cell) */
export function wheelDiscUV(layout: AtlasLayout, cellSizeFrac = 0.494): (r: number, ang: number) => Vec2 {
  const c = layout.cells.wheel
  // disc lies in the wheel's own local plane; the caller passes angle in that plane.
  // local axes: u along vehicle forward (-Z left / +Z right?), handled by caller with sign.
  return (r: number, ang: number): Vec2 => {
    const rr = r * cellSizeFrac
    const fx = c.x + c.w * (0.5 + Math.cos(ang) * rr)
    const fy = c.y + c.h * (0.5 + Math.sin(ang) * rr)
    return [fx / layout.size, fy / layout.size]
  }
}

export { cellPx, cellUV, FLAT_CELLS }
export type { Tri }
