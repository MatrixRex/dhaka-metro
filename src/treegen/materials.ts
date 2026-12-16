// Shared tree materials: bark, foliage, alpha-test depth (shadow) materials, overdraw debug material.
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
  barkBroad: T.MeshStandardMaterial
  barkBroadDepth: T.MeshDepthMaterial
  barkPalm: T.MeshStandardMaterial
  barkPalmDepth: T.MeshDepthMaterial
  overdraw: T.ShaderMaterial
  overdrawBark: T.MeshBasicMaterial
  /** 1 = show the baked vertex AO only */
  uAoView: { value: number }
  /** 1 = opaque flat-shaded faces, no alpha (for wireframe inspection) */
  uSolid: { value: number }
}

export interface FoliageLook {
  translucent: number
  roughness: number
  normalStrength: number
}

export function createTreeMaterials(foliageMap: T.Texture, barkBroadTex: T.Texture, barkBroadNTex: T.Texture, barkPalmTex: T.Texture, barkPalmNTex: T.Texture, look: FoliageLook = { translucent: 0.75, roughness: 0.82, normalStrength: 1.0 }): TreeMaterials {
  const wind = makeWindState()

  // ---------------- foliage
  const foliage = new T.MeshStandardMaterial({
    map: foliageMap,
    vertexColors: true,
    side: T.DoubleSide,
    alphaTest: ALPHA_TEST,
    roughness: look.roughness,
    metalness: 0,
    dithering: true,
  })
  const uTranslucency = { value: look.translucent }
  const uAoView = { value: 0 }
  const uSolid = { value: 0 }
  const uNoFade = { value: 0 }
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
  foliage.onBeforeCompile = (shader) => {
    injectWindVertex(shader, wind)
    lodFade(shader, uNoFade)
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNoFade;')
    aoView(shader)
    solidView(shader, '0.45, 0.62, 0.36')
    // cards seen edge-on fade out, so their planes do not read as streaks
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `
  if ( uSolid < 0.5 ) {
    vec3 cardN = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
    diffuseColor.a *= mix( smoothstep( 0.03, 0.28, abs( dot( cardN, normalize( vViewPosition ) ) ) ), 1.0, uNoFade );
    if ( diffuseColor.a < alphaTest + ( treeNoise( gl_FragCoord.xy + vec2( 47.0, 17.0 ) ) - 0.5 ) * 0.45 * ( 1.0 - uNoFade ) ) discard;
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
  vec3 thruCol = diffuseColor.rgb * vec3( 1.28, 1.22, 0.7 );
  reflectedLight.directDiffuse += directionalLights[ 0 ].color * thruCol * ( thru * uTranslucency * RECIPROCAL_PI );
}
#endif`,
      )
  }
  foliage.customProgramCacheKey = () => 'tree-foliage-v1'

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

  // ---------------- shadow depth for foliage (alpha cutout, same wind)
  const foliageDepth = new T.MeshDepthMaterial({
    depthPacking: T.RGBADepthPacking,
    map: foliageMap,
    alphaTest: ALPHA_TEST,
    side: T.DoubleSide,
  })
  foliageDepth.onBeforeCompile = (shader) => {
    injectWindVertex(shader, wind)
    lodFade(shader, uNoFade)
  }
  foliageDepth.customProgramCacheKey = () => 'tree-foliage-depth-v1'

  // ---------------- leaf overdraw debug (additive layers)
  const overdraw = new T.ShaderMaterial({
    uniforms: {
      uMap: { value: foliageMap },
      uAlphaTest: { value: ALPHA_TEST },
      uLayerColor: { value: new T.Color(0.2, 0.24, 0.07) },
      uWindTime: wind.uWindTime,
      uWindStrength: wind.uWindStrength,
      uWindDir: wind.uWindDir,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      ${WIND_PARS}
      void main() {
        vUv = uv;
        #include <begin_vertex>
        ${WIND_BODY}
        vec4 mv = viewMatrix * modelMatrix * vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mv = viewMatrix * modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
        #endif
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uAlphaTest;
      uniform vec3 uLayerColor;
      varying vec2 vUv;
      void main() {
        float a = texture2D( uMap, vUv ).a;
        if ( a < uAlphaTest ) discard;
        gl_FragColor = vec4( uLayerColor, 1.0 );
      }
    `,
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: T.DoubleSide,
    toneMapped: false,
  })
  const overdrawBark = new T.MeshBasicMaterial({ color: 0x1a1a1a, toneMapped: false })

  return { wind, foliage, foliageDepth, barkBroad: barkBroadMat, barkBroadDepth, barkPalm: barkPalmMat, barkPalmDepth, overdraw, overdrawBark, uAoView, uSolid, uNoFade }
}
