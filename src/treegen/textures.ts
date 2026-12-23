// Texture building helpers (browser): decode processed atlas/bark images into DataTextures.
// The foliage atlas gets a hand-built mip chain that preserves alpha coverage (leaves do not thin out
// with distance) and premultiplied colour filtering (no dark halos).
import * as T from 'three'
import { ALPHA_TEST, type AtlasMeta } from './types'

export interface TreeTextureSet {
  foliage: T.DataTexture
  barkBroad: T.DataTexture
  barkBroadNormal: T.DataTexture
  barkPalm: T.DataTexture
  barkPalmNormal: T.DataTexture
  /** kathbadam bark; older callers leave it out and kathbadam falls back to the broadleaf bark */
  barkKathbadam?: T.DataTexture
  barkKathbadamNormal?: T.DataTexture
  /** kathbadam's own leaf texture; without it kathbadam's leaves are drawn with the atlas (wrong) */
  foliageKathbadam?: T.DataTexture
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = url
  await img.decode()
  return img
}

function imageToRgba(img: HTMLImageElement, flipY: boolean): { data: Uint8ClampedArray; w: number; h: number } {
  const w = img.naturalWidth, h = img.naturalHeight
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0)
  const src = g.getImageData(0, 0, w, h).data
  if (!flipY) return { data: src, w, h }
  const out = new Uint8ClampedArray(src.length)
  const row = w * 4
  for (let y = 0; y < h; y++) out.set(src.subarray((h - 1 - y) * row, (h - y) * row), y * row)
  return { data: out, w, h }
}

function buildCoverageMips(base: Uint8ClampedArray, w: number, h: number): { data: Uint8Array; width: number; height: number }[] {
  const TH = ALPHA_TEST
  const lv0 = new Uint8Array(base.length)
  lv0.set(base)
  const levels = [{ data: lv0, width: w, height: h }]
  let cw = w, ch = h, cur: Uint8Array = lv0
  while (cw > 1 || ch > 1) {
    const nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1)
    const out = new Uint8Array(nw * nh * 4)
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        let r = 0, g = 0, b = 0, a = 0
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const sx = Math.min(cw - 1, x * 2 + dx), sy = Math.min(ch - 1, y * 2 + dy)
            const i = (sy * cw + sx) * 4
            const pa = cur[i + 3] / 255
            r += cur[i] * pa; g += cur[i + 1] * pa; b += cur[i + 2] * pa; a += pa
          }
        }
        const i = (y * nw + x) * 4
        if (a > 1e-4) {
          out[i] = Math.min(255, Math.round(r / a))
          out[i + 1] = Math.min(255, Math.round(g / a))
          out[i + 2] = Math.min(255, Math.round(b / a))
        }
        const ma = a / 4
        // Sharpen around the alpha-test threshold and add a tiny coverage bias so the
        // silhouette keeps its area instead of eroding away at coarse mips.
        const na = Math.min(1, Math.max(0, (ma - TH) * 1.5 + TH + 0.035))
        out[i + 3] = Math.round(na * 255)
      }
    }
    levels.push({ data: out, width: nw, height: nh })
    cur = out
    cw = nw
    ch = nh
  }
  return levels
}

export async function makeFoliageTexture(url: string, maxAnisotropy = 4): Promise<T.DataTexture> {
  const img = await loadImage(url)
  const { data, w, h } = imageToRgba(img, true) // rows flipped so v=0 is the image bottom
  const levels = buildCoverageMips(data, w, h)
  const tex = new T.DataTexture(levels[0].data, w, h, T.RGBAFormat, T.UnsignedByteType)
  tex.mipmaps = levels as unknown as T.DataTexture['mipmaps']
  tex.generateMipmaps = false
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = Math.min(maxAnisotropy, 8)
  tex.needsUpdate = true
  return tex
}

export async function makeImageTexture(url: string, opts: { srgb: boolean; repeat?: boolean; maxAnisotropy?: number }): Promise<T.DataTexture> {
  const img = await loadImage(url)
  const { data, w, h } = imageToRgba(img, true)
  const tex = new T.DataTexture(new Uint8Array(data.buffer.slice(0)), w, h, T.RGBAFormat, T.UnsignedByteType)
  tex.generateMipmaps = true
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.wrapS = tex.wrapT = opts.repeat === false ? T.ClampToEdgeWrapping : T.RepeatWrapping
  tex.colorSpace = opts.srgb ? T.SRGBColorSpace : T.NoColorSpace
  tex.anisotropy = Math.min(opts.maxAnisotropy ?? 4, 8)
  tex.needsUpdate = true
  return tex
}

export async function loadTreeTextures(urls: { foliage: string; barkBroad: string; barkBroadNormal: string; barkPalm: string; barkPalmNormal: string; barkKathbadam?: string; barkKathbadamNormal?: string; foliageKathbadam?: string }, maxAnisotropy = 4): Promise<TreeTextureSet> {
  const kath = urls.barkKathbadam && urls.barkKathbadamNormal
    ? Promise.all([makeImageTexture(urls.barkKathbadam, { srgb: true, maxAnisotropy }), makeImageTexture(urls.barkKathbadamNormal, { srgb: false, maxAnisotropy })])
    : Promise.resolve(null)
  const [foliage, barkBroad, barkBroadNormal, barkPalm, barkPalmNormal, kathMaps, foliageKathbadam] = await Promise.all([
    makeFoliageTexture(urls.foliage, maxAnisotropy),
    makeImageTexture(urls.barkBroad, { srgb: true, maxAnisotropy }),
    makeImageTexture(urls.barkBroadNormal, { srgb: false, maxAnisotropy }),
    makeImageTexture(urls.barkPalm, { srgb: true, maxAnisotropy }),
    makeImageTexture(urls.barkPalmNormal, { srgb: false, maxAnisotropy }),
    kath,
    urls.foliageKathbadam ? makeFoliageTexture(urls.foliageKathbadam, maxAnisotropy) : Promise.resolve(undefined),
  ])
  return { foliage, barkBroad, barkBroadNormal, barkPalm, barkPalmNormal, barkKathbadam: kathMaps?.[0], barkKathbadamNormal: kathMaps?.[1], foliageKathbadam }
}

export type { AtlasMeta }
