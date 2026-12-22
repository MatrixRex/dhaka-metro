// The mapped buildings around the train, generated on their footprints: boxes far off, middle
// detail beside the line, full detail for the frontage next to the train. A worker builds them.
import * as T from 'three'
import { BUILDING, ROAD, type Corridor } from './corridor'
import { GROUND } from './city'
import type { BuildingMaterials } from './buildinggen/materials'
import type { Mapped } from './buildingspec.ts'
import { CELL } from './buildingspec.ts'
import { unpack, type Packed } from './modelpack.ts'
import BuildingsWorker from './buildings.worker.ts?worker&inline'
import {
  LOD_CONFIG,
  getActiveProfile,
  scaleStreamWindow,
  shouldSkipLod0,
  type LodQualityProfile,
} from './lod/index.ts'

type Chunk = { features: Mapped[]; ox: number; oz: number; hint: number; roads: Float32Array[] }
export type BuildingRequest =
  | { kind: 'textures' }
  | (Chunk & ({ kind: 'far' } | { kind: 'mid' } | { kind: 'near'; cell: number }))
/** Start and end in an index buffer. */
export type Span = [number, number]
export type BuildingReply = {
  albedo?: Uint8Array
  normal?: Uint8Array
  inner?: Packed | null
  outer?: Packed | null
  wall?: Packed | null
  cutout?: Packed | null
  cells?: Record<number, [Span, Span]>
}

/** A worker that answers one request at a time. */
export function buildingWorker() {
  const worker = new BuildingsWorker()
  let waiting: { resolve: (r: BuildingReply) => void; reject: (e: Error) => void } | undefined
  worker.onmessage = ({ data }) => waiting?.resolve(data)
  worker.onerror = (e) => waiting?.reject(new Error('The buildings could not be built. ' + (e.message ?? '')))
  return (request: BuildingRequest) =>
    new Promise<BuildingReply>((resolve, reject) => {
      waiting = { resolve, reject }
      worker.postMessage(request)
    })
}

// Live references into src/lod/classes.json, scaled by the active quality profile.
const BASE_BUILDINGS = LOD_CONFIG.overrides.buildings

/** The CPU copy of static geometry is dropped once the GPU has it. */
function freeAfterUpload(g: T.BufferGeometry) {
  const free = function (this: T.BufferAttribute) {
    ;(this as { array: unknown }).array = null
  }
  for (const a of Object.values(g.attributes) as T.BufferAttribute[]) a.onUpload(free)
  g.index?.onUpload(free)
  return g
}

const geometryOf = (p: Packed | null | undefined) => (p ? freeAfterUpload(unpack(p)) : undefined)

function mesh(geometry: T.BufferGeometry, material: T.Material, name: string) {
  const m = new T.Mesh(geometry, material)
  m.name = name
  // The shadow maps draw simple blocks instead (shadowproxy.ts).
  m.receiveShadow = true
  m.matrixAutoUpdate = false
  return m
}

/** A merged mesh that can leave stretches of itself out, drawing the rest in as few pieces. */
function pieces(source: T.BufferGeometry, material: T.Material, group: T.Group) {
  const total = source.index!.count
  const slots: T.Mesh[] = [mesh(source, material, 'mid')]
  group.add(slots[0])
  return {
    slots,
    show(hidden: Span[]) {
      let used = 0,
        at = 0
      const piece = (from: number, to: number) => {
        if (to <= from) return
        let slot = slots[used]
        if (!slot) {
          const g = new T.BufferGeometry()
          for (const [name, a] of Object.entries(source.attributes)) g.setAttribute(name, a)
          g.setIndex(source.index)
          g.boundingSphere = source.boundingSphere
          g.boundingBox = source.boundingBox
          slots.push((slot = mesh(g, material, 'mid')))
          slot.updateMatrixWorld()
          group.add(slot)
        }
        slot.geometry.setDrawRange(from, to - from)
        slot.visible = true
        used++
      }
      for (const [from, to] of hidden.sort((a, b) => a[0] - b[0])) {
        piece(at, from)
        at = Math.max(at, to)
      }
      piece(at, total)
      for (let i = used; i < slots.length; i++) slots[i].visible = false
    },
  }
}

type Piece = { group: T.Group }
type Far = Piece & { inner?: T.Mesh }
type Mid = Piece & {
  wall?: ReturnType<typeof pieces>
  cutout?: ReturnType<typeof pieces>
  cells: Record<number, [Span, Span]>
}
type Job = { kind: 'far' | 'mid' | 'near'; j: number; cell: number; priority: number }

export function createBuildings(
  scene: T.Object3D,
  corridor: Corridor,
  materials: BuildingMaterials,
  workers: ReturnType<typeof buildingWorker>[],
) {
  const root = new T.Group()
  root.name = 'Buildings'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const far = new Map<number, Far>(),
    mid = new Map<number, Mid>(),
    near = new Map<string, Piece & { j: number; cell: number }>()

  const middle = (j: number) => corridor.middle(j)
  const within = (s: number, at: number, [behind, ahead]: number[], slack = 0) =>
    s >= at - behind - slack && s <= at + ahead + slack
  const cellWithin = (cell: number, at: number, behind: number, ahead: number) =>
    (cell + 1) * CELL > at - behind && cell * CELL < at + ahead

  let at = 0,
    profile: LodQualityProfile = getActiveProfile(),
    // While loading, only what is in view is built: nothing ahead of it.
    loading = true,
    debugOn = false,
    waiting: (() => void) | undefined,
    changed = () => {}
  const skipNear = () => shouldSkipLod0('buildings', profile)
  const farWin = () => scaleStreamWindow(BASE_BUILDINGS.far, profile, 80)
  const midWin = () => scaleStreamWindow(BASE_BUILDINGS.mid, profile, 60)
  const nearWin = () => scaleStreamWindow(BASE_BUILDINGS.near, profile, 40)
  let debugMats: { near: T.MeshLambertMaterial[]; mid: T.MeshLambertMaterial[]; far: T.MeshLambertMaterial[] } | undefined
  function ensureDebugMats() {
    if (!debugMats) {
      debugMats = {
        near: [new T.MeshLambertMaterial({ color: '#33c25b' }), new T.MeshLambertMaterial({ color: '#229944' })],
        mid: [new T.MeshLambertMaterial({ color: '#f2c230' }), new T.MeshLambertMaterial({ color: '#c39a19' })],
        far: [new T.MeshLambertMaterial({ color: '#e5483d' }), new T.MeshLambertMaterial({ color: '#b03128' })],
      }
    }
    return debugMats
  }
  function applyDebugMat(meshObj: T.Mesh, tier: 'near' | 'mid' | 'far', alt: number) {
    if (!meshObj.userData.origMat) meshObj.userData.origMat = meshObj.material
    meshObj.material = debugOn ? ensureDebugMats()[tier][alt & 1] : (meshObj.userData.origMat as T.Material)
  }
  function syncDebugMaterials() {
    for (const [j, p] of far) p.group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'far', j))
    for (const [j, p] of mid) p.group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'mid', j))
    for (const p of near.values()) p.group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'near', p.cell))
  }
  // Built and not yet in the scene. The worker carries on meanwhile, up to a point.
  const arrived: { job: Job; reply: BuildingReply }[] = []
  const free = [...workers],
    busy: Job[] = []
  const same = (job: Job, kind: Job['kind'], j: number, cell: number) =>
    job.kind === kind && job.j === j && job.cell === cell
  const queued = (kind: Job['kind'], j: number, cell = 0) => arrived.find(({ job }) => same(job, kind, j, cell))
  const asked = (kind: Job['kind'], j: number, cell = 0) =>
    !!queued(kind, j, cell) || busy.some((job) => same(job, kind, j, cell))

  /** The most wanted piece not built yet: close up beside the train first, then by distance. */
  function next(): Job | undefined {
    let best: Job | undefined
    const want = (kind: Job['kind'], j: number, cell: number, priority: number) => {
      if (!best || priority < best.priority) best = { kind, j, cell, priority }
    }
    const FAR = farWin(),
      MID = midWin(),
      NEAR = nearWin()
    for (let j = 0; j < corridor.count; j++) {
      const d = Math.abs(middle(j) - at)
      if (!far.has(j) && within(middle(j), at, FAR) && !asked('far', j)) want('far', j, 0, d)
      if (!mid.has(j) && within(middle(j), at, MID) && !asked('mid', j)) want('mid', j, 0, d + 1)
      const cells = mid.get(j)?.cells ?? queued('mid', j)?.reply.cells
      if (!cells || skipNear()) continue
      for (const key in cells) {
        const cell = +key
        if (near.has(j + ':' + cell) || asked('near', j, cell) || !cellWithin(cell, at, NEAR[0], NEAR[loading ? 1 : 2])) continue
        const off = Math.abs(cell * CELL + CELL / 2 - at)
        want('near', j, cell, cellWithin(cell, at, NEAR[0], NEAR[1]) ? off - 10000 : off + 250)
      }
    }
    return best
  }

  function dispatch() {
    while (free.length && arrived.length < 32) {
      const job = next()
      if (!job) return
      const build = free.pop()!
      busy.push(job)
      const features: Mapped[] = [],
        roads: Float32Array[] = []
      for (const f of corridor.features(job.j))
        if (f.kind === BUILDING) features.push(f)
        else if (f.kind === ROAD) roads.push(f.rings[0])
      const [ox, oz] = corridor.origin(job.j)
      const chunk = { features, ox, oz, hint: middle(job.j), roads }
      build(job.kind === 'near' ? { ...chunk, kind: 'near', cell: job.cell } : { ...chunk, kind: job.kind }).then(
        (reply) => {
          free.push(build)
          busy.splice(busy.indexOf(job), 1)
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

  function remove({ group }: Piece) {
    root.remove(group)
    group.traverse((o) => (o as T.Mesh).geometry?.dispose())
  }

  /** Puts one finished piece into the scene. One a frame, so that uploads are spread out. */
  function attach() {
    const first = arrived.shift()
    if (!first) return
    const { job, reply } = first
    const { j, cell } = job
    const FAR = farWin(),
      MID = midWin(),
      NEAR = nearWin()
    // Drop stale arrivals (e.g. quality switched or train moved while worker was busy)
    // and never leak an existing group when replacing the same chunk/cell key.
    if (job.kind === 'far') {
      if (!within(middle(j), at, FAR, FAR[2])) return
      const prev = far.get(j)
      if (prev) remove(prev)
    } else if (job.kind === 'mid') {
      if (!within(middle(j), at, MID, MID[2])) return
      const prev = mid.get(j)
      if (prev) remove(prev)
    } else {
      if (skipNear() || !cellWithin(cell, at, NEAR[0] + CELL, NEAR[2] + CELL)) return
      const prev = near.get(j + ':' + cell)
      if (prev) remove(prev)
    }
    const group = groupAt(j)
    if (job.kind === 'far') {
      const piece: Far = { group }
      const inner = geometryOf(reply.inner),
        outer = geometryOf(reply.outer)
      // Layer 7 is what the reflection probes see: they make do with boxes.
      if (inner) {
        piece.inner = mesh(inner, materials.far, 'far-inner')
        if (mid.has(j)) piece.inner.layers.set(7)
        group.add(piece.inner)
      }
      if (outer) {
        const m = mesh(outer, materials.far, 'far-outer')
        m.layers.enable(7)
        group.add(m)
      }
      far.set(j, piece)
      if (debugOn) group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'far', j))
    } else if (job.kind === 'mid') {
      const wall = geometryOf(reply.wall),
        cutout = geometryOf(reply.cutout)
      mid.set(j, {
        group,
        cells: reply.cells!,
        wall: wall && pieces(wall, materials.wall, group),
        cutout: cutout && pieces(cutout, materials.cutout, group),
      })
      if (debugOn) group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'mid', j))
    } else {
      const wall = geometryOf(reply.wall),
        cutout = geometryOf(reply.cutout)
      if (wall) group.add(mesh(wall, materials.wall, 'near-wall'))
      if (cutout) group.add(mesh(cutout, materials.cutout, 'near-cutout'))
      near.set(j + ':' + cell, { group, j, cell })
      if (debugOn) group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'near', cell))
    }
    root.add(group)
    group.updateMatrixWorld(true)
  }

  function update(to: number, view: number) {
    at = to
    const FAR = farWin(),
      MID = midWin(),
      NEAR = nearWin()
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
    for (const [key, p] of near)
      if (skipNear() || !cellWithin(p.cell, at, NEAR[0] + CELL, NEAR[2] + CELL)) {
        remove(p)
        near.delete(key)
      }
    attach()
    dispatch()

    const visible = (j: number) => Math.abs(middle(j) - at) < view + 150
    const hidden = new Map<number, number[]>()
    for (const p of near.values()) {
      const shown = !skipNear() && mid.has(p.j) && visible(p.j) && cellWithin(p.cell, at, NEAR[0], NEAR[1])
      p.group.visible = shown
      if (shown) {
        const list = hidden.get(p.j)
        if (list) list.push(p.cell)
        else hidden.set(p.j, [p.cell])
      }
    }
    for (const [j, p] of mid) {
      p.group.visible = visible(j)
      const cells = hidden.get(j) ?? []
      p.wall?.show(cells.map((c) => [...p.cells[c][0]] as Span))
      p.cutout?.show(cells.map((c) => [...p.cells[c][1]] as Span))
      if (debugOn) p.group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'mid', j))
    }
    for (const [j, p] of far) {
      p.group.visible = visible(j)
      if (p.inner) {
        p.inner.layers.set(7)
        if (!mid.has(j)) p.inner.layers.enable(0)
      }
    }
  }

  /** Pieces still to come before the view from here is complete. */
  function pending(from: number) {
    let n = 0
    const FAR = farWin(),
      MID = midWin(),
      NEAR = nearWin()
    for (let j = 0; j < corridor.count; j++) {
      if (!far.has(j) && within(middle(j), from, FAR)) n++
      if (!mid.has(j) && within(middle(j), from, MID)) n++
      else if (!skipNear())
        for (const key in mid.get(j)?.cells)
          if (!near.has(j + ':' + key) && cellWithin(+key, from, NEAR[0], NEAR[1])) n++
    }
    return n
  }

  /** Sets the worker building for this place, without yet adding anything to the scene. */
  function prefetch(from: number) {
    at = from
    dispatch()
  }

  /** Waits for everything in view from here, for the loading screen. */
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

  return {
    update,
    pending,
    prefetch,
    load,
    setQuality(next: LodQualityProfile) {
      profile = next
      if (skipNear()) {
        for (const [key, p] of near) {
          remove(p)
          near.delete(key)
        }
      }
    },
    setLow(on: boolean) {
      profile = { ...profile, skipLod0: { ...profile.skipLod0, buildings: on } }
    },
    setDebug(on: boolean) {
      if (on === debugOn) return
      debugOn = on
      syncDebugMaterials()
    },
    lodCounts() {
      let n = 0,
        m = 0,
        f = 0
      for (const p of near.values()) if (p.group.visible) n++
      for (const p of mid.values()) if (p.group.visible) m++
      for (const p of far.values()) if (p.group.visible) f++
      return { near: n, mid: m, far: f }
    },
    /** Called when a piece is ready, so that a parked game draws it. */
    onReady(f: () => void) {
      changed = f
    },
  }
}
