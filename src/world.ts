import { createLegacy } from './legacy'
import { createPerf } from './perf'
import { stage } from './loading'
import * as T from 'three/webgpu'
import { scenery } from './scenery'
import { glazing } from './glazing'
import { createCab } from './cab'
import { createSaloon } from './saloon'
import { createTrain } from './train'
import { type Sim, stations } from './sim'
import { line6 } from './route'
import { createFlycam } from './flycam'

export async function createWorld(from = 0) {
  // Offline HTML embeds the same static assets as the hosted version.
  const inline = (globalThis as { metroFiles?: Record<string, string> }).metroFiles
  if (inline) T.DefaultLoadingManager.setURLModifier((url) => inline[url] ?? url)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(46, 1, 0.08, 1000)
  const forceWebGL = new URLSearchParams(location.search).get('renderer') === 'webgl'
  await stage(6, 'Starting graphics…', forceWebGL || !navigator.gpu ? 'WebGL 2' : 'WebGPU')
  let modern: T.WebGPURenderer | undefined
  if (!forceWebGL && navigator.gpu) {
    try {
      const gpuRenderer = new T.WebGPURenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      })
      await gpuRenderer.init()
      if ('device' in gpuRenderer.backend) modern = gpuRenderer
      else gpuRenderer.dispose()
    } catch (e) {
      console.warn('WebGPU initialization failed', e)
    }
  }
  // The line is kept in surveyed metres. Everything is drawn relative to an origin that
  // follows the train, because positions far from zero shake in 32-bit floats.
  const worldRoot = new T.Group()
  scene.add(worldRoot)
  const origin = new T.Vector3()
  const rig = { car: new T.Matrix4(), origin }
  const frameAt = (s: number) => line6.frame(s)
  const legacy = modern ? undefined : createLegacy(scene, rig)
  const renderer = modern ?? legacy!.renderer
  const info = (modern?.backend as { device?: GPUDevice } | undefined)?.device?.adapterInfo
  const gl = legacy?.renderer.getContext()
  const api = modern ? 'WebGPU' : 'WebGL 2'
  let gpu = info?.description || [info?.vendor?.toUpperCase(), info?.architecture].filter(Boolean).join(' · ')
  const debug = gl?.getExtension('WEBGL_debug_renderer_info')
  if (debug && gl) gpu = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
  gpu ||= 'Adapter details unavailable'
  const perf = createPerf(renderer, !!modern)
  const canvas = renderer.domElement
  document.body.prepend(canvas)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.BasicShadowMap
  renderer.toneMapping = T.AgXToneMapping
  const sun = new T.DirectionalLight(0xffe2bc, 3.0)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(gl ? 1024 : 1536)
  Object.assign(sun.shadow.camera, { left: -31, right: 31, top: 31, bottom: -31, near: 1, far: 160 })
  sun.shadow.normalBias = gl ? 0.038 : 0.018
  sun.shadow.bias = gl ? -0.00072 : -0.00021
  sun.shadow.radius = 1.8
  const ambient = new T.HemisphereLight(0xe0efff, 0xb8b2a9, 1.75)
  const ambientLegacy = 2.33
  sun.layers.enable(7)
  ambient.layers.enable(7)
  scene.add(sun, sun.target, ambient)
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
  const { updateScene, steel, corridor } = await scenery(scene, worldRoot, stations[from].at)
  manager.onProgress = () => {}
  // Avoid the extra PMREM pipelines on the legacy backend. Glazing still uses scene captures.
  if (gl) {
    scene.environment = null
    ambient.intensity = ambientLegacy
  }
  await stage(68, 'Building the six-car train…', api)
  const probes = legacy ?? glazing(modern!, scene, sun.shadow, rig)
  const train = createTrain(steel, probes.glass, createSaloon())
  await stage(76, 'Fitting the cab and passenger cars…', api)
  const cab = createCab()
  const rearCab = cab.group.clone()
  rearCab.rotation.y = Math.PI
  rearCab.position.z = 120
  train.cars[0].add(cab.group)
  train.cars[5].add(rearCab)
  scene.add(train.group)
  camera.rotation.order = 'YXZ'
  const target = new T.Vector3()
  // Sun direction and the basis of its shadow map, used to move the map by whole texels.
  const sunFrom = new T.Vector3(-46, 53, -50),
    across = new T.Vector3(0, 1, 0).cross(sunFrom).normalize(),
    along = sunFrom.clone().normalize().cross(across)
  const fly = createFlycam()
  function locate(p: number) {
    const f = frameAt(p)
    if (Math.hypot(f.x - origin.x, f.z - origin.z) > 1000) {
      origin.set(Math.round(f.x), 0, Math.round(f.z))
      worldRoot.position.copy(origin).negate()
    }
    train.place(frameAt, p, origin)
    rig.car.copy(train.cars[0].matrix)
    sun.target.position.set(0, 0, 10).applyMatrix4(rig.car).add(origin)
    const texel = 62 / sun.shadow.mapSize.x
    for (const axis of [across, along]) {
      const offset = sun.target.position.dot(axis)
      sun.target.position.addScaledVector(axis, Math.round(offset / texel) * texel - offset)
    }
    sun.target.position.sub(origin)
    sun.position.copy(sun.target.position).add(sunFrom)
  }
  // The other track runs 4.3 m to the right of the surveyed one. A northbound train is a second
  // train placed along it, with chainage counted from the far end so that its cars trail it.
  const northFrame = (u: number) => {
    const f = line6.frame(line6.length - u)
    f.x -= f.dirZ * 4.3
    f.z += f.dirX * 4.3
    f.dirX = -f.dirX
    f.dirZ = -f.dirZ
    f.heading += Math.PI
    return f
  }
  let oncoming: ReturnType<typeof createTrain> | undefined,
    building = false,
    other: { s: number; doors: number } | undefined
  function placeOncoming() {
    if (!oncoming) return
    oncoming.group.visible = !!other
    if (!other) return
    oncoming.setDoors(other.doors)
    oncoming.place(northFrame, line6.length - other.s, origin)
  }
  /** Where the northbound train is, or nothing when there is none near. */
  function setOncoming(next: typeof other) {
    other = next
    dirty = true
    if (!next || oncoming || building) return
    building = true
    const extra = createTrain(steel, probes.glass, createSaloon())
    // Build its shaders off screen, so that adding it does not freeze the game.
    extra.place(northFrame, line6.length - next.s, origin)
    renderer
      .compileAsync(extra.group, camera, scene)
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
  const autoStart = () =>
    Math.min(
      1,
      Math.sqrt(
        1340000 / Math.min(3100000, innerWidth * innerHeight * Math.min(devicePixelRatio, 1.65) ** 2),
      ),
    )
  scale = autoStart()
  let dirty = true,
    pan = 0,
    tilt = 0
  function resize() {
    dirty = true
    const dpr = Math.min(devicePixelRatio, quality === 'Low' ? 1.25 : 1.65),
      ratio = Math.min(dpr, Math.sqrt(3100000 / (innerWidth * innerHeight))) * scale
    renderer.setPixelRatio(ratio)
    renderer.setSize(innerWidth, innerHeight)
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
  }
  function setQuality(q: string) {
    quality = q
    sun.shadow.mapSize.setScalar(gl || q === 'Low' || q === 'Balanced' ? 1024 : 1536)
    // Soft PCF filtering only on the explicit High setting; other levels keep the fast lookup.
    const shadows = q === 'High' ? T.PCFShadowMap : T.BasicShadowMap
    if (renderer.shadowMap.type !== shadows) {
      renderer.shadowMap.type = shadows
      scene.traverse((o) => {
        const m = (o as T.Mesh).material
        if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true))
        else if (m) m.needsUpdate = true
      })
    }
    scale = q === 'Auto' ? autoStart() : q === 'Low' ? 0.67 : q === 'Balanced' ? 0.85 : 1
    age = 0
    resize()
  }
  resize()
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
    angle -= e.movementX * 0.006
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
      frameTime += 0.055 * (dt * 1000 - frameTime)
      age += dt
      if (quality === 'Auto' && age > 2) {
        age = 0
        const next =
          frameTime > 21 ? Math.max(0.56, scale - 0.09) : frameTime < 17.8 ? Math.min(1, scale + 0.05) : scale
        if (Math.abs(next - scale) > 0.01) {
          scale = next
          resize()
        }
      }
    }
    const p = s.position
    const reduced = scale < 0.8
    if (fly.active) fly.update(dt)
    camera.far = reduced ? 700 : 1000
    fog.density = reduced ? 0.0032 : 0.0022
    train.setDoors(s.doors)
    locate(p)
    placeOncoming()
    if (view === 1 || !active || age % 0.25 < dt) cab.update(s)
    updateScene(p, camera.far)
    const shake = Math.sin(p * 1.9) * 0.00024 * s.speed
    const gap = Math.min(...stations.map(({ at }) => Math.abs(p - (at - 60))))
    const blend = 1 - T.MathUtils.smoothstep(gap, 81, 113)

    const mix = (a: number, b: number) => T.MathUtils.lerp(a, b, blend)
    camera.fov = 46
    if (view === 0) {
      const r = 14.6 * zoom * Math.max(1, Math.pow(1.48 / camera.aspect, 0.53))
      const az = angle * Math.min(1, camera.aspect / 0.85)
      const z = 6.25
      camera.position.set(
        mix(Math.sin(az) * Math.cos(elevation) * r, -4.36),
        mix(1.85 + Math.sin(elevation) * r, 4.65),
        z - mix(Math.cos(az) * Math.cos(elevation) * r, 13.6),
      )
      target.set(0, mix(2.22, 1.68) + shake, z)
      if (camera.aspect < 1) camera.fov += blend * (1 - camera.aspect) * 48
    } else if (view === 1) {
      camera.position.set(-0.355, 2.585 + shake, 1.565)
      target.set(-0.31, 0.2, -9)
      camera.fov = 64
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
    if (legacy) legacy.update(p, inside, true, reduced)
    else probes.update(p, inside, reduced)
    renderer.render(scene, camera)
    perf.end(scale)
  }
  /** Switches the free camera on or off, and reports which it now is. */
  function toggleFly(s: Sim) {
    if (fly.active) {
      fly.exit()
    } else fly.enter(camera.position.clone().add(origin), camera.quaternion)
    dirty = true
    return fly.active
  }
  // Build everything around a new starting point before the next frame.
  function rebuild(from: number) {
    const p = stations[from].at
    locate(p)
    updateScene(p, camera.far, Infinity)
    probes.prepareExterior(p)
    dirty = true
  }
  async function prepare(s: Sim) {
    await stage(81, 'Loading cab and passenger reflections…', api)
    await probes.loadInterior()
    await stage(86, 'Preparing exterior reflections…', api)
    locate(s.position)
    updateScene(s.position, camera.far)
    cab.update(s)
    probes.prepareExterior(s.position)
    await stage(91, 'Compiling graphics…', api + ' · The first run may take longer')
    camera.position.set(-7, 2.6, -6).applyMatrix4(rig.car)
    camera.lookAt(target.set(0, 2.22, 6.25).applyMatrix4(rig.car))
    await renderer.compileAsync(scene, camera)
    // Compilation alone misses resources only visible from inside the train.
    // Draw each view behind the loading screen using the real canvas pipeline.
    await stage(94, 'Preparing the driver’s view…', api)
    switchView(1)
    draw(s, 0, false)
    await stage(96, 'Preparing passenger and roof views…', api)
    for (const v of [3, 2]) {
      switchView(v)
      draw(s, 0, false)
    }
    await stage(98, 'Rendering the first frame…', api)
    switchView(0)
    draw(s, 0, false)
  }
  return {
    prepare,
    rebuild,
    draw,
    switchView,
    toggleFly,
    setOncoming,
    get flying() {
      return fly.active
    },
    setQuality,
    corridor,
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
