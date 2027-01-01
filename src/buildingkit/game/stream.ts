// The kit's buildings around the train, streamed by chunk like the earlier ones (src/buildings.ts) but with four
// levels: plain boxes far off; the shell (walls, windows, boards) beside the line; LOD1 cell by cell around the
// train; LOD0 for the frontage right next to it. A nearer level stands in for its cell of the shell.
import * as T from 'three'
import { BUILDING, ROAD, type Corridor } from '../../corridor'
import { GROUND } from '../../city'
import type { BuildingMaterials } from '../../buildinggen/materials'
import { freeAfterUpload, mesh, pieces } from '../../buildings'
import { CELL, type Mapped } from '../../buildingspec.ts'
import { LOD_CONFIG, getActiveProfile, scaleStreamWindow, shouldSkipLod0, type LodQualityProfile } from '../../lod/index.ts'
import { unpack, type Packed } from '../../modelpack.ts'
import type { KitAssets } from './assets'
import { unpackKit, type PackedKit } from './pack.ts'
import type { KitReply, KitRequest, Span } from './protocol'
import KitWorker from './worker.ts?worker&inline'

const BASE = LOD_CONFIG.overrides.buildings,
  KIT = LOD_CONFIG.overrides.buildingKit

/** A worker that knows the atlases and answers one request at a time. */
export function kitWorker(assets: KitAssets) {
  const worker = new KitWorker()
  let waiting: { resolve: (r: KitReply) => void; reject: (e: Error) => void } | undefined
  worker.onmessage = ({ data }) => waiting?.resolve(data)
  worker.onerror = (e) => waiting?.reject(new Error('The buildings could not be built. ' + (e.message ?? '')))
  worker.postMessage({ kind: 'init', atlases: assets.atlases, surfaces: assets.surfaces } satisfies KitRequest)
  return (request: KitRequest) =>
    new Promise<KitReply>((resolve, reject) => {
      waiting = { resolve, reject }
      worker.postMessage(request)
    })
}

type Kind = 'far' | 'mid' | 'close' | 'near'
type Job = { kind: Kind; j: number; cell: number; priority: number }
type Far = { group: T.Group; inner?: T.Mesh }
type Mid = { group: T.Group; layers: Record<string, ReturnType<typeof pieces>>; cells: NonNullable<KitReply['cells']>; front: Set<number> }
type Cell = { group: T.Group; j: number; cell: number; layers?: Record<string, ReturnType<typeof pieces>>; split?: Record<string, number> }

export function createKitBuildings(scene: T.Object3D, corridor: Corridor, assets: KitAssets, farMaterial: BuildingMaterials['far'], workers: ReturnType<typeof kitWorker>[]) {
  const root = new T.Group()
  root.name = 'Buildings'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const far = new Map<number, Far>(),
    mid = new Map<number, Mid>(),
    cells = { close: new Map<string, Cell>(), near: new Map<string, Cell>() }
  /** what each kind of piece took in the worker, ms */
  const times: Record<Kind, number[]> = { far: [], mid: [], close: [], near: [] }
  const uploads: number[] = []

  const middle = (j: number) => corridor.middle(j)
  const within = (s: number, at: number, [behind, ahead]: number[], slack = 0) => s >= at - behind - slack && s <= at + ahead + slack
  const cellWithin = (cell: number, at: number, behind: number, ahead: number) => (cell + 1) * CELL > at - behind && cell * CELL < at + ahead

  let at = 0,
    profile: LodQualityProfile = getActiveProfile(),
    loading = true,
    debugOn = false,
    waiting: (() => void) | undefined,
    changed = () => {}
  const skipNear = () => shouldSkipLod0('buildings', profile)
  // On Low/iGPU, skip close (LOD1 AC/mullion detail) too — mid shells keep full textured walls, windows & boards.
  const skipClose = () => profile.distanceScale < 0.65
  const farWin = () => scaleStreamWindow(BASE.far, profile, 80)
  const midWin = () => scaleStreamWindow(BASE.mid, profile, 60)
  const cellWin = { close: () => scaleStreamWindow(KIT.close, profile, 60), near: () => scaleStreamWindow(KIT.near, profile, 30) }

  const arrived: { job: Job; reply: KitReply }[] = []
  const free = [...workers],
    busy: Job[] = []
  const same = (job: Job, kind: Kind, j: number, cell: number) => job.kind === kind && job.j === j && job.cell === cell
  const asked = (kind: Kind, j: number, cell = 0) => arrived.some(({ job }) => same(job, kind, j, cell)) || busy.some((job) => same(job, kind, j, cell))
  /** A chunk's cells, from its shell if that has come, and which of them have buildings on the line. */
  function cellsOf(j: number) {
    const m = mid.get(j)
    if (m) return { keys: Object.keys(m.cells).map(Number), front: m.front }
    const reply = arrived.find(({ job }) => job.kind === 'mid' && job.j === j)?.reply
    return reply && { keys: Object.keys(reply.cells!).map(Number), front: new Set(reply.front) }
  }

  function next(): Job | undefined {
    let best: Job | undefined
    const want = (kind: Kind, j: number, cell: number, priority: number) => {
      if (!best || priority < best.priority) best = { kind, j, cell, priority }
    }
    const FAR = farWin(),
      MID = midWin()
    for (let j = 0; j < corridor.count; j++) {
      const d = Math.abs(middle(j) - at)
      if (!far.has(j) && within(middle(j), at, FAR) && !asked('far', j)) want('far', j, 0, d)
      if (!mid.has(j) && within(middle(j), at, MID) && !asked('mid', j)) want('mid', j, 0, d + 1)
      const known = cellsOf(j)
      if (!known) continue
      for (const kind of ['close', 'near'] as const) {
        if ((kind === 'near' && skipNear()) || (kind === 'close' && skipClose())) continue
        const win = cellWin[kind]()
        for (const cell of known.keys) {
          if (kind === 'near' && !known.front.has(cell)) continue
          if (cells[kind].has(j + ':' + cell) || asked(kind, j, cell) || !cellWithin(cell, at, win[0], win[loading ? 1 : 2])) continue
          const off = Math.abs(cell * CELL + CELL / 2 - at)
          // what is in view now, before anything ahead
          want(kind, j, cell, cellWithin(cell, at, win[0], win[1]) ? off - (kind === 'near' ? 9000 : 10000) : off + 250)
        }
      }
    }
    return best
  }

  function dispatch() {
    while (free.length && arrived.length < 16) {
      const job = next()
      if (!job) return
      const build = free.pop()!
      busy.push(job)
      const features: Mapped[] = corridor.features(job.j).filter((f) => f.kind === BUILDING)
      const roads = corridor.features(job.j).flatMap((f) => (f.kind === ROAD ? [f.rings[0]] : []))
      const [ox, oz] = corridor.origin(job.j)
      const chunk = { features, ox, oz, hint: middle(job.j), roads }
      build(job.kind === 'close' || job.kind === 'near' ? { ...chunk, kind: job.kind, cell: job.cell } : { ...chunk, kind: job.kind }).then(
        (reply) => {
          free.push(build)
          busy.splice(busy.indexOf(job), 1)
          times[job.kind].push(reply.ms)
          arrived.push({ job, reply })
          waiting?.()
          changed()
          dispatch()
        },
        (e) => console.error(e),
      )
    }
  }

  function groupAt(j: number) {
    const [ox, oz] = corridor.origin(j)
    const group = new T.Group()
    group.position.set(ox, GROUND, oz)
    group.matrixAutoUpdate = false
    group.updateMatrix()
    return group
  }
  function remove({ group }: { group: T.Group }) {
    root.remove(group)
    group.traverse((o) => (o as T.Mesh).geometry?.dispose())
  }
  const boxOf = (p: Packed | null | undefined) => (p ? freeAfterUpload(unpack(p), false) : undefined)
  const layerOf = (p: PackedKit) => freeAfterUpload(unpackKit(p), false)

  const DEBUG = { far: '#e5483d', mid: '#f2c230', close: '#3f8fe0', near: '#33c25b' }
  const debugMaterials: Partial<Record<Kind, T.Material>> = {}
  function tint(o: T.Object3D, kind: Kind) {
    o.traverse((m) => {
      const x = m as T.Mesh
      if (!x.isMesh) return
      x.userData.own ??= x.material
      x.material = debugOn ? (debugMaterials[kind] ??= new T.MeshLambertMaterial({ color: DEBUG[kind] })) : (x.userData.own as T.Material)
    })
  }

  function attach() {
    const first = arrived.shift()
    if (!first) return
    const { job, reply } = first
    const { kind, j, cell } = job
    const began = performance.now()
    const group = groupAt(j)
    if (kind === 'far') {
      const win = farWin()
      if (!within(middle(j), at, win, win[2])) return
      const prev = far.get(j)
      if (prev) remove(prev)
      const piece: Far = { group }
      const inner = boxOf(reply.inner),
        outer = boxOf(reply.outer)
      // Layer 7 is what the reflection probes see: they make do with boxes.
      if (inner) {
        piece.inner = mesh(inner, farMaterial, 'far-inner')
        if (mid.has(j)) piece.inner.layers.set(7)
        group.add(piece.inner)
      }
      if (outer) {
        const m = mesh(outer, farMaterial, 'far-outer')
        m.layers.enable(7)
        group.add(m)
      }
      far.set(j, piece)
    } else if (kind === 'mid') {
      const win = midWin()
      if (!within(middle(j), at, win, win[2])) return
      const prev = mid.get(j)
      if (prev) remove(prev)
      const layers: Mid['layers'] = {}
      for (const [atlas, packed] of Object.entries(reply.layers!)) layers[atlas] = pieces(layerOf(packed), assets.materials[atlas], group)
      mid.set(j, { group, layers, cells: reply.cells!, front: new Set(reply.front) })
    } else {
      const win = cellWin[kind]()
      if ((kind === 'near' && skipNear()) || (kind === 'close' && skipClose()) || !cellWithin(cell, at, win[0] + CELL, win[2] + CELL)) return
      const key = j + ':' + cell
      const prev = cells[kind].get(key)
      if (prev) remove(prev)
      const piece: Cell = { group, j, cell, split: reply.split }
      if (kind === 'near') for (const [atlas, packed] of Object.entries(reply.layers!)) group.add(mesh(layerOf(packed), assets.materials[atlas], 'near' + atlas.replaceAll('/', '-')))
      else piece.layers = Object.fromEntries(Object.entries(reply.layers!).map(([atlas, packed]) => [atlas, pieces(layerOf(packed), assets.materials[atlas], group)]))
      cells[kind].set(key, piece)
    }
    if (debugOn) tint(group, kind)
    root.add(group)
    group.updateMatrixWorld(true)
    uploads.push(performance.now() - began)
  }

  function update(to: number, view: number) {
    at = to
    const FAR = farWin(),
      MID = midWin()
    for (const [j, p] of far)
      if (!within(middle(j), at, FAR, FAR[2])) {
        remove(p)
        far.delete(j)
      }
    for (const [j, p] of mid)
      if (!within(middle(j), at, MID, MID[2])) {
        remove(p)
        mid.delete(j)
      }
    for (const kind of ['close', 'near'] as const) {
      const win = cellWin[kind]()
      for (const [key, p] of cells[kind])
        if ((kind === 'near' && skipNear()) || (kind === 'close' && skipClose()) || !cellWithin(p.cell, at, win[0] + CELL, win[2] + CELL)) {
          remove(p)
          cells[kind].delete(key)
        }
    }
    attach()
    dispatch()

    const visible = (j: number) => Math.abs(middle(j) - at) < view + 150
    for (const kind of ['close', 'near'] as const) for (const p of cells[kind].values()) p.group.visible = false
    for (const [j, p] of mid) {
      p.group.visible = visible(j)
      const hidden: Record<string, Span[]> = {}
      for (const key in p.cells) {
        const cell = +key
        const has = (kind: 'close' | 'near') => {
          const win = cellWin[kind]()
          return visible(j) && cellWithin(cell, at, win[0], win[1]) ? cells[kind].get(j + ':' + cell) : undefined
        }
        const close = has('close')
        if (!close) continue
        close.group.visible = true
        // near to, the frontage is drawn in full and left out of the cell's LOD1
        const near = has('near')
        if (near) near.group.visible = true
        for (const [atlas, layer] of Object.entries(close.layers!)) {
          const to = near ? close.split![atlas] : 0
          layer.show(to ? [[0, to]] : [])
          if (debugOn) for (const slot of layer.slots) tint(slot, 'close')
        }
        for (const [atlas, span] of Object.entries(p.cells[cell])) (hidden[atlas] ??= []).push([...span] as Span)
      }
      for (const [atlas, layer] of Object.entries(p.layers)) {
        layer.show(hidden[atlas] ?? [])
        if (debugOn) for (const slot of layer.slots) tint(slot, 'mid')
      }
    }
    for (const [j, p] of far) {
      p.group.visible = visible(j)
      if (p.inner) {
        p.inner.layers.set(7)
        if (!mid.has(j)) p.inner.layers.enable(0)
      }
    }
  }

  function pending(from: number) {
    let n = 0
    const FAR = farWin(),
      MID = midWin()
    for (let j = 0; j < corridor.count; j++) {
      if (!far.has(j) && within(middle(j), from, FAR)) n++
      if (!mid.has(j) && within(middle(j), from, MID)) n++
      const m = mid.get(j)
      if (!m) continue
      for (const kind of ['close', 'near'] as const) {
        if ((kind === 'near' && skipNear()) || (kind === 'close' && skipClose())) continue
        const win = cellWin[kind]()
        for (const key in m.cells)
          if ((kind === 'close' || m.front.has(+key)) && !cells[kind].has(j + ':' + key) && cellWithin(+key, from, win[0], win[1])) n++
      }
    }
    return n
  }

  function prefetch(from: number) {
    at = from
    dispatch()
  }

  async function load(from: number, view: number, progress: (left: number) => Promise<void>) {
    loading = true
    for (;;) {
      update(from, view)
      if (!pending(from)) {
        loading = false
        return
      }
      await progress(pending(from))
      if (!arrived.length && busy.length) await new Promise<void>((resolve) => (waiting = resolve))
      waiting = undefined
    }
  }

  /** For timing scripts: what is loaded and what it took. */
  function stats() {
    let triangles = 0,
      bytes = 0
    const byLevel: Record<string, number> = {}
    const count = (group: T.Group, level: string) => {
      const seen = new Set<T.BufferAttribute>()
      group.traverse((o) => {
        const g = (o as T.Mesh).geometry
        if (!g) return
        for (const a of [...Object.values(g.attributes), g.index!] as T.BufferAttribute[])
          if (!seen.has(a)) {
            seen.add(a)
            const n = a.count * a.itemSize * ((a as unknown as { isFloat16BufferAttribute?: boolean }).isFloat16BufferAttribute ? 2 : a.array ? (a.array as Float32Array).BYTES_PER_ELEMENT : a.gpuType === T.FloatType || a.gpuType === undefined ? 4 : 4)
            bytes += n
            byLevel[level] = (byLevel[level] ?? 0) + n
            if (a === g.index) triangles += a.count / 3
          }
      })
    }
    for (const p of far.values()) count(p.group, 'far')
    for (const p of mid.values()) count(p.group, 'mid')
    for (const p of cells.close.values()) count(p.group, 'close')
    for (const p of cells.near.values()) count(p.group, 'near')
    const sum = (list: number[]) => ({ n: list.length, mean: Math.round(list.reduce((a, b) => a + b, 0) / (list.length || 1)), max: Math.round(Math.max(0, ...list)) })
    return { triangles, bytes, byLevel, worker: { far: sum(times.far), mid: sum(times.mid), close: sum(times.close), near: sum(times.near) }, attach: sum(uploads) }
  }

  // for timing and screenshot scripts
  if (import.meta.env.DEV) Object.assign(window, { __kit: { root, stats } })

  return {
    update,
    pending,
    refresh(_chunks: Iterable<number>, _dragging = false) {},
    prefetch,
    load,
    stats,
    setQuality(next: LodQualityProfile) {
      profile = next
    },
    setLow(on: boolean) {
      profile = { ...profile, skipLod0: { ...profile.skipLod0, buildings: on } }
    },
    setDebug(on: boolean) {
      if (on === debugOn) return
      debugOn = on
      for (const p of far.values()) tint(p.group, 'far')
      for (const p of mid.values()) tint(p.group, 'mid')
      for (const p of cells.close.values()) tint(p.group, 'close')
      for (const p of cells.near.values()) tint(p.group, 'near')
    },
    lodCounts() {
      const shown = <V extends { group: T.Group }>(m: Map<unknown, V>) => [...m.values()].filter((p) => p.group.visible).length
      return { near: shown(cells.near), mid: shown(cells.close) + shown(mid), far: shown(far) }
    },
    onReady(f: () => void) {
      changed = f
    },
  }
}
