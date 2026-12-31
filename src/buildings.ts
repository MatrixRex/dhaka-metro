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
  | (Chunk & ({ kind: 'far' } | { kind: 'mid' } | { kind: 'near'; cell: number } | { kind: 'loose'; detail: 'near' | 'mid' }))
/** Start and end in an index buffer. */
export type Span = [number, number]
/** Of each building in a merged geometry: its number in the request, and where it starts and ends in the index. */
export type Marks = number[]
/** One building by itself, in the detail its place earns: walls and what is cut out of them, or a box far from the line; `ms` is what it took. */
export type LooseReply = { wall?: Packed | null; cutout?: Packed | null; far?: Packed | null; ms: number }
export type BuildingReply = {
  albedo?: Uint8Array
  normal?: Uint8Array
  inner?: Packed | null
  outer?: Packed | null
  wall?: Packed | null
  cutout?: Packed | null
  cells?: Record<number, [Span, Span]>
  marks?: { inner?: Marks; outer?: Marks; wall?: Marks; cutout?: Marks }
  loose?: LooseReply[]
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

/** The CPU copy of static geometry is dropped once the GPU has it, but for the index where buildings are taken out later. */
export function freeAfterUpload(g: T.BufferGeometry, keepIndex: boolean) {
  const free = function (this: T.BufferAttribute) {
    ;(this as { array: unknown }).array = null
  }
  for (const a of Object.values(g.attributes) as T.BufferAttribute[]) a.onUpload(free)
  if (!keepIndex) g.index?.onUpload(free)
  return g
}

export function mesh(geometry: T.BufferGeometry, material: T.Material, name: string) {
  const m = new T.Mesh(geometry, material)
  m.name = name
  // The shadow maps draw simple blocks instead (shadowproxy.ts).
  m.receiveShadow = true
  m.matrixAutoUpdate = false
  return m
}

/** A merged mesh that can leave stretches of itself out, drawing the rest in as few pieces. */
export function pieces(source: T.BufferGeometry, material: T.Material, group: T.Group) {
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

/** Where a building is in the merged geometry of a piece. */
type Place = { index: T.BufferAttribute; from: number; to: number }
/** `holds`: the buildings in it, in a live world. `old`: to be built again, and shown until then. */
type Piece = { group: T.Group; holds?: Map<Mapped, Place[]>; old?: boolean }
type Far = Piece & { inner?: T.Mesh; skyline?: Set<Mapped> }
type Mid = Piece & {
  wall?: ReturnType<typeof pieces>
  cutout?: ReturnType<typeof pieces>
  cells: Record<number, [Span, Span]>
}
type Job = { kind: 'far' | 'mid' | 'near' | 'loose'; j: number; cell: number; priority: number; features?: Mapped[] }
/** A building that is not in the merged pieces of its chunk: it was changed since they were built, and stands by itself. */
type Loose = {
  j: number
  want: Mapped
  /** What stands there now, until `want` is built. */
  built?: Mapped
  group?: T.Group
  asked?: Mapped
  /** Built in less detail, as it is being changed and takes long. */
  rough: boolean
  ms: number
}
/** More of these in a chunk and it is built again as a whole. */
const MANY_LOOSE = 40
/** A building that takes longer than this is built in less detail while it is dragged, milliseconds. */
const SLOW = 60

/** How far `b` stands from `a`, when it is the same building otherwise. */
function shiftOf(a: Mapped, b: Mapped): [number, number] | null {
  if (a === b) return [0, 0]
  const p = a.rings[0],
    q = b.rings[0]
  if (p.length !== q.length || a.param !== b.param || a.height !== b.height || a.look !== b.look) return null
  const d = [q[0] - p[0], q[1] - p[1]]
  for (let i = 2; i < p.length; i++) if (Math.abs(q[i] - p[i] - d[i % 2]) > 0.02) return null
  return [d[0], d[1]]
}

export function createBuildings(
  scene: T.Object3D,
  corridor: Corridor,
  materials: BuildingMaterials,
  workers: ReturnType<typeof buildingWorker>[],
  /** The corridor's buildings are changed in place, one at a time (the Studio's live view): see `refresh`. */
  live = false,
) {
  const geometryOf = (p: Packed | null | undefined) => (p ? freeAfterUpload(unpack(p), live) : undefined)
  const root = new T.Group()
  root.name = 'Buildings'
  root.userData.ownShadows = true
  root.userData.noSpot = true
  scene.add(root)
  const far = new Map<number, Far>(),
    mid = new Map<number, Mid>(),
    near = new Map<string, Piece & { j: number; cell: number }>(),
    loose = new Map<string, Loose>()
  /** Something is being dragged. */
  let held = false
  const looseReplies: { job: Job; reply: BuildingReply }[] = []
  /** Chunks with buildings that stay in the merged pieces until they stand by themselves. */
  const leaving = new Set<number>()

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
    for (const p of loose.values()) p.group?.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'near', 0))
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
      if ((!far.has(j) || far.get(j)!.old) && within(middle(j), at, FAR) && !asked('far', j)) want('far', j, 0, d)
      if ((!mid.has(j) || mid.get(j)!.old) && within(middle(j), at, MID) && !asked('mid', j)) want('mid', j, 0, d + 1)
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

  /** Buildings that are to stand by themselves and do not yet, a few of one chunk at a time. */
  function nextLoose(): Job | undefined {
    let job: Job | undefined
    for (const e of loose.values()) {
      if (e.asked || (e.built === e.want && !(e.rough && !held))) continue
      // One that is only moved goes along as it is; the street it faces is looked for when it is let go.
      if (held && e.built && shiftOf(e.built, e.want)) continue
      job ??= { kind: 'loose', j: e.j, cell: 0, priority: 0, features: [] }
      if (e.j !== job.j || job.features!.length >= (held ? 1 : 4)) continue
      e.asked = e.want
      job.features!.push(e.want)
    }
    return job
  }
  const buildingsOf = (j: number): Mapped[] => corridor.features(j).filter((f) => f.kind === BUILDING)
  /** What a piece is built of. One close up has what the middle detail it stands in for has. */
  function featuresFor(job: Job): Mapped[] {
    if (!live || job.kind !== 'near') return buildingsOf(job.j)
    const now = new Set(buildingsOf(job.j))
    const m = mid.get(job.j)
    return [...(m ? m.holds!.keys() : (queued('mid', job.j)?.job.features ?? []))].filter((f) => now.has(f))
  }

  function dispatch() {
    while (free.length && arrived.length < 32) {
      const job = nextLoose() ?? next()
      if (!job) return
      const build = free.pop()!
      busy.push(job)
      const features = (job.features ??= featuresFor(job))
      const roads = corridor.features(job.j).flatMap((f) => (f.kind === ROAD ? [f.rings[0]] : []))
      const [ox, oz] = corridor.origin(job.j)
      const chunk = { features, ox, oz, hint: middle(job.j), roads }
      const slow = held && features.some((f) => loose.get(f.id!)?.ms! > SLOW)
      if (job.kind === 'loose') for (const f of features) loose.get(f.id!)!.rough = slow
      build(
        job.kind === 'near' ? { ...chunk, kind: 'near', cell: job.cell } : job.kind === 'loose' ? { ...chunk, kind: 'loose', detail: slow ? 'mid' : 'near' } : { ...chunk, kind: job.kind },
      ).then(
        (reply) => {
          free.push(build)
          busy.splice(busy.indexOf(job), 1)
          ;(job.kind === 'loose' ? looseReplies : arrived).push({ job, reply })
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

  // --- Buildings that change one at a time ---

  /** Files where each building is in a piece that has just been built. */
  function hold(piece: Piece, features: Mapped[], parts: [Marks | undefined, T.BufferGeometry | undefined][]) {
    if (!live) return
    const holds = (piece.holds = new Map<Mapped, Place[]>())
    for (const [marks, g] of parts)
      for (let i = 0; marks && i < marks.length; i += 3) {
        const f = features[marks[i]]
        let places = holds.get(f)
        if (!places) holds.set(f, (places = []))
        if (g && marks[i + 2] > marks[i + 1]) places.push({ index: g.index!, from: marks[i + 1], to: marks[i + 2] })
      }
  }
  /** Takes a building out of a piece: its triangles become points. */
  function takeOut(piece: Piece, f: Mapped) {
    for (const { index, from, to } of piece.holds!.get(f)!) {
      ;(index.array as Uint32Array).fill(0, from, to)
      index.addUpdateRange(from, to - from)
      index.needsUpdate = true
    }
    piece.holds!.delete(f)
  }
  function removeLoose(id: string) {
    const e = loose.get(id)
    if (e?.group) remove({ group: e.group })
    loose.delete(id)
  }
  /** Brings what stands by itself, and what the merged pieces still have, in line with the corridor in these chunks. */
  function settle(chunks: Iterable<number>) {
    if (!live) return
    const wanted = new Map<string, { j: number; f: Mapped }>()
    const list = [...chunks],
      now = new Map(list.map((j) => [j, new Set(buildingsOf(j))]))
    for (const j of list) {
      const m = mid.get(j),
        d = far.get(j)
      // Nothing is shown there yet: what comes has them all.
      if (!d) continue
      const alone: Mapped[] = []
      for (const f of now.get(j)!) if (!(m?.holds!.has(f) || (d.holds!.has(f) && (!m || d.skyline!.has(f))))) alone.push(f)
      for (const f of alone) wanted.set(f.id!, { j, f })
      if (alone.length > MANY_LOOSE && !held) {
        d.old = true
        if (m) m.old = true
      }
    }
    for (const [id, e] of loose) if (now.has(e.j) && !wanted.has(id)) removeLoose(id)
    for (const [id, { j, f }] of wanted) {
      const e = loose.get(id)
      if (!e) loose.set(id, { j, want: f, rough: false, ms: 0 })
      else {
        e.j = j
        e.want = f
        shift(e)
      }
    }
    for (const j of list) {
      leaving.delete(j)
      for (const piece of [far.get(j), mid.get(j), ...[...near.values()].filter((p) => p.j === j)])
        for (const f of piece?.holds!.keys() ?? [])
          if (!now.get(j)!.has(f)) {
            // Not before it stands elsewhere: it would be gone for a moment.
            const e = loose.get(f.id!)
            if (e && !e.group) leaving.add(j)
            else takeOut(piece!, f)
          }
    }
  }
  /** Moves what stands there to where it is wanted, as far as that is all that changed. */
  function shift(e: Loose) {
    const d = e.group && shiftOf(e.built!, e.want)
    if (!d) return
    const { x, z } = e.group!.userData.origin as { x: number; z: number }
    e.group!.position.set(x + d[0], GROUND, z + d[1])
    e.group!.updateMatrix()
    e.group!.updateMatrixWorld(true)
  }
  function attachLoose() {
    if (!looseReplies.length) return
    for (const { job, reply } of looseReplies.splice(0))
      reply.loose!.forEach((made, i) => {
        const f = job.features![i],
          e = loose.get(f.id!)
        if (!e || e.asked !== f) return
        e.asked = undefined
        e.ms = Math.max(e.ms, made.ms)
        // Changed meanwhile, but not only moved: still better than what stands there.
        const group = groupAt(job.j)
        for (const part of ['wall', 'cutout', 'far'] as const) {
          const g = geometryOf(made[part])
          if (g) group.add(mesh(g, materials[part], 'loose-' + part))
        }
        group.userData.origin = { x: group.position.x, z: group.position.z }
        if (e.group) remove({ group: e.group })
        e.group = group
        e.built = f
        root.add(group)
        group.updateMatrixWorld(true)
        shift(e)
        if (debugOn) group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'near', 0))
      })
    if (leaving.size) settle([...leaving])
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
      // Those close up are of the buildings it had.
      if (prev && live)
        for (const [key, p] of near)
          if (p.j === j) {
            remove(p)
            near.delete(key)
          }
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
      hold(piece, job.features!, [[reply.marks!.inner, inner], [reply.marks!.outer, outer]])
      if (live) piece.skyline = new Set(reply.marks!.outer!.filter((_, i) => i % 3 === 0).map((i) => job.features![i]))
      far.set(j, piece)
      if (debugOn) group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'far', j))
    } else if (job.kind === 'mid') {
      const wall = geometryOf(reply.wall),
        cutout = geometryOf(reply.cutout)
      const piece: Mid = {
        group,
        cells: reply.cells!,
        wall: wall && pieces(wall, materials.wall, group),
        cutout: cutout && pieces(cutout, materials.cutout, group),
      }
      hold(piece, job.features!, [[reply.marks!.wall, wall], [reply.marks!.cutout, cutout]])
      mid.set(j, piece)
      if (debugOn) group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'mid', j))
    } else {
      const wall = geometryOf(reply.wall),
        cutout = geometryOf(reply.cutout)
      if (wall) group.add(mesh(wall, materials.wall, 'near-wall'))
      if (cutout) group.add(mesh(cutout, materials.cutout, 'near-cutout'))
      const piece = { group, j, cell }
      hold(piece, job.features!, [[reply.marks!.wall, wall], [reply.marks!.cutout, cutout]])
      near.set(j + ':' + cell, piece)
      if (debugOn) group.traverse((o) => (o as T.Mesh).isMesh && applyDebugMat(o as T.Mesh, 'near', cell))
    }
    root.add(group)
    group.updateMatrixWorld(true)
    settle([j])
  }

  function update(to: number, view: number) {
    at = to
    const FAR = farWin(),
      MID = midWin(),
      NEAR = nearWin()
    const gone: number[] = []
    for (const [j, p] of far)
      if (!within(middle(j), at, FAR, FAR[2])) {
        remove(p)
        far.delete(j)
        gone.push(j)
      }
    for (const [j, p] of mid)
      if (!within(middle(j), at, MID, MID[2])) {
        remove(p)
        mid.delete(j)
        gone.push(j)
      }
    if (gone.length) settle(gone)
    for (const [key, p] of near)
      if (skipNear() || !cellWithin(p.cell, at, NEAR[0] + CELL, NEAR[2] + CELL)) {
        remove(p)
        near.delete(key)
      }
    attachLoose()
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
    for (const e of loose.values()) if (e.group) e.group.visible = visible(e.j)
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
      // Those just outside are built again when they come within reach.
      if ((far.get(j)?.old && within(middle(j), from, FAR)) || (mid.get(j)?.old && within(middle(j), from, MID))) n++
    }
    if (!held) for (const e of loose.values()) if (e.built !== e.want) n++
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
    /**
     * The buildings of these chunks are others now (new objects for those that changed, each with an id).
     * Those are taken out of the merged pieces and stand by themselves until the chunk is built again,
     * so that a drag changes one building and not a hundred. `dragging`: more is to come.
     */
    refresh(chunks: Iterable<number>, dragging = false) {
      held = dragging
      settle(chunks)
    },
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
      for (const p of loose.values()) if (p.group?.visible) n++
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
