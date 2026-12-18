// The colour grade: warm by day, cooler at dusk and by night. Each is a small lookup table
// made here, and the clock blends between them.
import * as T from 'three'
import { BlendFunction, Effect } from 'postprocessing'

const SIZE = 32

type Look = {
  /** Gain per channel on the highlights and on the shadows. */
  high: [number, number, number]
  low: [number, number, number]
  /** Added to black. */
  lift: [number, number, number]
  contrast: number
  saturation: number
}

const day: Look = {
  high: [1.035, 1.004, 0.95],
  low: [0.99, 1.0, 1.02],
  lift: [0, 0, 0],
  contrast: 0.12,
  saturation: 1.07,
}
const dusk: Look = {
  high: [1.04, 0.99, 0.965],
  low: [0.93, 0.98, 1.09],
  lift: [0.002, 0.004, 0.012],
  contrast: 0.1,
  saturation: 1.04,
}
const night: Look = {
  high: [0.985, 0.995, 1.02],
  low: [0.93, 0.985, 1.09],
  lift: [0.003, 0.006, 0.013],
  contrast: 0.08,
  saturation: 0.95,
}

/** A table from display colour to display colour. */
function table({ high, low, lift, contrast, saturation }: Look) {
  const data = new Uint8Array(SIZE ** 3 * 4)
  let i = 0
  for (let b = 0; b < SIZE; b++)
    for (let g = 0; g < SIZE; g++)
      for (let r = 0; r < SIZE; r++) {
        const rgb = [r, g, b].map((c) => c / (SIZE - 1))
        const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
        // Tint shadows and highlights apart, leaving black and white where they are.
        const t = luma * luma * (3 - 2 * luma)
        const out = rgb.map((c, k) => {
          let x = c * (low[k] + (high[k] - low[k]) * t)
          x = Math.min(1, Math.max(0, x))
          x += (x * x * (3 - 2 * x) - x) * contrast
          return x + lift[k] * (1 - x)
        })
        const grey = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2]
        for (let k = 0; k < 3; k++)
          data[i++] = Math.round(255 * Math.min(1, Math.max(0, grey + (out[k] - grey) * saturation)))
        data[i++] = 255
      }
  const texture = new T.Data3DTexture(data, SIZE, SIZE, SIZE)
  texture.minFilter = texture.magFilter = T.LinearFilter
  texture.wrapS = texture.wrapT = texture.wrapR = T.ClampToEdgeWrapping
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

export class GradeEffect extends Effect {
  constructor() {
    super(
      'GradeEffect',
      /* glsl */ `
uniform mediump sampler3D lutDay, lutDusk, lutNight;
uniform vec3 mixing;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 at = clamp(inputColor.rgb, 0.0, 1.0) * ${((SIZE - 1) / SIZE).toFixed(6)} + ${(0.5 / SIZE).toFixed(6)};
  vec3 color = texture(lutDay, at).rgb * mixing.x + texture(lutDusk, at).rgb * mixing.y
    + texture(lutNight, at).rgb * mixing.z;
  outputColor = vec4(color, inputColor.a);
}`,
      {
        blendFunction: BlendFunction.SRC,
        uniforms: new Map<string, T.Uniform>([
          ['lutDay', new T.Uniform(table(day))],
          ['lutDusk', new T.Uniform(table(dusk))],
          ['lutNight', new T.Uniform(table(night))],
          ['mixing', new T.Uniform(new T.Vector3(1, 0, 0))],
        ]),
      },
    )
    // The tables are indexed by what the screen shows.
    this.inputColorSpace = T.SRGBColorSpace
  }
  /** `elevation` is the sun's, in degrees. */
  setSun(elevation: number) {
    const byDay = T.MathUtils.smoothstep(elevation, 2, 22),
      byNight = T.MathUtils.smoothstep(-elevation, 2, 10)
    ;(this.uniforms.get('mixing')!.value as T.Vector3).set(byDay, 1 - byDay - byNight, byNight)
  }
  dispose() {
    for (const name of ['lutDay', 'lutDusk', 'lutNight']) (this.uniforms.get(name)!.value as T.Texture).dispose()
    super.dispose()
  }
}
