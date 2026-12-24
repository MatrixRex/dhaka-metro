// The finished roads of the map as edited: after a change to the roads, their nodes or the buildings
// beside them the bake's own solver runs in a worker, and the network it makes replaces the shown one.
// A road that is being dragged, or was changed again since the solve began, stays as it was shown: only
// the others are replaced (src/worldmap/hold.ts).
// Nothing is written; the game keeps the baked roads until Bake.
import { decodeRoads } from '../../../src/roads/network.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { holdRoads } from '../../../src/worldmap/hold.ts'
import { lineOf } from '../../../src/worldmap/roadedit.ts'
import type { LayerName, Ring } from '../../../src/worldmap/types.ts'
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
}

export function createRoadLive(store: MapStore, on: { shown(): RoadNetwork; network(net: RoadNetwork): void; state(s: RoadLiveState): void }) {
  const worker = new Worker(new URL('./road-solve.worker.ts', import.meta.url), { type: 'module' })
  const state: RoadLiveState = { busy: false, error: '', where: null, ms: 0, ignored: [] }
  let sent = 0,
    running = false,
    again = false,
    groundStale = true,
    timer = 0,
    due = Infinity
  const tell = () => on.state(state)
  /** The line of every road in the network shown, and in the solve that is running. */
  let shownLines = linesNow(),
    sentLines = shownLines
  /** Roads changed since the last solve was sent. */
  const changed = new Set<string>()
  /** All of the map data was replaced since then: what is being solved is of no use. */
  let replaced = false

  function linesNow() {
    const out = new Map<string, Ring>()
    for (const r of store.state.roads.features) {
      const line = lineOf(store.net, r)
      if (line) out.set(r.id, line)
    }
    return out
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
    shownLines = lines
    on.network(net)
  }

  function send() {
    timer = 0
    due = Infinity
    if (running) {
      again = true
      return
    }
    const broken = store.errors.find((i) => ROADS.has(i.layer as LayerName) || i.layer === 'road-nodes' || (groundStale && GROUND.has(i.layer as LayerName)))
    if (broken) {
      state.busy = false
      state.error = `${broken.layer} ${broken.id}: ${broken.msg}`
      state.where = Number.isFinite(broken.x) ? { x: broken.x, z: broken.z } : null
      return tell()
    }
    const { roads, roadNodes, corners, islands, buildings, streets, areas, trees, zones } = store.state
    const request: SolveRequest = { id: ++sent, roads, roadNodes, corners, islands }
    if (groundStale) {
      // The solver only wants the walls: no trees and no land cover.
      request.ground = { buildings, streets, zones, roads, roadNodes, areas: { ...areas, features: [] }, trees: { ...trees, features: [] } }
      groundStale = false
    }
    sentLines = linesNow()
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

  worker.onmessage = ({ data }: MessageEvent<SolveReply>) => {
    running = false
    state.ms = data.ms
    if ('raw' in data) {
      state.error = ''
      state.where = null
      state.ignored = data.ignored
      show(decodeRoads(data.raw.buffer as ArrayBuffer))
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
  }
  worker.onerror = (e) => {
    running = false
    state.busy = false
    state.error = e.message || 'The road solver stopped.'
    tell()
  }

  const unsubscribe = store.subscribe((c) => {
    const ground = c.reset || c.touched.some((t) => GROUND.has(t.layer))
    if (ground) groundStale = true
    if (c.reset) replaced = true
    else if (!store.previewCount)
      for (const t of c.touched) {
        if (t.layer === 'roads') changed.add(t.id)
        else if (t.layer === 'roadNodes') for (const r of store.net.at(t.id)) changed.add(r.id)
      }
    if (c.reset || c.touched.some((t) => ROADS.has(t.layer) && !store.previewCount)) schedule(ROAD_DELAY)
    else if (ground && !store.previewCount) schedule(GROUND_DELAY)
  })
  // Once at the start: the map data may be ahead of the last bake, and it warms the cache.
  schedule(ROAD_DELAY)

  return {
    state,
    dispose() {
      window.clearTimeout(timer)
      unsubscribe()
      worker.terminate()
    },
  }
}

export type RoadLive = ReturnType<typeof createRoadLive>
