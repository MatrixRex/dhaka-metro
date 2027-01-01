import * as T from 'three'

// Independent viewports retain their last image on the GPU between staggered updates.
const width = 256,
  height = 160
export function cabCameras(onboard?: T.IUniform<boolean>) {
  const target = new T.WebGLRenderTarget(width * 2, height * 2, {
    type: T.HalfFloatType,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  })
  target.texture.name = 'MC 014 • door cameras'
  target.scissorTest = true
  const camera = new T.PerspectiveCamera(62, width / height, 0.06, 36)
  const aim = new T.Vector3()
  const center = new T.Vector3()
  const clip = new T.Matrix4()
  const frustum = new T.Frustum()
  const monitor = new T.Sphere(center, 0.22)
  const carLabels = [0, 0]
  let next = 0,
    slot = 0,
    changeCar = 0,
    car = 0
  const ready = new T.Vector4(0, 0, 0, 0)
  const arrival = { value: 0 } // enlarge the platform-side camera

  function capture(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    eye: T.PerspectiveCamera,
    cars: T.Group[],
    material: T.Material,
  ) {
    const now = performance.now()
    if (now < next) return
    eye.updateMatrixWorld()
    center.set(-0.782, 2.225, 0.562).applyMatrix4(cars[0].matrix)
    if (center.distanceToSquared(eye.position) > 9) return
    clip.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse)
    if (!frustum.setFromProjectionMatrix(clip).intersectsSphere(monitor)) return
    // Warm up over four frames, then 2.5 Hz per feed. Change car only between pairs.
    next = now + (ready.w ? 100 : 0)
    if (slot === 2 && now >= changeCar) {
      if (changeCar) car = (car + 1) % cars.length
      changeCar = now + 4000
    }
    const inside = slot >= 2
    const side = slot % 2 ? 1 : -1
    const transform = cars[inside ? car : 0].matrix
    if (inside) {
      // Two opposite ceiling corners look across the aisle, through the actual moving doors.
      const z = 20 * car + (side < 0 ? 7.75 : 12.25)
      camera.position.set(-side * 1.04, 3.075, z - 0.52)
      aim.set(side * 1.08, 1.93, z + 0.08)
      camera.fov = 63
      camera.far = 10
      carLabels[slot - 2] = car + 1
    } else {
      camera.position.set(side * 1.8, 3.09, 2.08)
      aim.set(side * 1.62, 1.75, 30)
      camera.fov = 42
      camera.far = 90
    }
    camera.position.applyMatrix4(transform)
    camera.lookAt(aim.applyMatrix4(transform))
    camera.updateProjectionMatrix()
    const x = (slot % 2) * width,
      y = inside ? 0 : height
    target.viewport.set(x, y, width, height)
    target.scissor.copy(target.viewport)
    const previous = renderer.getRenderTarget()
    const face = renderer.getActiveCubeFace(),
      mip = renderer.getActiveMipmapLevel()
    const shadows = renderer.shadowMap
    const auto = shadows.autoUpdate,
      dirty = shadows.needsUpdate
    const visible = material.visible
    const glassMode = onboard?.value
    try {
      // Both cab clones share the sampler. Neither may sample the active render target.
      material.visible = false
      // The side cameras see the outer face of the train glazing.
      if (onboard) onboard.value = inside
      shadows.autoUpdate = shadows.needsUpdate = false
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      ready.setComponent(slot, 1)
      slot = (slot + 1) % 4
    } finally {
      renderer.setRenderTarget(previous, face, mip)
      shadows.autoUpdate = auto
      shadows.needsUpdate = dirty
      material.visible = visible
      if (onboard) onboard.value = glassMode!
    }
  }
  function clear() {
    ready.set(0, 0, 0, 0)
    next = 0
  }
  return { capture, clear, target, carLabels, ready, arrival }
}
