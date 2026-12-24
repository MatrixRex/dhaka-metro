// Studio Workbench adapter for the ground & park terrain shader (src/terrain/material.ts).
import * as T from 'three'
import { buildConfigFolder } from '../../../src/editor/panel'
import { createTerrainMaterial } from '../../../src/terrain/material'
import type { CameraPreset, StudioAdapter } from './types'

const PRESETS: CameraPreset[] = [
  { label: 'Street Level', eye: [0, 1.8, 18], target: [0, 0.2, -16], fov: 48 },
  { label: 'Aerial 60 m', eye: [36, 62, 74], target: [0, 0, -10], fov: 45 },
  { label: 'Park Edge', eye: [-24, 9, 26], target: [16, 0, 8], fov: 45 },
  { label: 'Concrete', eye: [-40, 20, 26], target: [-62, 0, 0], fov: 45 },
  { label: 'Low Grazing', eye: [-4, 1.0, 26], target: [12, 0.2, -16], fov: 46 },
  { label: 'Horizon 300 m', eye: [0, 110, 290], target: [0, 0, -140], fov: 46 },
]

export const adapter: StudioAdapter = {
  id: 'terrain',
  label: 'Terrain',
  group: 'Shaders',
  summary: 'Anti-tiling soil, grass & dusty earth ground shader',
  cameraMode: 'orbit',
  hideGround: true,
  mount(stage, panel) {
    stage.setShadowRange(180)

    const terrainMat = createTerrainMaterial({
      variant: 'ground',
      url: (file) => '/materials/terrain/' + file,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 8,
    })
    const parkMat = createTerrainMaterial({
      variant: 'park',
      url: (file) => '/materials/terrain/' + file,
      depthWrite: false,
    })

    // Main 2400 x 2400 m ground plane matching src/scenery.ts.
    const ground = new T.Mesh(new T.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), terrainMat)
    ground.name = 'terrain-ground'
    ground.renderOrder = 1
    ground.receiveShadow = true
    stage.adapterRoot.add(ground)

    const bareMat = createTerrainMaterial({
      variant: 'bare',
      url: (file) => '/materials/terrain/' + file,
      depthWrite: false,
    })
    const scrubMat = createTerrainMaterial({
      variant: 'scrub',
      url: (file) => '/materials/terrain/' + file,
      depthWrite: false,
    })

    const concreteMat = createTerrainMaterial({
      variant: 'concrete',
      url: (file) => '/materials/terrain/' + file,
      depthWrite: false,
    })

    // Organic polygons lying level on the ground (depthWrite false), matching src/city.ts.
    const patch = (name: string, material: T.Material, order: number, cx: number, cz: number, size: number) => {
      const shape = new T.Shape()
      const pts = 40
      for (let i = 0; i < pts; i++) {
        const a = (i / pts) * Math.PI * 2
        const rx = (56 + 11 * Math.sin(a * 3 + 0.4) + 5 * Math.cos(a * 7)) * size
        const rz = (42 + 8 * Math.cos(a * 4 - 0.6) + 4 * Math.sin(a * 9)) * size
        const x = cx + Math.cos(a) * rx
        const y = cz + Math.sin(a) * rz
        if (i) shape.lineTo(x, y)
        else shape.moveTo(x, y)
      }
      const mesh = new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI / 2), material)
      mesh.name = name
      mesh.renderOrder = order
      mesh.receiveShadow = true
      stage.adapterRoot.add(mesh)
    }
    patch('terrain-park', parkMat, 2, 44, -8, 1)
    patch('terrain-concrete', concreteMat, 1.7, -62, 0, 0.6)
    patch('terrain-bare', bareMat, 1.8, 60, -130, 0.6)
    patch('terrain-scrub', scrubMat, 1.9, -90, -130, 0.6)

    // Simple concrete road strip & viaduct pier shadow casters for real-world scale.
    const asphalt = new T.MeshStandardMaterial({ color: 0x3b3b39, roughness: 0.92, depthWrite: false })
    const road = new T.Mesh(new T.PlaneGeometry(10, 420).rotateX(-Math.PI / 2), asphalt)
    road.position.set(-16, 0.01, -40)
    road.renderOrder = 5
    road.receiveShadow = true
    stage.adapterRoot.add(road)

    const concrete = new T.MeshStandardMaterial({ color: 0xa49f96, roughness: 0.88 })
    const pierGeo = new T.BoxGeometry(2.2, 12, 2.2)
    for (let z = -90; z <= 30; z += 30) {
      const pier = new T.Mesh(pierGeo, concrete)
      pier.position.set(-16, 6, z)
      pier.castShadow = true
      pier.receiveShadow = true
      stage.adapterRoot.add(pier)
    }
    const deck = new T.Mesh(new T.BoxGeometry(9.2, 1.8, 150), concrete)
    deck.position.set(-16, 12.6, -30)
    deck.castShadow = true
    deck.receiveShadow = true
    stage.adapterRoot.add(deck)

    // Low compound wall & trees-sized blocks casting raking shadows onto soil/grass.
    const wall = new T.Mesh(new T.BoxGeometry(0.45, 2.2, 34), new T.MeshStandardMaterial({ color: 0xb6ab99, roughness: 0.9 }))
    wall.position.set(14, 1.1, -6)
    wall.castShadow = true
    wall.receiveShadow = true
    stage.adapterRoot.add(wall)

    // Human scale figure standing near the ground/park boundary.
    const person = stage.makePerson(1.7)
    person.position.set(-1.5, 0, 8)
    stage.adapterRoot.add(person)

    const configFolder = buildConfigFolder(panel, 'terrain', { expanded: true })
    stage.applyPreset(PRESETS[0])

    let loadedLabel = 'loading textures…'
    void (terrainMat.userData.ready as Promise<string[]>).then((found) => {
      loadedLabel = found.length ? `${found.length} maps loaded` : 'fallback maps'
    })

    return {
      presets: PRESETS,
      stats: () => `ground + park + bare + scrub + concrete · 4 layers · ${loadedLabel}`,
      dispose() {
        configFolder.dispose()
      },
    }
  },
}
