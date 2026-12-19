// Shared station materials. One MeshStandardMaterial ("surface") draws every opaque part of
// every station: custom GLSL picks the texture layer, tile size, roughness and metalness from the
// per-vertex part id, adds weathering outdoors and the station's own lighting as shader terms
// (no real lights, as in src/nightlight.ts). Glass, signs and self-lit displays are three more.
// "move" is the surface material plus a vertex stage that animates escalator steps and clock
// hands from two shared uniforms, set once a frame by `setTime` (no per-object updates).
import * as T from 'three'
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

export interface StationMaterials extends Record<MatKey, T.Material> {
  surface: T.MeshStandardMaterial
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
  withAtlas(t: T.Texture): Record<MatKey, T.Material>
  /** Frees what `withAtlas` cloned. */
  release(rec: Record<MatKey, T.Material>): void
  dispose(): void
}

// part id → layer, tile (m), roughness, metalness, normal strength (order = PART in geom.ts)
const PARTS: [number, number, number, number, number][] = [
  [LAYER.concrete, 2.4, 0.9, 0, 0.55], // concrete
  [LAYER.brick, 0.96, 0.86, 0, 0.8], // brick
  [LAYER.granite, 1.2, 0.3, 0, 0.35], // granite
  [LAYER.tactile, 0.3, 0.62, 0, 0.9], // tactile
  [LAYER.guide, 0.3, 0.62, 0, 0.9], // guide
  [LAYER.corrugated, 1.0, 0.42, 0.25, 0.9], // roof (top)
  [LAYER.corrugated, 1.0, 0.6, 0.15, 0.8], // deck (soffit sheeting)
  [LAYER.brushed, 1.0, 0.24, 0.45, 0.3], // steel
  [LAYER.paint, 2.0, 0.48, 0.05, 0.2], // paint
  [LAYER.ceramic, 1.2, 0.2, 0, 0.6], // tile
  [LAYER.baffle, 1.2, 0.45, 0.4, 0.7], // baffle
  [LAYER.paver, 1.2, 0.92, 0, 0.7], // paver
  [LAYER.asphalt, 4.0, 0.95, 0, 0.5], // asphalt
  [LAYER.louvre, 1.0, 0.55, 0.2, 0.8], // louvre
  [LAYER.paint, 2.0, 0.8, 0, 0.1], // rubber
  [LAYER.grass, 3.0, 1.0, 0, 0.6], // grass
  [LAYER.paint, 2.0, 0.5, 0, 0], // lamp
  [LAYER.plaster, 2.0, 0.85, 0, 0.3], // plaster
  [LAYER.paint, 2.0, 0.7, 0, 0.1], // marking
  [LAYER.paint, 2.0, 0.9, 0, 0], // dark
  [LAYER.paint, 2.0, 0.1, 0.35, 0], // window
  [LAYER.corrugated, 1.0, 0.55, 0.04, 0.9], // sheet (painted, matt)
  [LAYER.paint, 2.0, 0.9, 0, 0], // skylight (self-lit by day)
]

const arr = (i: number) => `float[${PARTS.length}](${PARTS.map((p) => p[i].toFixed(3)).join(', ')})`

const VERT_PARS = /* glsl */ `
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
vSWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSNormal = normalize(mat3(modelMatrix) * objectNormal);
vSUv = uv;
`

// Moving geometry (see Ctx.moving). Escalator steps ride a chain path in the escalator's frame
// (z along the rise, y up), the same as vertical.ts: hidden under the lower comb plate from
// z = 0.4, flat to the bottom curve at z = 1.6, up at 30 degrees through the rise H, flat across
// the top comb, and back to the start once fully under the top plate (path length a whole
// number of pitches, so the wrap is invisible). Clock hands turn clockwise in the face's plane.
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
    // same chain length as escalator() in vertical.ts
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
vec2 sUv() { return vSUv / S_TILE[sPart()]; }
float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

vec4 sShade(vec3 col) {
  int p = sPart();
  vec2 uv = sUv();
  vec3 tex = pow(texture(uAlbedo, vec3(uv, S_LAYER[p])).rgb, vec3(2.2));
  vec3 base = tex * col;
  if (p == ${16}) base = col;
  if (p == ${19}) base = col * 0.2;
  // roof lights: dull from outside and after dark, the daylight is added as emission
  if (p == 22) base = col * 0.3;
  vec3 N = normalize(vSNormal);
  // Weathering on outdoor concrete, brick, paint and roofing: rain runs and stains,
  // projected along the wall so that they stay vertical whatever the UVs.
  if ((p == 0 || p == 1 || p == 8 || p == 5 || p == 11 || p == 12) && vSLit < 0.5) {
    float along = dot(vSWorld.xz, vec2(N.z, -N.x));
    vec2 q = mix(vec2(along, vSWorld.y), vSWorld.xz, abs(N.y));
    vec3 w1 = texture(uAlbedo, vec3(q / vec2(5.5, 6.5), ${LAYER.wear.toFixed(1)})).rgb;
    vec3 w2 = texture(uAlbedo, vec3(q / vec2(3.1, 9.0) + 0.37, ${LAYER.wear.toFixed(1)})).rgb;
    float vertical = 1.0 - abs(N.y);
    float g = (w1.r * 0.9 + w2.r * 0.5) * vertical + w1.g * 0.45 + w2.b * 0.35;
    if (N.y < -0.5) g += 0.25;
    if (p == 5) g *= 0.45;
    base *= 1.0 - uWeather * clamp(g, 0.0, 0.7) * vec3(0.55, 0.58, 0.6);
  }
  return vec4(base, 1.0);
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

export function createStationMaterials(atlas: T.Texture | null = null): StationMaterials {
  const textures = createStationTextures()
  const look: StationLook = {
    night: { value: 0 },
    weather: { value: 0.65 },
    lampColor: { value: new T.Color(1.0, 0.96, 0.9) },
    escShift: { value: 0 },
    hands: { value: new T.Vector3() },
  }

  const shaded = (moving: boolean) => {
    const surface = new T.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, metalness: 0 })
    surface.onBeforeCompile = (shader) => {
      shader.uniforms.uAlbedo = { value: textures.albedo }
      shader.uniforms.uNormal = { value: textures.normal }
      shader.uniforms.uNight = look.night
      shader.uniforms.uWeather = look.weather
      shader.uniforms.uLamp = look.lampColor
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
        .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
        .replace('#include <color_fragment>', 'diffuseColor = sShade(vColor.rgb);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = S_ROUGH[sPart()];')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = S_METAL[sPart()];')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
  {
    float ns = S_NORM[sPart()];
    if (ns > 0.001) {
      vec3 nTex = texture(uNormal, vec3(sUv(), S_LAYER[sPart()])).xyz * 2.0 - 1.0;
      vec3 wN = sPerturb(normalize(vSNormal), vSWorld, sUv(), nTex, ns);
      normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
    }
  }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
  {
    // Lamps glow day and night; lit interiors get the station's own light as a fill term.
    if (sPart() == 16) totalEmissiveRadiance += vColor.rgb * uLamp * (1.2 + 3.0 * uNight);
    // opaque windows stand in for a lit interior after dark
    if (sPart() == 20) totalEmissiveRadiance += vec3(1.0, 0.82, 0.56) * uNight * (0.04 + 0.16 * vSLit);
    // roof lights let the daylight through: bright from below by day, dark at night
    if (sPart() == 22) totalEmissiveRadiance += vColor.rgb * (1.5 * (1.0 - uNight) + 0.03);
    float fill = sPart() == 20 || sPart() == 22 ? 0.0 : vSLit * (0.12 + 0.55 * uNight);
    totalEmissiveRadiance += diffuseColor.rgb * uLamp * fill;
  }`,
        )
    }
    surface.customProgramCacheKey = () => (moving ? 'station-move-v2' : 'station-surface-v2')
    return surface
  }
  const surface = shaded(false)
  const move = shaded(true)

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
  glass.envMapIntensity = 1.4

  const sign = new T.MeshStandardMaterial({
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
  const glow = new T.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, map: atlas, side: T.DoubleSide, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })

  const clones = new Set<Record<MatKey, T.Material>>()
  const lit = (s: T.MeshStandardMaterial, g: T.MeshBasicMaterial, v: number) => {
    s.emissiveIntensity = 0.12 + 0.6 * v
    g.color.setScalar(0.85 + 0.35 * v)
  }

  const m: StationMaterials = {
    surface,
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
      // the second hand steps once a second; minute and hour hands sweep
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
      const rec = { surface, glass, move, sign: s, glow: g }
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
      move.dispose()
      glass.dispose()
      sign.dispose()
      glow.dispose()
    },
  }
  return m
}
