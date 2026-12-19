// The one set of sun, sky and cloud values that every shader reads. The sky draws itself
// from these, and water and glass reflect the same sky through envSky(), so they cannot
// disagree. Colours are linear light before tone mapping and exposure.
import * as T from 'three'
import { SKY_BASE_GLSL, agxInverse, fogSky } from '../agx'
import type { SkyState } from '../sky'
import { envNoise } from './noise'
import { registerLiveHandler } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import envParams from './params.json' with { type: 'json' }

export const envTuning = {
  cloudCover: envParams.cloudCover,
  fogDensity: envParams.fogDensity,
  fogDensityReduced: envParams.fogDensityReduced,
  dayFill: envParams.dayFill,
  daySun: envParams.daySun,
  indoor: envParams.indoor,
}

export const atmosphere = {
  uSunDir: { value: new T.Vector3(0, 1, 0) },
  uMoonDir: { value: new T.Vector3(0, -1, 0) },
  uSunColor: { value: new T.Color(1, 0.9, 0.75) },
  uZenith: { value: new T.Color(0.1, 0.22, 0.5) },
  uHorizon: { value: new T.Color(0.55, 0.62, 0.7) },
  uGroundColor: { value: new T.Color(0.12, 0.11, 0.1) },
  /** 0 at night, 1 in full day. */
  uDaylight: { value: 1 },
  /** Seconds of play, for anything that drifts or ripples. */
  uTime: { value: 0 },
  /** World position of the render origin: add to a render-space position for a stable one. */
  uOrigin: { value: new T.Vector3() },
  /** The horizon on the sun's side, and the light around the sun. */
  uHorizonSun: { value: new T.Color(0.55, 0.62, 0.7) },
  uSkyGlow: { value: new T.Color(0, 0, 0) },
  /** 0 is a clear sky, 1 overcast. */
  uCloudCover: { value: envTuning.cloudCover },
  /** Cloud where the sun or moon reaches it, and where it does not. */
  uCloudLight: { value: new T.Color(0.9, 0.9, 0.9) },
  uCloudShade: { value: new T.Color(0.4, 0.45, 0.55) },
  uEnvNoise: { value: envNoise() },
  uCloudMap: { value: billows() },
  /** How far the lamps of the far city are lit. */
  uCityLights: { value: 0 },
}

registerLiveHandler('env', (p) => {
  Object.assign(envTuning, p)
  atmosphere.uCloudCover.value = p.cloudCover
})

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('env', m))
}

/**
 * A tiling map of rounded heaps, which value noise cannot make. R: heaps upon heaps, for the
 * outlines of cumulus. G: the small ones alone.
 */
function billows() {
  const SIZE = 256
  let seed = 7
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const layer = (cells: number) => {
    const points = Array.from({ length: cells * cells }, () => [random(), random()])
    return (u: number, v: number) => {
      const x = u * cells,
        y = v * cells,
        i = Math.floor(x),
        j = Math.floor(y)
      let best = 1
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const [px, py] = points[((j + dj + cells) % cells) * cells + ((i + di + cells) % cells)]
          best = Math.min(best, (i + di + px - x) ** 2 + (j + dj + py - y) ** 2)
        }
      return Math.sqrt(Math.max(0, 1 - best / 0.8))
    }
  }
  const [large, middle, small] = [layer(6), layer(13), layer(29)]
  const data = new Uint8Array(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE,
        v = y / SIZE,
        fine = small(u, v)
      data.set([255 * (0.55 * large(u, v) + 0.3 * middle(u, v) + 0.15 * fine), 255 * fine, 0, 255], (y * SIZE + x) * 4)
    }
  const t = new T.DataTexture(data, SIZE, SIZE)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.magFilter = T.LinearFilter
  t.minFilter = T.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}

const colour = (hex: number) => new T.Color(hex)
const dayLight = colour(0xe9eaea),
  dayShade = colour(0x8a99b3),
  duskLight = colour(0xebb59e),
  duskShade = colour(0x6f6a8e),
  nightLight = colour(0x242838),
  nightShade = colour(0x141727),
  twilight = colour(0xff8a4c)
const shown = new T.Color(),
  other = new T.Color()

export function setAtmosphere(s: SkyState, exposure: number) {
  const u = atmosphere
  u.uSunDir.value.copy(s.sun)
  u.uMoonDir.value.copy(s.moon)
  agxInverse(s.zenith, exposure, u.uZenith.value)
  // Away from the sun the horizon is the haze, turning cool at dawn and dusk; towards it, warm.
  agxInverse(shown.copy(s.fog).lerp(s.zenith, 0.3), exposure, u.uHorizon.value)
  agxInverse(shown.copy(s.fog).lerp(s.zenith, 0.22 * (1 - s.glow)).lerp(s.horizon, 0.2 + 0.7 * s.glow), exposure, u.uHorizonSun.value)
  agxInverse(s.ground, exposure, u.uGroundColor.value)
  agxInverse(s.sunColour, exposure, u.uSunColor.value)
  const day = T.MathUtils.smoothstep(s.elevation, -6, 10)
  u.uDaylight.value = day
  // Below -4 degrees the sun's colour is the moon's; the afterglow stays warm.
  agxInverse(s.elevation < -4 ? twilight : s.sunColour, exposure, u.uSkyGlow.value).multiplyScalar(
    0.45 * s.glow + 0.08 * day,
  )
  const dusk = s.glow * T.MathUtils.smoothstep(s.elevation, -8, 0)
  agxInverse(shown.copy(nightLight).lerp(dayLight, day).lerp(duskLight, dusk), exposure, u.uCloudLight.value)
  agxInverse(other.copy(nightShade).lerp(dayShade, day).lerp(duskShade, dusk), exposure, u.uCloudShade.value)
  const sun = u.uSunDir.value,
    colours = [u.uZenith, u.uHorizon, u.uHorizonSun, u.uSkyGlow]
  u.uCityLights.value = T.MathUtils.smoothstep(-s.elevation, -2, 6)
  fogSky[20] = u.uCityLights.value
  fogSky.set([sun.x, sun.y, sun.z])
  colours.forEach(({ value }, i) => fogSky.set([value.r, value.g, value.b], 3 + i * 3))
}

/**
 * Declares the uniforms above and `vec3 envSky(vec3 dir)`, the sky seen along a world direction,
 * clouds and the far skyline included. envSkyCloud() leaves the skyline out and gives the
 * cloud's cover as well.
 */
export const ATMOSPHERE_GLSL = /* glsl */ `
uniform vec3 uSunDir, uMoonDir, uSunColor, uZenith, uHorizon, uGroundColor, uOrigin;
uniform vec3 uHorizonSun, uSkyGlow, uCloudLight, uCloudShade;
uniform float uDaylight, uTime, uCloudCover, uCityLights;
uniform sampler2D uEnvNoise, uCloudMap;
${SKY_BASE_GLSL}
// Cloud thickness at a place on the layer, 0 at the outline. The level of detail is given
// rather than left to derivatives, so that reflections may call this from anywhere.
float envCloudAt(vec2 p, float from, float blur) {
  float broad = textureLod(uEnvNoise, p * 0.19, log2(max(blur * 0.19, 1.0))).r;
  vec2 turned = mat2(0.8, -0.6, 0.6, 0.8) * p;
  float heaps = textureLod(uCloudMap, turned * 0.36, log2(max(blur * 0.36, 1.0))).r;
  float crumbs = textureLod(uCloudMap, p * 0.93 + 0.41, log2(max(blur * 0.93, 1.0))).g;
  return broad * 0.55 + heaps * 0.64 + crumbs * 0.07 - from - 0.45;
}
vec4 envSkyCloud(vec3 dir) {
  dir = normalize(dir);
  vec3 c = skyClear(dir, uSunDir, uZenith, uHorizon, uHorizonSun, uSkyGlow);
  float cover = 0.0;
  if (dir.y > 0.0 && uCloudCover > 0.0) {
    float low = dir.y + 0.16;
    // A flat layer overhead, bent down towards the horizon.
    vec2 drift = uTime * vec2(0.0035, 0.0014);
    vec2 p = dir.xz / low + drift;
    float blur = 0.3 / (low * low);
    // Fields of cloud and gaps between them, over kilometres.
    float field = textureLod(uEnvNoise, p * 0.037 + 0.21, log2(max(blur * 0.037, 1.0))).g;
    float from = mix(0.82, 0.22, uCloudCover) - (field - 0.5) * 0.3;
    float thick = envCloudAt(p, from, blur);
    float cloud = smoothstep(0.0, 0.075, thick);
    // High thin haze, drawn out along the wind.
    float veil = textureLod(uEnvNoise, p * vec2(0.06, 0.13) + 0.63, log2(max(blur * 0.13, 1.0))).r;
    float fade = smoothstep(0.012, 0.13, dir.y);
    veil = smoothstep(0.5, 1.0, veil) * 0.16 * uCloudCover * fade;
    c = mix(c, uCloudLight, veil);
    if (cloud > 0.0) {
      // What lies higher in the view: nothing over a cloud's top, more cloud over its base.
      vec2 away = p - drift;
      float above = envCloudAt(p - away / max(length(away), 0.25) * (0.035 + 0.035 * low), from, blur);
      float heap = textureLod(uCloudMap, mat2(0.8, -0.6, 0.6, 0.8) * p * 0.83 + 0.17, log2(max(blur * 0.83, 1.0))).r;
      float lit = clamp(0.6 + (thick - above) * 3.2 + (heap - 0.55) * 1.3 - thick * 1.3, 0.0, 1.0);
      // Squared, or the bright end swamps everything short of the darkest.
      vec3 colour = mix(uCloudShade, uCloudLight, lit * lit);
      float facing = max(dot(dir, uSunDir), 0.0);
      // Silver linings.
      colour += uSkyGlow * pow(facing, 12.0) * (1.0 - cloud) * 1.6;
      // Distant cloud takes the colour of the air in front of it.
      colour = mix(c, colour, 0.35 + 0.65 * smoothstep(0.03, 0.35, dir.y));
      float a = cloud * fade * (0.7 + 0.26 * uDaylight);
      c = mix(c, colour, a);
      cover = a;
    }
    cover = max(cover, veil);
  }
  return vec4(mix(c, uGroundColor, smoothstep(0.0, -0.12, dir.y)), cover);
}
vec3 envSky(vec3 dir) {
  dir = normalize(dir);
  return skyCity(envSkyCloud(dir).rgb, dir, 0.003, uCityLights);
}
`
