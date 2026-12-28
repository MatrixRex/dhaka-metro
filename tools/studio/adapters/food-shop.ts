// The Studio view of a hand-laid food shop, with its target picture to compare against.
import * as T from 'three'
import { registerLiveHandler } from '../../../src/editor/live'
import { buildConfigFolder } from '../../../src/editor/panel'
import { LodController } from '../../../src/lod/controller'
import { createShopMaterials } from '../../../src/shopgen/material'
import { loadShopSurfaces } from '../../../src/shopgen/shared'
import { drawSigns, loadSignFonts } from '../../../src/shopgen/signs'
import defaults from '../../../src/shopgen/params.json' with { type: 'json' }
import type { ShopArt } from '../../../src/shopgen/assets'
import type { SignRect } from '../../../src/shopgen/kit/assemble'
import type { TargetMeta } from '../../../src/shopgen/kit/ctx'
import type { Lamp, SignPlan } from '../../../src/shopgen/layout'
import type { ShopSurfaces } from '../../../src/shopgen/shared'
import { loadTargetArt } from '../../../src/shopgen/target'
import type { CameraPreset, StudioAdapter } from './types'

export interface FoodShop {
  id: string
  label: string
  /** the target picture's address */
  picture: string
  sign: SignPlan
  lamps: Lamp[]
  view: { height: number; distance: number; fov: number; aspect: number }
  build(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, rect: SignRect, lod: 0 | 1): T.BufferGeometry
}

export const foodShopView = (shop: FoodShop): StudioAdapter => ({
  id: shop.id,
  label: shop.label,
  group: 'Shopfronts',
  summary: 'One shop laid by hand from the target picture, with overlay comparison',
  cameraMode: 'orbit',

  async mount(stage, panel) {
    // facing: turns the shop so the midday sun falls on its front
    const state = { facing: -72, compare: 'off' as 'off' | 'overlay' | 'side', opacity: 0.5, lod: 'auto' as 'auto' | 0 | 1, relief: true, wear: 0.6 }
    const { art, meta } = await loadTargetArt(Math.min(8, stage.renderer.capabilities.getMaxAnisotropy()), '/shops/food', false)
    await loadSignFonts()
    const shared = await loadShopSurfaces(Math.min(8, stage.renderer.capabilities.getMaxAnisotropy()))
    const materials = createShopMaterials(art, shared)
    materials.surface.userData.shared = true
    const signs = drawSigns([shop.sign], art.meta, null)
    materials.setSigns(signs.texture)
    const cloth = await new T.TextureLoader().loadAsync('/shops/food/tarp-normal.webp')
    cloth.anisotropy = Math.min(8, stage.renderer.capabilities.getMaxAnisotropy())
    materials.setCloth(cloth)
    // this shop is lamp-lit by night only: by day the sun and sky do the work
    const apply = (p: typeof defaults) => {
      materials.apply({ ...p, lampDay: p.lampDay * 0.12 })
      materials.setBounce(p.targetBounce)
    }
    apply(defaults)
    materials.setWeather(0.25)
    const offLive = registerLiveHandler('shopgen', apply)

    const geometries = [0, 1].map((lod) => shop.build(meta, art, shared, signs.rects[0], lod as 0 | 1))
    const tris = geometries.map((g) => g.index!.count / 3)
    const meshes = geometries.map((g, lod) => {
      const mesh = new T.Mesh(g, materials.surface)
      mesh.name = `${shop.id}_LOD${lod}`
      mesh.castShadow = mesh.receiveShadow = true
      mesh.customDepthMaterial = materials.depth
      stage.adapterRoot.add(mesh)
      return mesh
    })

    const lods = new LodController()
    const bounds = new T.Box3()
    const presets: CameraPreset[] = []
    let turned = 0
    const up = new T.Vector3(0, 1, 0)
    const at = (x: number, y: number, z: number): [number, number, number] => new T.Vector3(x, y, z).applyAxisAngle(up, turned).toArray()
    const face = () => {
      const next = T.MathUtils.degToRad(state.facing)
      for (const g of geometries) {
        g.rotateY(next - turned)
        g.computeBoundingBox()
        g.computeBoundingSphere()
      }
      turned = next
      materials.setLamps([shop.lamps.map((l) => ({ ...l, ...(([x, y, z]) => ({ x, y, z }))(at(l.x, l.y, l.z)) }))])
      bounds.copy(geometries[0].boundingBox!)
      lods.unregister('shop')
      lods.register({ id: 'shop', lodClass: 'large', levels: meshes, bounds })
      lods.snapAll()
      const h = shop.view.height
      presets.splice(
        0,
        presets.length,
        { label: 'Reference', eye: at(0, h, shop.view.distance), target: at(0, h, 0), fov: shop.view.fov },
        { label: 'Street angle', eye: at(-3.9, 1.6, 4.3), target: at(0, 1.55, -0.1), fov: 45 },
        { label: 'Other side', eye: at(4.2, 1.9, 3.8), target: at(0, 1.5, -0.1), fov: 45 },
        { label: 'Food', eye: at(0.3, 2.6, 2.9), target: at(0, 0.75, 0), fov: 45 },
        { label: 'Train 15 m', eye: at(4.5, 8, 12.5), target: at(0, 1.2, 0), fov: 22 },
        { label: 'Awning', eye: at(1.5, 1.2, 3), target: at(0.2, 2.7, 0.2), fov: 45 },
        { label: 'Far', eye: at(-9, 8, 14), target: at(0, 1.5, 0), fov: 30 },
      )
      stage.setShadowRange(16)
      stage.refreshViewModes()
    }
    face()

    // the picture over the viewport, or beside it
    const host = stage.renderer.domElement.parentElement!
    const picture = document.createElement('img')
    picture.src = shop.picture
    picture.alt = 'Target picture'
    Object.assign(picture.style, { position: 'absolute', top: '0', pointerEvents: 'none', zIndex: '1', display: 'none' })
    host.appendChild(picture)
    // side by side the viewport is narrow: widen the Reference view until the whole picture is in it
    const fit = () => {
      const half = Math.tan(T.MathUtils.degToRad(shop.view.fov / 2))
      const wider = state.compare === 'side' ? Math.max(1, shop.view.aspect / stage.camera.aspect) : 1
      presets[0].fov = T.MathUtils.radToDeg(2 * Math.atan(half * wider))
    }
    const compare = () => {
      stage.setViewLeft(state.compare === 'side' ? 0.5 : 0)
      const over = state.compare === 'overlay'
      // overlaid, it matches the Reference camera: full height, centred
      fit()
      Object.assign(picture.style, {
        display: state.compare === 'off' ? 'none' : 'block',
        height: '100%',
        width: over ? 'auto' : '50%',
        left: over ? '50%' : '0',
        transform: over ? 'translateX(-50%)' : 'none',
        objectFit: 'contain',
        maxWidth: 'none',
        opacity: over ? String(state.opacity) : '1',
      })
    }
    compare()

    panel.addBinding(state, 'compare', { label: 'Target picture', options: { Off: 'off', Overlay: 'overlay', 'Side by side': 'side' } }).on('change', () => {
      compare()
      if (state.compare !== 'off') stage.applyPreset(presets[0])
    })
    panel.addBinding(state, 'opacity', { label: 'Overlay opacity', min: 0, max: 1, step: 0.01 }).on('change', compare)
    panel.addBinding(state, 'facing', { label: 'Facing (deg)', min: -180, max: 180, step: 1 }).on('change', () => {
      face()
      fit()
      stage.applyPreset(presets[0])
    })
    panel.addBinding(state, 'lod', { label: 'LOD', options: { Auto: 'auto', LOD0: 0, LOD1: 1 } })
    panel.addBinding(state, 'relief', { label: 'Surface normals' }).on('change', () => materials.setDetail(state.relief ? 1 : 0))
    panel.addBinding(state, 'wear', { label: 'Edge wear + grime', min: 0, max: 1, step: 0.01 }).on('change', () => materials.setWear(state.wear))
    const config = buildConfigFolder(panel, 'shopgen', { expanded: false })

    let level = 0
    const pane = panel as unknown as { refresh(): void }
    // for screenshot scripts
    Object.assign(window, {
      __shopFood: {
        set(patch: Partial<typeof state>) {
          Object.assign(state, patch)
          materials.setDetail(state.relief ? 1 : 0)
          materials.setWear(state.wear)
          face()
          compare()
          pane.refresh()
        },
        preset: (i: number) => stage.applyPreset(presets[i]),
      },
    })

    return {
      presets,
      update(dt) {
        if (state.lod === 'auto') {
          lods.update(stage.camera, undefined, dt)
          level = meshes[0].visible ? 0 : 1
        } else {
          level = state.lod
          meshes.forEach((m, i) => (m.visible = i === level))
        }
      },
      stats: () => `LOD${level} · ${tris[level].toLocaleString()} tris · 1 draw · LOD0 ${tris[0]} / LOD1 ${tris[1]}`,
      dispose() {
        delete (window as { __shopFood?: unknown }).__shopFood
        picture.remove()
        stage.setViewLeft(0)
        offLive()
        config.dispose()
        lods.dispose()
        for (const g of geometries) g.dispose()
        materials.dispose()
        signs.texture.dispose()
        cloth.dispose()
        art.dispose()
        shared.dispose()
      },
    }
  },
})
