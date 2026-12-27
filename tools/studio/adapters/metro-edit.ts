// Studio Workbench adapter: the demo metro editor. A stretch of the line (PLACES) as a B-spline with
// span attributes, one station and hand-set extra tracks, edited on a 2D map and in 3D. The model lives in memory with a
// draft in localStorage; nothing is written to mapdata/ or the game.
import '@fontsource/noto-sans-bengali/bengali-700.css'
import type { FolderApi } from 'tweakpane'
import { night } from '../../../src/nightlight'
import { frameAt } from '../../../src/metro/spline.ts'
import { DIM } from '../../../src/viaductgen/index'
import { createImagery } from '../worldmap/tiles'
import { createWorldMapView } from '../worldmap/view'
import { minRadius } from '../../../src/metro/spread.ts'
import { bendRadius, LINK_LENGTH, type TrackEnd, type TrackPoint, type TrackRef } from '../../../src/metro/tracks.ts'
import { areaHit, approachEnd, at, derive, edgesAt, handles, isTrackHit, legDistance, modeOf, pillarOf, spanCounts, startDrag, trackAt, type Drag, type EditMode, type Hit, type Selection } from '../metro-demo/edit.ts'
import { clickAt, colourOf, COLOUR, labelOf, path, plain, planCross, planTrack, trackAt as laidAt, trackFrom, where, type Click, type Overlay, type Placement, type ToolKind } from '../metro-demo/tool.ts'
import {
  addEntrance,
  addScissors,
  addTrack,
  addTrackPoint,
  LAYOUTS,
  namesOf,
  PLACES,
  removeLink,
  removeTrack,
  removeTrackPoint,
  setLayout,
  setLink,
  setTrackEnd,
  setTrackPoint,
  type LayoutId,
  type PlaceId,
  APART,
  APPROACH,
  frameApproaches,
  PRESETS,
  setApproach,
  setKind,
  setRejoin,
  setPlatform,
  type PresetId,
  layerTexts,
  LEG,
  LENGTH,
  moveEntrance,
  offSurvey,
  OUT,
  removeEntrance,
  removePoint,
  sample,
  COLUMN,
  setLength,
  setPillar,
  type PillarSet,
  setSpan,
  slideStation,
  surveyed,
  type DemoModel,
  type Entrance,
  type Span,
} from '../metro-demo/model.ts'
import { BRIDGE_MIN, bayText, pillarText } from '../metro-demo/pieces.ts'
import { dragText, fitView, handleAt, LAYERS, planLayers, trackText, type LayerId } from '../metro-demo/plan2d.ts'
import { createMetroScene } from '../metro-demo/scene3d.ts'
import type { CameraPreset, MountedAdapter, StudioAdapter, StudioStage } from './types'

/** A draft for each place; the place shown, and the layout to load on opening it. */
const DRAFT = 'dhaka-studio.metro-demo.v5.'
const PLACE = 'dhaka-studio.metro-demo.place'
const LOAD = 'dhaka-studio.metro-demo.load'
const TYPES = { 'Single pier': 'pier', 'Portal frame': 'portal', 'Heavy pier': 'heavy', 'L pillar': 'L' } as const
type Mode = '2d' | 'split' | '3d'

function stored(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function readDraft(place: PlaceId): { model: DemoModel; mode: Mode; edit?: EditMode } | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT + place) ?? 'null')
    return d?.model?.points?.length >= 4 && d.model.points.every((p: { span?: unknown; x: number }) => p.span && Number.isFinite(p.x)) && d.model.station?.entrances && d.model.station.kind && d.model.place === place && d.model.tracks && d.model.links ? d : null
  } catch {
    return null
  }
}

export const adapter: StudioAdapter = {
  id: 'metro-edit',
  label: 'Metro Editor (demo)',
  group: 'World & Infra',
  summary: 'Edit a stretch of the metro line, its spans, station and entrances in 2D and 3D',
  cameraMode: 'orbit',
  hideGround: false,

  async mount(stage: StudioStage, panel: FolderApi): Promise<MountedAdapter> {
    await document.fonts.ready
    await document.fonts.load('700 48px "Noto Sans Bengali"').catch(() => {})

    const prev = {
      groundY: stage.ground.position.y,
      maxDistance: stage.controls.maxDistance,
      shadow: stage.getShadowRange(),
      sunTarget: stage.sun.target.position.clone(),
      box0: night.uStationBox.value[0].clone(),
      box1: night.uStationBox.value[1].clone(),
    }
    stage.setGroundY(DIM.ground - 0.06)
    stage.controls.maxDistance = 1500
    stage.setShadowRange(140)

    const kept = stored(PLACE)
    const place: PlaceId = kept && kept in PLACES ? (kept as PlaceId) : 'shahbagh'
    const survey = surveyed(place)
    const draft = readDraft(place)
    let model = draft?.model ?? sample(3, place)
    let mode: Mode = draft?.mode ?? 'split'
    let preview: DemoModel | null = null
    let dragSelection: Selection = null
    let selection: Selection = null
    let editing: EditMode = draft?.edit ?? 'line'
    /** The armed placement tool, the track tool's clicks and its preview at the pointer. */
    let tool: ToolKind | null = null
    let clicks: Click[] = []
    let plan: Placement | null = null
    let pointer: { x: number; z: number; tol: number } | null = null
    let hover: Hit | null = null
    /** A running line under the pointer: it has a name but nothing to drag. */
    let hoverLine: TrackRef | null = null
    let overlay: Overlay = { lines: [], labels: [] }
    let draggedLeg: Extract<Hit, { kind: 'leg' | 'column' }> | null = null
    /** The track handle dragged; a panel slider over a track counts as one. */
    let draggedTrack: Hit | null = null
    const past: DemoModel[] = [],
      future: DemoModel[] = []
    const shown = () => preview ?? model
    const show = Object.fromEntries(Object.keys(LAYERS).map((k) => [k, true])) as Record<LayerId, boolean>
    const view3d = { road: true, handles: true }
    const train = { show: true, at: 0.6, run: false }
    /** Metres of track the running train has its front at. */
    let front = 0
    const imagery = { on: true, opacity: 0.7, maxZoom: 18 }

    const initial = derive(model)
    const mid = frameAt(initial.curve, initial.centre)
    // the local origin of the 3D scene, kept for the whole session
    const origin = { x: Math.round(mid.x), z: Math.round(mid.z) }

    const persist = () => {
      try {
        localStorage.setItem(DRAFT + place, JSON.stringify({ model, mode, edit: editing }))
      } catch {
        // Not essential.
      }
    }

    // ---- 2D

    const viewport = stage.renderer.domElement.parentElement!
    const host = document.createElement('div')
    host.className = 'worldmap-pane'
    viewport.append(host)
    const view = createWorldMapView(host, { x: origin.x, z: origin.z, scale: 1.2 })
    const tiles = createImagery(view, imagery)
    view.layers.push(tiles.layer, ...planLayers({ model: shown, settled: () => (preview && draggedTrack ? model : shown()), track: () => (preview ? draggedTrack : null), before: () => (preview ? model : null), selection: () => (preview ? dragSelection : selection), leg: () => (preview ? draggedLeg : null), show, survey, edit: () => editing, overlay: () => overlay }))

    const bar = document.createElement('div')
    bar.className = 'wm-split-bar'
    bar.setAttribute('role', 'group')
    const buttons = (['2d', 'split', '3d'] as const).map((id) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = id === 'split' ? 'Split' : id.toUpperCase()
      b.dataset.mode = id
      b.addEventListener('click', () => {
        setMode(id)
        b.blur()
      })
      bar.append(b)
      return b
    })
    const hint = document.createElement('div')
    hint.className = 'wm-split-hint'
    // what is being edited, and in Tracks mode the placement tools
    const editBar = document.createElement('div')
    editBar.className = 'wm-edit-bar metro-edit-bar'
    editBar.setAttribute('role', 'group')
    editBar.style.top = '56px'
    const button = (label: string, title: string, run: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = label
      b.title = title
      b.addEventListener('click', () => {
        run()
        b.blur()
      })
      editBar.append(b)
      return b
    }
    const editButtons = (
      [
        ['line', 'Line', 'Bend the line, set spans and pillars'],
        ['station', 'Station', 'Move and size the station and its entrances'],
        ['tracks', 'Tracks', 'Add and change extra tracks and crossovers'],
      ] as const
    ).map(([id, label, title]) => {
      const b = button(label, title, () => setEdit(id))
      b.dataset.edit = id
      return b
    })
    const gap = document.createElement('span')
    gap.className = 'wm-solo'
    editBar.append(gap)
    const toolButtons = (
      [
        ['track', '+ Track', 'Draw a new track, point by point'],
        ['cross', '+ Crossover', 'A way from one track to the one beside it'],
        ['scissors', '+ Scissors', 'Two crossovers over each other, both ways'],
      ] as const
    ).map(([id, label, title]) => {
      const b = button(label, title, () => arm(tool === id ? null : id))
      b.dataset.tool = id
      return b
    })
    viewport.append(bar, editBar, hint)

    function setMode(next: Mode) {
      mode = next
      const share = mode === '2d' ? 1 : mode === '3d' ? 0 : 0.5
      host.style.width = `${share * 100}%`
      host.hidden = share === 0
      viewport.style.setProperty('--map-share', `${(mode === 'split' ? share : 1) * 100}%`)
      stage.setViewLeft(mode === 'split' ? share : 0)
      stage.setRenderPaused(mode === '2d')
      // on the map it stands clear of the coordinate readout
      hint.style.bottom = mode === '3d' ? '48px' : '84px'
      for (const b of buttons) b.classList.toggle('is-active', b.dataset.mode === mode)
      view.redraw()
      persist()
    }

    // ---- 3D

    const scene = await createMetroScene(stage, origin, {
      model: shown,
      selection: () => (preview ? dragSelection : selection),
      begin: (hit, x, z) => {
        draggedLeg = hit.kind === 'leg' || hit.kind === 'column' ? hit : null
        draggedTrack = isTrackHit(hit) ? hit : null
        const drag = startDrag(model, hit, x, z)
        return {
          move: (px, pz) => previewDrag(drag, px, pz),
          end: () => release(drag),
        }
      },
      pick: (s) => select(s),
      edit: () => editing,
      tool: () => !!tool,
      hover: (p, tol) => over(p && { ...p, tol }),
      place: (p, tol) => placeClick({ ...p, tol }),
      finish: () => finish(),
    })

    // ---- modes, hover and the placement tools

    function setEdit(next: EditMode) {
      if (next === editing) return
      editing = next
      tool = null
      clicks = []
      hover = null
      if (selection && modeOf(selection) !== next) selection = null
      persist()
      showButtons()
      refreshOverlay()
      properties()
    }
    function arm(next: ToolKind | null) {
      setEdit('tracks')
      tool = next
      clicks = []
      plan = null
      hover = null
      if (next && selection) select(null)
      showButtons()
      refreshOverlay()
    }
    function showButtons() {
      for (const b of editButtons) b.classList.toggle('is-active', b.dataset.edit === editing)
      for (const b of toolButtons) {
        b.classList.toggle('is-active', b.dataset.tool === tool)
        b.hidden = editing !== 'tracks'
      }
      gap.hidden = editing !== 'tracks'
    }

    /** The overlay follows the tool, the hover and, in Tracks mode, the model. */
    function refreshOverlay() {
      const next: Overlay = { lines: [], labels: [] }
      plan = null
      if (tool === 'track') plan = planTrack(model, clicks, pointer && clickAt(model, pointer.x, pointer.z, pointer.tol))
      else if (tool && pointer) plan = planCross(model, tool, pointer.x, pointer.z)
      if (plan) {
        next.lines.push(...plan.overlay.lines)
        next.labels.push(...plan.overlay.labels)
      } else if (!tool && !preview && editing === 'tracks') {
        const id = hover && 'id' in hover ? hover.id : hoverLine
        const laid = id === null ? undefined : derive(model).layout.tracks.find((t) => t.id === id)
        if (laid) {
          next.lines.push({ pts: path(model, laid), colour: COLOUR.hover, width: 1.6 })
          if (pointer) next.labels.push({ x: pointer.x, z: pointer.z, text: nameFor(laid.id), colour: '#fff' })
        }
      }
      // the selected track's control line, as the line's: the curve is pulled towards its points.
      // It is drawn in the line's own terms, so it follows the line's curve as the track does.
      if (!tool && editing === 'tracks' && selection?.type === 'track') {
        const m = shown(),
          d = derive(m),
          id = selection.id,
          line = d.layout.tracks.find((q) => q.id === id)?.control
        if (line && line.length > 1) {
          const pts = line.slice(1).flatMap((q, i) => {
            const p = line[i],
              n = Math.max(1, Math.ceil(Math.abs(q.at - p.at) / 5))
            return Array.from({ length: n + 1 }, (_, k) => at(d.curve, d.centre + p.at + ((q.at - p.at) * k) / n, p.u + ((q.u - p.u) * k) / n))
          })
          next.lines.push({ pts, colour: colourOf(m, id), width: 0.5, dashed: true })
        }
      }
      overlay = next
      // in 3D the names stand over the tracks, as on the map
      const marked: Overlay = { lines: [...next.lines], labels: [...next.labels] }
      if (editing === 'tracks' && !preview) {
        const d = derive(model)
        for (const t of d.layout.tracks) {
          const s = t.link ? (t.s0 + t.s1) / 2 : Math.min(t.s1, Math.max(t.s0, d.centre + model.station.length / 2 + (t.id === 1 ? 45 : 20)))
          const q = at(d.curve, s, t.u(s))
          marked.labels.push({ x: q.x, z: q.z, text: labelOf(model, t.id), colour: colourOf(model, t.id) })
          if (selection && 'id' in selection && selection.id === t.id) marked.lines.push({ pts: path(model, t), colour: COLOUR.hover, width: 1 })
        }
      }
      scene.setOverlay(marked)
      view.redraw()
    }

    const nameFor = (id: TrackRef) => (model.links.some((l) => l.id === id) ? `Crossover ${labelOf(model, id)}` : `Track ${labelOf(model, id)}`)

    /** What a click at a map point would take hold of. */
    function hitAt(x: number, z: number, tol: number): Hit | null {
      return handleAt(shown(), { x, z }, tol, show, editing, selection) ?? areaHit(shown(), x, z, show.control || editing !== 'line' ? tol : 0, editing)
    }

    function over(p: { x: number; z: number; tol: number } | null) {
      pointer = p
      if (preview) return
      const before = JSON.stringify([hover, hoverLine])
      hover = p && !tool ? hitAt(p.x, p.z, p.tol) : null
      const line = p && !tool && !hover && editing === 'tracks' ? laidAt(model, p.x, p.z, p.tol) : null
      hoverLine = line && typeof line.id === 'number' ? line.id : null
      if (tool || editing === 'tracks' || before !== JSON.stringify([hover, hoverLine])) refreshOverlay()
    }

    /** A click of the armed tool. */
    function placeClick(p: { x: number; z: number; tol: number }) {
      pointer = p
      if (tool === 'track') {
        const c = clickAt(model, p.x, p.z, p.tol)
        if (clicks.some((q) => Math.abs(q.at - c.at) < 1.5)) return
        const next = planTrack(model, clicks, c)
        if (clicks.length && next.status === 'bad') return refreshOverlay()
        clicks = [...clicks, c]
        // reaching a track ends it there
        if (c.on !== null && clicks.length > 1) finish()
        else refreshOverlay()
      } else if (tool) {
        const next = planCross(model, tool, p.x, p.z)?.next
        if (!next) return refreshOverlay()
        const added = next.links[next.links.length - 1].id
        tool = null
        showButtons()
        commit(frameApproaches(next), { type: 'link', id: added })
      }
    }

    /** Takes one point out of the track being drawn. */
    function dropClick(i: number) {
      if (i < 0 || i >= clicks.length) return
      clicks = clicks.filter((_, k) => k !== i)
      refreshOverlay()
    }

    function finish() {
      if (tool !== 'track') return
      const made = trackFrom(model, clicks)
      if (typeof made === 'string' || !planTrack(model, clicks, null).next) return
      tool = null
      clicks = []
      showButtons()
      commit(frameApproaches(made.next), { type: 'track', id: made.id })
    }

    /** Right-click without moving stops the tool; a right-drag still pans or looks round. */
    function cancelOnRightClick(target: HTMLElement) {
      let from: { x: number; y: number } | null = null
      const down = (e: PointerEvent) => {
        if (e.button === 2) from = { x: e.clientX, y: e.clientY }
      }
      const up = (e: PointerEvent) => {
        if (e.button === 2 && from && tool && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) arm(null)
        if (e.button === 2) from = null
      }
      target.addEventListener('pointerdown', down, true)
      window.addEventListener('pointerup', up, true)
      return () => {
        target.removeEventListener('pointerdown', down, true)
        window.removeEventListener('pointerup', up, true)
      }
    }
    const uncancel = [cancelOnRightClick(view.canvas), cancelOnRightClick(stage.renderer.domElement)]
    const onLeaveMap = () => over(null)
    view.canvas.addEventListener('pointerleave', onLeaveMap)

    // ---- editing

    let building: Promise<void> | null = null
    /** Why the 3D view is not of the latest model. */
    let failed = ''
    /** What follows new geometry: the drag ghost goes and the train is set on the new track. */
    function built() {
      failed = ''
      scene.setGhost(preview, !!draggedTrack)
      setTrain(train.at)
      refresh()
    }
    /** Has the 3D view of the model built; it can be worked on meanwhile. */
    function rebuild() {
      const run = scene.rebuild(model)
      if (run === building) return
      building = run
      void run
        .then(built, (e: Error) => {
          console.error('metro demo build:', e)
          failed = `! 3D not updated: ${e.message}`
        })
        .finally(() => {
          if (building === run) building = null
        })
    }

    function commit(next: DemoModel, select?: Selection) {
      preview = null
      hover = null
      if (select !== undefined) selection = select
      if (select) {
        editing = modeOf(select)
        showButtons()
      }
      if (next === model) return void (scene.setGhost(null), refreshOverlay(), refresh())
      past.push(model)
      if (past.length > 100) past.shift()
      future.length = 0
      model = next
      tidy()
      persist()
      refreshOverlay()
      properties()
      rebuild()
    }

    function step(from: DemoModel[], to: DemoModel[]) {
      const next = from.pop()
      if (!next || preview) return
      to.push(model)
      model = next
      clicks = []
      hover = null
      tidy()
      persist()
      refreshOverlay()
      properties()
      rebuild()
    }

    /** Drops a selection whose feature has gone. */
    function tidy() {
      const s = selection
      if (s?.type === 'point' && !model.points.some((p) => p.id === s.id)) selection = null
      if (s?.type === 'entrance' && !model.station.entrances.some((e) => e.id === s.id)) selection = null
      if (s?.type === 'span' && s.i > model.points.length - 2) selection = null
      if (s?.type === 'pillar' && (s.i > model.points.length - 2 || !pillarOf(derive(model), s.i, s.k))) selection = null
      if (s?.type === 'track' && !model.tracks.some((t) => t.id === s.id)) selection = null
      if (s?.type === 'link' && !model.links.some((l) => l.id === s.id)) selection = null
    }

    function show2d(next: DemoModel) {
      if (!preview) {
        overlay = { lines: [], labels: [] }
        scene.setOverlay(overlay)
      }
      preview = next
      view.redraw()
      scene.setGhost(next, !!draggedTrack)
    }

    function previewDrag(drag: Drag, x: number, z: number) {
      dragSelection = drag.selection
      show2d(drag.to(x, z))
    }

    function release(drag: Drag) {
      if (preview) return commit(drag.done?.(preview) ?? preview, drag.selection)
      select(drag.selection)
    }

    function select(s: Selection) {
      selection = s
      if (s && modeOf(s) !== editing) {
        editing = modeOf(s)
        tool = null
        showButtons()
        persist()
      }
      refreshOverlay()
      properties()
    }

    // ---- the 2D tool

    let held: { hit: Hit; x: number; z: number; drag: Drag | null; ctrl: boolean } | null = null
    view.setTool({
      cursor: 'default',
      pointerDown(p, ev) {
        if (tool === 'track' && ev.ctrlKey) {
          const c = clickAt(model, p.x, p.z, 10 / view.cam.scale)
          return dropClick(clicks.findIndex((q) => Math.abs(q.at - c.at) < 10 / view.cam.scale))
        }
        if (tool) return void placeClick({ ...p, tol: 10 / view.cam.scale })
        const hit = hitAt(p.x, p.z, 9 / view.cam.scale)
        if (hit?.kind === 'point' && ev.ctrlKey) return void commit(removePoint(model, hit.id))
        if (hit?.kind === 'track-point' && ev.ctrlKey) return void commit(frameApproaches(removeTrackPoint(model, hit.id, hit.i)), { type: 'track', id: hit.id })
        if (!hit) return void select(null)
        held = { hit, x: p.x, z: p.z, drag: null, ctrl: ev.ctrlKey }
      },
      dblClick() {
        finish()
      },
      pointerMove(p) {
        if (!held) {
          over({ ...p, tol: 9 / view.cam.scale })
          view.canvas.style.cursor = tool ? 'crosshair' : hover ? (hover.kind === 'control' ? 'copy' : hover.kind === 'track' && !isSelected(hover) ? 'pointer' : 'grab') : 'default'
          return
        }
        // a track is bent only once it is selected: a first drag only picks it
        if (held.hit.kind === 'track' && !isSelected(held.hit)) return
        // a click is not a drag
        if (!held.drag && Math.hypot(p.x - held.x, p.z - held.z) * view.cam.scale < 4) return
        draggedLeg = held.hit.kind === 'leg' || held.hit.kind === 'column' ? held.hit : null
        draggedTrack = isTrackHit(held.hit) ? held.hit : null
        held.drag ??= startDrag(model, held.hit, held.x, held.z)
        previewDrag(held.drag, p.x, p.z)
      },
      pointerUp() {
        if (!held) return
        const { hit, drag } = held
        held = null
        if (drag) return release(drag)
        select(
          hit.kind === 'control'
            ? { type: 'span', i: hit.i }
            : hit.kind === 'point'
              ? { type: 'point', id: hit.id }
              : hit.kind === 'entrance'
                ? { type: 'entrance', id: hit.id }
                : hit.kind === 'leg' || hit.kind === 'column' || hit.kind === 'pillar'
                  ? { type: 'pillar', i: hit.i, k: hit.k }
                  : hit.kind === 'track' || hit.kind === 'track-point' || hit.kind === 'track-end'
                    ? { type: 'track', id: hit.id }
                    : hit.kind === 'link'
                      ? { type: 'link', id: hit.id }
                      : { type: 'station' },
        )
      },
    })

    const isSelected = (hit: Hit) => (selection?.type === 'track' || selection?.type === 'link') && 'id' in hit && selection.id === hit.id

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      const key = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && key === 'z' && !e.shiftKey) step(past, future)
      else if ((e.ctrlKey || e.metaKey) && (key === 'y' || (key === 'z' && e.shiftKey))) step(future, past)
      else if (e.ctrlKey || e.metaKey || e.altKey) return
      else if (key === 'g') setMode(mode === '2d' ? 'split' : mode === 'split' ? '3d' : '2d')
      else if (key === 'escape' && tool) arm(null)
      else if (key === 'escape') select(null)
      else if (key === 'enter' && tool) finish()
      else if (key === 'backspace' && tool === 'track') dropClick(clicks.length - 1)
      else if (tool) return
      else if (key === 'delete' && selection?.type === 'point') commit(removePoint(model, selection.id))
      else if (key === 'delete' && selection?.type === 'entrance') commit(removeEntrance(model, selection.id), null)
      else if (key === 'delete' && selection?.type === 'track') commit(frameApproaches(removeTrack(model, selection.id)), null)
      else if (key === 'delete' && selection?.type === 'link') commit(frameApproaches(removeLink(model, selection.id)), null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)

    // ---- panel

    const readout = { line: '' }
    const places = panel.addFolder({ title: 'Place and layout', expanded: true })
    const list: Record<string, string> = {
      Shahbagh: 'shahbagh',
      Agargaon: 'agargaon',
      'Agargaon: 3 tracks (photo)': 'agargaon+',
      'Uttara North': 'uttara',
      'Uttara North: 4 tracks (photo)': 'uttara+',
    }
    places.addBinding({ v: place as string }, 'v', { label: 'Open', options: list }).on('change', ({ value }: { value: string }) => open(value))
    function open(value: string) {
      const next = value.replace('+', '') as PlaceId,
        layout = value.endsWith('+') ? (next as LayoutId) : null
      if (next === place) {
        if (layout) commit(setLayout(model, layout), null)
        return
      }
      persist()
      try {
        localStorage.setItem(PLACE, next)
        if (layout) localStorage.setItem(LOAD, layout)
      } catch {
        return
      }
      location.reload()
    }

    const tracks = panel.addFolder({ title: 'Tracks and crossovers', expanded: true })
    const warns = panel.addFolder({ title: 'Warnings', expanded: true })
    let listed = ''

    /** Where a track or crossover stands, for both views to go to. */
    function bringIntoView(s: number, u = 0) {
      const d = derive(model)
      const q = at(d.curve, s, u),
        b = at(d.curve, Math.max(0, s - 55), u - 32)
      view.centreOn(q.x, q.z, 3.2)
      stage.camera.position.set(b.x - origin.x, 45, b.z - origin.z)
      stage.controls.target.set(q.x - origin.x, 0, q.z - origin.z)
      stage.controls.update()
      stage.camera.lookAt(stage.controls.target)
    }
    function goTo(type: 'track' | 'link', id: string) {
      arm(null)
      select({ type, id })
      const d = derive(model),
        laid = d.layout.tracks.find((t) => t.id === id)
      const s = laid ? (type === 'link' ? (laid.s0 + laid.s1) / 2 : (Math.max(laid.s0, Math.min(laid.s1, d.centre + model.station.length / 2)) + laid.s1) / 2) : d.centre + (model.links.find((l) => l.id === id)?.at ?? model.tracks.find((t) => t.id === id)!.points[0].at)
      bringIntoView(s, laid ? laid.u(s) : 0)
    }
    function remove(type: 'track' | 'link', id: string) {
      commit(frameApproaches(type === 'track' ? removeTrack(model, id) : removeLink(model, id)), null)
    }
    const endText = (e: TrackEnd) => (e.kind === 'join' ? labelOf(model, e.to) : e.kind === 'buffer' ? 'stop' : e.kind === 'station' ? 'station' : 'line end')
    const short = (m: number) => `${Math.abs(Math.round(m))} m ${m < 0 ? 'N' : 'S'}`
    /** The list and the warnings, made anew when they read differently. */
    function fillList(m: DemoModel) {
      const picked = (id: string) => (selection?.type === 'track' || selection?.type === 'link') && selection.id === id
      const rows = [
        ...m.tracks.map((t) => ({ type: 'track' as const, id: t.id, title: `Track ${labelOf(m, t.id)}: ${endText(t.start)} to ${endText(t.end)}, ${short(t.points[0].at)}` })),
        ...m.links.map((l) => ({ type: 'link' as const, id: l.id, title: `Crossover ${labelOf(m, l.id)}: ${labelOf(m, l.from)} to ${labelOf(m, l.to)}, ${short(l.at)}` })),
      ].map((r) => ({ ...r, picked: picked(r.id) }))
      const warnings = rows.length ? derive(m).layout.warnings : []
      const key = JSON.stringify([rows, warnings])
      if (key === listed) return
      listed = key
      for (const f of [tracks, warns]) for (const c of [...f.children]) c.dispose()
      if (!rows.length) tracks.addBlade({ view: 'text', label: 'None yet', value: 'use + Track or + Crossover above the view', parse: (v: string) => v, format: (v: string) => v })
      for (const r of rows) {
        tracks.addButton({ title: `${r.picked ? '▶ ' : ''}${r.title}` }).on('click', () => queueMicrotask(() => goTo(r.type, r.id)))
        if (r.picked) tracks.addButton({ title: `Delete ${r.type === 'link' ? 'crossover' : 'track'} ${labelOf(m, r.id)} (Del)` }).on('click', () => queueMicrotask(() => remove(r.type, r.id)))
      }
      warns.hidden = editing !== 'tracks' || !warnings.length
      for (const w of warnings)
        warns.addButton({ title: `! ${plain(m, w)}` }).on('click', () =>
          queueMicrotask(() => {
            const id = /(?:track|crossover) ([a-zA-Z]\w*)/.exec(w)?.[1]
            if (id && m.tracks.some((t) => t.id === id)) goTo('track', id)
            else if (id && m.links.some((l) => l.id === id)) goTo('link', id)
            const place = /at (-?\d+) m/.exec(w)
            if (place) bringIntoView(derive(model).centre + Number(place[1]))
          }),
        )
      for (const c of warns.children) (c.element as HTMLElement).title = c.element.textContent ?? ''
    }

    const general = panel.addFolder({ title: 'Line', expanded: true })
    const degree = { curve: model.degree }
    general.addBinding(degree, 'curve', { label: 'Curve', options: { Quadratic: 2, Cubic: 3 } }).on('change', ({ value }: { value: number }) => {
      if (value === model.degree) return
      // an untouched sample is fitted anew; an edited one keeps its points
      const untouched = JSON.stringify(model) === JSON.stringify(sample(model.degree, place))
      commit(untouched ? sample(value as 2 | 3, place) : { ...model, degree: value as 2 | 3 }, null)
    })
    general.addBinding(readout, 'line', { label: 'Fit', readonly: true, multiline: true, rows: 2 })
    places.addButton({ title: 'Undo (Ctrl+Z)' }).on('click', () => step(past, future))
    places.addButton({ title: 'Redo (Ctrl+Y)' }).on('click', () => step(future, past))

    const stationFolder = panel.addFolder({ title: 'Station layout', expanded: true })
    stationFolder.addBinding({ v: '' }, 'v', { label: 'Station preset', options: { 'Choose…': '', 'Side platforms': 'side', 'Island, Agargaon style': 'agargaon', 'Island, Uttara North style': 'uttara' } }).on('change', ({ value }: { value: unknown }) => {
      if (value) applyPreset(value as PresetId)
    })
    function applyPreset(id: PresetId) {
      commit(setPlatform(model, PRESETS[id]), { type: 'station' })
    }

    const trainFolder = panel.addFolder({ title: 'Train (track 0)', expanded: true })
    trainFolder.addBinding(train, 'show', { label: 'Show' }).on('change', () => scene.setTrainVisible(train.show))
    const position = trainFolder.addBinding(train, 'at', { label: 'Position', min: 0, max: 1, step: 0.002 })
    position.on('change', () => setTrain(train.at))
    trainFolder.addBinding(train, 'run', { label: 'Run' })
    /** 0: the whole train just on the line; 1: its front at the far end. */
    function setTrain(v: number) {
      front = 120 + v * Math.max(0, scene.trackLength() - 120)
      scene.placeTrain(front)
    }

    let props: FolderApi | null = null
    const propsAt = panel.children.length
    /** Set while the panel is filled, when bindings report changes that are none. */
    let filling = false
    let counts: { refresh(): void } | null = null
    const info = { counts: '', shape: '', pillar: '', approach: '', track: '' }
    let approachRead: { refresh(): void } | null = null

    /** The distance sliders follow a drag made in a view. */
    let distBoxes: { read: (p: NonNullable<ReturnType<typeof pillarOf>>) => number; box: { v: number }; binding: { refresh(): void } }[] = []
    /** A slider (with no `max`, a number box to type or drag in): shown in 2D and as a ghost while it moves, committed when let go. */
    function slider(folder: FolderApi, label: string, value: number, o: { min: number; max?: number; step: number }, edit: (v: number) => DemoModel, done = (m: DemoModel) => m, track: Hit | null = null) {
      const box = { v: value }
      const binding = folder.addBinding(box, 'v', { label, ...o })
      binding.on('change', (ev: { value: number; last?: boolean }) => {
        if (filling) return
        const next = edit(ev.value)
        // after the event: the commit rebuilds the panel this slider is in
        if (ev.last) queueMicrotask(() => commit(done(next)))
        else {
          dragSelection = selection
          draggedTrack = track
          draggedLeg = null
          show2d(next)
          fill()
        }
      })
      return { box, binding }
    }
    function choice<V extends string | number>(folder: FolderApi, label: string, value: V, options: Record<string, V>, edit: (v: V) => DemoModel) {
      const box = { v: value }
      folder.addBinding(box, 'v', { label, options }).on('change', (ev: { value: unknown }) => {
        // After the event: the commit rebuilds the panel this list is in.
        if (!filling && ev.value !== value) queueMicrotask(() => commit(edit(ev.value as V)))
      })
    }

    function fill() {
      const m = shown(),
        d = derive(m),
        s = preview ? dragSelection : selection
      general.hidden = editing !== 'line'
      stationFolder.hidden = editing !== 'station'
      trainFolder.hidden = editing !== 'line'
      tracks.hidden = editing !== 'tracks'
      fillList(model)
      warns.hidden = editing !== 'tracks' || !(m.tracks.length + m.links.length && d.layout.warnings.length)
      if (props) props.hidden = !selection && editing === 'tracks'
      readout.line = `${m.points.length} points, ${offSurvey(d.curve, survey).toFixed(2)} m off\nthe surveyed line`
      if (s?.type === 'span' && s.i < d.spans.length) {
        const c = spanCounts(d, s.i),
          r = d.spans[s.i]
        const low = d.specs.filter((p, j) => p.type === 'bridge' && p.spans![0] < BRIDGE_MIN - 1e-6 && d.pieces[j].s0 >= r.s0 - 1 && d.pieces[j].s0 < r.s1).length
        info.counts = `${r.bays.map(bayText).join(', ') || 'under the station'}\n${c.pillars} pillars, ${c.masts} masts\n${(r.s1 - r.s0).toFixed(0)} m long`
        if (low) info.counts += `\n! ${low} haunched bay(s) under\n  the ${BRIDGE_MIN} m bridge rule`
      }
      if (s?.type === 'station') {
        let turn = 0,
          least = Infinity
        for (let q = d.centre - m.station.length / 2; q < d.centre + m.station.length / 2 - 10; q += 10) {
          const a = frameAt(d.curve, q),
            b = frameAt(d.curve, q + 10)
          const angle = Math.abs(Math.atan2(a.dx * b.dz - a.dz * b.dx, a.dx * b.dx + a.dz * b.dz))
          turn += angle
          if (angle > 1e-4) least = Math.min(least, 10 / angle)
        }
        info.shape = `turns ${((turn * 180) / Math.PI).toFixed(1)}°\nleast radius ${least > 20000 ? 'straight' : least.toFixed(0) + ' m'}`
        info.approach = (['north', 'south'] as const)
          .map((side) => {
            const split = m.station[side]
            if (m.station.kind !== 'island') return ''
            if (!split) return `${side}: stays apart to the end`
            const r = minRadius(split.length)
            // the line's own rule: 1 m/s² sideways, in steps of 5 km/h
            return `${side}: R ${r.toFixed(0)} m, ${Math.min(80, Math.floor((Math.sqrt(r) * 3.6) / 5) * 5)} km/h`
          })
          .filter(Boolean)
          .join('\n')
        approachRead?.refresh()
      }
      if (s?.type === 'track') {
        const t = m.tracks.find((q) => q.id === s.id),
          laid = d.layout.tracks.find((q) => q.id === s.id)
        if (t) {
          const least = laid ? bendRadius(laid.u, laid.s0, laid.s1) : Infinity
          const own = d.layout.warnings.filter((w) => w.includes(`track ${t.id}`))
          info.track = [laid ? `${(laid.s1 - laid.s0).toFixed(0)} m long` : 'not built', `sharpest bend ${least > 20000 ? 'none' : 'radius ' + least.toFixed(0) + ' m'}`, ...own.map((w) => `! ${plain(m, w)}`)].join('\n')
        }
      }
      const p = s?.type === 'pillar' ? pillarOf(d, s.i, s.k) : undefined
      if (p) {
        info.pillar = [`${p.type === 'L' ? 'L pillar' : p.type}\n${(p.s - d.spans[p.i].s0).toFixed(1)} m along the span`, ...p.plan.warnings.map((w) => `! ${w.slice(w.indexOf(': ') + 2).replace(' stands ', '\n  stands ')}`)].join('\n')
        for (const l of distBoxes) {
          l.box.v = Math.round(l.read(p) * 10) / 10
          const was = filling
          filling = true
          l.binding.refresh()
          filling = was
        }
      }
      general.refresh()
      counts?.refresh()
    }

    function properties() {
      filling = true
      props?.dispose()
      counts = null
      approachRead = null
      distBoxes = []
      const s = selection
      const title = !s ? 'Properties' : s.type === 'span' ? `Span ms${s.i + 1}` : s.type === 'pillar' ? `Pillar ms${s.i + 1}.${s.k + 1}` : s.type === 'point' ? `Point ${s.id}` : s.type === 'entrance' ? `Entrance ${s.id}` : s.type === 'track' ? `Track ${labelOf(model, s.id)}` : s.type === 'link' ? `Crossover ${labelOf(model, s.id)}` : `Station: ${namesOf(model).en}`
      const f = (props = panel.addFolder({ title, expanded: true, index: propsAt }))
      if (!s) f.addBlade({ view: 'text', label: 'Select', value: editing === 'station' ? 'click the station or an entrance' : 'click the line or a pillar', parse: (v: string) => v, format: (v: string) => v })
      else if (s.type === 'span') {
        const span = model.points[s.i].span
        const set = (patch: Partial<Span>) => setSpan(model, s.i, patch)
        choice(f, 'All pillars', span.pier, TYPES, (pier) => set({ pier }))
        choice(f, 'Pier style', span.pierStyle, { 'Street (fluted)': 'street', Plain: 'plain' }, (pierStyle) => set({ pierStyle }))
        slider(f, 'Pillar spacing', span.spacing, { min: 18, max: 120, step: 0.5 }, (spacing) => set({ spacing }))
        choice(f, 'Catenary', span.ohe, { Cantilever: 'cantilever', Portal: 'portal', None: 'none' }, (ohe) => set({ ohe }))
        slider(f, 'Mast spacing', span.oheSpacing, { min: 10, max: 60, step: 0.5 }, (oheSpacing) => set({ oheSpacing }))
        counts = f.addBinding(info, 'counts', { label: 'Gives', readonly: true, multiline: true, rows: 6 })
      } else if (s.type === 'pillar') {
        const d = derive(model),
          p = pillarOf(d, s.i, s.k)!,
          span = d.spans[p.i]
        const set = (patch: PillarSet) => setPillar(model, p.i, p.k, patch)
        choice(f, 'Type', p.type, TYPES, (type) => set({ type }))
        const distance = (label: string, range: { min: number; max?: number }, read: (q: typeof p) => number, patch: (v: number) => PillarSet) => {
          const l = slider(f, label, Math.round(read(p) * 10) / 10, { ...range, step: 0.1 }, (v) => set(patch(v)))
          distBoxes.push({ read, ...l })
        }
        const reset = (title: string, patch: PillarSet) => f.addButton({ title }).on('click', () => commit(set(patch)))
        distance('Along span m', { min: -30, max: Math.ceil(span.s1 - span.s0) + 30 }, (q) => q.s - span.s0, (at) => ({ at }))
        if (p.set.at !== undefined) reset('Back to the laid place', { at: undefined })
        if (p.plan.type === 'portal')
          for (const [side, key, name] of [
            [-1, 'legLeft', 'Left leg'],
            [1, 'legRight', 'Right leg'],
          ] as const) {
            distance(p.set[key] === undefined ? `${name} (auto)` : name, LEG, (q) => (q.plan.type === 'portal' ? legDistance(q.plan.legs, side) : 0), (v) => ({ [key]: v }))
            if (p.set[key] !== undefined) reset(`${name}: back to automatic`, { [key]: undefined })
          }
        if (p.plan.type === 'pier' && p.plan.l) {
          choice(f, 'Column side', p.set.side ?? 1, { 'Left of travel': -1, 'Right of travel': 1 }, (side) => set({ side }))
          distance('Column from centre', COLUMN, (q) => (q.plan.type === 'pier' ? Math.abs(q.plan.x) : 0), (out) => ({ out }))
        }
        counts = f.addBinding(info, 'pillar', { label: 'Built', readonly: true, multiline: true, rows: 5 })
      } else if (s.type === 'point') {
        f.addButton({ title: 'Remove point (Del)' }).on('click', () => commit(removePoint(model, s.id)))
      } else if (s.type === 'station') {
        const d = derive(model)
        slider(f, 'Length m', model.station.length, { min: LENGTH.min, max: LENGTH.max, step: 1 }, (v) => setLength(model, v))
        slider(f, 'Along line m', Math.round(d.centre), { min: 0, max: Math.round(d.curve.length), step: 1 }, (v) => slideStation(model, v))
        counts = f.addBinding(info, 'shape', { label: 'Bend', readonly: true, multiline: true, rows: 2 })
        const st = model.station
        choice(f, 'Platform', st.kind, { Side: 'side', Island: 'island' }, (kind) => setKind(model, kind))
        if (st.kind === 'island') {
          for (const [side, name] of [
            ['north', 'North approach m'],
            ['south', 'South approach m'],
          ] as const) {
            choice(f, side === 'north' ? 'North end' : 'South end', st[side] ? 'rejoin' : 'apart', { 'Tracks rejoin': 'rejoin', 'Tracks stay apart': 'apart' }, (v) => setRejoin(model, side, v === 'rejoin'))
            if (st[side]) {
              slider(f, name, st[side]!.length, { ...APPROACH, step: 1 }, (length) => setApproach(model, side, { length }), frameApproaches)
              slider(f, `${side === 'north' ? 'North' : 'South'} tracks apart m`, st[side]!.apart, { ...APART, step: 1 }, (apart) => setApproach(model, side, { apart }), frameApproaches)
            }
          }
          approachRead = f.addBinding(info, 'approach', { label: 'Approaches', readonly: true, multiline: true, rows: 2 })
        }
        f.addButton({ title: 'Add entrance, left of travel' }).on('click', () => added(-1))
        f.addButton({ title: 'Add entrance, right of travel' }).on('click', () => added(1))
      } else if (s.type === 'track') trackProps(f, s.id)
      else if (s.type === 'link') linkProps(f, s.id)
      else {
        const e = model.station.entrances.find((q) => q.id === s.id)!
        const set = (patch: Partial<Entrance>) => moveEntrance(model, e.id, patch)
        choice(f, 'Type', e.type, { Stair: 'stair', 'Stair and lift': 'stair-lift', 'Double stair (stand-in)': 'double-stair', 'Escalator (stand-in)': 'escalator', 'Lift only (stand-in)': 'lift' }, (type) => set({ type }))
        choice(f, 'Side', e.side, { 'Left of travel': -1, 'Right of travel': 1 }, (side) => set({ side }))
        slider(f, 'Along m', e.along, { min: -model.station.length / 2, max: model.station.length / 2, step: 0.5 }, (along) => set({ along }))
        slider(f, 'Out from centre m', e.out, { min: OUT.min, max: OUT.max, step: 0.1 }, (out) => set({ out }))
        choice(f, 'Stair falls', e.dir, { 'Towards the middle': (e.along >= 0 ? 1 : -1) as 1 | -1, 'Towards the end': (e.along >= 0 ? -1 : 1) as 1 | -1 }, (dir) => set({ dir }))
        f.addButton({ title: 'Remove entrance (Del)' }).on('click', () => commit(removeEntrance(model, e.id), null))
      }
      fill()
      filling = false
    }
    const refName = (r: TrackRef) => (typeof r === 'number' ? `line${r}` : r)
    const nameOfRef = (r: TrackRef) => `Track ${labelOf(model, r)}`
    const refOf = (v: string): TrackRef => (v === 'line0' ? 0 : v === 'line1' ? 1 : v)
    const refs = (not?: string) => Object.fromEntries([0, 1, ...model.tracks.map((t) => t.id)].filter((r) => r !== not).map((r) => [nameOfRef(r as TrackRef), refName(r as TrackRef)]))
    const reach = () => {
      const d = derive(model)
      return { min: Math.floor(-d.centre), max: Math.ceil(d.curve.length - d.centre), step: 0.5 }
    }

    function trackProps(f: FolderApi, id: string) {
      const t = model.tracks.find((q) => q.id === id)!,
        d = derive(model)
      const dragged: Hit = { kind: 'track', id }
      for (const which of ['start', 'end'] as const) {
        const e = t[which],
          Which = which === 'start' ? 'Start' : 'End'
        const laid = d.layout.tracks.find((q) => q.id === id)
        const here = Math.round(((which === 'start' ? laid?.s0 : laid?.s1) ?? d.centre) - d.centre)
        const set = (end: TrackEnd) => frameApproaches(setTrackEnd(model, id, which, end))
        choice(f, `${Which}s at`, e.kind, { 'A track it joins': 'join', 'The station': 'station', 'A buffer stop': 'buffer', "The line's end": 'line' }, (kind) =>
          set(kind === 'join' ? { kind, to: t.points[which === 'start' ? 0 : t.points.length - 1].u < 0 ? 0 : 1, at: here } : kind === 'buffer' ? { kind, at: here } : { kind }),
        )
        if (e.kind === 'join') choice(f, `${Which} joins`, refName(e.to), refs(id), (v) => set({ ...e, to: refOf(v) }))
        if (e.kind === 'join' || e.kind === 'buffer') slider(f, `${Which}: m from station`, e.at, reach(), (v) => setTrackEnd(model, id, which, { ...e, at: v }), frameApproaches, dragged)
      }
      t.points.forEach((p, i) => {
        const g = f.addFolder({ title: `Point ${i + 1}: ${where(p.at)}`, expanded: t.points.length < 2 })
        const set = (patch: Partial<TrackPoint>) => setTrackPoint(model, id, i, patch)
        slider(g, 'Along (m)', p.at, reach(), (v) => set({ at: v }), frameApproaches, dragged)
        slider(g, 'Sideways (m)', p.u, { min: -30, max: 30, step: 0.1 }, (u) => set({ u }), frameApproaches, dragged)
        choice(g, 'Sits on', p.carry, { 'Its own girder': 'single', 'A shared deck': 'deck' }, (carry) => frameApproaches(set({ carry })))
        if (t.points.length > 1) g.addButton({ title: 'Remove point' }).on('click', () => commit(frameApproaches(removeTrackPoint(model, id, i))))
      })
      f.addButton({ title: 'Add point' }).on('click', () => {
        const last = t.points[t.points.length - 1]
        commit(frameApproaches(addTrackPoint(model, id, last.at + 30, last.u)))
      })
      counts = f.addBinding(info, 'track', { label: 'Built', readonly: true, multiline: true, rows: 4 })
    }

    function linkProps(f: FolderApi, id: string) {
      const l = model.links.find((q) => q.id === id)!
      choice(f, 'From', refName(l.from), refs(), (v) => frameApproaches(setLink(model, id, { from: refOf(v) })))
      choice(f, 'To', refName(l.to), refs(), (v) => frameApproaches(setLink(model, id, { to: refOf(v) })))
      slider(f, 'Starts: m from station', l.at, reach(), (v) => setLink(model, id, { at: v }), frameApproaches, { kind: 'link', id })
      const laid = derive(model).layout.tracks.find((q) => q.id === id)
      slider(f, 'Length m', l.length ?? Math.round(laid ? laid.s1 - laid.s0 : LINK_LENGTH.min), { ...LINK_LENGTH, step: 1 }, (v) => setLink(model, id, { length: v }), frameApproaches, { kind: 'link', id, far: true })
      if (l.length) f.addButton({ title: 'Standard length (1:9)' }).on('click', () => queueMicrotask(() => commit(frameApproaches(setLink(model, id, { length: undefined })))))
    }

    function added(side: -1 | 1) {
      const next = addEntrance(model, side)
      commit(next, { type: 'entrance', id: next.station.entrances[next.station.entrances.length - 1].id })
    }

    const layers = panel.addFolder({ title: 'Layers', expanded: false })
    for (const id of Object.keys(LAYERS) as LayerId[]) layers.addBinding(show, id, { label: LAYERS[id] }).on('change', () => view.redraw())
    layers.addBinding(imagery, 'on', { label: 'Satellite picture' }).on('change', () => view.redraw())
    layers.addBinding(view3d, 'road', { label: '3D road (stand-in)' }).on('change', () => scene.setRoadVisible(view3d.road))

    layers.addBinding(view3d, 'handles', { label: '3D handles' }).on('change', () => scene.setHandlesVisible(view3d.handles))

    const data = panel.addFolder({ title: 'Data', expanded: false })
    for (const name of ['metro-points', 'metro-spans', 'metro-stations'] as const)
      data.addButton({ title: `Copy ${name}.json` }).on('click', () => void navigator.clipboard.writeText(layerTexts(model)[name]))
    data.addButton({ title: 'Copy metro-pillars.json' }).on('click', () => void navigator.clipboard.writeText(pillarText(model)))
    data.addButton({ title: 'Reset the sample' }).on('click', () => commit(sample(model.degree, place), null))

    function refresh() {
      view.redraw()
      fill()
    }

    function aimSun() {
      const s = stage.getDayState()
      stage.scene.environmentIntensity = 0.1 + 0.2 * s.level
      stage.sun.target.position.copy(stage.controls.target)
      stage.sun.target.position.y = -6
      stage.sun.position.copy(stage.sun.target.position).addScaledVector(s.light, 320)
    }

    // ---- camera presets, from the model as it was at mount

    const preset = (label: string, eye: [number, number, number], target: [number, number, number], fov = 55): CameraPreset => ({ label, eye, target, fov })
    function presetList(m: DemoModel): CameraPreset[] {
      const d = derive(m)
      const p = (s: number, u: number, y: number): [number, number, number] => {
        const q = at(d.curve, s, u)
        return [q.x - origin.x, y, q.z - origin.z]
      }
      const c = d.centre,
        a = c - m.station.length / 2,
        y = DIM.ground
      return [
        preset('Overview', p(c - 150, -95, 55), p(c - 20, 0, -10)),
        preset('Street, along the road', p(a - 27, -6.5, y + 2.8), p(a + 20, -0.5, y + 9), 68),
        preset('Station side', p(c - 45, -48, y + 8), p(c, 0, -6)),
        preset('Deck join', p(a - 28, -22, 9), p(a + 4, 0, -2)),
        preset('Along the deck', p(a - 70, -9, 14), p(a + 60, 0, 0)),
        preset('Far', p(c - 380, -200, 90), p(c, 0, -8)),
        preset('Island: from above', p(a - 150, -70, 100), p(a - 30, 0, -5)),
        preset('Island: under the approach', p(a - 110, -20, y + 2), p(a - 30, 0, y + 9), 68),
        preset('Island: approach join', p(a - 26, -24, 13), p(a, -5, -1)),
      ]
    }
    const presets = presetList(model)

    showButtons()
    setMode(mode)
    fitView(view, model)
    await scene.rebuild(model)
    built()
    properties()
    // a layout chosen from another place loads here, so that undo takes it back
    const load = stored(LOAD)
    if (load && load === place && load in LAYOUTS) {
      localStorage.removeItem(LOAD)
      commit(setLayout(model, load as LayoutId), null)
    }
    aimSun()

    // For tools/studio/verify-metro-demo.mjs.
    ;(window as unknown as { __metroDemo?: unknown }).__metroDemo = {
      model: () => structuredClone(shown()),
      previewing: () => !!preview,
      selection: () => structuredClone(selection),
      idle: () => !building,
      select,
      setEdit,
      edit: () => editing,
      arm,
      tool: () => tool,
      placement: () => plan && { status: plan.status, text: plan.text },
      setSpan: (i: number, patch: Partial<Span>) => commit(setSpan(model, i, patch)),
      setLength: (v: number) => commit(setLength(model, v)),
      setEntrance: (id: string, patch: Partial<Entrance>) => commit(moveEntrance(model, id, patch), { type: 'entrance', id }),
      reset: () => commit(sample(3, place), null),
      placeId: () => place,
      open,
      loadLayout: (id: LayoutId) => commit(setLayout(model, id), null),
      addTrack: () => commit(addTrack(model), null),
      addScissors: () => {
        const next = addScissors(model)
        commit(frameApproaches(next), { type: 'link', id: next.links[next.links.length - 1].id })
      },
      edges: (s: number) => edgesAt(shown(), s),
      layout: () => {
        const d = derive(shown())
        return { centre: d.centre, warnings: d.layout.warnings, zones: d.layout.zones, switches: d.layout.switches, tracks: d.layout.tracks.map((t) => ({ id: t.id, s0: t.s0, s1: t.s1 })) }
      },
      trackU: (id: TrackRef, s: number) => derive(shown()).layout.tracks.find((t) => t.id === id)?.u(s),
      /** Puts the 3D camera at eye, looking at target (scene coordinates from map x, z). */
      look: (eye: [number, number, number], target: [number, number, number], fov = 55) => {
        stage.camera.position.set(eye[0] - origin.x, eye[1], eye[2] - origin.z)
        stage.controls.target.set(target[0] - origin.x, target[1], target[2] - origin.z)
        stage.camera.fov = fov
        stage.camera.updateProjectionMatrix()
        stage.controls.update()
        stage.camera.lookAt(stage.controls.target)
      },
      preset: (id: PresetId) => applyPreset(id),
      setApproach: (side: 'north' | 'south', patch: { length?: number; apart?: number }) => commit(frameApproaches(setApproach(model, side, patch))),
      approachEnd: (side: 'north' | 'south') => approachEnd(shown(), side),
      halfAt: (s: number) => trackAt(shown(), s),
      setTrain: (v: number) => {
        train.at = v
        position.refresh()
        setTrain(v)
      },
      run: (on: boolean) => {
        train.run = on
      },
      cars: () => scene.cars(),
      setMode,
      /** Shows these 2D layers over the imagery and no others. */
      showLayers: (ids: LayerId[]) => {
        for (const id of Object.keys(LAYERS) as LayerId[]) show[id] = ids.includes(id)
        view.redraw()
      },
      setHandles: (on: boolean) => scene.setHandlesVisible(on),
      addEntrance: (side: -1 | 1) => added(side),
      view,
      stats: () => scene.stats(),
      supports: () => scene.supports(),
      joins: () => scene.joins(),
      handles: () => handles(shown()),
      setPillar: (i: number, k: number, patch: PillarSet) => commit(setPillar(model, i, k, patch), { type: 'pillar', i, k }),
      pillars: () => derive(shown()).pillars.map((p) => ({ i: p.i, k: p.k, s: p.s, type: p.type, built: p.plan.type === 'pier' && p.plan.l ? 'L' : p.plan.type, warnings: p.plan.warnings, ...(p.plan.type === 'portal' && { legs: p.plan.legs }), ...(p.plan.type === 'pier' && p.plan.l && { x: p.plan.x }) })),
      girders: () => derive(shown()).pieces.flatMap((p) => p.girders.map((g) => ({ a: g.a, b: g.b, capA: g.capA, capB: g.capB, D0: g.params(g.a).D, D1: g.params(g.b).D }))),
      columns: () => scene.columns(),
      counts: (i: number) => spanCounts(derive(shown()), i),
      derived: () => {
        const d = derive(shown())
        return { centre: d.centre, length: d.curve.length, spans: d.spans.map((r) => ({ i: r.i, s0: r.s0, s1: r.s1, bays: r.bays })), off: offSurvey(d.curve, survey), masts: d.masts.map((q) => q.s) }
      },
      /** The map point at arc length s, u across. */
      place: (s: number, u = 0) => at(derive(shown()).curve, s, u),
      presets: () => presetList(model),
      /** Where a map point stands on the 2D canvas and, at height y, on the 3D one (page pixels). */
      on2d: (x: number, z: number) => {
        const box = view.canvas.getBoundingClientRect()
        return { x: box.left + (x - view.cam.x) * view.cam.scale + box.width / 2, y: box.top + (z - view.cam.z) * view.cam.scale + box.height / 2 }
      },
      on3d: (x: number, y: number, z: number) => scene.screenOf(x, y, z),
    }

    /** What a click or drag does right now, in plain words. */
    function hintFor() {
      if (editing === 'tracks') {
        if (hover?.kind === 'track-point') return 'Drag to move this point. Ctrl-click removes it.'
        if (hover?.kind === 'track-end') return 'Drag to move where the track joins or ends.'
        if (hover?.kind === 'link') return `Crossover ${labelOf(model, hover.id)}: ${hover.far ? 'drag this end to make it longer or shorter.' : isSelected(hover) ? 'drag to slide it along the line. Del removes it.' : 'click to select it, drag to slide it.'}`
        if (hover?.kind === 'track') return `Track ${labelOf(model, hover.id)}: ${isSelected(hover) ? 'drag to bend it. Del removes it.' : 'click to select it.'}`
        if (hoverLine !== null) return `Track ${labelOf(model, hoverLine)} is a main line. Change its shape in Line mode.`
        return 'Click a track or crossover to select it. To add one, use the + buttons at the top.'
      }
      if (editing === 'station') {
        if (hover?.kind === 'entrance') return `Entrance ${hover.id}: drag to move it, click to select it.`
        if (hover?.kind === 'move') return 'Drag to move the whole station.'
        if (hover?.kind === 'end') return 'Drag to make the station longer or shorter.'
        if (hover?.kind === 'approach') return 'Drag to change how far the tracks take to come together.'
        if (hover?.kind === 'station') return 'Click to select the station, drag to slide it along the line.'
        return 'Click the station or an entrance to select it. Drag its dots to change it.'
      }
      if (hover?.kind === 'point') return `Point ${hover.id}: drag to bend the line. Ctrl-click removes it.`
      if (hover?.kind === 'control') return 'Click to select this span, drag to add a point and bend the line.'
      if (hover?.kind === 'pillar') return 'Drag to slide this pillar along the line. Click to select it.'
      if (hover?.kind === 'leg' || hover?.kind === 'column') return 'Drag to move this pillar leg.'
      return 'Click the line or a pillar to select it. Drag a dot to move it. Drag elsewhere to move the view.'
    }

    return {
      presets,
      update(dt, elapsed) {
        aimSun()
        if (train.run) {
          front += 14 * dt
          if (front > scene.trackLength()) front = 120
          scene.placeTrain(front)
        }
        view.frame()
        scene.update(stage.getHour() * 3600 + elapsed)
        let text = preview ? 'Release to build' : tool ? (plan?.text ?? `Move over the tracks to see the ${tool === 'cross' ? 'crossover' : 'scissors'}, then click. Esc or right-click stops.`) : hintFor()
        if (preview && draggedTrack && draggedTrack.kind === 'link') text = `Crossover ${labelOf(preview, draggedTrack.id)}: ${draggedTrack.far ? `${preview.links.find((l) => l.id === (draggedTrack as { id: string }).id)!.length} m long` : `starts ${where(preview.links.find((l) => l.id === (draggedTrack as { id: string }).id)!.at)}`}. Let go to build`
        else if (preview && draggedTrack && draggedTrack.kind !== 'track') text = `${trackText(preview, draggedTrack)}. Release to build`
        const slid = preview && !draggedLeg && !draggedTrack && dragSelection?.type === 'pillar' ? pillarOf(derive(preview), dragSelection.i, dragSelection.k) : undefined
        if (slid) text = `ms${slid.i + 1}.${slid.k + 1} ${(slid.s - derive(preview!).spans[slid.i].s0).toFixed(1)} m along the span. Release to build`
        if (preview && draggedLeg) text = `ms${draggedLeg.i + 1}.${draggedLeg.k + 1} ${dragText(preview, draggedLeg)} from the line centre. Release to build`
        if (!preview && mode !== '2d') text = failed || (building ? `Updating 3D… ${text}` : text)
        if (hint.textContent !== text) hint.textContent = text
      },
      stats() {
        const s = scene.stats()
        return `${model.points.length} points · ${(s.triangles / 1000).toFixed(0)}k tris · ${s.drawCalls} draw calls · rebuild ${s.ms.toFixed(0)} ms`
      },
      dispose() {
        delete (window as unknown as { __metroDemo?: unknown }).__metroDemo
        window.removeEventListener('keydown', onKey)
        for (const off of uncancel) off()
        view.canvas.removeEventListener('pointerleave', onLeaveMap)
        scene.dispose()
        tiles.dispose()
        view.dispose()
        host.remove()
        bar.remove()
        editBar.remove()
        hint.remove()
        viewport.style.removeProperty('--map-share')
        stage.setViewLeft(0)
        stage.setRenderPaused(false)
        stage.setGroundY(prev.groundY)
        stage.controls.maxDistance = prev.maxDistance
        stage.setShadowRange(prev.shadow)
        stage.sun.target.position.copy(prev.sunTarget)
        night.uStationBox.value[0].copy(prev.box0)
        night.uStationBox.value[1].copy(prev.box1)
      },
    }
  },
}
