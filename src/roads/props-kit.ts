// A small mesh builder for the roadside props (./props.ts): flat or smooth shaded pieces with
// vertex colours, a texture layer per vertex (./props-layers.ts) and UVs in that layer's tiles,
// all into one triangle list. Imports nothing at run time but three, so Node can run it
// (tools/road-preview-3d/export-props.mjs).
//
// UVs: flat faces are projected onto their own plane (no stretching); boxes and tubes are wrapped
// with a whole number of repeats round them, so that the wrap has no seam; v runs down the
// texture, so height goes to -v. Printed faces take atlas UVs from panel().
import * as T from 'three'
import { LAYER, PROP_LAYERS } from './props-layers.ts'

/** Linear RGB. */
export type Rgb = readonly [number, number, number]

export type PropGeometry = {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array
  color: Float32Array
  /** Texture layer of each vertex: LAYER of ./props-layers.ts. */
  layer: Uint8Array
  index: Uint32Array
}

/** A colour given as sRGB hex, in the linear space vertex colours are read in. */
export function rgb(hex: number): Rgb {
  const c = new T.Color().setHex(hex)
  return [c.r, c.g, c.b]
}
export function shade(c: Rgb, k: number): Rgb {
  return [c[0] * k, c[1] * k, c[2] * k]
}

const v3 = () => new T.Vector3()
const _a = v3(),
  _b = v3(),
  _c = v3(),
  _n = v3(),
  _u = v3(),
  _w = v3(),
  _p = v3()

export class PropMesh {
  position: number[] = []
  normal: number[] = []
  uv: number[] = []
  color: number[] = []
  layer: number[] = []
  index: number[] = []
  private current: number = LAYER.plain
  private metres = PROP_LAYERS[LAYER.plain].metres

  get vertices() {
    return this.position.length / 3
  }
  get triangles() {
    return this.index.length / 3
  }

  /** The texture layer of what is drawn next. */
  use(layer: number) {
    this.current = layer
    this.metres = PROP_LAYERS[layer].metres
    return this
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: Rgb) {
    this.position.push(x, y, z)
    this.normal.push(nx, ny, nz)
    this.uv.push(u, v)
    this.color.push(c[0], c[1], c[2])
    this.layer.push(this.current)
    return this.vertices - 1
  }

  /** Four corners in order round a flat face, with their UVs; normal from p0's corner. */
  private face(p: T.Vector3[], uv: number[], c: Rgb) {
    _u.subVectors(p[1], p[0])
    _w.subVectors(p[3], p[0])
    _n.crossVectors(_u, _w).normalize()
    const a = this.vertices
    for (let k = 0; k < 4; k++) this.vertex(p[k].x, p[k].y, p[k].z, _n.x, _n.y, _n.z, uv[k * 2], uv[k * 2 + 1], c)
    this.index.push(a, a + 1, a + 2, a, a + 2, a + 3)
  }

  /**
   * A flat quad p0 p1 p2 p3 (in order round it), projected onto its plane: u along p0 to p1,
   * v up along p0 to p3, both in metres from (u0, v0) and then in tiles of the layer.
   */
  quad(p0: T.Vector3, p1: T.Vector3, p2: T.Vector3, p3: T.Vector3, c: Rgb, u0 = 0, v0 = 0) {
    const across = _a.subVectors(p1, p0).normalize()
    _w.subVectors(p3, p0)
    const up = _b.crossVectors(_c.crossVectors(across, _w), across).normalize()
    const m = this.metres
    const uv: number[] = []
    for (const p of [p0, p1, p2, p3]) {
      _p.subVectors(p, p0)
      uv.push((u0 + _p.dot(across)) / m, -(v0 + _p.dot(up)) / m)
    }
    this.face([p0, p1, p2, p3], uv, c)
  }

  /** A printed face, the whole of an atlas cell [u0, v0, u1, v1]: p0 bottom left, p1 bottom right, seen from the front. */
  panel(p0: T.Vector3, p1: T.Vector3, p2: T.Vector3, p3: T.Vector3, c: Rgb, rect: readonly number[]) {
    const keep = this.current
    this.use(LAYER.print)
    const [u0, v0, u1, v1] = rect
    this.face([p0, p1, p2, p3], [u0, v1, u1, v1, u1, v0, u0, v0], c)
    this.use(keep)
  }

  /** A flat triangle, projected onto its plane like quad(). */
  triangle(p0: T.Vector3, p1: T.Vector3, p2: T.Vector3, c: Rgb) {
    const across = _a.subVectors(p1, p0).normalize()
    _w.subVectors(p2, p0)
    _n.crossVectors(across, _w).normalize()
    const up = _b.crossVectors(_n, across)
    const m = this.metres
    const a = this.vertex(p0.x, p0.y, p0.z, _n.x, _n.y, _n.z, 0, 0, c)
    _p.subVectors(p1, p0)
    this.vertex(p1.x, p1.y, p1.z, _n.x, _n.y, _n.z, _p.dot(across) / m, -_p.dot(up) / m, c)
    this.vertex(p2.x, p2.y, p2.z, _n.x, _n.y, _n.z, _w.dot(across) / m, -_w.dot(up) / m, c)
    this.index.push(a, a + 1, a + 2)
  }

  /** Whole repeats round a section of this perimeter: at least one. */
  private repeats(perimeter: number) {
    return Math.max(1, Math.round(perimeter / this.metres))
  }

  /**
   * A straight member from a to b with a rectangular (sides 4) or triangular (sides 3) section,
   * `wide` across and `deep` in the plane holding `up`. Flat shaded. Ends capped on request.
   */
  beam(a: T.Vector3, b: T.Vector3, wide: number, deep: number, c: Rgb, sides: 3 | 4 = 4, caps = false, up = UP) {
    const along = _a.subVectors(b, a)
    const length = along.length()
    if (length < 1e-4) return
    along.divideScalar(length)
    // Across and "up" of the section.
    const x = _b.crossVectors(Math.abs(along.dot(up)) > 0.95 ? SIDEWAYS : up, along).normalize()
    const y = _c.crossVectors(along, x).normalize()
    const ring: T.Vector3[] = []
    if (sides === 4)
      for (const [i, j] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        ring.push(x.clone().multiplyScalar((i * wide) / 2).addScaledVector(y, (j * deep) / 2))
    else
      for (let k = 0; k < 3; k++) {
        const t = (k / 3) * Math.PI * 2 + Math.PI / 2
        ring.push(x.clone().multiplyScalar((Math.cos(t) * wide) / 2).addScaledVector(y, (Math.sin(t) * deep) / 2))
      }
    let perimeter = 0
    for (let k = 0; k < ring.length; k++) perimeter += ring[k].distanceTo(ring[(k + 1) % ring.length])
    const turns = this.repeats(perimeter) / perimeter,
      v1 = -length / this.metres
    let u = 0
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k],
        q = ring[(k + 1) % ring.length]
      const u1 = u + p.distanceTo(q) * turns
      this.face([a.clone().add(p), a.clone().add(q), b.clone().add(q), b.clone().add(p)], [u, 0, u1, 0, u1, v1, u, v1], c)
      u = u1
    }
    if (caps && ring.length === 4) {
      this.quad(a.clone().add(ring[3]), a.clone().add(ring[2]), a.clone().add(ring[1]), a.clone().add(ring[0]), c)
      this.quad(b.clone().add(ring[0]), b.clone().add(ring[1]), b.clone().add(ring[2]), b.clone().add(ring[3]), c)
    } else if (caps) {
      this.triangle(a.clone().add(ring[2]), a.clone().add(ring[1]), a.clone().add(ring[0]), c)
      this.triangle(b.clone().add(ring[0]), b.clone().add(ring[1]), b.clone().add(ring[2]), c)
    }
  }

  /**
   * An upright box from y0 to y1, tapering from (w0, d0) to (w1, d1); x across, z along. Top only,
   * no bottom. v is height above the model's origin, so stacked boxes carry on.
   */
  post(x: number, z: number, y0: number, y1: number, w0: number, d0: number, w1: number, d1: number, c: Rgb, top = true, grime = 0) {
    const low = [
      new T.Vector3(x - w0 / 2, y0, z - d0 / 2),
      new T.Vector3(x + w0 / 2, y0, z - d0 / 2),
      new T.Vector3(x + w0 / 2, y0, z + d0 / 2),
      new T.Vector3(x - w0 / 2, y0, z + d0 / 2),
    ]
    const high = [
      new T.Vector3(x - w1 / 2, y1, z - d1 / 2),
      new T.Vector3(x + w1 / 2, y1, z - d1 / 2),
      new T.Vector3(x + w1 / 2, y1, z + d1 / 2),
      new T.Vector3(x - w1 / 2, y1, z + d1 / 2),
    ]
    // Round the box the way its faces read from outside: corner 0, 3, 2, 1 and back to 0.
    const n = this.repeats((w0 + d0 + w1 + d1)),
      m = this.metres
    const pl = 2 * (w0 + d0),
      ph = 2 * (w1 + d1)
    let ul = 0,
      uh = 0
    for (const k of [3, 2, 1, 0]) {
      const j = (k + 1) % 4
      const ul1 = ul + (low[k].distanceTo(low[j]) / pl) * n,
        uh1 = uh + (high[k].distanceTo(high[j]) / ph) * n
      const start = this.vertices
      this.face([low[j], low[k], high[k], high[j]], [ul, -y0 / m, ul1, -y0 / m, uh1, -y1 / m, uh, -y1 / m], c)
      // Darker at the foot: splashed dirt.
      if (grime) for (const i of [start, start + 1]) this.tint(i, 1 - grime)
      ul = ul1
      uh = uh1
    }
    if (top) this.quad(high[0], high[3], high[2], high[1], c)
  }

  /** A round tube from a to b, radius r0 to r1, smooth shaded. The cap at b is mapped flat. */
  tube(a: T.Vector3, b: T.Vector3, r0: number, r1: number, sides: number, c: Rgb, cap = false) {
    const along = _a.subVectors(b, a)
    const length = along.length()
    if (length < 1e-4) return
    along.divideScalar(length)
    const x = _b.crossVectors(Math.abs(along.y) > 0.95 ? SIDEWAYS : UP, along).normalize()
    const y = _c.crossVectors(along, x).normalize()
    const start = this.vertices
    const slope = (r0 - r1) / length
    const turns = this.repeats(Math.PI * (r0 + r1)),
      m = this.metres
    for (let k = 0; k <= sides; k++) {
      const t = (k / sides) * Math.PI * 2
      const dir = x.clone().multiplyScalar(Math.cos(t)).addScaledVector(y, Math.sin(t))
      const n = dir.clone().addScaledVector(along, slope).normalize()
      const u = (k / sides) * turns
      const p = a.clone().addScaledVector(dir, r0),
        q = b.clone().addScaledVector(dir, r1)
      this.vertex(p.x, p.y, p.z, n.x, n.y, n.z, u, 0, c)
      this.vertex(q.x, q.y, q.z, n.x, n.y, n.z, u, -length / m, c)
    }
    for (let k = 0; k < sides; k++) {
      const i = start + k * 2
      this.index.push(i, i + 2, i + 1, i + 1, i + 2, i + 3)
    }
    if (cap) {
      const centre = this.vertex(b.x, b.y, b.z, along.x, along.y, along.z, 0, 0, c)
      for (let k = 0; k < sides; k++) {
        const t0 = (k / sides) * Math.PI * 2,
          t1 = ((k + 1) / sides) * Math.PI * 2
        const p = b.clone().addScaledVector(x, Math.cos(t0) * r1).addScaledVector(y, Math.sin(t0) * r1)
        const q = b.clone().addScaledVector(x, Math.cos(t1) * r1).addScaledVector(y, Math.sin(t1) * r1)
        const i = this.vertex(p.x, p.y, p.z, along.x, along.y, along.z, (Math.cos(t0) * r1) / m, (-Math.sin(t0) * r1) / m, c)
        this.vertex(q.x, q.y, q.z, along.x, along.y, along.z, (Math.cos(t1) * r1) / m, (-Math.sin(t1) * r1) / m, c)
        this.index.push(centre, i, i + 1)
      }
    }
  }

  /**
   * A round cable along a polyline (closed: a loop), smooth shaded. Rings are shared between
   * segments and stand on the bisecting plane at each bend (mitred), turned along the path by
   * parallel transport, so a loop closes without a twist when `normal` is its plane's normal.
   */
  sweep(points: T.Vector3[], radius: number, sides: number, c: Rgb, closed = false, normal?: T.Vector3) {
    const n = points.length
    if (n < 2) return
    const tangent = (i: number) => {
      const prev = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)],
        next = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]
      const t = new T.Vector3()
      if (closed || (i > 0 && i < n - 1))
        t.subVectors(points[i], prev).normalize().add(_p.subVectors(next, points[i]).normalize())
      else t.subVectors(next, prev)
      return t.normalize()
    }
    const rings = closed ? n + 1 : n
    let t0 = tangent(0)
    const nrm = normal ? normal.clone() : new T.Vector3().crossVectors(Math.abs(t0.y) > 0.95 ? SIDEWAYS : UP, t0)
    nrm.addScaledVector(t0, -nrm.dot(t0)).normalize()
    const turns = this.repeats(Math.PI * 2 * radius),
      m = this.metres
    const start = this.vertices
    let along = 0
    for (let r = 0; r < rings; r++) {
      const i = r % n
      const t = r === 0 ? t0 : tangent(i)
      if (r > 0) {
        along += points[i].distanceTo(points[(r - 1) % n])
        nrm.addScaledVector(t, -nrm.dot(t)).normalize()
      }
      const bin = new T.Vector3().crossVectors(t, nrm)
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2
        const dir = nrm.clone().multiplyScalar(Math.cos(a)).addScaledVector(bin, Math.sin(a))
        const p = points[i]
        this.vertex(p.x + dir.x * radius, p.y + dir.y * radius, p.z + dir.z * radius, dir.x, dir.y, dir.z, (k / sides) * turns, -along / m, c)
      }
      t0 = t
    }
    for (let r = 0; r < rings - 1; r++)
      for (let k = 0; k < sides; k++) {
        const i = start + r * (sides + 1) + k,
          j = i + sides + 1
        this.index.push(i, i + 1, j, j, i + 1, j + 1)
      }
  }

  /**
   * A rough, flat shaded blob (an icosahedron pushed about): bushes and crowns. The shader maps
   * foliage by position from three sides; the UVs (each face projected on its main axis) are
   * for tools without that.
   */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, c: Rgb, seed: number, detail = 0) {
    const g = new T.IcosahedronGeometry(1, detail)
    const p = g.attributes.position
    const out: T.Vector3[] = []
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i)
      // The same corner moves the same way in every face that shares it.
      const k = 0.78 + 0.44 * hash01(seed, Math.round(x * 50), Math.round(y * 50), Math.round(z * 50))
      out.push(new T.Vector3(cx + x * rx * k, cy + Math.max(y * ry * k, -ry * 0.35), cz + z * rz * k))
    }
    g.dispose()
    const m = this.metres
    for (let i = 0; i < out.length; i += 3) {
      // Lighter on top, darker beneath: no AO to do it.
      const h = (out[i].y + out[i + 1].y + out[i + 2].y) / 3 - cy
      const tint = shade(c, 0.72 + 0.4 * T.MathUtils.clamp(h / ry, -0.5, 1) + 0.14 * (hash01(seed, i) - 0.5))
      _u.subVectors(out[i + 1], out[i])
      _w.subVectors(out[i + 2], out[i])
      _a.crossVectors(_u, _w)
      const ax = Math.abs(_a.x),
        ay = Math.abs(_a.y),
        az = Math.abs(_a.z)
      // Normals point out from the middle, so the blob shades soft rather than faceted like a rock.
      for (const q of [out[i], out[i + 1], out[i + 2]]) {
        _n.set((q.x - cx) / rx, (q.y - cy) / ry, (q.z - cz) / rz).normalize()
        const [u, v] = ay >= ax && ay >= az ? [q.x, q.z] : ax >= az ? [q.z, -q.y] : [q.x, -q.y]
        this.vertex(q.x, q.y, q.z, _n.x, _n.y, _n.z, u / m, v / m, tint)
      }
      const a = this.vertices - 3
      this.index.push(a, a + 1, a + 2)
    }
  }

  /** Multiplies one vertex's colour. */
  tint(i: number, k: number) {
    this.color[i * 3] *= k
    this.color[i * 3 + 1] *= k
    this.color[i * 3 + 2] *= k
  }

  /** Appends another mesh through a matrix, its colours multiplied by `tint`. */
  append(m: PropMesh | PropGeometry, matrix: T.Matrix4, tint: Rgb = WHITE) {
    const base = this.vertices
    const e = matrix.elements
    const nm = new T.Matrix3().getNormalMatrix(matrix).elements
    const p = m.position,
      n = m.normal,
      count = p.length / 3
    for (let i = 0; i < count; i++) {
      const x = p[i * 3],
        y = p[i * 3 + 1],
        z = p[i * 3 + 2]
      this.position.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14])
      const a = n[i * 3],
        b = n[i * 3 + 1],
        c = n[i * 3 + 2]
      let nx = nm[0] * a + nm[3] * b + nm[6] * c,
        ny = nm[1] * a + nm[4] * b + nm[7] * c,
        nz = nm[2] * a + nm[5] * b + nm[8] * c
      const l = Math.hypot(nx, ny, nz) || 1
      nx /= l
      ny /= l
      nz /= l
      this.normal.push(nx, ny, nz)
      this.uv.push(m.uv[i * 2], m.uv[i * 2 + 1])
      this.color.push(m.color[i * 3] * tint[0], m.color[i * 3 + 1] * tint[1], m.color[i * 3 + 2] * tint[2])
      this.layer.push(m.layer[i])
    }
    for (let i = 0; i < m.index.length; i++) this.index.push(m.index[i] + base)
  }

  done(): PropGeometry {
    return {
      position: new Float32Array(this.position),
      normal: new Float32Array(this.normal),
      uv: new Float32Array(this.uv),
      color: new Float32Array(this.color),
      layer: new Uint8Array(this.layer),
      index: new Uint32Array(this.index),
    }
  }
}

const UP = new T.Vector3(0, 1, 0),
  SIDEWAYS = new T.Vector3(1, 0, 0),
  WHITE: Rgb = [1, 1, 1]

/** 0..1 from integers: the same inputs always give the same number. */
export function hash01(...keys: number[]) {
  let h = 0x811c9dc5
  for (const k of keys) {
    h ^= k | 0
    h = Math.imul(h, 0x01000193)
    h ^= h >>> 13
    h = Math.imul(h, 0x5bd1e995)
    h ^= h >>> 15
  }
  return (h >>> 0) / 4294967296
}
