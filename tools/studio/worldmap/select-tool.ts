// The World Map's select tool: click or Shift-click to pick features, drag on empty ground to box-select,
// drag a selected feature to move everything selected, drag a corner (or an edge middle, which adds a
// corner) to reshape it. Dragging only changes previews; letting go commits one undoable step.
// Coordinates are rounded to 0.1 m; corners snap to other features unless Alt is held.
// A road is bent softly; a point of a crossing moves alone, its roads following (src/worldmap/roadedit.ts).
import { cornerLine, roundRing } from '../../../src/worldmap/corner.ts'
import { arcMiddle, cornerEnds, radiusAt } from '../../../src/worldmap/kerb.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { area } from '../../../src/worldmap/layout.ts'
import { SLIDE_REACH, STAIR_POINT, dragBridgeEnd, dragLanding, moveMiddle, skewOf, slideBridge, turnStair } from '../../../src/worldmap/footbridge-edit.ts'
import { MOST_FLOORS, floorsOf, heightOf } from '../../../src/buildingspec.ts'
import { footbridgeSpan, junctionLandings, pick, ringsOf, shapesOf, withShapes } from '../../../src/worldmap/spatial.ts'
import { bendRoad, curveRoad, deleteRoads, lineOf, moveNodes, movePoint, pointNear, project, removePoint, settle, takeOut } from '../../../src/worldmap/roadedit.ts'
import type { RoadEdit, RoadNet } from '../../../src/worldmap/roadedit.ts'
import { addKerbPoint, dropKerbPoint, moveKerb, withKerbPoints } from '../../../src/worldmap/kerbedit.ts'
import { alongAt, dropGate, endsAt, reshapeWall, slideGate } from '../../../src/worldmap/wall-edit.ts'
import { lineLength, pointAt } from '../../../src/worldmap/walls.ts'
import { moveBoundary } from '../../../src/worldmap/viaduct.ts'
import type { Hit, Target } from '../../../src/worldmap/spatial.ts'
import type { Corner, JunctionFootbridge, LayerName, Ring, Road, RoadNode, StraightFootbridge, TreeSpecies, Wall } from '../../../src/worldmap/types.ts'
import { WALL_LIMITS } from '../../../src/worldmap/types.ts'
import { EDITABLE, translate } from './clipboard'
import { kerbEnd, radiusText, tracePath } from './corner-tools'
import type { End } from './corner-tools'
import { drawSnapMarker, snapAt } from './draw-tools'
import type { Snapped } from './draw-tools'
import { deckCorners, junctionShapes } from './footbridge-geom'
import type { RoadIndex } from './footbridge-geom'
import { PALETTE } from './palette'
import { beside } from './road-built'
import { SIDES, createRoadKerbs, sideName } from './road-kerbs'
import type { KerbHandle, KerbHeld, Kerbs, Side } from './road-kerbs'
import type { KerbPoint } from '../../../src/worldmap/kerbedit.ts'
import { placeBy } from '../../../src/worldmap/nose.ts'
import { createRoadNoses } from './road-noses'
import type { NoseEnd, NoseHeld } from './road-noses'
import { roadSettings } from './road-settings'
import type { Edit, MapStore } from './store'
import type { EditorTool, SnapState } from './toolbox'
import { bandPath, centreAt, chainageOf, drawHandle, snapChainage } from './viaduct-draw'
import type { ChainageSnap } from './viaduct-draw'
import type { DrawContext, MapLayer, Point, WorldMapView } from './view'

export { EDITABLE }

const PICK_PX = 7
const HANDLE_PX = 6
/** How near a kerb of the selected road is taken hold of, and how wide the road must be drawn for that. */
const KERB_PX = 6
const KERBS_FROM_PX = 18
/** Pointer travel before a press becomes a drag. */
const DRAG_PX = 3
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
  viaductSections: 'viaduct sections',
  roads: 'roads',
  roadNodes: 'roads',
  corners: 'corners',
  islands: 'traffic islands',
  walls: 'walls',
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
  | { kind: 'boundary'; at: Point; client: Client; active: boolean; target: Target; edge: 'start' | 'end'; /** Pixels to a metre where it was taken hold of in the 3D view. */ scale?: number; list: { target: Target; feature: Feature }[] | null; snap: ChainageSnap | null }
  /** An end of the span of a straight footbridge: left -1, right 1. */
  | { kind: 'span'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; side: -1 | 1; preview: Feature | null }
  /** An end (a, b) or the radius handle (r) of the selected corner. */
  | { kind: 'corner'; at: Point; client: Client; active: boolean; target: Target; orig: Corner; part: 'a' | 'b' | 'r'; preview: Corner | null; end: End | null }
  | { kind: 'box'; at: Point; client: Client; active: boolean; to: Point; additive: boolean }
  /** A kerb of the selected road; `added`: at a new width point. */
  | { kind: 'kerb'; at: Point; client: Client; active: boolean; target: Target; held: KerbHeld; added: boolean; serial: number }
  /** The end of a median at a crossing. */
  | { kind: 'nose'; at: Point; client: Client; active: boolean; target: Target; held: NoseHeld; serial: number }
  /** A road (s: where it was grabbed) or a node being dragged; serial tells whether the data changed meanwhile. */
  | { kind: 'road'; at: Point; client: Client; active: boolean; target: Target; s: number; serial: number; edits: RoadEdit[] | null; alt: boolean; /** How near a point of the road a click must be, metres. */ reach: number; /** Pressed with Shift: a click adds it to the selection. */ add?: boolean; /** Selected by this very press: a click then takes the road, not a point of it. */ fresh: boolean; moved: number }

const same = (a: Target | null | undefined, b: Target | null | undefined) => !!a && !!b && a.layer === b.layer && a.id === b.id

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
  viaductSections: 'viaduct section',
  corners: 'corner',
  islands: 'island',
  walls: 'wall',
}

/** The feature with these point lists; the gates of a wall stay where they are. */
const reshape = (layer: LayerName, f: Feature, rings: Ring[]): Feature => (layer === 'walls' ? (reshapeWall(f as unknown as Wall, rings[0]) as unknown as Feature) : withShapes(layer, f, rings))

/** One line about a feature for the panel: id, kind, height, style. */
export function describe(store: MapStore, t: Target | null): string {
  if (!t) return 'nothing selected'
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
    case 'viaductSections':
      return `${t.id} · ${f.type} section · ${f.start}-${f.end} m · ${(f.end - f.start).toFixed(1)} m long`
    case 'roads':
      return `${t.id} · road · ${[...new Set((f.spans as { type: string }[]).map((s) => s.type))].join('/')}${f.spans[0]?.name ? ' · ' + f.spans[0].name : ''}`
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
  /** Roads have other widths on trial, or no longer. */
  tried?: () => void
  say?: (text: string, bad?: boolean) => void
}

export function createSelectTool(view: WorldMapView, store: MapStore, env: SelectEnv) {
  let selection: Target[] = []
  /** The corner that was clicked, with the text of its ring: once that changes, the corner may be another one. */
  let activeVertex: { ring: number; vertex: number; shape: string } | null = null
  /** The point of the selected road that was clicked, by how far along the road it is: a width point, or one that may become one. */
  let activeKerb: { id: string; s: number; side: Side } | null = null
  /** A kerb under the pointer, where a click makes a width point. */
  let overKerb: { s: number; side: Side } | KerbHandle | null = null
  const roadKerbs = createRoadKerbs({ store, roads: env.roads, network: env.network })
  const roadNoses = createRoadNoses({ store, roads: env.roads, network: env.network })
  /** The end of a median that was clicked, and one under the pointer. */
  let activeNose: { id: string; end: 'a' | 'b' } | null = null
  let overNose: NoseEnd | null = null
  /** Whether the last delete has told its outcome itself. */
  let said = false
  let drag: Drag | null = null
  const listeners = new Set<(t: readonly Target[]) => void>()

  const sameList = (a: readonly Target[], b: readonly Target[]) => a.length === b.length && a.every((t, i) => same(t, b[i]))

  function select(next: Target | readonly Target[] | null) {
    const list = next ? (Array.isArray(next) ? [...(next as Target[])] : [next as Target]) : []
    const seen = new Set<string>()
    const clean = list.filter((t) => {
      const k = `${t.layer}:${t.id}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    if (sameList(clean, selection)) {
      // A click on it again lets go of its corner.
      if (activeVertex || activeKerb || activeNose) view.redraw()
      activeVertex = null
      activeNose = null
      setActiveKerb(null)
      return
    }
    overKerb = null
    overNose = null
    activeKerb = null
    activeNose = null
    selection = clean.map((t) => ({ layer: t.layer, id: t.id }))
    activeVertex = null
    for (const fn of listeners) fn(selection)
    view.redraw()
  }

  const ringText = (f: Feature | undefined, ring: number) => (f && selection.length ? String(shapesOf(selection[0].layer, f).rings[ring]) : '')

  // Features that are gone (undone creation, discard, deleted) cannot stay selected.
  store.subscribe(() => {
    roadNoses.forget()
    if (!selection.length) return
    if (activeVertex && ringText(store.get(selection[0].layer, selection[0].id) as Feature | undefined, activeVertex.ring) !== activeVertex.shape) {
      activeVertex = null
      view.redraw()
    }
    const left = selection.filter((t) => store.get(t.layer, t.id))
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
  /** The road graph with the dragged nodes where they are now. */
  const shownNet: Pick<RoadNet, 'node'> = { node: (id) => (store.previewOf('roadNodes', id) as RoadNode | undefined) ?? store.net.node(id) }

  function removeRoadPoint(id: string, at: Point, tol: number) {
    const road = store.net.road(id)
    const line = road && lineOf(store.net, road)
    if (!road || !line) return
    const k = pointNear(line, at.x, at.z, Math.max(2, tol))
    if (k < 0) return void env.say?.('No point of the road there to remove. The ends are crossings and stay.', true)
    store.commit(`Remove a point of ${id}`, [{ layer: 'roads', id, after: removePoint(road, k) }])
  }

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

  function cancel() {
    if (!drag) return
    const wasKerb = drag.kind === 'kerb'
    drag = null
    if (wasKerb) tryRoads([])
    store.setPreviews(null)
    view.redraw()
  }

  // --- The kerbs of the selected road ---

  const kerbListeners = new Set<() => void>()
  function setActiveKerb(next: typeof activeKerb) {
    if (next?.id === activeKerb?.id && next?.s === activeKerb?.s && next?.side === activeKerb?.side) return
    activeKerb = next
    for (const fn of kerbListeners) fn()
    view.redraw()
  }
  /** Roads as they would be: shown without their crossings blended until the edit is made. */
  function tryRoads(roads: Road[]) {
    if (!roads.length && !store.trialRoads.size) return
    store.setTrialRoads(roads)
    env.tried?.()
  }
  /** The kerbs of the one road that is selected, as they are now; null when they cannot be taken hold of. */
  function kerbs(plain = false): Kerbs | null {
    const t = selection.length === 1 && selection[0].layer === 'roads' ? selection[0] : null
    if (!t || !env.usable('roads') || (drag && drag.kind !== 'kerb')) return null
    return roadKerbs.of(t.id, drag?.kind === 'kerb' ? drag.held : undefined, plain)
  }
  /** The width point that was clicked, among those there are now. */
  function activePoint(k: Kerbs): KerbHandle | null {
    if (drag?.kind === 'kerb') return drag.held.handle
    if (!activeKerb || activeKerb.id !== k.road.id) return null
    const { s, side } = activeKerb
    const index = k.points.findIndex((p) => Math.abs(p.s - s) < 1.5)
    return index < 0 ? null : { index, side }
  }
  /** Kerbs too close together on the screen have no handles: the line itself is there. */
  const kerbsShown = (k: Kerbs, scale: number) => {
    const w = k.points[0]
    return !!w && (w.left + w.right) * scale >= KERBS_FROM_PX
  }
  function dropKerb(k: Kerbs, index: number): boolean {
    const next = k.road.widths ? dropKerbPoint(store.net, k.road, k.points, index) : null
    if (!next) {
      env.say?.(k.road.widths ? 'The last width point stays. Set the width to 0 in Properties to make it automatic again.' : `${k.road.id} has no width points yet: drag a kerb to make them. To delete the road, click its middle line first.`, true)
      return false
    }
    setActiveKerb(null)
    return store.commit(`Take out a width point of ${k.road.id}`, [{ layer: 'roads', id: k.road.id, after: next as unknown as Feature }])
  }
  /** The left button goes down on a kerb of the selected road, on the map or in the 3D view (`scale`: pixels to a metre there): on a handle, or anywhere for a new width point. Ctrl takes the width point out. */
  function pressKerb(where: KerbHandle | { s: number; side: Side }, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>, scale: number) {
    const k = kerbs()
    if (!k) return
    activeVertex = null
    activeNose = null
    if (ev.ctrlKey) {
      if ('index' in where) dropKerb(k, where.index)
      return
    }
    const { held, added } = 'index' in where ? { held: roadKerbs.hold(k, where, at, scale), added: false } : roadKerbs.holdLine(k, where.s, where.side, at, scale)
    overKerb = null
    drag = { kind: 'kerb', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target: { layer: 'roads', id: k.road.id }, held, added, serial: serial() }
    view.redraw()
  }
  // --- The ends of its median ---

  /** Where the median of the one road that is selected ends at its crossings. */
  function noses(): NoseEnd[] {
    const t = selection.length === 1 && selection[0].layer === 'roads' ? selection[0] : null
    if (!t || !env.usable('roads')) return []
    if (drag) return drag.kind === 'nose' ? [drag.held.nose] : []
    return roadNoses.of(t.id)
  }
  const isNose = (n: NoseEnd, a: { id: string; end: 'a' | 'b' } | null) => !!a && a.id === n.road.id && a.end === n.end
  const activeNoseOf = () => (activeNose && !drag ? noses().find((n) => isNose(n, activeNose)) : undefined)
  /** Where the end is now, dragged or not. */
  /** Its dots on the middle line: the width points between its ends. Its own ends are points of the network, and are moved as such. */
  function dotsOf(k: Kerbs): { index: number; x: number; z: number }[] {
    const nodes = [k.road.a, k.road.b].flatMap((id) => store.net.node(id) ?? [])
    const ends = [...noses().map((n) => placeBy(n.line, n.mouth)), ...nodes]
    return k.points.map((p, index) => ({ index, x: k.way(p.s).x, z: k.way(p.s).z })).filter((d) => !ends.some((e) => Math.hypot(e.x - d.x, e.z - d.z) < 3))
  }
  const dotUnder = (k: Kerbs, p: Point, scale: number) =>
    dotsOf(k)
      .map((d) => ({ ...d, d: Math.hypot(d.x - p.x, d.z - p.z) }))
      .filter((d) => d.d < (HANDLE_PX * 1.5) / scale)
      .sort((a, b) => a.d - b.d)[0]
  function pressDot(k: Kerbs, index: number, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>, scale: number) {
    if (ev.ctrlKey) return void dropKerb(k, index)
    activeVertex = null
    activeNose = null
    drag = { kind: 'kerb', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target: { layer: 'roads', id: k.road.id }, held: roadKerbs.holdDot(k, index, at, scale), added: false, serial: serial() }
    view.redraw()
  }
  /** Where the median of a road ends there, or the road itself. */
  const nosePlace = (n: NoseEnd): Point => (drag?.kind === 'nose' && drag.held.now) || n.tip
  function noseUnder(p: Point, scale: number): NoseEnd | null {
    let best = (HANDLE_PX * 1.8) / scale,
      found: NoseEnd | null = null
    for (const n of noses()) {
      const d = Math.hypot(n.tip.x - p.x, n.tip.z - p.z)
      if (d < best) [best, found] = [d, n]
    }
    return found
  }
  function commitNose(n: NoseEnd, to: Point | null, label: string): boolean {
    return store.commit(label, [{ layer: 'roads', id: n.road.id, after: roadNoses.edited(n, to) as unknown as Feature }])
  }
  /** The median ends by itself again. */
  function dropNose(n: NoseEnd): boolean {
    activeNose = null
    setActiveKerb(null)
    view.redraw()
    if (n.set) return commitNose(n, null, `End point of ${n.road.id} by itself`)
    env.say?.('The crossing puts this end point here by itself. Drag it to set another place. To delete the road, click its line first.', true)
    return false
  }
  /** The left button goes down on the end of a median, on the map or in the 3D view. Ctrl lets it end by itself. */
  function pressNose(n: NoseEnd, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>, scale: number) {
    activeVertex = null
    setActiveKerb(null)
    if (ev.ctrlKey) return void dropNose(n)
    overNose = null
    drag = { kind: 'nose', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target: { ...selection[0] }, held: roadNoses.hold(n, at, scale), serial: serial() }
    view.redraw()
  }
  /** The median as it will be while its end is dragged, x, z pairs. */
  const noseShape = (): number[] => (drag?.kind === 'nose' && drag.active ? roadNoses.shape(drag.held) : [])

  /**
   * The point whose width can be set: the one of the selected road that was clicked, with a width point made
   * there if it has none, or the point between two roads or at a dead end that is selected. A crossing has no width of its
   * own: that comes from its roads.
   */
  function spot(plain = false): { k: Kerbs; points: KerbPoint[]; index: number; side: Side } | null {
    const t = selection.length === 1 ? selection[0] : null
    if (t?.layer === 'roadNodes' && env.usable('roads') && !drag) {
      const at = store.net.at(t.id)
      if (!at.length || at.length > 2 || store.net.node(t.id)?.roundabout || at[0].a === at[0].b || at[0].id === at[1]?.id) return null
      const k = roadKerbs.of(at[0].id, undefined, plain)
      return k && k.points.length ? { k, points: k.points, index: k.road.a === t.id ? 0 : k.points.length - 1, side: 'left' } : null
    }
    const k = kerbs(plain)
    if (!k || !k.points.length) return null
    const own = activePoint(k)
    if (own) return { k, points: k.points, ...own }
    if (!activeKerb || activeKerb.id !== k.road.id) return null
    const { s, side } = activeKerb,
      last = k.points.length - 1
    // Inside the crossing it is the road's end point that counts.
    if (s <= k.built.s0 + 0.5) return { k, points: k.points, index: 0, side }
    if (s >= k.built.s1 - 0.5) return { k, points: k.points, index: last, side }
    const made = addKerbPoint(k.points, s)
    if (made) return { k, ...made, side }
    return { k, points: k.points, index: k.points.reduce((a, q, i) => (Math.abs(q.s - s) < Math.abs(k.points[a].s - s) ? i : a), 0), side }
  }
  /** The width of the road at the point that was clicked, to either side by name; null when none is. */
  function kerbWidth(): { width: number; left: number; right: number; names: Record<Side, string>; s: number; end: boolean } | null {
    const at = spot()
    if (!at) return null
    const { left, right, s } = at.points[at.index],
      w = at.k.way(s)
    return { width: Math.round((left + right) * 10) / 10, left, right, names: { left: sideName(w, 'left'), right: sideName(w, 'right') }, s, end: isEnd(at.k, s) }
  }
  /** Whether a place along the road is where it meets a crossing. */
  const isEnd = (k: Kerbs, s: number) => (k.built.s0 > 0.5 && Math.abs(s - k.built.s0) < 1) || (k.built.s1 < k.at[k.at.length - 1] - 0.5 && Math.abs(s - k.built.s1) < 1)
  /** Sets it, half of the change on either side, or the distance to one kerb; `live`: only shown. */
  function setKerbWidth(value: number, live: boolean, only?: Side) {
    const p = spot(true)
    if (!p || drag) return
    const old = p.points[p.index],
      left = only === 'left' ? value : only ? old.left : r1(old.left + (value - old.left - old.right) / 2),
      right = only === 'right' ? value : only ? old.right : r1(value - left)
    const road = p.k.road
    const { roads } = moveKerb(store.net, road, p.points, p.index, only === 'right' ? { side: 'right', out: right, other: left } : { side: 'left', out: left, other: right }, roadKerbs.builtFor)
    if (live) return tryRoads(roads)
    store.commit(`Set the width of ${road.id}`, roads.map((r) => ({ layer: 'roads' as const, id: r.id, after: r as unknown as Feature })))
    tryRoads([])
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
      env.say?.(closed ? 'A shape needs at least 3 corners.' : 'A wall needs at least 2 points.', true)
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
      // Sections are not boxed: deleting a boxed group must not delete them.
      if (!EDITABLE.has(layer) || layer === 'viaductSections' || layer === 'corners' || !env.pickable(layer)) continue
      const id = k.slice(colon + 1)
      const f = store.get(layer, id)
      const b = f ? store.boxFor(layer, f) : null
      if (b && b.x0 >= r.x0 && b.x1 <= r.x1 && b.z0 >= r.z0 && b.z1 <= r.z1) found.push({ layer, id })
    }
    if (d.additive) select([...selection, ...found])
    else select(found)
    return found.length
  }

  /** A tree with its species and look written down, as it stands in 3D: both follow from the place otherwise, and it would become another tree at every step. */
  function withLook(t: Target, f: Feature): Feature {
    if (t.layer !== 'trees' || (f.species && f.look !== undefined)) return f
    const own = env.treeLook?.(f.x, f.z)
    return own ? { ...f, species: f.species ?? own.species, look: f.look ?? own.look } : f
  }
  function startMove(clicked: Target, at: Point, client: Client): Drag {
    const items = selection
      .filter((t) => editable(t) && t.layer !== 'viaductSections' && t.layer !== 'corners')
      .map((target) => ({ target, orig: store.get(target.layer, target.id) as Feature }))
      .filter((i) => i.orig)
      .map((i) => ({ ...i, from: withLook(i.target, i.orig) }))
    return { kind: 'move', at, client, active: false, clicked, items, list: null, dx: 0, dz: 0 }
  }

  /**
   * The left button goes down on a road or a round point, on the map or on its handle in the 3D view:
   * Ctrl removes a point (within `tol` metres), otherwise a drag may follow. With `keep` the selection
   * stays as it is until this proves to be a click.
   */
  function pressRoad(target: Target, at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>, tol: number, keep = false) {
    const fresh = !keep && !selection.some((t) => same(t, target))
    if (fresh) select([target])
    if (ev.ctrlKey) {
      if (target.layer === 'roads') removeRoadPoint(target.id, at, tol)
      else dissolveNodes([target.id])
      return
    }
    const road = target.layer === 'roads' ? store.net.road(target.id) : undefined
    const line = road && lineOf(store.net, road)
    drag = { kind: 'road', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, s: line ? project(line, at.x, at.z).s : 0, serial: serial(), edits: null, alt: false, reach: Math.max(tol, 1), fresh, moved: 0 }
  }
  /** A click on the line of the selected road: the point there, to set its width. */
  function pickPoint(id: string, s: number, reach: number) {
    const k = kerbs()
    if (!k) return
    const near = k.at.reduce((a, v) => (Math.abs(v - s) < Math.abs(a - s) ? v : a), k.at[0])
    activeNose = null
    setActiveKerb(Math.abs(near - s) <= reach ? { id, s: near, side: 'left' } : null)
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
    const { line } = orig
    const end = target.layer === 'walls' && !handle.mid && (handle.vertex === 0 || handle.vertex === line.length / 2 - 1)
    const mates = end ? endsAt(wallsNear(line[2 * handle.vertex], line[2 * handle.vertex + 1]), line[2 * handle.vertex], line[2 * handle.vertex + 1]).filter((m) => m.id !== target.id || m.vertex !== handle.vertex) : []
    drag = { kind: 'vertex', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, orig, handle, scale, preview: null, snap: null, mates, along: [] }
    view.redraw()
  }
  /** The left button goes down on an end of the selected viaduct section, on the map or in the 3D view (`scale`: pixels to a metre there). */
  function pressBoundary(target: Target, edge: 'start' | 'end', at: Point, ev: Pick<PointerEvent, 'clientX' | 'clientY'>, scale?: number) {
    drag = { kind: 'boundary', at, client: { x: ev.clientX, y: ev.clientY }, active: false, target, edge, scale, list: null, snap: null }
    view.redraw()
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
    if (d.kind === 'nose') return roadNoses.text(d.held)
    if (d.kind === 'kerb') {
      const k = roadKerbs.of(d.target.id, d.held)
      return k ? roadKerbs.text(k, d.held.handle) : ''
    }
    if (d.kind === 'height') {
      const h = (d.preview ?? d.orig).h
      if (d.target.layer === 'walls') return `${h.toFixed(1)} m high`
      return `${floorsOf(h)} ${floorsOf(h) === 1 ? 'floor' : 'floors'}, ${h} m`
    }
    if (d.kind === 'boundary') {
      const f = (d.list?.find((p) => p.target.id === d.target.id)?.feature ?? store.get(d.target.layer, d.target.id)) as Feature | undefined
      if (!f) return ''
      const met = !d.snap || Math.abs(d.snap.s - f[d.edge]) > 0.06 ? '' : d.snap.kind === 'station' ? ' (station edge)' : d.snap.kind === 'boundary' ? ' (boundary)' : ''
      return `${(f.end - f.start).toFixed(1)} m, ${d.edge} at ${f[d.edge].toFixed(1)}${met}`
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
      const hit: Hit | null = pick(store.state, store.hash, at.x, at.z, PICK_PX / view.cam.scale, { selected: sel, visible: env.pickable, get: (l, id) => store.get(l, id) })
      const client = { x: ev.clientX, y: ev.clientY }
      // The ends of its median, then the kerbs of a selected road, with a handle at each width point.
      const nose = ev.shiftKey ? null : noseUnder(at, view.cam.scale)
      if (nose) return pressNose(nose, at, ev, view.cam.scale)
      const k = kerbs()
      const dot = k && kerbsShown(k, view.cam.scale) && !ev.shiftKey && dotUnder(k, at, view.cam.scale)
      if (dot) return pressDot(k, dot.index, at, ev, view.cam.scale)
      const kerb = k && kerbsShown(k, view.cam.scale) && !(ev.shiftKey && hit?.layer === 'roadNodes') ? roadKerbs.under(k, at, view.cam.scale, HANDLE_PX * 1.6, KERB_PX) : null
      if (kerb) return pressKerb('handle' in kerb ? kerb.handle : kerb, at, ev, view.cam.scale)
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
      // The ends of a selected viaduct section are handles: drag one to move the boundary.
      if (sel?.layer === 'viaductSections') {
        const sf = store.get('viaductSections', sel.id) as Feature | undefined
        if (sf) {
          const reach = (HANDLE_PX * 1.6) / view.cam.scale
          const ends = (['start', 'end'] as const).map((edge) => ({ edge, p: centreAt(sf[edge]) }))
          const near = ends.map((e) => ({ ...e, d: Math.hypot(e.p.x - at.x, e.p.z - at.z) })).filter((e) => e.d <= reach).sort((a, b) => a.d - b.d)[0]
          if (near) return pressBoundary(sel, near.edge, at, ev)
        }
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
        // With Shift a point of a road is dragged with its roads straight; a click still adds it.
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
        if (target.layer !== 'corners' && selection.some((t) => same(t, target)) && editable(target)) {
          drag = startMove(target, at, client)
          return
        }
        select([target])
        return
      }
      drag = { kind: 'box', at, client, active: false, to: at, additive: ev.shiftKey }
    },
    pointerMove(at, ev) {
      if (!drag) {
        const nose = noseUnder(at, view.cam.scale)
        if (nose !== overNose) view.redraw()
        overNose = nose
        const k = nose ? null : kerbs()
        const found = k && kerbsShown(k, view.cam.scale) ? roadKerbs.under(k, at, view.cam.scale, HANDLE_PX * 1.6, KERB_PX) : null
        if (found || overKerb) view.redraw()
        overKerb = !found ? null : 'handle' in found ? found.handle : found
        return
      }
      if (!drag.active) {
        if (Math.hypot(ev.clientX - drag.client.x, ev.clientY - drag.client.y) < DRAG_PX) return
        drag.active = true
      }
      if (drag.kind === 'box') {
        drag.to = at
        view.redraw()
        return
      }
      if (drag.kind === 'road') {
        const d = drag
        const dx = at.x - d.at.x,
          dz = at.z - d.at.z
        const id = d.target.id
        d.alt = ev.altKey
        d.moved = Math.hypot(dx, dz)
        if (d.target.layer === 'roadNodes') d.edits = moveNodes(store.net, [id], dx, dz, roadSettings.reach, ev.shiftKey)
        else {
          const road = store.net.road(id)
          if (!road) return
          const next: Road = ev.altKey ? movePoint(store.net, road, d.s, dx, dz) : (roadSettings.curve ? curveRoad : bendRoad)(store.net, road, d.s, dx, dz, roadSettings.reach)
          d.edits = next === road ? [] : [{ layer: 'roads', id, after: next }]
        }
        // The walls beside it and the footbridges over it go along.
        store.setPreviews([...d.edits, ...store.follow(d.edits as unknown as Edit[])].map((e) => ({ target: { layer: e.layer, id: e.id }, feature: e.after as unknown as Feature })))
        view.redraw()
        return
      }
      if (drag.kind === 'nose') {
        roadNoses.move(drag.held, at, ev.altKey || !env.snap.on)
        view.redraw()
        return
      }
      if (drag.kind === 'kerb') {
        const { held } = drag
        roadKerbs.move(held, at, { both: ev.shiftKey, free: ev.altKey, snap: env.snap.on })
        const roads = held.now!.roads
        // The walls beside it and the footbridges over it go along.
        store.setPreviews(store.follow(roads.map((r) => ({ layer: 'roads' as const, id: r.id, after: r as unknown as Feature }))).map((e) => ({ target: { layer: e.layer, id: e.id }, feature: e.after as unknown as Feature })))
        tryRoads(roads)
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
      if (drag.kind === 'boundary') {
        const d = drag
        const all = store.state.viaductSections.features
        const f = all.find((x) => x.id === d.target.id)
        if (!f) return
        const here = f[d.edge]
        // Neither the section nor the neighbour that moves with it is a snap target.
        const skip = new Set<number>()
        all.forEach((x, i) => {
          if (x === f || Math.abs((d.edge === 'start' ? x.end : x.start) - here) <= 0.06) skip.add(i)
        })
        d.snap = snapChainage(chainageOf(at), d.scale ?? view.cam.scale, ev.altKey, env.snap.on && !ev.altKey, all, skip)
        const edits = moveBoundary(all, f.id, d.edge, d.snap.s)
        d.list = edits.length ? edits.map((e) => ({ target: { layer: e.layer, id: e.id }, feature: e.after as unknown as Feature })) : null
        store.setPreviews(d.list)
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
      if (d.kind === 'nose') {
        const { nose, now } = d.held
        if (d.active && now && d.serial === serial()) commitNose(nose, now, `Set an end point of ${nose.road.id}`)
        activeNose = { id: nose.road.id, end: nose.end }
        // Its width shows in Properties.
        const k = kerbs(),
          m = k && placeBy(nose.line, nose.mouth)
        if (k && m) setActiveKerb({ id: k.road.id, s: Math.min(k.built.s1, Math.max(k.built.s0, project(k.line, m.x, m.z).s)), side: 'left' })
        view.redraw()
        return
      }
      if (d.kind === 'kerb') {
        const { road, points, now, handle } = d.held
        const id = road.id
        // Let go where it was, or only clicked: a new width point is made all the same.
        const roads = d.active && now ? now.roads : d.added ? [withKerbPoints(store.net, road, points)] : []
        const at = (d.active && now ? now.points : points)[handle.index].s
        const edits = roads.filter((r) => JSON.stringify(r) !== JSON.stringify(store.net.road(r.id))).map((r) => ({ layer: 'roads' as const, id: r.id, after: r as unknown as Feature }))
        if (edits.length && d.serial === serial()) store.commit(d.active ? `Set the width of ${id}` : `Add a width point to ${id}`, edits)
        tryRoads([])
        setActiveKerb({ id, s: at, side: handle.side })
        view.redraw()
        return
      }
      if (d.kind === 'road') {
        if (!d.active) {
          if (d.add) select(selection.some((t) => same(t, d.target)) ? selection.filter((t) => !same(t, d.target)) : [...selection, d.target])
          else if (selection.length > 1 || !same(selection[0], d.target)) select([d.target])
          else if (d.target.layer === 'roads' && !d.fresh) pickPoint(d.target.id, d.s, d.reach)
        } else if (d.edits?.length && d.serial === serial()) {
          const { layer, id } = d.target
          const label =
            layer === 'roads'
              ? d.alt
                ? `Move a point of ${id}`
                : `Bend ${id}`
              : `Move point ${id}`
          const settled = settle(store.net, d.edits, { join: false })
          store.commit(label, settled.edits)
          if (settled.merged) env.say?.('Merged with the crossing close by. Undo brings it back.')
        }
        view.redraw()
        return
      }
      if (d.kind === 'boundary') {
        if (d.active && d.list?.length) {
          const edits = d.list.map((p) => ({ layer: p.target.layer, id: p.target.id, after: p.feature }))
          store.commit(`Move ${d.edge} of ${d.target.id}${edits.length > 1 ? ' and its neighbour' : ''}`, edits)
        }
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
    activate() {},
    deactivate() {
      cancel()
    },
    hint: () => 'Click selects, Shift adds, drag a box to select more. ? shows all controls.',
    help: [
      'Click selects a feature; Shift-click adds it to the selection.',
      'Drag a road to curve it: the stretch within reach (Properties) becomes one smooth curve, the crossings at its ends stay. Alt moves only one point. Properties has Smooth road for a bumpy one.',
      'Drag a round point to move it, its roads following; the other points of the crossing stay. A straight road stays straight; hold Shift to make the bent ones straight too. Dropped within 3 m of another it becomes that one.',
      'Ctrl-click a point of a road removes it. On the round point between two roads, Ctrl-click or Delete dissolves it: the two become one road. On a point of a crossing it goes into the point beside it; with several selected (Shift-click) they become one. Delete removes selected roads and the points nothing uses.',
      'Width of a road: click it, then drag a kerb until it sits on the kerb in the picture. Only that side moves; Shift moves both. A click on a kerb adds a width point: between two of them the width changes evenly. Drag one along the road to move it, Ctrl-click (or Delete) takes it out. Alt: no snapping, and the next road keeps its width.',
      'Points of a road: click the road, then a point on its line, and Properties shows the width there and the distance to either kerb. Change it and only that point is another; between two such points the width changes evenly. A crossing has no width: it takes that of its roads at their end points.',
      'End points: the round dots where the selected road meets a crossing. An orange one is also where its median ends: drag it into the crossing to make the median longer, back to make it shorter. It keeps to the road\'s line; Alt puts it anywhere. Ctrl-click (or Delete) lets it end by itself again.',
      'Drag empty ground to box-select (features fully inside).',
      'Drag a selection to move all of it (a viaduct section does not move: drag its end squares instead).',
      'Footbridge: drag it along its road, or on to another: it stays square on the road and takes its widths. Alt moves it freely. Drag a white square at an end to move that landing out or in, or to turn the footbridge.',
      'Footbridge over a crossing: drag a square to put that landing anywhere; near a footpath it stands on it, its stairs along the road. The round point beyond it turns the stairs, the one in the middle moves the middle alone, and a deck moves all of it. Alt: freely.',
      'Walls beside a road and footbridges over it go along when the road is bent, moved or made wider.',
      'Viaduct section: drag a white square at its start or end to move that boundary; a neighbour touching it moves too, in one step. Alt gives tenths of a metre.',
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
    if (drag?.kind !== 'road' || !drag.active) return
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
      const after = lineOf(shownNet, p.feature as unknown as Road)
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
    const { at, moved, target } = drag
    const to = view.cursor ?? at
    g.label(`${moved.toFixed(1)} m`, to.x, to.z, { dy: -16, size: 11, fill: '#ffe08a' })
  }

  /** The kerbs of the selected road, with a handle on each at every width point. */
  function drawKerbs(g: DrawContext) {
    const k = kerbs()
    if (!k || !kerbsShown(k, g.cam.scale)) return
    const { ctx } = g
    const active = activePoint(k)
    const path = new Path2D()
    for (const side of SIDES) tracePath(path, k.kerbs[side])
    ctx.lineWidth = 3 * g.px
    ctx.strokeStyle = PALETTE.handle.outline
    ctx.stroke(path)
    ctx.lineWidth = 1.4 * g.px
    ctx.strokeStyle = PALETTE.handle.vertex
    ctx.stroke(path)
    const across = new Path2D()
    k.points.forEach((_, index) => {
      const [a, b] = SIDES.map((side) => roadKerbs.placeOf(k, { index, side }))
      tracePath(across, [a.x, a.z, b.x, b.z])
    })
    ctx.setLineDash([3 * g.px, 3 * g.px])
    ctx.lineWidth = g.px
    ctx.stroke(across)
    ctx.setLineDash([])
    const over = view.cursor && !drag ? overKerb : null
    const chosen = drag?.kind === 'kerb' ? drag.held.handle.index : (active?.index ?? -1)
    for (const d of [...dotsOf(k), ...(activeKerb && !active && !drag && !activeNose ? [{ index: -1, ...k.way(activeKerb.s) }] : [])]) {
      ctx.beginPath()
      ctx.arc(d.x, d.z, 5.5 * g.px, 0, Math.PI * 2)
      ctx.fillStyle = d.index === chosen ? PALETTE.selection.accent : PALETTE.handle.vertex
      ctx.fill()
      ctx.lineWidth = 2 * g.px
      ctx.strokeStyle = PALETTE.handle.outline
      ctx.stroke()
    }
    k.points.forEach((_, index) => {
      for (const side of SIDES) drawHandle(g, roadKerbs.placeOf(k, { index, side }), (active?.index === index && active.side === side) || (!!over && 'index' in over && over.index === index && over.side === side), PALETTE.selection.accent)
    })
    if (over && !('index' in over)) {
      const p = beside(k.way(over.s), over.side, k.sides(over.s)[over.side])
      ctx.beginPath()
      ctx.arc(p.x, p.z, 4 * g.px, 0, Math.PI * 2)
      ctx.fillStyle = PALETTE.handle.edge
      ctx.fill()
      ctx.lineWidth = g.px
      ctx.strokeStyle = PALETTE.handle.outline
      ctx.stroke()
    }
    if (drag?.kind !== 'kerb' || !drag.active) return
    const to = view.cursor ?? roadKerbs.placeOf(k, drag.held.handle)
    g.label(dragText(drag), to.x, to.z, { dy: -18, size: 12, fill: '#ffe08a' })
  }

  /** The end points of the selected road: a round handle at each, in the colour of the median that ends there. */
  function drawNoses(g: DrawContext) {
    if (g.cam.scale < 1.2) return
    const { ctx } = g
    const shape = noseShape()
    if (shape.length) {
      const path = new Path2D()
      tracePath(path, shape, true)
      ctx.fillStyle = PALETTE.finished.median
      ctx.fill(path)
      ctx.lineWidth = 1.5 * g.px
      ctx.strokeStyle = PALETTE.handle.vertex
      ctx.stroke(path)
    }
    for (const n of noses()) {
      const p = nosePlace(n),
        lit = drag?.kind === 'nose' || overNose === n || isNose(n, activeNose)
      ctx.beginPath()
      ctx.arc(p.x, p.z, (lit ? 7 : 6) * g.px, 0, Math.PI * 2)
      ctx.fillStyle = n.median ? '#e8864f' : PALETTE.handle.vertex
      ctx.fill()
      ctx.lineWidth = 2 * g.px
      ctx.strokeStyle = lit ? PALETTE.selection.accent : n.median ? PALETTE.handle.vertex : PALETTE.handle.outline
      ctx.stroke()
      const text = drag?.kind === 'nose' ? (drag.active ? dragText(drag) : '') : overNose === n ? 'end point' : ''
      if (text) g.label(text, p.x, p.z, { dy: -18, size: 12, fill: '#ffe08a' })
    }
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

  const layer: MapLayer = {
    id: 'selection',
    draw(g) {
      const { ctx } = g
      const accent = PALETTE.selection.accent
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
        const dots = new Path2D()
        const r = 8 * g.px
        let primary: Feature | null = null
        selection.forEach((t, n) => {
          const f = (store.previewOf(t.layer, t.id) ?? store.get(t.layer, t.id)) as Feature | undefined
          if (!f) return
          if (n === selection.length - 1) primary = f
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
          } else if (t.layer === 'corners') {
            tracePath(lines, cornerLine(f as unknown as Corner))
          } else if (t.layer === 'viaductSections') {
            if (f.start < f.end) bandPath(shapes, f.start, f.end)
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
            const line: ArrayLike<number> | null = t.layer === 'streets' ? f.line : t.layer === 'roads' ? lineOf(shownNet, f as unknown as Road) : null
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
        for (const [path, outer, inner] of [
          [shapes, 4.5, 2],
          [lines, 6, 3],
          [dots, 4.5, 2],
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
        // The points of a single selected road, for Alt-drag and Ctrl-click, when close enough to tell apart.
        if (selection.length === 1 && selection[0].layer === 'roads' && pf && g.cam.scale >= 2) {
          const line = lineOf(shownNet, pf as unknown as Road) ?? []
          ctx.fillStyle = PALETTE.handle.vertex
          ctx.strokeStyle = PALETTE.handle.outline
          ctx.lineWidth = g.px
          for (let i = 2; i < line.length - 2; i += 2) {
            ctx.beginPath()
            ctx.arc(line[i], line[i + 1], 2.5 * g.px, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
        }
        drawKerbs(g)
        drawNoses(g)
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
        if (s && pf && s.layer === 'viaductSections') {
          for (const edge of ['start', 'end'] as const) drawHandle(g, centreAt(pf[edge]), drag?.kind === 'boundary' && drag.edge === edge, accent)
          if (drag?.kind === 'boundary' && drag.active && drag.snap) {
            const e = centreAt(drag.snap.s)
            g.label(`s ${drag.snap.s.toFixed(1)}${drag.snap.kind === 'station' ? ' (station edge)' : drag.snap.kind === 'boundary' ? ' (boundary)' : ''}`, e.x, e.z, { dy: 18, size: 11, fill: '#ffe08a' })
          }
        }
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
    /** The kerbs of the one road that is selected, and what can be done with them. */
    kerbs: () => kerbs(),
    kerbPlace: roadKerbs.placeOf,
    dotsOf,
    pressDot,
    /** The ends of its median. */
    noses,
    nosePlace,
    pressNose,
    noseShape,
    noseLit: (n: NoseEnd) => drag?.kind === 'nose' || isNose(n, activeNose),
    activePoint,
    pressKerb,
    kerbWidth,
    setKerbWidth,
    /** A width point of the selected road was clicked, or none is any more. */
    onKerb(fn: () => void) {
      kerbListeners.add(fn)
      return () => void kerbListeners.delete(fn)
    },
    select,
    cancel,
    refusal,
    pressRoad,
    pressBridge,
    pressMove,
    pressVertex,
    pressBoundary,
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
      return { target, text: drag.kind === 'road' ? `${drag.moved.toFixed(1)} m` : dragText(drag) }
    },
    /** True when the last deleteSelected has told its outcome itself, so that nothing more need be said. */
    get said() {
      return said
    },
    describe: () => describeAll(store, selection),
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
      const nose = activeNoseOf()
      if (nose) {
        said = true
        return dropNose(nose)
      }
      const k = activeKerb && !drag ? kerbs() : null,
        point = k && activePoint(k)
      if (k && point && k.road.widths) {
        said = true
        return dropKerb(k, point.index)
      }
      // A plain point of the line: only that goes, not the road.
      if (k) {
        said = true
        const at = k.way(activeKerb!.s)
        setActiveKerb(null)
        removeRoadPoint(k.road.id, at, 1)
        return true
      }
      const targets = selection.filter((t) => editable(t) || (t.layer === 'roads' && env.usable('roads')))
      if (!targets.length) {
        const nodes = selection.filter((t) => t.layer === 'roadNodes').map((t) => t.id)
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
        ...settle(store.net, deleteRoads(store.net, roads), { join: true }).edits,
      ])
    },
  }
}

export type SelectTool = ReturnType<typeof createSelectTool>
