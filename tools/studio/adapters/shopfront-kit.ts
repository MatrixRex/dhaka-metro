// Studio adapter for the modular shop kit (src/shopgen/kit): a row of seeded grocery shops.
import '@fontsource/noto-sans-bengali/400.css'
import '@fontsource/noto-sans-bengali/700.css'
import '@fontsource/noto-sans-bengali/900.css'
import * as T from 'three'
import { registerLiveHandler } from '../../../src/editor/live'
import { buildConfigFolder } from '../../../src/editor/panel'
import { LodController } from '../../../src/lod/controller'
import { buildRow } from '../../../src/shopgen/kit/assemble'
import { centres, planShops, type KitShop } from '../../../src/shopgen/kit/plan'
import { createShopMaterials, MAX_SHOPS } from '../../../src/shopgen/material'
import { loadShopSurfaces } from '../../../src/shopgen/shared'
import { drawSigns, loadSignFonts, type SignAtlas } from '../../../src/shopgen/signs'
import defaults from '../../../src/shopgen/params.json' with { type: 'json' }
import { loadTargetArt } from '../../../src/shopgen/target'
import type { CameraPreset, StudioAdapter } from './types'

export const adapter: StudioAdapter = {
  id: 'shopfront-kit',
  label: 'Grocery kit row',
  group: 'Shopfronts',
  summary: 'Seeded grocery shops assembled from the modular kit',
  cameraMode: 'orbit',

  async mount(stage, panel) {
    // facing: turns the row so the midday sun falls on its front
    const state = { seed: 3, count: 8, facing: -72, lod: 'auto' as 'auto' | 0 | 1, relief: true, wear: 0.6, weather: 0.35 }
    const anisotropy = Math.min(8, stage.renderer.capabilities.getMaxAnisotropy())
    const { art, meta, sponsors } = await loadTargetArt(anisotropy)
    const shared = await loadShopSurfaces(anisotropy)
    await loadSignFonts()
    const materials = createShopMaterials(art, shared)
    // the stage disposes whatever it finds under adapterRoot; these are this adapter's to free
    materials.surface.userData.shared = true
    let params = defaults

    const meshes = [0, 1].map((lod) => {
      const mesh = new T.Mesh(new T.BufferGeometry(), materials.surface)
      mesh.name = `shopfront_kit_LOD${lod}`
      mesh.castShadow = mesh.receiveShadow = true
      mesh.customDepthMaterial = materials.depth
      stage.adapterRoot.add(mesh)
      return mesh
    })

    const lods = new LodController()
    const bounds = new T.Box3()
    const up = new T.Vector3(0, 1, 0)
    const presets: CameraPreset[] = []
    let shops: KitShop[] = []
    let signs: SignAtlas | null = null
    let tris = [0, 0]
    let buildMs = 0
    let level = 0

    const at = (x: number, y: number, z: number): [number, number, number] => new T.Vector3(x, y, z).applyAxisAngle(up, T.MathUtils.degToRad(state.facing)).toArray()
    const register = () => {
      lods.unregister('row')
      lods.register({ id: 'row', lodClass: 'large', levels: meshes, bounds, switchDistances: [params.kitLod1] })
      lods.snapAll()
    }

    const rebuild = () => {
      const start = performance.now()
      shops = planShops(state.seed, state.count)
      signs?.texture.dispose()
      // the only pictures the boards use are the sponsors' goods
      signs = drawSigns(shops.map((s) => s.sign), art.meta, null, sponsors)
      materials.setSigns(signs.texture)
      const angle = T.MathUtils.degToRad(state.facing)
      meshes.forEach((mesh, lod) => {
        mesh.geometry.dispose()
        const g = buildRow(meta, art, shared, shops, signs!.rects, lod as 0 | 1)
        g.rotateY(angle)
        g.computeBoundingBox()
        g.computeBoundingSphere()
        mesh.geometry = g
        tris[lod] = g.index!.count / 3
      })
      buildMs = performance.now() - start
      const x = centres(shops)
      // a lamp's tube is measured along world x, which the turned row no longer follows: a point each
      materials.setLamps(shops.map((s, i) => s.lamps.map((l) => {
        const [lx, ly, lz] = at(l.x + x[i], l.y, l.z)
        return { ...l, x: lx, y: ly, z: lz, len: 0 }
      })))
      materials.setAges(shops.map((s) => s.age))
      materials.setWeather(state.weather)
      materials.setWear(state.wear)
      bounds.copy(meshes[0].geometry.boundingBox!)
      register()

      const total = shops.reduce((sum, s) => sum + s.width, 0)
      const s = Math.max(1, total / 9)
      const first = x[0]
      presets.splice(
        0,
        presets.length,
        { label: 'Front', eye: at(0, 2.2, total * 0.86), target: at(0, 1.9, 0), fov: 40 },
        { label: 'Train 15 m', eye: at(4.5, 8, 12.5), target: at(0, 1.4, 0), fov: 46 },
        { label: 'Train 25 m', eye: at(9, 11, 20), target: at(0, 1.4, 0), fov: 46 },
        { label: 'Street angle', eye: at(-total / 2 - 3, 2, 6), target: at(-total / 2 + 5, 1.5, 0), fov: 45 },
        { label: 'First shop', eye: at(first - 1.2, 1.9, 4.2), target: at(first, 1.5, 0), fov: 45 },
        { label: 'Whole row', eye: at(-9 * s, 10 * s, 18 * s), target: at(0, 1.5, 0), fov: 40 },
      )
      stage.setShadowRange(Math.max(16, total * 0.75))
      stage.refreshViewModes()
    }

    // this kit is lamp-lit by night only: by day the sun and sky do the work
    const apply = (p: typeof defaults) => {
      const lodMoved = p.kitLod1 !== params.kitLod1
      params = p
      materials.apply({ ...p, lampDay: p.lampDay * 0.12 })
      materials.setBounce(p.targetBounce)
      if (lodMoved) register()
    }
    apply(defaults)
    const offLive = registerLiveHandler('shopgen', apply)
    rebuild()

    const pane = panel as unknown as { refresh(): void }
    const change = () => void stage.runBusy('Rebuilding shops…', rebuild)
    const seed = panel.addBinding(state, 'seed', { label: 'Seed', min: 0, max: 9999, step: 1 })
    seed.on('change', change)
    panel.addButton({ title: 'Next seed' }).on('click', () => {
      state.seed = (state.seed + 1) % 10000
      seed.refresh()
    })
    panel.addBinding(state, 'count', { label: 'Shops', min: 1, max: MAX_SHOPS, step: 1 }).on('change', change)
    panel.addBinding(state, 'facing', { label: 'Facing (deg)', min: -180, max: 180, step: 1 }).on('change', change)
    panel.addBinding(state, 'lod', { label: 'LOD', options: { Auto: 'auto', LOD0: 0, LOD1: 1 } })
    panel.addBinding(state, 'relief', { label: 'Surface normals' }).on('change', () => materials.setDetail(state.relief ? 1 : 0))
    panel.addBinding(state, 'wear', { label: 'Edge wear + grime', min: 0, max: 1, step: 0.01 }).on('change', () => materials.setWear(state.wear))
    panel.addBinding(state, 'weather', { label: 'Weathering', min: 0, max: 1, step: 0.01 }).on('change', () => materials.setWeather(state.weather))
    const config = buildConfigFolder(panel, 'shopgen', { expanded: false })

    // for screenshot and timing scripts
    Object.assign(window, {
      __shopKit: {
        set(patch: Partial<typeof state>) {
          Object.assign(state, patch)
          rebuild()
          pane.refresh()
        },
        preset: (i: number) => stage.applyPreset(presets[i]),
        info: () => ({ shops, tris, buildMs, meshes }),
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
      stats: () => `LOD${level} · ${tris[level].toLocaleString()} tris · 1 draw · per shop LOD0 ${Math.round(tris[0] / shops.length)} / LOD1 ${Math.round(tris[1] / shops.length)} · built in ${buildMs.toFixed(0)} ms`,
      dispose() {
        delete (window as { __shopKit?: unknown }).__shopKit
        offLive()
        config.dispose()
        lods.dispose()
        signs?.texture.dispose()
        for (const mesh of meshes) mesh.geometry.dispose()
        materials.dispose()
        art.dispose()
        shared.dispose()
      },
    }
  },
}
