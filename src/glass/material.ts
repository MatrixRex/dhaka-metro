// The master shader for architectural glass. Opaque: it reflects the sky (envSky) with a
// made-up city below the horizon, and draws pane lines, grime and the rooms behind in the
// shader, from world position and normal alone. See Docs/Systems/glass.md.
import * as T from 'three'
import { atmosphere, ATMOSPHERE_GLSL } from '../env/atmosphere'
import { envNoise } from '../env/noise'
import { night } from '../nightlight'
import { registerLiveObject } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import { attachHotCompile, reloadShaderScope } from '../editor/shader-hot'
import type { GlassParams } from '../editor/schemas'
import glassDefaults from './params.json' with { type: 'json' }

const defaultGlassColor = new T.Color(glassDefaults.color)
const _tmpGlassColor = new T.Color()

/**
 * Applies tint color to a glass material. Non-vertex-colored meshes tint via
 * `material.color` (keeping `uGlassColor` white). Vertex-colored landmark meshes
 * keep `material.color` white and multiply by targetLinear/defaultLinear so the
 * default `#6f8f9c` setting is pixel-identical while still shifting hue/value live.
 */
function applyGlassColor(
  mat: T.MeshStandardMaterial,
  colorHex: string,
  hasVertexColors: boolean,
  uGlassColor: T.Color,
) {
  if (!hasVertexColors) {
    mat.color.set(colorHex)
    uGlassColor.setRGB(1, 1, 1)
    return
  }
  mat.color.setHex(0xffffff)
  _tmpGlassColor.set(colorHex)
  const ratio = (v: number, d: number) => T.MathUtils.clamp(v / Math.max(d, 0.01), 0.05, 4)
  uGlassColor.setRGB(
    ratio(_tmpGlassColor.r, defaultGlassColor.r),
    ratio(_tmpGlassColor.g, defaultGlassColor.g),
    ratio(_tmpGlassColor.b, defaultGlassColor.b),
  )
}

export function compileGlass(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
      uniform vec3 uOrigin;
      varying vec3 vGlassLocal;
      varying vec3 vGlassRender;
      varying vec3 vGlassNormal;
      flat varying vec3 vGlassSite;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      {
        mat4 toWorld = modelMatrix;
        #ifdef USE_BATCHING
          toWorld = toWorld * batchingMatrix;
        #endif
        #ifdef USE_INSTANCING
          toWorld = toWorld * instanceMatrix;
        #endif
        // Turned and scaled but not moved: small numbers, so the pane lines hold still.
        vGlassLocal = mat3(toWorld) * transformed;
        vGlassRender = (toWorld * vec4(transformed, 1.0)).xyz;
        vGlassNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        vGlassSite = floor(toWorld[3].xyz + uOrigin + 0.5);
      }`,
    )
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + ATMOSPHERE_GLSL + PARS)
    .replace('#include <normal_fragment_maps>', SURFACE)
    .replace('#include <opaque_fragment>', COMPOSE + '\n#include <opaque_fragment>')
}

export type GlassOptions = {
  /** Tint, where the geometry has no vertex colours. */
  color?: T.ColorRepresentation
  vertexColors?: boolean
  /** Reflection seen head on; 0.04 is plain glass, 0.3 a mirror-coated tower. */
  reflectivity?: number
  /** How far the tint colours what is reflected, 0 to 1. */
  tint?: number
  /** Sharpness of the sun's glint. */
  roughness?: number
  /** Width and height of a pane in metres; null for unbroken glass. */
  pane?: [number, number] | null
  /** Width of the frame between panes, in metres. */
  mullion?: number
  mullionColor?: T.ColorRepresentation
  /** Unevenness of the panes: 0 is a perfect mirror. */
  waviness?: number
  dirt?: number
  /** Rooms behind the glass: width, height and depth in metres. */
  interior?: false | { room?: [number, number]; depth?: number }
}

export function createGlassMaterial(options: GlassOptions = {}) {
  const {
    color = glassDefaults.color,
    vertexColors = false,
    reflectivity = glassDefaults.reflectivity,
    tint = glassDefaults.tint,
    roughness = glassDefaults.roughness,
    pane = [glassDefaults.paneW, glassDefaults.paneH],
    mullion = glassDefaults.mullion,
    mullionColor = glassDefaults.mullionColor,
    waviness = glassDefaults.waviness,
    dirt = glassDefaults.dirt,
    interior = false,
  } = options
  const room = interior ? (interior.room ?? [(pane?.[0] ?? glassDefaults.paneW) * 2, pane?.[1] ?? glassDefaults.paneH]) : [0, 0]
  const uGlassColor = new T.Color(1, 1, 1)
  const uniforms = {
    uGlassNoise: { value: envNoise() },
    uGlassF0: { value: reflectivity },
    uGlassTint: { value: tint },
    uGlassRough: { value: roughness },
    uGlassPane: { value: new T.Vector2(...(pane ?? [0, 0])) },
    uGlassMullion: { value: mullion },
    uGlassMullionColor: { value: new T.Color(mullionColor) },
    uGlassWave: { value: waviness },
    uGlassDirt: { value: dirt },
    /** Width 0 leaves the rooms out. */
    uGlassRoom: { value: new T.Vector3(room[0], room[1], (interior ? interior.depth : undefined) ?? glassDefaults.interiorDepth) },
    uGlassColor: { value: uGlassColor },
  }
  const material = new T.MeshStandardMaterial({ color: vertexColors ? 0xffffff : color, vertexColors, metalness: 0 })
  material.name = 'glass'
  material.userData.uniforms = uniforms
  material.userData.vertexColors = vertexColors
  material.userData.hasPane = pane !== null
  if (vertexColors && options.color !== undefined) {
    applyGlassColor(material, new T.Color(options.color).getStyle(), true, uGlassColor)
  }
  attachHotCompile('glass', material, 'glass', compileGlass)
  // Bind each material's own uniforms before running the shared hot-reloadable shader transform.
  const hotCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, atmosphere, night, uniforms)
    hotCompile(shader, renderer)
  }
  // Skip the synchronous initial push so explicit per-instance options stay intact at startup.
  let initialized = false
  registerLiveObject('glass', material, (mat, p: GlassParams) => {
    if (!initialized) {
      initialized = true
      return
    }
    const u = mat.userData.uniforms as typeof uniforms
    u.uGlassF0.value = p.reflectivity
    u.uGlassTint.value = p.tint
    u.uGlassRough.value = p.roughness
    if (mat.userData.hasPane) u.uGlassPane.value.set(p.paneW, p.paneH)
    u.uGlassMullion.value = p.mullion
    u.uGlassMullionColor.value.set(p.mullionColor)
    u.uGlassWave.value = p.waviness
    u.uGlassDirt.value = p.dirt
    u.uGlassRoom.value.z = p.interiorDepth
    applyGlassColor(mat, p.color, Boolean(mat.userData.vertexColors), u.uGlassColor.value)
  })
  return material
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('glass', m))
  import.meta.hot.accept((mod) => {
    if (mod?.compileGlass) reloadShaderScope('glass', mod.compileGlass)
  })
}

const PARS = /* glsl */ `
uniform sampler2D uGlassNoise;
uniform float uGlassF0, uGlassTint, uGlassRough, uGlassMullion, uGlassWave, uGlassDirt;
uniform vec2 uGlassPane;
uniform vec3 uGlassMullionColor, uGlassRoom, uGlassColor;
uniform float uWindows, uLitFraction;
varying vec3 vGlassLocal;
varying vec3 vGlassRender;
varying vec3 vGlassNormal;
flat varying vec3 vGlassSite;

// Integer hash: sine hashes break up far from the origin.
vec4 glassHash(vec2 cell, int seed) {
  uvec3 v = uvec3(ivec3(ivec2(cell), seed + int(vGlassSite.x) * 31 + int(vGlassSite.z) * 17));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec4(vec3(v >> 8u), float((v.x ^ v.y) >> 8u)) * (1.0 / 16777216.0);
}

/** Share of a pixel w wide at x covered by lines of the given width at every whole period. */
float glassLines(float x, float period, float width, float w) {
  w = max(w, 1e-4);
  float a = x + 0.5 * width - 0.5 * w, b = a + w;
  float ia = floor(a / period) * width + min(mod(a, period), width);
  float ib = floor(b / period) * width + min(mod(b, period), width);
  return clamp((ib - ia) / w, 0.0, 1.0);
}

/** What a mirror pointed along dir sees: the sky, and a city standing on the horizon. */
vec3 glassOutside(vec3 dir, float blur) {
  vec3 sky = envSky(vec3(dir.x, max(dir.y, 0.0), dir.z));
  float flat_ = max(length(dir.xz), 0.05);
  float e = dir.y / flat_;
  float turn = atan(dir.z, dir.x) * 0.15915494 + 0.5;
  float soft = clamp(fwidth(dir.y) / flat_, 0.002, 0.08) + blur * 0.05;
  if (e > 0.24 + soft) return sky;
  vec3 ground = uGroundColor;
  float spread = fwidth(dir.x) + fwidth(dir.z);
  vec3 colour = sky;
  float lights = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float count = layer == 0 ? 150.0 : 46.0;
    float x = turn * count;
    vec4 h = glassHash(vec2(floor(x), float(layer)), 901);
    float top = layer == 0 ? 0.015 + 0.085 * h.x * h.x : -0.035 + 0.2 * h.x * h.x * h.x;
    // Too many columns to a pixel: settle on their average outline.
    float fine = clamp(1.5 - spread * count * 0.16, 0.0, 1.0);
    top = mix(layer == 0 ? 0.043 : 0.015, top, fine);
    float cover = 1.0 - smoothstep(top - soft, top + soft, e);
    // Plaster, brick and grey blocks, in the light the ground is in.
    vec3 paint = h.y < 0.5 ? vec3(1.5, 1.45, 1.35) : h.y < 0.75 ? vec3(1.35, 0.85, 0.65) : vec3(0.8, 0.9, 1.0);
    vec3 wall = ground * mix(vec3(1.2), paint * (0.6 + 0.8 * h.z), fine);
    float floors = abs(fract(e * (layer == 0 ? 130.0 : 70.0)) - 0.5);
    float bays = abs(fract(x * 4.0) - 0.5);
    float detail = fine * clamp(1.0 - soft * 140.0, 0.0, 1.0);
    wall *= 1.0 - 0.45 * detail * step(floors, 0.22) * step(bays, 0.3);
    wall = mix(wall, uHorizon, layer == 0 ? 0.55 : 0.22);
    colour = mix(colour, wall, cover);
    lights *= 1.0 - cover;
    vec4 k = glassHash(vec2(floor(x * 4.0), floor(e * (layer == 0 ? 130.0 : 70.0))), 907 + layer);
    lights += cover * mix(0.02, step(0.86, k.x) * step(floors, 0.18) * step(bays, 0.2), detail);
  }
  // Trees and the street below.
  vec2 at = vec2(turn * 9.0, e * 1.3);
  vec4 n = textureLod(uGlassNoise, at, 1.0 + blur * 3.0);
  float trees = 1.0 - smoothstep(-soft, soft, e - (n.g - 0.66) * 0.08 - (n.a - 0.5) * 0.022);
  colour = mix(colour, ground * vec3(0.45, 0.68, 0.32) * (0.5 + n.b), trees);
  lights *= 1.0 - trees;
  float street = smoothstep(-0.07, -0.2, e);
  colour = mix(colour, ground * (0.55 + 0.9 * textureLod(uGlassNoise, at * vec2(0.5, 0.35), 2.0).r), street);
  lights += street * 0.02;
  return colour + uWindows * lights * vec3(1.0, 0.62, 0.28) * 0.5;
}

/** The light from the room behind, seen along the ray (x along the wall, y up, z inwards). */
vec3 glassRoom(vec2 at, vec3 ray, float footprint) {
  vec3 size = uGlassRoom;
  vec2 cell = floor(at / size.xy);
  vec3 from = vec3(at - cell * size.xy, 0.0);
  vec4 h = glassHash(cell, 101), k = glassHash(cell, 211);
  float lit = step(h.x, uLitFraction);
  vec3 lamp = h.y < 0.45 ? vec3(1.0, 0.56, 0.24) : h.y < 0.75 ? vec3(1.0, 0.78, 0.5) : vec3(0.66, 0.82, 1.0);
  // Outside is far brighter than any room by day.
  float day = dot(uHorizon, vec3(0.2126, 0.7152, 0.0722)) * 0.07 * uDaylight + 0.003;
  float power = uWindows * (0.45 + 0.75 * h.z);
  vec3 wall = mix(vec3(0.55, 0.47, 0.36), vec3(0.3, 0.4, 0.42), h.w);
  vec3 mean = wall * (day * 0.6 + lit * lamp * power * 0.55);

  vec3 far = wall * day * 0.6 + uLitFraction * vec3(1.0, 0.72, 0.45) * uWindows * 0.3;
  float whole = smoothstep(0.35, 0.9, footprint / size.x);
  float detail = 1.0 - smoothstep(0.03, 0.14, footprint / size.x);
  if (detail <= 0.0) return mix(mean, far, whole);

  vec3 inv = 1.0 / max(abs(ray), vec3(1e-4));
  vec3 reach = vec3(ray.x > 0.0 ? size.x - from.x : from.x, ray.y > 0.0 ? size.y - from.y : from.y, size.z) * inv;
  float t = min(min(reach.x, reach.y), reach.z);
  vec3 hit = from + ray * t;
  vec2 q = hit.xy / size.xy;
  float deep = hit.z / size.z;
  vec3 albedo = wall;
  float glow = 0.0;
  if (t == reach.y) {
    albedo = ray.y > 0.0 ? vec3(0.6) : vec3(0.16, 0.11, 0.08);
    // A lamp panel in the ceiling.
    if (ray.y > 0.0) glow = step(abs(q.x - 0.5), 0.16) * step(abs(deep - 0.45), 0.12);
  } else if (t == reach.x) {
    albedo *= 0.8;
  } else {
    // A door and a cupboard or two against the back wall.
    albedo *= 1.0 - 0.6 * step(abs(q.x - 0.2 - 0.6 * k.x), 0.09) * step(q.y, 0.68);
    albedo *= 1.0 - 0.45 * step(abs(q.x - 0.15 - 0.7 * k.y), 0.16) * step(q.y, 0.3 + 0.15 * k.z);
  }
  // Desks halfway in.
  float td = size.z * (0.4 + 0.25 * k.w) * inv.z;
  vec3 mid = from + ray * td;
  if (td < t && mid.y < 0.95 && fract(mid.x / 1.6 + k.x) < 0.6) {
    albedo = vec3(0.11, 0.085, 0.07);
    deep = mid.z / size.z;
    glow = 0.0;
  }
  vec3 light = vec3(day * (1.0 - 0.7 * deep)) + lit * lamp * power * (0.5 + 0.5 * q.y) * (1.0 - 0.3 * deep);
  vec3 c = albedo * light + glow * (lit * lamp * power * 2.2 + day * 0.3);
  // Blinds drawn part of the way, right behind the glass.
  float drop = k.y < 0.55 ? 0.15 + 0.6 * k.z : 0.0;
  if (from.y > size.y * (1.0 - drop)) {
    float slat = 0.85 + 0.15 * sin(from.y * 60.0);
    c = vec3(0.55, 0.53, 0.46) * slat * (day + lit * lamp * power * 0.45);
  }
  return mix(mix(mean, c, detail), far, whole);
}
`

// Where on the facade this pixel is, how rough, dirty and uneven the glass is there.
const SURFACE = /* glsl */ `
vec3 glassShade = diffuseColor.rgb * uGlassColor;
vec3 glassAlong, glassFace;
vec2 glassAt;
float glassFrame = 0.0, glassDust = 0.0, glassUpright;
{
  vec3 smoothed = normalize(vGlassNormal);
  vec3 face = normalize(cross(dFdx(vGlassRender), dFdy(vGlassRender)));
  if (dot(face, smoothed) < 0.0) face = -face;
  // Flat walls take the vertex normal, which is exact; facets of curved ones their own.
  if (dot(face, smoothed) > 0.999999) face = smoothed;
  glassFace = face;
  glassUpright = step(abs(face.y), 0.7);
  float level_ = max(length(face.xz), 1e-4);
  glassAlong = vec3(face.z, 0.0, -face.x) / level_;
  if (glassUpright < 0.5) glassAlong = vec3(1.0, 0.0, 0.0);
  // Metres along the wall and up it.
  glassAt = glassUpright > 0.5
    ? vec2(abs(face.z) * 1.03 >= abs(face.x) ? vGlassLocal.x * level_ / face.z : -vGlassLocal.z * level_ / face.x, vGlassLocal.y)
    : vGlassLocal.xz;
  vec2 width = fwidth(vGlassLocal.xz);
  vec2 px = vec2(max(length(width), 1e-4), max(fwidth(vGlassLocal.y), 1e-4));
  // fwidth of glassAt itself jumps between facets.
  if (glassUpright < 0.5) px = max(width, vec2(1e-4));

  vec2 pane = uGlassPane;
  float paned = step(0.01, pane.x) * glassUpright;
  vec3 bend = vec3(0.0);
  float within = 0.5;
  if (paned > 0.5) {
    vec2 cell = floor(glassAt / pane);
    vec2 f = glassAt / pane - cell - 0.5;
    within = f.y + 0.5;
    vec4 h = glassHash(cell, 7);
    // Each sheet sits a little askew and bows a little.
    float calm = 1.0 - smoothstep(0.2, 0.6, max(px.x / pane.x, px.y / pane.y));
    vec2 tilt = (h.xy - 0.5) * 0.022 + (h.zw - 0.35) * f * 0.03;
    bend = (glassAlong * tilt.x + vec3(0.0, tilt.y, 0.0)) * calm;
    float a = glassLines(glassAt.x, pane.x, uGlassMullion, px.x);
    float b = glassLines(glassAt.y, pane.y, uGlassMullion, px.y);
    glassFrame = a + b - a * b;
  }
  vec2 gx = vec2(px.x, 0.0), gy = vec2(0.0, px.y);
  vec2 ripple = textureGrad(uGlassNoise, glassAt / 9.0, gx / 9.0, gy / 9.0).rg - 0.5;
  bend += (glassAlong * ripple.x + vec3(0.0, ripple.y, 0.0)) * 0.012;
  normal = normalize(normal + (viewMatrix * vec4(bend * uGlassWave, 0.0)).xyz);

  // Grime in broad patches, and streaks the rain has drawn down from the frames.
  float broad = textureGrad(uGlassNoise, glassAt / 11.0, gx / 11.0, gy / 11.0).r;
  float streak = textureGrad(uGlassNoise, glassAt / vec2(2.3, 23.0), gx / vec2(2.3, 23.0), gy / vec2(2.3, 23.0)).b;
  glassDust = smoothstep(0.4, 0.95, broad) * 0.55
    + smoothstep(0.55, 0.85, streak) * (0.25 + 0.75 * within) * glassUpright * 0.55;
  glassDust = clamp(glassDust * uGlassDirt, 0.0, 1.0);

  float strongest = max(max(glassShade.r, glassShade.g), max(glassShade.b, 0.05));
  diffuseColor.rgb = glassShade * 0.12;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.26, 0.2), glassDust * 0.25);
  diffuseColor.rgb = mix(diffuseColor.rgb, uGlassMullionColor, glassFrame);
  glassShade /= strongest;
  roughnessFactor = mix(uGlassRough + 0.35 * glassDust, 0.55, glassFrame);
}
`

// The reflection and the room, added on top of what the lights have done.
const COMPOSE = /* glsl */ `
{
  vec3 toEye = normalize(cameraPosition - vGlassRender);
  vec3 wavy = inverseTransformDirection(normal, viewMatrix);
  float facing = clamp(dot(wavy, toEye), 0.0, 1.0);
  float fresnel = uGlassF0 + (1.0 - uGlassF0) * pow(1.0 - facing, 5.0);
  vec3 mirrored = reflect(-toEye, wavy);
  vec3 outside = glassOutside(mirrored, glassDust);
  vec3 coat = mix(vec3(1.0), glassShade, uGlassTint * (1.0 - fresnel));
  float clean = (1.0 - glassFrame) * (1.0 - 0.6 * glassDust);
  vec3 added = outside * coat * fresnel * clean;
  if (uGlassRoom.x > 0.0 && glassUpright > 0.5) {
    float into = dot(toEye, glassFace);
    vec3 ray = vec3(-dot(toEye, glassAlong), -toEye.y, max(into, 0.05));
    vec2 width = fwidth(vGlassLocal.xz);
    float footprint = max(length(width), fwidth(vGlassLocal.y));
    added += glassRoom(glassAt, ray, footprint) * mix(vec3(1.0), glassShade, 0.5) * (1.0 - fresnel) * clean;
  }
  outgoingLight = outgoingLight * (1.0 - fresnel * clean) + added;
}
`
