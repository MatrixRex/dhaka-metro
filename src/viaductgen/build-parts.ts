// The geometry of a viaduct segment and of a yard cell, as plain arrays. Pure, so that a worker can
// build them (tools/studio/world3d/viaduct-build.worker.ts) as the game and the page do themselves.
import * as T from 'three'
import type { MatKey } from '../stationgen/geom'
import type { RoadSections } from '../roads/section'
import { line6 } from '../route.ts'
import type { TrackLayout, TrackRef } from '../metro/tracks'
import type { PlanLink } from '../metro/plan-input'
import { crossover, equipment } from './crossover'
import { girders } from './girder'
import type { Placed } from './layout'
import { VCtx, buildChunks, chunkBounds, partsOf, type ChunkParts, type Detail } from './lod'
import { crossoverWires, mast, mastPoints, trackWires, wires } from './ohe'
import { routePath, type Path } from './path'
import { support } from './piers'
import { piecesFor, type ViaductSegmentPlan } from './plan'
import { trackway } from './track'
import { trackPlans, trackwork, type TrackPlans } from './trackwork'
import type { Support } from './types'
import { buildCell, sleepersOf, type Cell, type YardPlan } from './yard-build'

export const GROUPS = ['girder', 'piers', 'track', 'ohe'] as const
export const YARD_GROUPS = ['girder', 'piers', 'track']
const CHUNK_METRES = 120
export const LEVELS: Detail[] = [0, 1, 2]

export const segmentPath = (seg: ViaductSegmentPlan) => routePath(line6, seg.start, undefined, 0, 0)
/** Whether a support is drawn: those of a segment's pieces that are, in order, go with its `plans`. */
export const stands = (sup: Support) => sup.kind !== 'none' && sup.bearings.length > 0
export function drawSupport(ctx: VCtx, path: Path, seg: ViaductSegmentPlan, sup: Support, sections: RoadSections | undefined) {
  const road = sections?.roadSectionAt(seg.start + sup.s) ?? null
  ctx.anchor = sup.s
  support(ctx, path, sup, road, sup.choice)
}

type DeckRun = { pieces: Placed[]; layout: TrackLayout; plans: TrackPlans; outline: Placed[] }

/**
 * Each run of deck bays, by its last piece, with what `trackwork` draws there: the running lines cut to
 * the run, and the segment's two ends so that rails are capped at those only.
 */
function deckRuns(pieces: Placed[]) {
  const out = new Map<Placed, DeckRun>()
  const end = (of: Placed, s: number): Placed => ({ ...of, spec: { type: 'station', kind: 'side', length: 0 }, deck: 'none', s0: s, s1: s })
  let run: Placed[] = []
  for (const [i, p] of pieces.entries()) {
    if (p.spec.type !== 'deck') continue
    run.push(p)
    if (pieces[i + 1]?.spec.type === 'deck') continue
    const whole = p.layout!,
      a = run[0].trackFrom,
      b = p.trackTo
    const within = (s: number) => s > a - 0.01 && s < b + 0.01
    const layout: TrackLayout = {
      ...whole,
      tracks: whole.tracks.flatMap((t) => (typeof t.id === 'number' ? [{ ...t, s0: a, s1: b }] : t.s0 < b && t.s1 > a ? [t] : [])),
      switches: whole.switches.filter((w) => within(w.toe)),
      zones: whole.zones.filter(([z0, z1]) => within((z0 + z1) / 2)),
    }
    const first = pieces[0],
      last = pieces[pieces.length - 1]
    out.set(p, { pieces: run, layout, plans: trackPlans(layout), outline: [...(run[0] === first ? [] : [end(first, first.s0)]), ...run, ...(p === last ? [] : [end(last, last.s1)])] })
    run = []
  }
  return out
}

/** The signals, board and cabinet of a link between the running lines. */
function linkEquipment(ctx: VCtx, path: Path, l: PlanLink, length: number) {
  const L = l.s1 - l.s0
  const ends = (from: 0 | 1, to: 0 | 1) => [
    { track: from, dir: 1 as const, toe: 0 },
    { track: to, dir: -1 as const, toe: L },
  ]
  const from = l.from as 0 | 1,
    to = l.to as 0 | 1
  ctx.group = 'track'
  ctx.anchor = (l.s0 + l.s1) / 2
  equipment(ctx, path, { switches: [...ends(from, to), ...(l.kind === 'scissors' ? ends(to, from) : [])], xa: 0, xb: L, x0: Math.max(-15, -l.s0), x1: Math.min(L + 15, length - l.s0) }, l.s0)
}

/** A segment's geometry at every level, not yet cut into chunks. */
export function* segmentContexts(seg: ViaductSegmentPlan, sections?: RoadSections): Generator<void, { ctxs: VCtx[]; bounds: number[] }> {
  const path = segmentPath(seg)
  const drawnPieces = seg.pieces.filter((p) => p.spec.type !== 'station')
  const bounds = chunkBounds(drawnPieces, CHUNK_METRES)
  const masts = mastPoints(path, seg.pieces)
  const n = seg.pieces.length
  const runs = deckRuns(seg.pieces)
  // tracks that stay on the deck, and links, have wires of their own
  const stopped = new Set<TrackRef>((seg.branches ?? []).filter((b) => b.stop !== undefined).map((b) => b.id))
  const layout = (seg.links || stopped.size) && seg.pieces.find((p) => p.layout)?.layout

  const ctxs: VCtx[] = []
  for (const lod of LEVELS) {
    const ctx = new VCtx(lod, bounds.slice(1, -1))
    for (const p of seg.pieces) {
      if (p.spec.type === 'station') continue
      ctx.anchor = (p.s0 + p.s1) / 2
      girders(ctx, path, p)
      if (p.spec.type === 'crossover') crossover(ctx, path, p, p.i === 0, p.i === n - 1)
      else if (p.spec.type !== 'deck') trackway(ctx, path, p, p.i === 0, p.i === n - 1)
      const run = runs.get(p)
      if (run) {
        ctx.anchor = (run.pieces[0].s0 + p.s1) / 2
        trackwork(ctx, path, run.outline, run.layout, run.plans)
      }
      yield
      for (const m of masts) {
        if (m.piece === p) {
          ctx.anchor = m.s
          mast(ctx, path, m)
        }
      }
      for (const sup of p.supports) if (stands(sup)) drawSupport(ctx, path, seg, sup, sections)
      yield
    }
    for (const l of seg.links ?? []) if (typeof l.from === 'number' && typeof l.to === 'number') linkEquipment(ctx, path, l, seg.end - seg.start)
    if (lod < 2) {
      ctx.shadow = false
      wires(ctx, path, seg.pieces, masts)
      crossoverWires(ctx, path, seg.pieces, masts)
      // the links' own wires; a branch that leaves the deck has none
      if (layout) trackWires(ctx, path, { ...layout, tracks: layout.tracks.filter((t) => t.link || stopped.has(t.id)) }, masts)
      ctx.shadow = true
      yield
    }
    ctxs.push(ctx)
  }
  return { ctxs, bounds }
}

/**
 * Builds a segment elsewhere and keeps it under `slot`; false when it takes no more now. `done` gets null when it
 * could not be built.
 */
export type SegmentSource = (seg: ViaductSegmentPlan, sections: RoadSections | undefined, slot: string, key: string, done: (parts: ChunkParts[] | null) => void) => boolean

/** A segment without what only the planner reads: plain data, from which its pieces are laid again. */
export type SegmentWire = Pick<ViaductSegmentPlan, 'id' | 'label' | 'start' | 'end' | 'specs' | 'branches' | 'links' | 'spreads'>
export const wireOf = ({ id, label, start, end, specs, branches, links, spreads }: ViaductSegmentPlan): SegmentWire => ({ id, label, start, end, specs, ...(branches && { branches }), ...(links && { links }), ...(spreads && { spreads }) })

/** The meshes only stand for their material: what they wear is put on where they are shown. */
const standIns = Object.fromEntries((['surface', 'glass', 'sign', 'glow', 'move'] as const).map((k) => [k, new T.MeshBasicMaterial({ name: k })])) as unknown as Record<MatKey, T.Material>

export function* segmentParts(wire: SegmentWire, sections?: RoadSections): Generator<void, ChunkParts[]> {
  const seg = { ...wire, pieces: piecesFor(wire), plans: [] }
  const { ctxs, bounds } = yield* segmentContexts(seg, sections)
  return partsOf(buildChunks(ctxs, bounds, standIns, GROUPS))
}

export type CellParts = { parts: ChunkParts[]; /** x, y, z and turn of each sleeper, from the cell's origin. */ sleepers: Float32Array }
export function* cellParts(plan: YardPlan, cell: Cell): Generator<void, CellParts> {
  const ctxs: VCtx[] = []
  for (const L of LEVELS) {
    const ctx = new VCtx(L)
    yield* buildCell(ctx, plan, cell)
    ctxs.push(ctx)
    yield
  }
  return { parts: partsOf(buildChunks(ctxs, [0, 1], standIns, YARD_GROUPS)), sleepers: Float32Array.from(sleepersOf(plan, cell)) }
}

/** The buffers of built chunks, to be handed over rather than copied. */
export function buffersOf(parts: readonly ChunkParts[]): ArrayBuffer[] {
  return parts.flatMap((c) => [
    ...c.levels.flat().flatMap(({ packed: p }) => [p.pos, p.nrm, p.uv, p.col, p.part, p.index].map((a) => a.buffer as ArrayBuffer)),
    ...c.boxes.map(([, b]) => b.buffer as ArrayBuffer),
  ])
}
