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
import { leastRadius, nameOf, type TrackEnd, type TrackPoint, type TrackRef } from '../../../src/metro/tracks.ts'
import { areaHit, approachEnd, at, derive, edgesAt, handles, isTrackHit, legDistance, pillarOf, spanCounts, startDrag, trackAt, type Drag, type Hit, type Selection } from '../metro-demo/edit.ts'
import {
  addEntrance,
  addLink,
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

function readDraft(place: PlaceId): { model: DemoModel; mode: Mode } | null {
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
        localStorage.setItem(DRAFT + place, JSON.stringify({ model, mode }))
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
    view.layers.push(tiles.layer, ...planLayers({ model: shown, settled: () => (preview && draggedTrack ? model : shown()), track: () => (preview ? draggedTrack : null), before: () => (preview ? model : null), selection: () => (preview ? dragSelection : selection), leg: () => (preview ? draggedLeg : null), show, survey }))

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
    viewport.append(bar, hint)

    function setMode(next: Mode) {
      mode = next
      const share = mode === '2d' ? 1 : mode === '3d' ? 0 : 0.5
      host.style.width = `${share * 100}%`
      host.hidden = share === 0
      viewport.style.setProperty('--map-share', `${(mode === 'split' ? share : 1) * 100}%`)
      stage.setViewLeft(mode === 'split' ? share : 0)
      stage.setRenderPaused(mode === '2d')
      hint.style.left = mode === 'split' ? '50%' : '0'
      hint.hidden = mode === '2d'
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
    })

    // ---- editing

    let due = false
    let building: Promise<void> | null = null
    /** Builds the 3D view of the model behind the spinner; edits meanwhile are built after. */
    function rebuild() {
      due = true
      building ??= stage
        .runBusy('Rebuilding metro…', () => {
          while (due) {
            due = false
            scene.rebuild(model)
          }
          scene.setGhost(preview, !!draggedTrack)
        })
        .finally(() => {
          building = null
          setTrain(train.at)
          refresh()
        })
      return building
    }

    function commit(next: DemoModel, select?: Selection) {
      preview = null
      if (select !== undefined) selection = select
      if (next === model) return void (scene.setGhost(null), refresh())
      past.push(model)
      if (past.length > 100) past.shift()
      future.length = 0
      model = next
      tidy()
      persist()
      view.redraw()
      properties()
      void rebuild()
    }

    function step(from: DemoModel[], to: DemoModel[]) {
      const next = from.pop()
      if (!next || preview) return
      to.push(model)
      model = next
      tidy()
      persist()
      view.redraw()
      properties()
      void rebuild()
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
      view.redraw()
      properties()
    }

    // ---- the 2D tool

    let held: { hit: Hit; x: number; z: number; drag: Drag | null; ctrl: boolean } | null = null
    view.setTool({
      cursor: 'default',
      pointerDown(p, ev) {
        const tol = 9 / view.cam.scale
        const hit = handleAt(shown(), p, tol, show) ?? areaHit(shown(), p.x, p.z, show.control ? 6 / view.cam.scale : 0)
        if (hit?.kind === 'point' && ev.ctrlKey) return void commit(removePoint(model, hit.id))
        if (hit?.kind === 'track-point' && ev.ctrlKey) return void commit(frameApproaches(removeTrackPoint(model, hit.id, hit.i)), { type: 'track', id: hit.id })
        if (!hit) return void select(null)
        held = { hit, x: p.x, z: p.z, drag: null, ctrl: ev.ctrlKey }
      },
      pointerMove(p) {
        if (!held) {
          const hit = handleAt(shown(), p, 9 / view.cam.scale, show) ?? areaHit(shown(), p.x, p.z, show.control ? 6 / view.cam.scale : 0)
          view.canvas.style.cursor = hit ? (hit.kind === 'control' || hit.kind === 'track' ? 'copy' : 'grab') : 'default'
          return
        }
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

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      const key = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && key === 'z' && !e.shiftKey) step(past, future)
      else if ((e.ctrlKey || e.metaKey) && (key === 'y' || (key === 'z' && e.shiftKey))) step(future, past)
      else if (e.ctrlKey || e.metaKey || e.altKey) return
      else if (key === 'g') setMode(mode === '2d' ? 'split' : mode === 'split' ? '3d' : '2d')
      else if (key === 'escape') select(null)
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

    const tracks = panel.addFolder({ title: 'Extra tracks', expanded: true })
    const trackInfo = { warnings: '' }
    tracks.addButton({ title: 'Add track' }).on('click', () => {
      const next = addTrack(model)
      commit(frameApproaches(next), { type: 'track', id: next.tracks[next.tracks.length - 1].id })
    })
    tracks.addButton({ title: 'Add crossover' }).on('click', () => added2(addLink(model)))
    tracks.addButton({ title: 'Add scissors' }).on('click', () => added2(addScissors(model)))
    tracks.addBinding(trackInfo, 'warnings', { label: 'Warnings', readonly: true, multiline: true, rows: 4 })
    function added2(next: DemoModel) {
      commit(frameApproaches(next), { type: 'link', id: next.links[next.links.length - 1].id })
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
    general.addButton({ title: 'Undo (Ctrl+Z)' }).on('click', () => step(past, future))
    general.addButton({ title: 'Redo (Ctrl+Y)' }).on('click', () => step(future, past))

    general.addBinding({ v: '' }, 'v', { label: 'Station preset', options: { 'Choose…': '', 'Side platforms': 'side', 'Island, Agargaon style': 'agargaon', 'Island, Uttara North style': 'uttara' } }).on('change', ({ value }: { value: unknown }) => {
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
    /** A slider: shown in 2D and as a ghost while it moves, committed when let go. */
    function slider(folder: FolderApi, label: string, value: number, o: { min: number; max: number; step: number }, edit: (v: number) => DemoModel, done = (m: DemoModel) => m, track: Hit | null = null) {
      const box = { v: value }
      const binding = folder.addBinding(box, 'v', { label, ...o })
      binding.on('change', (ev: { value: number; last?: boolean }) => {
        if (filling) return
        const next = edit(ev.value)
        if (ev.last) commit(done(next))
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
      trackInfo.warnings = d.layout.warnings.length && (m.tracks.length || m.links.length) ? d.layout.warnings.map((w) => `! ${w}`).join('\n') : 'none'
      tracks.refresh()
      if (s?.type === 'track') {
        const t = m.tracks.find((q) => q.id === s.id),
          laid = d.layout.tracks.find((q) => q.id === s.id)
        if (t) {
          let least = Infinity
          for (let i = 1; i < t.points.length; i++) least = Math.min(least, leastRadius(t.points[i].u - t.points[i - 1].u, t.points[i].at - t.points[i - 1].at))
          const own = d.layout.warnings.filter((w) => w.includes(`track ${t.id}`))
          info.track = [laid ? `${(laid.s1 - laid.s0).toFixed(0)} m long` : 'not built', `least radius ${least > 20000 ? 'straight' : least.toFixed(0) + ' m'}`, ...own.map((w) => `! ${w}`)].join('\n')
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
      const title = !s ? 'Properties' : s.type === 'span' ? `Span ms${s.i + 1}` : s.type === 'pillar' ? `Pillar ms${s.i + 1}.${s.k + 1}` : s.type === 'point' ? `Point ${s.id}` : s.type === 'entrance' ? `Entrance ${s.id}` : s.type === 'track' ? `Track ${s.id}` : s.type === 'link' ? `Crossover ${s.id}` : `Station: ${namesOf(model).en}`
      const f = (props = panel.addFolder({ title, expanded: true, index: propsAt }))
      if (!s) f.addBlade({ view: 'text', label: 'Select', value: 'click a span, station or entrance', parse: (v: string) => v, format: (v: string) => v })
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
        const distance = (label: string, range: { min: number; max: number }, read: (q: typeof p) => number, patch: (v: number) => PillarSet) => {
          const l = slider(f, label, Math.round(read(p) * 10) / 10, { ...range, step: 0.1 }, (v) => set(patch(v)))
          distBoxes.push({ read, ...l })
        }
        const reset = (title: string, patch: PillarSet) => f.addButton({ title }).on('click', () => commit(set(patch)))
        distance('Along span m', { min: 0, max: Math.ceil(span.s1 - span.s0) }, (q) => q.s - span.s0, (at) => ({ at }))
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
    const refOf = (v: string): TrackRef => (v === 'line0' ? 0 : v === 'line1' ? 1 : v)
    const refs = (not?: string) => Object.fromEntries([0, 1, ...model.tracks.map((t) => t.id)].filter((r) => r !== not).map((r) => [nameOf(r as TrackRef), refName(r as TrackRef)]))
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
        choice(f, Which, e.kind, { 'Joins a track': 'join', 'Station face': 'station', 'Buffer stop': 'buffer', "Line's end": 'line' }, (kind) =>
          set(kind === 'join' ? { kind, to: t.points[which === 'start' ? 0 : t.points.length - 1].u < 0 ? 0 : 1, at: here } : kind === 'buffer' ? { kind, at: here } : { kind }),
        )
        if (e.kind === 'join') choice(f, `${Which} joins`, refName(e.to), refs(id), (v) => set({ ...e, to: refOf(v) }))
        if (e.kind === 'join' || e.kind === 'buffer') slider(f, `${Which} at m`, e.at, reach(), (v) => setTrackEnd(model, id, which, { ...e, at: v }), frameApproaches, dragged)
      }
      t.points.forEach((p, i) => {
        const g = f.addFolder({ title: `Point ${i + 1}`, expanded: t.points.length < 4 })
        const set = (patch: Partial<TrackPoint>) => setTrackPoint(model, id, i, patch)
        slider(g, 'Along m', p.at, reach(), (v) => set({ at: v }), frameApproaches, dragged)
        slider(g, 'Across m', p.u, { min: -30, max: 30, step: 0.1 }, (u) => set({ u }), frameApproaches, dragged)
        choice(g, 'Girder', p.carry, { 'Its own': 'single', 'Shared deck': 'deck' }, (carry) => frameApproaches(set({ carry })))
        if (t.points.length > 1) g.addButton({ title: 'Remove point' }).on('click', () => commit(frameApproaches(removeTrackPoint(model, id, i))))
      })
      f.addButton({ title: 'Add point' }).on('click', () => {
        const last = t.points[t.points.length - 1]
        commit(frameApproaches(addTrackPoint(model, id, last.at + 30, last.u)))
      })
      counts = f.addBinding(info, 'track', { label: 'Built', readonly: true, multiline: true, rows: 4 })
      f.addButton({ title: 'Remove track (Del)' }).on('click', () => commit(frameApproaches(removeTrack(model, id)), null))
    }

    function linkProps(f: FolderApi, id: string) {
      const l = model.links.find((q) => q.id === id)!
      choice(f, 'From', refName(l.from), refs(), (v) => frameApproaches(setLink(model, id, { from: refOf(v) })))
      choice(f, 'To', refName(l.to), refs(), (v) => frameApproaches(setLink(model, id, { to: refOf(v) })))
      slider(f, 'Toe at m', l.at, reach(), (v) => setLink(model, id, { at: v }), frameApproaches, { kind: 'link', id })
      f.addButton({ title: 'Remove crossover (Del)' }).on('click', () => commit(frameApproaches(removeLink(model, id)), null))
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

    setMode(mode)
    fitView(view, model)
    await rebuild()
    setTrain(train.at)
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
      setSpan: (i: number, patch: Partial<Span>) => commit(setSpan(model, i, patch)),
      setLength: (v: number) => commit(setLength(model, v)),
      setEntrance: (id: string, patch: Partial<Entrance>) => commit(moveEntrance(model, id, patch), { type: 'entrance', id }),
      reset: () => commit(sample(3, place), null),
      placeId: () => place,
      open,
      loadLayout: (id: LayoutId) => commit(setLayout(model, id), null),
      addTrack: () => commit(addTrack(model), null),
      addScissors: () => added2(addScissors(model)),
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
        const s = preview ? '' : mode === '2d' ? '' : 'Drag a dot to edit. Click the viaduct to select a span. Drag elsewhere to look around.'
        let text = preview ? 'Release to build' : s
        if (preview && draggedTrack && draggedTrack.kind !== 'track') text = `${trackText(preview, draggedTrack)}. Release to build`
        if (preview && draggedLeg) text = `ms${draggedLeg.i + 1}.${draggedLeg.k + 1} ${dragText(preview, draggedLeg)} from the line centre. Release to build`
        if (hint.textContent !== text) hint.textContent = text
      },
      stats() {
        const s = scene.stats()
        return `${model.points.length} points · ${(s.triangles / 1000).toFixed(0)}k tris · ${s.drawCalls} draw calls · rebuild ${s.ms.toFixed(0)} ms`
      },
      dispose() {
        delete (window as unknown as { __metroDemo?: unknown }).__metroDemo
        window.removeEventListener('keydown', onKey)
        scene.dispose()
        tiles.dispose()
        view.dispose()
        host.remove()
        bar.remove()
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
