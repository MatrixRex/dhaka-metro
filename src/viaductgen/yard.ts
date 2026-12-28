// The drawn tracks in the scene: a group per 64 m cell (yard-build.ts) with the viaduct's levels of
// detail and material. Only the cells whose content changed are built again, within a time budget,
// the old mesh standing until the new one is ready. Sleepers are one instanced mesh a cell.
import * as T from 'three'
import { buildChunks, chunksFrom, LineLod, VCtx, type LineChunk } from './lod'
import { planYard, type Cell, type YardPlan } from './yard-build'
import { cellParts, type CellParts } from './build-parts'
import { handovers, type HandoverSegment } from './yard-handover'
import type { MetroLink, MetroPoint, MetroSpan, MetroTrack } from '../worldmap/types'
import type { PortStation } from '../metro/ports'
import { V } from './kit'
import { GAUGE_HALF } from './track'
import type { ViaductMaterials } from './materials'
import type { Yard } from '../metro/yard'

export interface YardView {
  root: T.Group
  /** The tracks to show; cells that changed are built by `update`. `raw`: what they were laid from, for a builder. */
  set(yard: Yard, raw?: YardRaw): void
  /** Cells are built by this from now on, except where `update` has no budget. */
  useBuilder(source: YardSource): void
  /** The viaduct's segments as planned: what of the tracks off the line it draws itself. */
  setPlan(segments: readonly HandoverSegment[]): void
  /** Builds what has changed for up to `budgetMs` (0: all of it). */
  update(budgetMs?: number): void
  updateLod(camera: T.Camera, origin: T.Vector3): void
  /** Cells still to be built. */
  pending(): number
  pick(rays: T.Raycaster): { point: T.Vector3; distance: number } | null
  setDebug(on: boolean): void
  dispose(): void
}

export type YardRaw = { features: readonly MetroTrack[]; points: readonly MetroPoint[]; spans: readonly MetroSpan[]; links?: readonly MetroLink[]; stations?: readonly PortStation[] }
export type YardRequest = YardRaw & { segments: HandoverSegment[]; /** The cells that stand, with their signs. */ have: [string, number][] }
export type YardCellMade = CellParts & { key: string; sign: number; ox: number; oz: number }
/** What a builder answers: the cells there are now, then those that differ from `have` one at a time, then done. */
export type YardAnswer = { keys: [string, number][] } | { cell: YardCellMade } | { done: true } | { failed: true }
/** Builds cells elsewhere; a later request takes the place of an earlier one. */
export type YardSource = (request: YardRequest, answer: (a: YardAnswer) => void) => void

type Built = { group: T.Group; origin: T.Vector3; lod: LineLod; sleepers: T.InstancedMesh | null; sign: number }

/** A sleeper about its own centre, its top at y = 0: 2.5 across, 0.25 along; near: with the rail clips. */
function sleeperGeometry(near: boolean, materials: ViaductMaterials) {
  const ctx = new VCtx(near ? 0 : 1)
  ctx.group = 'track'
  ctx.box(-1.25, 1.25, -0.2, 0, -0.125, 0.125, V.sleeper, 'ny')
  if (near)
    for (const r of [-GAUGE_HALF, GAUGE_HALF])
      for (const side of [-1, 1]) ctx.boxC(r + side * 0.11, 0.004, 0, 0.09, 0.008, 0.16, V.clip, 'ny px nx pz nz')
  const [chunk] = buildChunks([ctx], [0, 1], materials, ['track'])
  return (chunk.levels[0].children[0] as T.Mesh).geometry
}

export function createYard(parent: T.Object3D, materials: ViaductMaterials): YardView {
  const root = new T.Group()
  root.name = 'Yard'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  parent.add(root)

  const sleeper = [sleeperGeometry(true, materials), sleeperGeometry(false, materials)]
  const built = new Map<string, Built>()
  const dirty = new Set<string>()
  let plan: YardPlan = { cells: new Map(), near: null!, gaps: new Map(), turnouts: [], structures: null!, seams: new Map() }
  let shown: Yard | undefined
  let segments: readonly HandoverSegment[] = []
  /** What the viaduct draws, as last planned by. */
  let without = ''
  let debug = false
  const _offset = new T.Vector3()
  const _m = new T.Matrix4(),
    _q = new T.Quaternion(),
    _up = new T.Vector3(0, 1, 0),
    _one = new T.Vector3(1, 1, 1),
    _p = new T.Vector3()

  function drop(key: string) {
    const b = built.get(key)
    if (!b) return
    root.remove(b.group)
    b.lod.dispose()
    b.sleepers?.dispose()
    built.delete(key)
  }

  /** The cell being built, a part at a time; the plan may change under it. */
  let job: { key: string; work: Generator<void, void> } | undefined

  /** Puts a cell's built chunks in place of what stood there. */
  function place({ key, sign, ox, oz }: Pick<Cell, 'key' | 'sign' | 'ox' | 'oz'>, chunks: LineChunk[], at: ArrayLike<number>) {
    const origin = new T.Vector3(ox, 0, oz)
    const group = new T.Group()
    group.name = `yard-${key}`
    group.position.copy(origin)
    group.matrixAutoUpdate = false
    group.updateMatrix()
    for (const c of chunks) group.add(c.group)

    let sleepers: T.InstancedMesh | null = null
    if (at.length) {
      sleepers = new T.InstancedMesh(sleeper[0], materials.surface, at.length / 4)
      for (let i = 0; i < at.length / 4; i++)
        sleepers.setMatrixAt(i, _m.compose(_p.set(at[4 * i], at[4 * i + 1], at[4 * i + 2]), _q.setFromAxisAngle(_up, at[4 * i + 3]), _one))
      sleepers.receiveShadow = true
      sleepers.computeBoundingSphere()
      sleepers.computeBoundingBox()
      group.add(sleepers)
    }
    const lod = new LineLod(chunks, 3)
    if (debug) lod.setDebug(true)
    drop(key)
    root.add(group)
    built.set(key, { group, origin, lod, sleepers, sign })
  }

  function* build(cell: Cell): Generator<void, void> {
    const made = yield* cellParts(plan, cell)
    place(cell, yield* chunksFrom(made.parts, materials), made.sleepers)
  }

  function* take(made: YardCellMade): Generator<void, void> {
    place(made, yield* chunksFrom(made.parts, materials), made.sleepers)
  }

  // --- Cells built elsewhere (the Studio's worker) ---
  let source: YardSource | undefined
  let raw: YardRaw | undefined
  /** To be asked for; asked and not all answered; what came and is not put up yet. */
  let due = false,
    waiting = false
  const arrived: YardCellMade[] = []
  let version = 0

  function request() {
    due = false
    waiting = true
    arrived.length = 0
    job = undefined
    const mine = ++version
    source!({ ...raw!, segments: segments.map(({ start, branches }) => ({ start, ...(branches && { branches }) })), have: [...built].map(([key, b]) => [key, b.sign]) }, (a) => {
      if (mine !== version) return
      if ('cell' in a) arrived.push(a.cell)
      else if ('keys' in a) {
        const now = new Set(a.keys.map(([key]) => key))
        for (const key of [...built.keys()]) if (!now.has(key)) drop(key)
      } else {
        waiting = false
        // It could not: built here instead, once.
        if ('failed' in a) replan(true)
      }
    })
  }

  function replan(changed: boolean) {
    if (!shown) return
    const gone = handovers(segments, shown)
    const key = JSON.stringify([...gone.gone, ...gone.seams])
    if (!changed && key === without) return
    without = key
    plan = planYard(shown, gone)
    for (const key of [...built.keys()]) if (!plan.cells.has(key)) drop(key)
    dirty.clear()
    job = undefined
    for (const cell of plan.cells.values()) if (built.get(cell.key)?.sign !== cell.sign) dirty.add(cell.key)
  }

  /** Something to plan by has changed: asked of the builder, or planned here. */
  function changed(yard: boolean) {
    if (!shown) return
    if (!source || !raw) return replan(yard)
    const gone = handovers(segments, shown)
    const key = JSON.stringify([...gone.gone, ...gone.seams])
    if (!yard && key === without) return
    without = key
    due = true
  }

  return {
    root,
    set(yard, from) {
      if (yard === shown) return
      shown = yard
      raw = from
      changed(true)
    },
    setPlan(next) {
      segments = next
      changed(false)
    },
    useBuilder(next) {
      source = next
    },
    update(budgetMs = 0) {
      const began = performance.now()
      const here = !source || budgetMs <= 0
      if (due) {
        if (here) {
          due = false
          without = ''
          replan(true)
        } else request()
      }
      while (job || dirty.size || arrived.length) {
        if (!job) {
          if (arrived.length) {
            const made = arrived.shift()!
            job = { key: made.key, work: take(made) }
          } else {
            const cell = plan.cells.get(dirty.values().next().value!)!
            job = { key: cell.key, work: build(cell) }
          }
        }
        if (job.work.next().done) {
          dirty.delete(job.key)
          job = undefined
        }
        if (budgetMs > 0 && performance.now() - began >= budgetMs) return
      }
    },
    updateLod(camera, origin) {
      for (const b of built.values()) {
        b.lod.update(camera, _offset.copy(origin).sub(b.origin))
        if (!b.sleepers) continue
        const level = b.lod.chunks[0]?.level ?? 0
        b.sleepers.visible = level < 2
        if (level < 2) b.sleepers.geometry = sleeper[level]
      }
    },
    pending: () => dirty.size + arrived.length + +due + +waiting + +(!!job && !dirty.has(job.key)),
    pick(rays) {
      root.updateWorldMatrix(true, true)
      const shownMeshes: T.Object3D[] = []
      for (const b of built.values())
        for (const c of b.lod.chunks) shownMeshes.push(...c.levels[Math.max(0, c.level)].children)
      const [hit] = rays.intersectObjects(shownMeshes, false)
      return hit ? { point: hit.point, distance: hit.distance } : null
    },
    setDebug(on) {
      debug = on
      for (const b of built.values()) b.lod.setDebug(on)
    },
    dispose() {
      for (const key of [...built.keys()]) drop(key)
      for (const g of sleeper) g.dispose()
      parent.remove(root)
    },
  }
}
