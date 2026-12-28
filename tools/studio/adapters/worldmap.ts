// Studio Workbench adapter: World Map editor. Esri satellite imagery as a tracing backdrop with
// the game's map data (mapdata/*.json) outlined on top. Buildings, areas, trees, zones and footbridges
// are drawn, moved, reshaped, copied and deleted with undo; roads are bent, drawn, split and set up.
// The Edit bar narrows all this to one group of layers (../worldmap/edit-groups.ts).
// A live 3D view of the same data stands beside the map (../worldmap/split-view.ts).
// Saving writes the files and Bake packs them for the game.
import { loadRoads } from '../../../src/roads/network.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { line6 } from '../../../src/route'
import { nearestChainage } from '../../../src/worldmap/goto.ts'
import { boxOf } from '../../../src/worldmap/spatial.ts'
import { MAX_ZOOM } from '../../../src/worldmap/tiles.ts'
import { SaveError, createMapStore } from '../worldmap/store'
import { createClipboard } from '../worldmap/clipboard'
import { createCornerTool } from '../worldmap/corner-tools'
import { EDIT_GROUPS, asGroup, elsewhere, groupOf, inGroup, nextGroup, soloShows } from '../worldmap/edit-groups'
import type { GroupId } from '../worldmap/edit-groups'
import { createFactory } from '../worldmap/factory'
import type { FeatureType } from '../worldmap/factory'
import { createJunctionIndex, createRoadIndex, measureRoads } from '../worldmap/footbridge-geom'
import { createFootbridgeTool } from '../worldmap/footbridge-tool'
import { createPreviews } from '../worldmap/previews'
import { createRoadLive } from '../worldmap/road-live'
import { createMedianTool } from '../worldmap/median-tool'
import { retouch, withRetouched } from '../../../src/worldmap/trial.ts'
import { createProvisional } from '../../../src/worldmap/provisional.ts'
import { createRoadNote } from '../worldmap/road-note'
import { createRoadTools } from '../worldmap/road-tools'
import { createRoundTool } from '../worldmap/round-tool'
import { createProperties } from '../worldmap/properties'
import { createSelectTool } from '../worldmap/select-tool'
import { createSplitView, type SplitSettings } from '../worldmap/split-view'
import { createToolbox } from '../worldmap/toolbox'
import { createLinkTool } from '../worldmap/link-tool'
import { createTrackTool } from '../worldmap/track-tool'
import { createLegend } from '../worldmap/legend'
import { createViaductCheck } from '../worldmap/viaduct-check'
import type { ViaductCheck } from '../worldmap/viaduct-check'
import { createWallFill } from '../worldmap/wall-fill'
import { createImagery, type ImagerySettings } from '../worldmap/tiles'
import { DEFAULT_OUTLINES, OUTLINE_HINTS, OUTLINE_IDS, OUTLINE_LABELS, createOutlines, fading, type OutlineId, type OutlineSettings } from '../worldmap/layers'
import type { MapLayer } from '../worldmap/view'
import { setSoloLayers } from '../world3d/layers'
import { createWorldMapView, type Camera } from '../worldmap/view'
import { addLayerFolder } from '../world3d/layers-panel'
import { takeMapView } from '../world3d/target'
import type { World3d } from '../world3d/world'
import type { LayerName } from '../../../src/worldmap/types.ts'
import type { Issue } from '../../../src/worldmap/validate.ts'
import type { StudioAdapter } from './types'

const VIEW_KEY = 'dhaka-studio.worldmap-view.v1'
const SETTINGS_KEY = 'dhaka-studio.worldmap-settings.v1'

let cachedRoads: RoadNetwork | null = null
/** Saved to mapdata/ but not baked since, in this Studio session: it survives switching adapters. */
let unbaked = false

/** Layers that can be locked so that clicks and boxes pass over them. */
const LOCKABLE = ['buildings', 'areas', 'trees', 'zones', 'footbridges', 'metroStations', 'metroPillars', 'metroSpans', 'metroPoints', 'roads', 'corners', 'islands', 'walls', 'metroTracks', 'metroLinks'] as const
const LOCK_LABELS: Record<(typeof LOCKABLE)[number], string> = {
  buildings: 'Lock buildings',
  areas: 'Lock land cover and water',
  trees: 'Lock trees',
  zones: 'Lock building zones',
  footbridges: 'Lock footbridges',
  metroStations: 'Lock metro stations',
  metroPillars: 'Lock viaduct pillars',
  metroSpans: 'Lock viaduct spans',
  metroPoints: 'Lock metro line',
  roads: 'Lock roads',
  corners: 'Lock corners',
  islands: 'Lock traffic islands',
  walls: 'Lock walls',
  metroTracks: 'Lock metro tracks',
  metroLinks: 'Lock crossovers',
}
/** What is edited in the 3D view. */
const IN_3D: ReadonlySet<LayerName> = new Set<LayerName>(['roads', 'roadNodes', 'footbridges', 'buildings', 'zones', 'trees', 'areas', 'metroStations', 'metroPillars', 'metroSpans', 'metroPoints', 'walls', 'metroTracks', 'metroLinks'])
type Locks = Record<(typeof LOCKABLE)[number], boolean>

function read<T>(key: string): Partial<T> | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Not essential.
  }
}

export const adapter: StudioAdapter = {
  id: 'worldmap',
  label: 'World Map',
  group: 'World & Infra',
  summary: 'Satellite tracing backdrop; edit buildings, areas and trees of the map data, save and bake',
  cameraMode: 'orbit',
  hideGround: true,
  async mount(stage, panel) {
    // The line as baked: the map's line replaces it while the World Map is open.
    const bakedLine = { data: line6.data() }
    const store = await stage.runBusy('Loading the map data…', async () => {
      cachedRoads ??= await loadRoads('/route/roads.bin.gz')
      return await createMapStore()
    })
    const network = cachedRoads!

    const mirpur = line6.frame((line6.stations.find((s) => s.en === 'Mirpur 10') ?? line6.stations[0]).at)
    const savedView = read<Camera>(VIEW_KEY)
    const start: Camera = {
      x: Number.isFinite(savedView?.x) ? savedView!.x! : mirpur.x,
      z: Number.isFinite(savedView?.z) ? savedView!.z! : mirpur.z,
      scale: Number.isFinite(savedView?.scale) ? savedView!.scale! : 0.5,
    }
    // World 3D's "View on map": centre there, close enough to see what was looked at.
    const asked = takeMapView()
    if (asked) Object.assign(start, asked, { scale: Math.max(start.scale, 1) })
    const saved = read<{ layers: Partial<OutlineSettings>; imagery: Partial<ImagerySettings>; locks: Partial<Locks>; snap: boolean; split: Partial<SplitSettings>; group: GroupId; solo: boolean; dataOpacity: number }>(SETTINGS_KEY)
    const outlines: OutlineSettings = { ...DEFAULT_OUTLINES, ...saved?.layers }
    const imagerySettings: ImagerySettings = { on: true, opacity: 0.85, maxZoom: 18, ...saved?.imagery }
    const locks: Locks = { buildings: false, areas: false, trees: false, zones: false, footbridges: false, metroStations: false, metroPillars: false, metroSpans: false, metroPoints: false, roads: false, corners: false, islands: false, walls: false, metroTracks: false, metroLinks: false, ...saved?.locks }
    const snap = { on: saved?.snap !== false }
    const splitSettings: SplitSettings = { mode: '2d', share: 0.5, follow: true, ...saved?.split }
    /** What is being edited: only its features can be picked and only its tools are shown. */
    let group = asGroup(saved?.group)
    /** Only the edited group's layers are drawn; the layer checkboxes stay as they are. */
    let solo = saved?.solo === true
    const soloed = (layer: MapLayer): MapLayer => ({ ...layer, draw: (g) => soloShows(group, solo, layer.id) && layer.draw(g) })
    /** The same in the 3D view, with the ground kept as the picture is on the map. */
    const soloScene = () => setSoloLayers(solo && group !== 'all' ? ['ground', ...groupOf(group).scene] : null)
    soloScene()
    const persist = () => write(SETTINGS_KEY, { layers: outlines, imagery: imagerySettings, locks, snap: snap.on, split: splitSettings, group, solo, dataOpacity: view.dataOpacity })

    const viewport = stage.renderer.domElement.parentElement!
    const host = document.createElement('div')
    host.className = 'worldmap-pane'
    viewport.append(host)
    const view = createWorldMapView(host, start)
    // The map covers the 3D view, so it is not rendered meanwhile (split-view.ts); the Studio turns it back on when switching tools.
    stage.setRenderPaused(true)
    const imagery = createImagery(view, imagerySettings)
    const faded = (layer: LayerName) => !inGroup(group, layer)
    const outline = createOutlines(view, store, network, outlines, faded, () => solo)
    let layersFolder: { refresh(): void } | null = null
    const visible = (layer: LayerName) =>
      layer === 'buildings'
        ? outlines.buildings
        : layer === 'areas'
          ? outlines.green || outlines.water
          : layer === 'trees'
            ? outlines.trees
            : layer === 'zones'
              ? outlines.zones
              : layer === 'footbridges'
                ? outlines.footbridges
                : layer === 'landmarks'
                  ? outlines.landmarks
                  : layer === 'metroPillars'
                    ? outlines.metroPillars
                    : layer === 'metroSpans'
                    ? outlines.metroCurve
                    : layer === 'metroPoints'
                    ? outlines.metroControl
                    : layer === 'metroLinks'
                    ? outlines.metroTracks
                    : layer === 'metroStations'
                    ? outlines.metroStations || outlines.metroEntrances
                    : layer === 'corners' || layer === 'islands' || layer === 'walls'
                      ? outlines[layer]
                      : layer === 'streets'
                      ? outlines.roads
                      : outlines.roadLines
    /** Shown, not locked and in the group that is edited: what clicks and boxes may find. */
    const pickable = (layer: LayerName) => inGroup(group, layer) && visible(layer) && !locked(layer)
    const locked = (layer: LayerName) => !!(locks as Partial<Record<LayerName, boolean>>)[layer === 'roadNodes' ? 'roads' : layer]
    /** Set while Properties asks: what is selected can be changed there whatever its group. */
    let anyGroup = false
    /** In the group that is edited, not locked, and shown on the map or, if it is edited there, in the 3D view. */
    const usable = (layer: LayerName) => (anyGroup || inGroup(group, layer)) && !locked(layer) && (visible(layer) || (IN_3D.has(layer) && split3d.shown()))
    /** What the select tool asks the 3D view, which is made after it. */
    const split3d: { shown(): boolean; treeLook(x: number, z: number): ReturnType<World3d['treeLook']> } = { shown: () => false, treeLook: () => null }
    /** Why the drawing tools cannot make this type now (its layer is locked); '' when they can. A hidden layer is shown instead. */
    const blocked = (type: FeatureType) => {
      const layer = type.layer as (typeof LOCKABLE)[number]
      if (locks[layer]) return `${LOCK_LABELS[layer].replace('Lock', 'The')} layer is locked: unlock it in Map data layers first.`
      showOutline(type.layer === 'areas' ? (type.kind === 'water' ? 'water' : 'green') : type.layer === 'roads' ? 'roadLines' : (type.layer as OutlineId))
      return ''
    }
    /** Switches a layer of the map on when it is off, and says so. */
    function showOutline(id: OutlineId) {
      if (outlines[id]) return ''
      outlines[id] = true
      change()
      layersFolder?.refresh()
      const note = `Showing ${OUTLINE_LABELS[id]}.`
      say(note)
      return note
    }
    let check: ViaductCheck | null = null
    const previews = createPreviews(view, store, outlines)
    const roads = createRoadIndex(() => cachedRoads!)
    const junctions = createJunctionIndex(() => cachedRoads!)
    store.measureWith(measureRoads(roads))
    view.dataOpacity = saved?.dataOpacity ?? 1
    view.layers.push(imagery.layer, ...[...outline.layers, ...previews.layers.map((layer) => fading(layer, faded))].map((layer) => ({ ...(layer.id === 'issues' ? layer : soloed(layer)), data: true })))

    const state = {
      station: (line6.stations.find((s) => s.en === 'Mirpur 10') ?? line6.stations[0]).at,
      chainage: 6900,
      offset: '',
      keys: 'MMB/RMB drag or Space+LMB pans, wheel zooms',
      nudge: 'Alt+arrows nudge imagery 0.5 m (Shift: 5 m)',
    }
    const showOffset = () => {
      state.offset = `E ${imagery.offset.dx.toFixed(2)}  S ${imagery.offset.dz.toFixed(2)} m`
      panel.refresh()
    }
    imagery.onOffset(showOffset)

    function jump(s: number) {
      const f = line6.frame(s)
      view.centreOn(f.x, f.z, Math.max(view.cam.scale, 0.8))
    }

    // --- Map data: status, selection, undo, save and bake ---

    const data = panel.addFolder({ title: 'Map data', expanded: true })
    const text = (css: string) => {
      const el = document.createElement('div')
      el.style.cssText = `margin:4px 8px 6px;font-size:11px;line-height:1.4;white-space:pre-wrap;word-break:break-word;${css}`
      ;(data.element.querySelector('.tp-fldv_c') ?? data.element).appendChild(el)
      return el
    }
    const statusEl = text('color:#c9d1d9')
    const selectionEl = text('color:#00e5ff')
    const note = text('color:#9aa3ae')
    // Every error and warning with a way to it: errors first, then what has turned up since the map was opened.
    const issueList = text('max-height:220px;overflow-y:auto;white-space:normal')
    const issueKey = (i: Issue) => `${i.layer} ${i.id} ${i.msg}`
    let atOpen: Set<string> | null = null
    let listed = ''
    const say = (text: string, bad = false) => {
      note.textContent = text
      note.style.color = bad ? '#ff6b61' : '#9aa3ae'
    }

    const factory = createFactory(store)
    const select = createSelectTool(view, store, { pickable, usable, treeLook: (x, z) => split3d.treeLook(x, z), snap, say, network: () => cachedRoads!, roads, tried: () => touchUp() })
    // Features of another group are not locked or hidden: say where they are edited instead.
    const shut = select.refusal
    select.refusal = (layers) => {
      const list = [...layers]
      return elsewhere(group, list) || shut(list)
    }
    const inPanel: typeof select = Object.create(select, {
      refusal: {
        value(layers: Iterable<LayerName>) {
          anyGroup = true
          try {
            return shut(layers)
          } finally {
            anyGroup = false
          }
        },
      },
    })
    const clipboard = createClipboard(
      store,
      select,
      () => view.cursor,
      () => ({ x: view.cam.x, z: view.cam.z }),
    )
    view.layers.push(select.layer)
    const toolbox = createToolbox({ view, store, select, factory, clipboard, snap, blocked, group: () => group, setGroup, say, onSnapChange: persist })
    toolbox.register(createFootbridgeTool({ view, store, index: roads, junctions, blocked, commit: toolbox.commit, say }))
    for (const tool of createRoadTools({ view, store, select, factory, snap, blocked, say })) toolbox.register(tool)
    toolbox.register(createMedianTool({ view, store, network: () => cachedRoads!, points: select.points, blocked, say, tried: () => touchUp() }))
    toolbox.register(createCornerTool({ view, store, snap, network: () => cachedRoads!, blocked, commit: toolbox.commit, say }))
    toolbox.register(createTrackTool({ view, store, select, say }))
    for (const kind of ['crossover', 'scissors'] as const)
      toolbox.register(createLinkTool(kind, { store, select, redraw: () => view.redraw(), scale: () => view.cam.scale, done: () => toolbox.setActive('select'), say }))
    toolbox.register(createRoundTool({ view, store, pickable, say }))
    const properties = createProperties(panel, store, inPanel, factory, { previews, roads, junctions, network: () => cachedRoads!, reveal: blocked, say, redraw: () => view.redraw(), tried: () => touchUp() })

    const undoBtn = data.addButton({ title: 'Undo' })
    const redoBtn = data.addButton({ title: 'Redo' })
    const saveBtn = data.addButton({ title: 'Save' })
    const discardBtn = data.addButton({ title: 'Discard unsaved changes' })
    const nextBtn = data.addButton({ title: 'Next issue' })
    const bakeBtn = data.addButton({ title: 'Bake' })
    const showBtn = data.addButton({ title: 'Show where' })
    showBtn.hidden = true
    const studioBtn = data.addButton({ title: 'View in 3D (G)' })
    studioBtn.element.title = 'Shows the map as edited in 3D beside the map, at the selection (or the middle of the view) from this button, or at the cursor with the hotkey G. Nothing needs saving or baking.'
    const gameBtn = data.addButton({ title: 'View in game (Shift+G)' })
    gameBtn.element.title = 'Opens the real game in a new tab at the cursor (hotkey Shift+G), or at the middle of the view from this button. The game shows the last baked map.'
    const gameBakeBtn = data.addButton({ title: 'Save + bake, then view' })
    const gameStaleBtn = data.addButton({ title: 'View the last bake anyway' })
    gameBakeBtn.hidden = gameStaleBtn.hidden = true
    const fillBtn = data.addButton({ title: 'Fill walls' })
    fillBtn.element.title =
      'Generates walls along the back of the footpaths of every road near the line, in the gaps between buildings, with gates now and then (one undo step). Replaces the walls a previous fill made, except those edited since; hand-drawn walls are never touched.'
    const clearWallsBtn = data.addButton({ title: 'Clear generated walls' })
    const aroundBtn = data.addButton({ title: 'Wall around selection (W)' })
    aroundBtn.element.title = 'A closed wall round each selected building, area or zone, with one gate on the side nearest a road (one undo step).'
    let gameTarget: { s: number; x: number; z: number } | null = null
    let showAt: { x: number; z: number } | null = null
    let baking = false
    let issueAt = -1
    let uiStale = true
    let uiShown = 0

    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
    function goToIssue(issue: Issue) {
      const layer = issue.layer as LayerName
      const feature = store.state[layer] ? store.get(layer, issue.id) : undefined
      let shown = ''
      // What is hidden or left out of the edited group could be neither seen nor clicked.
      if (feature) {
        if (!inGroup(group, layer)) setGroup('all')
        if (!visible(layer)) {
          const id: OutlineId =
            layer === 'areas' ? 'green' : layer === 'metroSpans' ? 'metroCurve' : layer === 'metroPoints' ? 'metroControl' : layer === 'metroLinks' ? 'metroTracks' : layer === 'streets' ? 'roads' : layer === 'roads' || layer === 'roadNodes' ? 'roadLines' : (layer as OutlineId)
          shown = showOutline(id)
        }
      }
      // Near enough for a small thing to be seen: it takes a sixth of the view or so.
      const box = feature ? boxOf(layer, feature, store.nodes, store.net) : null
      const size = box ? Math.max(box.x1 - box.x0, box.z1 - box.z0) : 0
      view.centreOn(issue.x, issue.z, size > 0 && size < 30 ? 8 : Math.max(view.cam.scale, 1))
      if (split.mode !== '2d') split.goTo(issue.x, issue.z)
      if (feature) select.select([{ layer, id: issue.id }])
      say(`${issue.level} · ${issue.layer} ${issue.id}: ${issue.msg}${shown ? `\n${shown}` : ''}`, issue.level === 'error')
    }
    function listIssues() {
      const issues = store.issues
      const rank = (i: Issue) => (i.level === 'error' ? 0 : !atOpen || atOpen.has(issueKey(i)) ? 2 : 1)
      const sorted = [...issues].sort((a, b) => rank(a) - rank(b))
      const key = sorted.map(issueKey).join('\n')
      if (key === listed) return
      listed = key
      issueList.replaceChildren(
        ...sorted.map((issue) => {
          const row = document.createElement('div')
          row.style.cssText = `display:flex;gap:6px;align-items:flex-start;margin-bottom:3px;color:${issue.level === 'error' ? '#ff6b61' : '#ffc247'}`
          const what = document.createElement('span')
          what.style.cssText = 'flex:1;word-break:break-word'
          const station = issue.layer === 'metroStations' ? (store.get('metroStations', issue.id) as { en?: string } | undefined)?.en : ''
          what.textContent = `${issue.id}${station ? ` (${station})` : ''}: ${issue.msg}`
          row.append(what)
          if (Number.isFinite(issue.x) && Number.isFinite(issue.z)) {
            const go = document.createElement('button')
            go.type = 'button'
            go.textContent = 'Go to'
            go.style.cssText = 'flex:none;cursor:pointer;font-size:11px;padding:0 6px'
            go.addEventListener('click', () => goToIssue(issue))
            row.append(go)
          }
          return row
        }),
      )
    }
    function refreshUi() {
      uiStale = false
      const errors = store.errors.length
      const warnings = store.issues.length - errors
      const layers = store.dirtyLayers()
      const lines = [
        `${store.state.buildings.features.length} buildings · ${store.state.areas.features.length} areas · ${store.state.trees.features.length} trees`,
        `${store.state.roads.features.length} roads · ${store.state.streets.features.length} streets · ${store.state.metroPillars.features.length} viaduct pillars`,
        layers.length ? `Unsaved: ${layers.join(', ')}` : 'Everything is saved',
        `${plural(errors, 'error')} · ${plural(warnings, 'warning')}`,
      ]
      if (store.restored) lines.push(store.restored)
      if (store.draftError) lines.push(store.draftError)
      statusEl.textContent = lines.join('\n')
      listIssues()
      selectionEl.textContent = 'Selected: ' + select.describe()
      undoBtn.title = store.history.canUndo ? `Undo: ${store.history.nextUndo.label}` : 'Undo'
      redoBtn.title = store.history.canRedo ? `Redo: ${store.history.nextRedo.label}` : 'Redo'
      undoBtn.disabled = !store.history.canUndo
      redoBtn.disabled = !store.history.canRedo
      saveBtn.disabled = !store.dirty
      discardBtn.disabled = !store.dirty
      nextBtn.disabled = !store.issues.some((i) => Number.isFinite(i.x))
      bakeBtn.disabled = baking || store.dirty || errors > 0
      gameBtn.disabled = baking
      bakeBtn.title = baking ? 'Baking…' : errors ? 'Bake (fix the errors first)' : store.dirty ? 'Bake (save first)' : 'Bake'
      panel.refresh()
    }
    const unsubscribe = store.subscribe(() => (uiStale = true))
    select.onSelect(() => (uiStale = true))
    // The planner's notes on the pillars: built a moment after the map has mounted.
    check = createViaductCheck(store, () => cachedRoads!)
    check.onResult(() => {
      // What the map opened with, the planner's first notes among it: what turns up later is listed higher.
      atOpen ??= new Set(store.issues.map(issueKey))
      properties.refreshInfo()
      uiStale = true
    })

    // The finished roads follow the map data as edited; the planner, which is slower, when it is quiet.
    let planTimer = 0
    const roadLine = text('color:#9aa3ae')
    /** The planner may wait for the end of a drag. */
    const plan = () => {
      window.clearTimeout(planTimer)
      planTimer = window.setTimeout(() => (store.previewCount ? plan() : check?.networkChanged()), 2500)
    }
    const roadNote = createRoadNote(view.host, (x, z) => view.centreOn(x, z, Math.max(view.cam.scale, 3)))
    const live = createRoadLive(store, {
      shown: () => cachedRoads!,
      network(net) {
        cachedRoads = net
        outline.setNetwork(net)
        touchUp(true)
        split.networkChanged()
        properties.refreshInfo()
        plan()
      },
      state(s) {
        roadLine.style.color = s.error ? '#ff6b61' : '#9aa3ae'
        roadLine.textContent = s.busy ? 'Finished roads: working…' : s.error ? `Finished roads are not up to date: ${s.error}` : `Finished roads: up to date (${(s.ms / 1000).toFixed(1)} s)`
        if (!s.busy && !s.error && s.ignored.length) {
          const n = s.ignored.length
          roadLine.style.color = '#ffc247'
          roadLine.textContent += `\n${n === 1 ? '1 corner does' : `${n} corners do`} not reach a crossing: ${s.ignored.join(', ')}`
        }
        if (!s.busy && s.left.length) {
          roadLine.style.color = '#ff6b61'
          roadLine.textContent += `\nLeft out, to be put right: ${s.left.map((i) => `${i.id} (${i.msg})`).join(', ')}`
        }
        outline.setIgnored(s.ignored)
        const lost = s.left.find((i) => Number.isFinite(i.x))
        showAt = s.error ? s.where : lost ? { x: lost.x, z: lost.z } : null
        showBtn.hidden = !showAt
        roadNote.show(s)
      },
    })

    /** Roads of other widths than the network has them are shown so at once, but for their crossings, which the solver blends. */
    let fitted: RoadNetwork | null = null
    function touchUp(quiet = false) {
      view.redraw()
      const change = retouch(cachedRoads!, live.trials())
      if (!change.gone.size && !fitted) return
      fitted = change.gone.size ? withRetouched(cachedRoads!, change) : null
      if (!quiet) split.networkTried()
    }
    store.subscribe(() => touchUp())
    // The 2D map's roads follow at once, also in the middle of a drag.
    const provisional = createProvisional()
    outline.follow((net) => provisional(net, live.stale()))

    // An undo in the middle of a drag would be undone in turn by letting go.
    const undo = () => {
      if (view.dragging || split.dragging) return
      const label = store.undo()
      if (label) say(`Undid: ${label}`)
    }
    const redo = () => {
      if (view.dragging || split.dragging) return
      const label = store.redo()
      if (label) say(`Redid: ${label}`)
    }
    undoBtn.on('click', undo)
    redoBtn.on('click', redo)
    /** Every way of saving: the button, Ctrl+S and before a bake. */
    async function save() {
      try {
        const saved = await store.save()
        if (saved) unbaked = true
        const bad = store.errors.length
        say(!saved ? 'Nothing to save.' : bad ? `Saved, with ${plural(bad, 'error')} in the map data (listed below).` : 'Saved.', saved && bad > 0)
        return saved
      } catch (err) {
        say(err instanceof SaveError || err instanceof Error ? err.message : String(err), true)
        throw err
      } finally {
        uiStale = true
      }
    }
    saveBtn.on('click', () => void save().catch(() => undefined))
    discardBtn.on('click', () => {
      if (store.dirty && !window.confirm('Throw away every unsaved change to the map data?')) return
      select.cancel()
      store.discard()
      say('Unsaved changes discarded.')
    })
    nextBtn.on('click', () => {
      const errors = store.sortedIssues().filter((i) => i.level === 'error')
      const list = errors.length ? errors : store.sortedIssues()
      if (!list.length) return
      issueAt = (issueAt + 1) % list.length
      const issue = list[issueAt]
      view.centreOn(issue.x, issue.z, Math.max(view.cam.scale, 1))
      say(`${issue.level} ${issueAt + 1}/${list.length} · ${issue.layer} ${issue.id}: ${issue.msg}`, issue.level === 'error')
    })
    async function bake(): Promise<boolean> {
      let ok = false
      baking = true
      showBtn.hidden = true
      say('Baking: checking, packing the corridor and solving the roads…')
      refreshUi()
      try {
        const res = await fetch('/__editor/mapdata/bake', { method: 'POST' })
        const report = (await res.json()) as {
          ok?: boolean
          error?: string
          stage?: string
          where?: { x: number; z: number }[]
          corridor?: { changed: boolean; features: number }
          roads?: { changed: boolean; edges: number; junctions: number }
          landmarks?: { changed: boolean }
          footbridges?: { changed: boolean }
          viaduct?: { changed: boolean }
          walls?: { changed: boolean; walls?: number }
          yard?: { changed: boolean }
          marks?: { warnings: string[] }
        }
        if (!report.ok) {
          const first = (report.error ?? `HTTP ${res.status}`).split('\n')[0].slice(0, 300)
          say(`Bake failed${report.stage ? ' at ' + report.stage : ''}: ${first}`, true)
          showAt = report.where?.[0] ?? null
          showBtn.hidden = !showAt
        } else {
          const changed = (c?: { changed: boolean }) => (c?.changed ? 'changed' : 'unchanged')
          const warnings = report.marks?.warnings ?? []
          say(
            `Baked. Corridor ${changed(report.corridor)} (${report.corridor?.features} features), roads ${changed(report.roads)} (${report.roads?.edges} edges, ${report.roads?.junctions} junctions), landmarks ${changed(report.landmarks)}, footbridges ${changed(report.footbridges)}, viaduct pillars ${changed(report.viaduct)}, walls ${changed(report.walls)}, drawn tracks ${changed(report.yard)}.` +
              (warnings.length ? `\n${warnings.join('\n')}` : ''),
          )
          if (report.roads?.changed) {
            cachedRoads = await loadRoads(`/route/roads.bin.gz?t=${Date.now()}`)
            outline.setNetwork(cachedRoads)
            fitted = null
            split.networkChanged()
            check?.networkChanged()
          }
          unbaked = false
          bakedLine.data = line6.data()
          ok = true
        }
      } catch (err) {
        say(`Bake failed: ${err instanceof Error ? err.message : String(err)}`, true)
      }
      baking = false
      uiStale = true
      return ok
    }
    bakeBtn.on('click', () => void bake())
    const wallFill = createWallFill(store, () => cachedRoads!)
    fillBtn.on('click', async () => {
      try {
        say(await stage.runBusy('Filling walls…', () => wallFill.fill()))
      } catch (err) {
        console.error('fill walls', err)
        say(`Fill walls failed: ${err instanceof Error ? err.message : String(err)}`, true)
      }
    })
    clearWallsBtn.on('click', () => say(wallFill.clear()))
    const wallAround = () => say(wallFill.around(select.selection))
    aroundBtn.on('click', wallAround)
    showBtn.on('click', () => {
      if (showAt) view.centreOn(showAt.x, showAt.z, Math.max(view.cam.scale, 0.8))
    })

    const gameUrl = (t: { s: number; x: number; z: number }) =>
      `/?chainage=${Math.round(t.s)}&x=${t.x.toFixed(1)}&z=${t.z.toFixed(1)}&hour=15.5&timespeed=0`
    function openGame(t: { s: number; x: number; z: number }, win: Window | null = null) {
      gameBakeBtn.hidden = gameStaleBtn.hidden = true
      const url = gameUrl(t)
      if (win && !win.closed) win.location.href = url
      else window.open(url, '_blank')
      say(`Opened the game at ${Math.round(t.s)} m (the last baked map).`)
    }
    /** The middle (and size) of what is selected, or null when nothing selected has a place. */
    function selectionCentre() {
      let x0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        z1 = -Infinity
      for (const t of select.selection) {
        const f = store.get(t.layer, t.id)
        const box = f ? boxOf(t.layer, f, store.nodes, store.net) : null
        if (!box) continue
        x0 = Math.min(x0, box.x0)
        z0 = Math.min(z0, box.z0)
        x1 = Math.max(x1, box.x1)
        z1 = Math.max(z1, box.z1)
      }
      return Number.isFinite(x0) ? { x: (x0 + x1) / 2, z: (z0 + z1) / 2, span: Math.max(x1 - x0, z1 - z0) } : null
    }
    /** The live 3D view, at the cursor (hotkey), or at the selection or the middle of the map (button). */
    function view3d(useCursor: boolean) {
      if (split.mode === '3d') return split.setMode('split')
      const chosen = useCursor ? null : selectionCentre()
      const p = chosen ?? (useCursor ? view.cursor : null) ?? { x: view.cam.x, z: view.cam.z }
      split.goTo(p.x, p.z, chosen?.span)
    }
    /**
     * Opens the real game where the cursor is (hotkey), or at the middle of the view (button). It shows
     * the last bake, so unsaved or unbaked changes are offered a bake first.
     */
    function viewInGame(useCursor: boolean) {
      const p = (useCursor ? view.cursor : null) ?? { x: view.cam.x, z: view.cam.z }
      const t = { x: p.x, z: p.z, s: nearestChainage(p.x, p.z) }
      const errors = store.errors.length
      if (store.dirty || unbaked) {
        gameTarget = t
        const why = store.dirty ? 'You have unsaved changes' : 'The saved changes have not been baked'
        gameBakeBtn.hidden = false
        gameStaleBtn.hidden = false
        gameBakeBtn.disabled = errors > 0
        say(
          `${why}: the game shows the last baked map, without them.` +
            (errors ? `\n${plural(errors, 'error')} stop the bake: fix them first.` : '\nSave + bake first, or view the old bake.'),
          errors > 0,
        )
        return
      }
      openGame(t)
    }
    studioBtn.on('click', () => view3d(false))
    gameBtn.on('click', () => viewInGame(false))
    gameStaleBtn.on('click', () => gameTarget && openGame(gameTarget))
    gameBakeBtn.on('click', async () => {
      const t = gameTarget
      if (!t) return
      if (store.errors.length) return say(`${plural(store.errors.length, 'error')} stop the bake: fix them first.`, true)
      // The game opens in a window made now, while the click still counts, and pointed at the game once the bake is done.
      const win = window.open('about:blank', '_blank')
      try {
        if (store.dirty) await save()
      } catch {
        win?.close()
        return
      }
      if (await bake()) openGame(t, win)
      else win?.close()
    })

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      // W, A, S, D, Q and E fly while the right button is held in the 3D view.
      if (stage.isNavigating()) return
      // Round the groups, but only from the map or the 3D view: elsewhere Tab goes to the next control.
      if (e.key === 'Tab' && t === document.body && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setGroup(nextGroup(group, e.shiftKey))
        e.preventDefault()
        return
      }
      // The drawing tools work on the map, which is not shown in 3D alone; there roads and footbridges are edited.
      const mapShown = split.mode !== '3d'
      if (mapShown && toolbox.keyDown(e)) {
        e.preventDefault()
        return
      }
      const k = e.key.toLowerCase()
      // The height of the selected control points of the metro line.
      if ((k === 'pageup' || k === 'pagedown') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (select.raisePoints((k === 'pageup' ? 1 : -1) * (e.shiftKey ? 0.1 : 0.5))) e.preventDefault()
        return
      }
      if (e.ctrlKey || e.metaKey) {
        if (e.altKey) return
        if (e.shiftKey && k === 'c') select.copyProperties()
        else if (e.shiftKey && k === 'v') select.pasteProperties()
        else if (k === 'z' && !e.shiftKey) undo()
        else if ((k === 'z' && e.shiftKey) || k === 'y') redo()
        else return
        e.preventDefault()
      } else if (e.altKey) return
      else if (k === 'g') {
        if (e.shiftKey) viewInGame(true)
        else view3d(true)
        e.preventDefault()
      } else if (k === 'w' && !e.shiftKey && toolbox.active === select.tool && select.selection.length) {
        wallAround()
        e.preventDefault()
      }
      // Backspace takes back a point while drawing: one too many must not delete what is selected.
      else if (k === 'delete' || (k === 'backspace' && !e.repeat && toolbox.active === select.tool)) {
        if (!mapShown && !select.selection.every((t) => IN_3D.has(t.layer))) return
        const away = select.selection.length > 0 && select.selection.every((t) => !inGroup(group, t.layer))
        if (away) return say(elsewhere(group, select.selection.map((t) => t.layer)), true)
        if (select.deleteSelected()) {
          e.preventDefault()
          if (!select.said) say(`Deleted: ${store.history.nextUndo.label.replace(/^Delete /, '')}`)
        }
      } else if (k === 'escape') {
        // In the middle of a drag only that is given up.
        if (select.holding) select.cancel()
        else select.select(null)
      }
    }
    window.addEventListener('keydown', onKey)

    let layers3d = false
    const split = createSplitView({
      stage,
      viewport,
      pane: host,
      view,
      store,
      settings: splitSettings,
      network: () => cachedRoads!,
      shownNetwork: () => fitted ?? cachedRoads!,
      roadState: () => live.state,
      roadsReady: () => live.ready,
      select,
      pickable: usable,
      editing: (layer) => inGroup(group, layer),
      selecting: () => toolbox.active === select.tool,
      onMode(mode) {
        // The palette goes with the map: in 3D alone only the select tool has something to work on.
        if (mode === '3d') toolbox.setActive('select')
      },
      onSettings: persist,
      onWorld() {
        if (layers3d) return
        layers3d = true
        closeLayers3d = addLayerFolder(panel, () => split.world?.applyLayers(), { title: '3D layers', expanded: false })
      },
      say,
    })

    // --- What is edited: a bar over the map and the 3D view, as the palette goes with the map ---

    const editBar = document.createElement('div')
    editBar.className = 'wm-edit-bar'
    editBar.setAttribute('role', 'group')
    editBar.setAttribute('aria-label', 'What to edit')
    editBar.append(Object.assign(document.createElement('span'), { textContent: 'Edit' }))
    const editButtons = EDIT_GROUPS.map(({ id, label, title }) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = label
      b.title = `${title} (Tab goes to the next, Shift+Tab back)`
      b.dataset.group = id
      b.addEventListener('click', (e) => {
        setGroup(id)
        // Pressed with the keyboard it keeps the focus.
        if (e.detail) b.blur()
      })
      editBar.append(b)
      return b
    })
    const soloButton = document.createElement('button')
    soloButton.type = 'button'
    soloButton.textContent = 'Solo'
    soloButton.className = 'wm-solo'
    soloButton.title = 'Draw only the layers of the group that is edited, over the imagery. The layer checkboxes stay as they are.'
    soloButton.addEventListener('click', (e) => {
      solo = !solo
      showGroup()
      persist()
      view.redraw()
      say(solo ? `Only ${groupOf(group).label} is drawn.` : 'Every layer that is on is drawn.')
      if (e.detail) soloButton.blur()
    })
    editBar.append(soloButton)
    viewport.append(editBar)
    function showGroup() {
      soloButton.disabled = group === 'all'
      soloButton.classList.toggle('is-active', solo && group !== 'all')
      soloButton.setAttribute('aria-pressed', String(solo))
      soloScene()
      for (const b of editButtons) {
        const on = b.dataset.group === group
        b.classList.toggle('is-active', on)
        b.setAttribute('aria-pressed', String(on))
      }
      const walls = group === 'all' || group === 'buildings'
      fillBtn.hidden = clearWallsBtn.hidden = !walls
      aroundBtn.hidden = !walls && group !== 'land'
    }
    /** Edits another group, and lets go of what is not in it. Not in the middle of a drag: false then. */
    function setGroup(next: GroupId): boolean {
      if (next === group) return true
      if (view.dragging || split.dragging) return false
      group = next
      toolbox.groupChanged()
      select.select(select.selection.filter((t) => inGroup(group, t.layer)))
      showGroup()
      persist()
      view.redraw()
      const trees = group === 'land' && !outlines.trees ? ` Trees are off on the map: turn on ${OUTLINE_LABELS.trees} under Map data layers to see them.` : ''
      say((group === 'all' ? 'Editing everything.' : `Editing ${groupOf(group).label}.`) + trees)
      return true
    }
    showGroup()

    split3d.shown = () => split.mode !== '2d' && !!split.world
    split3d.treeLook = (x, z) => (split.mode === '2d' ? null : (split.world?.treeLook(x, z) ?? null))
    let closeLayers3d: (() => void) | null = null
    select.onSelect(() => split.selected())
    view.layers.push(split.layer)
    const onHide = () => store.flush()
    window.addEventListener('pagehide', onHide)
    window.addEventListener('beforeunload', onHide)
    refreshUi()
    // For the browser check (tools/studio/verify-road-edit.mjs).
    Object.assign(window, {
      __worldmap: {
        tried: () => touchUp(),
        store,
        view,
        live,
        split,
        stage,
        select,
        toolbox,
        factory,
        roads: () => cachedRoads,
        get group() {
          return group
        },
        setGroup,
      },
    })

    const goto = panel.addFolder({ title: 'Jump to', expanded: true })
    goto
      .addBinding(state, 'station', {
        label: 'Station',
        options: Object.fromEntries(line6.stations.map((s) => [s.en, s.at])),
      })
      .on('change', (ev: { value: number }) => jump(ev.value))
    goto.addBinding(state, 'chainage', { label: 'Chainage m', step: 10, min: 0, max: Math.floor(line6.length) })
    goto.addButton({ title: 'Go to chainage' }).on('click', () => jump(state.chainage))
    goto.addButton({ title: 'Whole line' }).on('click', () => {
      const f = line6.frame(line6.length / 2)
      view.centreOn(f.x, f.z, 0.045)
    })

    const sat = panel.addFolder({ title: 'Satellite imagery', expanded: true })
    const change = () => {
      persist()
      view.redraw()
    }
    sat.addBinding(imagerySettings, 'on', { label: 'Show' }).on('change', change)
    sat.addBinding(imagerySettings, 'opacity', { label: 'Opacity', min: 0, max: 1, step: 0.01 }).on('change', change)
    sat.addBinding(imagerySettings, 'maxZoom', { label: 'Max zoom', options: { '18': 18, '19 (sharper)': MAX_ZOOM } }).on('change', change)
    sat.addBinding(state, 'offset', { label: 'Offset', readonly: true })
    sat.addBinding(state, 'nudge', { label: 'Keys', readonly: true })
    sat.addButton({ title: 'Reset offset' }).on('click', () => {
      imagery.resetOffset()
      showOffset()
    })

    const map = panel.addFolder({ title: 'Map data layers', expanded: true })
    layersFolder = map
    map.addBinding(view, 'dataOpacity', { label: 'Opacity (all)', min: 0, max: 1, step: 0.01 }).on('change', change)
    for (const id of OUTLINE_IDS) {
      const b = map.addBinding(outlines, id, { label: OUTLINE_LABELS[id] })
      b.on('change', change)
      b.element.title = OUTLINE_HINTS[id]
    }
    for (const id of LOCKABLE) {
      const b = map.addBinding(locks, id, { label: LOCK_LABELS[id] })
      b.on('change', change)
      b.element.title = 'Locked layers cannot be picked, box-selected or drawn on.'
    }
    createLegend(panel)

    panel.addBinding(state, 'keys', { label: 'View', readonly: true })
    showOffset()

    let lastSaved = { ...view.cam }
    let lastCheck = 0
    const saveView = () => {
      if (view.cam.x === lastSaved.x && view.cam.z === lastSaved.z && view.cam.scale === lastSaved.scale) return
      lastSaved = { ...view.cam }
      write(VIEW_KEY, lastSaved)
    }

    return {
      save,
      // Above the map; it is only seen once the 3D view is opened.
      pose: stage.getPose(),
      onHourChange: () => split.setLight(),
      update(dt, elapsed) {
        split.update(dt)
        if (split.mode !== '3d') view.frame()
        toolbox.update()
        if (uiStale && elapsed - uiShown > 0.2) {
          uiShown = elapsed
          refreshUi()
        }
        if (elapsed - lastCheck > 1) {
          lastCheck = elapsed
          saveView()
        }
      },
      stats() {
        return `${split.stats() || `${imagery.stats() || 'no imagery'} · ${outline.stats()}`}${store.dirty ? ' · unsaved' : ''}`
      },
      dispose() {
        delete (window as { __worldmap?: unknown }).__worldmap
        saveView()
        persist()
        store.flush()
        window.removeEventListener('keydown', onKey)
        window.removeEventListener('pagehide', onHide)
        window.removeEventListener('beforeunload', onHide)
        unsubscribe()
        window.clearTimeout(planTimer)
        live.dispose()
        roadNote.dispose()
        check?.dispose()
        outline.dispose()
        properties.dispose()
        previews.dispose()
        toolbox.dispose()
        select.cancel()
        view.setTool(null)
        closeLayers3d?.()
        setSoloLayers(null)
        split.dispose()
        editBar.remove()
        imagery.dispose()
        view.dispose()
        host.remove()
        // What else runs in the Studio has the baked line.
        line6.set(bakedLine.data)
      },
    }
  },
}
