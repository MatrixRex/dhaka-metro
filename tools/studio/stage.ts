// Shared Studio Workbench viewport stage with the game's own sky, sun, fog, and AgX tone mapping.
import * as T from 'three'
import { agxInverse } from '../../src/agx'
import { createDayNight, DEFAULT_HOUR } from '../../src/daynight'
import { atmosphere, ATMOSPHERE_GLSL, setAtmosphere } from '../../src/env/atmosphere'
import type { CameraMode, CameraPose, CameraPreset, EnvTuning, MountedAdapter } from './adapters/types'

/** Matches src/daynight.ts DAY_FILL / DAY_SUN so default envTuning reproduces game lighting exactly. */
const BASE_DAY_FILL = 0.68
const BASE_DAY_SUN = 1.2
const SHARED_TEXTURES = new Set<T.Texture>([atmosphere.uEnvNoise.value, atmosphere.uCloudMap.value])
const FLY_MOVES: Record<string, [number, number, number]> = {
  KeyW: [0, 0, -1],
  KeyS: [0, 0, 1],
  KeyA: [-1, 0, 0],
  KeyD: [1, 0, 0],
  KeyQ: [0, -1, 0],
  KeyE: [0, 1, 0],
  Space: [0, 1, 0],
}

export interface BusyState {
  busy: boolean
  label: string
}

export interface PivotState {
  visible: boolean
  x: number
  y: number
  mode?: 'orbit' | 'crosshair'
}

export interface StudioStageOptions {
  onStats?: (line: string) => void
  onEnvUpdate?: (env: EnvTuning) => void
  onBusy?: (state: BusyState) => void
  onPivot?: (state: PivotState) => void
}

function disposeMaterialTextures(mat: T.Material) {
  const seen = new Set<T.Texture>()
  const maybeDispose = (value: unknown) => {
    if (value instanceof T.Texture && !seen.has(value) && !SHARED_TEXTURES.has(value) && !value.userData?.shared) {
      seen.add(value)
      value.dispose()
    }
  }
  for (const val of Object.values(mat)) {
    maybeDispose(val)
  }
  if (mat instanceof T.ShaderMaterial && mat.uniforms) {
    for (const uniform of Object.values(mat.uniforms)) {
      maybeDispose(uniform?.value)
    }
  }
}

function hasWireframe(mat: T.Material): mat is T.Material & { wireframe: boolean } {
  return 'wireframe' in mat && typeof (mat as { wireframe?: unknown }).wireframe === 'boolean'
}

export function createStudioStage(canvas: HTMLCanvasElement, options: StudioStageOptions = {}) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  })
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
  renderer.toneMapping = T.AgXToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.outputColorSpace = T.SRGBColorSpace

  const scene = new T.Scene()
  const fog = (scene.fog = new T.FogExp2(0xffffff, 0.0022))

  const parent = canvas.parentElement
  const initialW = parent?.clientWidth || window.innerWidth || 1280
  const initialH = parent?.clientHeight || window.innerHeight || 720
  const camera = new T.PerspectiveCamera(45, initialW / Math.max(1, initialH), 0.3, 4000)
  camera.position.set(24, 14, 36)

  // Sky dome driven by the game's atmosphere uniforms.
  const sky = new T.Mesh(
    new T.SphereGeometry(2000, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: atmosphere,
      vertexShader: /* glsl */ `
        varying vec3 ray;
        void main() {
          ray = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `${ATMOSPHERE_GLSL}
        varying vec3 ray;
        void main() {
          gl_FragColor = vec4(envSky(normalize(ray)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  )
  sky.name = 'studio-sky'
  sky.renderOrder = -10
  sky.frustumCulled = false
  scene.add(sky)

  // Lights driven by createDayNight.
  const sun = new T.DirectionalLight(0xffffff, 1)
  sun.name = 'studio-sun'
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.04
  let shadowRange = 80
  const updateShadowBounds = () => {
    const sc = sun.shadow.camera
    sc.left = -shadowRange
    sc.right = shadowRange
    sc.top = shadowRange
    sc.bottom = -shadowRange
    sc.near = 1
    sc.far = Math.max(400, shadowRange * 6)
    sc.updateProjectionMatrix()
    sun.shadow.needsUpdate = true
  }
  updateShadowBounds()

  const ambient = new T.HemisphereLight(0xffffff, 0x444444, 1)
  ambient.name = 'studio-ambient'
  scene.add(sun, sun.target, ambient)

  // Subtle neutral studio ground plane.
  const groundMat = new T.MeshStandardMaterial({ color: 0x77726a, roughness: 0.96, metalness: 0 })
  const ground = new T.Mesh(new T.PlaneGeometry(3000, 3000), groundMat)
  ground.name = 'studio-ground'
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(ground)

  // Adapters mount all meshes/lights under adapterRoot for clean disposal.
  const adapterRoot = new T.Group()
  adapterRoot.name = 'studio-adapter-root'
  scene.add(adapterRoot)

  // Day-night clock and live environment tuning.
  const day = createDayNight(DEFAULT_HOUR, 0)
  const env: EnvTuning = {
    cloudCover: 0.42,
    fogDensity: 0.0022,
    dayFill: BASE_DAY_FILL,
    daySun: BASE_DAY_SUN,
  }

  function applyLighting() {
    const s = day.state
    const dayWeight = T.MathUtils.smoothstep(s.elevation, 0, 14)
    const baseFill = T.MathUtils.lerp(1, BASE_DAY_FILL, dayWeight)
    const baseSun = T.MathUtils.lerp(1, BASE_DAY_SUN, dayWeight)
    const fillScale = T.MathUtils.lerp(1, env.dayFill, dayWeight) / baseFill
    const sunScale = T.MathUtils.lerp(1, env.daySun, dayWeight) / baseSun

    sun.color.copy(s.sunColour)
    sun.intensity = s.sunPower * sunScale
    sun.position.copy(sun.target.position).addScaledVector(s.light, Math.max(180, shadowRange * 2.5))
    ambient.color.copy(s.sky)
    ambient.groundColor.copy(s.ground)
    ambient.intensity = s.ambient * fillScale

    renderer.toneMappingExposure = s.exposure
    atmosphere.uCloudCover.value = env.cloudCover
    setAtmosphere(s, s.exposure)
    agxInverse(s.fog, s.exposure, fog.color)
    fog.density = env.fogDensity * s.density
  }
  applyLighting()

  // Unity-like unified camera:
  //   LMB (or Alt+LMB) drag = orbit around center-of-view raycast hit
  //   RMB drag              = free-look in place (+ WASD/Q/E/Shift fly, wheel fly speed)
  //   MMB (or Shift+LMB)    = pan
  //   Wheel                 = dolly zoom toward center hit
  const pivot = new T.Vector3(0, 2, 0)
  const controls = {
    target: pivot,
    minDistance: 0.5,
    maxDistance: 1200,
    enabled: true,
    update() {},
    dispose() {},
  }
  camera.rotation.order = 'YXZ'
  camera.lookAt(pivot)

  let yaw = camera.rotation.y
  let pitch = camera.rotation.x
  let orbitDist = Math.max(0.5, camera.position.distanceTo(pivot))
  let flySpeed = 28
  let cameraMode: CameraMode = 'orbit'
  let activeGetAdapter: (() => MountedAdapter | null) | null = null

  const forward = new T.Vector3()
  const right = new T.Vector3()
  const up = new T.Vector3()
  const tmpMove = new T.Vector3()
  const tmpTarget = new T.Vector3()
  const tmpProj = new T.Vector3()
  const raycaster = new T.Raycaster()
  const centerNdc = new T.Vector2(0, 0)
  const groundPlane = new T.Plane(new T.Vector3(0, 1, 0), 0)
  const planeHit = new T.Vector3()

  function syncAnglesFromCamera() {
    camera.rotation.order = 'YXZ'
    yaw = camera.rotation.y
    pitch = T.MathUtils.clamp(camera.rotation.x, -1.53, 1.53)
  }

  function applyAngles() {
    camera.rotation.order = 'YXZ'
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
  }

  function isRayPickable(obj: T.Object3D): boolean {
    if (!(obj instanceof T.Mesh)) return false
    if (!obj.visible) return false
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    // Ignore invisible/ultra-faint overlay discs (e.g. shadow blobs) when picking orbit center.
    return mats.some((m) => !(m.transparent && m.opacity < 0.3 && !m.depthWrite))
  }

  function pickCenterPivot(): T.Vector3 {
    camera.updateMatrixWorld()
    raycaster.setFromCamera(centerNdc, camera)
    const targets: T.Object3D[] = [...adapterRoot.children]
    if (ground.visible) targets.push(ground)
    const hits = raycaster.intersectObjects(targets, true)
    for (const h of hits) {
      if (h.distance < 0.25) continue
      if (!isRayPickable(h.object)) continue
      return h.point.clone()
    }
    if (ground.visible) {
      groundPlane.constant = -ground.position.y
      if (raycaster.ray.intersectPlane(groundPlane, planeHit)) {
        const d = planeHit.distanceTo(camera.position)
        if (d >= 0.5 && d <= Math.min(500, controls.maxDistance)) return planeHit.clone()
      }
    }
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    const fallback = T.MathUtils.clamp(orbitDist, 8, Math.min(120, controls.maxDistance))
    return camera.position.clone().addScaledVector(forward, fallback)
  }

  function emitPivot(visible: boolean, mode: 'orbit' | 'crosshair' = 'orbit') {
    if (!options.onPivot) return
    if (!visible) {
      options.onPivot({ visible: false, x: 0, y: 0, mode })
      return
    }
    const w = canvas.clientWidth || 1
    const h = canvas.clientHeight || 1
    if (mode === 'crosshair') {
      options.onPivot({ visible: true, x: w * 0.5, y: h * 0.5, mode })
      return
    }
    tmpProj.copy(pivot).project(camera)
    if (tmpProj.z > 1 || tmpProj.z < -1) {
      options.onPivot({ visible: false, x: 0, y: 0, mode })
      return
    }
    options.onPivot({
      visible: true,
      x: (tmpProj.x * 0.5 + 0.5) * w,
      y: (-tmpProj.y * 0.5 + 0.5) * h,
      mode,
    })
  }

  type DragKind = 'none' | 'orbit' | 'fly' | 'pan'
  let dragKind: DragKind = 'none'
  let lastX = 0
  let lastY = 0
  let panScale = 0.05
  let activePointerId: number | null = null
  const heldKeys = new Set<string>()

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (dragKind !== 'fly') return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.code in FLY_MOVES || e.code.startsWith('Shift')) {
      e.preventDefault()
      heldKeys.add(e.code)
    }
  }
  const onKeyUp = (e: KeyboardEvent) => {
    heldKeys.delete(e.code)
  }
  const onBlur = () => {
    heldKeys.clear()
    if (dragKind !== 'none') {
      dragKind = 'none'
      activePointerId = null
      emitPivot(false)
    }
  }

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return
    if (dragKind !== 'none') return

    syncAnglesFromCamera()
    lastX = e.clientX
    lastY = e.clientY
    activePointerId = e.pointerId

    if (e.button === 2) {
      dragKind = 'fly'
      cameraMode = 'fly'
      emitPivot(true, 'crosshair')
      canvas.style.cursor = 'crosshair'
    } else if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      dragKind = 'pan'
      pivot.copy(pickCenterPivot())
      panScale = Math.max(0.008, camera.position.distanceTo(pivot) * 0.00125)
      emitPivot(true, 'crosshair')
      canvas.style.cursor = 'move'
    } else {
      dragKind = 'orbit'
      cameraMode = 'orbit'
      pivot.copy(pickCenterPivot())
      orbitDist = T.MathUtils.clamp(camera.position.distanceTo(pivot), controls.minDistance, controls.maxDistance)
      emitPivot(true, 'orbit')
      canvas.style.cursor = 'grabbing'
    }

    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // Ignore synthetic events without active pointer capture.
    }
  }

  const onPointerMove = (e: PointerEvent) => {
    if (dragKind === 'none' || e.pointerId !== activePointerId) return
    const dx = e.clientX - lastX
    const dy = e.clientY - lastY
    lastX = e.clientX
    lastY = e.clientY

    if (dragKind === 'fly') {
      yaw -= dx * 0.0038
      pitch = T.MathUtils.clamp(pitch - dy * 0.0038, -1.53, 1.53)
      applyAngles()
      emitPivot(true, 'crosshair')
    } else if (dragKind === 'orbit') {
      yaw -= dx * 0.0058
      pitch = T.MathUtils.clamp(pitch - dy * 0.0058, -1.53, 1.53)
      applyAngles()
      forward.set(0, 0, -1).applyEuler(camera.rotation)
      camera.position.copy(pivot).addScaledVector(forward, -orbitDist)
      emitPivot(true, 'orbit')
    } else if (dragKind === 'pan') {
      right.set(1, 0, 0).applyQuaternion(camera.quaternion)
      up.set(0, 1, 0).applyQuaternion(camera.quaternion)
      tmpMove.set(0, 0, 0).addScaledVector(right, -dx * panScale).addScaledVector(up, dy * panScale)
      camera.position.add(tmpMove)
      pivot.add(tmpMove)
      emitPivot(true, 'crosshair')
    }
  }

  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return
    dragKind = 'none'
    activePointerId = null
    heldKeys.clear()
    canvas.style.cursor = ''
    emitPivot(false)
    try {
      canvas.releasePointerCapture(e.pointerId)
    } catch {
      // Already released.
    }
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    if (dragKind === 'fly') {
      flySpeed = T.MathUtils.clamp(flySpeed * Math.exp(-e.deltaY * 0.0012), 2, 400)
      return
    }
    const target = pickCenterPivot()
    const d = Math.max(1.5, camera.position.distanceTo(target))
    const factor = Math.min(Math.abs(e.deltaY) * 0.0016, 0.45) * T.MathUtils.clamp(d, 2, 350)
    const step = -Math.sign(e.deltaY) * factor
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    // Prevent slamming past the hit point when zooming in (use RMB+W to fly through).
    if (step > 0 && d - step < controls.minDistance) {
      const clamped = Math.max(0, d - controls.minDistance)
      camera.position.addScaledVector(forward, clamped)
      pivot.copy(target)
      orbitDist = Math.max(controls.minDistance, camera.position.distanceTo(pivot))
    } else {
      camera.position.addScaledVector(forward, step)
      pivot.copy(target)
      orbitDist = T.MathUtils.clamp(camera.position.distanceTo(pivot), controls.minDistance, controls.maxDistance)
    }
  }

  canvas.addEventListener('contextmenu', onContextMenu)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)

  // Compatibility helpers (both orbit and fly are always live simultaneously).
  function setCameraMode(mode: CameraMode) {
    cameraMode = mode
  }

  function getCameraMode(): CameraMode {
    return cameraMode
  }

  function setPose(eye: [number, number, number], target: [number, number, number], fov?: number) {
    camera.position.set(eye[0], eye[1], eye[2])
    if (fov !== undefined && Number.isFinite(fov)) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    pivot.set(target[0], target[1], target[2])
    camera.lookAt(pivot)
    syncAnglesFromCamera()
    orbitDist = T.MathUtils.clamp(camera.position.distanceTo(pivot), controls.minDistance, controls.maxDistance)
  }

  function getPose(): CameraPose {
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    tmpTarget.copy(camera.position).addScaledVector(forward, Math.max(1, orbitDist))
    return {
      eye: [camera.position.x, camera.position.y, camera.position.z],
      target: [tmpTarget.x, tmpTarget.y, tmpTarget.z],
      fov: camera.fov,
      mode: cameraMode,
    }
  }

  function applyPreset(preset: CameraPreset) {
    setPose(preset.eye, preset.target, preset.fov)
  }

  function setCameraYawPitch(pos: [number, number, number], nextYaw: number, nextPitch: number, fov?: number) {
    camera.position.set(pos[0], pos[1], pos[2])
    yaw = nextYaw
    pitch = T.MathUtils.clamp(nextPitch, -1.53, 1.53)
    applyAngles()
    if (fov !== undefined && Number.isFinite(fov)) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    forward.set(0, 0, -1).applyEuler(camera.rotation)
    pivot.copy(camera.position).addScaledVector(forward, Math.max(8, orbitDist))
  }

  // Wireframe override preserving each material's original wireframe flag.
  let wireframeOn = false
  const originalWireframes = new WeakMap<T.Material, boolean>()

  function applyWireframeToMaterial(mat: T.Material, on: boolean) {
    if (!hasWireframe(mat)) return
    if (on) {
      if (!originalWireframes.has(mat)) originalWireframes.set(mat, mat.wireframe)
      mat.wireframe = true
    } else if (originalWireframes.has(mat)) {
      mat.wireframe = originalWireframes.get(mat) ?? false
      originalWireframes.delete(mat)
    }
  }

  function setWireframe(on: boolean) {
    wireframeOn = on
    adapterRoot.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return
      if (Array.isArray(obj.material)) {
        for (const mat of obj.material) applyWireframeToMaterial(mat, on)
      } else if (obj.material) {
        applyWireframeToMaterial(obj.material, on)
      }
    })
  }

  function clearAdapter() {
    const geometries = new Set<T.BufferGeometry>()
    const materials = new Set<T.Material>()
    adapterRoot.traverse((obj) => {
      if ('geometry' in obj && obj.geometry instanceof T.BufferGeometry) {
        geometries.add(obj.geometry)
      }
      if ('material' in obj && obj.material) {
        if (Array.isArray(obj.material)) {
          for (const mat of obj.material) if (mat instanceof T.Material) materials.add(mat)
        } else if (obj.material instanceof T.Material) {
          materials.add(obj.material)
        }
      }
    })
    for (const mat of materials) {
      if (originalWireframes.has(mat)) {
        if (hasWireframe(mat)) mat.wireframe = originalWireframes.get(mat) ?? false
        originalWireframes.delete(mat)
      }
      if (!mat.userData?.shared) {
        disposeMaterialTextures(mat)
        mat.dispose()
      }
    }
    for (const geo of geometries) {
      if (!geo.userData?.shared) geo.dispose()
    }
    adapterRoot.clear()
  }

  /** Reusable standing scale figure with feet at y = 0. */
  function makePerson(height = 1.7): T.Group {
    const s = height / 1.7
    const group = new T.Group()
    group.name = 'scale-person'

    const bodyRadius = 0.19 * s
    const bodyLength = 0.96 * s
    const headRadius = 0.125 * s

    const bodyMat = new T.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.78, metalness: 0.04 })
    const headMat = new T.MeshStandardMaterial({ color: 0xc89a78, roughness: 0.72, metalness: 0 })
    const shadowMat = new T.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    })

    const body = new T.Mesh(new T.CapsuleGeometry(bodyRadius, bodyLength, 6, 12), bodyMat)
    body.position.y = bodyRadius + bodyLength * 0.5
    body.castShadow = true
    body.receiveShadow = true

    const head = new T.Mesh(new T.SphereGeometry(headRadius, 14, 10), headMat)
    head.position.y = height - headRadius
    head.castShadow = true
    head.receiveShadow = true

    const disc = new T.Mesh(new T.CircleGeometry(bodyRadius * 1.45, 20), shadowMat)
    disc.rotation.x = -Math.PI / 2
    disc.position.y = 0.008

    group.add(disc, body, head)
    return group
  }

  function setGroundVisible(on: boolean) {
    ground.visible = on
  }

  function setGroundY(y: number) {
    ground.position.y = y
  }

  function setShadowSize(n: number) {
    const size = Math.max(256, Math.round(n))
    if (sun.shadow.mapSize.x === size && sun.shadow.mapSize.y === size) return
    sun.shadow.map?.depthTexture?.dispose()
    sun.shadow.map?.dispose()
    sun.shadow.map = null
    sun.shadow.mapSize.set(size, size)
    sun.shadow.needsUpdate = true
  }

  function setShadowRange(r: number) {
    shadowRange = Math.max(5, r)
    updateShadowBounds()
    sun.position.copy(sun.target.position).addScaledVector(day.state.light, Math.max(180, shadowRange * 2.5))
  }

  function applyEnv(patch: Partial<EnvTuning>) {
    if (patch.cloudCover !== undefined && Number.isFinite(patch.cloudCover)) env.cloudCover = patch.cloudCover
    if (patch.fogDensity !== undefined && Number.isFinite(patch.fogDensity)) env.fogDensity = patch.fogDensity
    if (patch.dayFill !== undefined && Number.isFinite(patch.dayFill)) env.dayFill = patch.dayFill
    if (patch.daySun !== undefined && Number.isFinite(patch.daySun)) env.daySun = patch.daySun
    applyLighting()
    options.onEnvUpdate?.({ ...env })
  }

  function getEnv(): EnvTuning {
    return { ...env }
  }

  function setHour(hour: number, speed?: number) {
    day.set(hour, speed)
    applyLighting()
    activeGetAdapter?.()?.onHourChange?.(day.clock.hour)
  }

  function getHour(): number {
    return day.clock.hour
  }

  function getDayState() {
    return day.state
  }

  function resize() {
    const host = canvas.parentElement
    const w = Math.max(1, host?.clientWidth || window.innerWidth || 1280)
    const h = Math.max(1, host?.clientHeight || window.innerHeight || 720)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
  }
  resize()

  const resizeObserver =
    typeof ResizeObserver !== 'undefined' && canvas.parentElement
      ? new ResizeObserver(() => resize())
      : null
  if (resizeObserver && canvas.parentElement) resizeObserver.observe(canvas.parentElement)

  // Animation loop and stats throttling.
  let rafId: number | null = null
  let lastTime = 0
  let elapsed = 0
  let statsAccumTime = 0
  let statsFrames = 0
  let disposed = false

  // Busy spinner helper (yields 2 rAFs so the browser paints the spinner before synchronous rebuilds).
  let busyCount = 0
  let busyLabel = ''
  function setBusy(busy: boolean, label = '') {
    options.onBusy?.({ busy, label })
  }
  async function runBusy<TResult>(label: string, fn: () => TResult | Promise<TResult>): Promise<TResult> {
    busyCount++
    busyLabel = label
    setBusy(true, busyLabel)
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    try {
      return await fn()
    } finally {
      busyCount = Math.max(0, busyCount - 1)
      if (busyCount === 0) {
        busyLabel = ''
        setBusy(false, '')
      } else {
        setBusy(true, busyLabel)
      }
    }
  }

  const stageApi = {
    renderer,
    scene,
    camera,
    fog,
    sky,
    sun,
    ambient,
    ground,
    controls,
    adapterRoot,
    atmosphere,
    onStats: options.onStats,
    setCameraMode,
    getCameraMode,
    setPose,
    getPose,
    applyPreset,
    setCameraYawPitch,
    setGroundVisible,
    setGroundY,
    setShadowSize,
    setShadowRange,
    applyEnv,
    getEnv,
    setHour,
    getHour,
    getDayState,
    setWireframe,
    getWireframe: () => wireframeOn,
    runBusy,
    clearAdapter,
    makePerson,
    resize,
    start(getAdapter: () => MountedAdapter | null) {
      stop()
      activeGetAdapter = getAdapter
      lastTime = performance.now()
      statsAccumTime = 0
      statsFrames = 0

      const tick = (now: number) => {
        if (disposed) return
        rafId = requestAnimationFrame(tick)

        const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
        lastTime = now
        elapsed += dt
        atmosphere.uTime.value += dt

        const adapter = getAdapter()
        if (!day.clock.frozen) {
          day.advance(dt)
          applyLighting()
          adapter?.onHourChange?.(day.clock.hour)
        }

        if (dragKind === 'fly' && heldKeys.size > 0) {
          tmpMove.set(0, 0, 0)
          let vert = 0
          for (const code of heldKeys) {
            const m = FLY_MOVES[code]
            if (!m) continue
            tmpMove.x += m[0]
            tmpMove.z += m[2]
            vert += m[1]
          }
          const fast = heldKeys.has('ShiftLeft') || heldKeys.has('ShiftRight') ? 3.5 : 1
          tmpMove.applyEuler(camera.rotation)
          tmpMove.y += vert
          if (tmpMove.lengthSq() > 0) {
            tmpMove.normalize().multiplyScalar(flySpeed * fast * dt)
            camera.position.add(tmpMove)
            pivot.add(tmpMove)
          }
        }

        adapter?.update?.(dt, elapsed)

        sky.position.copy(camera.position)
        renderer.render(scene, camera)

        statsFrames++
        statsAccumTime += dt
        if (statsAccumTime >= 0.25) {
          const fps = Math.round(statsFrames / statsAccumTime)
          const tris = renderer.info.render.triangles
          const draws = renderer.info.render.calls
          const extra = adapter?.stats?.()
          const speedNote = dragKind === 'fly' ? ` · fly ${Math.round(flySpeed)} m/s` : ''
          const line = extra
            ? `${fps} fps · ${tris.toLocaleString()} tris · ${draws} draws · ${extra}${speedNote}`
            : `${fps} fps · ${tris.toLocaleString()} tris · ${draws} draws${speedNote}`
          stageApi.onStats?.(line)
          statsFrames = 0
          statsAccumTime = 0
        }
      }

      rafId = requestAnimationFrame(tick)
    },
    stop,
    dispose,
  }

  function stop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    stop()
    activeGetAdapter = null
    resizeObserver?.disconnect()
    canvas.removeEventListener('contextmenu', onContextMenu)
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('pointercancel', onPointerUp)
    canvas.removeEventListener('wheel', onWheel)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
    emitPivot(false)
    clearAdapter()
    sky.geometry.dispose()
    sky.material.dispose()
    ground.geometry.dispose()
    groundMat.dispose()
    sun.shadow.map?.depthTexture?.dispose()
    sun.shadow.map?.dispose()
    sun.shadow.map = null
    renderer.dispose()
  }

  return stageApi
}
