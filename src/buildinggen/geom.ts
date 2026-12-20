// Geometry accumulator for the building generator.
// Everything is emitted in a local orthonormal frame (u right, v up, w outward) so that facade
// modules can be authored in 2D bay coordinates and reused on any footprint edge.
// Vertex layout: position, normal, uv (tile units), color, aPart, aAO, aSeed, aExtra(aspect, under)
import * as T from 'three'

/** Part ids: select the texture + shading rules in the shared building shader. */
export const PART = {
  plaster: 0,
  concrete: 1,
  trim: 2,
  glass: 3,
  metal: 4,
  shutter: 5,
  sign: 6,
  brick: 7,
  tile: 8,
  tin: 9,
  wood: 10,
  grille: 11, // alpha-tested cutout quads (go into the cutout geometry)
  glassFlat: 12, // flat-LOD glass: frame border painted in the shader
  plastic: 13,
  void: 14, // dark interior / opening
  paint: 15,
  curtain: 16,
  roof: 17,
  panel: 18,
  dustyTin: 19, // corrugated sheet under a coat of road dust
} as const

/** metres per texture repeat for each part */
const TILE: Record<number, number> = {
  [PART.plaster]: 2.4,
  [PART.concrete]: 2.2,
  [PART.trim]: 1.4,
  [PART.metal]: 1.2,
  [PART.shutter]: 0.62,
  [PART.sign]: 1.8,
  [PART.brick]: 1.95,
  [PART.tile]: 2.4,
  [PART.tin]: 0.9,
  [PART.wood]: 0.9,
  [PART.grille]: 1.0,
  [PART.plastic]: 1.0,
  [PART.void]: 2.0,
  [PART.paint]: 1.6,
  [PART.roof]: 4,
  [PART.panel]: 4.8,
  [PART.dustyTin]: 0.9,
}

export interface Style {
  color: T.Color
  part: number
  ao: number
  seed: number
  /** 0..1: how much rain staining this vertex should collect (baked under sills / openings) */
  under: number
  /** occluder id that this geometry belongs to (-1 none) so AO does not self-shadow */
  occl: number
}

export function makeStyle(color: T.ColorRepresentation, part: number, ao = 1, seed = 0): Style {
  return { color: color instanceof T.Color ? color : new T.Color(color), part, ao, seed, under: 0, occl: -1 }
}

export function cloneStyle(s: Style, over: Partial<Style> = {}): Style {
  return { color: over.color ?? s.color, part: over.part ?? s.part, ao: over.ao ?? s.ao, seed: over.seed ?? s.seed, under: over.under ?? s.under, occl: over.occl ?? s.occl }
}

/** Local frame: world(u,v,w) = o + right*u + up*v + normal*w */
export class Frame {
  o: T.Vector3
  right: T.Vector3
  up: T.Vector3
  n: T.Vector3

  constructor(o: T.Vector3, right: T.Vector3, up: T.Vector3, n: T.Vector3) {
    this.o = o
    this.right = right
    this.up = up
    this.n = n
  }

  /** Presses projections beyond 0.1 m flat against the wall, keeping their order in depth. */
  squash = false

  static identity(): Frame {
    return new Frame(new T.Vector3(), new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1))
  }

  /**
   * Facade frame along an edge of a CCW footprint: origin at the edge end (b), u running back toward
   * (a) so that the basis (right, up, normal) is right-handed (right x up = normal) and outward
   * normals (dz, 0, -dx) stay positive. u = 0 is at b, u = L is at a.
   */
  static edge(ax: number, az: number, bx: number, bz: number, y0 = 0): Frame {
    const dx = bx - ax,
      dz = bz - az
    const L = Math.hypot(dx, dz) || 1
    const ux = dx / L,
      uz = dz / L
    return new Frame(
      new T.Vector3(bx, y0, bz),
      new T.Vector3(-ux, 0, -uz),
      new T.Vector3(0, 1, 0),
      new T.Vector3(uz, 0, -ux), // outward for a CCW footprint
    )
  }

  toWorld(u: number, v: number, w: number, out = new T.Vector3()): T.Vector3 {
    if (this.squash && w > 0.1) w = 0.1 + (w - 0.1) * 0.08
    return out.set(this.o.x + this.right.x * u + this.up.x * v + this.n.x * w, this.o.y + this.right.y * u + this.up.y * v + this.n.y * w, this.o.z + this.right.z * u + this.up.z * v + this.n.z * w)
  }

  dir(u: number, v: number, w: number, out = new T.Vector3()): T.Vector3 {
    return out.set(this.right.x * u + this.up.x * v + this.n.x * w, this.right.y * u + this.up.y * v + this.n.y * w, this.right.z * u + this.up.z * v + this.n.z * w).normalize()
  }
}

export interface Occluder {
  x0: number
  x1: number
  y0: number
  y1: number
  z0: number
  z1: number
  r: number
  strength: number
}

export interface Opening {
  x0: number
  x1: number
  y0: number
  y1: number
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

export interface PanelOpts {
  thickness: number
  /** style of the reveal (jambs/head/sill); defaults to wall style darkened */
  revealAO?: number
  /** skip the front face (when another module covers it) */
  noFront?: boolean
}

export class MeshBuilder {
  // attribute arrays (JS arrays for speed, converted on build())
  private pos: number[] = []
  private nrm: number[] = []
  private uv: number[] = []
  private col: number[] = []
  private part: number[] = []
  private ao: number[] = []
  private seed: number[] = []
  /** Given to every part without a seed of its own, so one building weathers as one. */
  buildingSeed = 0
  private extra: number[] = []
  private occlTag: number[] = []
  private idx: number[] = []
  count = 0

  frame: Frame = Frame.identity()
  occluders: Occluder[] = []

  /** cutout (alpha-tested) geometry goes into a second builder */
  constructor(public cutout: boolean = false) {}

  // ------------------------------------------------------------ low level

  addOccluder(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, r = 0.9, strength = 0.42): number {
    this.occluders.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), r, strength })
    return this.occluders.length - 1
  }

  private pushVert(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number, s: Style, extraX: number, aoMul: number): number {
    const i = this.count++
    this.pos.push(px, py, pz)
    this.nrm.push(nx, ny, nz)
    this.uv.push(u, v)
    this.col.push(s.color.r, s.color.g, s.color.b)
    this.part.push(s.part)
    this.ao.push(Math.max(0, Math.min(1, s.ao * aoMul)))
    this.seed.push(s.seed || this.buildingSeed)
    this.extra.push(extraX, s.under)
    this.occlTag.push(s.occl)
    return i
  }

  /**
   * Emit a convex polygon given in LOCAL frame coordinates.
   * `local` is a flat list of [u,v,w] triples. `normal` is the local-space normal.
   * `uvA`/`uvB` are the local axes (0=u,1=v,2=w) used for metre-based tiling UVs.
   */
  polyLocal(local: number[], normal: [number, number, number], uvA: number, uvB: number, s: Style, aos?: number[], extraX = 0): void {
    const n = local.length / 3
    if (n < 3) return
    const f = this.frame
    const wn = f.dir(normal[0], normal[1], normal[2])
    const tile = TILE[s.part] ?? 1
    const p = new T.Vector3()
    const base = this.count
    // downward-facing surfaces collect dirt and lose sky light
    const dirAO = wn.y < -0.45 ? 0.72 : 1
    for (let i = 0; i < n; i++) {
      const u = local[i * 3],
        v = local[i * 3 + 1],
        w = local[i * 3 + 2]
      f.toWorld(u, v, w, p)
      const uu = local[i * 3 + uvA] / tile
      const vv = (local[i * 3 + uvB] + (uvB === 1 ? f.o.y : 0)) / tile
      this.pushVert(p.x, p.y, p.z, wn.x, wn.y, wn.z, uu, vv, s, extraX, dirAO * (aos ? aos[i] : 1))
    }
    // fix winding so the front face agrees with the supplied local normal hint (Newell's method)
    let gx = 0,
      gy = 0,
      gz = 0
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const u0 = local[i * 3], v0 = local[i * 3 + 1], w0 = local[i * 3 + 2]
      const u1 = local[j * 3], v1 = local[j * 3 + 1], w1 = local[j * 3 + 2]
      gx += (v0 - v1) * (w0 + w1)
      gy += (w0 - w1) * (u0 + u1)
      gz += (u0 - u1) * (v0 + v1)
    }
    const flip = gx * normal[0] + gy * normal[1] + gz * normal[2] < 0
    if (flip) for (let i = 1; i < n - 1; i++) this.idx.push(base, base + i + 1, base + i)
    else for (let i = 1; i < n - 1; i++) this.idx.push(base, base + i, base + i + 1)
  }

  /** Emit a convex polygon given in WORLD coordinates. */
  /** `normal` and `extraX` may be given per point, for smooth shading of curved surfaces. */
  polyWorld(points: T.Vector3[], normal: T.Vector3 | T.Vector3[], s: Style, uvs?: number[], extraX: number | number[] = 0): void {
    const n = points.length
    if (n < 3) return
    const tile = TILE[s.part] ?? 1
    const base = this.count
    for (let i = 0; i < n; i++) {
      const p = points[i]
      const nv = Array.isArray(normal) ? normal[i] : normal
      const dirAO = nv.y < -0.45 ? 0.72 : 1
      const u = uvs ? uvs[i * 2] / tile : p.x / tile
      const v = uvs ? uvs[i * 2 + 1] / tile : p.z / tile
      this.pushVert(p.x, p.y, p.z, nv.x, nv.y, nv.z, u, v, s, Array.isArray(extraX) ? extraX[i] : extraX, dirAO)
    }
    for (let i = 1; i < n - 1; i++) this.idx.push(base, base + i, base + i + 1)
  }

  /**
   * World-space quad with box-mapped UVs (dominant axis of the normal).
   * Winding is fixed automatically to face `normal`.
   */
  quadW(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, normal: T.Vector3, s: Style, extraX = 0): void {
    const e1 = tmp1.subVectors(b, a)
    const e2 = tmp2.subVectors(d, a)
    const cr = tmp3.crossVectors(e1, e2)
    const flip = cr.dot(normal) < 0
    // choose uv axes from the dominant normal axis
    const ax = Math.abs(normal.x),
      ay = Math.abs(normal.y),
      az = Math.abs(normal.z)
    const quad = flip ? [a, d, c, b] : [a, b, c, d]
    const tile = TILE[s.part] ?? 1
    const base = this.count
    const dirAO = normal.y < -0.45 ? 0.72 : 1
    for (let i = 0; i < 4; i++) {
      const p = quad[i]
      let u: number, v: number
      if (ay >= ax && ay >= az) {
        u = p.x
        v = p.z
      } else if (ax >= az) {
        u = p.z
        v = p.y
      } else {
        u = p.x
        v = p.y
      }
      this.pushVert(p.x, p.y, p.z, normal.x, normal.y, normal.z, u / tile, v / tile, s, extraX, dirAO)
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  // ------------------------------------------------------------ primitives (local frame)

  /** axis-aligned box in the current frame: centre (cu,cv,cw), size (su,sv,sw) */
  box(cu: number, cv: number, cw: number, su: number, sv: number, sw: number, s: Style, opts: { top?: boolean; bottom?: boolean; sides?: boolean } = {}): void {
    const hu = su / 2,
      hv = sv / 2,
      hw = sw / 2
    const u0 = cu - hu,
      u1 = cu + hu,
      v0 = cv - hv,
      v1 = cv + hv,
      w0 = cw - hw,
      w1 = cw + hw
    const top = opts.top !== false,
      bottom = opts.bottom !== false,
      sides = opts.sides !== false
    if (top) this.polyLocal([u0, v1, w0, u1, v1, w0, u1, v1, w1, u0, v1, w1], [0, 1, 0], 0, 2, s)
    if (bottom) this.polyLocal([u0, v0, w0, u1, v0, w0, u1, v0, w1, u0, v0, w1], [0, -1, 0], 0, 2, s)
    if (sides) {
      this.polyLocal([u1, v0, w0, u1, v1, w0, u1, v1, w1, u1, v0, w1], [1, 0, 0], 2, 1, s)
      this.polyLocal([u0, v0, w0, u0, v1, w0, u0, v1, w1, u0, v0, w1], [-1, 0, 0], 2, 1, s)
      this.polyLocal([u0, v0, w1, u1, v0, w1, u1, v1, w1, u0, v1, w1], [0, 0, 1], 0, 1, s)
      this.polyLocal([u0, v0, w0, u1, v0, w0, u1, v1, w0, u0, v1, w0], [0, 0, -1], 0, 1, s)
    }
  }

  /** box given by corner bounds */
  boxMinMax(u0: number, u1: number, v0: number, v1: number, w0: number, w1: number, s: Style, opts?: { top?: boolean; bottom?: boolean; sides?: boolean }): void {
    this.box((u0 + u1) / 2, (v0 + v1) / 2, (w0 + w1) / 2, u1 - u0, v1 - v0, w1 - w0, s, opts)
  }

  /**
   * Chamfered box: 6 inset faces + 12 edge chamfers + 8 corner triangles = 44 tris.
   * Real bevels that catch the sun on sills, slabs, copings and cornices.
   */
  chamferBox(cu: number, cv: number, cw: number, su: number, sv: number, sw: number, bevel: number, s: Style, opts: { top?: boolean; bottom?: boolean } = {}): void {
    const h = [su / 2, sv / 2, sw / 2]
    const c = [cu, cv, cw]
    const b = Math.min(bevel, Math.min(h[0], h[1], h[2]) * 0.48)
    if (b <= 0.002) {
      this.box(cu, cv, cw, su, sv, sw, s)
      return
    }
    const P = new Array(3)
    // faces
    for (let a = 0; a < 3; a++) {
      const bb = (a + 1) % 3,
        cc = (a + 2) % 3
      for (const sa of [-1, 1]) {
        if (a === 1 && sa === 1 && opts.top === false) continue
        if (a === 1 && sa === -1 && opts.bottom === false) continue
        const pts: number[] = []
        const hb = h[bb] - b,
          hc = h[cc] - b
        for (const [sb, sc] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          P[a] = c[a] + sa * h[a]
          P[bb] = c[bb] + sb * hb
          P[cc] = c[cc] + sc * hc
          pts.push(P[0], P[1], P[2])
        }
        const n: [number, number, number] = [0, 0, 0]
        n[a] = sa
        this.polyLocal(pts, n, bb, cc, s)
      }
    }
    // edges
    for (let a = 0; a < 3; a++) {
      for (let bb = a + 1; bb < 3; bb++) {
        const cc = 3 - a - bb
        for (const sa of [-1, 1])
          for (const sb of [-1, 1]) {
            const hc = h[cc] - b
            const pts: number[] = []
            for (const [ax, sign, first] of [
              [cc, -1, true],
              [cc, 1, true],
              [cc, 1, false],
              [cc, -1, false],
            ] as [number, number, boolean][]) {
              P[a] = c[a] + sa * (first ? h[a] : h[a] - b)
              P[bb] = c[bb] + sb * (first ? h[bb] - b : h[bb])
              P[ax] = c[ax] + sign * hc
              pts.push(P[0], P[1], P[2])
            }
            const n: [number, number, number] = [0, 0, 0]
            n[a] = sa * 0.7071
            n[bb] = sb * 0.7071
            // uv: use the two axes where this edge has largest extent
            this.polyLocal(pts, n, a, cc, s)
          }
      }
    }
    // corners
    for (const sa of [-1, 1])
      for (const sb of [-1, 1])
        for (const sc of [-1, 1]) {
          const pts: number[] = []
          // three points, each pulled in along two axes
          pts.push(c[0] + sa * h[0], c[1] + sb * (h[1] - b), c[2] + sc * (h[2] - b))
          pts.push(c[0] + sa * (h[0] - b), c[1] + sb * h[1], c[2] + sc * (h[2] - b))
          pts.push(c[0] + sa * (h[0] - b), c[1] + sb * (h[1] - b), c[2] + sc * h[2])
          this.polyLocal(pts, [sa * 0.5774, sb * 0.5774, sc * 0.5774], 0, 1, s)
        }
  }

  /** cylinder between two local points; the side shades as one curve and the caps stay sharp */
  cyl(p0: [number, number, number], p1: [number, number, number], r0: number, r1: number, segs: number, s: Style, caps = true, smooth = true): void {
    const ax = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]]
    const L = Math.hypot(ax[0], ax[1], ax[2]) || 1
    ax[0] /= L
    ax[1] /= L
    ax[2] /= L
    // arbitrary perpendicular
    const ref = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    let e1 = [ax[1] * ref[2] - ax[2] * ref[1], ax[2] * ref[0] - ax[0] * ref[2], ax[0] * ref[1] - ax[1] * ref[0]]
    const l1 = Math.hypot(e1[0], e1[1], e1[2]) || 1
    e1 = [e1[0] / l1, e1[1] / l1, e1[2] / l1]
    const e2 = [ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0]]
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2,
        a1 = ((i + 1) / segs) * Math.PI * 2
      const c0 = Math.cos(a0),
        s0 = Math.sin(a0),
        c1 = Math.cos(a1),
        s1 = Math.sin(a1)
      const n0 = [e1[0] * c0 + e2[0] * s0, e1[1] * c0 + e2[1] * s0, e1[2] * c0 + e2[2] * s0]
      const n1 = [e1[0] * c1 + e2[0] * s1, e1[1] * c1 + e2[1] * s1, e1[2] * c1 + e2[2] * s1]
      const nAvg = [n0[0] + n1[0], n0[1] + n1[1], n0[2] + n1[2]]
      const nl = Math.hypot(nAvg[0], nAvg[1], nAvg[2]) || 1
      const pts = [
        p0[0] + n0[0] * r0, p0[1] + n0[1] * r0, p0[2] + n0[2] * r0,
        p0[0] + n1[0] * r0, p0[1] + n1[1] * r0, p0[2] + n1[2] * r0,
        p1[0] + n1[0] * r1, p1[1] + n1[1] * r1, p1[2] + n1[2] * r1,
        p1[0] + n0[0] * r1, p1[1] + n0[1] * r1, p1[2] + n0[2] * r1,
      ]
      // uv: around circumference (in tile units) x height
      const tile = TILE[s.part] ?? 1
      const base = this.count
      const f = this.frame
      const wn = f.dir(nAvg[0] / nl, nAvg[1] / nl, nAvg[2] / nl)
      for (let k = 0; k < 4; k++) {
        f.toWorld(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2], tmp1)
        const uu = ((k === 0 || k === 3 ? a0 : a1) * Math.max(r0, r1)) / tile
        const vv = ((k < 2 ? 0 : L)) / tile
        const own = k === 0 || k === 3 ? n0 : n1
        const nv = smooth ? f.dir(own[0], own[1], own[2]) : wn
        this.pushVert(tmp1.x, tmp1.y, tmp1.z, nv.x, nv.y, nv.z, uu, vv, s, 0, 1)
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
    if (caps) {
      const cap = (p: [number, number, number], r: number, sign: number) => {
        const pts: number[] = []
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * Math.PI * 2
          pts.push(p[0] + (e1[0] * Math.cos(a) + e2[0] * Math.sin(a)) * r, p[1] + (e1[1] * Math.cos(a) + e2[1] * Math.sin(a)) * r, p[2] + (e1[2] * Math.cos(a) + e2[2] * Math.sin(a)) * r)
        }
        this.polyLocal(pts, [ax[0] * sign, ax[1] * sign, ax[2] * sign], 0, 2, s)
      }
      cap(p0, r0, -1)
      cap(p1, r1, 1)
    }
  }

  /** flat disc in the current frame, normal +w (or flipped) */
  disc(cu: number, cv: number, cw: number, r: number, segs: number, s: Style, facing = 1): void {
    const pts: number[] = []
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2
      pts.push(cu + Math.cos(a) * r, cv + Math.sin(a) * r, cw)
    }
    this.polyLocal(pts, [0, 0, facing], 0, 1, s)
  }

  /** rectangular picture-frame ring, front face at w + depth, centred at (cu,cv); outer size ow x oh, bar thickness t */
  ring(cu: number, cv: number, cw: number, ow: number, oh: number, t: number, depth: number, s: Style, extraX = 0): void {
    const hw = ow / 2,
      hh = oh / 2
    const iw = hw - t,
      ih = hh - t
    if (iw <= 0.01 || ih <= 0.01) return
    const w0 = cw,
      w1 = cw + depth
    // front
    const front: number[][][] = [
      [[-hw, ih], [hw, ih], [hw, hh], [-hw, hh]],
      [[-hw, -hh], [hw, -hh], [hw, -ih], [-hw, -ih]],
      [[-hw, -ih], [-iw, -ih], [-iw, ih], [-hw, ih]],
      [[iw, -ih], [hw, -ih], [hw, ih], [iw, ih]],
    ]
    for (const q of front) this.polyLocal(q.flatMap(([u, v]) => [cu + u, cv + v, w1]), [0, 0, 1], 0, 1, s, undefined, extraX)
    // outer sides
    this.polyLocal([cu - hw, cv - hh, w0, cu - hw, cv - hh, w1, cu - hw, cv + hh, w1, cu - hw, cv + hh, w0], [-1, 0, 0], 2, 1, s)
    this.polyLocal([cu + hw, cv - hh, w0, cu + hw, cv - hh, w1, cu + hw, cv + hh, w1, cu + hw, cv + hh, w0], [1, 0, 0], 2, 1, s)
    this.polyLocal([cu - hw, cv + hh, w0, cu - hw, cv + hh, w1, cu + hw, cv + hh, w1, cu + hw, cv + hh, w0], [0, 1, 0], 0, 2, s)
    this.polyLocal([cu - hw, cv - hh, w0, cu - hw, cv - hh, w1, cu + hw, cv - hh, w1, cu + hw, cv - hh, w0], [0, -1, 0], 0, 2, s)
    // inner sides (facing into the opening)
    this.polyLocal([cu - iw, cv - ih, w0, cu - iw, cv - ih, w1, cu - iw, cv + ih, w1, cu - iw, cv + ih, w0], [1, 0, 0], 2, 1, s)
    this.polyLocal([cu + iw, cv - ih, w0, cu + iw, cv - ih, w1, cu + iw, cv + ih, w1, cu + iw, cv + ih, w0], [-1, 0, 0], 2, 1, s)
    this.polyLocal([cu - iw, cv + ih, w0, cu - iw, cv + ih, w1, cu + iw, cv + ih, w1, cu + iw, cv + ih, w0], [0, -1, 0], 0, 2, s)
    this.polyLocal([cu - iw, cv - ih, w0, cu - iw, cv - ih, w1, cu + iw, cv - ih, w1, cu + iw, cv - ih, w0], [0, 1, 0], 0, 2, s)
  }

  /**
   * Quad in the current frame at plane w.
   * `metres=false`: uv 0..1 (glass, signs); `metres=true`: uv in tile units from local metres (grilles).
   */
  unitQuad(u0: number, v0: number, u1: number, v1: number, w: number, nw: number, s: Style, extraX = 0, metres = false): void {
    const f = this.frame
    const wn = f.dir(0, 0, nw)
    const base = this.count
    const pts = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ]
    const tile = TILE[s.part] ?? 1
    for (let i = 0; i < 4; i++) {
      f.toWorld(pts[i][0], pts[i][1], w, tmp1)
      const uu = metres ? (i === 1 || i === 2 ? u1 : u0) / tile : i === 1 || i === 2 ? 1 : 0
      const vv = metres ? (i >= 2 ? v1 : v0) / tile : i >= 2 ? 1 : 0
      this.pushVert(tmp1.x, tmp1.y, tmp1.z, wn.x, wn.y, wn.z, uu, vv, s, extraX, 1)
    }
    if (nw < 0) this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
    else this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  /**
   * Wall panel with rectangular openings: front face grid + recess reveal quads.
   * Panel occupies u in [0,w], v in [0,h], front plane at w=0, thickness extends to -thickness.
   */
  panel(w: number, h: number, openings: Opening[], o: PanelOpts, s: Style): void {
    const eps = 1e-4
    const ops = openings
      .map((q) => ({ x0: Math.max(0, q.x0), x1: Math.min(w, q.x1), y0: Math.max(0, q.y0), y1: Math.min(h, q.y1) }))
      .filter((q) => q.x1 - q.x0 > 0.02 && q.y1 - q.y0 > 0.02)
    const inside = (x: number, y: number) => ops.some((q) => x > q.x0 + eps && x < q.x1 - eps && y > q.y0 + eps && y < q.y1 - eps)
    const edgeDist = (x: number, y: number) => {
      let best = 99
      for (const q of ops) {
        const dx = Math.max(q.x0 - x, x - q.x1, 0)
        const dy = Math.max(q.y0 - y, y - q.y1, 0)
        const d = Math.hypot(dx, dy)
        if (d < best) best = d
      }
      return best
    }
    const uniq = (arr: number[]) => {
      arr.sort((a, b) => a - b)
      const out: number[] = []
      for (const v of arr) if (!out.length || v - out[out.length - 1] > eps) out.push(v)
      return out
    }
    if (!o.noFront) {
      const xs = uniq([0, w, ...ops.flatMap((q) => [q.x0, q.x1])])
      const ys = uniq([0, h, ...ops.flatMap((q) => [q.y0, q.y1])])
      for (let i = 0; i < xs.length - 1; i++)
        for (let j = 0; j < ys.length - 1; j++) {
          const x0 = xs[i],
            x1 = xs[i + 1],
            y0 = ys[j],
            y1 = ys[j + 1]
          if (inside((x0 + x1) / 2, (y0 + y1) / 2)) continue
          const aoAt = (x: number, y: number) => mix(0.82, 1, smoothstep(0, 0.38, edgeDist(x, y)))
          const start = this.count
          this.polyLocal([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0], [0, 0, 1], 0, 1, s, [aoAt(x0, y0), aoAt(x1, y0), aoAt(x1, y1), aoAt(x0, y1)])
          for (const q of ops) {
            if (x0 < q.x0 - eps || x1 > q.x1 + eps || y1 > q.y0 + eps) continue
            for (let k = 0; k < 4; k++) {
              const dy = q.y0 - (k < 2 ? y0 : y1)
              this.extra[2 * (start + k) + 1] = 1 - smoothstep(0, 1.2, dy)
            }
          }
        }
    }
    // recess reveals (thickness inward, toward -w)
    const t = o.thickness
    const revealBase = o.revealAO ?? 0.66
    const deep = revealBase * 0.62
    const rs = (under: number) => cloneStyle(s, { ao: s.ao, under })
    for (const q of ops) {
      // left jamb (normal +u)
      this.polyLocal([q.x0, q.y0, 0, q.x0, q.y0, -t, q.x0, q.y1, -t, q.x0, q.y1, 0], [1, 0, 0], 2, 1, rs(0.55), [revealBase, deep, deep, revealBase])
      // right jamb (normal -u)
      this.polyLocal([q.x1, q.y0, 0, q.x1, q.y0, -t, q.x1, q.y1, -t, q.x1, q.y1, 0], [-1, 0, 0], 2, 1, rs(0.55), [revealBase, deep, deep, revealBase])
      // head (normal -v) — undersides of lintels collect rain streaks below
      this.polyLocal([q.x0, q.y1, 0, q.x0, q.y1, -t, q.x1, q.y1, -t, q.x1, q.y1, 0], [0, -1, 0], 0, 2, rs(0.7), [revealBase, deep * 0.8, deep * 0.8, revealBase])
      // sill (normal +v)
      this.polyLocal([q.x0, q.y0, 0, q.x0, q.y0, -t, q.x1, q.y0, -t, q.x1, q.y0, 0], [0, 1, 0], 0, 2, rs(0.5), [revealBase, deep, deep, revealBase])
    }
  }

  // ------------------------------------------------------------ AO baking

  /** Global analytic AO pass: ground contact + soft occlusion around registered occluders. */
  bakeAO(): void {
    const n = this.count
    const ocl = this.occluders
    for (let i = 0; i < n; i++) {
      let a = this.ao[i]
      const y = this.pos[i * 3 + 1]
      // ground contact darkening
      a *= 0.52 + 0.48 * smoothstep(0, 1.7, Math.max(0, y))
      if (ocl.length) {
        const px = this.pos[i * 3],
          pz = this.pos[i * 3 + 2]
        const tag = this.occlTag[i]
        for (let k = 0; k < ocl.length; k++) {
          if (k === tag) continue
          const o = ocl[k]
          const dx = px < o.x0 ? o.x0 - px : px > o.x1 ? px - o.x1 : 0
          const dy = y < o.y0 ? o.y0 - y : y > o.y1 ? y - o.y1 : 0
          const dz = pz < o.z0 ? o.z0 - pz : pz > o.z1 ? pz - o.z1 : 0
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 >= o.r * o.r) continue
          const d = Math.sqrt(d2)
          a *= mix(o.strength, 1, smoothstep(0, o.r, d))
        }
      }
      this.ao[i] = Math.max(0, Math.min(1, a))
    }
  }

  // ------------------------------------------------------------ build

  build(): T.BufferGeometry | null {
    if (!this.count) return null
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('normal', new T.BufferAttribute(new Float32Array(this.nrm), 3))
    g.setAttribute('uv', new T.BufferAttribute(new Float32Array(this.uv), 2))
    g.setAttribute('color', new T.BufferAttribute(new Float32Array(this.col), 3))
    g.setAttribute('aPart', new T.BufferAttribute(new Float32Array(this.part), 1))
    g.setAttribute('aAO', new T.BufferAttribute(new Float32Array(this.ao), 1))
    g.setAttribute('aSeed', new T.BufferAttribute(new Float32Array(this.seed), 1))
    g.setAttribute('aExtra', new T.BufferAttribute(new Float32Array(this.extra), 2))
    g.setIndex(new T.BufferAttribute(new Uint32Array(this.idx), 1))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }

  get tris(): number {
    return this.idx.length / 3
  }
}

const tmp1 = new T.Vector3()
const tmp2 = new T.Vector3()
const tmp3 = new T.Vector3()

/** Merge building geometries that share the same attribute layout. */
export function mergeBuildingGeos(geos: T.BufferGeometry[]): T.BufferGeometry | null {
  const list = geos.filter((g) => g && g.attributes.position.count > 0)
  if (!list.length) return null
  if (list.length === 1) return list[0].clone()
  let vcount = 0,
    icount = 0
  for (const g of list) {
    vcount += g.attributes.position.count
    icount += g.index ? g.index.count : g.attributes.position.count
  }
  const names = ['position', 'normal', 'uv', 'color', 'aPart', 'aAO', 'aSeed', 'aExtra'] as const
  const sizes: Record<string, number> = { position: 3, normal: 3, uv: 2, color: 3, aPart: 1, aAO: 1, aSeed: 1, aExtra: 2 }
  const out: T.BufferGeometry = new T.BufferGeometry()
  for (const name of names) {
    const size = sizes[name]
    const arr = new Float32Array(vcount * size)
    let off = 0
    for (const g of list) {
      const a = g.attributes[name] as T.BufferAttribute
      const src = a.array as Float32Array
      arr.set(src, off)
      off += a.count * size
    }
    out.setAttribute(name, new T.BufferAttribute(arr, size))
  }
  const index = new Uint32Array(icount)
  let io = 0,
    vo = 0
  for (const g of list) {
    const n = g.attributes.position.count
    const gi = g.index
    if (gi) {
      for (let i = 0; i < gi.count; i++) index[io++] = gi.getX(i) + vo
    } else {
      for (let i = 0; i < n; i++) index[io++] = i + vo
    }
    vo += n
  }
  out.setIndex(new T.BufferAttribute(index, 1))
  out.computeBoundingSphere()
  return out
}
