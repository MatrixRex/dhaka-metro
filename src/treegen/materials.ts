// Shared tree materials: bark, foliage, alpha-test depth (shadow) materials.
// Wind is injected into the standard materials' vertex shaders (and the matching depth materials),
// so shadows move with the wind.
import * as T from 'three'
import { ALPHA_TEST } from './types'

export interface WindState {
  uWindTime: { value: number }
  uWindStrength: { value: number }
  uWindDir: { value: T.Vector2 }
}

export function makeWindState(): WindState {
  return {
    uWindTime: { value: 0 },
    uWindStrength: { value: 0.6 },
    uWindDir: { value: new T.Vector2(1, 0.35).normalize() },
  }
}

/** GLSL injected right after `#include <begin_vertex>`; expects attribute vec4 aWind (sway, bend, flutterAmp, phase). */
const WIND_PARS = /* glsl */ `
attribute vec4 aWind;
uniform float uWindTime;
uniform float uWindStrength;
uniform vec2 uWindDir;
`

const WIND_BODY = /* glsl */ `
#ifdef USE_INSTANCING
  mat4 treeIM = instanceMatrix;
#else
  mat4 treeIM = mat4( 1.0 );
#endif
{
  vec3 treeOrigin = ( modelMatrix * treeIM * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  float treePhase = dot( treeOrigin.xz, vec2( 0.173, 0.231 ) );
  float tt = uWindTime;
  float ws = uWindStrength;
  vec3 wDir = vec3( uWindDir.x, 0.0, uWindDir.y );
  // trunk / whole-crown sway
  float sway = sin( tt * 0.85 + treePhase ) + 0.42 * sin( tt * 2.05 + treePhase * 1.7 + 1.3 );
  vec3 disp = wDir * ( sway * aWind.x * 0.26 * ws );
  // branch bending (gust waves travelling through the crown)
  float bend = sin( tt * 1.65 + treePhase * 2.1 + transformed.y * 0.32 ) * 0.68
             + sin( tt * 3.2 + treePhase + dot( transformed.xz, vec2( 0.45, 0.37 ) ) ) * 0.32;
  disp += wDir * ( bend * aWind.y * 0.2 * ws );
  disp.y -= abs( bend ) * aWind.y * 0.05 * ws;
  // leaf flutter
  float fl = sin( tt * 8.3 + aWind.w + dot( transformed, vec3( 1.9, 2.7, 1.3 ) ) ) * 0.62
           + sin( tt * 13.1 + aWind.w * 1.7 + transformed.y * 1.1 ) * 0.38;
  disp += vec3( uWindDir.x, 0.38, uWindDir.y ) * ( fl * aWind.z * 0.085 * ws );
  float sc2 = max( dot( treeIM[ 0 ].xyz, treeIM[ 0 ].xyz ), 1e-6 );
  transformed += transpose( mat3( treeIM ) ) * disp / sc2;
}
`

export function injectWindVertex(shader: T.WebGLProgramParametersWithUniforms, wind: WindState) {
  shader.uniforms.uWindTime = wind.uWindTime
  shader.uniforms.uWindStrength = wind.uWindStrength
  shader.uniforms.uWindDir = wind.uWindDir
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + WIND_PARS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + WIND_BODY)
}

/** Screen-door noise used by both the leaf cut-out and the LOD cross-fade. */
export const DITHER_PARS = /* glsl */ `
float treeNoise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
`
/** Per-instance aFade: 0 = solid, t > 0 drops the pixels below t, -t keeps exactly those. */
export function lodFade(shader: T.WebGLProgramParametersWithUniforms, noFade: { value: number }) {
  shader.uniforms.uNoFade = noFade
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aFade;\nuniform float uNoFade;\nvarying float vFade;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade * ( 1.0 - uNoFade );')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vFade;\n' + DITHER_PARS)
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if ( vFade > 0.0 && treeNoise( gl_FragCoord.xy ) < vFade ) discard;
  if ( vFade < 0.0 && treeNoise( gl_FragCoord.xy ) >= -vFade ) discard;`)
}

export interface TreeMaterials {
  /** 1 while baking: no LOD fade, hard alpha threshold */
  uNoFade: { value: number }
  wind: WindState
  foliage: T.MeshStandardMaterial
  foliageDepth: T.MeshDepthMaterial
  /**
   * kathbadam's leaves: its own texture (the shared atlas when it is not given), no young / old leaf shift, a
   * cooler back-light and no noise in the leaf cut-out
   */
  foliageKathbadam: T.MeshStandardMaterial
  foliageKathbadamDepth: T.MeshDepthMaterial
  barkBroad: T.MeshStandardMaterial
  barkBroadDepth: T.MeshDepthMaterial
  barkPalm: T.MeshStandardMaterial
  barkPalmDepth: T.MeshDepthMaterial
  /** kathbadam's own grey-brown bark with lichen (the broadleaf bark when its maps are not given) */
  barkKathbadam: T.MeshStandardMaterial
  barkKathbadamDepth: T.MeshDepthMaterial
  /** strength of the young / old leaf colour variation (0 = off) */
  uAgeVar: { value: number }
  /** 1 = show the baked vertex AO only */
  uAoView: { value: number }
  /** 1 = opaque flat-shaded faces, no alpha (for wireframe inspection) */
  uSolid: { value: number }
}

/** back-light colour through kathbadam's leaves (the shared one, 1.28 / 1.22 / 0.7, turns them yellow) */
const KATH_THRU = '0.95, 1.12, 0.82'

export interface FoliageLook {
  translucent: number
  roughness: number
  normalStrength: number
}

export function createTreeMaterials(foliageMap: T.Texture, barkBroadTex: T.Texture, barkBroadNTex: T.Texture, barkPalmTex: T.Texture, barkPalmNTex: T.Texture, look: FoliageLook = { translucent: 0.75, roughness: 0.82, normalStrength: 1.0 }, barkKathbadam?: { map: T.Texture; normal: T.Texture }, foliageKathbadamMap?: T.Texture): TreeMaterials {
  const wind = makeWindState()

  // ---------------- foliage
  const uTranslucency = { value: look.translucent }
  const uAoView = { value: 0 }
  const uSolid = { value: 0 }
  const uNoFade = { value: 0 }
  const uAgeVar = { value: 1 }
  const solidView = (shader: T.WebGLProgramParametersWithUniforms, rgb: string) => {
    shader.uniforms.uSolid = uSolid
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSolid;')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
  if ( uSolid > 0.5 ) {
    vec3 solidN = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
    gl_FragColor = vec4( vec3( ${rgb} ) * ( 0.3 + 0.7 * abs( dot( solidN, normalize( vec3( 0.4, 0.75, 0.55 ) ) ) ) ), 1.0 );
  }`)
  }
  const aoView = (shader: T.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uAoView = uAoView
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAo;\nvarying float vAo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAo = aAo;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uAoView;\nvarying float vAo;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nif ( uAoView > 0.5 ) gl_FragColor = vec4( vec3( vAo ), 1.0 );')
  }
  /** `kath`: kathbadam's variant; everything it changes is behind it, so the shared material compiles as before */
  const makeFoliage = (map: T.Texture, kath: boolean) => {
  const foliage = new T.MeshStandardMaterial({
    map,
    vertexColors: true,
    side: T.DoubleSide,
    alphaTest: ALPHA_TEST,
    roughness: look.roughness,
    metalness: 0,
    dithering: true,
  })
  foliage.onBeforeCompile = (shader) => {
    injectWindVertex(shader, wind)
    lodFade(shader, uNoFade)
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNoFade;')
    aoView(shader)
    solidView(shader, '0.45, 0.62, 0.36')
    // leaf age: one value per card, broken up into roughly leaf-sized patches across the atlas
    shader.uniforms.uAgeVar = uAgeVar
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAge;\nattribute float aStem;\nvarying vec3 vLeaf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf = vec3( aAge, aWind.w, aStem );')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uAgeVar;
varying vec3 vLeaf;
float leafHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  // a mirrored card would show its drawn stem sticking out at the free end: drop what is not leaf there
  if ( vLeaf.z < 0.22 && diffuseColor.g - diffuseColor.r < 0.004 ) discard;
  ${kath ? '' : `{
    // jittered cells about 80 atlas pixels wide, different on every card
    vec2 q = vMapUv * vec2( textureSize( map, 0 ) ) / 80.0;
    q += 0.45 * vec2( sin( q.y * 2.3 ), sin( q.x * 2.9 ) );
    float n = leafHash( floor( q ) + floor( vLeaf.y * 97.0 ) );
    float age = clamp( vLeaf.x * 0.75 + ( n - 0.5 ) * 0.9, -1.0, 1.0 );
    vec3 shift = age > 0.0 ? mix( vec3( 1.0 ), vec3( 1.5, 1.28, 0.7 ), age ) : mix( vec3( 1.0 ), vec3( 0.72, 0.7, 0.82 ), -age );
    // the odd yellowing leaf
    if ( n > 0.965 && vLeaf.x < 0.1 ) shift = vec3( 2.3, 1.35, 0.45 );
    // green pixels only, so flowers and stems keep their colour
    float green = smoothstep( 0.0, 0.03, diffuseColor.g - diffuseColor.r );
    if ( vLeaf.z < 1.5 ) diffuseColor.rgb *= mix( vec3( 1.0 ), shift, green * clamp( uAgeVar, 0.0, 2.0 ) );
    else {
      // palm fronds: greyer than their picture, then yellow and finally dry brown as they age
      float lum = dot( diffuseColor.rgb, vec3( 0.3, 0.6, 0.1 ) );
      vec3 frond = mix( diffuseColor.rgb, vec3( lum ), 0.32 );
      float ragged = vLeaf.x + ( leafHash( floor( q * 2.0 ) ) - 0.5 ) * 0.22 * step( 0.02, vLeaf.x );
      frond = mix( frond, lum * vec3( 1.6, 1.32, 0.42 ), smoothstep( 0.22, 0.95, ragged ) );
      diffuseColor.rgb = mix( frond, lum * vec3( 1.55, 0.98, 0.52 ), smoothstep( 0.95, 1.4, ragged ) );
    }
  }`}`)
    // leaf cut-out (no fade of cards turning edge-on: the user does not want it on any tree)
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `
  if ( uSolid < 0.5 ) {
    #ifdef ALPHA_TO_COVERAGE
    // With MSAA the leaf's edge covers part of the pixel's samples, and needs no noise.
    diffuseColor.a = clamp( ( diffuseColor.a - alphaTest ) / max( fwidth( diffuseColor.a ), 0.001 ) + 0.5, 0.0, 1.0 );
    if ( diffuseColor.a <= 0.0 ) discard;
    #else
    if ( diffuseColor.a < alphaTest + ( treeNoise( gl_FragCoord.xy + vec2( 47.0, 17.0 ) ) - 0.5 ) * ${kath ? '0.0' : '0.45'} * ( 1.0 - uNoFade ) ) discard;
    #endif
  } else diffuseColor.a = 1.0;`)
    shader.uniforms.uTranslucency = uTranslucency
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTranslucency;')
      // cards are double sided but lit by the crown normal: never flip it on back faces
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );')
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
reflectedLight.directSpecular = vec3( 0.0 );
reflectedLight.indirectDiffuse *= 1.3;
#if NUM_DIR_LIGHTS > 0
{
  // back-light transmission through leaf cards
  vec3 tL = directionalLights[ 0 ].direction;
  vec3 tV = normalize( vViewPosition );
  float thru = pow( saturate( dot( -tV, tL ) ), 2.0 );
  vec3 thruCol = diffuseColor.rgb * vec3( ${kath ? KATH_THRU : '1.28, 1.22, 0.7'} );
  reflectedLight.directDiffuse += directionalLights[ 0 ].color * thruCol * ( thru * uTranslucency * RECIPROCAL_PI );
}
#endif`,
      )
  }
  foliage.customProgramCacheKey = () => (kath ? 'tree-foliage-kathbadam-v4' : 'tree-foliage-v6')
  return foliage
  }
  const foliage = makeFoliage(foliageMap, false)
  const foliageKathbadam = makeFoliage(foliageKathbadamMap ?? foliageMap, true)


  // ---------------- bark
  function makeBark(map: T.Texture, normalMap: T.Texture, tileHint: string, rough: number, nScale: number): [T.MeshStandardMaterial, T.MeshDepthMaterial] {
    const m = new T.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new T.Vector2(nScale, nScale),
      vertexColors: true,
      roughness: rough,
      metalness: 0,
      side: T.FrontSide,
    })
    m.onBeforeCompile = (shader) => {
      injectWindVertex(shader, wind)
      lodFade(shader, uNoFade)
      aoView(shader)
      solidView(shader, '0.6, 0.52, 0.45')
    }
    m.customProgramCacheKey = () => 'tree-bark-' + tileHint
    const d = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.FrontSide })
    d.onBeforeCompile = (shader) => {
      injectWindVertex(shader, wind)
      lodFade(shader, uNoFade)
    }
    d.customProgramCacheKey = () => 'tree-bark-depth-' + tileHint
    return [m, d]
  }
  const [barkBroadMat, barkBroadDepth] = makeBark(barkBroadTex, barkBroadNTex, 'broad', 0.95, look.normalStrength)
  const [barkPalmMat, barkPalmDepth] = makeBark(barkPalmTex, barkPalmNTex, 'palm', 0.88, look.normalStrength * 1.1)
  // smoother than the other broadleaf barks, so its shallow fissures get a lighter normal map
  const [barkKathMat, barkKathDepth] = makeBark(barkKathbadam?.map ?? barkBroadTex, barkKathbadam?.normal ?? barkBroadNTex, 'kathbadam', 0.9, look.normalStrength * 0.8)

  // ---------------- shadow depth for foliage (alpha cutout, same wind)
  const makeFoliageDepth = (map: T.Texture) => {
    const d = new T.MeshDepthMaterial({
      depthPacking: T.RGBADepthPacking,
      map,
      alphaTest: ALPHA_TEST,
      side: T.DoubleSide,
    })
    d.onBeforeCompile = (shader) => {
      injectWindVertex(shader, wind)
      lodFade(shader, uNoFade)
    }
    d.customProgramCacheKey = () => 'tree-foliage-depth-v1'
    return d
  }
  const foliageDepth = makeFoliageDepth(foliageMap)
  const foliageKathbadamDepth = makeFoliageDepth(foliageKathbadamMap ?? foliageMap)

  return { wind, foliage, foliageDepth, foliageKathbadam, foliageKathbadamDepth, barkBroad: barkBroadMat, barkBroadDepth, barkPalm: barkPalmMat, barkPalmDepth, barkKathbadam: barkKathMat, barkKathbadamDepth: barkKathDepth, uAoView, uSolid, uNoFade, uAgeVar }
}
