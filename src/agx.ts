// Tone mapping now happens once, at the end of the post-processing chain (post.ts), over the
// whole frame. Colours that were given as "what the screen should show" (fog, the drawn
// sky, the cab's screens) are turned here into the light that tone maps back to them.
import * as T from 'three'

/** AgX as in three's tonemapping chunk, both ways. Linear sRGB in and out, without exposure. */
export const AGX_GLSL = /* glsl */ `
const mat3 gradeToRec2020 = mat3(
  vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
const mat3 gradeFromRec2020 = mat3(
  vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
const mat3 gradeInset = mat3(
  vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
  vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
  vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
const mat3 gradeOutset = mat3(
  vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
  vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
  vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
const float GRADE_MIN_EV = -12.47393, GRADE_MAX_EV = 4.026069;
vec3 gradeSigmoid(vec3 x) {
  vec3 x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agxForward(vec3 c) {
  c = gradeInset * (gradeToRec2020 * c);
  c = clamp((log2(max(c, 1e-10)) - GRADE_MIN_EV) / (GRADE_MAX_EV - GRADE_MIN_EV), 0.0, 1.0);
  c = gradeOutset * gradeSigmoid(c);
  return clamp(gradeFromRec2020 * pow(max(c, 0.0), vec3(2.2)), 0.0, 1.0);
}
// The inverse matrices are written out, as GLSL's inverse() is not exact enough at 16 bits.
vec3 agxInverse(vec3 shown) {
  vec3 y = pow(max(gradeToRec2020 * shown, 0.0), vec3(1.0 / 2.2));
  y = clamp(inverse(gradeOutset) * y, 0.0, 0.999);
  vec3 low = vec3(0.0), high = vec3(1.0);
  for (int i = 0; i < 14; i++) {
    vec3 middle = 0.5 * (low + high);
    vec3 under = step(gradeSigmoid(middle), y);
    low = mix(low, middle, under);
    high = mix(middle, high, under);
  }
  vec3 c = exp2(low * (GRADE_MAX_EV - GRADE_MIN_EV) + GRADE_MIN_EV);
  return max(gradeFromRec2020 * (inverse(gradeInset) * c), 0.0);
}
`

const matrix = (...columns: number[]) => new T.Matrix3().fromArray(columns)
const toRec = matrix(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.088, 0.0433, 0.0113, 0.8956)
const fromRec = matrix(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187)
const insetBack = matrix(
  0.856627153315983, 0.137318972929847, 0.11189821299995,
  0.0951212405381588, 0.761241990602591, 0.0767994186031903,
  0.0482516061458583, 0.101439036467562, 0.811302368396859,
).invert()
const outsetBack = matrix(
  1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
  -0.11060664309660323, 1.157823702216272, -0.11060664309660294,
  -0.016493938717834573, -0.016493938717834257, 1.2519364065950405,
).invert()
const sigmoid = (x: number) =>
  15.5 * x ** 6 - 40.14 * x ** 5 + 31.96 * x ** 4 - 6.868 * x ** 3 + 0.4298 * x ** 2 + 0.1191 * x - 0.00232
const v = new T.Vector3()

/** The linear light that AgX at this exposure shows as `shown`. */
export function agxInverse(shown: T.Color, exposure: number, out = new T.Color()) {
  v.set(shown.r, shown.g, shown.b).applyMatrix3(toRec)
  v.set(Math.max(0, v.x) ** (1 / 2.2), Math.max(0, v.y) ** (1 / 2.2), Math.max(0, v.z) ** (1 / 2.2))
  v.applyMatrix3(outsetBack)
  const solve = (y: number) => {
    let low = 0,
      high = 1
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2
      if (sigmoid(middle) < y) low = middle
      else high = middle
    }
    return 2 ** (low * (4.026069 + 12.47393) - 12.47393)
  }
  v.set(solve(Math.min(0.999, v.x)), solve(Math.min(0.999, v.y)), solve(Math.min(0.999, v.z)))
  v.applyMatrix3(insetBack).applyMatrix3(fromRec)
  return out.setRGB(Math.max(0, v.x) / exposure, Math.max(0, v.y) / exposure, Math.max(0, v.z) / exposure)
}

/**
 * Makes an unlit screen or sign show its own colours, whatever the tone mapping does to the
 * lit world. `most` keeps its whites from glowing.
 */
export function displayReferred(material: T.MeshBasicMaterial, most = 2.2) {
  if (material.userData.displayReferred) return
  material.userData.displayReferred = true
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float toneMappingExposure;\n' + AGX_GLSL)
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
  // Whites may go far enough past one to bloom; strong colours are held lower, or every
  // coloured button and sign would shine. Capped as a whole, so that hues keep.
  vec3 given = gl_FragColor.rgb;
  float white = min(given.r, min(given.g, given.b)) / max(max(given.r, given.g), max(given.b, 1e-4));
  float cap = mix(min(1.6, ${most.toFixed(2)}), ${most.toFixed(2)}, smoothstep(0.3, 0.7, white));
  vec3 shownAs = agxInverse(given);
  shownAs *= min(1.0, cap / max(max(shownAs.r, shownAs.g), max(shownAs.b, 1e-4)));
  gl_FragColor.rgb = shownAs / toneMappingExposure;`,
      )
  }
  material.customProgramCacheKey = () => 'display-referred-' + most
}

// Fog is now mixed in linear light and tone mapped afterwards. That lets far more of the
// bright haze through than mixing on screen did, the more so the darker the surface is
// against it. The factor is bent to match: a power that grows with that difference, fitted
// against AgX. No fog and full fog are unchanged, as is anything brighter than the fog.
const before = T.ShaderChunk.fog_fragment
T.ShaderChunk.fog_fragment = before.replace(
  'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
  `float fogUnder = clamp( dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) )
    / max( dot( fogColor, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4 ), 0.01, 1.0 );
  float fogShare = pow( fogFactor, 1.0 - ( 0.25 + 0.65 * fogFactor ) * log( fogUnder ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogShare );`,
)
if (T.ShaderChunk.fog_fragment === before) throw new Error('The fog patch did not match the shader chunk')

/** The bend for see-through haze and for estimates, where the surface behind is not known. */
export const HAZE_CURVE = 2.3
