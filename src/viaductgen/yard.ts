// The drawn tracks in the scene: a group per 64 m cell (yard-build.ts) with the viaduct's levels of
// detail and material. Only the cells whose content changed are built again, within a time budget,
// the old mesh standing until the new one is ready. Sleepers are one instanced mesh a cell.
import * as T from 'three'
import { buildChunks, LineLod, VCtx, type Detail } from './lod'
import { buildCell, planYard, sleepersOf, type Cell, type YardPlan } from './yard-build'
import { V } from './kit'
import { GAUGE_HALF } from './track'
import type { ViaductMaterials } from './materials'
import type { Yard } from '../metro/yard'

export interface YardView {
  root: T.Group
  /** The tracks to show; cells that changed are built by `update`. */
  set(yard: Yard): void
  /** Builds what has changed for up to `budgetMs` (0: all of it). */
  update(budgetMs?: number): void
  updateLod(camera: T.Camera, origin: T.Vector3): void
  /** Cells still to be built. */
  pending(): number
  pick(rays: T.Raycaster): { point: T.Vector3; distance: number } | null
  setDebug(on: boolean): void
  dispose(): void
}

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
  let plan: YardPlan = { cells: new Map(), near: null!, gaps: new Map(), turnouts: [] }
  let shown: Yard | undefined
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

  function build(cell: Cell) {
    const ctxs = ([0, 1, 2] as Detail[]).map((L) => {
      const ctx = new VCtx(L)
      buildCell(ctx, plan, cell)
      return ctx
    })
    const chunks = buildChunks(ctxs, [0, 1], materials, ['track'])
    const origin = new T.Vector3(cell.ox, 0, cell.oz)
    const group = new T.Group()
    group.name = `yard-${cell.key}`
    group.position.copy(origin)
    group.matrixAutoUpdate = false
    group.updateMatrix()
    for (const c of chunks) group.add(c.group)

    const at = sleepersOf(plan, cell)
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
    drop(cell.key)
    root.add(group)
    built.set(cell.key, { group, origin, lod, sleepers, sign: cell.sign })
  }

  return {
    root,
    set(yard) {
      if (yard === shown) return
      shown = yard
      plan = planYard(yard)
      for (const key of [...built.keys()]) if (!plan.cells.has(key)) drop(key)
      dirty.clear()
      for (const cell of plan.cells.values()) if (built.get(cell.key)?.sign !== cell.sign) dirty.add(cell.key)
    },
    update(budgetMs = 0) {
      const began = performance.now()
      for (const key of dirty) {
        build(plan.cells.get(key)!)
        dirty.delete(key)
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
    pending: () => dirty.size,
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
