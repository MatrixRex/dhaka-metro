// The planner's notes on the viaduct sections, shown on the map as warnings. The planner (planLine6)
// needs the road sections of the finished roads and takes about half a second, so it runs in a worker:
// a moment after the map has mounted, when the finished roads change, and 250 ms after a section
// changes. Its sectionIssues are published to the store.
import { lineToWorld } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import type { OnRoad } from '../../../src/worldmap/pillars.ts'
import type { Issue } from '../../../src/worldmap/validate.ts'
import type { MapStore } from './store'
import type { PlanReply, PlanRequest } from './viaduct-plan.worker'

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
      layer: 'viaductSections',
      id: `pillar@${Math.round(p.s)}`,
      msg: `${what} on the carriageway (s ${Math.round(p.s)}, x ${p.x.toFixed(1)}, z ${p.z.toFixed(1)})`,
      x: p.x,
      z: p.z,
      rings: list.map((q) => q.ring),
    }
  })
}

export function createViaductCheck(store: MapStore, getNetwork: () => RoadNetwork) {
  /** The worker does not have the present network yet. */
  let stale = true
  let timer = 0
  let disposed = false
  /** What the last run said: how many issues, or the error. */
  let status = 'not run yet'
  /** Per section of the last run: the supports that stand in it and how many are the type it asks for. */
  let counts = new Map<string, { supports: number; asMarked: number }>()
  const listeners = new Set<() => void>()

  const worker = new Worker(new URL('./viaduct-plan.worker.ts', import.meta.url), { type: 'module' })
  let sent = 0
  function run() {
    timer = 0
    if (disposed) return
    const marks = store.state.viaductSections.features.filter((f) => Number.isFinite(f.start) && Number.isFinite(f.end) && f.start < f.end)
    const request: PlanRequest = { id: ++sent, marks }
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
    counts = new Map(data.counts)
    status = `${data.issues.length} notes from the planner`
    status += `, ${data.onRoad.length} pillars on the road`
    store.setExtraIssues([
      ...data.issues.map((i): Issue => {
        const at = lineToWorld(i.s)
        return { level: 'warning', layer: 'viaductSections', id: i.id, msg: `${i.msg} (s ${Math.round(i.s)})`, x: at.x, z: at.z }
      }),
      ...pillarIssues(data.onRoad),
    ])
    for (const fn of listeners) fn()
  }
  const schedule = (delay: number) => {
    window.clearTimeout(timer)
    timer = window.setTimeout(run, delay)
  }

  const unsubscribe = store.subscribe((change) => {
    if (change.reset || change.touched.some((t) => t.layer === 'viaductSections')) schedule(EDIT_DELAY)
  })
  schedule(FIRST_DELAY)

  return {
    get status() {
      return status
    },
    /** The supports in a section and how many are as marked, from the last run; null before the first run or for a section added since. */
    supportsOf(id: string) {
      return status === 'not run yet' ? null : (counts.get(id) ?? null)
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
