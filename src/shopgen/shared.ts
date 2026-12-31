// What every shop type shares (scripts/shops/surfaces.py): tiling surfaces as texture arrays, and the grunge masks.
import { assetUrl } from '../assets'
import * as T from 'three'

export type SurfaceName = 'plaster' | 'brick' | 'tin' | 'redwood' | 'timber' | 'planks'

export interface ShopSurfaces {
  colour: T.DataArrayTexture
  /** red and green the tilt, blue the roughness */
  relief: T.DataArrayTexture
  grunge: T.Texture
  /** each layer's place in the arrays and the metres one repeat covers */
  layers: Record<SurfaceName, { layer: number; w: number; h: number }>
  dispose(): void
}

export async function loadShopSurfaces(anisotropy: number, base = '/shops/shared'): Promise<ShopSurfaces> {
  // each file by its own address, so the single-file build's embedded copy is found
  const at = (name: string) => assetUrl(`.${base}/${name}`)
  const res = await fetch(at('surfaces.json'), { cache: 'no-cache' })
  if (!res.ok) throw new Error(`shop surfaces are not packed (npm run shops:pack): ${res.status}`)
  const layers = (await res.json()) as ShopSurfaces['layers']
  const count = Object.keys(layers).length

  // the tiles are stacked top to bottom, which is the order an array's layers lie in memory
  const array = async (file: string, space: T.ColorSpace) => {
    const image = await new T.ImageLoader().loadAsync(at(file))
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0)
    const data = new Uint8Array(context.getImageData(0, 0, image.width, image.height).data.buffer)
    const tex = new T.DataArrayTexture(data, image.width, image.height / count, count)
    tex.colorSpace = space
    tex.wrapS = tex.wrapT = T.RepeatWrapping
    tex.magFilter = T.LinearFilter
    tex.minFilter = T.LinearMipmapLinearFilter
    tex.generateMipmaps = true
    tex.anisotropy = anisotropy
    tex.needsUpdate = true
    return tex
  }
  const [colour, relief, grunge] = await Promise.all([
    array('surf-color.webp', T.SRGBColorSpace),
    array('surf-normal.webp', T.NoColorSpace),
    new T.TextureLoader().loadAsync(at('grunge.webp')),
  ])
  grunge.wrapS = grunge.wrapT = T.RepeatWrapping
  grunge.anisotropy = anisotropy

  return {
    colour,
    relief,
    grunge,
    layers,
    dispose() {
      colour.dispose()
      relief.dispose()
      grunge.dispose()
    },
  }
}
