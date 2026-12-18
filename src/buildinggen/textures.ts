// Shared tileable textures for the building generator, generated procedurally at load time.
// Neutral greyscale albedo (tinted per part / per building in the shader) plus derived normal maps.
// All layers are 256x256 and packed into two DataArrayTextures so the shader needs only two samplers.
// No photo projection, no external files.
import * as T from 'three'

export const TEX_SIZE = 256

/** Layer order shared with the shader's partLayer() function. */
export const LAYER = {
  plaster: 0,
  concrete: 1,
  brick: 2,
  tile: 3,
  metal: 4,
  shutter: 5,
  tin: 6,
  grille: 7,
  sign: 8,
  wood: 9,
  plastic: 10,
  paint: 11,
  asphalt: 12,
  roof: 13,
  panel: 14,
  wear: 15,
  corrugated: 16,
} as const

export const LAYER_COUNT = 17

export interface BuildingTextures {
  /** RGBA array texture, sRGB; alpha carries the grille cutout */
  albedo: T.DataArrayTexture
  /** RGBA array texture, tangent-space normals */
  normal: T.DataArrayTexture
}

// ---------------------------------------------------------------- tileable noise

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

function lattice(period: number, seed: number): Float32Array {
  const l = new Float32Array(period * period)
  const r = rand(seed)
  for (let i = 0; i < l.length; i++) l[i] = r()
  return l
}

const smooth = (t: number) => t * t * (3 - 2 * t)

function sampleL(l: Float32Array, p: number, x: number, y: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y)
  const fx = smooth(x - xi),
    fy = smooth(y - yi)
  const x0 = ((xi % p) + p) % p,
    x1 = (x0 + 1) % p
  const y0 = ((yi % p) + p) % p,
    y1 = (y0 + 1) % p
  const a = l[y0 * p + x0],
    b = l[y0 * p + x1],
    c = l[y1 * p + x0],
    d = l[y1 * p + x1]
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy
}

const latCache = new Map<string, Float32Array>()
function latticeCache(period: number, seed: number): Float32Array {
  const k = period + ':' + seed
  let l = latCache.get(k)
  if (!l) {
    l = lattice(period, seed)
    latCache.set(k, l)
  }
  return l
}

/** tileable fbm in [0,1)² — `p` cells across the tile for the first octave */
function fbm(x: number, y: number, p: number, octaves: number, seed: number): number {
  let sum = 0,
    amp = 0.5,
    total = 0,
    per = p
  for (let o = 0; o < octaves; o++) {
    const l = latticeCache(per, seed + o * 977)
    sum += sampleL(l, per, x * per, y * per) * amp
    total += amp
    amp *= 0.5
    per *= 2
  }
  return sum / total
}

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x * 374761393 + y * 668265263 + seed * 144665, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

// ---------------------------------------------------------------- layer generation

interface LayerData {
  rgb: Uint8Array
  height: Float32Array
}

/** shade(x,y) returns [height 0..1, r, g, b, a?] with x,y in [0,1) */
function genLayer(normalStrength: number, shade: (x: number, y: number) => [number, number, number, number, number?]): LayerData {
  const S = TEX_SIZE
  const heights = new Float32Array(S * S)
  const rgb = new Uint8Array(S * S * 4)
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const [h, r, g, b, a] = shade(i / S, j / S)
      const o = (j * S + i) * 4
      heights[j * S + i] = h
      rgb[o] = Math.max(0, Math.min(255, r * 255))
      rgb[o + 1] = Math.max(0, Math.min(255, g * 255))
      rgb[o + 2] = Math.max(0, Math.min(255, b * 255))
      rgb[o + 3] = Math.max(0, Math.min(255, (a ?? 1) * 255))
    }
  }
  return { rgb, height: heights }
}

function normalFromHeight(height: Float32Array, strength: number): Uint8Array {
  const S = TEX_SIZE,
    n = S * S
  const out = new Uint8Array(n * 4)
  const s = strength * S * 0.004
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const l = height[j * S + ((i - 1 + S) % S)]
      const r = height[j * S + ((i + 1) % S)]
      const d = height[((j - 1 + S) % S) * S + i]
      const u = height[((j + 1) % S) * S + i]
      const nx = (l - r) * s,
        ny = (d - u) * s
      const len = Math.hypot(nx, ny, 1) || 1
      const o = (j * S + i) * 4
      out[o] = (nx / len) * 127.5 + 127.5
      out[o + 1] = (ny / len) * 127.5 + 127.5
      out[o + 2] = (1 / len) * 127.5 + 127.5
      out[o + 3] = 255
    }
  }
  return out
}

const SHADERS: Record<keyof typeof LAYER, { ns: number; shade: (x: number, y: number) => [number, number, number, number, number?] }> = {
  plaster: {
    ns: 1.6,
    shade: (x, y) => {
      const broad = fbm(x, y, 2, 4, 11)
      const fine = fbm(x, y, 48, 2, 23)
      const grit = hash2((x * 256) | 0, (y * 256) | 0, 7)
      const pit = grit > 0.988 ? 0.62 : 1
      const v = 0.78 + (broad - 0.5) * 0.16 + (fine - 0.5) * 0.1
      const h = 0.5 + (broad - 0.5) * 0.6 + (fine - 0.5) * 0.35 - (pit < 1 ? 0.25 : 0)
      return [h, v * pit, v * pit, v * pit]
    },
  },
  concrete: {
    ns: 2.4,
    shade: (x, y) => {
      const broad = fbm(x, y, 3, 5, 41)
      const agg = fbm(x, y, 40, 2, 43)
      const pore = hash2((x * 256) | 0, (y * 256) | 0, 51) > 0.975 ? 0.55 : 1
      const v = (0.62 + (broad - 0.5) * 0.3 + (agg - 0.5) * 0.22) * pore
      const h = 0.5 + (agg - 0.5) * 0.9 + (broad - 0.5) * 0.3 - (pore < 1 ? 0.3 : 0)
      return [h, v, v, v * 0.99]
    },
  },
  brick: {
    ns: 3.2,
    shade: (x, y) => {
      const courses = 15,
        per = 4
      const cy = y * courses
      const row = Math.floor(cy)
      const fy = cy - row
      const off = row % 2 === 0 ? 0 : 0.5
      const bx = (x * per + off) % 1
      const col = Math.floor(x * per + off)
      const mortarY = fy < 0.1 || fy > 0.92
      const mortarX = bx < 0.028 || bx > 0.972
      const mortar = mortarY || mortarX
      const rnd = hash2(col, row, 3)
      const grime = fbm(x, y, 6, 3, 71)
      const base = 0.52 + rnd * 0.24 + (grime - 0.5) * 0.18
      const h = mortar ? 0.18 + fbm(x, y, 64, 2, 73) * 0.12 : 0.72 + rnd * 0.16
      const v = mortar ? 0.72 + grime * 0.1 : base
      return [h, v, v * 0.97, v * 0.93]
    },
  },
  tile: {
    ns: 2.0,
    shade: (x, y) => {
      const n = 16
      const gx = x * n,
        gy = y * n
      const fx = gx - Math.floor(gx),
        fy = gy - Math.floor(gy)
      const grout = fx < 0.035 || fx > 0.965 || fy < 0.035 || fy > 0.965
      const rnd = hash2(Math.floor(gx), Math.floor(gy), 91)
      const h = grout ? 0.15 : 0.8 + (rnd - 0.5) * 0.06
      const v = grout ? 0.68 : 0.8 + rnd * 0.12
      return [h, v, v, v]
    },
  },
  metal: {
    ns: 0.8,
    shade: (x, y) => {
      const brush = fbm(x * 0.06, y, 6, 3, 101)
      const seam = Math.abs((x * 4) % 1 - 0.5) > 0.48 ? 0.86 : 1
      const dirt = fbm(x, y, 3, 3, 103)
      const v = (0.72 + (brush - 0.5) * 0.12) * seam * (0.94 + dirt * 0.1)
      return [0.5 + (brush - 0.5) * 0.2, v, v, v]
    },
  },
  shutter: {
    ns: 3.0,
    shade: (x, y) => {
      const slats = 8
      const sy = y * slats
      const fy = sy - Math.floor(sy)
      const prof = Math.sin(fy * Math.PI)
      const h = 0.25 + prof * 0.75
      const shade = 0.55 + prof * 0.35
      const scuff = fbm(x, y, 5, 3, 111)
      const v = shade * (0.9 + scuff * 0.2)
      return [h, v, v, v]
    },
  },
  tin: {
    ns: 3.4,
    shade: (x, y) => {
      const ribs = 11
      const rib = Math.sin(x * Math.PI * 2 * ribs)
      const h = 0.5 + rib * 0.5
      const shade = 0.6 + rib * 0.18
      const rust = Math.pow(fbm(x, y, 4, 4, 121), 2.2)
      const rustMask = rust > 0.32 ? Math.min(1, (rust - 0.32) * 6) : 0
      const v = shade * (1 - rustMask * 0.35)
      return [h - rustMask * 0.15, v, v * (1 - rustMask * 0.25), v * (1 - rustMask * 0.45)]
    },
  },
  // roofing sheet: round ribs, one every 15 cm, running along v
  corrugated: {
    ns: 3,
    shade: (x, y) => {
      const rib = Math.sin(x * Math.PI * 2 * 8)
      const v = 0.82 + rib * 0.07 + (fbm(x, y, 24, 2, 131) - 0.5) * 0.12
      return [0.5 + rib * 0.5, v, v, v]
    },
  },
  grille: {
    ns: 1.4,
    shade: (x, y) => {
      const bars = 7
      const bx = x * bars
      const fx = bx - Math.floor(bx)
      const barW = 0.15
      const railTop = y % 0.25 < 0.021
      const railBot = y > 0.96
      const inBar = fx < barW
      const on = inBar || railTop || railBot
      const edge = inBar ? Math.min(fx / barW, (barW - fx) / barW) : 1
      const h = on ? 0.55 + Math.min(1, edge * 3) * 0.4 : 0
      return [h, 0.7, 0.72, 0.7, on ? 1 : 0]
    },
  },
  sign: {
    ns: 1.0,
    shade: (x, y) => {
      const frame = x < 0.02 || x > 0.98 || y < 0.04 || y > 0.96
      const panel = fbm(x, y, 3, 4, 131)
      const streak = fbm(x * 4, y * 0.5, 4, 3, 137)
      const v = frame ? 0.66 : 0.86 + (panel - 0.5) * 0.1 - Math.max(0, streak - 0.55) * 0.5
      return [frame ? 0.35 : 0.5 + (panel - 0.5) * 0.2, v, v, v * 0.99]
    },
  },
  wood: {
    ns: 1.6,
    shade: (x, y) => {
      const grain = fbm(x * 0.15, y * 6, 5, 4, 141)
      const seam = y > 0.47 && y < 0.53 ? 0.4 : 1
      const v = (0.55 + (grain - 0.5) * 0.35) * seam
      return [0.5 + (grain - 0.5) * 0.5, v, v * 0.92, v * 0.78]
    },
  },
  plastic: {
    ns: 0.5,
    shade: (x, y) => {
      const n = fbm(x, y, 4, 3, 151)
      const v = 0.86 + (n - 0.5) * 0.06
      return [0.5 + (n - 0.5) * 0.1, v, v, v]
    },
  },
  paint: {
    ns: 0.9,
    shade: (x, y) => {
      const n = fbm(x, y, 3, 4, 161)
      const fine = fbm(x, y, 40, 2, 163)
      const v = 0.84 + (n - 0.5) * 0.1 + (fine - 0.5) * 0.04
      return [0.5 + (n - 0.5) * 0.25, v, v, v]
    },
  },
  roof: { ns: 0.4, shade: () => [0.5, 0.86, 0.86, 0.86] },
  panel: { ns: 0.15, shade: () => [0.5, 0.91, 0.91, 0.91] },
  wear: { ns: 0, shade: (x, y) => [0.5, fbm(x * 8, y, 6, 2, 185) ** 3, fbm(x, y, 5, 4, 192) ** 3, fbm(x, y, 16, 2, 193) ** 3] },
  asphalt: {
    ns: 2.2,
    shade: (x, y) => {
      const agg = fbm(x, y, 60, 2, 171)
      const patch = fbm(x, y, 4, 4, 173)
      const crack = Math.abs(fbm(x, y, 8, 3, 179) - 0.5) < 0.009 ? 0.88 : 1
      const v = (0.34 + (agg - 0.5) * 0.14 + (patch - 0.5) * 0.06) * crack
      return [0.5 + (agg - 0.5) * 0.8, v, v, v * 1.02]
    },
  },
}

let cached: BuildingTextures | null = null

/** Build (once) the shared texture arrays. */
export function createBuildingTextures(): BuildingTextures {
  if (cached) return cached
  const S = TEX_SIZE
  const n = S * S
  const albedoData = new Uint8Array(n * 4 * LAYER_COUNT)
  const normalData = new Uint8Array(n * 4 * LAYER_COUNT)
  for (const name of Object.keys(LAYER) as (keyof typeof LAYER)[]) {
    const layer = LAYER[name]
    const def = SHADERS[name]
    const d = genLayer(def.ns, def.shade)
    albedoData.set(d.rgb, layer * n * 4)
    normalData.set(normalFromHeight(d.height, def.ns), layer * n * 4)
  }
  const albedo = new T.DataArrayTexture(albedoData, S, S, LAYER_COUNT)
  albedo.wrapS = albedo.wrapT = T.RepeatWrapping
  albedo.minFilter = T.LinearMipmapLinearFilter
  albedo.magFilter = T.LinearFilter
  albedo.generateMipmaps = true
  albedo.colorSpace = T.NoColorSpace // shader decodes manually with pow(2.2)
  albedo.needsUpdate = true

  const normal = new T.DataArrayTexture(normalData, S, S, LAYER_COUNT)
  normal.wrapS = normal.wrapT = T.RepeatWrapping
  normal.minFilter = T.LinearMipmapLinearFilter
  normal.magFilter = T.LinearFilter
  normal.generateMipmaps = true
  normal.needsUpdate = true

  cached = { albedo, normal }
  return cached
}

export function setTextureAnisotropy(tex: BuildingTextures, aniso: number) {
  tex.albedo.anisotropy = aniso
  tex.normal.anisotropy = aniso
}

/** Load optional neutral surface studies and linear masks into the shared arrays before first render.
 * The offline viewer passes data URIs. Other clients can serve the same PNGs from /buildings/.
 */
export async function loadBuildingMaps(textures: BuildingTextures, url = (name: string) => '/buildings/' + name + '.png') {
  const S = TEX_SIZE
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = S
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const sample = async (name: string) => {
    const img = new Image()
    img.src = url(name)
    await img.decode()
    ctx.drawImage(img, 0, 0, S, S)
    return ctx.getImageData(0, 0, S, S).data
  }
  const albedo = textures.albedo.image.data as Uint8Array
  const normals = textures.normal.image.data as Uint8Array
  const maps: [number, string, number, number][] = [
    [LAYER.plaster, 'plaster', 0.91, 0.5],
    [LAYER.paint, 'painted-concrete', 0.94, 0.35],
    [LAYER.concrete, 'raw-concrete', 0.84, 1.4],
    [LAYER.brick, 'brick', 0.89, 2.1],
    [LAYER.tile, 'tile', 0.93, 0.95],
    [LAYER.roof, 'roof', 0.82, 1.2],
    [LAYER.panel, 'acp', 0.95, 0.45],
    [LAYER.tin, 'tin', 0.84, 1.6],
  ]
  await Promise.all(maps.map(async ([layer, name, value, strength]) => {
    const pixels = await sample(name)
    const height = new Float32Array(S * S)
    const start = layer * S * S * 4
    let mean = 0
    for (let i = 0; i < height.length; i++) mean += pixels[i * 4]
    mean /= height.length
    for (let i = 0; i < height.length; i++) {
      const grey = pixels[i * 4]
      const v = T.MathUtils.clamp(value * 255 + (grey - mean) * 1.25, 0, 255)
      const p = start + i * 4
      albedo[p] = albedo[p + 1] = albedo[p + 2] = v
      height[i] = (layer === LAYER.brick ? 255 - grey : grey) / 255
    }
    normals.set(normalFromHeight(height, strength), start)
  }))
  await Promise.all(['rain', 'stains', 'dirt'].map(async (name, channel) => {
    const pixels = await sample(name)
    const start = LAYER.wear * S * S * 4 + channel
    for (let i = 0; i < pixels.length; i += 4) albedo[start + i] = pixels[i]
  }))
  textures.albedo.needsUpdate = textures.normal.needsUpdate = true
}
