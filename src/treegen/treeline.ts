// Distant treeline: small clumps of the generated trees, baked once into two atlases (colour and
// coverage, then normal and depth) and drawn as camera-facing cards that are lit by the live sun.
import * as T from 'three'
import type { TreeKit } from './index'
import type { SpeciesId, TreeAsset } from './types'
import { Rng } from './rng'

const COLS = 2
export const CLUMP = { w: 512, h: 256 }
/** Empty rows of pixels above and below each cell, so that no mip level picks up its neighbour. */
const MARGIN = 12

export interface TreelineCell {
  /** World size of the card, and how far below the ground its lower edge is. */
  width: number
  height: number
  bottom: number
  /** Front to back extent of the trees baked into the card. */
  depth: number
  /** A single tall tree that stands out above the clumps. */
  emergent: boolean
}
export interface TreelineAtlas {
  colour: T.WebGLRenderTarget
  normal: T.WebGLRenderTarget
  cells: TreelineCell[]
  rows: number
}

type Placed = { asset: TreeAsset; x: number; y: number; z: number; scale: number; rot: number }

/** Which trees stand in a clump: a ragged group about 30 m wide and 16 m deep. */
function clump(assets: TreeAsset[], seed: number): Placed[] {
  const r = new Rng(seed)
  const of = (s: SpeciesId[]) => {
    const list = assets.filter((a) => s.includes(a.species))
    return list[Math.floor(r.next() * list.length)]
  }
  const count = 7 + Math.floor(r.next() * 5)
  const shrubs = Array.from({ length: 11 }, (_, i) => {
    const asset = of(['mango', 'krishnachura', 'debdaru'])
    // smaller towards the ends, so that a clump does not stop in a straight upright edge
    const across = ((i + r.next()) / 11 - 0.5) * 2
    const scale = (0.28 + r.next() * 0.22) * (1 - 0.65 * across * across)
    return {
      asset,
      x: across * 16,
      y: -asset.height * scale * (0.3 + r.next() * 0.25),
      z: (r.next() - 0.5) * 14,
      scale,
      rot: r.next() * Math.PI * 2,
    }
  })
  return shrubs.concat(Array.from({ length: count }, (_, i) => ({
    asset: of(r.next() < 0.8 ? ['mango', 'krishnachura', 'raintree', 'debdaru', 'kathbadam'] : ['coconut']),
    x: ((i + r.next()) / count - 0.5) * 30,
    y: 0,
    z: (r.next() - 0.5) * 16,
    scale: 0.5 + r.next() * 0.4,
    rot: r.next() * Math.PI * 2,
  })))
}

const ENCODE = {
  // square-rooted, to keep the dark greens apart in eight bits
  colour: 'gl_FragColor = vec4( sqrt( diffuseColor.rgb ), 1.0 );',
  normal: `gl_FragColor = vec4( inverseTransformDirection( normal, viewMatrix ) * 0.5 + 0.5,
    clamp( ( vViewPosition.z - uNear ) / ( uFar - uNear ), 0.004, 1.0 ) );`,
}

/** A copy of a tree material that writes one of the atlases instead of a lit colour. */
function bakeMaterial(source: T.MeshStandardMaterial, pass: keyof typeof ENCODE, depth: { near: { value: number }; far: { value: number } }) {
  const m = source.clone()
  m.alphaToCoverage = false
  m.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile(shader, renderer)
    shader.uniforms.uNear = depth.near
    shader.uniforms.uFar = depth.far
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNear;\nuniform float uFar;')
      .replace('#include <dithering_fragment>', ENCODE[pass])
  }
  m.customProgramCacheKey = () => `treeline-${pass}-${source.customProgramCacheKey()}`
  return m
}

export function bakeTreeline(renderer: T.WebGLRenderer, kit: TreeKit, assets: TreeAsset[], clumps = 8): TreelineAtlas {
  const tallest = (s: SpeciesId) => assets.filter((a) => a.species === s)[0]
  const groups: { trees: Placed[]; emergent: boolean }[] = Array.from({ length: clumps }, (_, i) => ({
    trees: clump(assets, 11 + i * 7),
    emergent: false,
  }))
  for (const [species, scale] of [['coconut', 0.95], ['raintree', 1]] as const)
    groups.push({ trees: [{ asset: tallest(species), x: 0, y: 0, z: 0, scale, rot: 1.3 }], emergent: true })

  const rows = Math.ceil(groups.length / COLS)
  const target = () =>
    new T.WebGLRenderTarget(CLUMP.w * COLS, CLUMP.h * rows, {
      minFilter: T.LinearMipmapLinearFilter,
      magFilter: T.LinearFilter,
      generateMipmaps: true,
      anisotropy: 4,
    })
  const colour = target(),
    normal = target()
  const depth = { near: { value: 0 }, far: { value: 1 } }
  const made = new Map<string, T.Material>()
  const material = (source: T.MeshStandardMaterial, pass: keyof typeof ENCODE) => {
    const key = pass + source.uuid
    let m = made.get(key)
    if (!m) made.set(key, (m = bakeMaterial(source, pass, depth)))
    return m
  }

  const prev = {
    target: renderer.getRenderTarget(),
    clear: renderer.getClearColor(new T.Color()),
    alpha: renderer.getClearAlpha(),
    wind: kit.materials.wind.uWindStrength.value,
    fade: kit.materials.uNoFade.value,
  }
  kit.materials.wind.uWindStrength.value = 0
  kit.materials.uNoFade.value = 1
  renderer.setClearColor(0x000000, 0)

  const cells: TreelineCell[] = groups.map(({ trees, emergent }, i) => {
    const scene = new T.Scene()
    scene.add(new T.HemisphereLight()) // the standard materials expect a light to compile against
    const box = new T.Box3()
    const meshes = trees.flatMap(({ asset, x, y, z, scale, rot }) =>
      (['foliage', 'bark'] as const).map((part) => {
        const source = part === 'foliage' ? kit.foliageMaterialFor(asset.species) : kit.barkMaterialFor(asset.species)
        const mesh = new T.Mesh(asset.mid[part], material(source, 'colour'))
        mesh.position.set(x, y, z)
        mesh.rotation.y = rot
        mesh.scale.setScalar(scale)
        mesh.frustumCulled = false
        mesh.userData.source = source
        mesh.updateMatrixWorld()
        asset.mid[part].computeBoundingBox()
        box.union(asset.mid[part].boundingBox!.clone().applyMatrix4(mesh.matrixWorld))
        scene.add(mesh)
        return mesh
      }),
    )
    const aspect = CLUMP.w / CLUMP.h
    const half = Math.max(Math.abs(box.min.x), Math.abs(box.max.x))
    // the ground line sits just above the margin; what is sunk below it is cut away
    const inner = 1 - (2 * MARGIN) / CLUMP.h
    const width = Math.max(half * 2 * 1.04, (box.max.y * aspect) / inner)
    const height = width / aspect
    const bottom = (-height * MARGIN) / CLUMP.h
    const distance = 200
    depth.near.value = distance - box.max.z
    depth.far.value = distance - box.min.z
    const camera = new T.OrthographicCamera(-width / 2, width / 2, bottom + height, bottom, 1, 500)
    camera.position.set(0, 0, distance)
    camera.updateMatrixWorld()
    const col = i % COLS,
      row = Math.floor(i / COLS)
    for (const [rt, pass] of [[colour, 'colour'], [normal, 'normal']] as const) {
      for (const m of meshes) m.material = material(m.userData.source, pass)
      rt.viewport.set(col * CLUMP.w, row * CLUMP.h, CLUMP.w, CLUMP.h)
      rt.scissor.set(col * CLUMP.w, row * CLUMP.h + MARGIN, CLUMP.w, CLUMP.h - 2 * MARGIN)
      rt.scissorTest = true
      renderer.setRenderTarget(rt)
      renderer.clear(true, true, true)
      renderer.render(scene, camera)
    }
    return { width, height, bottom, depth: box.max.z - box.min.z, emergent }
  })

  renderer.setRenderTarget(prev.target)
  renderer.setClearColor(prev.clear, prev.alpha)
  kit.materials.wind.uWindStrength.value = prev.wind
  kit.materials.uNoFade.value = prev.fade
  for (const m of made.values()) m.dispose()
  return { colour, normal, cells, rows }
}

/** One card to draw. */
export interface TreelineCard {
  x: number
  z: number
  cell: number
  scale: number
  /** -1 mirrors the picture. */
  mirror: number
  /** 0 for the nearest row. */
  row: number
  tint: number
  /** Dissolves the card as the camera comes this near, for belts that lie across the way. */
  near?: number
}

export function treelineUniforms() {
  return {
    uSunDir: { value: new T.Vector3(0, 1, 0) },
    uSun: { value: new T.Color() },
    uSky: { value: new T.Color() },
    uGroundLight: { value: new T.Color() },
    /** The switches, 1 = on. */
    uRelight: { value: 1 },
    uBase: { value: 1 },
    uRim: { value: 1 },
    /** Gives each pixel its baked depth, so that overlapping cards meet along leaf shapes. */
    uCut: { value: 1 },
    /** Extra blue haze per row. */
    uRowHaze: { value: 0.1 },
  }
}
export type TreelineUniforms = ReturnType<typeof treelineUniforms>

export function treelineMaterial(atlas: TreelineAtlas, uniforms: TreelineUniforms) {
  return new T.ShaderMaterial({
    fog: true,
    side: T.DoubleSide,
    alphaToCoverage: true,
    uniforms: {
      ...T.UniformsUtils.clone(T.UniformsLib.fog),
      ...uniforms,
      uColour: { value: atlas.colour.texture },
      uNormal: { value: atlas.normal.texture },
      uAtlas: { value: new T.Vector2(COLS, atlas.rows) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSize; // width, height, bottom, depth
      attribute vec4 aCard; // cell, mirror, row, tint
      attribute float aNear;
      varying float vShow;
      uniform vec2 uAtlas;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vRight, vFwd, vView;
      varying vec2 vCard;   // mirror, row
      varying float vTint, vHeight, vWorldY;
      varying vec2 vCell;
      varying vec2 vDepth; // view distance of the card's centre, and the clump's depth
      #include <fog_pars_vertex>
      void main() {
        vec3 origin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        float scale = length( instanceMatrix[ 0 ].xyz );
        vec2 to = cameraPosition.xz - origin.xz;
        vec3 fwd = normalize( vec3( to.x, 0.0, to.y ) );
        vec3 right = vec3( fwd.z, 0.0, -fwd.x );
        vec3 world = origin + right * position.x * aSize.x * scale
                   + vec3( 0.0, ( aSize.z + position.y * aSize.y ) * scale, 0.0 );
        vec2 cell = vec2( mod( aCard.x, uAtlas.x ), floor( aCard.x / uAtlas.x ) );
        float u = aCard.y > 0.0 ? uv.x : 1.0 - uv.x;
        vUv = ( cell + vec2( u, uv.y ) ) / uAtlas;
        vCell = vec2( cell.y / uAtlas.y, ( cell.y + 1.0 ) / uAtlas.y );
        vRight = right;
        vFwd = fwd;
        vView = world - cameraPosition;
        float away = length( to );
        vShow = aNear > 0.0 ? smoothstep( aNear, aNear + 110.0, away ) : 1.0;
        // a belt across the way has no row of its own: its haze goes by distance
        vCard = vec2( aCard.y, aNear > 0.0 ? clamp( ( away - 280.0 ) / 170.0, 0.0, 2.0 ) : aCard.z );
        vTint = aCard.w;
        vHeight = position.y;
        vWorldY = world.y - origin.y;
        vDepth = vec2( -( viewMatrix * vec4( origin, 1.0 ) ).z, aSize.w * scale );
        vec4 mvPosition = viewMatrix * vec4( world, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uColour, uNormal;
      uniform vec3 uSunDir, uSun, uSky, uGroundLight;
      uniform float uRelight, uBase, uRim, uRowHaze, uCut;
      uniform mat4 projectionMatrix;
      varying float vShow;
      varying vec2 vDepth;
      varying vec2 vUv;
      varying vec3 vRight, vFwd, vView;
      varying vec2 vCard;
      varying float vTint, vHeight, vWorldY;
      varying vec2 vCell;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        vec4 c = texture2D( uColour, vUv );
        // smaller mips thin the leaves out: give the coverage back
        vec2 texels = vUv * vec2( textureSize( uColour, 0 ) );
        float mip = max( 0.0, 0.5 * log2( max( dot( dFdx( texels ), dFdx( texels ) ), dot( dFdy( texels ), dFdy( texels ) ) ) ) );
        float cover = c.a * ( 1.0 + mip * 0.22 );
        float alpha = clamp( ( cover - 0.45 ) / max( fwidth( cover ), 0.001 ) + 0.5, 0.0, 1.0 );
        if ( alpha <= 0.0 ) discard;
        // thinned over the MSAA samples, with a little noise between their few steps: whole pixels would speckle
        if ( vShow < 1.0 ) {
          alpha = alpha * vShow + ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5 ) * 0.25;
          if ( alpha < 0.125 ) discard;
        }
        float inv = 1.0 / max( c.a, 0.001 );
        vec3 albedo = c.rgb * inv;
        albedo *= albedo;
        albedo *= 1.0 + vTint * vec3( 0.22, 0.1, -0.1 );

        vec4 nd = texture2D( uNormal, vUv ) * inv;
        vec3 n = nd.xyz * 2.0 - 1.0;
        vec3 normal = normalize( vRight * n.x * vCard.x + vec3( 0.0, n.y, 0.0 ) + vFwd * n.z );
        // without relighting the card is one flat sheet facing the viewer
        normal = normalize( mix( vFwd + vec3( 0.0, 0.35, 0.0 ), normal, uRelight ) );
        float deep = clamp( nd.a, 0.0, 1.0 ) * uRelight;

        // two flat cards cross in a straight line: their trees do not
        float z = max( vDepth.x + ( clamp( nd.a, 0.0, 1.0 ) - 0.5 ) * vDepth.y, 1.0 );
        float written = ( projectionMatrix[ 3 ][ 2 ] / z - projectionMatrix[ 2 ][ 2 ] ) * 0.5 + 0.5;
        gl_FragDepth = mix( gl_FragCoord.z, written, uCut );

        float sun = max( dot( normal, uSunDir ), 0.0 ) * ( 1.0 - 0.55 * deep );
        vec3 sky = mix( uGroundLight, uSky, normal.y * 0.5 + 0.5 ) * 1.3 * ( 1.0 - 0.35 * deep );
        float shade = mix( 1.0, mix( 0.35, 1.0, smoothstep( 0.0, 0.5, vHeight * 1.6 ) ), uBase );
        vec3 col = albedo * RECIPROCAL_PI * ( uSun * sun + sky ) * shade;

        // light through the outer leaves when looking towards the sun
        float above = vUv.y + 0.012;
        float edge = 1.0 - ( above < vCell.y ? texture2D( uColour, vec2( vUv.x, above ) ).a : 0.0 );
        float back = pow( max( dot( normalize( vView ), uSunDir ), 0.0 ), 3.0 );
        col += uRim * uSun * albedo * vec3( 1.3, 1.2, 0.6 ) * RECIPROCAL_PI * back * ( 0.35 + 1.4 * edge );

        gl_FragColor = vec4( col, alpha );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
        float haze = vCard.y * uRowHaze + uBase * 0.12 * exp( -max( vWorldY, 0.0 ) / 3.0 ) * smoothstep( 80.0, 500.0, vFogDepth );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * vec3( 0.93, 0.98, 1.06 ), clamp( haze, 0.0, 0.85 ) );
      }
    `,
  })
}

/** All the cards in one draw call. */
export function treelineMesh(atlas: TreelineAtlas, material: T.ShaderMaterial, cards: TreelineCard[]) {
  const quad = new T.BufferGeometry()
  quad.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3))
  quad.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  quad.setIndex([0, 1, 2, 0, 2, 3])
  const size = new Float32Array(cards.length * 4),
    card = new Float32Array(cards.length * 4),
    near = new Float32Array(cards.length)
  const mesh = new T.InstancedMesh(quad, material, cards.length)
  const m = new T.Matrix4()
  cards.forEach((c, i) => {
    const cell = atlas.cells[c.cell]
    mesh.setMatrixAt(i, m.makeScale(c.scale, c.scale, c.scale).setPosition(c.x, 0, c.z))
    size.set([cell.width, cell.height, cell.bottom, cell.depth], i * 4)
    card.set([c.cell, c.mirror, c.row, c.tint], i * 4)
    near[i] = c.near ?? 0
  })
  quad.setAttribute('aSize', new T.InstancedBufferAttribute(size, 4))
  quad.setAttribute('aNear', new T.InstancedBufferAttribute(near, 1))
  quad.setAttribute('aCard', new T.InstancedBufferAttribute(card, 4))
  mesh.frustumCulled = false
  return mesh
}
