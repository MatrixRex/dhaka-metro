// The viaduct section tool (M): mark a stretch of the viaduct with the kind of support the planner should
// use there. In a type mode (Pier, Portal, Heavy, Bridge) two clicks on the track paint a section over
// whatever is there; in Split mode one click cuts the section under it in two. The ends snap to station
// edges and to other boundaries, otherwise to whole metres (tenths with Alt). Press M again to change mode.
import { nearTrack } from '../../../src/worldmap/layout.ts'
import { EDGE, MIN_SECTION, BRIDGE_RANGE, sectionAt, stationRanges, paintSection, splitSection } from '../../../src/worldmap/viaduct.ts'
import type { EditResult } from '../../../src/worldmap/viaduct.ts'
import type { ViaductSection, ViaductType } from '../../../src/worldmap/types.ts'
import { VIADUCT_SECTION_TYPE } from './factory'
import type { FeatureType } from './factory'
import { PALETTE } from './palette'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { EditorTool, SnapState } from './toolbox'
import { TYPE_LABEL, bandPath, centreAt, snapChainage, tickPath } from './viaduct-draw'
import type { ChainageSnap } from './viaduct-draw'
import type { WorldMapView } from './view'

type Mode = ViaductType | 'split'
const MODES: { id: Mode; label: string }[] = [
  { id: 'pier', label: 'Pier' },
  { id: 'portal', label: 'Portal' },
  { id: 'heavy', label: 'Heavy' },
  { id: 'bridge', label: 'Bridge' },
  { id: 'split', label: 'Split' },
]

/** The next free section id number: ids are never reused, so skip any that are taken. */
export function nextSectionNumber(store: MapStore): number {
  let n = store.state.viaductSections.nextId
  while (store.get('viaductSections', 'v' + n)) n++
  return n
}

/** Commits the edits of a paint or split as one step and uses up the ids it took; false when nothing changed. */
export function commitSections(store: MapStore, label: string, res: EditResult): boolean {
  if (!res.edits.length) return false
  // Before the commit, so that the checks see the new ids as taken.
  const file = store.state.viaductSections
  file.nextId = Math.max(file.nextId, res.nextId)
  return store.commit(label, res.edits)
}

/** The first station that a range of chainage touches, or null. */
export function stationIn(a: number, b: number): [number, number] | null {
  const lo = Math.min(a, b),
    hi = Math.max(a, b)
  return stationRanges().find(([s0, s1]) => Math.min(hi, s1) - Math.max(lo, s0) > EDGE) ?? null
}

/** The station that chainage s is inside (its edges are outside), or null. */
export function stationAt(s: number): [number, number] | null {
  return stationRanges().find(([a, b]) => s > a + EDGE && s < b - EDGE) ?? null
}

export type ViaductToolEnv = {
  view: WorldMapView
  store: MapStore
  select: SelectTool
  snap: SnapState
  blocked(type: FeatureType): string
  say(text: string, bad?: boolean): void
}

export function createViaductTool(env: ViaductToolEnv): EditorTool {
  const { view, store } = env
  let mode: Mode = 'pier'
  let first: ChainageSnap | null = null
  let hover: ChainageSnap | null = null
  const list = (): readonly ViaductSection[] => store.state.viaductSections.features

  /** The chainage under the pointer after snapping, or null when the pointer is not on the track (within 25 m, or 12 px). */
  const snapped = (at: { x: number; z: number }, ev: { altKey: boolean }): ChainageSnap | null => {
    const near = nearTrack(at.x, at.z)
    if (near.d > Math.max(25, 12 / view.cam.scale)) return null
    return snapChainage(near.s, view.cam.scale, ev.altKey, env.snap.on && !ev.altKey, list())
  }

  function paint(type: ViaductType, a: number, b: number) {
    const lo = Math.min(a, b),
      hi = Math.max(a, b)
    if (stationIn(lo, hi)) return void env.say('A section cannot cross a station: click inside one stretch between stations.', true)
    if (hi - lo < MIN_SECTION - 1e-9) return void env.say(`A section is at least ${MIN_SECTION} m long.`, true)
    if (type === 'bridge' && (hi - lo < BRIDGE_RANGE[0] - 1e-9 || hi - lo > BRIDGE_RANGE[1] + 1e-9))
      return void env.say(`A bridge is ${BRIDGE_RANGE[0]}-${BRIDGE_RANGE[1]} m long; this is ${(hi - lo).toFixed(1)} m.`, true)
    const res = paintSection(list(), type, lo, hi, nextSectionNumber(store))
    if (!res.edits.length) return void env.say('The two clicks are not in one stretch between stations.', true)
    // The painted section is the last edit.
    const made = res.edits[res.edits.length - 1]
    const label = `Paint ${type} ${lo.toFixed(1)}-${hi.toFixed(1)}`
    env.select.cancel()
    if (!commitSections(store, label, res) || !made) return
    env.select.select({ layer: 'viaductSections', id: made.id })
    const own = store.issuesFor(made.id)
    env.say(`${label} (${made.id}).` + (own.length ? '\n' + own.slice(0, 3).map((i) => `${i.level}: ${i.msg}`).join('\n') : ''), own.some((i) => i.level === 'error'))
  }

  function split(s: number) {
    const f = sectionAt(list(), s)
    if (!f || s < f.start || s > f.end) return void env.say('Click on a section to cut it.', true)
    if (f.type === 'bridge') return void env.say('A bridge cannot be split: its length is fixed (40-120 m).', true)
    const res = splitSection(list(), f.id, s, nextSectionNumber(store))
    if (!res.edits.length) return void env.say(`Each part must be at least ${MIN_SECTION} m: cut further from the ends.`, true)
    const label = `Split ${f.id} at ${s.toFixed(1)}`
    env.select.cancel()
    if (!commitSections(store, label, res)) return
    const tail = res.edits.find((e) => e.after && e.id !== f.id)
    if (tail) env.select.select({ layer: 'viaductSections', id: tail.id })
    env.say(`${label}: ${f.id} ${f.start.toFixed(1)}-${s.toFixed(1)} and ${tail?.id} ${s.toFixed(1)}-${f.end.toFixed(1)}.`)
  }

  const tool: EditorTool = {
    id: 'viaduct',
    label: 'Viaduct',
    key: 'm',
    cursor: 'crosshair',
    modes: MODES,
    get mode() {
      return mode
    },
    setMode(id: string) {
      mode = (MODES.find((m) => m.id === id)?.id ?? 'pier') as Mode
      first = null
      view.redraw()
    },
    keyDown(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return false
      const k = e.key.toLowerCase()
      if (k === 'm' && !e.shiftKey) {
        const at = MODES.findIndex((m) => m.id === mode)
        this.setMode!(MODES[(at + 1) % MODES.length].id)
        return true
      }
      if (k === 'escape' && first) {
        first = null
        view.redraw()
        return true
      }
      return false
    },
    pointerDown(at, ev) {
      const why = env.blocked(VIADUCT_SECTION_TYPE)
      if (why) return void env.say(why, true)
      const s = snapped(at, ev)
      if (!s) return void env.say('Click on the track.', true)
      if (mode === 'split') return void split(s.s)
      if (!first) {
        if (stationAt(s.s)) return void env.say('That is inside a station: start the section outside it (station edges snap).', true)
        first = s
        view.redraw()
        return
      }
      const a = first.s
      paint(mode, a, s.s)
      first = null
      view.redraw()
    },
    pointerMove(at, ev) {
      hover = snapped(at, ev)
      view.redraw()
    },
    overlay(g) {
      if (!hover) return
      const { ctx } = g
      const colour = mode === 'split' ? '#ffffff' : PALETTE.section[mode].stroke
      if (first && mode !== 'split') {
        const lo = Math.min(first.s, hover.s),
          hi = Math.max(first.s, hover.s)
        if (hi - lo > 0.05) {
          const path = new Path2D()
          bandPath(path, lo, hi)
          const bad = stationIn(lo, hi) !== null || hi - lo < MIN_SECTION
          ctx.fillStyle = PALETTE.section[mode].fill
          ctx.fill(path)
          ctx.lineWidth = 4.5 * g.px
          ctx.strokeStyle = 'rgba(10,12,15,0.85)'
          ctx.stroke(path)
          ctx.lineWidth = 2 * g.px
          ctx.strokeStyle = bad ? PALETTE.issueError.stroke : colour
          ctx.setLineDash([6 * g.px, 4 * g.px])
          ctx.stroke(path)
          ctx.setLineDash([])
          const m = centreAt((lo + hi) / 2)
          g.label(`${TYPE_LABEL[mode as ViaductType]} ${(hi - lo).toFixed(1)} m${stationIn(lo, hi) ? ' (crosses a station)' : hi - lo < MIN_SECTION ? ` (under ${MIN_SECTION} m)` : ''}`, m.x, m.z, { dy: -16, size: 11, fill: bad ? PALETTE.issueError.stroke : '#ffe08a' })
        }
      }
      for (const point of first && mode !== 'split' ? [first, hover] : [hover]) {
        const tick = new Path2D()
        tickPath(tick, point.s, 7)
        ctx.lineWidth = 4.5 * g.px
        ctx.strokeStyle = 'rgba(10,12,15,0.85)'
        ctx.stroke(tick)
        ctx.lineWidth = 2 * g.px
        ctx.strokeStyle = point.kind === 'station' ? PALETTE.snap.vertex : point.kind === 'boundary' ? PALETTE.snap.edge : colour
        ctx.stroke(tick)
      }
      const p = centreAt(hover.s)
      const f = mode === 'split' ? sectionAt(list(), hover.s) : null
      g.label(
        `s ${hover.s.toFixed(1)}${hover.kind === 'station' ? ' (station edge)' : hover.kind === 'boundary' ? ' (boundary)' : ''}${mode === 'split' ? (f ? (f.type === 'bridge' ? ': a bridge cannot be split' : `: cut ${f.id}`) : ': no section here') : ''}`,
        p.x,
        p.z,
        { dy: 18, size: 11, fill: '#ffe08a' },
      )
    },
    activate() {
      first = null
      hover = null
    },
    deactivate() {
      first = null
      hover = null
      view.redraw()
    },
    hint: () =>
      mode === 'split'
        ? 'Split: click a section to cut it in two. M changes mode.'
        : first
          ? `${TYPE_LABEL[mode as ViaductType]}: click the other end of the section. Esc cancels the first click.`
          : `${TYPE_LABEL[mode as ViaductType]}: click the start of the section on the track, then its end. M changes mode.`,
    help: [
      'Pier, Portal, Heavy, Bridge: click the start of a stretch on the track, then its end. The band is painted over whatever sections are there (trimmed, split or replaced).',
      'A section stays between two stations, is at least 10 m long, and a bridge is 40-120 m. A bridge is not built yet: it is saved, and the planner keeps automatic supports and says so.',
      'Split: one click cuts the section under the pointer into two of the same type (not a bridge).',
      'Ends snap to station edges and to other boundaries; otherwise to whole metres. Hold Alt for tenths of a metre with no snapping; N turns snapping off.',
      'Press M again, or use the buttons, to change mode. Esc cancels the first click, then leaves the tool.',
      'Drag the white squares at the ends of a section with Select to move a boundary. Delete leaves a gap: the planner then places supports itself and a warning says so.',
    ],
  }
  return tool
}
