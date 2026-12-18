// Tone mapping happens once, at the end of the post-processing chain (post.ts), over the
// whole frame. Colours that were given as "what the screen should show" (the sky, the
// cab's screens) are turned here into the light that tone maps back to them. The fog, which
// is patched into three's chunks here, takes the sky's colours.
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

/**
 * The clear sky's radiance along a unit direction at or above the horizon. The sky and the fog
 * both use it, so that whatever fades out meets what stands behind it.
 */
export const SKY_BASE_GLSL = /* glsl */ `
#ifndef SKY_BASE
#define SKY_BASE
vec3 skyClear(vec3 d, vec3 sun, vec3 zenith, vec3 horizon, vec3 sunSide, vec3 glow) {
  float up = max(d.y, 0.0);
  float toward = dot(d.xz, sun.xz) / max(length(d.xz) * length(sun.xz), 1e-4) * 0.5 + 0.5;
  // At dawn and dusk the warm band hugs the side the sun is on.
  vec3 c = mix(mix(horizon, sunSide, toward * toward * toward), zenith, pow(up, 0.45));
  float f = max(dot(d, sun), 0.0);
  float f2 = f * f, f8 = f2 * f2 * f2 * f2;
  return c + glow * (f8 * 0.22 + pow(f, 64.0) * 0.4) * (1.0 - smoothstep(0.0, 0.5, up));
}
float skyHash(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float skyNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x),
    mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + 1.0), f.x), f.y);
}
// One ring of far buildings: so many plots to the circle, each with its own height.
float skyBlocks(float turn, float e, float px, float count, float low, float high, float share) {
  float x = turn * count, i = mod(floor(x), count), f = fract(x);
  float h = skyHash(vec2(i, count));
  float top = step(1.0 - share, skyHash(vec2(count, i))) * (low + (high - low) * h * h);
  float side = clamp(px * count * 0.16, 0.02, 0.5);
  float box = smoothstep(0.0, side, f) * smoothstep(0.0, side, 0.86 - f + side);
  float sharp = box * (1.0 - smoothstep(top - px, top + px, e)) * step(0.0001, top);
  // Too many plots to a pixel: their average outline.
  float mean = share * 0.8 * (1.0 - smoothstep(low, high * 0.6, e));
  return mix(sharp, mean, smoothstep(0.25, 0.6, px * count * 0.16));
}
/**
 * The far city and its trees standing on the horizon, faint in the haze and fixed to the
 * compass. px is the angle a pixel spans.
 */
vec3 skyCity(vec3 c, vec3 d, float px, float lamps) {
  float e = d.y;
  if (e > 0.045 || e < -0.03) return c;
  vec2 ring = d.xz / max(length(d.xz), 1e-4);
  float turn = atan(ring.y, ring.x) * 0.15915494 + 0.5;
  float district = smoothstep(0.3, 0.75, skyNoise(ring * 7.0 + 7.3));
  float trees = 0.001 + 0.009 * skyNoise(ring * 45.0 + 3.1) + 0.004 * skyNoise(ring * 190.0);
  float cover = 1.0 - smoothstep(trees - px, trees + px, e);
  cover = max(cover, skyBlocks(turn, e, px, 520.0, 0.004, 0.011 + 0.01 * district, 0.75));
  cover = max(cover, skyBlocks(turn, e, px, 230.0, 0.008, 0.017 + 0.019 * district, 0.12 + 0.2 * district));
  cover *= smoothstep(-0.024, -0.002, e);
  c = mix(c, c * vec3(0.7, 0.75, 0.85), cover * 0.8);
  if (lamps > 0.0) {
    vec2 grid = vec2(turn * 1500.0, e / 0.0024), f = fract(grid) - 0.5;
    float pick = skyHash(mod(floor(grid), vec2(1500.0, 4096.0)));
    float spot = step(0.9, pick) * (1.0 - smoothstep(0.15, 0.5, length(f)));
    float lit = mix(spot, 0.025, smoothstep(0.0009, 0.0022, px));
    c += lamps * cover * lit * mix(vec3(0.3, 0.16, 0.06), vec3(0.2, 0.22, 0.26), step(0.975, pick));
  }
  return c;
}
/**
 * The ground past what is drawn, seen through the haze: roofs and trees as a faint mottling,
 * anchored to the world. eye is the camera's place in the world, y its height over the ground.
 */
vec3 skyLand(vec3 c, vec3 d, float px, vec3 eye, float lamps) {
  if (d.y > -0.002 || eye.y <= 0.0) return c;
  float away = eye.y / -d.y;
  vec2 p = eye.xz + d.xz * away;
  // Metres of ground under a pixel, along the view; detail fades before it can shimmer.
  float foot = away * px / -d.y;
  float broad = (skyNoise(p / 190.0) - 0.5) * (1.0 - smoothstep(50.0, 190.0, foot));
  float fine = (skyNoise(p / 46.0 + 17.0) - 0.5) * (1.0 - smoothstep(12.0, 46.0, foot));
  float roofs = (step(0.6, skyHash(floor(p / 17.0))) - 0.4) * (1.0 - smoothstep(4.0, 15.0, foot));
  float near = smoothstep(0.004, 0.06, -d.y);
  c *= 1.0 + near * (broad * 0.3 + fine * 0.28 + roofs * 0.16 - 0.02);
  // Looked down on, there is less air in the way and the city's own tone shows.
  float woods = smoothstep(0.5, 0.8, 0.6 * skyNoise(p / 110.0 + 5.0) + 0.4 * skyNoise(p / 29.0))
    * (1.0 - smoothstep(10.0, 40.0, foot));
  c *= mix(vec3(1.0), vec3(0.72, 0.8, 0.68), woods * near);
  c *= mix(vec3(1.0), vec3(0.52, 0.52, 0.51), smoothstep(0.0, 0.2, -d.y));
  if (lamps > 0.0) {
    float spot = step(0.93, skyHash(floor(p / 14.0) + 5.0)) * (1.0 - smoothstep(0.15, 0.5, length(fract(p / 14.0) - 0.5)));
    c += lamps * near * mix(spot, 0.012, smoothstep(2.0, 9.0, foot)) * vec3(0.16, 0.085, 0.03);
  }
  return c;
}
#endif
`

/**
 * What the fog needs of the sky, shared by every material with fog, as seven vec3: sun direction,
 * zenith, horizon, horizon on the sun's side, glow (env/atmosphere.ts); then the camera's far
 * plane and the height of the ground and of the haze over it; then the render origin's x and z
 * and how far the city's lamps are lit. world.ts sets the far plane and the origin.
 */
export const fogSky = new Float32Array(21)
const FOG_GROUND = -14,
  FOG_HEIGHT = 45
fogSky.set([FOG_GROUND, FOG_HEIGHT], 16)

/** How thick the haze is between two heights, against what the density alone says. */
export function fogThickness(from: number, to: number) {
  const a = Math.max(0, (from - FOG_GROUND) / FOG_HEIGHT),
    b = Math.max(0, (to - FOG_GROUND) / FOG_HEIGHT)
  const mean = Math.abs(b - a) < 0.01 ? Math.exp(-a) : (Math.exp(-a) - Math.exp(-b)) / (b - a)
  // From well above the roofs the city below is seen through clearer air.
  return (0.45 + 0.75 * mean) / (1 + Math.max(0, from - 15) / 140)
}

// Fog is mixed in linear light and tone mapped afterwards. Its colour is the sky's in the
// direction looked, bluer in the middle distance, and it lies thicker near the ground.
T.ShaderChunk.fog_pars_vertex += `
#ifdef USE_FOG
  varying vec3 vFogRay;
#endif
`
// From the camera to the vertex, in world directions: the view matrix only turns.
T.ShaderChunk.fog_vertex += `
#ifdef USE_FOG
  vFogRay = mvPosition.xyz * mat3( viewMatrix );
#endif
`
T.ShaderChunk.fog_pars_fragment += `
#ifdef USE_FOG
  varying vec3 vFogRay;
  #ifdef FOG_EXP2
    uniform vec3 fogSky[ 7 ];
    ${SKY_BASE_GLSL}
  #endif
#endif
`
// Far more of the bright haze comes through in linear light than it would mixed on screen, the
// more so the darker the surface is against it. The factor is bent to match: a power that grows
// with that difference, fitted against AgX. No fog and full fog are unchanged, as is anything
// brighter than the fog.
T.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFar_ = fogSky[ 5 ].x;
    float fogDistance = length( vFogRay );
    float fogFrom = max( ( cameraPosition.y - fogSky[ 5 ].y ) / fogSky[ 5 ].z, 0.0 );
    float fogTo = max( ( cameraPosition.y + vFogRay.y - fogSky[ 5 ].y ) / fogSky[ 5 ].z, 0.0 );
    float fogMean = abs( fogTo - fogFrom ) < 0.01 ? exp( -fogFrom )
      : ( exp( -fogFrom ) - exp( -fogTo ) ) / ( fogTo - fogFrom );
    float fogDeep = fogDensity * fogDistance * ( 0.45 + 0.75 * fogMean )
      / ( 1.0 + max( cameraPosition.y - 15.0, 0.0 ) / 140.0 );
    vec3 fogRayDir = vFogRay / max( fogDistance, 1e-4 );
    float fogPixel = length( fwidth( fogRayDir ) );
    float fogFactor = 1.0 - exp( -fogDeep * fogDeep );
    vec3 fogTint = fogColor;
    if ( fogFar_ > 0.0 ) {
      // Nothing may show the edge of what is drawn.
      // Ragged, and fixed to the ground, or it would show as a circle from high up.
      vec2 fogPlace = cameraPosition.xz + vFogRay.xz + fogSky[ 6 ].xy;
      float fogRag = 1.0 + ( 0.2 * skyNoise( fogPlace / 90.0 ) + 0.12 * skyNoise( fogPlace / 27.0 ) )
        * smoothstep( 30.0, 150.0, cameraPosition.y );
      fogFactor = max( fogFactor, smoothstep( 0.5 * fogFar_, 0.98 * fogFar_, fogDistance * fogRag ) );
      vec3 fogDir = normalize( vec3( fogRayDir.x, max( fogRayDir.y, 0.0 ), fogRayDir.z ) );
      fogTint = skyClear( fogDir, fogSky[ 0 ], fogSky[ 1 ], fogSky[ 2 ], fogSky[ 3 ], fogSky[ 4 ] );
      fogTint = mix( mix( fogTint, fogSky[ 1 ], 0.4 - 0.2 * smoothstep( 20.0, 150.0, cameraPosition.y ) ), fogTint, smoothstep( 0.15, 0.9, fogFactor ) );
      // Where all but gone, a surface shows what the dome draws behind the far plane.
      if ( fogFactor > 0.55 ) {
        vec3 fogEye = cameraPosition + vec3( fogSky[ 6 ].x, -fogSky[ 5 ].y, fogSky[ 6 ].y );
        vec3 fogBeyond = skyCity( skyLand( fogTint, fogRayDir, fogPixel, fogEye, fogSky[ 6 ].z ),
          fogRayDir, fogPixel, fogSky[ 6 ].z );
        fogTint = mix( fogTint, fogBeyond, smoothstep( 0.55, 0.95, fogFactor ) );
      }
    }
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
    vec3 fogTint = fogColor;
  #endif
  float fogUnder = clamp( dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) )
    / max( dot( fogTint, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4 ), 0.01, 1.0 );
  float fogShare = pow( fogFactor, 1.0 - ( 0.25 + 0.65 * fogFactor ) * log( fogUnder ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogShare );
#endif
`
// Built-in materials carry their own copies of the fog's uniforms; ShaderMaterials copy
// UniformsLib.fog. A typed array is copied by reference, so all of them see one set.
for (const uniforms of [T.UniformsLib.fog, ...Object.values(T.ShaderLib).map((s) => s.uniforms)] as Record<
  string,
  T.IUniform
>[])
  if (uniforms === (T.UniformsLib.fog as unknown) || uniforms.fogColor) uniforms.fogSky = { value: fogSky }

/** The bend for see-through haze and for estimates, where the surface behind is not known. */
export const HAZE_CURVE = 2.3
