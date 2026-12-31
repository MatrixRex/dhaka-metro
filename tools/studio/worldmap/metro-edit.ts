import { layYard, type Yard } from '../../../src/metro/yard.ts'
// The World Map's side of editing pillars and spans (src/metro/edit.ts): the metro layers as they are
// stored or as a drag shows them, what a point of the map picks, the outlines of a selection, and the
// steps that are committed.
import { arcOf, geometryOf, movePart, movePillar, newPillar, pillarParts, placeOf, relaySpan, retype, SPACING, type Frame, type MetroData, type NewPillar, type PillarPart, type PillarType } from '../../../src/metro/edit.ts'
import { branchTracks, planLinks } from '../../../src/metro/branch-input.ts'
import { lineSpreads, metroGeometry, metroPlanInput, type MetroGeometry, type MetroPlanInput } from '../../../src/metro/plan-input.ts'
import { cut, extended, followLine, heightOf, removed, setHeights, slope, type Line } from '../../../src/metro/line-edit.ts'
import { chainPoints } from '../../../src/metro/line.ts'
import { frameAt, nearest } from '../../../src/metro/spline.ts'
import { PILLAR_FROM } from '../../../src/metro/height.ts'
import { editStation, stationArc, type StationEdit } from '../../../src/metro/station-edit.ts'
import { halfOf } from '../../../src/stationsite.ts'
import { DEFAULT_SPLIT } from '../../../src/metro/running.ts'
import { TRACK } from '../../../src/metro/spread.ts'
import { EXIT_LETTERS, LANDING, STAIR_X, footprint, kitEntrances, snapAlong } from '../../../src/stationgen/entrance-shape.ts'
import { dimsFor } from '../../../src/stationgen/types.ts'
import { createRoadSections, type RoadSections } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { line6 } from '../../../src/route.ts'
import { planLine6 } from '../../../src/viaductgen/plan.ts'
import { METRO_LIMITS, type MetroEntrance, type MetroPillar, type MetroSpan, type MetroStation, type Ring } from '../../../src/worldmap/types.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Edit, MapStore } from './store'
import type { Point } from './view'

/** Half the width of the deck: a span is picked and outlined there. */
export const DECK_HALF = 5.1
export const TYPE_NAME: Record<PillarType, string> = { pier: 'Pier', portal: 'Portal', heavy: 'Heavy', L: 'L pillar' }

/** A pillar that a drag takes away is previewed with this. */
type Previewed = MetroPillar & { gone?: boolean }

/** The pillars with what a drag does to them: moved, added and taken away. */
function shownPillars(store: MapStore): MetroPillar[] {
  const added = [...store.previews.values()].filter((p) => p.target.layer === 'metroPillars' && !store.get('metroPillars', p.target.id))
  return [...store.state.metroPillars.features.map((p) => (store.previewOf('metroPillars', p.id) as Previewed | undefined) ?? p), ...added.map((p) => p.feature as unknown as Previewed)].filter((p: Previewed) => !p.gone)
}

const yards = new WeakMap<MapStore, { saved?: { of: string; yard: Yard }; shown?: { of: string; yard: Yard } }>()
/** The drawn tracks laid; `shown`: as a drag has them now. The same object until a track changes. */
export function yardOf(store: MapStore, shown = false): Yard {
  let held = yards.get(store)
  if (!held) yards.set(store, (held = {}))
  // Only a dragged track is laid anew: a drag of the line would work its whole curve out at every step.
  const which = shown && [...store.previews.values()].some((p) => p.target.layer === 'metroTracks' || p.target.layer === 'metroLinks') ? 'shown' : 'saved'
  const of = which === 'shown' ? `${store.trackRev} ${store.previewRev}` : `${store.trackRev}`
  if (held[which]?.of === of) return held[which].yard
  const { features, line, links, ports } = which === 'shown' ? store.shownTracks() : { features: store.state.metroTracks.features, line: store.trackLine(), links: store.state.metroLinks.features, ports: store.trackPorts() }
  const yard = layYard(features, held[which]?.yard ?? held.saved?.yard, line, which === 'shown', links, ports)
  held[which] = { of, yard }
  return yard
}

export const shownStation = (store: MapStore, id: string) => (store.previewOf('metroStations', id) ?? store.get('metroStations', id)) as MetroStation | undefined

/** The layers the pillars are worked out from; `shown`: the pillars as a drag has them now. */
export function metroData(store: MapStore, shown = false): MetroData {
  const { metroPoints, metroSpans, metroStations, metroPillars } = store.state
  return {
    points: metroPoints.features,
    spans: metroSpans.features,
    stations: metroStations.features,
    pillars: shown && store.previewCount ? shownPillars(store) : metroPillars.features,
  }
}

const inputs = new WeakMap<MapStore, { rev: number; input: MetroPlanInput }>()

export function planInput(store: MapStore, shown = false): MetroPlanInput {
  // What a drag shows is worked out anew each time.
  if (store.previewCount) return workedOut(store, shown)
  let held = inputs.get(store)
  if (held?.rev !== store.metroRev) inputs.set(store, (held = { rev: store.metroRev, input: workedOut(store, shown) }))
  return held.input
}

function workedOut(store: MapStore, shown: boolean): MetroPlanInput {
  const d = metroData(store, shown)
  const input = metroPlanInput(d.points, d.spans, d.stations, d.pillars)
  const drawn = store.state.metroTracks.features.length || store.state.metroLinks.features.length || (shown && store.previewCount)
  if (!d.points.length || !d.stations.length || !drawn) return input
  const yard = yardOf(store, shown),
    g = metroGeometry(d.points, d.spans, d.stations)
  const tracks = branchTracks(yard, g, lineSpreads(d.points, d.spans, d.stations).spreads),
    links = planLinks(yard, g)
  return { ...input, ...(tracks.length && { tracks }), ...(links.length && { links }) }
}

/** A place u metres right of the centre line at a frame of it. */
export const beside = (f: { x: number; z: number; dx: number; dz: number }, u: number, along = 0): Point => ({ x: f.x - f.dz * u + f.dx * along, z: f.z + f.dx * u + f.dz * along })

/** The parts of a pillar on the map: where each is and its outline. */
export function partsOnMap(g: MetroGeometry, p: MetroPillar) {
  const f = placeOf(g, p)
  if (!f) return []
  return pillarParts(p).map((part) => {
    const hw = part.width / 2,
      hl = part.length / 2
    const ring: Ring = [beside(f, part.u - hw, -hl), beside(f, part.u + hw, -hl), beside(f, part.u + hw, hl), beside(f, part.u - hw, hl)].flatMap((q) => [q.x, q.z])
    return { ...part, ...beside(f, part.u), ring }
  })
}

/** The pillar under a place, within `tol` metres of one of its parts or of the pillar on the line. */
export function pillarAt(d: MetroData, at: Point, tol: number): string | null {
  const g = geometryOf(d)
  let best: string | null = null,
    bestD = Infinity
  for (const p of d.pillars) {
    const f = placeOf(g, p)
    if (!f || Math.abs(f.x - at.x) > 90 || Math.abs(f.z - at.z) > 90) continue
    const u = (at.x - f.x) * -f.dz + (at.z - f.z) * f.dx,
      along = (at.x - f.x) * f.dx + (at.z - f.z) * f.dz
    for (const part of [...pillarParts(p), { u: 0, width: 2.6, length: 2.3 }]) {
      const du = Math.max(0, Math.abs(u - part.u) - part.width / 2),
        da = Math.max(0, Math.abs(along) - part.length / 2)
      const off = Math.hypot(du, da),
        score = off + Math.hypot(u - part.u, along) / 1000
      if (off <= tol && score < bestD) {
        bestD = score
        best = p.id
      }
    }
  }
  return best
}

/** How much wider each side of the deck is at an arc of the centre line, where islands hold the tracks apart. */
export function widerAt(d: MetroData): (arc: number) => number {
  if (!d.stations.some((s) => s.kind === 'island' && !s.model)) return () => 0
  const { half } = lineSpreads(d.points, d.spans, d.stations)
  return (arc) => half(arc) - TRACK
}

/** The sides of an island station as they are built: a side without values has the usual ones, except
 *  towards an end of the line, where the tracks stay apart. */
export function splitsOf(d: MetroData, st: MetroStation): NonNullable<MetroStation['split']> {
  const g = geometryOf(d)
  const arc = stationArc(g, st)
  const north = st.split?.north ?? (d.stations.some((s) => s.id !== st.id && stationArc(g, s) < arc) ? DEFAULT_SPLIT : undefined),
    south = st.split?.south ?? (d.stations.some((s) => s.id !== st.id && stationArc(g, s) > arc) ? DEFAULT_SPLIT : undefined)
  return { ...(north && { north }), ...(south && { south }) }
}

/** The line's own curve between two arcs: how far it turns, degrees, and its least radius, metres. */
export function lineBend(g: MetroGeometry, a: number, b: number): { turn: number; radius: number } {
  const c = g.centre
  let radius = Infinity
  for (let s = Math.max(10, a); s <= Math.min(c.length - 10, b); s += 5) {
    const p = frameAt(c, s - 10),
      q = frameAt(c, s + 10)
    const angle = Math.abs(Math.atan2(p.dx * q.dz - p.dz * q.dx, p.dx * q.dx + p.dz * q.dz))
    if (angle > 1e-6) radius = Math.min(radius, 20 / angle)
  }
  const p = frameAt(c, a),
    q = frameAt(c, b)
  return { turn: (Math.abs(Math.atan2(p.dx * q.dz - p.dz * q.dx, p.dx * q.dx + p.dz * q.dz)) * 180) / Math.PI, radius }
}

/** The span whose deck is under a place. */
export function spanAt(d: MetroData, at: Point, tol: number): string | null {
  if (!d.spans.length) return null
  const g = geometryOf(d)
  const hit = nearest(g.centre, at.x, at.z)
  if (hit.d > Math.max(DECK_HALF + widerAt(d)(hit.s), tol)) return null
  return d.spans.find((v) => hit.s >= g.spans.get(v.id)![0] && hit.s <= g.spans.get(v.id)![1])?.id ?? null
}

/** Lines along both sides of the deck of a span. */
export function spanLines(g: MetroGeometry, id: string, half = DECK_HALF, wider: (arc: number) => number = () => 0): Ring[] {
  const range = g.spans.get(id)
  if (!range) return []
  const [a, b] = range
  const n = Math.max(1, Math.ceil((b - a) / 4))
  return [-1, 1].map((side) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const s = a + ((b - a) * i) / n
      const p = beside(frameAt(g.centre, s), side * (half + wider(s)))
      return [p.x, p.z]
    }).flat(),
  )
}

/** The box of a station on the map, bent along the line. */
export function stationOutline(g: MetroGeometry, st: MetroStation): Ring {
  const mid = stationArc(g, st)
  const n = Math.ceil(st.length / 5)
  const [a, b] = [-halfOf(st), halfOf(st)].map((u) => Array.from({ length: n + 1 }, (_, i) => beside(frameAt(g.centre, mid + st.length * (i / n - 0.5)), u)))
  return [...a, ...b.reverse()].flatMap((p) => [p.x, p.z])
}

/** The station whose box is under a place. */
export function stationAt(d: MetroData, at: Point): string | null {
  if (!d.stations.length) return null
  const g = geometryOf(d)
  const hit = nearest(g.centre, at.x, at.z)
  return d.stations.find((st) => hit.d <= halfOf(st) && Math.abs(stationArc(g, st) - hit.s) <= st.length / 2)?.id ?? null
}

// --- Entrances: they live in station space (`along` from the middle, `out` to one side), bent with the line ---

const dimsAt = (st: MetroStation) => dimsFor(st.model ? 'side' : st.kind, st.length, st.model)

/** The place `along` metres from a station's middle, u right of the line. */
const inStation = (g: MetroGeometry, mid: number, along: number, u: number) => beside(frameAt(g.centre, mid + along), u)

/** The rectangles an entrance takes, as rings on the map: the footbridge and the ways up. */
export function entranceRings(g: MetroGeometry, st: MetroStation, e: MetroEntrance): { ring: Ring; part: 'way' | 'bridge' }[] {
  const mid = stationArc(g, st)
  return footprint(kitEntrances([e])[0], dimsAt(st)).map(({ x0, x1, z0, z1, part }) => {
    const n = Math.max(1, Math.ceil((z1 - z0) / 4))
    // station z runs against the line
    const run = (u: number) => Array.from({ length: n + 1 }, (_, i) => inStation(g, mid, -(z0 + ((z1 - z0) * i) / n), u))
    return { ring: [...run(x0), ...run(x1).reverse()].flatMap((p) => [p.x, p.z]), part }
  })
}

/** Where an entrance is held: the middle of its stairs at the landing. */
export function entranceSpot(g: MetroGeometry, st: MetroStation, e: MetroEntrance): Point {
  return inStation(g, stationArc(g, st), e.along, e.side * e.out)
}

/** The entrance under a place, as a target's station and letter. */
export function entranceAt(d: MetroData, at: Point, tol: number): { id: string; arm: string } | null {
  if (!d.stations.length) return null
  const g = geometryOf(d)
  const hit = nearest(g.centre, at.x, at.z)
  const u = hit.side * hit.d
  for (const st of d.stations) {
    const along = hit.s - stationArc(g, st)
    if (Math.abs(along) > st.length / 2 + 40) continue
    const dims = dimsAt(st)
    for (const e of st.entrances)
      if (footprint(kitEntrances([e])[0], dims).some((r) => u >= r.x0 - tol && u <= r.x1 + tol && -along >= r.z0 - tol && -along <= r.z1 + tol)) return { id: st.id, arm: e.id }
  }
  return null
}

const clampOut = (v: number) => Math.round(Math.max(METRO_LIMITS.out[0], Math.min(METRO_LIMITS.out[1], v)) * 10) / 10

/** Taken out far enough that the ways up of a station with its own model stand outside its box. */
function clearOfBox(st: MetroStation, e: MetroEntrance): MetroEntrance {
  if (!st.model) return e
  const dims = dimsAt(st)
  const inner = Math.min(...footprint(kitEntrances([e])[0], dims).flatMap((r) => (r.part === 'way' ? [e.side > 0 ? r.x0 : -r.x1] : [])))
  return inner >= dims.half ? e : { ...e, out: clampOut(Math.ceil((e.out + dims.half - inner) * 10) / 10) }
}

/** The station with one entrance changed. A new `along` goes to the middle of its bay. */
export function withEntrance(st: MetroStation, letter: string, patch: Partial<MetroEntrance>): MetroStation {
  return {
    ...st,
    entrances: st.entrances.map((e) => {
      if (e.id !== letter) return e
      const next = { ...e, ...patch }
      if (patch.along !== undefined && patch.along !== e.along) next.along = snapAlong(patch.along, st.length, st.model, st.kind)
      if (patch.out !== undefined) next.out = clampOut(patch.out)
      return clearOfBox(st, next)
    }),
  }
}

/** The station with an entrance's stairs taken to a place: along, out, and across to the other side. */
export function draggedEntrance(store: MapStore, id: string, letter: string, to: Point): MetroStation | null {
  const d = metroData(store)
  const st = d.stations.find((v) => v.id === id)
  if (!st) return null
  const g = geometryOf(d)
  const hit = nearest(g.centre, to.x, to.z)
  const along = snapAlong(hit.s - stationArc(g, st), st.length, st.model, st.kind)
  return withEntrance(st, letter, { along, side: hit.side < 0 ? -1 : 1, out: hit.d })
}

export function entranceText(st: MetroStation, letter: string): string {
  const e = st.entrances.find((v) => v.id === letter)
  return e ? `Exit ${letter}: ${e.side < 0 ? 'west' : 'east'}, ${e.out} m out, ${e.along.toFixed(1)} m from the middle` : ''
}

/** A new stair on one side, in the free bay nearest the middle; or why there is none. */
export function newEntrance(st: MetroStation, side: -1 | 1): MetroEntrance | string {
  const id = [...EXIT_LETTERS].find((c) => !st.entrances.some((e) => e.id === c))
  if (!id) return `There are signs for ${EXIT_LETTERS.length} exits only.`
  const dims = dimsAt(st)
  const taken = st.entrances.flatMap((e) => footprint(kitEntrances([e])[0], dims))
  const places: MetroEntrance[] = []
  for (let along = -st.length / 2 + dims.bay / 2; along < st.length / 2; along += dims.bay)
    for (const dir of [along < 0 ? -1 : 1, along < 0 ? 1 : -1] as const) places.push(clearOfBox(st, { id, side, along: snapAlong(along, st.length, st.model, st.kind), out: STAIR_X, dir, type: 'stair', lifts: 0 }))
  // the stair coming down towards the middle of the station goes first
  places.sort((a, b) => Math.abs(a.along) - Math.abs(b.along))
  return (
    places.find((p) => footprint(kitEntrances([p])[0], dims).every((r) => taken.every((t) => r.x1 <= t.x0 || r.x0 >= t.x1 || r.z1 <= t.z0 || r.z0 >= t.z1))) ??
    // nowhere free: beside the middle, to be dragged where it belongs
    clearOfBox(st, { id, side, along: snapAlong(LANDING, st.length, st.model, st.kind), out: STAIR_X, dir: 1, type: 'stair', lifts: 0 })
  )
}

export type StationHandle = 'move' | -1 | 1 | 'north' | 'south'

/** The round handles of a station: its middle and its two ends, on the line, and on an island where
 *  each approach ends. */
export function stationHandles(store: MapStore, id: string): { x: number; z: number; part: StationHandle }[] {
  const st = shownStation(store, id)
  if (!st) return []
  const g = geometryOf(metroData(store))
  const mid = stationArc(g, st)
  const own: [StationHandle, number][] = [['move', 0], [-1, -st.length / 2], [1, st.length / 2]]
  if (st.kind === 'island' && !st.model) {
    const split = splitsOf(metroData(store), st)
    for (const [side, k] of [['north', -1], ['south', 1]] as const) {
      const v = split[side]
      if (v) own.push([side, k * (st.length / 2 + v.apart + v.length)])
    }
  }
  return own.map(([part, at]) => ({ ...beside(frameAt(g.centre, mid + at), 0), part }))
}

export type StationPlan = { edit: StationEdit; edits: Edit[] }

/** A station moved or made longer, as edits. `ids` keeps the ids of added pillars from one step of a drag to the next. */
export function planStation(store: MapStore, id: string, to: { arc?: number; length?: number }, ids: string[] = []): StationPlan | null {
  const edit = editStation(metroData(store), id, to)
  if (!edit) return null
  while (ids.length < edit.added.length) ids.push(store.newId('metroPillars'))
  const edits: Edit[] = []
  if (JSON.stringify(edit.station) !== JSON.stringify(store.get('metroStations', id))) edits.push({ layer: 'metroStations', id, after: edit.station as unknown as Edit['after'] })
  for (const p of edit.changed) edits.push({ layer: 'metroPillars', id: p.id, after: p })
  edit.added.forEach((p, i) => edits.push({ layer: 'metroPillars', id: ids[i], after: { id: ids[i], ...p } }))
  for (const gone of edit.removed) edits.push({ layer: 'metroPillars', id: gone, after: null })
  return { edit, edits }
}

/** The approach of one side of an island station made another length, as edits. */
export function planApproach(store: MapStore, id: string, side: 'north' | 'south', length: number): StationPlan | null {
  const st = store.get('metroStations', id) as MetroStation | undefined
  const v = st && splitsOf(metroData(store), st)[side]
  if (!st || !v) return null
  const [short, long] = METRO_LIMITS.approach
  const next = Math.round(Math.min(long, Math.max(short, length)))
  const station: MetroStation = { ...st, split: { ...st.split, [side]: { length: next, apart: v.apart } } }
  const edits: Edit[] = next === v.length ? [] : [{ layer: 'metroStations', id, after: station as unknown as Edit['after'] }]
  return { edit: { station, changed: [], added: [], removed: [] }, edits }
}

/** The same edits as what is shown while dragging. */
export const stationPreviews = (store: MapStore, plan: StationPlan) =>
  plan.edits.map((e) => ({ target: { layer: e.layer, id: e.id }, feature: (e.after ?? { ...store.get('metroPillars', e.id), gone: true }) as unknown as NonNullable<Edit['after']> }))

/** "Farmgate: 203 m, 2 pillars added": what an edit of a station does. */
export function stationText({ edit }: StationPlan): string {
  const count = (n: number, what: string) => (n ? `, ${n} ${n === 1 ? 'pillar' : 'pillars'} ${what}` : '')
  return `${edit.station.en}: ${edit.station.length} m${count(edit.changed.length, 'moved')}${count(edit.added.length, 'added')}${count(edit.removed.length, 'removed')}`
}

export function metroOutlines(d: MetroData, t: Target, station?: MetroStation): { line: Ring; closed: boolean }[] {
  const g = geometryOf(d)
  if (t.layer === 'metroStations') {
    const st = station ?? d.stations.find((v) => v.id === t.id)
    return st ? [{ line: stationOutline(g, st), closed: true }] : []
  }
  if (t.layer === 'metroSpans') return spanLines(g, t.id, DECK_HALF, widerAt(d)).map((line) => ({ line, closed: false }))
  const p = d.pillars.find((v) => v.id === t.id)
  return p ? partsOnMap(g, p).map((part) => ({ line: part.ring, closed: true })) : []
}

/** The control point under a place. */
export function controlPointAt(d: MetroData, at: Point, tol: number): string | null {
  let best: string | null = null,
    least = tol
  for (const p of d.points) {
    const off = Math.hypot(p.x - at.x, p.z - at.z)
    if (off <= least) [least, best] = [off, p.id]
  }
  return best
}

/** The span whose piece of the control line is under a place. */
export function controlAt(d: MetroData, at: Point, tol: number): string | null {
  const byId = new Map(d.points.map((p) => [p.id, p]))
  let best: string | null = null,
    least = tol
  for (const s of d.spans) {
    const a = byId.get(s.a),
      b = byId.get(s.b)
    if (!a || !b) continue
    const dx = b.x - a.x,
      dz = b.z - a.z
    const f = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    const off = Math.hypot(at.x - a.x - dx * f, at.z - a.z - dz * f)
    if (off <= least) [least, best] = [off, s.id]
  }
  return best
}

export const cutEdits = (store: MapStore, span: string, at: Point, ids: { point: string; span: string }): Line => cut(metroData(store), span, at, ids)

/** The line without these points, or why it cannot be. */
export function removePoints(store: MapStore, ids: readonly string[]): Line | string {
  let line: Line = metroData(store)
  const held = new Set(metroData(store).pillars.map((p) => p.span))
  for (const id of ids) {
    const next = removed(line, id, held)
    if (typeof next === 'string') return next
    line = next
  }
  return line
}

/** A changed line as one step: its points and spans, and the stations and pillars that stay on it. */
export function lineEdits(store: MapStore, next: Line): Edit[] {
  const d = metroData(store)
  const follow = followLine(d, next)
  const diff = <T extends { id: string }>(layer: Edit['layer'], was: readonly T[], now: readonly T[]): Edit[] => {
    const old = new Map(was.map((f) => [f.id, f]))
    const kept = new Set(now.map((f) => f.id))
    return [
      ...now.filter((f) => JSON.stringify(old.get(f.id)) !== JSON.stringify(f)).map((f): Edit => ({ layer, id: f.id, after: f as unknown as Edit['after'] })),
      ...was.filter((f) => !kept.has(f.id)).map((f): Edit => ({ layer, id: f.id, after: null })),
    ]
  }
  // The chain must hold, or nothing could be worked out from it any more.
  chainPoints(next.points, next.spans)
  return [
    ...diff('metroPoints', d.points, next.points),
    ...diff('metroSpans', d.spans, next.spans),
    ...follow.stations.map((s): Edit => ({ layer: 'metroStations', id: s.id, after: s as unknown as Edit['after'] })),
    ...follow.pillars.map((p): Edit => ({ layer: 'metroPillars', id: p.id, after: p as unknown as Edit['after'] })),
  ]
}

/** Where the pointer takes a pillar, or one of its parts, when dragged to a place. */
export function dragged(store: MapStore, orig: MetroPillar, part: PillarPart | undefined, to: Point): MetroPillar {
  const d = metroData(store)
  const g = geometryOf(d)
  if (part === undefined) return movePillar(d, orig.id, nearest(g.centre, to.x, to.z).s) ?? orig
  const f = placeOf(g, orig)
  return f ? movePart(orig, part, (to.x - f.x) * -f.dz + (to.z - f.z) * f.dx) : orig
}

/** "Portal, s 1234.5": the chainage of a pillar as the planner has it. */
export function pillarText(d: MetroData, p: MetroPillar): string {
  const g = geometryOf(d)
  const arc = arcOf(g, p)
  return `${TYPE_NAME[p.type]}${arc === null ? '' : `, s ${g.chainage(arc).toFixed(1)}`}`
}

export function createMetroActions(store: MapStore, network: () => RoadNetwork) {
  let sections: { of: RoadNetwork; line: string; made: RoadSections } | undefined

  /** The legs the planner would give a portal there over the present roads. */
  const frameAtArc = (arc: number): Frame => framesAt([arc])[0]
  /** The same for several places, planned once. */
  function framesAt(arcs: readonly number[]): Frame[] {
    const d = metroData(store)
    const g = geometryOf(d)
    const of = network()
    if (sections?.of !== of || sections.line !== line6.sign()) sections = { of, line: line6.sign(), made: createRoadSections(of) }
    const pillars = arcs.map((arc, i) => ({ id: `new${i}`, s: g.chainage(arc), type: 'portal' as const })).sort((a, b) => a.s - b.s)
    const plans = planLine6(sections.made, { pillars, spans: [] }).segments.flatMap((seg) => seg.plans)
    return arcs.map((_, i) => {
      const found = plans.find((p) => p.id === `new${i}`)?.plan
      if (found?.type !== 'portal') return { left: 8, right: 8 }
      const legs = found.legs.map((x) => Math.round(x * 10) / 10)
      const mid = legs.slice(1, -1)
      return { left: -legs[0], right: legs.at(-1)!, ...(mid.length && { mid }) }
    })
  }

  const put = (p: MetroPillar): Edit => ({ layer: 'metroPillars', id: p.id, after: p })
  const add = (p: NewPillar): MetroPillar => ({ id: store.newId('metroPillars'), ...p })
  const save = (label: string, p: MetroPillar) => store.commit(label, [put(p)])
  const get = (id: string) => store.get('metroPillars', id) as MetroPillar | undefined

  return {
    /** The control points at one height above the ground. */
    height(ids: readonly string[], h: number) {
      store.commit(`Set the height of ${ids.length === 1 ? ids[0] : `${ids.length} metro points`} to ${h} m`, lineEdits(store, setHeights(metroData(store), ids, h)))
    },
    /** The points from one to the other on an even slope. */
    slope(a: string, b: string) {
      const edits = lineEdits(store, slope(metroData(store), a, b))
      if (edits.length) store.commit(`Slope the line evenly from ${a} to ${b}`, edits)
    },
    /** A new point past an end of the line; its id, or null. */
    extend(endId: string): string | null {
      const ids = { point: store.newId('metroPoints'), span: store.newId('metroSpans') }
      const d = metroData(store)
      const next = extended(d, endId, ids)
      if (!next) return null
      const edits = lineEdits(store, next)
      // Where the line goes on at pillar height, the new piece gets its pillars.
      const added = next.points.find((p) => p.id === ids.point)!
      if (heightOf(added) >= PILLAR_FROM) {
        const follow = followLine(d, next)
        const moved = new Map(follow.pillars.map((p) => [p.id, p]))
        const after = { ...next, stations: d.stations.map((s) => follow.stations.find((v) => v.id === s.id) ?? s), pillars: d.pillars.map((p) => moved.get(p.id) ?? p) }
        edits.push(...relaySpan(after, ids.span, next.spans.find((s) => s.id === ids.span)!.spacing ?? SPACING, frameAtArc).added.map((p) => put(add(p))))
      }
      return store.commit(`Extend the line past ${endId}`, edits) ? ids.point : null
    },
    /** The station slid along the line or made another length, with the pillars beside it fitted again. */
    station(id: string, label: string, to: { arc?: number; length?: number }) {
      const plan = planStation(store, id, to)
      if (plan?.edits.length && store.commit(label, plan.edits)) return plan
      return null
    },
    /** How a station is built, or its names. */
    stationSet(id: string, patch: Partial<MetroStation>) {
      const st = store.get('metroStations', id) as MetroStation | undefined
      if (st) store.commit(`Set ${Object.keys(patch).join(', ')} of ${id}`, [{ layer: 'metroStations', id, after: { ...st, ...patch } as unknown as Edit['after'] }])
    },
    /** An entrance changed, added or (with no patch) taken away. */
    entrance(stationId: string, letter: string, patch: Partial<MetroEntrance> | null) {
      const st = store.get('metroStations', stationId) as MetroStation | undefined
      if (!st) return
      const next = patch ? withEntrance(st, letter, patch) : { ...st, entrances: st.entrances.filter((e) => e.id !== letter) }
      if (JSON.stringify(next) === JSON.stringify(st)) return
      store.commit(`${patch ? 'Set' : 'Remove'} entrance ${letter} of ${st.en}`, [{ layer: 'metroStations', id: stationId, after: next as unknown as Edit['after'] }])
    },
    /** The letter of the new entrance, or why there is none. */
    addEntrance(stationId: string, side: -1 | 1): { letter: string } | string {
      const st = store.get('metroStations', stationId) as MetroStation | undefined
      if (!st) return 'No such station.'
      const e = newEntrance(st, side)
      if (typeof e === 'string') return e
      return store.commit(`Add entrance ${e.id} to ${st.en}`, [{ layer: 'metroStations', id: stationId, after: { ...st, entrances: [...st.entrances, e] } as unknown as Edit['after'] }]) ? { letter: e.id } : 'It could not be added.'
    },
    /** A new pillar of the span, at an arc or in its longest bay. Null when there is no room. */
    add(spanId: string, arc?: number): string | null {
      const made = newPillar(metroData(store), spanId, arc, frameAtArc)
      if (!made) return null
      const p = add(made)
      return store.commit(`Add pillar ${p.id}`, [put(p)]) ? p.id : null
    },
    /** A new one half way to the next pillar. */
    addAfter(id: string): string | null {
      const d = metroData(store)
      const g = geometryOf(d)
      const here = get(id)
      const from = here && arcOf(g, here)
      if (from === null || from === undefined) return null
      const next = Math.min(...d.pillars.map((p) => arcOf(g, p) ?? Infinity).filter((a) => a > from + 1e-6))
      if (!Number.isFinite(next)) return null
      const middle = (from + next) / 2
      const span = d.spans.find((v) => middle >= g.spans.get(v.id)![0] && middle < g.spans.get(v.id)![1])
      return span ? this.add(span.id, middle) : null
    },
    type(id: string, type: PillarType) {
      const p = get(id)
      if (!p || p.type === type) return
      const d = metroData(store)
      const frame = type === 'portal' && (p.left === undefined || p.right === undefined) ? frameAtArc(arcOf(geometryOf(d), p)!) : undefined
      save(`Make ${id} a ${TYPE_NAME[type]}`, retype(p, type, frame))
    },
    /** Several pillars made one type, as one step. */
    types(ids: readonly string[], type: PillarType) {
      const d = metroData(store)
      const g = geometryOf(d)
      const list = ids.flatMap((id) => {
        const p = get(id)
        return p && p.type !== type ? [p] : []
      })
      const bare = type === 'portal' ? list.filter((p) => p.left === undefined || p.right === undefined) : []
      const frames = bare.length ? framesAt(bare.map((p) => arcOf(g, p)!)) : []
      if (list.length) store.commit(`Make ${list.length} pillars ${TYPE_NAME[type]}`, list.map((p) => put(retype(p, type, frames[bare.indexOf(p)]))))
    },
    /** The middle legs of a frame: these and no others. */
    mid(id: string, legs: readonly number[]) {
      const p = get(id)
      if (!p) return
      const { mid, ...rest } = p
      save(`Set the middle legs of ${id}`, { ...rest, ...(legs.length && { mid: [...legs].sort((a, b) => a - b) }) })
    },
    /** A heavy pillar on two legs, or as one block again. */
    frame(id: string, on: boolean) {
      const p = get(id)
      if (!p) return
      const { x, width, left, right, mid, ...rest } = p
      const d = metroData(store)
      save(on ? `Stand ${id} on legs` : `Make ${id} one block`, on ? { ...rest, ...frameAtArc(arcOf(geometryOf(d), p)!) } : rest)
    },
    move(id: string, along: number) {
      const d = metroData(store)
      const p = get(id)
      const range = p && geometryOf(d).spans.get(p.span)
      if (!range) return
      const next = movePillar(d, id, range[0] + along)
      if (next && JSON.stringify(next) !== JSON.stringify(p)) save(`Move ${id}`, next)
    },
    part(id: string, part: PillarPart, u: number) {
      const p = get(id)
      if (p) save(`Set a distance of ${id}`, movePart(p, part, u))
    },
    set(id: string, patch: Partial<MetroPillar>) {
      const p = get(id)
      if (p) save(`Set ${Object.keys(patch).join(', ')} of ${id}`, { ...p, ...patch })
    },
    /** An attribute of a span; undefined takes it away. */
    span(id: string, key: 'pier' | 'pierStyle' | 'ohe' | 'oheSpacing', value: MetroSpan[typeof key]) {
      const v = store.get('metroSpans', id) as MetroSpan | undefined
      if (!v) return
      const next = { ...v, [key]: value } as MetroSpan
      if (value === undefined) delete next[key]
      store.commit(`Set ${key} of ${id}`, [{ layer: 'metroSpans', id, after: next }])
    },
    /** The span's spacing, with its pillars laid out again at it, as one step. */
    spacing(id: string, spacing: number): boolean {
      const v = store.get('metroSpans', id) as MetroSpan | undefined
      if (!v) return false
      const r = relaySpan(metroData(store), id, spacing, frameAtArc)
      return store.commit(`Lay the pillars of ${id} every ${spacing} m`, [
        { layer: 'metroSpans', id, after: { ...v, spacing } },
        ...r.changed.map(put),
        ...r.added.map((p) => put(add(p))),
        ...r.removed.map((gone): Edit => ({ layer: 'metroPillars', id: gone, after: null })),
      ])
    },
  }
}
export type MetroActions = ReturnType<typeof createMetroActions>
