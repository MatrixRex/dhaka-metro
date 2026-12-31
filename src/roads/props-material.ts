// The one material of every roadside prop (./props.ts): a texture array of tiling detail layers
// (colour, and normals derived from it), picked per vertex by the `layer` attribute, plus the print
// atlas for banners, boards and bills (./props-layers.ts). Vertex colours tint the detail layers.
// Files come from tools/road-textures/process-props.mjs; until they load, every layer is plain.
import * as T from 'three'
import { withLodDither } from '../lod/dither.ts'
import { patch } from '../nightlight'
import { ARRAY_LAYERS, DETAIL_MEAN, LAYER, PRINT, PROP_LAYERS } from './props-layers'

export type PropMaterialOptions = {
  /** Where <layer>-{color,normal}.webp and prints.webp are. */
  url?: (file: string) => string
  /** Texels per side of a layer. */
  size?: number
}

/** Roughness by layer. */
const ROUGH = [0.75, 0.45, 0.6, 0.92, 0.8, 0.7, 0.85, 0.65, 0.72]

export function createPropMaterial(options: PropMaterialOptions = {}) {
  const { url = (file: string) => './materials/road/props/' + file, size = 512 } = options
  const count = ARRAY_LAYERS
  const flat = Math.round(linearToSrgb(DETAIL_MEAN) * 255)
  const colour = new Uint8Array(size * size * 4 * count).fill(flat),
    relief = new Uint8Array(size * size * 4 * count)
  for (let i = 0; i < relief.length; i += 4) relief.set([128, 128, 255, 255], i)

  const array = (data: Uint8Array, space: T.ColorSpace) => {
    const t = new T.DataArrayTexture(data, size, size, count)
    t.colorSpace = space
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.magFilter = T.LinearFilter
    t.minFilter = T.LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  }
  const colours = array(colour, T.SRGBColorSpace),
    reliefs = array(relief, T.NoColorSpace)

  const sheet = typeof document === 'undefined' ? null : document.createElement('canvas')
  if (sheet) {
    sheet.width = sheet.height = PRINT.size
    const g = sheet.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, PRINT.size, PRINT.size)
  }
  const prints = sheet ? new T.CanvasTexture(sheet) : new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  prints.colorSpace = T.SRGBColorSpace
  prints.flipY = false
  prints.wrapS = prints.wrapT = T.ClampToEdgeWrapping
  prints.minFilter = T.LinearMipmapLinearFilter
  prints.generateMipmaps = true
  prints.anisotropy = 8
  prints.needsUpdate = true

  const gain = PROP_LAYERS.map((_, i) => (i === LAYER.print ? 1 : 1 / DETAIL_MEAN))
  const uniforms = {
    uPropColour: { value: colours },
    uPropRelief: { value: reliefs },
    uPropPrint: { value: prints },
    uPropGain: { value: gain },
    uPropRough: { value: ROUGH },
    uFoliageMetres: { value: PROP_LAYERS[LAYER.foliage].metres },
  }

  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: T.DoubleSide })
  material.name = 'road-props'
  material.customProgramCacheKey = () => 'road-props'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float layer;
        flat varying float vPropLayer;
        varying vec2 vPropUv;
        varying vec3 vPropLocal;
        varying vec3 vPropNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vPropLayer = layer;
        vPropUv = uv;
        vPropLocal = position;
        vPropNormal = normal;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <map_fragment>', SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = propRough;')
      .replace('#include <normal_fragment_maps>', NORMAL)
  }
  // Street lamps and the sky's share of the fill, as for the roads.
  patch(material, {})
  // Cross-fades between LOD levels with the shared dither (LodController, fade: true).
  withLodDither(material)

  const loader = new T.ImageLoader()
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
  function pixels(image: HTMLImageElement) {
    canvas!.width = canvas!.height = size
    const g = canvas!.getContext('2d', { willReadFrequently: true })!
    g.drawImage(image, 0, 0, size, size)
    return g.getImageData(0, 0, size, size).data
  }
  const get = (file: string) => loader.loadAsync(url(file)).catch(() => null)

  /** Replaces placeholders by the files there are. Resolves to the files that were found. */
  const ready = (async () => {
    const found: string[] = []
    if (!canvas || !sheet) return found
    for (let layer = 1; layer < count; layer++) {
      const name = PROP_LAYERS[layer].name
      const [c, n] = await Promise.all([get(`${name}-color.webp`), get(`${name}-normal.webp`)])
      const at = layer * size * size * 4
      if (c) {
        colour.set(pixels(c), at)
        found.push(name + '-color')
      }
      if (n) {
        relief.set(pixels(n), at)
        found.push(name + '-normal')
      }
    }
    const p = await get('prints.webp')
    if (p) {
      sheet.getContext('2d')!.drawImage(p, 0, 0, PRINT.size, PRINT.size)
      prints.needsUpdate = true
      found.push('prints')
    }
    if (found.length) colours.needsUpdate = reliefs.needsUpdate = true
    return found
  })()

  return {
    material,
    ready,
    dispose() {
      material.dispose()
      colours.dispose()
      reliefs.dispose()
      prints.dispose()
    },
  }
}

function linearToSrgb(v: number) {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055
}

// ---------------------------------------------------------------------------- shader

const PARS = /* glsl */ `
uniform highp sampler2DArray uPropColour;
uniform highp sampler2DArray uPropRelief;
uniform sampler2D uPropPrint;
uniform float uPropGain[${PROP_LAYERS.length}];
uniform float uPropRough[${PROP_LAYERS.length}];
uniform float uFoliageMetres;
flat varying float vPropLayer;
varying vec2 vPropUv;
varying vec3 vPropLocal;
varying vec3 vPropNormal;

// Value noise from an integer hash: soft, a cell a unit.
float propHash(vec3 p) {
  uvec3 v = uvec3(ivec3(floor(p)) + 32768);
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  return float(v.x >> 8u) * (1.0 / 16777216.0);
}
float propNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(propHash(i), propHash(i + vec3(1, 0, 0)), f.x), mix(propHash(i + vec3(0, 1, 0)), propHash(i + vec3(1, 1, 0)), f.x), f.y);
  float b = mix(mix(propHash(i + vec3(0, 0, 1)), propHash(i + vec3(1, 0, 1)), f.x), mix(propHash(i + vec3(0, 1, 1)), propHash(i + vec3(1, 1, 1)), f.x), f.y);
  return mix(a, b, f.z);
}
`

const SURFACE = /* glsl */ `
int propLayer = int(vPropLayer + 0.5);
float propRough = uPropRough[propLayer];
bool propMapped = false;
{
  vec3 colour;
  vec3 up = normalize(vPropNormal);
  if (propLayer == ${LAYER.print}) {
    colour = texture(uPropPrint, vPropUv).rgb;
  } else if (propLayer == ${LAYER.foliage}) {
    // Leaves have no UVs worth the name: three projections, blended by the normal.
    vec3 w = pow(abs(up), vec3(4.0));
    w /= w.x + w.y + w.z;
    vec3 p = vPropLocal / uFoliageMetres;
    float l = float(${LAYER.foliage});
    colour = texture(uPropColour, vec3(p.z, -p.y, l)).rgb * w.x
      + texture(uPropColour, vec3(p.x, p.z, l)).rgb * w.y
      + texture(uPropColour, vec3(p.x, -p.y, l)).rgb * w.z;
    colour *= uPropGain[propLayer];
  } else {
    colour = texture(uPropColour, vec3(vPropUv, float(propLayer))).rgb * uPropGain[propLayer];
    propMapped = propLayer != ${LAYER.plain};
  }
  // Broad uneven tone, so that no repeat lines up from piece to piece.
  colour *= 0.88 + 0.24 * propNoise(vPropLocal * 0.7 + 3.1);
  // Dust lies on what faces up.
  float dust = smoothstep(0.35, 0.95, up.y) * (0.25 + 0.5 * propNoise(vPropLocal * 4.3));
  dust *= propLayer == ${LAYER.print} ? 0.35 : propLayer == ${LAYER.foliage} ? 0.6 : 0.55;
  colour = mix(colour, vec3(0.3, 0.25, 0.18), dust);
  propRough = mix(propRough, 0.95, dust);
  diffuseColor.rgb *= colour;
}
`

const NORMAL = /* glsl */ `
if (propMapped) {
  vec3 mapN = texture(uPropRelief, vec3(vPropUv, float(propLayer))).xyz * 2.0 - 1.0;
  vec3 eye = -vViewPosition;
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(vPropUv), st1 = dFdy(vPropUv);
  vec3 q1perp = cross(q1, normal), q0perp = cross(normal, q0);
  vec3 tangent = q1perp * st0.x + q0perp * st1.x;
  vec3 bitangent = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(tangent, tangent), dot(bitangent, bitangent));
  float scale = det == 0.0 ? 0.0 : faceDirection * inversesqrt(det);
  // The image's green points to its top, which is towards smaller v.
  normal = normalize(tangent * (mapN.x * scale) - bitangent * (mapN.y * scale) + normal * mapN.z);
}
`
