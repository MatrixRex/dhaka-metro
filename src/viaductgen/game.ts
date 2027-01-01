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
import { LineLod, VCtx, buildChunks, chunksFrom, partsOf, rayDistance, replaceGroup, type ChunkParts, type LineChunk } from './lod'
import { createViaductMaterials, type ViaductMaterials } from './materials'
import { planLine6, planSteps, remark as remarkPlan, segmentKey, type Line6ViaductPlan, type ViaductSegmentPlan } from './plan'
import type { Path } from './path'
import { GROUPS, LEVELS, drawSupport, segmentContexts, segmentPath, stands, type SegmentSource } from './build-parts'
import { loadViaductTextures } from './textures'
import type { Support } from './types'
import { LOD_CONFIG, getActiveProfile, scaleStreamWindow } from '../lod/index.ts'

export type ViaductMode = 'new' | 'old'
export { segmentContexts }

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

/** What a segment's girder and track are made of, wherever on the line it is. */
const deckShape = (seg: ViaductSegmentPlan) => ({ length: seg.end - seg.start, pieces: seg.pieces.length, specs: JSON.parse(deckOf(seg)) })
/** Whether two plans of a segment can differ in what holds it up only. */
const SUPPORT_KEYS = new Set(['support', 'legsAt', 'column', 'x', 'width', 'endSupport'])
const deckOf = (seg: ViaductSegmentPlan) => JSON.stringify(seg.branches || seg.links || seg.spreads ? [seg.specs, seg.branches ?? null, seg.links ?? null, ...(seg.spreads ? [seg.spreads] : [])] : seg.specs, (key, value) => (SUPPORT_KEYS.has(key) ? undefined : value))
const sameDeck = (a: ViaductSegmentPlan, b: ViaductSegmentPlan) => a.start === b.start && a.end === b.end && a.pieces.length === b.pieces.length && deckOf(a) === deckOf(b)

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
  /**
   * Plans over other roads, a part at a time in `update`: the segments that differ are then built again, and shown
   * as before until then. `made` is that plan when it is at hand.
   */
  replan: (input: MetroPlanInput, sections: RoadSections, made?: Line6ViaductPlan) => void
  /** The line itself is another now, planned a part at a time: segments that still lie where they were stay, the rest are built again and shown as before until then. */
  reline: (input: MetroPlanInput) => void
  /** A plan is being worked out: `plan` is still the one before. */
  planning: boolean
  /** Told when another plan is in place. */
  onPlanned: (fn: () => void) => void
  /** Segments are built by this from now on, except where `update` has no budget. */
  useBuilder: (source: SegmentSource) => void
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
  /** A plan under way; `line`: for another line, not only other roads. */
  let planning: { work: Generator<void, Line6ViaductPlan>; input: MetroPlanInput; sections: RoadSections | undefined; line: boolean } | undefined
  /** Segments of a new plan still to be set against what is shown, one a step. */
  let toKeep: { seg: ViaductSegmentPlan; was?: ViaductSegmentPlan }[] = []
  let planned: () => void = () => {}

  // --- Segments built elsewhere (the Studio's worker) ---
  let source: SegmentSource | undefined
  /** By segment: what was asked for and not answered, and what came back. */
  const asked = new Map<number, string>()
  const ready = new Map<number, { token: string; line: string; seg: ViaductSegmentPlan; parts: ChunkParts[] | null }>()
  const tokenOf = (seg: ViaductSegmentPlan) => `${line6.sign()} ${segmentKey(seg)}`
  function forget(id: number) {
    asked.delete(id)
    ready.delete(id)
  }
  /** Asks for one segment; false when the builder takes no more now. */
  function ask(seg: ViaductSegmentPlan) {
    const token = tokenOf(seg),
      line = line6.sign()
    const taken = source!(seg, sections, `viaduct ${seg.id}`, segmentKey(seg), (parts) => {
      if (asked.get(seg.id) !== token) return
      asked.delete(seg.id)
      const now = plan.segments.find((v) => v.id === seg.id)
      // (null: the builder could not; it is then built here, once)
      if (now && (tokenOf(now) === token || (line === line6.sign() && sameDeck(seg, now)))) ready.set(seg.id, { token, line, seg, parts })
    })
    if (taken) asked.set(seg.id, token)
    return taken
  }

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
    } else {
      stale.add(seg.id)
      left.delete(seg.id)
    }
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

  /** `built`: what the builder sent for it; the builder keeps that itself. */
  function* buildSegment(seg: ViaductSegmentPlan, built?: ChunkParts[] | null): Generator<void, BuiltSegment> {
    const shape = lineStretch(seg.start, seg.end)
    let chunks: LineChunk[]
    if (built) chunks = yield* chunksFrom(built, materials)
    else {
      const sign = keeper ? signFor(seg) : ''
      const had = left.get(seg.id)
      // Used once: its arrays are the segment's now.
      if (had) left.set(seg.id, { sign: '', parts: [] })
      chunks = had && had.sign === sign && had.parts.length ? yield* chunksFrom(had.parts, materials) : yield* drawSegment(seg)
      if (keeper && !(had && had.sign === sign)) keeper.put(slotOf(seg), sign, partsOf(chunks))
    }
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

  function nextMissing(at: number, wait: (seg: ViaductSegmentPlan) => boolean): ViaductSegmentPlan | undefined {
    let best: ViaductSegmentPlan | undefined
    let bestGap = Infinity
    for (const seg of plan.segments) {
      if ((built.has(seg.id) && !stale.has(seg.id)) || !near(seg, at, 0) || wait(seg)) continue
      const gap = Math.max(0, seg.start - at, at - seg.end)
      if (gap < bestGap) {
        bestGap = gap
        best = seg
      }
    }
    return best
  }

  /** The next segment to be put together here, from what there is for it. */
  function nextJob(at: number, budgetMs: number) {
    if (!source || budgetMs <= 0) {
      const seg = nextMissing(at, (seg) => budgetMs > 0 && left.get(seg.id) === null)
      return seg && { seg, work: buildSegment(seg) }
    }
    // The nearest that is neither here nor on its way is asked for.
    const wanted = nextMissing(at, (seg) => ready.has(seg.id) || asked.has(seg.id))
    if (wanted) ask(wanted)
    for (;;) {
      const seg = nextMissing(at, (seg) => !ready.has(seg.id))
      if (!seg) return undefined
      const had = ready.get(seg.id)!
      ready.delete(seg.id)
      if (had.token === tokenOf(seg)) return { seg, work: buildSegment(seg, had.parts) }
      // The same deck with other supports: put together as it was asked for, and `refit` turns it into this one.
      if (had.parts && had.line === line6.sign() && sameDeck(had.seg, seg)) return { seg: had.seg, work: buildSegment(had.seg, had.parts) }
    }
  }

  function pending(at: number) {
    let n = planning || toKeep.length ? 1 : 0
    for (const seg of plan.segments) if ((!built.has(seg.id) || stale.has(seg.id)) && near(seg, at, 0)) n++
    return n
  }

  /** One step of a new plan: of the planning, or of setting it against what is shown. False when there is none. */
  function planStep() {
    if (planning) {
      const res = planning.work.next()
      if (!res.done) return true
      const { line, sections: next } = planning
      planning = undefined
      swap(res.value, next, line)
      return true
    }
    const next = toKeep.shift()
    const one = next && { was: next.was, seg: plan.segments.find((v) => v.id === next.seg.id) ?? next.seg }
    if (!one) return false
    if (one.was && segmentKey(one.was) === segmentKey(one.seg)) return true
    if (job?.seg.id === one.seg.id) job = undefined
    keep(one.seg)
    return true
  }

  function swap(next: Line6ViaductPlan, nextSections: RoadSections | undefined, line: boolean) {
    const before = plan.segments
    plan = next
    sections = nextSections
    if (line) {
      job = undefined
      left.clear()
      asked.clear()
      ready.clear()
    }
    toKeep = plan.segments.map((seg) => ({ seg, ...(!line && { was: before.find((v) => v.id === seg.id) }) }))
    planned()
  }

  function begin(input: MetroPlanInput, next: RoadSections | undefined, line: boolean) {
    // (what was still to be set against what is shown is left to the plan that comes: all of it)
    const whole = line || !!planning?.line || toKeep.length > 0
    planning = { work: planSteps(next, input), input, sections: next, line: whole }
  }

  function update(at: number, far: number, budgetMs: number) {
    const keep = streamWin()[2]
    for (const seg of [...built.values()]) {
      if (!near(seg.plan, at, stale.has(seg.plan.id) ? 0 : keep)) disposeSegment(seg)
    }
    if (job && !near(job.seg, at, keep)) job = undefined
    for (const [id, had] of ready) if (!near(had.seg, at, keep)) ready.delete(id)
    if (keeper && !(source && budgetMs > 0)) for (const seg of plan.segments) if (!left.has(seg.id) && !built.has(seg.id) && near(seg, at, keep)) void lookUp(seg)

    const started = performance.now()
    if (budgetMs >= 0) {
      do {
        if (planStep()) continue
        if (!job) {
          job = nextJob(at, budgetMs)
          if (!job) break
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
          stale.delete(seg.plan.id)
          job = undefined
        }
        if (budgetMs <= 0 && !job && !planning && !toKeep.length) break
      } while (budgetMs <= 0 || performance.now() - started < budgetMs)
    }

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
    replan(input, nextSections, made) {
      if (made) {
        planning = undefined
        swap(made, nextSections, toKeep.length > 0)
      } else begin(input, nextSections, false)
    },
    reline(input) {
      job = undefined
      begin(input, planning?.sections ?? sections, true)
    },
    get planning() {
      return !!planning
    },
    onPlanned(fn) {
      planned = fn
    },
    useBuilder(next) {
      source = next
    },
    remark(input) {
      // The plan under way is begun again with these pillars.
      if (planning) return begin(input, planning.sections, planning.line)
      plan = remarkPlan(plan, sections, input)
      for (const seg of plan.segments) {
        if (job?.seg.id === seg.id && job.seg !== seg && !sameDeck(job.seg, seg)) job = undefined
        const b = built.get(seg.id)
        if (!b || b.plan === seg) continue
        // Another deck is built again; the one shown stands meanwhile.
        if (!sameDeck(b.plan, seg)) {
          stale.add(seg.id)
          forget(seg.id)
          left.delete(seg.id)
        } else {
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
