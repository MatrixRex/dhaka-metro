// Game integration for the modular viaduct kit (src/viaductgen/*).
// Streams inter-station segments incrementally with a generator (no main-thread hitches),
// disposes far segments, updates LineLod relative to each segment's local origin, keeps
// world-space weathering locked across floating-origin rebases, and skips station interiors
// so src/stationgen owns them without overlaps or gaps.
import * as T from 'three'
import { assetUrl } from '../assets'
import { keeperNow, signOf } from '../keep.ts'
import { alike, lineStretch, SAME } from '../linefollow.ts'
import { patch } from '../nightlight'
import { lineToWorld, type RoadSections } from '../roads/section'
import { line6 } from '../route'
import { spotless } from '../spotless'
import type { MetroPlanInput } from '../metro/plan-input'
import { metroPlanData } from '../metro/pillars.data'
import { chainageAt } from '../worldmap/viaduct'
import { crossover } from './crossover'
import type { TrackLayout } from '../metro/tracks'
import { girders } from './girder'
import { LineLod, VCtx, buildChunks, chunkBounds, chunksFrom, partsOf, rayDistance, replaceGroup, type ChunkParts, type Detail, type LineChunk } from './lod'
import { createViaductMaterials, type ViaductMaterials } from './materials'
import { crossoverWires, mast, mastPoints, wires } from './ohe'
import { routePath, type Path } from './path'
import { support } from './piers'
import { planLine6, remark as remarkPlan, segmentKey, type Line6ViaductPlan, type ViaductSegmentPlan } from './plan'
import { loadViaductTextures } from './textures'
import { trackway } from './track'
import { trackPlans, trackwork, type TrackPlans } from './trackwork'
import type { Placed } from './layout'
import type { Support } from './types'
import { LOD_CONFIG, getActiveProfile, scaleStreamWindow } from '../lod/index.ts'

export type ViaductMode = 'new' | 'old'

const GROUPS = ['girder', 'piers', 'track', 'ohe'] as const
const CHUNK_METRES = 120
const LEVELS: Detail[] = [0, 1, 2]
/** Not hit by a ray: masts and wires. */
const UNPICKED = new Set(['ohe'])
const streamWin = () => scaleStreamWindow(LOD_CONFIG.overrides.viaduct.stream, getActiveProfile(), 120)

/** Reads `?viaduct=new|old` from the page URL. */
export function getViaductMode(fallback: ViaductMode = 'new'): ViaductMode {
  if (typeof location === 'undefined') return fallback
  const param = new URLSearchParams(location.search).get('viaduct')?.toLowerCase()
  if (param === 'new' || param === 'old') return param
  return fallback
}

type BuiltSegment = {
  plan: ViaductSegmentPlan
  group: T.Group
  origin: T.Vector3
  lod: LineLod
  /** Made when its supports are first changed. */
  path?: Path
  /** Where the line lay under it when it was built. */
  shape: number[]
}

const segmentPath = (seg: ViaductSegmentPlan) => routePath(line6, seg.start, undefined, 0, 0)
/** Whether a support is drawn: those of a segment's pieces that are, in order, go with its `plans`. */
const stands = (sup: Support) => sup.kind !== 'none' && sup.bearings.length > 0
/** What a segment's girder and track are made of, wherever on the line it is. */
const deckShape = (seg: ViaductSegmentPlan) => ({ length: seg.end - seg.start, pieces: seg.pieces.length, specs: JSON.parse(deckOf(seg)) })
/** Whether two plans of a segment can differ in what holds it up only. */
const SUPPORT_KEYS = new Set(['support', 'legsAt', 'column', 'x', 'width', 'endSupport'])
const deckOf = (seg: ViaductSegmentPlan) => JSON.stringify(seg.branches ? [seg.specs, seg.branches] : seg.specs, (key, value) => (SUPPORT_KEYS.has(key) ? undefined : value))
const sameDeck = (a: ViaductSegmentPlan, b: ViaductSegmentPlan) => a.start === b.start && a.end === b.end && a.pieces.length === b.pieces.length && deckOf(a) === deckOf(b)

function drawSupport(ctx: VCtx, path: Path, seg: ViaductSegmentPlan, sup: Support, sections: RoadSections | undefined) {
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

/** A segment's geometry at every level, not yet cut into chunks. */
export function* segmentContexts(seg: ViaductSegmentPlan, sections?: RoadSections): Generator<void, { ctxs: VCtx[]; bounds: number[] }> {
  const path = segmentPath(seg)
  const drawnPieces = seg.pieces.filter((p) => p.spec.type !== 'station')
  const bounds = chunkBounds(drawnPieces, CHUNK_METRES)
  const masts = mastPoints(path, seg.pieces)
  const n = seg.pieces.length
  const runs = deckRuns(seg.pieces)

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
    if (lod < 2) {
      ctx.shadow = false
      wires(ctx, path, seg.pieces, masts)
      crossoverWires(ctx, path, seg.pieces, masts)
      ctx.shadow = true
      yield
    }
    ctxs.push(ctx)
  }
  return { ctxs, bounds }
}

export type GameViaduct = {
  mode: ViaductMode
  plan: Line6ViaductPlan
  root: T.Group
  /** The line's materials, which the drawn tracks wear too (yard.ts). */
  materials: ViaductMaterials
  setOrigin: (origin: { x: number; z: number }) => void
  /** Stream segments around chainage `at` within frame `budgetMs` (0 = build all pending synchronously). */
  update: (at: number, far: number, budgetMs: number) => void
  /** Update chunk LODs for the active camera and floating origin. */
  updateLod: (camera: T.Camera, origin: T.Vector3) => void
  /** Number of segments still needing to be built around `at`. */
  pending: (at: number) => number
  stats: () => { segments: number; chunks: number; warnings: number }
  /** Puts another plan in place of this one: the segments that differ are built again, and shown as before until then. */
  replan: (next: Line6ViaductPlan, sections: RoadSections) => void
  /** The line itself is another now: segments that still lie where they were stay, the rest are built again and shown as before until then. */
  reline: (input: MetroPlanInput) => void
  /** Plans with other pillars: supports that change are put in place at once, and where the girder changes too the segment is built again. */
  remark: (input: MetroPlanInput) => void
  /** Where a ray in render space first meets the girders, supports or track as they are shown; `s` is the surveyed chainage there. */
  pick: (rays: T.Raycaster) => { s: number; point: T.Vector3; distance: number } | null
  setDebug: (on: boolean) => void
  lodCounts: () => { near: number; mid: number; far: number }
  dispose: () => void
}

export async function createGameViaduct(
  parent: T.Object3D,
  sections?: RoadSections,
  preplanned?: Line6ViaductPlan,
  /** Where it is looked at first: what an earlier page load left of the segments there is waited for. */
  start?: number,
): Promise<GameViaduct> {
  let plan = preplanned ?? planLine6(sections, metroPlanData)
  const textures = await loadViaductTextures(
    (layer, map) => assetUrl(`./materials/viaduct/${layer}-${map}.webp`),
    512,
  )
  const materials = createViaductMaterials(textures)
  // Match station/road lighting and disable spot-light loops so WebGL 2 stays under sampler limits.
  patch(materials.surface, { station: true })
  spotless(materials.surface, true)

  const root = new T.Group()
  root.name = 'ViaductNew'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  parent.add(root)

  const built = new Map<number, BuiltSegment>()
  /** Built from a plan that has changed since. */
  const stale = new Set<number>()
  const _offset = new T.Vector3()
  const _root = new T.Vector3()
  const _ray = new T.Ray()
  let job: { seg: ViaductSegmentPlan; work: Generator<void, BuiltSegment> } | undefined

  let debugOn = false
  const near = (seg: ViaductSegmentPlan, at: number, slack = 0) => {
    const [behind, ahead] = streamWin()
    return seg.end >= at - behind - slack && seg.start <= at + ahead + slack
  }

  function disposeSegment(seg: BuiltSegment) {
    root.remove(seg.group)
    seg.lod.dispose()
    built.delete(seg.plan.id)
    stale.delete(seg.plan.id)
    // Looked up again when it comes near again.
    if (left.get(seg.plan.id)) left.delete(seg.plan.id)
  }

  /** Turns a built segment into another plan of the same deck: the supports of the chunks where one changed are drawn again. */
  function refit(b: BuiltSegment, next: ViaductSegmentPlan, tol = 0) {
    const was = b.plan
    if (was === next) return
    b.plan = next
    const { chunks } = b.lod
    const chunkOf = (sup: Support) => chunks.filter((c) => c.s0 <= sup.s).at(-1) ?? chunks[0]
    const supports = next.pieces.flatMap((p) => (p.spec.type === 'station' ? [] : p.supports.filter(stands)))
    const changed = new Set<LineChunk>()
    supports.forEach((sup, i) => {
      // (warnings are not drawn)
      if (!alike({ ...next.plans[i].plan, warnings: 0 }, { ...was.plans[i]?.plan, warnings: 0 }, tol)) changed.add(chunkOf(sup))
    })
    for (const c of changed) {
      const path = (b.path ??= segmentPath(next))
      const ctxs = LEVELS.map((lod) => {
        const ctx = new VCtx(lod)
        for (const sup of supports) if (chunkOf(sup) === c) drawSupport(ctx, path, next, sup, sections)
        return ctx
      })
      replaceGroup(c, ctxs, 'piers')
    }
  }

  /**
   * The segment shown, after another plan of the line: it stays, with the supports that changed drawn again, when
   * its girder lies where it did; else it is built again. What differs by a few centimetres of a line sampled
   * anew, or only in the road under it, is the same.
   */
  function keep(seg: ViaductSegmentPlan) {
    const b = built.get(seg.id)
    if (!b) return
    // Holds places of the line as it was.
    b.path = undefined
    if (alike(b.shape, lineStretch(seg.start, seg.end)) && alike(deckShape(b.plan), deckShape(seg))) {
      refit(b, seg, SAME)
      stale.delete(seg.id)
    } else stale.add(seg.id)
  }

  // --- Segments kept from an earlier page load (the Studio only) ---

  const keeper = keeperNow()
  const slotOf = (seg: ViaductSegmentPlan) => `viaduct ${seg.id}`
  /** What a segment is built from: its plan, and the road under each of its supports. */
  const signFor = (seg: ViaductSegmentPlan) =>
    signOf(segmentKey(seg), seg.pieces.flatMap((p) => (p.spec.type === 'station' ? [] : p.supports.filter(stands).map((sup) => sections?.roadSectionAt(seg.start + sup.s) ?? null))))
  /** Read, or null while that is under way. */
  const left = new Map<number, { sign: string; parts: ChunkParts[] } | null>()
  /** Once for each segment, a little before it is needed. */
  async function lookUp(seg: ViaductSegmentPlan) {
    left.set(seg.id, null)
    const had = await keeper!.get(slotOf(seg))
    if (had) left.set(seg.id, { sign: had.sign, parts: had.data as ChunkParts[] })
    else left.set(seg.id, { sign: '', parts: [] })
  }
  if (keeper && start !== undefined) await Promise.all(plan.segments.filter((seg) => near(seg, start, 0)).map(lookUp))

  function* buildSegment(seg: ViaductSegmentPlan): Generator<void, BuiltSegment> {
    const sign = keeper ? signFor(seg) : ''
    const shape = lineStretch(seg.start, seg.end)
    const had = left.get(seg.id)
    // Used once: its arrays are the segment's now.
    if (had) left.set(seg.id, { sign: '', parts: [] })
    const chunks = had && had.sign === sign && had.parts.length ? yield* chunksFrom(had.parts, materials) : yield* drawSegment(seg)
    if (keeper && !(had && had.sign === sign)) keeper.put(slotOf(seg), sign, partsOf(chunks))
    const startWorld = lineToWorld(seg.start, 0)
    const origin = new T.Vector3(startWorld.x, 0, startWorld.z)
    const group = new T.Group()
    group.name = `viaduct-${seg.id}`
    group.position.copy(origin)
    group.matrixAutoUpdate = false
    group.updateMatrix()
    for (const c of chunks) group.add(c.group)

    const lod = new LineLod(chunks, LEVELS.length)
    if (debugOn) lod.setDebug(true)
    return { plan: seg, group, origin, lod, shape }
  }

  function* drawSegment(seg: ViaductSegmentPlan): Generator<void, LineChunk[]> {
    const { ctxs, bounds } = yield* segmentContexts(seg, sections)
    return buildChunks(ctxs, bounds, materials, GROUPS)
  }

  function nextMissing(at: number, wait = false): ViaductSegmentPlan | undefined {
    let best: ViaductSegmentPlan | undefined
    let bestGap = Infinity
    for (const seg of plan.segments) {
      if ((built.has(seg.id) && !stale.has(seg.id)) || !near(seg, at, 0)) continue
      if (wait && left.get(seg.id) === null) continue
      const gap = Math.max(0, seg.start - at, at - seg.end)
      if (gap < bestGap) {
        bestGap = gap
        best = seg
      }
    }
    return best
  }

  function pending(at: number) {
    let n = 0
    for (const seg of plan.segments) if ((!built.has(seg.id) || stale.has(seg.id)) && near(seg, at, 0)) n++
    return n
  }

  function update(at: number, far: number, budgetMs: number) {
    const keep = streamWin()[2]
    for (const seg of [...built.values()]) {
      if (!near(seg.plan, at, stale.has(seg.plan.id) ? 0 : keep)) disposeSegment(seg)
    }
    if (job && !near(job.seg, at, keep)) job = undefined
    if (keeper) for (const seg of plan.segments) if (!left.has(seg.id) && !built.has(seg.id) && near(seg, at, keep)) void lookUp(seg)

    const started = performance.now()
    do {
      if (!job) {
        const seg = nextMissing(at, budgetMs > 0)
        if (!seg) break
        job = { seg, work: buildSegment(seg) }
      }
      const res = job.work.next()
      if (res.done) {
        const seg = res.value,
          old = built.get(seg.plan.id)
        if (old) disposeSegment(old)
        // The pillars may have changed while it was built.
        const now = plan.segments.find((s) => s.id === seg.plan.id)
        if (now) refit(seg, now)
        root.add(seg.group)
        built.set(seg.plan.id, seg)
        job = undefined
      }
      if (budgetMs <= 0 && !job) break
    } while (budgetMs <= 0 || performance.now() - started < budgetMs)

    for (const seg of built.values()) {
      const gap = Math.max(0, seg.plan.start - at, at - seg.plan.end)
      seg.group.visible = gap < far + 150
    }
  }

  function updateLod(camera: T.Camera, origin: T.Vector3) {
    for (const seg of built.values()) {
      if (!seg.group.visible) continue
      // Convert render-space camera position into segment-local space.
      _offset.copy(origin).sub(seg.origin)
      seg.lod.update(camera, _offset)
    }
  }

  return {
    mode: 'new',
    get plan() {
      return plan
    },
    replan(next, nextSections) {
      const before = new Map(plan.segments.map((seg) => [seg.id, segmentKey(seg)]))
      plan = next
      sections = nextSections
      for (const seg of plan.segments) {
        if (before.get(seg.id) === segmentKey(seg)) continue
        if (job?.seg.id === seg.id) job = undefined
        keep(seg)
      }
    },
    reline(input) {
      plan = planLine6(sections, input)
      job = undefined
      left.clear()
      for (const seg of plan.segments) keep(seg)
    },
    remark(input) {
      plan = remarkPlan(plan, sections, input)
      for (const seg of plan.segments) {
        if (job?.seg.id === seg.id && job.seg !== seg && !sameDeck(job.seg, seg)) job = undefined
        const b = built.get(seg.id)
        if (!b || b.plan === seg) continue
        // Another deck is built again; the one shown stands meanwhile.
        if (!sameDeck(b.plan, seg)) stale.add(seg.id)
        else {
          refit(b, seg)
          stale.delete(seg.id)
        }
      }
    },
    pick(rays) {
      root.updateWorldMatrix(true, false)
      _root.setFromMatrixPosition(root.matrixWorld)
      let best = rays.far
      for (const seg of built.values()) {
        if (!seg.group.visible) continue
        _ray.copy(rays.ray)
        _ray.origin.sub(_root).sub(seg.origin)
        best = rayDistance(seg.lod.chunks, _ray, rays.near, best, UNPICKED)
      }
      if (best === rays.far) return null
      const point = rays.ray.at(best, new T.Vector3())
      return { s: chainageAt(point.x - _root.x, point.z - _root.z), point, distance: best }
    },
    root,
    materials,
    setOrigin(origin) {
      materials.setOrigin(origin)
    },
    update,
    updateLod,
    pending,
    stats() {
      let chunks = 0
      for (const seg of built.values()) chunks += seg.lod.chunks.length
      return { segments: built.size, chunks, warnings: plan.warnings.length }
    },
    setDebug(on: boolean) {
      if (on === debugOn) return
      debugOn = on
      for (const seg of built.values()) seg.lod.setDebug(on)
    },
    lodCounts() {
      let n = 0,
        m = 0,
        f = 0
      for (const seg of built.values()) {
        if (!seg.group.visible) continue
        for (const c of seg.lod.chunks) {
          if (c.level === 0) n++
          else if (c.level === 1) m++
          else if (c.level === 2) f++
        }
      }
      return { near: n, mid: m, far: f }
    },
    dispose() {
      for (const seg of [...built.values()]) disposeSegment(seg)
      job = undefined
      materials.dispose()
      textures.dispose()
      root.removeFromParent()
    },
  }
}
