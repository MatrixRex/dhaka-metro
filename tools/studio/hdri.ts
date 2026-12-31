// A made-up HDR surrounding to test reflections against: a sun far brighter than white, a sky
// gradient, a skyline of dark and bright blocks, and dark ground. No image files. Off by default.
//
// It is put on the scene only while a frame is drawn and taken off again, so adapters that set
// scene.environmentIntensity themselves, and the game's own sky, are left as they were.
// It reaches Standard and Physical materials that have no envMap of their own; materials with one
// (nightlight.reflect) keep the game's sky.
import * as T from 'three'

export interface HdriSettings {
  enabled: boolean
  intensity: number
  /** Also draw it behind the scene, in place of the game's sky. */
  background: boolean
  /** Degrees about the up axis. */
  rotation: number
}

const W = 2048
const H = 1024
/** Where the sun sits before rotation: azimuth (atan2(z, x)) and elevation, degrees. */
const SUN_AZ = -140
const SUN_EL = 38
/** Angular radius of the disc, degrees; larger than the real sun so its highlight is easy to read. */
const SUN_R = 2.2

type RGB = [number, number, number]

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** Equirectangular, linear HDR, rows from the nadir up. */
function makeEquirect(): T.DataTexture {
  let seed = 7
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647

  // The skyline: blocks side by side all the way round.
  const blocks: { to: number; top: number; colour: RGB; windows: boolean }[] = []
  for (let az = 0, i = 0; az < 360; i++) {
    az = Math.min(360, az + 4 + rand() * 9)
    const kind = i % 6
    const colour: RGB =
      kind === 1 ? [3.5, 3.3, 3.0] : kind === 4 ? [1.8, 0.55, 0.25] : [0.05 + rand() * 0.25, 0.07 + rand() * 0.2, 0.09 + rand() * 0.2]
    blocks.push({ to: az, top: 3 + rand() * rand() * 22, colour, windows: kind === 2 || kind === 5 })
  }

  const rad = Math.PI / 180
  const sun = new T.Vector3().setFromSphericalCoords(1, (90 - SUN_EL) * rad, (90 - SUN_AZ) * rad)
  // setFromSphericalCoords measures theta from +Z, so this is (cos az, sin el, sin az).
  const data = new Uint16Array(W * H * 4)
  const half = T.DataUtils.toHalfFloat
  const one = half(1)

  let block = 0
  for (let y = 0; y < H; y++) {
    const el = ((y + 0.5) / H - 0.5) * 180
    const cosEl = Math.cos(el * rad)
    const sinEl = Math.sin(el * rad)
    block = 0
    for (let x = 0; x < W; x++) {
      const az = ((x + 0.5) / W) * 360 - 180
      const around = az + 180
      while (around > blocks[block].to) block++
      const b = blocks[block]

      const facing = cosEl * Math.cos(az * rad) * sun.x + sinEl * sun.y + cosEl * Math.sin(az * rad) * sun.z
      const fromSun = Math.acos(Math.min(1, facing)) / rad

      let c: RGB
      if (el < 0) {
        // Ground: dark, with a paved grid so a polished floor shows movement in its own reflection.
        c = mix([0.34, 0.32, 0.29], [0.07, 0.065, 0.06], Math.min(1, -el / 35))
        if (el < -4 && (Math.floor(around / 15) + Math.floor(el / 12)) % 2 === 0) c = [c[0] * 0.65, c[1] * 0.65, c[2] * 0.65]
      } else if (el < b.top) {
        c = b.colour
        if (b.windows && Math.floor(around / 0.9) % 2 === 0 && Math.floor(el / 1.3) % 2 === 1) c = [2.4, 2.1, 1.5]
      } else {
        const up = Math.pow(sinEl, 0.55)
        c = mix([1.15, 1.2, 1.25], [0.16, 0.34, 0.85], up)
        const glow = Math.pow(Math.max(0, facing), 60) * 1.6
        c = [c[0] + glow, c[1] + glow * 0.9, c[2] + glow * 0.7]
      }
      if (fromSun < SUN_R) c = [80, 72, 58]

      const k = (y * W + x) * 4
      data[k] = half(c[0])
      data[k + 1] = half(c[1])
      data[k + 2] = half(c[2])
      data[k + 3] = one
    }
  }

  const texture = new T.DataTexture(data, W, H, T.RGBAFormat, T.HalfFloatType)
  texture.mapping = T.EquirectangularReflectionMapping
  texture.colorSpace = T.LinearSRGBColorSpace
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

export function createHdri(renderer: T.WebGLRenderer, scene: T.Scene, gameSky: T.Object3D) {
  const settings: HdriSettings = { enabled: false, intensity: 0.6, background: false, rotation: 0 }
  // Built the first time it is switched on.
  let equirect: T.DataTexture | null = null
  let filtered: T.WebGLRenderTarget | null = null

  function build() {
    if (equirect) return
    equirect = makeEquirect()
    const pmrem = new T.PMREMGenerator(renderer)
    filtered = pmrem.fromEquirectangular(equirect)
    pmrem.dispose()
    renderer.setRenderTarget(null)
  }

  return {
    settings,
    /** Draws a frame with the test surrounding in place, when it is on. */
    around(draw: () => void) {
      if (!settings.enabled) return draw()
      build()
      const was = {
        environment: scene.environment,
        intensity: scene.environmentIntensity,
        background: scene.background,
        sky: gameSky.visible,
      }
      const turn = T.MathUtils.degToRad(settings.rotation)
      scene.environment = filtered!.texture
      scene.environmentIntensity = settings.intensity
      scene.environmentRotation.set(0, turn, 0)
      if (settings.background) {
        scene.background = equirect
        scene.backgroundRotation.set(0, turn, 0)
        gameSky.visible = false
      }
      try {
        draw()
      } finally {
        scene.environment = was.environment
        scene.environmentIntensity = was.intensity
        scene.environmentRotation.set(0, 0, 0)
        scene.background = was.background
        scene.backgroundRotation.set(0, 0, 0)
        gameSky.visible = was.sky
      }
    },
    dispose() {
      equirect?.dispose()
      filtered?.dispose()
    },
  }
}
