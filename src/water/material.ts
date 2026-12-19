// Rivers, lakes and ponds (src/city.ts). A Lambert material, so that the murky body colour,
// shadows and fog come from three.js; on top of it go a reflection of the sky and the glint of
// the sun or moon off ripples read from the shared noise map. See Docs/Systems/water.md.
import * as T from 'three'
import { ATMOSPHERE_GLSL, atmosphere } from '../env/atmosphere'
import { envNoise } from '../env/noise'
import { SHORE_REACH, SHORE_STEPS, type Shore } from './shore'
import { registerLiveObject } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import { attachHotCompile, reloadShaderScope } from '../editor/shader-hot'
import waterDefaults from './params.json' with { type: 'json' }

export type WaterOptions = {
  /** Colour of the silty water itself, seen looking down into it. */
  color?: T.ColorRepresentation
  /** 0 is a mirror, 1 the usual breeze, 2 choppy. */
  wind?: number
  /** Where the banks are. Without it the water is open and level with its surroundings. */
  shore?: Shore
  /** Metres the surface lies below the ground round it. */
  sunk?: number
}

const PARS = /* glsl */ `
uniform sampler2D uWaterNoise;
uniform float uWaterWind;
uniform sampler2D uShoreMap;
uniform vec4 uShoreRect;
uniform float uSunk;
varying vec3 vWaterPos;
${ATMOSPHERE_GLSL}
// Slope of one layer of ripples, running along q.x: two readings of the same noise, far
// apart. Crests are longer across the wind than along it, and slope mostly along it.
vec2 waterSlope(vec2 q, float metres, float speed) {
  vec2 uv = vec2(q.x - speed * uTime, q.y) / metres * vec2(1.5, 0.7);
  return (vec2(texture2D(uWaterNoise, uv).b, texture2D(uWaterNoise, uv + vec2(0.37, 0.61)).b) - 0.5)
    * vec2(1.3, 0.55);
}
// Turns into the frame of something heading at this angle; v * m turns back.
mat2 waterTurn(float a) {
  return mat2(cos(a), -sin(a), sin(a), cos(a));
}
// Metres from the shore, negative on land.
float shoreAt(vec2 p) {
  float v = texture2D(uShoreMap, (p - uShoreRect.xy) * uShoreRect.zw).r;
  return (v * 255.0 - 128.0) / ${SHORE_STEPS.toFixed(2)};
}
// Metres of bank run for each metre it drops.
const float BANK_RUN = 1.1;
// Light from a disc along l, off a surface of GGX width a.
float waterGlint(vec3 n, vec3 v, vec3 l, float a) {
  vec3 h = normalize(v + l);
  float nh = max(dot(n, h), 0.0), a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return a2 / (PI * d * d) * fresnel / (4.0 * max(dot(n, v), 0.12));
}
`

const SURFACE = /* glsl */ `
{
  vec3 toEye = cameraPosition - vWaterPos;
  vec3 view = normalize(toEye);
  // Stable over the moves of the render origin.
  vec2 surface = vWaterPos.xz + uOrigin.xz;
  // The geometry lies level with the ground. The eye's ray is followed down to where the
  // water really is, and what it meets on the way is the far bank.
  vec2 reach = -view.xz / max(view.y, 0.02) * uSunk;
  vec2 p = surface + reach;
  float near = shoreAt(surface), far = shoreAt(p) - uSunk * BANK_RUN;
  // Metres down at which the ray meets the bank; above uSunk it never does.
  float drop = uSunk * 2.0;
  if (far < 0.0 && uSunk > 0.0) {
    float t = clamp(near / max(near - far, 0.001), 0.0, 1.0);
    float there = shoreAt(surface + reach * t) - t * uSunk * BANK_RUN;
    t = there > 0.0 ? t + (1.0 - t) * there / max(there - far, 0.001) : t * near / max(near - there, 0.001);
    drop = clamp(t, 0.0, 1.0) * uSunk;
  }
  // Metres of water under one pixel, between its short and long axes.
  vec2 dx = dFdx(surface), dy = dFdy(surface);
  float wide = max(length(dx), length(dy)), slim = min(length(dx), length(dy));
  float pixel = mix(slim, wide, 0.25);

  // Broad drifting patches: ruffled water against slicks drawn out along the wind, and silt
  // against darker water.
  vec2 downwind = waterTurn(0.45) * p;
  vec4 broad = texture2D(uWaterNoise, (downwind - vec2(1.6 * uTime, 0.0)) / vec2(1300.0, 520.0));
  vec4 wider = texture2D(uWaterNoise, waterTurn(-0.65) * p / 1870.0);
  float ruffle = smoothstep(0.3, 0.7, broad.r * 0.7 + wider.g * 0.3);

  // Three layers of ripples. Each fades as its waves shrink to the size of a pixel, and what
  // is lost that way is added to the roughness instead.
  vec3 keep = 1.0 - smoothstep(vec3(0.1, 0.4, 1.5), vec3(0.5, 1.9, 7.0), vec3(pixel));
  vec3 steep = vec3(0.17, 0.11, 0.05) * uWaterWind * (0.2 + 1.15 * ruffle);
  mat2 first = waterTurn(0.45), second = waterTurn(0.85), third = waterTurn(0.1);
  vec2 slope = (waterSlope(first * p, 19.0, 0.7) * first) * steep.x * keep.x
    + (waterSlope(second * p, 67.0, 1.2) * second) * steep.y * keep.y
    + (waterSlope(third * p, 263.0, 2.4) * third) * steep.z * keep.z;
  float fine = (1.0 - smoothstep(0.03, 0.16, pixel)) * uWaterWind * (0.35 + ruffle);
  slope += (waterSlope(second * p, 5.3, 0.45) * second) * 0.075 * fine;
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

  vec3 lost = steep * steep * (1.0 - keep * keep);
  vec3 bend = fwidth(n);
  float rough = 0.035 + (0.01 + 0.12 * ruffle) * uWaterWind;
  rough = sqrt(rough * rough + 1.6 * (lost.x + lost.y + lost.z) + min(0.25 * dot(bend, bend), 0.04));

  float nv = max(dot(n, view), 0.0);
  // Far ripples hide each other's backs: what is seen mirrors higher, bluer sky.
  vec3 ray = reflect(-view, n);
  ray.y = abs(ray.y) + rough * 0.55;
  float fresnel = 0.02 + (1.0 - min(1.8 * rough, 0.6) - 0.02) * pow(1.0 - nv, 5.0);

  // Silt: the body colour drifts between browner and greener, darker and lighter.
  vec3 silt = mix(vec3(1.3, 1.08, 0.8), vec3(0.7, 0.95, 0.95), smoothstep(0.3, 0.7, wider.r * 0.7 + broad.g * 0.3));
  vec3 body = outgoingLight * silt * (0.8 + 0.4 * broad.g);
  float deep = shoreAt(p);
  // The bed shows through the shallows.
  float shallow = 1.0 - smoothstep(0.0, 11.0, deep);
  body = mix(body * 0.75, outgoingLight * vec3(1.75, 1.45, 0.95), shallow * (0.3 + 0.7 * nv));

  vec3 mirrored = envSky(normalize(ray)) * vec3(0.82, 0.86, 0.86);
  // Banks and the growth on them stand in the reflection: follow it out to the shore.
  vec2 flatRay = ray.xz / max(length(ray.xz), 0.001);
  float climb = ray.y / max(length(ray.xz), 0.001), hidden = 0.0, gone = 0.0;
  if (uSunk > 0.0) for (int i = 0; i < 6; i++) {
    float step = 2.0 * pow(2.1, float(i));
    vec2 q = p + flatRay * step;
    float land = smoothstep(1.0, -2.0, shoreAt(q));
    float height = uSunk + 7.0 * smoothstep(0.42, 0.75, texture2D(uWaterNoise, q / 140.0).r);
    hidden = max(hidden, land * smoothstep(height + 0.4, height - 0.4, step * climb) * (1.0 - gone));
    gone = max(gone, land);
  }
  vec3 earth = outgoingLight / max(diffuseColor.rgb, vec3(0.001));
  mirrored = mix(mirrored, earth * vec3(0.032, 0.042, 0.024), hidden * 0.8);

  outgoingLight = mix(body, mirrored, fresnel);

  float shade = getShadowMask() * (1.0 - hidden);
  float sunUp = smoothstep(-0.01, 0.05, uSunDir.y) * uDaylight;
  float moonUp = smoothstep(0.0, 0.12, uMoonDir.y) * (1.0 - smoothstep(0.0, 0.35, uDaylight));
  vec3 glint = vec3(0.0);
  // Only a low sun colours its path on the water.
  vec3 sunTint = mix(uSunColor, vec3(dot(uSunColor, vec3(0.2126, 0.7152, 0.0722))), 0.75 * smoothstep(0.08, 0.45, uSunDir.y));
  if (sunUp > 0.0) glint += sunTint * sunUp * min(waterGlint(n, view, uSunDir, rough) * 0.45, 4.0);
  if (moonUp > 0.0) glint += vec3(0.2, 0.26, 0.38) * moonUp * min(waterGlint(n, view, uMoonDir, rough + 0.02) * 0.6, 5.0);
  outgoingLight += glint * shade;

  if (uSunk > 0.0) {
    // A thin line of scum and wrack where water meets mud.
    float line = 1.0 - smoothstep(0.1, 1.1, deep - uSunk * BANK_RUN * 0.2);
    outgoingLight = mix(outgoingLight, earth * vec3(0.16, 0.14, 0.09), line * 0.55);
    // The bank itself: dark wet mud at the foot, dry earth and weeds up to the lip.
    float above = clamp(1.0 - drop / uSunk, 0.0, 1.0);
    vec2 at = surface + reach * (drop / uSunk);
    float grain = texture2D(uWaterNoise, at / 9.0).r, tuft = texture2D(uWaterNoise, at / 2.3 + above * 0.7).g;
    vec3 bank = mix(vec3(0.028, 0.022, 0.013), vec3(0.12, 0.095, 0.055), smoothstep(0.05, 0.4, above));
    bank = mix(bank, vec3(0.055, 0.085, 0.028), smoothstep(0.55, 0.8, above + (grain - 0.5) * 0.9));
    bank *= earth * (0.55 + 0.9 * tuft) * mix(0.6, 1.0, getShadowMask());
    float soft = max(fwidth(drop), 0.02);
    outgoingLight = mix(outgoingLight, bank, 1.0 - smoothstep(uSunk - soft, uSunk + soft, drop));
  }
}
`

export function compileWater(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + PARS)
    .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>')
    .replace('#include <opaque_fragment>', SURFACE + '#include <opaque_fragment>')
}

export function createWaterMaterial({
  color = waterDefaults.color,
  wind = waterDefaults.wind,
  shore,
  sunk = waterDefaults.sunk,
}: WaterOptions = {}) {
  // With no shore map every spot reads as open water.
  const open = new T.DataTexture(new Uint8Array([Math.round(128 + SHORE_REACH * SHORE_STEPS)]), 1, 1, T.RedFormat)
  open.needsUpdate = true
  const hasShore = Boolean(shore)
  const uniforms = {
    uWaterNoise: { value: envNoise() },
    uWaterWind: { value: wind },
    uShoreMap: { value: shore?.texture ?? open },
    uShoreRect: { value: shore?.rect ?? new T.Vector4(0, 0, 0, 0) },
    uSunk: { value: hasShore ? sunk : 0 },
  }
  // Flat layers leave the depth alone and are drawn in order (src/city.ts).
  const material = new T.MeshLambertMaterial({ color, depthWrite: false })
  material.name = 'water'
  material.userData.uniforms = uniforms
  material.userData.wind = uniforms.uWaterWind
  material.userData.hasShore = hasShore
  attachHotCompile('water', material, 'water', compileWater)
  // Bind each material's own uniforms before running the shared hot-reloadable shader transform.
  const hotCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, atmosphere, uniforms)
    hotCompile(shader, renderer)
  }
  let initialized = false
  registerLiveObject('water', material, (mat, p) => {
    if (!initialized) {
      initialized = true
      return
    }
    mat.color.set(p.color)
    mat.userData.uniforms.uWaterWind.value = p.wind
    if (mat.userData.hasShore) mat.userData.uniforms.uSunk.value = p.sunk
  })
  return material
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('water', m))
  import.meta.hot.accept((mod) => {
    if (mod?.compileWater) reloadShaderScope('water', mod.compileWater)
  })
}
