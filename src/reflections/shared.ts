import * as T from 'three'
import defaults from './params.json' with { type: 'json' }
import { registerLiveHandler } from '../editor/live'
import type { ReflectionsParams } from '../editor/schemas'

/** Empty 1×1 black cubemap bound before the first live capture so shaders never sample unbound units. */
function makeFallbackCube(): T.CubeTexture {
  const data = new Uint8Array([0, 0, 0, 255])
  const cube = new T.CubeTexture(
    Array.from({ length: 6 }, () => new T.DataTexture(data, 1, 1)),
  )
  cube.minFilter = T.LinearMipmapLinearFilter
  cube.magFilter = T.LinearFilter
  cube.generateMipmaps = true
  cube.needsUpdate = true
  return cube
}

const fallbackCube = makeFallbackCube()

/** Set to 1 while rendering reflection probes so the sky dome outputs ground below the horizon. */
export const probeGroundUniform = { value: 0 }

/** Live tunable reflection config (synced from src/reflections/params.json). */
export const reflectionConfig: ReflectionsParams = { ...defaults }

/** Shared uniforms sampled by both the train glass and bodywork PBR shaders. */
export const trainEnvUniforms = {
  uTrainEnv: { value: fallbackCube as T.CubeTexture },
  uTrainEnvMaxMip: { value: 7.0 },
  uTrainEnvCapturePos: { value: new T.Vector3(0, 2.54, 8) },
  uTrainEnvAxis: { value: new T.Vector3(0, 0, 1) },
  uReflEnabled: { value: defaults.enabled ? 1.0 : 0.0 },
  uReflBoxHalfX: { value: defaults.boxHalfX },
  uReflBoxHalfY: { value: defaults.boxHalfY },
  uReflBoxFloorY: { value: defaults.boxFloorY },
  uReflBoxHalfZ: { value: defaults.boxHalfZ },
  uReflParallax: { value: defaults.parallaxStrength },
  uReflSkyFadeStart: { value: defaults.skyFadeStart },
  uReflSkyFadeEnd: { value: defaults.skyFadeEnd },
  uReflPaintClearcoat: { value: defaults.paintClearcoat },
  uEnamelStationFill: { value: defaults.enamelStationFill },
  uWindscreenDust: { value: defaults.windscreenDust },
  uReflSteelIntensity: { value: defaults.steelIntensity },
  uReflRoofIntensity: { value: defaults.roofIntensity },
  uReflMetalIntensity: { value: defaults.metalIntensity },
  uReflGlassReflectivity: { value: defaults.glassReflectivity },
}

export function applyReflectionConfig(data: ReflectionsParams): void {
  Object.assign(reflectionConfig, data)
  trainEnvUniforms.uReflEnabled.value = data.enabled ? 1.0 : 0.0
  trainEnvUniforms.uReflBoxHalfX.value = data.boxHalfX
  trainEnvUniforms.uReflBoxHalfY.value = data.boxHalfY
  trainEnvUniforms.uReflBoxFloorY.value = data.boxFloorY
  trainEnvUniforms.uReflBoxHalfZ.value = data.boxHalfZ
  trainEnvUniforms.uReflParallax.value = data.parallaxStrength
  trainEnvUniforms.uReflSkyFadeStart.value = data.skyFadeStart
  trainEnvUniforms.uReflSkyFadeEnd.value = data.skyFadeEnd
  trainEnvUniforms.uReflPaintClearcoat.value = data.paintClearcoat
  trainEnvUniforms.uEnamelStationFill.value = data.enamelStationFill
  trainEnvUniforms.uWindscreenDust.value = data.windscreenDust
  trainEnvUniforms.uReflSteelIntensity.value = data.steelIntensity
  trainEnvUniforms.uReflRoofIntensity.value = data.roofIntensity
  trainEnvUniforms.uReflMetalIntensity.value = data.metalIntensity
  trainEnvUniforms.uReflGlassReflectivity.value = data.glassReflectivity
}

registerLiveHandler('reflections', applyReflectionConfig)

/** Sets the active dynamic cubemap texture and its max mip level. */
export function setTrainEnvMap(texture: T.CubeTexture, size: number): void {
  trainEnvUniforms.uTrainEnv.value = texture
  trainEnvUniforms.uTrainEnvMaxMip.value = Math.max(1, Math.floor(Math.log2(size)))
}

/**
 * Shared GLSL corridor box-projected cubemap parallax (BPCEM) with smooth sky-blend.
 * Projects reflection rays from the moving train against a corridor proxy anchored at
 * the cubemap's exact capture position, giving smooth per-frame parallax across all 6 cars
 * while keeping the sun, moon and clouds correctly at infinity.
 */
export const TRAIN_ENV_GLSL = /* glsl */ `
uniform samplerCube uTrainEnv;
uniform float uTrainEnvMaxMip;
uniform vec3 uTrainEnvCapturePos;
uniform vec3 uTrainEnvAxis;
uniform float uReflEnabled;
uniform float uReflBoxHalfX;
uniform float uReflBoxHalfY;
uniform float uReflBoxFloorY;
uniform float uReflBoxHalfZ;
uniform float uReflParallax;
uniform float uReflSkyFadeStart;
uniform float uReflSkyFadeEnd;

vec3 trainEnvDir(vec3 worldPos, vec3 ray) {
  vec3 dir = normalize(ray);
  if (uReflParallax <= 0.001) return dir;
  vec3 axis = normalize(vec3(uTrainEnvAxis.x, 0.0, uTrainEnvAxis.z));
  vec3 rgt = vec3(axis.z, 0.0, -axis.x);
  vec3 rel = worldPos - uTrainEnvCapturePos;
  vec3 pLocal = vec3(dot(rel, rgt), rel.y, dot(rel, axis));
  vec3 dLocal = vec3(dot(dir, rgt), dir.y, dot(dir, axis));
  vec3 bMin = vec3(-uReflBoxHalfX, uReflBoxFloorY, -uReflBoxHalfZ);
  vec3 bMax = vec3( uReflBoxHalfX, uReflBoxHalfY,  uReflBoxHalfZ);
  vec3 pClamped = clamp(pLocal, bMin + 0.5, bMax - 0.5);
  vec3 dSafe = vec3(
    abs(dLocal.x) < 1e-4 ? 1e-4 : dLocal.x,
    abs(dLocal.y) < 1e-4 ? 1e-4 : dLocal.y,
    abs(dLocal.z) < 1e-4 ? 1e-4 : dLocal.z
  );
  vec3 tPos = max((bMax - pClamped) / dSafe, (bMin - pClamped) / dSafe);
  float tHit = max(min(min(tPos.x, tPos.y), tPos.z), 0.0);
  vec3 hitLocal = pClamped + dLocal * tHit;
  vec3 hitWorld = normalize(rgt * hitLocal.x + vec3(0.0, hitLocal.y, 0.0) + axis * hitLocal.z);
  float distFade = 1.0 - smoothstep(uReflBoxHalfZ * 0.72, uReflBoxHalfZ * 1.45, abs(pLocal.z));
  float skyFade = 1.0 - smoothstep(uReflSkyFadeStart, uReflSkyFadeEnd, dir.y);
  float blend = clamp(uReflParallax * distFade * skyFade, 0.0, 1.0);
  return normalize(mix(dir, hitWorld, blend));
}

vec3 sampleTrainEnvSharp(vec3 worldPos, vec3 ray) {
  vec3 c = textureCube(uTrainEnv, trainEnvDir(worldPos, ray)).rgb;
  // Soft highlight knee keeps crisp sun/lamp glints without blowing out bloom.
  return c / (1.0 + max(max(c.r, c.g), c.b) * 0.08);
}

vec3 sampleTrainEnv(vec3 worldPos, vec3 ray, float lod) {
  return sampleTrainEnvSharp(worldPos, ray);
}
`

export type TrainReflectRole = 'steel' | 'paint' | 'roof' | 'metal'

const patchedMaterials = new WeakSet<T.Material>()

/**
 * Patches a MeshStandardMaterial on the train to sample the live parallax-corrected
 * dynamic cubemap (Forza/Gran Turismo style: roughness-mapped specular IBL + optional
 * glossy automotive clearcoat layer on painted cab/livery).
 *
 * Call BEFORE `nightlight.patch()` / `patchTree()` so both hooks chain cleanly.
 */
export function trainReflect<M extends T.MeshStandardMaterial>(
  material: M,
  role: TrainReflectRole = 'paint',
): M {
  if (patchedMaterials.has(material)) return material
  patchedMaterials.add(material)
  // Do not also bind the static sky-only PMREM envMap; we replace indirect specular directly.
  material.envMap = null
  const prevCompile = material.onBeforeCompile
  const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey')
  const prevKey = own ? material.customProgramCacheKey() : prevCompile.toString()
  material.customProgramCacheKey = () => [prevKey, 'trainRefl', role].join('|')

  material.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(material, shader, renderer)
    Object.assign(shader.uniforms, trainEnvUniforms)

    const roleUniform =
      role === 'steel'
        ? 'uReflSteelIntensity'
        : role === 'roof'
          ? 'uReflRoofIntensity'
          : role === 'metal'
            ? 'uReflMetalIntensity'
            : 'uReflPaintClearcoat'

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTrainReflPos;
varying vec3 vTrainReflNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
{
  vec4 trp = vec4(transformed, 1.0);
  vec3 trn = objectNormal;
  #ifdef USE_INSTANCING
    trp = instanceMatrix * trp;
    trn = mat3(instanceMatrix) * trn;
  #endif
  vTrainReflPos = (modelMatrix * trp).xyz;
  vTrainReflNormal = normalize(mat3(modelMatrix) * trn);
}`,
      )

    const specularInjection =
      role === 'paint'
        ? /* glsl */ `
if (uReflEnabled > 0.5) {
  // The mapped normal, so reflections break over the seams and rivets under the paint.
  vec3 trN = inverseTransformDirection(normal, viewMatrix);
  vec3 trI = normalize(vTrainReflPos - cameraPosition);
  vec3 trR = reflect(trI, trN);
  float trNdotV = max(dot(trN, -trI), 0.0);
  // The GGX lobe width is proportional to roughness squared. Use at least
  // the footprint of one pixel on the curved cap to filter station trusses.
  // Box-filtered cube mips are narrower than a GGX prefilter.
  // Broaden the footprint to integrate the linear station light banks.
  float lobe = material.roughness;
  float footprint = max(length(dFdx(trR)), length(dFdy(trR)));
  float baseLod = clamp(uTrainEnvMaxMip + log2(max(lobe, footprint)), 0.0, uTrainEnvMaxMip);
  vec3 baseEnv = sampleTrainEnvLod(vTrainReflPos, trR, baseLod);
  float fresnel = 0.04 + 0.96 * pow(1.0 - trNdotV, 5.0);
  float clearFresnel = 0.06 + 0.94 * pow(1.0 - trNdotV, 4.0);
  float coat = ${roleUniform};
  // Subtle upward sky-vs-street horizon contrast keeps painted curves glossy and grounded.
  reflectedLight.indirectSpecular += baseEnv * mix(0.06, 0.35, fresnel) * coat * 0.65;
  reflectedLight.indirectSpecular += baseEnv * clearFresnel * coat * 0.95;
}`
        : /* glsl */ `
if (uReflEnabled > 0.5) {
  // Use the fragment normal, including tangent-space roller marks and welds.
  vec3 trN = inverseTransformDirection(normal, viewMatrix);
  vec3 trI = normalize(vTrainReflPos - cameraPosition);
  vec3 trR = reflect(trI, trN);
  float trNdotV = max(dot(trN, -trI), 0.0);
  float trRough = clamp(material.roughness, 0.08, 0.95);
  // Keep brushed steel softer so it reads like stainless steel rather than liquid chrome.
  float trLod = clamp(trRough * uTrainEnvMaxMip * ${role === 'steel' ? '0.72' : '0.78'}, 0.0, uTrainEnvMaxMip);
  vec3 trEnv = sampleTrainEnvLod(vTrainReflPos, trR, trLod);
  vec3 trF0 = mix(vec3(0.04), diffuseColor.rgb, material.metalness);
  vec3 trFresnel = trF0 + (max(vec3(1.0 - trRough), trF0) - trF0) * pow(1.0 - trNdotV, 5.0);
  float gain = ${roleUniform};
  reflectedLight.indirectSpecular += trEnv * trFresnel * gain;
}`

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTrainReflPos;
varying vec3 vTrainReflNormal;
uniform float ${roleUniform};
${TRAIN_ENV_GLSL}
vec3 sampleTrainEnvLod(vec3 worldPos, vec3 ray, float lod) {
  vec3 c = textureCubeLodEXT(uTrainEnv, trainEnvDir(worldPos, ray), lod).rgb;
  return c / (1.0 + max(max(c.r, c.g), c.b) * 0.08);
}`,
      )
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${specularInjection}`)
  }

  return material
}
