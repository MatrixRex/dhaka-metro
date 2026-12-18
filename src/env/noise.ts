// The shared tiling noise map, made in code. R, G: two broad noises; B: finer; A: finest.
import * as T from 'three'

const SIZE = 256
let shared: T.DataTexture | undefined

function tile(cells: number, seed: number) {
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const lattice = Float32Array.from({ length: cells * cells }, random)
  const at = (i: number, j: number) => lattice[(j % cells) * cells + (i % cells)]
  const out = new Float32Array(SIZE * SIZE)
  for (let y = 0; y < SIZE; y++) {
    const fy = (y / SIZE) * cells,
      y0 = Math.floor(fy),
      ty = (fy - y0) ** 2 * (3 - 2 * (fy - y0))
    for (let x = 0; x < SIZE; x++) {
      const fx = (x / SIZE) * cells,
        x0 = Math.floor(fx),
        tx = (fx - x0) ** 2 * (3 - 2 * (fx - x0))
      out[y * SIZE + x] =
        (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) +
        (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
    }
  }
  return out
}

export function envNoise() {
  if (shared) return shared
  const data = new Uint8Array(SIZE * SIZE * 4)
  ;[5, 7, 20, 48].forEach((cells, channel) => {
    const a = tile(cells, 11 + channel * 13),
      b = tile(cells * 2, 12 + channel * 13),
      c = tile(cells * 4, 13 + channel * 13)
    // Stretched about the middle: summed octaves crowd round one half.
    for (let i = 0; i < SIZE * SIZE; i++)
      data[i * 4 + channel] = Math.max(0, Math.min(255, (a[i] * 0.55 + b[i] * 0.3 + c[i] * 0.15 - 0.5) * 434 + 128))
  })
  const t = new T.DataTexture(data, SIZE, SIZE)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.magFilter = T.LinearFilter
  t.minFilter = T.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  return (shared = t)
}
