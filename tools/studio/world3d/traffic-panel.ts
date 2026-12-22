// The Traffic folder of World 3D: drives the game's own traffic (src/traffic/drive.ts) and shows
// what it is doing. The sim is the one scenery() built; nothing here simulates anything.
import type { FolderApi } from 'tweakpane'
import { buildConfigFolder } from '../../../src/editor/panel'
import { getConfig, subscribe } from '../../../src/editor/store'
import { POOL } from '../../../src/kits'
import { line6 } from '../../../src/route'
import { nearestChainage } from '../../../src/worldmap/goto.ts'
import type { TrafficDrive } from '../../../src/traffic/drive.ts'
import type { TrafficDebug } from '../../../src/traffic/index.ts'
import type { CameraPreset, StudioStage } from '../adapters/types'
import { createMapStore, placeOf } from '../traffic-model'
import type { World3d } from './world'

declare global {
  interface Window {
    /** For Playwright checks, while World 3D is mounted. */
    __studioTraffic?: {
      debug: TrafficDebug
      drive: TrafficDrive
      stats(): { count: number; pool: number; stepMs: number; t: number; overseer: string }
      vehicles(): { id: number; x: number; z: number; speed: number; parked: boolean }[]
    }
  }
}

/** Seconds between refreshes of the read-only lines and the camera presets. */
const REFRESH = 0.25

type OverseerStats = { activeJunctions: number[]; activations: number; cleared: number }

export async function createTrafficPanel(stage: StudioStage, panel: FolderApi, world: World3d) {
  const folder = panel.addFolder({ title: 'Traffic', expanded: true })
  const debug: TrafficDebug | undefined = world.traffic
  if (!debug) {
    folder.addBinding({ note: 'The old road modes have no traffic controls.' }, 'note', { label: 'Traffic', readonly: true, multiline: true })
    return { update() {}, stats: () => '', save: async () => false, presets: [] as CameraPreset[], dispose() {} }
  }

  const store = await createMapStore(() => {})
  let disposed = false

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
    overseer: 'Idle',
    stats: '',
  }
  const follow = () => (debug.drive.focusAt = state.follow === 'view' ? viewCentre : null)
  follow()
  debug.record(state.history)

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
  folder.addButton({ title: 'Restart traffic' }).on('click', () => debug.reset())
  const overseerLine = folder.addBinding(state, 'overseer', { label: 'Overseer', readonly: true })
  const statsLine = folder.addBinding(state, 'stats', { label: 'Stats', readonly: true, multiline: true, rows: 3 })

  // --- Marks and params: the live sim is rebuilt from the map being edited ---

  const config = buildConfigFolder(panel, 'traffic', { expanded: false })
  const rebuild = () =>
    stage.runBusy('Rebuilding traffic…', () => {
      if (!disposed) debug.rebuild(structuredClone(store.map), structuredClone(getConfig('traffic')))
    })
  let timer = 0
  const unsubscribe = subscribe('traffic', () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => void rebuild(), 500)
  })
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  if (!same(store.map, debug.map) || !same(getConfig('traffic'), debug.params)) await rebuild()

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
  const presets: CameraPreset[] = [
    { label: 'Mirpur 10', eye: [home.x + 6, 102, home.z + 34], target: [home.x + 6, 0, home.z - 2], fov: 46 },
    { label: 'Train eye', eye: [0, 16, 60], target: [0, 0, 0], fov: 55 },
    { label: 'Street', eye: [18, 6, 28], target: [0, 1, 0], fov: 50 },
    { label: 'Above', eye: [0, 140, 60], target: [0, 0, 0], fov: 46 },
  ]
  /** The presets other than Mirpur 10 look at the view centre; the train one along the track. */
  function aimPresets() {
    const { x, z } = viewCentre()
    const s = nearestChainage(x, z)
    const here = line6.frame(s),
      from = line6.frame(s - 55),
      to = line6.frame(s + 15)
    const near = Math.hypot(here.x - x, here.z - z) < 200
    const [, train, street, above] = presets
    train.eye = near ? [from.x, 16, from.z] : [x, 16, z + 60]
    train.target = near ? [to.x, 0, to.z] : [x, 0, z]
    street.eye = [x + 18, 6, z + 28]
    street.target = [x, 1, z]
    above.eye = [x, 140, z + 60]
    above.target = [x, 0, z]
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
    state.stats = `${lookingAt()} · ${debug!.stepMs.toFixed(2)} ms/step · ${debug!.sim.count} vehicles (pool ${debug!.pool}${capped})`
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
  }

  let wait = 0
  return {
    update(dt: number) {
      wait -= dt
      if (wait > 0) return
      wait = REFRESH
      refresh()
    },
    stats: () => `veh ${debug.sim.count} · ${debug.stepMs.toFixed(2)} ms/step`,
    async save() {
      if (!store.dirty()) return false
      await store.save()
      return true
    },
    presets,
    dispose() {
      disposed = true
      delete window.__studioTraffic
      clearTimeout(timer)
      unsubscribe()
      config.dispose()
    },
  }
}

export type TrafficPanel = Awaited<ReturnType<typeof createTrafficPanel>>
