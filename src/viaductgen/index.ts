// Modular Dhaka Metro (MRT Line 6) viaduct kit.
//
//   const pieces: PieceSpec[] = [{ type: 'station', kind: 'side', length: 183 }, { type: 'common', spans: 3 }, ...]
//   const path = composedPath([{ length: 300 }, { length: 170, radius: 320 }, { length: 400 }])
//   const mats = createViaductMaterials(await loadViaductTextures()) // materials.ts, textures.ts
//   const line = buildLine(pieces, path, mats, { road: (s) => ({ width: 24, median: 6 }) })
//   scene.add(line.group)
//   for (const st of line.stations) { /* buildStation(...) and place at st.position / st.heading */ }
//
// Pieces are laid end to end from chainage 0 along any Path (straight, arcs, the surveyed route);
// each writes into shared buffers (src/stationgen/geom.ts Ctx): one mesh per scene group.
// The kit draws no road: give it the road's cross-section (`road`, see types.ts RoadSection) and
// every support keeps out of the carriageway (road.ts).
import * as T from 'three'
import type { MatKey } from '../stationgen/geom'
import { dimsFor } from '../stationgen/types'
import { layoutLine, pieceLength, type Placed } from './layout'
import { girders } from './girder'
import { support } from './piers'
import { roadAt, stationFit, type SupportPlan } from './road'
import { trackway } from './track'
import { trackPlans, trackwork } from './trackwork'
import { crossoverWires, mast, mastPoints, trackWires, wires } from './ohe'
import type { TrackLayout } from '../metro/tracks'
import { crossover, type CrossoverPlan } from './crossover'
import { heading, type Path } from './path'
import type { PieceSpec, RoadInput, RoadSection } from './types'
import { LineLod, VCtx, buildChunks, chunkBounds, setGroupVisible, type Detail, type LineChunk, type LodSettings } from './lod'

export * from './types'
export * from './path'
export { DIM, V } from './kit'
export { trackPlans, type TrackPlans } from './trackwork'
export { layoutLine, pieceLength, transitionDepth, bridgeDepth, type Placed } from './layout'
export { CONTACT_Y, MESSENGER_Y, GANTRY } from './ohe'
export {
  TURNOUT,
  crossoverLead,
  crossoverLayout,
  crossoverPlan,
  crossoverTrainPath,
  routeThrough,
  routeRails,
  planMapper,
  type CrossoverLayout,
  type CrossoverPlan,
  type CrossoverRoute,
  type RouteChoice,
  type RouteId,
  type SwitchInfo,
  type Lead,
} from './crossover'
export { ROAD_RULES, roadAt, carriageways, medianOf, blockedGround, isClear, planSupport, stationFit, type SupportPlan, type Interval } from './road'
export { LineLod, LOD_NAMES, chunkBounds, type Detail, type LineChunk, type LodSettings } from './lod'
export { createViaductMaterials, VPART, VDETAIL, type ViaductMaterials } from './materials'
export { VIADUCT_LAYERS, createViaductTextures, loadViaductTextures, placeholderViaductTextures, type ViaductTextures, type ViaductImages } from './textures'

/** Scene groups, in the order a preview lists its toggles. */
export const LINE_GROUPS = ['girder', 'piers', 'track', 'ohe'] as const
export type LineGroup = (typeof LINE_GROUPS)[number]

export interface LineOptions {
  /** the road under the line, fixed or by chainage (default: none, the supports stand anywhere) */
  road?: RoadInput
  /** hand-set extra tracks and crossovers (../metro/tracks.ts); 'deck' pieces need it */
  tracks?: TrackLayout
  /**
   * Levels of detail and chunking (lod.ts). Default: chunks of about 90 m, three levels (near up to
   * 60 m, mid up to 250 m, far beyond, 10 % dead band). false: one level, one chunk (the old meshes).
   */
  lod?: (Partial<LodSettings> & { chunk?: number }) | false
}

export interface SupportInfo {
  s: number
  kind: string
  piece: number
  road: RoadSection | null
  plan: SupportPlan
}

export interface StationSlot {
  piece: Placed
  /** chainage of the station centre */
  s: number
  /** where to put the station group (its origin is the line centre) */
  position: T.Vector3
  heading: number
  /**
   * Fit of the station's ground-level parts to the road (road.ts stationFit): put `columns` into
   * StationSpec.columns and `entranceX` into each Entrance.x before buildStation.
   */
  fit: ReturnType<typeof stationFit>
}

export interface PieceStats {
  index: number
  type: string
  label: string
  s0: number
  s1: number
  triangles: number
}

export interface LevelStats {
  triangles: number
  meshes: number
  /** geometry memory (vertex attributes and indices), bytes */
  bytes: number
}

export interface BuiltLine {
  group: T.Group
  /** chunks along the line, each with one group per level */
  chunks: LineChunk[]
  /** picks each chunk's level: call `lod.update(camera)` every frame before rendering */
  lod: LineLod
  /** hides or shows a scene group (LINE_GROUPS) in every chunk */
  setGroupVisible(group: LineGroup, on: boolean): void
  pieces: Placed[]
  stations: StationSlot[]
  /** every support drawn, with the road it was fitted to and its plan */
  supports: SupportInfo[]
  /** spans a portal could not split, crossbeams short of headroom, overrides not honoured */
  warnings: string[]
  /** triangles, perGroup, perPiece, wires: the near level (full detail); levels: each level, whole line; bytes: all levels */
  stats: { triangles: number; meshes: number; perGroup: Record<string, number>; perPiece: PieceStats[]; wires: number; chunks: number; levels: LevelStats[]; bytes: number }
  /** each crossover piece with its rail plan (switches, crossings, routes; crossover.ts) */
  crossovers: { piece: Placed; plan: CrossoverPlan }[]
  dispose(): void
}

export function pieceLabel(p: PieceSpec) {
  switch (p.type) {
    case 'common':
      return `common ×${p.spans} (${p.pier ?? 'street'} piers)`
    case 'transition':
      return `transition (${p.dir})`
    case 'bridge':
      return `bridge-like [${(p.spans ?? [80]).join(', ')}]`
    case 'split':
      return p.dir === 'split' ? 'split to single girders' : 'merge to double deck'
    case 'portal':
      return `portal ${p.legs ?? 2}-leg ×${p.spans}${p.stacked ? ' stacked' : ''}`
    case 'crossover':
      return `${p.kind ?? 'scissors'} crossover 1:9 ×${p.spans ?? 3}`
    case 'deck':
      return `deck [${p.girders.map((g) => g.join(' ')).join(' | ')}]`
    case 'station':
      return `station (${p.kind})`
  }
}

export function buildLine(specs: PieceSpec[], path: Path, materials: Record<MatKey, T.Material>, opts: LineOptions = {}): BuiltLine {
  const pieces = layoutLine(specs, 0, opts.tracks)
  const plans = opts.tracks && trackPlans(opts.tracks)
  const n = pieces.length
  const perPiece: PieceStats[] = pieces.map((p) => ({ index: p.i, type: p.spec.type, label: pieceLabel(p.spec), s0: p.s0, s1: p.s1, triangles: 0 }))
  const roadFor = (p: Placed, s: number) => (p.spec.road ? roadAt(p.spec.road, s) : roadAt(opts.road, s))
  const supports: SupportInfo[] = []
  const warnings: string[] = [...(opts.tracks?.warnings ?? []), ...(plans?.warnings ?? [])]
  const masts = mastPoints(path, pieces)
  const crossovers: BuiltLine['crossovers'] = []
  const lodOpts = opts.lod === false ? null : opts.lod ?? {}
  const bounds = lodOpts ? chunkBounds(pieces, lodOpts.chunk ?? 90) : [pieces[0].s0, pieces[n - 1].s1]
  const levels: Detail[] = lodOpts ? [0, 1, 2] : [0]
  let wireTris = 0
  // the same builders once per level; supports, warnings and crossover plans come from the first
  const ctxs = levels.map((lod) => {
    const ctx = new VCtx(lod, bounds.slice(1, -1))
    const first = lod === 0
    for (const p of pieces) {
      const t0 = ctx.triangles()
      // anything not anchored by its builder belongs to the middle of its piece
      ctx.anchor = (p.s0 + p.s1) / 2
      girders(ctx, path, p)
      if (p.spec.type === 'crossover') {
        const plan = crossover(ctx, path, p, p.i === 0, p.i === n - 1)
        if (first) {
          crossovers.push({ piece: p, plan })
          warnings.push(...plan.warnings, ...crossoverFit(path, p, pieces))
        }
      } else if (!opts.tracks) trackway(ctx, path, p, p.i === 0, p.i === n - 1)
      for (const m of masts)
        if (m.piece === p) {
          ctx.anchor = m.s
          mast(ctx, path, m)
        }
      for (const sup of p.supports) {
        const road = roadFor(p, sup.s)
        ctx.anchor = sup.s
        const plan = support(ctx, path, sup, road, sup.choice)
        if (!plan || !first) continue
        supports.push({ s: sup.s, kind: sup.kind, piece: p.i, road, plan })
        warnings.push(...plan.warnings)
      }
      if (first) perPiece[p.i].triangles = ctx.triangles() - t0
    }
    if (opts.tracks) trackwork(ctx, path, pieces, opts.tracks, plans!)
    // wires: none far away, and they cast no shadow (thin wires break into dashes in a shadow map)
    if (lod < 2) {
      const w0 = ctx.triangles()
      ctx.shadow = false
      wires(ctx, path, pieces, masts)
      crossoverWires(ctx, path, pieces, masts)
      if (opts.tracks) trackWires(ctx, path, opts.tracks, masts)
      ctx.shadow = true
      if (first) wireTris = ctx.triangles() - w0
    }
    return ctx
  })

  const chunks = buildChunks(ctxs, bounds, materials, LINE_GROUPS)
  const group = new T.Group()
  group.name = 'viaduct'
  for (const c of chunks) group.add(c.group)
  const lod = new LineLod(chunks, levels.length, lodOpts ?? {})
  lod.update(new T.PerspectiveCamera())
  const levelStats: LevelStats[] = levels.map((L) => ({ triangles: 0, meshes: 0, bytes: 0 }))
  const perGroup: Record<string, number> = {}
  for (const c of chunks)
    c.levels.forEach((g, L) => {
      levelStats[L].triangles += c.triangles[L]
      levelStats[L].bytes += c.bytes[L]
      levelStats[L].meshes += g.children.length
      if (L === 0)
        for (const o of g.children)
          for (const r of (o as T.Mesh).userData.ranges as { group: string; count: number }[]) perGroup[r.group] = (perGroup[r.group] ?? 0) + r.count / 3
    })
  const hidden = new Set<string>()
  const stations: StationSlot[] = pieces
    .filter((p) => p.spec.type === 'station')
    .map((p) => {
      const s = (p.s0 + p.s1) / 2
      const f = path.frame(s)
      const kind = p.spec.type === 'station' ? p.spec.kind : 'side'
      const half = (p.spec.type === 'station' ? p.spec.half : undefined) ?? dimsFor(kind).half
      const fit = stationFit(roadFor(p, s), half, s)
      warnings.push(...fit.warnings)
      return { piece: p, s, position: new T.Vector3(f.x, f.y, f.z), heading: heading(f), fit }
    })
  return {
    group,
    chunks,
    lod,
    setGroupVisible(name, on) {
      if (on) hidden.delete(name)
      else hidden.add(name)
      setGroupVisible(chunks, hidden)
    },
    pieces,
    stations,
    supports,
    warnings,
    stats: {
      triangles: levelStats[0].triangles,
      meshes: levelStats.reduce((a, l) => a + l.meshes, 0),
      perGroup,
      perPiece,
      wires: wireTris,
      chunks: chunks.length,
      levels: levelStats,
      bytes: levelStats.reduce((a, l) => a + l.bytes, 0),
    },
    crossovers,
    dispose() {
      lod.dispose()
    },
  }
}

/** Smallest radius a crossover can stand on: its turnouts are laid out straight and bent with the path. */
export const CROSSOVER_MIN_RADIUS = 1000

/** Warnings for a crossover on a curve it cannot take, or next to tracks at other centres. */
function crossoverFit(path: Path, p: Placed, pieces: Placed[]) {
  const out: string[] = []
  let rMin = Infinity
  for (let s = p.s0; s <= p.s1 + 1e-6; s += 5) {
    const a = path.frame(s - 2.5),
      b = path.frame(s + 2.5)
    const k = Math.abs(a.dx * b.dz - a.dz * b.dx) / 5
    if (k > 1e-9) rMin = Math.min(rMin, 1 / k)
  }
  if (rMin < CROSSOVER_MIN_RADIUS)
    out.push(`crossover at s ${p.s0.toFixed(0)}: on a curve of radius ${rMin.toFixed(0)} m; its 1:9 turnouts are built straight and need R ≥ ${CROSSOVER_MIN_RADIUS} m (move it to straight track)`)
  for (const q of [pieces[p.i - 1], pieces[p.i + 1]]) {
    if (!q) continue
    const s = q.i < p.i ? p.s0 : p.s1
    if (Math.abs(q.T(s) - p.T(s)) > 0.01) out.push(`crossover at s ${p.s0.toFixed(0)}: neighbour ${q.spec.type} has its tracks at ±${q.T(s).toFixed(2)}, the crossover at ±${p.T(s).toFixed(2)}`)
  }
  return out
}

/** Total length of a list of pieces. */
export function lineLength(specs: PieceSpec[]) {
  return specs.reduce((a, p) => a + pieceLength(p), 0)
}
