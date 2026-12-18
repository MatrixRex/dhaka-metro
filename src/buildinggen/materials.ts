// Shared building materials. A handful of MeshStandardMaterial instances (wall, cutout grilles,
// far box) get custom GLSL injected so every building and every part shares one material and
// batched geometry needs very few draw calls.
//
// Per-vertex inputs:
//   color  albedo tint (linear)            aPart  part id (see geom.PART)
//   aAO    baked occlusion 0..1            aSeed  per-part random (curtain / lit room / grille hue)
//   aExtra (aspect for glass, under-sill rain-stain weight)
import * as T from 'three'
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
float bLayer(float p) {
  if (p < 0.5) return ${LAYER.plaster.toFixed(1)};
  if (p < 1.5) return ${LAYER.concrete.toFixed(1)};
  if (p < 2.5) return ${LAYER.paint.toFixed(1)};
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
    // wardrobe / picture silhouette on the back wall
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
  // half-drawn curtains at the window edges
  float curtainW = mix(0.06, 0.36, h2);
  float side = uv.x < curtainW ? uv.x / curtainW : (uv.x > 1.0 - curtainW ? (1.0 - uv.x) / curtainW : 0.0);
  float folds = 0.78 + 0.22 * sin(uv.x * 95.0 + h3 * 20.0);
  vec3 curtainC = mix(vec3(0.52, 0.46, 0.36), vec3(0.34, 0.4, 0.48), h3);
  curtainC = mix(curtainC, vec3(0.46, 0.3, 0.28), step(0.72, h1));
  float cv = smoothstep(0.0, 0.06, side) * step(0.001, side);
  col = mix(col, curtainC * folds, cv * 0.95);
  // lit vs dark rooms
  float lit = step(0.74, h3);
  vec3 tint = mix(vec3(0.5, 0.58, 0.74), vec3(1.05, 0.88, 0.6), lit);
  col *= shade * tint;
  // glass sheen (kept subtle so windows read as dark glass, not sky panels)
  float fres = pow(1.0 - clamp(dz, 0.0, 1.0), 5.0);
  col = mix(col * 0.62, uSky * 0.72, fres * 0.32 + 0.052);
  // A tinted shop or office pane reflects the horizon and the opposing roof line.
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
  // painted frame for the flat LOD (no frame geometry there)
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
  // The room behind shows through, so a lit pane is not a flat card.
  float room = 0.55 + 1.3 * dot(albedo, vec3(0.33));
  return tint * (0.45 + 0.65 * bHash(vBSeed * 2.31 + 0.4)) * room * uWindows * 0.75;
}

vec4 bShade() {
  vec3 wp = vBWorld + uOffset;
  float part = floor(vBPart + 0.5);
  vec4 result = vec4(vBColor.rgb * 0.65, 1.0);
  if (part == 3.0 || part == 12.0 || part == 16.0) {
    float aspect = vBExtra.x > 0.01 ? vBExtra.x : 1.0;
    vec3 c = bInterior(vBUv, vBWorld, normalize(vBWNormal), aspect, vBSeed, part == 12.0 ? 1.0 : 0.0);
    result = vec4(c * mix(0.65, 1.0, vBAO), 1.0);
  } else if (part != 14.0) {
    float layer = bLayer(part);
    vec4 tex = texture(uAlbedo, vec3(vBUv, layer));
    vec3 texC = pow(tex.rgb, vec3(2.2));
    vec3 base = texC * vBColor;
    if (part == 7.0) base = mix(base, vec3(0.52, 0.45, 0.38), smoothstep(0.93, 1.0, tex.r) * 0.72);
    vec3 N = normalize(vBWNormal);
    float upf = smoothstep(0.45, 0.9, N.y);
    float w = uWeather;

    // baked occlusion darkens + tints slightly warm
    float ao = clamp(vBAO, 0.0, 1.0);
    float occl = 1.0 - ao;
    base *= mix(1.0, ao, 0.9) * mix(vec3(1.0), vec3(1.05, 1.0, 0.92), occl * 0.6);

    // Project masks along the wall tangent. Height is in metres above the building base.
    float along = dot(wp.xz, vec2(N.z, -N.x));
    vec2 p = mix(vec2(along, wp.y), wp.xz, abs(N.y));
    vec2 offset = vec2(fract(vBSeed * 0.713), fract(vBSeed * 0.371));
    vec3 stains = texture(uAlbedo, vec3(p / vec2(6.5, 5.2) + offset, ${LAYER.wear.toFixed(1)})).rgb;
    vec3 rain = texture(uAlbedo, vec3(p / vec2(3.2, 7.5) + 0.41 + offset, ${LAYER.wear.toFixed(1)})).rgb;
    float blotch = stains.g * 0.74 + rain.g * 0.32;
    float vertical = 1.0 - abs(N.y);
    float run = (rain.r + stains.r * 0.45) * vertical * (0.55 + 2.6 * vBExtra.y + 1.5 * occl);
    float feet = (1.0 - smoothstep(0.05, 1.25 + blotch, wp.y)) * (0.32 + 2.5 * stains.b);
    float grime = clamp(blotch * (0.58 + occl) + run + feet + stains.b, 0.0, 0.85);
    base *= 1.0 - w * grime * vec3(0.87, 0.92, 0.96);
    if (part == 0.0 || part == 2.0 || part == 15.0) {
      float chip = smoothstep(0.51, 0.67, blotch + rain.b * 0.6 + occl * 0.27);
      vec3 under = texture(uAlbedo, vec3(vBUv * 1.37, ${LAYER.concrete.toFixed(1)})).rgb;
      base = mix(base, under * vec3(0.36, 0.32, 0.28), chip * w);
    }

    // dust / sun bleach on upward faces
    base = mix(base, base * vec3(1.09, 1.06, 0.99), upf * 0.5);
    // Dust lies thickest on the crown and thins toward the edges (aExtra.x: 1 crown, 0 edge).
    if (part == 19.0) {
      float patchy = bNoise(wp.xz * 0.9) * 0.65 + bNoise(wp.xz * 4.3) * 0.35;
      float crown = smoothstep(0.0, 1.0, vBExtra.x);
      float cover = mix(0.08, 0.95, crown) * (0.8 + 0.4 * patchy) * (0.55 + 0.45 * w) * step(0.0, N.y);
      vec3 dust = mix(vec3(0.23, 0.18, 0.125), vec3(0.4, 0.33, 0.235), patchy) * (0.8 + 0.25 * tex.r);
      base = mix(base, dust, clamp(cover, 0.0, 0.96));
    }
    result = vec4(base, tex.a);
  }
  return result;
}

float bRough() {
  float p = floor(vBPart + 0.5);
  if (p == 16.0) return 0.16;
  if (p == 19.0) return mix(0.55, 0.97, vBExtra.x);
  float r = 0.9;
  if (p > 0.5 && p < 1.5) r = 0.93;
  else if (p > 1.5 && p < 2.5) r = 0.62;
  else if (p > 2.5 && p < 3.5) r = 0.1;
  else if (p > 3.5 && p < 4.5) r = 0.5;
  else if (p > 4.5 && p < 5.5) r = 0.58;
  else if (p > 5.5 && p < 6.5) r = 0.55;
  else if (p > 6.5 && p < 7.5) r = 0.92;
  else if (p > 7.5 && p < 8.5) r = 0.32;
  else if (p > 8.5 && p < 9.5) r = 0.5;
  else if (p > 9.5 && p < 10.5) r = 0.72;
  else if (p > 10.5 && p < 11.5) r = 0.55;
  else if (p > 11.5 && p < 12.5) r = 0.08;
  else if (p > 12.5 && p < 13.5) r = 0.5;
  vec3 wp = vBWorld + uOffset;
  float g = bNoise(wp.xz * 1.3 + wp.y * 0.7);
  return clamp(r + (g - 0.5) * 0.2 * uWeather, 0.04, 1.0);
}

float bMetal() {
  float p = floor(vBPart + 0.5);
  return (p > 3.5 && p < 4.5) || (p > 8.5 && p < 9.5) || (p > 4.5 && p < 5.5) ? 0.22 : 0.0;
}

float bNStrength() {
  float p = floor(vBPart + 0.5);
  if (p > 0.5 && p < 1.5) return 0.6;
  if (p > 6.5 && p < 7.5) return 0.75;
  if (p > 4.5 && p < 5.5) return 0.8;
  if (p > 8.5 && p < 9.5) return 0.7;
  if (p > 3.5 && p < 4.5) return 0.4;
  if (p > 2.5 && p < 3.5) return 0.0;
  if (p > 11.5 && p < 13.5) return 0.0;
  if (p == 17.0 || p == 18.0) return 0.4;
  if (p == 19.0) return 1.0;
  if (p > 13.5) return 0.0;
  if (p > 5.5 && p < 6.5) return 0.25;
  return 0.38;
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
  vec3 wn = normalize(T * (invmax * nTex.x * strength) + B * (invmax * nTex.y * strength) + N * max(nTex.z, 0.05));
  return wn;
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
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n' + GLSL_VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + GLSL_VERT_BODY)
}

const GLSL_FAR = /* glsl */ `
uniform sampler2DArray uAlbedo;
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
float fHash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash2(i), fHash2(i + vec2(1.0, 0.0)), f.x), mix(fHash2(i + vec2(0.0, 1.0)), fHash2(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec4 fShade() {
  vec3 N = normalize(vBWNormal);
  float tex = pow(texture(uAlbedo, vec3(vBUv, ${LAYER.paint.toFixed(1)})).rgb.r, 2.2) * 0.78;
  vec3 base = vBColor * tex;
  float y = vBWorld.y + uOffset.y;
  float height = vBExtra.y;
  if (N.y > 0.6) {
    // roof: dust-grey, slightly darker than walls
    base = mix(base, vec3(0.34, 0.32, 0.29), 0.72);
  } else {
    float hcol = vBUv.x * 1.6;
    float bay = 3.3;
    float floorH = vBExtra.x;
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
    // frame band around the window
    float fr = step(0.24, fu) * step(fu, 0.76) * step(0.27, fv) * step(fv, 0.81) * open - win;
    base = mix(base, vec3(0.52, 0.52, 0.5), clamp(fr, 0.0, 1.0) * 0.55);
    base = mix(base, glassC, win);
    if (vBPart >= 4.2 && open > 0.5) {
      float mullion = step(0.93, fract(cu * 3.0));
      base = mix(base, vec3(0.04, 0.18, 0.21) * (1.0 - 0.45 * mullion), step(fv, 0.72));
    }
    // floor slab shadow line
    float slab = step(fv, 0.045) * open;
    base *= 1.0 - slab * 0.3;
    // parapet band on top
    if (y < vBPart) base = mix(vec3(0.09, 0.11, 0.13), vBColor * 0.38, step(vBPart - 0.82, y));
    base *= mix(0.8, 1.0, step(0.12, height - y));
    // grime streaks + base dirt
    float n1 = fNoise(vec2(hcol * 0.9, y * 0.07));
    base *= mix(1.0, 0.78 + 0.36 * n1, uWeather * 0.85);
    base *= mix(0.62, 1.0, smoothstep(0.0, 7.0, y));
  }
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
  const night = {
    uWindows: options.windows ?? { value: 0 },
    uLitFraction: options.litFraction ?? { value: 0.35 },
    uOffset: options.offset ?? { value: new T.Vector3() },
  }
  if (renderer) {
    const gl = renderer.getContext()
    const maxAniso = renderer.capabilities.getMaxAnisotropy()
    setTextureAnisotropy(textures, Math.min(8, maxAniso))
    void gl
  }
  const look: BuildingLook = {
    weather: { value: 0.6 },
    sky: { value: new T.Color(0x9fb8d0) },
    sunDir: { value: new T.Vector3(0.5, 0.7, 0.4).normalize() },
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
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uAlbedo = { value: textures.albedo }
      shader.uniforms.uNormal = { value: textures.normal }
      shader.uniforms.uWeather = look.weather
      shader.uniforms.uSky = look.sky
      Object.assign(shader.uniforms, night)
      injectVertex(shader)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + GLSL_COMMON + GLSL_SHADE)
        .replace('#include <color_fragment>', 'diffuseColor = bShade();')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bGlow(diffuseColor.rgb);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = bRough();')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = bMetal();')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
{
  float ns = bNStrength();
  if (ns > 0.001) {
    vec3 nTex = texture(uNormal, vec3(vBUv, bLayer(floor(vBPart + 0.5)))).xyz * 2.0 - 1.0;
    vec3 wN = bPerturb(normalize(vBWNormal), vBWorld, vBUv, nTex, ns);
    normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
  }
}`,
        )
    }
    m.customProgramCacheKey = () => (cutout ? 'bld-wall-cutout-v3' : 'bld-wall-v3')
    return m
  }

  const wall = makeWall(false)
  const cutout = makeWall(true)

  // alpha-tested shadow depth for grilles so railings cast bar shadows, not solid slabs
  const cutoutDepth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, alphaTest: 0.45 })
  cutoutDepth.onBeforeCompile = (shader) => {
    shader.uniforms.uAlbedo = { value: textures.albedo }
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vBUv;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBUv = uv;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2DArray uAlbedo;\nvarying vec2 vBUv;`)
      .replace('#include <map_fragment>', `#include <map_fragment>\ndiffuseColor.a = texture(uAlbedo, vec3(vBUv, ${LAYER.grille.toFixed(1)})).a;`)
  }
  cutoutDepth.customProgramCacheKey = () => 'bld-cutout-depth-v1'

  // far LOD: one box per building, window grid + grime drawn procedurally
  const far = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, vertexColors: true })
  far.onBeforeCompile = (shader) => {
    shader.uniforms.uAlbedo = { value: textures.albedo }
    shader.uniforms.uWeather = look.weather
    Object.assign(shader.uniforms, night)
    injectVertex(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_FAR)
      .replace('#include <color_fragment>', 'diffuseColor = fShade();')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fGlow();')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
  }
  far.customProgramCacheKey = () => 'bld-far-v1'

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
