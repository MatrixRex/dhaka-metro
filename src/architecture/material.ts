// Architecture master shader for Dhaka Metro buildings, stations, and concrete structures.
// One reusable layered material system: four neutral 1K PBR surface types packed into two
// DataArrayTextures (base color sRGB + OpenGL tangent-space normal, optional height in .a),
// plus generated masks, micro-normal breakup, and mask-driven roughness in the shader.
//
// Surface layers under public/materials/architecture/ (swap with real 1K/2K WebPs, same names):
//   plaster-color.webp,  plaster-normal.webp   (layer 0)
//   concrete-color.webp, concrete-normal.webp  (layer 1)
//   brick-color.webp,    brick-normal.webp     (layer 2)
//   metal-color.webp,    metal-normal.webp     (layer 3)
//
// Architectural variation (readable from 15-46 m camera height, 30-150 m viewing distance;
// no small-scale Perlin speckle):
//   - wide, dark vertical rain streaks starting under parapets, sills and ledges with varied length
//   - clear dirty/damp splashback band rising from street/plinth height (irregular top edge)
//   - strong per-building tint, sun-fade, value drift, and weathering age distribution
//   - roofs: large water stains, dried ponding rings, parapet-edge dirt
//   - roughness computed in the shader from surface base roughness mixed with damp/grime/dust/tar
//
// Texture fetches per fragment (only 3 extra samplers bound: uArchColor, uArchNormal, uArchNoise):
//   - Far (> normalFadeEnd, default 110 m): 1 color + 2 mask = 3 fetches
//   - Close (< normalFadeEnd):              1 color + 1 normal + 2 mask = 4 fetches
import * as T from 'three'
import { atmosphere } from '../env/atmosphere'
import { envNoise } from '../env/noise'
import { patch } from '../nightlight'
import { registerLiveObject } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import { attachHotCompile, reloadShaderScope } from '../editor/shader-hot'
import { withBevel } from '../bevel/shader'
import type { ArchitectureParams } from '../editor/schemas'
import archDefaults from './params.json' with { type: 'json' }

export const ARCH_LAYERS = ['plaster', 'concrete', 'brick', 'metal'] as const
export type ArchSurfaceName = (typeof ARCH_LAYERS)[number]

export const ARCH_LAYER = {
  plaster: 0,
  concrete: 1,
  brick: 2,
  metal: 3,
} as const

export interface ArchitectureTextureBundle {
  colours: T.DataArrayTexture
  reliefs: T.DataArrayTexture
  uniformColorRefs: Set<T.IUniform<T.DataArrayTexture>>
  uniformNormalRefs: Set<T.IUniform<T.DataArrayTexture>>
  ready: Promise<string[]>
  dispose: () => void
}

const bundleCache = new Map<string, ArchitectureTextureBundle>()

function seededRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FALLBACK_RGB: ReadonlyArray<[number, number, number]> = [
  [224, 224, 222], // plaster
  [196, 196, 192], // concrete
  [202, 198, 194], // brick (neutral greyscale)
  [226, 226, 228], // metal
]

/** Fast neutral procedural fill shown until the 1K WebP maps finish decoding (or in Node). */
function fillFallback(layer: number, size: number, colour: Uint8Array, relief: Uint8Array) {
  const [br, bg, bb] = FALLBACK_RGB[layer]
  const rand = seededRandom(811 + layer * 131)
  const at0 = layer * size * size * 4
  for (let i = 0; i < size * size; i++) {
    const n = (rand() - 0.5) * 10
    const at = at0 + i * 4
    colour[at] = Math.max(0, Math.min(255, br + n))
    colour[at + 1] = Math.max(0, Math.min(255, bg + n))
    colour[at + 2] = Math.max(0, Math.min(255, bb + n))
    colour[at + 3] = 255
    relief[at] = 128
    relief[at + 1] = 128
    relief[at + 2] = 255
    relief[at + 3] = 128
  }
}

function makeArrayTexture(data: Uint8Array, size: number, count: number, space: T.ColorSpace) {
  const tex = new T.DataArrayTexture(data, size, size, count)
  tex.colorSpace = space
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 8
  tex.userData.shared = true
  tex.needsUpdate = true
  return tex
}

/** Loads (and caches) the shared 1K/2K architecture texture arrays. */
export function getArchitectureTextures(
  urlPrefix: (file: string) => string = (file) => '/materials/architecture/' + file,
  size = 0,
): ArchitectureTextureBundle {
  const cacheKey = `${urlPrefix('')}@${size}`
  const cached = bundleCache.get(cacheKey)
  if (cached) return cached

  const count = ARCH_LAYERS.length
  const fbSize = 32
  const fbColour = new Uint8Array(fbSize * fbSize * 4 * count)
  const fbRelief = new Uint8Array(fbSize * fbSize * 4 * count)
  for (let layer = 0; layer < count; layer++) {
    fillFallback(layer, fbSize, fbColour, fbRelief)
  }

  const bundle: ArchitectureTextureBundle = {
    colours: makeArrayTexture(fbColour, fbSize, count, T.SRGBColorSpace),
    reliefs: makeArrayTexture(fbRelief, fbSize, count, T.NoColorSpace),
    uniformColorRefs: new Set(),
    uniformNormalRefs: new Set(),
    ready: Promise.resolve([]),
    dispose() {
      bundleCache.delete(cacheKey)
      bundle.colours.dispose()
      bundle.reliefs.dispose()
    },
  }

  bundle.ready = (async () => {
    const found: string[] = []
    if (typeof document === 'undefined') return found
    const loader = new T.ImageLoader()
    const loadImg = (file: string) => loader.loadAsync(urlPrefix(file)).catch(() => null)

    const loaded = await Promise.all(
      ARCH_LAYERS.map(async (name) => {
        const [c, n, h] = await Promise.all([
          loadImg(`${name}-color.webp`),
          loadImg(`${name}-normal.webp`),
          loadImg(`${name}-height.webp`),
        ])
        return { name, c, n, h }
      }),
    )

    let targetSize = size
    let anyLoaded = false
    for (const item of loaded) {
      for (const img of [item.c, item.n, item.h]) {
        if (img) {
          anyLoaded = true
          if (!size && img.width > targetSize) targetSize = Math.min(2048, img.width)
        }
      }
    }
    if (!anyLoaded) return found
    if (!targetSize) targetSize = 1024

    const colourData = new Uint8Array(targetSize * targetSize * 4 * count)
    const reliefData = new Uint8Array(targetSize * targetSize * 4 * count)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = targetSize
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const readPixels = (img: HTMLImageElement) => {
      ctx.drawImage(img, 0, 0, targetSize, targetSize)
      return ctx.getImageData(0, 0, targetSize, targetSize).data
    }

    loaded.forEach(({ name, c, n, h }, layer) => {
      const at = layer * targetSize * targetSize * 4
      const [br, bg, bb] = FALLBACK_RGB[layer]
      for (let i = 0; i < targetSize * targetSize * 4; i += 4) {
        colourData[at + i] = br
        colourData[at + i + 1] = bg
        colourData[at + i + 2] = bb
        colourData[at + i + 3] = 255
        reliefData[at + i] = 128
        reliefData[at + i + 1] = 128
        reliefData[at + i + 2] = 255
        reliefData[at + i + 3] = 128
      }
      if (c) {
        const px = readPixels(c)
        colourData.set(px, at)
        found.push(`${name}-color`)
        if (!h) {
          for (let i = 0; i < px.length; i += 4) {
            const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
            reliefData[at + i + 3] = Math.max(0, Math.min(255, Math.round(lum)))
          }
        }
      }
      if (n) {
        const px = readPixels(n)
        for (let i = 0; i < px.length; i += 4) {
          reliefData[at + i] = px[i]
          reliefData[at + i + 1] = px[i + 1]
          reliefData[at + i + 2] = px[i + 2]
        }
        found.push(`${name}-normal`)
      }
      if (h) {
        const px = readPixels(h)
        for (let i = 0; i < px.length; i += 4) reliefData[at + i + 3] = px[i]
        found.push(`${name}-height`)
      }
    })

    const nextColours = makeArrayTexture(colourData, targetSize, count, T.SRGBColorSpace)
    const nextReliefs = makeArrayTexture(reliefData, targetSize, count, T.NoColorSpace)
    const prevColours = bundle.colours
    const prevReliefs = bundle.reliefs
    bundle.colours = nextColours
    bundle.reliefs = nextReliefs
    for (const u of bundle.uniformColorRefs) u.value = nextColours
    for (const u of bundle.uniformNormalRefs) u.value = nextReliefs
    prevColours.dispose()
    prevReliefs.dispose()
    bundle.uniformColorRefs.clear()
    bundle.uniformNormalRefs.clear()
    return found
  })()

  bundleCache.set(cacheKey, bundle)
  return bundle
}

export interface ArchitectureUniforms {
  uArchColor: T.IUniform<T.DataArrayTexture>
  uArchNormal: T.IUniform<T.DataArrayTexture>
  uArchNoise: T.IUniform<T.DataTexture>
  uOrigin: T.IUniform<T.Vector3>
  uArchTile: T.IUniform<T.Vector4>
  uArchRough: T.IUniform<T.Vector4>
  uArchWeather: T.IUniform<number>
  uArchRainStr: T.IUniform<number>
  uArchRainScale: T.IUniform<number>
  uArchGrimeH: T.IUniform<number>
  uArchGrimeStr: T.IUniform<number>
  uArchPanelStr: T.IUniform<number>
  uArchPanelScale: T.IUniform<number>
  uArchTintVar: T.IUniform<number>
  uArchWeatherMin: T.IUniform<number>
  uArchWeatherMax: T.IUniform<number>
  uArchRainMin: T.IUniform<number>
  uArchRainMax: T.IUniform<number>
  uArchNormalStr: T.IUniform<number>
  uArchMicroStr: T.IUniform<number>
  uArchFadeStart: T.IUniform<number>
  uArchFadeEnd: T.IUniform<number>
  /** 0 = normal, 1 = rain, 2 = grime, 3 = panel/tint, 4 = roof stains, 5 = building seed */
  uArchDebug: T.IUniform<number>
}

function readArchDebugFromUrl(): number {
  if (typeof location === 'undefined') return 0
  const v = new URLSearchParams(location.search).get('archdebug')?.toLowerCase()
  if (v === 'rain' || v === '1') return 1
  if (v === 'grime' || v === '2') return 2
  if (v === 'panel' || v === '3') return 3
  if (v === 'roof' || v === '4') return 4
  if (v === 'seed' || v === '5') return 5
  return 0
}

export function createArchitectureUniforms(
  bundle: ArchitectureTextureBundle,
  p: ArchitectureParams = archDefaults,
): ArchitectureUniforms {
  const u: ArchitectureUniforms = {
    uArchColor: { value: bundle.colours },
    uArchNormal: { value: bundle.reliefs },
    uArchNoise: { value: envNoise() },
    uOrigin: atmosphere.uOrigin,
    uArchTile: { value: new T.Vector4(p.tilePlaster, p.tileConcrete, p.tileBrick, p.tileMetal) },
    uArchRough: { value: new T.Vector4(p.roughPlaster, p.roughConcrete, p.roughBrick, p.roughMetal) },
    uArchWeather: { value: p.weather },
    uArchRainStr: { value: p.rainStrength },
    uArchRainScale: { value: p.rainScale },
    uArchGrimeH: { value: p.grimeHeight },
    uArchGrimeStr: { value: p.grimeStrength },
    uArchPanelStr: { value: p.panelStrength },
    uArchPanelScale: { value: p.panelScale },
    uArchTintVar: { value: p.tintVar },
    uArchWeatherMin: { value: p.weatherMin },
    uArchWeatherMax: { value: p.weatherMax },
    uArchRainMin: { value: p.rainMin },
    uArchRainMax: { value: p.rainMax },
    uArchNormalStr: { value: p.normalStrength },
    uArchMicroStr: { value: p.microStrength },
    uArchFadeStart: { value: p.normalFadeStart },
    uArchFadeEnd: { value: p.normalFadeEnd },
    uArchDebug: { value: readArchDebugFromUrl() },
  }
  bundle.uniformColorRefs.add(u.uArchColor)
  bundle.uniformNormalRefs.add(u.uArchNormal)
  return u
}

export function applyArchitectureParams(u: ArchitectureUniforms, p: ArchitectureParams) {
  u.uArchTile.value.set(p.tilePlaster, p.tileConcrete, p.tileBrick, p.tileMetal)
  u.uArchRough.value.set(p.roughPlaster, p.roughConcrete, p.roughBrick, p.roughMetal)
  u.uArchWeather.value = p.weather
  u.uArchRainStr.value = p.rainStrength
  u.uArchRainScale.value = p.rainScale
  u.uArchGrimeH.value = p.grimeHeight
  u.uArchGrimeStr.value = p.grimeStrength
  u.uArchPanelStr.value = p.panelStrength
  u.uArchPanelScale.value = p.panelScale
  u.uArchTintVar.value = p.tintVar
  u.uArchWeatherMin.value = p.weatherMin
  u.uArchWeatherMax.value = p.weatherMax
  u.uArchRainMin.value = p.rainMin
  u.uArchRainMax.value = p.rainMax
  u.uArchNormalStr.value = p.normalStrength
  u.uArchMicroStr.value = p.microStrength
  u.uArchFadeStart.value = p.normalFadeStart
  u.uArchFadeEnd.value = p.normalFadeEnd
}

/**
 * Shared GLSL helpers imported by buildings, stations, and the standalone architecture material.
 * Uses integer hashing (no sine precision breakdown far from origin) and floating-origin-safe
 * fractional UV offsets so world-space rain streaks, grime, panel patches and roof stains never swim.
 */
export const ARCH_GLSL_PARS = /* glsl */ `
uniform highp sampler2DArray uArchColor;
uniform highp sampler2DArray uArchNormal;
uniform sampler2D uArchNoise;
uniform vec3 uOrigin;
uniform vec4 uArchTile;
uniform vec4 uArchRough;
uniform float uArchWeather;
uniform float uArchRainStr;
uniform float uArchRainScale;
uniform float uArchGrimeH;
uniform float uArchGrimeStr;
uniform float uArchPanelStr;
uniform float uArchPanelScale;
uniform float uArchTintVar;
uniform float uArchWeatherMin;
uniform float uArchWeatherMax;
uniform float uArchRainMin;
uniform float uArchRainMax;
uniform float uArchNormalStr;
uniform float uArchMicroStr;
uniform float uArchFadeStart;
uniform float uArchFadeEnd;
uniform float uArchDebug;

float archHash1(int n) {
  uint x = uint(n) * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  x = (x >> 22u) ^ x;
  return float(x >> 8u) * (1.0 / 16777216.0);
}

vec4 archHash4(float seed) {
  int s = int(floor(seed * 997.0 + 0.5));
  return vec4(
    archHash1(s * 31 + 17),
    archHash1(s * 59 + 43),
    archHash1(s * 97 + 71),
    archHash1(s * 131 + 109)
  );
}

vec2 archHash2(float seed) {
  return archHash4(seed).xy;
}

vec4 archCellHash(ivec2 cell, int seed) {
  int h = cell.x * 374761393 + cell.y * 668265263 + seed * 1442695041;
  return vec4(
    archHash1(h),
    archHash1(h ^ 0x27d4eb2d),
    archHash1(h + 1597334677),
    archHash1(h ^ 0x165667b1)
  );
}

float archLayerTile(float layer) {
  if (layer < 0.5) return uArchTile.x;
  if (layer < 1.5) return uArchTile.y;
  if (layer < 2.5) return uArchTile.z;
  return uArchTile.w;
}

float archLayerRough(float layer) {
  if (layer < 0.5) return uArchRough.x;
  if (layer < 1.5) return uArchRough.y;
  if (layer < 2.5) return uArchRough.z;
  return uArchRough.w;
}

// Precision-safe tiling sample in world metres across floating-origin shifts.
vec4 archNoiseAt(vec2 local, vec2 orig, vec2 scale, vec2 seedOff) {
  vec2 inv = 1.0 / max(scale, vec2(0.1));
  vec2 uv = fract(local * inv) + fract(orig * inv) + seedOff;
  return textureGrad(uArchNoise, uv, dFdx(local) * inv, dFdy(local) * inv);
}

struct ArchWeather {
  float rain;
  float grime;
  float panel;
  float damp;
  float dust;
  float roofStain;
  float roofRing;
  float buildW;
  float valueMul;
  float desat;
  vec3 tint;
  float seedVis;
};

// Computes architectural weathering masks from only 2 envNoise fetches per pixel:
//   - Vertical walls: 1 anisotropic streak tap + 1 broad bay/panel & grime breakup tap
//   - Flat roofs:     1 broad water-stain/ponding tap + 1 medium edge/stain warp tap
ArchWeather archEvalWeather(
  vec3 localPos,
  vec3 orig,
  float wallY,
  vec3 N,
  float ao,
  float under,
  float seed,
  float weatherScale,
  float roofH
) {
  ArchWeather w;
  vec4 h = archHash4(seed);
  w.seedVis = h.x;

  // Each building draws its own weathering and, separately, its own rain streak strength.
  float age = mix(uArchWeatherMin, uArchWeatherMax, h.y);
  w.buildW = clamp(uArchWeather * weatherScale * age, 0.0, 1.65);
  float rainAmount = mix(uArchRainMin, uArchRainMax, archHash1(int(floor(seed * 997.0 + 0.5)) * 211 + 101));
  float rainW = clamp(uArchWeather * weatherScale * rainAmount, 0.0, 1.65);

  // Stronger per-building warm/cool tint, lightness, and sun-fade variation.
  vec3 warm = vec3(1.0 + uArchTintVar, 1.0 + uArchTintVar * 0.22, 1.0 - uArchTintVar * 0.85);
  vec3 cool = vec3(1.0 - uArchTintVar * 0.78, 1.0 + uArchTintVar * 0.08, 1.0 + uArchTintVar * 0.92);
  w.tint = mix(cool, warm, h.x);
  w.valueMul = mix(0.82, 1.15, h.z);
  w.desat = mix(0.0, 0.28, h.w * clamp(w.buildW * 0.75, 0.0, 1.0));

  float vertical = smoothstep(0.25, 0.82, 1.0 - abs(N.y));
  float upFace = smoothstep(0.60, 0.90, N.y);
  float downFace = smoothstep(-0.45, -0.88, N.y);
  float occl = clamp(1.0 - ao, 0.0, 1.0);

  vec2 tanXZ = vec2(N.z, -N.x);
  float tLen = max(length(tanXZ), 1e-4);
  tanXZ /= tLen;
  // One projection or the other, never a blend: part-way between the two, the coordinates are
  // neither, and on a slope whose normal turns across the face they sweep tens of metres (warped,
  // diagonal stains).
  float lying = step(0.7, abs(N.y));
  vec2 localP = mix(vec2(dot(localPos.xz, tanXZ), localPos.y), localPos.xz, lying);
  vec2 origP = mix(vec2(dot(orig.xz, tanXZ), orig.y), orig.xz, lying);
  vec2 seedOff = h.xy * vec2(0.73, 0.41);

  float ps = max(uArchPanelScale, 6.0);
  // Tap 1 (always): broad bay/panel variation, grime horizon, or roof puddle base.
  vec4 nPanel = archNoiseAt(localP + vec2(3.7, 1.9), origP, vec2(ps, ps * 0.85), seedOff * 1.3);

  w.rain = 0.0;
  w.grime = 0.0;
  w.panel = 0.0;
  w.roofStain = 0.0;
  w.roofRing = 0.0;
  w.dust = 0.0;

  if (upFace < 0.5) {
    // --- Vertical / angled wall path (Tap 2 = tall narrow rain streaks) ---
    float rs = max(uArchRainScale, 0.35);
    vec4 nRain = archNoiseAt(localP, origP, vec2(12.5 * rs, 38.0 * rs), seedOff);

    // Distance below the building parapet / roofline (when roofH > 0, e.g. far LOD boxes).
    // Nothing here may step at an assumed floor or bay: a step with no ledge behind it is a seam.
    float dropRoof = roofH > 0.5 ? clamp((roofH - wallY) / 4.2, 0.0, 1.0) : 1.0;

    // Combine broad leaking clusters (R) with crisp vertical run columns (B) — zero speckle.
    float cluster = smoothstep(0.32, 0.72, nRain.r);
    float column = smoothstep(0.36, 0.68, nRain.b);
    float streakMask = cluster * 0.58 + column * 0.65;

    float runLen = mix(0.24, 1.05, nRain.g);
    float fromRoof = roofH > 0.5 ? (1.0 - smoothstep(runLen * 0.20, runLen * 1.15, dropRoof)) : 0.0;
    float fromUnder = clamp(under, 0.0, 1.0);
    // Real sills, parapets and crevices add to an even, unbroken base of long runs.
    float base = 0.36 + 0.26 * nRain.g;
    float trigger = max(max(fromUnder * 0.8, fromRoof * 1.25), max(base, occl * 1.1));
    trigger = clamp(trigger + 0.14 * cluster, 0.0, 1.3);

    w.rain = clamp(streakMask * trigger * vertical * uArchRainStr * rainW, 0.0, 0.94);

    // Clear dirty / damp band rising from street level (wallY = 0) with organic wave top edge.
    float gH = max(uArchGrimeH, 0.8) * (0.58 + 0.88 * nPanel.r);
    float rise = pow(1.0 - smoothstep(0.0, gH, max(wallY, 0.0)), 1.2);
    w.grime = clamp(rise * (0.72 + 0.42 * nPanel.g) * uArchGrimeStr * mix(0.55, 1.15, clamp(w.buildW, 0.0, 1.2)), 0.0, 0.92);
    // Undersides / soffits gather exhaust soot.
    w.grime = clamp(w.grime + downFace * (0.28 + 0.35 * nPanel.g) * uArchGrimeStr * w.buildW, 0.0, 0.95);

    // Broad damp/fade drift, smooth across the whole facade.
    w.panel = (nPanel.r * 0.66 + nPanel.g * 0.34 - 0.5) * uArchPanelStr * (0.65 + 0.55 * clamp(w.buildW, 0.0, 1.2));
  } else {
    // --- Flat roof path (Tap 2 = medium broad warp for water stains, ponding rings & edge dirt) ---
    vec4 nRoof = archNoiseAt(localP + (nPanel.rg - 0.5) * 3.8, origP, vec2(21.0, 21.0), seedOff * 1.9);
    float stainField = nPanel.r * 0.58 + nRoof.r * 0.42;
    // Large organic monsoon water stains (wide pools, not fine noise).
    w.roofStain = smoothstep(0.44, 0.76, stainField) * clamp(0.45 + 0.65 * w.buildW, 0.0, 1.2);
    // Dried mineral / algae ponding ring around puddle edges.
    float ringBand = 1.0 - smoothstep(0.015, 0.075, abs(stainField - 0.54));
    w.roofRing = ringBand * smoothstep(0.32, 0.62, nRoof.g) * clamp(0.4 + 0.75 * w.buildW, 0.0, 1.2);

    // Dirt & algae ring accumulating along parapet walls and rooftop rooms (uses baked AO).
    // Tightened threshold avoids coating wide corner-to-corner roof triangles uniformly.
    float edgeDirt = pow(smoothstep(0.22, 0.52, occl), 1.4) * (0.65 + 0.45 * nRoof.g);
    w.grime = clamp(edgeDirt * clamp(0.55 + 0.50 * w.buildW, 0.0, 1.0), 0.0, 0.72);

    w.dust = clamp((0.30 + 0.35 * (1.0 - w.roofStain)) * clamp(w.buildW, 0.3, 1.1), 0.0, 0.65);
    w.panel = (nRoof.g - 0.5) * uArchPanelStr * 0.85;
  }

  // Damp mask drives subtle darkening + glossier roughness on streaks, damp panels and roof pools.
  w.damp = clamp(w.rain * 0.85 + w.roofStain * 0.65 + max(0.0, -w.panel * 1.9) * vertical + occl * 0.25 * uArchWeather, 0.0, 1.0);
  return w;
}

vec3 archDebugColor(ArchWeather w) {
  if (uArchDebug < 1.5) return vec3(w.rain, w.rain * 0.65, 0.0);
  if (uArchDebug < 2.5) return vec3(w.grime, w.grime * 0.35, 0.0);
  if (uArchDebug < 3.5) return vec3(0.5 + w.panel * 1.5, w.buildW * 0.6, w.seedVis);
  if (uArchDebug < 4.5) return vec3(0.0, w.roofStain, w.roofRing);
  return vec3(w.seedVis, fract(w.seedVis * 7.3), fract(w.seedVis * 17.9));
}

vec3 archApplyWeather(vec3 base, ArchWeather w, float ao) {
  if (uArchDebug > 0.5) return archDebugColor(w);

  float occl = 1.0 - clamp(ao, 0.0, 1.0);
  vec3 col = base * w.tint * w.valueMul;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(luma), w.desat);

  // Baked AO darkens reveals/corners slightly warm.
  col *= mix(1.0, clamp(ao, 0.0, 1.0), 0.82) * mix(vec3(1.0), vec3(1.04, 1.0, 0.92), occl * 0.5);
  // Broad bay/panel fade & damp shift.
  col *= 1.0 + w.panel * vec3(0.94, 0.98, 1.05);

  // Vertical rain streaks (readable charcoal-olive Dhaka monsoon soot, even on light plaster).
  col *= 1.0 - w.rain * vec3(0.56, 0.53, 0.58);
  // Slight organic brownish stain inside the strongest streak cores.
  col = mix(col, vec3(0.085, 0.078, 0.068), w.rain * w.rain * 0.28);

  // Clear street-level splashback grime & damp / parapet-edge dirt on roofs.
  col = mix(col, col * vec3(0.32, 0.29, 0.24) + vec3(0.018, 0.015, 0.011), w.grime * 0.82);

  // Roof water stains and ponding rings.
  col *= 1.0 - w.roofStain * vec3(0.2, 0.19, 0.17);
  col *= 1.0 - w.roofRing * vec3(0.16, 0.15, 0.12);
  // Gentle dusty sun-bleach on clean dry upward faces only (keeps stains/rings rich!).
  float dryUp = w.dust * (1.0 - w.roofStain * 0.7);
  col = mix(col, col * 0.76 + vec3(0.14, 0.125, 0.095), dryUp * 0.28);
  return col;
}

float archComputeRough(float baseRough, ArchWeather w, float fade) {
  float r = baseRough;
  // Damp streaks, wet roof stains smoother; grime and dust rougher.
  r -= w.damp * 0.22;
  r += w.grime * 0.14;
  r += w.dust * 0.12;
  r += (1.0 - fade) * 0.035;
  return clamp(r, 0.12, 0.99);
}

vec3 archPerturb(vec3 N, vec3 pos, vec2 uv, vec3 nTex, float strength) {
  vec3 dp1 = dFdx(pos);
  vec3 dp2 = dFdy(pos);
  vec2 du1 = dFdx(uv);
  vec2 du2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * du1.x + dp1perp * du2.x;
  vec3 B = dp2perp * du1.y + dp1perp * du2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-12);
  return normalize(T * (invmax * nTex.x * strength) + B * (invmax * nTex.y * strength) + N * max(nTex.z, 0.05));
}
`

export type ArchitectureMaterialOptions = {
  /** Fixed surface layer when geometry has no `aArchLayer` attribute. */
  surface?: ArchSurfaceName
  /** Base Y offset in render space for rising-grime calculation (e.g. GROUND = -14). */
  baseY?: number
  /** Vertex-color multiplier enabled. */
  vertexColors?: boolean
  /** Weathering scale multiplier. */
  weatherScale?: number
  /** Base URL resolver for `<surface>-{color,normal}.webp`. */
  url?: (file: string) => string
  /** Optional texture resize (0 = native 1K/2K image size). */
  size?: number
  /** Fake bevel on hard edges (src/bevel). The geometry must be run through bakeBevel(). */
  bevel?: boolean
}

export function compileArchitecture(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      /* glsl */ `#include <common>
attribute float aArchLayer;
attribute float aAO;
attribute float aSeed;
attribute float aUnder;
uniform float uArchUseAttr;
uniform float uArchFixedLayer;
varying vec3 vArchPos;
varying vec3 vArchNormal;
varying vec2 vArchUv;
varying float vArchLayer;
varying float vArchAO;
flat varying float vArchSeed;
varying float vArchUnder;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      /* glsl */ `#include <worldpos_vertex>
vArchPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vArchNormal = normalize(mat3(modelMatrix) * objectNormal);
vArchUv = uv;
vArchLayer = uArchUseAttr > 0.5 ? aArchLayer : uArchFixedLayer;
vArchAO = uArchUseAttr > 0.5 ? aAO : 1.0;
vArchSeed = uArchUseAttr > 0.5 ? aSeed : 0.0;
vArchUnder = uArchUseAttr > 0.5 ? aUnder : 0.0;`,
    )

  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      /* glsl */ `#include <common>
uniform float uArchBaseY;
uniform float uArchWeatherScale;
uniform float uArchMetalFlag;
varying vec3 vArchPos;
varying vec3 vArchNormal;
varying vec2 vArchUv;
varying float vArchLayer;
varying float vArchAO;
flat varying float vArchSeed;
varying float vArchUnder;
` + ARCH_GLSL_PARS,
    )
    .replace(
      '#include <map_fragment>',
      /* glsl */ `
float archLayer = floor(clamp(vArchLayer, 0.0, 3.0) + 0.5);
float archTile = archLayerTile(archLayer);
vec2 archOff = archHash2(vArchSeed + 0.13) * vec2(0.37, 0.29);
vec2 archUv = vArchUv / max(archTile, 0.2) + archOff;
vec3 archTexCol = texture(uArchColor, vec3(archUv, archLayer)).rgb;
vec3 archN = normalize(vArchNormal);
float archWallY = vArchPos.y - uArchBaseY;
ArchWeather archW = archEvalWeather(vArchPos, uOrigin, archWallY, archN, vArchAO, vArchUnder, vArchSeed, uArchWeatherScale, 0.0);
float archDist = length(vViewPosition);
float archFade = 1.0 - smoothstep(uArchFadeStart, max(uArchFadeEnd, uArchFadeStart + 1.0), archDist);
vec3 archBase = diffuseColor.rgb * archTexCol;
#ifdef ARCH_OVERLAY
archBase = archOverlay(archBase, archTexCol, archUv, archLayer);
#endif
diffuseColor.rgb = archApplyWeather(archBase, archW, vArchAO);
float archRough = archComputeRough(archLayerRough(archLayer), archW, archFade);`,
    )
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = archRough;')
    .replace(
      '#include <metalnessmap_fragment>',
      'float metalnessFactor = (archLayer > 2.5 ? 0.35 : 0.0) * uArchMetalFlag;',
    )
    .replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `
if (archFade > 0.005) {
  vec4 archNSamp = texture(uArchNormal, vec3(archUv, archLayer));
  vec3 archNTex = archNSamp.xyz * 2.0 - 1.0;
  float microFade = archFade * (1.0 - smoothstep(0.0, uArchFadeStart, archDist)) * uArchMicroStr;
  if (microFade > 0.005) {
    archNTex.xy += vec2(dFdx(archNSamp.a), dFdy(archNSamp.a)) * microFade * 14.0;
  }
  float nStr = uArchNormalStr * archFade * (archLayer > 1.5 && archLayer < 2.5 ? 1.25 : 1.0);
  vec3 archWN = archPerturb(archN, vArchPos, archUv, archNTex, nStr);
  normal = normalize((viewMatrix * vec4(archWN, 0.0)).xyz);
}`,
    )
}

/**
 * Standalone layered architecture MeshStandardMaterial for test facades, concrete props,
 * and Studio Workbench previews. Live-synced with `src/architecture/params.json`.
 */
export function createArchitectureMaterial(options: ArchitectureMaterialOptions = {}) {
  const {
    surface,
    baseY = 0,
    vertexColors = false,
    weatherScale = 1,
    url = (file: string) => '/materials/architecture/' + file,
    size = 0,
    bevel = false,
  } = options

  const bundle = getArchitectureTextures(url, size)
  const archUniforms = createArchitectureUniforms(bundle)
  const extraUniforms = {
    uArchUseAttr: { value: surface ? 0 : 1 },
    uArchFixedLayer: { value: surface ? ARCH_LAYER[surface] : 0 },
    uArchBaseY: { value: baseY },
    uArchWeatherScale: { value: weatherScale },
    uArchMetalFlag: { value: 1 },
  }

  const material = new T.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    vertexColors,
  })
  material.name = surface ? `architecture-${surface}` : 'architecture'
  material.userData.uniforms = { ...archUniforms, ...extraUniforms }
  material.userData.ready = bundle.ready

  // The bevel is its own scope so a hot reload of either shader keeps both.
  if (bevel) attachHotCompile('architecture-bevel', material, 'architecture-bevel', withBevel(compileArchitecture))
  else attachHotCompile('architecture', material, 'architecture', compileArchitecture)
  const hotCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, archUniforms, extraUniforms)
    hotCompile(shader, renderer)
  }
  patch(material, {})

  registerLiveObject('architecture', material, (mat, p: ArchitectureParams) => {
    applyArchitectureParams(mat.userData.uniforms as ArchitectureUniforms, p)
  })

  return material
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('architecture', m))
  import.meta.hot.accept((mod) => {
    if (!mod?.compileArchitecture) return
    reloadShaderScope('architecture', mod.compileArchitecture)
    reloadShaderScope('architecture-bevel', withBevel(mod.compileArchitecture))
  })
  import.meta.hot.accept('../bevel/shader', (mod) => {
    if (mod) reloadShaderScope('architecture-bevel', mod.withBevel(compileArchitecture))
  })
}
