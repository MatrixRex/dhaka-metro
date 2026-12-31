// Roughness and world normal views, for every adapter. Each built-in lit material writes the value
// it is about to shade with as its colour, so procedural roughness, normal maps and vertex
// animation all show as they are, with no material swapping.
//
// Importing this patches Three's shader chunks, so it must load before any material compiles.
// The switch is on only while the stage draws its frame: textures an adapter bakes stay untouched.
// A ShaderMaterial joins in when it has `fog: true`, includes the two dithering chunks, and before
// the second one defines STUDIO_SURFACE, `float studioRoughness` and a world-space `vec3 studioNormal`
// (src/vehiclegen/shader.ts). Other ShaderMaterials (water, tree cards, glare) draw as usual.
import * as T from 'three'

export type ViewMode = 'shaded' | 'solid' | 'roughness' | 'normals'

/** x: 0 off, 1 roughness, 2 normals. A typed array is copied by reference, so every material sees one set. */
const studioView = new Float32Array(4)

// UniformsLib.fog is what a ShaderMaterial copies.
for (const uniforms of [
  T.UniformsLib.fog,
  ...(['basic', 'lambert', 'phong', 'standard', 'physical'] as const).map((name) => T.ShaderLib[name].uniforms),
] as Record<string, T.IUniform>[])
  uniforms.studioView = { value: studioView }

T.ShaderChunk.dithering_pars_fragment += '\nuniform vec4 studioView;\n'
// Materials with no value to show (unlit ones, and Lambert or Phong in the roughness view) go dark violet.
T.ShaderChunk.dithering_fragment += `
#ifndef STUDIO_KEEP
if (studioView.x > 0.5) {
  vec3 studioValue = vec3(0.16, 0.08, 0.22);
  #ifdef STUDIO_SURFACE
  studioValue = studioView.x < 1.5 ? vec3(studioRoughness) : studioNormal * 0.5 + 0.5;
  #else
    #ifdef STANDARD
    if (studioView.x < 1.5) studioValue = vec3(material.roughness);
    #endif
    #if defined(STANDARD) || defined(LAMBERT) || defined(PHONG)
    if (studioView.x > 1.5) studioValue = inverseTransformDirection(normal, viewMatrix) * 0.5 + 0.5;
    #endif
  #endif
  gl_FragColor = vec4(studioValue, 1.0);
}
#endif
`

const BACKDROP = new T.Color(0x14161a)

export const isDataView = (mode: ViewMode) => mode === 'roughness' || mode === 'normals'

/** Draws a frame as a data view: no sky, no tone mapping. */
export function drawDataView(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  sky: T.Object3D,
  mode: ViewMode,
  draw: () => void,
) {
  const was = { toneMapping: renderer.toneMapping, background: scene.background, sky: sky.visible }
  studioView[0] = mode === 'roughness' ? 1 : 2
  renderer.toneMapping = T.NoToneMapping
  scene.background = BACKDROP
  sky.visible = false
  try {
    draw()
  } finally {
    studioView[0] = 0
    renderer.toneMapping = was.toneMapping
    scene.background = was.background
    sky.visible = was.sky
  }
}
