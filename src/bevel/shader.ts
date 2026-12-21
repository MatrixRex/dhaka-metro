// Bevel sub shader, part 2: the shader chunk. A fake bevel on hard edges, convex and concave:
// the shading normal rolls from the face's own normal toward the neighbouring face's across a
// band of `width` metres, so edges catch a highlight and hold a soft contact line without any
// geometry. Needs the attributes from bakeBevel() (src/bevel/bake.ts); meshes without them are
// untouched.
//
// Using it from a master shader (any MeshStandardMaterial-based one):
//   1. bake:    geometry = bakeBevel(geometry).geometry
//   2. compile: call compileBevel(shader) from the master's onBeforeCompile, AFTER the master's
//               own edits (or wrap it: withBevel(compileMaster)). It adds its own attributes,
//               varyings and the shared uniforms; nothing else to bind.
// The normal is changed just before `emissivemap_fragment`, so it must run after the master has
// set `normal`, and before lighting. Colour, roughness and AO stay the master's.
import * as T from 'three'
import bevelDefaults from './params.json' with { type: 'json' }
import { registerLiveHandler } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import type { BevelParams } from '../editor/schemas'

/** One set shared by every material that uses the bevel: one slider moves them all. */
export const bevelUniforms = {
  uBevelWidth: { value: bevelDefaults.width },
  uBevelStrength: { value: bevelDefaults.strength },
  uBevelProfile: { value: bevelDefaults.profile },
  uBevelMinPx: { value: bevelDefaults.minPixels },
  /** 0 = shaded, 1 = show the bevel band (red convex, blue concave) for debugging. */
  uBevelDebug: { value: 0 },
  /** Camera-distance fade (view-space depth, metres): full until start, gone by end. End <= 0 = no distance fade
   *  (the default here, so the architecture keeps its look). */
  uBevelFadeStart: { value: 0 },
  uBevelFadeEnd: { value: 0 },
}

/** The train's own sets (src/train-bevel.ts): its narrower width, every other slider shared.
 *  The exterior also fades by camera distance, so it only shows close up; the cab and saloon
 *  are always seen close and keep it (the pixel-width fade still applies). */
const trainWidth = { value: bevelDefaults.trainWidth }
export const trainBevelUniforms = {
  ...bevelUniforms,
  uBevelWidth: trainWidth,
  uBevelFadeStart: { value: bevelDefaults.trainFadeStart },
  uBevelFadeEnd: { value: bevelDefaults.trainFadeEnd },
}
export const trainInteriorBevelUniforms = { ...bevelUniforms, uBevelWidth: trainWidth }

export function applyBevelParams(p: BevelParams) {
  bevelUniforms.uBevelWidth.value = p.width
  bevelUniforms.uBevelStrength.value = p.strength
  bevelUniforms.uBevelProfile.value = p.profile
  bevelUniforms.uBevelMinPx.value = p.minPixels
  trainBevelUniforms.uBevelWidth.value = p.trainWidth
  trainBevelUniforms.uBevelFadeStart.value = p.trainFadeStart
  trainBevelUniforms.uBevelFadeEnd.value = p.trainFadeEnd
}
registerLiveHandler('bevel', applyBevelParams)

const VERTEX_PARS = /* glsl */ `
attribute vec4 aBevelD;
attribute vec4 aBevelA;
varying vec4 vBevelD;
varying vec4 vBevelA;`

// Distances are in model units: scale them by the object's (and instance's) uniform scale so
// the band is the same width in metres whatever the object's size.
const VERTEX_MAIN = /* glsl */ `
float bevelScale = length(modelMatrix[0].xyz);
#ifdef USE_INSTANCING
bevelScale *= length(instanceMatrix[0].xyz);
#endif
vBevelD = aBevelD * bevelScale;
vBevelA = aBevelA;`

export const BEVEL_GLSL = /* glsl */ `
uniform float uBevelWidth;
uniform float uBevelStrength;
uniform float uBevelProfile;
uniform float uBevelMinPx;
uniform float uBevelDebug;
uniform float uBevelFadeStart;
uniform float uBevelFadeEnd;
varying vec4 vBevelD;
varying vec4 vBevelA;

// N: shading normal (view space). P: fragment position (view space).
// Per slot j: vBevelD[j] is the distance to a hard edge's line (affine across the face, so exact
// per fragment), vBevelA[j] its signed dihedral / PI (+ convex, - concave, 0 = unused). The
// direction to the edge is minus the gradient of that distance, found from screen derivatives.
vec3 bevelNormal(vec3 N, vec3 P) {
  // Derivatives first, outside any branch.
  vec3 dp1 = dFdx(P), dp2 = dFdy(P);
  vec4 dd1 = dFdx(vBevelD), dd2 = dFdy(vBevelD);
  vec3 Ng = cross(dp1, dp2);
  vec3 r1 = cross(dp2, Ng), r2 = cross(Ng, dp1);
  float inv = 1.0 / max(dot(Ng, Ng), 1e-20);

  // Gone when the band is under a pixel or two wide: no shimmer at distance.
  float px = max(max(length(dp1), length(dp2)), 1e-5);
  float vis = smoothstep(0.5 * uBevelMinPx, 2.0 * uBevelMinPx, uBevelWidth / px) * uBevelStrength;
  if (uBevelFadeEnd > 0.0) vis *= 1.0 - smoothstep(uBevelFadeStart, uBevelFadeEnd, -P.z);
  // Faded out (far away or under a pixel or two): skip the edge loop entirely.
  if (vis <= 0.0) {
    bevelMark = 0.0;
    return N;
  }
  float w = max(uBevelWidth, 1e-4);

  vec3 acc = N;
  float mark = 0.0;
  for (int j = 0; j < 4; j++) {
    float ang = vBevelA[j];
    float t = 1.0 - clamp(vBevelD[j] / w, 0.0, 1.0);
    if (ang == 0.0 || t <= 0.0) continue;
    vec3 grad = (dd1[j] * r1 + dd2[j] * r2) * inv;
    float gl = length(grad);
    if (gl < 1e-5) continue;
    vec3 toEdge = -grad / gl;
    // Half the dihedral at the edge itself, so both faces meet on the same bisector normal.
    float a = abs(ang) * 1.5707963 * vis * pow(t, uBevelProfile);
    float s = ang > 0.0 ? 1.0 : -1.0;
    acc = normalize(acc * cos(a) + toEdge * (s * sin(a)));
    mark = max(mark, t * s);
  }
  bevelMark = mark;
  return acc;
}`

/**
 * Adds the bevel to a MeshStandardMaterial shader. Call after the master's own replacements.
 * Returns nothing; `bevelUniforms` are attached by reference.
 */
export function compileBevel(shader: T.WebGLProgramParametersWithUniforms, uniforms: typeof bevelUniforms = bevelUniforms) {
  Object.assign(shader.uniforms, uniforms)
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>' + VERTEX_PARS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>' + VERTEX_MAIN)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nfloat bevelMark;' + BEVEL_GLSL)
    .replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
normal = bevelNormal(normal, -vViewPosition);
if (uBevelDebug > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, bevelMark > 0.0 ? vec3(1.0, 0.15, 0.1) : vec3(0.1, 0.35, 1.0), clamp(abs(bevelMark), 0.0, 1.0));`,
    )
}

/** `onBeforeCompile` for a master: its own compile, then the bevel. */
export function withBevel<F extends (shader: T.WebGLProgramParametersWithUniforms, renderer: T.WebGLRenderer) => void>(
  compileMaster: F,
): (shader: T.WebGLProgramParametersWithUniforms, renderer: T.WebGLRenderer) => void {
  return (shader, renderer) => {
    compileMaster(shader, renderer)
    compileBevel(shader)
  }
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('bevel', m))
}
