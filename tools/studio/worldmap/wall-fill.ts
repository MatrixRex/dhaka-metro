// The World Map's bulk wall commands: Fill walls (along every plot line near the line), Clear generated
// walls, and Wall around selection (O). Each is one undoable step; the geometry is src/worldmap/wallfill.ts.
// The viaduct's pillar footprints, which the walls keep clear of, come from the planner on the baked roads
// and are kept until the roads or the viaduct sections change.
import { createRoadSections, lineToWorld } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { planLine6 } from '../../../src/viaductgen/plan.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Ring, WallType } from '../../../src/worldmap/types.ts'
import { WALL_TYPES } from '../../../src/worldmap/types.ts'
import { clearEdits, fillEdits, fillWalls, makeRoadDistance, wallAround } from '../../../src/worldmap/wallfill.ts'
import type { FillReport, Obstacle } from '../../../src/worldmap/wallfill.ts'
import type { Edit, MapStore } from './store'

const km = (m: number) => (m / 1000).toFixed(2)

/** "added 412 walls, 18.3 km: plastered-concrete 300 (12.1 km), ..." */
export function describeFill(report: FillReport, added: number, removed: number, kept: number): string {
  const types = WALL_TYPES.filter((t) => report.byType[t])
    .map((t) => `${t} ${report.byType[t].walls} (${km(report.byType[t].metres)} km)`)
    .join(', ')
  return (
    `Fill walls: ${report.walls} walls, ${km(report.metres)} km, ${report.gates} gates` +
    (types ? ` · ${types}` : '') +
    ` · ${added} added, ${removed} removed, ${kept} unchanged · ${report.ms} ms`
  )
}

export function createWallFill(store: MapStore, getNetwork: () => RoadNetwork) {
  let pillars: { network: RoadNetwork; marks: string; list: Obstacle[] } | null = null

  /** The pillar footprints of the planned viaduct as round keep-outs. */
  function pillarObstacles(): Obstacle[] {
    const network = getNetwork()
    const marks = store.state.viaductSections.features.filter((f) => Number.isFinite(f.start) && Number.isFinite(f.end) && f.start < f.end)
    const key = JSON.stringify(marks)
    if (pillars && pillars.network === network && pillars.marks === key) return pillars.list
    const plan = planLine6(createRoadSections(network), marks)
    const list = plan.footprints.map((f) => {
      const p = lineToWorld(f.s, f.u)
      return { x: p.x, z: p.z, r: Math.hypot(f.width, f.length) / 2 + 0.6 }
    })
    pillars = { network, marks: key, list }
    return list
  }

  return {
    /** Replaces the generated walls with a fresh fill; returns the message for the note. */
    fill(): string {
      const { walls, report } = fillWalls(store.state, getNetwork(), { obstacles: pillarObstacles() })
      const edits = fillEdits(store.state, walls, () => store.newId('walls'))
      const removed = edits.filter((e) => !e.after).length
      const added = edits.length - removed
      const kept = walls.length - added
      console.info('[worldmap] fill walls', report)
      if (!edits.length) return describeFill(report, 0, 0, kept) + ' · nothing changed'
      store.commit(`Fill walls (${added} added, ${removed} removed)`, edits as Edit[], { keepGen: true })
      return describeFill(report, added, removed, kept)
    },
    /** Deletes every generated wall. */
    clear(): string {
      const edits = clearEdits(store.state)
      if (!edits.length) return 'No generated walls to clear.'
      store.commit(`Clear ${edits.length} generated walls`, edits as Edit[], { keepGen: true })
      return `Cleared ${edits.length} generated walls (hand-drawn and edited walls are kept).`
    },
    /**
     * A closed wall round each selected building, area or zone. type: the wall type to use, or 'auto'
     * to take it from the land (green and water: brick with railing, bare and scrub: chain-link, the
     * rest plastered).
     */
    around(selection: readonly Target[], type: WallType | 'auto' = 'auto'): string {
      const roadDistance = makeRoadDistance(getNetwork())
      const edits: Edit[] = []
      let skipped = 0
      for (const t of selection) {
        const f = store.get(t.layer, t.id) as Record<string, any> | undefined
        let target: { kind: any; ring: Ring } | null = null
        if (t.layer === 'buildings' && f?.rings?.[0]) target = { kind: 'built', ring: f.rings[0] }
        else if (t.layer === 'zones' && f?.ring) target = { kind: 'built', ring: f.ring }
        else if (t.layer === 'areas' && f?.rings?.[0]) target = { kind: f.kind, ring: f.rings[0] }
        if (!target) {
          skipped++
          continue
        }
        const id = store.newId('walls')
        const seed = Number(/(\d+)$/.exec(id)?.[1]) || 1
        const wall = wallAround(target, roadDistance, seed, type === 'auto' ? undefined : type)
        if (!wall) {
          skipped++
          continue
        }
        edits.push({ layer: 'walls', id, after: { id, ...wall } })
      }
      if (!edits.length) return 'Wall around: select buildings, areas or zones first.'
      store.commit(edits.length === 1 ? `Wall around ${selection[0].id}` : `Wall around ${edits.length} features`, edits)
      const issues = edits.flatMap((e) => store.issuesFor(e.id))
      return (
        `Wall around: ${edits.length} ${edits.length === 1 ? 'wall' : 'walls'}${skipped ? `, ${skipped} skipped` : ''}.` +
        (issues.length ? ` ${issues.length} ${issues.length === 1 ? 'issue' : 'issues'}: ${issues[0].msg}${issues[0].level === 'warning' ? ' (warning)' : ''}` : '')
      )
    },
  }
}

export type WallFill = ReturnType<typeof createWallFill>
