// The boundary walls of the map data (src/walls.data.ts), merged into grid chunks (src/wallgen/chunks.ts)
// as the train nears them. A chunk is built and merged in a worker (chunk.worker.ts) and arrives as
// typed arrays; without workers it is built here, one wall per update, and merged in one more.
import * as T from 'three'
import { assetUrl } from './assets'
import { GROUND } from './city'
import { registerLiveObject } from './editor/live'
import { LodController } from './lod/index.ts'
import type { LodClass } from './lod/types.ts'
import { KERB } from './roads/mesh'
import type { Ground } from './roads/section'
import { WALLGEN_DEFAULTS, WALL_TYPE_DEFS, buildWallDetailed, type WallgenParams } from './wallgen/index'
import {
  chunkWalls,
  mergeWallChunk,
  unpackGeometry,
  type ChunkJob,
  type ChunkJobWall,
  type ChunkPanels,
  type ChunkPart,
  type ChunkReply,
  type MergedLevel,
  type WallChunk,
} from './wallgen/chunks'
import ChunkWorker from './wallgen/chunk.worker.ts?worker&inline'
import { createWallMaterial } from './wallgen/material'
import { getOverlayAtlas } from './wallgen/overlay-atlas'
import { wallSites, type WallSite } from './walls.data'

/** A chunk is built when its chainage range comes within this many metres, and dropped beyond the second. */
const BUILD = 1500,
  DROP = 2000
/** Without workers: milliseconds of wall building per update (at least one step: a wall, or the merge). */
const BUDGET = 4
/** Chunk workers (each builds one chunk at a time). */
const WORKERS = 2
/** Where the ground under a wall is sampled, metres along its line. */
const SAMPLE = 2

/** A chunk in the worker, being built here (parts gathered wall by wall), or built (meshes registered). */
type ChunkState = {
  chunk: WallChunk<WallSite>
  /** Set while a worker builds it. */
  job?: number
  /** Main-thread path: the next wall and the parts so far. */
  next: number
  parts: ChunkPart[]
  /** Each wall's first aPanel value in the chunk and its panel face count (2 per panel): the decal rows, later. */
  panels: ChunkPanels
  group?: T.Group
  geometries: T.BufferGeometry[]
  unregister: (() => void)[]
}

/** What a chunk's meshes are made from, per LOD class (from the worker or mergeWallChunk). */
type ClassMeshes = { lodClass: LodClass; tris: [number, number, number]; bounds: T.Box3[]; levels: MergedLevel[] }

/** The CPU copy of the merged geometry is dropped once the GPU has it. */
function freeAfterUpload(g: T.BufferGeometry) {
  const free = function (this: T.BufferAttribute) {
    ;(this as { array: unknown }).array = null
  }
  for (const a of Object.values(g.attributes) as T.BufferAttribute[]) a.onUpload(free)
  g.index?.onUpload(free)
  return g
}

/** Metres of chainage between the point and the range (0 inside it). */
const gapTo = (site: { s0: number; s1: number }, at: number) => (at < site.s0 ? site.s0 - at : at > site.s1 ? at - site.s1 : 0)

/** Whether at least half of the wall's line stands on a footpath: then it sits on the kerb. */
function onFootpath(site: WallSite, groundAt: (x: number, z: number) => Ground): boolean {
  let hits = 0,
    total = 0
  const line = site.line
  for (let i = 0; i + 3 < line.length; i += 2) {
    const ax = line[i],
      az = line[i + 1],
      dx = line[i + 2] - ax,
      dz = line[i + 3] - az
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / SAMPLE))
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      total++
      if (groundAt(ax + (dx * k) / n, az + (dz * k) / n) === 'footpath') hits++
    }
  }
  return total > 0 && hits / total >= 0.5
}

/** Job ids, unique across every createWalls (the pool is shared). */
let nextJob = 1
type Slot = { worker: Worker; busy: boolean; done?: (r: ChunkReply) => void }
let pool: { slots: Slot[]; run(slot: Slot, job: ChunkJob, done: (r: ChunkReply) => void): void } | null = null

/**
 * The chunk workers, made once and shared by every createWalls (a Studio World 3D reload makes a new
 * one), so they never leak. Empty when workers cannot be made: then the walls are built on the main thread.
 */
function chunkPool() {
  if (pool) return pool
  const slots: Slot[] = []
  const die = (why: unknown) => {
    console.warn('Walls: the chunk workers failed; building on the main thread', why)
    // Each createWalls notices the empty pool in its next update and builds its chunks itself.
    for (const s of slots.splice(0)) s.worker.terminate()
  }
  try {
    for (let i = 0; i < WORKERS; i++) {
      const slot: Slot = { worker: new ChunkWorker(), busy: false }
      slot.worker.onmessage = ({ data }: MessageEvent<ChunkReply>) => {
        const done = slot.done
        slot.busy = false
        slot.done = undefined
        done?.(data)
      }
      slot.worker.onerror = (e) => {
        e.preventDefault?.()
        die(e.message)
      }
      slots.push(slot)
    }
  } catch (e) {
    for (const s of slots.splice(0)) s.worker.terminate()
    console.warn('Walls: no chunk workers; building on the main thread', e)
  }
  pool = {
    slots,
    run(slot, job, done) {
      slot.busy = true
      slot.done = done
      slot.worker.postMessage(job)
    },
  }
  return pool
}

export function createWalls(scene: T.Object3D, groundAt?: (x: number, z: number) => Ground, sites: WallSite[] = wallSites) {
  const root = new T.Group()
  root.name = 'Walls'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const controller = new LodController(),
    cam = new T.PerspectiveCamera(60, 1, 0.1, 5000),
    made = new Map<string, ChunkState>()
  // Chunks are made from the sites as they are now (the Studio's World 3D refills the array before it builds).
  let chunks: WallChunk<WallSite>[] | null = null,
    chunkedFrom = -1
  let debugOn = false
  let params: WallgenParams = WALLGEN_DEFAULTS
  let material: T.MeshStandardMaterial | null = null
  let loading: Promise<unknown> | null = null
  const stats = { lastMs: 0, maxMs: 0, maxInstallMs: 0, maxWallMs: 0, maxMergeMs: 0, maxJobMs: 0, builtChunks: 0, workers: 0, idle: false }

  const jobs = new Map<number, ChunkState>()
  /** A chunk's reply from the pool; thrown away when the chunk was dropped meanwhile. */
  function receive(data: ChunkReply) {
    const c = jobs.get(data.id)
    jobs.delete(data.id)
    if (!c || made.get(c.chunk.key) !== c || c.job !== data.id) return
    c.job = undefined
    if (data.error) {
      console.warn('Walls: chunk ' + c.chunk.key + ' failed in the worker', data.error)
      install(c, [])
      return
    }
    stats.maxJobMs = Math.max(stats.maxJobMs, data.ms)
    c.panels = data.panels
    install(
      c,
      data.classes.map((k) => {
        const bounds: T.Box3[] = []
        for (let i = 0; i < k.bounds.length; i += 6)
          bounds.push(new T.Box3(new T.Vector3(k.bounds[i], k.bounds[i + 1], k.bounds[i + 2]), new T.Vector3(k.bounds[i + 3], k.bounds[i + 4], k.bounds[i + 5])))
        return {
          lodClass: k.lodClass,
          tris: k.tris,
          bounds,
          levels: k.levels.map((l) => ({
            wall: l.wall ? freeAfterUpload(unpackGeometry(l.wall)) : null,
            cards: new Map(l.cards.map(([style, g]) => [style, freeAfterUpload(unpackGeometry(g))])),
          })),
        }
      }),
    )
  }
  const workers = chunkPool()
  stats.workers = workers.slots.length

  /** The one wall material, made when the first wall is needed (the overlay atlas is painted then). */
  function ready(): boolean {
    if (material) return true
    loading ??= getOverlayAtlas({}).then(({ texture }) => {
      material = createWallMaterial({ baseY: GROUND, url: (f) => assetUrl('./materials/architecture/' + f), atlas: texture })
    })
    return false
  }

  function allChunks(): WallChunk<WallSite>[] {
    if (!chunks || chunkedFrom !== sites.length) {
      chunks = chunkWalls(sites)
      chunkedFrom = sites.length
    }
    return chunks
  }

  /** Where a wall stands: on the kerb when half its line is on a footpath. */
  function jobWall(site: WallSite): ChunkJobWall {
    const p = params.types[site.type] ?? params.types['plastered-concrete']
    const kerb = groundAt ? onFootpath(site, groundAt) : false
    const lodClass = (WALL_TYPE_DEFS[site.type] ?? WALL_TYPE_DEFS['plastered-concrete']).lodClass
    return { site, lodClass, baseY: kerb ? GROUND + KERB : GROUND, bury: kerb ? p.bury + KERB : p.bury }
  }

  /** Main-thread path: builds the chunk's next wall into its parts. */
  function buildWall(c: ChunkState) {
    const w = jobWall(c.chunk.sites[c.next++])
    const panelBase = c.panels.length ? c.panels[c.panels.length - 1].panelBase + c.panels[c.panels.length - 1].faces : 0
    let faces = 0
    try {
      const built = buildWallDetailed(w.site, params, { bury: w.bury })
      for (const piece of built.pieces) c.parts.push({ piece, lodClass: w.lodClass, baseY: w.baseY, panelBase })
      faces = built.plan.panels.length * 2
    } catch (e) {
      console.warn('Could not build wall ' + w.site.id, e)
    }
    c.panels.push({ id: w.site.id, panelBase, faces })
  }

  /** Makes the chunk's meshes and registers each class's levels with the controller. */
  function install(c: ChunkState, classes: Iterable<ClassMeshes>) {
    const t = performance.now()
    const [ox, oz] = c.chunk.origin
    const group = new T.Group()
    group.name = 'Walls_' + c.chunk.key
    group.position.set(ox, 0, oz)
    group.userData.panels = c.panels
    const cards = material!.userData.cardMaterial as ((style: string) => T.Material) | undefined
    for (const merged of classes) {
      const { lodClass } = merged
      const levels = merged.levels.map(({ wall, cards: styles }, l) => {
        const level = new T.Group()
        level.name = `Walls_${c.chunk.key}_${lodClass}_LOD${l}`
        level.visible = false
        const add = (g: T.BufferGeometry, mat: T.Material, name: string) => {
          const mesh = new T.Mesh(g, mat)
          mesh.name = name
          mesh.castShadow = l < 2
          mesh.receiveShadow = true
          const depth = mat.userData.depth as T.Material | undefined
          if (depth) mesh.customDepthMaterial = depth
          level.add(mesh)
          c.geometries.push(g)
        }
        if (wall) add(wall, material!, level.name)
        for (const [style, g] of styles) add(g, (cards && cards(style)) || material!, `${level.name}_${style}`)
        group.add(level)
        return level
      })
      c.unregister.push(
        controller.register({
          id: `${c.chunk.key}:${lodClass}`,
          lodClass,
          levels,
          bounds: merged.bounds,
          manageShadows: true,
          triangles: merged.tris,
        }),
      )
    }
    c.parts = []
    group.updateMatrixWorld(true)
    root.add(group)
    c.group = group
    stats.builtChunks++
    stats.maxInstallMs = Math.max(stats.maxInstallMs, performance.now() - t)
    if (debugOn) controller.setDebug(true)
  }

  function drop(c: ChunkState) {
    for (const u of c.unregister) u()
    if (c.group) root.remove(c.group)
    for (const g of c.geometries) g.dispose()
    c.geometries = []
    c.parts = []
    c.job = undefined
    made.delete(c.chunk.key)
  }

  /** The nearest chunk in range that is not made yet. */
  function nearest(at: number): WallChunk<WallSite> | undefined {
    let best: WallChunk<WallSite> | undefined,
      gap = BUILD
    for (const chunk of allChunks()) {
      const d = gapTo(chunk, at)
      if (made.has(chunk.key) || d >= gap) continue
      best = chunk
      gap = d
    }
    return best
  }

  const fresh = (chunk: WallChunk<WallSite>): ChunkState => ({ chunk, next: 0, parts: [], panels: [], geometries: [], unregister: [] })

  /** Main-thread path, one step: the next wall of the chunk in progress, its merge, or starting the nearest chunk. */
  function step(at: number): boolean {
    let current: ChunkState | undefined
    for (const c of made.values()) if (!c.group && !c.job) current = c
    if (!current) {
      const best = nearest(at)
      if (!best) return false
      current = fresh(best)
      made.set(best.key, current)
    }
    const t = performance.now()
    if (current.next < current.chunk.sites.length) {
      buildWall(current)
      stats.maxWallMs = Math.max(stats.maxWallMs, performance.now() - t)
    } else {
      const merged = mergeWallChunk(current.parts, current.chunk.origin)
      stats.maxMergeMs = Math.max(stats.maxMergeMs, performance.now() - t)
      install(current, merged.values())
    }
    return true
  }

  /** Worker path: hands the nearest chunks to free workers. */
  function dispatch(at: number) {
    for (const slot of workers.slots) {
      if (slot.busy) continue
      const best = nearest(at)
      if (!best) break
      const c = fresh(best)
      made.set(best.key, c)
      const id = nextJob++
      c.job = id
      jobs.set(id, c)
      const job: ChunkJob = { id, origin: best.origin, walls: best.sites.map(jobWall), params }
      workers.run(slot, job, receive)
    }
  }

  if (import.meta.env.DEV) {
    // New numbers: drop every chunk; update builds them again. Held through the root group only, so
    // a World 3D reload lets the old walls go.
    root.userData.onWallParams = (next: WallgenParams) => {
      params = next
      for (const c of [...made.values()]) drop(c)
    }
    registerLiveObject('wallgen', root, (r, next) => r.userData.onWallParams?.(next))
  }
  // Read by the Studio's measurements: build times and counts.
  root.userData.wallStats = stats

  return {
    /** With workers: hands out chunks. Without: builds for up to BUDGET ms, a wall at a time, then the merge. */
    update(at: number, _view: number) {
      for (const c of [...made.values()]) if (gapTo(c.chunk, at) > DROP) drop(c)
      if (!ready()) return
      const t0 = performance.now()
      if (!workers.slots.length && jobs.size) {
        // The pool died: chunks that were in it start again here.
        for (const c of [...made.values()]) if (c.job) drop(c)
        jobs.clear()
      }
      if (workers.slots.length) dispatch(at)
      else while (step(at) && performance.now() - t0 < BUDGET);
      stats.idle = !nearest(at) && [...made.values()].every((c) => c.group)
      stats.lastMs = performance.now() - t0
      stats.maxMs = Math.max(stats.maxMs, stats.lastMs)
    },
    present(eye: T.Vector3, dt = 0): boolean {
      if (!made.size) return false
      cam.position.copy(eye)
      cam.updateMatrixWorld()
      return controller.update(cam, undefined, dt)
    },
    setDebug(on: boolean) {
      debugOn = on
      controller.setDebug(on)
    },
    lodCounts() {
      const [near, mid, far] = controller.stats().byLevel
      return { near, mid, far }
    },
  }
}
