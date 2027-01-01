// Levels of detail and chunking for the line. The builders run once per level (VCtx.lod: 0 near,
// 1 mid, 2 far) and say for themselves what they leave out or simplify; nothing is decimated after
// the fact. Every vertex carries the chainage it belongs to (VCtx.anchor: a mast's or a support's
// own chainage, the middle of a swept strip), and the triangles are then cut into chunks along the
// line by that chainage: one mesh per chunk, level and shadow class, each with its own bounds, so
// the renderer culls chunks outside the view and LineLod shows one level per chunk by distance.
// Sweeps along the path and the wires are cut at the chunk bounds (VCtx.breaks), so a chunk join
// falls on a ring every level shares: no gap, no overlap, the UVs run on.
import * as T from 'three'
import { Buffer as GeomBuffer, Ctx, type MatKey, type Style } from '../stationgen/geom'
import { VDETAIL } from './materials'
import type { Placed } from './layout'
import {
  LOD_CONFIG,
  getActiveProfile,
  pickThresholdsLod,
  shouldSkipLod0,
} from '../lod/index.ts'

const VIADUCT_LOD = LOD_CONFIG.overrides.viaduct

/** 0 LOD0 (full detail), 1 LOD1, 2 LOD2. */
export type Detail = 0 | 1 | 2
export const LOD_NAMES = ['LOD0', 'LOD1', 'LOD2'] as const

/** A buffer that also records each vertex's chainage (the Ctx's anchor when it was written). */
export class VBuffer extends GeomBuffer {
  anc: number[] = []
  constructor(readonly owner: VCtx) {
    super()
  }
  override vert(p: T.Vector3, n: T.Vector3, u: number, v: number, s: Style, shade = 1) {
    const i = super.vert(p, n, u, v, s, shade)
    this.anc.push(this.owner.anchor)
    return i
  }
}

/**
 * The geometry context of one level. Small fittings (styles marked VDETAIL) are dropped beyond the
 * near level, and tubes and pipes get fewer sides (and no caps on thin ones); builders read `lod`
 * for anything else they simplify.
 */
export class VCtx extends Ctx {
  /** chainage of what is being written */
  anchor = 0
  /** false: what is written now casts no shadow (wires) */
  shadow = true
  readonly vb = new Map<string, VBuffer>()
  constructor(
    readonly lod: Detail = 0,
    /** chunk bounds inside the line: path sweeps and wires are cut here */
    readonly breaks: number[] = [],
  ) {
    super()
  }
  override buf(mat: MatKey = 'surface', group = this.group) {
    const key = group + '|' + mat + '|' + (this.shadow ? 1 : 0)
    let b = this.vb.get(key)
    if (!b) this.vb.set(key, (b = new VBuffer(this)))
    return b
  }
  /** Sides of a tube drawn with `n` sides at full detail. */
  sides(n: number) {
    if (this.lod === 0) return n
    return Math.max(Math.min(n, 4), Math.round(n * (this.lod === 1 ? 0.6 : 0.4)))
  }
  private drop(s: Style) {
    return this.lod > 0 && s.part >= VDETAIL
  }
  override poly(pts: T.Vector3[], s: Style, mat: MatKey = 'surface', uvs?: number[], shade?: number) {
    if (this.drop(s)) return
    super.poly(pts, s, mat, uvs, shade)
  }
  override tube(a: T.Vector3, b: T.Vector3, r: number, s: Style, sides = 8, caps = true, r2 = r, mat: MatKey = 'surface') {
    if (this.drop(s)) return
    super.tube(a, b, r, s, this.sides(sides), caps && (this.lod === 0 || Math.max(r, r2) >= 0.08), r2, mat)
  }
  override pipe(pts: T.Vector3[], r: number, s: Style, sides = 8, caps = true) {
    if (this.drop(s)) return
    super.pipe(pts, r, s, this.sides(sides), caps && (this.lod === 0 || r >= 0.08))
  }
  override prism(profile: [number, number][], z0: number, z1: number, s: Style, opts: Parameters<Ctx['prism']>[4] = {}) {
    if (this.drop(s)) return
    super.prism(profile, z0, z1, s, opts)
  }
  triangles() {
    let n = 0
    for (const b of this.vb.values()) n += b.idx.length / 3
    return n
  }
}

/** Level of a Ctx (a plain Ctx draws full detail). */
export function lodOf(ctx: Ctx): Detail {
  return ctx instanceof VCtx ? ctx.lod : 0
}
/** Sets the chainage the next vertices belong to. */
export function setAnchor(ctx: Ctx, s: number) {
  if (ctx instanceof VCtx) ctx.anchor = s
}
/** Chunk bounds strictly between a and b (chainage), where sweeps and wires are cut. */
export function breaksBetween(ctx: Ctx, a: number, b: number, pad = 0.05) {
  return ctx instanceof VCtx ? ctx.breaks.filter((x) => x > a + pad && x < b - pad) : []
}

/**
 * Chunk bounds along the line, about `target` metres apart: whole short pieces are gathered until
 * a chunk is long enough, long pieces are cut into equal parts, and a crossover (and a station, which
 * the line does not draw) starts and ends a chunk of its own.
 */
export function chunkBounds(pieces: Placed[], target: number): number[] {
  const out = [pieces[0].s0]
  const last = () => out[out.length - 1]
  for (const p of pieces) {
    const alone = p.spec.type === 'crossover' || p.spec.type === 'station'
    if (alone || p.s1 - p.s0 > target * 1.5) {
      // what was gathered before it: a chunk of its own, or (short) joined to the chunk before a
      // crossover or to the first part of a long piece
      const gathered = p.s0 - last()
      if (gathered > 1e-6) {
            if (gathered >= target * 0.4 || (alone && out.length === 1)) out.push(p.s0)
        else if (alone) out[out.length - 1] = p.s0
      }
      const from = last()
      const n = Math.max(1, Math.round((p.s1 - from) / target))
      for (let k = 1; k <= n; k++) out.push(from + ((p.s1 - from) * k) / n)
    } else if (p.s1 - last() >= target * 0.75) out.push(p.s1)
  }
  const end = pieces[pieces.length - 1].s1
  if (end - last() > 1e-6) {
    // a short tail joins the last chunk
    if (end - last() < target * 0.4 && out.length > 1) out[out.length - 1] = end
    else out.push(end)
  }
  return out
}

export interface LodSettings {
  /** near → mid at this distance from the camera to the chunk's nearest point (m) */
  near: number
  /** mid → far */
  far: number
  /** dead band around each distance, as a fraction of it, against flicker */
  hysteresis: number
  /** show this level everywhere (null: by distance) */
  force: Detail | null
}

export interface LineChunk {
  index: number
  s0: number
  s1: number
  group: T.Group
  /** one group per level built (near, mid, far), each with a mesh per shadow class */
  levels: T.Group[]
  /** boxes along the chunk (≈ 15 m each): its distance is to the nearest of them */
  boxes: T.Box3[]
  box: T.Box3
  /** the same boxes of each scene group alone, empty ones included */
  groupBoxes: Map<string, T.Box3[]>
  triangles: number[]
  bytes: number[]
  /** level shown, -1 before the first update */
  level: number
  distance: number
}

/** A scene group's part of a chunk mesh: a run of its index and the run of vertices only that uses. */
interface Range {
  group: string
  start: number
  count: number
  vertex: number
  vertices: number
}

/** Which groups cast shadows at each level (wires never do: the buffer says so). */
function castsShadow(level: number, group: string) {
  return level < 2 || group === 'girder' || group === 'piers'
}

const DEBUG_COLOURS = [
  ['#33c25b', '#1f8a3d'],
  ['#f2c230', '#c38f12'],
  ['#e5483d', '#a72a22'],
]

/** Triangles (by their first index) of one buffer that go into a mesh. */
type Part = { group: string; buf: VBuffer; tris: number[] }
type Packed = { pos: Float32Array; nrm: Int16Array; uv: Float32Array; col: Uint16Array; part: Uint8Array; index: Uint32Array | Uint16Array; ranges: Range[] }

/** Puts triangles of several buffers together, each vertex once, and grows the chunk's boxes by them. */
function pack(segs: Part[], ch: LineChunk, remaps: Map<VBuffer, Int32Array>): Packed {
  let tri = 0
  for (const s of segs) tri += s.tris.length
  const index = new Uint32Array(tri * 3)
  const olds: { group: string; buf: VBuffer; v: number[] }[] = []
  const ranges: Range[] = []
  let nv = 0,
    k = 0
  for (const s of segs) {
    let remap = remaps.get(s.buf)
    if (!remap) remaps.set(s.buf, (remap = new Int32Array(s.buf.count).fill(-1)))
    const v: number[] = []
    const start = k,
      vertex = nv
    for (const t of s.tris)
      for (let j = 0; j < 3; j++) {
        const o = s.buf.idx[t + j]
        if (remap[o] < 0) {
          remap[o] = nv++
          v.push(o)
        }
        index[k++] = remap[o]
      }
    for (const o of v) remap[o] = -1
    olds.push({ group: s.group, buf: s.buf, v })
    const last = ranges[ranges.length - 1]
    if (last && last.group === s.group) {
      last.count += k - start
      last.vertices += nv - vertex
    } else ranges.push({ group: s.group, start, count: k - start, vertex, vertices: nv - vertex })
  }
  const pos = new Float32Array(nv * 3),
    nrm = new Int16Array(nv * 3),
    uv = new Float32Array(nv * 2),
    col = new Uint16Array(nv * 3),
    part = new Uint8Array(nv)
  let w = 0
  const p = new T.Vector3()
  for (const { group, buf, v } of olds) {
    let boxes = ch.groupBoxes.get(group)
    if (!boxes) ch.groupBoxes.set(group, (boxes = Array.from({ length: Math.max(1, Math.round((ch.s1 - ch.s0) / 15)) }, () => new T.Box3())))
    for (const o of v) {
      for (let j = 0; j < 3; j++) {
        pos[w * 3 + j] = buf.pos[o * 3 + j]
        nrm[w * 3 + j] = Math.round(Math.max(-1, Math.min(1, buf.nrm[o * 3 + j])) * 32767)
        col[w * 3 + j] = T.DataUtils.toHalfFloat(buf.col[o * 3 + j])
      }
      uv[w * 2] = buf.uv[o * 2]
      uv[w * 2 + 1] = buf.uv[o * 2 + 1]
      part[w] = buf.part[o]
      const bi = Math.min(boxes.length - 1, Math.max(0, Math.floor(((buf.anc[o] - ch.s0) / (ch.s1 - ch.s0)) * boxes.length)))
      boxes[bi].expandByPoint(p.fromArray(pos, w * 3))
      w++
    }
  }
  return { pos, nrm, uv, col, part, index, ranges }
}

function geometryOf({ pos, nrm, uv, col, part, index }: Omit<Packed, 'index'> & { index: Uint32Array | Uint16Array }) {
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new T.BufferAttribute(nrm, 3, true))
  geo.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geo.setAttribute('color', new T.Float16BufferAttribute(col, 3))
  geo.setAttribute('aPart', new T.BufferAttribute(part, 1))
  geo.setIndex(part.length > 65535 ? new T.BufferAttribute(index, 1) : new T.BufferAttribute(index instanceof Uint16Array ? index : Uint16Array.from(index), 1))
  geo.addGroup(0, index.length, 0)
  geo.computeBoundingSphere()
  geo.computeBoundingBox()
  return geo
}

/** Counts a mesh's triangles and memory in (sign 1) or out (-1). */
function count(ch: LineChunk, L: number, geo: T.BufferGeometry, sign: 1 | -1) {
  ch.triangles[L] += (sign * geo.index!.count) / 3
  for (const a of [...Object.values(geo.attributes), geo.index!]) ch.bytes[L] += sign * (a as T.BufferAttribute).array.byteLength
}

/** The boxes the chunk's distance is measured to, from those of its groups. */
function joinBoxes(ch: LineChunk) {
  const all: T.Box3[] = []
  for (const boxes of ch.groupBoxes.values()) boxes.forEach((b, i) => (all[i] ??= new T.Box3()).union(b))
  ch.boxes = all.filter((b) => !b.isEmpty())
  ch.box.makeEmpty()
  for (const b of ch.boxes) ch.box.union(b)
}

function addMesh(ch: LineChunk, L: number, cast: boolean, mat: MatKey, packed: Packed, materials: Record<MatKey, T.Material>) {
  const geo = geometryOf(packed)
  const base = materials[mat]
  const mesh = new T.Mesh(geo, [base])
  mesh.name = `${LOD_NAMES[L]}:${ch.index}:${cast ? 'cast' : 'flat'}:${mat}`
  mesh.castShadow = cast
  mesh.receiveShadow = true
  mesh.userData = { ranges: packed.ranges, base, mat, level: L, chunk: ch.index }
  ch.levels[L].add(mesh)
  count(ch, L, geo, 1)
}

function emptyChunk(index: number, s0: number, s1: number, levels: number): LineChunk {
  const group = new T.Group()
  group.name = `chunk ${index}`
  const none = () => Array.from({ length: levels }, () => 0)
  return {
    index,
    s0,
    s1,
    group,
    levels: none().map((_, L) => {
      const lg = new T.Group()
      lg.name = LOD_NAMES[L]
      lg.visible = L === 0
      group.add(lg)
      return lg
    }),
    boxes: [],
    box: new T.Box3(),
    groupBoxes: new Map(),
    triangles: none(),
    bytes: none(),
    level: -1,
    distance: Infinity,
  }
}

/** Chunks as plain data, to be kept: what buildChunks made, before anything of it was replaced or hidden. */
export type ChunkParts = {
  s0: number
  s1: number
  levels: { cast: boolean; mat: MatKey; packed: Packed }[][]
  /** Six numbers a box, NaN for an empty one. */
  boxes: [string, Float64Array][]
}
export function partsOf(chunks: readonly LineChunk[]): ChunkParts[] {
  return chunks.map((c) => ({
    s0: c.s0,
    s1: c.s1,
    levels: c.levels.map((lg) =>
      (lg.children as T.Mesh[]).map((m) => {
        const a = (name: string) => (m.geometry.getAttribute(name) as T.BufferAttribute).array
        const packed = { pos: a('position'), nrm: a('normal'), uv: a('uv'), col: a('color'), part: a('aPart'), index: m.geometry.index!.array, ranges: m.userData.ranges } as Packed
        return { cast: m.castShadow, mat: m.userData.mat as MatKey, packed }
      }),
    ),
    boxes: [...c.groupBoxes].map(([group, boxes]) => [group, Float64Array.from(boxes.flatMap((b) => (b.isEmpty() ? Array(6).fill(NaN) : [...b.min.toArray(), ...b.max.toArray()])))]),
  }))
}
/** The same chunks again, one at a time. */
export function* chunksFrom(parts: readonly ChunkParts[], materials: Record<MatKey, T.Material>): Generator<void, LineChunk[]> {
  const out: LineChunk[] = []
  for (const p of parts) {
    const ch = emptyChunk(out.length, p.s0, p.s1, p.levels.length)
    for (const [L, meshes] of p.levels.entries()) for (const { cast, mat, packed } of meshes) addMesh(ch, L, cast, mat, packed, materials)
    for (const [group, v] of p.boxes)
      ch.groupBoxes.set(
        group,
        Array.from({ length: v.length / 6 }, (_, i) => (Number.isNaN(v[6 * i]) ? new T.Box3() : new T.Box3(new T.Vector3().fromArray(v, 6 * i), new T.Vector3().fromArray(v, 6 * i + 3)))),
      )
    joinBoxes(ch)
    out.push(ch)
    yield
  }
  return out
}

/**
 * Cuts each level's buffers into chunks by vertex chainage and builds the meshes: one per chunk,
 * level and shadow class (and material key), the groups inside in `order` so that a group can be
 * hidden with geometry draw groups.
 */
export function buildChunks(ctxs: VCtx[], bounds: number[], materials: Record<MatKey, T.Material>, order: readonly string[]): LineChunk[] {
  const n = bounds.length - 1
  const chunkOf = (s: number) => {
    let lo = 0,
      hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (bounds[mid] <= s) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const chunks: LineChunk[] = []
  for (let c = 0; c < n; c++) chunks.push(emptyChunk(c, bounds[c], bounds[c + 1], ctxs.length))
  ctxs.forEach((ctx, L) => {
    // triangles of every buffer, by chunk
    const buckets = new Map<string, Part[]>()
    for (const [key, buf] of ctx.vb) {
      const [group, mat, sh] = key.split('|')
      if (buf.anc.length !== buf.count) throw new Error(`viaduct LOD: ${key} has ${buf.count} vertices but ${buf.anc.length} anchors`)
      const cls = sh === '1' && castsShadow(L, group) ? 'cast' : 'flat'
      const per = new Map<number, number[]>()
      const idx = buf.idx
      for (let t = 0; t < idx.length; t += 3) {
        const c = chunkOf(buf.anc[idx[t]])
        let l = per.get(c)
        if (!l) per.set(c, (l = []))
        l.push(t)
      }
      for (const [c, tris] of per) {
        const bk = c + '|' + cls + '|' + mat
        let b = buckets.get(bk)
        if (!b) buckets.set(bk, (b = []))
        b.push({ group, buf, tris })
      }
    }
    const remaps = new Map<VBuffer, Int32Array>()
    for (const [bk, segs] of buckets) {
      const [cs, cls, mat] = bk.split('|')
      const ch = chunks[+cs]
      segs.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
      addMesh(ch, L, cls === 'cast', mat as MatKey, pack(segs, ch, remaps), materials)
    }
  })
  const out = chunks.filter((c) => c.triangles.some((t) => t > 0))
  for (const c of out) {
    joinBoxes(c)
    c.index = out.indexOf(c)
  }
  return out
}

/** Draws a mesh without the hidden groups. */
function cutGroups(m: T.Mesh, hidden: Set<string>) {
  const geo = m.geometry
  geo.clearGroups()
  for (const r of m.userData.ranges as Range[]) {
    if (hidden.has(r.group)) continue
    const last = geo.groups[geo.groups.length - 1]
    if (last && last.start + last.count === r.start) last.count += r.count
    else geo.addGroup(r.start, r.count, 0)
  }
  m.visible = geo.groups.length > 0
}

/** Hides or shows one scene group (girder, piers, track, ohe) in every chunk mesh, by draw groups. */
export function setGroupVisible(chunks: LineChunk[], hidden: Set<string>) {
  for (const c of chunks) for (const lg of c.levels) for (const o of lg.children) cutGroups(o as T.Mesh, hidden)
}

const drawn = (geo: T.BufferGeometry, r: Range) => geo.groups.some((g) => r.start >= g.start && r.start + r.count <= g.start + g.count)

/**
 * Puts other geometry in place of one scene group of a chunk, at once and in every level (`ctxs`, one per
 * level, hold that group alone). The rest of the chunk's meshes, the level shown, what is hidden
 * and the debug colours stay. The group must lie in one mesh of each level, as the piers do.
 */
export function replaceGroup(ch: LineChunk, ctxs: VCtx[], group: string) {
  ch.groupBoxes.delete(group)
  ctxs.forEach((ctx, L) => {
    const segs = [...ctx.vb.values()].map((buf): Part => ({ group, buf, tris: Array.from({ length: buf.idx.length / 3 }, (_, t) => t * 3) }))
    const meshes = (ch.levels[L].children as T.Mesh[]).filter((m) => (m.userData.ranges as Range[]).some((r) => r.group === group))
    if (meshes.length !== 1 || segs.length !== 1) throw new Error(`viaduct LOD: ${group} of chunk ${ch.index} is not in one mesh`)
    const [mesh] = meshes
    const old = mesh.geometry,
      ranges = mesh.userData.ranges as Range[]
    const next = pack(segs, ch, new Map())
    const at = ranges.findIndex((r) => r.group === group)
    const was = ranges[at],
      now = next.ranges[0]
    const more = now.count - was.count,
      moreVertices = now.vertices - was.vertices
    /** What stood before the group, the new group, and what stood after it. */
    const splice = <A extends Float32Array | Int16Array | Uint16Array | Uint8Array | Uint32Array>(from: ArrayLike<number> & { subarray(a: number, b?: number): ArrayLike<number> }, by: A, size: number, start: number, length: number) => {
      const out = new (by.constructor as new (n: number) => A)(from.length - length * size + by.length)
      out.set(from.subarray(0, start * size))
      out.set(by, start * size)
      out.set(from.subarray((start + length) * size), start * size + by.length)
      return out
    }
    const attribute = <A extends Float32Array | Int16Array | Uint16Array | Uint8Array>(name: string, by: A) => {
      const a = old.getAttribute(name) as T.BufferAttribute
      return splice(a.array as A, by, a.itemSize, was.vertex, was.vertices)
    }
    const index = splice(old.index!.array as Uint32Array, next.index, 1, was.start, was.count)
    for (let i = was.start; i < was.start + now.count; i++) index[i] += was.vertex
    for (let i = was.start + now.count; i < index.length; i++) index[i] += moreVertices
    const hidden = new Set(ranges.filter((r) => !drawn(old, r)).map((r) => r.group))
    mesh.userData.ranges = ranges.map((r, i): Range =>
      i < at ? r : i === at ? { ...now, start: was.start, vertex: was.vertex } : { ...r, start: r.start + more, vertex: r.vertex + moreVertices },
    )
    mesh.geometry = geometryOf({
      pos: attribute('position', next.pos),
      nrm: attribute('normal', next.nrm),
      uv: attribute('uv', next.uv),
      col: attribute('color', next.col),
      part: attribute('aPart', next.part),
      index,
      ranges: [],
    })
    cutGroups(mesh, hidden)
    count(ch, L, old, -1)
    count(ch, L, mesh.geometry, 1)
    old.dispose()
  })
  joinBoxes(ch)
}

/**
 * The distance along a ray (in the chunks' own space) to the first face turned to it of what is shown of the
 * chunks, leaving out some groups; `far` when nothing is hit before that.
 */
export function rayDistance(chunks: Iterable<LineChunk>, ray: T.Ray, near: number, far: number, skip: ReadonlySet<string>) {
  const { x: ox, y: oy, z: oz } = ray.origin,
    { x: dx, y: dy, z: dz } = ray.direction
  /** Where the ray enters a box; Infinity when it passes it. */
  const enter = (b: T.Box3) => (b.containsPoint(ray.origin) ? 0 : (ray.intersectBox(b, _p)?.distanceTo(ray.origin) ?? Infinity))
  const ahead = [...chunks]
    .map((c) => ({ c, d: enter(c.box) === Infinity ? Infinity : Math.min(...c.boxes.map(enter)) }))
    .filter(({ d }) => d < far)
    .sort((a, b) => a.d - b.d)
  let best = far
  for (const { c, d } of ahead) {
    if (d >= best) break
    for (const m of (c.levels.find((l) => l.visible)?.children ?? []) as T.Mesh[]) {
      const geo = m.geometry
      const pos = geo.attributes.position.array,
        idx = geo.index!.array
      for (const r of m.userData.ranges as Range[]) {
        if (skip.has(r.group) || !drawn(geo, r)) continue
        for (let i = r.start; i < r.start + r.count; i += 3) {
          const a = idx[i] * 3,
            b = idx[i + 1] * 3,
            e = idx[i + 2] * 3
          const ax = pos[a],
            ay = pos[a + 1],
            az = pos[a + 2]
          const e1x = pos[b] - ax,
            e1y = pos[b + 1] - ay,
            e1z = pos[b + 2] - az,
            e2x = pos[e] - ax,
            e2y = pos[e + 1] - ay,
            e2z = pos[e + 2] - az
          // Möller and Trumbore's test; faces turned away have det <= 0
          const px = dy * e2z - dz * e2y,
            py = dz * e2x - dx * e2z,
            pz = dx * e2y - dy * e2x
          const det = e1x * px + e1y * py + e1z * pz
          if (det <= 0) continue
          const tx = ox - ax,
            ty = oy - ay,
            tz = oz - az
          const u = tx * px + ty * py + tz * pz
          if (u < 0 || u > det) continue
          const qx = ty * e1z - tz * e1y,
            qy = tz * e1x - tx * e1z,
            qz = tx * e1y - ty * e1x
          const v = dx * qx + dy * qy + dz * qz
          if (v < 0 || u + v > det) continue
          const t = (e2x * qx + e2y * qy + e2z * qz) / det
          if (t >= near && t < best) best = t
        }
      }
    }
  }
  return best
}

const _p = new T.Vector3(),
  _m = new T.Matrix4(),
  _f = new T.Frustum()

/**
 * Picks a level for each chunk from the camera's distance to the chunk's nearest point, with a dead
 * band around each switching distance. Call `update(camera)` once a frame before rendering.
 */
export class LineLod {
  settings: LodSettings = {
    near: VIADUCT_LOD.near,
    far: VIADUCT_LOD.far,
    hysteresis: VIADUCT_LOD.hysteresis,
    force: null,
  }
  private debugOn = false
  private debugMats: T.Material[][] = []
  private readonly usesDefaults: boolean
  constructor(
    readonly chunks: LineChunk[],
    readonly levelCount: number,
    settings: Partial<LodSettings> = {},
  ) {
    this.usesDefaults =
      settings.near === undefined &&
      settings.far === undefined &&
      settings.hysteresis === undefined
    Object.assign(this.settings, settings)
  }

  /** The level for distance d, given the level shown now (-1: none yet, no dead band). */
  pick(d: number, cur: number) {
    const profile = getActiveProfile()
    const near = this.usesDefaults ? VIADUCT_LOD.near : this.settings.near
    const far = this.usesDefaults ? VIADUCT_LOD.far : this.settings.far
    const hysteresis = this.usesDefaults ? VIADUCT_LOD.hysteresis : this.settings.hysteresis
    const scale = profile.distanceScale
    const minLod = shouldSkipLod0('large', profile) ? 1 : 0
    return pickThresholdsLod(
      d,
      cur,
      [near * scale, far * scale],
      hysteresis,
      this.levelCount,
      minLod,
    ).level
  }

  update(camera: T.Camera, offset?: T.Vector3) {
    camera.updateMatrixWorld()
    _p.setFromMatrixPosition(camera.matrixWorld)
    if (offset) _p.add(offset)
    const force = this.settings.force
    for (const c of this.chunks) {
      let d = Infinity
      for (const b of c.boxes) d = Math.min(d, b.distanceToPoint(_p))
      c.distance = d
      let L = force ?? this.pick(d, c.level)
      L = Math.min(L, this.levelCount - 1)
      if (L !== c.level) {
        c.levels.forEach((g, i) => (g.visible = i === L))
        c.level = L
      }
    }
  }

  /** Chunks in the camera's view by the level they show, and the triangles of those levels. */
  counts(camera: T.Camera) {
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    _f.setFromProjectionMatrix(_m)
    const chunks = [0, 0, 0],
      triangles = [0, 0, 0]
    for (const c of this.chunks) {
      if (c.level < 0 || !_f.intersectsBox(c.box)) continue
      chunks[c.level]++
      triangles[c.level] += c.triangles[c.level]
    }
    return { chunks, triangles }
  }

  /** Colours every chunk by the level it shows (green near, yellow mid, red far; alternate chunks darker). */
  setDebug(on: boolean) {
    if (on === this.debugOn) return
    this.debugOn = on
    if (on && !this.debugMats.length) this.debugMats = DEBUG_COLOURS.map((cs) => cs.map((c) => new T.MeshLambertMaterial({ color: c })))
    for (const c of this.chunks)
      c.levels.forEach((g, L) => {
        for (const o of g.children) {
          const m = o as T.Mesh
          ;(m.material as T.Material[])[0] = on ? this.debugMats[L][c.index % 2] : (m.userData.base as T.Material)
        }
      })
  }
  get debug() {
    return this.debugOn
  }

  dispose() {
    for (const c of this.chunks)
      for (const g of c.levels)
        for (const o of g.children) (o as T.Mesh).geometry.dispose()
    for (const ms of this.debugMats) for (const m of ms) m.dispose()
    this.debugMats = []
  }
}
