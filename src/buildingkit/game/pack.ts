// The shop material's vertex layout made small for the city, to move from a worker and to keep on the GPU: corners
// shared, normals and seeds in bytes and half floats.
import * as T from 'three'

type Kind = 'f32' | 'i8' | 'u16' | 'f16'
/** name, numbers in, numbers stored, how */
const LAYOUT: [string, number, number, Kind][] = [
  ['position', 3, 3, 'f32'],
  ['normal', 3, 4, 'i8'],
  ['uv', 2, 2, 'f32'],
  ['aColor', 3, 4, 'u16'],
  ['aTile', 2, 2, 'f32'],
  ['aLocal', 4, 4, 'f16'],
  ['aData', 4, 4, 'f16'],
  ['aShop', 2, 2, 'f16'],
  ['aSpinR', 3, 4, 'f16'],
  ['aSpinS', 3, 4, 'f16'],
  ['aBevelD', 4, 4, 'f16'],
  ['aBevelA', 4, 4, 'i8'],
]
const BYTES: Record<Kind, number> = { f32: 4, i8: 1, u16: 2, f16: 2 }

export interface PackedKit {
  attributes: [name: string, data: Uint8Array, size: number, kind: Kind][]
  index: Uint32Array
}

/** A number as a half float; nothing the kit writes is out of its range or small enough to care. */
const one = new Float32Array(1)
const bits = new Uint32Array(one.buffer)
function half(x: number) {
  one[0] = x
  const f = bits[0]
  const exponent = ((f >>> 23) & 255) - 112
  if (exponent <= 0) return (f >>> 16) & 0x8000
  return ((f >>> 16) & 0x8000) | (((exponent << 10) + ((f & 0x7fffff) + 0x1000 >>> 13)))
}

/** Writes one geometry's vertices after `at` into interleaved rows of the attributes in `used`. */
function write(g: T.BufferGeometry, used: typeof LAYOUT, rows: ArrayBuffer, stride: number, at: number) {
  const count = g.getAttribute('position').count
  const f32 = new Float32Array(rows),
    u16 = new Uint16Array(rows),
    i8 = new Int8Array(rows)
  let offset = 0
  for (const [name, size, stored, kind] of used) {
    const a = g.getAttribute(name) as T.BufferAttribute | undefined
    if (a) {
      const from = a.array
      // the bevel's angles are already normalised bytes
      const scale = a.normalized && from instanceof Int8Array ? 1 / 127 : 1
      const step = stride / BYTES[kind]
      let to = (at * stride + offset) / BYTES[kind]
      for (let v = 0, k = 0; v < count; v++, k += size, to += step)
        for (let c = 0; c < size; c++) {
          const x = from[k + c] * scale
          if (kind === 'f32') f32[to + c] = x
          else if (kind === 'f16') u16[to + c] = half(x)
          else if (kind === 'u16') u16[to + c] = x >= 1 ? 65535 : x <= 0 ? 0 : (x * 65535 + 0.5) | 0
          else i8[to + c] = Math.round(x >= 1 ? 127 : x <= -1 ? -127 : x * 127)
        }
    }
    offset += stored * BYTES[kind]
  }
}

/** Merges and packs; equal corners become one. The order of the triangles is kept. */
export function packKit(geometries: T.BufferGeometry[]): PackedKit | null {
  const list = geometries.filter((g) => g.getAttribute('position').count)
  if (!list.length) return null
  const used = LAYOUT.filter(([name]) => list.some((g) => g.getAttribute(name)))
  const stride = Math.ceil(used.reduce((n, [, , stored, kind]) => n + stored * BYTES[kind], 0) / 4) * 4
  const total = list.reduce((n, g) => n + (g.index?.count ?? g.getAttribute('position').count), 0)
  const vertices = list.reduce((n, g) => n + g.getAttribute('position').count, 0)
  const rows = new ArrayBuffer(vertices * stride)
  let at = 0
  for (const g of list) {
    write(g, used, rows, stride, at)
    at += g.getAttribute('position').count
  }
  // equal rows are one vertex
  const words = new Uint32Array(rows)
  const width = stride / 4
  let size = 1
  while (size < vertices * 2) size *= 2
  const table = new Int32Array(size).fill(-1)
  const unique = new Uint32Array(vertices)
  const remap = new Uint32Array(vertices)
  let count = 0
  for (let v = 0; v < vertices; v++) {
    let h = 2166136261
    for (let w = 0; w < width; w++) h = Math.imul(h ^ words[v * width + w], 16777619)
    let slot = (h ^ (h >>> 15)) & (size - 1)
    for (;;) {
      const other = table[slot]
      if (other < 0) {
        table[slot] = v
        unique[count] = v
        remap[v] = count++
        break
      }
      let same = true
      for (let w = 0; w < width && same; w++) same = words[other * width + w] === words[v * width + w]
      if (same) {
        remap[v] = remap[other]
        break
      }
      slot = (slot + 1) & (size - 1)
    }
  }
  const index = new Uint32Array(total)
  let i = 0,
    base = 0
  for (const g of list) {
    const n = g.getAttribute('position').count
    if (g.index) for (let k = 0; k < g.index.count; k++) index[i++] = remap[base + g.index.getX(k)]
    else for (let k = 0; k < n; k++) index[i++] = remap[base + k]
    base += n
  }
  const bytes = new Uint8Array(rows)
  let offset = 0
  const attributes = used.map(([name, , stored, kind]): PackedKit['attributes'][number] => {
    const length = stored * BYTES[kind]
    const data = new Uint8Array(count * length)
    for (let k = 0; k < count; k++) {
      const from = unique[k] * stride + offset
      for (let b = 0; b < length; b++) data[k * length + b] = bytes[from + b]
    }
    offset += length
    return [name, data, stored, kind]
  })
  return { attributes, index }
}

export function unpackKit(p: PackedKit): T.BufferGeometry {
  const g = new T.BufferGeometry()
  for (const [name, data, size, kind] of p.attributes) {
    const b = data.buffer
    let a: T.BufferAttribute
    if (kind === 'f32') a = new T.BufferAttribute(new Float32Array(b), size)
    else if (kind === 'u16') a = new T.BufferAttribute(new Uint16Array(b), size, true)
    else if (kind === 'i8') a = new T.BufferAttribute(new Int8Array(b), size, true)
    else {
      a = new T.Float16BufferAttribute(new Uint16Array(0), size)
      a.array = new Uint16Array(b)
      ;(a as unknown as { count: number }).count = a.array.length / size
    }
    g.setAttribute(name, a)
  }
  g.setIndex(new T.BufferAttribute(p.index, 1))
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}
