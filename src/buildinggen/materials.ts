// Shared building materials. A handful of MeshStandardMaterial instances (wall, cutout grilles,
// far box) get custom GLSL injected so every building and every part shares one material and
// batched geometry needs very few draw calls.
//
// Core architectural surfaces (plaster, concrete, brick, painted metal) use the shared 1K
// architecture master shader (src/architecture/material.ts): sRGB DataArrayTexture + OpenGL
// normal map + generated architectural weathering (under-sill rain streaks, rising base grime,
// broad wall-panel variation, per-building tint) + mask-driven roughness breakup.
// Specialty parts (shutters, signs, tiles, grilles, tin, wood, plastic, roof, ACP panel) keep
// their procedural uAlbedo/uNormal layers while sharing the same master weathering & roughness.
//
// Per-vertex inputs:
//   color  albedo tint (linear)            aPart  part id (see geom.PART)
//   aAO    baked occlusion 0..1            aSeed  per-part random (curtain / lit room / tint)
//   aExtra (aspect for glass, under-sill rain-stain weight)
import * as T from 'three'
import { assetUrl } from '../assets'
import {
  ARCH_GLSL_PARS,
  ARCH_LAYER,
  applyArchitectureParams,
  createArchitectureUniforms,
  getArchitectureTextures,
  type ArchitectureUniforms,
} from '../architecture/material'
import { registerLiveObject } from '../editor/live'
import { attachHotCompile } from '../editor/shader-hot'
import type { ArchitectureParams } from '../editor/schemas'
import { createBuildingTextures, LAYER, setTextureAnisotropy, type BuildingTextures } from './textures'

export interface BuildingLook {
  weather: { value: number }
  sky: { value: T.Color }
  sunDir: { value: T.Vector3 }
}

/** What a host scene drives. Left out, the windows stay dark and world space is the building's own. */
export interface BuildingOptions {
  /** brightness of lit windows at night */
  windows?: { value: number }
  /** share of windows with a light on */
  litFraction?: { value: number }
  /** added to render positions to give metres above the street on fixed ground */
  offset?: { value: T.Vector3 }
  textures?: BuildingTextures
}

export interface BuildingMaterials {
  wall: T.MeshStandardMaterial
  cutout: T.MeshStandardMaterial
  cutoutDepth: T.MeshDepthMaterial
  far: T.MeshStandardMaterial
  textures: BuildingTextures
  look: BuildingLook
  /** shared uniform objects so the preview can drive them */
  setWeather(v: number): void
  setSky(c: T.ColorRepresentation): void
  setSunDir(v: T.Vector3): void
  dispose(): void
}

const GLSL_COMMON = /* glsl */ `
uniform sampler2DArray uAlbedo;
uniform sampler2DArray uNormal;
uniform float uWeather;
uniform vec3 uSky;
uniform vec3 uOffset;
uniform float uWindows, uLitFraction;
varying vec3 vBWorld;
varying vec3 vBWNormal;
varying vec2 vBUv;
varying vec3 vBColor;
varying float vBPart;
varying float vBAO;
flat varying float vBSeed;
varying vec2 vBExtra;

float bHash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
float bHash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  float a = bHash2(i);
  float b = bHash2(i + vec2(1.0, 0.0));
  float c = bHash2(i + vec2(0.0, 1.0));
  float d = bHash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// Returns architecture master shader layer (0..3) or -1 if part uses specialty procedural layer.
float bArchLayer(float p) {
  if (p < 0.5) return ${ARCH_LAYER.plaster.toFixed(1)};   // plaster
  if (p < 1.5) return ${ARCH_LAYER.concrete.toFixed(1)};  // concrete
  if (p < 2.5) return ${ARCH_LAYER.plaster.toFixed(1)};   // trim (painted plaster)
  if (p > 3.5 && p < 4.5) return ${ARCH_LAYER.metal.toFixed(1)};    // metal
  if (p > 6.5 && p < 7.5) return ${ARCH_LAYER.brick.toFixed(1)};    // brick
  if (p > 13.5 && p < 14.5) return ${ARCH_LAYER.concrete.toFixed(1)}; // void
  if (p > 14.5 && p < 15.5) return ${ARCH_LAYER.plaster.toFixed(1)};  // paint
  if (p == 17.0) return ${ARCH_LAYER.concrete.toFixed(1)};             // roof (1K concrete + stains/patches)
  return -1.0;
}
float bLayer(float p) {
  if (p < 0.5) return ${LAYER.plaster.toFixed(1)};
  if (p < 1.5) return ${LAYER.concrete.toFixed(1)};
  if (p < 2.5) return ${LAYER.plaster.toFixed(1)};
  if (p < 3.5) return ${LAYER.plaster.toFixed(1)};
  if (p < 4.5) return ${LAYER.metal.toFixed(1)};
  if (p < 5.5) return ${LAYER.shutter.toFixed(1)};
  if (p < 6.5) return ${LAYER.sign.toFixed(1)};
  if (p < 7.5) return ${LAYER.brick.toFixed(1)};
  if (p < 8.5) return ${LAYER.tile.toFixed(1)};
  if (p < 9.5) return ${LAYER.tin.toFixed(1)};
  if (p < 10.5) return ${LAYER.wood.toFixed(1)};
  if (p < 11.5) return ${LAYER.grille.toFixed(1)};
  if (p < 12.5) return ${LAYER.plaster.toFixed(1)};
  if (p < 13.5) return ${LAYER.plastic.toFixed(1)};
  if (p < 14.5) return ${LAYER.concrete.toFixed(1)};
  if (p == 17.0) return ${LAYER.roof.toFixed(1)};
  if (p == 18.0) return ${LAYER.panel.toFixed(1)};
  if (p == 19.0) return ${LAYER.corrugated.toFixed(1)};
  return ${LAYER.paint.toFixed(1)};
}
`

const GLSL_SHADE = /* glsl */ `
// Cheap interior mapping: project a view ray into a shallow room box behind the glass.
vec3 bInterior(vec2 uv, vec3 wp, vec3 wn, float aspect, float seed, float isFlat) {
  vec3 V = normalize(cameraPosition - wp);
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), wn));
  vec3 B = cross(wn, T);
  float dx = dot(V, T);
  float dy = dot(V, B);
  float dz = dot(V, wn);
  float asp = clamp(aspect, 0.35, 3.0);
  float h1 = bHash(seed * 7.13 + 0.31);
  float h2 = bHash(seed * 3.71 + 0.77);
  float h3 = bHash(seed * 5.37 + 0.13);
  float depth = mix(0.55, 1.25, bHash(seed * 13.7 + 1.9));
  vec3 ro = vec3(uv.x * asp, uv.y, 0.0);
  vec3 rd = vec3(-dx, -dy, max(dz, 0.03));
  float tx = (rd.x > 0.0 ? asp - ro.x : ro.x) / max(abs(rd.x), 0.0001);
  float ty = (rd.y > 0.0 ? 1.0 - ro.y : ro.y) / max(abs(rd.y), 0.0001);
  float tz = depth / rd.z;
  float t = min(min(tx, ty), tz);
  vec3 hit = ro + rd * t;

  vec3 wallC = mix(vec3(0.4, 0.35, 0.27), vec3(0.28, 0.36, 0.33), h1);
  wallC = mix(wallC, vec3(0.24, 0.3, 0.4), step(0.66, h2));
  wallC *= 0.62;
  vec3 col = wallC;
  float shade = 0.7;
  if (t > tz - 0.002) {
    col = wallC;
    vec2 q = vec2((hit.x - 0.5 * asp) / max(asp, 0.3), hit.y - 0.45);
    float pic = step(abs(q.x), 0.17) * step(abs(q.y), 0.2);
    float door = step(abs((hit.x - 0.2 * asp) / asp), 0.13) * step(hit.y, 0.72);
    col = mix(col, wallC * 0.5, max(pic, door) * 0.8);
    shade = 0.8;
  } else if (t > tx - 0.002) {
    col = wallC * 0.9;
    shade = 0.62;
  } else {
    if (hit.y > 0.5) {
      col = vec3(0.5, 0.49, 0.46);
      shade = 0.85;
    } else {
      col = vec3(0.15, 0.12, 0.09);
      shade = 0.5;
    }
  }
  shade *= 0.55 + 0.45 * smoothstep(0.0, 0.85, hit.y);
  float curtainW = mix(0.06, 0.36, h2);
  float side = uv.x < curtainW ? uv.x / curtainW : (uv.x > 1.0 - curtainW ? (1.0 - uv.x) / curtainW : 0.0);
  float folds = 0.78 + 0.22 * sin(uv.x * 95.0 + h3 * 20.0);
  vec3 curtainC = mix(vec3(0.52, 0.46, 0.36), vec3(0.34, 0.4, 0.48), h3);
  curtainC = mix(curtainC, vec3(0.46, 0.3, 0.28), step(0.72, h1));
  float cv = smoothstep(0.0, 0.06, side) * step(0.001, side);
  col = mix(col, curtainC * folds, cv * 0.95);
  float lit = step(0.74, h3);
  vec3 tint = mix(vec3(0.5, 0.58, 0.74), vec3(1.05, 0.88, 0.6), lit);
  col *= shade * tint;
  float fres = pow(1.0 - clamp(dz, 0.0, 1.0), 5.0);
  col = mix(col * 0.62, uSky * 0.72, fres * 0.32 + 0.052);
  if (vBPart > 15.5) {
    vec3 refl = reflect(-V, wn);
    float skyline = bNoise(vec2(dot(refl, T) * 19.0, 2.0)) * 0.28;
    float sky = smoothstep(skyline - 0.025, skyline + 0.025, refl.y);
    float blind = step(0.7, h2) * step(0.55 + 0.25 * h1, uv.y);
    float strip = step(abs(hit.y - 1.0), 0.01) * step(abs(uv.x - 0.5), 0.27)
                * step(abs(hit.z - 0.33), 0.055) * step(0.38, h1);
    col = mix(col * vec3(0.23, 0.76, 0.85), vBColor, 0.48 + 0.25 * h3);
    col *= 0.65 + 0.7 * sky + 0.35 * uv.y;
    col += (0.04 + sky * 0.14 + fres * 0.35) * uSky;
    col += vec3(0.11, 0.12, 0.12) * blind + vec3(0.45, 0.55, 0.49) * strip;
    col *= mix(0.28, 1.0, smoothstep(0.008, 0.035, min(uv.x, 1.0 - uv.x)));
  }
  if (isFlat > 0.5) {
    float bx = min(uv.x, 1.0 - uv.x) * asp;
    float by = min(uv.y, 1.0 - uv.y);
    float mull = abs(uv.x - 0.5) * asp;
    float border = step(bx, 0.06) + step(by, 0.06) + step(mull, 0.02) * step(0.95, asp);
    col = mix(col, vBColor, clamp(border, 0.0, 1.0));
  }
  return col;
}

// Lights left on: whole panes, warm or cool, with more of them in the shops at street level.
vec3 bGlow(vec3 albedo) {
  if (uWindows <= 0.0) return vec3(0.0);
  float part = floor(vBPart + 0.5);
  if (part != 3.0 && part != 12.0 && part != 14.0 && part != 16.0) return vec3(0.0);
  float shop = part == 14.0 || (part == 16.0 && vBWorld.y + uOffset.y < 3.6) ? 1.6 : 1.0;
  if (bHash(vBSeed * 9.13 + 2.7) > uLitFraction * shop) return vec3(0.0);
  float h = bHash(vBSeed * 4.71 + 0.9);
  vec3 tint = h < 0.55 ? vec3(1.0, 0.52, 0.18) : h < 0.82 ? vec3(1.0, 0.74, 0.42) : vec3(0.62, 0.8, 1.0);
  float room = 0.55 + 1.3 * dot(albedo, vec3(0.33));
  return tint * (0.45 + 0.65 * bHash(vBSeed * 2.31 + 0.4)) * room * uWindows * 0.75;
}

ArchWeather bArchW;
float bArchFade = 0.0;
float bHasArchW = 0.0;
vec2 bArchUv = vec2(0.0);
float bArchL = -1.0;

vec4 bShade() {
  vec3 wp = vBWorld + uOffset;
  float part = floor(vBPart + 0.5);
  float archDist = length(vViewPosition);
  bArchFade = 1.0 - smoothstep(uArchFadeStart, max(uArchFadeEnd, uArchFadeStart + 1.0), archDist);
  bHasArchW = 0.0;
  bArchL = bArchLayer(part);

  vec4 result = vec4(vBColor.rgb * 0.65, 1.0);
  if (part == 3.0 || part == 12.0 || part == 16.0) {
    float aspect = vBExtra.x > 0.01 ? vBExtra.x : 1.0;
    vec3 c = bInterior(vBUv, vBWorld, normalize(vBWNormal), aspect, vBSeed, part == 12.0 ? 1.0 : 0.0);
    result = vec4(c * mix(0.65, 1.0, vBAO), 1.0);
  } else if (part != 14.0) {
    vec2 seedOff = archHash2(vBSeed + 0.19) * vec2(0.37, 0.29);
    vec3 texC;
    float texA = 1.0;
    if (bArchL >= 0.0) {
      bArchUv = vBUv + seedOff;
      // 1K sRGB DataArrayTexture: hardware-decoded to linear with correct mip filtering.
      texC = texture(uArchColor, vec3(bArchUv, bArchL)).rgb;
    } else {
      float layer = bLayer(part);
      vec4 tex = texture(uAlbedo, vec3(vBUv, layer));
      texC = pow(tex.rgb, vec3(2.2));
      texA = tex.a;
    }
    vec3 base = texC * vBColor;
    vec3 N = normalize(vBWNormal);
    float ao = clamp(vBAO, 0.0, 1.0);
    float wScale = (part == 11.0 || part == 6.0) ? 0.55 : (part == 18.0 ? 0.65 : 1.0);
    bArchW = archEvalWeather(vBWorld, uOrigin, wp.y, N, ao, vBExtra.y, vBSeed, wScale * max(uWeather / 0.6, 0.0), 0.0);
    bHasArchW = 1.0;
    base = archApplyWeather(base, bArchW, ao);

    // Dust lies thickest on the crown of corrugated roofs and thins toward edges.
    if (part == 19.0) {
      float crown = smoothstep(0.0, 1.0, vBExtra.x);
      float cover = mix(0.08, 0.92, crown) * (0.65 + 0.35 * uWeather) * step(0.0, N.y);
      vec3 dust = mix(vec3(0.24, 0.19, 0.13), vec3(0.39, 0.32, 0.23), crown);
      base = mix(base, dust, clamp(cover, 0.0, 0.95));
    }
    result = vec4(base, texA);
  }
  return result;
}

float bRough() {
  float p = floor(vBPart + 0.5);
  if (p == 16.0) return 0.16;
  if (p == 19.0) return mix(0.55, 0.97, vBExtra.x);
  float r = 0.88;
  if (bArchL >= 0.0) {
    r = archLayerRough(bArchL);
    if (p == 2.0) r = max(0.52, r - 0.10); // painted trim slightly smoother
    if (p == 15.0) r = max(0.56, r - 0.18); // facade accent paint satin
  } else if (p > 2.5 && p < 3.5) r = 0.1;
  else if (p > 4.5 && p < 5.5) r = 0.58;
  else if (p > 5.5 && p < 6.5) r = 0.55;
  else if (p > 7.5 && p < 8.5) r = 0.32;
  else if (p > 8.5 && p < 9.5) r = 0.5;
  else if (p > 9.5 && p < 10.5) r = 0.72;
  else if (p > 10.5 && p < 11.5) r = 0.55;
  else if (p > 11.5 && p < 12.5) r = 0.08;
  else if (p > 12.5 && p < 13.5) r = 0.5;
  else if (p == 17.0) r = 0.94;
  else if (p == 18.0) r = 0.38;
  if (bHasArchW > 0.5) return archComputeRough(r, bArchW, bArchFade);
  return r;
}

float bMetal() {
  float p = floor(vBPart + 0.5);
  return (p > 3.5 && p < 4.5) || (p > 8.5 && p < 9.5) || (p > 4.5 && p < 5.5) ? 0.28 : 0.0;
}

float bNStrength() {
  float p = floor(vBPart + 0.5);
  if (p > 0.5 && p < 1.5) return 0.9;
  if (p > 6.5 && p < 7.5) return 1.15;
  if (p > 4.5 && p < 5.5) return 0.8;
  if (p > 8.5 && p < 9.5) return 0.7;
  if (p > 3.5 && p < 4.5) return 0.45;
  if (p > 2.5 && p < 3.5) return 0.0;
  if (p > 11.5 && p < 13.5) return 0.0;
  if (p == 17.0 || p == 18.0) return 0.4;
  if (p == 19.0) return 1.0;
  if (p > 13.5 && p != 15.0) return 0.0;
  if (p > 5.5 && p < 6.5) return 0.25;
  return 0.65;
}

vec3 bPerturb(vec3 N, vec3 p, vec2 uv, vec3 nTex, float strength) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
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

const GLSL_VERT_PARS = /* glsl */ `
varying vec3 vBWorld;
varying vec3 vBWNormal;
varying vec2 vBUv;
varying vec3 vBColor;
varying float vBPart;
varying float vBAO;
flat varying float vBSeed;
varying vec2 vBExtra;
attribute float aPart;
attribute float aAO;
attribute float aSeed;
attribute vec2 aExtra;
`

const GLSL_VERT_BODY = /* glsl */ `
vBWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vBWNormal = normalize(mat3(modelMatrix) * objectNormal);
vBUv = uv;
vBColor = color;
vBPart = aPart;
vBAO = aAO;
vBSeed = aSeed;
vBExtra = aExtra;
`

function injectVertex(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + GLSL_VERT_PARS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + GLSL_VERT_BODY)
}

const GLSL_FAR = /* glsl */ `
uniform float uWeather;
uniform vec3 uOffset;
uniform float uWindows, uLitFraction;
varying vec3 vBWorld;
varying vec3 vBWNormal;
varying vec2 vBUv;
varying vec3 vBColor;
varying float vBPart;
flat varying float vBSeed;
varying vec2 vBExtra;

float fHash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }

ArchWeather fArchW;
vec4 fShade() {
  vec3 N = normalize(vBWNormal);
  float y = vBWorld.y + uOffset.y;
  float height = vBExtra.y;
  // Shared 1K plaster map (already linear sRGB decoded) with gentle world-locked variation.
  vec3 plaster = texture(uArchColor, vec3(vBUv * 0.65, ${ARCH_LAYER.plaster.toFixed(1)})).rgb;
  vec3 base = vBColor * plaster;
  float floorH = 3.2;
  if (N.y > 0.6) {
    // Far roof: neutral concrete base + large water stains, and ponding rings.
    vec3 conc = texture(uArchColor, vec3(vBUv * 0.55, ${ARCH_LAYER.concrete.toFixed(1)})).rgb;
    base = mix(vBColor, vec3(0.46, 0.44, 0.40), 0.72) * conc;
  } else {
    float hcol = vBUv.x * 1.6;
    float bay = 3.3;
    floorH = max(vBExtra.x, 2.6);
    float cu = hcol / bay;
    float cv = (y - vBPart) / floorH;
    float iu = floor(cu);
    float iv = floor(cv);
    float fu = fract(cu);
    float fv = fract(cv);
    float open = step(vBPart, y) * step(y, height - 0.3);
    float win = step(0.27, fu) * step(fu, 0.73) * step(0.3, fv) * step(fv, 0.78) * open;
    float ws = fHash(iu * 17.3 + iv * 31.7 + vBSeed * 101.0);
    float lit = step(0.93, ws);
    vec3 glassC = mix(vec3(0.035, 0.05, 0.07), vec3(0.12, 0.14, 0.16), fv);
    glassC = mix(glassC, vec3(0.75, 0.6, 0.36), lit * 0.7);
    float fr = step(0.24, fu) * step(fu, 0.76) * step(0.27, fv) * step(fv, 0.81) * open - win;
    base = mix(base, vec3(0.52, 0.52, 0.5), clamp(fr, 0.0, 1.0) * 0.55);
    base = mix(base, glassC, win);
    if (vBPart >= 4.2 && open > 0.5) {
      float mullion = step(0.93, fract(cu * 3.0));
      base = mix(base, vec3(0.04, 0.18, 0.21) * (1.0 - 0.45 * mullion), step(fv, 0.72));
    }
    float slab = step(fv, 0.045) * open;
    base *= 1.0 - slab * 0.3;
    if (y < vBPart) base = mix(vec3(0.09, 0.11, 0.13), vBColor * 0.38, step(vBPart - 0.82, y));
    base *= mix(0.8, 1.0, step(0.12, height - y));
  }
  // Far box seed is stored as seed / 65536 (for fGlow); scale it back up for unique building hashes.
  float farSeed = mod(floor(vBSeed * 65536.0 + 0.5), 997.0) / 17.0; // same as near and mid
  fArchW = archEvalWeather(vBWorld, uOrigin, y, N, 1.0, 0.0, farSeed, max(uWeather / 0.6, 0.0), height);
  base = archApplyWeather(base, fArchW, 1.0);
  return vec4(base, 1.0);
}

// The lit share of the same window grid; once a pane is under a pixel, its average.
vec3 fGlow() {
  float y = vBWorld.y + uOffset.y;
  if (uWindows <= 0.0 || abs(vBWNormal.y) > 0.6 || y < vBPart || y > vBExtra.y - 0.3) return vec3(0.0);
  vec2 at = vec2(vBUv.x * 1.6 / 3.3, (y - vBPart) / vBExtra.x);
  vec2 cell = floor(at), f = fract(at);
  float win = step(0.27, f.x) * step(f.x, 0.73) * step(0.3, f.y) * step(f.y, 0.78);
  float key = fHash(cell.x * 17.3 + cell.y * 31.7 + vBSeed * 101.0);
  float on = step(fHash(key * 57.0), uLitFraction * 0.85);
  float remote = smoothstep(0.3, 0.9, max(fwidth(at.x), fwidth(at.y)));
  float amount = mix(win * on, uLitFraction * 0.19, remote);
  float h = fHash(key * 23.0 + 0.5);
  vec3 tint = h < 0.55 ? vec3(1.0, 0.52, 0.18) : h < 0.82 ? vec3(1.0, 0.74, 0.42) : vec3(0.62, 0.8, 1.0);
  return mix(tint, vec3(1.0, 0.7, 0.4), remote) * amount * uWindows * 0.8;
}
`

export function createBuildingMaterials(renderer?: T.WebGLRenderer, options: BuildingOptions = {}): BuildingMaterials {
  const textures = options.textures ?? createBuildingTextures()
  const archBundle = getArchitectureTextures((file) => assetUrl('./materials/architecture/' + file))
  const archUniforms = createArchitectureUniforms(archBundle)
  const night = {
    uWindows: options.windows ?? { value: 0 },
    uLitFraction: options.litFraction ?? { value: 0.35 },
    uOffset: options.offset ?? { value: new T.Vector3() },
  }
  if (renderer) {
    const maxAniso = renderer.capabilities.getMaxAnisotropy()
    setTextureAnisotropy(textures, Math.min(8, maxAniso))
  }
  const look: BuildingLook = {
    weather: { value: 0.6 },
    sky: { value: new T.Color(0x9fb8d0) },
    sunDir: { value: new T.Vector3(0.5, 0.7, 0.4).normalize() },
  }

  const registerArchSync = (mat: T.MeshStandardMaterial) => {
    mat.userData.archUniforms = archUniforms
    registerLiveObject('architecture', mat, (_m, p: ArchitectureParams) => {
      applyArchitectureParams(archUniforms, p)
    })
  }

  const makeWall = (cutout: boolean): T.MeshStandardMaterial => {
    const m = new T.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.0,
      vertexColors: true,
      side: T.FrontSide,
      alphaTest: cutout ? 0.45 : 0,
    })
    attachHotCompile('architecture', m, cutout ? 'bld-wall-cutout-v5' : 'bld-wall-v5', (shader) => {
      shader.uniforms.uAlbedo = { value: textures.albedo }
      shader.uniforms.uNormal = { value: textures.normal }
      shader.uniforms.uWeather = look.weather
      shader.uniforms.uSky = look.sky
      Object.assign(shader.uniforms, night, archUniforms)
      injectVertex(shader)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + ARCH_GLSL_PARS + '\n' + GLSL_COMMON + GLSL_SHADE)
        .replace('#include <color_fragment>', 'diffuseColor = bShade();')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bGlow(diffuseColor.rgb);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = bRough();')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = bMetal();')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
{
  float ns = bNStrength() * uArchNormalStr * bArchFade;
  if (ns > 0.005) {
    vec3 nTex;
    vec2 nUv = vBUv;
    if (bArchL >= 0.0) {
      nUv = bArchUv;
      vec4 nSamp = texture(uArchNormal, vec3(nUv, bArchL));
      nTex = nSamp.xyz * 2.0 - 1.0;
      float microFade = bArchFade * (1.0 - smoothstep(0.0, uArchFadeStart, length(vViewPosition))) * uArchMicroStr;
      if (microFade > 0.005) {
        nTex.xy += vec2(dFdx(nSamp.a), dFdy(nSamp.a)) * microFade * 14.0;
      }
    } else {
      nTex = texture(uNormal, vec3(vBUv, bLayer(floor(vBPart + 0.5)))).xyz * 2.0 - 1.0;
    }
    vec3 wN = bPerturb(normalize(vBWNormal), vBWorld, nUv, nTex, ns);
    normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
  }
}`,
        )
    })
    registerArchSync(m)
    return m
  }

  const wall = makeWall(false)
  const cutout = makeWall(true)

  // alpha-tested shadow depth for grilles so railings cast bar shadows, not solid slabs
  const cutoutDepth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, alphaTest: 0.45 })
  cutoutDepth.onBeforeCompile = (shader) => {
    shader.uniforms.uAlbedo = { value: textures.albedo }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBUv = uv;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2DArray uAlbedo;\nvarying vec2 vBUv;`)
      .replace('#include <map_fragment>', `#include <map_fragment>\ndiffuseColor.a = texture(uAlbedo, vec3(vBUv, ${LAYER.grille.toFixed(1)})).a;`)
  }
  cutoutDepth.customProgramCacheKey = () => 'bld-cutout-depth-v1'

  // far LOD: one box per building, window grid + world-locked weathering in shader
  const far = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, vertexColors: true })
  attachHotCompile('architecture', far, 'bld-far-v3', (shader) => {
    shader.uniforms.uWeather = look.weather
    Object.assign(shader.uniforms, night, archUniforms)
    injectVertex(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + ARCH_GLSL_PARS + '\n' + GLSL_FAR)
      .replace('#include <color_fragment>', 'diffuseColor = fShade();')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = archComputeRough(0.90, fArchW, 0.0);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fGlow();')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
  })
  registerArchSync(far)

  return {
    wall,
    cutout,
    cutoutDepth,
    far,
    textures,
    look,
    setWeather(v: number) {
      look.weather.value = v
    },
    setSky(c: T.ColorRepresentation) {
      look.sky.value.set(c)
    },
    setSunDir(v: T.Vector3) {
      look.sunDir.value.copy(v)
    },
    dispose() {
      wall.dispose()
      cutout.dispose()
      cutoutDepth.dispose()
      far.dispose()
      textures.albedo.dispose()
      textures.normal.dispose()
    },
  }
}
