// Studio Workbench adapter for the Dhaka vehicle fleet & 300-vehicle traffic (src/vehiclegen/index.ts).
import '@fontsource/noto-sans-bengali/bengali-700.css'
import * as T from 'three'
import { Fleet, loadVehicleMaterials, type FleetItem } from '../../../src/vehiclegen/index.ts'
import { cngVariant } from '../../../src/vehiclegen/cng.ts'
import { PROJECTED } from '../../../src/vehiclegen/projected.ts'
import { setVehicleLight, vehicleLight } from '../../../src/vehiclegen/shader.ts'
import { LOD_CONFIG, logicalProjScale, pickScreenPxLod, screenPx } from '../../../src/lod/policy.ts'
import { SPECS, mulberry32, samplePalette } from '../../../src/vehiclegen/specs.ts'
import { VEHICLE_TYPES, type Lod, type InteriorLight, type Palette, type TurnSignal, type VehicleType } from '../../../src/vehiclegen/types.ts'
import { buildConfigFolder } from '../../../src/editor/panel.ts'
import { subscribe } from '../../../src/editor/store.ts'
import type { CameraPreset, StudioAdapter } from './types'

type Mode = 'studio' | 'street' | 'variants'

/** Vehicles in the grid of variants, and how many stand in a row. */
const VARIANTS = 48
const PER_ROW = 8

/** The sharpest wheel angle in traffic, in radians (junction turns in src/traffic/sim.ts). */
const STEER_MAX = 0.5
/** Seconds for one sweep left, right and back. */
const STEER_PERIOD = 5

function makePavementTexture(): T.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const ctx = c.getContext('2d')!
  const im = ctx.createImageData(512, 512)
  const rng = mulberry32(315)
  for (let i = 0; i < im.data.length; i += 4) {
    const v = 184 + rng() * 71
    im.data[i] = im.data[i + 1] = im.data[i + 2] = v
    im.data[i + 3] = 255
  }
  ctx.putImageData(im, 0, 0)
  const t = new T.CanvasTexture(c)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.repeat.set(300, 300)
  t.anisotropy = 4
  return t
}

function toVec3Palette(p: Palette) {
  const vec = (s: string) => new T.Color(s).toArray() as [number, number, number]
  return { body: vec(p.body), stripe: vec(p.stripe), trim: vec(p.trim) }
}

function hexFromPaletteColor(c: string): string {
  return '#' + new T.Color(c).getHexString()
}

export const adapter: StudioAdapter = {
  id: 'vehicle',
  label: 'Vehicles',
  group: 'Assets',
  summary: 'Dhaka fleet studio & 300-vehicle traffic',
  cameraMode: 'orbit',
  hideGround: true,
  async mount(stage, panel) {
    const sunDir = stage.getDayState().light.clone().normalize()
    const light = vehicleLight()
    light.lampBoost.value = 3
    const materials = await loadVehicleMaterials(
      sunDir,
      { family: 'Noto Sans Bengali' },
      (name) => `/vehicles/${name}.webp`,
      light,
      'both',
    )
    // The stage's wire overlay has to roll and steer the wheels too.
    const wires = new Map<T.Material, T.ShaderMaterial>()
    const wireFor = (material: T.ShaderMaterial) => {
      let wire = wires.get(material)
      if (!wire) {
        wire = new T.ShaderMaterial({
          defines: material.defines,
          uniforms: material.uniforms,
          vertexShader: material.vertexShader,
          fragmentShader: 'void main(){gl_FragColor=vec4(0.,0.,0.,.55);}',
          wireframe: true,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
        wire.userData.shared = true
        wires.set(material, wire)
      }
      return wire
    }
    const fleet = new Fleet(materials, 300, 1)
    stage.adapterRoot.add(fleet)

    // Studio ground plane with subtle pavement noise.
    const pavementTex = makePavementTexture()
    const groundMat = new T.MeshStandardMaterial({
      color: '#b7baba',
      roughness: 0.98,
      map: pavementTex,
    })
    const ground = new T.Mesh(new T.PlaneGeometry(1200, 1200), groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    stage.adapterRoot.add(ground)

    // Multi-lane Dhaka avenue markings for Street · 300 mode.
    const road = new T.Group()
    const addMarkings = (color: string, boxes: number[][]) => {
      const mat = new T.MeshStandardMaterial({ color, roughness: 0.92 })
      const mesh = new T.InstancedMesh(new T.BoxGeometry(), mat, boxes.length)
      const m = new T.Matrix4()
      boxes.forEach(([x, y, z, w, h, d], i) => {
        mesh.setMatrixAt(i, m.makeScale(w, h, d).setPosition(x, y, z))
      })
      mesh.receiveShadow = true
      road.add(mesh)
    }
    const lanes: number[][] = []
    const median: number[][] = []
    const dark: number[][] = []
    for (const s of [-1, 1]) {
      lanes.push([s * 10.76, 0.003, 0, 0.12, 0.005, 520])
      for (let z = -260; z < 260; z += 6) {
        for (const x of [3.91, 7.27]) lanes.push([s * x, 0.003, z, 0.117, 0.005, 2.88])
      }
      for (let z = -260; z < 260; z += 1.4) {
        ;(Math.round(z / 1.4) % 2 ? median : dark).push([s * 11.25, 0.13, z, 0.66, 0.26, 1.4])
      }
    }
    for (let i = -195; i < 195; i++) {
      ;(i % 2 ? median : dark).push([0, 0.159, i * 1.38, 0.83, 0.318, 1.38])
    }
    addMarkings('#dbded8', lanes)
    addMarkings('#e5b436', median)
    addMarkings('#242927', dark)
    addMarkings('#99998f', [-1, 1].map((s) => [s * 17, 0.076, 0, 11, 0.15, 520]))
    stage.adapterRoot.add(road)

    // 1.7 m standing scale figure.
    const marker = stage.makePerson(1.7)
    stage.adapterRoot.add(marker)

    const query = new URLSearchParams(location.search)
    const initialType = VEHICLE_TYPES.find((t) => t === query.get('vehicle')) ?? 'city-bus'
    const initialSpec = SPECS[initialType]
    const state = {
      mode: 'studio' as Mode,
      type: initialType as VehicleType,
      cng: cngVariant(),
      /** Skin index for the selected type, or -1 to let each vehicle's seed choose. */
      skin: -1,
      /** Body colour of a type with one per vehicle, or -1 for the seed's. */
      colour: -1,
      travel: 0,
      braking: false,
      seed: 101,
      body: hexFromPaletteColor(initialSpec.palettes[0].body),
      stripe: hexFromPaletteColor(initialSpec.palettes[0].stripe),
      trim: hexFromPaletteColor(initialSpec.palettes[0].trim),
      weather: Math.round(initialSpec.defaultWeather * 100),
      damage: 31,
      lights: false,
      interior: 'auto' as InteriorLight,
      turn: 'off' as TurnSignal,
      roughness: false,
      lod: -1,
      steer: 0,
      autoRoll: false,
      speed: 10,
      autoSteer: false,
      person: true,
      moving: true,
    }

    let items: FleetItem[] = []
    let bounds: number[] = []
    let dirty = true

    const computeStudioView = (view: 'front' | 'side' | 'back'): CameraPreset => {
      const { L, H, W } = SPECS[state.type].dims
      const h = Math.max(H, 1.83)
      const side = view === 'side'
      const rear = view === 'back'
      const dir = new T.Vector3(side ? 1 : 0.806, side ? 0.048 : 0.265, side ? 0 : rear ? -0.755 : 0.755).normalize()
      const width = side ? L : L * dir.x + W * Math.abs(dir.z)
      const aspect = stage.camera.aspect || 1.6
      const zoom = Math.max((width + 0.12) / aspect, h + Math.abs(dir.y) * L * 0.56) * 1.35
      const d = zoom / (2 * Math.tan((stage.camera.fov * Math.PI) / 360)) + (side ? W * 0.51 : L * 0.249)
      const target = new T.Vector3(0, h * 0.49, 0)
      const eye = target.clone().addScaledVector(dir, d * (state.person ? 1.15 : 1))
      return {
        label: view === 'front' ? '¾ Front' : view === 'side' ? 'Side' : 'Rear',
        eye: [eye.x, eye.y, eye.z],
        target: [target.x, target.y, target.z],
      }
    }

    const presets: CameraPreset[] = [
      computeStudioView('front'),
      computeStudioView('side'),
      computeStudioView('back'),
      { label: 'Street High', eye: [18, 12, 32], target: [0, 1.0, 0] },
    ]

    const syncDefaultsForType = () => {
      const spec = SPECS[state.type]
      state.weather = Math.round(spec.defaultWeather * 100)
      state.damage = 31
      state.body = hexFromPaletteColor(spec.palettes[0].body)
      state.stripe = hexFromPaletteColor(spec.palettes[0].stripe)
      state.trim = hexFromPaletteColor(spec.palettes[0].trim)
    }

    const syncSeedPalette = () => {
      const p = samplePalette(SPECS[state.type], state.seed)
      state.body = hexFromPaletteColor(p.body)
      state.stripe = hexFromPaletteColor(p.stripe)
      state.trim = hexFromPaletteColor(p.trim)
    }

    const rebuildFleet = () => {
      const street = state.mode === 'street'
      const variants = state.mode === 'variants'
      fleet.cng = state.cng
      stage.setShadowRange(street || variants ? 38 : Math.max(6, SPECS[state.type].dims.L * 0.9))
      groundMat.color.set(street ? '#626566' : '#b7baba')
      road.visible = street
      marker.visible = state.person
      if (street) {
        marker.position.set(11.86, 0.15, 4)
        marker.rotation.y = 0
      }

      const rng = mulberry32(state.seed)
      const selected = toVec3Palette({ body: state.body, stripe: state.stripe, trim: state.trim })
      const previous = street && items.length === 300 && items[0]?.seed === state.seed ? items : undefined
      items = []
      bounds = []

      for (let lane = 0; lane < (street ? 6 : 1); lane++) {
        let z = 0
        const start = items.length
        for (let i = 0; i < (street ? 50 : variants ? VARIANTS : 1); i++) {
          const type = street ? VEHICLE_TYPES[Math.floor(rng() * VEHICLE_TYPES.length)] : state.type
          const spec = SPECS[type]
          const id = state.seed + items.length
          const color =
            type === state.type && !variants && (!street || i % 3 === 0) ? selected : toVec3Palette(samplePalette(spec, id))
          // Variants and traffic are each worn differently, as far as the sliders allow.
          const wear = street || variants
            ? Math.min(1, spec.defaultWeather * (0.45 + rng()) * (state.weather / 52))
            : state.weather * 0.01
          const damage = street || variants
            ? spec.maxDamage * Math.min(1, (rng() ** 1.45 * state.damage) / 31)
            : spec.maxDamage * state.damage * 0.01
          z += spec.dims.L / 2
          items.push({
            type,
            lod: 0,
            x: street
              ? (lane - 2.5) * 3.36 + Math.sign(lane - 2.5) * 0.55
              : variants
                ? ((PER_ROW - 1) / 2 - (i % PER_ROW)) * (spec.dims.W + 0.9)
                : 0,
            y: 0,
            z: street ? z : variants ? -Math.floor(i / PER_ROW) * (spec.dims.L + 1.2) : 0,
            heading: street && lane < 3 ? Math.PI : 0,
            ...color,
            seed: id,
            lights: +state.lights,
            braking: +state.braking,
            turn: state.turn,
            interior: state.interior,
            travel: street ? 0 : state.travel,
            steer: street ? 0 : state.steer,
            weather: wear,
            damage,
            skin: type === state.type && state.skin >= 0 ? state.skin : undefined,
            colour: type === state.type && state.colour >= 0 && (!street || i % 3 === 0) ? state.colour : undefined,
          })
          z += spec.dims.L / 2 + 1.2 + rng() * 2.6
        }
        bounds.push(z)
        if (street) {
          for (const v of items.slice(start)) v.z -= z / 2
        }
      }
      if (previous) {
        items.forEach((v, i) => {
          v.z = previous[i].z
          v.travel = previous[i].travel
        })
      }
      dirty = true
    }

    const folder = panel.addFolder({ title: 'Vehicles', expanded: true })
    const modeBinding = folder.addBinding(state, 'mode', {
      label: 'Mode',
      options: [
        { text: 'Studio', value: 'studio' },
        { text: 'Street · 300', value: 'street' },
        { text: `Variants · ${VARIANTS}`, value: 'variants' },
      ],
    })
    const typeBinding = folder.addBinding(state, 'type', {
      label: 'Vehicle type',
      options: VEHICLE_TYPES.map((t) => ({ text: SPECS[t].label, value: t })),
    })
    const cngBinding = folder.addBinding(state, 'cng', {
      label: 'CNG variant',
      options: { Projected: 'projected', Classic: 'classic' },
    })
    const skinOptions = () => [
      { text: 'By seed', value: -1 },
      ...(PROJECTED[state.type]?.skins ?? []).map((text, value) => ({ text, value })),
    ]
    const makeSkinBinding = () => {
      const binding = folder.addBinding(state, 'skin', { label: 'Skin', options: skinOptions(), index: 3 })
      binding.on('change', () => rebuildFleet())
      return binding
    }
    let skinBinding = makeSkinBinding()
    const makeColourBinding = () => {
      const names = PROJECTED[state.type]?.paint?.names ?? []
      const options = [{ text: 'By seed', value: -1 }, ...names.map((text, value) => ({ text, value }))]
      const binding = folder.addBinding(state, 'colour', { label: 'Body colour', options, index: 4 })
      binding.on('change', () => rebuildFleet())
      return binding
    }
    let colourBinding = makeColourBinding()
    const seedBinding = folder.addBinding(state, 'seed', { label: 'Seed', min: 0, max: 99999, step: 1 })
    const nextBtn = folder.addButton({ title: 'Next seed' })

    const paintFolder = folder.addFolder({ title: 'Paint & Wear', expanded: true })
    const paint = (['body', 'stripe', 'trim'] as const).map((key) =>
      paintFolder.addBinding(state, key, { label: key[0].toUpperCase() + key.slice(1), view: 'color' }),
    )
    paintFolder.addBinding(state, 'weather', { label: 'Weathering (%)', min: 0, max: 100, step: 1 })
    const damage = paintFolder.addBinding(state, 'damage', { label: 'Damage (%)', min: 0, max: 100, step: 1 })
    paintFolder.addBinding(state, 'lights', { label: 'Head & tail lights' })
    paintFolder.addBinding(state, 'braking', { label: 'Brake lights' })
    const interiorBinding = paintFolder.addBinding(state, 'interior', {
      label: 'Interior light',
      options: { 'Auto, by night': 'auto', On: 'on', Off: 'off' },
    })
    const turnBinding = paintFolder.addBinding(state, 'turn', {
      label: 'Turn signal',
      options: { Off: 'off', Left: 'left', Right: 'right', Hazard: 'hazard' },
    })
    const roughnessBinding = paintFolder.addBinding(state, 'roughness', { label: 'Show roughness' })
    const tuning = buildConfigFolder(folder, 'vehicles', { expanded: false })
    const sedanColours = buildConfigFolder(folder, 'sedan', { expanded: false })
    // Fleet reads the list on its next update.
    const stopColours = subscribe('sedan', () => (dirty = true))
    const microbusColours = buildConfigFolder(folder, 'microbus', { expanded: false })
    const stopMicrobus = subscribe('microbus', () => (dirty = true))

    const colours = buildConfigFolder(folder, 'rickshaw', { expanded: false })
    const bikeColours = buildConfigFolder(folder, 'motorcycle', { expanded: false })
    // Fleet reads the list on its next update.
    const stopBikeColours = subscribe('motorcycle', () => (dirty = true))

    const viewFolder = folder.addFolder({ title: 'View & Traffic', expanded: true })
    viewFolder.addBinding(state, 'lod', {
      label: 'Detail LOD',
      options: [
        { text: 'Auto', value: -1 },
        { text: 'LOD 0 (Close)', value: 0 },
        { text: 'LOD 1 (Mid)', value: 1 },
        { text: 'LOD 2 (Far)', value: 2 },
      ],
    })
    const personBinding = viewFolder.addBinding(state, 'person', { label: '1.7 m person' })
    const movingBinding = viewFolder.addBinding(state, 'moving', { label: 'Moving traffic' })
    const travelBinding = viewFolder.addBinding(state, 'travel', { label: 'Wheel travel (m)', min: 0, max: 3, step: 0.01 })
    const rollBinding = viewFolder.addBinding(state, 'autoRoll', { label: 'Auto roll' })
    const speedBinding = viewFolder.addBinding(state, 'speed', { label: 'Speed (km/h)', min: 0, max: 60, step: 1 })
    const steerBinding = viewFolder.addBinding(state, 'steer', {
      label: 'Steer (rad)',
      min: -STEER_MAX,
      max: STEER_MAX,
      step: 0.01,
    })
    const autoSteerBinding = viewFolder.addBinding(state, 'autoSteer', { label: 'Auto steer' })
    /** Which of the two the selected model can do, from the wheels in its closest LOD. */
    const wheels = () => {
      fleet.cng = state.cng
      const pivot = fleet.batch(state.type, 0).geometry.attributes.pivot
      let rolls = false
      let steers = false
      for (let i = 0; i < pivot.count; i++) {
        rolls ||= pivot.getX(i) > 0
        steers ||= pivot.getW(i) > 0.5
      }
      return { rolls, steers }
    }
    let travel = 0
    let steerPhase = 0

    const syncTrafficVisibility = () => {
      movingBinding.hidden = state.mode !== 'street'
      const { rolls, steers } = wheels()
      const still = state.mode === 'street'
      travelBinding.hidden = rollBinding.hidden = still || !rolls
      speedBinding.hidden = still || !rolls || !state.autoRoll
      steerBinding.hidden = autoSteerBinding.hidden = still || !steers
      travelBinding.disabled = state.autoRoll
      steerBinding.disabled = state.autoSteer
      cngBinding.hidden = state.type !== 'cng' && state.mode !== 'street'
      colourBinding.hidden = !PROJECTED[state.type]?.paint
      sedanColours.folder.hidden = !still && state.type !== 'sedan'
      microbusColours.folder.hidden = !still && state.type !== 'microbus'
      colours.folder.hidden = !PROJECTED[state.type]?.regions
      bikeColours.folder.hidden = !still && state.type !== 'motorcycle'
      // Blender models carry their own full-colour paint.
      const painted = state.type === 'cng' ? state.cng === 'classic' : !PROJECTED[state.type]
      for (const control of paint) control.hidden = !painted
      skinBinding.hidden = painted || (PROJECTED[state.type]?.skins?.length ?? 0) < 2
      // Skins come with a surface map. In the street they are on the other vehicles too.
      const { skins, surface } = PROJECTED[state.type] ?? {}
      const bare = !still && (painted || !skins)
      turnBinding.hidden = bare
      interiorBinding.hidden = bare || (!still && state.type === 'motorcycle') // it has no cabin
      roughnessBinding.hidden = tuning.folder.hidden = bare && !surface
      damage.hidden = state.mode === 'studio' && !painted && !skins && !surface
    }

    modeBinding.on('change', () => {
      void stage.runBusy(
        state.mode === 'street' ? 'Building 300-vehicle street…' : 'Switching to vehicle studio…',
        () => {
          syncTrafficVisibility()
          rebuildFleet()
          if (state.mode === 'street') {
            stage.applyPreset(presets[3])
          } else if (state.mode === 'variants') {
            const { L, W } = SPECS[state.type].dims
            const across = PER_ROW * (W + 0.9)
            stage.applyPreset({ label: 'Variants', eye: [across * 0.35, across * 0.42, across * 0.75], target: [0, 0.5, -2.2 * (L + 1.2)] })
          } else {
            stage.applyPreset(computeStudioView('front'))
          }
        },
      )
    })
    typeBinding.on('change', () => {
      syncDefaultsForType()
      state.skin = -1
      skinBinding.dispose()
      skinBinding = makeSkinBinding()
      state.colour = -1
      colourBinding.dispose()
      colourBinding = makeColourBinding()
      syncTrafficVisibility()
      presets.splice(0, 3, computeStudioView('front'), computeStudioView('side'), computeStudioView('back'))
      folder.refresh()
      rebuildFleet()
      if (state.mode === 'studio') stage.applyPreset(computeStudioView('front'))
    })
    cngBinding.on('change', () => {
      syncTrafficVisibility()
      rebuildFleet()
    })
    seedBinding.on('change', () => {
      syncSeedPalette()
      folder.refresh()
      rebuildFleet()
    })
    nextBtn.on('click', () => {
      state.seed = (Math.floor(state.seed) + 1) % 100000
      syncSeedPalette()
      folder.refresh()
      rebuildFleet()
    })
    paintFolder.on('change', () => {
      for (const { uniforms } of Object.values(materials)) {
        if (uniforms.roughnessView) uniforms.roughnessView.value = +state.roughness
      }
      rebuildFleet()
    })
    viewFolder.on('change', (ev: { target: unknown }) => {
      // Each toggle starts from the slider's pose, and gives it back when off.
      if (ev.target === rollBinding) travel = state.travel
      if (ev.target === autoSteerBinding) steerPhase = Math.asin(state.steer / STEER_MAX)
      if (ev.target === rollBinding || ev.target === autoSteerBinding) syncTrafficVisibility()
      rebuildFleet()
      if (ev.target === personBinding && state.mode === 'studio') {
        stage.applyPreset(computeStudioView('front'))
      }
    })

    const syncSun = () => {
      const day = stage.getDayState()
      sunDir.copy(day.light).normalize()
      setVehicleLight(light, day)
      light.night.value = day.lamps
      fleet.contacts.material.uniforms.daylight.value = day.level
    }

    syncSun()
    syncTrafficVisibility()
    rebuildFleet()
    stage.applyPreset(presets[0])

    return {
      presets,
      onHourChange: syncSun,
      stats: () => {
        const { L, W, H } = SPECS[state.type].dims
        return state.mode === 'street'
          ? `300 vehicles · ${state.moving ? 'moving' : 'paused'}`
          : `${SPECS[state.type].label} · ${L.toFixed(2)}×${W.toFixed(2)}×${H.toFixed(2)} m`
      },
      update(dt) {
        const street = state.mode === 'street'
        const moving = street && state.moving
        const projection = logicalProjScale(T.MathUtils.degToRad(stage.camera.fov), stage.renderer.domElement.clientHeight)
        const rolling = !street && state.autoRoll
        const steering = !street && state.autoSteer
        let refresh = dirty || moving || rolling || steering
        if (!street) {
          // The same `travel` and `steer` the traffic writes; the shader divides by each wheel's radius.
          if (rolling) travel += (state.speed / 3.6) * dt
          if (steering) steerPhase += (dt * 2 * Math.PI) / STEER_PERIOD
          for (const v of items) {
            if (rolling) v.travel = travel
            if (steering) v.steer = STEER_MAX * Math.sin(steerPhase)
          }
        }

        for (let i = 0; i < items.length; i++) {
          const v = items[i]
          const lane = Math.floor(i / 50)
          if (moving) {
            const n = bounds[lane]
            const speed = [1.28, 0, 0.76, 0.873, 0, 1.38][lane]
            v.z += speed * dt * (lane < 3 ? -1 : 1)
            v.travel = (v.travel ?? 0) + speed * dt
            if (v.z > n * 0.5) v.z -= n
            if (v.z < -n * 0.5) v.z += n
          }
          const d = Math.hypot(
            stage.camera.position.x - v.x,
            stage.camera.position.y - SPECS[v.type].dims.H * 0.5,
            stage.camera.position.z - v.z,
          )
          const px = screenPx(SPECS[v.type].dims.L, d, projection, true)
          const next = (state.lod >= 0 ? state.lod :
            pickScreenPxLod(px, v.lod, LOD_CONFIG.overrides.vehicles.detailPx, 0.2)) as Lod
          if (next !== v.lod) {
            v.lod = next
            refresh = true
          }
        }
        if (refresh) {
          const batches = fleet.batches.size
          fleet.update(items)
          for (const batch of fleet.batches.values()) batch.userData.wireMaterial ??= wireFor(batch.material)
          if (fleet.batches.size !== batches && (stage.getWireframe() || stage.getSolid())) stage.refreshViewModes()
          dirty = false
        }

        if (marker.visible && !street) {
          const yaw = Math.atan2(
            stage.camera.position.x - stage.controls.target.x,
            stage.camera.position.z - stage.controls.target.z,
          )
          const { W, L } = SPECS[state.type].dims
          const rightX = Math.cos(yaw)
          const rightZ = -Math.sin(yaw)
          const span = Math.abs(rightX) * W * 0.5 + Math.abs(rightZ) * L * 0.5 + 0.52
          marker.position.set(span * rightX, 0, span * rightZ)
          marker.rotation.y = yaw
        }
      },
      dispose() {
        tuning.dispose()
        sedanColours.dispose()
        stopColours()
        microbusColours.dispose()
        stopMicrobus()
        colours.dispose()
        bikeColours.dispose()
        stopBikeColours()
        folder.dispose()
        fleet.dispose()
        for (const wire of wires.values()) wire.dispose()
        for (const mat of Object.values(materials)) {
          for (const uniform of Object.values(mat.uniforms)) {
            if (uniform?.value instanceof T.Texture) uniform.value.dispose()
          }
          mat.dispose()
        }
        pavementTex.dispose()
      },
    }
  },
}
