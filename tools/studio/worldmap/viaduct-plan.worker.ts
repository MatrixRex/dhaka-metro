// The viaduct planner for the World Map's checks, off the main thread: it takes about half a second.
import { createRoadSections } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { line6, type RouteData } from '../../../src/route.ts'
import { planLine6 } from '../../../src/viaductgen/plan.ts'
import { footbridgesHit, type OnRoad, type Pillar, pillarsOnRoad, stationPillars, wallsOnRoad } from '../../../src/worldmap/pillars.ts'
import type { Footbridge, Wall } from '../../../src/worldmap/types.ts'
import type { MetroPlanInput } from '../../../src/metro/plan-input.ts'
import type { HandoverSegment } from '../../../src/viaductgen/yard-handover.ts'

export type PlanRequest = { id: number; input: MetroPlanInput; line: RouteData; footbridges: Footbridge[]; walls: Wall[]; /** Only sent when the roads or the line changed. */ network?: RoadNetwork }
export type PlanReply = { id: number } & (
  | { issues: { id: string; msg: string; s: number }[]; onRoad: OnRoad[]; /** For where the line carries a drawn track. */ segments: HandoverSegment[]; hit: ReturnType<typeof footbridgesHit>; walls: ReturnType<typeof wallsOnRoad> }
  | { error: string }
)

let sections: ReturnType<typeof createRoadSections> | undefined

onmessage = ({ data }: MessageEvent<PlanRequest>) => {
  try {
    line6.set(data.line)
    if (data.network) sections = createRoadSections(data.network)
    const plan = planLine6(sections, data.input)
    const pillars: Pillar[] = plan.segments
      .flatMap((seg) => seg.plans)
      .flatMap(({ s, plan: p }): Pillar[] =>
        p.type === 'pier'
          ? [{ kind: 'pier', s, u: p.x, width: p.half * 2, length: 2.3 }]
          : p.type === 'heavy'
            ? [{ kind: 'heavy pier', s, u: (p.x0 + p.x1) / 2, width: p.x1 - p.x0, length: 3.4 }]
            : p.legs.map((u) => ({ kind: 'portal leg', s, u, width: p.a * 2, length: p.heavy ? 3.2 : 2.2 })),
      )
    const columns = [...pillars, ...stationPillars()]
    const onRoad = sections ? pillarsOnRoad(columns, sections.groundAt) : []
    const hit = footbridgesHit(columns, data.footbridges)
    const walls = sections ? wallsOnRoad(data.walls, sections.groundAt) : []
    const segments = plan.segments.map(({ start, branches }) => ({ start, ...(branches && { branches }) }))
    postMessage({ id: data.id, onRoad, hit, walls, segments, issues: plan.issues.map(({ id, msg, s }) => ({ id, msg, s })) } satisfies PlanReply)
  } catch (e) {
    postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) } satisfies PlanReply)
  }
}
