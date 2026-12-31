// The one LOD cross-fade dither, for every system: the screen-door noise the trees have always used
// (it hides a level change best), with the shared timer of ./policy.ts (stepFade, fadeDitherPair).
//
// Convention (as fadeDitherPair gives it): fade 0 draws everything; +t drops the pixels whose noise
// is below t (fading out); -t keeps exactly those (fading in). Two levels at +t and -t cover every
// pixel once between them: no holes, no double-drawn pixels, no z-fighting between them.
//
// Instanced trees carry the value per instance (src/treegen/materials.ts lodFade). Merged meshes,
// such as road and prop chunks, carry it per mesh: withLodDither() adds a uLodFade uniform to a
// material, and setLodFade() gives a fading mesh its own copy of that material (same program, its
// own uniform), put back when the fade ends. LodController does this for items registered with
// `fade: true`.
import * as T from 'three'

/** The screen-door noise. Guarded, so that a shader may include it more than once. */
export const LOD_DITHER_PARS = /* glsl */ `
#ifndef LOD_DITHER_PARS
#define LOD_DITHER_PARS
float treeNoise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
#endif
`

/** The discard for a fade value `v` (a GLSL float expression) in the convention above. */
export const lodDitherDiscard = (v: string) => /* glsl */ `
  if ( ${v} > 0.0 && treeNoise( gl_FragCoord.xy ) < ${v} ) discard;
  if ( ${v} < 0.0 && treeNoise( gl_FragCoord.xy ) >= -( ${v} ) ) discard;`

/**
 * Lets LodController cross-fade meshes drawn with this material. Call last, after any other
 * onBeforeCompile patch. The fade is read from the material that is drawing (`this`), so the
 * per-mesh copies of setLodFade() share the program and keep their own value.
 */
export function withLodDither<M extends T.Material>(material: M): M {
  if (material.userData.lodFade) return material
  material.userData.lodFade = { value: 0 }
  const compile = material.onBeforeCompile
  const key = material.customProgramCacheKey
  material.onBeforeCompile = function (this: T.Material, shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms.uLodFade = this.userData.lodFade
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLodFade;\n' + LOD_DITHER_PARS)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + lodDitherDiscard('uLodFade'))
  }
  material.customProgramCacheKey = function (this: T.Material) {
    return key.call(this) + '|lod-dither'
  }
  return material
}

type FadeData = { base: T.Material; copy: T.Material }
const FADE = 'lodFadeMaterial'

/** Draws `mesh` at fade `value`. 0 puts its own material back. Materials without withLodDither() are left alone. */
export function setLodFade(mesh: T.Mesh, value: number) {
  const data = mesh.userData[FADE] as FadeData | undefined
  if (value === 0) {
    if (data && mesh.material === data.copy) mesh.material = data.base
    return
  }
  const base = data?.base ?? (mesh.material as T.Material)
  if (Array.isArray(base) || !base.userData?.lodFade) return
  let copy = data?.copy
  if (!copy) {
    // Material.clone deep-copies userData through JSON; keep it out of the copy and share it instead.
    const userData = base.userData
    base.userData = {}
    copy = base.clone()
    base.userData = userData
    copy.userData = { ...userData, lodFade: { value: 0 } }
    copy.onBeforeCompile = base.onBeforeCompile
    copy.customProgramCacheKey = base.customProgramCacheKey
    mesh.userData[FADE] = { base, copy } satisfies FadeData
  }
  copy.userData.lodFade.value = value
  mesh.material = copy
}

/** Puts back the mesh's own material and frees its fade copy. */
export function clearLodFade(mesh: T.Mesh) {
  const data = mesh.userData[FADE] as FadeData | undefined
  if (!data) return
  if (mesh.material === data.copy) mesh.material = data.base
  data.copy.dispose()
  delete mesh.userData[FADE]
}
