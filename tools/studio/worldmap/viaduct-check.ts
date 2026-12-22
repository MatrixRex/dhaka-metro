// The planner's notes on the viaduct sections, shown on the map as warnings. The planner (planLine6)
// needs the road sections of the baked roads, which take about a second to build, so they are built
// once a moment after the map has mounted and again when a bake changes the roads. The plan is run
// again 250 ms after a section changes and publishes its sectionIssues to the store.
import { createRoadSections, lineToWorld } from '../../../src/roads/section.ts'
import type { RoadSections } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { planLine6 } from '../../../src/viaductgen/plan.ts'
import type { Issue } from '../../../src/worldmap/validate.ts'
import { sectionAt } from '../../../src/worldmap/viaduct.ts'
import type { MapStore } from './store'

const EDIT_DELAY = 250
const FIRST_DELAY = 400

export function createViaductCheck(store: MapStore, getNetwork: () => RoadNetwork) {
  let sections: RoadSections | null = null
  let timer = 0
  let disposed = false
  /** What the last run said: how many issues, or the error. */
  let status = 'not run yet'
  /** Per section of the last run: the supports that stand in it and how many are the type it asks for. */
  let counts = new Map<string, { supports: number; asMarked: number }>()
  const listeners = new Set<() => void>()

  function run() {
    timer = 0
    if (disposed) return
    try {
      sections ??= createRoadSections(getNetwork())
      const marks = store.state.viaductSections.features.filter((f) => Number.isFinite(f.start) && Number.isFinite(f.end) && f.start < f.end)
      const plan = planLine6(sections, marks)
      const list: Issue[] = plan.sectionIssues.map((i) => {
        const at = lineToWorld(i.s)
        return { level: 'warning', layer: 'viaductSections', id: i.id, msg: `${i.msg} (s ${Math.round(i.s)})`, x: at.x, z: at.z }
      })
      const next = new Map<string, { supports: number; asMarked: number }>()
      for (const seg of plan.segments)
        for (const p of seg.plans) {
          const m = sectionAt(marks, p.s)
          if (!m) continue
          const c = next.get(m.id) ?? { supports: 0, asMarked: 0 }
          c.supports++
          if (m.type !== 'bridge' && (p.plan.type === m.type || (m.type === 'heavy' && p.kind === 'heavy'))) c.asMarked++
          next.set(m.id, c)
        }
      counts = next
      status = `${list.length} notes from the planner`
      store.setExtraIssues(list)
      for (const fn of listeners) fn()
    } catch (err) {
      status = `the planner failed: ${err instanceof Error ? err.message : String(err)}`
      console.error('viaduct check', err)
    }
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
    /** A bake changed the roads: build the road sections again and re-run. */
    networkChanged() {
      sections = null
      schedule(EDIT_DELAY)
    },
    dispose() {
      disposed = true
      window.clearTimeout(timer)
      unsubscribe()
      store.setExtraIssues([])
    },
  }
}

export type ViaductCheck = ReturnType<typeof createViaductCheck>
