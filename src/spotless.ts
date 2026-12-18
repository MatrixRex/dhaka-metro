// Every spot light with a shadow costs a material one more varying, and the vehicle, building
// and tree shaders are close enough to the limit already. Three writes the light counts into
// the shader text, so they cannot be redefined: the chunks that read them are inlined here
// with the counts turned to zero.
import * as T from 'three'

const CHUNKS = [
  'shadowmap_pars_vertex',
  'shadowmap_vertex',
  'shadowmap_pars_fragment',
  'shadowmask_pars_fragment',
  'lights_pars_begin',
  'lights_fragment_begin',
] as const

/**
 * The material takes no spot light shadows; with `dark`, no spot lights either.
 * Call before the material is first compiled.
 */
export function spotless(material: T.Material, dark = false) {
  const compile = material.onBeforeCompile,
    key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => key + ',spotless' + +dark
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer)
    for (const name of CHUNKS) {
      let chunk = T.ShaderChunk[name]
        .replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g, '0')
        .replace(/NUM_SPOT_LIGHT_SHADOWS/g, '0')
        .replace(/NUM_SPOT_LIGHT_COORDS/g, '0')
      if (dark) chunk = chunk.replace(/NUM_SPOT_LIGHTS/g, '0')
      const include = '#include <' + name + '>'
      shader.vertexShader = shader.vertexShader.replace(include, () => chunk)
      shader.fragmentShader = shader.fragmentShader.replace(include, () => chunk)
    }
  }
}
