// Studio Workbench adapter: World Map editor. Esri satellite imagery as a tracing backdrop with
// the game's map data (mapdata/*.json) outlined on top. Buildings, areas, trees, zones and footbridges
// are drawn, moved, reshaped, copied and deleted with undo; saving writes the files and Bake packs
// them for the game.
import { loadRoads } from '../../../src/roads/network.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { line6 } from '../../../src/route'
import { MAX_ZOOM } from '../../../src/worldmap/tiles.ts'
import { SaveError, createMapStore } from '../worldmap/store'
import { createClipboard } from '../worldmap/clipboard'
import { createFactory } from '../worldmap/factory'
import type { FeatureType } from '../worldmap/factory'
import { createJunctionIndex, createRoadIndex } from '../worldmap/footbridge-geom'
import { createFootbridgeTool } from '../worldmap/footbridge-tool'
import { createPreviews } from '../worldmap/previews'
import { createProperties } from '../worldmap/properties'
import { createSelectTool } from '../worldmap/select-tool'
import { createToolbox } from '../worldmap/toolbox'
import { createLegend } from '../worldmap/legend'
import { createImagery, type ImagerySettings } from '../worldmap/tiles'
import { DEFAULT_OUTLINES, OUTLINE_HINTS, OUTLINE_IDS, OUTLINE_LABELS, createOutlines, type OutlineId, type OutlineSettings } from '../worldmap/layers'
import { createWorldMapView, type Camera } from '../worldmap/view'
import type { LayerName } from '../../../src/worldmap/types.ts'
import type { StudioAdapter } from './types'

const VIEW_KEY = 'dhaka-studio.worldmap-view.v1'
const SETTINGS_KEY = 'dhaka-studio.worldmap-settings.v1'

let cachedRoads: RoadNetwork | null = null

/** Layers that can be locked so that clicks and boxes pass over them. */
const LOCKABLE = ['buildings', 'areas', 'trees', 'zones', 'footbridges'] as const
const LOCK_LABELS: Record<(typeof LOCKABLE)[number], string> = {
  buildings: 'Lock buildings',
  areas: 'Lock land cover and water',
  trees: 'Lock trees',
  zones: 'Lock building zones',
  footbridges: 'Lock footbridges',
}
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
    const saved = read<{ layers: Partial<OutlineSettings>; imagery: Partial<ImagerySettings>; locks: Partial<Locks>; snap: boolean }>(SETTINGS_KEY)
    const outlines: OutlineSettings = { ...DEFAULT_OUTLINES, ...saved?.layers }
    const imagerySettings: ImagerySettings = { on: true, opacity: 0.85, maxZoom: 18, ...saved?.imagery }
    const locks: Locks = { buildings: false, areas: false, trees: false, zones: false, footbridges: false, ...saved?.locks }
    const snap = { on: saved?.snap !== false }
    const persist = () => write(SETTINGS_KEY, { layers: outlines, imagery: imagerySettings, locks, snap: snap.on })

    const host = stage.renderer.domElement.parentElement!
    const view = createWorldMapView(host, start)
    const imagery = createImagery(view, imagerySettings)
    const outline = createOutlines(view, store, network, outlines)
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
                  : layer === 'streets'
                    ? outlines.roads
                    : outlines.roadLines
    /** Shown and not locked: what clicks, boxes and snapping may find. */
    const pickable = (layer: LayerName) => visible(layer) && !(locks as Partial<Record<LayerName, boolean>>)[layer]
    /** Why the drawing tools cannot make this type now (its layer is locked); '' when they can. A hidden layer is shown instead. */
    const blocked = (type: FeatureType) => {
      const layer = type.layer as (typeof LOCKABLE)[number]
      if (locks[layer]) return `${LOCK_LABELS[layer].replace('Lock', 'The')} layer is locked: unlock it in Map data layers first.`
      const id: OutlineId = type.layer === 'areas' ? (type.kind === 'water' ? 'water' : 'green') : (type.layer as OutlineId)
      if (!outlines[id]) {
        outlines[id] = true
        change()
        layersFolder?.refresh()
        say(`Showing ${OUTLINE_LABELS[id]}.`)
      }
      return ''
    }
    const previews = createPreviews(view, store, outlines)
    const roads = createRoadIndex(() => cachedRoads!)
    const junctions = createJunctionIndex(() => cachedRoads!)
    view.layers.push(imagery.layer, ...outline.layers, ...previews.layers)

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
    const say = (text: string, bad = false) => {
      note.textContent = text
      note.style.color = bad ? '#ff6b61' : '#9aa3ae'
    }

    const factory = createFactory(store)
    const select = createSelectTool(view, store, { pickable, snap, say })
    const clipboard = createClipboard(
      store,
      select,
      () => view.cursor,
      () => ({ x: view.cam.x, z: view.cam.z }),
    )
    view.layers.push(select.layer)
    const toolbox = createToolbox({ view, store, select, factory, clipboard, snap, blocked, say, onSnapChange: persist })
    toolbox.register(createFootbridgeTool({ view, store, index: roads, junctions, blocked, commit: toolbox.commit, say }))
    const properties = createProperties(panel, store, select, factory, { previews, roads, junctions, reveal: blocked, say })

    const undoBtn = data.addButton({ title: 'Undo' })
    const redoBtn = data.addButton({ title: 'Redo' })
    const saveBtn = data.addButton({ title: 'Save' })
    const discardBtn = data.addButton({ title: 'Discard unsaved changes' })
    const nextBtn = data.addButton({ title: 'Next issue' })
    const bakeBtn = data.addButton({ title: 'Bake' })
    const showBtn = data.addButton({ title: 'Show where' })
    showBtn.hidden = true
    const gameBtn = data.addButton({ title: 'View in game (G)' })
    gameBtn.element.title = 'Opens the real game in a new tab at the cursor (hotkey G), or at the middle of the view from this button. The game shows the last baked map.'
    const gameBakeBtn = data.addButton({ title: 'Save + bake, then view' })
    const gameStaleBtn = data.addButton({ title: 'View the last bake anyway' })
    gameBakeBtn.hidden = gameStaleBtn.hidden = true
    let gameTarget: { s: number; x: number; z: number } | null = null
    /** Saved to mapdata/ but not baked since, in this session. */
    let unbaked = false
    let showAt: { x: number; z: number } | null = null
    let baking = false
    let issueAt = -1
    let uiStale = true
    let uiShown = 0

    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
    function refreshUi() {
      uiStale = false
      const errors = store.errors.length
      const warnings = store.issues.length - errors
      const layers = store.dirtyLayers()
      const lines = [
        `${store.state.buildings.features.length} buildings · ${store.state.areas.features.length} areas · ${store.state.trees.features.length} trees`,
        `${store.state.roads.features.length} roads · ${store.state.streets.features.length} streets`,
        layers.length ? `Unsaved: ${layers.join(', ')}` : 'Everything is saved',
        `${plural(errors, 'error')} · ${plural(warnings, 'warning')}`,
      ]
      if (store.restored) lines.push(store.restored)
      if (store.draftError) lines.push(store.draftError)
      statusEl.textContent = lines.join('\n')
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

    const undo = () => {
      const label = store.undo()
      if (label) say(`Undid: ${label}`)
    }
    const redo = () => {
      const label = store.redo()
      if (label) say(`Redid: ${label}`)
    }
    undoBtn.on('click', undo)
    redoBtn.on('click', redo)
    saveBtn.on('click', async () => {
      try {
        const saved = await store.save()
        if (saved) unbaked = true
        say(saved ? 'Saved.' : 'Nothing to save.')
      } catch (err) {
        say(err instanceof SaveError || err instanceof Error ? err.message : String(err), true)
      }
      uiStale = true
    })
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
            `Baked. Corridor ${changed(report.corridor)} (${report.corridor?.features} features), roads ${changed(report.roads)} (${report.roads?.edges} edges, ${report.roads?.junctions} junctions), landmarks ${changed(report.landmarks)}, footbridges ${changed(report.footbridges)}.` +
              (warnings.length ? `\n${warnings.join('\n')}` : ''),
          )
          if (report.roads?.changed) {
            cachedRoads = await loadRoads(`/route/roads.bin.gz?t=${Date.now()}`)
            outline.setNetwork(cachedRoads)
          }
          unbaked = false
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
    showBtn.on('click', () => {
      if (showAt) view.centreOn(showAt.x, showAt.z, Math.max(view.cam.scale, 0.8))
    })

    /** The chainage nearest to a map point, to the metre. */
    function chainageOf(x: number, z: number) {
      let at = 0,
        best = Infinity
      const near = (s: number) => {
        const f = line6.frame(s)
        const d = (f.x - x) ** 2 + (f.z - z) ** 2
        if (d < best) {
          best = d
          at = s
        }
      }
      for (let s = 0; s <= line6.length; s += 25) near(s)
      const mid = at
      for (let s = Math.max(0, mid - 25); s <= Math.min(line6.length, mid + 25); s += 1) near(s)
      return at
    }
    const gameUrl = (t: { s: number; x: number; z: number }) =>
      `/?chainage=${Math.round(t.s)}&x=${t.x.toFixed(1)}&z=${t.z.toFixed(1)}&hour=15.5&timespeed=0`
    function openGame(t: { s: number; x: number; z: number }, win: Window | null = null) {
      gameBakeBtn.hidden = gameStaleBtn.hidden = true
      const url = gameUrl(t)
      if (win && !win.closed) win.location.href = url
      else window.open(url, '_blank')
      say(`Opened the game at ${Math.round(t.s)} m (the last baked map).`)
    }
    /** Opens the game where the cursor is (hotkey) or at the middle of the view (button). */
    function viewInGame(useCursor: boolean) {
      const p = (useCursor && view.cursor) || { x: view.cam.x, z: view.cam.z }
      const t = { x: p.x, z: p.z, s: chainageOf(p.x, p.z) }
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
    gameBtn.on('click', () => viewInGame(false))
    gameStaleBtn.on('click', () => gameTarget && openGame(gameTarget))
    gameBakeBtn.on('click', async () => {
      const t = gameTarget
      if (!t) return
      if (store.errors.length) return say(`${plural(store.errors.length, 'error')} stop the bake: fix them first.`, true)
      // Opened now, while the click still counts, and pointed at the game once the bake is done.
      const win = window.open('about:blank', '_blank')
      try {
        if (store.dirty) {
          await store.save()
          unbaked = true
        }
      } catch (err) {
        win?.close()
        say(err instanceof Error ? err.message : String(err), true)
        return
      }
      if (await bake()) openGame(t, win)
      else win?.close()
    })

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (toolbox.keyDown(e)) {
        e.preventDefault()
        return
      }
      const k = e.key.toLowerCase()
      if (e.ctrlKey || e.metaKey) {
        if (e.altKey) return
        if (k === 'z' && !e.shiftKey) undo()
        else if ((k === 'z' && e.shiftKey) || k === 'y') redo()
        else return
        e.preventDefault()
      } else if (e.altKey) return
      else if (k === 'g' && !e.shiftKey) {
        viewInGame(true)
        e.preventDefault()
      } else if (k === 'delete' || k === 'backspace') {
        if (select.deleteSelected()) {
          e.preventDefault()
          say(`Deleted: ${store.history.nextUndo.label.replace(/^Delete /, '')}`)
        }
      } else if (k === 'escape') {
        select.cancel()
        select.select(null)
      }
    }
    window.addEventListener('keydown', onKey)
    const onHide = () => store.flush()
    window.addEventListener('pagehide', onHide)
    window.addEventListener('beforeunload', onHide)
    refreshUi()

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
      save: () => store.save(),
      update(_dt, elapsed) {
        view.frame()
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
        return `${imagery.stats() || 'no imagery'} · ${outline.stats()}${store.dirty ? ' · unsaved' : ''}`
      },
      dispose() {
        saveView()
        persist()
        store.flush()
        window.removeEventListener('keydown', onKey)
        window.removeEventListener('pagehide', onHide)
        window.removeEventListener('beforeunload', onHide)
        unsubscribe()
        outline.dispose()
        properties.dispose()
        previews.dispose()
        toolbox.dispose()
        select.cancel()
        view.setTool(null)
        imagery.dispose()
        view.dispose()
      },
    }
  },
}
