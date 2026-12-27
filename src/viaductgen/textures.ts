// Texture layers of the viaduct kit: tiling albedo and normal maps made from Gemini images by
// tools/viaduct-textures/process.mjs (Docs/Features/viaduct/textures/), served from
// public/materials/viaduct/<layer>-{color,normal}.webp. They are packed into two DataArrayTextures
// (one layer each) so the line's one surface material samples all of them with two samplers.
//
//   const tex = await loadViaductTextures()                 // the game: from public/
//   const tex = createViaductTextures({ girder: { albedo: img, normal: img2 }, ... })  // any images
//   const tex = placeholderViaductTextures()                // made in code, until the files exist
//
// A layer with no image gets a placeholder made in code (plain grain in the layer's colour), and
// is listed in `missing`.
import * as T from 'three'

/** Layers in array order, with the real size one tile covers (metres). */
export const VIADUCT_LAYERS = [
  /** precast segmental girder concrete: warm grey-beige, steel formwork */
  { name: 'girder', metres: 3 },
  /** cast-in-place pier and frame concrete: greyer, weathered */
  { name: 'pier', metres: 3 },
  /** precast parapet: smooth, pale */
  { name: 'parapet', metres: 2 },
  /** deck top, track plinths and troughs: grimy, rust and oil stained */
  { name: 'deck', metres: 2.5 },
  /** hot-dip galvanised steel (OHE masts) */
  { name: 'galv', metres: 1 },
  /** rusty rail steel */
  { name: 'rail', metres: 0.5 },
  /** crushed stone under a track on the ground: painted in code, there is no file */
  { name: 'ballast', metres: 1.6 },
  /** greyscale weathering mask: vertical rain streaks and grime on white (overlay only) */
  { name: 'streaks', metres: 6 },
] as const

export type ViaductLayer = (typeof VIADUCT_LAYERS)[number]['name']
export const VLAYER = Object.fromEntries(VIADUCT_LAYERS.map((l, i) => [l.name, i])) as Record<ViaductLayer, number>

type ImageLike = HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas
export type ViaductImages = Partial<Record<ViaductLayer, { albedo?: ImageLike; normal?: ImageLike }>>

export interface ViaductTextures {
  albedo: T.DataArrayTexture
  normal: T.DataArrayTexture
  size: number
  /** layers drawn from a placeholder made in code */
  missing: ViaductLayer[]
  dispose(): void
}

function pixels(img: ImageLike, S: number): Uint8ClampedArray {
  const c: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(S, S) : Object.assign(document.createElement('canvas'), { width: S, height: S })
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
  g.imageSmoothingQuality = 'high'
  g.drawImage(img as CanvasImageSource, 0, 0, S, S)
  return g.getImageData(0, 0, S, S).data
}

/** Copies an image into a layer, bottom row first (v = 0 at the image's bottom, as with flipY). */
function put(dst: Uint8Array, layer: number, S: number, src: ArrayLike<number>) {
  const row = S * 4
  for (let y = 0; y < S; y++) dst.set((src as Uint8ClampedArray).subarray((S - 1 - y) * row, (S - y) * row), layer * S * S * 4 + y * row)
}

// ---------------------------------------------------------------- placeholders made in code

function hash(x: number, y: number, k: number) {
  const h = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453
  return h - Math.floor(h)
}
/** Value noise that repeats every `p` cells (so the layer tiles). */
function vnoise(x: number, y: number, p: number, k: number) {
  const xi = Math.floor(x),
    yi = Math.floor(y)
  const fx = x - xi,
    fy = y - yi
  const sx = fx * fx * (3 - 2 * fx),
    sy = fy * fy * (3 - 2 * fy)
  const w = (i: number) => ((i % p) + p) % p
  const a = hash(w(xi), w(yi), k),
    b = hash(w(xi + 1), w(yi), k),
    c = hash(w(xi), w(yi + 1), k),
    d = hash(w(xi + 1), w(yi + 1), k)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
}
function fbm(x: number, y: number, p: number, k: number, oct = 4) {
  let s = 0,
    amp = 0.5,
    f = 1,
    n = 0
  for (let o = 0; o < oct; o++) {
    s += amp * vnoise(x * f, y * f, p * f, k + o * 13)
    n += amp
    amp *= 0.5
    f *= 2
  }
  return s / n
}

const PLACEHOLDER: Record<ViaductLayer, { rgb: [number, number, number]; grain: number; mottle: number; rust?: number }> = {
  girder: { rgb: [182, 175, 162], grain: 0.05, mottle: 0.06 },
  pier: { rgb: [172, 167, 157], grain: 0.06, mottle: 0.09 },
  parapet: { rgb: [186, 181, 171], grain: 0.04, mottle: 0.05 },
  deck: { rgb: [140, 136, 128], grain: 0.08, mottle: 0.14, rust: 0.25 },
  galv: { rgb: [176, 181, 183], grain: 0.04, mottle: 0.08 },
  rail: { rgb: [112, 78, 58], grain: 0.12, mottle: 0.12 },
  ballast: { rgb: [128, 116, 104], grain: 0.1, mottle: 0.08 },
  streaks: { rgb: [255, 255, 255], grain: 0, mottle: 0 },
}

/** One placeholder layer: albedo RGBA and height (0..1). */
function placeholderLayer(name: ViaductLayer, S: number) {
  const P = PLACEHOLDER[name]
  const rgba = new Uint8ClampedArray(S * S * 4)
  const height = new Float32Array(S * S)
  const k = VLAYER[name] * 7
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S,
        v = y / S
      let r = P.rgb[0],
        g = P.rgb[1],
        b = P.rgb[2],
        h: number
      if (name === 'streaks') {
        // vertical runs: noise stretched 40:1, gated by a slower noise so they start and stop
        const run = fbm(u * 48, v * 3, 48, k, 3)
        const gate = fbm(u * 6, v * 2, 6, k + 5, 2)
        const d = Math.max(0, run - 0.52) * 2.2 * Math.max(0, gate - 0.35) * 2.4
        const patch = Math.max(0, fbm(u * 4, v * 4, 4, k + 9, 3) - 0.55) * 1.2
        const l = 255 * (1 - Math.min(0.75, d + patch))
        r = g = b = l
        h = 0.5
      } else if (name === 'ballast') {
        // stones: the nearest of a jittered point per cell (32 to a tile), dark in the gaps between
        const px = u * 32,
          py = v * 32
        let d1 = 9,
          d2 = 9,
          stone = 0
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const cx = Math.floor(px) + i,
              cy = Math.floor(py) + j
            const wx = (cx + 32) % 32,
              wy = (cy + 32) % 32
            const d = Math.hypot(cx + 0.1 + 0.8 * hash(wx, wy, k) - px, cy + 0.1 + 0.8 * hash(wx, wy, k + 1) - py)
            if (d < d1) ((d2 = d1), (d1 = d), (stone = hash(wx, wy, k + 2)))
            else if (d < d2) d2 = d
          }
        const gap = Math.min(1, (d2 - d1) * 2.4)
        const f = (0.55 + 0.45 * gap) * (0.72 + 0.56 * stone) * (1 + P.grain * (hash(x, y, k) - 0.5) * 2)
        r *= f
        g *= f
        b *= f
        h = 0.25 + 0.5 * gap + 0.35 * (stone - 0.5) - 0.2 * d1
      } else {
        const grain = hash(x, y, k) - 0.5
        const mottle = fbm(u * 6, v * 6, 6, k, 4) - 0.5
        const f = 1 + P.grain * grain * 2 + P.mottle * mottle * 2
        r *= f
        g *= f
        b *= f
        if (P.rust) {
          const rs = Math.max(0, fbm(u * 5, v * 5, 5, k + 3, 4) - 0.55) * P.rust * 4
          r = r * (1 - rs) + 120 * rs
          g = g * (1 - rs) + 82 * rs
          b = b * (1 - rs) + 56 * rs
        }
        h = 0.5 + grain * 0.6 + mottle * 0.4
      }
      const i = (y * S + x) * 4
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
      rgba[i + 3] = 255
      height[y * S + x] = h
    }
  // normals from the height (OpenGL convention, rows read downwards as in an image)
  const nrm = new Uint8ClampedArray(S * S * 4)
  const relief = name === 'rail' || name === 'ballast' ? 2.5 : 1.2
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const at = (xx: number, yy: number) => height[(((yy + S) % S) * S + ((xx + S) % S))]
      const gx = -(at(x + 1, y) - at(x - 1, y)) * relief,
        gy = (at(x, y + 1) - at(x, y - 1)) * relief
      const l = Math.hypot(gx, gy, 1)
      const i = (y * S + x) * 4
      nrm[i] = (gx / l) * 127.5 + 127.5
      nrm[i + 1] = (gy / l) * 127.5 + 127.5
      nrm[i + 2] = (1 / l) * 127.5 + 127.5
      nrm[i + 3] = 255
    }
  return { rgba, nrm }
}

function arrays(albedo: Uint8Array, normal: Uint8Array, S: number) {
  const n = VIADUCT_LAYERS.length
  const make = (data: Uint8Array) => {
    const t = new T.DataArrayTexture(data, S, S, n)
    t.format = T.RGBAFormat
    t.type = T.UnsignedByteType
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.generateMipmaps = true
    t.anisotropy = 8
    // decoded in the shader (as the station kit does), so the mip chain is built on the raw values
    t.colorSpace = T.NoColorSpace
    t.needsUpdate = true
    return t
  }
  return { albedo: make(albedo), normal: make(normal) }
}

/** Packs images (any size; resampled to `size`) into the kit's texture arrays. */
export function createViaductTextures(images: ViaductImages, size = 1024): ViaductTextures {
  const S = size
  const n = VIADUCT_LAYERS.length
  const albedo = new Uint8Array(S * S * 4 * n)
  const normal = new Uint8Array(S * S * 4 * n)
  const missing: ViaductLayer[] = []
  VIADUCT_LAYERS.forEach(({ name }, i) => {
    const im = images[name]
    let ph: ReturnType<typeof placeholderLayer> | null = null
    const fallback = () => (ph ??= placeholderLayer(name, S))
    if (im?.albedo) put(albedo, i, S, pixels(im.albedo, S))
    else {
      if (name !== 'ballast') missing.push(name)
      put(albedo, i, S, fallback().rgba)
    }
    if (im?.normal) put(normal, i, S, pixels(im.normal, S))
    else if (name === 'streaks' || !im?.albedo) put(normal, i, S, fallback().nrm)
    else {
      // no normal map: flat
      for (let p = 0; p < S * S; p++) normal.set([128, 128, 255, 255], (i * S * S + p) * 4)
    }
  })
  const t = arrays(albedo, normal, S)
  return { ...t, size: S, missing, dispose: () => (t.albedo.dispose(), t.normal.dispose()) }
}

/** Every layer made in code (small; for previews before the generated textures exist). */
export function placeholderViaductTextures(size = 256): ViaductTextures {
  return createViaductTextures({}, size)
}

async function image(url: string | null): Promise<ImageBitmap | null> {
  if (!url) return null
  try {
    const r = await fetch(url)
    if (!r.ok) return null
    return await createImageBitmap(await r.blob())
  } catch {
    return null
  }
}

/**
 * Loads the layers from files: by default public/materials/viaduct/<layer>-color.webp and
 * <layer>-normal.webp, relative to the page (`url` to put them elsewhere, data URLs included).
 * Missing files (or a null url) fall back to placeholders (see `missing`).
 */
export async function loadViaductTextures(url: (layer: ViaductLayer, map: 'color' | 'normal') => string | null = (l, m) => `materials/viaduct/${l}-${m}.webp`, size = 1024): Promise<ViaductTextures> {
  const images: ViaductImages = {}
  await Promise.all(
    VIADUCT_LAYERS.map(async ({ name }) => {
      const file = name !== 'ballast'
      const [albedo, normal] = await Promise.all([file ? image(url(name, 'color')) : null, file && name !== 'streaks' ? image(url(name, 'normal')) : null])
      images[name] = { albedo: albedo ?? undefined, normal: normal ?? undefined }
    }),
  )
  return createViaductTextures(images, size)
}
