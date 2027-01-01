// Shared station materials. One MeshStandardMaterial ("surface") draws every opaque part of
// every station: custom GLSL picks the texture layer, tile size, roughness and metalness from the
// per-vertex part id, adds weathering outdoors and the station's own lighting as shader terms
// (no real lights, as in src/nightlight.ts). Glass, signs and self-lit displays are three more.
// "move" is the surface material plus a vertex stage that animates escalator steps and clock
// hands from two shared uniforms, set once a frame by `setTime` (no per-object updates).
//
// Core architectural surfaces (concrete, brick, plaster, painted metal/steel/marking) use the
// shared 1K architecture master shader (src/architecture/material.ts) with world-locked
// weathering (atmosphere.uOrigin) and mask-driven roughness breakup.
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
import { withBevel } from '../bevel/shader'
import { registerLiveObject } from '../editor/live'
import { attachHotCompile } from '../editor/shader-hot'
import type { ArchitectureParams } from '../editor/schemas'
import { createStationTextures, LAYER, type StationTextures } from './textures'
import type { MatKey } from './geom'

export interface StationLook {
  /** 0 day .. 1 full night: station lamps and backlit signs */
  night: { value: number }
  /** 0 clean .. 1 heavily weathered concrete */
  weather: { value: number }
  /** colour of the station lighting */
  lampColor: { value: T.Color }
  /** escalator chain travel within one step pitch (m), 0 .. STEP_PITCH */
  escShift: { value: number }
  /** clock hand angles (rad, clockwise from 12): hour, minute, second */
  hands: { value: T.Vector3 }
}

/** Escalator step pitch along the chain (m) and running speed (m/s). */
export const STEP_PITCH = 0.4
export const ESC_SPEED = 0.5

/** The materials one station's meshes wear. */
export type AtlasMaterials = Record<MatKey | 'surfaceBevel', T.Material>

export interface StationMaterials extends Record<MatKey, T.Material> {
  surface: T.MeshStandardMaterial
  /** `surface` with the bevel sub shader, for geometry run through bakeBevel() (Uttara North LOD0) */
  surfaceBevel: T.MeshStandardMaterial
  glass: T.MeshStandardMaterial
  sign: T.MeshStandardMaterial
  glow: T.MeshBasicMaterial
  move: T.MeshStandardMaterial
  look: StationLook
  textures: StationTextures
  setNight(v: number): void
  /** Seconds since midnight (any real number, may run on past 86400): turns clocks and escalators. */
  setTime(seconds: number): void
  setAtlas(t: T.Texture): void
  /** These materials with their own sign atlas: the sign and glow materials are cloned. */
  withAtlas(t: T.Texture): AtlasMaterials
  /** Frees what `withAtlas` cloned. */
  release(rec: AtlasMaterials): void
  dispose(): void
}

// part id → layer, tile (m), roughness, metalness, normal strength (order = PART in geom.ts)
const PARTS: [number, number, number, number, number][] = [
  [LAYER.concrete, 2.8, 0.91, 0, 0.85], // concrete (master shader)
  [LAYER.brick, 2.0, 0.89, 0, 1.15], // brick (master shader)
  [LAYER.granite, 1.2, 0.3, 0, 0.35], // granite
  [LAYER.tactile, 0.3, 0.62, 0, 0.9], // tactile
  [LAYER.guide, 0.3, 0.62, 0, 0.9], // guide
  [LAYER.corrugated, 1.0, 0.42, 0.25, 0.9], // roof (top)
  [LAYER.corrugated, 1.0, 0.6, 0.15, 0.8], // deck (soffit sheeting)
  [LAYER.brushed, 2.0, 0.28, 0.45, 0.45], // steel (master shader metal)
  [LAYER.paint, 2.0, 0.46, 0.05, 0.35], // paint (master shader metal)
  [LAYER.ceramic, 1.2, 0.2, 0, 0.6], // tile
  [LAYER.baffle, 1.2, 0.45, 0.4, 0.7], // baffle
  [LAYER.paver, 1.2, 0.92, 0, 0.7], // paver
  [LAYER.asphalt, 4.0, 0.95, 0, 0.5], // asphalt
  [LAYER.louvre, 1.0, 0.55, 0.2, 0.8], // louvre
  [LAYER.paint, 2.0, 0.8, 0, 0.1], // rubber
  [LAYER.grass, 3.0, 1.0, 0, 0.6], // grass
  [LAYER.paint, 2.0, 0.5, 0, 0], // lamp
  [LAYER.plaster, 2.4, 0.88, 0, 0.65], // plaster (master shader)
  [LAYER.paint, 2.0, 0.7, 0, 0.15], // marking (master shader metal)
  [LAYER.paint, 2.0, 0.9, 0, 0], // dark
  [LAYER.paint, 2.0, 0.1, 0.35, 0], // window
  [LAYER.corrugated, 1.0, 0.55, 0.04, 0.9], // sheet (painted, matt)
  [LAYER.paint, 2.0, 0.9, 0, 0], // skylight (self-lit by day)
  [LAYER.paint, 2.0, 0.38, 0.12, 0], // coated
  [LAYER.paint, 2.0, 0.5, 0.2, 0], // soffit
]

const arr = (i: number) => `float[${PARTS.length}](${PARTS.map((p) => p[i].toFixed(3)).join(', ')})`

const VERT_PARS = /* glsl */ `
#ifdef USE_INSTANCING
// which world axes this vertex's uv was projected from (instancing.ts UV_AXIS)
attribute float aAxis;
#endif
attribute float aPart;
attribute float aLit;
varying float vSPart;
varying float vSLit;
varying vec3 vSWorld;
varying vec3 vSNormal;
varying vec2 vSUv;
`
const VERT_BODY = /* glsl */ `
vSPart = aPart;
vSLit = aLit;
vSUv = uv;
vec4 sLocal = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
// a copy is only moved: its world-projected uv moves with it, as if written out in place
sLocal = instanceMatrix * sLocal;
vec3 sAt = instanceMatrix[3].xyz;
if (aAxis > 0.5) vSUv += aAxis < 1.5 ? sAt.xz : aAxis < 2.5 ? sAt.zy : sAt.xy;
#endif
vSWorld = (modelMatrix * sLocal).xyz;
vSNormal = normalize(mat3(modelMatrix) * objectNormal);
`

// Moving geometry (see Ctx.moving). Escalator steps ride a chain path in the escalator's frame.
const MOVE_PARS = /* glsl */ `
attribute vec4 aMoveA;
attribute vec4 aMoveB;
uniform float uEscShift;
uniform vec3 uHands;
vec2 mvPath(float s, float H) {
  float a2 = 2.0 * H;
  if (s < 1.2) return vec2(0.4 + s, 0.0);
  if (s < 1.2 + a2) { float u = s - 1.2; return vec2(1.6 + u * 0.8660254, u * 0.5); }
  return vec2(1.6 + H * 1.7320508 + (s - 1.2 - a2), H);
}
void mvApply(inout vec3 p, inout vec3 n) {
  int kind = int(aMoveA.x + 0.5);
  if (kind == 1) {
    float H = aMoveA.w;
    float S = ceil((2.4 + 2.0 * H) / ${STEP_PITCH.toFixed(2)} - 1e-3) * ${STEP_PITCH.toFixed(2)};
    float s = mod(aMoveA.y + aMoveA.z * uEscShift, S);
    vec2 q = mvPath(s, H);
    p += vec3(0.0, q.y, q.x);
  } else if (kind >= 2) {
    float a = kind == 2 ? uHands.x : kind == 3 ? uHands.y : uHands.z;
    float c = cos(a), sn = sin(a);
    p.xy = vec2(p.x * c + p.y * sn, -p.x * sn + p.y * c);
    n.xy = vec2(n.x * c + n.y * sn, -n.x * sn + n.y * c);
  }
  float cy = cos(aMoveB.w), sy = sin(aMoveB.w);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy) + aMoveB.xyz;
  n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);
}
`

const FRAG_PARS = /* glsl */ `
uniform sampler2DArray uAlbedo;
uniform sampler2DArray uNormal;
uniform float uNight;
uniform float uWeather;
uniform vec3 uLamp;
uniform float uStationBaseY;
varying float vSPart;
varying float vSLit;
varying vec3 vSWorld;
varying vec3 vSNormal;
varying vec2 vSUv;
const float S_LAYER[${PARTS.length}] = ${arr(0)};
const float S_TILE[${PARTS.length}] = ${arr(1)};
const float S_ROUGH[${PARTS.length}] = ${arr(2)};
const float S_METAL[${PARTS.length}] = ${arr(3)};
const float S_NORM[${PARTS.length}] = ${arr(4)};
int sPart() { return int(clamp(floor(vSPart + 0.5), 0.0, ${(PARTS.length - 1).toFixed(1)})); }

float sNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n = dot(i, vec3(1.0, 57.0, 113.0));
  vec4 a = fract(sin(vec4(n, n + 1.0, n + 57.0, n + 58.0)) * 43758.5453);
  vec4 b = fract(sin(vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0)) * 43758.5453);
  vec2 x0 = mix(a.xz, a.yw, f.x), x1 = mix(b.xz, b.yw, f.x);
  return mix(mix(x0.x, x0.y, f.y), mix(x1.x, x1.y, f.y), f.z);
}

// Maps station part ids to the shared 1K architecture master shader layer (0..3), or -1.
float sArchLayer(int p) {
  if (p == 17) return ${ARCH_LAYER.plaster.toFixed(1)};   // plaster
  if (p == 0)  return ${ARCH_LAYER.concrete.toFixed(1)};  // concrete
  if (p == 1)  return ${ARCH_LAYER.brick.toFixed(1)};     // brick
  if (p == 7 || p == 8 || p == 18) return ${ARCH_LAYER.metal.toFixed(1)}; // steel / paint / marking
  return -1.0;
}
vec2 sUv() {
  int p = sPart();
  float al = sArchLayer(p);
  float tile = al >= 0.0 ? archLayerTile(al) : S_TILE[p];
  return vSUv / max(tile, 0.2);
}

ArchWeather sArchW;
float sArchFade = 0.0;
float sHasArchW = 0.0;
float sArchL = -1.0;

vec4 sShade(vec3 col) {
  int p = sPart();
  vec2 uv = sUv();
  sArchL = sArchLayer(p);
  sHasArchW = 0.0;
  float dist = length(vViewPosition);
  sArchFade = 1.0 - smoothstep(uArchFadeStart, max(uArchFadeEnd, uArchFadeStart + 1.0), dist);

  vec3 tex;
  if (sArchL >= 0.0) {
    // 1K sRGB DataArrayTexture: hardware-decoded to linear with correct mipmaps.
    tex = texture(uArchColor, vec3(uv, sArchL)).rgb;
    // Station brick vertices are light (#f2e6df); tint neutral brick to Dhaka terracotta.
    if (p == 1) tex *= vec3(0.68, 0.30, 0.20);
  } else {
    tex = pow(texture(uAlbedo, vec3(uv, S_LAYER[p])).rgb, vec3(2.2));
  }
  vec3 base = tex * col;
  if (p == 16) base = col;
  if (p == 19) base = col * 0.2;
  if (p == 22) base = col * 0.3;
  // coated steel: the paint colour, with faint blotches and rain dust
  if (p == 23) {
    vec3 w = vSWorld + uOrigin;
    base = col * (0.93 + 0.1 * sNoise(w * 1.7)) * (0.95 + 0.07 * sNoise(w * vec3(7.0, 1.2, 7.0)));
  }
  // trapezoidal sheet: a rib every 0.2 m across u, averaged out where it would alias
  if (p == 24) {
    float u = vSUv.x / 0.2;
    float f = fract(u);
    float rib = mix(0.72, 1.12, smoothstep(0.08, 0.22, f) * (1.0 - smoothstep(0.55, 0.7, f)));
    rib = mix(rib, 0.9, smoothstep(0.2, 0.6, fwidth(u)));
    vec3 w = vSWorld + uOrigin;
    base = col * rib * (0.88 + 0.2 * sNoise(w * vec3(0.35, 0.35, 0.9)));
  }

  vec3 N = normalize(vSNormal);
  // Outdoor architectural surfaces receive world-locked weathering; interior surfaces get subtle tonal break-up.
  if ((p == 0 || p == 1 || p == 8 || p == 5 || p == 11 || p == 12 || p == 17) && vSLit < 0.5) {
    float wallY = vSWorld.y - uStationBaseY;
    float wScale = (p == 5) ? 0.45 : (p == 11 || p == 12 ? 0.6 : 0.85);
    float under = 0.25 + 0.55 * smoothstep(2.0, 14.0, max(wallY, 0.0));
    sArchW = archEvalWeather(vSWorld, uOrigin, wallY, N, 1.0, under, 0.29, wScale * max(uWeather / 0.65, 0.0), 0.0);
    sHasArchW = 1.0;
    base = archApplyWeather(base, sArchW, 1.0);
  } else if (vSLit >= 0.5 && (p == 0 || p == 1 || p == 2 || p == 3 || p == 17)) {
    vec3 iw = vSWorld + uOrigin;
    float macro = 0.90 + 0.14 * sNoise(iw * 0.22);
    float micro = 0.96 + 0.08 * sNoise(iw * 1.9);
    // Grounding: darken downward faces and lower seam near platform deck slightly.
    float hemi = mix(0.76, 1.04, N.y * 0.5 + 0.5);
    base *= macro * micro * hemi;
  }
  return vec4(base, 1.0);
}

float sRough() {
  int p = sPart();
  float r = sArchL >= 0.0 ? archLayerRough(sArchL) : S_ROUGH[p];
  if (p == 7) r = 0.28; // brushed stainless stays crisp
  if (p == 18) r = 0.72; // painted markings
  if (sHasArchW > 0.5) return archComputeRough(r, sArchW, sArchFade);
  return r;
}

vec3 sPerturb(vec3 N, vec3 pos, vec2 uv, vec3 nTex, float strength) {
  vec3 dp1 = dFdx(pos);
  vec3 dp2 = dFdy(pos);
  vec2 du1 = dFdx(uv);
  vec2 du2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 Tg = dp2perp * du1.x + dp1perp * du2.x;
  vec3 Bg = dp2perp * du1.y + dp1perp * du2.y;
  float invmax = inversesqrt(max(dot(Tg, Tg), dot(Bg, Bg)) + 1e-12);
  return normalize(Tg * (invmax * nTex.x * strength) + Bg * (invmax * nTex.y * strength) + N * max(nTex.z, 0.05));
}
`

/** geom.ts shadeFor, made continuous between its three values. */
const FACE_SHADE = /* glsl */ `
float sFaceShade(float y) {
  return mix(0.94, y > 0.0 ? 1.0 : 0.78, smoothstep(0.0, 1.0, abs(y)));
}`

export function createStationMaterials(
  atlas: T.Texture | null = null,
  options: { baseY?: number } = {},
): StationMaterials {
  const textures = createStationTextures()
  const archBundle = getArchitectureTextures((file) => assetUrl('./materials/architecture/' + file))
  const archUniforms = createArchitectureUniforms(archBundle)
  const uStationBaseY = { value: options.baseY ?? -14 }
  const look: StationLook = {
    night: { value: 0 },
    weather: { value: 0.65 },
    lampColor: { value: new T.Color(1.0, 0.96, 0.9) },
    escShift: { value: 0 },
    hands: { value: new T.Vector3() },
  }

  const shaded = (moving: boolean, bevel = false) => {
    const surface = new T.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, metalness: 0 })
    surface.name = bevel ? 'station:surfaceBevel' : moving ? 'station:move' : 'station:surface'
    const compile = (shader: T.WebGLProgramParametersWithUniforms) => {
      shader.uniforms.uAlbedo = { value: textures.albedo }
      shader.uniforms.uNormal = { value: textures.normal }
      shader.uniforms.uNight = look.night
      shader.uniforms.uWeather = look.weather
      shader.uniforms.uLamp = look.lampColor
      shader.uniforms.uStationBaseY = uStationBaseY
      Object.assign(shader.uniforms, archUniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + VERT_PARS)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY)
      if (moving) {
        shader.uniforms.uEscShift = look.escShift
        shader.uniforms.uHands = look.hands
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\n' + MOVE_PARS)
          .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 mvPos = position;\nmvApply(mvPos, objectNormal);')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = mvPos;')
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + ARCH_GLSL_PARS + '\n' + FRAG_PARS)
        .replace('#include <color_fragment>', 'diffuseColor = sShade(vColor.rgb);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough();')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = S_METAL[sPart()];')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
  {
    float ns = S_NORM[sPart()] * uArchNormalStr * sArchFade;
    if (ns > 0.005) {
      vec2 nUv = sUv();
      vec3 nTex;
      if (sArchL >= 0.0) {
        vec4 nSamp = texture(uArchNormal, vec3(nUv, sArchL));
        nTex = nSamp.xyz * 2.0 - 1.0;
        float microFade = sArchFade * (1.0 - smoothstep(0.0, uArchFadeStart, length(vViewPosition))) * uArchMicroStr;
        if (microFade > 0.005) {
          nTex.xy += vec2(dFdx(nSamp.a), dFdy(nSamp.a)) * microFade * 14.0;
        }
      } else {
        nTex = texture(uNormal, vec3(nUv, S_LAYER[sPart()])).xyz * 2.0 - 1.0;
      }
      vec3 wN = sPerturb(normalize(vSNormal), vSWorld, nUv, nTex, ns);
      normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
    }
  }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
  {
    if (sPart() == 16) totalEmissiveRadiance += vColor.rgb * uLamp * (1.2 + 3.0 * uNight);
    if (sPart() == 20) totalEmissiveRadiance += vec3(1.0, 0.82, 0.56) * uNight * (0.04 + 0.16 * vSLit);
    if (sPart() == 22) totalEmissiveRadiance += vColor.rgb * (1.5 * (1.0 - uNight) + 0.03);
    vec3 iN = normalize(vSNormal);
    vec3 iw = vSWorld + uOrigin;
    // Grounded, directional interior fill instead of a flat constant wash so shadows & corners keep real depth.
    float dirFill = mix(0.42, 1.0, iN.y * 0.5 + 0.5);
    float pool = 0.65 + 0.55 * smoothstep(0.3, 0.85, sNoise(iw * vec3(0.08, 0.12, 0.16)));
    float fill = sPart() == 20 || sPart() == 22 ? 0.0 : vSLit * (0.055 + 0.30 * uNight) * dirFill * pool;
    // light off the polished floor: strongest on faces that look down
    if (sPart() == 23 || sPart() == 24) fill = 0.025 + 0.095 * max(-iN.y, 0.0) + 0.28 * uNight * pool;
    totalEmissiveRadiance += diffuseColor.rgb * uLamp * fill;
  }`,
        )
    }
    // The kit bakes a shade by the way each face looks (geom.ts shadeFor: top 1, sides 0.94,
    // underside 0.78). Left in the vertex colour it steps at every edge and keeps a bevelled edge
    // looking sharp, so across the bevel band it follows the bevelled normal instead.
    // A bevelled edge turns the normal through 90 degrees in 3 cm. On a vertical edge that sweeps
    // the reflection half way round the horizon, and everything standing there (buildings, lamps)
    // lands in the band as a row of thin stripes. So where the bevel turns the normal sideways the
    // surroundings are reflected rougher, which leaves one soft band. A horizontal edge sweeps
    // from sky to ground, reads well as it is and is left alone, as is the sun's own highlight.
    const compileBevelled = (shader: T.WebGLProgramParametersWithUniforms, renderer: T.WebGLRenderer) => {
      withBevel(compile)(shader, renderer)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nfloat sEdge = 0.0;\n' + FACE_SHADE)
        .replace('#include <lights_fragment_maps>', T.ShaderChunk.lights_fragment_maps.replace('geometryNormal, material.roughness );', 'geometryNormal, mix( material.roughness, max( material.roughness, 0.55 ), sEdge ) );'))
        .replace(
          'normal = bevelNormal(normal, -vViewPosition);',
          /* glsl */ `vec3 sFlat = normal;
normal = bevelNormal(normal, -vViewPosition);
vec3 sRound = inverseTransformDirection(normal, viewMatrix),
  sWas = inverseTransformDirection(sFlat, viewMatrix),
  sBy = sRound - sWas;
float sLen = length(sBy);
// how far the bevel turned the normal (chord of the angle), and whether it went sideways
sEdge = smoothstep(0.015, 0.12, sLen) * (1.0 - smoothstep(0.3, 0.6, abs(sBy.y) / max(sLen, 1e-4)));
diffuseColor.rgb *= sFaceShade(sRound.y) / sFaceShade(sWas.y);`,
        )
    }
    if (bevel) attachHotCompile('station-bevel', surface, 'station-surface-bevel-v4', compileBevelled)
    else attachHotCompile('architecture', surface, moving ? 'station-move-v6' : 'station-surface-v6', compile)
    surface.userData.archUniforms = archUniforms
    registerLiveObject('architecture', surface, (_m, p: ArchitectureParams) => {
      applyArchitectureParams(archUniforms, p)
    })
    return surface
  }
  const surface = shaded(false)
  const move = shaded(true)
  const surfaceBevel = shaded(false, true)

  const glass = new T.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.3,
    roughness: 0.06,
    metalness: 0.1,
    depthWrite: false,
    side: T.DoubleSide,
  })
  glass.name = 'station:glass'
  glass.envMapIntensity = 1.4

  const sign = new T.MeshStandardMaterial({
    name: 'station:sign',
    color: 0xffffff,
    vertexColors: true,
    map: atlas,
    emissiveMap: atlas,
    emissive: new T.Color(1, 1, 1),
    emissiveIntensity: 0.12,
    roughness: 0.5,
    metalness: 0,
    side: T.DoubleSide,
    alphaTest: 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  })
  const glow = new T.MeshBasicMaterial({
    name: 'station:glow',
    color: 0xffffff,
    vertexColors: true,
    map: atlas,
    side: T.DoubleSide,
    alphaTest: 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  })

  const clones = new Set<AtlasMaterials>()
  const lit = (s: T.MeshStandardMaterial, g: T.MeshBasicMaterial, v: number) => {
    s.emissiveIntensity = 0.12 + 0.6 * v
    g.color.setScalar(0.85 + 0.35 * v)
  }

  const m: StationMaterials = {
    surface,
    surfaceBevel,
    glass,
    sign,
    glow,
    move,
    look,
    textures,
    setNight(v: number) {
      look.night.value = v
      lit(sign, glow, v)
      for (const c of clones) lit(c.sign as T.MeshStandardMaterial, c.glow as T.MeshBasicMaterial, v)
    },
    setTime(t: number) {
      const TAU = Math.PI * 2
      const mod = (a: number, b: number) => ((a % b) + b) % b
      look.hands.value.set((mod(t / 3600, 12) / 12) * TAU, (mod(t / 60, 60) / 60) * TAU, (Math.floor(mod(t, 60)) / 60) * TAU)
      look.escShift.value = mod(t * ESC_SPEED, STEP_PITCH)
    },
    setAtlas(t: T.Texture) {
      sign.map = t
      sign.emissiveMap = t
      glow.map = t
      sign.needsUpdate = glow.needsUpdate = true
    },
    withAtlas(t: T.Texture) {
      const s = sign.clone(),
        g = glow.clone()
      s.map = s.emissiveMap = g.map = t
      s.userData.own = g.userData.own = true
      lit(s, g, look.night.value)
      const rec = { surface, surfaceBevel, glass, move, sign: s, glow: g }
      clones.add(rec)
      return rec
    },
    release(rec) {
      if (!clones.delete(rec)) return
      ;(rec.sign as T.MeshStandardMaterial).map?.dispose()
      rec.sign.dispose()
      rec.glow.dispose()
    },
    dispose() {
      surface.dispose()
      surfaceBevel.dispose()
      move.dispose()
      glass.dispose()
      sign.dispose()
      glow.dispose()
    },
  }
  return m
}
