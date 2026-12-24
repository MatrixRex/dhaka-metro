// The viaduct planner for the World Map's checks, off the main thread: it takes about half a second.
import { createRoadSections } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { planLine6 } from '../../../src/viaductgen/plan.ts'
import { sectionAt } from '../../../src/worldmap/viaduct.ts'
import type { ViaductSection } from '../../../src/worldmap/types.ts'

export type PlanRequest = { id: number; marks: ViaductSection[]; /** Only sent when the roads changed. */ network?: RoadNetwork }
export type PlanReply = { id: number } & (
  | { issues: { id: string; msg: string; s: number }[]; counts: [string, { supports: number; asMarked: number }][] }
  | { error: string }
)

let sections: ReturnType<typeof createRoadSections> | undefined

onmessage = ({ data }: MessageEvent<PlanRequest>) => {
  try {
    if (data.network) sections = createRoadSections(data.network)
    const { marks } = data
    const plan = planLine6(sections, marks)
    const counts = new Map<string, { supports: number; asMarked: number }>()
    for (const seg of plan.segments)
      for (const p of seg.plans) {
        const m = sectionAt(marks, p.s)
        if (!m) continue
        const c = counts.get(m.id) ?? { supports: 0, asMarked: 0 }
        c.supports++
        if (m.type !== 'bridge' && (p.plan.type === m.type || (m.type === 'heavy' && p.kind === 'heavy'))) c.asMarked++
        counts.set(m.id, c)
      }
    postMessage({ id: data.id, issues: plan.sectionIssues.map(({ id, msg, s }) => ({ id, msg, s })), counts: [...counts] } satisfies PlanReply)
  } catch (e) {
    postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) } satisfies PlanReply)
  }
}
