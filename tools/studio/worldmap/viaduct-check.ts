// The planner's notes on the pillars, shown on the map as warnings. The planner (planLine6) needs the
// road sections of the finished roads and takes about half a second, so it runs in a worker: a moment
// after the map has mounted, when the finished roads change, and 250 ms after a span or pillar
// changes. Its issues are published to the store.
import { lineToWorld } from '../../../src/roads/section.ts'
import { line6 } from '../../../src/route.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import type { OnRoad } from '../../../src/worldmap/pillars.ts'
import type { Issue } from '../../../src/worldmap/validate.ts'
import { handedOver, handovers } from '../../../src/viaductgen/yard-handover.ts'
import { planInput, yardOf } from './metro-edit'
import type { MapStore } from './store'
import type { PlanReply, PlanRequest } from './viaduct-plan.worker'
import type { HandoverSegment } from '../../../src/viaductgen/yard-handover.ts'

const EDIT_DELAY = 250
const FIRST_DELAY = 400

/** One warning for each pillar of the line, and one for all the piers of a station. */
function pillarIssues(onRoad: readonly OnRoad[]): Issue[] {
  const groups = new Map<string, OnRoad[]>()
  for (const p of onRoad) {
    const id = p.station ?? `${p.kind}@${Math.round(p.s)}@${Math.round(p.u)}`
    groups.set(id, [...(groups.get(id) ?? []), p])
  }
  return [...groups.values()].map((list) => {
    const p = list[list.length >> 1]
    const what = p.station ? `${p.station} station: ${list.length} piers stand` : `${p.kind} stands`
    return {
      level: 'warning',
      layer: 'metroPillars',
      id: `pillar@${Math.round(p.s)}`,
      msg: `${what} on the carriageway (s ${Math.round(p.s)}, x ${p.x.toFixed(1)}, z ${p.z.toFixed(1)})`,
      x: p.x,
      z: p.z,
      rings: list.map((q) => q.ring),
    }
  })
}

/** Links between drawn tracks where the viaduct carries one of them. */
function linksOnLine(store: MapStore, segments: HandoverSegment[]): Issue[] {
  if (!store.state.metroLinks.features.length) return []
  const yard = yardOf(store)
  const { gone } = handovers(segments, yard)
  return store.state.metroLinks.features.flatMap((f): Issue[] => {
    const link = yard.links.get(f.id)
    return link && handedOver(link, gone) ? [{ level: 'warning', layer: 'metroLinks', id: f.id, msg: 'on a track the viaduct carries there: not built', x: f.x, z: f.z }] : []
  })
}

export function createViaductCheck(store: MapStore, getNetwork: () => RoadNetwork) {
  /** The worker does not have the present network yet. */
  let stale = true
  let timer = 0
  let disposed = false
  /** What the last run said: how many issues, or the error. */
  let status = 'not run yet'
  const listeners = new Set<() => void>()

  const worker = new Worker(new URL('./viaduct-plan.worker.ts', import.meta.url), { type: 'module' })
  let sent = 0,
    sentLine = ''
  function run() {
    timer = 0
    if (disposed) return
    const request: PlanRequest = { id: ++sent, input: planInput(store), line: line6.data(), footbridges: store.state.footbridges.features, walls: store.state.walls.features }
    // The road sections are along the line.
    if (sentLine !== line6.sign()) stale = true
    sentLine = line6.sign()
    if (stale) request.network = getNetwork()
    stale = false
    worker.postMessage(request)
  }
  worker.onmessage = ({ data }: MessageEvent<PlanReply>) => {
    // A newer run is on its way.
    if (disposed || data.id !== sent) return
    if ('error' in data) {
      status = `the planner failed: ${data.error}`
      console.error('viaduct check', data.error)
      return
    }
    status = `${data.issues.length} notes from the planner`
    status += `, ${data.onRoad.length} pillars on the road`
    store.setExtraIssues([
      ...data.issues.map((i): Issue => {
        const at = lineToWorld(i.s)
        // A refused branch is named by its track, `:end` for the second time it leaves the line.
        const id = i.id.replace(/:end$/, '')
        return { level: 'warning', layer: id.startsWith('mt') ? 'metroTracks' : id.startsWith('ml') ? 'metroLinks' : 'metroPillars', id, msg: `${i.msg} (s ${Math.round(i.s)})`, x: at.x, z: at.z }
      }),
      ...pillarIssues(data.onRoad),
      ...data.hit.map((h): Issue => ({ level: 'warning', layer: 'footbridges', id: h.id, msg: `its deck runs into a ${h.kind}`, x: h.x, z: h.z })),
      ...data.walls.map((w): Issue => ({ level: 'warning', layer: 'walls', id: w.id, msg: 'runs onto the carriageway', x: w.x, z: w.z })),
      ...linksOnLine(store, data.segments),
    ])
    for (const fn of listeners) fn()
  }
  const schedule = (delay: number) => {
    window.clearTimeout(timer)
    timer = window.setTimeout(run, delay)
  }

  const unsubscribe = store.subscribe((change) => {
    if (change.reset || change.touched.some((t) => t.layer.startsWith('metro') || t.layer === 'footbridges' || t.layer === 'walls')) schedule(EDIT_DELAY)
  })
  schedule(FIRST_DELAY)

  return {
    get status() {
      return status
    },
    /** Calls back after each run. */
    onResult(fn: () => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /** The finished roads changed: build the road sections again and re-run. */
    networkChanged() {
      stale = true
      schedule(EDIT_DELAY)
    },
    dispose() {
      disposed = true
      window.clearTimeout(timer)
      unsubscribe()
      worker.terminate()
      store.setExtraIssues([])
    },
  }
}

export type ViaductCheck = ReturnType<typeof createViaductCheck>
