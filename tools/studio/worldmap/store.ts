// The map data in the browser: every mapdata/ layer loaded from the dev server, the edits made to
// it with undo and redo, the issues the checks find, a draft kept in localStorage, and saving.
// Data is only ever fetched, never imported, so saving a layer does not hot-reload anything.
import { affectedRoads, roadPath } from '../../../src/worldmap/bend.ts'
import { centreCurve, chainPoints, routeData } from '../../../src/metro/line.ts'
import { frameAt, nearest } from '../../../src/metro/spline.ts'
import { followTracks, lineCurve, rejoin, SNAP, type TrackEdit } from '../../../src/metro/yard-edit.ts'
import { followLinks } from '../../../src/metro/link-edit.ts'
import { layYard, type Yard } from '../../../src/metro/yard.ts'
import { portsOf } from '../../../src/metro/ports.ts'
import { line6 } from '../../../src/route.ts'
import { History, applyDraft, applyEdits, applyOps, diffSinceSave, invertOps, mendRoads } from '../../../src/worldmap/edits.ts'
import type { Draft, Op } from '../../../src/worldmap/edits.ts'
import { followRoads, type Measure } from '../../../src/worldmap/follow.ts'
import { formatLayer, parseLayer } from '../../../src/worldmap/format.ts'
import type { Box as NetBox, RoadEdit, RoadNet } from '../../../src/worldmap/roadedit.ts'
import { SpatialHash, boxOf, fillHash, key } from '../../../src/worldmap/spatial.ts'
import type { Box, Target } from '../../../src/worldmap/spatial.ts'
import { LAYERS, LAYER_NAMES } from '../../../src/worldmap/types.ts'
import type { Footbridge, Layers, LayerName, MetroLink, MetroPoint, MetroSpan, MetroStation, MetroTrack, Ring, Road, RoadNode, Roundabout, Wall } from '../../../src/worldmap/types.ts'
import { makeSite } from '../../../src/worldmap/site.ts'
import type { Site } from '../../../src/worldmap/site.ts'
import { validateAll, validateSteps } from '../../../src/worldmap/validate.ts'
import { ownEdits } from '../../../src/worldmap/wallfill.ts'
import type { Issue } from '../../../src/worldmap/validate.ts'

export const DRAFT_KEY = 'dhaka-studio.worldmap-draft.v2'
/** Drafts of roads with points of their own, from before roads were straight from point to point. */
const OLD_DRAFT_KEY = 'dhaka-studio.worldmap-draft.v1'
const URL_MAP = '/__editor/mapdata'
const SAVE_DELAY = 500
const SITE_DELAY = 300
const LINE_LAYERS: ReadonlySet<LayerName> = new Set<LayerName>(['metroPoints', 'metroSpans', 'metroStations'])
const SITE_LAYERS: ReadonlySet<LayerName> = new Set<LayerName>(['buildings', 'roads', 'roadNodes', 'streets'])

type AnyFeature = { id: string } & Record<string, unknown>
type Revs = Partial<Record<LayerName, string>>

/** One feature a change touched, with where it was and where it is now (null when it was not or is not there). */
export type Touched = { layer: LayerName; id: string; before: Box | null; after: Box | null }
/** reset: everything was replaced (discard, save). A change with nothing touched only asks for a redraw. */
export type Change = { touched: Touched[]; reset: boolean }

/** A save the server refused (stale base, 422) or that failed; message is for a toast. */
export class SaveError extends Error {
  issues: Issue[]
  constructor(message: string, issues: Issue[] = []) {
    super(message)
    this.issues = issues
  }
}

/** A feature to set (created when its id is not in the layer yet), or null to delete it. */
export type Edit = { layer: LayerName; id: string; after: AnyFeature | null }

async function fetchLayer(name: LayerName) {
  const res = await fetch(`${URL_MAP}/${name}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Could not read mapdata/${LAYERS[name].file} (${res.status})`)
  const rev = res.headers.get('x-map-rev') ?? ''
  const text = await res.text()
  return { name, rev, text }
}

export async function createMapStore() {
  const loaded = await Promise.all(LAYER_NAMES.map(fetchLayer))
  const state = {} as Layers
  const base = {} as Layers
  const revs: Revs = {}
  for (const { name, rev, text } of loaded) {
    ;(state as Record<string, unknown>)[name] = parseLayer(text, name)
    ;(base as Record<string, unknown>)[name] = parseLayer(text, name)
    revs[name] = rev
  }

  const index = {} as Record<LayerName, Map<string, AnyFeature>>
  for (const name of LAYER_NAMES) index[name] = new Map((state[name].features as AnyFeature[]).map((f) => [f.id, f]))
  /** The road nodes by id: the index itself, which is always changed in place. */
  const nodes = index.roadNodes as unknown as Map<string, RoadNode>
  const reindex = (name: LayerName) => {
    index[name].clear()
    for (const f of state[name].features as AnyFeature[]) index[name].set(f.id, f)
  }
  /** The ids of the roads at each node. */
  const roadsAt = new Map<string, Set<string>>()
  const link = (road: Road, on: boolean) => {
    for (const id of [road.a, road.b]) {
      let set = roadsAt.get(id)
      if (on) {
        if (!set) roadsAt.set(id, (set = new Set()))
        set.add(road.id)
      } else if (set?.delete(road.id) && !set.size) roadsAt.delete(id)
    }
  }
  const linkAll = () => {
    roadsAt.clear()
    for (const road of state.roads.features) link(road, true)
  }
  const boxFor = (layer: LayerName, f: unknown): Box | null => boxOf(layer, f, nodes, net)
  /** The lines of the roads as they are in the data. */
  const lines = new Map<string, Ring | null>()

  const hash: SpatialHash = new SpatialHash()
  const history = new History()
  const listeners = new Set<(c: Change) => void>()
  /** Layers whose unsaved changes came from a restored draft and have no undo history. */
  const restoredLayers = new Set<LayerName>()
  /** The features being dragged, drawn from these instead of the data. */
  const previews = new Map<string, { target: Target; feature: AnyFeature }>()
  /** Keys (see spatial.key) of the features the layers must not draw because a preview is drawn instead. */
  const hidden = new Set<string>()
  let site: Site | null = null
  let siteTimer = 0
  let siteRev = 0
  let restored = ''
  let draftError = ''
  /** Counts the discards, so that a save can tell that one came while it was on its way. */
  let discards = 0

  const emit = (c: Change) => {
    for (const fn of listeners) fn(c)
  }
  const dirtyLayers = () => LAYER_NAMES.filter((name) => history.dirty(name) || restoredLayers.has(name))

  // --- Draft ---

  let draftTimer = 0
  function writeDraft() {
    draftTimer = 0
    const layers = dirtyLayers()
    try {
      if (!layers.length) {
        localStorage.removeItem(DRAFT_KEY)
        draftError = ''
        return
      }
      const changes: Draft = diffSinceSave(base, state, layers)
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ revs, changes }))
      draftError = ''
    } catch {
      draftError = 'The unsaved edits are too big to keep in the browser. Save before closing this tab.'
      try {
        localStorage.removeItem(DRAFT_KEY)
      } catch {
        // Nothing more to do.
      }
    }
    emit({ touched: [], reset: false })
  }
  const scheduleDraft = () => {
    window.clearTimeout(draftTimer)
    draftTimer = window.setTimeout(writeDraft, SAVE_DELAY)
  }

  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as { revs?: Revs; changes?: Draft } | null
    if (draft?.changes && typeof draft.changes === 'object') {
      const { applied, skipped, layers } = applyDraft(state, draft.changes)
      for (const name of layers) restoredLayers.add(name)
      const moved = LAYER_NAMES.filter((name) => draft.revs?.[name] && draft.revs[name] !== revs[name])
      if (applied || skipped) {
        restored = applied ? 'Unsaved changes from last time were restored.' : 'The saved draft no longer applies.'
        if (moved.length)
          restored += ` ${moved.join(', ')} changed on disk since${skipped ? `, so ${skipped} ${skipped === 1 ? 'edit was' : 'edits were'} dropped` : ''}.`
        else if (skipped) restored += ` ${skipped} ${skipped === 1 ? 'edit' : 'edits'} no longer applied and ${skipped === 1 ? 'was' : 'were'} dropped.`
      }
      for (const name of LAYER_NAMES) reindex(name)
    }
  } catch {
    // A broken draft is ignored.
  }
  try {
    if (localStorage.getItem(OLD_DRAFT_KEY) !== null) {
      localStorage.removeItem(OLD_DRAFT_KEY)
      restored = `${restored} A draft from before roads changed shape was dropped.`.trim()
    }
  } catch {
    // No storage to look in.
  }
  /**
   * A restored draft may have moved the line and lost what moved its stations with it: put them back on it.
   * What is put back is not saved yet.
   */
  function reseat() {
    if (!restoredLayers.has('metroPoints') && !restoredLayers.has('metroSpans')) return
    const centre = centreCurve(chainPoints(state.metroPoints.features, state.metroSpans.features))
    const back: string[] = []
    state.metroStations.features = state.metroStations.features.map((st) => {
      const at = nearest(centre, st.x, st.z)
      if (at.d <= 0.5) return st
      const f = frameAt(centre, at.s)
      back.push(st.en)
      return { ...st, x: Math.round(f.x * 100) / 100, z: Math.round(f.z * 100) / 100 }
    })
    if (!back.length) return
    reindex('metroStations')
    restoredLayers.add('metroStations')
    restored = `${restored} ${back.join(', ')} ${back.length > 1 ? 'were' : 'was'} off the line: put back on it.`.trim()
  }
  /** Puts back end points that roads have lost; what is put back is not saved yet. */
  function mend() {
    const mended = mendRoads(state, base.roadNodes.features)
    if (!mended.length) return
    reindex('roadNodes')
    restoredLayers.add('roadNodes')
    const many = mended.length > 1
    restored = `${restored} ${mended.join(', ')} had lost ${many ? 'their end points: they were' : 'its end point: it was'} put back. Delete the road${many ? 's' : ''} if ${many ? 'they were' : 'it was'} meant to go.`.trim()
  }
  mend()
  reseat()
  fillHash(hash, state)
  linkAll()

  /** The road graph as the road editing looks it up. */
  const inBox = <T>(layer: LayerName, box: NetBox): T[] => {
    const prefix = layer + ':'
    return hash
      .query(box.x0, box.z0, box.x1, box.z1)
      .filter((k) => k.startsWith(prefix))
      .map((k) => index[layer].get(k.slice(prefix.length)) as unknown as T)
      .filter(Boolean)
  }
  const net: RoadNet = {
    node: (id) => nodes.get(id),
    road: (id) => index.roads.get(id) as unknown as Road | undefined,
    at: (id) => [...(roadsAt.get(id) ?? [])].map((r) => index.roads.get(r) as unknown as Road),
    roadsIn: (box) => inBox<Road>('roads', box),
    nodesIn: (box) => inBox<RoadNode>('roadNodes', box),
  }

  /** How wide a road is as built; until it is given, the road's values are gone by. */
  let measure: Measure | undefined
  // --- Drawn tracks ---

  /** How near an end must be dropped to a track to join it, metres; the Track tool gives it. */
  let trackReach = () => SNAP
  /** The line's centre curve as it is, or as it would be with these edits of it. */
  const lineWith = (edits: readonly Edit[] = []) => {
    const of = <T extends { id: string }>(layer: LayerName, list: readonly T[]): readonly T[] => {
      const mine = edits.filter((e) => e.layer === layer)
      if (!mine.length) return list
      const map = new Map(list.map((f) => [f.id, f]))
      for (const e of mine)
        if (e.after) map.set(e.id, e.after as unknown as T)
        else map.delete(e.id)
      return [...map.values()]
    }
    return lineCurve(of<MetroPoint>('metroPoints', state.metroPoints.features), of<MetroSpan>('metroSpans', state.metroSpans.features), of<MetroStation>('metroStations', state.metroStations.features))
  }
  /** The station ports with these edits made. */
  function portsWith(edits: readonly Edit[] = []) {
    const map = new Map(state.metroStations.features.map((f) => [f.id, f]))
    for (const e of edits)
      if (e.layer !== 'metroStations') continue
      else if (e.after) map.set(e.id, e.after as unknown as MetroStation)
      else map.delete(e.id)
    return portsOf([...map.values()], lineWith(edits))
  }
  const isTrack = (e: Edit) => e.layer === 'metroTracks'
  const asTracks = (edits: readonly Edit[]) => edits.filter(isTrack) as unknown as TrackEdit[]
  /** The edits with the joins of the track ends they move put right. */
  function joinTracks(edits: readonly Edit[]): Edit[] {
    const mine = asTracks(edits)
    if (!mine.length) return [...edits]
    const put = new Map(rejoin(state.metroTracks.features, mine, lineWith(edits), trackReach(), portsWith(edits)).map((e) => [e.id, e.after]))
    return edits.map((e) => (isTrack(e) ? { ...e, after: put.get(e.id) as unknown as AnyFeature | null } : e))
  }
  /** The tracks that go along with these edits of tracks or of the line, and the links with those. */
  function followOfTracks(edits: readonly Edit[]): Edit[] {
    if (!edits.some((e) => isTrack(e) || LINE_LAYERS.has(e.layer))) return []
    if (!state.metroTracks.features.length && !state.metroLinks.features.length) return []
    const moved = followTracks(state.metroTracks.features, asTracks(edits), lineWith(), lineWith(edits), portsWith(), portsWith(edits))
    return [...moved.map((e): Edit => ({ layer: 'metroTracks', id: e.id, after: e.after as unknown as AnyFeature })), ...followOfLinks(edits, moved)]
  }
  /** The tracks laid as saved and as edited, to take the links along. */
  const forLinks: (Yard | undefined)[] = []
  function followOfLinks(edits: readonly Edit[], moved: readonly TrackEdit[]): Edit[] {
    const own = new Set(edits.filter((e) => e.layer === 'metroLinks').map((e) => e.id))
    const links = state.metroLinks.features.filter((l) => !own.has(l.id))
    if (!links.length) return []
    const tracks = [...asTracks(edits), ...moved]
    const after = new Map(state.metroTracks.features.map((t) => [t.id, t]))
    for (const e of tracks)
      if (e.after) after.set(e.id, e.after)
      else after.delete(e.id)
    const lay = (slot: number, list: MetroTrack[], line: ReturnType<typeof lineWith>, ports = portsWith()) => ({ yard: (forLinks[slot] = layYard(list, forLinks[slot], line, true, [], ports)), line })
    const by = followLinks(links, tracks, lay(0, state.metroTracks.features, lineWith()), lay(1, [...after.values()], lineWith(edits), portsWith(edits)))
    return by.map((e): Edit => ({ layer: 'metroLinks', id: e.id, after: e.after as unknown as AnyFeature | null }))
  }
  /** Counts the edits of tracks and of the line. */
  let trackRev = 0
  /** Counts the edits of every metro layer. */
  let metroRev = 0

  /** The walls and footbridges that go along with these edits of roads, and the tracks that go along
   *  with those of a track or of the line, as edits of their own. */
  function follow(edits: readonly Edit[]): Edit[] {
    return [...followOfTracks(edits), ...followOfRoads(edits)]
  }
  function followOfRoads(edits: readonly Edit[]): Edit[] {
    const roads = edits.filter((e) => e.layer === 'roads' || e.layer === 'roadNodes')
    const by = roads.length ? followRoads(net, roads as unknown as RoadEdit[], measure) : null
    if (!by) return []
    // What is edited in the same step is left as that has it.
    const own = new Set(edits.map((e) => key(e.layer, e.id)))
    const free = <T extends { id: string }>(layer: LayerName, list: T[]) => list.filter((f) => !own.has(key(layer, f.id)))
    const of = (layer: LayerName, list: { id: string }[]) => list.map((f): Edit => ({ layer, id: f.id, after: f as AnyFeature }))
    return [...of('walls', by.walls(free('walls', inBox<Wall>('walls', by.box)))), ...of('footbridges', by.bridges(free('footbridges', inBox<Footbridge>('footbridges', by.box))))]
  }

  // --- The metro line ---

  let lineMade = ''
  let checkTimer = 0
  /** A check of everything, after the line moved: run a slice at a time, the issues swapped at its end. */
  let checking: Generator<void, Issue[]> | null = null
  /** How long a slice of it may take, ms. */
  const CHECK_SLICE = 8
  /** The program's line follows the map's (src/route.ts). True when it changed. */
  function applyLine(): boolean {
    const { metroPoints, metroSpans, metroStations } = state
    const from = JSON.stringify([metroPoints.features, metroSpans.features.map((s) => [s.a, s.b, s.limit]), metroStations.features.map((s) => [s.en, s.bn, s.x, s.z, s.length, s.roof, s.edge, s.lifts, s.entrances, s.model, s.kind, s.split])])
    if (from === lineMade || !metroPoints.features.length || !metroStations.features.length) return false
    lineMade = from
    try {
      return line6.set(routeData(metroPoints.features, metroSpans.features, metroStations.features))
    } catch (e) {
      console.warn('The metro line cannot be built: ' + (e as Error).message)
      return false
    }
  }
  applyLine()

  // --- Issues ---

  let issues: Issue[] = validateAll(state)
  /** Issues made outside the checks (the planner's notes on the viaduct), shown with the others. */
  let extra: Issue[] = []
  const allIssues = () => (extra.length ? [...issues, ...extra] : issues)
  const issueKey = (i: Issue) => `${i.layer}\0${i.id}\0${i.msg}`
  function revalidate(ids: Set<string>) {
    const kept = issues.filter((i) => i.id !== '-' && !ids.has(i.id))
    const merged = new Map<string, Issue>()
    for (const i of [...kept, ...validateAll(state, ids)]) merged.set(issueKey(i), i)
    issues = [...merged.values()]
  }
  const sortedIssues = () =>
    [...allIssues()]
      .filter((i) => Number.isFinite(i.x) && Number.isFinite(i.z))
      .sort((a, b) => (a.level === b.level ? a.x - b.x || a.z - b.z : a.level === 'error' ? -1 : 1))

  /** Starts the check of everything, anew when one is under way. */
  function checkAll(delay = 0) {
    checking = validateSteps(state)
    window.clearTimeout(checkTimer)
    checkTimer = window.setTimeout(checkSlice, delay)
  }
  function stopCheck() {
    checking = null
    window.clearTimeout(checkTimer)
  }
  function checkSlice() {
    if (!checking) return
    // A drag has the page to itself.
    if (previews.size) return void (checkTimer = window.setTimeout(checkSlice, 100))
    const began = performance.now()
    do {
      const next = checking.next()
      if (next.done) {
        checking = null
        issues = next.value
        emit({ touched: [], reset: false })
        return
      }
    } while (performance.now() - began < CHECK_SLICE)
    checkTimer = window.setTimeout(checkSlice, 0)
  }

  // --- Applying ---

  /** Keeps the id index, the spatial hash and the issues in step with ops that were just applied. */
  function applied(ops: readonly Op[]) {
    const touched: Touched[] = []
    const ids = new Set<string>()
    // Boxes as they were, all taken before anything moves: a road's box depends on its nodes.
    const befores = ops.map((op) => (op.before ? boxFor(op.layer, op.before) : null))
    // Roads near a changed node or road move with it, even when they were not edited themselves.
    const edited = new Set(ops.filter((op) => op.layer === 'roads').map((op) => op.id))
    const attached = new Map<string, Box | null>()
    const touchedNodes = ops.flatMap((op) => {
      if (op.layer === 'roadNodes') return [op.id]
      if (op.layer !== 'roads') return []
      return [op.before, op.after].flatMap((r) => (r ? [(r as Road).a, (r as Road).b] : []))
    })
    const attach = () => {
      for (const id of affectedRoads(net, touchedNodes)) {
        const road = index.roads.get(id)
        if (!edited.has(id) && road && !attached.has(id)) attached.set(id, boxFor('roads', road))
      }
    }
    attach()
    for (const op of ops) {
      if (op.layer === 'roads') {
        if (op.before) link(op.before as Road, false)
        if (op.after) link(op.after as Road, true)
      }
      if (op.after) index[op.layer].set(op.id, op.after as AnyFeature)
      else index[op.layer].delete(op.id)
    }
    lines.clear()
    attach()
    ops.forEach((op, i) => {
      const k = key(op.layer, op.id)
      const after = op.after ? boxFor(op.layer, op.after) : null
      if (after) hash.insert(k, after)
      else hash.remove(k)
      ids.add(op.id)
      touched.push({ layer: op.layer, id: op.id, before: befores[i], after })
    })
    for (const [id, before] of attached) {
      const road = index.roads.get(id)
      if (!road) continue
      const after = boxFor('roads', road)
      if (after) hash.insert(key('roads', id), after)
      else hash.remove(key('roads', id))
      ids.add(id)
      touched.push({ layer: 'roads', id, before, after })
    }
    const lineMoved = ops.some((op) => LINE_LAYERS.has(op.layer)) && applyLine()
    if (ops.some((op) => op.layer === 'metroTracks' || op.layer === 'metroLinks' || LINE_LAYERS.has(op.layer))) {
      trackRev++
      // A track's join is checked against the others.
      for (const t of state.metroTracks.features) ids.add(t.id)
    }
    if (ops.some((op) => op.layer.startsWith('metro'))) metroRev++
    // What now stands on the line, anywhere on it, takes a look at every feature: not in this task.
    if (lineMoved) {
      staleSite(true)
      checkAll(50)
    } else if (checking) checkAll()
    else revalidate(ids)
    scheduleDraft()
    if (ops.some((op) => SITE_LAYERS.has(op.layer))) staleSite()
    emit({ touched, reset: false })
  }

  /** The site cache is thrown away 300 ms after the last change to what it is made of. */
  function staleSite(now = false) {
    window.clearTimeout(siteTimer)
    const drop = () => {
      siteTimer = 0
      site = null
      siteRev++
      emit({ touched: [], reset: false })
    }
    if (now) {
      site = null
      siteRev++
    } else siteTimer = window.setTimeout(drop, SITE_DELAY)
  }

  /**
   * Shows features as these copies instead of what is in the data (null clears). The layers are only
   * told when the set of features changes; moving the copies is left to the caller's own redraw.
   */
  /** Counts every change of a preview; subscribers are only told when other features are dragged. */
  let previewRev = 0
  /** A roundabout as its slider has it now, until that is let go and the edit is made. */
  let trial: { id: string; roundabout: Roundabout } | null = null
  let trialRoads: ReadonlyMap<string, Road> = new Map()
  function setPreviews(list: { target: Target; feature: AnyFeature }[] | null) {
    const next = new Map((list ?? []).map((p) => [key(p.target.layer, p.target.id), p]))
    // A node or road that is being dragged takes the roads near it along, so they are drawn as previews too.
    const moved = (list ?? []).flatMap((p) => {
      if (p.target.layer === 'roadNodes') return [p.target.id]
      if (p.target.layer !== 'roads') return []
      return [p.feature, index.roads.get(p.target.id)].flatMap((r) => (r ? [(r as unknown as Road).a, (r as unknown as Road).b] : []))
    })
    for (const id of affectedRoads(net, moved)) {
      const k = key('roads', id)
      const road = index.roads.get(id)
      if (road && !next.has(k)) next.set(k, { target: { layer: 'roads', id }, feature: road })
    }
    previewRev++
    let changed = next.size !== previews.size
    if (!changed) for (const k of next.keys()) if (!previews.has(k)) changed = true
    const involved = changed ? [...previews.values(), ...next.values()].map((p) => p.target) : []
    previews.clear()
    hidden.clear()
    for (const [k, p] of next) {
      previews.set(k, p)
      hidden.add(k)
    }
    if (!changed) return
    const seen = new Set<string>()
    const boxes: Touched[] = []
    for (const t of involved) {
      const k = key(t.layer, t.id)
      if (seen.has(k)) continue
      seen.add(k)
      const f = index[t.layer].get(t.id)
      const box = f ? boxFor(t.layer, f) : null
      boxes.push({ layer: t.layer, id: t.id, before: box, after: box })
    }
    emit({ touched: boxes, reset: false })
  }

  /** The roads and points as they are shown: with what is being dragged in place. */
  const shownRoad = (id: string) => (previews.get(key('roads', id))?.feature ?? index.roads.get(id)) as unknown as Road | undefined
  const shownNet = {
    node: (id: string): RoadNode | undefined => api.shownNode(id),
    road: shownRoad,
    at: (id: string): Road[] => {
      const ids = new Set(roadsAt.get(id))
      for (const p of previews.values()) if (p.target.layer === 'roads') ids.add(p.target.id)
      return [...ids].map((r) => shownRoad(r)!).filter((r) => r && (r.a === id || r.b === id))
    },
  }
  /** The line of a road as shown; those of the data are kept until it changes. */
  function line(road: Road): Ring | null {
    if (previews.has(key('roads', road.id)) || index.roads.get(road.id) !== (road as unknown as AnyFeature)) return roadPath(shownNet, road)
    let found = lines.get(road.id)
    if (found === undefined) lines.set(road.id, (found = roadPath(net, road)))
    return found
  }

  const api = {
    state,
    base,
    hash,
    history,
    index,
    nodes,
    net,
    shownNet,
    line,
    /** The previews being shown, by key. */
    previews: previews as ReadonlyMap<string, { target: Target; feature: AnyFeature }>,
    get(layer: LayerName, id: string) {
      return index[layer].get(id)
    },
    get issues() {
      return allIssues()
    },
    get errors() {
      return allIssues().filter((i) => i.level === 'error')
    },
    sortedIssues,
    /** Replaces the issues made outside the checks and tells the map and the panel. */
    setExtraIssues(list: Issue[]) {
      extra = list
      emit({ touched: [], reset: false })
    },
    setPreviews,
    follow,
    /** The drawn tracks, links and line as a drag shows them: what is dragged, with its joins and what goes along. */
    shownTracks() {
      const edits: Edit[] = [...previews.values()]
        .filter((p) => p.target.layer === 'metroTracks' || p.target.layer === 'metroLinks' || LINE_LAYERS.has(p.target.layer))
        .map((p) => ({ layer: p.target.layer, id: p.target.id, after: p.feature }))
      const put = joinTracks(edits)
      const map = new Map(state.metroTracks.features.map((t) => [t.id, t]))
      const along = followOfTracks(put)
      for (const e of [...put, ...along].filter(isTrack)) if (e.after) map.set(e.id, e.after as unknown as MetroTrack)
      const links = new Map(state.metroLinks.features.map((l) => [l.id, l]))
      for (const e of [...put, ...along])
        if (e.layer !== 'metroLinks') continue
        else if (e.after) links.set(e.id, e.after as unknown as MetroLink)
        else links.delete(e.id)
      return { features: [...map.values()], line: lineWith(put), links: [...links.values()], ports: portsWith(put) }
    },
    /** The line's centre curve as saved edits have it, for joins to the line. */
    trackLine: () => lineWith(),
    /** The station ports as saved edits have them. */
    trackPorts: () => portsWith(),
    get trackRev() {
      return trackRev
    },
    get metroRev() {
      return metroRev
    },
    /** Tells how near an end must be dropped to a track to join it (0: never). */
    snapTracks(by: () => number) {
      trackReach = by
    },
    /** Tells how wide the roads are as built, for what follows them. */
    measureWith(by: Measure) {
      measure = by
    },
    /** The preview copy of a feature, if it is being dragged. */
    previewOf(layer: LayerName, id: string): AnyFeature | undefined {
      return previews.get(key(layer, id))?.feature
    },
    /** Shows a roundabout with these measures without changing the data (null ends it); the caller redraws. */
    setTrial(next: { id: string; roundabout: Roundabout } | null) {
      trial = next
      previewRev++
    },
    /** Shows these roads with other widths without changing the data (none ends it); the caller redraws. */
    setTrialRoads(roads: readonly Road[]) {
      if (!roads.length && !trialRoads.size) return
      trialRoads = new Map(roads.map((r) => [r.id, r]))
      previewRev++
    },
    /** The roads on trial, by id. */
    get trialRoads() {
      return trialRoads
    },
    /** A road point as shown now: dragged, or with its roundabout on trial. */
    shownNode(id: string): RoadNode | undefined {
      const node = (previews.get(key('roadNodes', id))?.feature as unknown as RoadNode | undefined) ?? nodes.get(id)
      return node && trial?.id === id ? { ...node, roundabout: trial.roundabout } : node
    },
    get previewCount() {
      return previews.size
    },
    get previewRev() {
      return previewRev
    },
    hidden,
    boxFor,
    /** The issues of one feature. */
    issuesFor(id: string) {
      return allIssues().filter((i) => i.id === id)
    },
    /** A fresh id for a new feature of the layer. Ids are never reused, so this is not undone. */
    newId(layer: LayerName) {
      const file = state[layer]
      let n = file.nextId
      while (index[layer].has(LAYERS[layer].prefix + n)) n++
      file.nextId = n + 1
      return LAYERS[layer].prefix + n
    },
    /** The buildings and roads as a Site, built when asked for and rebuilt 300 ms after they change. */
    siteCache(): Site {
      return (site ??= makeSite(state))
    },
    /** Counts how often the site cache was thrown away. */
    get siteRev() {
      return siteRev
    },
    get restored() {
      return restored
    },
    get draftError() {
      return draftError
    },
    dirtyLayers,
    /** Writes the draft now if a write is waiting. */
    flush() {
      if (draftTimer) {
        window.clearTimeout(draftTimer)
        writeDraft()
      }
    },
    get dirty() {
      return dirtyLayers().length > 0
    },
    subscribe(fn: (c: Change) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },

    /**
     * Applies edits as one undoable step. Each edit sets or creates a feature or, with after null, deletes it.
     * A wall made by Fill walls that is changed or copied here loses its gen flag (it is hand-owned from
     * then on), unless keepGen is set, as the fill itself does. Walls and footbridges go along with a road
     * that is changed, in the same step; a generated wall is still one after that.
     */
    commit(label: string, edits: Edit[], opts: { keepGen?: boolean } = {}) {
      edits = joinTracks(edits)
      const along = follow(edits)
      const ops = applyEdits(state, [...(opts.keepGen ? edits : ownEdits(state, edits)), ...along])
      if (!ops.length) return false
      history.push(label, ops)
      applied(ops)
      return true
    },
    undo(): string | null {
      const txn = history.undo()
      if (!txn) return null
      const ops = invertOps(txn.ops)
      applyOps(state, ops)
      applied(ops)
      return txn.label
    },
    redo(): string | null {
      const txn = history.redo()
      if (!txn) return null
      applyOps(state, txn.ops)
      applied(txn.ops)
      return txn.label
    },

    /** Throws away every unsaved change. */
    discard() {
      const layers = dirtyLayers()
      discards++
      for (const name of layers) {
        ;(state as Record<string, unknown>)[name] = parseLayer(formatLayer(base[name]), name)
        reindex(name)
      }
      history.clear()
      lines.clear()
      trackRev++
      metroRev++
      restoredLayers.clear()
      previews.clear()
      hidden.clear()
      staleSite(true)
      restored = ''
      mend()
      linkAll()
      hash.clear()
      fillHash(hash, state)
      applyLine()
      stopCheck()
      issues = validateAll(state)
      window.clearTimeout(draftTimer)
      writeDraft()
      emit({ touched: [], reset: true })
    },

    /**
     * Sends the unsaved layers; false when there was nothing to save. Throws SaveError when refused.
     * What is edited while it is on its way stays unsaved.
     */
    async save(): Promise<boolean> {
      const layers = dirtyLayers()
      if (!layers.length) return false
      const sent = layers.map((name) => ({ name, text: formatLayer(state[name]), serial: history.applied(name) }))
      const before = discards
      const body = { layers: Object.fromEntries(layers.map((name) => [name, { base: revs[name], file: state[name] }])) }
      let res: Response
      try {
        res = await fetch(URL_MAP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      } catch (err) {
        throw new SaveError(`Save failed: ${err instanceof Error ? err.message : String(err)}`)
      }
      const reply = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; issues?: Issue[]; revs?: Revs } | null
      if (!res.ok || !reply?.ok) {
        const fallback = res.status === 409 ? 'busy or changed on disk' : `HTTP ${res.status}`
        throw new SaveError(reply?.error ?? `Save failed: ${fallback}`, reply?.issues ?? [])
      }
      for (const { name, text, serial } of sent) {
        revs[name] = reply.revs?.[name] ?? revs[name]
        ;(base as Record<string, unknown>)[name] = parseLayer(text, name)
        restoredLayers.delete(name)
        // Saved is what was sent, not what is applied by now.
        history.markSaved([name], serial)
        // Discarded meanwhile: what is shown is older than the disk and has no undo history.
        if (discards !== before) restoredLayers.add(name)
      }
      window.clearTimeout(draftTimer)
      writeDraft()
      return true
    },
  }

  return api
}

export type MapStore = Awaited<ReturnType<typeof createMapStore>>
