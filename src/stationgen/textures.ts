// Tileable station surfaces, generated in code at load time (no image files).
// Same scheme as src/buildinggen/textures.ts: 256² layers packed into an albedo and a normal
// DataArrayTexture, so the station shader needs two samplers for every surface it draws.
// Albedos are mostly neutral and tinted per vertex; brick, granite, tactile and paving carry
// their own colour because their variation is part of what makes them read.
import * as T from 'three'

export const TEX = 256

export const LAYER = {
  concrete: 0,
  brick: 1,
  granite: 2,
  tactile: 3,
  guide: 4,
  corrugated: 5,
  brushed: 6,
  ceramic: 7,
  baffle: 8,
  paver: 9,
  asphalt: 10,
  paint: 11,
  louvre: 12,
  grass: 13,
  plaster: 14,
  wear: 15,
} as const
export const LAYERS = 16

export interface StationTextures {
  albedo: T.DataArrayTexture
  normal: T.DataArrayTexture
}

function rand(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function hash(x: number, y: number, seed: number) {
  let h = Math.imul(x * 374761393 + y * 668265263 + seed * 144665, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const lat = new Map<string, Float32Array>()
function lattice(p: number, seed: number) {
  const k = p + ':' + seed
  let l = lat.get(k)
  if (!l) {
    const r = rand(seed)
    l = new Float32Array(p * p)
    for (let i = 0; i < l.length; i++) l[i] = r()
    lat.set(k, l)
  }
  return l
}
const sm = (t: number) => t * t * (3 - 2 * t)
function value(x: number, y: number, p: number, seed: number) {
  const l = lattice(p, seed)
  const xi = Math.floor(x),
    yi = Math.floor(y)
  const fx = sm(x - xi),
    fy = sm(y - yi)
  const x0 = ((xi % p) + p) % p,
    x1 = (x0 + 1) % p,
    y0 = ((yi % p) + p) % p,
    y1 = (y0 + 1) % p
  const a = l[y0 * p + x0],
    b = l[y0 * p + x1],
    c = l[y1 * p + x0],
    d = l[y1 * p + x1]
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy
}
/** tileable fbm over the unit square; p cells across for the first octave */
function fbm(x: number, y: number, p: number, oct: number, seed: number) {
  let s = 0,
    a = 0.5,
    t = 0,
    q = p
  for (let o = 0; o < oct; o++) {
    s += value(x * q, y * q, q, seed + o * 977) * a
    t += a
    a *= 0.5
    q *= 2
  }
  return s / t
}
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const step = (e: number, x: number) => (x < e ? 0 : 1)
const smooth = (a: number, b: number, x: number) => sm(clamp((x - a) / (b - a)))

type Shade = (x: number, y: number) => [number, number, number, number] // height, r, g, b (0..1, sRGB)

interface Layer {
  rgba: Uint8Array
  height: Float32Array
  strength: number
}

function layer(strength: number, f: Shade): Layer {
  const S = TEX
  const rgba = new Uint8Array(S * S * 4)
  const height = new Float32Array(S * S)
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const [h, r, g, b] = f((i + 0.5) / S, (j + 0.5) / S)
      const k = j * S + i
      height[k] = h
      rgba[k * 4] = clamp(r) * 255
      rgba[k * 4 + 1] = clamp(g) * 255
      rgba[k * 4 + 2] = clamp(b) * 255
      rgba[k * 4 + 3] = 255
    }
  return { rgba, height, strength }
}

function normals(l: Layer) {
  const S = TEX,
    out = new Uint8Array(S * S * 4)
  const h = (i: number, j: number) => l.height[((j + S) % S) * S + ((i + S) % S)]
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const dx = (h(i + 1, j) - h(i - 1, j)) * l.strength
      const dy = (h(i, j + 1) - h(i, j - 1)) * l.strength
      const n = new T.Vector3(-dx, -dy, 1).normalize()
      const k = (j * S + i) * 4
      out[k] = (n.x * 0.5 + 0.5) * 255
      out[k + 1] = (n.y * 0.5 + 0.5) * 255
      out[k + 2] = (n.z * 0.5 + 0.5) * 255
      out[k + 3] = 255
    }
  return out
}

const grey = (h: number, v: number): [number, number, number, number] => [h, v, v, v]

// ------------------------------------------------------------ layers

/** Fair-faced cast concrete, 2.4 m tile: formwork panel joints, tie holes, blotches. */
const concrete: Shade = (x, y) => {
  const n = fbm(x, y, 6, 5, 11)
  const blot = fbm(x, y, 3, 3, 12)
  const fine = hash(Math.floor(x * 256), Math.floor(y * 256), 3)
  // panels 1.2 × 2.4: vertical joint mid tile
  const jx = Math.min(Math.abs(x - 0.5), x, 1 - x) * 2.4
  const jy = Math.min(y, 1 - y) * 2.4
  const joint = Math.min(smooth(0.0, 0.012, jx), smooth(0.0, 0.012, jy))
  // tie holes on a 0.6 × 0.6 grid
  const tx = ((x * 4 + 0.5) % 1) - 0.5,
    ty = ((y * 4 + 0.5) % 1) - 0.5
  const hole = 1 - smooth(0.02, 0.045, Math.hypot(tx, ty))
  let v = 0.68 + (n - 0.5) * 0.16 + (blot - 0.5) * 0.12 + (fine - 0.5) * 0.04
  v *= mix(0.82, 1, joint) * (1 - hole * 0.35)
  return grey(n * 0.4 + joint * 0.4 - hole * 0.5, v)
}

/** Terracotta stretcher bond, 0.96 m tile: 4 bricks × 12 courses, 10 mm joints. */
const brick: Shade = (x, y) => {
  const course = Math.floor(y * 12)
  const off = course % 2 ? 0.5 : 0
  const bx = x * 4 + off
  const id = Math.floor(bx)
  const fx = bx - id,
    fy = y * 12 - course
  const mort = Math.min(smooth(0, 0.045, fx), smooth(0, 0.045, 1 - fx), smooth(0, 0.13, fy), smooth(0, 0.13, 1 - fy))
  const h0 = hash(((id % 4) + 4) % 4, course, 7),
    h1 = hash(((id % 4) + 4) % 4, course, 8)
  const n = fbm(x, y, 16, 3, 21)
  const base: [number, number, number] = [0.6 + h0 * 0.12, 0.3 + h0 * 0.06 + h1 * 0.04, 0.2 + h1 * 0.05]
  const s = 0.9 + (n - 0.5) * 0.25
  const m: [number, number, number] = [0.66, 0.62, 0.56]
  return [mort * 0.8 + n * 0.1, mix(m[0], base[0] * s, mort), mix(m[1], base[1] * s, mort), mix(m[2], base[2] * s, mort)]
}

/** Grey speckled granite flooring, 1.2 m tile with 0.6 m slabs. */
const granite: Shade = (x, y) => {
  const S = TEX
  const i = Math.floor(x * S),
    j = Math.floor(y * S)
  const g = hash(i, j, 31),
    g2 = hash(i >> 1, j >> 1, 32)
  const cloud = fbm(x, y, 4, 3, 33)
  let v = 0.5 + (cloud - 0.5) * 0.15
  if (g2 > 0.88) v = 0.34 + g * 0.1
  else if (g2 < 0.12) v = 0.66 + g * 0.1
  else v += (g - 0.5) * 0.16
  const slab = Math.floor(x * 2) + Math.floor(y * 2) * 2
  v *= 0.93 + hash(slab, 0, 34) * 0.12
  const jx = Math.min(Math.abs(x - 0.5), x, 1 - x),
    jy = Math.min(Math.abs(y - 0.5), y, 1 - y)
  const joint = Math.min(smooth(0, 0.004, jx), smooth(0, 0.004, jy))
  v *= mix(0.55, 1, joint)
  return [joint * 0.5, v * 0.97, v, v * 1.04]
}

/** Yellow warning tiles: domes on a 0.3 m tile. */
const tactile: Shade = (x, y) => {
  const fx = ((x * 5) % 1) - 0.5,
    fy = ((y * 5) % 1) - 0.5
  const d = Math.hypot(fx, fy)
  const dome = 1 - smooth(0.22, 0.34, d)
  const n = fbm(x, y, 8, 3, 41)
  const edge = Math.min(smooth(0, 0.02, x), smooth(0, 0.02, 1 - x), smooth(0, 0.02, y), smooth(0, 0.02, 1 - y))
  const v = (0.85 + n * 0.15) * (0.9 + dome * 0.1) * mix(0.6, 1, edge)
  return [dome * 0.9 + edge * 0.1, 0.93 * v, 0.72 * v, 0.2 * v]
}

/** Yellow guidance tiles: four raised bars on a 0.3 m tile. */
const guide: Shade = (x, y) => {
  const f = ((x * 4) % 1) - 0.5
  const bar = 1 - smooth(0.24, 0.32, Math.abs(f)) * step(0.08, y) * 1
  const ends = smooth(0.04, 0.09, y) * smooth(0.04, 0.09, 1 - y)
  const b = (1 - smooth(0.2, 0.3, Math.abs(f))) * ends
  const n = fbm(x, y, 8, 3, 43)
  const edge = Math.min(smooth(0, 0.02, x), smooth(0, 0.02, 1 - x), smooth(0, 0.02, y), smooth(0, 0.02, 1 - y))
  const v = (0.85 + n * 0.15) * (0.92 + b * 0.08) * mix(0.6, 1, edge)
  void bar
  return [b * 0.9 + edge * 0.1, 0.93 * v, 0.72 * v, 0.2 * v]
}

/** Trapezoidal metal sheet, ribs across u every 0.25 m of a 1 m tile. */
const corrugated: Shade = (x, y) => {
  const f = (x * 4) % 1
  // rib profile: flat pan, slope, crown, slope
  const h = f < 0.55 ? 0 : f < 0.65 ? (f - 0.55) / 0.1 : f < 0.9 ? 1 : 1 - (f - 0.9) / 0.1
  const small = 0.15 * Math.max(0, Math.sin(f * Math.PI * 2 * 3))
  const n = fbm(x, y, 4, 3, 51)
  const slope = (f > 0.55 && f < 0.65) || f > 0.9 ? 0.86 : 1
  const v = (0.78 + n * 0.12) * slope
  return [h + small * (h < 0.1 ? 1 : 0), v, v, v]
}

/** Brushed stainless: horizontal grain. */
const brushed: Shade = (x, y) => {
  const S = TEX
  const line = hash(0, Math.floor(y * S), 61)
  const n = fbm(x * 0.1, y, 16, 2, 62)
  const v = 0.7 + (line - 0.5) * 0.05 + (n - 0.5) * 0.06
  return [line * 0.15, v, v * 1.01, v * 1.03]
}

/** Glazed cream ceramic wall tiles 0.6 × 0.3 on a 1.2 m tile. */
const ceramic: Shade = (x, y) => {
  const tx = x * 2,
    ty = y * 4
  const fx = tx % 1,
    fy = ty % 1
  const grout = Math.min(smooth(0, 0.012, fx), smooth(0, 0.012, 1 - fx), smooth(0, 0.025, fy), smooth(0, 0.025, 1 - fy))
  const id = hash(Math.floor(tx), Math.floor(ty), 71)
  const n = fbm(x, y, 6, 2, 72)
  const v = 0.92 + (id - 0.5) * 0.04 + (n - 0.5) * 0.04
  return [grout * 0.6, mix(0.62, v, grout), mix(0.6, v * 0.97, grout), mix(0.56, v * 0.9, grout)]
}

/** Linear baffle ceiling: aluminium strips with dark gaps, 8 per 1.2 m. */
const baffle: Shade = (x, y) => {
  const f = (x * 8) % 1
  const strip = smooth(0.0, 0.06, f) * smooth(0, 0.06, 0.62 - f)
  const side = f > 0.62 ? 0.18 : 1
  const n = fbm(x, y, 4, 2, 81)
  const v = strip > 0.01 ? (0.78 + n * 0.1) * (0.85 + strip * 0.15) : 0.12
  return [strip, v * side, v * side, v * side * 1.02]
}

/** Street paving: 0.3 m concrete pavers. */
const paver: Shade = (x, y) => {
  const tx = x * 4,
    ty = y * 4
  const fx = tx % 1,
    fy = ty % 1
  const joint = Math.min(smooth(0, 0.03, fx), smooth(0, 0.03, 1 - fx), smooth(0, 0.03, fy), smooth(0, 0.03, 1 - fy))
  const id = hash(Math.floor(tx), Math.floor(ty), 91)
  const n = fbm(x, y, 8, 4, 92)
  const v = (0.6 + id * 0.12 + (n - 0.5) * 0.14) * mix(0.55, 1, joint)
  return [joint * 0.7 + n * 0.1, v, v * 0.99, v * 0.97]
}

const asphalt: Shade = (x, y) => {
  const S = TEX
  const g = hash(Math.floor(x * S), Math.floor(y * S), 101)
  const n = fbm(x, y, 5, 5, 102)
  const patch = fbm(x, y, 2, 2, 103)
  let v = 0.3 + (n - 0.5) * 0.12 + (patch - 0.5) * 0.08
  if (g > 0.93) v += 0.12
  else if (g < 0.05) v -= 0.06
  return grey(n * 0.5 + g * 0.2, v)
}

const paint: Shade = (x, y) => {
  const n = fbm(x, y, 5, 3, 111)
  return grey(n * 0.15, 0.9 + (n - 0.5) * 0.05)
}

/** Horizontal louvre blades, 8 per metre. */
const louvre: Shade = (x, y) => {
  const f = (y * 8) % 1
  const blade = f > 0.18 ? 1 : 0
  const shade = mix(0.35, 1, smooth(0.18, 0.9, f))
  const n = fbm(x, y, 4, 2, 121)
  const v = blade ? (0.72 + n * 0.08) * shade : 0.08
  return [blade * (f - 0.18), v, v, v]
}

const grass: Shade = (x, y) => {
  const S = TEX
  const n = fbm(x, y, 12, 4, 131)
  const g = hash(Math.floor(x * S), Math.floor(y * S), 132)
  // worn, dusty patches: few and soft, so the 3 m tile does not show as a pattern
  const soil = 0.35 * smooth(0.6, 0.8, fbm(x, y, 4, 3, 133))
  const v = 0.62 + n * 0.25 + (g - 0.5) * 0.18
  return [n, mix(0.3 * v, 0.4 * v, soil), mix(0.44 * v, 0.34 * v, soil), mix(0.2 * v, 0.24 * v, soil)]
}

const plaster: Shade = (x, y) => {
  const n = fbm(x, y, 8, 4, 141)
  return grey(n * 0.2, 0.92 + (n - 0.5) * 0.06)
}

/** Linear masks for weathering: r rain streaks, g stains, b dirt. */
const wear: Shade = (x, y) => {
  const S = TEX
  const col = Math.floor(x * 48)
  const runLen = hash(col, 0, 151)
  const runs = hash(col, 1, 152) > 0.55 ? smooth(1 - runLen, 1, fbm(x, y, 2, 2, 153) + 0.25) : 0
  const streak = runs * (0.6 + 0.4 * value(x * 96, y * 3, 96, 154))
  const stain = smooth(0.55, 0.78, fbm(x, y, 3, 4, 155))
  const dirt = smooth(0.6, 0.85, fbm(x, y, 8, 3, 156)) * 0.6 + hash(Math.floor(x * S), Math.floor(y * S), 157) * 0.08
  return [0, streak, stain, dirt]
}

const GENERATORS: [Shade, number][] = [
  [concrete, 2.2],
  [brick, 5],
  [granite, 3],
  [tactile, 10],
  [guide, 10],
  [corrugated, 7],
  [brushed, 1],
  [ceramic, 4],
  [baffle, 8],
  [paver, 4],
  [asphalt, 2],
  [paint, 1],
  [louvre, 6],
  [grass, 2],
  [plaster, 1],
  [wear, 0],
]

let cached: StationTextures | null = null

export function createStationTextures(): StationTextures {
  if (cached) return cached
  const S = TEX
  const albedo = new Uint8Array(S * S * 4 * LAYERS)
  const normal = new Uint8Array(S * S * 4 * LAYERS)
  GENERATORS.forEach(([f, strength], i) => {
    const l = layer(strength, f)
    albedo.set(l.rgba, i * S * S * 4)
    normal.set(normals(l), i * S * S * 4)
  })
  const make = (data: Uint8Array, srgb: boolean) => {
    const t = new T.DataArrayTexture(data, S, S, LAYERS)
    t.format = T.RGBAFormat
    t.type = T.UnsignedByteType
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.generateMipmaps = true
    t.anisotropy = 8
    t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace
    t.needsUpdate = true
    return t
  }
  cached = { albedo: make(albedo, false), normal: make(normal, false) }
  return cached
}
