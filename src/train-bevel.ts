// The fake-bevel sub shader (src/bevel) on the MRT 6: exterior, driving cab and saloon. Hard
// edges get a rolled shading normal over `trainWidth` (src/bevel/params.json, ~1 cm) instead
// of bevel geometry. Two steps, both here so every part does them the same way:
//   bevelGeometry(g)        bake the edge attributes, cached per source geometry. LOD0/LOD1
//                           only, and only after every other geometry edit (the head-rail fold).
//   chainBevel(m, scope)    run the bevel AFTER the material's own compile chain (nightlight
//                           patch, task light, LCD, CabPlate...). Each part has its own scope, so
//                           a shader edit reloads only that part's programs.
// Skipped on purpose: glass, emissive screens and lamps, decal/print planes (their quads are
// coplanar overlays with no edge of their own), and non-uniformly scaled instances (the
// pantograph links): the shader scales distances by the instance's uniform scale only.
// The exterior fades out by view depth (trainFadeStart/End in src/bevel/params.json, 2 -> 8 m) and
// skips the bevel math beyond; the cab and saloon keep it at any depth (only the pixel fade).
// Front faces only: on a back face the convex/concave sense is inverted, so the normal is
// left alone there.
import * as T from 'three'
import { bakeBevel, type BevelBakeStats } from './bevel/bake'
import { compileBevel, trainBevelUniforms, trainInteriorBevelUniforms } from './bevel/shader'

/** Re-exported so tools reach the instance the train actually uses. */
export { trainBevelUniforms, trainInteriorBevelUniforms }
import { attachHotCompile, reloadShaderScope } from './editor/shader-hot'

export type TrainBevelScope = 'train-bevel' | 'cab-bevel' | 'saloon-bevel'

/** Widest band the train slider allows (0.03 m) plus margin: triangles farther from an edge
 *  keep their shared vertices. */
const MAX_WIDTH = 0.04

const baked = new WeakMap<T.BufferGeometry, T.BufferGeometry>()
/** Dev only: `?nobevel` leaves the train unbaked and unchained, for a true before/after. */
const disabled = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('nobevel')

export interface TrainBevelRecord extends BevelBakeStats {
  name: string
  trianglesAfter: number
  bytesBefore: number
  bytesAfter: number
  ms: number
}
/** Every bake this session, for the budget numbers in tools/train/README.md. */
export const trainBevelStats: TrainBevelRecord[] = []

function bytes(g: T.BufferGeometry) {
  let n = g.index ? g.index.array.byteLength : 0
  for (const a of Object.values(g.attributes)) n += (a as T.BufferAttribute).array.byteLength
  return n
}

/** Drops the vertices no triangle uses any more: the bake gives bevel triangles their own
 *  copies and keeps the originals, which on these low-poly models are mostly orphaned. */
function compact(g: T.BufferGeometry): T.BufferGeometry {
  const index = g.index!
  const count = g.getAttribute('position').count
  const remap = new Int32Array(count).fill(-1)
  let used = 0
  for (let i = 0; i < index.count; i++) {
    const v = index.getX(i)
    if (remap[v] < 0) remap[v] = used++
  }
  if (used === count) return g
  const out = new T.BufferGeometry()
  for (const [name, attr] of Object.entries(g.attributes) as [string, T.BufferAttribute][]) {
    const size = attr.itemSize
    const src = attr.array
    const arr = new (src.constructor as new (n: number) => T.TypedArray)(used * size)
    for (let v = 0; v < count; v++) {
      const to = remap[v]
      if (to < 0) continue
      for (let k = 0; k < size; k++) arr[to * size + k] = src[v * size + k]
    }
    out.setAttribute(name, new T.BufferAttribute(arr, size, attr.normalized))
  }
  const idx = used < 65536 ? new Uint16Array(index.count) : new Uint32Array(index.count)
  for (let i = 0; i < index.count; i++) idx[i] = remap[index.getX(i)]
  out.setIndex(new T.BufferAttribute(idx, 1))
  for (const group of g.groups) out.addGroup(group.start, group.count, group.materialIndex)
  return out
}

/** The baked copy of `g` (cached: the same source always returns the same geometry). */
export function bevelGeometry(g: T.BufferGeometry, name = g.name): T.BufferGeometry {
  if (disabled) return g
  const hit = baked.get(g)
  if (hit) return hit
  if (g.getAttribute('aBevelD')) return g
  const t0 = performance.now()
  const bake = bakeBevel(g, { maxWidth: MAX_WIDTH, smoothNormals: true })
  const stats = bake.stats
  const geometry = compact(bake.geometry)
  stats.verticesAfter = geometry.getAttribute('position').count
  geometry.name = g.name
  geometry.userData = { ...g.userData }
  geometry.boundingBox = g.boundingBox?.clone() ?? null
  geometry.boundingSphere = g.boundingSphere?.clone() ?? null
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  trainBevelStats.push({
    ...stats,
    name,
    trianglesAfter: (geometry.index?.count ?? 0) / 3,
    bytesBefore: bytes(g),
    bytesAfter: bytes(geometry),
    ms: performance.now() - t0,
  })
  baked.set(g, geometry)
  return geometry
}

const chained = new WeakSet<T.Material>()

/** The bevel step, with the train's band and front faces only. */
/** The exterior fades out by camera distance; the cab and saloon are always seen close. */
function uniformsFor(scope: TrainBevelScope, mod?: { trainBevelUniforms: typeof trainBevelUniforms; trainInteriorBevelUniforms: typeof trainInteriorBevelUniforms }) {
  const m = mod ?? { trainBevelUniforms, trainInteriorBevelUniforms }
  return scope === 'train-bevel' ? m.trainBevelUniforms : m.trainInteriorBevelUniforms
}

function compileTrainBevel(
  shader: T.WebGLProgramParametersWithUniforms,
  bevel: typeof compileBevel = compileBevel,
  uniforms: typeof trainBevelUniforms = trainBevelUniforms,
) {
  bevel(shader, uniforms)
  shader.fragmentShader = shader.fragmentShader.replace(
    'normal = bevelNormal(normal, -vViewPosition);',
    // Evaluated outside the branch: the function takes screen derivatives.
    'vec3 bevelN = bevelNormal(normal, -vViewPosition);\nif (gl_FrontFacing) normal = bevelN; else bevelMark = 0.0;',
  )
}

/** Appends the bevel to `material`'s compile chain. Call once the material is final (after
 *  nightlight patch and any hot-compiled master); repeated calls are ignored. */
export function chainBevel(material: T.Material, scope: TrainBevelScope) {
  if (disabled || chained.has(material) || !(material instanceof T.MeshStandardMaterial)) return
  chained.add(material)
  const prior = material.onBeforeCompile
  const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey')
  const priorKey = own ? material.customProgramCacheKey.bind(material) : (() => {
    const k = prior.toString()
    return () => k
  })()
  attachHotCompile(scope, material, scope, (shader) => compileTrainBevel(shader, compileBevel, uniformsFor(scope)))
  const bevel = material.onBeforeCompile
  const bevelKey = material.customProgramCacheKey.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    prior.call(material, shader, renderer)
    bevel.call(material, shader, renderer)
  }
  material.customProgramCacheKey = () => priorKey() + '|' + bevelKey()
}

/** Chains the bevel on every eligible mesh material under `root`. */
export function chainBevelTree(root: T.Object3D, scope: TrainBevelScope, skip: (m: T.Material) => boolean) {
  root.traverse((o) => {
    if (!(o as T.Mesh).isMesh) return
    const mesh = o as T.Mesh
    if (!mesh.geometry.getAttribute('aBevelD')) return
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!m.transparent && !skip(m)) chainBevel(m, scope)
    }
  })
}

// Dev handle for tools/train/bevel-shots.mjs: the instance the train uses (an import from the
// page can be a second copy after a hot update).
if (import.meta.env.DEV) Object.assign(globalThis, { __trainBevel: { trainBevelUniforms, trainInteriorBevelUniforms, trainBevelStats } })

if (import.meta.hot) {
  import.meta.hot.accept('./bevel/shader', (mod) => {
    if (!mod) return
    for (const scope of ['train-bevel', 'cab-bevel', 'saloon-bevel'] as const)
      reloadShaderScope(scope, (shader) => compileTrainBevel(shader, mod.compileBevel, uniformsFor(scope, mod as unknown as Parameters<typeof uniformsFor>[1])))
  })
}
