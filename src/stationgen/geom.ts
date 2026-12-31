// Geometry accumulator for the station kit. Same idea as src/buildinggen/geom.ts: every part
// writes into a few shared vertex buffers (one per scene group and material), so a whole station
// is a handful of draw calls. UVs are automatic: world metres projected on the dominant axis of
// each face; the shader divides them by the tile size of the part, so no part needs a UV step.
//
// Vertex layout (surface material): position, normal, uv (metres), color (tint * baked shade),
// aPart (texture layer + shading rule, see PART), aLit (0 outdoors .. 1 under station lighting).
// The 'move' material adds aMoveA (kind, params) and aMoveB (frame origin, yaw): its positions are
// local to that frame and the vertex shader places them (escalator steps, clock hands; see
// `Ctx.moving` and materials.ts).
import * as T from 'three'

/** Part ids: select the texture layer and shading rule in the shared station shader. */
export const PART = {
  concrete: 0,
  brick: 1,
  granite: 2,
  tactile: 3,
  guide: 4,
  roof: 5,
  deck: 6,
  steel: 7,
  paint: 8,
  tile: 9,
  baffle: 10,
  paver: 11,
  asphalt: 12,
  louvre: 13,
  rubber: 14,
  grass: 15,
  lamp: 16,
  plaster: 17,
  marking: 18,
  dark: 19,
  /** opaque glossy glazing of the facade; glows from inside at night */
  window: 20,
  /** painted corrugated sheet, matt (roof type 2 shells) */
  sheet: 21,
  /** underside of a roof vent seen from below: lit by the daylight through the gap, bright by day, dark at night (vault ridge cap, shell crown vents) */
  skylight: 22,
  /** smooth coated tube steel (the Uttara North roof): no texture, floor bounce light */
  coated: 23,
  /** underside of the Uttara North roof sheet: ribs drawn in the shader, floor bounce light */
  soffit: 24,
} as const

export interface Style {
  color: T.Color
  part: number
  /** 0 outdoors, 1 inside the lit station */
  lit: number
}

export function style(color: T.ColorRepresentation, part: number, lit = 0): Style {
  return { color: new T.Color(color), part, lit }
}
export function lit(s: Style, l = 1): Style {
  return { color: s.color, part: s.part, lit: l }
}

export type MatKey = 'surface' | 'glass' | 'sign' | 'glow' | 'move'
export const MAT_KEYS: MatKey[] = ['surface', 'glass', 'sign', 'glow', 'move']

/** Kinds of moving geometry (aMoveA.x), read by the 'move' material's vertex shader. */
export const MOVE = { step: 1, hour: 2, minute: 3, second: 4 } as const

/** Atlas rectangle [u0, v0, u1, v1] in texture space. */
export type Rect = [number, number, number, number]

const tmpA = new T.Vector3(),
  tmpB = new T.Vector3(),
  tmpN = new T.Vector3()

export class Buffer {
  pos: number[] = []
  nrm: number[] = []
  uv: number[] = []
  col: number[] = []
  part: number[] = []
  lit: number[] = []
  idx: number[] = []
  /** per-vertex aMoveA + aMoveB (8 floats), set while building moving geometry */
  mv: number[] = []
  cur: number[] | null = null
  /** The single solids in the buffer, as [vertex from, index from, vertex to, index to] each
   *  (see Ctx.solid and instancing.ts). */
  solids: number[] = []
  get count() {
    return this.pos.length / 3
  }
  vert(p: T.Vector3, n: T.Vector3, u: number, v: number, s: Style, shade = 1) {
    this.pos.push(p.x, p.y, p.z)
    this.nrm.push(n.x, n.y, n.z)
    this.uv.push(u, v)
    this.col.push(s.color.r * shade, s.color.g * shade, s.color.b * shade)
    this.part.push(s.part)
    this.lit.push(s.lit)
    if (this.cur) this.mv.push(...this.cur)
    return this.count - 1
  }
  build(): T.BufferGeometry | null {
    if (!this.idx.length) return null
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aPart', new T.Float32BufferAttribute(this.part, 1))
    g.setAttribute('aLit', new T.Float32BufferAttribute(this.lit, 1))
    if (this.mv.length) {
      const a: number[] = [],
        b: number[] = []
      for (let i = 0; i < this.mv.length; i += 8) a.push(...this.mv.slice(i, i + 4)), b.push(...this.mv.slice(i + 4, i + 8))
      g.setAttribute('aMoveA', new T.Float32BufferAttribute(a, 4))
      g.setAttribute('aMoveB', new T.Float32BufferAttribute(b, 4))
    }
    g.setIndex(this.idx.length > 65535 ? new T.Uint32BufferAttribute(this.idx, 1) : new T.Uint16BufferAttribute(this.idx, 1))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

/** Faces pointing down lose sky light and collect dirt. */
function shadeFor(n: T.Vector3) {
  return n.y < -0.5 ? 0.78 : n.y > 0.5 ? 1 : 0.94
}

function autoUV(p: T.Vector3, n: T.Vector3): [number, number] {
  const ax = Math.abs(n.x),
    ay = Math.abs(n.y),
    az = Math.abs(n.z)
  if (ay >= ax && ay >= az) return [p.x, p.z]
  if (ax >= az) return [p.z, p.y]
  return [p.x, p.y]
}

/**
 * Builds a station in layout space. A transform stack lets modules be authored in their own
 * coordinates and placed anywhere; `group` routes output to a toggleable scene group.
 */
export class Ctx {
  private stack: T.Matrix4[] = []
  m = new T.Matrix4()
  private nm = new T.Matrix3()
  group = 'structure'
  buffers = new Map<string, Map<MatKey, Buffer>>()
  private mv: number[] | null = null
  private depth = 0

  /**
   * Marks what `f` writes as one closed piece: a piece that turns up again elsewhere, moved but
   * not turned, can be drawn as copies of one master (instancing.ts). The primitives below do
   * this themselves; nested calls belong to the outer piece.
   */
  solid(f: () => void, mat: MatKey = 'surface') {
    if (this.depth || this.mv) return f()
    const b = this.buf(mat),
      v = b.count,
      i = b.idx.length
    this.depth++
    f()
    this.depth--
    if (b.idx.length > i) b.solids.push(v, i, b.count, b.idx.length)
  }

  buf(mat: MatKey = 'surface', group = this.group) {
    if (this.mv) mat = 'move'
    let g = this.buffers.get(group)
    if (!g) this.buffers.set(group, (g = new Map()))
    let b = g.get(mat)
    if (!b) g.set(mat, (b = new Buffer()))
    b.cur = mat === 'move' ? this.mv : null
    return b
  }

  /**
   * Builds moving geometry: inside `f`, parts are authored in a frame whose origin is the local
   * point (x, y, z) under the current transform; everything goes to the 'move' material, whose
   * vertex shader animates it by `kind` and params and then places the frame (origin, yaw).
   */
  moving(x: number, y: number, z: number, kind: number, params: [number, number, number], f: () => void, yawExtra = 0) {
    const o = this.world(x, y, z)
    const ax = this.worldDir(new T.Vector3(1, 0, 0))
    const yaw = Math.atan2(-ax.z, ax.x) + yawExtra
    this.push()
    this.m.identity()
    this.nm.getNormalMatrix(this.m)
    this.mv = [kind, ...params, o.x, o.y, o.z, yaw]
    f()
    this.mv = null
    this.pop()
  }

  push() {
    this.stack.push(this.m.clone())
    return this
  }
  pop() {
    this.m = this.stack.pop() ?? new T.Matrix4()
    this.nm.getNormalMatrix(this.m)
    return this
  }
  translate(x: number, y: number, z: number) {
    this.m.multiply(new T.Matrix4().makeTranslation(x, y, z))
    this.nm.getNormalMatrix(this.m)
    return this
  }
  rotateY(a: number) {
    this.m.multiply(new T.Matrix4().makeRotationY(a))
    this.nm.getNormalMatrix(this.m)
    return this
  }
  rotateX(a: number) {
    this.m.multiply(new T.Matrix4().makeRotationX(a))
    this.nm.getNormalMatrix(this.m)
    return this
  }
  rotateZ(a: number) {
    this.m.multiply(new T.Matrix4().makeRotationZ(a))
    this.nm.getNormalMatrix(this.m)
    return this
  }
  scale(x: number, y: number, z: number) {
    this.m.multiply(new T.Matrix4().makeScale(x, y, z))
    this.nm.getNormalMatrix(this.m)
    return this
  }
  /** Runs `f` with a temporary transform. */
  at(x: number, y: number, z: number, rotY: number, f: () => void) {
    this.push().translate(x, y, z).rotateY(rotY)
    f()
    this.pop()
  }
  inGroup(group: string, f: () => void) {
    const g = this.group
    this.group = group
    f()
    this.group = g
  }

  world(x: number, y: number, z: number, out = new T.Vector3()) {
    return out.set(x, y, z).applyMatrix4(this.m)
  }
  worldDir(n: T.Vector3, out = new T.Vector3()) {
    return out.copy(n).applyMatrix3(this.nm).normalize()
  }

  // ------------------------------------------------------------ flat faces

  /** Planar polygon in local coordinates, counter-clockwise seen from the front. */
  poly(pts: T.Vector3[], s: Style, mat: MatKey = 'surface', uvs?: number[], shade?: number) {
    this.solid(() => this.polyNow(pts, s, mat, uvs, shade), mat)
  }
  private polyNow(pts: T.Vector3[], s: Style, mat: MatKey, uvs: number[] | undefined, shade: number | undefined) {
    if (pts.length < 3) return
    const w = pts.map((p) => this.world(p.x, p.y, p.z))
    // Newell normal
    const n = new T.Vector3()
    for (let i = 0; i < w.length; i++) {
      const a = w[i],
        b = w[(i + 1) % w.length]
      n.x += (a.y - b.y) * (a.z + b.z)
      n.y += (a.z - b.z) * (a.x + b.x)
      n.z += (a.x - b.x) * (a.y + b.y)
    }
    if (n.lengthSq() < 1e-12) return
    n.normalize()
    const b = this.buf(mat)
    const base = b.count
    const sh = shade ?? shadeFor(n)
    w.forEach((p, i) => {
      const [u, v] = uvs ? [uvs[i * 2], uvs[i * 2 + 1]] : autoUV(p, n)
      b.vert(p, n, u, v, s, sh)
    })
    for (let i = 1; i < w.length - 1; i++) b.idx.push(base, base + i, base + i + 1)
  }

  quad(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, s: Style, mat: MatKey = 'surface') {
    this.poly([a, b, c, d], s, mat)
  }

  /** Axis-aligned box by bounds, in local coordinates. `skip` omits faces: 'px','nx','py','ny','pz','nz'. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, s: Style, skip = '', mat: MatKey = 'surface') {
    this.solid(() => this.boxNow(x0, x1, y0, y1, z0, z1, s, skip, mat), mat)
  }
  private boxNow(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, s: Style, skip: string, mat: MatKey) {
    if (x1 < x0) [x0, x1] = [x1, x0]
    if (y1 < y0) [y0, y1] = [y1, y0]
    if (z1 < z0) [z0, z1] = [z1, z0]
    const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
    if (!skip.includes('py')) this.poly([V(x0, y1, z1), V(x1, y1, z1), V(x1, y1, z0), V(x0, y1, z0)], s, mat)
    if (!skip.includes('ny')) this.poly([V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), V(x0, y0, z1)], s, mat)
    if (!skip.includes('px')) this.poly([V(x1, y0, z1), V(x1, y0, z0), V(x1, y1, z0), V(x1, y1, z1)], s, mat)
    if (!skip.includes('nx')) this.poly([V(x0, y0, z0), V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0)], s, mat)
    if (!skip.includes('pz')) this.poly([V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1)], s, mat)
    if (!skip.includes('nz')) this.poly([V(x1, y0, z0), V(x0, y0, z0), V(x0, y1, z0), V(x1, y1, z0)], s, mat)
  }

  /** Box by centre and size. */
  boxC(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, s: Style, skip = '', mat: MatKey = 'surface') {
    this.box(cx - sx / 2, cx + sx / 2, cy - sy / 2, cy + sy / 2, cz - sz / 2, cz + sz / 2, s, skip, mat)
  }

  /** Box between two points (a slender member): w across, h up-ish, around the segment a-b. */
  beam(a: T.Vector3, b: T.Vector3, w: number, h: number, s: Style, mat: MatKey = 'surface') {
    const d = tmpA.subVectors(b, a)
    const len = d.length()
    if (len < 1e-4) return
    const z = d.clone().normalize()
    const ref = Math.abs(z.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)
    const x = new T.Vector3().crossVectors(ref, z).normalize()
    const y = new T.Vector3().crossVectors(z, x)
    const basis = new T.Matrix4().makeBasis(x, y, z).setPosition(a)
    this.push()
    this.m.multiply(basis)
    this.nm.getNormalMatrix(this.m)
    this.box(-w / 2, w / 2, -h / 2, h / 2, 0, len, s, '', mat)
    this.pop()
  }

  /** Cylinder between two local points. */
  tube(a: T.Vector3, b: T.Vector3, r: number, s: Style, sides = 8, caps = true, r2 = r, mat: MatKey = 'surface') {
    this.solid(() => this.tubeNow(a, b, r, s, sides, caps, r2, mat), mat)
  }
  private tubeNow(a: T.Vector3, b: T.Vector3, r: number, s: Style, sides: number, caps: boolean, r2: number, mat: MatKey) {
    const A = this.world(a.x, a.y, a.z),
      B = this.world(b.x, b.y, b.z)
    const axis = tmpB.subVectors(B, A)
    const len = axis.length()
    if (len < 1e-4) return
    axis.divideScalar(len)
    const ref = Math.abs(axis.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)
    const u = new T.Vector3().crossVectors(ref, axis).normalize()
    const v = new T.Vector3().crossVectors(axis, u)
    // Scale of the transform (uniform assumed) applies to the radius.
    const sc = new T.Vector3().setFromMatrixScale(this.m).x
    const buf = this.buf(mat)
    const base = buf.count
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2
      const n = tmpN.copy(u).multiplyScalar(Math.cos(t)).addScaledVector(v, Math.sin(t))
      const sh = shadeFor(n)
      const pa = A.clone().addScaledVector(n, r * sc)
      const pb = B.clone().addScaledVector(n, r2 * sc)
      const along = (i / sides) * Math.PI * 2 * r
      buf.vert(pa, n, along, 0, s, sh)
      buf.vert(pb, n, along, len, s, sh)
    }
    for (let i = 0; i < sides; i++) {
      const k = base + i * 2
      buf.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3)
    }
    if (caps) {
      for (const [P, R, dir] of [
        [A, r, -1],
        [B, r2, 1],
      ] as const) {
        const n = axis.clone().multiplyScalar(dir)
        const c = buf.vert(P, n, 0, 0, s, shadeFor(n))
        const ring: number[] = []
        for (let i = 0; i < sides; i++) {
          const t = (i / sides) * Math.PI * 2
          const p = P.clone()
            .addScaledVector(u, Math.cos(t) * R * sc)
            .addScaledVector(v, Math.sin(t) * R * sc)
          ring.push(buf.vert(p, n, Math.cos(t) * R, Math.sin(t) * R, s, shadeFor(n)))
        }
        for (let i = 0; i < sides; i++) {
          const a = ring[i],
            b = ring[(i + 1) % sides]
          if (dir > 0) buf.idx.push(c, a, b)
          else buf.idx.push(c, b, a)
        }
      }
    }
  }

  /**
   * Tube swept through a list of points (a bent pipe or a curved rafter): neighbouring segments
   * share one ring of vertices, mitred on the bisector, so bends stay closed. A path ending where
   * it starts is closed into a loop.
   */
  pipe(pts: T.Vector3[], r: number, s: Style, sides = 8, caps = true) {
    this.solid(() => this.pipeNow(pts, r, s, sides, caps), 'surface')
  }
  private pipeNow(pts: T.Vector3[], r: number, s: Style, sides: number, caps: boolean) {
    const P: T.Vector3[] = []
    for (const p of pts) {
      const w = this.world(p.x, p.y, p.z)
      if (!P.length || w.distanceTo(P[P.length - 1]) > 1e-4) P.push(w)
    }
    if (P.length < 2) return
    const n = P.length
    const closed = n > 2 && P[0].distanceTo(P[n - 1]) < 1e-3
    const dirs = P.slice(1).map((p, i) => p.clone().sub(P[i]).normalize())
    const sc = new T.Vector3().setFromMatrixScale(this.m).x
    const ref = Math.abs(dirs[0].y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)
    const u = new T.Vector3().crossVectors(ref, dirs[0]).normalize()
    const v = new T.Vector3().crossVectors(dirs[0], u)
    const turn = new T.Quaternion()
    const buf = this.buf('surface')
    const base = buf.count
    let run = 0
    for (let j = 0; j < n; j++) {
      // the segment whose cross-section is carried to this joint, and the joint's mitre plane
      const din = dirs[Math.max(0, j - 1)]
      const before = j > 0 ? dirs[j - 1] : closed ? dirs[n - 2] : dirs[0]
      const after = j < n - 1 ? dirs[j] : closed ? dirs[0] : dirs[n - 2]
      const t = before.clone().add(after).normalize()
      if (j > 0) run += P[j].distanceTo(P[j - 1])
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2
        const nrm = new T.Vector3().copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a))
        const p = P[j].clone().addScaledVector(nrm, r * sc)
        // slide along the segment onto the mitre plane (limited, for very sharp corners)
        p.addScaledVector(din, -(nrm.dot(t) * r * sc) / Math.max(0.5, Math.abs(din.dot(t))))
        buf.vert(p, nrm, a * r, run, s, shadeFor(nrm))
      }
      if (j > 0 && j < n - 1) {
        turn.setFromUnitVectors(dirs[j - 1], dirs[j])
        u.applyQuaternion(turn)
        v.applyQuaternion(turn)
      }
    }
    const row = sides + 1
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < sides; i++) {
        const a = base + j * row + i,
          b = a + row
        buf.idx.push(a, a + 1, b, b, a + 1, b + 1)
      }
    if (!caps || closed) return
    for (const [j, dir] of [
      [0, -1],
      [n - 1, 1],
    ] as const) {
      const nrm = dirs[j === 0 ? 0 : n - 2].clone().multiplyScalar(dir)
      const c = buf.vert(P[j], nrm, 0, 0, s, shadeFor(nrm))
      const first = base + j * row
      const ring: number[] = []
      for (let i = 0; i < sides; i++) {
        const p = new T.Vector3().fromArray(buf.pos, (first + i) * 3)
        ring.push(buf.vert(p, nrm, p.x - P[j].x, p.y - P[j].y, s, shadeFor(nrm)))
      }
      for (let i = 0; i < sides; i++) {
        const a = ring[i],
          b = ring[(i + 1) % sides]
        if (dir > 0) buf.idx.push(c, a, b)
        else buf.idx.push(c, b, a)
      }
    }
  }

  /**
   * Prism: a 2D profile (x, y), counter-clockwise, swept straight from z0 to z1.
   * smooth: share normals along the profile (curved sheets).
   */
  prism(profile: [number, number][], z0: number, z1: number, s: Style, opts: { smooth?: boolean; caps?: boolean; mat?: MatKey; open?: boolean; swapUV?: boolean } = {}) {
    this.solid(() => this.prismNow(profile, z0, z1, s, opts), opts.mat)
  }
  private prismNow(profile: [number, number][], z0: number, z1: number, s: Style, opts: { smooth?: boolean; caps?: boolean; mat?: MatKey; open?: boolean; swapUV?: boolean }) {
    const { smooth = false, caps = true, mat = 'surface', open = false, swapUV = false } = opts
    // Closed profiles are made counter-clockwise so that every face points outwards.
    if (!open) {
      let area = 0
      for (let i = 0; i < profile.length; i++) {
        const [ax, ay] = profile[i],
          [bx, by] = profile[(i + 1) % profile.length]
        area += ax * by - bx * ay
      }
      if (area < 0) profile = [...profile].reverse()
    }
    if (z1 < z0) [z0, z1] = [z1, z0]
    const n = profile.length
    const edges = open ? n - 1 : n
    const buf = this.buf(mat)
    // per-edge outward normal in profile space (CCW → outward is (dy, -dx))
    const en: [number, number][] = []
    for (let i = 0; i < n; i++) {
      const [ax, ay] = profile[i],
        [bx, by] = profile[(i + 1) % n]
      const l = Math.hypot(bx - ax, by - ay) || 1
      en.push([(by - ay) / l, -(bx - ax) / l])
    }
    const vn = profile.map((_, i) => {
      const prev = i === 0 ? (open ? en[0] : en[n - 1]) : en[i - 1]
      const next = open && i === n - 1 ? en[n - 2] : en[i]
      const x = prev[0] + next[0],
        y = prev[1] + next[1]
      const l = Math.hypot(x, y) || 1
      return [x / l, y / l]
    })
    let run = 0
    for (let i = 0; i < edges; i++) {
      const [ax, ay] = profile[i],
        [bx, by] = profile[(i + 1) % n]
      const segLen = Math.hypot(bx - ax, by - ay)
      if (smooth) {
        const na = this.worldDir(new T.Vector3(vn[i][0], vn[i][1], 0))
        const nb = this.worldDir(new T.Vector3(vn[(i + 1) % n][0], vn[(i + 1) % n][1], 0))
        const base = buf.count
        const P = (x: number, y: number, z: number) => this.world(x, y, z)
        const U = (r: number, z: number): [number, number] => (swapUV ? [z, r] : [r, z])
        buf.vert(P(ax, ay, z0), na, ...U(run, z0), s, shadeFor(na))
        buf.vert(P(bx, by, z0), nb, ...U(run + segLen, z0), s, shadeFor(nb))
        buf.vert(P(bx, by, z1), nb, ...U(run + segLen, z1), s, shadeFor(nb))
        buf.vert(P(ax, ay, z1), na, ...U(run, z1), s, shadeFor(na))
        buf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
      } else {
        const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
        this.poly([V(ax, ay, z0), V(bx, by, z0), V(bx, by, z1), V(ax, ay, z1)], s, mat)
      }
      run += segLen
    }
    if (caps && !open) {
      const pts2 = profile.map(([x, y]) => new T.Vector2(x, y))
      const tris = T.ShapeUtils.triangulateShape(pts2, [])
      for (const [zc, dir] of [
        [z0, -1],
        [z1, 1],
      ] as const) {
        for (const [a, b, c] of tris) {
          const [ax, ay] = profile[a],
            [bx, by] = profile[b],
            [cx, cy] = profile[c]
          const ccw = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0
          const P = (k: number) => new T.Vector3(profile[k][0], profile[k][1], zc)
          if (ccw === dir > 0) this.poly([P(a), P(b), P(c)], s, mat)
          else this.poly([P(a), P(c), P(b)], s, mat)
        }
      }
    }
  }

  /** Textured card from the sign atlas, centred at (x,y,z) facing +z in local space. */
  card(x: number, y: number, z: number, w: number, h: number, rect: Rect, s: Style, mat: MatKey = 'sign', twoSided = false) {
    const V = (a: number, b: number) => new T.Vector3(x + a, y + b, z)
    const [u0, v0, u1, v1] = rect
    this.poly([V(-w / 2, -h / 2), V(w / 2, -h / 2), V(w / 2, h / 2), V(-w / 2, h / 2)], s, mat, [u0, v0, u1, v0, u1, v1, u0, v1], 1)
    if (twoSided) {
      const B = (a: number, b: number) => new T.Vector3(x + a, y + b, z - 0.002)
      this.poly([B(w / 2, -h / 2), B(-w / 2, -h / 2), B(-w / 2, h / 2), B(w / 2, h / 2)], s, mat, [u0, v0, u1, v0, u1, v1, u0, v1], 1)
    }
  }

  /** Disc facing +z from the atlas (clock faces, roundels). */
  disc(x: number, y: number, z: number, r: number, rect: Rect, s: Style, mat: MatKey = 'sign', segs = 24, back = false) {
    const [u0, v0, u1, v1] = rect
    const cu = (u0 + u1) / 2,
      cv = (v0 + v1) / 2,
      ru = (u1 - u0) / 2,
      rv = (v1 - v0) / 2
    const pts: T.Vector3[] = [],
      uvs: number[] = []
    const m = back ? -1 : 1
    for (let i = 0; i < segs; i++) {
      const t = (i / segs) * Math.PI * 2
      // seen from behind, the face is mirrored so that it still reads correctly
      pts.push(new T.Vector3(x + m * Math.cos(t) * r, y + Math.sin(t) * r, z))
      uvs.push(cu + Math.cos(t) * ru, cv + Math.sin(t) * rv)
    }
    this.poly(pts, s, mat, uvs, 1)
  }

  // ------------------------------------------------------------ output

  /** One mesh per group and material; `skip` leaves one material's out (instancing.ts). */
  finish(materials: Record<MatKey, T.Material>, skip?: MatKey): Map<string, T.Group> {
    const out = new Map<string, T.Group>()
    for (const [name, mats] of this.buffers) {
      const g = new T.Group()
      g.name = name
      for (const key of MAT_KEYS) {
        const geo = key === skip ? null : mats.get(key)?.build()
        if (!geo) continue
        const mesh = new T.Mesh(geo, materials[key])
        mesh.name = name + ':' + key
        mesh.castShadow = key === 'surface'
        mesh.receiveShadow = key !== 'glow'
        if (key === 'glass') mesh.renderOrder = 2
        // moving parts are placed in the shader: their stored positions are frame-local
        if (key === 'move') mesh.frustumCulled = false
        g.add(mesh)
      }
      out.set(name, g)
    }
    return out
  }
}

export const v3 = (x: number, y: number, z: number) => new T.Vector3(x, y, z)

/** Splits rectangle [x0,x1]×[z0,z1] minus axis-aligned holes into rectangles. */
export function rectMinus(x0: number, x1: number, z0: number, z1: number, holes: { x0: number; x1: number; z0: number; z1: number }[]) {
  const zs = new Set([z0, z1])
  for (const h of holes) {
    if (h.z0 > z0 && h.z0 < z1) zs.add(h.z0)
    if (h.z1 > z0 && h.z1 < z1) zs.add(h.z1)
  }
  const zl = [...zs].sort((a, b) => a - b)
  const out: { x0: number; x1: number; z0: number; z1: number }[] = []
  for (let i = 0; i < zl.length - 1; i++) {
    const a = zl[i],
      b = zl[i + 1],
      m = (a + b) / 2
    const cuts = holes.filter((h) => h.z0 < m && h.z1 > m && h.x1 > x0 && h.x0 < x1).map((h) => [Math.max(x0, h.x0), Math.min(x1, h.x1)] as [number, number])
    cuts.sort((p, q) => p[0] - q[0])
    let x = x0
    for (const [c0, c1] of cuts) {
      if (c0 > x + 1e-3) out.push({ x0: x, x1: c0, z0: a, z1: b })
      x = Math.max(x, c1)
    }
    if (x1 > x + 1e-3) out.push({ x0: x, x1, z0: a, z1: b })
  }
  return out
}
