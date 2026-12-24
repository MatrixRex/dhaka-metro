// Ground & park terrain material (src/scenery.ts, src/city.ts).
// A patched MeshStandardMaterial so shadows, fog, hemisphere fill, AgX tone mapping and
// nightlight all come from the game pipeline, while layer blending, anti-tiling, macro
// variation, distance-faded normal relief and roughness are computed in the shader.
//
// Texture files under public/materials/terrain/ (1K WebP placeholders, swap with real 1K/2K):
//   soil-color.webp,  soil-normal.webp
//   grass-color.webp, grass-normal.webp
//   dust-color.webp,  dust-normal.webp
// The 'concrete' variant is one layer, with the roads' own concrete (public/materials/road/),
// in the same scale but with less grain and with broad stains: it is seen over large yards.
// Optional height maps (soil-height.webp, grass-height.webp, dust-height.webp) are read
// into the normal array's alpha channel if present; otherwise a soft luminance height is derived.
//
// Texture fetches per fragment (typical / worst-case):
//   - envNoise patch masks (edge warp, mid, macro): 3 fetches (always)
//   - uTerrainColor (3-tap stochastic triangle lattice, layers < 0.015 culled):
//       3 typical (1 layer), 6 on 2-layer borders, 9 max (all 3 overlapping)
//   - uTerrainNormal (faded out past normalFadeEnd, default 70 m):
//       0 far (> 70 m), 3 typical / 6 border / 9 max close (< 70 m)
//   Total: ~6-9 far, ~9-15 close (only 3 extra texture samplers).
import * as T from 'three'
import { assetUrl } from '../assets.ts'
import { atmosphere } from '../env/atmosphere'
import { envNoise } from '../env/noise'
import { patch } from '../nightlight'
import { registerLiveObject } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import { attachHotCompile, reloadShaderScope } from '../editor/shader-hot'
import type { TerrainParams } from '../editor/schemas'
import terrainDefaults from './params.json' with { type: 'json' }

const LAYERS: readonly string[] = ['soil', 'grass', 'dust']
const CONCRETE: readonly string[] = ['../road/concrete']

export type TerrainVariant = 'ground' | 'park' | 'bare' | 'scrub' | 'concrete'

/** The grass and dust bias of one variant, from the tunable parameters. */
function biasOf(p: TerrainParams, variant: TerrainVariant | undefined): [number, number] {
  if (variant === 'park') return [p.parkGrass, p.parkDust]
  if (variant === 'bare') return [p.bareGrass, p.bareDust]
  if (variant === 'scrub') return [p.scrubGrass, p.scrubDust]
  return [p.groundGrass, p.groundDust]
}

export type TerrainMaterialOptions = {
  /** 'ground' is dusty urban Dhaka earth with scattered grass; 'park' is grass-weighted; 'bare' is dust, 'scrub' rough grass, 'concrete' plain concrete. */
  variant?: TerrainVariant
  /** Resolves `<layer>-{color,normal,height}.webp` to a URL. */
  url?: (file: string) => string
  /** Texels per side of the DataArrayTextures (0 = native loaded image size, up to 2048). */
  size?: number
  depthWrite?: boolean
  polygonOffset?: boolean
  polygonOffsetFactor?: number
  polygonOffsetUnits?: number
}

type TerrainTextureBundle = {
  colours: T.DataArrayTexture
  reliefs: T.DataArrayTexture
  uniformColorRefs: Set<T.IUniform<T.DataArrayTexture>>
  uniformNormalRefs: Set<T.IUniform<T.DataArrayTexture>>
  ready: Promise<string[]>
  dispose: () => void
}

const bundleCache = new Map<string, TerrainTextureBundle>()

function seededRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const BASES: Record<string, readonly [number, number, number]> = {
  soil: [116, 100, 81],
  grass: [92, 108, 62],
  dust: [136, 123, 104],
  [CONCRETE[0]]: [136, 132, 123],
}

/** Fast neutral procedural fill used until the 1K WebP textures finish decoding (or in Node). */
function fillFallback(layer: number, base: readonly [number, number, number], size: number, colour: Uint8Array, relief: Uint8Array) {
  const [br, bg, bb] = base
  const rand = seededRandom(401 + layer * 97)
  const at0 = layer * size * size * 4
  for (let i = 0; i < size * size; i++) {
    const n = (rand() - 0.5) * 14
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
  tex.anisotropy = 4
  tex.userData.shared = true
  tex.needsUpdate = true
  return tex
}

function getTerrainTextures(urlPrefix: (file: string) => string, size: number, cacheKey: string, layers: readonly string[]): TerrainTextureBundle {
  const cached = bundleCache.get(cacheKey)
  if (cached) return cached

  const count = layers.length
  // Start with a tiny 32x32 fallback so startup takes <1 ms with zero stutter.
  const fbSize = 32
  const fbColour = new Uint8Array(fbSize * fbSize * 4 * count)
  const fbRelief = new Uint8Array(fbSize * fbSize * 4 * count)
  for (let layer = 0; layer < count; layer++) {
    fillFallback(layer, BASES[layers[layer]], fbSize, fbColour, fbRelief)
  }

  const bundle: TerrainTextureBundle = {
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
      layers.map(async (name) => {
        const [c, n, h] = await Promise.all([
          loadImg(`${name}-color.webp`),
          loadImg(`${name}-normal.webp`),
          loadImg(`${name}-height.webp`),
        ])
        return { name, c, n, h }
      }),
    )

    // Keep full resolution of dropped real textures (1K default, up to 2K).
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
      const [br, bg, bb] = BASES[name]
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
        // Derive a soft fallback height from luminance when no explicit height map is provided.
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

const PARS = /* glsl */ `
uniform highp sampler2DArray uTerrainColor;
uniform highp sampler2DArray uTerrainNormal;
uniform sampler2D uTerrainNoise;
uniform vec3 uOrigin;
uniform float uTerrainTileSize;
uniform float uTerrainMacroScale;
uniform float uTerrainMidScale;
uniform float uTerrainDetailScale;
uniform float uTerrainAntiTiling;
uniform float uTerrainMacroVar;
uniform float uTerrainGrassBias;
uniform float uTerrainDustBias;
uniform float uTerrainIsPark;
uniform float uTerrainSingle;
uniform float uTerrainGrain;
uniform vec3 uTerrainSoilTint;
uniform vec3 uTerrainGrassTint;
uniform vec3 uTerrainDustTint;
uniform float uTerrainNormalStr;
uniform float uTerrainFadeStart;
uniform float uTerrainFadeEnd;
uniform vec3 uTerrainRough;
varying vec3 vTerrainPos;

// Integer hash: sine hashes degrade far from the world origin.
vec4 terrainHash(ivec2 cell, int seed) {
  uvec3 v = uvec3(uint(cell.x), uint(cell.y), uint(seed));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec4(vec3(v >> 8u), float((v.x ^ v.y) >> 8u)) * (1.0 / 16777216.0);
}

mat2 terrainRot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

// Precision-safe tiling UV in surveyed world metres across render-origin shifts.
vec4 terrainNoiseAt(vec2 local, vec2 orig, float scale, mat2 turn) {
  vec2 ls = (turn * local) / scale;
  vec2 os = (turn * orig) / scale;
  vec2 uv = fract(ls) + fract(os);
  vec2 gx = (turn * dFdx(local)) / scale;
  vec2 gy = (turn * dFdy(local)) / scale;
  return textureGrad(uTerrainNoise, uv, gx, gy);
}

struct TerrainStoch {
  vec2 uv1, uv2, uv3;
  vec2 gx1, gy1, gx2, gy2, gx3, gy3;
  mat2 r1, r2, r3;
  vec3 w;
};

// Stochastic equilateral-triangle (simplex) lattice computed relative to each vertex
// so UV coordinates stay near zero with no precision loss or swimming after origin moves.
TerrainStoch terrainBuildStoch(vec2 local, vec2 orig, float tileSize, float sharpness) {
  const mat2 T_SKEW = mat2(1.0, 0.0, -0.57735027, 1.15470054);
  const mat2 T_UNSKEW = mat2(1.0, 0.0, 0.5, 0.86602540);

  vec2 ls = T_SKEW * (local / tileSize);
  vec2 os = T_SKEW * (orig / tileSize);
  vec2 lf = floor(ls);
  vec2 of_ = floor(os);
  vec2 fSum = (ls - lf) + (os - of_);
  vec2 carry = floor(fSum);
  ivec2 baseCell = ivec2(lf) + ivec2(of_) + ivec2(carry);
  vec2 f = fSum - carry;

  float s = f.x + f.y;
  ivec2 v1, v2, v3;
  vec2 d1, d2, d3;
  vec3 bw;
  if (s <= 1.0) {
    bw = vec3(1.0 - s, f.x, f.y);
    v1 = baseCell;               d1 = vec2(0.0, 0.0);
    v2 = baseCell + ivec2(1, 0); d2 = vec2(-1.0, 0.0);
    v3 = baseCell + ivec2(0, 1); d3 = vec2(0.0, -1.0);
  } else {
    bw = vec3(s - 1.0, 1.0 - f.y, 1.0 - f.x);
    v1 = baseCell + ivec2(1, 1); d1 = vec2(-1.0, -1.0);
    v2 = baseCell + ivec2(1, 0); d2 = vec2(-1.0, 0.0);
    v3 = baseCell + ivec2(0, 1); d3 = vec2(0.0, -1.0);
  }

  vec4 h1 = terrainHash(v1, 17);
  vec4 h2 = terrainHash(v2, 17);
  vec4 h3 = terrainHash(v3, 17);

  // Subtle contrast-preserving weight bias keeps pebbles/blades crisp inside cells while hiding seams.
  float p = mix(1.0, 4.0, sharpness);
  vec3 wp = pow(max(bw, vec3(1e-4)), vec3(p));
  wp /= (wp.x + wp.y + wp.z);

  vec2 ddx = dFdx(local) / tileSize;
  vec2 ddy = dFdy(local) / tileSize;

  // Concrete is only shifted, not turned: its stains all run one way, and turned they look like fur.
  float turn = uTerrainSingle > 0.5 ? 0.0 : 6.2831853;
  float a1 = h1.z * turn;
  float a2 = h2.z * turn;
  float a3 = h3.z * turn;

  TerrainStoch st;
  st.r1 = terrainRot(a1);
  st.r2 = terrainRot(a2);
  st.r3 = terrainRot(a3);
  st.uv1 = st.r1 * (T_UNSKEW * (f + d1)) + h1.xy;
  st.uv2 = st.r2 * (T_UNSKEW * (f + d2)) + h2.xy;
  st.uv3 = st.r3 * (T_UNSKEW * (f + d3)) + h3.xy;
  st.gx1 = st.r1 * ddx; st.gy1 = st.r1 * ddy;
  st.gx2 = st.r2 * ddx; st.gy2 = st.r2 * ddy;
  st.gx3 = st.r3 * ddx; st.gy3 = st.r3 * ddy;
  st.w = wp;
  return st;
}

vec3 terrainSampleColor(TerrainStoch st, float layer) {
  vec3 c1 = textureGrad(uTerrainColor, vec3(st.uv1, layer), st.gx1, st.gy1).rgb;
  vec3 c2 = textureGrad(uTerrainColor, vec3(st.uv2, layer), st.gx2, st.gy2).rgb;
  vec3 c3 = textureGrad(uTerrainColor, vec3(st.uv3, layer), st.gx3, st.gy3).rgb;
  return c1 * st.w.x + c2 * st.w.y + c3 * st.w.z;
}

// Samples normal + height and un-rotates each tangent-space sample back into world XZ slope.
vec4 terrainSampleRelief(TerrainStoch st, float layer) {
  vec4 t1 = textureGrad(uTerrainNormal, vec3(st.uv1, layer), st.gx1, st.gy1);
  vec4 t2 = textureGrad(uTerrainNormal, vec3(st.uv2, layer), st.gx2, st.gy2);
  vec4 t3 = textureGrad(uTerrainNormal, vec3(st.uv3, layer), st.gx3, st.gy3);
  vec3 n1 = t1.xyz * 2.0 - 1.0;
  vec3 n2 = t2.xyz * 2.0 - 1.0;
  vec3 n3 = t3.xyz * 2.0 - 1.0;
  vec2 s1 = transpose(st.r1) * vec2(n1.x, -n1.y);
  vec2 s2 = transpose(st.r2) * vec2(n2.x, -n2.y);
  vec2 s3 = transpose(st.r3) * vec2(n3.x, -n3.y);
  vec3 n = vec3(s1.x, n1.z, s1.y) * st.w.x
    + vec3(s2.x, n2.z, s2.y) * st.w.y
    + vec3(s3.x, n3.z, s3.y) * st.w.z;
  float h = t1.a * st.w.x + t2.a * st.w.y + t3.a * st.w.z;
  return vec4(n, h);
}
`

const SURFACE = /* glsl */ `
vec3 terrainSlope = vec3(0.0, 1.0, 0.0);
float terrainRough = 0.92;
float terrainNormalFade = 0.0;
{
  vec2 tLocal = vTerrainPos.xz;
  vec2 tOrig = uOrigin.xz;
  float tDist = length(vViewPosition);

  // Patches only at sizes that read from the game camera (15-46 m up): anything smaller than a
  // few metres shows as speckle. The first tap only bends the other two, so patch edges come out
  // ragged instead of as round noise blobs.
  vec4 nWarp = terrainNoiseAt(tLocal, tOrig, max(uTerrainDetailScale, 8.0), mat2(0.682, -0.731, 0.731, 0.682));
  vec2 warp = (nWarp.rg - 0.5) * uTerrainDetailScale * 0.3;
  vec4 nMacro = terrainNoiseAt(tLocal + warp * 2.0, tOrig, max(uTerrainMacroScale, 10.0), mat2(1.0, 0.0, 0.0, 1.0));
  vec4 nMid = terrainNoiseAt(tLocal + warp, tOrig, max(uTerrainMidScale, 4.0), mat2(0.836, 0.548, -0.548, 0.836));

  // Large-scale Dhaka mix of compacted soil, dusty earth and muted grass patches.
  // Only the broad channels (R, G) shape the layers.
  float grassField = nMacro.r * 0.68 + nMid.g * 0.32;
  float dustField = nMacro.g * 0.66 + nMid.r * 0.34;

  float gThresh = mix(0.84, 0.24, uTerrainGrassBias);
  float dThresh = mix(0.84, 0.24, uTerrainDustBias);
  float wGrass = smoothstep(gThresh - 0.2, gThresh + 0.2, grassField);
  float wDust = smoothstep(dThresh - 0.32, dThresh + 0.32, dustField);

  // Parks stay predominantly grassy with natural worn dusty/soil pockets.
  if (uTerrainIsPark > 0.5) {
    wGrass = max(wGrass, smoothstep(0.14, 0.62, nMacro.r * 0.55 + nMid.g * 0.45 + uTerrainGrassBias * 0.55));
    wDust *= smoothstep(0.36, 0.78, nMid.r * 0.6 + nMacro.a * 0.4);
  }

  // Soil fills what grass and dust do not cover.
  float wSoil = max(0.0, 1.0 - max(wGrass, wDust) * 0.90) + (1.0 - clamp(wGrass + wDust, 0.0, 1.0)) * 0.45;
  vec3 weights = max(vec3(wSoil, wGrass, wDust), vec3(0.0));
  weights /= max(weights.x + weights.y + weights.z, 1e-4);
  // Hard cull tiny residuals so inactive layers skip texture sampling completely.
  weights *= step(vec3(0.025), weights);
  weights /= max(weights.x + weights.y + weights.z, 1e-4);

  // A material of one layer.
  if (uTerrainSingle > 0.5) weights = vec3(1.0, 0.0, 0.0);

  TerrainStoch st = terrainBuildStoch(tLocal, tOrig, max(uTerrainTileSize, 0.5), uTerrainAntiTiling);

  vec3 col = vec3(0.0);
  if (weights.x > 0.0) col += terrainSampleColor(st, 0.0) * uTerrainSoilTint * weights.x;
  if (weights.y > 0.0) col += terrainSampleColor(st, 1.0) * uTerrainGrassTint * weights.y;
  if (weights.z > 0.0) col += terrainSampleColor(st, 2.0) * uTerrainDustTint * weights.z;

  // Concrete: a slab seen from above is nearly even, so the photograph's grain is faded towards its
  // mean (the smallest mip) and broad soft stains take over.
  if (uTerrainSingle > 0.5) {
    vec3 mean = textureLod(uTerrainColor, vec3(0.5, 0.5, 0.0), 12.0).rgb * uTerrainSoilTint;
    col = mix(mean, col, uTerrainGrain);
    col *= 1.0 - 0.2 * smoothstep(0.5, 0.75, nWarp.g * 0.6 + nMid.r * 0.4);
  }

  // Multi-scale albedo & subtle warm/cool variation breaks up high-altitude uniformity.
  float macroTone = 1.0 + uTerrainMacroVar * ((nMacro.r - 0.5) * 0.34 + (nMid.g - 0.5) * 0.14);
  vec3 tempShift = mix(vec3(0.96, 0.98, 1.03), vec3(1.05, 1.01, 0.93), nMacro.g * 0.7 + nMid.r * 0.3);
  col *= macroTone * mix(vec3(1.0), tempShift, uTerrainMacroVar * 0.70);

  // Subtle damp darkening in low-lying broad hollows (also lowers roughness slightly below).
  float damp = smoothstep(0.68, 0.92, (1.0 - nMacro.g) * 0.7 + (1.0 - nMid.r) * 0.3) * (1.0 - weights.z * 0.65);
  col *= 1.0 - damp * 0.10;

  terrainNormalFade = 1.0 - smoothstep(uTerrainFadeStart, max(uTerrainFadeEnd, uTerrainFadeStart + 1.0), tDist);
  float height = 0.5;
  if (terrainNormalFade > 0.005 && uTerrainNormalStr > 0.005) {
    vec4 rel = vec4(0.0);
    if (weights.x > 0.0) rel += terrainSampleRelief(st, 0.0) * weights.x;
    if (weights.y > 0.0) rel += terrainSampleRelief(st, 1.0) * weights.y;
    if (weights.z > 0.0) rel += terrainSampleRelief(st, 2.0) * weights.z;
    height = rel.a;
    vec3 nMix = rel.xyz;
    float sAmt = uTerrainNormalStr * terrainNormalFade;
    terrainSlope = normalize(vec3(nMix.x * sAmt, max(nMix.y, 0.15), nMix.z * sAmt));
  }

  // Gentle cavity grounding close up from the height channel (clods, pebbles, grass tufts).
  float cavity = clamp((0.5 - height) * 0.48, -0.06, 0.18) * terrainNormalFade;
  col *= 1.0 - cavity;

  diffuseColor.rgb *= col;
  terrainRough = dot(weights, uTerrainRough);
  terrainRough = clamp(terrainRough - damp * 0.08 + (1.0 - terrainNormalFade) * 0.03, 0.55, 1.0);
}
`

const NORMAL = /* glsl */ `
if (terrainNormalFade > 0.005) {
  normal = normalize((viewMatrix * vec4(terrainSlope, 0.0)).xyz);
}
`

export function compileTerrain(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainPos;')
    .replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    )
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + PARS)
    .replace('#include <map_fragment>', SURFACE)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = terrainRough;')
    .replace('#include <normal_fragment_maps>', NORMAL)
}

function applyTerrainParams(mat: T.MeshStandardMaterial, p: TerrainParams) {
  const u = mat.userData.uniforms
  const [grass, dust] = biasOf(p, mat.userData.variant)
  const single = mat.userData.variant === 'concrete'
  u.uTerrainTileSize.value = single ? p.concreteTile : p.tileSize
  u.uTerrainGrain.value = p.concreteGrain
  u.uTerrainMacroScale.value = p.macroScale
  u.uTerrainMidScale.value = p.midScale
  u.uTerrainDetailScale.value = p.detailScale
  u.uTerrainAntiTiling.value = p.antiTiling
  u.uTerrainMacroVar.value = p.macroVariation
  u.uTerrainGrassBias.value = grass
  u.uTerrainDustBias.value = dust
  u.uTerrainSoilTint.value.set(single ? p.concreteColor : p.soilColor)
  u.uTerrainGrassTint.value.set(p.grassColor)
  u.uTerrainDustTint.value.set(p.dustColor)
  u.uTerrainNormalStr.value = single ? p.concreteNormal : p.normalStrength
  u.uTerrainFadeStart.value = p.normalFadeStart
  u.uTerrainFadeEnd.value = p.normalFadeEnd
  u.uTerrainRough.value.set(single ? p.roughConcrete : p.roughSoil, p.roughGrass, p.roughDust)
}

export function createTerrainMaterial(options: TerrainMaterialOptions = {}) {
  const {
    variant = 'ground',
    url = (file: string) => assetUrl('./materials/terrain/' + file),
    size = 0,
    depthWrite = variant === 'ground',
    polygonOffset = variant === 'ground',
    polygonOffsetFactor = 2,
    polygonOffsetUnits = 8,
  } = options

  const single = variant === 'concrete'
  const cacheKey = `${url('')}@${size}${single ? '@concrete' : ''}`
  const bundle = getTerrainTextures(url, size, cacheKey, single ? CONCRETE : LAYERS)
  const isPark = variant === 'park'
  const [grassBias, dustBias] = biasOf(terrainDefaults, variant)

  const uniforms = {
    uTerrainColor: { value: bundle.colours },
    uTerrainNormal: { value: bundle.reliefs },
    uTerrainNoise: { value: envNoise() },
    uTerrainTileSize: { value: single ? terrainDefaults.concreteTile : terrainDefaults.tileSize },
    uTerrainMacroScale: { value: terrainDefaults.macroScale },
    uTerrainMidScale: { value: terrainDefaults.midScale },
    uTerrainDetailScale: { value: terrainDefaults.detailScale },
    uTerrainAntiTiling: { value: terrainDefaults.antiTiling },
    uTerrainMacroVar: { value: terrainDefaults.macroVariation },
    uTerrainGrassBias: { value: grassBias },
    uTerrainDustBias: { value: dustBias },
    uTerrainIsPark: { value: isPark ? 1 : 0 },
    uTerrainGrain: { value: terrainDefaults.concreteGrain },
    uTerrainSingle: { value: single ? 1 : 0 },
    uTerrainSoilTint: { value: new T.Color(single ? terrainDefaults.concreteColor : terrainDefaults.soilColor) },
    uTerrainGrassTint: { value: new T.Color(terrainDefaults.grassColor) },
    uTerrainDustTint: { value: new T.Color(terrainDefaults.dustColor) },
    uTerrainNormalStr: { value: single ? terrainDefaults.concreteNormal : terrainDefaults.normalStrength },
    uTerrainFadeStart: { value: terrainDefaults.normalFadeStart },
    uTerrainFadeEnd: { value: terrainDefaults.normalFadeEnd },
    uTerrainRough: { value: new T.Vector3(single ? terrainDefaults.roughConcrete : terrainDefaults.roughSoil, terrainDefaults.roughGrass, terrainDefaults.roughDust) },
  }
  bundle.uniformColorRefs.add(uniforms.uTerrainColor)
  bundle.uniformNormalRefs.add(uniforms.uTerrainNormal)

  const material = new T.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    depthWrite,
    polygonOffset,
    polygonOffsetFactor,
    polygonOffsetUnits,
  })
  material.name = variant === 'ground' ? 'terrain' : 'terrain-' + variant
  material.userData.variant = variant
  material.userData.uniforms = uniforms
  material.userData.ready = bundle.ready

  attachHotCompile('terrain', material, 'terrain', compileTerrain)
  // Bind atmosphere + terrain uniforms before running the shared hot-reloadable shader transform.
  const hotCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, { uOrigin: atmosphere.uOrigin }, uniforms)
    hotCompile(shader, renderer)
  }
  patch(material, {})

  registerLiveObject('terrain', material, (mat, p: TerrainParams) => {
    applyTerrainParams(mat, p)
  })

  return material
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('terrain', m))
  import.meta.hot.accept((mod) => {
    if (mod?.compileTerrain) reloadShaderScope('terrain', mod.compileTerrain)
  })
}
