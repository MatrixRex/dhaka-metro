// Shared Studio Workbench viewport stage running the game's own sky, CSM shadows, fog, and post-processing chain.
import * as T from 'three'
import { fogSky } from '../../src/agx'
import { createDayNight, DEFAULT_HOUR } from '../../src/daynight'
import { atmosphere, setAtmosphere } from '../../src/env/atmosphere'
import { createPost } from '../../src/post'
import { createShadows } from '../../src/shadows'
import { createSky } from '../../src/sky'
import type { CameraMode, CameraPose, CameraPreset, EnvTuning, MountedAdapter } from './adapters/types'
import { createHdri } from './hdri'
import { drawDataView, isDataView, type ViewMode } from './view-modes'

export type StudioQuality = 'Low' | 'Balanced' | 'High'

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

/**
 * Prop orbit: the camera orbits and zooms around a fixed point instead of the raycast hit under the view centre.
 * The point is the world centre at half the object's height, (0, height / 2, 0), for one prop standing at the
 * origin (trees now; any single-prop adapter later). `height` is read on every drag, so it follows rebuilds;
 * return 0 or less to fall back to the raycast orbit (for example in a forest view).
 */
export interface PropOrbit {
  height: () => number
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

export function createStudioStage(canvas: HTMLCanvasElement, options: StudioStageOptions = {}) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  })
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
  renderer.toneMapping = T.NoToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.outputColorSpace = T.SRGBColorSpace

  const scene = new T.Scene()
  const fog = (scene.fog = new T.FogExp2(0xd1deeb, 0.0022))

  const parent = canvas.parentElement
  const initialW = parent?.clientWidth || window.innerWidth || 1280
  const initialH = parent?.clientHeight || window.innerHeight || 720
  const camera = new T.PerspectiveCamera(45, initialW / Math.max(1, initialH), 0.3, 1000)
  camera.position.set(24, 14, 36)

  // Real game post-processing chain (N8AO, glare, bloom, AgX, 3D LUT grade, vignette, SMAA).
  const post = createPost(renderer, scene, camera)
  let gamePost = true
  let renderPaused = false
  /** Share of the viewport's width, from the left, that something else takes (the World Map beside its 3D view). */
  let viewLeft = 0
  let quality: StudioQuality = 'Balanced'

  // Lights driven by createDayNight + game's cascaded shadow maps (CSM).
  const sun = new T.DirectionalLight(0xffe2bc, 3.0)
  sun.name = 'studio-sun'
  const ambient = new T.HemisphereLight(0xe0efff, 0xb8b2a9, 2.33)
  ambient.name = 'studio-ambient'
  sun.layers.enable(7)
  ambient.layers.enable(7)
  scene.add(sun, sun.target, ambient)
  const shadows = createShadows(renderer, scene, sun)
  // Where the world's drawing origin is, in surveyed metres: zero except for adapters that show the whole line.
  const worldOrigin = new T.Vector3(0, 0, 0)
  let shadowRange = 180

  // Real game sky dome + live PMREM environment light.
  const sky = createSky(renderer, scene)
  // Optional made-up HDR surrounding for testing reflections (Stage > Test HDRI).
  const hdri = createHdri(renderer, scene, sky.mesh)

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

  let skyRefreshTimer: number | null = null
  function refreshSkyNow() {
    if (skyRefreshTimer !== null) {
      window.clearTimeout(skyRefreshTimer)
      skyRefreshTimer = null
    }
    sky.refresh()
  }
  function scheduleSkyRefresh() {
    if (skyRefreshTimer !== null) return
    skyRefreshTimer = window.setTimeout(() => {
      skyRefreshTimer = null
      if (!disposed) sky.refresh()
    }, 120)
  }

  function applyLighting(refreshEnv = false) {
    const s = day.state
    const dayWeight = T.MathUtils.smoothstep(s.elevation, 0, 14)
    const baseFill = T.MathUtils.lerp(1, BASE_DAY_FILL, dayWeight)
    const baseSun = T.MathUtils.lerp(1, BASE_DAY_SUN, dayWeight)
    const fillScale = T.MathUtils.lerp(1, env.dayFill, dayWeight) / baseFill
    const sunScale = T.MathUtils.lerp(1, env.daySun, dayWeight) / baseSun

    sun.color.copy(s.sunColour)
    sun.intensity = s.sunPower * sunScale
    ambient.color.copy(s.sky)
    ambient.groundColor.copy(s.ground)
    ambient.intensity = s.ambient * fillScale

    post.setLight(s)
    renderer.toneMappingExposure = s.exposure
    atmosphere.uCloudCover.value = env.cloudCover
    sky.set(s)
    setAtmosphere(s, s.exposure)
    // Match src/world.ts exact fog parity (sky horizon + far plane in fogSky[15]).
    fog.color.copy(atmosphere.uHorizon.value)
    fog.density = env.fogDensity * s.density
    fogSky[15] = camera.far
    fogSky[18] = 0
    fogSky[19] = 0
    shadows.aim(s.light)
    if (refreshEnv) refreshSkyNow()
  }
  applyLighting(true)

  // Unity-like unified camera:
  //   LMB (or Alt+LMB) drag = orbit around center-of-view raycast hit
  //   RMB drag              = free-look in place (+ WASD/Q/E/Shift fly, wheel fly speed)
  //   MMB (or Shift+LMB)    = pan
  //   Wheel                 = dolly zoom toward center hit
  // With a prop orbit set (setPropOrbit), LMB orbit and the wheel use the prop's centre instead of the raycast.
  const pivot = new T.Vector3(0, 2, 0)
  let propOrbit: PropOrbit | null = null
  const propCenter = new T.Vector3()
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

  /** the prop orbit's centre (world centre at half the prop's height), or null when none applies */
  function propPivot(): T.Vector3 | null {
    const h = propOrbit?.height() ?? 0
    if (!(h > 0)) return null
    return propCenter.set(-worldOrigin.x, h * 0.5, -worldOrigin.z)
  }

  /** keeps the camera where it is and turns it to face `target`, so the next orbit step does not jump */
  function aimAt(target: T.Vector3) {
    camera.lookAt(target)
    syncAnglesFromCamera()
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
      options.onPivot({ visible: true, x: canvas.offsetLeft + w * 0.5, y: h * 0.5, mode })
      return
    }
    tmpProj.copy(pivot).project(camera)
    if (tmpProj.z > 1 || tmpProj.z < -1) {
      options.onPivot({ visible: false, x: 0, y: 0, mode })
      return
    }
    options.onPivot({
      visible: true,
      x: canvas.offsetLeft + (tmpProj.x * 0.5 + 0.5) * w,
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
      const prop = propPivot()
      if (prop) {
        pivot.copy(prop)
        aimAt(pivot)
      } else pivot.copy(pickCenterPivot())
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
    const prop = propPivot()
    if (prop) {
      // prop orbit: zoom in and out along the line to the prop's centre, always facing it
      pivot.copy(prop)
      const dist = camera.position.distanceTo(pivot)
      const next = T.MathUtils.clamp(dist * Math.exp(e.deltaY * 0.0012), Math.max(controls.minDistance, 1), controls.maxDistance)
      tmpMove.copy(camera.position).sub(pivot)
      if (tmpMove.lengthSq() < 1e-6) tmpMove.set(0, 0, 1)
      camera.position.copy(pivot).addScaledVector(tmpMove.normalize(), next)
      aimAt(pivot)
      orbitDist = next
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
    camera.position.set(eye[0] - worldOrigin.x, eye[1], eye[2] - worldOrigin.z)
    if (fov !== undefined && Number.isFinite(fov)) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    pivot.set(target[0] - worldOrigin.x, target[1], target[2] - worldOrigin.z)
    camera.lookAt(pivot)
    syncAnglesFromCamera()
    orbitDist = T.MathUtils.clamp(camera.position.distanceTo(pivot), controls.minDistance, controls.maxDistance)
  }

  function getPose(): CameraPose {
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    tmpTarget.copy(camera.position).addScaledVector(forward, Math.max(1, orbitDist))
    return {
      eye: [camera.position.x + worldOrigin.x, camera.position.y, camera.position.z + worldOrigin.z],
      target: [tmpTarget.x + worldOrigin.x, tmpTarget.y, tmpTarget.z + worldOrigin.z],
      fov: camera.fov,
      mode: cameraMode,
    }
  }

  function applyPreset(preset: CameraPreset) {
    setPose(preset.eye, preset.target, preset.fov)
  }

  function setCameraYawPitch(pos: [number, number, number], nextYaw: number, nextPitch: number, fov?: number) {
    camera.position.set(pos[0] - worldOrigin.x, pos[1], pos[2] - worldOrigin.z)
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

  // Draw modes: "roughness" and "normals" are data views (view-modes.ts). "wireframe" draws a single-colour wire overlay on top of the
  // geometry (materials untouched); "solid" swaps every mesh to one plain
  // untextured, opaque material. Both are re-applied idempotently via refreshViewModes().
  const frameHooks = new Set<() => void>()
  let wireframeOn = false
  let viewMode: ViewMode = 'shaded'
  const originalMaterials = new WeakMap<T.Mesh, T.Material | T.Material[]>()
  const wireOverlays = new Set<T.Mesh>()
  let wireMaterial: T.MeshBasicMaterial | null = null
  let solidMaterial: T.MeshStandardMaterial | null = null

  function getWireMaterial() {
    if (!wireMaterial) {
      wireMaterial = new T.MeshBasicMaterial({
        color: 0x000000,
        wireframe: true,
        transparent: true,
        opacity: 0.55,
        toneMapped: false,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
      wireMaterial.userData.shared = true
      // Stays a wire overlay in the data views.
      ;(wireMaterial as T.Material & { defines?: Record<string, string> }).defines = { STUDIO_KEEP: '' }
    }
    return wireMaterial
  }

  function getSolidMaterial() {
    if (!solidMaterial) {
      solidMaterial = new T.MeshStandardMaterial({
        color: 0xb8bcc2,
        roughness: 0.9,
        metalness: 0,
        side: T.DoubleSide,
      })
      solidMaterial.userData.shared = true
    }
    return solidMaterial
  }

  function isOverlay(obj: T.Object3D) {
    return obj.userData.wireOverlay === true
  }

  function removeWireOverlays() {
    for (const o of wireOverlays) o.removeFromParent()
    wireOverlays.clear()
  }

  function addWireOverlay(mesh: T.Mesh) {
    if (mesh.children.some(isOverlay)) return
    let overlay: T.Mesh
    if (mesh instanceof T.InstancedMesh) {
      // A shader that moves its vertices brings its own wire material.
      const inst = new T.InstancedMesh(mesh.geometry, (mesh.userData.wireMaterial as T.Material) ?? getWireMaterial(), 0)
      inst.instanceMatrix = mesh.instanceMatrix
      // The host may draw a different number each frame.
      Object.defineProperty(inst, 'count', { get: () => mesh.count, set: () => {} })
      inst.frustumCulled = false
      overlay = inst
    } else if (mesh instanceof T.SkinnedMesh) {
      const skinned = new T.SkinnedMesh(mesh.geometry, getWireMaterial())
      skinned.bind(mesh.skeleton, mesh.bindMatrix)
      overlay = skinned
    } else {
      overlay = new T.Mesh(mesh.geometry, getWireMaterial())
    }
    overlay.userData.wireOverlay = true
    overlay.raycast = () => {}
    overlay.castShadow = false
    overlay.receiveShadow = false
    overlay.renderOrder = 999
    mesh.add(overlay)
    wireOverlays.add(overlay)
  }

  function applyViewModes() {
    adapterRoot.traverse((obj) => {
      if (isOverlay(obj) || !(obj instanceof T.Mesh)) return
      const original = originalMaterials.get(obj)
      if (viewMode === 'solid') {
        if (!original) originalMaterials.set(obj, obj.material)
        obj.material = Array.isArray(obj.material)
          ? obj.material.map(() => getSolidMaterial())
          : getSolidMaterial()
      } else if (original) {
        obj.material = original
        originalMaterials.delete(obj)
      }
      if (wireframeOn) addWireOverlay(obj)
    })
    if (!wireframeOn) removeWireOverlays()
  }

  function setWireframe(on: boolean) {
    wireframeOn = on
    applyViewModes()
  }

  function setViewMode(mode: ViewMode) {
    viewMode = mode
    applyViewModes()
  }

  function setPropOrbit(next: PropOrbit | null) {
    propOrbit = next
  }

  function clearAdapter(root: T.Object3D = adapterRoot) {
    // a prop orbit belongs to the adapter that set it
    if (root === adapterRoot) propOrbit = null
    const geometries = new Set<T.BufferGeometry>()
    const materials = new Set<T.Material>()
    root.traverse((obj) => {
      if (isOverlay(obj)) wireOverlays.delete(obj as T.Mesh)
      if (obj instanceof T.Mesh && originalMaterials.has(obj)) {
        obj.material = originalMaterials.get(obj)!
        originalMaterials.delete(obj)
      }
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
      if (!mat.userData?.shared) {
        disposeMaterialTextures(mat)
        mat.dispose()
      }
    }
    for (const geo of geometries) {
      if (!geo.userData?.shared) geo.dispose()
    }
    root.clear()
    if (root !== adapterRoot) root.removeFromParent()
  }

  /** Moves the drawing origin (surveyed metres) without moving anything on screen. */
  function setOrigin(x: number, z: number) {
    const dx = worldOrigin.x - x,
      dz = worldOrigin.z - z
    camera.position.x += dx
    camera.position.z += dz
    pivot.x += dx
    pivot.z += dz
    worldOrigin.set(x, 0, z)
    shadows.invalidate()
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

  function setShadowSize(_n: number) {
    // Managed by game's cascaded shadow maps (createShadows) via setQuality().
    shadows.invalidate()
  }

  function setShadowRange(r: number) {
    shadowRange = Math.max(5, r)
    shadows.invalidate()
  }

  function setGamePost(on: boolean) {
    gamePost = on
    renderer.toneMapping = on ? T.NoToneMapping : T.AgXToneMapping
  }

  function setQuality(q: StudioQuality) {
    quality = q
    post.setQuality(q)
    shadows.setQuality(q)
    camera.far = q === 'Low' ? 700 : 1000
    camera.updateProjectionMatrix()
    fogSky[15] = camera.far
    shadows.invalidate()
    post.setSize()
  }

  function applyEnv(patch: Partial<EnvTuning>) {
    const cloudChanged =
      patch.cloudCover !== undefined &&
      Number.isFinite(patch.cloudCover) &&
      patch.cloudCover !== env.cloudCover
    if (patch.cloudCover !== undefined && Number.isFinite(patch.cloudCover)) env.cloudCover = patch.cloudCover
    if (patch.fogDensity !== undefined && Number.isFinite(patch.fogDensity)) env.fogDensity = patch.fogDensity
    if (patch.dayFill !== undefined && Number.isFinite(patch.dayFill)) env.dayFill = patch.dayFill
    if (patch.daySun !== undefined && Number.isFinite(patch.daySun)) env.daySun = patch.daySun
    applyLighting(false)
    if (cloudChanged) scheduleSkyRefresh()
    options.onEnvUpdate?.({ ...env })
  }

  function getEnv(): EnvTuning {
    return { ...env }
  }

  function setHour(hour: number, speed?: number) {
    day.set(hour, speed)
    applyLighting(false)
    scheduleSkyRefresh()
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
    const w = Math.max(1, Math.round((host?.clientWidth || window.innerWidth || 1280) * (1 - viewLeft)))
    const h = Math.max(1, host?.clientHeight || window.innerHeight || 720)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    post.setSize()
  }
  resize()

  /** Leaves that share of the viewport, from the left, to something else. */
  function setViewLeft(share: number) {
    viewLeft = Math.min(0.95, Math.max(0, share))
    canvas.style.marginLeft = viewLeft ? `${viewLeft * 100}%` : ''
    canvas.style.width = viewLeft ? `${(1 - viewLeft) * 100}%` : ''
    resize()
  }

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
    hdri: hdri.settings,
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
    setPropOrbit,
    setGroundVisible,
    setGroundY,
    setShadowSize,
    setShadowRange,
    setGamePost,
    /** Stops drawing the 3D view while something covers it; the adapter's update still runs. */
    setRenderPaused(on: boolean) {
      renderPaused = on
    },
    setViewLeft,
    /** Flying or orbiting with the mouse: the keys belong to the camera. */
    isNavigating: () => dragKind !== 'none',
    /** Builds the shaders of something that is not in the scene yet, without holding up the page where the browser can. */
    async prepare(root: T.Object3D) {
      await post.compile(() => renderer.compileAsync(root, camera, scene))
    },
    getGamePost: () => gamePost,
    setQuality,
    getQuality: () => quality,
    applyEnv,
    getEnv,
    setHour,
    getHour,
    getDayState,
    setWireframe,
    getWireframe: () => wireframeOn,
    setViewMode,
    getViewMode: () => viewMode,
    getSolid: () => viewMode === 'solid',
    refreshViewModes: applyViewModes,
    runBusy,
    /** Calls `hook` after each drawn frame; returns the way to stop. */
    onFrame(hook: () => void) {
      frameHooks.add(hook)
      return () => void frameHooks.delete(hook)
    },
    /** The mesh's own material, also while Solid stands in for it. */
    originalMaterial: (mesh: T.Mesh) => originalMaterials.get(mesh) ?? mesh.material,
    clearAdapter,
    setOrigin,
    getShadowRange: () => shadows.range,
    invalidateShadows: () => shadows.invalidate(),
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

        atmosphere.uOrigin.value.copy(worldOrigin)
        fogSky[15] = camera.far
        fogSky[18] = worldOrigin.x
        fogSky[19] = worldOrigin.z
        if (!renderPaused) shadows.update(camera, worldOrigin, false)
        const dataView = isDataView(viewMode)
        const drawFrame = () => {
          if (dataView) {
            drawDataView(renderer, scene, sky.mesh, viewMode, () => renderer.render(scene, camera))
          } else if (gamePost) {
            forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
            post.render(
              dt,
              {
                riding: false,
                inside: false,
                speed: 0,
                forward,
                position: -99999,
                origin: worldOrigin,
                fogDensity: fog.density,
              },
              [],
            )
          } else {
            renderer.render(scene, camera)
          }
        }
        // Nothing is drawn while paused: an adapter's 2D view covers the canvas.
        if (!renderPaused) {
          for (const hook of frameHooks) hook()
          hdri.around(drawFrame)
        }

        statsFrames++
        statsAccumTime += dt
        if (statsAccumTime >= 0.25) {
          const fps = Math.round(statsFrames / statsAccumTime)
          const extra = adapter?.stats?.()
          const speedNote = dragKind === 'fly' ? ` · fly ${Math.round(flySpeed)} m/s` : ''
          const drawNote = gamePost && !dataView
            ? ''
            : ` · ${renderer.info.render.triangles.toLocaleString()} tris · ${renderer.info.render.calls} draws`
          const line = `${fps} fps${drawNote}${extra ? ` · ${extra}` : ''}${speedNote}`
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
    if (skyRefreshTimer !== null) {
      window.clearTimeout(skyRefreshTimer)
      skyRefreshTimer = null
    }
    clearAdapter()
    hdri.dispose()
    ground.geometry.dispose()
    groundMat.dispose()
    renderer.dispose()
  }

  return stageApi
}
