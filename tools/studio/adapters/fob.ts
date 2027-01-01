// Studio Workbench adapter for pedestrian foot overbridges & stairs (src/fobgen/index.ts).
import * as T from 'three'
import { createBuildingMaterials } from '../../../src/buildinggen/materials'
import { createBuildingTextures, loadBuildingMaps } from '../../../src/buildinggen/textures'
import {
  buildOverbridge,
  makeOverbridgeMesh,
  type Overbridge,
  type OverbridgeSpec,
  type Stairs,
} from '../../../src/fobgen/index'
import type { CameraPreset, StudioAdapter } from './types'

type ShapeMode = 'straight' | 'x'
type XStairsMode = 'one' | 'two'
type DetailLod = 'LOD0' | 'LOD1' | 'LOD2'

const STAIRS_OPTIONS: { text: string; value: Stairs }[] = [
  { text: 'Back (-Z)', value: 'back' },
  { text: 'Forward (+Z)', value: 'forward' },
  { text: 'Both', value: 'both' },
  { text: 'Ahead', value: 'ahead' },
  { text: 'None', value: 'none' },
]

let mapsPromise: Promise<void> | null = null
function ensureBuildingMaps(textures: ReturnType<typeof createBuildingTextures>) {
  textures.albedo.userData.shared = true
  textures.normal.userData.shared = true
  if (!mapsPromise) {
    mapsPromise = loadBuildingMaps(textures, (name) => `/buildings/${name}.png`).catch((err) => {
      mapsPromise = null
      throw err
    })
  }
  return mapsPromise
}

export const adapter: StudioAdapter = {
  id: 'fob',
  label: 'Overbridge',
  group: 'World & Infra',
  summary: 'Pedestrian foot overbridges & stairs',
  cameraMode: 'orbit',
  hideGround: true,
  async mount(stage, panel) {
    stage.setShadowRange(48)

    const textures = createBuildingTextures()
    await ensureBuildingMaps(textures)

    const materials = createBuildingMaterials(stage.renderer, { textures })
    // Mark shared so clearAdapter() on unmount does not double-dispose while we own them explicitly.
    for (const mat of [materials.wall, materials.cutout, materials.cutoutDepth, materials.far]) {
      mat.userData.shared = true
    }

    const syncLighting = () => {
      const s = stage.getDayState()
      materials.setSky(s.sky)
      materials.setSunDir(s.light)
    }

    const state = {
      shape: 'straight' as ShapeMode,
      width: 25,
      median: 1.5,
      foot: 4,
      xStairs: 'one' as XStairsMode,
      cross: 90,
      clearance: 5.5,
      deck: 2.8,
      seed: 7,
      stairsLeft: 'back' as Stairs,
      stairsRight: 'forward' as Stairs,
      roof: true,
      banners: true,
      planters: true,
      lod: 'LOD0' as DetailLod,
      weather: 0.65,
    }

    const flat = (color: number) => new T.MeshStandardMaterial({ color, roughness: 0.95 })
    const asphalt = flat(0x4d4c49)
    const pavement = flat(0x9d968a)
    const kerbDark = flat(0x2a2a28)
    const kerbPale = flat(0xcfccc2)
    const mark = flat(0xdcdad2)
    const roadMats = [asphalt, pavement, kerbDark, kerbPale, mark]
    for (const m of roadMats) m.userData.shared = true

    const person = stage.makePerson(1.7)
    stage.adapterRoot.add(person)

    let roadGroup: T.Group | null = null
    let bridgeGroup: T.Group | null = null
    let built: Overbridge | null = null
    let currentStats = ''

    const disposeGroupGeometries = (g: T.Group | null) => {
      if (!g) return
      g.removeFromParent()
      g.traverse((o) => {
        if (o instanceof T.Mesh && o.geometry) o.geometry.dispose()
      })
    }

    const disposeBuilt = () => {
      if (!built) return
      for (const l of Object.values(built.lods)) {
        l.wall?.dispose()
        l.cutout?.dispose()
      }
      built = null
    }

    const slab = (
      group: T.Group,
      x0: number,
      x1: number,
      y0: number,
      y1: number,
      z0: number,
      z1: number,
      material: T.Material,
    ) => {
      const m = new T.Mesh(new T.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), material)
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
      m.castShadow = true
      m.receiveShadow = true
      group.add(m)
    }

    const buildStraightRoad = () => {
      const g = new T.Group()
      const half = state.width / 2
      const med = state.median / 2
      slab(g, -half, half, -0.3, 0, -160, 160, asphalt)
      for (const s of [-1, 1]) {
        const kerb = s * half
        const edge = s * (half + state.foot)
        const far = s * (half + state.foot + 60)
        slab(g, Math.min(kerb, edge), Math.max(kerb, edge), -0.3, 0.15, -160, 160, pavement)
        slab(g, Math.min(edge, far), Math.max(edge, far), -0.3, 0.02, -160, 160, asphalt)
        for (let z = -60; z < 60; z += 1) {
          slab(g, kerb - 0.12, kerb + 0.12, 0, 0.17, z, z + 1, (z & 1) === 0 ? kerbDark : kerbPale)
        }
        const lane = s * (med + (half - med) / 2)
        for (let z = -150; z < 150; z += 6) {
          slab(g, lane - 0.07, lane + 0.07, 0, 0.006, z, z + 3, mark)
        }
      }
      if (med > 0) slab(g, -med, med, 0, 0.25, -160, 160, pavement)
      person.position.set(half + state.foot * 0.5, 0.15, 3.5)
      return g
    }

    const buildJunctionRoad = () => {
      const g = new T.Group()
      slab(g, -120, 120, -0.3, 0, -120, 120, asphalt)
      const inner = state.width / 2
      for (const x of [-1, 1]) {
        for (const z of [-1, 1]) {
          slab(
            g,
            Math.min(x * inner, x * 90),
            Math.max(x * inner, x * 90),
            -0.3,
            0.15,
            Math.min(z * inner, z * 90),
            Math.max(z * inner, z * 90),
            pavement,
          )
        }
      }
      person.position.set(inner + state.foot * 0.5, 0.15, inner + state.foot * 0.5)
      return g
    }

    const armLength = () => {
      const half = T.MathUtils.degToRad(state.cross) / 2
      return (state.width / 2 + Math.max(state.foot / 2, 1.7)) / Math.min(Math.cos(half), Math.sin(half))
    }

    const makeSpec = (): OverbridgeSpec => {
      const common = {
        seed: state.seed,
        deckWidth: state.deck,
        clearance: state.clearance,
        roof: state.roof,
        banners: state.banners,
        planters: state.planters,
      }
      if (state.shape === 'x') {
        const half = T.MathUtils.degToRad(state.cross) / 2
        const angles = [half, Math.PI - half, Math.PI + half, -half]
        return {
          ...common,
          footpath: state.foot,
          arms: angles.map((angle, i) => {
            const alongX = Math.cos(angle) > 0 ? 0 : Math.PI
            const alongZ = Math.sin(angle) > 0 ? Math.PI / 2 : -Math.PI / 2
            const stairs = state.xStairs === 'two' ? [alongX, alongZ] : [i % 2 ? alongZ : alongX]
            return { angle, length: armLength(), stairs }
          }),
        }
      }
      const side = (state.width - state.median) / 2
      return {
        ...common,
        road: { left: side, right: side, median: state.median, footLeft: state.foot, footRight: state.foot },
        stairsLeft: state.stairsLeft,
        stairsRight: state.stairsRight,
      }
    }

    const getPresets = (): CameraPreset[] => {
      const deckY = built?.deckY ?? state.clearance + 0.57
      const w = state.width / 2 + state.foot
      if (state.shape === 'x') {
        const half = T.MathUtils.degToRad(state.cross) / 2
        const len = armLength() * 0.6
        return [
          { label: 'Overview', eye: [30, 26, 36], target: [0, 3, 0] },
          { label: 'Street', eye: [7, 1.8, 24], target: [0, 5.5, 0] },
          { label: 'Stair', eye: [26, 6, 4], target: [14, 3.5, 12] },
          { label: 'On deck', eye: [len * Math.cos(half), deckY + 1.6, len * Math.sin(half)], target: [0, deckY + 1, 0] },
        ]
      }
      return [
        { label: 'Overview', eye: [-w - 10, 13, w + 14], target: [0, 4, 0] },
        { label: 'Street', eye: [5, 1.9, 22], target: [1, 5.5, 0] },
        { label: 'Stair', eye: [w + 9, 6, 17], target: [w - 3, 3.5, 3] },
        { label: 'On deck', eye: [state.width / 2 - 1, deckY + 1.65, 0.4], target: [-6, deckY + 1, -0.1] },
      ]
    }

    const rebuild = () => {
      disposeGroupGeometries(roadGroup)
      disposeGroupGeometries(bridgeGroup)
      disposeBuilt()

      built = buildOverbridge(makeSpec())
      roadGroup = state.shape === 'x' ? buildJunctionRoad() : buildStraightRoad()
      bridgeGroup = makeOverbridgeMesh(built, state.lod, materials)
      stage.adapterRoot.add(roadGroup, bridgeGroup)

      materials.setWeather(state.weather)
      const l = built.lods[state.lod]
      currentStats = `${built.spans.map((s) => s.toFixed(1)).join(' + ')} m · ${built.bays} bays · deck ${built.deckY.toFixed(2)} m · ${l.tris.toLocaleString()} tris`
    }

    const presets = getPresets()
    const folder = panel.addFolder({ title: 'Overbridge', expanded: true })

    const shapeBinding = folder.addBinding(state, 'shape', {
      label: 'Shape',
      options: [
        { text: 'Straight', value: 'straight' },
        { text: 'X Roundabout', value: 'x' },
      ],
    })
    const roadFolder = folder.addFolder({ title: 'Road & Crossing', expanded: true })
    roadFolder.addBinding(state, 'width', { label: 'Road width (m)', min: 12, max: 45, step: 0.5 })
    roadFolder.addBinding(state, 'median', { label: 'Median (m)', min: 0, max: 6, step: 0.25 })
    roadFolder.addBinding(state, 'foot', { label: 'Footpath (m)', min: 1.5, max: 8, step: 0.25 })
    const xStairsBinding = roadFolder.addBinding(state, 'xStairs', {
      label: 'X stairs',
      options: [
        { text: 'One per corner', value: 'one' },
        { text: 'Two per corner', value: 'two' },
      ],
    })
    const crossBinding = roadFolder.addBinding(state, 'cross', { label: 'X angle (°)', min: 55, max: 125, step: 1 })

    const bridgeFolder = folder.addFolder({ title: 'Structure & Style', expanded: true })
    bridgeFolder.addBinding(state, 'clearance', { label: 'Clearance (m)', min: 4.5, max: 8, step: 0.1 })
    bridgeFolder.addBinding(state, 'deck', { label: 'Deck width (m)', min: 1.8, max: 5, step: 0.1 })
    bridgeFolder.addBinding(state, 'seed', { label: 'Seed', min: 1, max: 999, step: 1 })
    const stairsLeftBinding = bridgeFolder.addBinding(state, 'stairsLeft', {
      label: 'Left stairs',
      options: STAIRS_OPTIONS,
    })
    const stairsRightBinding = bridgeFolder.addBinding(state, 'stairsRight', {
      label: 'Right stairs',
      options: STAIRS_OPTIONS,
    })
    bridgeFolder.addBinding(state, 'roof', { label: 'Roof canopy' })
    bridgeFolder.addBinding(state, 'banners', { label: 'Banners' })
    bridgeFolder.addBinding(state, 'planters', { label: 'Planters' })

    const renderFolder = folder.addFolder({ title: 'Display', expanded: true })
    renderFolder.addBinding(state, 'lod', {
      label: 'LOD',
      options: [
        { text: 'LOD0', value: 'LOD0' },
        { text: 'LOD1', value: 'LOD1' },
        { text: 'LOD2', value: 'LOD2' },
      ],
    })
    const weatherBinding = renderFolder.addBinding(state, 'weather', {
      label: 'Weathering',
      min: 0,
      max: 1,
      step: 0.01,
    })

    const syncVisibility = () => {
      const isX = state.shape === 'x'
      xStairsBinding.hidden = !isX
      crossBinding.hidden = !isX
      stairsLeftBinding.hidden = isX
      stairsRightBinding.hidden = isX
    }

    const rebuildBusy = () => void stage.runBusy('Rebuilding overbridge…', () => rebuild())

    shapeBinding.on('change', () => {
      syncVisibility()
      void stage.runBusy('Rebuilding overbridge…', () => {
        rebuild()
        stage.applyPreset(getPresets()[0])
      })
    })

    roadFolder.on('change', (ev: { target: unknown }) => {
      if (ev.target === xStairsBinding || ev.target === crossBinding) {
        if (state.shape === 'x') rebuildBusy()
      } else {
        rebuildBusy()
      }
    })
    bridgeFolder.on('change', () => rebuildBusy())
    renderFolder.on('change', (ev: { target: unknown }) => {
      if (ev.target === weatherBinding) {
        materials.setWeather(state.weather)
      } else {
        rebuildBusy()
      }
    })

    syncVisibility()
    syncLighting()
    rebuild()
    stage.applyPreset(getPresets()[0])

    return {
      presets,
      onHourChange: syncLighting,
      stats: () => currentStats,
      dispose() {
        folder.dispose()
        disposeGroupGeometries(roadGroup)
        disposeGroupGeometries(bridgeGroup)
        disposeBuilt()
        materials.wall.dispose()
        materials.cutout.dispose()
        materials.cutoutDepth.dispose()
        materials.far.dispose()
        for (const m of roadMats) m.dispose()
      },
    }
  },
}
