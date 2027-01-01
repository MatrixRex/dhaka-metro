// The boundary walls of the map data (src/walls.data.ts), merged into grid chunks (src/wallgen/chunks.ts)
// as the train nears them. A chunk is built and merged in a worker (chunk.worker.ts) and arrives as
// typed arrays; without workers it is built here, one wall per update, and merged in one more.
//
// The Studio changes the walls while they are shown: refresh() takes the new list and builds the chunks that
// differ again, and hold() draws the walls that are being dragged as a group of their own meanwhile. Whatever
// is built again stays as it was until the new meshes are there.
import * as T from 'three'
import { assetUrl } from './assets'
import { GROUND } from './city'
import { registerLiveObject } from './editor/live'
import { keeperNow, signOf } from './keep.ts'
import { getActiveProfile, LodController } from './lod/index.ts'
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
  siteCentre,
  type WallChunk,
} from './wallgen/chunks'
import ChunkWorker from './wallgen/chunk.worker.ts?worker&inline'
import { createWallMaterial } from './wallgen/material'
import { getOverlayAtlas } from './wallgen/overlay-atlas'
import { rayWall, wallShape, wallTop, type WallShape } from './wallgen/pick'
import { wallSites, type WallSite } from './walls.data'

/** Base wall streaming distances (metres), scaled by active quality profile distanceScale. */
const BUILD_BASE = 450,
  DROP_BASE = 620
function buildRange() {
  return Math.max(240, Math.round(BUILD_BASE * getActiveProfile().distanceScale))
}
function dropRange() {
  return Math.max(360, Math.round(DROP_BASE * getActiveProfile().distanceScale))
}
/** Without workers: milliseconds of wall building per update (at least one step: a wall, or the merge). */
const BUDGET = 4
/** Chunk workers (each builds one chunk at a time). */
const WORKERS = 2
/** Where the ground under a wall is sampled, metres along its line. */
const SAMPLE = 2

/** Meshes that are shown: of these walls, each on the kerb or not. */
type Built = {
  sites: readonly WallSite[]
  kerbs: boolean[]
  group: T.Group
  geometries: T.BufferGeometry[]
  unregister: (() => void)[]
}

/** Meshes being made: in a worker, or here (parts gathered wall by wall). */
type Work = {
  target: ChunkState | Hold
  sites: readonly WallSite[]
  kerbs: boolean[]
  origin: [number, number]
  /** The state of the list of walls it is made from (`turn`). */
  turn: number
  /** Set while a worker builds it. */
  job?: number
  /** Main-thread path: the next wall and the parts so far. */
  next: number
  parts: ChunkPart[]
  /** Each wall's first aPanel value in the chunk and its panel face count (2 per panel): the decal rows, later. */
  panels: ChunkPanels
}

type ChunkState = {
  name: string
  /** The chunk as it is to be; undefined when no wall is left in it. */
  chunk?: WallChunk<WallSite>
  /** What is shown, if anything, is not of `chunk` as it is now. */
  stale: boolean
  built?: Built
  /** The turn of what is shown. */
  turn: number
  work?: Work
}

/** Walls being dragged; after that, for as long as their chunks still have to be built with them. */
type Hold = {
  name: string
  sites: readonly WallSite[]
  /** `sites` is newer than what is shown or being made. */
  due: boolean
  built?: Built
  work?: Work
  /** Put down: it goes once the chunks in `until` are built from the walls of that turn or later. */
  down: boolean
  until?: Map<string, number>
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
/** `chunk`: busy with a chunk, not with walls that are held. */
type Slot = { worker: Worker; busy: boolean; chunk: boolean; done?: (r: ChunkReply) => void }
let pool: { slots: Slot[]; run(slot: Slot, job: ChunkJob, name: string | undefined, done: (r: ChunkReply) => void): void } | null = null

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
      const slot: Slot = { worker: new ChunkWorker(), busy: false, chunk: false }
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
    run(slot, job, name, done) {
      slot.busy = true
      slot.chunk = name !== undefined
      slot.done = done
      const keeper = name === undefined ? undefined : keeperNow()
      if (!keeper) return slot.worker.postMessage(job)
      // The Studio may have the chunk from an earlier page load.
      const place = 'walls ' + name,
        sign = signOf(job.origin, job.walls, job.params)
      void keeper.get(place).then((had) => {
        if (had?.sign === sign) {
          slot.busy = false
          slot.done = undefined
          return done({ ...(had.data as ChunkReply), id: job.id })
        }
        slot.done = (reply) => {
          if (!reply.error) keeper.put(place, sign, reply)
          done(reply)
        }
        slot.worker.postMessage(job)
      })
    },
  }
  return pool
}

const sameList = (a: readonly WallSite[], b: readonly WallSite[]) => a.length === b.length && a.every((s, i) => s === b[i])

export function createWalls(scene: T.Object3D, groundAt?: (x: number, z: number) => Ground, sites: readonly WallSite[] = wallSites) {
  const root = new T.Group()
  root.name = 'Walls'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const controller = new LodController(),
    cam = new T.PerspectiveCamera(60, 1, 0.1, 5000),
    made = new Map<string, ChunkState>()
  /** The walls being dragged, and those put down whose chunks are not there yet. */
  const holds: Hold[] = []
  // Chunks are made from the sites as they are now (the Studio's World 3D refills the array before it builds).
  let chunks: WallChunk<WallSite>[] = [],
    chunkedFrom = -1,
    byId: Map<string, WallSite> | null = null
  /** Goes up with every other list of walls. */
  let turn = 0
  let version = 0,
    holdCount = 0
  let debugOn = false
  let params: WallgenParams = WALLGEN_DEFAULTS
  let material: T.MeshStandardMaterial | null = null
  let loading: Promise<unknown> | null = null
  const stats = { lastMs: 0, maxMs: 0, maxInstallMs: 0, maxWallMs: 0, maxMergeMs: 0, maxJobMs: 0, builtChunks: 0, workers: 0, idle: false }

  // --- Where walls stand ---

  /** Whether a wall is on the kerb, as far as it was asked; and those to be asked again since the ground changed, with their chunks. */
  let kerbs = new WeakMap<WallSite, boolean>()
  const recheck = new Map<WallSite, ChunkState>()

  /** Whether a wall is on the kerb: when half its line is on a footpath. */
  function onKerb(site: WallSite): boolean {
    const was = kerbs.get(site),
      again = recheck.get(site)
    if (was !== undefined && !again) return was
    const kerb = groundAt ? onFootpath(site, groundAt) : false
    kerbs.set(site, kerb)
    if (again) {
      recheck.delete(site)
      if (kerb !== was) again.stale = !upToDate(again)
    }
    return kerb
  }
  const baseY = (kerb: boolean) => (kerb ? GROUND + KERB : GROUND)

  /** Whether a chunk shows its walls as they are, by what is known of the ground. */
  function upToDate({ chunk, built }: ChunkState): boolean {
    return !!chunk && !!built && sameList(built.sites, chunk.sites) && built.sites.every((s, i) => (kerbs.get(s) ?? built.kerbs[i]) === built.kerbs[i])
  }

  // --- The chunks there are ---

  function allChunks(): WallChunk<WallSite>[] {
    if (chunkedFrom === sites.length) return chunks
    const before = new Map(chunks.map((c) => [c.key, c]))
    const now = new Map(
      chunkWalls(sites).map((c) => {
        const was = before.get(c.key)
        return [c.key, was && sameList(was.sites, c.sites) ? was : c]
      }),
    )
    chunks = [...now.values()]
    chunkedFrom = sites.length
    byId = null
    turn++
    for (const [key, c] of made) {
      c.chunk = now.get(key)
      c.stale = !upToDate(c)
      // What another chunk is being made from may be outdated too, but is still newer than what it shows.
      if (!c.chunk) c.work = undefined
    }
    return chunks
  }

  function siteOf(id: string): WallSite | undefined {
    allChunks()
    byId ??= new Map(sites.map((s) => [s.id, s]))
    const held = holds.find((h) => !h.down)?.sites.find((s) => s.id === id)
    return held ?? byId.get(id) ?? holds.flatMap((h) => h.sites).find((s) => s.id === id)
  }

  // --- Making meshes ---

  const jobs = new Map<number, Work>()
  /** A reply from the pool; thrown away when its chunk was dropped or its walls were let go meanwhile. */
  function receive(data: ChunkReply) {
    const work = jobs.get(data.id)
    jobs.delete(data.id)
    if (work && work.target.work === work) {
      if (data.error) {
        console.warn('Walls: ' + work.target.name + ' failed in the worker', data.error)
        install(work, [])
      } else {
        stats.maxJobMs = Math.max(stats.maxJobMs, data.ms)
        work.panels = data.panels
        install(
          work,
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
    }
    // Walls under the hand do not wait for the next frame.
    dispatchHolds()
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

  /** Where a wall stands, for its builder. */
  function jobWall(site: WallSite, kerb: boolean): ChunkJobWall {
    const p = params.types[site.type] ?? params.types['plastered-concrete']
    const lodClass = (WALL_TYPE_DEFS[site.type] ?? WALL_TYPE_DEFS['plastered-concrete']).lodClass
    return { site, lodClass, baseY: baseY(kerb), bury: kerb ? p.bury + KERB : p.bury }
  }

  /** Main-thread path: builds the next wall into the parts. */
  function buildWall(c: Work) {
    const i = c.next++
    const w = jobWall(c.sites[i], c.kerbs[i])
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

  /** Makes the meshes and registers each class's levels with the controller. */
  function show({ target: { name }, sites, kerbs, origin, panels }: Work, classes: Iterable<ClassMeshes>): Built {
    const group = new T.Group()
    group.name = 'Walls_' + name
    group.position.set(origin[0], 0, origin[1])
    group.userData.panels = panels
    const built: Built = { sites, kerbs, group, geometries: [], unregister: [] }
    const cards = material!.userData.cardMaterial as ((style: string) => T.Material) | undefined
    for (const merged of classes) {
      const { lodClass } = merged
      const levels = merged.levels.map(({ wall, cards: styles }, l) => {
        const level = new T.Group()
        level.name = `Walls_${name}_${lodClass}_LOD${l}`
        level.visible = false
        const add = (g: T.BufferGeometry, mat: T.Material, name: string) => {
          const mesh = new T.Mesh(g, mat)
          mesh.name = name
          mesh.castShadow = l === 0
          mesh.receiveShadow = true
          const depth = mat.userData.depth as T.Material | undefined
          if (depth) mesh.customDepthMaterial = depth
          level.add(mesh)
          built.geometries.push(g)
        }
        if (wall) add(wall, material!, level.name)
        for (const [style, g] of styles) add(g, (cards && cards(style)) || material!, `${level.name}_${style}`)
        group.add(level)
        return level
      })
      built.unregister.push(
        controller.register({
          id: `${name}:${lodClass}`,
          lodClass,
          levels,
          bounds: merged.bounds,
          manageShadows: true,
          // Low/iGPU uses clean LOD1 walls/railings (skips high-poly round bent railing bars).
          minLod: () => (getActiveProfile().distanceScale < 0.65 ? 1 : 0),
          triangles: merged.tris,
        }),
      )
    }
    group.updateMatrixWorld(true)
    root.add(group)
    version++
    if (debugOn) controller.setDebug(true)
    return built
  }

  function takeDown(of: ChunkState | Hold) {
    const { built } = of
    if (!built) return
    of.built = undefined
    for (const u of built.unregister) u()
    root.remove(built.group)
    for (const g of built.geometries) g.dispose()
    version++
  }

  /** Puts what was made in the place of what was shown. */
  function install(work: Work, classes: Iterable<ClassMeshes>) {
    const t = performance.now()
    const { target } = work
    target.work = undefined
    // First, as both are registered under the same names.
    takeDown(target)
    target.built = show(work, classes)
    if ('chunk' in target) {
      target.turn = work.turn
      target.stale = !upToDate(target)
      stats.builtChunks++
    }
    stats.maxInstallMs = Math.max(stats.maxInstallMs, performance.now() - t)
  }

  function drop(key: string, c: ChunkState) {
    takeDown(c)
    c.work = undefined
    made.delete(key)
  }
  function letGo(h: Hold) {
    takeDown(h)
    h.work = undefined
    holds.splice(holds.indexOf(h), 1)
  }

  function begin(target: ChunkState | Hold, sites: readonly WallSite[], origin: [number, number]): Work {
    const work: Work = { target, sites, kerbs: sites.map(onKerb), origin, turn, next: 0, parts: [], panels: [] }
    target.work = work
    if ('due' in target) target.due = false
    return work
  }
  /** Starts on the newest walls of a hold. */
  const beginHold = (h: Hold) => begin(h, h.sites, siteCentre(h.sites.flatMap((s) => s.line)))
  function beginChunk(chunk: WallChunk<WallSite>): Work {
    let c = made.get(chunk.key)
    if (!c) made.set(chunk.key, (c = { name: chunk.key, chunk, stale: true, turn: 0 }))
    return begin(c, chunk.sites, chunk.origin)
  }

  /** The nearest chunk in range to be built; first those that are shown, but not as they are now. */
  function nearest(at: number): WallChunk<WallSite> | undefined {
    const build = buildRange(),
      drop = dropRange()
    let best: WallChunk<WallSite> | undefined,
      gap = build
    for (const chunk of allChunks()) {
      const c = made.get(chunk.key)
      if (c && (c.work || !c.stale)) continue
      const d = gapTo(chunk, at) - (c?.built ? drop + 1 : 0)
      if (d >= gap) continue
      best = chunk
      gap = d
    }
    return best
  }

  /** Main-thread path, one step: the next wall of what is in progress, its merge, or starting on held walls or the nearest chunk. */
  function step(at: number): boolean {
    let current = holds.find((h) => h.work)?.work
    const due = holds.find((h) => h.due)
    if (!current && due) current = beginHold(due)
    if (!current) for (const c of made.values()) if (c.work) current = c.work
    if (!current) {
      const best = nearest(at)
      if (!best) return false
      current = beginChunk(best)
    }
    const t = performance.now()
    if (current.next < current.sites.length) {
      buildWall(current)
      stats.maxWallMs = Math.max(stats.maxWallMs, performance.now() - t)
    } else {
      const merged = mergeWallChunk(current.parts, current.origin)
      stats.maxMergeMs = Math.max(stats.maxMergeMs, performance.now() - t)
      install(current, merged.values())
    }
    return true
  }

  function send(slot: Slot, work: Work) {
    const id = nextJob++
    work.job = id
    jobs.set(id, work)
    const job: ChunkJob = { id, origin: work.origin, walls: work.sites.map((s, i) => jobWall(s, work.kerbs[i])), params }
    workers.run(slot, job, 'chunk' in work.target ? work.target.name : undefined, receive)
  }
  /** Worker path: hands the held walls as they are now to a free worker, once those before are done. */
  function dispatchHolds() {
    if (!material) return
    for (const h of holds) {
      const slot = h.due && !h.work && workers.slots.find((s) => !s.busy)
      if (slot) send(slot, beginHold(h))
    }
  }
  /** Worker path: hands the nearest chunks to free workers. One is kept for the walls that are held. */
  function dispatch(at: number) {
    dispatchHolds()
    const most = workers.slots.length - +holds.some((h) => !h.down)
    for (const slot of workers.slots) {
      if (slot.busy) continue
      if (workers.slots.filter((s) => s.busy && s.chunk).length >= most) break
      const best = nearest(at)
      if (!best) break
      send(slot, beginChunk(best))
    }
  }

  // --- Walls that are put down ---

  /** The chunks that are to be built before walls put down can go: those not shown as they are, and those the walls are in. */
  function waitsFor(h: Hold, at: number) {
    const ids = new Set([...h.sites, ...(h.built?.sites ?? [])].map((s) => s.id))
    const until = new Map<string, number>()
    for (const chunk of allChunks()) {
      const c = made.get(chunk.key)
      if (c?.built ? c.stale : gapTo(chunk, at) < buildRange() && chunk.sites.some((s) => ids.has(s.id))) until.set(chunk.key, turn)
    }
    return until
  }
  function arrived(until: Map<string, number>, at: number) {
    for (const chunk of allChunks()) {
      const needed = until.get(chunk.key)
      if (needed === undefined) continue
      const c = made.get(chunk.key)
      if (c?.built ? c.stale && c.turn < needed : c?.work || gapTo(chunk, at) < buildRange()) return false
    }
    return true
  }

  // --- Picking ---

  let shapes = new WeakMap<WallSite, WallShape>()
  function shapeOf(site: WallSite) {
    let shape = shapes.get(site)
    if (!shape) shapes.set(site, (shape = wallShape(site, params)))
    return shape
  }

  if (import.meta.env.DEV) {
    // New numbers: drop every chunk; update builds them again. Held through the root group only, so
    // a World 3D reload lets the old walls go.
    root.userData.onWallParams = (next: WallgenParams) => {
      params = next
      shapes = new WeakMap()
      for (const [key, c] of [...made]) drop(key, c)
      for (const h of [...holds]) {
        h.work = undefined
        h.due = true
        if (h.down) letGo(h)
      }
    }
    registerLiveObject('wallgen', root, (r, next) => r.userData.onWallParams?.(next))
  }
  // Read by the Studio's measurements: build times and counts.
  root.userData.wallStats = stats

  return {
    /** With workers: hands out chunks. Without: builds for up to BUDGET ms, a wall at a time, then the merge. */
    update(at: number, _view: number) {
      allChunks()
      // A wall alone in its chunk that is picked up stays until it is shown in the hand.
      const lifting = holds.some((h) => !h.down && !h.built)
      const dropAt = dropRange()
      for (const [key, c] of [...made]) if (c.chunk ? gapTo(c.chunk, at) > dropAt : !lifting) drop(key, c)
      if (!ready()) return
      const t0 = performance.now()
      for (const site of recheck.keys()) {
        onKerb(site)
        if (performance.now() - t0 > BUDGET) break
      }
      if (!workers.slots.length && jobs.size) {
        // The pool died: what was in it starts again here.
        for (const { target } of jobs.values()) {
          if (!target.work?.job) continue
          target.work = undefined
          if ('due' in target) target.due = true
        }
        jobs.clear()
      }
      if (workers.slots.length) dispatch(at)
      else while (step(at) && performance.now() - t0 < BUDGET);
      for (const h of [...holds]) {
        if (!h.down) continue
        h.until ??= waitsFor(h, at)
        if (arrived(h.until, at)) letGo(h)
      }
      stats.idle = !nearest(at) && [...made.values(), ...holds].every((c) => !c.work)
      stats.lastMs = performance.now() - t0
      stats.maxMs = Math.max(stats.maxMs, stats.lastMs)
    },
    present(eye: T.Vector3, dt = 0): boolean {
      if (!made.size && !holds.length) return false
      cam.position.copy(eye)
      cam.updateMatrixWorld()
      return controller.update(cam, undefined, dt)
    },
    /** These are all the walls now. Chunks whose walls are other objects than those they were built from are built again by update, and shown as they were until then. */
    refresh(next: readonly WallSite[]) {
      sites = [...next]
      chunkedFrom = -1
      allChunks()
    },
    /**
     * Walls that are being dragged, as they are now: drawn on their own, ahead of the chunks, the newest only.
     * None: they are put down, and stay until the chunks to be built at that moment are there. The list of all
     * walls is the caller's to refresh, without them and then with them again.
     */
    hold(next: readonly WallSite[]) {
      const live = holds.find((h) => !h.down)
      if (!next.length) {
        // What to wait for is seen in the next update: the walls may be refreshed after this.
        if (live) live.down = true
        return
      }
      const ids = new Set(next.map((s) => s.id))
      // Picked up again before it was gone: it goes on from there.
      let h = live ?? holds.find((h) => h.sites.some((s) => ids.has(s.id)))
      if (!h) holds.push((h = { name: 'held' + holdCount++, sites: next, due: true, down: false }))
      h.sites = next
      h.due = true
      h.down = false
      h.until = undefined
      dispatchHolds()
    },
    /** The ground is another, or only near some chainages: walls that come to stand on the kerb, or no longer do, are built again. */
    setGround(next: (x: number, z: number) => Ground, near?: (s: number) => boolean) {
      groundAt = next
      // Long walls are asked for along their way too.
      const nearWall = ({ s0, s1 }: WallSite) => {
        if (!near) return true
        for (let s = s0; s < s1; s += 50) if (near(s)) return true
        return near(s1)
      }
      const known = new WeakMap<WallSite, boolean>()
      for (const chunk of allChunks()) {
        const c = made.get(chunk.key)
        for (const site of chunk.sites) {
          const kerb = kerbs.get(site)
          if (kerb === undefined) continue
          const again = nearWall(site)
          // Those of chunks that are built are asked by update, a few at a time.
          if (!again || c) known.set(site, kerb)
          if (again && c) recheck.set(site, c)
        }
      }
      kerbs = known
    },
    /** The wall a ray in render space meets first, of those that are shown; `offset` is what surveyed metres have over render space. */
    pick(rays: T.Raycaster, offset: T.Vector3): { id: string; point: T.Vector3; distance: number } | null {
      const { origin, direction } = rays.ray
      const ray = { ox: origin.x + offset.x, oy: origin.y + offset.y, oz: origin.z + offset.z, dx: direction.x, dy: direction.y, dz: direction.z }
      let id = '',
        distance = rays.far
      const meet = (site: WallSite, kerb: boolean) => {
        const d = rayWall(ray, shapeOf(site), baseY(kerb), rays.near, distance)
        if (d < distance) {
          id = site.id
          distance = d
        }
      }
      const held = new Set(holds.flatMap((h) => h.sites.map((s) => s.id)))
      for (const { built } of holds) built?.sites.forEach((site, i) => meet(site, built.kerbs[i]))
      allChunks()
      byId ??= new Map(sites.map((s) => [s.id, s]))
      // A wall that is gone from the map can still be shown for a moment.
      for (const { built } of made.values()) built?.sites.forEach((site, i) => !held.has(site.id) && byId!.has(site.id) && meet(site, built.kerbs[i]))
      return id ? { id, distance, point: new T.Vector3(ray.ox, ray.oy, ray.oz).addScaledVector(direction, distance) } : null
    },
    /** The height a wall stands on, and that of its top with its railing. */
    baseOf(id: string): number {
      const site = siteOf(id)
      return site ? baseY(onKerb(site)) : GROUND
    },
    topOf(id: string): number {
      const site = siteOf(id)
      return site ? baseY(onKerb(site)) + wallTop(site, params) : GROUND
    },
    /** Chunks in range that are still to be built, or built again. */
    pending: (at: number) => allChunks().reduce((n, chunk) => n + +(gapTo(chunk, at) < buildRange() && (made.get(chunk.key)?.stale ?? true)), 0),
    /** Goes up whenever meshes come or go. */
    get version() {
      return version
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
