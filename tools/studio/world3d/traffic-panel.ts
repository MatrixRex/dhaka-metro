// The Traffic folder of World 3D: drives the game's own traffic (src/traffic/drive.ts) and shows
// what it is doing. The sim is the one scenery() built; nothing here simulates anything.
import type { FolderApi } from 'tweakpane'
import { buildConfigFolder } from '../../../src/editor/panel'
import { getConfig, subscribe } from '../../../src/editor/store'
import { POOL } from '../../../src/kits'
import { GROUND } from '../../../src/placement'
import { line6 } from '../../../src/route'
import { nearestChainage } from '../../../src/worldmap/goto.ts'
import type { TrafficDrive } from '../../../src/traffic/drive.ts'
import type { TrafficDebug } from '../../../src/traffic/index.ts'
import type { VehicleInspect } from '../../../src/traffic/types.ts'
import type { CameraPreset, StudioStage } from '../adapters/types'
import { createMapStore, placeOf } from '../traffic-model'
import { isLayerShown } from './layers'
import { createTrafficEditor } from './traffic-editor'
import { createTrafficOverlay, INSPECT_COLOURS } from './traffic-overlay'
import type { World3d } from './world'

declare global {
  interface Window {
    /** For Playwright checks, while World 3D is mounted. */
    __studioTraffic?: {
      debug: TrafficDebug
      drive: TrafficDrive
      stats(): { count: number; pool: number; stepMs: number; t: number; overseer: string }
      vehicles(): { id: number; x: number; z: number; speed: number; parked: boolean }[]
      /** Selects the vehicle nearest the view centre and returns its id, or -1. */
      selectNearest(): number
      select(id: number): void
      inspect(): VehicleInspect | null
    }
  }
}

/** Seconds between refreshes of the read-only lines and the camera presets. */
const REFRESH = 0.25
/** Frames between refreshes of the inspected vehicle. */
const INSPECT_EVERY = 6

const KIND_COLOURS: Record<string, string> = {
  replan: '#ff5ad6',
  route: INSPECT_COLOURS.path,
  mode: '#e5e7eb',
  clear: '#22e05a',
  entry: INSPECT_COLOURS.why,
  held: INSPECT_COLOURS.limit,
}
const KIND_LABELS: Record<string, string> = { replan: 'TURN', route: 'route', mode: 'mode', clear: 'clear', entry: 'entry', held: 'held' }

const swatch = (colour: string) => `<i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${colour};margin-right:4px"></i>`
const vlink = (id: number) => (id >= 0 ? ` <a href="#" data-v="${id}" style="color:#93c5fd">#${id}</a>` : '')
const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

function history(info: VehicleInspect) {
  if (!info.history.length) return '<p>–</p>'
  return info.history
    .slice()
    .reverse()
    .map((h) => {
      const ago = (info.now - h.t0).toFixed(1)
      const span = h.t1 - h.t0 > 0.15 ? ` · for ${(h.t1 - h.t0).toFixed(1)} s` : ''
      const rep = h.n > 1 ? ` · ×${h.n}` : ''
      const c = KIND_COLOURS[h.kind] ?? '#e5e7eb'
      const label = h.kind === 'replan' ? `<b style="color:${c}">${KIND_LABELS[h.kind]}</b>` : `<span style="color:${c}">${KIND_LABELS[h.kind] ?? h.kind}</span>`
      return `<div><span style="opacity:.6;display:inline-block;min-width:38px">-${ago}</span> ${label} ${esc(h.text)}${vlink(h.by)}<span style="opacity:.6">${span}${rep}</span></div>`
    })
    .join('')
}

function inspectHtml(info: VehicleInspect) {
  const sig = info.signal ? `<b style="color:${info.signal === 'go' ? '#22e05a' : info.signal === 'creep' ? '#ffb400' : '#ff2a1f'}">${info.signal}</b>` : '–'
  const turn = info.move ? `arm ${info.move.from} → ${info.move.to}, ${info.move.turn}` : 'no junction ahead'
  const prog = info.move && info.mode === 'crossing' ? ` · ${info.move.q.toFixed(1)} / ${info.move.length.toFixed(0)} m through the box` : info.move ? ` · ${(-info.move.q).toFixed(1)} m to the mouth` : ''
  return `
    <div class="traffic-row" style="justify-content:space-between"><b>#${info.id} ${info.type}</b><button class="traffic-btn" data-close>Close (Esc)</button></div>
    <p>${info.mode} · ${info.speed.toFixed(1)} / ${info.desired.toFixed(1)} m/s</p>
    <p>${info.junction >= 0 ? `J${info.junction}` : ''} ${turn}${prog}</p>
    <p>Signal: ${sig} · Cleared: <b>${info.committed ? `yes (order ${info.order})` : 'no'}</b></p>
    <p>Wait ${info.wait.toFixed(1)} s · stuck ${info.stuck.toFixed(1)} s · patience ${info.patience.toFixed(1)} s</p>
    <h3>${swatch(INSPECT_COLOURS.limit)}Held this step by</h3><p>${esc(info.limit || '–')}${vlink(info.limitBy)}</p>
    <h3>${swatch(INSPECT_COLOURS.why)}Junction entry</h3><p>${esc(info.why || '–')}${vlink(info.whyBy)}</p>
    <h3>${swatch(INSPECT_COLOURS.yieldTo)}Waiting on</h3><p>${info.yieldTo >= 0 ? vlink(info.yieldTo) : '–'}</p>
    <h3>History <span class="traffic-hint">(newest first, seconds ago)</span></h3>
    <div style="max-height:220px;overflow-y:auto;font-size:11px;line-height:1.45">${history(info)}</div>
    <p class="traffic-hint">${swatch(INSPECT_COLOURS.path)}chosen way ${swatch(INSPECT_COLOURS.box)}through the junction box ${swatch(INSPECT_COLOURS.me)}this vehicle. Click a #number to jump to it, or another vehicle in the view.</p>`
}

type OverseerStats = { activeJunctions: number[]; activations: number; cleared: number }

export async function createTrafficPanel(stage: StudioStage, panel: FolderApi, world: World3d) {
  const folder = panel.addFolder({ title: 'Traffic', expanded: true })
  const debug: TrafficDebug | undefined = world.traffic
  if (!debug) {
    folder.addBinding({ note: 'The old road modes have no traffic controls.' }, 'note', { label: 'Traffic', readonly: true, multiline: true })
    const lookAt = () => {
      const t = stage.controls.target
      return { x: world.origin.x + t.x, z: world.origin.z + t.z }
    }
    return { editing: false, update() {}, stats: () => '', save: async () => false, presets: [] as CameraPreset[], mapPoint: lookAt, dispose() {} }
  }

  let onStore = () => {}
  const store = await createMapStore(() => onStore())
  let disposed = false
  /** The marks revision the live sim was built from. */
  let builtRevision = store.revision
  /** What became of last time's draft, until it is saved or thrown away. */
  let restored = store.restored

  /** Where the camera looks, in surveyed metres. */
  const viewCentre = () => {
    const t = stage.controls.target
    const o = world.origin
    return { x: o.x + t.x, z: o.z + t.z }
  }

  const state = {
    paused: false,
    scale: 1,
    follow: 'view' as 'view' | 'train',
    sees: 'game' as TrafficDrive['sees'],
    history: true,
    overlay: true,
    names: true,
    editing: false,
    marks: '',
    overseer: 'Idle',
    stats: '',
  }
  const follow = () => (debug.drive.focusAt = state.follow === 'view' ? viewCentre : null)
  follow()
  debug.record(state.history)
  const overlay = createTrafficOverlay(stage, world)

  folder.addBinding(state, 'editing', { label: 'Marks editor (2D)' }).on('change', (ev: { value: boolean }) => void setEditing(ev.value))
  const marksLine = folder.addBinding(state, 'marks', { label: 'Marks', readonly: true, multiline: true, rows: 3 })
  const saveButton = folder.addButton({ title: 'Save marks (Ctrl+S)' })
  const discardButton = folder.addButton({ title: 'Discard unsaved marks' })
  folder.addBinding(state, 'paused', { label: 'Pause' }).on('change', (ev: { value: boolean }) => (debug.drive.paused = ev.value))
  folder
    .addBinding(state, 'scale', { label: 'Time scale', min: 0.25, max: 8, step: 0.25 })
    .on('change', (ev: { value: number }) => (debug.drive.scale = ev.value))
  folder.addButton({ title: 'Step 0.1 s' }).on('click', () => {
    state.paused = debug.drive.paused = true
    debug.drive.stepOnce = 0.1
    folder.refresh()
  })
  folder.addBinding(state, 'follow', { label: 'Traffic follows', options: { 'View centre': 'view', Train: 'train' } }).on('change', follow)
  folder
    .addBinding(state, 'sees', {
      label: 'Roads with traffic',
      options: { 'Seen by the train now': 'game', 'Ever seen from the line': 'ever', All: 'all' },
    })
    .on('change', (ev: { value: TrafficDrive['sees'] }) => (debug.drive.sees = ev.value))
  folder.addBinding(state, 'history', { label: 'Record history' }).on('change', (ev: { value: boolean }) => debug.record(ev.value))
  folder.addBinding(state, 'overlay', { label: 'Overlay & labels' }).on('change', (ev: { value: boolean }) => overlay.showLabels(ev.value))
  folder.addBinding(state, 'names', { label: 'Junction names' }).on('change', (ev: { value: boolean }) => overlay.showNames(ev.value))
  folder.addButton({ title: 'Restart traffic' }).on('click', () => {
    debug.reset()
    select(-1)
  })
  const overseerLine = folder.addBinding(state, 'overseer', { label: 'Overseer', readonly: true })
  const statsLine = folder.addBinding(state, 'stats', { label: 'Stats', readonly: true, multiline: true, rows: 3 })

  // --- Vehicle inspector: click a vehicle to see its chosen way and state ---

  const card = document.createElement('div')
  card.className = 'traffic-card traffic-inspect'
  card.hidden = true
  const canvas = stage.renderer.domElement
  canvas.parentElement!.appendChild(card)

  let inspectWait = 0,
    shownId = -1
  function renderInspect() {
    const info = overlay.inspect()
    card.hidden = !info || state.editing || !isLayerShown('traffic')
    if (!info) return
    // Held still under the mouse, so the links in it stay clickable.
    if (info.id === shownId && card.matches(':hover')) return
    shownId = info.id
    card.innerHTML = inspectHtml(info)
  }
  function select(id: number) {
    overlay.select(id)
    inspectWait = INSPECT_EVERY
    renderInspect()
  }
  let downAt: { x: number; y: number } | null = null
  const onDown = (e: PointerEvent) => {
    downAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
  }
  const onUp = (e: PointerEvent) => {
    if (!downAt || e.button !== 0) return
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y)
    downAt = null
    if (moved >= 5 || !isLayerShown('traffic')) return
    const r = canvas.getBoundingClientRect()
    select(overlay.pick(e.clientX - r.left, e.clientY - r.top, r.width, r.height))
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !state.editing && overlay.selected >= 0) select(-1)
  }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointerup', onUp)
  window.addEventListener('keydown', onKey)
  card.addEventListener('click', (e) => {
    const link = (e.target as HTMLElement).closest('[data-v]') as HTMLElement | null
    if (link) {
      e.preventDefault()
      select(+link.dataset.v!)
    } else if ((e.target as HTMLElement).closest('[data-close]')) select(-1)
  })

  // --- Marks and params: the live sim is rebuilt from the map being edited ---

  const config = buildConfigFolder(panel, 'traffic', { expanded: false })
  const rebuild = () =>
    stage.runBusy('Rebuilding traffic…', () => {
      if (disposed) return
      builtRevision = store.revision
      debug.rebuild(structuredClone(store.map), structuredClone(getConfig('traffic')))
    })
  let timer = 0
  const unsubscribe = subscribe('traffic', () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => void rebuild(), 500)
  })
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  if (!same(store.map, debug.map) || !same(getConfig('traffic'), debug.params)) await rebuild()

  function refreshMarks() {
    const dirty = store.dirty()
    if (!dirty) restored = ''
    const draft = !restored ? '' : restored.includes('changed on disk') ? 'map.json changed on disk!' : 'from last time'
    state.marks = dirty ? `● Unsaved marks\nlive here, not saved\n${draft}` : 'Saved'
    saveButton.disabled = discardButton.disabled = !dirty
    marksLine.refresh()
  }
  async function save() {
    if (!store.dirty()) return false
    const current = builtRevision === store.revision
    await store.save()
    // Saving changes no mark: nothing to rebuild for.
    if (current) builtRevision = store.revision
    return true
  }
  const saveMarks = () =>
    void save().catch((err) => {
      console.error(err)
      alert(err instanceof Error ? err.message : String(err))
    })
  saveButton.on('click', saveMarks)
  discardButton.on('click', () => {
    if (!store.dirty() || !confirm('Throw away all unsaved map changes?')) return
    store.revert()
    if (!state.editing) void rebuild()
  })

  // --- The 2D marks editor, over the 3D view ---

  const editor = createTrafficEditor(stage, canvas.parentElement!, debug, store, { viewCentre, save: saveMarks })
  async function setEditing(on: boolean) {
    state.editing = on
    if (on) {
      card.hidden = true
      await editor.show(true)
      // Switched back, or left the adapter, while the editor was being built.
      if (!disposed && state.editing) stage.setRenderPaused(true)
      else void editor.show(false)
    } else {
      void editor.show(false)
      stage.setRenderPaused(false)
      if (store.revision !== builtRevision) await rebuild()
    }
  }
  onStore = () => {
    refreshMarks()
    editor.changed()
  }
  refreshMarks()

  // --- Camera presets, in surveyed metres ---

  const mirpur10 = line6.frame((line6.stations.find((s) => s.en === 'Mirpur 10') ?? line6.stations[0]).at)
  // The main intersection there: the police junction nearest the station (J285 in today's bake).
  let home = { x: mirpur10.x, z: mirpur10.z },
    homeDistance = 200
  for (const j of debug.graph.junctions) {
    const d = Math.hypot(j.x - mirpur10.x, j.z - mirpur10.z)
    if (j.control === 'police' && d < homeDistance) {
      homeDistance = d
      home = { x: j.x, z: j.z }
    }
  }
  /**
   * A preset that looks at a street point from `along` metres down the line and `side` metres to one
   * side of it, `height` above the street: low and from the side, so that the viaduct and the station
   * roof do not hide the road.
   */
  function aim(preset: CameraPreset, at: { x: number; z: number }, along: number, side: number, height: number) {
    const f = line6.frame(nearestChainage(at.x, at.z))
    preset.eye = [at.x + f.dirX * along - f.dirZ * side, GROUND + height, at.z + f.dirZ * along + f.dirX * side]
    preset.target = [at.x, GROUND, at.z]
  }
  const preset = (label: string, fov: number): CameraPreset => ({ label, eye: [0, 0, 0], target: [0, 0, 0], fov })
  const presets = [preset('Mirpur 10', 50), preset('Train eye', 55), preset('Street', 55), preset('Above', 46)]
  aim(presets[0], home, -55, 30, 22)
  /** The presets other than Mirpur 10 look at the view centre. */
  function aimPresets() {
    const at = viewCentre()
    const [, train, street, above] = presets
    aim(train, at, -75, 30, 22)
    aim(street, at, -48, 9, 3.2)
    aim(above, at, -25, 45, 75)
  }
  aimPresets()

  // --- Read-only lines ---

  const overseerStats = () => (debug.sim as { overseerStats?: () => OverseerStats }).overseerStats?.()

  function overseerSummary() {
    const st = overseerStats()
    if (!st) return 'Idle'
    if (st.activeJunctions.length)
      return `ACTIVE: ${st.activeJunctions.map((id) => `J${id}`).join(', ')} · ALL RED (${st.cleared} cleared)`
    return st.cleared > 0 ? `Idle (${st.cleared} cleared)` : 'Idle'
  }

  /** The place and crossing in the middle of the view. */
  function lookingAt() {
    const { x, z } = viewCentre()
    const { km, station } = placeOf(x, z)
    let best = '',
      d = 120
    for (const j of debug!.graph.junctions) {
      const e = Math.hypot(j.x - x, j.z - z)
      if (j.arms.length >= 3 && e < d) {
        d = e
        best = `J${j.id} · `
      }
    }
    return `${best}near ${station}, ${km}`
  }

  function refresh() {
    aimPresets()
    const overseer = overseerSummary()
    if (overseer !== state.overseer) {
      state.overseer = overseer
      overseerLine.refresh()
    }
    const capped = debug!.params.pool > POOL && debug!.pool >= POOL ? ', capped by fleet' : ''
    state.stats = `${lookingAt()}\n${debug!.stepMs.toFixed(2)} ms/step\n${debug!.sim.count} vehicles (pool ${debug!.pool}${capped})`
    statsLine.refresh()
  }

  window.__studioTraffic = {
    debug,
    drive: debug.drive,
    stats: () => ({ count: debug.sim.count, pool: debug.pool, stepMs: debug.stepMs, t: debug.t, overseer: overseerSummary() }),
    vehicles() {
      const out: { id: number; x: number; z: number; speed: number; parked: boolean }[] = []
      debug.sim.forEach((v) => out.push({ id: v.id, x: v.x, z: v.z, speed: v.speed, parked: v.parked }))
      return out
    },
    selectNearest() {
      const { x, z } = viewCentre()
      const id = overlay.nearest(x, z, Infinity)
      select(id)
      return id
    },
    select,
    inspect: () => overlay.inspect(),
  }

  let wait = 0
  return {
    get editing() {
      return state.editing
    },
    update(dt: number) {
      if (state.editing) return editor.frame()
      overlay.update()
      if (--inspectWait <= 0) {
        inspectWait = INSPECT_EVERY
        renderInspect()
      }
      wait -= dt
      if (wait > 0) return
      wait = REFRESH
      refresh()
    },
    stats: () => (state.editing ? editor.stats() : `veh ${debug.sim.count} · ${debug.stepMs.toFixed(2)} ms/step`),
    save,
    presets,
    /** What "View on map" shows: the selected junction or vehicle, else where the view looks. */
    mapPoint() {
      if (state.editing) return editor.focus()
      const vehicle = overlay.inspect()
      return vehicle ? { x: vehicle.path[0], z: vehicle.path[1] } : viewCentre()
    },
    dispose() {
      disposed = true
      delete window.__studioTraffic
      clearTimeout(timer)
      unsubscribe()
      config.dispose()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey)
      card.remove()
      editor.dispose()
      stage.setRenderPaused(false)
      overlay.dispose()
    },
  }
}

export type TrafficPanel = Awaited<ReturnType<typeof createTrafficPanel>>
