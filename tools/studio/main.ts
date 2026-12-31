import '@fontsource-variable/inter'
import { Pane, type FolderApi } from 'tweakpane'
import { registerLiveHandler } from '../../src/editor/live'
import { buildConfigFolder, buildEnvControls } from '../../src/editor/panel'
import { CONFIG_SCHEMAS } from '../../src/editor/schemas'
import { isDirty, saveConfig } from '../../src/editor/store'
import { getSyncStatus, startSync } from '../../src/editor/sync'
import type { ConfigName } from '../../src/editor/types'
import { DEFAULT_HOUR } from '../../src/daynight'
import type {
  AdapterGroup,
  CameraMode,
  CameraPose,
  CameraPreset,
  MountedAdapter,
  StudioAdapter,
} from './adapters/types'
import { createMeshInspector } from './inspect/inspector'
import { createStudioStage } from './stage'
import type { ViewMode } from './view-modes'
import { requestHomeView } from './world3d/home'

interface AdapterEntry {
  id: string
  group: AdapterGroup
  label: string
  summary: string
  cameraMode: CameraMode
  loader: () => Promise<{ adapter?: StudioAdapter; default?: StudioAdapter }>
}

const ADAPTER_GROUPS: AdapterGroup[] = ['Shaders', 'World & Infra', 'Assets', 'Shopfronts', 'Building kit', 'Nature']

const ADAPTERS: AdapterEntry[] = [
  {
    id: 'glass',
    group: 'Shaders',
    label: 'Glass',
    summary: 'Architectural glass shader & landmarks tint',
    cameraMode: 'orbit',
    loader: () => import('./adapters/glass.ts'),
  },
  {
    id: 'water',
    group: 'Shaders',
    label: 'Water',
    summary: 'Rivers, lakes, banks & sun glint shader',
    cameraMode: 'orbit',
    loader: () => import('./adapters/water.ts'),
  },
  {
    id: 'terrain',
    group: 'Shaders',
    label: 'Terrain',
    summary: 'Anti-tiling soil, grass & dusty earth ground shader',
    cameraMode: 'orbit',
    loader: () => import('./adapters/terrain.ts'),
  },
  {
    id: 'architecture',
    group: 'Shaders',
    label: 'Architecture',
    summary: 'Layered plaster, concrete, brick & painted metal master shader',
    cameraMode: 'orbit',
    loader: () => import('./adapters/architecture.ts'),
  },
  {
    id: 'bevel',
    group: 'Shaders',
    label: 'Bevel',
    summary: 'Fake bevel sub shader for hard edges, convex & concave',
    cameraMode: 'orbit',
    loader: () => import('./adapters/bevel.ts'),
  },
  {
    id: 'horizon',
    group: 'Shaders',
    label: 'Horizon Raycast',
    summary: 'Meshless ray-cast buildings & 3D tree canopy masked from World Map',
    cameraMode: 'fly',
    loader: () => import('./adapters/horizon.ts'),
  },
  {
    id: 'viaduct',
    group: 'World & Infra',
    label: 'Viaduct Kit',
    summary: 'Modular spans, crossover & LineLod debug',
    cameraMode: 'orbit',
    loader: () => import('./adapters/viaduct.ts'),
  },
  {
    id: 'station',
    group: 'World & Infra',
    label: 'Stations',
    summary: 'Agargaon/side layouts, roofs, clocks & train',
    cameraMode: 'orbit',
    loader: () => import('./adapters/station.ts'),
  },
  {
    id: 'road',
    group: 'World & Infra',
    label: 'Roads 3D',
    summary: 'Mirpur 10 & test road network, decals, props',
    cameraMode: 'fly',
    loader: () => import('./adapters/road.ts'),
  },
  {
    id: 'worldmap',
    group: 'World & Infra',
    label: 'World Map',
    summary: 'Satellite tracing backdrop; edit buildings, areas, trees and footbridges of the map data, save and bake',
    cameraMode: 'orbit',
    loader: () => import('./adapters/worldmap.ts'),
  },
  {
    id: 'world3d',
    group: 'World & Infra',
    label: 'World 3D',
    summary: 'The baked Line 6 world with the game\'s own scenery, its traffic and marks editor',
    cameraMode: 'fly',
    loader: () => import('./adapters/world3d.ts'),
  },
  {
    id: 'fob',
    group: 'World & Infra',
    label: 'Overbridge',
    summary: 'Pedestrian foot overbridges & stairs',
    cameraMode: 'orbit',
    loader: () => import('./adapters/fob.ts'),
  },
  {
    id: 'wall',
    group: 'World & Infra',
    label: 'Walls',
    summary: 'Boundary walls (plastered, brick with railing) and chain-link fences, with posts, posters and paint',
    cameraMode: 'orbit',
    loader: () => import('./adapters/wall.ts'),
  },
  {
    id: 'sound',
    group: 'World & Infra',
    label: 'Sound Mix',
    summary: 'Train, station, street and environment sounds, mixed by ear',
    cameraMode: 'orbit',
    loader: () => import('./adapters/sound.ts'),
  },
  {
    id: 'soundscape',
    group: 'World & Infra',
    label: 'Soundscape',
    summary: 'City sound placed in the world, along a test loop with a station, junctions and a lake',
    cameraMode: 'orbit',
    loader: () => import('./adapters/soundscape.ts'),
  },
  {
    id: 'building',
    group: 'Assets',
    label: 'Buildings',
    summary: 'Procedural Dhaka buildings & street block',
    cameraMode: 'orbit',
    loader: () => import('./adapters/building.ts'),
  },
  {
    id: 'shopfront',
    group: 'Shopfronts',
    label: 'Grocery generator',
    summary: 'Grocery shopfront: open, half-shut and closed, with signboard',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront.ts'),
  },
  {
    id: 'shopfront-target',
    group: 'Shopfronts',
    label: 'Grocery copy',
    summary: 'One hand-laid shop compared against the target picture',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-target.ts'),
  },
  {
    id: 'shopfront-kit',
    group: 'Shopfronts',
    label: 'Grocery kit row',
    summary: 'Seeded grocery shops assembled from the modular kit',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-kit.ts'),
  },
  {
    id: 'shopfront-food',
    group: 'Shopfronts',
    label: 'Snack shop copy',
    summary: 'One hand-laid snack shop compared against the target picture',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-food.ts'),
  },
  {
    id: 'shopfront-biryani',
    group: 'Shopfronts',
    label: 'Biryani house copy',
    summary: 'One hand-laid biryani house compared against the target picture',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-biryani.ts'),
  },
  {
    id: 'shopfront-rice',
    group: 'Shopfronts',
    label: 'Rice hotel copy',
    summary: 'One hand-laid rice hotel compared against the target picture',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-rice.ts'),
  },
  {
    id: 'shopfront-food-kit',
    group: 'Shopfronts',
    label: 'Food kit row',
    summary: 'Seeded snack, biryani and rice shops assembled from the food kit',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-food-kit.ts'),
  },
  {
    id: 'shopfront-pharmacy-kit',
    group: 'Shopfronts',
    label: 'Pharmacy kit row',
    summary: 'Seeded pharmacies with shelves, a solid counter and posters',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-pharmacy-kit.ts'),
  },
  {
    id: 'building-kit',
    group: 'Building kit',
    label: 'Buildings',
    summary: 'Whole buildings assembled from the kit',
    cameraMode: 'orbit',
    loader: () => import('./adapters/building-kit.ts'),
  },
  {
    id: 'building-floor-bays',
    group: 'Building kit',
    label: 'Upper floor bays',
    summary: 'Upper floor fronts, one by one',
    cameraMode: 'orbit',
    loader: () => import('./adapters/building-floor-bays.ts'),
  },
  {
    id: 'building-street-bays',
    group: 'Building kit',
    label: 'Ground floor bays',
    summary: 'Gates, passages, stairs and shutters',
    cameraMode: 'orbit',
    loader: () => import('./adapters/building-street-bays.ts'),
  },
  {
    id: 'shopfront-mobile-kit',
    group: 'Shopfronts',
    label: 'Mobile kit row',
    summary: 'Mobile kit row',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-mobile-kit.ts'),
  },
  {
    id: 'shopfront-hardware-kit',
    group: 'Shopfronts',
    label: 'Hardware kit row',
    summary: 'Hardware kit row',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-hardware-kit.ts'),
  },
  {
    id: 'shopfront-glassfront-kit',
    group: 'Shopfronts',
    label: 'Glass front kit row',
    summary: 'Glass front kit row',
    cameraMode: 'orbit',
    loader: () => import('./adapters/shopfront-glassfront-kit.ts'),
  },
  {
    id: 'train',
    group: 'Assets',
    label: 'Train',
    summary: 'MRT Line 6 exterior, doors and current collectors',
    cameraMode: 'orbit',
    loader: () => import('./adapters/train.ts'),
  },
  {
    id: 'vehicle',
    group: 'Assets',
    label: 'Vehicles',
    summary: 'Dhaka fleet studio & 300-vehicle traffic',
    cameraMode: 'orbit',
    loader: () => import('./adapters/vehicle.ts'),
  },
  {
    id: 'tree',
    group: 'Nature',
    label: 'Trees',
    summary: 'Species, forest LODs & texture drop',
    cameraMode: 'orbit',
    loader: () => import('./adapters/tree.ts'),
  },
  {
    id: 'treeline',
    group: 'Nature',
    label: 'Treeline',
    summary: 'Distant repeating corridor treeline cards',
    cameraMode: 'orbit',
    loader: () => import('./adapters/treeline.ts'),
  },
]

const ADAPTER_BY_ID = new Map(ADAPTERS.map((a) => [a.id, a]))
/** Old ids still in addresses and saved state: the Traffic adapter is now part of World 3D. */
const ALIASES: Record<string, string> = { traffic: 'world3d' }
const isAdapterId = (id: string) => ADAPTER_BY_ID.has(ALIASES[id] ?? id)

const STORAGE_KEY = 'dhaka-studio.state.v1'
const DEFAULT_EYE: [number, number, number] = [24, 14, 36]
const DEFAULT_TARGET: [number, number, number] = [0, 2, 0]
const DEFAULT_FOV = 45

interface PersistedState {
  adapterId: string
  hour: number
  cameras: Record<string, CameraPose>
}

function isFiniteTriple(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
}

function isValidPose(v: unknown): v is CameraPose {
  if (!v || typeof v !== 'object') return false
  const p = v as Record<string, unknown>
  return (
    isFiniteTriple(p.eye) &&
    isFiniteTriple(p.target) &&
    typeof p.fov === 'number' &&
    Number.isFinite(p.fov) &&
    (p.mode === 'orbit' || p.mode === 'fly')
  )
}

function loadPersistedState(): PersistedState {
  const fallback: PersistedState = {
    adapterId: ADAPTERS[0].id,
    hour: DEFAULT_HOUR,
    cameras: {},
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<PersistedState>
    const adapterId =
      typeof parsed.adapterId === 'string' && isAdapterId(parsed.adapterId)
        ? parsed.adapterId
        : fallback.adapterId
    const hour =
      typeof parsed.hour === 'number' && Number.isFinite(parsed.hour)
        ? ((parsed.hour % 24) + 24) % 24
        : fallback.hour
    const cameras: Record<string, CameraPose> = {}
    if (parsed.cameras && typeof parsed.cameras === 'object') {
      for (const [key, pose] of Object.entries(parsed.cameras)) {
        if (ADAPTER_BY_ID.has(key) && isValidPose(pose)) {
          cameras[key] = pose
        }
      }
    }
    return { adapterId, hour, cameras }
  } catch {
    return fallback
  }
}

function savePersistedState(state: PersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function clampHour(hour: number): number {
  return ((hour % 24) + 24) % 24
}

function formatHourParam(hour: number): string {
  const h = clampHour(hour)
  return Number(h.toFixed(2)).toString()
}

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing required element #${id}`)
  return el as T
}

const rootEl = requireEl<HTMLDivElement>('studio')
const navEl = requireEl<HTMLElement>('adapter-nav')
const openGameEl = requireEl<HTMLAnchorElement>('open-game')
const syncBcEl = requireEl<HTMLSpanElement>('sync-bc')
const syncWsEl = requireEl<HTMLSpanElement>('sync-ws')
const canvas = requireEl<HTMLCanvasElement>('studio-canvas')
const activeNameEl = requireEl<HTMLSpanElement>('active-adapter-name')
const activeSummaryEl = requireEl<HTMLSpanElement>('active-adapter-summary')
const presetCornerEl = requireEl<HTMLDivElement>('preset-corner')
const presetSelectEl = requireEl<HTMLSelectElement>('preset-select')
const drawModeEl = requireEl<HTMLSelectElement>('draw-mode')
const wireToggleEl = requireEl<HTMLButtonElement>('wire-toggle')
const hdriToggleEl = requireEl<HTMLButtonElement>('hdri-toggle')
const hdriMoreEl = requireEl<HTMLButtonElement>('hdri-more')
const hdriPanelEl = requireEl<HTMLDivElement>('hdri-panel')
const hdriIntensityEl = requireEl<HTMLInputElement>('hdri-intensity')
const hdriRotationEl = requireEl<HTMLInputElement>('hdri-rotation')
const hdriBackgroundEl = requireEl<HTMLInputElement>('hdri-background')
const pivotDotEl = requireEl<HTMLDivElement>('pivot-dot')
const busyPillEl = requireEl<HTMLDivElement>('busy-pill')
const busyLabelEl = requireEl<HTMLSpanElement>('busy-label')
const statsHudEl = requireEl<HTMLDivElement>('stats-hud')
const toastEl = requireEl<HTMLDivElement>('toast')
const reloadPillEl = requireEl<HTMLDivElement>('reload-pill')
const reloadLabelEl = requireEl<HTMLSpanElement>('reload-label')
const reloadApplyBtn = requireEl<HTMLButtonElement>('reload-apply')
const reloadDismissBtn = requireEl<HTMLButtonElement>('reload-dismiss')
const overlayEl = requireEl<HTMLDivElement>('viewport-overlay')
const overlayCardEl = requireEl<HTMLDivElement>('overlay-card')
const overlaySpinnerEl = requireEl<HTMLDivElement>('overlay-spinner')
const overlayTitleEl = requireEl<HTMLDivElement>('overlay-title')
const overlayDetailEl = requireEl<HTMLDivElement>('overlay-detail')
const overlayActionsEl = requireEl<HTMLDivElement>('overlay-actions')
const overlayRetryBtn = requireEl<HTMLButtonElement>('overlay-retry')
const paneHostEl = requireEl<HTMLDivElement>('pane-host')

// Read persisted state and URL overrides (?adapter=<id>&hour=<0..24>).
const persisted = loadPersistedState()
const params = new URLSearchParams(location.search)
const urlAdapter = params.get('adapter')
const urlHourRaw = params.get('hour')
const urlHour = urlHourRaw !== null ? Number(urlHourRaw) : NaN

const initialAdapterId =
  urlAdapter && isAdapterId(urlAdapter) ? urlAdapter : persisted.adapterId
const initialHour = Number.isFinite(urlHour) ? clampHour(urlHour) : persisted.hour

persisted.adapterId = initialAdapterId
persisted.hour = initialHour

// Start cross-tab / Vite HMR live sync.
startSync()

const stage = createStudioStage(canvas, {
  onStats(line) {
    statsHudEl.textContent = line
  },
  onBusy({ busy, label }) {
    busyLabelEl.textContent = label || 'Rebuilding…'
    busyPillEl.hidden = !busy
  },
  onPivot({ visible, x, y, mode }) {
    pivotDotEl.hidden = !visible
    if (visible) {
      pivotDotEl.dataset.mode = mode ?? 'orbit'
      pivotDotEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
    }
  },
})

function updateOpenGameLink(hour: number) {
  openGameEl.href = `/?hour=${formatHourParam(hour)}&timespeed=0`
}

function setHourAndPersist(hour: number) {
  const next = clampHour(hour)
  stage.setHour(next, 0)
  persisted.hour = next
  updateOpenGameLink(next)
  savePersistedState(persisted)
  syncUrlQuery()
}

function syncUrlQuery() {
  try {
    const nextUrl = new URL(location.href)
    nextUrl.searchParams.set('adapter', activeId)
    nextUrl.searchParams.set('hour', formatHourParam(persisted.hour))
    history.replaceState(null, '', nextUrl)
  } catch {
    // Ignore history restrictions.
  }
}

stage.setHour(initialHour, 0)
updateOpenGameLink(initialHour)

// Live environment config binding from editor store.
registerLiveHandler('env', (p) => stage.applyEnv(p))

// Build right-dock Tweakpane with global Stage folder.
// Typed as a folder: tweakpane's own types for the pane come from @tweakpane/core, which is not installed.
const pane = new Pane({ container: paneHostEl }) as unknown as FolderApi
const stageFolder = pane.addFolder({ title: 'Stage', expanded: true })
// A list, and a checkbox set with the mouse, gives the keyboard back: hotkeys would change the list, or do nothing until the next click elsewhere.
let byPointer = false
paneHostEl.addEventListener('pointerdown', () => (byPointer = true), true)
paneHostEl.addEventListener('keydown', () => (byPointer = false), true)
paneHostEl.addEventListener('change', (e) => {
  const el = e.target
  if (el instanceof HTMLSelectElement || (byPointer && el instanceof HTMLInputElement && el.type === 'checkbox')) el.blur()
})

buildEnvControls(stageFolder, {
  getHour: () => stage.getHour(),
  setHour: (h: number) => setHourAndPersist(h),
})

const stageControlsState = {
  ground: true,
  gamePost: true,
  quality: 'Balanced' as 'Low' | 'Balanced' | 'High',
}

const gamePostBinding = stageFolder.addBinding(stageControlsState, 'gamePost', {
  label: 'Game Post',
})
gamePostBinding.on('change', (ev: { value: boolean }) => {
  stage.setGamePost(ev.value)
})

const qualityBinding = stageFolder.addBinding(stageControlsState, 'quality', {
  label: 'Quality',
  options: { Low: 'Low', Balanced: 'Balanced', High: 'High' },
})
qualityBinding.on('change', (ev: { value: 'Low' | 'Balanced' | 'High' }) => {
  stage.setQuality(ev.value)
})

const groundBinding = stageFolder.addBinding(stageControlsState, 'ground', { label: 'Ground' })
groundBinding.on('change', (ev: { value: boolean }) => {
  stage.setGroundVisible(ev.value)
})

const inspector = createMeshInspector(stage, stageFolder)

stageFolder.addButton({ title: 'Reset View' }).on('click', () => {
  resetActiveView()
})

// Header toolbar: draw mode, wireframe and the test HDRI (tools/studio/hdri.ts). They apply to every adapter.
drawModeEl.value = stage.getViewMode()
drawModeEl.addEventListener('change', () => {
  stage.setViewMode(drawModeEl.value as ViewMode)
  // Gives the keyboard back to the viewport.
  drawModeEl.blur()
})

/** A button or slider used with the mouse must not keep the keys: Space and the digits belong to the viewport. */
const releaseFocus = (el: HTMLElement) => el.addEventListener('pointerup', () => el.blur())
for (const el of [wireToggleEl, hdriToggleEl, hdriIntensityEl, hdriRotationEl, hdriBackgroundEl]) releaseFocus(el)

wireToggleEl.addEventListener('click', () => {
  stage.setWireframe(!stage.getWireframe())
  wireToggleEl.setAttribute('aria-pressed', String(stage.getWireframe()))
})
hdriToggleEl.addEventListener('click', () => {
  stage.hdri.enabled = !stage.hdri.enabled
  hdriToggleEl.setAttribute('aria-pressed', String(stage.hdri.enabled))
})

function bindHdriSlider(el: HTMLInputElement, key: 'intensity' | 'rotation') {
  const out = el.parentElement!.querySelector('output')!
  el.value = out.value = String(stage.hdri[key])
  el.addEventListener('input', () => {
    stage.hdri[key] = Number(el.value)
    out.value = el.value
  })
}
bindHdriSlider(hdriIntensityEl, 'intensity')
bindHdriSlider(hdriRotationEl, 'rotation')
hdriBackgroundEl.checked = stage.hdri.background
hdriBackgroundEl.addEventListener('change', () => {
  stage.hdri.background = hdriBackgroundEl.checked
})

// The popover lives in the top layer, so it is placed under its button by hand.
hdriPanelEl.addEventListener('beforetoggle', () => {
  const at = hdriMoreEl.getBoundingClientRect()
  hdriPanelEl.style.left = `${Math.max(8, at.right - 236)}px`
  hdriPanelEl.style.top = `${at.bottom + 8}px`
})

buildConfigFolder(stageFolder, 'env', { expanded: false })

// Toast feedback helper.
let toastTimer: number | null = null
function showToast(message: string, kind: 'info' | 'success' | 'error' = 'info') {
  toastEl.textContent = message
  toastEl.dataset.kind = kind
  toastEl.hidden = false
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true
    toastTimer = null
  }, 2400)
}

// Overlay helpers.
function showLoading(label: string) {
  overlayCardEl.classList.remove('is-error')
  overlaySpinnerEl.hidden = false
  overlayTitleEl.textContent = `Loading ${label}…`
  overlayDetailEl.hidden = true
  overlayDetailEl.textContent = ''
  overlayActionsEl.hidden = true
  overlayEl.hidden = false
}

function showError(label: string, error: unknown) {
  const detail =
    error instanceof Error ? error.message : String(error || 'Unknown error while loading adapter.')
  overlayCardEl.classList.add('is-error')
  overlaySpinnerEl.hidden = true
  overlayTitleEl.textContent = `Failed to load ${label}`
  overlayDetailEl.textContent = detail
  overlayDetailEl.hidden = false
  overlayActionsEl.hidden = false
  overlayEl.hidden = false
}

function hideOverlay() {
  overlayEl.hidden = true
}

// Sync status indicator.
function updateSyncUI() {
  const status = getSyncStatus()
  syncBcEl.classList.toggle('is-online', status.channel)
  syncBcEl.title = status.channel
    ? 'BroadcastChannel live sync active'
    : 'BroadcastChannel live sync inactive'
  syncWsEl.classList.toggle('is-online', status.ws)
  syncWsEl.title = status.ws
    ? 'Vite WebSocket live sync active'
    : 'Vite WebSocket live sync inactive'
}
updateSyncUI()
const syncPollTimer = window.setInterval(updateSyncUI, 2000)

// Build grouped adapter navigation.
const navButtons = new Map<string, HTMLButtonElement>()
for (const group of ADAPTER_GROUPS) {
  const items = ADAPTERS.filter((a) => a.group === group)
  if (items.length === 0) continue

  const section = document.createElement('div')
  section.className = 'nav-group'

  const label = document.createElement('div')
  label.className = 'nav-group-label'
  label.textContent = group
  section.appendChild(label)

  for (const entry of items) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'nav-item'
    btn.dataset.adapterId = entry.id
    btn.title = entry.summary

    const nameSpan = document.createElement('span')
    nameSpan.className = 'nav-item-label'
    nameSpan.textContent = entry.label
    btn.appendChild(nameSpan)

    const staleDot = document.createElement('i')
    staleDot.className = 'nav-item-stale'
    staleDot.setAttribute('aria-hidden', 'true')
    btn.appendChild(staleDot)

    btn.addEventListener('click', () => {
      void switchAdapter(entry.id)
    })

    navButtons.set(entry.id, btn)
    section.appendChild(btn)
  }

  navEl.appendChild(section)
}

// Active adapter runtime state.
let activeId = initialAdapterId
let activeAdapter: MountedAdapter | null = null
let activeFolder: FolderApi | null = null
let activePresets: CameraPreset[] = []
let activePresetIndex = -1
let switchSeq = 0
let cameraSaveTimer: number | null = null

function updateNavActive(id: string) {
  for (const [key, btn] of navButtons) {
    btn.classList.toggle('is-active', key === id)
    if (key === id) {
      btn.setAttribute('aria-current', 'page')
    } else {
      btn.removeAttribute('aria-current')
    }
  }
}

function updateModeButtons(_mode: CameraMode) {
  // Unity-style camera keeps orbit and fly active simultaneously.
}

function renderPresets() {
  presetCornerEl.hidden = activePresets.length === 0
  const title = new Option('Camera presets', '-1')
  title.disabled = true
  presetSelectEl.replaceChildren(
    title,
    ...activePresets.map((preset, idx) => new Option(idx < 9 ? `${idx + 1}  ${preset.label}` : preset.label, String(idx))),
  )
  presetSelectEl.value = String(activePresetIndex)
}

presetSelectEl.addEventListener('change', () => {
  applyPresetIndex(Number(presetSelectEl.value))
  presetSelectEl.blur()
})

function applyPresetIndex(idx: number) {
  const preset = activePresets[idx]
  if (!preset) return
  stage.applyPreset(preset)
  activePresetIndex = idx
  renderPresets()
  persistCurrentCamera()
}

function resetActiveView() {
  const entry = ADAPTER_BY_ID.get(activeId)
  if (entry) {
    stage.setCameraMode(entry.cameraMode)
    updateModeButtons(entry.cameraMode)
  }
  if (activePresets.length > 0) {
    applyPresetIndex(0)
  } else {
    stage.setPose(DEFAULT_EYE, DEFAULT_TARGET, DEFAULT_FOV)
    activePresetIndex = -1
    renderPresets()
    persistCurrentCamera()
  }
}

function persistCurrentCamera() {
  if (!activeId || !activeAdapter) return
  persisted.cameras[activeId] = stage.getPose()
  savePersistedState(persisted)
}

function scheduleCameraSave() {
  if (cameraSaveTimer !== null) window.clearTimeout(cameraSaveTimer)
  cameraSaveTimer = window.setTimeout(() => {
    cameraSaveTimer = null
    persistCurrentCamera()
  }, 180)
}

overlayRetryBtn.addEventListener('click', () => {
  void switchAdapter(activeId)
})

// Save camera pose after user orbit/fly interaction.
canvas.addEventListener('pointerup', () => {
  if (activePresetIndex !== -1) {
    activePresetIndex = -1
    renderPresets()
  }
  scheduleCameraSave()
})
canvas.addEventListener(
  'wheel',
  () => {
    if (activePresetIndex !== -1) {
      activePresetIndex = -1
      renderPresets()
    }
    scheduleCameraSave()
  },
  { passive: true },
)

async function switchAdapter(id: string): Promise<void> {
  const entry = ADAPTER_BY_ID.get(ALIASES[id] ?? id)
  if (ALIASES[id]) requestHomeView()
  if (!entry) {
    showToast(`Unknown adapter "${id}"`, 'error')
    return
  }

  const seq = ++switchSeq

  // Persist outgoing adapter's camera before tearing it down.
  if (activeAdapter && activeId) {
    persisted.cameras[activeId] = stage.getPose()
  }

  // Dispose previous adapter & its inspector folder.
  if (activeAdapter) {
    try {
      activeAdapter.dispose()
    } catch (err) {
      console.error(`[studio] Error disposing adapter "${activeId}":`, err)
    }
    activeAdapter = null
  }
  inspector.clear()
  stage.clearAdapter()
  stage.setRenderPaused(false)

  if (activeFolder) {
    activeFolder.dispose()
    activeFolder = null
  }

  activeId = entry.id
  activePresets = []
  activePresetIndex = -1
  persisted.adapterId = entry.id
  savePersistedState(persisted)
  syncUrlQuery()

  updateNavActive(entry.id)
  activeNameEl.textContent = entry.label
  activeSummaryEl.textContent = entry.summary
  activeSummaryEl.title = entry.summary
  renderPresets()
  updateModeButtons(entry.cameraMode)
  showLoading(entry.label)

  const folder = pane.addFolder({ title: entry.label, expanded: true })
  activeFolder = folder

  try {
    const mod = pendingMod.get(entry.id) ?? (await entry.loader())
    pendingMod.delete(entry.id)
    clearAdapterStale(entry.id)
    if (seq !== switchSeq) return

    const adapter = mod.adapter ?? mod.default
    if (!adapter || typeof adapter.mount !== 'function') {
      throw new Error(`Module "./adapters/${entry.id}.ts" did not export a valid StudioAdapter.`)
    }

    const wantGround = !adapter.hideGround
    stageControlsState.ground = wantGround
    groundBinding.refresh()
    stage.setGroundVisible(wantGround)

    const defaultMode: CameraMode = adapter.cameraMode ?? entry.cameraMode
    const savedPose = persisted.cameras[entry.id]
    const nextMode: CameraMode = savedPose?.mode ?? defaultMode
    stage.setCameraMode(nextMode)
    updateModeButtons(nextMode)

    const mounted = await adapter.mount(stage, folder, pane, savedPose)
    if (seq !== switchSeq) {
      try {
        mounted?.dispose?.()
      } catch (disposeErr) {
        console.error(`[studio] Error disposing cancelled adapter "${entry.id}":`, disposeErr)
      }
      return
    }

    activeAdapter = mounted
    activePresets = mounted.presets ?? []

    const startPose = mounted.pose ?? savedPose
    if (startPose) {
      stage.setPose(startPose.eye, startPose.target, startPose.fov)
      activePresetIndex = -1
    } else if (activePresets.length > 0) {
      stage.applyPreset(activePresets[0])
      activePresetIndex = 0
    } else {
      stage.setPose(DEFAULT_EYE, DEFAULT_TARGET, DEFAULT_FOV)
      activePresetIndex = -1
    }

    if (stage.getWireframe() || stage.getSolid()) {
      stage.refreshViewModes()
    }

    renderPresets()
    hideOverlay()
  } catch (err) {
    if (seq !== switchSeq) return
    console.error(`[studio] Failed to load adapter "${entry.id}":`, err)
    stage.clearAdapter()
    showError(entry.label, err)
  }
}

async function saveAllDirtyConfigs(): Promise<void> {
  const names = Object.keys(CONFIG_SCHEMAS) as ConfigName[]
  const dirty = names.filter((name) => isDirty(name))
  try {
    await Promise.all(dirty.map((name) => saveConfig(name)))
    // An adapter may keep its own file (the traffic map).
    const own = (await activeAdapter?.save?.()) ? 1 : 0
    const saved = dirty.length + own
    if (saved === 0) showToast('No unsaved changes', 'info')
    else showToast(`Saved ${saved} ${saved === 1 ? 'file' : 'files'}`, 'success')
  } catch (err) {
    console.error('[studio] Failed to save configs:', err)
    const msg = err instanceof Error ? err.message : String(err)
    showToast(`Save failed: ${msg}`, 'error')
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

window.addEventListener('keydown', (ev) => {
  // Ctrl+S / Cmd+S always saves dirty configs and suppresses browser Save dialog.
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
    ev.preventDefault()
    void saveAllDirtyConfigs()
    return
  }

  if (isEditableTarget(ev.target)) return
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return

  const key = ev.key.toLowerCase()
  if (key === 'h') {
    rootEl.classList.toggle('is-chrome-hidden')
    hdriPanelEl.hidePopover()
    requestAnimationFrame(() => stage.resize())
    return
  }

  if (key >= '1' && key <= '9') {
    const idx = Number(key) - 1
    if (idx < activePresets.length) {
      applyPresetIndex(idx)
    }
  }
})

function flushPersistence() {
  persistCurrentCamera()
}

window.addEventListener('beforeunload', flushPersistence)
window.addEventListener('pagehide', () => {
  flushPersistence()
  window.clearInterval(syncPollTimer)
})

// Isolated adapter & public-asset reload handling: changing one generator never reloads Studio.
const pendingMod = new Map<string, { adapter?: StudioAdapter; default?: StudioAdapter }>()
const staleAdapters = new Set<string>()
let dismissedActiveStale = false

function syncReloadPill() {
  if (staleAdapters.has(activeId) && !dismissedActiveStale) {
    const entry = ADAPTER_BY_ID.get(activeId)
    reloadLabelEl.textContent = `${entry?.label ?? activeId} updated on disk`
    reloadPillEl.hidden = false
  } else {
    reloadPillEl.hidden = true
  }
}

function markAdapterStale(id: string, mod?: { adapter?: StudioAdapter; default?: StudioAdapter }) {
  if (!ADAPTER_BY_ID.has(id)) return
  if (mod) pendingMod.set(id, mod)
  staleAdapters.add(id)
  const btn = navButtons.get(id)
  if (btn) {
    btn.classList.add('is-stale')
    const entry = ADAPTER_BY_ID.get(id)
    btn.title = `${entry?.summary ?? id} (updated on disk — click to load latest)`
  }
  if (id === activeId) {
    dismissedActiveStale = false
    syncReloadPill()
  }
}

function clearAdapterStale(id: string) {
  staleAdapters.delete(id)
  const btn = navButtons.get(id)
  if (btn) {
    btn.classList.remove('is-stale')
    const entry = ADAPTER_BY_ID.get(id)
    if (entry) btn.title = entry.summary
  }
  if (id === activeId) {
    dismissedActiveStale = false
    syncReloadPill()
  }
}

const PUBLIC_ASSET_ADAPTERS: [string, string[]][] = [
  ['public/train/', ['train', 'station', 'viaduct']],
  ['public/materials/architecture/', ['architecture', 'wall']],
  ['public/materials/viaduct/', ['viaduct']],
  ['public/materials/road/', ['road']],
  ['public/vehicles/', ['vehicle']],
  ['public/buildings/', ['building', 'fob']],
  ['public/shops/target/', ['shopfront-target', 'shopfront-kit', 'shopfront-food-kit']],
  ['public/shops/pharmacy/', ['shopfront-pharmacy-kit']],
  ['public/shops/food/', ['shopfront-food', 'shopfront-biryani', 'shopfront-rice', 'shopfront-food-kit']],
  ['public/shops/shared/', ['shopfront-target', 'shopfront-kit', 'shopfront-food', 'shopfront-biryani', 'shopfront-rice', 'shopfront-food-kit', 'shopfront-pharmacy-kit']],
  ['public/shops/', ['shopfront']],
  ['public/shops/', ['building-kit', 'building-floor-bays', 'building-street-bays']],
  ['public/route/roads.bin.gz', ['road', 'world3d']],
  ['public/route/corridor.bin.gz', ['road', 'world3d']],
  ['src/landmarks.data.ts', ['world3d']],
  ['src/route/line6.data.ts', ['world3d']],
  ['src/footbridges.data.ts', ['world3d']],
  ['src/metro/pillars.data.ts', ['world3d']],
]

window.addEventListener('studio:adapter-updated', (ev) => {
  const detail = (ev as CustomEvent<{ id?: string; mod?: { adapter?: StudioAdapter; default?: StudioAdapter } }>).detail
  if (detail?.id) markAdapterStale(detail.id, detail.mod)
})

if (import.meta.hot) {
  // Log what triggered a full page reload (Vite sends this just before it reloads).
  import.meta.hot.on('vite:beforeFullReload', (payload: { path?: string }) => {
    console.warn('[studio] full reload caused by:', payload?.path ?? '(unknown)')
    try {
      sessionStorage.setItem('studio:lastReload', JSON.stringify({ path: payload?.path ?? null, at: new Date().toISOString() }))
    } catch {}
  })
  try {
    const last = sessionStorage.getItem('studio:lastReload')
    if (last) {
      console.warn('[studio] this page was reloaded because of:', JSON.parse(last))
      sessionStorage.removeItem('studio:lastReload')
    }
  } catch {}
  import.meta.hot.on('editor:asset-changed', (payload: { rel?: string }) => {
    const rel = payload?.rel ?? ''
    // Tree adapter handles live texture drops itself via editor:tree-textures-updated.
    if (rel.startsWith('public/trees/')) return
    for (const [prefix, ids] of PUBLIC_ASSET_ADAPTERS) {
      if (rel.startsWith(prefix)) {
        for (const id of ids) markAdapterStale(id)
      }
    }
  })
}

reloadApplyBtn.addEventListener('click', () => {
  void switchAdapter(activeId)
})
reloadDismissBtn.addEventListener('click', () => {
  dismissedActiveStale = true
  syncReloadPill()
})

window.addEventListener('studio:presets-changed', () => renderPresets())

// Start stage loop and mount initial adapter.
stage.start(() => activeAdapter)
const ready = switchAdapter(initialAdapterId)

declare global {
  interface Window {
    __studio?: {
      stage: typeof stage
      switchAdapter: typeof switchAdapter
      getActive: () => string
      getSyncStatus: typeof getSyncStatus
      ready: Promise<void>
    }
  }
}

window.__studio = {
  stage,
  switchAdapter,
  getActive: () => activeId,
  getSyncStatus,
  ready,
}
