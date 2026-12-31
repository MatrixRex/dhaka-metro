// The one material of every road mesh (src/roads/mesh.ts). The layers live in two texture
// arrays (colour; normal with height in alpha); roughness, weathering and markings are worked
// out in the shader. Decals (./decals.ts) are looked up there too: a grid over the ground,
// wrapping every DECAL_CELLS cells, lists the decals that reach into each cell.
import * as T from 'three'
import { keeperNow } from '../keep.ts'
import { withLodDither } from '../lod/dither.ts'
import { patch } from '../nightlight'
import { DECAL_NAMES, PROC_DECAL, decalOrder, type Decal } from './decals'
import { LAYERS, LAYER_METRES, Layer } from './types'

/** Metres of a cell of the decal grid, cells across it, and decals a cell can hold. */
const DECAL_CELL = 2,
  DECAL_CELLS = 384,
  DECAL_SLOTS = 8
/** Records of two texels, 512 to a row. */
const DECAL_ROW = 1024,
  DECAL_MAX = 32768
/** Texels per side of a decal: about as fine as the asphalt. */
const DECAL_SIZE = 256

export type RoadMaterialOptions = {
  /** Where <layer>-{color,normal,height}.webp are. */
  url?: (file: string) => string
  /** Texels per side of a layer: the camera is mostly well above the road. */
  size?: number
}

export function createRoadMaterial(options: RoadMaterialOptions = {}) {
  const { url = (file: string) => './materials/road/' + file, size = 512 } = options
  const count = LAYERS.length
  const colour = new Uint8Array(size * size * 4 * count),
    relief = new Uint8Array(size * size * 4 * count)
  const heightMean = new Array<number>(count).fill(0.5),
    lumaMean = new Array<number>(count).fill(0.2)

  const array = (data: Uint8Array, space: T.ColorSpace) => {
    const t = new T.DataArrayTexture(data, size, size, count)
    t.colorSpace = space
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.magFilter = T.LinearFilter
    t.minFilter = T.LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  }

  /** Means of a layer, for the cavity and for tinting the kerb paint. */
  function measure(layer: number) {
    const at = layer * size * size * 4
    let h = 0,
      l = 0
    for (let i = at; i < at + size * size * 4; i += 4) {
      h += relief[i + 3]
      l +=
        0.2126 * linear(colour[i]) + 0.7152 * linear(colour[i + 1]) + 0.0722 * linear(colour[i + 2])
    }
    heightMean[layer] = h / (size * size * 255)
    lumaMean[layer] = l / (size * size)
  }
  for (let layer = 0; layer < count; layer++) {
    placeholder(layer, size, colour, relief)
    measure(layer)
  }

  const colours = array(colour, T.SRGBColorSpace),
    reliefs = array(relief, T.NoColorSpace),
    noise = noiseTexture()

  const decalColour = new Uint8Array(DECAL_SIZE * DECAL_SIZE * 4 * DECAL_NAMES.length),
    decalRelief = new Uint8Array(DECAL_SIZE * DECAL_SIZE * 4 * DECAL_NAMES.length)
  for (let i = 0; i < decalRelief.length; i += 4) decalRelief.set([128, 128, 255, 255], i)
  const decalArray = (data: Uint8Array, space: T.ColorSpace) => {
    const t = new T.DataArrayTexture(data, DECAL_SIZE, DECAL_SIZE, DECAL_NAMES.length)
    t.colorSpace = space
    t.magFilter = T.LinearFilter
    t.minFilter = T.LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  }
  const decalColours = decalArray(decalColour, T.SRGBColorSpace),
    decalReliefs = decalArray(decalRelief, T.NoColorSpace)
  const grid = new Uint16Array(DECAL_CELLS * DECAL_CELLS * DECAL_SLOTS),
    records = new Float32Array((DECAL_MAX / (DECAL_ROW / 2)) * DECAL_ROW * 4)
  const gridTexture = new T.DataTexture(grid, (DECAL_CELLS * DECAL_SLOTS) / 4, DECAL_CELLS, T.RGBAIntegerFormat, T.UnsignedShortType)
  gridTexture.internalFormat = 'RGBA16UI'
  const recordTexture = new T.DataTexture(records, DECAL_ROW, DECAL_MAX / (DECAL_ROW / 2), T.RGBAFormat, T.FloatType)
  for (const t of [gridTexture, recordTexture]) {
    t.magFilter = t.minFilter = T.NearestFilter
    t.generateMipmaps = false
    t.needsUpdate = true
  }

  /** Puts these decals on the roads, in place of any before. Returns how many did not fit. */
  function setDecals(decals: Decal[]) {
    grid.fill(0)
    let dropped = Math.max(0, decals.length - DECAL_MAX + 1)
    const used = new Uint8Array(DECAL_CELLS * DECAL_CELLS)
    const sorted = [...decals].sort((a, b) => decalOrder(a.type) - decalOrder(b.type)).slice(0, DECAL_MAX - 1)
    sorted.forEach((d, i) => {
      // Index 0 stands for none.
      const id = i + 1
      records.set([d.x, d.z, d.cos, d.sin, d.halfU, d.halfV, d.type + (d.drift ? 16 : 0), d.surface], id * 8)
      const ex = Math.abs(d.cos) * d.halfU + Math.abs(d.sin) * d.halfV,
        ez = Math.abs(d.sin) * d.halfU + Math.abs(d.cos) * d.halfV
      let lost = false
      for (let x = Math.floor((d.x - ex) / DECAL_CELL); x <= Math.floor((d.x + ex) / DECAL_CELL); x++)
        for (let z = Math.floor((d.z - ez) / DECAL_CELL); z <= Math.floor((d.z + ez) / DECAL_CELL); z++) {
          const cx = ((x % DECAL_CELLS) + DECAL_CELLS) % DECAL_CELLS,
            cz = ((z % DECAL_CELLS) + DECAL_CELLS) % DECAL_CELLS,
            cell = cz * DECAL_CELLS + cx
          if (used[cell] === DECAL_SLOTS) lost = true
          else grid[cell * DECAL_SLOTS + used[cell]++] = id
        }
      if (lost) dropped++
    })
    gridTexture.needsUpdate = recordTexture.needsUpdate = true
    return dropped
  }
  const uniforms = {
    uRoadColour: { value: colours },
    uRoadRelief: { value: reliefs },
    uRoadNoise: { value: noise },
    uDecalColour: { value: decalColours },
    uDecalRelief: { value: decalReliefs },
    uDecalGrid: { value: gridTexture },
    uDecalRecords: { value: recordTexture },
    uRoadMetres: { value: [...LAYER_METRES] },
    uHeightMean: { value: heightMean },
    uLumaMean: { value: lumaMean },
    /** Where render space sits in the surveyed world, so that weathering stays put. */
    uRoadOrigin: { value: new T.Vector2() },
  }

  const material = new T.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  material.name = 'road'
  material.customProgramCacheKey = () => 'road'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 road;
        uniform vec2 uRoadOrigin;
        varying vec4 vRoad;
        varying vec2 vRoadUv;
        varying vec3 vRoadWorld;
        varying float vRoadUp;
        varying vec2 vRoadSide;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vRoad = road;
        vRoadUv = uv;
        vRoadUp = normal.y;
        vRoadSide = normal.xz;
        vRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRoadWorld.xz += uRoadOrigin;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <map_fragment>', SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roadRough;')
      .replace('#include <normal_fragment_maps>', NORMAL)
  }
  // Street lamps and the sky's share of the fill, as for every other surface.
  patch(material, {})
  // Cross-fades between LOD levels with the shared dither (LodController, fade: true).
  withLodDither(material)

  const loader = new T.ImageLoader()
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
  /** Resamples an image to the layer size and returns its pixels. */
  function pixels(image: HTMLImageElement) {
    canvas!.width = canvas!.height = size
    const g = canvas!.getContext('2d', { willReadFrequently: true })!
    g.drawImage(image, 0, 0, size, size)
    return g.getImageData(0, 0, size, size).data
  }
  const get = (file: string) => loader.loadAsync(url(file)).catch(() => null)

  /** Replaces placeholders by the files there are. Resolves to the files that were found. */
  const ready = (async () => {
    const found: string[] = []
    if (!canvas) return found
    // What comes of the files, from an earlier page load in the Studio.
    const own = { colour, relief, decalColour, decalRelief, heightMean, lumaMean }
    const slot = 'road textures',
      sign = `${size} ${url('')}`
    const had = await keeperNow()?.get(slot)
    if (had?.sign === sign) {
      const { found: all, ...maps } = had.data as typeof own & { found: string[] }
      for (const name of ['colour', 'relief', 'decalColour', 'decalRelief'] as const) own[name].set(maps[name])
      for (const name of ['heightMean', 'lumaMean'] as const) own[name].splice(0, Infinity, ...maps[name])
      for (const t of [colours, reliefs, decalColours, decalReliefs]) t.needsUpdate = true
      return all
    }
    for (let layer = 0; layer < count; layer++) {
      const name = LAYERS[layer]
      const [c, n, h] = await Promise.all(['color', 'normal', 'height'].map((k) => get(`${name}-${k}.webp`)))
      const at = layer * size * size * 4
      if (c) {
        colour.set(pixels(c), at)
        found.push(name + '-color')
        // A real colour map with a placeholder relief would not line up: flatten it.
        for (let i = at; i < at + size * size * 4; i += 4) {
          relief[i] = relief[i + 1] = 128
          relief[i + 2] = 255
          relief[i + 3] = 128
        }
      }
      if (n) {
        const data = pixels(n)
        for (let i = 0; i < data.length; i += 4) relief.set(data.subarray(i, i + 3), at + i)
        found.push(name + '-normal')
      }
      if (h) {
        const data = pixels(h)
        for (let i = 0; i < data.length; i += 4) relief[at + i + 3] = data[i]
        found.push(name + '-height')
      }
      measure(layer)
    }
    if (found.length) colours.needsUpdate = reliefs.needsUpdate = true
    const [atlas, bumps] = await Promise.all([get('decals-color.webp'), get('decals-normal.webp')])
    if (atlas) {
      cells(atlas, decalColour, true)
      decalColours.needsUpdate = true
      found.push('decals-color')
    }
    if (bumps) {
      cells(bumps, decalRelief, false)
      decalReliefs.needsUpdate = true
      found.push('decals-normal')
    }
    // Only when every file was there.
    if (found.length === count * 3 + 2) keeperNow()?.put(slot, sign, { ...own, found })
    return found
  })()

  /** Cuts the atlas (4 cells a row, 8 px of margin in 512) into the layers of a decal array. */
  function cells(image: HTMLImageElement, into: Uint8Array, isColour: boolean) {
    canvas!.width = canvas!.height = DECAL_SIZE
    const g = canvas!.getContext('2d', { willReadFrequently: true })!
    const cell = image.width / 4,
      margin = cell / 64
    DECAL_NAMES.forEach((name, i) => {
      g.clearRect(0, 0, DECAL_SIZE, DECAL_SIZE)
      g.drawImage(image, (i % 4) * cell + margin, Math.floor(i / 4) * cell + margin, cell - 2 * margin, cell - 2 * margin, 0, 0, DECAL_SIZE, DECAL_SIZE)
      const data = g.getImageData(0, 0, DECAL_SIZE, DECAL_SIZE).data
      if (isColour) {
        // What is left of the magenta the sources were cut from. Leaves and rubbish have pinks of
        // their own, so only their thin edges are cleaned.
        const coloured = name === 'leaves-a' || name === 'litter-b'
        for (let p = 0; p < data.length; p += 4) {
          const spill = Math.min(data[p], data[p + 2]) - data[p + 1]
          if (spill > 0 && (!coloured || data[p + 3] < 200)) {
            data[p] -= spill
            data[p + 2] -= spill
          }
        }
        bleed(data, DECAL_SIZE)
      }
      into.set(data, i * data.length)
    })
  }

  return {
    material,
    ready,
    /** The floating origin of the world (src/world.ts). */
    setDecals,
    setOrigin(origin: { x: number; z: number }) {
      uniforms.uRoadOrigin.value.set(origin.x, origin.z)
    },
    dispose() {
      material.dispose()
      colours.dispose()
      reliefs.dispose()
      noise.dispose()
      for (const t of [decalColours, decalReliefs, gridTexture, recordTexture]) t.dispose()
    },
  }
}

const linear = (v: number) => (v <= 10 ? v / 3294.6 : Math.pow((v / 255 + 0.055) / 1.055, 2.4))

/** Gives clear texels the colour of their neighbours, so that mipmaps get no dark fringes. */
function bleed(data: Uint8ClampedArray, size: number) {
  let level = { size, data: Float32Array.from(data, (v, i) => (i % 4 === 3 ? v / 255 : v)) }
  const levels = [level]
  while (level.size > 1) {
    const half = level.size / 2,
      next = new Float32Array(half * half * 4)
    for (let y = 0; y < half; y++)
      for (let x = 0; x < half; x++) {
        const at = (y * half + x) * 4
        let weight = 0
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const from = ((y * 2 + dy) * level.size + x * 2 + dx) * 4,
            a = level.data[from + 3]
          for (let c = 0; c < 3; c++) next[at + c] += level.data[from + c] * a
          weight += a
        }
        if (weight > 0) for (let c = 0; c < 3; c++) next[at + c] /= weight
        next[at + 3] = Math.min(1, weight)
      }
    level = { size: half, data: next }
    levels.push(level)
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const { size: n, data: d } = levels[l],
      up = levels[l + 1]
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const at = (y * n + x) * 4
        if (d[at + 3] > 0.02) continue
        const from = ((y >> 1) * up.size + (x >> 1)) * 4
        for (let c = 0; c < 3; c++) d[at + c] = up.data[from + c]
      }
  }
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = levels[0].data[i + c]
}

// ---------------------------------------------------------------------------- placeholders

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Value noise that repeats, `cells` lattice cells across a square of `size` texels. */
function tileNoise(size: number, cells: number, seed: number) {
  const r = random(seed)
  const lattice = Float32Array.from({ length: cells * cells }, r)
  const out = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells,
      y0 = Math.floor(fy),
      ty = (fy - y0) ** 2 * (3 - 2 * (fy - y0))
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells,
        x0 = Math.floor(fx),
        tx = (fx - x0) ** 2 * (3 - 2 * (fx - x0))
      const at = (i: number, j: number) => lattice[(j % cells) * cells + (i % cells)]
      out[y * size + x] =
        (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) +
        (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
    }
  }
  return out
}

/** R, G: two broad noises; B: a finer one; A: finest. Sampled at several scales. */
function noiseTexture() {
  const size = 256
  const fbm = (cells: number, seed: number) => {
    const a = tileNoise(size, cells, seed),
      b = tileNoise(size, cells * 2, seed + 1),
      c = tileNoise(size, cells * 4, seed + 2)
    return a.map((v, i) => v * 0.55 + b[i] * 0.3 + c[i] * 0.15)
  }
  const channels = [fbm(5, 11), fbm(7, 23), fbm(20, 37), fbm(48, 41)]
  const data = new Uint8Array(size * size * 4)
  // Stretched about the middle: summed octaves crowd round one half.
  for (let i = 0; i < size * size; i++)
    for (let c = 0; c < 4; c++) data[i * 4 + c] = Math.max(0, Math.min(255, (channels[c][i] - 0.5) * 1.7 * 255 + 128))
  const t = new T.DataTexture(data, size, size)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.magFilter = T.LinearFilter
  t.minFilter = T.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}

function placeholder(layer: number, size: number, colour: Uint8Array, relief: Uint8Array) {
  const name = LAYERS[layer]
  const fine = tileNoise(size, Math.round(size / 3), 5 + layer),
    mid = tileNoise(size, 40, 71 + layer),
    broad = tileNoise(size, 6, 131 + layer)
  const height = new Float32Array(size * size)
  const metres = LAYER_METRES[layer]
  const r = random(900 + layer)
  const tint = Array.from({ length: 64 }, r)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const g = fine[i] - 0.5,
        m = mid[i] - 0.5,
        b = broad[i] - 0.5
      let c: number[],
        h = 0.5
      if (name === 'asphalt') {
        const stone = fine[i] > 0.7 ? 11 : 0
        const base = 98 + g * 20 + m * 14 + b * 10 + stone
        c = [base + 2, base, base - 3]
        h = 0.5 + g * 0.55 + m * 0.2
      } else if (name === 'pavers') {
        // 0.6 m slabs with the faded pink squares of the references.
        const slabs = 6
        const sx = (x / size) * slabs,
          sy = (y / size) * slabs
        const gap = Math.min(sx % 1, 1 - (sx % 1), sy % 1, 1 - (sy % 1))
        const k = tint[(Math.floor(sy) * slabs + Math.floor(sx)) % 64]
        const pink = (Math.floor(sx) + 2 * Math.floor(sy)) % 5 === 0 ? 1 : 0
        const base = 140 + (k - 0.5) * 26 + g * 14 + m * 20 + b * 22
        c = [base + pink * 16, base - 2 - pink * 6, base - 7 - pink * 8]
        h = 0.6 + g * 0.12 + (k - 0.5) * 0.08
        if (gap < 0.025) {
          c = c.map((v) => v * 0.62)
          h = 0.2
        }
      } else if (name === 'kerb') {
        const joint = ((x / size) * 2) % 1 < 0.02 || ((y / size) * 2) % 1 < 0.02
        const base = 168 + g * 26 + m * 34 + b * 30
        c = [base, base - 2, base - 6]
        h = joint ? 0.2 : 0.5 + g * 0.2 + m * 0.25
      } else if (name === 'concrete') {
        const base = 122 + g * 20 + m * 24 + b * 40
        c = [base + 2, base, base - 6]
        h = 0.5 + g * 0.2 + m * 0.25
      } else {
        const base = 92 + g * 40 + m * 50 + b * 30
        c = [base * 1.12, base * 0.88, base * 0.66]
        h = 0.5 + g * 0.5 + m * 0.6
      }
      height[i] = Math.max(0, Math.min(1, h))
      const at = (layer * size * size + i) * 4
      for (let k = 0; k < 3; k++) colour[at + k] = Math.max(0, Math.min(255, c[k]))
      colour[at + 3] = 255
    }
  // Normals from the height, OpenGL convention: green towards the top of the image.
  const depth = 0.012 / (metres / size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const h = (i: number, j: number) => height[((j + size) % size) * size + ((i + size) % size)]
      const nx = -(h(x + 1, y) - h(x - 1, y)) * depth * 0.5,
        ny = (h(x, y + 1) - h(x, y - 1)) * depth * 0.5,
        l = Math.hypot(nx, ny, 1)
      const at = (layer * size * size + y * size + x) * 4
      relief[at] = (nx / l) * 127 + 128
      relief[at + 1] = (ny / l) * 127 + 128
      relief[at + 2] = (1 / l) * 127 + 128
      relief[at + 3] = height[y * size + x] * 255
    }
}

// ---------------------------------------------------------------------------- shader

const PARS = /* glsl */ `
uniform highp sampler2DArray uRoadColour;
uniform highp sampler2DArray uRoadRelief;
uniform highp sampler2DArray uDecalColour;
uniform highp sampler2DArray uDecalRelief;
uniform highp usampler2D uDecalGrid;
uniform highp sampler2D uDecalRecords;
uniform sampler2D uRoadNoise;
uniform float uRoadMetres[${LAYERS.length}];
uniform float uHeightMean[${LAYERS.length}];
uniform float uLumaMean[${LAYERS.length}];
varying vec4 vRoad;
varying vec2 vRoadUv;
varying vec3 vRoadWorld;
varying float vRoadUp;
varying vec2 vRoadSide;

// Integer hashes: sine hashes break up tens of kilometres from the origin.
vec4 roadHash(vec2 cell, int seed) {
  uvec3 v = uvec3(ivec3(ivec2(cell), seed));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec4(vec3(v >> 8u), float((v.x ^ v.y) >> 8u)) * (1.0 / 16777216.0);
}
// 1 inside an edge at distance 0, antialiased over the pixel.
float roadInside(float d, float px) { return 1.0 - smoothstep(-px, px, d); }

float roadSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

// Signed distance to a filled isosceles triangle arrowhead pointing along unit dir.
float roadArrowHead(vec2 p, vec2 tip, vec2 dir, float len, float halfW) {
  vec2 q = p - tip;
  float along = -dot(q, dir);
  float across = abs(dot(q, vec2(-dir.y, dir.x)));
  float w = clamp(along / max(len, 0.001), 0.0, 1.0) * halfW;
  return max(max(-along, along - len), across - w);
}

// Distance to a quarter-circle turning from +x toward -y around center c with radius r.
float roadQuarterTurn(vec2 p, vec2 c, float r) {
  vec2 q = p - c;
  if (q.x >= 0.0 && q.y >= 0.0) return abs(length(q) - r);
  return min(length(q - vec2(0.0, r)), length(q - vec2(r, 0.0)));
}

// Signed distance for lane arrows in local metres (+x = travel direction, +y = right/median side in LHT).
float roadArrowSdf(int kind, vec2 p) {
  float shaftW = 0.105;
  if (kind == ${PROC_DECAL.arrowStraight}) {
    float s = roadSeg(p, vec2(-2.15, 0.0), vec2(0.45, 0.0)) - shaftW;
    float h = roadArrowHead(p, vec2(2.25, 0.0), vec2(1.0, 0.0), 1.9, 0.42);
    return min(s, h);
  }
  if (kind == ${PROC_DECAL.arrowLeft} || kind == ${PROC_DECAL.arrowRight}) {
    vec2 q = kind == ${PROC_DECAL.arrowRight} ? vec2(p.x, -p.y) : p;
    float s = min(
      roadSeg(q, vec2(-2.05, 0.22), vec2(0.05, 0.22)),
      roadQuarterTurn(q, vec2(0.05, -0.32), 0.54)
    ) - shaftW;
    float h = roadArrowHead(q, vec2(0.59, -0.96), vec2(0.0, -1.0), 0.66, 0.34);
    return min(s, h);
  }
  if (kind == ${PROC_DECAL.arrowStraightLeft} || kind == ${PROC_DECAL.arrowStraightRight}) {
    vec2 q = kind == ${PROC_DECAL.arrowStraightRight} ? vec2(p.x, -p.y) : p;
    float s1 = roadSeg(q, vec2(-2.15, 0.20), vec2(0.45, 0.20)) - shaftW;
    float h1 = roadArrowHead(q, vec2(2.25, 0.20), vec2(1.0, 0.0), 1.85, 0.38);
    float s2 = roadQuarterTurn(q, vec2(-0.55, -0.32), 0.52) - 0.095;
    float h2 = roadArrowHead(q, vec2(-0.03, -0.96), vec2(0.0, -1.0), 0.64, 0.30);
    return min(min(s1, h1), min(s2, h2));
  }
  // U-turn arrow: shaft runs forward on lane side (-y), hairpins right (+y) toward median, points back (-x).
  float stem = roadSeg(p, vec2(-2.2, -0.44), vec2(1.15, -0.44));
  vec2 cq = p - vec2(1.15, 0.0);
  float arc = cq.x >= 0.0
    ? abs(length(cq) - 0.44)
    : min(length(cq - vec2(0.0, -0.44)), length(cq - vec2(0.0, 0.44)));
  float ret = roadSeg(p, vec2(1.15, 0.44), vec2(0.65, 0.44));
  float s = min(min(stem, arc), ret) - 0.095;
  float h = roadArrowHead(p, vec2(-0.95, 0.44), vec2(-1.0, 0.0), 1.65, 0.34);
  return min(s, h);
}

/** What the decals do to a fragment. */
struct RoadDecals {
  vec4 litter;   // premultiplied, laid on after the dust
  vec4 mark;     // premultiplied road markings (zebra, stop, diamond box, arrows)
  float noDash;  // 1 where dashed lane dividers stop (box junction, zebra, stop line)
  float puddle;  // standing water pool (mirror-smooth, dark, flat normal)
  float damp;    // directional splash/tire streaks trailing from puddles
  float cover;   // how much of the road surface is replaced: no paint or bumps there
  float cavity;
  float rough;
  vec3 bump;     // world space tilt of the normal
};

/**
 * Lays the decals of this spot: repairs and covers straight onto colour, loose things and
 * markings/puddles into the result. surfaceKind is 0 on a carriageway, 1 on footpaths and median beds.
 */
RoadDecals roadDecals(vec2 world, float surfaceKind, float tone, float far_, float jWeight, inout vec3 colour) {
  RoadDecals r = RoadDecals(vec4(0.0), vec4(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, -1.0, vec3(0.0));
  vec2 gx = dFdx(world), gy = dFdy(world);
  if (far_ > 450.0) return r;
  float px = max(length(fwidth(world)) * 0.6, 0.004);
  ivec2 cell = ivec2(mod(floor(world / ${DECAL_CELL.toFixed(1)}), ${DECAL_CELLS.toFixed(1)}));
  uvec4 ids = uvec4(0u);
  for (int i = 0; i < ${DECAL_SLOTS}; i++) {
    if (i % 4 == 0) ids = texelFetch(uDecalGrid, ivec2(cell.x * ${DECAL_SLOTS / 4} + i / 4, cell.y), 0);
    int k = i % 4;
    int id = int(k == 0 ? ids.x : k == 1 ? ids.y : k == 2 ? ids.z : ids.w);
    if (id == 0) break;
    ivec2 at = ivec2((id % ${DECAL_ROW / 2}) * 2, id / ${DECAL_ROW / 2});
    vec4 a = texelFetch(uDecalRecords, at, 0);
    vec4 b = texelFetch(uDecalRecords, at + ivec2(1, 0), 0);
    if (b.w != surfaceKind) continue;
    vec2 q = world - a.xy;
    vec2 u = a.zw, v = vec2(-a.w, a.z);
    vec2 local = vec2(dot(q, u), dot(q, v));
    vec2 uv = vec2(local.x / b.x, local.y / b.y) * 0.5;
    if (abs(uv.x) >= 0.5 || abs(uv.y) >= 0.5) continue;
    int type = int(b.z + 0.5);
    // Procedural road markings (zebra, stop line, yellow box junction, lane/U-turn arrows)
    if (type >= ${PROC_DECAL.zebraStop} && type <= ${PROC_DECAL.arrowUturn}) {
      float mFade = 1.0 - smoothstep(260.0, 420.0, far_);
      if (mFade <= 0.0) continue;
      if (type == ${PROC_DECAL.zebraStop} || type == ${PROC_DECAL.zebraOnly}) {
        bool withStop = type == ${PROC_DECAL.zebraStop};
        float u0 = withStop ? 0.20 : -1.60;
        float u1 = withStop ? 3.40 : 1.60;
        float inLen = roadInside(max(u0 - local.x, local.x - u1), px);
        float inWid = roadInside(abs(local.y) - (b.y - 0.24), px);
        float stripe = roadInside(abs(fract(local.y + 0.5) - 0.5) - 0.24, px);
        float alpha = inLen * inWid * stripe;
        if (withStop) {
          float stopU = roadInside(abs(local.x + 1.25) - 0.20, px);
          float stopW = roadInside(abs(local.y) - (b.y - 0.06), px);
          alpha = max(alpha, stopU * stopW);
        }
        r.noDash = 1.0;
        alpha *= mFade;
        vec3 white = vec3(0.68, 0.67, 0.62);
        r.mark = r.mark * (1.0 - alpha) + vec4(white, 1.0) * alpha;
      } else if (type == ${PROC_DECAL.boxJunction}) {
        float inPoly = smoothstep(0.955, 0.992, jWeight);
        if (inPoly <= 0.0) continue;
        // Fit an integer number of diamond cells inside the border frame so lines always meet corners and edges cleanly.
        vec2 inner = max(b.xy - 0.08, vec2(0.5));
        vec2 counts = max(vec2(1.0), floor(inner * 2.0 / 2.6 + 0.5));
        vec2 cell = (inner * 2.0) / counts;
        vec2 gp = (local + inner) / cell;
        float invLen = 1.0 / length(1.0 / cell);
        float dA = abs(fract(gp.x + gp.y + 0.5) - 0.5) * invLen;
        float dB = abs(fract(gp.x - gp.y + 0.5) - 0.5) * invLen;
        float grid = max(roadInside(dA - 0.075, px), roadInside(dB - 0.075, px));
        float border = max(
          roadInside(abs(abs(local.x) - inner.x) - 0.08, px),
          roadInside(abs(abs(local.y) - inner.y) - 0.08, px)
        );
        float alpha = max(grid, border) * inPoly * mFade;
        r.noDash = max(r.noDash, inPoly);
        vec3 yellow = vec3(0.68, 0.44, 0.05);
        r.mark = r.mark * (1.0 - alpha) + vec4(yellow, 1.0) * alpha;
      } else {
        float d = roadArrowSdf(type, local);
        float alpha = roadInside(d, px) * mFade;
        vec3 white = vec3(0.67, 0.66, 0.61);
        r.mark = r.mark * (1.0 - alpha) + vec4(white, 1.0) * alpha;
      }
      continue;
    }
    // Directional water puddles with tire-splash streaks along vehicle direction (+u).
    if (type == ${PROC_DECAL.puddle}) {
      float pFade = 1.0 - smoothstep(220.0, 360.0, far_);
      if (pFade <= 0.0) continue;
      vec4 wNoise = textureGrad(uRoadNoise, world / 6.5, gx / 6.5, gy / 6.5);
      vec4 wFine = textureGrad(uRoadNoise, world / 1.8 + 0.27, gx / 1.8, gy / 1.8);
      // Organic standing water pool anchored slightly upstream (-u).
      vec2 pq = vec2((local.x + b.x * 0.30) / max(b.x * 0.50, 0.5), local.y / max(b.y * 0.80, 0.4));
      float distort = (wNoise.r - 0.5) * 0.42 + (wFine.g - 0.5) * 0.24;
      float pDist = length(pq) + distort;
      float pool = (1.0 - smoothstep(0.56, 0.92, pDist)) * pFade;
      // Stretched wet tire ribbons carried downstream along +u.
      vec2 sGrad = vec2(dot(gx, u) / 8.5, dot(gy, u) / 8.5);
      vec2 sGradV = vec2(dot(gx, v) / 0.36, dot(gy, v) / 0.36);
      vec4 streakN = textureGrad(uRoadNoise, vec2(local.x / 8.5, local.y / 0.36) + 0.17, vec2(sGrad.x, sGradV.x), vec2(sGrad.y, sGradV.y));
      vec4 streakF = textureGrad(uRoadNoise, vec2(local.x / 3.8, local.y / 0.18) + 0.61, vec2(sGrad.x * 2.2, sGradV.x * 2.0), vec2(sGrad.y * 2.2, sGradV.y * 2.0));
      float alongMask = smoothstep(-0.46, -0.14, uv.x) * (1.0 - smoothstep(-0.02, 0.49, uv.x));
      float acrossMask = 1.0 - smoothstep(0.38, 0.98, abs(local.y) / max(b.y * 0.92, 0.3) + (wFine.r - 0.5) * 0.25);
      float ribbon = smoothstep(0.28, 0.64, streakN.b * 0.62 + streakF.a * 0.38);
      float damp = ribbon * alongMask * acrossMask * pFade;
      // Wet collar immediately around standing water.
      float wetRim = (1.0 - smoothstep(0.76, 1.24, pDist)) * pFade * 0.85;
      r.puddle = max(r.puddle, pool);
      r.damp = max(r.damp, max(damp, wetRim));
      continue;
    }
    bool isPatch = type == 3 || type == 4;
    // Small things are for near by; repairs carry further.
    float fade = isPatch ? 1.0 - smoothstep(300.0, 450.0, far_) : 1.0 - smoothstep(110.0, 170.0, far_);
    if (fade <= 0.0) continue;
    if (type >= 16) {
      // The record bounds a whole drift. V runs from the kerb into the road.
      // Use world-space noise so neighbouring drifts merge without a straight rim.
      vec4 grit = textureGrad(uRoadNoise, world / 3.7, gx / 3.7, gy / 3.7);
      vec4 banks = textureGrad(uRoadNoise, world / 14.0, gx / 14.0, gy / 14.0);
      vec4 fine = textureGrad(uRoadNoise, world / 0.53, gx / 0.53, gy / 0.53);
      float across = uv.y + 0.5;
      float rim = smoothstep(0.0, 0.035, across) * fade;
      float ends = 1.0 - smoothstep(0.11, 0.5, abs(uv.x));
      float heap = smoothstep(0.29, 0.77, banks.r * 0.72 + banks.g * 0.28);
      float depth = ends * (0.10 + heap * 0.83);
      float ragged = (grit.g - 0.5) * 0.20 + (fine.r - 0.5) * 0.21 + (fine.a - 0.5) * 0.24;
      float density = depth - across + ragged * min(1.0, 4.0 * across);
      float dirt = smoothstep(-0.10, 0.27, density + 0.1 - 0.21 * across) * smoothstep(0.0, 0.32, ends) * rim;
      dirt *= 1.0 - smoothstep(0.79, 1.0, across);
      // Preserve fine ground grain over the opaque base, even on a painted line.
      float grain = clamp(dot(colour, vec3(0.30, 0.59, 0.11)) / 0.112, 0.45, 1.65);
      vec3 dirtRGB = vec3(0.075, 0.060, 0.046) * (0.77 + 0.45 * grit.b)
        * (0.38 + 0.64 * grain) * (0.24 + fine.b * 0.75 + fine.a * 0.79);
      r.litter = r.litter * (1.0 - dirt) + vec4(dirtRGB, 1.0) * dirt;
      // Vary coverage by admitting or rejecting scraps, not their opacity.
      // Different lattice angles, periods and offsets keep the cutouts from
      // lining up. Preserve the silhouettes even in averaged alpha mips.
      float scatter = density + (grit.b - 0.5) * 0.49 + (banks.a - 0.5) * 0.41
        + 0.24 * (1.0 - smoothstep(0.1, 0.6, across));
      for (int layer = 0; layer < 3; ++layer) {
        float threshold = -0.12 + float(layer) * 0.19;
        if (scatter < threshold) break;
        float size = layer == 0 ? 0.93 : layer == 1 ? 0.65 : 0.38;
        float angle = float(layer + type) * 1.736;
        vec2 axis = vec2(cos(angle), sin(angle));
        mat2 gridTurn = mat2(axis, vec2(-axis.y, axis.x));
        vec2 cellUV = gridTurn * q / size + float(layer) * 0.39;
        vec4 h = roadHash(floor(cellUV), type + layer);
        float spin = h.x * 6.283185;
        vec2 dir = vec2(cos(spin), sin(spin));
        mat2 turn = mat2(dir, vec2(-dir.y, dir.x));
        float zoom = 0.69 + h.y * 0.59;
        vec2 local = fract(cellUV) - 0.5;
        vec2 sampleUV = turn * local * zoom + 0.5;
        float edge = max(max(abs(local.x), abs(local.y)), max(abs(sampleUV.x - 0.5), abs(sampleUV.y - 0.5)));
        if (edge > 0.49) continue;
        int kind = layer == 0 ? (h.z < 0.30 ? 8 : 7) : (h.z < 0.31 ? 9 : (h.z < 0.76 ? 10 : 7));
        mat2 gradient = turn * gridTurn * (zoom / size);
        vec4 scrap = textureGrad(uDecalColour, vec3(sampleUV, float(kind)), gradient * gx, gradient * gy);
        float coverage = scatter - threshold - h.w * 0.17 - smoothstep(0.29, 0.49, edge) * 0.77;
        float alpha = smoothstep(0.21, 0.44, scrap.a) * smoothstep(0.0, 0.085, coverage)
          * smoothstep(0.0, 0.19, ends) * (1.0 - smoothstep(0.86, 1.0, across)) * rim;
        vec3 muted = mix(scrap.rgb, vec3(dot(scrap.rgb, vec3(0.3, 0.6, 0.1))), 0.39);
        muted *= vec3(1.0, 0.86, 0.68) * (kind < 9 ? 0.48 : 0.39) * tone * (0.6 + 0.66 * grit.a);
        r.litter = r.litter * (1.0 - alpha) + vec4(muted + dirtRGB * 0.19, 1.0) * alpha;
      }
      continue;
    }
    vec2 scale = 0.5 / b.xy;
    vec2 dx = vec2(dot(gx, u), dot(gx, v)) * scale, dy = vec2(dot(gy, u), dot(gy, v)) * scale;
    vec3 tex = vec3(uv + 0.5, float(type));
    vec4 c = textureGrad(uDecalColour, tex, dx, dy);
    vec3 n = textureGrad(uDecalRelief, tex, dx, dy).xyz * 2.0 - 1.0;
    // Mipmaps average the cut-outs away: cracks are thickened, loose things kept solid.
    float alpha = (type < 3 ? min(c.a * 1.7, 1.0) : type >= 7 && type < 11 ? smoothstep(0.12, 0.7, c.a) : c.a) * fade;
    // Repairs and holes are road material: all but neutral, whatever their photograph's cast.
    if (type < 7) c.rgb = mix(c.rgb, vec3(dot(c.rgb, vec3(0.2126, 0.7152, 0.0722))), type < 3 ? 0.9 : 0.75);
    if (type == 8) {
      // Swept-up debris: no hard or reddish rim, and duller than its photograph.
      alpha = smoothstep(0.2, 0.85, c.a) * fade * 0.9;
      c.rgb = mix(c.rgb, vec3(dot(c.rgb, vec3(0.2126, 0.7152, 0.0722))), 0.45);
    }
    // Scattered things thin out in a circle, not at the edges of a square.
    if (type == 7 || type == 9 || type == 10) alpha *= 1.0 - smoothstep(0.4, 0.5, length(uv + 0.05 * sin(uv.yx * 23.0)));
    // The square of the image never shows.
    alpha *= 1.0 - smoothstep(0.47, 0.5, max(abs(uv.x), abs(uv.y)));
    if (type == 5 || type == 6) alpha *= 1.0 - smoothstep(0.34, 0.47, length(uv)); // holes: broken rim fades
    if (alpha <= 0.004) continue;
    float relief = 1.0;
    if (type < 3) {
      // Cracks only darken what they run through.
      if (type == 1) colour = mix(colour, c.rgb * 0.3 * tone, alpha * 0.75);
      else colour *= 1.0 - 0.5 * alpha;
      r.cavity = max(r.cavity, alpha * 0.5);
    } else if (type == 3) {
      colour = mix(colour, c.rgb * 1.7 * tone, alpha * 0.9);
      r.cover = max(r.cover, alpha);
      r.rough = 0.78;
    } else if (type == 4) {
      colour = mix(colour, c.rgb * 0.3 * tone, alpha * 0.8);
      r.cover = max(r.cover, alpha * 0.8);
      relief = 0.6;
    } else if (type < 7) {
      colour = mix(colour, c.rgb * 0.5 * tone, alpha);
      r.cover = max(r.cover, alpha);
    } else if (type >= 11) {
      colour = mix(colour, c.rgb * (type == 11 ? 0.9 : 0.75), alpha);
      r.cover = max(r.cover, alpha);
      r.rough = type == 11 ? 0.55 : 0.6;
    } else {
      float gain = type == 7 ? 0.55 : type == 8 ? 0.75 : 0.42;
      r.litter = r.litter * (1.0 - alpha) + vec4(c.rgb * gain * alpha, alpha);
      relief = 0.7;
    }
    vec2 tilt = u * n.x - v * n.y;
    r.bump += vec3(tilt.x, 0.0, tilt.y) * alpha * relief;
  }
  return r;
}
`

const SURFACE = /* glsl */ `
int roadLayer = int(vRoad.x + 0.5);
float roadRough;
// Where the layer is sampled, once or twice, and the continuous coordinates the slopes come from.
vec2 roadTuv, roadTuvB, roadBase, roadGx, roadGy;
float roadBlend = 0.0;
float roadScaleB = 1.0;
float roadFlat = 1.0;
vec3 roadBump = vec3(0.0);
{
  vec2 world = vRoadWorld.xz;
  float upright = step(abs(vRoadUp), 0.5);
  // Asphalt, concrete and soil lie in the world, so that arms and junctions have no seam;
  // slabs and kerb blocks follow the road.
  bool slabs = roadLayer == ${Layer.pavers}, blocks = roadLayer == ${Layer.kerb};
  bool along = slabs || blocks || upright > 0.5;
  roadBase = (along ? vRoadUv : world) / uRoadMetres[roadLayer];
  if (slabs && vRoad.z > 0.0) {
    // Distances a,b to the two straight cuts are proportional to sin(t)
    // and sin(sweep-t). The normalized angle runs exactly from 0 to 1.
    float a = vRoadUv.y, b = vRoad.y, sweep = abs(vRoad.w);
    float arc = a / max(a + b, 0.0001);
    if (sweep > 0.01) {
      vec2 radial = vec2((b + a * cos(sweep)) / sin(sweep), a);
      roadBase.x -= sign(vRoad.w) * length(radial) / uRoadMetres[roadLayer];
      if (a + b > 0.0001) arc = atan(radial.y, radial.x) / sweep;
    }
    roadBase.y = clamp(arc, 0.0, 1.0) / 6.0;
  }
  roadGx = dFdx(roadBase);
  roadGy = dFdy(roadBase);
  roadTuv = roadTuvB = roadBase;
  // Upright concrete lies in the world as well, on whichever of x and z its face runs along, so
  // that it goes unbroken from one road or corner to the next.
  bool wall = upright > 0.5 && !blocks;
  if (wall) {
    vec3 w = vRoadWorld / uRoadMetres[roadLayer];
    roadBase = vec2(w.x + w.z, w.y);
    roadGx = dFdx(roadBase);
    roadGy = dFdy(roadBase);
    roadTuv = w.zy;
    roadTuvB = w.xy;
    vec2 n = abs(vRoadSide);
    roadBlend = smoothstep(0.35, 0.65, n.y / max(n.x + n.y, 1e-4));
  } else if (slabs) {
    if (vRoad.z > 0.0) {
      // Rounding once per row keeps both mouths on a transverse joint.
      float row = floor(roadBase.x * 6.0);
      float count = max(1.0, floor(vRoad.z - (row + 0.5) * vRoad.w + 0.5));
      roadTuv.y *= count;
      roadGx.y *= count;
      roadGy.y *= count;
    }
    // Every slab is one of the texture's 36, picked afresh: no pattern repeats.
    roadTuv += floor(roadHash(floor(roadTuv * 6.0), 5).xy * 6.0) / 6.0;
  } else if (blocks) {
    // Every half metre block takes a block of its own colour from anywhere across the image.
    vec4 h = roadHash(vec2(floor(roadBase.y * 4.0), 0.0), 7);
    roadTuv += vec2(h.x, h.y < 0.5 ? 0.0 : 0.5);
  } else {
    // Two copies of different size and place, swapped in ragged patches of a few metres.
    vec2 where_ = along ? vRoadUv : world;
    roadScaleB = 0.83;
    roadTuvB = roadBase * roadScaleB + vec2(0.37, 0.61);
    roadBlend = smoothstep(0.42, 0.58, texture(uRoadNoise, where_ / 23.0 + 0.19).r + 0.5 * (texture(uRoadNoise, where_ / 5.3).g - 0.5));
  }
  float kerb = vRoad.y, lane = vRoad.z, junction = vRoad.w;
  float px = max(length(fwidth(world)) * 0.6, 0.004);
  vec4 n1 = texture(uRoadNoise, world / 137.0);
  vec4 n2 = texture(uRoadNoise, world / 31.0 + 0.37);
  // Turned, so that its short repeat does not line up with the road.
  vec4 n3 = texture(uRoadNoise, mat2(0.8, 0.6, -0.6, 0.8) * world / 9.7 + 0.71);

  bool carriage = roadLayer == ${Layer.asphalt};
  bool surface = upright < 0.5;
  float layer_ = float(roadLayer);
  vec3 colour = textureGrad(uRoadColour, vec3(roadTuv, layer_), roadGx, roadGy).rgb;
  float height = textureGrad(uRoadRelief, vec3(roadTuv, layer_), roadGx, roadGy).a;
  if (roadBlend > 0.0) {
    colour = mix(colour, textureGrad(uRoadColour, vec3(roadTuvB, layer_), roadGx * roadScaleB, roadGy * roadScaleB).rgb, roadBlend);
    height = mix(height, textureGrad(uRoadRelief, vec3(roadTuvB, layer_), roadGx * roadScaleB, roadGy * roadScaleB).a, roadBlend);
  }

  // The far edge of a flat corner cuts across its square grid. Give that
  // side the other half of the receiving arm's transverse mortar groove.
  if (slabs && vRoad.z < -1.5) {
    float joint = 1.0 - smoothstep(0.009 - px, 0.009 + px, vRoad.w);
    colour *= 1.0 - 0.45 * joint;
    height -= 0.08 * joint;
  }
  if (carriage) {
    // Bitumen is a mid to dark neutral grey whatever the source photograph's cast: keep its
    // grain, take its level and colour from here.
    float grain = dot(colour, vec3(0.2126, 0.7152, 0.0722)) / max(uLumaMean[${Layer.asphalt}], 0.02);
    colour = vec3(0.112, 0.112, 0.11) * mix(1.0, grain, 0.85);
    // Older and newer lengths of surfacing: soft broad areas, not a texture.
    colour *= 1.0 + 0.16 * (smoothstep(0.55, 0.75, n2.r * 0.7 + n3.g * 0.3) - 0.3 * smoothstep(0.6, 0.8, n2.g));
  }
  if (roadLayer == ${Layer.soil}) colour *= vec3(0.42, 0.37, 0.36);
  float cavity = clamp((uHeightMean[roadLayer] - height) * 3.5, 0.0, 1.0);
  roadRough = carriage ? 0.9 : slabs ? 0.84 : blocks ? 0.68 : roadLayer == ${Layer.concrete} ? 0.88 : 0.98;

  // Large uneven tone, warm and cool.
  float tone = 0.8 + 0.42 * n1.g + 0.16 * (n2.g - 0.5) + 0.1 * (n3.r - 0.5);
  vec3 cast_ = mix(vec3(0.96, 0.98, 1.03), vec3(1.05, 1.0, 0.93), n1.b);
  colour *= tone * mix(vec3(1.0), cast_, carriage ? 0.15 : blocks ? 0.3 : 0.7);
  // Oil and water stains.
  float stain = smoothstep(0.7, 0.9, n3.r * 0.6 + n2.b * 0.4) * (carriage ? 1.0 : 0.6);
  colour *= 1.0 - 0.28 * stain;
  roadRough -= 0.12 * stain;

  float wear = 0.0;
  if (carriage && lane >= 0.0) {
    float track = exp(-pow((lane - 0.24) * 9.0, 2.0)) + exp(-pow((lane - 0.76) * 9.0, 2.0));
    // All gone at a mouth: the junction's own asphalt has no lanes to meet them.
    wear = track * (0.55 + 0.45 * n2.a) * (1.0 - junction);
    // Drips down the middle of the lane.
    float drip = exp(-pow((lane - 0.5) * 7.0, 2.0)) * smoothstep(0.35, 0.8, n3.b) * (1.0 - junction);
    colour *= 1.0 - 0.22 * wear - 0.18 * drip;
    roadRough -= 0.17 * wear + 0.1 * drip;
  }

  RoadDecals decals = RoadDecals(vec4(0.0), vec4(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, -1.0, vec3(0.0));
  // Not on kerb tops and faces: only asphalt, slabs and soil take decals.
  if (surface && (carriage || slabs || roadLayer == ${Layer.soil}))
    decals = roadDecals(world, carriage ? 0.0 : 1.0, mix(1.0, tone, 0.6), length(vViewPosition), junction, colour);
  roadBump = decals.bump;
  cavity = max(cavity * (1.0 - decals.cover), decals.cavity);
  if (decals.rough >= 0.0) roadRough = mix(roadRough, decals.rough, decals.cover);

  // Lane markings, worn away unevenly, and none across junctions or inside zebra/stop/box zones.
  if (carriage && lane >= 0.0) {
    float wide = 3.5;
    float toBoundary = min(lane, 1.0 - lane) * wide;
    float dash = roadInside(abs(fract(vRoadUv.y / 7.5) - 0.2) * 7.5 - 1.5, px);
    float divider = roadInside(toBoundary - 0.07, px) * dash * step(1.4, kerb) * (1.0 - decals.noDash);
    float edgeLine = roadInside(abs(kerb - 0.24) - 0.065, px);
    float paint = max(divider, edgeLine) * (1.0 - smoothstep(0.45, 0.8, junction));
    if (paint > 0.001) {
      vec4 chip = texture(uRoadNoise, world / 1.6 + 0.13);
      float pWear = smoothstep(0.18, 0.56, n3.g * 0.48 + n2.a * 0.34 + n1.r * 0.18 + 0.10 - 0.42 * wear - (1.0 - chip.r) * 0.20 - (1.0 - chip.a) * 0.12);
      paint *= pWear * (1.0 - cavity * 0.72) * (1.0 - decals.cover * 0.92);
      float pGrain = clamp(dot(colour, vec3(0.30, 0.59, 0.11)) / 0.11, 0.72, 1.12);
      vec3 pCol = vec3(0.62, 0.60, 0.55) * mix(1.0, pGrain, 0.38) * (1.0 - 0.26 * stain) * mix(1.0, tone, 0.35);
      colour = mix(colour, pCol, paint * 0.88);
      roadRough = mix(roadRough, 0.74, paint);
    }
  }
  // Procedural markings (zebra, stop line, yellow box junction, directional/U-turn arrows) with matching wear & chipping.
  if (carriage && decals.mark.a > 0.001) {
    vec4 chip = texture(uRoadNoise, world / 1.7 + 0.41);
    vec4 flake = texture(uRoadNoise, world / 0.55 + 0.29);
    // Turning and braking inside junctions wears patches off even without lane coordinates.
    float jScrub = (0.04 + 0.15 * n2.r) * smoothstep(0.55, 1.0, junction);
    float mBase = n3.g * 0.42 + n2.a * 0.33 + n1.r * 0.25 + 0.20;
    float mLoss = 0.40 * wear + jScrub + (1.0 - chip.r) * 0.22 + (1.0 - flake.a) * 0.16;
    float mWear = smoothstep(0.16, 0.52, mBase - mLoss) * (1.0 - cavity * 0.72);
    float mAlpha = decals.mark.a * mWear * (1.0 - decals.cover * 0.92);
    float mGrain = clamp(dot(colour, vec3(0.30, 0.59, 0.11)) / 0.11, 0.70, 1.12);
    // Subtle grit, tire darkening, oil stains and broad tone fade right through the paint.
    vec3 mCol = decals.mark.rgb * mix(1.0, mGrain, 0.38) * (1.0 - 0.28 * stain - 0.16 * wear) * mix(1.0, tone, 0.36);
    // Slight desaturation as Dhaka sun and grit fade yellow and white paint.
    float mLum = dot(mCol, vec3(0.2126, 0.7152, 0.0722));
    mCol = mix(mCol, vec3(mLum), 0.12 + 0.20 * (1.0 - mWear));
    colour = mix(colour, mCol, mAlpha * 0.90);
    roadRough = mix(roadRough, 0.74, mAlpha);
  }

  // Sandy dust: against the kerbs, in the hollows, and in drifts.
  float drift = smoothstep(0.35, 0.85, n2.r * 0.5 + n3.g * 0.5);
  float gutter = 1.0 - smoothstep(0.05, 0.4 + 1.1 * drift, kerb);
  float dust = 0.0;
  if (surface) {
    dust = carriage
      ? 0.02 + 0.6 * gutter + 0.08 * smoothstep(0.6, 0.9, n1.r) + 0.1 * cavity
      : roadLayer == ${Layer.soil} ? 0.0 : blocks ? 0.02 + 0.2 * cavity : 0.04 + 0.35 * cavity + 0.3 * smoothstep(0.55, 0.85, n3.g);
    dust *= (0.55 + 0.9 * n3.b) * (1.0 - 0.6 * wear) * (1.0 - 0.5 * decals.cover) * (1.0 - 0.20 * decals.mark.a);
  } else {
    // Splashed dirt up the foot of kerbs and walls.
    dust = (blocks ? 0.05 : 0.15) + 0.4 * n3.g;
  }
  dust = clamp(dust, 0.0, 0.85);
  vec3 sand = vec3(0.22, 0.195, 0.16) * (0.8 + 0.4 * n3.a);
  colour = mix(colour, sand, dust);
  roadRough = mix(roadRough, 0.97, dust);
  // Black wet muck where the gutter is.
  if (carriage) {
    float muck = (1.0 - smoothstep(0.03, 0.34, kerb + (n3.a - 0.5) * 0.3)) * smoothstep(0.25, 0.65, n2.g);
    colour = mix(colour, vec3(0.028, 0.024, 0.019), muck * 0.72 * (1.0 - decals.cover) * (1.0 - 0.35 * decals.mark.a));
  }
  // Grime streaks on walls and kerb faces.
  if (!surface) colour *= 0.72 + 0.36 * texture(uRoadNoise, vec2((vRoadWorld.x + vRoadWorld.z) / 3.1, vRoadWorld.y * 0.15)).b;
  colour *= 1.0 - 0.25 * cavity;
  roadRough = clamp(roadRough + 0.08 * cavity, 0.35, 1.0);

  // Water puddles and vehicle-direction wet streaks darken asphalt and let environment specular reflect sky.
  if (carriage && (decals.puddle > 0.001 || decals.damp > 0.001)) {
    colour *= 1.0 - 0.50 * decals.damp;
    vec3 poolBase = colour * 0.28;
    float ndv = clamp(abs(dot(normalize(vViewPosition), normalize(vNormal))), 0.0, 1.0);
    float fres = pow(1.0 - ndv, 3.0);
    vec3 glint = poolBase + vec3(0.08, 0.085, 0.095) * fres;
    colour = mix(colour, glint, decals.puddle * 0.88);
    roadRough = mix(roadRough, 0.16, decals.damp * 0.92);
    roadRough = mix(roadRough, 0.02, decals.puddle);
    roadBump *= 1.0 - 0.96 * decals.puddle;
  }

  // Leaves and rubbish lie on top of it all, a little dusty.
  colour = colour * (1.0 - decals.litter.a) + decals.litter.rgb;
  roadRough = mix(roadRough, 1.0, decals.litter.a);

  diffuseColor.rgb *= colour;
  // Dust, paint, decals and standing water smooth over the asphalt bumps.
  roadFlat = wall ? 0.0 : (1.0 - 0.6 * dust) * (1.0 - max(decals.cover, 0.55 * decals.litter.a)) * (1.0 - 0.92 * decals.puddle) * (1.0 - 0.35 * decals.damp);
}
`

const NORMAL = /* glsl */ `
{
  vec3 mapN = textureGrad(uRoadRelief, vec3(roadTuv, float(roadLayer)), roadGx, roadGy).xyz;
  if (roadBlend > 0.0)
    mapN = mix(mapN, textureGrad(uRoadRelief, vec3(roadTuvB, float(roadLayer)), roadGx * roadScaleB, roadGy * roadScaleB).xyz, roadBlend);
  mapN = mapN * 2.0 - 1.0;
  mapN.xy *= roadFlat;
  vec3 eye = -vViewPosition;
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(roadBase), st1 = dFdy(roadBase);
  vec3 q1perp = cross(q1, normal), q0perp = cross(normal, q0);
  vec3 tangent = q1perp * st0.x + q0perp * st1.x;
  vec3 bitangent = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(tangent, tangent), dot(bitangent, bitangent));
  float scale = det == 0.0 ? 0.0 : faceDirection * inversesqrt(det);
  // The image's green points to its top, which is towards smaller v.
  vec3 mapped = normalize(tangent * (mapN.x * scale) - bitangent * (mapN.y * scale) + normal * mapN.z);
  // The decals' own slopes.
  normal = normalize(mapped + mat3(viewMatrix) * roadBump);
}
`
