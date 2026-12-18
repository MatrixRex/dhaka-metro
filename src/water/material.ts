// Rivers, lakes and ponds (src/city.ts). A Lambert material, so that the murky body colour,
// shadows and fog come from three.js; on top of it go a reflection of the sky and the glint of
// the sun or moon off ripples read from the shared noise map. See Docs/Systems/water.md.
import * as T from 'three'
import { ATMOSPHERE_GLSL, atmosphere } from '../env/atmosphere'
import { envNoise } from '../env/noise'

export type WaterOptions = {
  /** Colour of the silty water itself, seen looking down into it. */
  color?: T.ColorRepresentation
  /** 0 is a mirror, 1 the usual breeze, 2 choppy. */
  wind?: number
}

const PARS = /* glsl */ `
uniform sampler2D uWaterNoise;
uniform float uWaterWind;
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
  vec2 p = vWaterPos.xz + uOrigin.xz;
  // Metres of water under one pixel, between its short and long axes.
  vec2 dx = dFdx(p), dy = dFdy(p);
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

  outgoingLight = mix(body, envSky(normalize(ray)) * vec3(0.9, 0.93, 0.93), fresnel);

  float shade = getShadowMask();
  float sunUp = smoothstep(-0.01, 0.05, uSunDir.y) * uDaylight;
  float moonUp = smoothstep(0.0, 0.12, uMoonDir.y) * (1.0 - smoothstep(0.0, 0.35, uDaylight));
  vec3 glint = vec3(0.0);
  if (sunUp > 0.0) glint += uSunColor * sunUp * min(waterGlint(n, view, uSunDir, rough) * 0.55, 6.0);
  if (moonUp > 0.0) glint += vec3(0.2, 0.26, 0.38) * moonUp * min(waterGlint(n, view, uMoonDir, rough + 0.02) * 0.6, 5.0);
  outgoingLight += glint * shade;
}
`

export function createWaterMaterial({ color = '#4d5640', wind = 1 }: WaterOptions = {}) {
  const uniforms = { uWaterNoise: { value: envNoise() }, uWaterWind: { value: wind } }
  // Flat layers leave the depth alone and are drawn in order (src/city.ts).
  const material = new T.MeshLambertMaterial({ color, depthWrite: false })
  material.name = 'water'
  material.userData.wind = uniforms.uWaterWind
  material.customProgramCacheKey = () => 'water'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, atmosphere, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>')
      .replace('#include <opaque_fragment>', SURFACE + '#include <opaque_fragment>')
  }
  return material
}
