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
  /** Building windows from an emissive map ('map') or drawn on plain far blocks ('grid'). */
  windows?: 'map' | 'grid'
  lamps?: boolean
}

const patched = new WeakSet<T.Material>()

export function patch(material: T.Material, flags: Flags) {
  if (patched.has(material)) return material
  patched.add(material)
  const { interior = 'none', cabin = 1, station = false, windows, lamps = false } = flags
  const compile = material.onBeforeCompile
  const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey')
  const key = own ? material.customProgramCacheKey() : compile.toString()
  material.customProgramCacheKey = () => [key, 'night', interior, cabin, station, windows, lamps].join()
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
      fill = '',
      glow = ''
    if (interior === 'attribute') {
      head += 'attribute float interior;\nvarying float vInterior;\n'
      vertex += '\nvInterior = interior;'
      pars += 'varying float vInterior;\n'
    }
    if (interior !== 'none') {
      pars += 'uniform vec3 uInteriorFill;\n'
      fill += `fill += uInteriorFill * ${cabin.toFixed(2)}${interior === 'attribute' ? ' * vInterior' : ''};\n`
    }
    if (station) {
      pars += 'uniform vec3 uStationFill;\nuniform mat4 uStationBox[2];\n'
      // Lamps hang along both platforms and light what faces up most.
      fill += `
        float lit = 0.0;
        if (uStationFill.r > 0.0) for (int i = 0; i < 2; i++) {
          vec3 q = (uStationBox[i] * vec4(vNightPos, 1.0)).xyz;
          float hall = (1.0 - smoothstep(9.8, 10.7, abs(q.x))) * (1.0 - smoothstep(58.0, 72.0, abs(q.z)));
          lit = max(lit, hall * step(-1.0, q.y) * step(q.y, 10.5));
        }
        float facing = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
        fill += uStationFill * lit * (0.72 + 0.5 * max(facing, 0.0));\n`
    }
    if (windows) {
      head += 'attribute float glowSeed;\nvarying float vGlowSeed;\n'
      vertex += '\nvGlowSeed = glowSeed;'
      pars += `uniform float uWindows, uLitFraction;
        varying float vGlowSeed;
        float nightHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        vec3 windowTint(float h) {
          return h < 0.55 ? vec3(1.0, 0.52, 0.18) : h < 0.82 ? vec3(1.0, 0.74, 0.42) : vec3(0.62, 0.8, 1.0);
        }\n`
    }
    if (windows === 'map')
      glow += `
        if (uWindows > 0.0) {
        vec2 cell = floor(vEmissiveMapUv * vec2(4.0, 6.0)) + floor(vGlowSeed * 91.0 + 0.5);
        float on = step(nightHash(cell), uLitFraction);
        float shade = nightHash(cell + 17.3);
        totalEmissiveRadiance *= on * windowTint(shade) * (0.45 + 0.65 * nightHash(cell + 5.1)) * uWindows * 0.95;
        } else totalEmissiveRadiance = vec3(0.0);\n`
    if (windows === 'grid') {
      // Along the wall and up it, in metres of the chunk's own space.
      head += 'varying vec3 vWall;\n'
      vertex += `
        vWall = vec3(dot(position.xz, vec2(normal.z, -normal.x)), position.y + 14.0, step(abs(normal.y), 0.1));`
      pars += 'varying vec3 vWall;\n'
      glow += `
        if (uWindows > 0.0) {
        vec2 at = vWall.xy / vec2(3.2, 3.1);
        vec2 cell = floor(at) + floor(vGlowSeed * 91.0 + 0.5), part = fract(at);
        float pane = step(0.25, part.x) * step(part.x, 0.75) * step(0.3, part.y) * step(part.y, 0.75);
        float on = step(nightHash(cell), uLitFraction * 0.85);
        // Far off, windows are smaller than a pixel: fade to their average.
        float remote = smoothstep(0.3, 0.9, max(fwidth(at.x), fwidth(at.y)));
        float amount = mix(pane * on, uLitFraction * 0.19, remote);
        totalEmissiveRadiance += vWall.z * amount * mix(windowTint(nightHash(cell + 17.3)), vec3(1.0, 0.7, 0.4), remote) * uWindows * 0.8;
        }\n`
    }
    if (lamps) {
      head += 'attribute float lamp;\nvarying float vLamp;\n'
      vertex += '\nvLamp = lamp;'
      pars += 'uniform float uLamps;\nvarying float vLamp;\n'
      glow += `
        if (vLamp > 0.5) totalEmissiveRadiance += (vLamp < 1.5 ? vec3(1.0, 0.89, 0.58) * 5.0 : vec3(1.0, 0.023, 0.01) * 3.0) * uLamps;\n`
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + head)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + vertex)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + pars)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{' + glow + '}')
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
