import '@fontsource/noto-sans-bengali/bengali-700.css'
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { FolderApi } from 'tweakpane'
import {
  buildStation,
  CENTRE_X,
  createSignAtlas,
  createStationMaterials,
  DIMS,
  GROUPS,
  stationSpec,
  type BuiltStation,
  type EntranceType,
  type PlatformKind,
  type RoofEdge,
  type RoofType,
  type SignAtlas,
  type StationGroup,
  type StationSpec,
  uttaraSpec,
  UTTARA,
} from '../../../src/stationgen/index'
import { LodController } from '../../../src/lod/controller'
import { stations } from '../../../src/sim'
import { createTrain } from '../../../src/train'
import { createSaloon } from '../../../src/saloon'
import { night } from '../../../src/nightlight'
import type { CameraPreset, MountedAdapter, StudioAdapter, StudioStage } from './types'

type ExtraGroup = StationGroup | 'train' | 'people'

const TOGGLE_LABELS: Record<ExtraGroup, string> = {
  roof: 'Roof & canopy',
  platform: 'Platform & track',
  circulation: 'Stairs, escalators, lifts',
  concourse: 'Concourse',
  facade: 'Facade walls',
  structure: 'Piers, beams, slabs',
  entrances: 'Street entrances',
  ground: 'Road & ground',
  train: 'Train (6-car)',
  people: 'People (1.7 m scale)',
}

const CLOTHES = [0x2f4f7f, 0x8a3b2e, 0x3d6b45, 0xd9c7a1, 0x5a5a62, 0xb5523b, 0x1f2a33, 0x6e4f8a]

function makeSteelMaterial(): { material: T.MeshStandardMaterial; textures: T.Texture[] } {
  const loader = new T.TextureLoader()
  const textures = [0, 1, 2].map((i) => loader.load(`/materials/steel-${i}.webp`))
  const [map, normalMap, roughnessMap] = textures
  for (const t of textures) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.repeat.setScalar(1 / 2.45)
    t.anisotropy = 4
  }
  map.colorSpace = T.SRGBColorSpace
  // Same values as loadSurfaces() in src/materials.ts and tools/station-preview/main.ts.
  const material = new T.MeshStandardMaterial({
    map,
    normalMap,
    roughnessMap,
    roughness: 0.8,
    metalness: 0.57,
    normalScale: new T.Vector2(0.38, 0.38),
  })
  material.color.setScalar(2.33)
  material.userData.metric = true
  return { material, textures }
}

function makePersonGeometry(): T.BufferGeometry {
  const part = (g: T.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z)
  const parts = [
    part(new T.SphereGeometry(0.105, 12, 8), 0, 1.595, 0),
    part(new T.CylinderGeometry(0.05, 0.055, 0.1, 8), 0, 1.45, 0),
    part(new T.BoxGeometry(0.38, 0.56, 0.22), 0, 1.13, 0),
    part(new T.BoxGeometry(0.15, 0.86, 0.17), -0.1, 0.43, 0),
    part(new T.BoxGeometry(0.15, 0.86, 0.17), 0.1, 0.43, 0),
    part(new T.BoxGeometry(0.09, 0.62, 0.11), -0.245, 1.1, 0),
    part(new T.BoxGeometry(0.09, 0.62, 0.11), 0.245, 1.1, 0),
  ]
  for (const g of parts) {
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal') g.deleteAttribute(k)
    }
  }
  const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!
  for (const g of parts) g.dispose()
  merged.computeBoundingSphere()
  return merged
}

function stationNames(index: number) {
  const s = stations[index] ?? stations[0]
  const n = stations[0]
  const z = stations[stations.length - 1]
  return {
    en: s.en,
    bn: s.bn,
    north: { en: n.en, bn: n.bn },
    south: { en: z.en, bn: z.bn },
  }
}

function L(x: number, y: number, z: number): [number, number, number] {
  return [x + CENTRE_X, y, z]
}

function buildPresets(spec: StationSpec, compare = false): CameraPreset[] {
  const d = spec.dims
  const yG = d.yGround + 1.65
  const yP = d.yPlatform + 1.65
  const trainX = spec.tracks[spec.trainTrack]
  // Doors open on the -X side of the train (src/train.ts), so the platform faces that way.
  const edgeX = trainX - (d.edge + 1.4)

  if (compare) {
    const count = spec.variant === 'uttara' ? 3 : 4
    const step = spec.variant === 'uttara' ? 62 : 52
    const mid = ((count - 1) * step) / 2
    return [
      { label: 'Compare: Aerial', eye: L(mid - 140, 72, 185), target: L(mid, 0, 0), fov: 46 },
      { label: 'Compare: Side Elevation', eye: L(mid, 6, 165), target: L(mid, 0, 0), fov: 55 },
      { label: 'Compare: Roofs', eye: L(mid, 68, 120), target: L(mid, 4, -20), fov: 48 },
      { label: 'LOD0: Platform', eye: L(edgeX, yP, 62), target: L(trainX - 0.6, yP - 0.4, 0), fov: 62 },
      { label: 'LOD1: Platform', eye: L(step + edgeX, yP, 62), target: L(step + trainX - 0.6, yP - 0.4, 0), fov: 62 },
      { label: 'LOD2: Platform', eye: L(step * 2 + edgeX, yP, 62), target: L(step * 2 + trainX - 0.6, yP - 0.4, 0), fov: 62 },
    ]
  }

  return [
    { label: 'Aerial', eye: L(-120, 62, 150), target: L(0, -6, 5), fov: 55 },
    { label: 'Side elevation, 120 m', eye: L(-120, yG, 0), target: L(0, yG, 0), fov: 55 },
    { label: 'End elevation', eye: L(-9, yG + 0.4, -128), target: L(0, -5.5, -90), fov: 55 },
    { label: 'Street, side', eye: L(-24, yG, 78), target: L(-4, -5, 8), fov: 55 },
    { label: 'Under the station', eye: L(-7.5, yG, 42), target: L(2, -9.5, -10), fov: 55 },
    { label: 'Street entrance', eye: L(-36, yG + 1, -68), target: L(-19, -10, -42), fov: 55 },
    { label: 'Entrance stair foot', eye: L(-13.2, yG + 0.3, -12.5), target: L(-18.5, -10.6, -40), fov: 62 },
    { label: 'Platform, along train', eye: L(edgeX, yP, 62), target: L(trainX - 0.6, yP - 0.4, 0), fov: 62 },
    { label: 'Platform end', eye: L(edgeX - 2.5, yP + 0.5, -58), target: L(edgeX - 1.5, yP, 20), fov: 62 },
    { label: 'Road side, oblique (roof photo)', eye: L(-42, yG, -98), target: L(-8, 5, -50), fov: 58 },
  ]
}

/** Views of the Uttara North variant; A, B and C are the reference photos' viewpoints. */
function uttaraPresets(spec: StationSpec): CameraPreset[] {
  const d = spec.dims
  const L2 = d.length / 2
  return [
    { label: 'Uttara North', eye: L(-120, 55, 190), target: L(0, -4, 20), fov: 40 },
    { label: 'Photo A: station end', eye: L(-48, 19, L2 + 128), target: L(2, 0, L2 + 10), fov: 25 },
    { label: 'Photo B: road side', eye: L(30, -3.2, 80), target: L(15, -4.6, 25), fov: 66 },
    { label: 'Photo C: concourse close', eye: L(-27, -5.4, 30), target: L(-17, -5.2, 6), fov: 68 },
    { label: 'Top', eye: L(0, 390, 1), target: L(0, 0, 0), fov: 36 },
    { label: 'Front', eye: L(0, 4, L2 + 150), target: L(0, -3, L2), fov: 27 },
    { label: 'Far', eye: L(-520, 60, 380), target: L(0, -4, 0), fov: 28 },
    { label: 'Side elevation', eye: L(-95, -5, 0), target: L(0, -3, 0), fov: 50 },
    { label: 'Under the station', eye: L(-8, -12.3, 70), target: L(3, -9.5, 0), fov: 62 },
    { label: 'Platform', eye: L(-4.6, 2.75, 60), target: L(-6.5, 2.6, 0), fov: 62 },
    { label: 'Service side', eye: L(-10.9, 2.75, 60), target: L(-11.5, 2.2, 0), fov: 68 },
  ]
}

function clockText(t: number): string {
  const s = Math.floor(((t % 86400) + 86400) % 86400)
  return [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':')
}

export const adapter: StudioAdapter = {
  id: 'station',
  label: 'Stations',
  group: 'World & Infra',
  summary: 'Agargaon/side layouts, roofs, clocks & train',
  cameraMode: 'orbit',
  hideGround: false,

  async mount(stage: StudioStage, panel: FolderApi): Promise<MountedAdapter> {
    // Ensure the bundled Bengali font is loaded before painting station signs to canvas.
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready
      try {
        await document.fonts.load('700 48px "Noto Sans Bengali"')
      } catch {
        // Continue with whatever font faces are available.
      }
    }

    // Save stage state to restore cleanly on dispose.
    const prevGroundY = stage.ground.position.y
    const prevMaxDist = stage.controls.maxDistance
    const prevShadowRange = Math.abs(stage.sun.shadow.camera.right) || 80
    const prevSunTarget = stage.sun.target.position.clone()
    const prevStationBox0 = night.uStationBox.value[0].clone()
    const prevStationBox1 = night.uStationBox.value[1].clone()

    stage.setGroundY(DIMS.yGround - 0.03)
    stage.controls.maxDistance = 900
    stage.setShadowRange(120)

    // Station lighting box for the game's night fill shader on the train.
    night.uStationBox.value[0].makeTranslation(CENTRE_X, 0, 0).invert()
    night.uStationBox.value[1].makeTranslation(1e6, 0, 0)

    // Train
    const { material: steelMat, textures: steelTextures } = makeSteelMaterial()
    const trainGlass = new T.MeshStandardMaterial({
      color: 0x223036,
      roughness: 0.08,
      metalness: 0.6,
      transparent: true,
      opacity: 0.55,
    })
    const train = createTrain(steelMat, trainGlass, createSaloon())
    stage.adapterRoot.add(train.group)

    // Scale people (1.7 m figures for inspection)
    const personGeo = makePersonGeometry()
    const personMat = new T.MeshStandardMaterial({ roughness: 0.85 })
    const people = new T.InstancedMesh(personGeo, personMat, 64)
    people.name = 'station-scale-people'
    people.castShadow = people.receiveShadow = true
    people.frustumCulled = false
    stage.adapterRoot.add(people)

    const initialStation = Math.max(0, stations.findIndex((s) => s.en === 'Agargaon'))
    const state: {
      entrance: EntranceType | 'kit' | 'stair-lift'
      entranceLod: 0 | 1 | 2
      station: number
      kind: PlatformKind | 'uttara'
      outer: number
      lod: 'auto' | 0 | 1 | 2 | 3
      compareLods: boolean
      lifts: number
      roof: RoofType
      edge: 'auto' | RoofEdge
      show: Record<ExtraGroup, boolean>
    } = {
      entrance: 'kit',
      entranceLod: 0,
      station: initialStation,
      kind: stations[initialStation]?.en === 'Agargaon' ? 'island' : 'side',
      outer: UTTARA.outer,
      lod: 0,
      compareLods: false,
      lifts: 1,
      roof: 'vault',
      edge: 'auto',
      show: Object.fromEntries([...GROUPS, 'train', 'people'].map((g) => [g, true])) as Record<ExtraGroup, boolean>,
    }

    const materials = createStationMaterials()
    let atlas: SignAtlas | null = null
    let built: BuiltStation | null = null
    let spec: StationSpec = stationSpec('side', stationNames(state.station), undefined, state.lifts)
    // The Uttara North variant: all three levels, switched by the shared LOD system.
    let far: BuiltStation[] = []
    const lod = new LodController()
    let lastElapsed = 0
    const presets: CameraPreset[] = []

    const m4 = new T.Matrix4()
    const q = new T.Quaternion()
    const col = new T.Color()
    const up = new T.Vector3(0, 1, 0)
    const pos = new T.Vector3()
    const scaleOne = new T.Vector3(1, 1, 1)

    function placePeople() {
      const d = spec.dims
      const spots: [number, number, number][] = []
      if (spec.variant === 'uttara') {
        for (const [x, z] of [
          [5.2, -14.4],
          [8.6, 30.6],
          [-5.4, -40],
          [-10.9, 3.5],
          [-5.0, 47],
          [6.0, 50],
        ]) {
          spots.push([x, d.yPlatform, z])
        }
      } else if (spec.kind === 'island') {
        for (const [x, z] of [
          [3.9, -14.2],
          [-3.9, 18.2],
          [0.9, -31],
          [-3.4, 40],
          [3.4, 52],
          [-1.2, -50],
          [-3.6, 2.5],
          [4.4, 46.4],
        ]) {
          spots.push([x, d.yPlatform, z])
        }
      } else {
        for (const s of [-1, 1]) {
          for (const [x, z] of [
            [5.2, -14.4],
            [5.4, 30.6],
            [6.5, -40],
            [7.0, 3.5],
            [5.0, 47],
          ]) {
            spots.push([s * x, d.yPlatform, z])
          }
        }
      }
      for (const [x, z] of spec.variant === 'uttara'
        ? [
            [-26, 66],
            [-33, 20],
            [27, 40],
            [33, -10],
          ]
        : [
            [-22.5, 66],
            [-24.5, 40],
            [-19.5, -78],
            [20.0, 80],
          ]) {
        spots.push([x, d.yGround + 0.18, z])
      }
      spots.forEach(([x, y, z], i) => {
        q.setFromAxisAngle(up, (i * 2.39996) % (Math.PI * 2))
        pos.set(x + CENTRE_X, y, z)
        m4.compose(pos, q, scaleOne)
        people.setMatrixAt(i, m4)
        people.setColorAt(i, col.setHex(CLOTHES[i % CLOTHES.length]))
      })
      people.count = spots.length
      people.instanceMatrix.needsUpdate = true
      if (people.instanceColor) people.instanceColor.needsUpdate = true
    }

    function applyShow() {
      if (!built) return
      for (const [name, g] of built.parts) {
        g.visible = state.show[name as StationGroup] !== false
      }
      // the far levels have no toggles of their own
      train.group.visible = state.show.train
      people.visible = state.show.people
    }

    function syncNight() {
      const s = stage.getDayState()
      stage.scene.environmentIntensity = 0.1 + 0.2 * s.level
      materials.setNight(s.lamps)
    }

    function aimSun() {
      const s = stage.getDayState()
      stage.sun.target.position.set(CENTRE_X, -6, T.MathUtils.clamp(stage.controls.target.z, -60, 60))
      stage.sun.position.copy(stage.sun.target.position).addScaledVector(s.light, 300)
    }

    function refreshPresets() {
      const next = state.compareLods
        ? buildPresets(spec, true)
        : spec.variant === 'uttara'
          ? uttaraPresets(spec)
          : buildPresets(spec, false)
      presets.length = 0
      presets.push(...next)
      // the bar was drawn from the old list
      window.dispatchEvent(new CustomEvent('studio:presets-changed'))
    }

    function clearBuilt() {
      lod.unregister('station')
      for (const b of built ? [built, ...far] : []) {
        stage.adapterRoot.remove(b.group)
        b.dispose()
      }
      built = null
      far = []
    }

    function rebuild() {
      clearBuilt()
      if (atlas) {
        atlas.texture.dispose()
      }
      const nm = stationNames(state.station)
      if (state.kind === 'uttara') spec = uttaraSpec(nm, { outer: state.outer }, stations[0].length)
      else {
        spec = stationSpec(state.kind, nm, undefined, state.lifts)
        if (state.edge !== 'auto') spec.roofEdge = state.edge
        spec.roofType = state.roof
      }

      // One type at all four entrances, to look at it.
      if (state.entrance !== 'kit') {
        const type = state.entrance === 'stair-lift' ? 'stair' : state.entrance
        const lifts = state.entrance === 'stair-lift' || state.entrance === 'lift' ? 1 : 0
        spec.entrances = spec.entrances.map((e) => ({ ...e, type, lifts }))
      }

      atlas = createSignAtlas(nm)
      materials.setAtlas(atlas.texture)
      built = buildStation(spec, materials, atlas, { entranceLod: state.entranceLod, copies: true })
      stage.adapterRoot.add(built.group)
      const farLevels = spec.variant === 'uttara' ? ([1, 2] as const) : ([1, 2, 3] as const)
      far = farLevels.map((l) => buildStation(spec, materials, atlas!, { lod: l }))
      for (const b of far) stage.adapterRoot.add(b.group)
      const all = [built, ...far]
      if (state.compareLods) {
        // Place LOD0, LOD1, LOD2 (and LOD3 for standard stations) side by side for visual comparison.
        const step = spec.variant === 'uttara' ? 62 : 52
        all.forEach((b, i) => {
          b.group.position.x = CENTRE_X + i * step
          b.group.visible = true
        })
      } else {
        built.group.updateMatrixWorld(true)
        const d = spec.dims
        lod.register({
          id: 'station',
          lodClass: 'large',
          levels: all.map((b) => b.group),
          // the station itself, not its approaches and the street
          bounds: new T.Box3(new T.Vector3(CENTRE_X - d.half, d.yGround, -d.length / 2), new T.Vector3(CENTRE_X + d.half, d.yCrest, d.length / 2)),
          triangles: all.map((b) => b.stats.triangles),
          manageShadows: true,
        })
        const maxLod = all.length - 1
        lod.forceLod = (state.lod === 'auto' ? null : Math.min(state.lod, maxLod)) as 0 | 1 | 2 | null
      }

      // Front of the train at z = -60 (chainage 60 past the platform centre), matching the game.
      if (spec.variant === 'uttara') {
        // as in the station-end photo: heading north on the +x running line, its nose just out of the roof
        const x = CENTRE_X + spec.tracks[2]
        train.place((s) => ({ x, z: s }), spec.dims.length / 2 + 6, { x: 0, z: 0 })
      } else {
        const x = CENTRE_X + spec.tracks[spec.trainTrack]
        train.place((s) => ({ x, z: -s }), 60, { x: 0, z: 0 })
      }

      placePeople()
      applyShow()
      refreshPresets()
      built.update(stage.getHour() * 3600 + lastElapsed)
      syncNight()
    }

    // Build Tweakpane controls.
    const stationOptions: Record<string, number> = {}
    stations.forEach((s, i) => {
      stationOptions[`${s.en} · ${s.bn}`] = i
    })

    const stationBinding = panel.addBinding(state, 'station', {
      label: 'Station',
      options: stationOptions,
    })
    const layoutBinding = panel.addBinding(state, 'kind', {
      label: 'Layout',
      options: { Island: 'island', Side: 'side', 'Uttara North (4 tracks)': 'uttara' },
    })
    const liftsBinding = panel.addBinding(state, 'lifts', {
      label: 'Lifts / side',
      options: { '1': 1, '2': 2 },
    })
    const roofBinding = panel.addBinding(state, 'roof', {
      label: 'Roof type',
      options: { Vault: 'vault', Shells: 'shells' },
    })
    const edgeBinding = panel.addBinding(state, 'edge', {
      label: 'Roof edge',
      options: { Auto: 'auto', Red: 'red', Green: 'green' },
    })

    const rebuildBusy = () => void stage.runBusy('Rebuilding station…', () => rebuild())
    panel
      .addBinding(state, 'entrance', { label: 'Entrances', options: { 'As the kit': 'kit', Stair: 'stair', 'Stair + lift': 'stair-lift', 'Double stair': 'double-stair', 'Lift only': 'lift', Escalator: 'escalator' } })
      .on('change', () => rebuildBusy())
    panel.addBinding(state, 'entranceLod', { label: 'Entrance LOD', options: { LOD0: 0, LOD1: 1, LOD2: 2 } }).on('change', () => rebuildBusy())

    panel.addBinding(state, 'outer', { label: 'Outer tracks ±', min: 12.2, max: 14.5, step: 0.1 }).on('change', (e: { last?: boolean }) => e.last && state.kind === 'uttara' && rebuildBusy())
    panel
      .addBinding(state, 'compareLods', { label: 'Compare all LODs' })
      .on('change', () => rebuildBusy())
    panel
      .addBinding(state, 'lod', { label: 'Station LOD', options: { Auto: 'auto', LOD0: 0, LOD1: 1, LOD2: 2, LOD3: 3 } })
      .on('change', () => {
        if (state.compareLods) return
        const maxLod = far.length
        lod.forceLod = (state.lod === 'auto' ? null : Math.min(state.lod, maxLod)) as 0 | 1 | 2 | null
      })

    stationBinding.on('change', () => {
      const en = stations[state.station]?.en
      state.kind = en === 'Uttara North' ? 'uttara' : en === 'Agargaon' ? 'island' : 'side'
      layoutBinding.refresh()
      rebuildBusy()
    })
    layoutBinding.on('change', () => rebuildBusy())
    liftsBinding.on('change', () => rebuildBusy())
    roofBinding.on('change', () => rebuildBusy())
    edgeBinding.on('change', () => rebuildBusy())

    const layersFolder = panel.addFolder({ title: 'Show groups', expanded: true })
    for (const g of [...GROUPS, 'train', 'people'] as ExtraGroup[]) {
      const b = layersFolder.addBinding(state.show, g, { label: TOGGLE_LABELS[g] })
      b.on('change', () => applyShow())
    }

    rebuild()
    aimSun()

    return {
      presets,
      update(_dt, elapsed) {
        train.updateLod(stage.camera)
        lod.update(stage.camera, undefined, _dt)
        lastElapsed = elapsed
        aimSun()
        syncNight()
        built?.update(stage.getHour() * 3600 + elapsed)
      },
      onHourChange() {
        syncNight()
        built?.update(stage.getHour() * 3600 + lastElapsed)
      },
      stats() {
        if (!built) return 'station: none'
        const nm = stations[state.station]?.en ?? 'Station'
        const clk = clockText(stage.getHour() * 3600 + lastElapsed)
        const levels = [built, ...far].map((b, i) => `LOD${i} ${b.stats.triangles} tris/${b.stats.meshes}d`).join(' · ')
        if (state.compareLods) return `${nm} [Compare]: ${levels} · clock ${clk}`
        const shown = [built, ...far].findIndex((b) => b.group.visible)
        return `${nm} (${state.kind}): showing LOD${shown} · ${levels} · clock ${clk}`
      },
      dispose() {
        clearBuilt()
        lod.dispose()
        if (atlas) {
          atlas.texture.dispose()
          atlas = null
        }
        train.dispose()
        stage.adapterRoot.remove(train.group)
        stage.adapterRoot.remove(people)
        personGeo.dispose()
        personMat.dispose()
        for (const t of steelTextures) t.dispose()
        steelMat.dispose()
        trainGlass.dispose()
        materials.dispose()

        stage.setGroundY(prevGroundY)
        stage.controls.maxDistance = prevMaxDist
        stage.setShadowRange(prevShadowRange)
        stage.sun.target.position.copy(prevSunTarget)
        night.uStationBox.value[0].copy(prevStationBox0)
        night.uStationBox.value[1].copy(prevStationBox1)
      },
    }
  },
}
