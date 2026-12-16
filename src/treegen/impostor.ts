// Runtime-baked far impostor: renders the near-LOD tree from 8 horizontal directions into an atlas
// (4x2 cells) and shows it as a yaw-billboard. Lit and tonemapped at bake time, fogged at render time.
import * as T from 'three'
import type { TreeMaterials } from './materials'

export interface ImpostorLights {
  sun: T.DirectionalLight
  hemi: T.HemisphereLight
  ambient?: T.AmbientLight
}

export interface ImpostorOptions {
  views?: number
  cell?: number
  elevationDeg?: number
  padding?: number
}

export interface BakedImpostor {
  material: T.ShaderMaterial
  texture: T.WebGLRenderTarget
  geometry: T.BufferGeometry
  span: T.Vector2
  centerY: number
  offsetXZ: T.Vector2
}

let sharedQuad: T.BufferGeometry | null = null
export function impostorQuad(): T.BufferGeometry {
  if (sharedQuad) return sharedQuad
  const g = new T.BufferGeometry()
  // x in [-0.5, 0.5], y in [0, 1]
  g.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3))
  g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  g.setAttribute('normal', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.boundingSphere = new T.Sphere(new T.Vector3(0, 0.5, 0), 2)
  sharedQuad = g
  return g
}

export function impostorMaterial(rt: T.Texture, span: T.Vector2, centerY: number, offsetXZ: T.Vector2): T.ShaderMaterial {
  const uniforms = T.UniformsUtils.merge([
    T.UniformsLib.fog,
    {
      uAtlas: { value: null },
      uSpan: { value: span.clone() },
      uCenterY: { value: centerY },
      uOffsetXZ: { value: offsetXZ.clone() },
    },
  ])
  uniforms.uAtlas.value = rt
  const mat = new T.ShaderMaterial({
    uniforms,
    fog: true,
    side: T.DoubleSide,
    vertexShader: /* glsl */ `
      uniform vec2 uSpan;
      uniform float uCenterY;
      uniform vec2 uOffsetXZ;
      varying vec2 vUv;
      attribute float aFade;
      varying float vFade;
      #include <fog_pars_vertex>
      void main() {
        vFade = aFade;
        mat4 im = mat4( 1.0 );
        float sc = 1.0;
        #ifdef USE_INSTANCING
          im = instanceMatrix;
          sc = length( im[ 0 ].xyz );
        #endif
        vec3 origin = ( modelMatrix * im * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        vec3 toCam = cameraPosition - origin;
        toCam.y = 0.0;
        float dl = length( toCam );
        vec3 fwd = dl > 1e-4 ? toCam / dl : vec3( 0.0, 0.0, 1.0 );
        vec3 right = vec3( fwd.z, 0.0, -fwd.x );
        vec3 center = origin + vec3( uOffsetXZ.x, 0.0, uOffsetXZ.y ) * sc;
        float bottomY = ( uCenterY - uSpan.y * 0.5 ) * sc;
        vec3 world = center + right * ( position.x * uSpan.x * sc )
                   + vec3( 0.0, bottomY + position.y * uSpan.y * sc, 0.0 );
        float az = atan( fwd.x, fwd.z );
        az = az < 0.0 ? az + 6.28318530718 : az;
        float cell = min( floor( az / 0.7853981633974 ), 7.0 );
        float col = mod( cell, 4.0 );
        float row = floor( cell / 4.0 );
        vUv = vec2( ( col + uv.x ) * 0.25, ( row + uv.y ) * 0.5 );
        vec4 mvPosition = viewMatrix * vec4( world, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      varying vec2 vUv;
      varying float vFade;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        vec4 t = texture2D( uAtlas, vUv );
        if ( t.a < 0.3 ) discard;
        float n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
        if ( ( vFade > 0.0 && n < vFade ) || ( vFade < 0.0 && n >= -vFade ) ) discard;
        // the bake target stores colour already multiplied by coverage
        vec3 col = t.rgb / max( t.a, 0.0001 );
        gl_FragColor = vec4( col, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
  mat.name = 'tree-impostor'
  return mat
}

export function bakeImpostor(renderer: T.WebGLRenderer, near: { foliage: T.BufferGeometry; bark: T.BufferGeometry }, barkMat: T.Material, mats: TreeMaterials, lights: ImpostorLights, opts: ImpostorOptions = {}): BakedImpostor {
  const views = opts.views ?? 8
  const cell = opts.cell ?? 1024
  const el = ((opts.elevationDeg ?? 9) * Math.PI) / 180
  const padding = opts.padding ?? 1.06

  // canonical bounds from geometry
  near.foliage.computeBoundingBox()
  near.bark.computeBoundingBox()
  const fb = near.foliage.boundingBox!, bb = near.bark.boundingBox!
  const minX = Math.min(fb.min.x, bb.min.x), maxX = Math.max(fb.max.x, bb.max.x)
  const minY = Math.min(fb.min.y, bb.min.y), maxY = Math.max(fb.max.y, bb.max.y)
  const minZ = Math.min(fb.min.z, bb.min.z), maxZ = Math.max(fb.max.z, bb.max.z)
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2
  const wXZ = Math.max(maxX - minX, maxZ - minZ)
  // horizontal extent of the bbox diagonal (viewed from any azimuth)
  const hDiag = Math.hypot(maxX - minX, maxZ - minZ)
  const hgt = maxY - minY
  const spanV = Math.max(hDiag * Math.sin(el) + hgt * Math.cos(el), wXZ) * padding
  const spanH = Math.max(hDiag * Math.cos(el) + hgt * Math.sin(el), wXZ) * padding
  const span = Math.max(spanV, spanH)
  const centerY = (minY + maxY) / 2

  // bake scene: same lights and self-shadowing as the live scene, no fog
  const scene = new T.Scene()
  const sunDir = new T.Vector3().subVectors(lights.sun.position, lights.sun.target.position).normalize()
  const D = Math.max(80, span * 4)
  const sun = new T.DirectionalLight(lights.sun.color, lights.sun.intensity)
  sun.target.position.set(cx, centerY, cz)
  sun.position.copy(sun.target.position).addScaledVector(sunDir, D)
  sun.castShadow = true
  const sc = sun.shadow.camera
  const se = span * 0.6 + 1.5
  sc.left = -se; sc.right = se; sc.top = se; sc.bottom = -se
  sc.near = 1; sc.far = D + span * 3
  sc.updateProjectionMatrix()
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = lights.sun.shadow.bias
  sun.shadow.normalBias = lights.sun.shadow.normalBias
  const hemi = new T.HemisphereLight(lights.hemi.color, lights.hemi.groundColor, lights.hemi.intensity)
  scene.add(sun, sun.target, hemi)
  // the preview scene also has a soft ambient fill; without it back-lit bake views crush to black
  let ambient: T.AmbientLight | null = null
  if (lights.ambient) {
    ambient = new T.AmbientLight(lights.ambient.color, lights.ambient.intensity)
    scene.add(ambient)
  }
  // Bake copies: alpha-blended cut-outs so the target stores premultiplied colour + coverage,
  // which keeps filtering and mipmaps free of dark halos.
  // Material.clone() does not carry onBeforeCompile over, so re-attach the wind/translucency hooks.
  const folMat = mats.foliage.clone()
  folMat.onBeforeCompile = mats.foliage.onBeforeCompile
  folMat.customProgramCacheKey = () => 'tree-foliage-bake-v1'
  folMat.transparent = true
  folMat.forceSinglePass = true
  folMat.depthWrite = true
  const barkBake = barkMat.clone()
  // barkMat's onBeforeCompile only injects wind; re-run it against the same uniforms.
  const origBarkCompile = barkMat.onBeforeCompile as (s: T.WebGLProgramParametersWithUniforms, r: T.WebGLRenderer) => void
  barkBake.onBeforeCompile = (shader, renderer) => origBarkCompile(shader, renderer)
  barkBake.customProgramCacheKey = () => 'tree-bark-bake-' + barkMat.customProgramCacheKey()
  barkBake.transparent = true
  barkBake.depthWrite = true
  const folMesh = new T.Mesh(near.foliage, folMat)
  const barkMesh = new T.Mesh(near.bark, barkBake)
  folMesh.frustumCulled = false
  barkMesh.frustumCulled = false
  folMesh.castShadow = true // no self-shadow on leaves, as in the live view
  barkMesh.castShadow = barkMesh.receiveShadow = true
  scene.add(barkMesh, folMesh)

  const rt = new T.WebGLRenderTarget(cell * 4, cell * 2, {
    minFilter: T.LinearMipmapLinearFilter,
    magFilter: T.LinearFilter,
    format: T.RGBAFormat,
    type: T.UnsignedByteType,
    depthBuffer: true,
    generateMipmaps: true,
  })
  rt.texture.name = 'tree-impostor-atlas'
  rt.texture.colorSpace = T.NoColorSpace

  const cam = new T.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.1, Math.max(60, span * 6))
  cam.up.set(0, 1, 0)

  // remember renderer state
  const prevTarget = renderer.getRenderTarget()
  const prevAutoClear = renderer.autoClear
  const prevClear = new T.Color()
  renderer.getClearColor(prevClear)
  const prevAlpha = renderer.getClearAlpha()
  const prevWind = mats.wind.uWindStrength.value
  const prevShadowAuto = renderer.shadowMap.autoUpdate
  mats.wind.uWindStrength.value = 0
  // render the self-shadow map once (first view) and reuse it for the remaining views
  renderer.shadowMap.autoUpdate = true
  renderer.shadowMap.needsUpdate = true
  renderer.autoClear = false
  const step = (Math.PI * 2) / views
  const prevNoFade = mats.uNoFade.value
  mats.uNoFade.value = 1
  renderer.setClearColor(0x000000, 0)
  for (let k = 0; k < views; k++) {
    const az = (k + 0.5) * step
    cam.position.set(cx + Math.sin(az) * Math.cos(el) * D, centerY + Math.sin(el) * D, cz + Math.cos(az) * Math.cos(el) * D)
    cam.lookAt(cx, centerY, cz)
    cam.updateMatrixWorld()
    const col = k % 4, row = Math.floor(k / 4)
    // viewport and scissor live on the target, so the shadow pass cannot reset them
    rt.viewport.set(col * cell, row * cell, cell, cell)
    rt.scissor.set(col * cell, row * cell, cell, cell)
    rt.scissorTest = true
    renderer.setRenderTarget(rt)
    renderer.clear(true, true, true)
    renderer.render(scene, cam)
    if (k === 0) renderer.shadowMap.autoUpdate = false
  }
  rt.viewport.set(0, 0, cell * 4, cell * 2)
  rt.scissorTest = false
  renderer.setRenderTarget(prevTarget)
  mats.uNoFade.value = prevNoFade
  renderer.setClearColor(prevClear, prevAlpha)
  renderer.autoClear = prevAutoClear
  mats.wind.uWindStrength.value = prevWind
  renderer.shadowMap.autoUpdate = prevShadowAuto
  scene.remove(folMesh, barkMesh, sun, sun.target, hemi)
  if (ambient) scene.remove(ambient)
  folMat.dispose()
  barkBake.dispose()
  sun.shadow.map?.dispose()
  sun.dispose()

  const spanV2 = new T.Vector2(span, span)
  const offsetXZ = new T.Vector2(cx, cz)
  const material = impostorMaterial(rt.texture, spanV2, centerY, offsetXZ)
  return { material, texture: rt, geometry: impostorQuad(), span: spanV2, centerY, offsetXZ }
}
