// The packed shop art (public/shops, written by scripts/shops/pack.mjs), with a plain stand-in when it is missing.
import * as T from 'three'
import type { CatalogueItem } from './layout.ts'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface ShopItem extends CatalogueItem, Rect {
  id: number
}

export interface ShopMeta {
  atlas: { w: number; h: number; file?: string }
  sheets: { shutter: Rect & { pitch: number; phase: number }; white: Rect }
  items: ShopItem[]
}

export interface ShopArt {
  meta: ShopMeta
  atlas: T.Texture
  ids: T.Texture
  /** 1 in red where an item id may be tinted */
  flags: T.DataTexture
  /** normal tilt (RG) and roughness (B) in the atlas's layout, for the near view */
  detail?: T.Texture
  missing: boolean
  dispose(): void
}

function setup(tex: T.Texture, colour: boolean, anisotropy: number) {
  tex.flipY = false
  tex.colorSpace = colour ? T.SRGBColorSpace : T.NoColorSpace
  if (colour) tex.anisotropy = anisotropy
  else {
    tex.magFilter = tex.minFilter = T.NearestFilter
    tex.generateMipmaps = false
  }
  tex.needsUpdate = true
  return tex
}

function flagTexture(items: ShopItem[], tint: Record<string, boolean>) {
  const data = new Uint8Array(256 * 4)
  for (const item of items) if (tint[item.key] === true) data[item.id * 4] = 255
  const tex = new T.DataTexture(data, 256, 1, T.RGBAFormat)
  tex.needsUpdate = true
  return tex
}

function art(meta: ShopMeta, atlas: T.Texture, ids: T.Texture, tint: Record<string, boolean>, missing: boolean): ShopArt {
  const flags = flagTexture(meta.items, tint)
  return {
    meta,
    atlas,
    ids,
    flags,
    missing,
    dispose() {
      atlas.dispose()
      ids.dispose()
      flags.dispose()
    },
  }
}

/** Flat colour blocks, so the generator still shows its shapes before the art is packed. */
function standIn(anisotropy: number): ShopArt {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const g = canvas.getContext('2d')!
  const block = (r: Rect, colour: string) => {
    g.fillStyle = colour
    g.fillRect(r.x, r.y, r.w, r.h)
    return r
  }
  const meta: ShopMeta = {
    atlas: { w: 512, h: 512 },
    sheets: {
      shutter: { ...block({ x: 8, y: 8, w: 128, h: 128 }, '#a5a8aa'), pitch: 5.1, phase: 4 },
      white: block({ x: 144, y: 8, w: 16, h: 16 }, '#ffffff'),
    },
    items: [],
  }
  let n = 0
  const add = (key: string, sheet: string, w: number, h: number, ppm?: number) => {
    const at = { x: 8 + (n % 7) * 72, y: 144 + Math.floor(n / 7) * 72, w, h }
    meta.items.push({ key, id: ++n, sheet, ppm, ...block(at, `hsl(${(n * 67) % 360} 45% 45%)`) })
  }
  add('C1', 'counter', 64, 30)
  for (let i = 1; i <= 8; i++) add(`R1.${i}`, 'rows', 40 + (i % 3) * 12, 36 + (i % 4) * 6, 150)
  add('B1', 'boards', 64, 4, 150)
  for (let i = 1; i <= 6; i++) add(`H${i}`, 'hanging', 12, 50 + (i % 3) * 8)
  for (let i = 1; i <= 3; i++) add(`J${i}`, 'jars', 48, 48)
  for (const key of ['crate', 'carton', 'freezer', 'counter', 'drum', 'sack']) add(key, 'faces', 48, 48)
  for (const key of ['waterpack', 'broom']) add(key, 'items', 32, 56)
  const ids = new T.DataTexture(new Uint8Array(4), 1, 1)
  return art(meta, setup(new T.CanvasTexture(canvas), true, anisotropy), setup(ids, false, 1), {}, true)
}

export async function loadShopArt(anisotropy: number, base = '/shops'): Promise<ShopArt> {
  try {
    const json = async (name: string) => {
      const res = await fetch(`${base}/${name}`, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`${name}: ${res.status}`)
      return res.json()
    }
    const loader = new T.TextureLoader()
    const meta = (await json('shops.json')) as ShopMeta
    const [atlas, ids, tint] = await Promise.all([loader.loadAsync(`${base}/${meta.atlas.file ?? 'atlas.png'}`), loader.loadAsync(`${base}/ids.png`), json('tint.json').catch(() => ({}))])
    return art(meta, setup(atlas, true, anisotropy), setup(ids, false, 1), tint, false)
  } catch (err) {
    console.warn('[shopgen] packed art not found, run npm run shops:pack', err)
    return standIn(anisotropy)
  }
}
