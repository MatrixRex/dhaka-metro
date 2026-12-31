// What the page holds for the kit's buildings: each atlas's art, its drawn boards and its material, and what the
// worker must be told of them.
import '@fontsource/noto-sans-bengali/400.css'
import '@fontsource/noto-sans-bengali/700.css'
import '@fontsource/noto-sans-bengali/900.css'
import * as T from 'three'
import { createShopMaterials } from '../../shopgen/material'
import defaults from '../../shopgen/params.json' with { type: 'json' }
import { loadShopSurfaces } from '../../shopgen/shared'
import { drawSigns, loadSignFonts } from '../../shopgen/signs'
import { loadTargetArt } from '../../shopgen/target'
import { assetUrl } from '../../assets'
import { spotless } from '../../spotless'
import { SHOP_KITS } from '../shops'
import type { Trade } from '../types'
import type { AtlasInfo } from './protocol'
import { signPool } from './signpool.ts'

/** Sharpest the boards are drawn, pixels a metre: they are read from the train, not from the footpath. */
const PPM = 130

export async function loadKitAssets(renderer: T.WebGLRenderer) {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const url = (path: string) => assetUrl('.' + path)
  const shared = await loadShopSurfaces(anisotropy)
  await loadSignFonts()
  const image = (path: string) => new T.ImageLoader().loadAsync(url(path))
  // every atlas starts as variants of age: a shop's unit picks one
  const ages = Array.from({ length: 16 }, (_, i) => ({ wear: 0.6 + ((i * 7) % 10) / 12, weather: 0.5 + ((i * 3) % 11) / 10 }))
  const loaded = await Promise.all(
    (Object.keys(SHOP_KITS) as Trade[]).map(async (trade) => {
      const kit = SHOP_KITS[trade]
      const { art, meta, sponsors } = await loadTargetArt(anisotropy, kit.atlas, kit.atlas === '/shops/target')
      const brands = kit.sponsors ? await image(kit.sponsors) : sponsors
      const pool = signPool(trade)
      const signs = drawSigns(pool, art.meta, null, brands, kit.dishes ? { image: art.atlas.image as CanvasImageSource, items: meta.items } : null, PPM)
      const materials = createShopMaterials(art, shared, true)
      if (kit.cloth) {
        const cloth = await new T.TextureLoader().loadAsync(url(kit.cloth))
        cloth.anisotropy = anisotropy
        materials.setCloth(cloth)
      }
      materials.setSigns(signs.texture)
      materials.setAges(ages)
      materials.setWeather(0.35)
      materials.setWear(0.6)
      materials.setBounce(defaults.targetBounce)
      materials.apply({ ...defaults, lampDay: defaults.lampDay * 0.12 })
      spotless(materials.surface)
      const info: AtlasInfo = { atlas: kit.atlas, trade, art: art.meta, meta, rects: signs.rects }
      return { info, material: materials.surface }
    }),
  )
  return {
    materials: Object.fromEntries(loaded.map((l) => [l.info.atlas, l.material])) as Record<string, T.Material>,
    atlases: loaded.map((l) => l.info),
    surfaces: shared.layers,
  }
}
export type KitAssets = Awaited<ReturnType<typeof loadKitAssets>>
