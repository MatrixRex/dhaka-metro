import { createRenderer } from './renderer'
import { createPerf } from './perf'
import { stage } from './loading'
import { logicalProjScale, onQualityChange, setActiveQuality } from './lod/index.ts'
import * as T from 'three'
import { bulbs, scenery } from './scenery'
import { createCab, driver } from './cab'
import { createSaloon } from './saloon'
import { returnDistance, returnFrame, southbound, surveyAtReturn } from './return-track'
import { contactLine } from './pantograph'
import { createTrain } from './train'
import { type Sim, stations } from './sim'
import { line6 } from './route'
import { createFlycam } from './flycam'
import { createDayNight, DEFAULT_HOUR } from './daynight'
import { createSky } from './sky'
import { atmosphere, envTuning, setAtmosphere } from './env/atmosphere'
import { bend } from './guideway'
import { DIMS_SIDE } from './stationgen/types'
import { fogSky } from './agx'
import { night } from './nightlight'
import { loadKits, type View } from './kits'
import { platformSide } from './stationsite'
import { createShadows } from './shadows'
import { createShadowScene } from './shadowproxy'
import { createPost } from './post'
import { rideFeel } from './ridefeel'
import { createLights } from './lights'
import { createStationPortals } from './stationportals'
import { createStreetLights, lampRoadsFromNetwork } from './streetlights'
import { roadsOf } from './traffic'
import { GROUND } from './city'
import { loadCachedHorizonMask } from './horizon/mask'
import { HorizonPass } from './horizon/shader'
import {
  clearAutoProbe,
  detectGpuTier,
  loadSavedGraphics,
  lodToQualityName,
  PRESET_SETTINGS,
  presetForTier,
  saveAutoProbe,
  saveGraphicsMode,
  tuneAutoSettings,
  type GraphicsMode,
  type GraphicsSettings,
  type HorizonSetting,
} from './graphics/settings'

export async function createWorld(from = 0, time = { hour: DEFAULT_HOUR, speed: 1 }, graphics = 'Auto') {
  // Offline HTML embeds the same static assets as the hosted version.
  const inline = (globalThis as { metroFiles?: Record<string, string> }).metroFiles
  if (inline) T.DefaultLoadingManager.setURLModifier((url) => inline[url] ?? url)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(46, 1, 0.08, 1000)
  const api = 'WebGL 2'
  await stage(6, 'Starting graphics…', api)
  // The line is kept in surveyed metres. Everything is drawn relative to an origin that
  // follows the train, because positions far from zero shake in 32-bit floats.
  const worldRoot = new T.Group()
  scene.add(worldRoot)
  const origin = new T.Vector3()
  const rig = { car: new T.Matrix4(), origin }
  const frameAt = (s: number) => line6.frame(s)
  const probes = createRenderer(scene, rig)
  const renderer = probes.renderer
  const gl = renderer.getContext()
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu: string = (debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) || 'Adapter details unavailable'
  const perf = createPerf(renderer, () => {
    let lights = 0
    scene.traverse((o) => (lights += +!!(o as T.Light).isLight))
    return lights
  })
  const canvas = renderer.domElement
  document.body.prepend(canvas)
  const post = createPost(renderer, scene, camera)
  post.lamp(bulbs, 1.5, 4.5)
  const sun = new T.DirectionalLight(0xffe2bc, 3.0)
  const ambient = new T.HemisphereLight(0xe0efff, 0xb8b2a9, 2.33)
  sun.layers.enable(7)
  ambient.layers.enable(7)
  scene.add(sun, sun.target, ambient)
  const shadows = createShadows(renderer, scene, sun)
  // Every real light there will be, made now so that no shader is built again later. It must
  // come before createShadowScene, which wraps the shadow pass around this one.
  const lights = createLights(renderer, scene, worldRoot, graphics)
  const fog = (scene.fog = new T.FogExp2(0xd1deeb, 0.0022))
  await stage(12, 'Loading station lettering…', api)
  await document.fonts.load('bold 24px "Noto Sans Bengali"', stations.map((s) => s.bn).join(''))
  await stage(16, 'Loading textures…', api)
  const manager = T.DefaultLoadingManager
  manager.onProgress = (_url, done, total) => {
    window.metroProgress(
      16 + Math.floor((28 * done) / total),
      'Loading textures…',
      done + ' of ' + total + ' images',
    )
  }
  const day = createDayNight(time.hour, time.speed)
  // The vehicle shaders keep this vector, which the clock moves in place.
  const { updateScene, steel, corridor, roads, viaduct, yard, vehicles, traffic, trees, buildings, setStationDebug, stationLodCounts } = await scenery(
    scene,
    worldRoot,
    stations[from].at,
    loadKits(day.state.light, renderer),
    day.clock,
  )
  manager.onProgress = () => {}
  await vehicles.prebuild(68)
  const casters = createShadowScene(renderer, scene, worldRoot, corridor)
  const newNetwork = roads?.mode === 'new' ? roads.network : undefined
  const street = createStreetLights(
    worldRoot,
    corridor,
    newNetwork ? lampRoadsFromNetwork(newNetwork) : roadsOf(corridor),
    post.lamp,
    newNetwork ? roads!.sections.groundAt : undefined,
  )
  post.emitter(street.glare)
  const stationPortals = createStationPortals(worldRoot)
  const oncomingGlass = new T.MeshStandardMaterial({
    color: 0x0d1720,
    roughness: 0.14,
    metalness: 0.72,
    transparent: false,
    depthWrite: true,
  })
  const sky = createSky(renderer, scene)
  const horizonMask = await loadCachedHorizonMask('/route/horizon-mask.bin.gz')
  const horizonPass = horizonMask ? new HorizonPass(horizonMask) : null
  if (horizonPass) {
    horizonPass.setGroundY(GROUND)
    horizonPass.setShowRing(false)
    post.setHorizon(horizonPass, sun, ambient)
  }
  await stage(68, 'Building the six-car train…', api)
  const train = createTrain(steel, probes.glass, createSaloon())
  const wire = viaduct && contactLine(viaduct.plan)
  if (wire) train.setWire((s, inverse, z, track) => wire(southbound.surveyAt(s), inverse, z, track))
  await stage(76, 'Fitting the cab and passenger cars…', api)
  const cab = createCab(probes.glass.uniforms.onboard)
  const rearCab = cab.group.clone()
  rearCab.rotation.y = Math.PI
  rearCab.position.z = 120
  train.cars[0].add(cab.group)
  train.cars[5].add(rearCab)
  post.dressTrain(train.group, true, steel)
  scene.add(train.group)
  // The headlight halos grow as it darkens, and unlit paint dims with the daylight.
  const halos: { sprite: T.Sprite; size: number }[] = []
  const paints = new Set<T.MeshBasicMaterial>()
  function collect(root: T.Object3D) {
    root.traverse((o) => {
      if (o instanceof T.Sprite) halos.push({ sprite: o, size: o.scale.x })
      const m = (o as T.Mesh).material as T.MeshBasicMaterial | undefined
      if (m && !Array.isArray(m) && m.userData.paint) paints.add(m)
    })
  }
  collect(train.group)
  camera.rotation.order = 'YXZ'
  const target = new T.Vector3()
  let refreshed = -Infinity,
    refreshedAt = day.clock.hour
  /** Reflections and environment light follow the sky, a few times a minute at most. */
  function refreshSurroundings(force = false) {
    const now = performance.now(),
      every = Math.abs(day.state.elevation) < 15 ? 2000 : 10000
    if (!force && (now - refreshed < every || day.clock.hour === refreshedAt)) return
    refreshed = now
    refreshedAt = day.clock.hour
    sky.refresh()
    probes.invalidate()
  }
  /** Hands the state of the clock to the lights, fog, sky and everything that glows. */
  function applyLight() {
    const s = day.state
    sun.color.copy(s.sunColour)
    sun.intensity = s.sunPower
    ambient.color.copy(s.sky)
    ambient.groundColor.copy(s.ground)
    ambient.intensity = s.ambient
    post.setLight(s)
    renderer.toneMappingExposure = s.exposure
    sky.set(s)
    setAtmosphere(s, s.exposure)
    // The fog takes its colour from the sky; this is for the shaders that only tint with it.
    fog.color.copy(atmosphere.uHorizon.value)
    fogSky[15] = camera.far
    probes.setNight(s.lamps)
    vehicles.setLight(s)
    for (const { sprite, size } of halos) sprite.scale.setScalar(size * (1 + 0.7 * s.lamps))
    for (const m of paints) m.color.setScalar(s.level)
    shadows.aim(s.light)
  }
  // The hall of each of the two nearest stations, for the lamp light.
  const hall = new T.Matrix4(),
    up = new T.Vector3(0, 1, 0),
    one = new T.Vector3(1, 1, 1),
    centre = new T.Vector3(),
    turned = new T.Quaternion()
  function placeHalls(p: number) {
    const near = [...stations].sort((a, b) => Math.abs(p - a.at + 60) - Math.abs(p - b.at + 60))
    for (let i = 0; i < 2; i++) {
      const f = bend(2.15, 60 - near[i].at)
      centre.set(f.x, 0, f.z).sub(origin)
      hall.compose(centre, turned.setFromAxisAngle(up, f.heading), one)
      night.uStationBox.value[i].copy(hall).invert()
    }
  }
  const fly = createFlycam()
  let devFocus: number | null = null
  const seen: View = { eye: new T.Vector3(), frustum: new T.Frustum(), projScale: 1 }
  const clip = new T.Matrix4(),
    shift = new T.Matrix4()
  /** Picks what to draw of the moving things, once the camera is where it will be. */
  function present(dt = 0) {
    camera.updateMatrixWorld()
    seen.eye.copy(camera.position).add(origin)
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    seen.frustum.setFromProjectionMatrix(clip.multiply(shift.makeTranslation(-origin.x, 0, -origin.z)))
    // Use logical CSS height (never lowered render scale) so pxScale is the sole quality knob.
    seen.projScale = logicalProjScale(T.MathUtils.degToRad(camera.fov), innerHeight)
    return traffic.present(seen, dt)
  }
  function locate(p: number) {
    const f = frameAt(p)
    if (Math.hypot(f.x - origin.x, f.z - origin.z) > 1000) {
      origin.set(Math.round(f.x), 0, Math.round(f.z))
      worldRoot.position.copy(origin).negate()
      vehicles.setOrigin(origin)
      roads?.setOrigin(origin)
      viaduct?.setOrigin(origin)
      lights.invalidate()
    }
    train.place(southbound.frame, southbound.distance(p), origin, p)
    placeHalls(p)
    rig.car.copy(train.cars[0].matrix)
  }
  let oncoming: ReturnType<typeof createTrain> | undefined,
    building = false,
    other: { s: number; doors: number } | undefined
  function placeOncoming() {
    if (!oncoming) return
    oncoming.group.visible = !!other
    if (!other) return
    oncoming.setDoors(other.doors, platformSide(other.s))
    oncoming.place(returnFrame, returnDistance(other.s), origin)
  }
  /** Where the northbound train is, or nothing when there is none near. */
  function setOncoming(next: typeof other) {
    other = next
    dirty = true
    if (!next || oncoming || building) return
    building = true
    // Non-player trains omit the saloon interior (~174k tris saved) and use opaque tinted glass.
    const extra = createTrain(steel, oncomingGlass)
    extra.setNorthbound()
    if (wire) extra.setWire((s, inverse, z, track) => wire(surveyAtReturn(s), inverse, z, track), 1)
    collect(extra.group)
    post.dressTrain(extra.group, false)
    applyLight()
    // Build its shaders off screen, so that adding it does not freeze the game.
    extra.place(returnFrame, returnDistance(next.s), origin)
    post
      .compile(() => renderer.compileAsync(extra.group, camera, scene))
      .catch((e) => console.warn('Could not prepare the second train', e))
      .then(() => {
        oncoming = extra
        scene.add(extra.group)
      })
  }
  let view = 0,
    angle = -0.52,
    elevation = 0.051,
    zoom = 1,
    quality = 'Auto',
    scale = 1,
    frameTime = 16.67,
    age = 0
  const savedGfx = loadSavedGraphics(gpu)
  let gfxMode: GraphicsMode = graphics === 'Auto' ? savedGfx.mode : (['Low', 'Balanced', 'High', 'Custom'].includes(graphics) ? (graphics as GraphicsMode) : 'Auto')
  let gfx: GraphicsSettings = graphics === 'Auto' ? { ...savedGfx.settings } : gfxMode === 'Custom' ? { ...savedGfx.settings } : { ...(PRESET_SETTINGS[graphics as 'Low' | 'Balanced' | 'High'] ?? presetForTier(detectGpuTier(gpu))) }
  // Auto startup perf-probe state (measures ~16 active frames, steps down/up, caches per GPU).
  let probeSamples: number[] = []
  let probeWarmup = 4
  let probeSteps = 0
  let probeDone = gfxMode !== 'Auto' || (() => {
    try {
      const c = JSON.parse(localStorage.getItem('dhaka-metro.auto-probe.v1') ?? '{}')
      return Boolean(c[gpu])
    } catch { return false }
  })()
  const cabFrontPos = new T.Vector3(),
    cabRearPos = new T.Vector3()
  const heading = new T.Vector3()
  const invCar = new T.Matrix4()
  const localCam = new T.Vector3()
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  let dirty = true,
    pan = 0,
    tilt = 0
  // A building that arrives while the game is parked still has to be drawn.
  buildings.onReady(() => (dirty = true))
  function resize() {
    dirty = true
    const dpr = Math.min(devicePixelRatio, gfx.lod === 'low' ? 1.25 : 1.65),
      ratio = Math.min(dpr, Math.sqrt(3100000 / (innerWidth * innerHeight))) * scale
    renderer.setPixelRatio(ratio)
    renderer.setSize(innerWidth, innerHeight)
    post.setSize()
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
  }
  function applyGraphics(mode: GraphicsMode, next: GraphicsSettings, persist = true) {
    gfxMode = mode
    gfx = { ...next }
    quality = mode === 'Auto' ? 'Auto' : mode
    const lodName = lodToQualityName(gfx.lod)
    const lodProfile = setActiveQuality(lodName)
    traffic.setQuality(lodProfile)
    lights.setQuality(lodName)
    shadows.setQuality(gfx.shadows)
    post.applySettings(gfx)
    post.setHorizonDistance(
      gfx.lod === 'high' ? 720 : gfx.lod === 'balanced' ? 480 : 260,
      gfx.lod === 'high' ? 120 : gfx.lod === 'balanced' ? 90 : 60,
    )
    probes.setQuality(gfx.probes)
    scale = gfx.scale
    age = 0
    if (persist) saveGraphicsMode(mode, mode === 'Custom' ? gfx : undefined)
    resize()
  }
  function setQuality(q: string) {
    if (q === 'Auto') {
      const tier = detectGpuTier(gpu)
      clearAutoProbe(gpu)
      probeSamples = []
      probeWarmup = 4
      probeSteps = 0
      probeDone = false
      applyGraphics('Auto', presetForTier(tier), true)
      return
    }
    const preset = PRESET_SETTINGS[q as 'Low' | 'Balanced' | 'High']
    probeDone = true
    if (preset) applyGraphics(q as GraphicsMode, preset, true)
    else applyGraphics('Custom', gfx, true)
  }
  onQualityChange((_q, prof) => {
    traffic.setQuality(prof)
    dirty = true
  })
  applyGraphics(gfxMode, gfx, false)
  addEventListener('resize', resize)
  let drag: number | null = null
  canvas.onpointerdown = (e) => {
    if (view === 2 && !fly.active) return
    drag = e.pointerId
    canvas.setPointerCapture(drag)
  }
  canvas.onlostpointercapture = () => (drag = null)
  canvas.onpointermove = (e) => {
    if (e.pointerId !== drag) return
    dirty = true
    if (fly.active) return fly.look(e.movementX, e.movementY)
    if (view === 3 || view === 1) {
      const max = view === 3 ? Math.PI : 1.24
      pan = T.MathUtils.clamp(pan - e.movementX * 0.004, -max, max)
      tilt = T.MathUtils.clamp(tilt - e.movementY * 0.004, -0.77, 0.69)
      return
    }
    angle += e.movementX * 0.006
    elevation = T.MathUtils.clamp(elevation + e.movementY * 0.005, -0.042, 1.12)
  }
  canvas.onwheel = (e) => {
    dirty = true
    if (fly.active) return fly.wheel(e.deltaY)
    zoom = T.MathUtils.clamp(zoom + e.deltaY * 0.0007, 0.74, 2.3)
  }
  const switchView = (v: number) => {
    dirty = true
    pan = tilt = 0
    view = v
    angle = -0.52
    elevation = 0.051
    zoom = 1
  }
  function draw(s: Sim, dt: number, active: boolean) {
    if (!dirty && !active && !fly.active) return
    dirty = false
    perf.begin()
    if (dt > 0 && dt < 0.25 && active) {
      const ms = dt * 1000
      frameTime += 0.055 * (ms - frameTime)
      age += dt
      // Tiny startup Auto perf probe: tune features once, cache per GPU.
      if (gfxMode === 'Auto' && !probeDone) {
        if (probeWarmup > 0) {
          probeWarmup--
        } else {
          probeSamples.push(ms)
          if (probeSamples.length >= 16) {
            const sorted = probeSamples.slice().sort((a, b) => a - b)
            const median = sorted[sorted.length >> 1]
            probeSamples = []
            const tuned = probeSteps < 3 ? tuneAutoSettings(gfx, median) : null
            if (tuned) {
              probeSteps++
              probeWarmup = 3
              applyGraphics('Auto', tuned, false)
            } else {
              probeDone = true
              saveAutoProbe(gpu, gfx)
            }
          }
        }
      } else if (gfxMode === 'Auto' && age > 2) {
        age = 0
        const next =
          frameTime > 30 ? Math.max(0.56, scale - 0.08) : frameTime < 16 ? Math.min(1, scale + 0.05) : scale
        if (Math.abs(next - scale) > 0.01) {
          scale = next
          gfx.scale = next
          resize()
        }
      }
    }
    const p = s.position
    const reduced = scale < 0.8
    if (fly.active) fly.update(dt)
    const streamAt = fly.active && devFocus !== null ? devFocus : p
    camera.far = reduced ? 700 : 1000
    // Match 3D city far-cull closer to where Horizon Raycast takes over (huge tri win on Low/iGPU).
    const cityView = gfx.lod === 'low' ? (gfx.horizon !== 'off' ? 280 : 520) : camera.far
    fog.density = (reduced ? envTuning.fogDensityReduced : envTuning.fogDensity) * day.state.density
    train.setDoors(s.doors, platformSide(p))
    if (active) day.advance(dt)
    applyLight()
    refreshSurroundings()
    locate(streamAt)
    atmosphere.uTime.value += dt
    atmosphere.uOrigin.value.copy(origin)
    fogSky[18] = origin.x
    fogSky[19] = origin.z
    placeOncoming()
    if (view === 1 || !active || age % 0.25 < dt) cab.update(s, camera.aspect)
    const ride = rideFeel(p, s.speed, s.reverser < 0 ? -1 : 1)
    if (calm.matches) ride.rush = ride.x = ride.y = ride.pitch = ride.yaw = ride.roll = 0
    const shake = ride.y * 0.5
    // A longer station's end wall is further out, and the camera comes in that much sooner.
    const gap = Math.min(...stations.map(({ at, length }) => Math.abs(p - (at - 60)) - (length - DIMS_SIDE.length) / 2))
    const blend = 1 - T.MathUtils.smoothstep(gap, 81, 113)

    const mix = (a: number, b: number) => T.MathUtils.lerp(a, b, blend)
    camera.fov = 46
    if (view === 0) {
      // The lens widens with speed and the camera closes in, so the train stays nearly the
      // same size while everything around it sweeps past faster.
      camera.fov = 46 + 16 * ride.rush
      const closer = Math.pow(Math.tan(T.MathUtils.degToRad(23)) / Math.tan(T.MathUtils.degToRad(camera.fov / 2)), 0.75)
      const r = 14.6 * zoom * closer * Math.max(1, Math.pow(1.48 / camera.aspect, 0.53))
      const az = angle * Math.min(1, camera.aspect / 0.85)
      const z = 6.25
      // Slightly looser reach inside stations for freer camera movement; keep outside car body.
      const reach = T.MathUtils.lerp(r, 2.8, Math.min(1, blend * 3))
      const clampedR = blend < 0.05 ? Math.max(3.6, r) : r
      camera.position.set(
        // At a platform the pose is in the track's opening of the station's end wall, and the
        // orbit keeps inside it on the way in.
        T.MathUtils.clamp(mix(Math.sin(az) * Math.cos(elevation) * clampedR, 1.8 * platformSide(p)), -reach, reach),
        mix(1.85 + Math.sin(elevation) * clampedR, 4.65),
        z - mix(Math.cos(az) * Math.cos(elevation) * clampedR, 13.6),
      )
      target.set(0, mix(2.22, 1.68), z)
      camera.position.x += ride.x
      camera.position.y += ride.y
      if (camera.aspect < 1) camera.fov += blend * (1 - camera.aspect) * 48
    } else if (view === 1) {
      camera.position.set(...driver.eye)
      camera.position.y += shake
      target.set(...driver.target)
      camera.fov = driver.fov
    } else if (view === 3) {
      camera.position.set(0, 2.54 + shake, 4.35)
      target.set(0.25, 2.27, 8)
      camera.fov = 73
    } else {
      camera.position.set(0.22, mix(7.8, 4.38), 8)
      target.set(0, 1.2, -22)
      camera.fov = 60
    }
    // Camera positions above are in the leading car.
    camera.position.applyMatrix4(rig.car)
    camera.lookAt(target.applyMatrix4(rig.car))
    if (view === 0) {
      camera.rotateX(ride.pitch)
      camera.rotateY(ride.yaw)
      camera.rotateZ(ride.roll)
    }
    if (view === 1 || view === 3) {
      camera.rotation.y += pan
      camera.rotation.x += tilt
    }
    if (fly.active) {
      camera.position.copy(fly.position).sub(origin)
      camera.rotation.copy(fly.rotation)
      camera.fov = 60
    }
    camera.updateProjectionMatrix()
    const inside = !fly.active && (view === 1 || view === 3)
    const insideSaloon = !fly.active && view === 3
    const inCab = !fly.active && view === 1
    // Two-way station portal fog cards: dark outside->in hides far interiors; bright inside->out hides outer city on Low.
    const eyeWorld = localCam.copy(camera.position).add(origin)
    const portalState = stationPortals.update(
      eyeWorld,
      streamAt,
      day.state.lamps,
      gfx.lod === 'low' && !fly.active && !inside,
      true,
    )
    updateScene(streamAt, cityView, 3, undefined, portalState)
    const horizonWanted = gfx.horizon !== 'off'
    post.setHorizonEnabled(horizonWanted)
    // Cull high-poly driving cabs (73.7k tris each) when viewing from outside > 18 m away.
    cabFrontPos.set(0, 2.2, 1.5).applyMatrix4(train.cars[0].matrix)
    cabRearPos.set(0, 2.2, 118.5).applyMatrix4(train.cars[5].matrix)
    const cabOnly = inCab && !gfx.cabCctv
    const hideSaloon = cabOnly || (gfx.lod === 'low' && !insideSaloon && !fly.active)
    cab.group.visible = inCab || camera.position.distanceToSquared(cabFrontPos) < 18 * 18
    rearCab.visible = !cabOnly && camera.position.distanceToSquared(cabRearPos) < 18 * 18
    train.updateLod(camera, insideSaloon, cabOnly, hideSaloon)
    if (oncoming?.group.visible) oncoming.updateLod(camera, false, false, true)
    viaduct?.updateLod(camera, origin)
    yard?.updateLod(camera, origin)
    probes.update(streamAt, inside, gfx.lod === 'low', reduced)
    if (present(dt)) dirty = true
    street.update(streamAt)
    if (casters.update(streamAt, shadows.range, !active)) {
      shadows.invalidate()
      lights.invalidate()
    }
    lights.update(
      {
        camera,
        origin,
        position: p,
        car: train.cars[0].matrix,
        other: oncoming?.group.visible && other ? { car: oncoming.cars[0].matrix, position: other.s } : undefined,
        lamps: day.state.lamps,
      },
      dt,
    )
    if (lights.busy) dirty = true
    // Only redraw shadows when invalidated (camera/origin/scene change); avoids idle redraw waste.
    shadows.update(camera, origin, false)
    post.render(
      dt,
      {
        riding: !fly.active,
        inside,
        speed: s.speed,
        forward: heading.setFromMatrixColumn(rig.car, 2).multiplyScalar(s.reverser < 0 ? 1 : -1).normalize(),
        position: p,
        origin,
        fogDensity: fog.density,
      },
      halos,
    )
    if (view === 1 && gfx.cabCctv) cab.video(renderer, scene, camera, train.cars)
    else if (!gfx.cabCctv) cab.clearVideo()
    perf.end(scale)
  }
  /** Where the camera is in world metres, and the way it faces on the ground. */
  function ear() {
    const { x, y, z } = camera.position
    camera.getWorldDirection(heading)
    return { x: x + origin.x, y, z: z + origin.z, fx: heading.x, fz: heading.z }
  }
  /** Camera position in the leading car's local frame (matching src/sound/space.ts). */
  function trainLocal() {
    invCar.copy(rig.car).invert()
    localCam.copy(camera.position).applyMatrix4(invCar)
    return { x: localCam.x, y: localCam.y + 11, z: localCam.z }
  }
  /** Switches the free camera on or off, and reports which it now is. */
  function toggleFly(s: Sim) {
    if (fly.active) {
      fly.exit()
      devFocus = null
    } else fly.enter(camera.position.clone().add(origin), camera.quaternion)
    dirty = true
    return fly.active
  }
  function focus(chainage: number | null) {
    devFocus = chainage
    if (chainage !== null) {
      locate(chainage)
      updateScene(chainage, camera.far, Infinity)
      casters.update(chainage, shadows.range, true)
      refreshSurroundings(true)
      probes.prepareExterior(chainage)
    }
    dirty = true
  }
  // Build everything around a new starting point before the next frame.
  function rebuild(from: number) {
    const p = stations[from].at
    locate(p)
    updateScene(p, camera.far, Infinity)
    casters.update(p, shadows.range, true)
    applyLight()
    refreshSurroundings(true)
    probes.prepareExterior(p)
    dirty = true
  }
  async function prepare(s: Sim) {
    await stage(81, 'Loading cab and passenger reflections…', api)
    await probes.loadInterior()
    await stage(86, 'Preparing exterior reflections…', api)
    locate(s.position)
    updateScene(s.position, camera.far)
    const blocks = buildings.pending(s.position)
    await buildings.load(s.position, camera.far, (left) =>
      stage(88, 'Putting up the buildings…', Math.max(1, blocks - left) + ' of ' + blocks + ' blocks'),
    )
    casters.update(s.position, shadows.range, true)
    cab.update(s)
    // The environment must exist before the shaders that sample it are compiled.
    applyLight()
    refreshSurroundings(true)
    probes.prepareExterior(s.position)
    await stage(91, 'Compiling graphics…', api + ' · Starting')
    camera.position.set(-7, 2.6, -6).applyMatrix4(rig.car)
    camera.lookAt(target.set(0, 2.22, 6.25).applyMatrix4(rig.car))
    // Every vehicle and tree batch draws while loading, so none is compiled or uploaded during play.
    vehicles.fleet.warm = trees.warm = true
    // Batch-compile unique materials in small slices and yield between batches so D3D11/Chrome
    // never stalls the whole browser compiling 140+ shaders in one blocking burst.
    const seenMats = new Set<string>()
    const queue: { mesh: T.Mesh; geo: T.BufferGeometry; mat: T.Material; instanced: boolean }[] = []
    scene.traverse((obj) => {
      if (!(obj as T.Mesh).isMesh) return
      const mesh = obj as T.Mesh
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      const instanced = !!(mesh as T.InstancedMesh).isInstancedMesh
      for (const mat of mats) {
        if (!mat) continue
        const mAny = mat as T.Material & { customProgramCacheKey?: () => string; map?: unknown; normalMap?: unknown; roughnessMap?: unknown; alphaMap?: unknown; vertexColors?: boolean; transparent?: boolean; envMap?: unknown; side?: number }
        const pkey = typeof mAny.customProgramCacheKey === 'function' ? mAny.customProgramCacheKey() : ''
        // Dedupe by shader signature (not uuid) so we don't call compileAsync 3x+ on identical programs.
        const key = `${mat.type}|${pkey}|${instanced ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${mesh.castShadow ? 1 : 0}|${mAny.map ? 1 : 0}${mAny.normalMap ? 1 : 0}${mAny.roughnessMap ? 1 : 0}${mAny.alphaMap ? 1 : 0}${mAny.vertexColors ? 1 : 0}${mAny.transparent ? 1 : 0}${mAny.envMap ? 1 : 0}${mAny.side ?? 0}`
        if (seenMats.has(key)) continue
        seenMats.add(key)
        queue.push({ mesh, geo: mesh.geometry, mat, instanced })
      }
    })
    const batchSize = 5
    const tCompile = performance.now()
    for (let i = 0; i < queue.length; i += batchSize) {
      const slice = queue.slice(i, i + batchSize)
      const group = new T.Group()
      for (const { mesh, geo, mat, instanced } of slice) {
        const dummy = instanced ? new T.InstancedMesh(geo, mat, 1) : new T.Mesh(geo, mat)
        dummy.receiveShadow = mesh.receiveShadow
        dummy.castShadow = mesh.castShadow
        dummy.customDepthMaterial = mesh.customDepthMaterial
        dummy.layers.mask = mesh.layers.mask
        dummy.frustumCulled = false
        group.add(dummy)
      }
      await stage(
        91 + Math.round(((i + slice.length) / Math.max(1, queue.length)) * 3),
        'Compiling graphics…',
        `${Math.min(i + slice.length, queue.length)} of ${queue.length} shaders`,
      )
      await post.compile(() => renderer.compileAsync(group, camera, scene))
      // Yield a short breath so Windows ANGLE/D3D11 stays responsive to the browser UI.
      await new Promise((r) => setTimeout(r, 16))
    }
    if (import.meta.env.DEV) {
      const progs = renderer.info.programs ?? []
      const byName = new Map<string, number>()
      for (const p of progs) {
        const k = p.name || 'unnamed'
        byName.set(k, (byName.get(k) ?? 0) + 1)
      }
      const dupes = [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)
      console.info(
        `[shaders] ${progs.length} programs (${queue.length} unique signatures) compiled in ${Math.round(performance.now() - tCompile)} ms`,
        JSON.stringify(dupes),
      )
    }
    // Compilation alone misses resources only visible from inside the train.
    // Draw each view behind the loading screen with a yield between views so Chrome stays responsive.
    const yieldFrame = () => new Promise((r) => setTimeout(r, 16))
    await stage(94, 'Preparing the driver’s view…', api)
    switchView(1)
    draw(s, 0, false)
    await yieldFrame()
    await stage(96, 'Preparing passenger and roof views…', api)
    for (const v of [3, 2]) {
      switchView(v)
      draw(s, 0, false)
      await yieldFrame()
    }
    await stage(98, 'Rendering the first frame…', api)
    vehicles.fleet.warm = trees.warm = false
    switchView(0)
    draw(s, 0, false)
  }
  /** Sets the clock. A speed of zero freezes it. */
  function setTime(hour = day.clock.hour, speed?: number) {
    const moved = hour !== day.clock.hour
    day.set(hour, speed)
    if (moved) {
      applyLight()
      refreshSurroundings(true)
    }
    dirty = true
  }
  let lodDebugOn = false
  function setLodDebug(on: boolean) {
    lodDebugOn = on
    traffic.setDebug(on)
    roads?.setDebug(on)
    viaduct?.setDebug(on)
    yard?.setDebug(on)
    setStationDebug(on)
    dirty = true
  }
  function lodDebugStats() {
    const cityCounts = traffic.lodCounts()
    const roadStats = roads?.stats()
    const viaductCounts = viaduct?.lodCounts() ?? { near: 0, mid: 0, far: 0 }
    const stationCounts = stationLodCounts()
    return {
      quality,
      buildings: cityCounts.buildings,
      trees: cityCounts.trees,
      vehicles: cityCounts.vehicles,
      roads: roadStats ? { near: roadStats.near, mid: roadStats.mid, far: roadStats.far } : { near: 0, mid: 0, far: 0 },
      viaduct: viaductCounts,
      stations: stationCounts,
    }
  }
  return {
    prepare,
    setTime,
    clock: day.clock,
    rebuild,
    draw,
    ear,
    trainLocal,
    switchView,
    toggleFly,
    focus,
    fly,
    setOncoming,
    setLodDebug,
    get lodDebug() {
      return lodDebugOn
    },
    lodDebugStats,
    get flying() {
      return fly.active
    },
    setQuality,
    getGraphics: () => ({ mode: gfxMode, settings: { ...gfx }, probed: probeDone, tier: detectGpuTier(gpu) }),
    setGraphics(mode: GraphicsMode, patch: Partial<GraphicsSettings>) {
      probeDone = true
      applyGraphics(mode, { ...gfx, ...patch }, true)
    },
    setHorizonMode(mode: HorizonSetting) {
      probeDone = true
      applyGraphics(gfxMode === 'Auto' ? 'Custom' : gfxMode, { ...gfx, horizon: mode }, false)
    },
    setHorizonEnabled(on: boolean) {
      gfx = { ...gfx, horizon: on ? (gfx.horizon === 'off' ? 'ray50' : gfx.horizon) : 'off' }
      post.setHorizonEnabled(on)
      dirty = true
    },
    get horizonEnabled() {
      return post.horizonEnabled
    },
    setHorizonScale(scale: number | undefined) {
      post.setHorizonScale(scale)
      dirty = true
    },
    /** One-shot detailed CPU/GPU/geometry breakdown for the current frame. */
    profile(s: Sim) {
      const gl = renderer.getContext()
      const t0 = performance.now()
      const byGroup = new Map<string, { meshes: number; draws: number; tris: number; verts: number; mats: Set<string>; shadowCasters: number }>()
      const add = (key: string, mesh: T.Mesh, tris: number, verts: number, draws: number, matName: string, casts: boolean) => {
        let g = byGroup.get(key)
        if (!g) byGroup.set(key, (g = { meshes: 0, draws: 0, tris: 0, verts: 0, mats: new Set(), shadowCasters: 0 }))
        g.meshes++
        g.draws += draws
        g.tris += tris
        g.verts += verts
        g.mats.add(matName)
        if (casts) g.shadowCasters++
      }
      // Tag top-level scene/worldRoot children to attribute every visible mesh cleanly.
      const labelOf = (obj: T.Object3D): string => {
        let cur: T.Object3D | null = obj
        let prev: T.Object3D | null = obj
        while (cur && cur !== scene && cur !== worldRoot) {
          prev = cur
          cur = cur.parent
        }
        const root = prev ?? obj
        if (root.name) return root.name
        const mats = Array.isArray((obj as T.Mesh).material) ? (obj as T.Mesh).material : [(obj as T.Mesh).material]
        const m0 = (mats as T.Material[])[0]
        if (m0?.name) return `mat:${m0.name}`
        if (m0?.type) return `type:${m0.type}`
        return cur === worldRoot ? 'worldRoot:(unnamed)' : 'scene:(unnamed)'
      }
      let totalTris = 0
      let totalDraws = 0
      const topMaterials = new Map<string, { tris: number; draws: number }>()
      const walk = (obj: T.Object3D, visible: boolean) => {
        const vis = visible && obj.visible
        if (!vis) return
        if ((obj as T.Mesh).isMesh) {
          const m = obj as T.Mesh
          const geo = m.geometry
          const idx = geo.index
          const pos = geo.attributes?.position
          const baseTris = idx ? idx.count / 3 : pos ? pos.count / 3 : 0
          const count = (m as T.InstancedMesh).isInstancedMesh ? (m as T.InstancedMesh).count : 1
          if (count > 0 && baseTris > 0) {
            const tris = Math.round(baseTris * count)
            const verts = Math.round((pos?.count ?? 0) * count)
            const mats = Array.isArray(m.material) ? m.material : [m.material]
            const matName = mats.map((x) => x?.name || x?.type || '?').join('+')
            const key = labelOf(m)
            add(key, m, tris, verts, mats.length, matName, m.castShadow)
            totalTris += tris
            totalDraws += mats.length
            const tm = topMaterials.get(matName) ?? { tris: 0, draws: 0 }
            tm.tris += tris
            tm.draws += mats.length
            topMaterials.set(matName, tm)
          }
        }
        for (const c of obj.children) walk(c, vis)
      }
      walk(scene, true)

      const cpu: Record<string, number> = {}
      const time = (k: string, fn: () => void) => {
        const a = performance.now()
        fn()
        cpu[k] = +(performance.now() - a).toFixed(2)
      }
      const p = s.position
      const inside = !fly.active && (view === 1 || view === 3)
      const streamAt = fly.active && devFocus !== null ? devFocus : p
      time('updateScene', () => updateScene(streamAt, camera.far))
      time('present', () => present(0.016))
      time('street', () => street.update(streamAt))
      time('casters', () => casters.update(streamAt, shadows.range, false))
      time('lights', () =>
        lights.update(
          {
            camera,
            origin,
            position: p,
            car: train.cars[0].matrix,
            other: oncoming?.group.visible && other ? { car: oncoming.cars[0].matrix, position: other.s } : undefined,
            lamps: day.state.lamps,
          },
          0.016,
        ),
      )
      gl.finish()
      const tSh = performance.now()
      renderer.info.reset()
      shadows.update(camera, origin, true)
      // Run real shadow maps through renderer.render with an empty camera mask so currentRenderState is valid
      // and shadow cost is isolated cleanly from ScenePass.
      const prevMask = camera.layers.mask
      const prevAuto = renderer.shadowMap.autoUpdate
      renderer.shadowMap.autoUpdate = true
      camera.layers.set(30)
      renderer.render(scene, camera)
      camera.layers.mask = prevMask
      renderer.shadowMap.autoUpdate = false
      gl.finish()
      cpu.shadowsGpu = +(performance.now() - tSh).toFixed(2)
      const shadowCalls = renderer.info.render.calls
      const shadowTris = renderer.info.render.triangles

      const passes = post.profilePasses(
        {
          riding: !fly.active,
          inside,
          speed: s.speed,
          forward: heading.setFromMatrixColumn(rig.car, 2).multiplyScalar(s.reverser < 0 ? 1 : -1).normalize(),
          position: p,
          origin,
          fogDensity: fog.density,
        },
        halos,
      )
      renderer.shadowMap.autoUpdate = prevAuto
      gl.finish()
      const tCab = performance.now()
      let cabCalls = 0
      let cabTris = 0
      if (view === 1 || fly.active) {
        renderer.info.reset()
        cab.video(renderer, scene, camera, train.cars)
        gl.finish()
        cabCalls = renderer.info.render.calls
        cabTris = renderer.info.render.triangles
      }
      const cabMs = +(performance.now() - tCab).toFixed(2)

      const drawBuf = new T.Vector2()
      renderer.getDrawingBufferSize(drawBuf)
      return {
        quality,
        scale: +scale.toFixed(3),
        buffer: `${drawBuf.x}x${drawBuf.y}`,
        cameraFar: camera.far,
        fogDensity: +fog.density.toFixed(5),
        totalSceneTris: totalTris,
        totalSceneDraws: totalDraws,
        probeMs: +(performance.now() - t0).toFixed(1),
        cpu,
        shadows: { ms: cpu.shadowsGpu, calls: shadowCalls, tris: shadowTris },
        cabVideo: { ms: cabMs, calls: cabCalls, tris: cabTris },
        passes,
        passSumMs: +passes.reduce((a, b) => a + b.ms, 0).toFixed(2),
        programs: renderer.info.programs?.length ?? 0,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        groups: [...byGroup.entries()]
          .map(([name, g]) => ({ name, draws: g.draws, tris: g.tris, meshes: g.meshes, shadowCasters: g.shadowCasters }))
          .sort((a, b) => b.tris - a.tris)
          .slice(0, 20),
        materials: [...topMaterials.entries()]
          .map(([name, m]) => ({ name, draws: m.draws, tris: m.tris }))
          .sort((a, b) => b.tris - a.tris)
          .slice(0, 18),
      }
    },
    /** Motion blur: off, low or high. */
    get blur() {
      return gfx.blur
    },
    set blur(value) {
      gfx.blur = value
      post.blur = value
      applyGraphics('Custom', gfx, true)
    },
    corridor,
    roads: newNetwork,
    api,
    gpu,
    stats: () => {
      const s = perf.sample()
      return (
        Math.round(1000 / frameTime) +
        ' FPS  ·  ' +
        Math.round(scale * 100) +
        '% resolution  ·  p95 ' +
        s.p95 +
        ' ms  ·  ' +
        s.draws +
        ' draws  ·  ' +
        Math.round(s.triangles / 1000) +
        'k triangles'
      )
    },
  }
}
