// The wall material: the architecture master shader (src/architecture/material.ts) with the overlay
// block in front of it. Posters, collages, slogans, murals, stains and stencilled ads come from one
// atlas (overlay-atlas.ts) through the ARCH_OVERLAY hook: laid over the plaster after its texture and
// before the weathering, so rain streaks and grime fall over them. Browser only.
import * as T from 'three'
import {
  applyArchitectureParams,
  compileArchitecture,
  createArchitectureUniforms,
  getArchitectureTextures,
  type ArchitectureUniforms,
} from '../architecture/material'
import { withBevel } from '../bevel/shader'
import { registerLiveObject } from '../editor/live'
import type { ArchitectureParams } from '../editor/schemas'
import { acceptConfigHmr } from '../editor/store'
import { attachHotCompile, reloadShaderScope } from '../editor/shader-hot'
import { patch } from '../nightlight'
import { KIND_CODE, OVERLAY_CELLS } from './overlays'
import wallDefaults from './params.json' with { type: 'json' }
import type { WallgenParams } from './types'

const VERTEX = /* glsl */ `
attribute float aPart;
attribute vec4 aOverlayA;
attribute vec4 aOverlayB;
varying vec4 vOverlayA;
varying vec4 vOverlayB;`

const FRAGMENT = /* glsl */ `
#define ARCH_OVERLAY
uniform sampler2D uOverlayAtlas;
uniform vec4 uOverlayCells[32];
uniform float uOverlayKind[32];
uniform vec2 uOverlayFade;
uniform float uOverlayTear;
uniform float uOverlayDebug;
varying vec4 vOverlayA;
varying vec4 vOverlayB;

// One overlay item. l: its local UV (0-1 inside), gx/gy: screen derivatives of l (taken outside any
// branch), nz: one envNoise tap in wall metres, texCol: the plaster texture's colour.
vec3 wallOverlayItem(vec3 col, vec4 ov, vec2 gx, vec2 gy, vec4 nz, vec3 texCol) {
  if (ov.z < -0.5) return col;
  vec2 l = ov.xy;
  if (l.x < 0.0 || l.x > 1.0 || l.y < 0.0 || l.y > 1.0) return col;
  int ci = int(ov.z + 0.5);
  vec4 r = uOverlayCells[ci];
  vec2 size = r.zw - r.xy;
  vec4 tex = textureGrad(uOverlayAtlas, r.xy + l * size, gx * size, gy * size);
  float kind = uOverlayKind[ci];
  float seed = ov.w;
  float a = tex.a;
  // The atlas is premultiplied.
  vec3 rgb = tex.rgb / max(a, 1e-4);
  float age = mix(uOverlayFade.x, uOverlayFade.y, fract(seed * 7.31 + 0.17));
  if (uOverlayDebug > 0.5) {
    float e = min(min(l.x, 1.0 - l.x), min(l.y, 1.0 - l.y));
    vec3 tint = kind < 0.5 ? vec3(1.0, 0.1, 0.8) : kind < 1.5 ? vec3(0.1, 0.8, 1.0) : vec3(1.0, 0.7, 0.1);
    return mix(mix(col, tint, 0.25), tint, step(e, 0.02));
  }
  if (kind < 0.5) {
    // Pasted paper: ragged edges, torn-off patches (more toward the bottom), sun-bleached with age.
    float e = min(min(l.x * size.x / size.y, (1.0 - l.x) * size.x / size.y), min(l.y, 1.0 - l.y));
    float rag = (nz.a - 0.5) * 0.05 * (0.4 + uOverlayTear);
    a *= smoothstep(0.0, 0.012, e + rag - 0.008 * uOverlayTear);
    float tearBias = 0.42 * uOverlayTear * (1.0 - l.y) + (fract(seed * 13.7) - 0.5) * 0.35 - 0.35;
    float torn = smoothstep(0.66, 0.72, nz.g + tearBias * (0.3 + age));
    a *= 1.0 - torn;
    float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = mix(rgb, vec3(lum) * vec3(1.02, 1.0, 0.9) * 0.7 + vec3(0.2, 0.19, 0.16), age);
    // The plaster's grain shows through thin paper.
    rgb *= 0.86 + 0.14 * texCol / 0.8;
    return mix(col, rgb, a);
  }
  if (kind < 1.5) {
    // Paint on plaster: takes the plaster's grain, flakes and fades where old.
    float luma = dot(texCol, vec3(0.2126, 0.7152, 0.0722));
    float flake = smoothstep(0.7, 0.8, nz.b) * smoothstep(0.15, 0.6, age);
    a *= 1.0 - flake * 0.6;
    rgb = mix(rgb, vec3(dot(rgb, vec3(0.333))) * 0.9 + 0.08, age * 0.45);
    return mix(col, rgb * luma / 0.8, a);
  }
  // Stain: darkens what is under it.
  return col * mix(vec3(1.0), rgb, a);
}

vec3 archOverlay(vec3 base, vec3 texCol) {
  vec2 gxA = dFdx(vOverlayA.xy), gyA = dFdy(vOverlayA.xy);
  vec2 gxB = dFdx(vOverlayB.xy), gyB = dFdy(vOverlayB.xy);
  vec4 nz = archNoiseAt(vArchUv, vec2(0.0), vec2(2.4), vec2(0.13, 0.71));
  vec3 col = wallOverlayItem(base, vOverlayA, gxA, gyA, nz, texCol);
  return wallOverlayItem(col, vOverlayB, gxB, gyB, nz.gbar, texCol);
}
`

/** Puts the wall block in; compileArchitecture then puts its own declarations in front of it. */
export function injectWallOverlay(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>' + VERTEX)
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvOverlayA = aOverlayA;\nvOverlayB = aOverlayB;')
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + FRAGMENT)
}

export function compileWall(shader: T.WebGLProgramParametersWithUniforms) {
  injectWallOverlay(shader)
  compileArchitecture(shader)
}

type WallUniforms = {
  uOverlayAtlas: T.IUniform<T.Texture>
  uOverlayCells: T.IUniform<T.Vector4[]>
  uOverlayKind: T.IUniform<number[]>
  uOverlayFade: T.IUniform<T.Vector2>
  uOverlayTear: T.IUniform<number>
  uOverlayDebug: T.IUniform<number>
}

export type WallMaterialOptions = {
  /** Render-space y of the ground, for the rising grime. */
  baseY?: number
  /** Resolver of the architecture textures (same as the buildings, so they are shared). */
  url?: (file: string) => string
  atlas: T.Texture
}

function applyWallParams(mat: T.Material, p: WallgenParams) {
  const u = mat.userData.uniforms as ArchitectureUniforms & WallUniforms & { uArchWeatherScale: T.IUniform<number> }
  mat.userData.wallgen = p
  u.uArchGrimeH.value = p.shader.grimeHeight
  u.uArchWeatherScale.value = p.shader.weatherScale
  u.uOverlayFade.value.set(p.overlays.fadeMin, p.overlays.fadeMax)
  u.uOverlayTear.value = p.overlays.tear
}

export function createWallMaterial(options: WallMaterialOptions): T.MeshStandardMaterial {
  const { baseY = 0, url = (file: string) => '/materials/architecture/' + file, atlas } = options
  const bundle = getArchitectureTextures(url)
  const archUniforms = createArchitectureUniforms(bundle)
  const defaults = wallDefaults as WallgenParams
  const extra = {
    uArchUseAttr: { value: 1 },
    uArchFixedLayer: { value: 0 },
    uArchBaseY: { value: baseY },
    uArchWeatherScale: { value: defaults.shader.weatherScale },
    uArchMetalFlag: { value: 1 },
  }
  const wall: WallUniforms = {
    uOverlayAtlas: { value: atlas },
    uOverlayCells: { value: OVERLAY_CELLS.map((c) => new T.Vector4(...c.rect)) },
    uOverlayKind: { value: OVERLAY_CELLS.map((c) => KIND_CODE[c.kind]) },
    uOverlayFade: { value: new T.Vector2(defaults.overlays.fadeMin, defaults.overlays.fadeMax) },
    uOverlayTear: { value: defaults.overlays.tear },
    uOverlayDebug: { value: 0 },
  }
  archUniforms.uArchGrimeH.value = defaults.shader.grimeHeight
  atlas.userData.shared = true

  const material = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true })
  material.name = 'wall'
  material.userData.uniforms = { ...archUniforms, ...extra, ...wall }
  material.userData.wallgen = defaults
  material.userData.ready = bundle.ready

  attachHotCompile('wall', material, 'wall-v1', withBevel(compileWall))
  const hotCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, archUniforms, extra, wall)
    hotCompile(shader, renderer)
  }
  patch(material, {})

  registerLiveObject('architecture', material, (mat, p: ArchitectureParams) => {
    applyArchitectureParams(mat.userData.uniforms as ArchitectureUniforms, p)
    // The wall's own grime height wins over the buildings'.
    ;(mat.userData.uniforms as ArchitectureUniforms).uArchGrimeH.value = (mat.userData.wallgen as WallgenParams).shader.grimeHeight
  })
  registerLiveObject('wallgen', material, (mat, p) => applyWallParams(mat, p))
  return material
}

/** Show each overlay item's rectangle (paper pink, paint blue, stain orange). */
export function setOverlayDebug(material: T.Material, on: boolean) {
  ;(material.userData.uniforms as WallUniforms).uOverlayDebug.value = on ? 1 : 0
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('wallgen', m))
  import.meta.hot.accept((mod) => {
    if (mod?.compileWall) reloadShaderScope('wall', withBevel(mod.compileWall))
  })
}
