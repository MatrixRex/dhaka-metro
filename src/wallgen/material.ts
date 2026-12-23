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
import { railTopRail, type RailingParams, type WallgenParams } from './types'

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

float wallHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// Exposed brick: the brick layer's texture is 8 bricks by 26 courses per tile, running bond (odd courses
// offset half a brick). Each brick gets its own shade and hue from that grid (about 1 in 14 a dark, burnt
// one), the dark mortar of the texture turns light grey cement. Fades to the average with distance.
vec3 wallBrick(vec3 base, vec3 texCol, vec2 uv, float fade) {
  float lum = dot(texCol, vec3(0.2126, 0.7152, 0.0722));
  float brick = smoothstep(0.2, 0.38, lum);
  float j = floor(uv.y * 26.0);
  float i = floor(uv.x * 8.0 + (mod(j, 2.0) > 0.5 ? 0.5 : 0.0));
  float h1 = wallHash(vec2(i, j)), h2 = wallHash(vec2(i + 17.3, j - 5.1)), h3 = wallHash(vec2(j * 3.7 + 0.5, i + 41.0));
  vec3 k = vec3(0.85 + 0.3 * h1) * mix(vec3(1.05, 0.97, 0.92), vec3(0.95, 1.01, 1.05), h2);
  if (h3 < 0.07) k *= vec3(0.6, 0.52, 0.5);
  k = mix(vec3(1.0), k, fade);
  vec3 mortar = vec3(0.42, 0.4, 0.37) * (0.8 + 0.2 * clamp(lum / 0.17, 0.0, 2.0));
  float m = mix(0.16, 1.0 - brick, fade);
  return mix(base * k, mortar, m);
}

// Painted or galvanised metal: the vertex colour, a little of the metal's grain, rust where the paint
// has chipped, more of it (and dirt) in the lowest half metre over the ground.
vec3 wallPaint(vec3 base, vec3 texCol, vec4 chip) {
  float lum = dot(texCol, vec3(0.2126, 0.7152, 0.0722));
  vec3 paint = base / max(texCol, vec3(0.02)) * 0.78 * (0.92 + 0.08 * clamp(lum / 0.3, 0.0, 2.0));
  float low = 1.0 - smoothstep(0.15, 0.6, vArchPos.y - uArchBaseY);
  float rust = smoothstep(0.74 - 0.1 * low, 0.82 - 0.1 * low, chip.r * 0.7 + chip.g * 0.3);
  paint *= 1.0 - 0.2 * low;
  return mix(paint, vec3(0.3, 0.13, 0.05) * (0.7 + 0.6 * chip.b), rust * 0.85);
}

vec3 archOverlay(vec3 base, vec3 texCol, vec2 uv, float layer) {
  vec2 gxA = dFdx(vOverlayA.xy), gyA = dFdy(vOverlayA.xy);
  vec2 gxB = dFdx(vOverlayB.xy), gyB = dFdy(vOverlayB.xy);
  vec4 nz = archNoiseAt(vArchUv, vec2(0.0), vec2(2.4), vec2(0.13, 0.71));
  vec4 chip = archNoiseAt(vArchUv, vec2(0.0), vec2(0.21), vec2(0.57, 0.29));
  // Courses (and the same scale along) under about half a pixel; both ways, so a wall seen edge-on fades too.
  float fade = 1.0 - smoothstep(0.3, 0.7, max(fwidth(uv.y * 26.0), fwidth(uv.x * 26.0)));
  if (layer > 2.5) return wallPaint(base, texCol, chip);
  vec3 col = layer > 1.5 ? wallBrick(base, texCol, uv, fade) : base;
  col = wallOverlayItem(col, vOverlayA, gxA, gyA, nz, texCol);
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
    // The only metal on a wall is the painted railing: not metallic.
    uArchMetalFlag: { value: 0 },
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
  // The see-through cards (fence mesh, railing bars) draw with one material per style, made on first use
  // (makeWallGroup asks by the piece's meshStyle).
  const cards = new Map<string, T.MeshStandardMaterial>()
  material.userData.cardMaterial = (style: string) => {
    let m = cards.get(style)
    if (!m) cards.set(style, (m = createCardMaterial(style, defaults)))
    return m
  }
  material.addEventListener('dispose', () => cards.forEach((m) => m.dispose()))
  return material
}

// See-through cards: flat quads (built twice, once facing each way) whose wire or bars are drawn from
// their UVs (metres, u along, v up), so the pattern is real size. Close up each wire or bar is a crisp
// line about a pixel or more wide; once its spacing shrinks to a few pixels the pattern turns into its
// average coverage (times haze), so far cards read as a light veil and never as moire. The coverage goes
// out as alpha with alpha-to-coverage (the game draws with MSAA); uCardDither = 1 swaps that for a
// screen-space dither for a renderer without MSAA. The shadow pass uses the same coverage with a dither
// (customDepthMaterial), so the shadow keeps the pattern. Two styles, one material each (per params key):
// fences.<key>, chain-link diamonds (FENCE_GLSL), and railings.<key>, vertical bars bent over in pairs
// with the railing's posts and rails drawn in too, for the far level that has no real ones (RAIL_GLSL).
const CARD_GLSL = /* glsl */ `
uniform float uCardHaze;
uniform float uCardDither;
varying vec2 vCardUv;
float cardIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
float cardHash(vec2 p) {
  return fract(sin(dot(floor(p), vec2(127.1, 311.7))) * 43758.5453);
}`

const FENCE_GLSL = /* glsl */ `
uniform float uFencePitch;
uniform float uFenceWire;
// x: coverage 0-1, y: across the nearer wire (-1 to 1, for shading).
vec2 fenceCoverage(vec2 uv) {
  vec2 q = vec2(uv.x + uv.y, uv.x - uv.y) * (0.70710678 / uFencePitch);
  vec2 fw = max(fwidth(q), vec2(1e-5));
  vec2 dist = abs(fract(q + 0.5) - 0.5);
  float hw = uFenceWire / uFencePitch;
  // At least about one pixel wide, so a close wire never breaks up into dots.
  vec2 hwE = max(vec2(hw), fw * 0.6);
  vec2 m = 1.0 - smoothstep(hwE - fw * 0.5, hwE + fw * 0.5, dist);
  // Far: the average, a little denser than the wire alone (the wires twist and are seen at an angle).
  vec2 k = smoothstep(vec2(0.12), vec2(0.35), fw);
  m = mix(m, vec2(min(0.5, 2.0 * hw * uCardHaze)), k);
  float c = 1.0 - (1.0 - m.x) * (1.0 - m.y);
  float across = dist.x < dist.y ? dist.x / hwE.x : dist.y / hwE.y;
  return vec2(c, clamp(across, 0.0, 1.0));
}`

// The bay's layout, as railBars (types.ts) gives it: posts at u = 0 and u = L (vCardL, the bay's
// length), bars between the posts' faces at most uRailSpacing apart (an even count when looped), each pair
// joined over the top by a half circle whose top is at uRailTop. Rails (uRailRails: bottom and top rail
// heights, rail radius) and posts (up to uRailPostTop) are drawn a fifth thinner than the real ones, so
// where those exist they hide them.
const RAIL_GLSL = /* glsl */ `
uniform float uRailBar;
uniform float uRailSpacing;
uniform float uRailPost;
uniform float uRailTop;
uniform float uRailLoops;
uniform vec3 uRailRails;
uniform float uRailPostTop;
varying float vCardL;
// A line d from its axis, half width hw, pixel size pw (all metres): at least about a pixel wide.
float railLine(float d, float hw, float pw) {
  float h = max(hw, pw * 0.6);
  return 1.0 - smoothstep(h - pw * 0.5, h + pw * 0.5, d);
}
// x: coverage 0-1, y: across the bar (-1 to 1), zw: the across direction in uv.
vec4 railCoverage(vec2 uv, float L) {
  float pw = max(length(fwidth(uv)) * 0.7071, 1e-5);
  float ps = uRailPost;
  float loops = step(0.5, uRailLoops);
  float clear = max(L - 2.0 * ps, 1e-3);
  float n = loops > 0.5 ? max(2.0, 2.0 * ceil(clear / (2.0 * uRailSpacing))) : max(1.0, ceil(clear / uRailSpacing));
  float d = clear / n;
  float r = uRailBar;
  float hr = max(r, pw * 0.6);
  float x = (uv.x - ps) / d;
  float inX = step(0.0, x) * step(x, n);
  float ys = uRailTop - loops * d * 0.5;
  // Bars, straight up to the springing.
  float fx = (fract(x) - 0.5) * d;
  vec4 c = vec4(railLine(abs(fx), r, pw) * inX * step(uv.y, ys), clamp(fx / hr, -1.0, 1.0), 1.0, 0.0);
  // Loops: a half circle over each pair.
  float k = floor(x * 0.5);
  vec2 q = vec2(uv.x - ps - d * (2.0 * k + 1.0), uv.y - ys);
  float lq = max(length(q), 1e-5);
  float e = lq - d * 0.5;
  float loop = loops * railLine(abs(e), r, pw) * step(ys, uv.y) * step(0.0, k) * step(k, n * 0.5 - 0.5);
  if (loop > c.x) c = vec4(loop, clamp(e / hr, -1.0, 1.0), q / lq);
  // Far: the bars' average (less in the loops), so no moire.
  float far = smoothstep(0.12, 0.3, pw / d);
  float avg = min(0.6, 2.0 * r / d * uCardHaze) * inX * step(uv.y, uRailTop) * (uv.y > ys ? 0.6 : 1.0);
  c.x = mix(c.x, avg, far);
  c.y *= 1.0 - far;
  // Rails and posts.
  float rr = uRailRails.z * 0.8;
  float inL = step(0.0, uv.x) * step(uv.x, L);
  for (int i = 0; i < 2; i++) {
    float dy = uv.y - (i == 0 ? uRailRails.x : uRailRails.y);
    float m = railLine(abs(dy), rr, pw) * inL;
    if (m > c.x) c = vec4(m, clamp(dy / max(rr, pw * 0.6), -1.0, 1.0), 0.0, 1.0);
  }
  float hp = uRailPost * 0.8;
  float dp = min(abs(uv.x), abs(L - uv.x));
  float post = railLine(dp, hp, pw) * step(uv.y, uRailPostTop);
  if (post > c.x) c = vec4(post, clamp((uv.x < L * 0.5 ? uv.x : uv.x - L) / max(hp, pw * 0.6), -1.0, 1.0), 1.0, 0.0);
  return c;
}`

export type CardUniforms = Record<string, T.IUniform>

type CardStyle = {
  name: string
  uniforms: CardUniforms
  glsl: string
  /** Vertex: declarations and the body after begin_vertex (vCardUv is set already). */
  vertexDecl?: string
  vertexBody?: string
  /** In place of map_fragment: sets float cardCov (coverage) and shades diffuseColor. */
  fragment: string
  /** After normal_fragment_maps (optional). */
  normal?: string
  /** The coverage expression for the shadow pass. */
  depthCoverage: string
  colour: T.ColorRepresentation
  roughness: number
  metalness: number
  apply: (mat: T.MeshStandardMaterial, p: WallgenParams) => void
}

/** The shared part: front faces, alpha to coverage, nightlight patch, dithered shadow material, live params. */
function makeCardMaterial(s: CardStyle): T.MeshStandardMaterial {
  const uniforms: CardUniforms = { ...s.uniforms, uCardHaze: { value: 3.5 }, uCardDither: { value: 0 } }
  const vertex = (shader: T.WebGLProgramParametersWithUniforms) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCardUv;' + (s.vertexDecl ?? ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCardUv = uv;' + (s.vertexBody ?? ''))
  }
  const material = new T.MeshStandardMaterial({ color: s.colour, roughness: s.roughness, metalness: s.metalness })
  material.name = s.name
  material.alphaToCoverage = true
  material.userData.uniforms = uniforms
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    vertex(shader)
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + CARD_GLSL + s.glsl).replace(
      '#include <map_fragment>',
      s.fragment +
        /* glsl */ `
if (uCardDither > 0.5) {
  if (cardCov < cardIgn(gl_FragCoord.xy)) discard;
  diffuseColor.a = 1.0;
} else {
  if (cardCov < 0.01) discard;
  diffuseColor.a = cardCov;
}`,
    )
    if (s.normal) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + s.normal)
  }
  material.customProgramCacheKey = () => s.name + '-v2'
  patch(material, {})
  // Shadows through the same coverage, dithered (the shadow map has no MSAA).
  const depth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
  depth.name = s.name + '-depth'
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    vertex(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>' + CARD_GLSL + s.glsl)
      .replace('#include <alphatest_fragment>', `if (${s.depthCoverage} < cardIgn(gl_FragCoord.xy)) discard;`)
  }
  depth.customProgramCacheKey = () => s.name + '-depth-v2'
  material.userData.depth = depth
  material.addEventListener('dispose', () => depth.dispose())
  registerLiveObject('wallgen', material, (mat, q: WallgenParams) => s.apply(mat as T.MeshStandardMaterial, q))
  return material
}

/**
 * The fence mesh panels (see FENCE_GLSL): galvanised grey, a little rust and dirt low down. key: which of
 * params.fences (default the first).
 */
export function createFenceMeshMaterial(p: WallgenParams = wallDefaults as WallgenParams, key?: string): T.MeshStandardMaterial {
  const pick = (q: WallgenParams) => (key && q.fences[key]) || Object.values(q.fences)[0]
  const fp = pick(p)
  return makeCardMaterial({
    name: 'wall-fence-mesh',
    uniforms: { uFencePitch: { value: fp.diamond }, uFenceWire: { value: fp.wire } },
    glsl: FENCE_GLSL,
    fragment: /* glsl */ `
vec2 fenceC = fenceCoverage(vCardUv);
float cardCov = fenceC.x;
// Round wire: darker toward its edges; rust and dirt in patches low down.
diffuseColor.rgb *= 1.0 - 0.35 * fenceC.y * fenceC.y;
float fenceLow = 1.0 - smoothstep(0.15, 0.6, vCardUv.y);
float fenceRust = step(0.62, cardHash(vCardUv * 9.0)) * fenceLow * (0.4 + 0.6 * cardHash(vCardUv * 31.0 + 7.0));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.17, 0.09), fenceRust * 0.7);
diffuseColor.rgb *= 1.0 - 0.25 * fenceLow;`,
    depthCoverage: 'fenceCoverage(vCardUv).x',
    colour: fp.meshTint,
    roughness: 0.55,
    metalness: 0.2,
    apply: (mat, q) => {
      const f = pick(q)
      const u = mat.userData.uniforms as CardUniforms
      u.uFencePitch.value = f.diamond
      u.uFenceWire.value = f.wire
      mat.color.set(f.meshTint)
    },
  })
}

/**
 * The railing's bars and loops (see RAIL_GLSL): the railing's paint, rust chips (more at the bars' feet),
 * each bar shaded round by bending the normal across its width. key: which of params.railings.
 */
export function createRailingCardMaterial(p: WallgenParams = wallDefaults as WallgenParams, key?: string): T.MeshStandardMaterial {
  const pick = (q: WallgenParams) => (key && q.railings[key]) || Object.values(q.railings)[0]
  const set = (u: CardUniforms, rp: RailingParams) => {
    u.uRailBar.value = rp.barRadius
    u.uRailSpacing.value = rp.barSpacing
    u.uRailPost.value = rp.postSize / 2
    u.uRailTop.value = rp.height
    u.uRailLoops.value = rp.loops ? 1 : 0
    ;(u.uRailRails.value as T.Vector3).set(rp.bottomRail, railTopRail(rp), rp.railRadius)
    u.uRailPostTop.value = rp.height + rp.postRise
  }
  const uniforms: CardUniforms = {
    uRailBar: { value: 0 },
    uRailSpacing: { value: 0 },
    uRailPost: { value: 0 },
    uRailTop: { value: 0 },
    uRailLoops: { value: 0 },
    uRailRails: { value: new T.Vector3() },
    uRailPostTop: { value: 0 },
  }
  const rp = pick(p)
  set(uniforms, rp)
  return makeCardMaterial({
    name: 'wall-railing-card',
    uniforms,
    glsl: RAIL_GLSL,
    vertexDecl: '\nattribute float aCardL;\nvarying float vCardL;',
    vertexBody: '\nvCardL = aCardL;',
    fragment: /* glsl */ `
vec4 railC = railCoverage(vCardUv, vCardL);
float cardCov = railC.x;
// Rust where the paint has chipped, more at the bars' feet over the coping; dirt there too.
float railLow = 1.0 - smoothstep(0.0, 0.3, vCardUv.y);
float railRust = step(0.88 - 0.2 * railLow, cardHash(vCardUv * vec2(70.0, 22.0))) * (0.5 + 0.5 * cardHash(vCardUv * 53.0 + 3.0));
railRust *= 1.0 - 0.6 * smoothstep(0.12, 0.3, length(fwidth(vCardUv)) / max(uRailSpacing, 1e-3));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.13, 0.05), railRust * 0.85);
diffuseColor.rgb *= 1.0 - 0.15 * railLow;`,
    // Round bars: the normal turns across the bar's width (tangent frame from the screen derivatives).
    normal: /* glsl */ `
{
  vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(vCardUv), st1 = dFdy(vCardUv);
  vec3 q1perp = cross(q1, normal), q0perp = cross(normal, q0);
  vec3 railT = q1perp * st0.x + q0perp * st1.x;
  vec3 railB = q1perp * st0.y + q0perp * st1.y;
  float railDet = max(dot(railT, railT), dot(railB, railB));
  float railS = railDet == 0.0 ? 0.0 : inversesqrt(railDet);
  vec3 railDir = (railT * railC.z + railB * railC.w) * railS;
  float a = clamp(railC.y, -0.95, 0.95);
  normal = normalize(normal * sqrt(1.0 - a * a) + railDir * a);
}`,
    depthCoverage: 'railCoverage(vCardUv, vCardL).x',
    // The real railing's paint comes out at about 0.8 of its tint (wallPaint).
    colour: new T.Color(rp.tint).multiplyScalar(0.8),
    roughness: 0.6,
    metalness: 0,
    apply: (mat, q) => {
      const r = pick(q)
      set(mat.userData.uniforms as CardUniforms, r)
      mat.color.set(r.tint).multiplyScalar(0.8)
    },
  })
}

/** The card material of a piece's meshStyle: 'fences.<key>' or 'railings.<key>'. */
export function createCardMaterial(style: string, p: WallgenParams = wallDefaults as WallgenParams): T.MeshStandardMaterial {
  const [group, key] = style.split('.')
  return group === 'railings' ? createRailingCardMaterial(p, key) : createFenceMeshMaterial(p, key)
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
