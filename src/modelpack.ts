// Geometry as plain typed arrays, to move between the model worker and the page.
import { BufferAttribute, BufferGeometry } from 'three'
import type { AtlasMeta } from './treegen/types.ts'
import type { CngVariant } from './vehiclegen/cng.ts'

export type ModelsRequest = { kind: 'vehicles'; cng: CngVariant } | { kind: 'trees'; atlas: AtlasMeta }

type Array_ = BufferAttribute['array']
export type Packed = { attributes: [string, Array_, number][]; index: Array_ | null }

export function pack(g: BufferGeometry, buffers: ArrayBuffer[]): Packed {
  const attributes = Object.entries(g.attributes).map(
    ([name, a]) => [name, a.array as Array_, a.itemSize] as [string, Array_, number],
  )
  const index = (g.index?.array as Array_) ?? null
  for (const array of [...attributes.map((a) => a[1]), ...(index ? [index] : [])])
    buffers.push(array.buffer as ArrayBuffer)
  return { attributes, index }
}

export function unpack(p: Packed) {
  const g = new BufferGeometry()
  for (const [name, array, size] of p.attributes) g.setAttribute(name, new BufferAttribute(array, size))
  if (p.index) g.setIndex(new BufferAttribute(p.index, 1))
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}
