// Repeated pieces of a station. The kit marks every closed piece it writes (Ctx.solid); pieces
// that are the same but for where they stand (columns, plinths, bolts, posts, rails, benches,
// shells) are kept once, as a master, and drawn as copies. Copies are only moved, never turned,
// mirrored or stretched: a mirrored or longer piece is its own master, so winding, normals and
// the bevel's width need no care.
//
// A master is baked (bevel) once and cached here for every station after. The masters that save
// the most triangles become InstancedMesh draws; all other copies are written out into the
// group's merged mesh, from the same baked master, so they cost a copy and no bake.
import * as T from 'three'
import { bakeBevel, compact } from '../bevel/bake'
import type { Buffer } from './geom'

/** Which world axes a vertex's UVs were projected from (geom.ts autoUV): the shader moves them
 *  with the copy. 0 = the piece's own UVs (tubes, atlas). */
export const UV_AXIS = { own: 0, xz: 1, zy: 2, xy: 3 } as const

export interface Solid {
  /** vertex and index ranges in the buffer */
  v0: number
  i0: number
  v1: number
  i1: number
  /** least x, y, z: where this copy stands */
  at: [number, number, number]
  /** what the piece is made of; copies of one master share it */
  id?: string
  /** its own index list, for the loose triangles (not a contiguous range) */
  idx?: number[]
}

export interface Repeats {
  /** one entry per different piece: every place it stands, the first one first */
  masters: Solid[][]
  /** per vertex of the buffer, UV_AXIS (set for the vertices of pieces) */
  axis: Uint8Array
}

const HASH = 2000 // half a millimetre

export function findRepeats(b: Buffer): Repeats {
  const { pos, nrm, uv, col, part, lit, idx, solids } = b
  const axis = new Uint8Array(pos.length / 3)
  const found = new Map<string, Solid[]>()
  for (let k = 0; k < solids.length; k += 4) {
    const v0 = solids[k],
      i0 = solids[k + 1],
      v1 = solids[k + 2],
      i1 = solids[k + 3]
    let x = Infinity,
      y = Infinity,
      z = Infinity
    for (let v = v0; v < v1; v++) {
      x = Math.min(x, pos[v * 3])
      y = Math.min(y, pos[v * 3 + 1])
      z = Math.min(z, pos[v * 3 + 2])
    }
    // two independent running hashes over everything a copy must share
    let h1 = 0x811c9dc5,
      h2 = 0x1000193
    const put = (n: number) => {
      h1 = Math.imul(h1 ^ n, 16777619)
      h2 = Math.imul(h2 + n, 2246822519) ^ (h2 >>> 13)
    }
    for (let v = v0; v < v1; v++) {
      const px = pos[v * 3],
        py = pos[v * 3 + 1],
        pz = pos[v * 3 + 2]
      const nx = nrm[v * 3],
        ny = nrm[v * 3 + 1],
        nz = nrm[v * 3 + 2]
      const ax = Math.abs(nx),
        ay = Math.abs(ny),
        az = Math.abs(nz)
      const a = ay >= ax && ay >= az ? UV_AXIS.xz : ax >= az ? UV_AXIS.zy : UV_AXIS.xy
      const u = uv[v * 2],
        w = uv[v * 2 + 1]
      const projected = Math.abs(u - (a === UV_AXIS.zy ? pz : px)) < 1e-6 && Math.abs(w - (a === UV_AXIS.xz ? pz : py)) < 1e-6
      axis[v] = projected ? a : UV_AXIS.own
      put(Math.round((px - x) * HASH))
      put(Math.round((py - y) * HASH))
      put(Math.round((pz - z) * HASH))
      put(Math.round(nx * 512))
      put(Math.round(ny * 512))
      put(Math.round(nz * 512))
      put(Math.round(col[v * 3] * 1024))
      put(Math.round(col[v * 3 + 1] * 1024))
      put(Math.round(col[v * 3 + 2] * 1024))
      put(part[v] * 4 + axis[v])
      put(Math.round(lit[v] * 256))
      if (!projected) {
        put(Math.round(u * 1000))
        put(Math.round(w * 1000))
      }
    }
    for (let i = i0; i < i1; i++) put(idx[i] - v0)
    const id = `${v1 - v0}:${i1 - i0}:${h1}:${h2}`
    const solid: Solid = { v0, i0, v1, i1, at: [x, y, z], id }
    const list = found.get(id)
    if (list) list.push(solid)
    else found.set(id, [solid])
  }
  return { masters: [...found.values()], axis }
}

/** At most this many masters of a station are drawn as copies (one draw each, and one more in
 *  the shadow pass); a master earns one only by saving this many triangles. */
export const COPIES = { max: 40, saves: 1000 }
/** The bevel's widest band on the kit's parts (metres). */
const BEVEL = { maxWidth: 0.04, smoothNormals: true }

const cache = new Map<string, T.BufferGeometry>()

/** The solid's vertices and triangles as a geometry of its own, standing at the origin. */
function cut(b: Buffer, s: Solid, axis: Uint8Array): T.BufferGeometry {
  const n = s.v1 - s.v0,
    [x, y, z] = s.at
  const pos = new Float32Array(n * 3),
    uv = new Float32Array(n * 2),
    ax = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const v = s.v0 + i,
      a = axis[v]
    pos[i * 3] = b.pos[v * 3] - x
    pos[i * 3 + 1] = b.pos[v * 3 + 1] - y
    pos[i * 3 + 2] = b.pos[v * 3 + 2] - z
    uv[i * 2] = b.uv[v * 2] - (a === UV_AXIS.own ? 0 : a === UV_AXIS.zy ? z : x)
    uv[i * 2 + 1] = b.uv[v * 2 + 1] - (a === UV_AXIS.own ? 0 : a === UV_AXIS.xz ? z : y)
    ax[i] = a
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(pos, 3))
  g.setAttribute('normal', new T.BufferAttribute(new Float32Array(b.nrm.slice(s.v0 * 3, s.v1 * 3)), 3))
  g.setAttribute('uv', new T.BufferAttribute(uv, 2))
  g.setAttribute('color', new T.BufferAttribute(new Float32Array(b.col.slice(s.v0 * 3, s.v1 * 3)), 3))
  g.setAttribute('aPart', new T.BufferAttribute(new Float32Array(b.part.slice(s.v0, s.v1)), 1))
  g.setAttribute('aLit', new T.BufferAttribute(new Float32Array(b.lit.slice(s.v0, s.v1)), 1))
  g.setAttribute('aAxis', new T.BufferAttribute(ax, 1))
  g.setIndex((s.idx ?? b.idx.slice(s.i0, s.i1)).map((i) => i - s.v0))
  return g
}

function bevelled(g: T.BufferGeometry): T.BufferGeometry {
  const out = compact(bakeBevel(g, BEVEL).geometry)
  if (out !== g) g.dispose()
  return out
}

/** The master of a piece, from the cache if any station has made it before. */
function master(b: Buffer, list: Solid[], axis: Uint8Array, id: string, bevel: boolean): T.BufferGeometry {
  const key = (bevel ? 'b:' : 'p:') + id
  let g = cache.get(key)
  if (g) return g
  g = cut(b, list[0], axis)
  if (bevel) g = bevelled(g)
  g.computeBoundingBox()
  g.computeBoundingSphere()
  g.userData.shared = true
  cache.set(key, g)
  return g
}

/** Index ranges of the buffer outside every solid, as one piece standing at the origin. */
function loose(b: Buffer): Solid | null {
  const idx: number[] = []
  let from = 0
  for (let k = 0; k <= b.solids.length; k += 4) {
    const to = k < b.solids.length ? b.solids[k + 1] : b.idx.length
    for (let i = from; i < to; i++) idx.push(b.idx[i])
    from = b.solids[k + 3]
  }
  return idx.length ? { v0: 0, i0: 0, v1: b.count, i1: idx.length, at: [0, 0, 0], idx } : null
}

/** Writes every listed copy of its master out into one geometry. */
function merge(pieces: { g: T.BufferGeometry; at: Solid['at'] }[]): T.BufferGeometry {
  let verts = 0,
    indices = 0
  for (const { g } of pieces) {
    verts += g.attributes.position.count
    indices += g.index!.count
  }
  const names = Object.keys(pieces[0].g.attributes).filter((n) => n !== 'aAxis')
  const out = new T.BufferGeometry()
  for (const name of names) {
    const a = pieces[0].g.getAttribute(name) as T.BufferAttribute
    const arr = new (a.array.constructor as new (n: number) => T.TypedArray)(verts * a.itemSize)
    let at = 0
    for (const { g } of pieces) {
      arr.set(g.getAttribute(name).array as never, at)
      at += g.getAttribute(name).array.length
    }
    out.setAttribute(name, new T.BufferAttribute(arr, a.itemSize, a.normalized))
  }
  const pos = out.getAttribute('position').array as Float32Array,
    uv = out.getAttribute('uv').array as Float32Array
  const index = verts < 65536 ? new Uint16Array(indices) : new Uint32Array(indices)
  let v = 0,
    i = 0
  for (const { g, at: [x, y, z] } of pieces) {
    const axis = g.getAttribute('aAxis')
    const n = g.attributes.position.count
    for (let k = 0; k < n; k++) {
      pos[(v + k) * 3] += x
      pos[(v + k) * 3 + 1] += y
      pos[(v + k) * 3 + 2] += z
      const a = axis.getX(k)
      if (a === UV_AXIS.own) continue
      uv[(v + k) * 2] += a === UV_AXIS.zy ? z : x
      uv[(v + k) * 2 + 1] += a === UV_AXIS.xz ? z : y
    }
    const from = g.index!
    for (let k = 0; k < from.count; k++) index[i + k] = from.getX(k) + v
    v += n
    i += from.count
  }
  out.setIndex(new T.BufferAttribute(index, 1))
  out.computeBoundingBox()
  out.computeBoundingSphere()
  return out
}

export interface SurfaceOptions {
  /** bake the bevel into the masters */
  bevel: boolean
  /** draw the most repeated masters as InstancedMesh copies; without it everything is written
   *  out into one mesh per group (which can be bent along the line) */
  copies: boolean
}

/** Work between two pauses, ms. */
const SLICE = 8

/** The surface meshes of every group of a station, pausing between the bakes and the merges. */
export function* surfaceMeshes(
  buffers: Map<string, Buffer>,
  material: T.Material,
  { bevel, copies }: SurfaceOptions,
): Generator<void, Map<string, T.Mesh[]>> {
  const found: { group: string; b: Buffer; axis: Uint8Array; masters: Solid[][] }[] = []
  for (const [group, b] of buffers) {
    const { masters, axis } = findRepeats(b)
    found.push({ group, b, axis, masters })
    yield
  }
  const triangles = (list: Solid[]) => (list[0].i1 - list[0].i0) / 3
  const drawn = new Set<Solid[]>(
    copies
      ? found
          .flatMap((f) => f.masters)
          .filter((list) => triangles(list) * (list.length - 1) >= COPIES.saves)
          .sort((p, q) => triangles(q) * (q.length - 1) - triangles(p) * (p.length - 1))
          .slice(0, COPIES.max)
      : [],
  )
  const out = new Map<string, T.Mesh[]>()
  const made = (name: string, mesh: T.Mesh) => {
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  for (const { group, b, axis, masters } of found) {
    const meshes: T.Mesh[] = []
    const pieces: { g: T.BufferGeometry; at: Solid['at'] }[] = []
    let since = performance.now()
    for (const list of masters) {
      if (performance.now() - since > SLICE) {
        yield
        since = performance.now()
      }
      const g = master(b, list, axis, list[0].id!, bevel)
      if (!drawn.has(list)) {
        for (const s of list) pieces.push({ g, at: s.at })
        continue
      }
      const mesh = new T.InstancedMesh(g, material, list.length)
      const m = new T.Matrix4()
      list.forEach((s, i) => mesh.setMatrixAt(i, m.makeTranslation(...s.at)))
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
      meshes.push(made(group + ':surface:copies', mesh))
    }
    yield
    const rest = loose(b)
    if (rest) {
      let g = cut(b, rest, axis)
      if (bevel) g = bevelled(g)
      pieces.push({ g, at: rest.at })
    }
    yield
    if (pieces.length) meshes.unshift(made(group + ':surface', new T.Mesh(merge(pieces), material)))
    out.set(group, meshes)
  }
  return out
}
