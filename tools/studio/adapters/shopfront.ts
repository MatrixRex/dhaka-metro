// Studio adapter for the shopfront generator (src/shopgen).
import '@fontsource/noto-sans-bengali/400.css'
import '@fontsource/noto-sans-bengali/700.css'
import '@fontsource/noto-sans-bengali/900.css'
import * as T from 'three'
import { registerLiveHandler } from '../../../src/editor/live'
import { buildConfigFolder } from '../../../src/editor/panel'
import { LodController } from '../../../src/lod/controller'
import { loadShopArt } from '../../../src/shopgen/assets'
import { buildShops, centresOf, signsOf } from '../../../src/shopgen/build'
import { planRow, planShop, type Awning, type ShopPlan, type ShopState } from '../../../src/shopgen/layout'
import { createShopMaterials } from '../../../src/shopgen/material'
import { drawSigns, loadSignFonts, type SignAtlas } from '../../../src/shopgen/signs'
import type { CameraPreset, StudioAdapter } from './types'


export const adapter: StudioAdapter = {
  id: 'shopfront',
  label: 'Grocery generator',
  group: 'Shopfronts',
  summary: 'Layered grocery shopfronts with lamps and signboards, single or in a row',
  cameraMode: 'orbit',

  async mount(stage, panel) {
    const state = {
      seed: 7,
      width: 3,
      state: 'open' as ShopState,
      awning: 'auto' as Awning | 'auto',
      weather: 0.6,
      row: false,
      count: 6,
      mix: true,
      lod: 'auto' as 'auto' | 0 | 1,
      person: true,
    }
    const art = await loadShopArt(Math.min(8, stage.renderer.capabilities.getMaxAnisotropy()))
    await loadSignFonts()
    const materials = createShopMaterials(art)
    // the stage disposes whatever it finds under adapterRoot; these are this adapter's to free
    materials.surface.userData.shared = true
    const offLive = registerLiveHandler('shopgen', (p) => materials.apply(p))

    const root = new T.Group()
    stage.adapterRoot.add(root)
    const meshes = [0, 1].map((lod) => {
      const mesh = new T.Mesh(new T.BufferGeometry(), materials.surface)
      mesh.name = `shopfront_LOD${lod}`
      mesh.castShadow = mesh.receiveShadow = true
      mesh.customDepthMaterial = materials.depth
      root.add(mesh)
      return mesh
    })
    const person = stage.makePerson(1.7)
    root.add(person)

    const lods = new LodController()
    const bounds = new T.Box3()
    let signs: SignAtlas | null = null
    let total = 3
    let tris = [0, 0]
    let level = 0
    let plans: ShopPlan[] = []

    const rebuild = () => {
      const input = { seed: state.seed, width: state.width, state: state.state, awning: state.awning, catalogue: art.meta.items }
      plans = state.row ? planRow({ ...input, count: state.count, mix: state.mix }) : [planShop(input)]
      total = plans.reduce((sum, p) => sum + p.width, 0)
      signs?.texture.dispose()
      signs = drawSigns(signsOf(plans), art.meta, art.atlas.image as CanvasImageSource)
      materials.setSigns(signs.texture)
      const centres = centresOf(plans)
      materials.setLamps(plans.map((p, i) => (p.state === 'closed' ? [] : p.lamps.map((l) => ({ ...l, x: l.x + centres[i] })))))
      materials.setWeather(state.weather)
      meshes.forEach((mesh, lod) => {
        mesh.geometry.dispose()
        mesh.geometry = buildShops(art.meta, plans, signs!.rects, lod as 0 | 1)
        tris[lod] = mesh.geometry.index!.count / 3
      })
      person.position.set(-total / 2 - 0.9, 0, 0.6)
      bounds.copy(meshes[0].geometry.boundingBox!)
      lods.unregister('shops')
      lods.register({ id: 'shops', lodClass: 'large', levels: meshes, bounds })
      lods.snapAll()
      stage.setShadowRange(Math.max(16, total * 1.3))
      stage.refreshViewModes()
    }

    const presets = (): CameraPreset[] => {
      // far enough back for the whole frontage in a wide view
      const fit = Math.max(1, total / 4.6)
      const s = Math.SQRT1_2
      const first = plans[0]
      const x = centresOf(plans)[0]
      const board = first.signs[0]
      return [
        { label: 'Front', eye: [0, 1.9, 7.4 * fit], target: [0, 2.05, 0], fov: 40 },
        { label: 'Street angle', eye: [-6.4 * fit * s, 1.6, 6.4 * fit * s], target: [0, 1.85, -0.2], fov: 45 },
        { label: 'Train window', eye: [-9 * fit, 9 * Math.sqrt(fit), 13 * fit], target: [0, 1.7, 0], fov: 30 },
        { label: 'Counter', eye: [x - 0.9, 1.75, 2.1], target: [x - 0.15, 1.15, -0.35], fov: 45 },
        { label: 'Signboard', eye: [x + board.x - 0.5, 2.7, 3.2], target: [x + board.x, board.y + board.h * 0.6, 0], fov: 40 },
        // the boards of a row, filling the view
        { label: 'All signs', eye: [0, 3.55, total * 0.72], target: [0, 3.5, 0], fov: 40 },
      ]
    }
    rebuild()
    const list = presets()
    const refit = () => list.splice(0, list.length, ...presets())
    // for tools/studio/verify-shopfront.mjs
    const hook = {
      set(patch: Partial<typeof state>) {
        Object.assign(state, patch)
        rebuild()
        refit()
        pane.refresh()
      },
      preset: (i: number) => stage.applyPreset(list[i]),
    }
    Object.assign(window, { __shopfront: hook })

    const change = () => void stage.runBusy('Rebuilding shopfront…', () => {
      rebuild()
      refit()
    })
    const seed = panel.addBinding(state, 'seed', { label: 'Seed', min: 0, max: 9999, step: 1 })
    seed.on('change', change)
    panel.addButton({ title: 'Random seed' }).on('click', () => {
      state.seed = Math.floor(Math.random() * 9999)
      seed.refresh()
    })
    panel.addBinding(state, 'width', { label: 'Width (m)', min: 2, max: 4, step: 0.1 }).on('change', change)
    panel.addBinding(state, 'state', { label: 'State', options: { Open: 'open', 'Half shutter': 'half', Closed: 'closed' } }).on('change', change)
    panel.addBinding(state, 'awning', { label: 'Awning', options: { 'By seed': 'auto', None: 'none', Tin: 'tin', Fascia: 'fascia' } }).on('change', change)
    panel.addBinding(state, 'weather', { label: 'Weathering', min: 0, max: 1, step: 0.01 }).on('change', () => materials.setWeather(state.weather))
    panel.addBinding(state, 'row', { label: 'Row' }).on('change', () => void stage.runBusy('Rebuilding shopfront…', () => {
      rebuild()
      refit()
      stage.applyPreset(list[0])
    }))
    panel.addBinding(state, 'count', { label: 'Row units', min: 2, max: 12, step: 1 }).on('change', change)
    panel.addBinding(state, 'mix', { label: 'Row mixes states' }).on('change', change)
    panel.addBinding(state, 'lod', { label: 'LOD', options: { Auto: 'auto', LOD0: 0, LOD1: 1 } })
    panel.addBinding(state, 'person', { label: '1.7 m person' }).on('change', () => (person.visible = state.person))
    const config = buildConfigFolder(panel, 'shopgen', { expanded: false })
    const pane = panel as unknown as { refresh(): void }

    return {
      presets: list,
      update(dt) {
        if (state.lod === 'auto') {
          lods.update(stage.camera, undefined, dt)
          level = meshes[0].visible ? 0 : 1
        } else {
          level = state.lod
          meshes.forEach((m, i) => (m.visible = i === level))
        }
      },
      stats() {
        const units = plans.length
        return `LOD${level} · ${tris[level].toLocaleString()} tris · 1 draw · per unit LOD0 ${Math.round(tris[0] / units)} / LOD1 ${Math.round(tris[1] / units)}${art.missing ? ' · ART NOT PACKED' : ''}`
      },
      dispose() {
        delete (window as { __shopfront?: unknown }).__shopfront
        offLive()
        config.dispose()
        lods.dispose()
        signs?.texture.dispose()
        for (const mesh of meshes) mesh.geometry.dispose()
        materials.dispose()
        art.dispose()
      },
    }
  },
}
