// Studio Workbench adapter for the architecture master shader (src/architecture/material.ts).
// Shows one building of every generator family, built by the same kit and materials the game
// uses, so what the sliders do here is what they do in the city.
import * as T from 'three'
import { buildConfigFolder } from '../../../src/editor/panel'
import {
  BuildingKit,
  FAMILIES,
  FAMILY_IDS,
  loadBuildingMaps,
  makeBuildingMesh,
  rectFootprint,
  type BuildingLod,
} from '../../../src/buildinggen/index'
import type { CameraPreset, StudioAdapter } from './types'

const WIDTH = 14
const DEPTH = 14
const GAP = 4
const SPAN = FAMILY_IDS.length * (WIDTH + GAP) - GAP

// Heights match the game camera: about 15 m (lowest) and 46 m (highest) over the street.
const PRESETS: CameraPreset[] = [
  { label: 'Game Low 15 m', eye: [-46, 15, 82], target: [0, 10, 0], fov: 46 },
  { label: 'Game High 46 m', eye: [42, 46, 116], target: [0, 6, 0], fov: 46 },
  { label: 'Close', eye: [-30, 11, 34], target: [-24, 8, 0], fov: 44 },
  { label: 'Distance 160 m', eye: [50, 30, 160], target: [0, 8, 0], fov: 46 },
]

// The shared texture arrays only need their image maps once.
let mapsPromise: Promise<void> | null = null

export const adapter: StudioAdapter = {
  id: 'architecture',
  label: 'Architecture',
  group: 'Shaders',
  summary: 'Weathering master shader on generated buildings',
  cameraMode: 'orbit',

  async mount(stage, panel) {
    const state = { seed: 7, lod: 'near' as BuildingLod, weather: 0.6 }

    const kit = new BuildingKit(stage.renderer)
    const { textures, wall, cutout, cutoutDepth, far } = kit.materials
    // createBuildingTextures() caches a module-level singleton; never let the stage dispose it.
    for (const shared of [textures.albedo, textures.normal, wall, cutout, cutoutDepth, far]) shared.userData.shared = true
    mapsPromise ??= loadBuildingMaps(textures, (name) => `/buildings/${name}.png`).catch((err) => {
      mapsPromise = null
      throw err
    })
    await mapsPromise

    const syncAtmosphere = () => {
      const day = stage.getDayState()
      kit.setSky(stage.fog.color)
      kit.materials.setSunDir(day.light)
      kit.setWeather(state.weather)
    }
    syncAtmosphere()

    const root = new T.Group()
    root.name = 'architecture-buildings'
    stage.adapterRoot.add(root)

    let triangles = 0
    const clear = () => {
      root.traverse((o) => (o as T.Mesh).isMesh && (o as T.Mesh).geometry.dispose())
      root.clear()
    }
    const rebuild = () => {
      clear()
      triangles = 0
      FAMILY_IDS.forEach((type, i) => {
        // Placed by footprint, not by moving the mesh: the weathering reads world metres.
        const x = -SPAN / 2 + WIDTH / 2 + i * (WIDTH + GAP)
        const floors = FAMILIES[type].floors
        const built = kit.build({
          footprint: rectFootprint(WIDTH, DEPTH).map((p) => ({ x: p.x + x, z: p.z })),
          floors: Math.round((floors[0] + floors[1]) / 2),
          type,
          seed: state.seed + i * 101,
          streetDir: { x: 0, z: 1 },
        })
        root.add(makeBuildingMesh(built, state.lod, kit.materials))
        triangles += built.stats[state.lod]
      })
      stage.sun.shadow.needsUpdate = true
    }
    rebuild()
    stage.setShadowRange(SPAN * 0.6)

    panel.addBinding(state, 'lod', { label: 'LOD', options: { Near: 'near', Mid: 'mid', Far: 'far' } }).on('change', rebuild)
    panel.addBinding(state, 'weather', { label: 'Weathering', min: 0, max: 1, step: 0.01 }).on('change', () => kit.setWeather(state.weather))
    panel.addButton({ title: 'New buildings' }).on('click', () => {
      state.seed = Math.floor(Math.random() * 99999)
      rebuild()
    })
    const configFolder = buildConfigFolder(panel, 'architecture', { expanded: true })
    stage.applyPreset(PRESETS[0])

    return {
      presets: PRESETS,
      onHourChange: syncAtmosphere,
      stats: () => `${FAMILY_IDS.length} generated buildings · LOD ${state.lod} · ${triangles.toLocaleString()} tris`,
      dispose() {
        configFolder.dispose()
        clear()
        root.removeFromParent()
        wall.dispose()
        cutout.dispose()
        cutoutDepth.dispose()
        far.dispose()
      },
    }
  },
}
