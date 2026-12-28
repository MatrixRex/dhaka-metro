// The World Map's select tool: click or Shift-click to pick features, drag on empty ground to box-select,
// drag a selected feature to move everything selected, drag a corner (or an edge middle, which adds a
// corner) to reshape it. Dragging only changes previews; letting go commits one undoable step.
// Coordinates are rounded to 0.1 m; corners snap to other features unless Alt is held.
// Dragging a road's line adds a point there; a point moves alone, its roads following (src/worldmap/roadedit.ts).
import { heightOf as pointHeight, setHeights, type Line } from '../../../src/metro/line-edit.ts'
import { cornerLine, roundRing } from '../../../src/worldmap/corner.ts'
import { arcMiddle, cornerEnds, radiusAt } from '../../../src/worldmap/kerb.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { area } from '../../../src/worldmap/layout.ts'
import { SLIDE_REACH, STAIR_POINT, dragBridgeEnd, dragLanding, moveMiddle, skewOf, slideBridge, turnStair } from '../../../src/worldmap/footbridge-edit.ts'
import { MOST_FLOORS, floorsOf, heightOf } from '../../../src/buildingspec.ts'
import { footbridgeSpan, junctionLandings, pick, ringsOf, shapesOf, withShapes } from '../../../src/worldmap/spatial.ts'
import { MERGE, deleteRoads, lineOf, moveNodes, overlay, project, setBend, setMouth, settle, splitRoad, takeOut } from '../../../src/worldmap/roadedit.ts'
import { bendGrip, dragKerb, mouthAt, radiusFor, type BendGrip } from '../../../src/worldmap/kerbedit.ts'
import { writePoint } from '../../../src/worldmap/roadprops.ts'
import type { Sides } from '../../../src/worldmap/roadwidth.ts'
import { beside, createRoadPoints, wayAt, type Spot } from './road-points'
import type { RoadEdit, Split } from '../../../src/worldmap/roadedit.ts'
import { alongAt, dropGate, endsAt, reshapeWall, slideGate } from '../../../src/worldmap/wall-edit.ts'
import { lineLength, pointAt } from '../../../src/worldmap/walls.ts'
import type { Hit, Target } from '../../../src/worldmap/spatial.ts'
import type { Corner, JunctionFootbridge, LayerName, Ring, Road, StraightFootbridge, TreeSpecies, Wall } from '../../../src/worldmap/types.ts'
import { METRO_LIMITS, WALL_LIMITS } from '../../../src/worldmap/types.ts'
import { EDITABLE, translate } from './clipboard'
import { kerbEnd, radiusText, tracePath } from './corner-tools'
import type { End } from './corner-tools'
import { drawSnapMarker, snapAt } from './draw-tools'
import type { Snapped } from './draw-tools'
import { deckCorners, junctionShapes } from './footbridge-geom'
import type { RoadIndex } from './footbridge-geom'
import { PALETTE } from './palette'
import type { Edit, MapStore } from './store'
import type { EditorTool, SnapState } from './toolbox'
import { geometryOf, placeOf, type PillarPart } from '../../../src/metro/edit.ts'
import { moved as movedPoint, type Line as MetroLine } from '../../../src/metro/line-edit.ts'
import { dragged as draggedPillar, metroData, metroOutlines, partsOnMap, pillarAt, pillarText, spanAt, beside as besideLine, controlAt, controlPointAt, cutEdits, lineEdits, removePoints, planStation, planApproach, splitsOf, shownStation, stationAt, stationHandles, stationPreviews, stationText, type StationHandle, type StationPlan, draggedEntrance, entranceAt, entranceRings, entranceSpot, entranceText, yardOf } from './metro-edit'
import { stationArc } from '../../../src/metro/station-edit.ts'
import { nearest } from '../../../src/metro/spline.ts'
import type { MetroPillar, MetroLink, MetroStation, MetroTrack } from '../../../src/worldmap/types.ts'
import { withHeights } from '../../../src/viaductgen/yard-bays.ts'
import { fillHeights } from '../../../src/metro/yard.ts'
import { linkTrack, resizeLink, slideLink } from '../../../src/metro/link-edit.ts'
import { linkHandles, linkLines, linkName, type LinkPart } from './link-tool'
import type { DrawContext, MapLayer, Point, WorldMapView } from './view'

export { EDITABLE }

/** A small marker at a handle. */
function drawHandle(g: DrawContext, at: Point, active: boolean, colour: string) {
  const { ctx } = g
  const h = 4 * g.px
  ctx.lineWidth = g.px
  ctx.strokeStyle = PALETTE.handle.outline
  ctx.fillStyle = active ? colour : PALETTE.handle.vertex
  ctx.fillRect(at.x - h, at.z - h, h * 2, h * 2)
  ctx.strokeRect(at.x - h, at.z - h, h * 2, h * 2)
}

const PICK_PX = 7
/** The control points and line of the metro are taken hold of from this many pixels to a metre. */
const LINE_FROM = 0.08
const HANDLE_PX = 6
/** Pointer travel before a press becomes a drag. */
const DRAG_PX = 3
/** Road points have their kerb handles and mouth dots from this many pixels to a metre. */
const POINTS_FROM = 2
/** A bend handle is shown at least this far from its point, and dropped this near to it the corner is sharp, pixels. */
const GRIP_OUT = 22,
  SHARP_PX = 9
const r1 = (v: number) => Math.round(v * 10) / 10
const SNAP_LAYERS: LayerName[] = ['buildings', 'areas', 'zones', 'walls']

type Feature = { id: string } & Record<string, any>
/** The layers as the locks in the panel name them; the road nodes go with the roads. */
const LAYER: Partial<Record<LayerName, string>> = {
  buildings: 'buildings',
  areas: 'land cover and water',
  trees: 'trees',
  zones: 'building zones',
  footbridges: 'footbridges',
  metroStations: 'metro stations',
  metroPillars: 'viaduct pillars',
  metroSpans: 'viaduct spans',
  metroPoints: 'metro line',
  roads: 'roads',
  roadNodes: 'roads',
  corners: 'corners',
  islands: 'traffic islands',
  walls: 'walls',
  metroTracks: 'metro tracks',
}

type Handle = { ring: number; vertex: number; mid?: boolean }
type Client = { x: number; y: number }
type Drag =
  /** `from` is what is moved: a tree takes the look it has with it. */
  | { kind: 'move'; at: Point; client: Client; active: boolean; clicked: Target; items: { target: Target; orig: Feature; from: Feature }[]; list: { target: Target; feature: Feature }[] | null; dx: number; dz: number }
  /** `scale`: pixels to a metre where it was pressed, for snapping. */
  | { kind: 'vertex'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; handle: Handle; scale: number; preview: Feature | null; snap: Snapped | null; /** Ends of other walls that meet the one held: they go along. */ mates: { id: string; vertex: number }[]; along: { target: Target; feature: Feature }[] }
  /** The opening of a gate, along its wall. */
  | { kind: 'gate'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; gate: number; preview: Feature | null }
  /** The roof of a building or the top of a wall, up and down. */
  | { kind: 'height'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; preview: Feature | null }
  /** A landing of a footbridge over a crossing, one of its stairs, or without an arm its middle. */
  | { kind: 'landing'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; arm?: number; stair?: number; preview: Feature | null }
  /** A pillar along the line, or without `part` a leg or the column of it across. `off`: from the pointer to what is held. */
  | { kind: 'pillar'; at: Point; client: Client; active: boolean; target: Target; orig: MetroPillar; part?: PillarPart; off: Point; preview: MetroPillar | null }
  /** A crossover or scissors along its track (`move`), or one of its ends for its length. `length`: as it was laid. */
  | { kind: 'link'; at: Point; client: Client; active: boolean; target: Target; part: LinkPart; orig: MetroLink; length: number; next: MetroLink | null }
  /** A station along the line (`move`), or one of its ends for its length. `from`: where on the line it was taken hold of. */
  | { kind: 'station'; at: Point; client: Client; active: boolean; target: Target; part: StationHandle; from: number; arc: number; length: number; ids: string[]; plan: StationPlan | null }
  | { kind: 'entrance'; at: Point; client: Client; active: boolean; target: Target; off: Point; next: MetroStation | null }
  /** A control point of the metro line. `off`: from the pointer to it. */
  | { kind: 'point'; at: Point; client: Client; active: boolean; target: Target; off: Point; next: MetroLine | null }
  /** A piece of the control line: dragged, it is cut and gets a point. The ids are taken at the first move. */
  | { kind: 'cut'; at: Point; client: Client; active: boolean; target: Target; ids?: { point: string; span: string }; next: MetroLine | null }
  /** An end of the span of a straight footbridge: left -1, right 1. */
  | { kind: 'span'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; side: -1 | 1; preview: Feature | null }
  /** An end (a, b) or the radius handle (r) of the selected corner. */
  | { kind: 'corner'; at: Point; client: Client; active: boolean; target: Target; orig: Corner; part: 'a' | 'b' | 'r'; preview: Corner | null; end: End | null }
  | { kind: 'box'; at: Point; client: Client; active: boolean; to: Point; additive: boolean }
  /** A kerb of a road point; sides: as the drag has them. */
  | { kind: 'kerb'; at: Point; client: Client; active: boolean; target: Target; spot: Spot; side: 'left' | 'right'; off: Point; sides: Sides; edits: RoadEdit[] | null; serial: number }
  /** A mouth point, along its road; s: metres from the crossing's node. */
  | { kind: 'mouth'; at: Point; client: Client; active: boolean; target: Target; spot: Spot; s: number; edits: RoadEdit[] | null; serial: number; add: boolean }
  /** The handle of a bend; off: from the pointer's place along the road to the handle's. */
  | { kind: 'bend'; at: Point; client: Client; active: boolean; target: Target; grip: BendGrip; off: number; radius: number | null; serial: number; /** Pixels to a metre where it was taken hold of. */ scale: number }
  /** A road (s: where it was grabbed) or a node being dragged; serial tells whether the data changed meanwhile. */
  | { kind: 'road'; at: Point; client: Client; active: boolean; target: Target; s: number; serial: number; edits: RoadEdit[] | null; /** The point a road gets where it is dragged: made at the first move, the same from then on. */ point?: { node: string; cut: Split | null }; /** Pressed with Shift: a click adds it to the selection. */ add?: boolean; moved: number }

const same = (a: Target | null | undefined, b: Target | null | undefined) => !!a && !!b && a.layer === b.layer && a.id === b.id && a.arm === b.arm
/** Which way a side of the road lies, as a word. */
function sideName(w: { x: number; z: number; tx: number; tz: number }, side: 'left' | 'right'): string {
  const p = beside(w, side, 1),
    dx = p.x - w.x,
    dz = p.z - w.z
  return Math.abs(dz) >= Math.abs(dx) ? (dz < 0 ? 'north' : 'south') : dx > 0 ? 'east' : 'west'
}

const KIND: Record<LayerName, string> = {
  buildings: 'building',
  areas: 'area',
  trees: 'tree',
  streets: 'street',
  roadNodes: 'road node',
  roads: 'road',
  landmarks: 'landmark',
  zones: 'zone',
  footbridges: 'footbridge',
  corners: 'corner',
  islands: 'island',
  walls: 'wall',
  metroPoints: 'metro point',
  metroSpans: 'metro span',
  metroStations: 'metro station',
  metroPillars: 'metro pillar',
  metroTracks: 'metro track',
  metroLinks: 'crossover',
}

/** The feature with these point lists; the gates of a wall stay where they are. */
const reshape = (layer: LayerName, f: Feature, rings: Ring[]): Feature =>
  layer === 'walls' ? (reshapeWall(f as unknown as Wall, rings[0]) as unknown as Feature) : layer === 'metroTracks' ? reshapeTrack(f, rings[0]) : withShapes(layer, f, rings)

/** A track with a changed line: its heights stay with their points; a new point has none of its own. */
function reshapeTrack(f: Feature, line: Ring): Feature {
  if (!f.h || line.length === f.line.length) return { ...f, line }
  let i = 0
  while (i < f.line.length / 2 && f.line[2 * i] === line[2 * i] && f.line[2 * i + 1] === line[2 * i + 1]) i++
  const h = (f.h as (number | null)[]).slice()
  if (line.length > f.line.length) h.splice(i, 0, null)
  else h.splice(i, 1)
  return { ...f, line, h }
}

/** One line about a feature for the panel: id, kind, height, style. */
export function describe(store: MapStore, t: Target | null): string {
  if (!t) return 'nothing selected'
  if (t.layer === 'metroStations' && t.arm) return `${t.id} · entrance ${t.arm}`
  if (t.arm) return `${t.id} · mouth of ${t.arm.split(':')[0]}`
  const f = store.get(t.layer, t.id) as Feature | undefined
  if (!f) return `${KIND[t.layer]} ${t.id}`
  switch (t.layer) {
    case 'buildings':
      return `${t.id} · building · h ${f.h} m · style ${f.style} · tint ${f.tint}${f.family ? ' · ' + f.family : ''}`
    case 'areas':
      return `${t.id} · ${f.kind} area${f.trees ? ` · ${f.trees} trees/ha` : ''}`
    case 'trees':
      return `${t.id} · ${f.park ? 'park' : 'street'} tree${f.species ? ' · ' + f.species : ''}`
    case 'zones':
      return `${t.id} · zone · floors ${f.floors?.[0]}-${f.floors?.[1]} · density ${f.density}`
    case 'footbridges':
      return f.kind === 'junction' ? `${t.id} · junction footbridge · ${f.arms?.length} arms · ${f.width} m wide` : `${t.id} · footbridge · ${f.width} m wide`
    case 'metroPillars':
      return `${t.id} · viaduct pillar · ${pillarText(metroData(store), f as unknown as MetroPillar)}`
    case 'metroStations':
      return `${t.id} · station · ${f.en} · ${f.length} m`
    case 'metroLinks':
      return `${t.id} · ${f.kind} · ${linkName(f.from)} and ${linkName(f.to)}`
    case 'metroSpans':
      return `${t.id} · viaduct span · ${f.a} to ${f.b}`
    case 'metroPoints':
      return `${t.id} · metro control point · x ${f.x.toFixed(1)}, z ${f.z.toFixed(1)}`
    case 'roads':
      return `${t.id} · road · ${f.type}${f.name ? ' · ' + f.name : ''}`
    case 'corners':
      return `${t.id} · corner · ${radiusText(f as unknown as Corner)}`
    case 'islands':
      return `${t.id} · traffic island · rounding ${f.r} m`
    case 'streets':
      return `${t.id} · street · rank ${f.rank} · ${f.width} m wide`
    case 'walls':
      return `${t.id} · ${f.type} wall · ${f.h} m · ${lineLength(f.line ?? []).toFixed(1)} m`
    default:
      return `${t.id} · ${KIND[t.layer]}`
  }
}

function describeAll(store: MapStore, list: readonly Target[]): string {
  if (list.length <= 1) return describe(store, list[0] ?? null)
  const counts = new Map<LayerName, number>()
  for (const t of list) counts.set(t.layer, (counts.get(t.layer) ?? 0) + 1)
  return `${list.length} features: ` + [...counts].map(([layer, n]) => `${n} ${KIND[layer]}${n === 1 ? '' : 's'}`).join(', ')
}

export type SelectEnv = {
  /** Whether features of a layer can be picked on the map: shown there and not locked. */
  pickable: (layer: LayerName) => boolean
  /** Whether what is selected may be changed: not locked, and shown on the map or in the 3D view. */
  usable: (layer: LayerName) => boolean
  /** The species and look of the tree standing in the 3D view at a place; null when none is shown there. */
  treeLook?: (x: number, z: number) => { species: TreeSpecies; look: number } | null
  snap: SnapState
  /** The finished roads as shown: a corner's ends snap to their kerbs. */
  network: () => RoadNetwork
  /** The finished roads by place: a footbridge that is moved stays on them. */
  roads: RoadIndex
  say?: (text: string, bad?: boolean) => void
  /** Roads of other widths are on trial, or no longer. */
  tried?: () => void
}

export function createSelectTool(view: WorldMapView, store: MapStore, env: SelectEnv) {
  let selection: Target[] = []
  /** The corner that was clicked, with the text of its ring: once that changes, the corner may be another one. */
  let activeVertex: { ring: number; vertex: number; shape: string } | null = null
  /** Whether the last delete has told its outcome itself. */
  let said = false
  /** The select tool is the one in hand: the handles of road points are shown only then. */
  let inHand = true
  let drag: Drag | null = null
  const listeners = new Set<(t: readonly Target[]) => void>()
  /** Told when another point of the selected shape is held, or none. */
  const held = new Set<() => void>()
  const points = createRoadPoints({ store, roads: env.roads, network: env.network })

  const sameList = (a: readonly Target[], b: readonly Target[]) => a.length === b.length && a.every((t, i) => same(t, b[i]))

  function select(next: Target | readonly Target[] | null) {
    const list = next ? (Array.isArray(next) ? [...(next as Target[])] : [next as Target]) : []
    const seen = new Set<string>()
    const clean = list.filter((t) => {
      const k = `${t.layer}:${t.id}:${t.arm ?? ''}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    if (sameList(clean, selection)) {
      // A click on it again lets go of its corner.
      if (!activeVertex) return
      view.redraw()
      activeVertex = null
      for (const fn of held) fn()
      return
    }
    selection = clean.map((t) => ({ layer: t.layer, id: t.id, ...(t.arm && { arm: t.arm }) }))
    activeVertex = null
    for (const fn of listeners) fn(selection)
    view.redraw()
  }

  const ringText = (f: Feature | undefined, ring: number) => (f && selection.length ? String(shapesOf(selection[0].layer, f).rings[ring]) : '')

  // Features that are gone (undone creation, discard, deleted) cannot stay selected.
  store.subscribe(() => {
    if (!selection.length) return
    if (activeVertex && ringText(store.get(selection[0].layer, selection[0].id) as Feature | undefined, activeVertex.ring) !== activeVertex.shape) {
      activeVertex = null
      view.redraw()
    }
    // A mouth goes with its road: when the road is gone or leaves the crossing.
    const there = (t: Target) => {
      if (!t.arm) return true
      if (t.layer === 'metroStations') return !!(store.get('metroStations', t.id) as unknown as MetroStation | undefined)?.entrances.some((e) => e.id === t.arm)
      const [road, end] = t.arm.split(':') as [string, 'a' | 'b']
      return store.net.road(road)?.[end] === t.id
    }
    const left = selection.filter((t) => store.get(t.layer, t.id) && there(t))
    if (left.length !== selection.length) {
      if (drag) cancel()
      select(left)
    }
  })

  const editable = (t: Target) => EDITABLE.has(t.layer) && env.usable(t.layer)
  /** Why features of these layers cannot be changed now, naming the layers; '' when they can. */
  function refusal(layers: Iterable<LayerName>): string {
    const shut = [...new Set([...layers].filter((l) => !env.usable(l)).map((l) => LAYER[l] ?? KIND[l]))]
    if (!shut.length) return ''
    return `The ${shut.join(' and ')} ${shut.length > 1 ? 'layers are' : 'layer is'} locked or hidden: change that in Map data layers first.`
  }
  const isRoad = (t: Target) => t.layer === 'roads' || t.layer === 'roadNodes'
  const serial = () => store.history.nextUndo?.serial ?? 0
  /** Takes the points out, as one step: roads on either side become one, points of a crossing become one. True when it did. */
  function dissolveNodes(ids: string[]): boolean {
    said = true
    const { edits, kept, merged } = takeOut(store.net, ids)
    const done = ids.length - kept.length
    const notes = kept.length ? [kept.length === 1 ? `${kept[0].id} stays: ${kept[0].why}` : `${kept.length} points stay: they are ends, or far from any other point.`] : []
    if (notes.length) env.say?.(notes[0], true)
    if (!done || !store.commit(done === 1 ? `Dissolve point ${ids.find((id) => !kept.some((k) => k.id === id))}` : `Dissolve ${done} points`, edits)) return false
    const point = ids.find((id) => store.net.node(id))
    const road = edits.find((e) => e.layer === 'roads' && e.after)
    const gone = ids.filter((id) => !store.net.node(id))
    const dissolved = gone.length - merged
    if (merged) select(point ? [{ layer: 'roadNodes', id: point }] : [])
    else if (road) select([{ layer: 'roads', id: road.id }])
    if (merged) notes.unshift(gone.length === 1 ? `Merged ${gone[0]} with the point beside it.` : `Merged ${merged} ${merged === 1 ? 'point' : 'points'} with the ones beside them.`)
    if (dissolved > 0) notes.unshift(gone.length === 1 ? `Dissolved ${gone[0]}: the two roads there are one now${road ? `, ${road.id}` : ''}.` : `Dissolved ${dissolved} ${dissolved === 1 ? 'point' : 'points'}.`)
    env.say?.(notes.join('\n'), kept.length > 0)
    return true
  }

  /** Roads with other widths shown at once, their crossings after letting go. */
  function trying(edits: readonly RoadEdit[]) {
    const roads = edits.flatMap((e) => (e.layer === 'roads' && e.after ? [e.after as Road] : []))
    if (!roads.length && !store.trialRoads.size) return
    store.setTrialRoads(roads)
    env.tried?.()
  }

  function cancel() {
    if (!drag) return
    drag = null
    store.setPreviews(null)
    trying([])
    view.redraw()
  }

  /** The selected feature whose corners can be edited right now, or null. */
  function single(): Target | null {
    return selection.length === 1 && editable(selection[0]) ? selection[0] : null
  }

  function removeVertex(t: Target, at: { ring: number; vertex: number }): boolean {
    const f = store.get(t.layer, t.id) as Feature | undefined
    const { rings, closed } = f ? shapesOf(t.layer, f) : { rings: [], closed: true }
    const ring = rings[at.ring]
    if (!f || !ring) return false
    if (ring.length / 2 <= (closed ? 3 : 2)) {
      env.say?.(closed ? 'A shape needs at least 3 corners.' : `A ${KIND[t.layer]} needs at least 2 points.`, true)
      return false
    }
    const next = ring.slice()
    next.splice(at.vertex * 2, 2)
    activeVertex = null
    return store.commit(`Delete a corner of ${t.id}`, [{ layer: t.layer, id: t.id, after: reshape(t.layer, f, rings.map((r, k) => (k === at.ring ? next : r))) }])
  }

  function box(a: Point, b: Point) {
    return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z) }
  }

  function boxSelect(d: Extract<Drag, { kind: 'box' }>) {
    const r = box(d.at, d.to)
    const found: Target[] = []
    for (const k of store.hash.query(r.x0, r.z0, r.x1, r.z1)) {
      const colon = k.indexOf(':')
      const layer = k.slice(0, colon) as LayerName
      if (!EDITABLE.has(layer) || layer === 'corners' || layer === 'metroPoints' || layer === 'metroStations' || !env.pickable(layer)) continue
      const id = k.slice(colon + 1)
      const f = store.get(layer, id)
      const b = f ? store.boxFor(layer, f) : null
      if (b && b.x0 >= r.x0 && b.x1 <= r.x1 && b.z0 >= r.z0 && b.z1 <= r.z1) found.push({ layer, id })
    }
    if (d.additive) select([...selection, ...found])
    else select(found)
    return found.length
  }

  /** Takes control points of the metro line out, as one step; says why not. */
  function removePoint(ids: readonly string[]): boolean {
    said = true
    const next = removePoints(store, ids)
    if (typeof next === 'string') return (env.say?.(next, true), false)
    const label = ids.length === 1 ? `Remove point ${ids[0]}` : `Remove ${ids.length} points`
    select([])
    if (!store.commit(label, lineEdits(store, next))) return false
    env.say?.(`${label}.`)
    return true
  }

  /**
   * The same for drawn tracks: the point held, or every point of the selected tracks. `h` gives the
   * new height from the old one; null leaves a point to take its height from its neighbours.
   */
  function trackHeights(h: (was: number) => number | null, say = true): boolean {
    const [lo, hi] = METRO_LIMITS.height
    const tracks = selection.filter((t) => t.layer === 'metroTracks' && editable(t))
    if (!tracks.length) return false
    const at = tracks.length === 1 ? activeVertex?.vertex : undefined
    const to = (was: number) => {
      const next = h(was)
      return next === null ? null : Math.max(lo, Math.min(hi, Math.round(next * 10) / 10))
    }
    const made: number[] = []
    const edits = tracks.flatMap((t): Edit[] => {
      const f = store.get('metroTracks', t.id) as unknown as MetroTrack
      const points = at === undefined ? Array.from({ length: f.line.length / 2 }, (_, i) => i) : [at]
      const next = withHeights(f, points, to)
      made.push(...fillHeights(next.line, next.h).filter((_, i) => points.includes(i)))
      return JSON.stringify(next) === JSON.stringify(f) ? [] : [{ layer: 'metroTracks', id: t.id, after: next as unknown as Edit['after'] }]
    })
    const who = tracks.length > 1 ? `${tracks.length} tracks` : at === undefined ? tracks[0].id : `point ${at + 1} of ${tracks[0].id}`
    const text = `${who}: ${[...new Set(made.map((v) => Math.round(v * 10) / 10))].join(', ')} m high`
    if (edits.length) store.commit(`Set the height of ${text}`, edits)
    if (say) env.say?.(text)
    return true
  }

  /** Raises or lowers the selected control points of the metro line, or of drawn tracks; false when none are selected. */
  function raisePoints(by: number): boolean {
    const ids = selection.filter((t) => t.layer === 'metroPoints' && editable(t)).map((t) => t.id)
    if (!ids.length) return trackHeights((was) => was + by)
    const [lo, hi] = METRO_LIMITS.height
    let line: Line = metroData(store)
    for (const id of ids) {
      const h = pointHeight(line.points.find((p) => p.id === id)!)
      line = setHeights(line, [id], Math.max(lo, Math.min(hi, Math.round((h + by) * 10) / 10)))
    }
    const edits = lineEdits(store, line)
    const at = ids.map((id) => pointHeight(line.points.find((p) => p.id === id)!))
    const text = `${ids.length === 1 ? ids[0] : `${ids.length} metro points`}: ${[...new Set(at)].join(', ')} m high`
    if (edits.length) store.commit(`Set the height of ${text}`, edits)
    env.say?.(text)
    return true
  }

  /** A pillar under the pointer goes before what is on the ground; a span only where nothing but land is. */
  function metroPick(at: Point, hit: Hit | null): Target | null {
    const d = metroData(store)
    const tol = PICK_PX / view.cam.scale
    const line = view.cam.scale >= LINE_FROM && env.pickable('metroPoints')
    const point = line ? controlPointAt(d, at, tol) : null
    if (point) return { layer: 'metroPoints', id: point }
    if (view.cam.scale >= 0.15 && env.pickable('metroPillars')) {
      const id = pillarAt(d, at, tol / 2)
      if (id) return { layer: 'metroPillars', id }
    }
    const entrance = view.cam.scale >= 0.3 && env.pickable('metroStations') ? entranceAt(d, at, tol / 3) : null
    if (entrance) return { layer: 'metroStations', ...entrance }
    // A station stands over a road, so its box goes before the road (choose Roads in the Edit bar to reach it); a span does not.
    const land = !hit || ['areas', 'zones', 'trees'].includes(hit.layer)
    if (!land && !['roads', 'roadNodes', 'corners', 'islands'].includes(hit!.layer)) return null
    // The control line selects the span it belongs to, also inside a station's box.
    const piece = land && line ? controlAt(d, at, tol) : null
    const station = !piece && env.pickable('metroStations') ? stationAt(d, at) : null
    if (station) return { layer: 'metroStations', id: station }
    if (!land) return null
    if (piece) return { layer: 'metroSpans', id: piece }
    const id = env.pickable('metroSpans') ? spanAt(d, at, tol) : null
    return id ? { layer: 'metroSpans', id } : null
  }

  /** A tree with its species and look written down, as it stands in 3D: both follow from the place otherwise, and it would become another tree at every step. */
  function withLook(t: Target, f: Feature): Feature {
    if (t.layer !== 'trees' || (f.species && f.look !== undefined)) return f
    const own = env.treeLook?.(f.x, f.z)
    return own ? { ...f, species: f.species ?? own.species, look: f.look ?? own.look } : f
  }
  function startMove(clicked: Target, at: Point, client: Client): Drag {
    const items = selection
      .filter((t) => !t.arm && editable(t) && t.layer !== 'metroLinks' && t.layer !== 'metroPillars' && t.layer !== 'metroPoints' && t.layer !== 'metroStations' && t.layer !== 'corners')
      .map((target) => ({ target, orig: store.get(target.layer, target.id) as Feature }))
      .filter((i) => i.orig)
      .map((i) => ({ ...i, from: withLook(i.target, i.orig) }))
    return { kind: 'move', at, client, active: false, clicked, items, list: null, dx: 0, dz: 0 }
  }

  // --- The handles of road points ---

  /** Where the bend handle of the selected point is drawn, and how far along its road that is from the point. */
  function gripShown(scale = view.cam.scale): { grip: BendGrip; node: string; x: number; z: number; t: number } | null {
    const t = selection.length === 1 && selection[0].layer === 'roadNodes' && !selection[0].arm ? selection[0] : null
    const grip = t && bendGrip(store.shownNet, t.id)
    const node = t && store.shownNode(t.id)
    if (!grip || !node) return null
    const out = Math.max(grip.tangent, GRIP_OUT / scale)
    return { grip, node: t!.id, x: node.x + grip.ux * out, z: node.z + grip.uz * out, t: out }
  }
  /** The kerb handles of the selection, where they are: by the drag while one is held. */
  function kerbHandles(): { spot: Spot; side: 'left' | 'right'; x: number; z: number; sides: Sides }[] {
    return points.handled(selection).flatMap((spot) => {
      const held = drag?.kind === 'kerb' && same(drag.spot.target, spot.target) ? drag : null
      const sides = held?.sides ?? spot.sides
      return (['left', 'right'] as const).map((side) => ({ spot, side, ...beside(spot.way, side, sides[side]), sides }))
    })
  }
  /** The mouth point nearest to a place, within reach of the pointer. */
  function mouthNear(p: Point): { target: Target; d: number } | null {
    let best: { target: Target; d: number } | null = null,
      least = (HANDLE_PX * 1.6) / view.cam.scale
    for (const node of store.net.nodesIn({ x0: p.x - 90, z0: p.z - 90, x1: p.x + 90, z1: p.z + 90 }))
      for (const m of points.mouthsOf(node.id)) {
        const at = wayAt(m.line, m.along, m.s),
          d = Math.hypot(at.x - p.x, at.z - p.z)
        if (d <= least) [least, best] = [d, { target: points.mouthTarget(m), d }]
      }
    return best
  }
  /** Sets what is set by hand at these points back to automatic. */
  function reset(targets: readonly Target[], sides: readonly ('left' | 'right')[] = ['left', 'right'], all = true): boolean {
    const top = overlay(store.net)
    for (const t of targets) {
      const place = points.placeFor(t)
      if (!place) continue
      top.add(writePoint(top.net, place.writes, { ...Object.fromEntries(sides.map((s) => [s, null])), ...(all && { foot: null }) }))
      if (!all || !t.arm) continue
      const [id, end] = t.arm.split(':') as [string, 'a' | 'b']
      const road = top.net.road(id)
      if (road?.ends?.[end]?.at !== undefined) top.add([{ layer: 'roads', id, after: setMouth(road, end, undefined) }])
    }
    const edits = top.edits()
    if (!edits.length) {
      env.say?.('All automatic there already.', true)
      return false
    }
    const names = targets.map((t) => (t.arm ? `the mouth of ${t.arm.split(':')[0]}` : t.id))
    const label = `Automatic ${all ? 'point' : 'kerb'} at ${names.length === 1 ? names[0] : `${names.length} points`}`
    if (!store.commit(label, edits as unknown as Edit[])) return false
    env.say?.(`${label}.`)
    return true
  }
  /** The left button goes down on a mouth point: select it, then a drag moves it along its road. */
  function pressMouth(target: Target, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey' | 'shiftKey'>) {
    if (ev.ctrlKey) return void reset([target])
    if (!ev.shiftKey && !selection.some((t) => same(t, target))) select([target])
    const spot = points.spot(target)
    if (!spot?.mouth) return
    drag = { kind: 'mouth', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, spot, s: spot.mouth.s, edits: null, serial: serial(), add: ev.shiftKey }
    view.redraw()
  }
  /** The left button goes down on a kerb handle, on the map or in the 3D view; Ctrl makes it automatic. */
  function pressKerb(target: Target, side: 'left' | 'right', at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey' | 'shiftKey'>) {
    const h = env.usable('roads') ? kerbHandles().find((h) => h.side === side && same(h.spot.target, target)) : undefined
    if (!h) return
    if (ev.ctrlKey) reset([target], ev.shiftKey ? [side] : ['left', 'right'], false)
    else drag = { kind: 'kerb', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target: h.spot.target, spot: h.spot, side, off: { x: h.x - at.x, z: h.z - at.z }, sides: h.spot.sides, edits: null, serial: serial() }
    view.redraw()
  }
  /** The left button goes down on the bend handle of the selected point; scale: pixels to a metre there. */
  function pressBend(at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>, scale = view.cam.scale) {
    const grip = env.usable('roads') ? gripShown(scale) : null
    const node = grip && store.net.node(grip.node)
    if (!grip || !node) return
    const off = grip.t - ((at.x - node.x) * grip.grip.ux + (at.z - node.z) * grip.grip.uz)
    drag = { kind: 'bend', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target: selection[0], grip: grip.grip, off, radius: null, serial: serial(), scale }
    view.redraw()
  }
  /** Back to the automatic radius (the bend handle double-clicked). */
  function autoBend(nodeId: string) {
    const node = store.net.node(nodeId)
    if (node && node.r !== undefined && env.usable('roads') && store.commit(`Automatic bend at ${node.id}`, [setBend(node, undefined) as unknown as Edit])) env.say?.(`The bend at ${node.id} is automatic again.`)
  }
  /** The mouth points of a crossing as shown: where one is dragged to while it is held. */
  function mouthDots(node: string): { target: Target; x: number; z: number; auto: boolean }[] {
    return points.mouthsOf(node).map((m) => {
      const target = points.mouthTarget(m)
      const held = drag?.kind === 'mouth' && drag.active && same(drag.target, target) ? drag : null
      const p = wayAt(m.line, m.along, held ? held.s : m.s)
      return { target, x: p.x, z: p.z, auto: store.shownNet.road(m.road)?.ends?.[m.end]?.at === undefined }
    })
  }
  /** How far the nearest road point or mouth point is from a place; a handle lying over one gives way to it. */
  function pointNear(p: Point): number {
    let least = mouthNear(p)?.d ?? Infinity
    for (const n of store.net.nodesIn({ x0: p.x - 90, z0: p.z - 90, x1: p.x + 90, z1: p.z + 90 }))
      if (!store.hidden.has(`roadNodes:${n.id}`)) least = Math.min(least, Math.hypot(n.x - p.x, n.z - p.z))
    return least
  }
  /** A kerb handle or the bend handle under the pointer takes the press; false when there is none, or a point is nearer. */
  function pressPoint(at: Point, ev: PointerEvent): boolean {
    if (view.cam.scale < POINTS_FROM || !env.pickable('roadNodes') || !env.usable('roads')) return false
    const reach = (HANDLE_PX * 1.6) / view.cam.scale
    const near = kerbHandles()
      .map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) }))
      .filter((h) => h.d <= reach)
      .sort((a, b) => a.d - b.d)[0]
    const point = pointNear(at)
    if (near && near.d < point) {
      pressKerb(near.spot.target, near.side, at, ev)
      return true
    }
    const grip = gripShown()
    const off = grip ? Math.hypot(grip.x - at.x, grip.z - at.z) : Infinity
    if (grip && !ev.ctrlKey && !ev.shiftKey && off <= reach && off < point) {
      pressBend(at, ev)
      return true
    }
    return false
  }
  function movePoint(d: Extract<Drag, { kind: 'kerb' | 'mouth' | 'bend' }>, at: Point, ev: { shiftKey: boolean }) {
    if (d.kind === 'kerb') {
      const w = d.spot.way
      const [x, z] = [at.x + d.off.x - w.x, at.z + d.off.z - w.z]
      const out = (x * w.tz - z * w.tx) * (d.side === 'left' ? 1 : -1)
      const values = dragKerb(d.spot.sides, d.side, out, ev.shiftKey)
      d.sides = { ...d.spot.sides, ...values }
      d.edits = writePoint(store.net, d.spot.writes, values)
      trying(d.edits)
    } else if (d.kind === 'mouth') {
      const m = d.spot.mouth!
      const road = store.net.road(m.road)!
      const to = Math.min(m.length, project(m.line, at.x, at.z).s)
      const next = setMouth(road, m.end, Math.min(m.length, mouthAt({ mouth: m.mouth, at: road.ends?.[m.end]?.at, half: m.half }, to)))
      d.s = to
      d.edits = [{ layer: 'roads', id: m.road, after: next }]
      trying(d.edits)
    } else {
      const node = store.net.node(d.target.id)!
      const t = (at.x - node.x) * d.grip.ux + (at.z - node.z) * d.grip.uz + d.off
      d.radius = radiusFor(d.grip.turn, t, SHARP_PX / d.scale)
      store.setPreviews([{ target: { layer: 'roadNodes', id: node.id }, feature: setBend(node, d.radius).after as unknown as Feature }])
    }
    view.redraw()
  }
  function dropPoint(d: Extract<Drag, { kind: 'kerb' | 'mouth' | 'bend' }>) {
    trying([])
    if (d.kind === 'mouth' && !d.active) {
      if (d.add) select(selection.some((t) => same(t, d.target)) ? selection.filter((t) => !same(t, d.target)) : [...selection, d.target])
      else if (selection.length > 1) select([d.target])
      return
    }
    if (!d.active || d.serial !== serial()) return
    if (d.kind === 'bend') {
      const node = store.net.node(d.target.id)
      if (node && d.radius !== null) store.commit(`Set the bend at ${node.id}`, [setBend(node, d.radius) as unknown as Edit])
      return
    }
    if (!d.edits?.length) return
    const name = d.target.arm ? `the mouth of ${d.target.arm.split(':')[0]}` : d.target.id
    store.commit(d.kind === 'kerb' ? `Set the width at ${name}` : `Move ${name}`, d.edits as unknown as Edit[])
  }
  function pointText(d: Extract<Drag, { kind: 'kerb' | 'mouth' | 'bend' }>): string {
    if (d.kind === 'kerb') return `${d.sides[d.side].toFixed(1)} m to the ${sideName(d.spot.way, d.side)} kerb · ${(d.sides.left + d.sides.right).toFixed(1)} m wide`
    if (d.kind === 'mouth') return `mouth ${d.s.toFixed(1)} m from the crossing`
    return d.radius ? `bend radius ${d.radius.toFixed(1)} m` : 'sharp corner'
  }

  /**
   * The left button goes down on a road or a round point, on the map or on its handle in the 3D view:
   * Ctrl removes a point (within `tol` metres), otherwise a drag may follow. With `keep` the selection
   * stays as it is until this proves to be a click.
   */
  function pressRoad(target: Target, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>, tol: number, keep = false) {
    if (!keep && !selection.some((t) => same(t, target))) select([target])
    const road = target.layer === 'roads' ? store.net.road(target.id) : undefined
    if (ev.ctrlKey) {
      if (target.layer !== 'roads') return void dissolveNodes([target.id])
      const near = (road ? [road.a, road.b] : [])
        .flatMap((id) => store.net.node(id) ?? [])
        .map((n) => ({ id: n.id, d: Math.hypot(n.x - at.x, n.z - at.z) }))
        .sort((a, b) => a.d - b.d)[0]
      if (near && near.d <= Math.max(2, tol)) return void dissolveNodes([near.id])
      return void env.say?.('No point of the road there to remove.', true)
    }
    const line = road && lineOf(store.net, road)
    drag = { kind: 'road', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, s: line ? project(line, at.x, at.z).s : 0, serial: serial(), edits: null, moved: 0 }
  }
  /** The edits of dragging a road by (dx, dz): a point where it was taken hold of, or its end when that is there, moved. */
  function bent(d: Extract<Drag, { kind: 'road' }>, dx: number, dz: number): RoadEdit[] {
    if (!dx && !dz) return []
    if (!d.point) {
      const road = store.net.road(d.target.id)
      const line = road && lineOf(store.net, road)
      if (!road || !line) return []
      let length = 0
      for (let i = 2; i < line.length; i += 2) length += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
      const cut = d.s < MERGE || length - d.s < MERGE ? null : splitRoad(store.net, road, d.s, (layer) => store.newId(layer))
      d.point = { node: cut ? cut.node : d.s < MERGE ? road.a : road.b, cut }
    }
    const { node, cut } = d.point
    const top = overlay(store.net)
    if (cut) top.add(cut.edits)
    top.add(moveNodes(top.net, [node], dx, dz))
    // Bent by hand: the finished roads stay on this line.
    top.add(top.net.at(node).map((r) => ({ layer: 'roads' as const, id: r.id, after: { ...r, hand: true } })))
    return top.edits()
  }

  /** The parts of a footbridge that can be taken hold of: all of it, an end of a straight one's span, or of one over a crossing a landing, stairs or the middle. */
  type BridgePart = 'body' | 'middle' | { arm: number; stair?: number } | { side: -1 | 1 }
  /** The left button goes down on the selected footbridge, on the map or in the 3D view. */
  function pressBridge(target: Target, part: BridgePart, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    const client = { x: ev.clientX, y: ev.clientY }
    const orig = store.get(target.layer, target.id) as Feature
    if (part === 'body') drag = startMove(target, at, client)
    else if (part === 'middle') drag = { kind: 'landing', at, client, active: false, target, orig, preview: null }
    else if ('arm' in part) drag = { kind: 'landing', at, client, active: false, target, orig, arm: part.arm, stair: part.stair, preview: null }
    else drag = { kind: 'span', at, client, active: false, target, orig, side: part.side, preview: null }
    view.redraw()
  }
  /** The left button goes down on something selected in the 3D view: a drag moves everything selected. */
  function pressMove(clicked: Target, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    activeVertex = null
    drag = startMove(clicked, at, { x: ev.clientX, y: ev.clientY })
    view.redraw()
  }
  function* wallsNear(x: number, z: number): Generator<Wall> {
    for (const k of store.hash.query(x - 1, z - 1, x + 1, z + 1)) if (k.startsWith('walls:')) yield store.get('walls', k.slice(6)) as unknown as Wall
  }
  /** The middle of each gate of a wall, on the ground. */
  function gateHandles(f: Feature): { x: number; z: number; gate: number }[] {
    return ((f.gates ?? []) as Wall['gates'])!.map((g, gate) => ({ ...pointAt(f.line, g.at), gate }))
  }
  /** The left button goes down on a gate of the selected wall, on the map or in the 3D view; Ctrl takes the gate out. */
  function pressGate(target: Target, gate: number, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>) {
    const orig = store.get(target.layer, target.id) as Feature
    activeVertex = null
    if (ev.ctrlKey) store.commit(`Remove a gate of ${target.id}`, [{ layer: 'walls', id: target.id, after: dropGate(orig as unknown as Wall, gate) as unknown as Feature }])
    else drag = { kind: 'gate', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, orig, gate, preview: null }
    view.redraw()
  }
  /** The left button goes down on a corner of a selected shape, or the middle of an edge, on the map or in the 3D view; Ctrl removes a corner. */
  function pressVertex(target: Target, handle: Handle, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>, scale: number) {
    if (ev.ctrlKey && !handle.mid) return void removeVertex(target, handle)
    const orig = store.get(target.layer, target.id) as Feature
    activeVertex = handle.mid ? null : { ring: handle.ring, vertex: handle.vertex, shape: ringText(orig, handle.ring) }
    for (const fn of held) fn()
    const { line } = orig
    const end = target.layer === 'walls' && !handle.mid && (handle.vertex === 0 || handle.vertex === line.length / 2 - 1)
    const mates = end ? endsAt(wallsNear(line[2 * handle.vertex], line[2 * handle.vertex + 1]), line[2 * handle.vertex], line[2 * handle.vertex + 1]).filter((m) => m.id !== target.id || m.vertex !== handle.vertex) : []
    drag = { kind: 'vertex', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, orig, handle, scale, preview: null, snap: null, mates, along: [] }
    view.redraw()
  }
  /** The left button goes down on a pillar, or on a leg or the column of it, on the map or in the 3D view. */
  function pressPillar(target: Target, part: PillarPart | undefined, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    const orig = store.get('metroPillars', target.id) as unknown as MetroPillar | undefined
    const g = geometryOf(metroData(store))
    const f = orig && placeOf(g, orig)
    if (!orig || !f) return
    const held = part === undefined ? f : (partsOnMap(g, orig).find((p) => p.part === part) ?? f)
    activeVertex = null
    drag = { kind: 'pillar', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, orig, part, off: { x: held.x - at.x, z: held.z - at.z }, preview: null }
    view.redraw()
  }
  /** The left button goes down on a control point of the metro line in the 3D view; Ctrl removes it. */
  function pressLinePoint(target: Target, p: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey' | 'shiftKey'>) {
    activeVertex = null
    if (ev.ctrlKey) return void (editable(target) && removePoint([target.id]))
    select([target])
    if (editable(target)) drag = { kind: 'point', at: p, client: { x: ev.clientX, y: ev.clientY }, active: false, target, off: { x: 0, z: 0 }, next: null }
    view.redraw()
  }
  /** The left button goes down on the control line in the 3D view: a drag cuts the span there. */
  function pressCut(target: Target, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    activeVertex = null
    select([target])
    if (env.usable('metroPoints')) drag = { kind: 'cut', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, next: null }
    view.redraw()
  }
  /** The left button goes down on a handle of a link, on the map or in the 3D view. */
  function pressLink(target: Target, part: LinkPart, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    const orig = store.get('metroLinks', target.id) as unknown as MetroLink | undefined
    if (!orig) return
    activeVertex = null
    const length = yardOf(store).links.get(target.id)?.length || orig.length || 60
    drag = { kind: 'link', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, part, orig, length, next: null }
    view.redraw()
  }
  /** The left button goes down on a station, or on a handle of it, on the map or in the 3D view. */
  function pressStation(target: Target, part: StationHandle, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    const st = store.get('metroStations', target.id) as unknown as MetroStation | undefined
    if (!st) return
    const g = geometryOf(metroData(store))
    activeVertex = null
    drag = { kind: 'station', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, part, from: nearest(g.centre, at.x, at.z).s, arc: stationArc(g, st), length: st.length, ids: [], plan: null }
    view.redraw()
  }
  /** The round handles on the entrances of a station, or of the one an entrance of which is selected. */
  function entranceHandles(id: string): { x: number; z: number; arm: string }[] {
    const st = shownStation(store, id)
    if (!st) return []
    const g = geometryOf(metroData(store))
    return st.entrances.map((e) => ({ ...entranceSpot(g, st, e), arm: e.id }))
  }
  /** The left button goes down on an entrance, on the map or in the 3D view: a drag takes its stairs along and out. */
  function pressEntrance(target: Target, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    activeVertex = null
    select([target])
    const spot = entranceHandles(target.id).find((h) => h.arm === target.arm)
    if (spot && editable(target)) drag = { kind: 'entrance', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, off: { x: spot.x - at.x, z: spot.z - at.z }, next: null }
    view.redraw()
  }
  /** The round handles of a selected pillar: itself on the line, and the legs or the column beside it. */
  function pillarHandles(id: string, shown = false): { x: number; z: number; part?: PillarPart }[] {
    const d = metroData(store, shown)
    const p = d.pillars.find((v) => v.id === id)
    if (!p) return []
    const g = geometryOf(d)
    const f = placeOf(g, p)
    return f ? [...partsOnMap(g, p).filter((q) => q.part !== 'x').map(({ x, z, part }) => ({ x, z, part })), { ...besideLine(f, 0), part: undefined }] : []
  }
  /** The left button goes down on the point over the roof of a building or the top of a wall in the 3D view: `raise` follows. */
  function pressHeight(target: Target, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    activeVertex = null
    drag = { kind: 'height', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, orig: store.get(target.layer, target.id) as Feature, preview: null }
    view.redraw()
  }
  /** What is held is this many metres higher now, or lower. A building has whole floors, which is what is built. */
  function raise(up: number, ev: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    if (drag?.kind !== 'height') return
    if (!drag.active && Math.hypot(ev.clientX - drag.client.x, ev.clientY - drag.client.y) < DRAG_PX) return
    drag.active = true
    const higher = (from: number) => {
      const was = floorsOf(from)
      const floors = Math.min(MOST_FLOORS, Math.max(1, was + Math.round(up / (heightOf(2) - heightOf(1)))))
      return floors === was ? from : heightOf(floors)
    }
    const h = drag.target.layer === 'walls' ? Math.min(WALL_LIMITS.h[1], Math.max(WALL_LIMITS.h[0], r1(drag.orig.h + up))) : higher(drag.orig.h)
    if (drag.preview?.h === h) return
    drag.preview = { ...drag.orig, h }
    store.setPreviews([{ target: drag.target, feature: drag.preview }])
    view.redraw()
  }
  /** The places of a footbridge that are handles, on the ground. The stairs have theirs only where a metre is this many pixels, or they are on top of the landing. */
  function bridgeHandles(f: Feature, scale: number): { x: number; z: number; part: Exclude<BridgePart, 'body'> }[] {
    if (f.kind === 'junction') {
      const b = f as unknown as JunctionFootbridge
      const lands = junctionLandings(b)
      const stairs = lands.flatMap((l, arm) => b.arms[arm].stairs.map((h, stair) => ({ x: l.x + Math.cos(h + b.dir) * STAIR_POINT, z: l.z + Math.sin(h + b.dir) * STAIR_POINT, part: { arm, stair } })))
      return [...lands.map((l, arm) => ({ x: l.x, z: l.z, part: { arm } })), { x: b.x, z: b.z, part: 'middle' as const }, ...(STAIR_POINT * scale > 22 ? stairs : [])]
    }
    return footbridgeSpan(f as any).map(([x, z], i) => ({ x, z, part: { side: i ? 1 : -1 } }))
  }
  const fitAt = (p: { x: number; z: number }) => env.roads.fitAt(p.x, p.z, SLIDE_REACH)
  const areaText = (rings: Ring[]) => {
    const m2 = rings.reduce((sum, r, i) => sum + (i ? -1 : 1) * Math.abs(area(r)), 0)
    return m2 < 5000 ? `${Math.round(m2)} m²` : `${(m2 / 10000).toFixed(2)} ha`
  }
  /** What a drag has done so far. */
  function dragText(d: Drag): string {
    if (d.kind === 'height') {
      const h = (d.preview ?? d.orig).h
      if (d.target.layer === 'walls') return `${h.toFixed(1)} m high`
      return `${floorsOf(h)} ${floorsOf(h) === 1 ? 'floor' : 'floors'}, ${h} m`
    }
    if (d.kind === 'point' || d.kind === 'cut') return ''
    if (d.kind === 'station') return d.plan ? stationText(d.plan) : ''
    if (d.kind === 'entrance') return d.next ? entranceText(d.next, d.target.arm!) : ''
    if (d.kind === 'pillar') {
      const p = d.preview ?? d.orig
      if (d.part === undefined) return pillarText(metroData(store), p)
      if (d.part === 'column') return `column ${p.dist} m ${p.side === -1 ? 'left' : 'right'}`
      const u = d.part === 'left' ? -p.left! : d.part === 'right' ? p.right! : (p.mid?.[d.part as number] ?? 0)
      return `leg ${Math.abs(u).toFixed(1)} m ${u < 0 ? 'left' : 'right'}`
    }
    if (d.kind === 'gate') return d.preview ? `gate at ${d.preview.gates[d.gate].at.toFixed(1)} m of ${lineLength(d.orig.line).toFixed(1)}` : ''
    if (d.kind === 'vertex' && d.target.layer === 'walls') {
      const f = d.preview ?? d.orig
      const gone = (d.orig.gates?.length ?? 0) - (f.gates?.length ?? 0)
      return `${lineLength(f.line).toFixed(1)} m long${d.along.length ? `, with ${d.along.map((p) => p.target.id).join(', ')}` : ''}${gone ? `, no room for ${gone === 1 ? 'a gate' : `${gone} gates`}` : ''}`
    }
    if (d.kind === 'vertex') return d.preview ? areaText(ringsOf(d.target.layer, d.preview)) : ''
    if (d.kind === 'move' && d.list?.length && !(d.items.length === 1 && d.items[0].target.layer === 'footbridges')) return `${Math.hypot(d.dx, d.dz).toFixed(1)} m`
    return bridgeText(d)
  }
  /** What a footbridge being dragged should say, by the pointer. */
  function bridgeText(d: Drag): string {
    if (d.kind === 'move' && d.list?.length === 1 && d.items[0].target.layer === 'footbridges') {
      const [o, f] = [d.items[0].orig, d.list[0].feature]
      return `${Math.hypot(f.x - o.x, f.z - o.z).toFixed(1)} m${f.kind !== 'junction' && !fitAt(f as any) ? ', not on a road' : ''}`
    }
    if (d.kind === 'landing' && d.preview) {
      const f = d.preview as unknown as JunctionFootbridge
      if (d.arm === undefined) return `${Math.hypot(f.x - d.orig.x, f.z - d.orig.z).toFixed(1)} m`
      const degrees = (a: number) => `${Math.round((((a + f.dir) * 180) / Math.PI + 720) % 360)}°`
      const arm = f.arms[d.arm]
      return d.stair === undefined ? `arm ${d.arm + 1}: ${arm.length} m, ${degrees(arm.angle)}` : `stairs ${degrees(arm.stairs[d.stair])}`
    }
    if (d.kind === 'span' && d.preview) {
      const f = d.preview as unknown as StraightFootbridge
      const skew = skewOf(f, fitAt(f))
      return `footpath ${(d.side < 0 ? f.footLeft : f.footRight).toFixed(1)} m${skew === null ? '' : skew ? `, ${skew}° from square` : ', square'}`
    }
    return ''
  }

  const tool: EditorTool = {
    id: 'select',
    label: 'Select',
    key: 'v',
    cursor: 'default',
    pointerDown(at, ev) {
      // A value typed in the panel but not entered is set now, before a drag takes a copy of the feature.
      ;(document.activeElement as HTMLElement | null)?.blur()
      const sel = single()
      const hit: Hit | null = pick(store.state, store.hash, at.x, at.z, PICK_PX / view.cam.scale, { selected: sel, visible: env.pickable, get: (l, id) => store.get(l, id), trackLine: (id) => yardOf(store).tracks.get(id)?.curve.xz, linkLines: (id) => linkLines(store, id) })
      const client = { x: ev.clientX, y: ev.clientY }
      // The handles of a selected pillar or station go before any road point under them.
      // A selected pillar has a handle on each leg or column, and one on the line.
      if (sel?.layer === 'metroPillars') {
        const near = pillarHandles(sel.id)
          .map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) }))
          .filter((h) => h.d <= (HANDLE_PX * 1.6) / view.cam.scale)
          .sort((a, b) => a.d - b.d)[0]
        if (near && !ev.shiftKey) return pressPillar(sel, near.part, at, ev)
      }
      // So has a selected crossover or scissors.
      if (sel?.layer === 'metroLinks' && editable(sel) && !ev.shiftKey) {
        const near = linkHandles(store, sel.id)
          .map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) }))
          .filter((h) => h.d <= (HANDLE_PX * 1.6) / view.cam.scale)
          .sort((a, b) => a.d - b.d)[0]
        if (near) return pressLink(sel, near.part, at, ev)
      }
      // A selected station has a handle in the middle and one at each end.
      if (sel?.layer === 'metroStations' && editable(sel) && !ev.shiftKey) {
        const dot = entranceHandles(sel.id)
          .map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) }))
          .filter((h) => h.d <= (HANDLE_PX * 1.6) / view.cam.scale)
          .sort((a, b) => a.d - b.d)[0]
        if (dot) return pressEntrance({ layer: 'metroStations', id: sel.id, arm: dot.arm }, at, ev)
        const near = (sel.arm ? [] : stationHandles(store, sel.id))
          .map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) }))
          .filter((h) => h.d <= (HANDLE_PX * 1.6) / view.cam.scale)
          .sort((a, b) => a.d - b.d)[0]
        if (near) return pressStation(sel, near.part, at, ev)
      }
      if (pressPoint(at, ev)) return
      if (view.cam.scale >= POINTS_FROM && env.pickable('roadNodes')) {
        const mouth = mouthNear(at)
        const node = hit?.layer === 'roadNodes' ? store.net.node(hit.id) : undefined
        if (mouth && !(node && Math.hypot(node.x - at.x, node.z - at.z) <= mouth.d)) return pressMouth(mouth.target, at, ev)
      }
      // The landing squares of a selected footbridge are handles.
      if (sel?.layer === 'footbridges') {
        const f = store.get('footbridges', sel.id) as Feature | undefined
        const near = (f ? bridgeHandles(f, view.cam.scale) : [])
          .map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) }))
          .filter((h) => h.d <= (HANDLE_PX * 1.5) / view.cam.scale)
          .sort((a, b) => a.d - b.d)[0]
        if (near) return pressBridge(sel, near.part, at, ev)
      }
      // A selected corner has a handle at each end and one for the radius.
      if (sel?.layer === 'corners') {
        const c = store.get('corners', sel.id) as unknown as Corner | undefined
        if (c) {
          const middle = arcMiddle(c)
          const handles = [...(middle ? [{ part: 'r' as const, x: middle.x, z: middle.z }] : []), { part: 'a' as const, x: c.ax, z: c.az }, { part: 'b' as const, x: c.bx, z: c.bz }]
          const near = handles.map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) })).filter((h) => h.d <= (HANDLE_PX * 1.6) / view.cam.scale).sort((a, b) => a.d - b.d)[0]
          if (near) {
            drag = { kind: 'corner', at, client, active: false, target: sel, orig: c, part: near.part, preview: null, end: null }
            view.redraw()
            return
          }
        }
      }
      const metro = metroPick(at, hit)
      if (metro) {
        if (metro.layer === 'metroPoints' && ev.ctrlKey) return void (editable(metro) && removePoint([metro.id]))
        if (ev.shiftKey) return select(selection.some((t) => same(t, metro)) ? selection.filter((t) => !same(t, metro)) : [...selection, metro])
        select([metro])
        if (metro.layer === 'metroPillars' && editable(metro)) pressPillar(metro, undefined, at, ev)
        if (metro.layer === 'metroStations' && editable(metro)) metro.arm ? pressEntrance(metro, at, ev) : pressStation(metro, 'move', at, ev)
        if (metro.layer === 'metroPoints' && editable(metro)) {
          const p = store.get('metroPoints', metro.id) as unknown as { x: number; z: number }
          drag = { kind: 'point', at, client, active: false, target: metro, off: { x: p.x - at.x, z: p.z - at.z }, next: null }
        }
        const onLine = metro.layer === 'metroSpans' && view.cam.scale >= LINE_FROM && env.pickable('metroPoints') && env.usable('metroPoints')
        if (onLine && controlAt(metroData(store), at, PICK_PX / view.cam.scale) === metro.id) drag = { kind: 'cut', at, client, active: false, target: metro, next: null }
        return
      }
      // So is the middle of each gate of a selected wall.
      if (sel?.layer === 'walls') {
        const f = store.get('walls', sel.id) as Feature | undefined
        const near = (f ? gateHandles(f) : []).map((h) => ({ ...h, d: Math.hypot(h.x - at.x, h.z - at.z) })).filter((h) => h.d <= (HANDLE_PX * 1.6) / view.cam.scale).sort((a, b) => a.d - b.d)[0]
        // A point of the line under the pointer wins, not the middle of a stretch.
        if (near && (!hit?.handle || hit.handle.mid)) return pressGate(sel, near.gate, at, ev)
      }
      if (hit?.handle && sel) {
        pressVertex(sel, hit.handle, at, ev, view.cam.scale)
        return
      }
      if (activeVertex) {
        activeVertex = null
        view.redraw()
      }
      if (hit) {
        const target = { layer: hit.layer, id: hit.id }
        // With Shift a point of a road can be dragged too; a click adds it.
        if (ev.shiftKey && target.layer === 'roadNodes' && !ev.ctrlKey) {
          pressRoad(target, at, ev, 0, true)
          if (drag?.kind === 'road') drag.add = true
          return
        }
        if (ev.shiftKey) {
          select(selection.some((t) => same(t, target)) ? selection.filter((t) => !same(t, target)) : [...selection, target])
          return
        }
        if (isRoad(target)) return pressRoad(target, at, ev, PICK_PX / view.cam.scale)
        // A corner is not moved as a whole.
        if (target.layer !== 'corners' && target.layer !== 'metroLinks' && selection.some((t) => same(t, target)) && editable(target)) {
          drag = startMove(target, at, client)
          return
        }
        select([target])
        return
      }
      drag = { kind: 'box', at, client, active: false, to: at, additive: ev.shiftKey }
    },
    pointerMove(at, ev) {
      if (!drag) return
      if (!drag.active) {
        if (Math.hypot(ev.clientX - drag.client.x, ev.clientY - drag.client.y) < DRAG_PX) return
        drag.active = true
      }
      if (drag.kind === 'box') {
        drag.to = at
        view.redraw()
        return
      }
      if (drag.kind === 'kerb' || drag.kind === 'mouth' || drag.kind === 'bend') return movePoint(drag, at, ev)
      if (drag.kind === 'road') {
        const d = drag
        const dx = at.x - d.at.x,
          dz = at.z - d.at.z
        d.moved = Math.hypot(dx, dz)
        d.edits = d.target.layer === 'roadNodes' ? moveNodes(store.net, [d.target.id], dx, dz) : bent(d, dx, dz)
        // The walls beside it and the footbridges over it go along.
        store.setPreviews([...d.edits, ...store.follow(d.edits as unknown as Edit[])].flatMap((e) => (e.after ? [{ target: { layer: e.layer, id: e.id }, feature: e.after as unknown as Feature }] : [])))
        view.redraw()
        return
      }
      if (drag.kind === 'corner') {
        const d = drag
        const o = d.orig
        if (d.part === 'r') {
          const r = radiusAt(o, at.x, at.z)
          if (r === null) return
          d.preview = { ...o, r }
        } else {
          const end = kerbEnd(env.network(), at, view.cam.scale, ev.altKey || !env.snap.on)
          if (!end) return
          d.end = end
          const still = d.part === 'a' ? { x: o.bx, z: o.bz, dir: o.bdir } : { x: o.ax, z: o.az, dir: o.adir }
          const ends = d.part === 'a' ? cornerEnds(end, still) : cornerEnds(still, end)
          d.preview = { ...o, ...ends }
        }
        store.setPreviews([{ target: d.target, feature: d.preview as unknown as Feature }])
        view.redraw()
        return
      }
      if (drag.kind === 'point' || drag.kind === 'cut') {
        const d = drag
        // Only the points and spans are shown moved: the stations and pillars follow when it is let go.
        if (d.kind === 'point') d.next = movedPoint(metroData(store), d.target.id, at.x + d.off.x, at.z + d.off.z)
        else d.next = cutEdits(store, d.target.id, at, (d.ids ??= { point: store.newId('metroPoints'), span: store.newId('metroSpans') }))
        const old = metroData(store)
        const changed = <T extends { id: string }>(layer: LayerName, was: readonly T[], now: readonly T[]) => now.filter((f) => !was.includes(f)).map((f) => ({ target: { layer, id: f.id }, feature: f as unknown as Feature }))
        store.setPreviews([...changed('metroPoints', old.points, d.next.points), ...changed('metroSpans', old.spans, d.next.spans)])
        view.redraw()
        return
      }
      if (drag.kind === 'link') {
        const d = drag
        const on = linkTrack(yardOf(store), store.trackLine(), d.orig.from)
        d.next = on ? (d.part === 'move' ? slideLink(d.orig, on, [at.x, at.z], d.length) : resizeLink(d.orig, on, d.part, [at.x, at.z], d.length)) : null
        store.setPreviews(d.next ? [{ target: d.target, feature: d.next as unknown as Feature }] : null)
        view.redraw()
        return
      }
      if (drag.kind === 'station') {
        const d = drag
        const s = nearest(geometryOf(metroData(store)).centre, at.x, at.z).s
        const by = s - d.from
        if (d.part === 'north' || d.part === 'south') {
          // the approach ends where the pointer is, past the stretch at full spread
          const st = store.get('metroStations', d.target.id) as unknown as MetroStation
          const apart = splitsOf(metroData(store), st)[d.part]?.apart ?? 0
          d.plan = planApproach(store, d.target.id, d.part, (d.part === 'north' ? d.arc - s : s - d.arc) - d.length / 2 - apart)
        } else {
          // An end takes the other one with it: the middle stays.
          d.plan = planStation(store, d.target.id, d.part === 'move' ? { arc: d.arc + by } : { length: d.length + 2 * d.part * by }, d.ids)
        }
        store.setPreviews(d.plan ? stationPreviews(store, d.plan) : null)
        view.redraw()
        return
      }
      if (drag.kind === 'entrance') {
        const d = drag
        d.next = draggedEntrance(store, d.target.id, d.target.arm!, { x: at.x + d.off.x, z: at.z + d.off.z })
        store.setPreviews(d.next ? [{ target: { layer: 'metroStations', id: d.target.id }, feature: d.next as unknown as Feature }] : null)
        view.redraw()
        return
      }
      if (drag.kind === 'pillar') {
        const d = drag
        d.preview = draggedPillar(store, d.orig, d.part, { x: at.x + d.off.x, z: at.z + d.off.z })
        store.setPreviews([{ target: d.target, feature: d.preview as unknown as Feature }])
        view.redraw()
        return
      }
      if (drag.kind === 'landing') {
        const d = drag
        const o = d.orig as unknown as JunctionFootbridge
        const free = ev.altKey || !env.snap.on
        const [dx, dz] = [at.x - d.at.x, at.z - d.at.z]
        let next: JunctionFootbridge
        // From where the part is, not from where it was grabbed.
        if (d.arm === undefined) next = moveMiddle(o, { x: o.x + dx, z: o.z + dz })
        else {
          const l = junctionLandings(o)[d.arm]
          const ways = env.roads.waysAt(l.x, l.z)
          if (d.stair === undefined) next = dragLanding(o, d.arm, { x: l.x + dx, z: l.z + dz }, ways, env.roads.waysAt, free)
          else {
            const h = o.arms[d.arm].stairs[d.stair] + o.dir
            next = turnStair(o, d.arm, d.stair, { x: l.x + Math.cos(h) * STAIR_POINT + dx, z: l.z + Math.sin(h) * STAIR_POINT + dz }, ways, free)
          }
        }
        d.preview = next as unknown as Feature
        store.setPreviews([{ target: d.target, feature: d.preview }])
        view.redraw()
        return
      }
      if (drag.kind === 'span') {
        const d = drag
        const orig = d.orig as unknown as StraightFootbridge
        // From where the end is, not from where it was grabbed.
        const [x, z] = footbridgeSpan(orig)[d.side < 0 ? 0 : 1]
        const to = { x: x + at.x - d.at.x, z: z + at.z - d.at.z }
        d.preview = dragBridgeEnd(orig, d.side, to, fitAt(orig), ev.altKey || !env.snap.on) as unknown as Feature
        store.setPreviews([{ target: d.target, feature: d.preview }])
        view.redraw()
        return
      }
      if (drag.kind === 'move') {
        const dx = r1(at.x - drag.at.x),
          dz = r1(at.z - drag.at.z)
        const only = drag.items.length === 1 ? drag.items[0] : null
        if (only?.target.layer === 'footbridges' && only.orig.kind !== 'junction' && env.snap.on && !ev.altKey) {
          // One footbridge slides along its road, or on to the next one.
          const orig = only.orig as unknown as StraightFootbridge
          const to = { x: orig.x + at.x - drag.at.x, z: orig.z + at.z - drag.at.z }
          const last = (drag.list?.[0].feature ?? only.orig) as unknown as StraightFootbridge
          drag.list = [{ target: only.target, feature: slideBridge(orig, last, to, fitAt(to), fitAt(orig)) as unknown as Feature }]
          store.setPreviews(drag.list)
          view.redraw()
          return
        }
        drag.dx = dx
        drag.dz = dz
        drag.list = drag.items.map((i) => ({ target: i.target, feature: dx || dz ? translate(i.target.layer, i.from, dx, dz) : i.orig }))
        store.setPreviews(drag.list)
        view.redraw()
        return
      }
      if (drag.kind === 'gate') {
        const next = slideGate(drag.orig as unknown as Wall, drag.gate, alongAt(drag.orig.line, at.x, at.z)) as unknown as Feature
        drag.preview = next
        store.setPreviews([{ target: drag.target, feature: next }])
        view.redraw()
        return
      }
      // The roof is not moved over the ground: see raise.
      if (drag.kind === 'height') return
      const { target, orig, handle } = drag
      const { rings, closed } = shapesOf(target.layer, orig)
      let vertex = handle.vertex
      let source: Ring = rings[handle.ring]
      if (handle.mid) {
        // The first move of an edge middle adds a corner there, then drags it.
        const n = source.length / 2
        const j = (vertex + 1) % n
        const mx = (source[2 * vertex] + source[2 * j]) / 2,
          mz = (source[2 * vertex + 1] + source[2 * j + 1]) / 2
        const grown = source.slice()
        grown.splice((vertex + 1) * 2, 0, r1(mx), r1(mz))
        source = grown
        vertex += 1
      }
      // A closed ring squares to the two points before this one; an open line has no wrap, so no squaring.
      const n = source.length / 2
      const ortho = closed && n >= 3
      const at2 = (k: number): [number, number] => [source[2 * ((k + n) % n)], source[2 * ((k + n) % n) + 1]]
      const s = snapAt(store, env.snap.on, drag.scale, at, ev, {
        vertex: true,
        edge: true,
        ortho,
        prev: ortho ? at2(vertex - 1) : undefined,
        prevPrev: ortho ? at2(vertex - 2) : undefined,
        layers: SNAP_LAYERS,
        exclude: target,
      })
      const moved = source.slice()
      moved[vertex * 2] = s.x
      moved[vertex * 2 + 1] = s.z
      drag.snap = s
      drag.along = []
      // An end that meets other walls takes theirs along; Alt leaves them.
      if (!ev.altKey)
        for (const m of drag.mates) {
          const own = m.id === target.id
          const f = own ? null : (store.get('walls', m.id) as Feature | undefined)
          const line = own ? moved : f?.line.slice()
          if (!line) continue
          line[2 * m.vertex] = s.x
          line[2 * m.vertex + 1] = s.z
          if (f) drag.along.push({ target: { layer: 'walls', id: m.id }, feature: reshape('walls', f, [line]) })
        }
      drag.preview = reshape(target.layer, orig, rings.map((r, k) => (k === handle.ring ? moved : r)))
      store.setPreviews([{ target, feature: drag.preview }, ...drag.along])
      view.redraw()
    },
    pointerUp(_at, ev) {
      if (!drag) return
      const d = drag
      drag = null
      if (d.kind === 'box') {
        if (d.active) boxSelect(d)
        else if (!d.additive) select([])
        view.redraw()
        return
      }
      if (d.kind === 'move') {
        const list = d.list
        store.setPreviews(null)
        if (!d.active || !list) {
          if (!ev.shiftKey && selection.length > 1) select([d.clicked])
        } else {
          const edits = list.filter((p, i) => JSON.stringify(p.feature) !== JSON.stringify(d.items[i].orig)).map((p) => ({ layer: p.target.layer, id: p.target.id, after: p.feature }))
          if (edits.length) store.commit(edits.length === 1 ? `Move ${KIND[edits[0].layer]} ${edits[0].id}` : `Move ${edits.length} features`, edits)
        }
        view.redraw()
        return
      }
      store.setPreviews(null)
      if (d.kind === 'kerb' || d.kind === 'mouth' || d.kind === 'bend') {
        dropPoint(d)
        view.redraw()
        return
      }
      if (d.kind === 'road') {
        if (!d.active) {
          if (d.add) select(selection.some((t) => same(t, d.target)) ? selection.filter((t) => !same(t, d.target)) : [...selection, d.target])
          else if (selection.length > 1 || !same(selection[0], d.target)) select([d.target])
        } else if (d.edits?.length && d.serial === serial()) {
          const { layer, id } = d.target
          const settled = settle(store.net, d.edits)
          store.commit(layer === 'roads' ? `Bend ${id}` : `Move point ${id}`, settled.edits)
          if (settled.merged) env.say?.('Merged with the crossing close by. Undo brings it back.')
        }
        view.redraw()
        return
      }
      if (d.kind === 'point' || d.kind === 'cut') {
        if (d.next) {
          const label = d.kind === 'point' ? `Move point ${d.target.id}` : `Cut span ${d.target.id}`
          if (store.commit(label, lineEdits(store, d.next)) && d.kind === 'cut') select([{ layer: 'metroPoints', id: d.ids!.point }])
        }
        view.redraw()
        return
      }
      if (d.kind === 'entrance') {
        const was = store.get('metroStations', d.target.id)
        if (d.next && JSON.stringify(d.next) !== JSON.stringify(was)) store.commit(`Move entrance ${d.target.arm} of ${d.next.en}`, [{ layer: 'metroStations', id: d.target.id, after: d.next as unknown as Edit['after'] }])
        view.redraw()
        return
      }
      if (d.kind === 'link') {
        if (d.next && JSON.stringify(d.next) !== JSON.stringify(d.orig))
          store.commit(d.part === 'move' ? `Move ${d.target.id}` : `Set the length of ${d.target.id} to ${d.next.length} m`, [{ layer: 'metroLinks', id: d.target.id, after: d.next as unknown as Edit['after'] }])
        view.redraw()
        return
      }
      if (d.kind === 'station') {
        const st = d.plan?.edit.station
        if (d.plan?.edits.length && st) {
          const side = d.part === 'north' || d.part === 'south' ? d.part : undefined
          const label = side ? `Set the ${side} approach of ${st.en} to ${st.split![side]!.length} m` : d.part === 'move' ? `Move ${st.en}` : `Set the length of ${st.en} to ${st.length} m`
          if (store.commit(label, d.plan.edits)) env.say?.(side ? `${label}.` : `${label}. ${stationText(d.plan)}.`)
        }
        view.redraw()
        return
      }
      if (d.kind === 'pillar') {
        if (d.preview && JSON.stringify(d.preview) !== JSON.stringify(d.orig))
          store.commit(d.part === undefined ? `Move ${d.target.id}` : `Set a distance of ${d.target.id}`, [{ layer: 'metroPillars', id: d.target.id, after: d.preview }])
        view.redraw()
        return
      }
      if (d.kind === 'corner') {
        if (d.preview && JSON.stringify(d.preview) !== JSON.stringify(d.orig))
          store.commit(d.part === 'r' ? `Set the radius of ${d.target.id}` : `Move an end of ${d.target.id}`, [{ layer: 'corners', id: d.target.id, after: d.preview as unknown as Feature }])
        view.redraw()
        return
      }
      if (d.kind === 'landing') {
        if (d.preview && JSON.stringify(d.preview) !== JSON.stringify(d.orig)) store.commit(d.arm === undefined ? `Move the middle of ${d.target.id}` : d.stair === undefined ? `Move landing ${d.arm + 1} of ${d.target.id}` : `Turn stairs of ${d.target.id}`, [{ layer: d.target.layer, id: d.target.id, after: d.preview }])
        view.redraw()
        return
      }
      if (d.kind === 'span') {
        if (d.preview && JSON.stringify(d.preview) !== JSON.stringify(d.orig)) store.commit(`Move an end of ${d.target.id}`, [{ layer: d.target.layer, id: d.target.id, after: d.preview }])
        view.redraw()
        return
      }
      if (d.kind === 'height') {
        if (d.preview && d.preview.h !== d.orig.h) store.commit(`Set the height of ${d.target.id}`, [{ layer: d.target.layer, id: d.target.id, after: d.preview }])
        view.redraw()
        return
      }
      if (d.kind === 'gate') {
        if (d.preview && d.preview !== d.orig) store.commit(`Move a gate of ${d.target.id}`, [{ layer: 'walls', id: d.target.id, after: d.preview }])
        view.redraw()
        return
      }
      // The corner that was dragged stays the one Delete removes.
      if (d.preview && activeVertex) activeVertex.shape = ringText(d.preview, activeVertex.ring)
      if (d.preview && JSON.stringify(d.preview) !== JSON.stringify(d.orig))
        store.commit(d.handle.mid ? `Add a corner to ${d.target.id}` : `Move a corner of ${d.target.id}${d.along.length ? ' and what meets it' : ''}`, [{ layer: d.target.layer, id: d.target.id, after: d.preview }, ...d.along.map((p) => ({ layer: p.target.layer, id: p.target.id, after: p.feature }))])
      view.redraw()
    },
    overlay() {},
    activate() {
      inHand = true
    },
    dblClick(at) {
      // The bend handle again: the radius is automatic.
      const grip = gripShown()
      if (!grip || view.cam.scale < POINTS_FROM || Math.hypot(grip.x - at.x, grip.z - at.z) > (HANDLE_PX * 1.6) / view.cam.scale) return
      autoBend(grip.node)
    },
    deactivate() {
      inHand = false
      cancel()
    },
    hint: () => 'Click selects, Shift adds, drag a box to select more. ? shows all controls.',
    help: [
      'Click selects a feature; Shift-click adds it to the selection.',
      'A road is straight from point to point, and rounds itself where exactly two roads meet. Drag its line to add a point there and move it.',
      'Drag a round point to move it, its roads following; the other points of the crossing stay. Dropped within 3 m of another it becomes that one.',
      'Ctrl-click or Delete on the point between two roads removes it: the two become one road. On a point of a crossing it goes into the point beside it; with several selected (Shift-click) they become one. Delete removes selected roads and the points nothing uses.',
      'A road has a point at each end. Width, kerbs and footpath belong to the points: select a point (or a road) and drag its square kerb handles; both kerbs move, with Shift only the grabbed one. Ctrl-click a handle makes it automatic.',
      'Where a road comes out of a crossing is a mouth point. Click it for its width, drag it along the road to move the mouth; Ctrl-click or Delete makes it automatic.',
      'A point between two roads has a diamond handle: drag it along the road for the bend radius, onto the point for a sharp corner, double-click for automatic.',
      'Ctrl+Shift+C / Ctrl+Shift+V copy and paste the properties of a point or a road; paste applies to all that is selected.',
      'Drag empty ground to box-select (features fully inside).',
      'Drag a selection to move all of it.',
      'Footbridge: drag it along its road, or on to another: it stays square on the road and takes its widths. Alt moves it freely. Drag a white square at an end to move that landing out or in, or to turn the footbridge.',
      'Footbridge over a crossing: drag a square to put that landing anywhere; near a footpath it stands on it, its stairs along the road. The round point beyond it turns the stairs, the one in the middle moves the middle alone, and a deck moves all of it. Alt: freely.',
      'Walls beside a road and footbridges over it go along when the road is bent, moved or made wider.',
      'Metro line: drag a round control point to bend it; drag the dashed control line to cut a span and add a point there; Ctrl-click or Delete on a point removes it. Stations and pillars stay on the line.',
      'Metro station: drag it along the line, or drag the handle at an end for its length; pillars beside it are fitted again. Roof, lifts and names are in Properties.',
      'Viaduct pillar: click it and drag it along the line; drag the round handle on a portal leg or an L column across. Delete removes it. Click the deck for its span: type, spacing and catenary are in Properties.',
      'Drag a white square (corner) to reshape; drag a pale diamond (edge middle) to add a corner.',
      'Ctrl-click a corner, or Delete on a clicked corner, removes it (never below 3 points, 2 for a wall).',
      'Wall: an end that meets other walls takes their ends along (Alt leaves them). Drag the round point in a gate to slide it along the wall; Ctrl-click it to take the gate out. Properties adds one.',
      'Corner: click its line, then drag a square end along the kerbs, or the round handle to change the radius. Delete removes it.',
      'Hold Alt to skip snapping for one drag.',
      'Ctrl+C / Ctrl+V / Ctrl+D copy, paste and duplicate; Ctrl+Z / Ctrl+Y undo and redo; Delete removes the selection.',
    ],
  }

  /** Dragged roads as they will be, with a dashed line where they were. */
  function drawRoadPreviews(g: DrawContext) {
    if ((drag?.kind !== 'road' && drag?.kind !== 'bend') || !drag.active) return
    const { ctx } = g
    const was = new Path2D()
    const now = new Path2D()
    const trace = (path: Path2D, line: number[]) => {
      for (let i = 0; i < line.length; i += 2) (i ? path.lineTo(line[i], line[i + 1]) : path.moveTo(line[i], line[i + 1]))
    }
    for (const p of store.previews.values()) {
      if (p.target.layer !== 'roads') continue
      const orig = store.net.road(p.target.id)
      const before = orig && lineOf(store.net, orig)
      const after = store.line(p.feature as unknown as Road)
      if (after) trace(now, after)
      if (before && after && before.join() !== after.join()) trace(was, before)
    }
    ctx.lineWidth = 1.5 * g.px
    ctx.strokeStyle = '#ffffff'
    ctx.setLineDash([5 * g.px, 4 * g.px])
    ctx.stroke(was)
    ctx.setLineDash([])
    ctx.lineWidth = 1.8 * g.px
    ctx.strokeStyle = PALETTE.roadLine
    ctx.stroke(now)
    const to = view.cursor ?? drag.at
    g.label(drag.kind === 'road' ? `${drag.moved.toFixed(1)} m` : pointText(drag), to.x, to.z, { dy: -16, size: 11, fill: '#ffe08a' })
  }

  /** Walls and footbridges that go along with what is dragged, without being selected: their own layers leave them out meanwhile. */
  function drawAlong(g: DrawContext) {
    if (!store.previewCount) return
    const { ctx } = g
    const chosen = new Set(selection.map((t) => `${t.layer}:${t.id}`))
    const walls = new Path2D(),
      decks = new Path2D()
    for (const [k, p] of store.previews) {
      if (chosen.has(k)) continue
      const f = p.feature as any
      if (p.target.layer === 'walls') tracePath(walls, f.line)
      else if (p.target.layer === 'footbridges') for (const ring of f.kind === 'junction' ? junctionShapes(f).rings : [deckCorners(f)]) tracePath(decks, ring, true)
    }
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3 * g.px
    ctx.strokeStyle = PALETTE.wall.stroke
    ctx.stroke(walls)
    ctx.lineWidth = 2 * g.px
    ctx.strokeStyle = PALETTE.footbridge.stroke
    ctx.fillStyle = PALETTE.footbridge.fill
    ctx.fill(decks)
    ctx.stroke(decks)
  }

  /** What the circles of the selected roundabout are, with their measures. */
  function drawRoundabout(g: DrawContext) {
    if (selection.length !== 1 || selection[0].layer !== 'roadNodes') return
    const n = store.shownNode(selection[0].id)
    if (!n?.roundabout) return
    const { r, ring, foot } = n.roundabout
    const { ctx } = g
    const circle = (radius: number, dash: number) => {
      ctx.beginPath()
      ctx.arc(n.x, n.z, radius, 0, Math.PI * 2)
      ctx.setLineDash(dash ? [dash * g.px, dash * g.px] : [])
      ctx.lineWidth = 4 * g.px
      ctx.strokeStyle = PALETTE.selection.outline
      ctx.stroke()
      ctx.lineWidth = 2 * g.px
      ctx.strokeStyle = PALETTE.selection.accent
      ctx.stroke()
      ctx.setLineDash([])
    }
    circle(r, 0)
    circle(r + ring, 6)
    // Beside each other when there is no room between the circles.
    if (r * g.cam.scale < 45) return
    const m = (v: number) => `${v.toFixed(1)} m`
    g.label(`island, radius ${m(r)}${foot ? ` · footpath ${m(foot)}` : ''}`, n.x, n.z, { dy: 22, size: 11, fill: '#ffe08a' })
    g.label(`outer kerb · road ${m(ring)} wide`, n.x, n.z - r - ring, { dy: -11, size: 11, fill: '#ffe08a' })
  }

  const dot = (ctx: CanvasRenderingContext2D, x: number, z: number, r: number, fill: string, stroke: string, width: number) => {
    ctx.beginPath()
    ctx.arc(x, z, r, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = width
    ctx.strokeStyle = stroke
    ctx.stroke()
  }
  /** The mouth points of the crossings in view, drawn like every other road point. */
  function drawMouths(g: DrawContext) {
    if (g.cam.scale < POINTS_FROM || !env.pickable('roadNodes')) return
    for (const node of store.net.nodesIn({ x0: g.lo.x - 90, z0: g.lo.z - 90, x1: g.hi.x + 90, z1: g.hi.z + 90 })) {
      if (store.hidden.has(`roadNodes:${node.id}`)) continue
      for (const p of mouthDots(node.id)) {
        if (p.x < g.lo.x || p.x > g.hi.x || p.z < g.lo.z || p.z > g.hi.z) continue
        dot(g.ctx, p.x, p.z, 3 * g.px, p.auto ? PALETTE.autoMouth : PALETTE.roadNodeFill, p.auto ? PALETTE.handle.outline : PALETTE.roadLine, 1.2 * g.px)
      }
    }
  }
  /** The kerb handles with their widths, and the bend handle. */
  function drawPointHandles(g: DrawContext) {
    if (g.cam.scale < POINTS_FROM || !env.pickable('roadNodes')) return
    for (const h of kerbHandles()) {
      const held = drag?.kind === 'kerb' && drag.side === h.side && same(drag.target, h.spot.target)
      drawHandle(g, h, held, PALETTE.selection.accent)
      const out = (h.side === 'left' ? 26 : -26) * g.px
      g.label(`${h.sides[h.side].toFixed(1)} m`, h.x + h.spot.way.tz * out, h.z - h.spot.way.tx * out, { size: 11 })
      if (h.side === 'left') g.label(`${(h.sides.left + h.sides.right).toFixed(1)} m wide`, h.spot.way.x, h.spot.way.z, { dy: 16, size: 11, fill: '#ffe08a' })
    }
    const grip = gripShown()
    if (grip) {
      const { ctx } = g,
        r = 6 * g.px
      ctx.beginPath()
      ctx.moveTo(grip.x, grip.z - r)
      ctx.lineTo(grip.x + r, grip.z)
      ctx.lineTo(grip.x, grip.z + r)
      ctx.lineTo(grip.x - r, grip.z)
      ctx.closePath()
      ctx.fillStyle = drag?.kind === 'bend' ? PALETTE.selection.accent : PALETTE.handle.vertex
      ctx.fill()
      ctx.lineWidth = g.px
      ctx.strokeStyle = PALETTE.handle.outline
      ctx.stroke()
      g.label(grip.grip.radius ? `r ${grip.grip.radius.toFixed(1)} m` : 'sharp', grip.x, grip.z, { dy: -14, size: 11 })
    }
    if ((drag?.kind === 'kerb' || drag?.kind === 'mouth') && drag.active) {
      const to = view.cursor ?? drag.at
      g.label(pointText(drag), to.x, to.z, { dy: -28, size: 12, fill: '#ffe08a' })
    }
  }

  const layer: MapLayer = {
    id: 'selection',
    draw(g) {
      const { ctx } = g
      const accent = PALETTE.selection.accent
      drawMouths(g)
      drawRoadPreviews(g)
      drawAlong(g)
      drawRoundabout(g)
      // Islands being dragged, as they will be.
      for (const p of store.previews.values()) {
        if (p.target.layer !== 'islands') continue
        const path = new Path2D()
        tracePath(path, roundRing(p.feature.ring as Ring, p.feature.r as number), true)
        ctx.fillStyle = PALETTE.island.fill
        ctx.fill(path)
      }
      if (selection.length) {
        ctx.lineJoin = 'round'
        const shapes = new Path2D()
        const lines = new Path2D()
        /** Station boxes, which lie over the blue deck and want a heavier line. */
        const boxes = new Path2D()
        const dots = new Path2D()
        const r = 8 * g.px
        let primary: Feature | null = null
        selection.forEach((t, n) => {
          const f = (store.previewOf(t.layer, t.id) ?? store.get(t.layer, t.id)) as Feature | undefined
          if (!f) return
          if (n === selection.length - 1) primary = f
          if (t.arm && t.layer === 'metroStations') {
            const st = shownStation(store, t.id)
            const e = st?.entrances.find((v) => v.id === t.arm)
            if (st && e)
              for (const { ring } of entranceRings(geometryOf(metroData(store)), st, e)) {
                for (let i = 0; i < ring.length; i += 2) shapes[i ? 'lineTo' : 'moveTo'](ring[i], ring[i + 1])
                shapes.closePath()
              }
            return
          }
          if (t.arm) {
            const spot = points.spot(t)
            if (spot) {
              dots.moveTo(spot.dot.x + r * 0.7, spot.dot.z)
              dots.arc(spot.dot.x, spot.dot.z, r * 0.7, 0, Math.PI * 2)
            }
            return
          }
          const { rings, closed } = shapesOf(t.layer, f)
          if (rings.length && !closed) {
            for (const ring of rings)
              for (let i = 0; i < ring.length; i += 2) {
                if (i) lines.lineTo(ring[i], ring[i + 1])
                else lines.moveTo(ring[i], ring[i + 1])
              }
          } else if (rings.length) {
            for (const ring of rings) {
              for (let i = 0; i < ring.length; i += 2) {
                if (i) shapes.lineTo(ring[i], ring[i + 1])
                else shapes.moveTo(ring[i], ring[i + 1])
              }
              shapes.closePath()
            }
          } else if (t.layer === 'metroLinks') {
            for (const line of linkLines(store, t.id, true)) tracePath(lines, line as number[])
          } else if (t.layer === 'corners') {
            tracePath(lines, cornerLine(f as unknown as Corner))
          } else if (t.layer === 'metroPillars' || t.layer === 'metroSpans' || t.layer === 'metroStations') {
            // While the line is cut, the old span would hide the old and the new curve.
            if (drag?.kind === 'cut' && drag.next) return
            for (const { line, closed } of metroOutlines(metroData(store, true), t, t.layer === 'metroStations' ? shownStation(store, t.id) : undefined)) {
              const path = t.layer === 'metroStations' ? boxes : closed ? shapes : lines
              for (let i = 0; i < line.length; i += 2) {
                if (i) path.lineTo(line[i], line[i + 1])
                else path.moveTo(line[i], line[i + 1])
              }
              if (closed) path.closePath()
            }
          } else if (t.layer === 'footbridges' && f.kind === 'junction') {
            for (const ring of junctionShapes(f as any).rings) {
              for (let i = 0; i < ring.length; i += 2) {
                if (i) shapes.lineTo(ring[i], ring[i + 1])
                else shapes.moveTo(ring[i], ring[i + 1])
              }
              shapes.closePath()
            }
          } else if (t.layer === 'footbridges') {
            const [a, b] = footbridgeSpan(f as any)
            const dx = b[0] - a[0],
              dz = b[1] - a[1]
            const len = Math.hypot(dx, dz) || 1
            const nx = (-dz / len) * (f.width / 2),
              nz = (dx / len) * (f.width / 2)
            shapes.moveTo(a[0] + nx, a[1] + nz)
            shapes.lineTo(b[0] + nx, b[1] + nz)
            shapes.lineTo(b[0] - nx, b[1] - nz)
            shapes.lineTo(a[0] - nx, a[1] - nz)
            shapes.closePath()
          } else {
            const line: ArrayLike<number> | null = t.layer === 'streets' ? f.line : t.layer === 'roads' ? store.line(f as unknown as Road) : null
            if (line) {
              for (let i = 0; i < line.length; i += 2) {
                if (i) lines.lineTo(line[i], line[i + 1])
                else lines.moveTo(line[i], line[i + 1])
              }
            } else if (Number.isFinite(f.x)) {
              dots.moveTo(f.x + r, f.z)
              dots.arc(f.x, f.z, r, 0, Math.PI * 2)
            }
          }
        })
        ctx.fillStyle = PALETTE.selection.fill
        ctx.fill(shapes)
        ctx.fill(boxes)
        for (const [path, outer, inner] of [
          [shapes, 4.5, 2],
          [lines, 6, 3],
          [dots, 4.5, 2],
          [boxes, 9, 5],
        ] as [Path2D, number, number][]) {
          ctx.strokeStyle = PALETTE.selection.outline
          ctx.lineWidth = outer * g.px
          ctx.stroke(path)
          ctx.strokeStyle = accent
          ctx.lineWidth = inner * g.px
          ctx.stroke(path)
        }
        const s = single()
        const pf = primary as Feature | null
        // The points of a single selected road, when close enough to tell apart.
        if (selection.length === 1 && selection[0].layer === 'roads' && pf && g.cam.scale >= 2) {
          ctx.fillStyle = PALETTE.handle.vertex
          ctx.strokeStyle = PALETTE.handle.outline
          ctx.lineWidth = 2 * g.px
          const ends = [pf.a, pf.b].flatMap((id) => store.shownNode(id) ?? [])
          // Its points at the mouths of crossings too.
          const mouths = points.handled(selection).filter((s) => s.mouth).map((s) => ({ ...s.dot, auto: store.shownNet.road(s.mouth!.road)?.ends?.[s.mouth!.end]?.at === undefined }))
          for (const p of [...ends.map((e) => ({ x: e.x, z: e.z, auto: false })), ...mouths]) dot(ctx, p.x, p.z, 5.5 * g.px, p.auto ? PALETTE.autoMouth : PALETTE.handle.vertex, PALETTE.handle.outline, 2 * g.px)
        }
        if (s && pf && s.layer === 'footbridges') {
          const h = (HANDLE_PX * g.px) / 2
          ctx.lineWidth = g.px
          ctx.strokeStyle = PALETTE.handle.outline
          for (const { x, z, part } of bridgeHandles(pf, g.cam.scale)) {
            const [arm, stair, side] = typeof part === 'string' ? [] : 'arm' in part ? [part.arm, part.stair] : [undefined, undefined, part.side]
            const active = (drag?.kind === 'landing' && side === undefined && drag.arm === arm && drag.stair === stair) || (drag?.kind === 'span' && drag.side === side)
            ctx.fillStyle = active ? accent : PALETTE.handle.vertex
            ctx.beginPath()
            if (part === 'middle' || stair !== undefined) ctx.arc(x, z, h * 1.2, 0, Math.PI * 2)
            else ctx.rect(x - h, z - h, h * 2, h * 2)
            ctx.fill()
            ctx.stroke()
          }
          const text = drag?.active ? bridgeText(drag) : ''
          if (text) g.label(text, view.cursor?.x ?? pf.x, view.cursor?.z ?? pf.z, { dy: -18, size: 12, fill: '#ffe08a' })
        }
        if (s && pf && s.layer === 'corners') {
          const c = pf as unknown as Corner
          const part = drag?.kind === 'corner' ? drag.part : null
          drawHandle(g, { x: c.ax, z: c.az }, part === 'a', accent)
          drawHandle(g, { x: c.bx, z: c.bz }, part === 'b', accent)
          const middle = arcMiddle(c)
          if (middle) {
            ctx.beginPath()
            ctx.arc(middle.x, middle.z, (HANDLE_PX / 1.6) * g.px, 0, Math.PI * 2)
            ctx.fillStyle = part === 'r' ? accent : PALETTE.handle.vertex
            ctx.fill()
            ctx.lineWidth = g.px
            ctx.strokeStyle = PALETTE.handle.outline
            ctx.stroke()
          }
          if (drag?.kind === 'corner' && drag.active) {
            const to = view.cursor ?? drag.at
            g.label(radiusText(c), to.x, to.z, { dy: -18, size: 12, fill: '#ffe08a' })
            if (drag.end) drawSnapMarker(g, { x: drag.end.x, z: drag.end.z, kind: drag.end.snapped ? 'edge' : 'none' })
          }
        }
        if (s && pf && s.layer === 'walls')
          for (const h of gateHandles(pf)) {
            ctx.beginPath()
            ctx.arc(h.x, h.z, (HANDLE_PX / 1.6) * g.px, 0, Math.PI * 2)
            ctx.fillStyle = drag?.kind === 'gate' && drag.gate === h.gate ? accent : PALETTE.handle.vertex
            ctx.fill()
            ctx.lineWidth = g.px
            ctx.strokeStyle = PALETTE.handle.outline
            ctx.stroke()
          }
        if (s && s.layer === 'metroStations')
          for (const h of entranceHandles(s.id)) dot(ctx, h.x, h.z, 5 * g.px, s.arm === h.arm ? accent : PALETTE.handle.vertex, PALETTE.handle.outline, 2 * g.px)
        if (s && s.layer === 'metroLinks')
          for (const h of linkHandles(store, s.id, true)) dot(ctx, h.x, h.z, (h.part === 'move' ? 6 : 5) * g.px, drag?.kind === 'link' && drag.part === h.part ? accent : PALETTE.handle.vertex, PALETTE.handle.outline, 2 * g.px)
        if (s && s.layer === 'metroStations' && !s.arm)
          for (const h of stationHandles(store, s.id)) dot(ctx, h.x, h.z, (h.part === 'move' ? 6 : 5) * g.px, drag?.kind === 'station' && drag.part === h.part ? accent : PALETTE.handle.vertex, PALETTE.handle.outline, 2 * g.px)
        if (s && s.layer === 'metroPillars')
          for (const h of pillarHandles(s.id, true)) dot(ctx, h.x, h.z, 5 * g.px, drag?.kind === 'pillar' && drag.part === h.part ? accent : PALETTE.handle.vertex, PALETTE.handle.outline, 2 * g.px)
        if (s && pf && selection.length === 1) {
          const h = (HANDLE_PX * g.px) / 2
          ctx.lineWidth = g.px
          ctx.strokeStyle = PALETTE.handle.outline
          const { rings: handleRings, closed: handleClosed } = shapesOf(s.layer, pf)
          handleRings.forEach((ring, k) => {
            const n = ring.length / 2
            for (let i = 0; i < n; i++) {
              const x = ring[2 * i],
                z = ring[2 * i + 1]
              if (x < g.lo.x - h || x > g.hi.x + h || z < g.lo.z - h || z > g.hi.z + h) continue
              const active = activeVertex?.ring === k && activeVertex.vertex === i
              ctx.fillStyle = active ? accent : PALETTE.handle.vertex
              ctx.fillRect(x - h, z - h, h * 2, h * 2)
              ctx.strokeRect(x - h, z - h, h * 2, h * 2)
              if (!handleClosed && i === n - 1) continue
              const j = (i + 1) % n
              const mx = (x + ring[2 * j]) / 2,
                mz = (z + ring[2 * j + 1]) / 2
              if (Math.hypot(ring[2 * j] - x, ring[2 * j + 1] - z) * g.cam.scale < 16) continue
              const m = h * 0.7
              ctx.fillStyle = PALETTE.handle.edge
              ctx.beginPath()
              ctx.moveTo(mx, mz - m)
              ctx.lineTo(mx + m, mz)
              ctx.lineTo(mx, mz + m)
              ctx.lineTo(mx - m, mz)
              ctx.closePath()
              ctx.fill()
              ctx.stroke()
            }
          })
        }
      }
      if (inHand) drawPointHandles(g)
      if (drag?.kind === 'vertex' && drag.active && drag.snap) drawSnapMarker(g, drag.snap)
      if (drag?.kind === 'box' && drag.active) {
        const r = box(drag.at, drag.to)
        ctx.fillStyle = 'rgba(0,229,255,0.08)'
        ctx.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0)
        ctx.strokeStyle = accent
        ctx.lineWidth = g.px
        ctx.setLineDash([6 * g.px, 4 * g.px])
        ctx.strokeRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0)
        ctx.setLineDash([])
      }
    },
  }

  return {
    tool,
    layer,
    /** Everything selected; the last one is the primary. */
    get selection(): readonly Target[] {
      return selection
    },
    get selected(): Target | null {
      return selection[selection.length - 1] ?? null
    },
    get activeVertex() {
      return activeVertex
    },
    select,
    cancel,
    refusal,
    /** The road points as they are seen, and copy and paste of properties. */
    points,
    /** The handles of the selected points, as the map has them or for a view with `scale` pixels to a metre. */
    handles(scale?: number) {
      const grip = gripShown(scale)
      return {
        kerbs: kerbHandles().map((h) => ({ target: h.spot.target, side: h.side, x: h.x, z: h.z, out: h.sides[h.side], width: h.sides.left + h.sides.right, way: h.spot.way })),
        bend: grip && { x: grip.x, z: grip.z, ux: grip.grip.ux, uz: grip.grip.uz, turn: grip.grip.turn, radius: grip.grip.radius, tangent: grip.grip.tangent },
      }
    },
    copyProperties() {
      const done = points.copy(selection)
      env.say?.(done.text, done.bad)
    },
    pasteProperties() {
      if (selection.some((t) => (t.layer === 'roads' || t.layer === 'roadNodes') && !env.usable(t.layer))) return void env.say?.(refusal(selection.map((t) => t.layer)), true)
      const done = points.paste(selection)
      env.say?.(done.text, done.bad)
    },
    pressRoad,
    pressKerb,
    pressBend,
    pressMouth,
    autoBend,
    mouthDots,
    pressBridge,
    pressMove,
    pressVertex,
    pressPillar,
    pressStation,
    pressLink,
    pressEntrance,
    pressLinePoint,
    raisePoints,
    trackHeights,
    pressCut,
    pillarHandles,
    pressHeight,
    pressGate,
    gateHandles,
    raise,
    bridgeHandles,
    /** The button is down on something, dragged yet or not. */
    get holding() {
      return !!drag
    },
    /** What is being dragged, and how far or into what; null when nothing is. */
    get dragged(): { target: Target; text: string } | null {
      if (!drag?.active || drag.kind === 'box') return null
      const target = drag.kind === 'move' ? drag.clicked : drag.target
      return { target, text: drag.kind === 'road' ? `${drag.moved.toFixed(1)} m` : drag.kind === 'kerb' || drag.kind === 'mouth' || drag.kind === 'bend' ? pointText(drag) : dragText(drag) }
    },
    /** True when the last deleteSelected has told its outcome itself, so that nothing more need be said. */
    get said() {
      return said
    },
    describe: () => describeAll(store, selection),
    onVertex(fn: () => void) {
      held.add(fn)
      return () => void held.delete(fn)
    },
    onSelect(fn: (t: readonly Target[]) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /**
     * Deletes the active corner, or else everything selected that can be edited, as one step; true when it did.
     * `said` then tells whether it has told so itself.
     */
    deleteSelected(): boolean {
      said = false
      const s = single()
      if (s && activeVertex) return removeVertex(s, activeVertex)
      const exits = selection.filter((t) => t.layer === 'metroStations' && t.arm)
      if (exits.length && exits.length === selection.length) {
        said = true
        if (!env.usable('metroStations')) return (env.say?.(refusal(['metroStations']), true), false)
        cancel()
        const edits = [...new Set(exits.map((t) => t.id))].map((id): Edit => {
          const st = store.get('metroStations', id) as unknown as MetroStation
          return { layer: 'metroStations', id, after: { ...st, entrances: st.entrances.filter((e) => !exits.some((t) => t.id === id && t.arm === e.id)) } as unknown as Edit['after'] }
        })
        return store.commit(exits.length === 1 ? `Remove entrance ${exits[0].arm}` : `Remove ${exits.length} entrances`, edits)
      }
      // A mouth point cannot be taken away: it goes back to automatic.
      if (selection.length && selection.every((t) => t.arm)) {
        said = true
        if (!env.usable('roads')) return (env.say?.(refusal(['roads']), true), false)
        cancel()
        return reset(selection)
      }
      const points = selection.filter((t) => t.layer === 'metroPoints' && editable(t))
      if (points.length) {
        cancel()
        return removePoint(points.map((t) => t.id))
      }
      const targets = selection.filter((t) => t.layer !== 'metroStations' && (editable(t) || (t.layer === 'roads' && env.usable('roads'))))
      if (selection.length && selection.every((t) => t.layer === 'metroStations')) {
        said = true
        env.say?.('A station is not deleted here: the line stops at it.', true)
        return false
      }
      if (!targets.length) {
        if (selection.every((t) => t.layer === 'metroSpans')) {
          said = true
          env.say?.('A span is part of the line and is not deleted: select its pillars.', true)
          return false
        }
        const nodes = selection.filter((t) => t.layer === 'roadNodes' && !t.arm).map((t) => t.id)
        if (!nodes.length || !env.usable('roads')) {
          const why = refusal(selection.map((t) => t.layer))
          if (why) {
            said = true
            env.say?.(why, true)
          }
          return false
        }
        cancel()
        return dissolveNodes(nodes)
      }
      cancel()
      const roads = targets.filter((t) => t.layer === 'roads').map((t) => t.id)
      return store.commit(targets.length === 1 ? `Delete ${KIND[targets[0].layer]} ${targets[0].id}` : `Delete ${targets.length} features`, [
        ...targets.filter((t) => t.layer !== 'roads').map((t) => ({ layer: t.layer, id: t.id, after: null })),
        ...deleteRoads(store.net, roads),
      ])
    },
  }
}

export type SelectTool = ReturnType<typeof createSelectTool>
