// Instanced street trees: four Dhaka species, detailed near the camera and a cheap far LOD.
// All four species share one code-drawn texture atlas and one material, and every instance
// mesh is created once up front so no shader is built while driving.
import * as T from 'three'
import { TREE, type Corridor } from './corridor'
import { line6 } from './route'
import { GROUND } from './city'

const ATLAS = 512
const DETAIL = 215, // metres from the train; closer trees get trunks, branches and clumps
  FAR_BROAD = 1600,
  FAR_PALM = 300,
  DETAIL_CAP = 300,
  NEAR_SPECIES = 4

type Rect = { x: number; y: number; w: number; h: number }
const BARK: Rect = { x: 0, y: 0, w: 128, h: 256 },
  PALM_BARK: Rect = { x: 128, y: 0, w: 128, h: 256 },
  FROND: Rect = { x: 256, y: 0, w: 256, h: 256 },
  LEAF_MANGO: Rect = { x: 0, y: 256, w: 128, h: 128 },
  LEAF_RAIN: Rect = { x: 128, y: 256, w: 128, h: 128 },
  LEAF_KRISHNA: Rect = { x: 256, y: 256, w: 128, h: 128 },
  PALM_CROWN: Rect = { x: 384, y: 256, w: 128, h: 128 }

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function hash(x: number, z: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return n - Math.floor(n)
}

function leafBox(c: CanvasRenderingContext2D, r: Rect, base: string, colors: string[], seed: number) {
  const R = rng(seed)
  c.save()
  c.beginPath()
  c.rect(r.x, r.y, r.w, r.h)
  c.clip()
  c.fillStyle = base
  c.fillRect(r.x, r.y, r.w, r.h)
  // Dark gaps between leaves, then a dense layer of lit leaves.
  for (let k = 0; k < 70; k++) {
    c.fillStyle = 'rgba(18,34,14,.45)'
    c.beginPath()
    c.ellipse(r.x + R() * r.w, r.y + R() * r.h, 3 + R() * 5, 1.5 + R() * 2, R() * 3.14, 0, 7)
    c.fill()
  }
  for (let k = 0; k < 240; k++) {
    c.fillStyle = colors[Math.floor(R() * colors.length)]
    const x = r.x + R() * r.w,
      y = r.y + R() * r.h,
      a = R() * Math.PI
    c.beginPath()
    c.ellipse(x, y, 3 + R() * 5.5, 1.3 + R() * 2.2, a, 0, 7)
    c.fill()
    c.strokeStyle = 'rgba(255,255,220,.16)'
    c.lineWidth = 0.6
    c.beginPath()
    c.moveTo(x - Math.cos(a) * 4, y - Math.sin(a) * 4)
    c.lineTo(x + Math.cos(a) * 4, y + Math.sin(a) * 4)
    c.stroke()
  }
  c.restore()
}

function flowers(c: CanvasRenderingContext2D, r: Rect, seed: number) {
  const R = rng(seed)
  for (let k = 0; k < 95; k++) {
    const x = r.x + 3 + R() * (r.w - 6),
      y = r.y + 3 + R() * (r.h - 6),
      s = 3.8 + R() * 4.2
    c.fillStyle = R() < 0.3 ? '#ffb347' : R() < 0.5 ? '#e84a2a' : '#d7261e'
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + R()
      c.beginPath()
      c.ellipse(x + Math.cos(a) * s, y + Math.sin(a) * s, s * 0.72, s * 0.46, a, 0, 7)
      c.fill()
    }
    c.fillStyle = '#ffe28a'
    c.beginPath()
    c.arc(x, y, s * 0.35, 0, 7)
    c.fill()
  }
}

/** A painted atlas: bark, three broadleaf leaf patterns, a palm frond and a palm silhouette. */
function treeAtlas() {
  const el = document.createElement('canvas')
  el.width = el.height = ATLAS
  const c = el.getContext('2d')!
  const R = rng(911)
  // Bark: vertical furrows.
  c.fillStyle = '#5d4b39'
  c.fillRect(BARK.x, BARK.y, BARK.w, BARK.h)
  for (let k = 0; k < 170; k++) {
    const x = BARK.x + R() * BARK.w
    c.strokeStyle = R() < 0.5 ? 'rgba(28,21,15,.5)' : 'rgba(132,112,88,.36)'
    c.lineWidth = 1 + R() * 3
    c.beginPath()
    let y = BARK.y
    c.moveTo(x, y)
    while (y < BARK.y + BARK.h) {
      y += 14 + R() * 16
      c.lineTo(x + (R() - 0.5) * 7, y)
    }
    c.stroke()
  }
  // Palm bark: horizontal leaf scars.
  c.fillStyle = '#817463'
  c.fillRect(PALM_BARK.x, PALM_BARK.y, PALM_BARK.w, PALM_BARK.h)
  for (let y = PALM_BARK.y; y < PALM_BARK.y + PALM_BARK.h; y += 12) {
    c.fillStyle = 'rgba(44,36,27,.55)'
    c.fillRect(PALM_BARK.x, y, PALM_BARK.w, 4)
    c.fillStyle = 'rgba(190,172,146,.4)'
    c.fillRect(PALM_BARK.x, y + 4, PALM_BARK.w, 2)
  }
  leafBox(c, LEAF_MANGO, '#477733', ['#63953d', '#80b04d', '#9ac45c', '#3d6a2c', '#b2d06d', '#74a448'], 101)
  leafBox(c, LEAF_RAIN, '#35632f', ['#437738', '#559043', '#6aa151', '#2c5227', '#82ab5f'], 202)
  leafBox(c, LEAF_KRISHNA, '#568e39', ['#6da343', '#8ab855', '#487a30', '#a5cc63', '#7cae4a'], 303)
  flowers(c, LEAF_KRISHNA, 404)
  // Palm frond: a rachis along the region width with leaflets fanned to both sides.
  c.save()
  c.beginPath()
  c.rect(FROND.x, FROND.y, FROND.w, FROND.h)
  c.clip()
  const fr = rng(505)
  const x0 = FROND.x + 6,
    cy = FROND.y + FROND.h / 2,
    len = FROND.w - 12
  for (let k = 0; k < 46; k++) {
    const t = 0.04 + (k / 46) * 0.96
    const bx = x0 + t * len
    const reach = (1 - Math.abs(t - 0.18) * 0.72) * FROND.h * 0.47
    for (const side of [-1, 1]) {
      const tipX = bx + 12 + fr() * 12,
        tipY = cy + side * reach * (0.9 + fr() * 0.2)
      const grad = c.createLinearGradient(bx, cy, tipX, tipY)
      grad.addColorStop(0, '#3f6b2c')
      grad.addColorStop(0.7, fr() < 0.25 ? '#86a748' : '#5d8b37')
      grad.addColorStop(1, '#8cae4f')
      c.strokeStyle = grad
      c.lineWidth = 2.6
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(bx, cy)
      c.quadraticCurveTo(bx + 4, (cy + tipY) / 2, tipX, tipY)
      c.stroke()
    }
  }
  c.strokeStyle = '#8a7d45'
  c.lineWidth = 4
  c.beginPath()
  c.moveTo(x0, cy)
  c.lineTo(x0 + len, cy)
  c.stroke()
  c.restore()
  // Far palm: a compact silhouette of a crown.
  c.save()
  c.beginPath()
  c.rect(PALM_CROWN.x, PALM_CROWN.y, PALM_CROWN.w, PALM_CROWN.h)
  c.clip()
  const pr = rng(606)
  const cx = PALM_CROWN.x + PALM_CROWN.w / 2,
    by = PALM_CROWN.y + PALM_CROWN.h - 6
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI + (k / 9) * Math.PI
    const reach = 48 + pr() * 8
    const tx = cx + Math.cos(a) * reach,
      ty = by - 26 - Math.sin(a) * reach * 0.9 + Math.abs(Math.cos(a)) * 18
    c.strokeStyle = k % 2 ? '#4f7c35' : '#3a642b'
    c.lineWidth = 5.5
    c.lineCap = 'round'
    c.beginPath()
    c.moveTo(cx, by - 20)
    c.quadraticCurveTo(cx + Math.cos(a) * reach * 0.55, by - 34 - Math.sin(a) * reach * 0.7, tx, ty)
    c.stroke()
  }
  c.restore()
  const tex = new T.CanvasTexture(el)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

type V = [number, number, number]

const UP: V = [0, 1, 0]

function sub(a: V, b: V): V {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
function norm(v: V): V {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
function cross(a: V, b: V): V {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function dot(a: V, b: V) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/** Builds one species' geometry with the atlas mapped across trunk, branches and foliage. */
class TreeBuilder {
  pos: number[] = []
  nrm: number[] = []
  uv: number[] = []
  col: number[] = []
  idx: number[] = []

  vert(p: V, n: V, u: number, v: number, shade = 1) {
    this.pos.push(p[0], p[1], p[2])
    this.nrm.push(n[0], n[1], n[2])
    this.uv.push(u, v)
    this.col.push(shade, shade, shade)
    return this.pos.length / 3 - 1
  }
  uvOf(r: Rect, u: number, v: number): [number, number] {
    return [(r.x + u * r.w) / ATLAS, 1 - (r.y + (v === 0 ? r.h : r.h - v * r.h)) / ATLAS]
  }
  cylinder(a: V, b: V, r0: number, r1: number, sides: number, r: Rect) {
    const axis = sub(b, a),
      len = Math.hypot(...axis) || 1,
      d = norm(axis)
    const ref: V = Math.abs(d[1]) < 0.92 ? UP : [1, 0, 0]
    const u = norm(cross(d, ref)),
      v = cross(d, u)
    const base = this.pos.length / 3
    for (let i = 0; i < 2; i++) {
      const c = i ? b : a,
        rad = i ? r1 : r0
      for (let k = 0; k <= sides; k++) {
        const ang = (k / sides) * Math.PI * 2,
          ca = Math.cos(ang),
          sa = Math.sin(ang)
        const n: V = [u[0] * ca + v[0] * sa, u[1] * ca + v[1] * sa, u[2] * ca + v[2] * sa]
        const p: V = [c[0] + n[0] * rad, c[1] + n[1] * rad, c[2] + n[2] * rad]
        const [uu, vv] = this.uvOf(r, k / sides, i ? Math.min(1, len / (len + 1)) : 0)
        this.vert(p, n, uu, vv)
      }
    }
    for (let k = 0; k < sides; k++) {
      const a0 = base + k,
        a1 = base + k + 1,
        b0 = base + sides + 1 + k,
        b1 = base + sides + 2 + k
      this.idx.push(a0, a1, b1, a0, b1, b0)
    }
  }
  puff(center: V, radii: V, r: Rect, seed: number, shade = 1) {
    const src = ICO.attributes.position,
      base = this.pos.length / 3
    for (let i = 0; i < src.count; i++) {
      const d = norm([src.getX(i), src.getY(i), src.getZ(i)])
      const jitter = 0.82 + 0.36 * hash(d[0] * 37.1 + d[1] * 91.7 + seed * 0.37, d[2] * 53.3 + seed * 1.71)
      const p: V = [center[0] + d[0] * jitter * radii[0], center[1] + d[1] * jitter * radii[1], center[2] + d[2] * jitter * radii[2]]
      const n = norm([d[0] / radii[0], d[1] / radii[1], d[2] / radii[2]])
      const su = 0.5 + Math.atan2(d[2], d[0]) / (Math.PI * 2),
        sv = 0.5 + Math.asin(Math.max(-1, Math.min(1, d[1]))) / Math.PI
      const [u, v] = this.uvOf(r, su, sv)
      const tone = shade * (0.74 + 0.26 * (d[1] * 0.5 + 0.5))
      this.vert(p, n, u, v, tone)
    }
    for (let i = 0; i < src.count; i++) this.idx.push(base + i)
  }
  frond(start: V, az: number, lift: number, length: number, width: number, droop: number, r: Rect) {
    const dir: V = [Math.cos(az), 0, Math.sin(az)],
      side: V = [-Math.sin(az), 0, Math.cos(az)]
    const seg = 3
    const base = this.pos.length / 3
    for (let i = 0; i <= seg; i++) {
      const t = i / seg
      const c: V = [start[0] + dir[0] * length * t, start[1] + (lift * t - droop * t * t) * length, start[2] + dir[2] * length * t]
      const w = width * (1 - 0.28 * t)
      const slope = lift - 2 * droop * t
      const tangent: V = norm([dir[0], slope, dir[2]])
      const n = norm(cross(tangent, side))
      const nUp: V = n[1] < 0 ? [-n[0], -n[1], -n[2]] : n
      for (let s = 0; s < 2; s++) {
        const sg = s ? 1 : -1
        const p: V = [c[0] + side[0] * w * 0.5 * sg, c[1], c[2] + side[2] * w * 0.5 * sg]
        const [u, v] = this.uvOf(r, t, s)
        this.vert(p, nUp, u, v, 0.9 + 0.12 * t)
      }
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2
      this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
  quad(a: V, b: V, c: V, d: V, r: Rect, shade = 1) {
    const n = norm(cross(sub(b, a), sub(d, a)))
    const base = this.pos.length / 3
    const pts: V[] = [a, b, c, d] // bottom-left, bottom-right, top-left, top-right
    const uvs: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]]
    pts.forEach((p, i) => {
      const [u, v] = this.uvOf(r, uvs[i][0], uvs[i][1])
      this.vert(p, n, u, v, shade)
    })
    this.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
  }
  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

const ICO = new T.IcosahedronGeometry(1, 0)

function broadleaf(species: number): T.BufferGeometry {
  const b = new TreeBuilder()
  if (species === 0) {
    // Mango: sturdy trunk, upright spreading limbs, dense rounded crown.
    b.cylinder([0, 0, 0], [0.18, 2.9, 0.05], 0.34, 0.25, 6, BARK)
    const tips: V[] = [
      [-1.7, 5.6, 0.6],
      [1.6, 5.9, -0.5],
      [0.3, 6.3, 1.9],
      [-0.4, 5.4, -1.8],
    ]
    for (const t of tips) b.cylinder([0.12, 2.6, 0], t, 0.14, 0.06, 5, BARK)
    const puffs: [V, V, number][] = [
      [[0, 6.2, 0], [2.2, 1.9, 2.2], 1],
      [[-1.8, 5.4, 0.6], [1.7, 1.5, 1.7], 0.9],
      [[1.7, 5.7, -0.5], [1.8, 1.5, 1.7], 1.05],
      [[0.3, 5.8, 1.9], [1.6, 1.4, 1.6], 0.95],
      [[-0.4, 5.2, -1.8], [1.7, 1.4, 1.6], 0.86],
      [[0.2, 7.3, 0.2], [1.5, 1.3, 1.5], 1.08],
      [[-2.3, 4.5, -0.9], [1.2, 1.1, 1.2], 0.82],
    ]
    puffs.forEach(([c, r, s], i) => b.puff(c, r, LEAF_MANGO, 11 + i * 7, s))
  } else if (species === 1) {
    // Krishnachura: short trunk, wide flat crown with red-orange flowers.
    b.cylinder([0, 0, 0], [-0.1, 2.3, 0.05], 0.3, 0.23, 6, BARK)
    const tips: V[] = [
      [-3.2, 4.3, 0.7],
      [3.1, 4.5, -0.6],
      [0.4, 4.8, 3.0],
      [-0.5, 4.1, -3.0],
      [1.3, 4.9, 1.2],
    ]
    for (const t of tips) b.cylinder([-0.06, 2.1, 0], t, 0.14, 0.055, 5, BARK)
    const puffs: [V, V, number][] = [
      [[0, 5.3, 0], [2.3, 1.1, 2.2], 1],
      [[-2.7, 4.8, 0.7], [2.0, 0.95, 1.9], 0.94],
      [[2.7, 4.9, -0.5], [2.0, 0.95, 1.9], 1.04],
      [[0.4, 5.1, 2.6], [1.9, 0.9, 1.8], 0.98],
      [[-0.5, 4.7, -2.6], [1.9, 0.9, 1.8], 0.88],
      [[1.9, 5.5, 1.5], [1.6, 0.9, 1.6], 1.06],
      [[-1.7, 5.2, -1.4], [1.5, 0.85, 1.5], 0.9],
    ]
    puffs.forEach(([c, r, s], i) => b.puff(c, r, LEAF_KRISHNA, 61 + i * 9, s))
  } else {
    // Rain tree: broad dark umbrella on a thick trunk.
    b.cylinder([0, 0, 0], [0.1, 3.1, 0.05], 0.44, 0.33, 6, BARK)
    const tips: V[] = [
      [-3.3, 5.5, 0.9],
      [3.2, 5.8, -0.7],
      [0.5, 6.0, 3.2],
      [-0.6, 5.3, -3.1],
      [1.4, 6.4, 1.4],
    ]
    for (const t of tips) b.cylinder([0.08, 2.9, 0.02], t, 0.18, 0.075, 5, BARK)
    const puffs: [V, V, number][] = [
      [[0, 6.7, 0], [2.7, 1.8, 2.6], 1],
      [[-3.0, 6.0, 0.8], [2.3, 1.45, 2.2], 0.92],
      [[3.0, 6.1, -0.7], [2.4, 1.45, 2.2], 1.05],
      [[0.5, 6.3, 3.0], [2.2, 1.35, 2.1], 0.98],
      [[-0.6, 5.9, -2.9], [2.3, 1.4, 2.1], 0.86],
      [[1.9, 7.0, 1.4], [1.9, 1.3, 1.8], 1.06],
      [[-1.9, 6.6, -1.5], [1.9, 1.3, 1.8], 0.9],
      [[0.1, 7.8, 0.1], [1.8, 1.25, 1.8], 1.08],
    ]
    puffs.forEach(([c, r, s], i) => b.puff(c, r, LEAF_RAIN, 121 + i * 11, s))
  }
  return b.geometry()
}

function palm(): T.BufferGeometry {
  const b = new TreeBuilder()
  // Slightly leaning, ringed trunk.
  let prev: V = [0, 0, 0]
  const segs = 5
  for (let i = 1; i <= segs; i++) {
    const t = i / segs
    const next: V = [0.55 * t * t, 10.2 * t, -0.35 * t * t]
    b.cylinder(prev, next, 0.33 - 0.13 * ((i - 1) / segs), 0.33 - 0.13 * t, 5, PALM_BARK)
    prev = next
  }
  const top: V = [0.55, 10.2, -0.35]
  const R = rng(707)
  for (let i = 0; i < 10; i++) {
    const az = (i / 10) * Math.PI * 2 + R() * 0.35
    const lift = 0.32 + R() * 0.34
    b.frond(top, az, lift, 4.0 + R() * 0.9, 1.55, 0.95 + R() * 0.3, FROND)
  }
  return b.geometry()
}

function farBroadleaf(): T.BufferGeometry {
  const b = new TreeBuilder()
  b.cylinder([0, 0, 0], [0, 2.8, 0], 0.34, 0.26, 4, BARK)
  // Octahedron clumps: eight triangles each keep the far LOD very light.
  const octa = (c: V, r: V, seed: number) => {
    const dirs: V[] = [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    ]
    const base = b.pos.length / 3
    for (const dv of dirs) {
      const p: V = [
        c[0] + dv[0] * r[0] * (0.88 + 0.24 * hash(dv[0] + seed, dv[1] + seed)),
        c[1] + dv[1] * r[1] * (0.88 + 0.24 * hash(dv[1] + seed, dv[2] + seed)),
        c[2] + dv[2] * r[2] * (0.88 + 0.24 * hash(dv[2] + seed, dv[0] + seed)),
      ]
      const su = 0.5 + Math.atan2(dv[2], dv[0]) / (Math.PI * 2),
        sv = 0.5 + Math.asin(dv[1]) / Math.PI
      const [u, v] = b.uvOf(LEAF_RAIN, su, sv)
      b.vert(p, dv, u, v, 0.86)
    }
    for (const [a, e, f] of [
      [2, 0, 4], [2, 4, 1], [2, 1, 5], [2, 5, 0],
      [3, 4, 0], [3, 1, 4], [3, 5, 1], [3, 0, 5],
    ]) b.idx.push(base + a, base + e, base + f)
  }
  octa([0, 5.2, 0], [2.4, 1.9, 2.4], 1)
  octa([-1.9, 4.6, 0.5], [1.8, 1.5, 1.8], 2)
  octa([1.8, 4.8, -0.5], [1.8, 1.5, 1.8], 3)
  return b.geometry()
}

function farPalm(): T.BufferGeometry {
  const b = new TreeBuilder()
  b.cylinder([0, 0, 0], [0.3, 7.4, -0.2], 0.3, 0.24, 4, PALM_BARK)
  // Two crossed billboards carrying the painted crown silhouette.
  const y0 = 6.9,
    y1 = 11.3,
    w = 3.1,
    cx = 0.3,
    cz = -0.2
  b.quad([cx - w, y0, cz], [cx + w, y0, cz], [cx - w, y1, cz], [cx + w, y1, cz], PALM_CROWN, 0.92)
  b.quad([cx, y0, cz + w], [cx, y0, cz - w], [cx, y1, cz + w], [cx, y1, cz - w], PALM_CROWN, 0.92)
  return b.geometry()
}

type TreeRec = { x: number; z: number; species: number; scale: number; rot: number }
type Slot = { d2: number; t: TreeRec }

function makeInstanced(scene: T.Object3D, geometry: T.BufferGeometry, material: T.Material, cap: number) {
  const mesh = new T.InstancedMesh(geometry, material, cap)
  mesh.count = 0
  mesh.visible = false
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  scene.add(mesh)
  return mesh
}

export function createTrees(scene: T.Object3D, corridor: Corridor) {
  const atlas = treeAtlas()
  const material = new T.MeshLambertMaterial({
    map: atlas,
    alphaTest: 0.45,
    side: T.DoubleSide,
    vertexColors: true,
  })
  const detailed = [broadleaf(0), broadleaf(1), broadleaf(2), palm()].map((g) =>
    makeInstanced(scene, g, material, DETAIL_CAP),
  )
  const farBroad = makeInstanced(scene, farBroadleaf(), material, FAR_BROAD)
  const farPalmMesh = makeInstanced(scene, farPalm(), material, FAR_PALM)

  const cache = new Map<number, TreeRec[]>()
  function treesOf(j: number) {
    let list = cache.get(j)
    if (list) return list
    list = []
    for (const f of corridor.features(j)) {
      if (f.kind !== TREE) continue
      for (const ring of f.rings)
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i],
            z = ring[i + 1],
            r = hash(x * 0.731 + 3.1, z * 1.417 - 2.3)
          list.push({
            x,
            z,
            species: r < 0.34 ? 0 : r < 0.58 ? 1 : r < 0.8 ? 2 : 3,
            scale: 0.82 + hash(x * 0.37, z * 0.91) * 0.38,
            rot: hash(x * 1.11 + 7, z * 0.53 - 4) * Math.PI * 2,
          })
        }
    }
    cache.set(j, list)
    return list
  }

  const matrix = new T.Matrix4(),
    quat = new T.Quaternion(),
    axis = new T.Vector3(0, 1, 0),
    pos = new T.Vector3(),
    scl = new T.Vector3()
  let builtAt = Infinity,
    builtFar = 0

  function fill(mesh: T.InstancedMesh, slots: Slot[], cap: number) {
    const n = Math.min(cap, slots.length)
    for (let i = 0; i < n; i++) {
      const t = slots[i].t
      pos.set(t.x, GROUND, t.z)
      quat.setFromAxisAngle(axis, t.rot)
      scl.setScalar(t.scale)
      matrix.compose(pos, quat, scl)
      mesh.setMatrixAt(i, matrix)
    }
    mesh.count = n
    mesh.visible = n > 0
    if (n) mesh.instanceMatrix.needsUpdate = true
  }

  function rebuild(at: number, range: number) {
    builtAt = at
    builtFar = range
    const f = line6.frame(at),
      px = f.x,
      pz = f.z,
      detail2 = DETAIL * DETAIL,
      far2 = range * range
    const near: Slot[][] = Array.from({ length: NEAR_SPECIES }, () => [])
    const farB: Slot[] = [],
      farP: Slot[] = []
    const span = range + 160
    for (let j = 0; j < corridor.count; j++) {
      const s = corridor.middle(j)
      if (s < at - span || s > at + span) continue
      for (const t of treesOf(j)) {
        const dx = t.x - px,
          dz = t.z - pz,
          d2 = dx * dx + dz * dz
        if (d2 > far2) continue
        if (d2 < detail2) near[t.species].push({ d2, t })
        else if (t.species === 3) farP.push({ d2, t })
        else farB.push({ d2, t })
      }
    }
    const byNear = (a: Slot, b: Slot) => a.d2 - b.d2
    for (let k = 0; k < NEAR_SPECIES; k++) {
      near[k].sort(byNear)
      fill(detailed[k], near[k], DETAIL_CAP)
    }
    farB.sort(byNear)
    farP.sort(byNear)
    fill(farBroad, farB, FAR_BROAD)
    fill(farPalmMesh, farP, FAR_PALM)
  }

  function update(at: number, view: number) {
    const range = Math.min(820, Math.max(450, view + 80))
    if (Math.abs(at - builtAt) > 5 || Math.abs(range - builtFar) > 60) rebuild(at, range)
  }

  return { update }
}
