// Artificial light as shader terms, so that lamps, windows and lit cabins cost no real lights
// and never cause a recompile. Every patched material shares these uniforms.
import * as T from 'three'

export const night = {
  uLamps: { value: 0 },
  uWindows: { value: 0 },
  uLitFraction: { value: 0.35 },
  uInteriorFill: { value: new T.Color(0, 0, 0) },
  uStationFill: { value: new T.Color(0, 0, 0) },
  /** Render space to the space of each of the two nearest station halls. */
  uStationBox: { value: [new T.Matrix4(), new T.Matrix4()] },
  /** Where the real station lights hang, in render space, and how far up each one is. */
  uStationLit: { value: Array.from({ length: 6 }, () => new T.Vector4()) },
}

// Materials that take the sky environment's light need less of the
// hemisphere's. The rest do not see the environment and keep it all.
T.ShaderChunk.lights_fragment_begin = T.ShaderChunk.lights_fragment_begin.replace(
  /irradiance \+= getHemisphereLightIrradiance\( hemisphereLights\[ i \], geometryNormal \);/,
  `irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
			#if defined( STANDARD ) && defined( USE_ENVMAP )
				irradiance *= HEMISPHERE_WITH_SKY;
			#endif`,
)
T.ShaderChunk.lights_pars_begin = '#define HEMISPHERE_WITH_SKY 0.75\n' + T.ShaderChunk.lights_pars_begin

// Only surfaces that visibly mirror the sky sample it: on every Standard material it cost
// integrated graphics several milliseconds a frame.
let environment: T.Texture | null = null
const mirrors: T.MeshStandardMaterial[] = []

export function reflect<M extends T.MeshStandardMaterial>(material: M) {
  material.envMap = environment
  material.envMapIntensity = 0.35
  mirrors.push(material)
  material.addEventListener('dispose', () => {
    const index = mirrors.indexOf(material)
    if (index >= 0) mirrors.splice(index, 1)
  })
  return material
}

/** Must first be called before the shaders are compiled. The texture is never replaced after. */
export function setEnvironment(texture: T.Texture) {
  if (environment === texture) return
  environment = texture
  for (const material of mirrors) material.envMap = texture
}

export type Flags = {
  /** 'attribute' reads a per-vertex `interior` flag; 'always' is inside a cabin throughout. */
  interior?: 'none' | 'attribute' | 'always'
  /** Scales the cabin light, for the dimmer driving cab. */
  cabin?: number
  station?: boolean
}

const patched = new WeakSet<T.Material>()

export function patch(material: T.Material, flags: Flags) {
  if (patched.has(material)) return material
  patched.add(material)
  const { interior = 'none', cabin = 1, station = false } = flags
  const compile = material.onBeforeCompile
  const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey')
  const key = own ? material.customProgramCacheKey() : compile.toString()
  const enamel = !!material.userData.coachEnamel
  material.customProgramCacheKey = () => [key, 'night', interior, cabin, station, enamel].join()
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer)
    Object.assign(shader.uniforms, night)
    let head = 'varying vec3 vNightPos;\n',
      vertex = `
        vec4 nightPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          nightPos = instanceMatrix * nightPos;
        #endif
        vNightPos = (modelMatrix * nightPos).xyz;`
    let pars = 'varying vec3 vNightPos;\n',
      fill = ''
    if (interior === 'attribute') {
      head += 'attribute float interior;\nvarying float vInterior;\n'
      vertex += '\nvInterior = interior;'
      pars += 'varying float vInterior;\n'
    }
    if (interior !== 'none') {
      pars += 'uniform vec3 uInteriorFill;\n'
      fill += `fill += uInteriorFill * ${cabin.toFixed(2)}${interior === 'attribute' ? ' * vInterior' : ''};\n`
    }
    if (enamel) {
      shader.uniforms.uEnamelStationFill = material.userData.coachEnamel
      pars += 'uniform float uEnamelStationFill;\n'
    }
    if (station) {
      pars += 'uniform vec3 uStationFill;\nuniform mat4 uStationBox[2];\nuniform vec4 uStationLit[6];\n'
      // Lamps hang along both platforms and light what faces up most.
      fill += `
        float lit = 0.0;
        if (uStationFill.r > 0.0) for (int i = 0; i < 2; i++) {
          vec3 q = (uStationBox[i] * vec4(vNightPos, 1.0)).xyz;
          float hall = (1.0 - smoothstep(9.8, 10.7, abs(q.x))) * (1.0 - smoothstep(58.0, 72.0, abs(q.z)));
          lit = max(lit, hall * step(-1.0, q.y) * step(q.y, 10.5));
        }
        // Where a real light hangs, it does the work and the faked fill steps back.
        if (lit > 0.0) {
          float real = 0.0;
          for (int i = 0; i < 6; i++)
            real = max(real, uStationLit[i].w * (1.0 - smoothstep(4.0, 10.0, distance(vNightPos.xz, uStationLit[i].xz)))
              * step(vNightPos.y, uStationLit[i].y + 0.4));
          lit *= 1.0 - ${enamel ? '0.22' : '0.7'} * real;
        }
        float facing = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
        // White gel coat catches broad reflected platform light on the upright nose.
        fill += uStationFill * lit * (${enamel ? 'uEnamelStationFill' : '0.72'} + 0.5 * max(facing, 0.0));\n`
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + head)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + vertex)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + pars)
      .replace(
        '#include <lights_fragment_end>',
        '#include <lights_fragment_end>\n' +
          (fill
            ? '{\nvec3 fill = vec3(0.0);\n' +
              fill +
              'reflectedLight.indirectDiffuse += fill * BRDF_Lambert(diffuseColor.rgb);\n}'
            : ''),
      )
  }
  return material
}

/** Patches every lit material below the root. */
export function patchTree(root: T.Object3D, flags: Flags) {
  root.traverse((node) => {
    const material = (node as T.Mesh).material
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      const type = m.type
      if (type === 'MeshLambertMaterial' || type === 'MeshStandardMaterial') patch(m, flags)
    }
  })
}
