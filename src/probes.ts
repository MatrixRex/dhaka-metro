import * as T from 'three'

export const interiorOffsets = [1.45, 6.2]

/** The leading car's transform in render space, and where render space sits in the world. */
export type Rig = { car: T.Matrix4; origin: T.Vector3 }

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

  const exterior = [0, 36].map((z) => {
    const target = new T.WebGLCubeRenderTarget(192, { generateMipmaps: false, minFilter: T.LinearFilter })
    return { z, target, texture: target.texture }
  })
  // Use the backend's six face orientations but one camera, so Three can
  // reuse its per-camera render lists across all faces.
  const cube = new T.CubeCamera(0.24, 115, exterior[0].target)
  cube.coordinateSystem = renderer.coordinateSystem
  cube.updateCoordinateSystem()
  const camera = new T.PerspectiveCamera(-90, 1, 0.24, 115)
  camera.layers.set(7)
  let origin = 0, face = 0, skip = 0, stale = false
  // World positions of the two probes, held for a whole cycle of faces.
  const spots = exterior.map(() => new T.Vector3())
  function locate() {
    exterior.forEach(({ z }, i) => spots[i].set(0, 2.54, z).applyMatrix4(rig.car).add(rig.origin))
  }

  function capture(count: number) {
    // Called before the main canvas pass. Only distant scenery is on layer 7.
    const auto = shadow.autoUpdate
    shadow.autoUpdate = false
    try {
      for (let i = 0; i < count; i++) {
        const { target } = exterior[face % 2]
        const side = Math.floor(face / 2)
        camera.position.subVectors(spots[face % 2], rig.origin)
        camera.quaternion.copy(cube.children[side].quaternion)
        renderer.setRenderTarget(target, side)
        renderer.render(scene, camera)
        face = (face + 1) % 12
      }
    } finally {
      renderer.setRenderTarget(null)
      shadow.autoUpdate = auto
    }
  }

  function prepareExterior(p: number) {
    origin = p
    locate()
    stale = false
    capture(12)
  }

  // Neither the player camera nor the window shader invalidates these maps.
  function advance(p: number, low: boolean, freeze = false) {
    // A started cycle always completes, so a frozen cube map is never half updated.
    if (face === 0 && !stale && (freeze || Math.abs(p - origin) < (low ? 40 : 20))) return
    if (++skip % (low ? 6 : 3)) return
    if (face === 0) {
      origin = p
      stale = false
      locate()
    }
    capture(1)
  }
  /** The light has changed: capture again, even while standing still. */
  function invalidate() {
    stale = true
  }
  // Where the glazing's two reflections are centred, and which way the leading car points.
  function aim(inside: boolean, probe0: T.Vector3, probe1: T.Vector3, axis: T.Vector3) {
    const pair = inside ? interior : exterior
    probe0.set(0, 2.54, pair[0].z).applyMatrix4(rig.car)
    probe1.set(0, 2.54, pair[1].z).applyMatrix4(rig.car)
    axis.setFromMatrixColumn(rig.car, 2)
  }
  return { interior, interiorNight, exterior, loadInterior, prepareExterior, advance, aim, invalidate }
}
