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
import { registerLiveObject } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import lodDefaults from './lod.json' with { type: 'json' }

const DEFAULT_LOD = {
  near: lodDefaults.near ?? 60,
  far: lodDefaults.far ?? 250,
  hysteresis: lodDefaults.hysteresis ?? 0.1,
}

/** 0 near (full detail), 1 mid, 2 far. */
export type Detail = 0 | 1 | 2
export const LOD_NAMES = ['near', 'mid', 'far'] as const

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
  triangles: number[]
  bytes: number[]
  /** level shown, -1 before the first update */
  level: number
  distance: number
}

interface Range {
  group: string
  start: number
  count: number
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
  for (let c = 0; c < n; c++) {
    const g = new T.Group()
    g.name = `chunk ${c}`
    const levels = ctxs.map((_, L) => {
      const lg = new T.Group()
      lg.name = LOD_NAMES[L]
      lg.visible = L === 0
      g.add(lg)
      return lg
    })
    const nb = Math.max(1, Math.round((bounds[c + 1] - bounds[c]) / 15))
    chunks.push({ index: c, s0: bounds[c], s1: bounds[c + 1], group: g, levels, boxes: Array.from({ length: nb }, () => new T.Box3()), box: new T.Box3(), triangles: ctxs.map(() => 0), bytes: ctxs.map(() => 0), level: -1, distance: Infinity })
  }
  ctxs.forEach((ctx, L) => {
    // triangles of every buffer, by chunk
    type Seg = { group: string; buf: VBuffer; tris: number[] }
    const buckets = new Map<string, Seg[]>()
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
      let tri = 0
      for (const s of segs) tri += s.tris.length
      const index = new Uint32Array(tri * 3)
      const olds: { buf: VBuffer; v: number[] }[] = []
      const ranges: Range[] = []
      let nv = 0,
        k = 0
      for (const s of segs) {
        let remap = remaps.get(s.buf)
        if (!remap) remaps.set(s.buf, (remap = new Int32Array(s.buf.count).fill(-1)))
        const v: number[] = []
        const start = k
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
        olds.push({ buf: s.buf, v })
        const last = ranges[ranges.length - 1]
        if (last && last.group === s.group) last.count += k - start
        else ranges.push({ group: s.group, start, count: k - start })
      }
      const pos = new Float32Array(nv * 3),
        nrm = new Int16Array(nv * 3),
        uv = new Float32Array(nv * 2),
        col = new Uint16Array(nv * 3),
        part = new Uint8Array(nv)
      let w = 0
      const p = new T.Vector3()
      for (const { buf, v } of olds)
        for (const o of v) {
          for (let j = 0; j < 3; j++) {
            pos[w * 3 + j] = buf.pos[o * 3 + j]
            nrm[w * 3 + j] = Math.round(Math.max(-1, Math.min(1, buf.nrm[o * 3 + j])) * 32767)
            col[w * 3 + j] = T.DataUtils.toHalfFloat(buf.col[o * 3 + j])
          }
          uv[w * 2] = buf.uv[o * 2]
          uv[w * 2 + 1] = buf.uv[o * 2 + 1]
          part[w] = buf.part[o]
          // the boxes the chunk's distance is measured to
          const a = buf.anc[o]
          const bi = Math.min(ch.boxes.length - 1, Math.max(0, Math.floor(((a - ch.s0) / (ch.s1 - ch.s0)) * ch.boxes.length)))
          ch.boxes[bi].expandByPoint(p.fromArray(pos, w * 3))
          w++
        }
      const geo = new T.BufferGeometry()
      geo.setAttribute('position', new T.BufferAttribute(pos, 3))
      geo.setAttribute('normal', new T.BufferAttribute(nrm, 3, true))
      geo.setAttribute('uv', new T.BufferAttribute(uv, 2))
      geo.setAttribute('color', new T.Float16BufferAttribute(col, 3))
      geo.setAttribute('aPart', new T.BufferAttribute(part, 1))
      geo.setIndex(nv > 65535 ? new T.BufferAttribute(index, 1) : new T.BufferAttribute(Uint16Array.from(index), 1))
      geo.addGroup(0, index.length, 0)
      geo.computeBoundingSphere()
      geo.computeBoundingBox()
      const base = materials[mat as MatKey]
      const mesh = new T.Mesh(geo, [base])
      mesh.name = `${LOD_NAMES[L]}:${ch.index}:${cls}:${mat}`
      mesh.castShadow = cls === 'cast'
      mesh.receiveShadow = true
      mesh.userData = { ranges, base, level: L, chunk: ch.index }
      ch.levels[L].add(mesh)
      ch.triangles[L] += index.length / 3
      for (const a of Object.values(geo.attributes)) ch.bytes[L] += (a as T.BufferAttribute).array.byteLength
      ch.bytes[L] += geo.index!.array.byteLength
    }
  })
  const out = chunks.filter((c) => c.triangles.some((t) => t > 0))
  for (const c of out) {
    c.boxes = c.boxes.filter((b) => !b.isEmpty())
    for (const b of c.boxes) c.box.union(b)
    c.index = out.indexOf(c)
  }
  return out
}

/** Hides or shows one scene group (girder, piers, track, ohe) in every chunk mesh, by draw groups. */
export function setGroupVisible(chunks: LineChunk[], hidden: Set<string>) {
  for (const c of chunks)
    for (const lg of c.levels)
      for (const o of lg.children) {
        const m = o as T.Mesh
        const ranges = m.userData.ranges as Range[]
        const geo = m.geometry
        geo.clearGroups()
        for (const r of ranges) {
          if (hidden.has(r.group)) continue
          const last = geo.groups[geo.groups.length - 1]
          if (last && last.start + last.count === r.start) last.count += r.count
          else geo.addGroup(r.start, r.count, 0)
        }
        m.visible = geo.groups.length > 0
      }
}

const _p = new T.Vector3(),
  _m = new T.Matrix4(),
  _f = new T.Frustum()

/**
 * Picks a level for each chunk from the camera's distance to the chunk's nearest point, with a dead
 * band around each switching distance. Call `update(camera)` once a frame before rendering.
 */
export class LineLod {
  settings: LodSettings = { ...DEFAULT_LOD, force: null }
  private debugOn = false
  private debugMats: T.Material[][] = []
  constructor(
    readonly chunks: LineChunk[],
    readonly levelCount: number,
    settings: Partial<LodSettings> = {},
  ) {
    Object.assign(this.settings, settings)
    // Skip the synchronous initial push so explicit constructor overrides survive startup.
    let initialized = false
    registerLiveObject('viaductLod', this, (lod, p) => {
      if (!initialized) {
        initialized = true
        return
      }
      lod.settings.near = p.near
      lod.settings.far = p.far
      lod.settings.hysteresis = p.hysteresis
    })
  }

  /** The level for distance d, given the level shown now (-1: none yet, no dead band). */
  pick(d: number, cur: number) {
    const { near, far, hysteresis: h } = this.settings
    const T0 = [near, far]
    if (cur < 0) return d < near ? 0 : d < far ? 1 : 2
    let L = cur
    // coarser while past the distance plus half the band, finer while inside it minus half
    while (L < 2 && d > T0[L] * (1 + h / 2)) L++
    while (L > 0 && d < T0[L - 1] * (1 - h / 2)) L--
    return L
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

if (import.meta.hot) {
  import.meta.hot.accept('./lod.json', (m) => m && acceptConfigHmr('viaductLod', m))
}
