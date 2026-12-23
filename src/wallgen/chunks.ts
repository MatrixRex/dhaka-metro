// Walls merged into chunk meshes: the walls are grouped into cells of a square grid (by the centre of
// each wall's line), and per chunk the pieces of all its walls become one geometry per LOD class, per
// material (the wall material, one per card style) and per level. Pure (three only), tested in
// chunks.test.ts; the streaming and the meshes are in src/walls.ts.
//
// aPanel: each wall vertex carries its panel face (faceKey: panel * 2 + side, -1 for posts, caps,
// railings, kerbs). In a chunk it is offset by the wall's panelBase, so one number names a panel face
// in the whole chunk: the row of a per-chunk data texture (the decal lists, later).
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { LodClass } from '../lod/types.ts'
import { buildWallDetailed } from './build.ts'
import type { WallPiece, WallSpec, WallgenParams } from './types.ts'

/** Grid cell size, metres. See Docs/Systems/walls.md (Streaming and merging) for why. */
export const WALL_CHUNK = 128

export type ChunkableSite = { id: string; line: number[]; s0: number; s1: number }

export type WallChunk<S extends ChunkableSite = ChunkableSite> = {
  key: string
  /** Cell centre (x, z), metres: the chunk's meshes are placed here so their vertices stay small. */
  origin: [number, number]
  sites: S[]
  /** Chainage range of all its walls. */
  s0: number
  s1: number
}

/** The centre of the wall's line's bounding box. */
export function siteCentre(line: number[]): [number, number] {
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  for (let i = 0; i + 1 < line.length; i += 2) {
    x0 = Math.min(x0, line[i])
    x1 = Math.max(x1, line[i])
    z0 = Math.min(z0, line[i + 1])
    z1 = Math.max(z1, line[i + 1])
  }
  return [(x0 + x1) / 2, (z0 + z1) / 2]
}

/** Every wall in exactly one chunk: the grid cell of its line's centre. Chunks keep the order of the sites. */
export function chunkWalls<S extends ChunkableSite>(sites: readonly S[], cell = WALL_CHUNK): WallChunk<S>[] {
  const byKey = new Map<string, WallChunk<S>>()
  for (const site of sites) {
    const [cx, cz] = siteCentre(site.line)
    const ix = Math.floor(cx / cell),
      iz = Math.floor(cz / cell)
    const key = ix + ',' + iz
    let c = byKey.get(key)
    if (!c) {
      c = { key, origin: [(ix + 0.5) * cell, (iz + 0.5) * cell], sites: [], s0: Infinity, s1: -Infinity }
      byKey.set(key, c)
    }
    c.sites.push(site)
    c.s0 = Math.min(c.s0, site.s0)
    c.s1 = Math.max(c.s1, site.s1)
  }
  return [...byKey.values()]
}

/** One built wall piece going into a chunk. */
export type ChunkPart = { piece: WallPiece; lodClass: LodClass; baseY: number; panelBase: number }

export type MergedLevel = {
  /** The wall material's geometry (null when the class has none at this level). */
  wall: T.BufferGeometry | null
  /** Card geometry per meshStyle. */
  cards: Map<string, T.BufferGeometry>
}

export type MergedClass = {
  lodClass: LodClass
  levels: [MergedLevel, MergedLevel, MergedLevel]
  /** World bounds of each piece: the LOD distance is to the nearest one. */
  bounds: T.Box3[]
  /** Their union. */
  box: T.Box3
  tris: [number, number, number]
}

const trisOf = (g: T.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3

/**
 * Makes geometries mergeable: the same attributes (missing ones filled with zeros of the first one's
 * type) and all indexed or none. Returns new geometries where it had to change one.
 */
export function conformGeometries(list: T.BufferGeometry[]): T.BufferGeometry[] {
  const kinds = new Map<string, T.BufferAttribute>()
  for (const g of list) for (const [name, a] of Object.entries(g.attributes)) if (!kinds.has(name)) kinds.set(name, a as T.BufferAttribute)
  const indexed = list.every((g) => g.index)
  return list.map((g0) => {
    let g = g0
    if (!indexed && g.index) g = g.toNonIndexed()
    const n = g.getAttribute('position').count
    for (const [name, a] of kinds) {
      const b = g.getAttribute(name) as T.BufferAttribute | undefined
      const Ctor = a.array.constructor as new (n: number | ArrayLike<number>) => T.TypedArray
      if (!b) g.setAttribute(name, new T.BufferAttribute(new Ctor(n * a.itemSize), a.itemSize, a.normalized))
      else if (b.array.constructor !== a.array.constructor || b.normalized !== a.normalized)
        g.setAttribute(name, new T.BufferAttribute(new Ctor(b.array as ArrayLike<number>), b.itemSize, a.normalized))
    }
    return g
  })
}

function mergeList(list: T.BufferGeometry[]): T.BufferGeometry | null {
  const live = list.filter((g) => g.getAttribute('position').count > 0)
  if (!live.length) return null
  const merged = live.length === 1 ? live[0] : mergeGeometries(conformGeometries(live), false)
  if (!merged) throw new Error('wallgen: chunk merge failed (attributes differ)')
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

/**
 * Merges the pieces of a chunk, placed relative to origin (x, z): one geometry per LOD class, level
 * and material. The pieces' own geometries are moved in place (translated, aPanel offset) and must not
 * be used afterwards; the caller disposes nothing of them but the result.
 */
export function mergeWallChunk(parts: ChunkPart[], origin: [number, number]): Map<LodClass, MergedClass> {
  const byClass = new Map<LodClass, ChunkPart[]>()
  for (const part of parts) {
    let list = byClass.get(part.lodClass)
    if (!list) byClass.set(part.lodClass, (list = []))
    list.push(part)
  }
  // Move every geometry into the chunk's frame once.
  for (const { piece, baseY, panelBase } of parts) {
    const dx = piece.origin[0] - origin[0],
      dz = piece.origin[1] - origin[1]
    for (const g of piece.lods) {
      g.translate(dx, baseY, dz)
      const a = g.getAttribute('aPanel') as T.BufferAttribute | undefined
      if (a && panelBase) for (let i = 0; i < a.count; i++) if (a.array[i] >= 0) a.array[i] += panelBase
    }
    if (piece.mesh) for (const g of piece.mesh) g.translate(dx, baseY, dz)
  }
  const out = new Map<LodClass, MergedClass>()
  for (const [lodClass, list] of byClass) {
    const tris: [number, number, number] = [0, 0, 0]
    const levels = ([0, 1, 2] as const).map((l) => {
      const wall = mergeList(list.map((p) => p.piece.lods[l]))
      const styles = new Map<string, T.BufferGeometry[]>()
      for (const { piece } of list) {
        if (!piece.mesh || !piece.meshStyle) continue
        let s = styles.get(piece.meshStyle)
        if (!s) styles.set(piece.meshStyle, (s = []))
        s.push(piece.mesh[l])
      }
      const cards = new Map<string, T.BufferGeometry>()
      for (const [style, gs] of styles) {
        const g = mergeList(gs)
        if (g) cards.set(style, g)
      }
      tris[l] = (wall ? trisOf(wall) : 0) + [...cards.values()].reduce((n, g) => n + trisOf(g), 0)
      return { wall, cards }
    }) as [MergedLevel, MergedLevel, MergedLevel]
    const bounds = list.map((p) => {
      const b = p.piece.bounds.clone()
      b.min.y += p.baseY
      b.max.y += p.baseY
      return b
    })
    const box = new T.Box3()
    for (const b of bounds) box.union(b)
    out.set(lodClass, { lodClass, levels, bounds, box, tris })
  }
  return out
}

// ---- Building a chunk in one go (the wall worker, src/wallgen/chunk.worker.ts) ----

type Arr = Float32Array | Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array | Int32Array
/** A geometry as typed arrays: [name, array, itemSize, normalized] per attribute, and the index. */
export type PackedGeometry = { attributes: [string, Arr, number, boolean][]; index: Arr | null }

export function packGeometry(g: T.BufferGeometry, buffers: ArrayBuffer[]): PackedGeometry {
  const attributes = Object.entries(g.attributes).map(([name, a]) => {
    const b = a as T.BufferAttribute
    return [name, b.array as Arr, b.itemSize, b.normalized] as [string, Arr, number, boolean]
  })
  const index = (g.index?.array as Arr) ?? null
  for (const array of [...attributes.map((a) => a[1]), ...(index ? [index] : [])]) buffers.push(array.buffer as ArrayBuffer)
  return { attributes, index }
}

export function unpackGeometry(p: PackedGeometry): T.BufferGeometry {
  const g = new T.BufferGeometry()
  for (const [name, array, size, normalized] of p.attributes) g.setAttribute(name, new T.BufferAttribute(array, size, normalized))
  if (p.index) g.setIndex(new T.BufferAttribute(p.index, 1))
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}

/** One wall of a chunk job: the spec, its LOD class, and where it stands (kerb or ground). */
export type ChunkJobWall = { site: WallSpec; lodClass: LodClass; baseY: number; bury: number }
export type ChunkJob = { id: number; origin: [number, number]; walls: ChunkJobWall[]; params: WallgenParams }
export type PackedClass = {
  lodClass: LodClass
  tris: [number, number, number]
  /** min x, y, z, max x, y, z per piece. */
  bounds: number[]
  levels: { wall: PackedGeometry | null; cards: [string, PackedGeometry][] }[]
}
/** The chunk's panel table: each wall's first aPanel value and its panel face count. */
export type ChunkPanels = { id: string; panelBase: number; faces: number }[]
export type ChunkReply = { id: number; classes: PackedClass[]; panels: ChunkPanels; ms: number; error?: string }

/** Builds and merges a whole chunk; the reply's arrays are listed in buffers for transfer. */
export function buildChunk(job: ChunkJob, buffers: ArrayBuffer[]): ChunkReply {
  const t = performance.now()
  const parts: ChunkPart[] = []
  const panels: ChunkPanels = []
  let panelBase = 0
  for (const w of job.walls) {
    let faces = 0
    try {
      const built = buildWallDetailed(w.site, job.params, { bury: w.bury })
      for (const piece of built.pieces) parts.push({ piece, lodClass: w.lodClass, baseY: w.baseY, panelBase })
      faces = built.plan.panels.length * 2
    } catch (e) {
      console.warn('Could not build wall ' + w.site.id, e)
    }
    panels.push({ id: w.site.id, panelBase, faces })
    panelBase += faces
  }
  const classes: PackedClass[] = []
  for (const m of mergeWallChunk(parts, job.origin).values())
    classes.push({
      lodClass: m.lodClass,
      tris: m.tris,
      bounds: m.bounds.flatMap((b) => [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]),
      levels: m.levels.map((l) => ({
        wall: l.wall ? packGeometry(l.wall, buffers) : null,
        cards: [...l.cards].map(([style, g]) => [style, packGeometry(g, buffers)] as [string, PackedGeometry]),
      })),
    })
  return { id: job.id, classes, panels, ms: performance.now() - t }
}
