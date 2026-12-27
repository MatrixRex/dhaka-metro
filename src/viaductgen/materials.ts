// Materials of the viaduct kit, its own (the station kit's are left alone). One
// MeshStandardMaterial draws every surface of the line: the per-vertex part id (aPart, set by the
// kit's styles in kit.ts) picks the texture layer, tile size, roughness, metalness and weathering.
// The textures come in as an input (textures.ts: generated files from public/, or placeholders),
// so the same material serves the offline preview and the game.
//
// Against visible repeats on long girders and tall piers: each texture is sampled twice with
// offsets picked by a low-frequency noise and blended (no two neighbouring tiles look the same),
// a world-space macro variation (≈ 8 and 30 m) shifts tone, and Dhaka weathering is laid over
// in world space: vertical rain streaks from the streak mask on walls, soot on soffits, dust on
// top faces. Joints and form lines that must line up with the geometry are geometry, not texture.
import * as T from 'three'
import type { MatKey } from '../stationgen/geom'
import { VIADUCT_LAYERS, VLAYER, placeholderViaductTextures, type ViaductTextures } from './textures'

/** Part ids of the viaduct shader (Style.part of the kit's styles). */
export const VPART = {
  girder: 0,
  pier: 1,
  parapet: 2,
  deck: 3,
  galv: 4,
  rail: 5,
  /** painted metal, pipes, insulators: no texture */
  paint: 6,
  /** elastomeric pads, seals, baseplates, wires */
  rubber: 7,
  /** copper contact wire */
  copper: 8,
  /** dark (blackened / painted) steel of the OHE registration assemblies, on the galv texture */
  steel: 9,
  /** crushed stone of a track bed on the ground */
  ballast: 10,
  /** concrete sleepers of a track on ballast */
  sleeper: 11,
} as const

/** Added to a part id to mark a small fitting (bolt, clip, extra insulator shed); drawn like the part. */
export const VDETAIL = 16

// part → layer (-1: none), roughness, metalness, normal strength, weathering strength
const PARTS: [number, number, number, number, number][] = [
  [VLAYER.girder, 0.84, 0, 0.55, 0.75],
  [VLAYER.pier, 0.9, 0, 0.65, 1.0],
  [VLAYER.parapet, 0.82, 0, 0.45, 0.9],
  [VLAYER.deck, 0.92, 0, 0.7, 0.5],
  [VLAYER.galv, 0.5, 0.65, 0.35, 0.25],
  [VLAYER.rail, 0.62, 0.45, 0.6, 0.0],
  [-1, 0.55, 0.1, 0, 0.3],
  [-1, 0.85, 0, 0, 0],
  [-1, 0.4, 0.6, 0, 0],
  [VLAYER.galv, 0.62, 0.35, 0.3, 0.15],
  [VLAYER.ballast, 0.95, 0, 0.9, 0.15],
  [VLAYER.pier, 0.9, 0, 0.35, 0.35],
]
const TILES = VIADUCT_LAYERS.map((l) => l.metres)
const arr = (v: number[]) => `float[${v.length}](${v.map((x) => x.toFixed(3)).join(', ')})`
const col = (i: number) => arr(PARTS.map((p) => p[i]))

const VERT_PARS = /* glsl */ `
attribute float aPart;
uniform vec2 uVOrigin;
varying float vVPart;
varying vec3 vVWorld;
varying vec3 vVNormal;
varying vec2 vVUv;
`
const VERT_BODY = /* glsl */ `
vVPart = aPart;
if (aPart > ${(VDETAIL - 0.5).toFixed(1)}) vVPart = aPart - ${VDETAIL.toFixed(1)};
mat4 vModel = modelMatrix;
#ifdef USE_INSTANCING
  vModel = modelMatrix * instanceMatrix;
#endif
vVWorld = (vModel * vec4(transformed, 1.0)).xyz;
vVWorld.xz += uVOrigin;
vVNormal = normalize(mat3(vModel) * objectNormal);
vVUv = uv;
`

const FRAG_PARS = /* glsl */ `
uniform sampler2DArray uVAlbedo;
uniform sampler2DArray uVNormal;
uniform float uVWeather;
uniform float uVMacro;
varying float vVPart;
varying vec3 vVWorld;
varying vec3 vVNormal;
varying vec2 vVUv;
const float V_LAYER[${PARTS.length}] = ${col(0)};
const float V_ROUGH[${PARTS.length}] = ${col(1)};
const float V_METAL[${PARTS.length}] = ${col(2)};
const float V_NORM[${PARTS.length}] = ${col(3)};
const float V_WEATHER[${PARTS.length}] = ${col(4)};
const float V_TILE[${TILES.length}] = ${arr(TILES)};
const float V_STREAKS = ${VLAYER.streaks.toFixed(1)};
int vPart() { return int(clamp(floor(vVPart + 0.5), 0.0, ${(PARTS.length - 1).toFixed(1)})); }

float vHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float vNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(vHash(i), vHash(i + vec3(1, 0, 0)), f.x), mix(vHash(i + vec3(0, 1, 0)), vHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(vHash(i + vec3(0, 0, 1)), vHash(i + vec3(1, 0, 1)), f.x), mix(vHash(i + vec3(0, 1, 1)), vHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

// Two offset samples blended by a slow noise (Quilez, "texture repetition", technique 3). The
// blend weight is found once from the albedo and reused for the normal map.
struct VTap { vec2 a; vec2 b; float w; vec2 dx; vec2 dy; };
VTap vTap(vec2 uv) {
  VTap t;
  float k = vNoise(vec3(uv * 0.37, 0.5)) * 8.0;
  float i = floor(k);
  t.a = sin(vec2(3.0, 7.0) * i);
  t.b = sin(vec2(3.0, 7.0) * (i + 1.0));
  t.w = fract(k);
  t.dx = dFdx(uv);
  t.dy = dFdy(uv);
  return t;
}
vec3 vSample(sampler2DArray s, inout VTap t, vec2 uv, float layer, bool setW) {
  vec3 a = textureGrad(s, vec3(uv + t.a, layer), t.dx, t.dy).rgb;
  vec3 b = textureGrad(s, vec3(uv + t.b, layer), t.dx, t.dy).rgb;
  if (setW) t.w = smoothstep(0.2, 0.8, t.w - 0.1 * dot(a - b, vec3(1.0)));
  return mix(a, b, t.w);
}

/** Rain streaks and grime on a vertical face, projected on the two vertical world planes. */
float vStreaks(vec3 p, vec3 N) {
  float wx = abs(N.x), wz = abs(N.z);
  vec2 qx = vec2(p.z, p.y), qz = vec2(p.x, p.y);
  float S = ${VIADUCT_LAYERS.find((l) => l.name === 'streaks')!.metres.toFixed(1)};
  float a = texture(uVAlbedo, vec3(qx / S, V_STREAKS)).r * wx + texture(uVAlbedo, vec3(qz / S, V_STREAKS)).r * wz;
  // a second, stretched sample at another scale breaks the period of the first
  float b = texture(uVAlbedo, vec3(qx / vec2(S * 1.63, S * 2.3) + 0.41, V_STREAKS)).r * wx + texture(uVAlbedo, vec3(qz / vec2(S * 1.63, S * 2.3) + 0.41, V_STREAKS)).r * wz;
  return (a * b) / max(wx + wz, 1e-3);
}

vec3 vMacro(vec3 p) {
  float n = vNoise(p / 8.0) * 0.6 + vNoise(p / 31.0 + 7.3) * 0.4;
  return vec3(1.0 + uVMacro * (n - 0.5) * vec3(0.22, 0.2, 0.17));
}

vec3 vNTap;
vec4 vShade(vec3 tint) {
  int p = vPart();
  float layer = V_LAYER[p];
  vec3 N = normalize(vVNormal);
  vNTap = vec3(0.0, 0.0, 1.0);
  if (layer < -0.5) return vec4(tint, 1.0);
  vec2 uv = vVUv / V_TILE[int(layer)];
  VTap t = vTap(uv);
  vec3 tex = pow(vSample(uVAlbedo, t, uv, layer, true), vec3(2.2));
  vNTap = vSample(uVNormal, t, uv, layer, false) * 2.0 - 1.0;
  vec3 base = tex * tint * vMacro(vVWorld);
  float w = uVWeather * V_WEATHER[p];
  if (w > 0.0) {
    float vertical = 1.0 - abs(N.y);
    float st = vStreaks(vVWorld, N);
    base *= mix(1.0, mix(1.0, st, 0.85), w * smoothstep(0.3, 0.9, vertical));
    // soot under soffits and overhangs, a little dust on top faces
    float n = vNoise(vVWorld / 3.0);
    if (N.y < -0.4) base *= 1.0 - w * (0.16 + 0.12 * n);
    if (N.y > 0.6) base = mix(base, vec3(0.42, 0.38, 0.33) * 0.55, w * 0.12 * n);
  }
  return vec4(base, 1.0);
}

vec3 vPerturb(vec3 N, vec3 pos, vec2 uv, vec3 nTex, float strength) {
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

export interface ViaductMaterials extends Record<MatKey, T.Material> {
  surface: T.MeshStandardMaterial
  /** 0 clean .. 1 heavily weathered (rain streaks, soot, dust) */
  weather: { value: number }
  /** strength of the large-scale tone variation */
  macro: { value: number }
  textures: ViaductTextures
  /** swaps in other textures (e.g. once the generated files have loaded) */
  setTextures(t: ViaductTextures): void
  /** sets the floating origin offset so world-space weathering stays put */
  setOrigin(origin: { x: number; z: number }): void
  dispose(): void
}

/**
 * The line's materials. `textures`: from loadViaductTextures / createViaductTextures (textures.ts);
 * placeholders made in code if left out.
 */
export function createViaductMaterials(textures: ViaductTextures = placeholderViaductTextures()): ViaductMaterials {
  const uAlbedo = { value: textures.albedo as T.Texture }
  const uNormal = { value: textures.normal as T.Texture }
  const uOrigin = { value: new T.Vector2() }
  const weather = { value: 0.7 }
  const macro = { value: 1 }
  const surface = new T.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, metalness: 0 })
  surface.onBeforeCompile = (shader) => {
    shader.uniforms.uVAlbedo = uAlbedo
    shader.uniforms.uVNormal = uNormal
    shader.uniforms.uVOrigin = uOrigin
    shader.uniforms.uVWeather = weather
    shader.uniforms.uVMacro = macro
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <color_fragment>', 'diffuseColor = vShade(vColor.rgb);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = V_ROUGH[vPart()];')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = V_METAL[vPart()];')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
  {
    int vp = vPart();
    float ns = V_NORM[vp];
    if (ns > 0.001 && V_LAYER[vp] > -0.5) {
      vec2 nuv = vVUv / V_TILE[int(V_LAYER[vp])];
      vec3 wN = vPerturb(normalize(vVNormal), vVWorld, nuv, vNTap, ns);
      normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
    }
  }`,
      )
  }
  surface.customProgramCacheKey = () => 'viaduct-surface-v4'
  const m: ViaductMaterials = {
    surface,
    glass: surface,
    sign: surface,
    glow: surface,
    move: surface,
    weather,
    macro,
    textures,
    setTextures(t: ViaductTextures) {
      m.textures = t
      uAlbedo.value = t.albedo
      uNormal.value = t.normal
    },
    setOrigin(origin: { x: number; z: number }) {
      uOrigin.value.set(origin.x, origin.z)
    },
    dispose() {
      surface.dispose()
    },
  }
  return m
}
