// The Studio view of whole buildings assembled from the kit: a demo street, or one building to inspect.
import '@fontsource/noto-sans-bengali/400.css'
import '@fontsource/noto-sans-bengali/700.css'
import '@fontsource/noto-sans-bengali/900.css'
import * as T from 'three'
import { ATLASES, buildBuilding, createLayer, shopsOf, signsOf, type Layers } from '../../../src/buildingkit/assemble'
import { blockShape, planBlock, planBuilding, type BlockOverrides, type PlanInput } from '../../../src/buildingkit/plan'
import { SHOP_KITS } from '../../../src/buildingkit/shops'
import type { BuildingPlan, BuildingType, Setback } from '../../../src/buildingkit/types'
import { registerLiveHandler } from '../../../src/editor/live'
import { buildConfigFolder } from '../../../src/editor/panel'
import { turnShops } from '../../../src/shopgen/build'
import { createShopMaterials } from '../../../src/shopgen/material'
import defaults from '../../../src/shopgen/params.json' with { type: 'json' }
import { loadShopSurfaces } from '../../../src/shopgen/shared'
import { drawSigns, loadSignFonts, type SignAtlas } from '../../../src/shopgen/signs'
import { loadTargetArt } from '../../../src/shopgen/target'
import type { CameraPreset, StudioAdapter } from './types'

export const adapter: StudioAdapter = {
  id: 'building-kit',
  label: 'Buildings',
  group: 'Building kit',
  summary: 'Whole buildings assembled from the kit',
  cameraMode: 'orbit',

  async mount(stage, panel) {
    const state = {
      seed: 3,
      view: 'block' as 'block' | 'single',
      type: 'mixed' as BuildingType,
      shape: 'rect' as 'rect' | 'u' | 'l',
      width: 14,
      depth: 11,
      setback: 'auto' as 'auto' | Setback,
      raised: 'auto' as 'auto' | 'yes' | 'no',
      ramp: 'auto' as 'auto' | 'yes' | 'no',
      floors: -1,
      lod: 'auto' as 'auto' | 0 | 1,
      // turns the street so the midday sun falls on its fronts
      facing: -40,
      wear: 0.6,
      weather: 0.35,
    }
    const anisotropy = Math.min(8, stage.renderer.capabilities.getMaxAnisotropy())
    const shared = await loadShopSurfaces(anisotropy)
    await loadSignFonts()
    const kits = Object.values(SHOP_KITS)
    const image = (url: string) => new T.ImageLoader().loadAsync(url)

    // one atlas, one material, one sign picture and one mesh a level of detail
    const groups = [new T.Group(), new T.Group()]
    groups.forEach((g, lod) => {
      g.name = `building-kit_LOD${lod}`
      stage.adapterRoot.add(g)
    })
    const atlases = await Promise.all(
      ATLASES.map(async (atlas) => {
        const own = kits.filter((k) => k.atlas === atlas)
        const { art, meta, sponsors } = await loadTargetArt(anisotropy, atlas, atlas === '/shops/target')
        const brandUrl = own.find((k) => k.sponsors)?.sponsors
        const brands = brandUrl ? await image(brandUrl) : sponsors
        const materials = createShopMaterials(art, shared)
        // the stage disposes whatever it finds under adapterRoot; these are this adapter's to free
        materials.surface.userData.shared = true
        const clothUrl = own.find((k) => k.cloth)?.cloth
        const cloth = clothUrl ? await new T.TextureLoader().loadAsync(clothUrl) : null
        if (cloth) {
          cloth.anisotropy = anisotropy
          materials.setCloth(cloth)
        }
        const meshes = groups.map((group, lod) => {
          const mesh = new T.Mesh(new T.BufferGeometry(), materials.surface)
          mesh.name = `building-kit${atlas.replaceAll('/', '_')}_LOD${lod}`
          mesh.castShadow = mesh.receiveShadow = true
          mesh.customDepthMaterial = materials.depth
          group.add(mesh)
          return mesh
        })
        return { atlas, art, meta, brands, dishes: own.some((k) => k.dishes) ? { image: art.atlas.image as CanvasImageSource, items: meta.items } : null, materials, cloth, meshes, signs: null as SignAtlas | null }
      }),
    )

    // the road and its kerb, so the setbacks can be read
    const street = new T.Group()
    stage.adapterRoot.add(street)
    const slab = (z0: number, z1: number, h: number, colour: number) => {
      const mesh = new T.Mesh(new T.BoxGeometry(220, h, z1 - z0), new T.MeshStandardMaterial({ color: colour, roughness: 0.95 }))
      mesh.position.set(0, h / 2 - 0.01, (z0 + z1) / 2)
      mesh.receiveShadow = true
      street.add(mesh)
    }
    slab(0.25, 0.45, 0.14, 0xb9b4a8)
    slab(0.45, 10, 0.03, 0x37383a)

    const up = new T.Vector3(0, 1, 0)
    const presets: CameraPreset[] = []
    const bounds = new T.Box3()
    let plans: BuildingPlan[] = []
    let tris = [0, 0]
    let buildMs = 0
    let level = 0
    let shopCount = 0
    let params = defaults

    const at = (x: number, y: number, z: number): [number, number, number] => new T.Vector3(x, y, z).applyAxisAngle(up, T.MathUtils.degToRad(state.facing)).toArray()

    const planned = (): BuildingPlan[] => {
      const flag = (v: 'auto' | 'yes' | 'no') => (v === 'auto' ? undefined : v === 'yes')
      const overrides: BlockOverrides = {
        setback: state.setback === 'auto' ? undefined : state.setback,
        raised: flag(state.raised),
        ramp: flag(state.ramp),
        floors: state.floors < 0 ? undefined : state.floors,
      }
      if (state.view === 'block') return planBlock(state.seed, overrides)
      const input: PlanInput = { seed: state.seed, type: state.type, footprint: blockShape(state.shape, 0, state.width, state.depth), streetDir: { x: 0, z: 1 }, ...overrides }
      const { offset } = planBuilding(input)
      return [planBuilding({ ...input, offset, footprint: blockShape(state.shape, 0, state.width, state.depth, -offset) })]
    }

    const rebuild = () => {
      const start = performance.now()
      plans = planned()
      shopCount = shopsOf(plans).length
      const boards = signsOf(plans)
      const angle = T.MathUtils.degToRad(state.facing)
      for (const a of atlases) {
        a.signs?.texture.dispose()
        a.signs = drawSigns(boards.get(a.atlas)!, a.art.meta, null, a.brands, a.dishes)
        a.materials.setSigns(a.signs.texture)
      }
      bounds.makeEmpty()
      for (const lod of [0, 1] as const) {
        const layers: Layers = new Map(atlases.map((a) => [a.atlas, createLayer(a.atlas, a.art, a.meta, shared, lod, a.signs!.rects)]))
        for (const plan of plans) buildBuilding(plan, { x: 0, z: 0 }, layers, lod)
        tris[lod] = 0
        for (const a of atlases) {
          const layer = layers.get(a.atlas)!
          const mesh = a.meshes[lod]
          mesh.geometry.dispose()
          mesh.visible = layer.used
          if (!layer.used) {
            mesh.geometry = new T.BufferGeometry()
            continue
          }
          const g = layer.b.build()
          turnShops(g, angle)
          g.computeBoundingBox()
          g.computeBoundingSphere()
          mesh.geometry = g
          tris[lod] += g.index!.count / 3
          bounds.union(g.boundingBox!)
          if (lod) continue
          a.materials.setLamps(layer.lamps.map((lamps) => lamps.map((l) => {
            const [x, y, z] = at(l.x, l.y, l.z)
            return { ...l, x, y, z, len: state.facing ? 0 : l.len }
          })))
          a.materials.setAges(layer.ages)
          a.materials.setWeather(state.weather)
          a.materials.setWear(state.wear)
        }
      }
      street.rotation.y = angle
      buildMs = performance.now() - start
      frame()
    }

    const frame = () => {
      const all = plans.flatMap((p) => p.footprint)
      const x0 = Math.min(...all.map((p) => p.x))
      const x1 = Math.max(...all.map((p) => p.x))
      const w = x1 - x0
      const mid = (x0 + x1) / 2
      const s = Math.max(0.3, w / 80)
      // the first building that has shops, for the close views
      const near = plans.find((p) => p.edges.some((e) => e.role === 'street' && e.bays.some((b) => b.kind === 'shop'))) ?? plans[0]
      const nx = near.footprint.reduce((sum, p) => sum + p.x, 0) / near.footprint.length
      presets.splice(
        0,
        presets.length,
        { label: 'Street front', eye: at(mid, 14 * s + 4, 62 * s + 8), target: at(mid, 6, -6), fov: 45 },
        { label: 'Train 25 m', eye: at(mid + 16 * s, 24, 30), target: at(mid - 2, 4, -8), fov: 46 },
        { label: 'Street angle', eye: at(x0 - 8, 3.2, 9), target: at(x0 + 18, 4, -5), fov: 55 },
        { label: 'Shop fronts', eye: at(nx + 5, 3.5, 12), target: at(nx, 2.6, -2), fov: 45 },
        { label: 'Whole block', eye: at(mid - 40 * s - 8, 45 * s + 12, 45 * s + 12), target: at(mid, 2, -10), fov: 45 },
        { label: 'From behind', eye: at(mid + 20 * s + 6, 24 * s + 10, -55 * s - 16), target: at(mid, 4, -10), fov: 46 },
        { label: 'Down the gaps', eye: at(mid + 6, 45 * s + 14, 12), target: at(mid, 0, -10), fov: 50 },
      )
      stage.setShadowRange(Math.max(24, w * 0.7))
      stage.refreshViewModes()
    }

    // this kit is lamp-lit by night only: by day the sun and sky do the work
    const apply = (p: typeof defaults) => {
      params = p
      for (const a of atlases) {
        a.materials.apply({ ...p, lampDay: p.lampDay * 0.12 })
        a.materials.setBounce(p.targetBounce)
      }
    }
    apply(defaults)
    const offLive = registerLiveHandler('shopgen', apply)
    rebuild()

    const pane = panel as unknown as { refresh(): void }
    const change = () => void stage.runBusy('Building…', rebuild)
    const bind = <K extends keyof typeof state>(key: K, options: Record<string, unknown>) => panel.addBinding(state, key, options).on('change', change)
    const seed = panel.addBinding(state, 'seed', { label: 'Seed', min: 0, max: 9999, step: 1 })
    seed.on('change', change)
    panel.addButton({ title: 'Next seed' }).on('click', () => {
      state.seed = (state.seed + 1) % 10000
      seed.refresh()
    })
    bind('view', { label: 'View', options: { 'Demo street': 'block', 'One building': 'single' } })
    bind('type', { label: 'Type (one)', options: { Strip: 'strip', Shophouse: 'shophouse', Mixed: 'mixed', Market: 'market', Residential: 'residential', Office: 'office' } })
    bind('shape', { label: 'Shape (one)', options: { Rectangle: 'rect', U: 'u', L: 'l' } })
    bind('width', { label: 'Width (one)', min: 4, max: 36, step: 0.5 })
    bind('depth', { label: 'Depth (one)', min: 4, max: 24, step: 0.5 })
    bind('setback', { label: 'Setback', options: { Auto: 'auto', Kerb: 'kerb', 'A little back': 'back', 'Wall and gate': 'wall' } })
    bind('raised', { label: 'Raised floor', options: { Auto: 'auto', Yes: 'yes', No: 'no' } })
    bind('ramp', { label: 'Parking ramp', options: { Auto: 'auto', Yes: 'yes', No: 'no' } })
    bind('floors', { label: 'Upper floors (-1 auto)', min: -1, max: 8, step: 1 })
    bind('facing', { label: 'Facing (deg)', min: -180, max: 180, step: 1 })
    panel.addBinding(state, 'lod', { label: 'LOD', options: { Auto: 'auto', LOD0: 0, LOD1: 1 } })
    panel.addBinding(state, 'wear', { label: 'Edge wear + grime', min: 0, max: 1, step: 0.01 }).on('change', () => atlases.forEach((a) => a.materials.setWear(state.wear)))
    panel.addBinding(state, 'weather', { label: 'Weathering', min: 0, max: 1, step: 0.01 }).on('change', () => atlases.forEach((a) => a.materials.setWeather(state.weather)))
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
        info: () => ({ plans, tris, buildMs, shops: shopCount }),
      },
    })

    return {
      presets,
      update() {
        // by the camera's distance to the block; the game will pick per building
        level = state.lod === 'auto' ? (bounds.distanceToPoint(stage.camera.position) > params.kitLod1 ? 1 : 0) : state.lod
        groups.forEach((g, i) => (g.visible = i === level))
      },
      stats: () => `LOD${level} · ${tris[level].toLocaleString()} tris · ${atlases.filter((a) => a.meshes[level].visible).length} draws · ${plans.length} buildings, ${shopCount} shops · built in ${buildMs.toFixed(0)} ms`,
      dispose() {
        delete (window as { __shopKit?: unknown }).__shopKit
        offLive()
        config.dispose()
        for (const a of atlases) {
          a.signs?.texture.dispose()
          for (const mesh of a.meshes) mesh.geometry.dispose()
          a.materials.dispose()
          a.cloth?.dispose()
          a.art.dispose()
        }
        shared.dispose()
      },
    }
  },
}
