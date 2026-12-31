import * as T from 'three'
import { probeGroundUniform, reflectionConfig, setTrainEnvMap, trainEnvUniforms } from './reflections/shared'

export const interiorOffsets = [1.45, 6.2]

/** The leading car's transform in render space, and where render space sits in the world. */
export type Rig = { car: T.Matrix4; origin: T.Vector3 }

// Racing-game time-slice face order: side flanks (+X/-X), corridor ends (+Z/-Z), sky/track (+Y/-Y).
const FACE_ORDER = [0, 1, 4, 5, 2, 3] as const

const TIER_SIZE: Record<string, number> = {
  off: 64,
  Low: 96,
  low: 96,
  Balanced: 192,
  balanced: 192,
  Auto: 192,
  High: 256,
  high: 256,
}

export function createProbes(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  shadow: { autoUpdate: boolean },
  rig: Rig,
) {
  const interior = interiorOffsets.map((z) => ({ z, texture: new T.CubeTexture() }))
  const interiorNight = interiorOffsets.map((z) => ({ z, texture: new T.CubeTexture() }))
  async function loadInterior() {
    await Promise.all([loadAtlas('interiors', interior), loadAtlas('interiors-night', interiorNight)])
  }
  async function loadAtlas(name: string, probes: typeof interior) {
    const atlas = await new T.ImageLoader().loadAsync('./materials/' + name + '.webp')
    const size = atlas.width / 6
    if (!Number.isInteger(size) || size * probes.length !== atlas.height)
      throw new Error('Invalid interior reflection atlas')
    for (const [row, { texture }] of probes.entries()) {
      texture.images = Array.from({ length: 6 }, (_, side) => {
        const face = document.createElement('canvas')
        face.width = face.height = size
        face.getContext('2d')!.drawImage(atlas, -side * size, -row * size)
        return face
      })
      texture.colorSpace = T.SRGBColorSpace
      texture.minFilter = T.LinearFilter
      texture.generateMipmaps = false
      texture.needsUpdate = true
    }
  }

  const gl = renderer.getContext()
  const hdrSupported =
    renderer.capabilities.isWebGL2 && Boolean(gl.getExtension('EXT_color_buffer_float'))
  const cubeType = hdrSupported ? T.HalfFloatType : T.UnsignedByteType

  let quality = 'Auto'
  let cubeSize = TIER_SIZE[quality]

  function makeTarget(size: number) {
    const target = new T.WebGLCubeRenderTarget(size, {
      type: cubeType,
      generateMipmaps: true,
      minFilter: T.LinearMipmapLinearFilter,
      magFilter: T.LinearFilter,
      depthBuffer: true,
      colorSpace: T.LinearSRGBColorSpace,
    })
    return target
  }

  let target = makeTarget(cubeSize)
  const exterior = [{ z: reflectionConfig.captureOffsetZ, target, texture: target.texture }]
  setTrainEnvMap(target.texture, cubeSize)

  // Use the backend's six face orientations with one camera so Three can reuse render lists.
  const cube = new T.CubeCamera(0.24, 260, target)
  cube.coordinateSystem = renderer.coordinateSystem
  cube.updateCoordinateSystem()
  const camera = new T.PerspectiveCamera(-90, 1, 0.24, 260)
  camera.layers.set(7)

  const captureWorld = new T.Vector3()
  const liveWorld = new T.Vector3()
  const carAxis = new T.Vector3(0, 0, 1)

  let lastPos = Number.NaN
  let face = 0
  let stale = true
  let hasCaptured = false

  function locateLive(out: T.Vector3) {
    const z = reflectionConfig.captureOffsetZ
    exterior[0].z = z
    out.set(0, 2.54, z).applyMatrix4(rig.car).add(rig.origin)
  }

  function syncUniforms() {
    carAxis.setFromMatrixColumn(rig.car, 2).normalize()
    trainEnvUniforms.uTrainEnvAxis.value.copy(carAxis)
    trainEnvUniforms.uTrainEnvCapturePos.value.subVectors(captureWorld, rig.origin)
  }

  function facesPerFrame(): number {
    if (quality === 'off') return 0
    if (quality === 'High' || quality === 'high') return Math.max(1, Math.min(6, Math.round(reflectionConfig.highFacesPerFrame)))
    if (quality === 'Low' || quality === 'low') return Math.max(1, Math.min(6, Math.round(reflectionConfig.lowFacesPerFrame)))
    return Math.max(1, Math.min(6, Math.round(reflectionConfig.balancedFacesPerFrame)))
  }

  function capture(count: number) {
    if (!reflectionConfig.enabled || count <= 0) return
    const auto = shadow.autoUpdate
    const prevTarget = renderer.getRenderTarget()
    const prevCubeFace = renderer.getActiveCubeFace()
    const prevMip = renderer.getActiveMipmapLevel()
    shadow.autoUpdate = false
    probeGroundUniform.value = 1
    try {
      const n = Math.min(6, count)
      for (let i = 0; i < n; i++) {
        const side = FACE_ORDER[face]
        // Only generate mipmaps once on the final face of this frame's batch.
        target.texture.generateMipmaps = i === n - 1
        camera.position.subVectors(captureWorld, rig.origin)
        camera.quaternion.copy(cube.children[side].quaternion)
        camera.updateMatrixWorld()
        renderer.setRenderTarget(target, side)
        renderer.render(scene, camera)
        face = (face + 1) % 6
      }
      hasCaptured = true
    } finally {
      probeGroundUniform.value = 0
      target.texture.generateMipmaps = true
      renderer.setRenderTarget(prevTarget, prevCubeFace, prevMip)
      shadow.autoUpdate = auto
    }
  }

  function prepareExterior(p: number) {
    lastPos = p
    face = 0
    stale = false
    locateLive(captureWorld)
    capture(6)
    syncUniforms()
  }

  let advanceTick = 0
  function advance(p: number, _low: boolean, freeze = false) {
    if (!reflectionConfig.enabled || quality === 'off') {
      syncUniforms()
      return
    }
    if (!hasCaptured) {
      prepareExterior(p)
      return
    }
    advanceTick++
    locateLive(liveWorld)
    const moved = Number.isNaN(lastPos) || Math.abs(p - lastPos) > 0.01
    const budget = facesPerFrame()
    // Low/iGPU advances every 2nd frame to cut cubemap cost in half while moving.
    if ((quality === 'Low' || quality === 'low') && face === 0 && advanceTick % 2 !== 0 && !stale) {
      syncUniforms()
      return
    }
    // Keep parked scenes quiet unless light/time invalidated the probe or a slice is mid-cycle.
    if (face === 0 && !stale && (freeze || !moved)) {
      syncUniforms()
      return
    }
    if (face === 0 || budget >= 6) {
      captureWorld.copy(liveWorld)
      lastPos = p
      stale = false
      if (budget >= 6) face = 0
    }
    capture(budget)
    syncUniforms()
  }

  function setQuality(q: string) {
    quality = q
    const nextSize = TIER_SIZE[q] ?? 192
    if (nextSize === cubeSize) return
    const old = target
    cubeSize = nextSize
    target = makeTarget(cubeSize)
    exterior[0].target = target
    exterior[0].texture = target.texture
    setTrainEnvMap(target.texture, cubeSize)
    old.dispose()
    hasCaptured = false
    stale = true
    face = 0
  }

  /** The light has changed: capture again, even while standing still. */
  function invalidate() {
    stale = true
  }

  // Where the glazing's reflections are centred, and which way the leading car points.
  function aim(inside: boolean, probe0: T.Vector3, probe1: T.Vector3, axis: T.Vector3) {
    if (inside) {
      probe0.set(0, 2.54, interior[0].z).applyMatrix4(rig.car)
      probe1.set(0, 2.54, interior[1].z).applyMatrix4(rig.car)
    } else {
      probe0.subVectors(captureWorld, rig.origin)
      probe1.copy(probe0)
    }
    axis.setFromMatrixColumn(rig.car, 2).normalize()
  }

  function dispose() {
    target.dispose()
  }

  return {
    interior,
    interiorNight,
    exterior,
    loadInterior,
    prepareExterior,
    advance,
    aim,
    invalidate,
    setQuality,
    dispose,
  }
}
