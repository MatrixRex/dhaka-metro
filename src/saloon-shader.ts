import * as T from 'three'
import { attachHotCompile } from './editor/shader-hot'
import { registerLiveHandler } from './editor/live'
import { night } from './nightlight'
import { reflectionConfig } from './reflections/shared'

// Shared by every saloon material of every train. The LED troughs light the car whatever the
// time of day; the open sky already brightens it by day, so less of their spill is added then.
export const saloonUniforms = {
  uSaloonNight: night.uLamps,
  uSaloonLight: { value: reflectionConfig.saloonLight },
  uSaloonDay: { value: reflectionConfig.saloonDay },
  uSaloonGloss: { value: reflectionConfig.saloonGloss },
  uSaloonBounce: { value: reflectionConfig.saloonBounce },
  uSaloonTime: { value: 0 },
}
registerLiveHandler('reflections', (p) => {
  saloonUniforms.uSaloonLight.value = p.saloonLight
  saloonUniforms.uSaloonDay.value = p.saloonDay
  saloonUniforms.uSaloonGloss.value = p.saloonGloss
  saloonUniforms.uSaloonBounce.value = p.saloonBounce
})

/** Light trough centre lines in the car's own frame (tools/train/saloon.py LIGHT_X, CEIL). */
const TROUGH_X = 0.84,
  TROUGH_Y = 3.6695 // LED diffusers, 50 mm under the 3.72 m ceiling

export type SaloonFlags = {
  /** Lit by the troughs (standard materials). Screens and diffusers are not. */
  lit: boolean
  /** Swinging hand straps: pivot and seed attributes, one swing state per car. */
  strap?: { uSwing: { value: T.Vector4[] } }
  /** Sticker layer on the door leaves: moves with the platform-side leaves. */
  leaves?: { uDoors: { value: number } }
}

// Vertex: hide the gangway-end module in cab cars, swing the straps, slide the leaf stickers.
const vertexHead = /* glsl */ `
attribute float saloonEnd;
attribute float saloonKeepEnd;
varying vec3 vSaloon;
#ifdef SALOON_LIT
varying vec3 vLedA, vLedB, vLedDir, vLedDown;
#endif
#ifdef SALOON_STRAP
attribute vec3 _pivot;
attribute float _seed;
attribute float saloonCar;
uniform vec4 uSwing[6];
uniform float uSaloonTime;
vec3 saloonSwing(vec3 p, out mat3 turn) {
  vec4 s = uSwing[int(saloonCar + 0.5)];
  float k = 0.82 + 0.36 * _seed;
  float jitter = s.z * sin(uSaloonTime * (5.2 + 2.6 * _seed) + _seed * 37.0);
  float lat = s.x * k + jitter * 0.7;
  float lon = s.y * k + s.z * 0.45 * sin(uSaloonTime * (7.1 + 3.3 * _seed) + _seed * 91.0);
  float cl = cos(lat), sl = sin(lat), cn = cos(lon), sn = sin(lon);
  // About the rail (z), then about x: ring offsets are +x for lat > 0 and +z for lon > 0.
  mat3 a = mat3(cl, sl, 0.0, -sl, cl, 0.0, 0.0, 0.0, 1.0);
  mat3 b = mat3(1.0, 0.0, 0.0, 0.0, cn, -sn, 0.0, sn, cn);
  turn = b * a;
  return _pivot + turn * (p - _pivot);
}
#endif
#ifdef SALOON_LEAVES
attribute float saloonSlide;
uniform float uDoors;
#endif
`

function patchVertex(src: string, flags: SaloonFlags) {
  let begin = '#include <begin_vertex>\n'
  if (flags.strap) begin += 'mat3 saloonTurn; transformed = saloonSwing(transformed, saloonTurn);\n'
  if (flags.leaves) begin += 'transformed.z += saloonSlide * uDoors;\n'
  begin += 'vSaloon = transformed;\nif ((saloonEnd > 0.5 && saloonKeepEnd < 0.5) || (saloonEnd < -0.5 && saloonKeepEnd > 0.5)) transformed = vec3(0.0);\n'
  if (flags.lit)
    begin += `
    {
      mat4 mv = modelViewMatrix;
      #ifdef USE_INSTANCING
        mv = modelViewMatrix * instanceMatrix;
      #endif
      vLedA = (mv * vec4(-${TROUGH_X}, ${TROUGH_Y}, 0.0, 1.0)).xyz;
      vLedB = (mv * vec4(${TROUGH_X}, ${TROUGH_Y}, 0.0, 1.0)).xyz;
      vLedDir = normalize(mat3(mv) * vec3(0.0, 0.0, 1.0));
      vLedDown = normalize(mat3(mv) * vec3(0.0, -1.0, 0.0));
    }\n`
  let out = src.replace('#include <common>', '#include <common>\n' + vertexHead).replace('#include <begin_vertex>', begin)
  if (flags.strap && out.includes('#include <beginnormal_vertex>'))
    out = out.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      { mat3 t; saloonSwing(position, t); objectNormal = t * objectNormal; }`,
    )
  return out
}

// Fragment: two line lights along the troughs, with a cosine diffuser lobe and 1/d falloff,
// a representative-point highlight for the glossy FRP and the steel, a soft bounce, and the
// shadow the benches throw on the floor and heater covers below them.
const fragmentHead = /* glsl */ `
varying vec3 vSaloon;
varying vec3 vLedA, vLedB, vLedDir, vLedDown;
uniform float uSaloonNight, uSaloonLight, uSaloonDay, uSaloonGloss, uSaloonBounce;
vec2 saloonTrough(vec3 A, vec3 P, vec3 N, vec3 V, float rough) {
  vec3 toA = A - P;
  vec3 L = toA - vLedDir * dot(toA, vLedDir);
  float d = length(L);
  L /= max(d, 1e-4);
  float diffuse = max(dot(N, L), 0.0) * max(dot(-L, vLedDown), 0.0) / (d + 0.12);
  vec3 R = reflect(-V, N);
  float rd = dot(R, vLedDir);
  float t = (dot(R, toA) * rd - dot(toA, vLedDir)) / max(1.0 - rd * rd, 1e-3);
  vec3 Ls = toA + vLedDir * clamp(t, -14.0, 14.0);
  float ds = length(Ls);
  Ls /= max(ds, 1e-4);
  float a = max(rough * rough, 0.012);
  float shine = 2.0 / (a * a) - 2.0;
  // Summed along the strip the lobe grows as 1 / roughness, not 1 / roughness squared as a
  // point light's would, so a polished pole shows a thin bright line instead of turning white.
  float spec = pow(max(dot(R, Ls), 0.0), shine) * sqrt(shine + 2.0) * 0.16;
  spec *= max(dot(N, Ls), 0.0) * max(dot(-Ls, vLedDown), 0.0) / (ds + 0.4);
  return vec2(diffuse, min(spec, 12.0));
}
`

const lighting = /* glsl */ `
#include <lights_fragment_end>
{
  vec3 P = -vViewPosition;
  vec3 V = normalize(vViewPosition);
  vec2 a = saloonTrough(vLedA, P, normal, V, material.roughness);
  vec2 b = saloonTrough(vLedB, P, normal, V, material.roughness);
  float level = uSaloonLight * mix(uSaloonDay, 1.0, uSaloonNight);
  // The bench blocks the troughs from the floor and heater beneath it.
  float under = smoothstep(0.88, 0.97, abs(vSaloon.x)) * (1.0 - smoothstep(1.47, 1.53, vSaloon.y));
  float lit = 1.0 - 0.72 * under;
  vec3 led = vec3(0.93, 0.97, 1.0) * level;
  reflectedLight.directDiffuse += led * lit * (a.x + b.x) * BRDF_Lambert(material.diffuseColor);
  reflectedLight.directSpecular += led * lit * uSaloonGloss * (a.y + b.y) * material.specularColor;
  reflectedLight.indirectDiffuse += led * uSaloonBounce * (0.75 - 0.35 * under) * BRDF_Lambert(material.diffuseColor);
}
`

let unique = 0
/**
 * Applies the saloon patch before the nightlight one. Any compile step already on the material
 * (the display-referred screens) runs first. Straps and leaves carry per-train uniforms, so
 * each of those materials gets its own key.
 */
export function saloonMaterial(m: T.Material, flags: SaloonFlags) {
  const own = flags.strap || flags.leaves ? '-' + unique++ : ''
  const key = ['saloon', m.name, flags.lit, !!flags.strap, !!flags.leaves, m.userData.displayReferred ? 'dr' : ''].join('-') + own
  const prior = m.onBeforeCompile
  const compile = (shader: T.WebGLProgramParametersWithUniforms, renderer: T.WebGLRenderer) => {
    prior.call(m, shader, renderer)
    Object.assign(shader.uniforms, saloonUniforms)
    if (flags.strap) shader.uniforms.uSwing = flags.strap.uSwing
    if (flags.leaves) shader.uniforms.uDoors = flags.leaves.uDoors
    const defines =
      (flags.lit ? '#define SALOON_LIT\n' : '') +
      (flags.strap ? '#define SALOON_STRAP\n' : '') +
      (flags.leaves ? '#define SALOON_LEAVES\n' : '')
    shader.vertexShader = defines + patchVertex(shader.vertexShader, flags)
    if (flags.lit)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + fragmentHead)
        .replace(
          '#include <roughnessmap_fragment>',
          // Vertex colour alpha carries the roughness of each part, x 0.5 (saloon.py).
          '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * vColor.a * 2.0, 0.045, 1.0);',
        )
        // Specular anti-aliasing: widen the lobe where the normal (orange peel, tight bench
        // curves) changes faster than a pixel, so glossy seats shimmer less and never sparkle.
        .replace(
          '#include <lights_physical_fragment>',
          'vec3 saloonDx = dFdx(normal), saloonDy = dFdy(normal);\n' +
            'roughnessFactor = sqrt(roughnessFactor * roughnessFactor + min(0.5 * (dot(saloonDx, saloonDx) + dot(saloonDy, saloonDy)), 0.025));\n' +
            'roughnessFactor = max(roughnessFactor, 0.2);\n#include <lights_physical_fragment>',
        )
        // Inside the car the sky reaches the paint only through the windows, so a painted
        // (dielectric) surface sees no sharp sky in its reflection: look the environment up at
        // a broad roughness, or the clouds of the sky map print a blotchy pattern over every
        // liner and ceiling. Metals keep their own roughness.
        .replace(
          '#include <lights_fragment_maps>',
          'float saloonRough = material.roughness;\n' +
            'if (metalnessFactor < 0.5) material.roughness = max(material.roughness, 0.92);\n' +
            '#include <lights_fragment_maps>\nmaterial.roughness = saloonRough;',
        )
        .replace('#include <lights_fragment_end>', lighting)
  }
  attachHotCompile('saloon', m, key, compile)
  return m
}

/**
 * Shadow caster for the saloon's own fittings (benches, screens, poles, header boxes): the
 * same vertex step as the visible material, so the gangway-end module and the cab-car
 * bulkhead drop out of the shadow map exactly as they drop out of view.
 */
export function saloonDepth() {
  const m = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = patchVertex(shader.vertexShader, { lit: false })
  }
  m.customProgramCacheKey = () => 'saloon-depth'
  return m
}
