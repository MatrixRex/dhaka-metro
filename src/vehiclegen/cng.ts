import { BufferAttribute, BufferGeometry } from 'three'
import levels from './cng-mesh.json' with { type: 'json' }
import { axles, SPECS } from './specs.ts'
import type { Lod } from './types.ts'

export type CngVariant = 'projected' | 'classic'

export function cngVariant(search = globalThis.location?.search): CngVariant {
  return new URLSearchParams(search).get('cng') === 'classic' ? 'classic' : 'projected'
}

function decode(encoded: string) {
  const bytes = atob(encoded)
  return Uint8Array.from(bytes, (c) => c.charCodeAt(0)).buffer
}

/** Static bind pose from tools/vehicle-preview/cng/convert.ts. Fleet rolls
 * the rigid wheels in its vertex shader, with no per-instance skeleton. */
export function projectedCng(lod: Lod) {
  const { frontZ, rearZ, wheelR } = axles(SPECS.cng)
  const level = levels[lod]
  const src = new Int16Array(decode(level.vertices))
  const count = src.length / 9
  const position = new BufferAttribute(new Float32Array(count * 3), 3)
  const normal = new BufferAttribute(new Float32Array(count * 3), 3)
  const uv = new BufferAttribute(new Float32Array(count * 2), 2)
  const surface = new BufferAttribute(new Float32Array(count * 2), 2)
  const pivot = new BufferAttribute(new Float32Array(count * 4), 4)
  for (let i = 0; i < count; i++) {
    const k = i * 9
    // The GLB is +Z forward in metres, with the origin on the rear axle.
    position.setXYZ(i, src[k] / 10000, src[k + 1] / 10000, src[k + 2] / 10000 + rearZ)
    normal.setXYZ(i, src[k + 3] / 32767, src[k + 4] / 32767, src[k + 5] / 32767)
    uv.setXY(i, src[k + 6] / 32767, src[k + 7] / 32767)
    surface.setX(i, 8) // full-colour albedo, no palette substitution
    const axle = src[k + 8]
    if (axle) pivot.setXYZW(i, wheelR, axle === 1 ? frontZ : rearZ, 0, 0)
  }
  const g = new BufferGeometry()
  g.name = 'CNG_LOD' + lod
  g.setAttribute('position', position)
  g.setAttribute('normal', normal)
  g.setAttribute('uv', uv)
  g.setAttribute('surface', surface)
  g.setAttribute('pivot', pivot)
  g.setAttribute('pigment', new BufferAttribute(new Float32Array(count * 3).fill(1), 3))
  g.setIndex(new BufferAttribute(new Uint16Array(decode(level.indices)), 1))
  return g
}
