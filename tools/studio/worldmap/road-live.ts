// The finished roads of the map as edited: after a change to the roads, their nodes or the buildings
// beside them the bake's own solver runs in a worker, and the network it makes replaces the shown one.
// A road that is being dragged, or was changed again since the solve began, stays as it was shown: only
// the others are replaced (src/worldmap/hold.ts).
// Nothing is written; the game keeps the baked roads until Bake.
import { decodeRoads } from '../../../src/roads/network.ts'
import { line6 } from '../../../src/route.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { holdRoads } from '../../../src/worldmap/hold.ts'
import { affectedRoads } from '../../../src/worldmap/bend.ts'
import { changedRoad, type Stale } from '../../../src/worldmap/provisional.ts'
import { lineOf } from '../../../src/worldmap/roadedit.ts'
import { sameShape, type Trial } from '../../../src/worldmap/trial.ts'
import type { LayerName, Ring, Road } from '../../../src/worldmap/types.ts'
import type { Issue } from '../../../src/worldmap/validate.ts'
import type { MapStore } from './store'
import type { SolveReply, SolveRequest } from './road-solve.worker'

const ROAD_DELAY = 120
/** Buildings only nudge the footpaths and every road is worked out again, so that can wait. */
const GROUND_DELAY = 1500
const ROADS: ReadonlySet<LayerName> = new Set<LayerName>(['roads', 'roadNodes', 'corners', 'islands'])
const GROUND: ReadonlySet<LayerName> = new Set<LayerName>(['buildings', 'zones'])

export type RoadLiveState = {
  busy: boolean
  /** Why the roads shown are not those of the map data; '' when they are. */
  error: string
  where: { x: number; z: number } | null
  /** How long the last solve took. */
  ms: number
  /** Corners that found no crossing. */
  ignored: string[]
  /** What has an error and was left out, so that everything else is still built. */
  left: { id: string; msg: string; x: number; z: number }[]
}

export function createRoadLive(store: MapStore, on: { shown(): RoadNetwork; network(net: RoadNetwork): void; state(s: RoadLiveState): void }) {
  const worker = new Worker(new URL('./road-solve.worker.ts', import.meta.url), { type: 'module' })
  const state: RoadLiveState = { busy: false, error: '', where: null, ms: 0, ignored: [], left: [] }
  let sent = 0,
    running = false,
    again = false,
    groundStale = true,
    handOver = 0,
    sentLine = line6.sign(),
    timer = 0,
    due = Infinity
  const tell = () => on.state(state)
  /** linesNow as last worked out, until a road or a road node changes. */
  let lines: Map<string, Ring> | undefined
  /** The line of every road in the network shown, and in the solve that is running. */
  let shownLines = linesNow(),
    sentLines = shownLines
  /** The same for the roads themselves, for their widths. */
  let shownRoads = roadsNow(),
    sentRoads = shownRoads
  /** Roads changed since the last solve was sent. */
  const changed = new Set<string>()
  /** Roads that may not look as the network shown has them, for the 2D map's stand-in. */
  const dirty = new Set<string>()
  /** A road as shown now, and as the network has it, when the two differ. */
  function staleOf(id: string): Stale | null {
    const now = store.trialRoads.get(id) ?? (store.previewOf('roads', id) as Road | undefined) ?? (store.get('roads', id) as unknown as Road | undefined)
    const line = now && (store.line(now) ?? undefined),
      was = shownRoads.get(id),
      wasLine = shownLines.get(id)
    return changedRoad(was, wasLine, now, line) ? { id, was, wasLine, now, line } : null
  }
  /** All of the map data was replaced since then: what is being solved is of no use. */
  let replaced = false

  function linesNow() {
    if (lines) return lines
    const out = new Map<string, Ring>()
    for (const r of store.state.roads.features) {
      const line = lineOf(store.net, r)
      if (line) out.set(r.id, line)
    }
    return (lines = out)
  }
  function roadsNow() {
    return new Map<string, Road>(store.state.roads.features.map((r) => [r.id, r]))
  }
  /** Puts the result on the map, except for the roads in hand. */
  function show(next: RoadNetwork) {
    if (replaced) return
    const hold = new Set(changed)
    for (const p of store.previews.values()) {
      if (p.target.layer === 'roads') hold.add(p.target.id)
      else if (p.target.layer === 'roadNodes') for (const r of store.net.at(p.target.id)) hold.add(r.id)
    }
    const of = (lines: Map<string, Ring>) => [...hold].flatMap((id) => (lines.has(id) ? [lines.get(id)!] : []))
    const net = holdRoads(on.shown(), next, of(shownLines), of(sentLines))
    const lines = new Map(sentLines)
    for (const id of hold) {
      const line = shownLines.get(id)
      if (line) lines.set(id, line)
      else lines.delete(id)
    }
    const roads = new Map(sentRoads)
    for (const id of hold) {
      const road = shownRoads.get(id)
      if (road) roads.set(id, road)
      else roads.delete(id)
    }
    shownRoads = roads
    shownLines = lines
    for (const id of dirty) if (!staleOf(id)) dirty.delete(id)
    on.network(net)
  }

  function send() {
    timer = 0
    due = Infinity
    if (running) {
      again = true
      return
    }
    // One bad road does not hold up all the others: it is left out, and said to be.
    const errors = store.errors.filter((i) => ROADS.has(i.layer as LayerName) || i.layer === 'road-nodes' || GROUND.has(i.layer as LayerName))
    const wrong = (i: Issue) => i.id === '-' || i.layer === 'roadNodes' || i.layer === 'road-nodes'
    const broken = errors.find(wrong)
    if (broken) {
      state.busy = false
      state.error = `${broken.layer} ${broken.id}: ${broken.msg}`
      state.where = Number.isFinite(broken.x) ? { x: broken.x, z: broken.z } : null
      first()
      return tell()
    }
    const out = new Set(errors.map((i) => i.id))
    const sound = <L extends { features: { id: string }[] }>(layer: L): L => (layer.features.some((f) => out.has(f.id)) ? { ...layer, features: layer.features.filter((f) => !out.has(f.id)) } : layer)
    state.left = errors.filter((i) => ROADS.has(i.layer as LayerName))
    const { roadNodes, streets, areas, trees } = store.state
    const [roads, corners, islands, buildings, zones] = [sound(store.state.roads), sound(store.state.corners), sound(store.state.islands), sound(store.state.buildings), sound(store.state.zones)]
    const request: SolveRequest = { id: ++sent, roads, roadNodes, corners, islands, line: line6.data() }
    // The corridor is cut into chunks along the line: the walls stay, the worker packs them again.
    if (sentLine !== line6.sign()) request.ground = 'keep'
    sentLine = line6.sign()
    if (groundStale) {
      // The solver only wants the walls: no trees and no land cover.
      request.ground = { buildings, streets, zones, roads, roadNodes, areas: { ...areas, features: [] }, trees: { ...trees, features: [] } }
      groundStale = false
    }
    sentLines = linesNow()
    sentRoads = roadsNow()
    changed.clear()
    replaced = false
    running = state.busy = true
    tell()
    worker.postMessage(request)
  }
  function schedule(delay: number) {
    const at = performance.now() + delay
    // A later, slower change does not hold up an earlier road edit.
    if (timer && due <= at && delay !== ROAD_DELAY) return
    window.clearTimeout(timer)
    due = at
    timer = window.setTimeout(send, delay)
    if (!state.busy) {
      state.busy = true
      tell()
    }
  }

  let first!: () => void
  const ready = new Promise<void>((resolve) => (first = resolve))
  worker.onmessage = ({ data }: MessageEvent<SolveReply>) => {
    if (!('raw' in data)) return take(data)
    const net = decodeRoads(data.raw.buffer as ArrayBuffer)
    // Showing it hands it on to the 3D view: not in the task that decoded it.
    handOver = window.setTimeout(() => take(data, net))
  }
  function take(data: SolveReply, net?: RoadNetwork) {
    running = false
    state.ms = data.ms
    if ('raw' in data) {
      state.error = ''
      state.where = null
      state.ignored = data.ignored
      show(net!)
    } else {
      state.error = data.error
      state.where = data.where?.[0] ?? null
    }
    state.busy = again || timer !== 0
    if (again) {
      again = false
      send()
    }
    tell()
    first()
  }
  worker.onerror = (e) => {
    running = false
    state.busy = false
    state.error = e.message || 'The road solver stopped.'
    tell()
    first()
  }

  const unsubscribe = store.subscribe((c) => {
    if (c.reset || c.touched.some((t) => t.layer === 'roads' || t.layer === 'roadNodes')) lines = undefined
    const ground = c.reset || c.touched.some((t) => GROUND.has(t.layer))
    if (ground) groundStale = true
    if (c.reset) {
      replaced = true
      for (const id of shownLines.keys()) dirty.add(id)
      for (const r of store.state.roads.features) dirty.add(r.id)
    }
    else if (!store.previewCount)
      for (const t of c.touched) {
        if (t.layer === 'roads') changed.add(t.id)
        else if (t.layer === 'roadNodes') for (const r of store.net.at(t.id)) changed.add(r.id)
      }
    if (!store.previewCount) {
      // A bend reads its neighbours, so lines near a changed point or road change too.
      const nodes: string[] = []
      for (const t of c.touched) {
        if (t.layer === 'roadNodes') nodes.push(t.id)
        else if (t.layer === 'roads') {
          dirty.add(t.id)
          for (const r of [shownRoads.get(t.id), store.net.road(t.id)]) if (r) nodes.push(r.a, r.b)
        }
      }
      for (const id of affectedRoads(store.net, nodes)) dirty.add(id)
    }
    if (c.reset || c.touched.some((t) => ROADS.has(t.layer) && !store.previewCount)) schedule(ROAD_DELAY)
    else if (ground && !store.previewCount) schedule(GROUND_DELAY)
    // The line was moved.
    else if (!store.previewCount && line6.sign() !== sentLine) schedule(ROAD_DELAY)
  })
  // Once at the start: the map data may be ahead of the last bake.
  schedule(0)

  return {
    state,
    /** The first roads were worked out, or could not be. */
    ready,
    /** The roads that are not where or as wide as the network shown has them: being edited, or not solved yet. */
    stale(): Stale[] {
      const ids = new Set(dirty)
      for (const p of store.previews.values()) if (p.target.layer === 'roads') ids.add(p.target.id)
      for (const id of store.trialRoads.keys()) ids.add(id)
      return [...ids].sort().flatMap((id) => staleOf(id) ?? [])
    },
    /** Roads whose widths are not those of the network shown: a slider is moving, or the solver is still at it. */
    trials(): Trial[] {
      const out: Trial[] = []
      for (const r of store.state.roads.features) {
        const now = store.trialRoads.get(r.id) ?? r,
          was = shownRoads.get(r.id),
          line = shownLines.get(r.id)
        if (was && line && was !== now && !sameShape(was, now)) out.push({ line, was, now })
      }
      return out
    },
    dispose() {
      window.clearTimeout(timer)
      window.clearTimeout(handOver)
      unsubscribe()
      worker.terminate()
    },
  }
}

export type RoadLive = ReturnType<typeof createRoadLive>
