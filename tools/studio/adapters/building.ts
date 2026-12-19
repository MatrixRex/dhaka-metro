// Studio Workbench adapter for the modular procedural Dhaka building generator.
// Ported from tools/building-preview/main.ts onto the shared Studio stage.
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  BuildingBatch,
  BuildingKit,
  FAMILIES,
  FAMILY_IDS,
  LAYER,
  Rng,
  chamferFootprint,
  hashSeed,
  lFootprint,
  loadBuildingMaps,
  makeBuildingMesh,
  ngonFootprint,
  rectFootprint,
  type BuildingLod,
  type BuildingSpec,
  type BuiltBuilding,
  type FamilyId,
  type FootprintPoint,
} from '../../../src/buildinggen/index'
import type { CameraPreset, StudioAdapter } from './types'

type Mode = 'single' | 'block'
type LodChoice = 'auto' | BuildingLod
type Shape = 'rect' | 'chamfer' | 'L' | 'hex'

interface BuildingState {
  mode: Mode
  type: FamilyId
  seed: number
  floors: number
  width: number
  depth: number
  shape: Shape
  lod: LodChoice
  weather: number
  person: boolean
}

interface BlockItem {
  built: BuiltBuilding
  bounds: T.Box3
  lod?: BuildingLod
}

const BLOCK_FAMILIES: [FamilyId, number][] = [
  ['shop-strip', 0.17],
  ['shop-house', 0.21],
  ['tiled-grille', 0.22],
  ['ribbed', 0.15],
  ['glass-panel', 0.11],
  ['brick-infill', 0.14],
]

function pickWeighted(r: number): FamilyId {
  let acc = 0
  for (const [id, w] of BLOCK_FAMILIES) {
    acc += w
    if (r <= acc) return id
  }
  return 'tiled-grille'
}

function makeBlockSpecs(): BuildingSpec[] {
  const rng = new Rng(hashSeed('street-block', 2))
  const specs: BuildingSpec[] = []
  const FRONT = 9.4

  for (const side of [1, -1] as const) {
    let x = -196
    for (let parcel = 0; parcel < 30; parcel++) {
      const type = pickWeighted(rng.next())
      const fam = FAMILIES[type]
      const w = Math.round(rng.range(type === 'shop-strip' ? 7 : 8.5, type === 'glass-panel' ? 20 : 17))
      const depth = Math.round(rng.range(10, 16))
      const floors = rng.int(fam.floors[0], fam.floors[1])
      const seed = rng.int(1, 99999)
      const zFront = side * FRONT
      const zBack = side * (FRONT + depth)
      let footprint: FootprintPoint[]
      if (rng.chance(0.14) && w > 10) {
        const cut = rng.range(1.4, 2.6)
        footprint = [
          { x, z: zBack },
          { x: x + w, z: zBack },
          { x: x + w, z: zFront + side * cut },
          { x: x + w - cut, z: zFront },
          { x, z: zFront },
        ]
      } else {
        footprint = [
          { x, z: zFront },
          { x, z: zBack },
          { x: x + w, z: zBack },
          { x: x + w, z: zFront },
        ]
      }
      specs.push({ footprint, floors, type, seed, streetDir: { x: 0, z: -side } })
      x += w + rng.range(0.15, 1.1)
    }
  }
  return specs
}

function sliceArrayLayer(
  tex: T.DataArrayTexture,
  layer: number,
  anisotropy: number,
  repeatX: number,
  repeatY: number,
): T.DataTexture {
  const img = tex.image as unknown as { data: Uint8Array; width: number; height: number }
  const S = img.width
  const out = new Uint8Array(S * S * 4)
  out.set(img.data.subarray(layer * S * S * 4, (layer + 1) * S * S * 4))
  const dt = new T.DataTexture(out, S, S, T.RGBAFormat)
  dt.wrapS = dt.wrapT = T.RepeatWrapping
  dt.magFilter = T.LinearFilter
  dt.minFilter = T.LinearMipmapLinearFilter
  dt.generateMipmaps = true
  dt.anisotropy = anisotropy
  dt.colorSpace = T.SRGBColorSpace
  dt.repeat.set(repeatX, repeatY)
  dt.needsUpdate = true
  return dt
}

function disposeObjectGeometries(obj: T.Object3D | null) {
  if (!obj) return
  obj.removeFromParent()
  obj.traverse((child) => {
    const mesh = child as T.Mesh
    if (mesh.isMesh && mesh.geometry) {
      mesh.geometry.dispose()
    }
  })
}

function disposeObjectResources(obj: T.Object3D) {
  const geometries = new Set<T.BufferGeometry>()
  const materials = new Set<T.Material>()
  obj.traverse((child) => {
    const mesh = child as T.Mesh
    if (!mesh.isMesh) return
    if (mesh.geometry && !mesh.geometry.userData?.shared) geometries.add(mesh.geometry)
    const mat = mesh.material
    if (Array.isArray(mat)) {
      for (const m of mat) if (m && !m.userData?.shared) materials.add(m)
    } else if (mat && !mat.userData?.shared) {
      materials.add(mat)
    }
  })
  for (const g of geometries) g.dispose()
  for (const m of materials) m.dispose()
}

function footprintDepth(pts: FootprintPoint[]) {
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of pts) {
    if (p.z < minZ) minZ = p.z
    if (p.z > maxZ) maxZ = p.z
  }
  return maxZ - minZ
}

// Module-level guard so the shared cached DataArrayTextures only load /buildings/*.png once.
let mapsPromise: Promise<void> | null = null

export const adapter: StudioAdapter = {
  id: 'building',
  label: 'Buildings',
  group: 'Assets',
  summary: 'Procedural Dhaka buildings & street block',
  cameraMode: 'orbit',
  hideGround: true,

  async mount(stage, panel) {
    const state: BuildingState = {
      mode: 'single',
      type: 'tiled-grille',
      seed: 7,
      floors: 5,
      width: 14,
      depth: 14,
      shape: 'rect',
      lod: 'auto',
      weather: 0.75,
      person: true,
    }

    const kit = new BuildingKit(stage.renderer)
    const aniso = Math.min(8, stage.renderer.capabilities.getMaxAnisotropy())
    kit.materials.textures.albedo.anisotropy = aniso
    kit.materials.textures.normal.anisotropy = aniso
    // createBuildingTextures() caches a module-level singleton; never let stage.clearAdapter() dispose it.
    kit.materials.textures.albedo.userData.shared = true
    kit.materials.textures.normal.userData.shared = true
    kit.materials.wall.userData.shared = true
    kit.materials.cutout.userData.shared = true
    kit.materials.cutoutDepth.userData.shared = true
    kit.materials.far.userData.shared = true

    if (!mapsPromise) {
      mapsPromise = loadBuildingMaps(kit.materials.textures, (name) => `/buildings/${name}.png`).catch((err) => {
        mapsPromise = null
        throw err
      })
    }
    await mapsPromise

    const syncAtmosphere = () => {
      const ds = stage.getDayState()
      kit.setSky(stage.fog.color)
      kit.materials.setSunDir(ds.light)
      kit.setWeather(state.weather)
    }
    syncAtmosphere()

    // Owned ground & street materials sliced from the shared building texture arrays.
    const ownedTextures: T.Texture[] = []
    const ownedMaterials: T.Material[] = []
    const makeTex = (layer: number, rx: number, ry: number) => {
      const t = sliceArrayLayer(kit.materials.textures.albedo, layer, aniso, rx, ry)
      ownedTextures.push(t)
      return t
    }
    const trackMat = <M extends T.Material>(m: M): M => {
      ownedMaterials.push(m)
      return m
    }

    const blockAsphaltMat = trackMat(
      new T.MeshStandardMaterial({
        map: makeTex(LAYER.asphalt, 290, 290),
        color: 0xb9b3aa,
        roughness: 0.96,
        metalness: 0,
      }),
    )
    const singleFloorMat = trackMat(
      new T.MeshStandardMaterial({
        map: makeTex(LAYER.asphalt, 150, 150),
        color: 0xe1deda,
        roughness: 0.96,
        metalness: 0,
      }),
    )
    const apronMat = trackMat(
      new T.MeshStandardMaterial({
        map: makeTex(LAYER.concrete, 1.2, 1.2),
        color: 0xb9b2a6,
        roughness: 0.94,
        metalness: 0,
      }),
    )
    const sidewalkMat = trackMat(
      new T.MeshStandardMaterial({
        map: makeTex(LAYER.concrete, 137, 1.6),
        color: 0xb9b2a6,
        roughness: 0.94,
        metalness: 0,
      }),
    )
    const markWhite = trackMat(new T.MeshStandardMaterial({ color: 0xdcdad2, roughness: 0.85 }))
    const markYellow = trackMat(new T.MeshStandardMaterial({ color: 0xd8b13e, roughness: 0.85 }))
    const poleMat = trackMat(new T.MeshStandardMaterial({ color: 0x5a6065, roughness: 0.6, metalness: 0.5 }))
    const wireMat = trackMat(new T.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.9 }))

    const root = new T.Group()
    root.name = 'adapter-building'
    const singleRoot = new T.Group()
    const singleGround = new T.Group()
    const blockRoot = new T.Group()
    root.add(singleRoot, singleGround, blockRoot)
    stage.adapterRoot.add(root)

    // Single-mode ground plane.
    const singleGroundPlane = new T.Mesh(new T.PlaneGeometry(1200, 1200), singleFloorMat)
    singleGroundPlane.rotation.x = -Math.PI / 2
    singleGroundPlane.receiveShadow = true
    singleGround.add(singleGroundPlane)

    let singleLodGroups: Record<BuildingLod, T.Group> | null = null
    let singleLodGroupsRoot: T.Group | null = null
    let singleBuilt: BuiltBuilding | null = null
    let singleApron: T.Mesh | null = null
    let singlePerson: T.Group | null = null
    let singleDims = { width: 14, depth: 14, height: 16 }

    let blockBatch: BuildingBatch | null = null
    let blockGroup: T.Group | null = null
    let blockPeopleGroup: T.Group | null = null
    let blockItems: BlockItem[] = []
    let blockLodMix: Record<BuildingLod, number> = { near: 0, mid: 0, far: 0 }
    let blockTris: Record<BuildingLod, number> = { near: 0, mid: 0, far: 0 }
    let resolvedLod = 'near'

    let disposed = false

    const singleSpec = (): BuildingSpec => {
      const { width, depth, shape, floors, seed, type } = state
      let footprint: FootprintPoint[]
      if (shape === 'rect') footprint = rectFootprint(width, depth)
      else if (shape === 'chamfer') footprint = chamferFootprint(width, depth, Math.min(width, depth) * 0.22)
      else if (shape === 'L') footprint = lFootprint(width, depth, width * 0.42, depth * 0.4)
      else {
        footprint = ngonFootprint(1, 6, Math.PI / 6).map((p) => ({
          x: (p.x * width) / Math.sqrt(3),
          z: p.z * depth * 0.5,
        }))
      }
      return { footprint, floors, type, seed, streetDir: { x: 0, z: 1 } }
    }

    const heroCamera = (): CameraPreset => {
      const h = singleDims.height
      const w = singleDims.width
      const d = singleDims.depth
      const az = state.shape === 'chamfer' || state.shape === 'L' ? 0.59 : -0.47
      const span = w * Math.cos(az) + d * Math.abs(Math.sin(az))
      const halfDepth = (d * Math.cos(az) + w * Math.abs(Math.sin(az))) / 2
      const dist = halfDepth + Math.max((h + 1.5) * 1.74, (span * (h < 6 ? 1.34 : 1.86)) / Math.max(0.5, stage.camera.aspect))
      const el = h < 6 ? 0.1 : 0.165
      const ce = Math.cos(el)
      const target: [number, number, number] = [0, h * 0.49, 0]
      return {
        label: 'Hero',
        eye: [
          target[0] + Math.sin(az) * ce * dist,
          target[1] + Math.sin(el) * dist,
          target[2] + Math.cos(az) * ce * dist,
        ],
        target,
        fov: 40,
      }
    }

    const buildPresets = (): CameraPreset[] => [
      heroCamera(),
      {
        label: 'Street Level',
        eye: [-9.5, 1.7, singleDims.depth * 0.5 + 11.5],
        target: [0, Math.min(8, singleDims.height * 0.35), 0],
        fov: 46,
      },
      {
        label: 'Side Elevation',
        eye: [Math.max(26, singleDims.depth * 2.1), Math.max(8, singleDims.height * 0.48), 0],
        target: [0, singleDims.height * 0.45, 0],
        fov: 40,
      },
      {
        label: 'Top Down',
        eye: [0.1, Math.max(38, singleDims.height * 2.1), 1.5],
        target: [0, 0, 0],
        fov: 42,
      },
      {
        label: 'Block Aerial',
        eye: [-110, 260, 210],
        target: [0, 6, 0],
        fov: 45,
      },
    ]

    const applyShadowRange = () => {
      if (state.mode === 'block') {
        stage.setShadowRange(230)
      } else {
        stage.setShadowRange(Math.max(28, state.floors * 4.7, state.width, state.depth))
      }
    }

    const applyPerson = () => {
      if (singlePerson) singlePerson.visible = state.mode === 'single' && state.person
      if (blockPeopleGroup) blockPeopleGroup.visible = state.mode === 'block' && state.person
      stage.sun.shadow.needsUpdate = true
    }

    const rebuildSingle = () => {
      disposeObjectGeometries(singleLodGroupsRoot)
      singleLodGroupsRoot = new T.Group()
      singleRoot.add(singleLodGroupsRoot)

      const spec = singleSpec()
      const built = kit.build(spec)
      singleBuilt = built
      singleLodGroups = {
        near: makeBuildingMesh(built, 'near', kit.materials),
        mid: makeBuildingMesh(built, 'mid', kit.materials),
        far: makeBuildingMesh(built, 'far', kit.materials),
      }
      for (const lod of ['near', 'mid', 'far'] as BuildingLod[]) {
        const g = singleLodGroups[lod]
        g.visible = false
        singleLodGroupsRoot.add(g)
      }

      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      for (const p of spec.footprint) {
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.z < minZ) minZ = p.z
        if (p.z > maxZ) maxZ = p.z
      }

      if (!singlePerson) {
        singlePerson = stage.makePerson(1.7)
        singleRoot.add(singlePerson)
      }
      singlePerson.position.set(minX + 0.8, 0, maxZ + 1.35)

      disposeObjectGeometries(singleApron)
      const apW = maxX - minX + 1.2
      const apD = maxZ - minZ + 1.2
      singleApron = new T.Mesh(new T.BoxGeometry(apW, 0.06, apD), apronMat)
      singleApron.position.set((minX + maxX) / 2, 0.03, (minZ + maxZ) / 2)
      singleApron.receiveShadow = true
      singleApron.castShadow = false
      singleRoot.add(singleApron)

      singleDims = {
        width: maxX - minX,
        depth: footprintDepth(spec.footprint),
        height: built.height,
      }
      applyShadowRange()
      applyPerson()
      applyLod()
    }

    const updateBlockLods = () => {
      if (!blockGroup) return
      let changed = false
      for (const item of blockItems) {
        const distance = item.bounds.distanceToPoint(stage.camera.position)
        const lod: BuildingLod =
          state.lod !== 'auto' ? state.lod : distance < 64 ? 'near' : distance < 145 ? 'mid' : 'far'
        if (item.lod !== lod) {
          item.lod = lod
          changed = true
        }
      }
      if (!changed) return
      blockBatch?.dispose()
      blockBatch = new BuildingBatch()
      blockLodMix = { near: 0, mid: 0, far: 0 }
      blockTris = { near: 0, mid: 0, far: 0 }
      for (const { built, lod } of blockItems) {
        if (!lod) continue
        blockBatch.add(built, lod)
        blockLodMix[lod]++
        blockTris[lod] += built.stats[lod]
      }
      blockGroup.add(blockBatch.build(kit.materials))
      stage.sun.shadow.needsUpdate = true
    }

    const ensureBlockBuilt = () => {
      if (blockGroup) return
      blockGroup = new T.Group()
      blockGroup.name = 'street-block'
      blockRoot.add(blockGroup)

      blockItems = makeBlockSpecs().map((spec) => {
        const built = kit.build(spec)
        return { built, bounds: built.lods.far.wall!.boundingBox! }
      })

      const road = new T.Mesh(new T.PlaneGeometry(2000, 2000), blockAsphaltMat)
      road.rotation.x = -Math.PI / 2
      road.receiveShadow = true
      blockGroup.add(road)

      for (const side of [1, -1] as const) {
        const sw = new T.Mesh(new T.BoxGeometry(470, 0.16, 5.1), sidewalkMat)
        sw.position.set(0, 0.08, side * (4.6 + 2.55))
        sw.receiveShadow = true
        sw.castShadow = false
        blockGroup.add(sw)

        const curb = new T.Mesh(new T.BoxGeometry(470, 0.02, 0.18), markWhite)
        curb.position.set(0, 0.17, side * 4.72)
        blockGroup.add(curb)
      }

      const dashGeo = new T.PlaneGeometry(2.6, 0.14)
      dashGeo.rotateX(-Math.PI / 2)
      const dashes = new T.InstancedMesh(dashGeo, markYellow, 116)
      const mat4 = new T.Matrix4()
      for (let i = 0; i < 116; i++) {
        mat4.makeTranslation(-232 + i * 4, 0.012, 0)
        dashes.setMatrixAt(i, mat4)
      }
      dashes.receiveShadow = true
      blockGroup.add(dashes)

      for (const z of [-3.9, 3.9]) {
        const edge = new T.Mesh(new T.PlaneGeometry(470, 0.1), markWhite)
        edge.rotation.x = -Math.PI / 2
        edge.position.set(0, 0.011, z)
        blockGroup.add(edge)
      }

      const poles: T.BufferGeometry[] = []
      const cables: T.BufferGeometry[] = []
      for (let x = -208; x <= 208; x += 26) {
        const px = x + 3.7
        poles.push(new T.CylinderGeometry(0.09, 0.12, 8.2, 8).translate(px, 4.1, 7.65))
        for (const y of [7.7, 7.1]) {
          poles.push(new T.BoxGeometry(0.07, 0.07, 1.5).translate(px, y, 7.65))
          if (x === 208) continue
          for (const dz of [-0.55, 0.55]) {
            const pts = Array.from({ length: 9 }, (_, k) => {
              const t = k / 8
              return new T.Vector3(
                px + t * 26,
                y + 0.04 - Math.sin(t * Math.PI) * (0.68 + dz * 0.23),
                7.65 + dz,
              )
            })
            cables.push(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 12, 0.018, 4, false))
          }
        }
      }
      const mergedPoles = mergeGeometries(poles)
      for (const g of poles) g.dispose()
      if (mergedPoles) {
        const utilities = new T.Mesh(mergedPoles, poleMat)
        utilities.castShadow = true
        blockGroup.add(utilities)
      }
      const mergedCables = mergeGeometries(cables)
      for (const g of cables) g.dispose()
      if (mergedCables) {
        blockGroup.add(new T.Mesh(mergedCables, wireMat))
      }

      const spots: [number, number, number][] = [
        [-34, 6.6, 0.5],
        [-33.2, 6.9, 2.6],
        [6, 6.4, -1.2],
        [22, -6.5, 1.4],
        [-68, 6.8, 0.2],
        [48, 6.5, 2.9],
      ]
      blockPeopleGroup = new T.Group()
      for (const [x, z, angle] of spots) {
        const p = stage.makePerson(1.7)
        p.position.set(x, 0.16, z)
        p.rotation.y = angle
        blockPeopleGroup.add(p)
      }
      blockGroup.add(blockPeopleGroup)
      applyPerson()
      updateBlockLods()
    }

    const applyLod = () => {
      if (state.mode === 'single') {
        if (!singleLodGroups || !singleBuilt) return
        let lod: BuildingLod = state.lod === 'auto' ? 'near' : state.lod
        if (state.lod === 'auto') {
          const bbox = singleBuilt.lods.far.wall?.boundingBox
          const d = bbox ? bbox.distanceToPoint(stage.camera.position) : stage.camera.position.length()
          lod = d < Math.max(48, singleDims.height * 1.85) ? 'near' : d < 95 ? 'mid' : 'far'
        }
        if (resolvedLod !== lod) stage.sun.shadow.needsUpdate = true
        resolvedLod = lod
        for (const l of ['near', 'mid', 'far'] as BuildingLod[]) {
          singleLodGroups[l].visible = l === lod
        }
      } else {
        updateBlockLods()
        resolvedLod =
          state.lod === 'auto'
            ? `N:${blockLodMix.near} M:${blockLodMix.mid} F:${blockLodMix.far}`
            : `${state.lod} (all ${blockItems.length})`
      }
    }

    // Build initial single building.
    rebuildSingle()
    singleRoot.visible = true
    singleGround.visible = true
    blockRoot.visible = false

    // Tweakpane controls.
    const familyOptions = Object.fromEntries(FAMILY_IDS.map((id) => [`${FAMILIES[id].num} ${FAMILIES[id].label}`, id]))
    const modeBinding = panel.addBinding(state, 'mode', {
      label: 'Mode',
      options: {
        'Single building': 'single',
        'Street block (60)': 'block',
      },
    })

    const singleFolder = panel.addFolder({ title: 'Single Building', expanded: true })
    const typeBinding = singleFolder.addBinding(state, 'type', {
      label: 'Family',
      options: familyOptions,
    })
    const seedBinding = singleFolder.addBinding(state, 'seed', {
      label: 'Seed',
      min: 0,
      max: 99999,
      step: 1,
    })
    singleFolder.addButton({ title: 'Random seed' }).on('click', () => {
      state.seed = Math.floor(Math.random() * 99999)
      seedBinding.refresh()
      if (state.mode === 'single') rebuildSingle()
    })
    const floorsBinding = singleFolder.addBinding(state, 'floors', {
      label: 'Floors',
      min: 1,
      max: 12,
      step: 1,
    })
    const widthBinding = singleFolder.addBinding(state, 'width', {
      label: 'Width (m)',
      min: 5,
      max: 36,
      step: 1,
    })
    const depthBinding = singleFolder.addBinding(state, 'depth', {
      label: 'Depth (m)',
      min: 6,
      max: 30,
      step: 1,
    })
    const shapeBinding = singleFolder.addBinding(state, 'shape', {
      label: 'Footprint',
      options: {
        Rect: 'rect',
        Chamfer: 'chamfer',
        'L-plan': 'L',
        Hex: 'hex',
      },
    })

    const lodBinding = panel.addBinding(state, 'lod', {
      label: 'LOD',
      options: {
        Auto: 'auto',
        Near: 'near',
        Mid: 'mid',
        Far: 'far',
      },
    })
    const weatherBinding = panel.addBinding(state, 'weather', {
      label: 'Weathering',
      min: 0,
      max: 1,
      step: 0.01,
    })
    const personBinding = panel.addBinding(state, 'person', {
      label: '1.7 m person',
    })

    const syncControls = () => {
      singleFolder.hidden = state.mode !== 'single'
      if (state.type === 'shop-strip' && state.floors !== 1) {
        state.floors = 1
        floorsBinding.refresh()
      }
      floorsBinding.disabled = state.mode === 'block' || state.type === 'shop-strip'
    }
    syncControls()

    const switchMode = (mode: Mode) => {
      syncControls()
      if (mode === 'single') {
        singleRoot.visible = true
        singleGround.visible = true
        blockRoot.visible = false
        applyShadowRange()
        applyPerson()
        applyLod()
        stage.applyPreset(heroCamera())
      } else {
        singleRoot.visible = false
        singleGround.visible = false
        blockRoot.visible = true
        ensureBlockBuilt()
        applyShadowRange()
        applyPerson()
        applyLod()
        stage.applyPreset({
          label: 'Block Street',
          eye: [-43, 11.6, 4.1],
          target: [-1, 8, -2],
          fov: 42,
        })
      }
    }

    const rebuildSingleBusy = (applyHero = false) =>
      void stage.runBusy('Rebuilding building…', () => {
        rebuildSingle()
        if (applyHero) stage.applyPreset(heroCamera())
      })

    modeBinding.on('change', () =>
      void stage.runBusy(
        state.mode === 'block' ? 'Building 60-building block…' : 'Rebuilding building…',
        () => switchMode(state.mode),
      ),
    )

    typeBinding.on('change', () => {
      const fam = FAMILIES[state.type]
      state.floors = Math.min(fam.floors[1], Math.max(fam.floors[0], Math.round((fam.floors[0] + fam.floors[1]) / 2)))
      floorsBinding.refresh()
      syncControls()
      if (state.mode === 'single') rebuildSingleBusy(true)
    })

    seedBinding.on('change', () => {
      state.seed = Math.max(0, Math.round(state.seed))
      if (state.mode === 'single') rebuildSingleBusy(false)
    })
    floorsBinding.on('change', () => {
      state.floors = Math.max(1, Math.min(12, Math.round(state.floors)))
      if (state.mode === 'single') rebuildSingleBusy(true)
    })
    widthBinding.on('change', () => {
      state.width = Math.max(5, Math.min(36, Math.round(state.width)))
      if (state.mode === 'single') rebuildSingleBusy(true)
    })
    depthBinding.on('change', () => {
      state.depth = Math.max(6, Math.min(30, Math.round(state.depth)))
      if (state.mode === 'single') rebuildSingleBusy(true)
    })
    shapeBinding.on('change', () => {
      if (state.mode === 'single') rebuildSingleBusy(true)
    })
    lodBinding.on('change', () => applyLod())
    weatherBinding.on('change', () => kit.setWeather(state.weather))
    personBinding.on('change', () => applyPerson())

    return {
      presets: buildPresets(),
      update() {
        if (!disposed) applyLod()
      },
      onHourChange() {
        if (!disposed) syncAtmosphere()
      },
      stats() {
        if (state.mode === 'single' && singleBuilt) {
          const lodKey = resolvedLod as BuildingLod
          const bldTris = singleBuilt.stats[lodKey] ?? singleBuilt.stats.near
          const bldDraws = singleLodGroups?.[lodKey]?.children.length ?? 0
          return `LOD ${resolvedLod} · ${bldTris.toLocaleString()} bld tris · ${bldDraws} bld draws`
        }
        const totalTris = blockTris.near + blockTris.mid + blockTris.far
        const draws = blockBatch?.stats.drawCalls ?? 0
        return `Block ${blockItems.length} · ${resolvedLod} · ${totalTris.toLocaleString()} bld tris · ${draws} bld draws`
      },
      dispose() {
        if (disposed) return
        disposed = true
        blockBatch?.dispose()
        blockBatch = null
        // Dispose any un-shared per-building geometry stored in blockItems.
        for (const item of blockItems) {
          for (const lod of ['near', 'mid', 'far'] as BuildingLod[]) {
            item.built.lods[lod].wall?.dispose()
            item.built.lods[lod].cutout?.dispose()
          }
        }
        blockItems = []
        disposeObjectResources(root)
        root.removeFromParent()
        root.clear()
        for (const t of ownedTextures) t.dispose()
        for (const m of ownedMaterials) m.dispose()
        kit.materials.wall.dispose()
        kit.materials.cutout.dispose()
        kit.materials.cutoutDepth.dispose()
        kit.materials.far.dispose()
      },
    }
  },
}
