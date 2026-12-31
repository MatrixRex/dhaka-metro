import type { FolderApi, Pane } from 'tweakpane'
import {
  BOOKMARKS,
  teleport,
  teleportChainage,
  type DevWorld,
} from './nav.ts'
import { CONFIG_SCHEMAS, getAt, isEqual } from './schemas.ts'
import {
  getConfig,
  isDirty,
  resetConfig,
  saveConfig,
  subscribe,
  updateConfig,
} from './store.ts'
import type { ConfigName, NavBookmark, ParamSpec } from './types.ts'

export interface ConfigFolderOptions {
  expanded?: boolean
  title?: string
  onStatus?: (msg: string) => void
}

export interface ConfigFolderHandle {
  folder: FolderApi
  refresh: () => void
  dispose: () => void
}

export interface NavFolderOptions {
  world: DevWorld
  sim: any
  onStatus?: (msg: string) => void
  expanded?: boolean
}

export interface NavFolderHandle {
  folder: FolderApi
  dispose: () => void
}

export interface EnvControlsOptions {
  getHour: () => number
  setHour: (h: number, speed?: number) => void
  getSpeed?: () => number
  isFlying?: () => boolean
  toggleFly?: () => void
}

export interface EnvControlsHandle {
  folder: FolderApi
  refresh: () => void
  dispose: () => void
}

const PANEL_STYLE_ID = 'data-dhaka-dev-panel'
const SPEED_OPTIONS = [
  { text: '0× (Paused)', value: 0 },
  { text: '1×', value: 1 },
  { text: '4×', value: 4 },
  { text: '15×', value: 15 },
]

function ensurePanelStyles(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[${PANEL_STYLE_ID}]`)) return
  const style = document.createElement('style')
  style.setAttribute(PANEL_STYLE_ID, '')
  style.textContent = `
.dm-dev-note {
  margin: 4px 4px 6px;
  padding: 5px 7px;
  border-left: 2px solid #28b88a;
  background: rgba(40, 184, 138, 0.08);
  color: rgba(220, 232, 238, 0.72);
  font-size: 10.5px;
  line-height: 1.35;
  border-radius: 0 3px 3px 0;
}
.dm-dev-actions {
  display: grid;
  grid-template-columns: 1fr 1fr 1.2fr;
  gap: 4px;
  padding: 6px 4px 4px;
}
.dm-dev-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: var(--btn-bg, #3a3d42);
  color: var(--btn-fg, #e6ebf0);
  font: 600 10.5px/1 var(--tp-base-font-family, 'Inter Variable', 'Inter', system-ui, sans-serif);
  height: 22px;
  border-radius: 3px;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
  padding: 0 6px;
  white-space: nowrap;
}
.dm-dev-btn:hover:not(:disabled) {
  background: var(--btn-bg-h, #484c52);
  border-color: rgba(255, 255, 255, 0.22);
}
.dm-dev-btn:active:not(:disabled) {
  background: var(--btn-bg-a, #545961);
}
.dm-dev-btn:disabled {
  opacity: 0.42;
  cursor: default;
}
.dm-dev-btn[data-variant="primary"][data-dirty="1"] {
  background: rgba(0, 170, 117, 0.28);
  border-color: rgba(66, 224, 168, 0.55);
  color: #9ff5d5;
}
.dm-dev-btn[data-variant="primary"][data-dirty="1"]:hover:not(:disabled) {
  background: rgba(0, 170, 117, 0.42);
}
.dm-dev-row {
  display: grid;
  grid-template-columns: 38% 1fr;
  align-items: center;
  gap: 4px;
  padding: 3px 4px;
}
.dm-dev-label {
  color: var(--lbl-fg, rgba(220, 232, 238, 0.72));
  font: 500 11px/1.2 var(--tp-base-font-family, 'Inter Variable', 'Inter', system-ui, sans-serif);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-left: 2px;
}
.dm-dev-select {
  width: 100%;
  height: 20px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 3px;
  background: var(--in-bg, #222529);
  color: var(--in-fg, #e6ebf0);
  font: 500 11px/1 var(--tp-base-font-family, 'Inter Variable', 'Inter', system-ui, sans-serif);
  padding: 0 4px;
  outline: none;
  cursor: pointer;
}
.dm-dev-select:focus {
  border-color: rgba(66, 224, 168, 0.55);
}
.dm-dev-select optgroup {
  background: #1a1d21;
  color: #8fa6b2;
  font-weight: 700;
}
.dm-dev-select option {
  background: #222529;
  color: #e6ebf0;
  font-weight: 500;
}
`
  document.head.appendChild(style)
}

function getFolderBody(folder: FolderApi): HTMLElement {
  const el = folder.element as HTMLElement
  return (el.querySelector('.tp-fldv_c') as HTMLElement | null) ?? el
}

function formatLabel(param: ParamSpec): string {
  return param.unit ? `${param.label} (${param.unit})` : param.label
}

function round(n: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round(n * f) / f
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

function buildBindingOptions(param: ParamSpec): Record<string, any> {
  const label = formatLabel(param)
  switch (param.type) {
    case 'number':
      return { label, min: param.min, max: param.max, step: param.step }
    case 'color':
      return { label, view: 'color' }
    case 'boolean':
      return { label }
    case 'select':
      return {
        label,
        options: param.options.map((o) => ({ text: o.label, value: o.value })),
      }
  }
}

export function buildConfigFolder(
  parent: Pane | FolderApi,
  configName: ConfigName,
  opts?: ConfigFolderOptions,
): ConfigFolderHandle {
  ensurePanelStyles()
  const schema = CONFIG_SCHEMAS[configName]
  const baseTitle = opts?.title ?? schema.label
  const formatTitle = () => (isDirty(configName) ? `● ${baseTitle}` : baseTitle)

  const folder = parent.addFolder({
    title: formatTitle(),
    expanded: opts?.expanded ?? true,
  }) as FolderApi

  const body = getFolderBody(folder)

  if (schema.note) {
    const noteEl = document.createElement('div')
    noteEl.className = 'dm-dev-note'
    noteEl.textContent = schema.note
    body.appendChild(noteEl)
  }

  // Group parameters by sub-folder while preserving declaration order.
  const folderOrder: string[] = []
  const folderMap = new Map<string, FolderApi>()
  const shown = schema.params.filter((param) => !param.hidden)
  for (const param of shown) {
    if (param.folder && !folderOrder.includes(param.folder)) {
      folderOrder.push(param.folder)
    }
  }
  const expandSubFolders = folderOrder.length <= 3
  for (const name of folderOrder) {
    const sub = folder.addFolder({ title: name, expanded: expandSubFolders }) as FolderApi
    folderMap.set(name, sub)
  }

  const proxy: Record<string, any> = {}
  const initialData = getConfig(configName)
  for (const param of shown) {
    proxy[param.path] = getAt(initialData, param.path)
  }

  let syncing = false
  let applyingLocal = false
  let disposed = false
  let saving = false

  const syncButtons = () => {
    const dirty = isDirty(configName)
    saveBtn.dataset.dirty = dirty ? '1' : '0'
    resetBtn.disabled = !dirty || saving
    folder.title = formatTitle()
  }

  const syncFromData = (data: Record<string, any>) => {
    if (disposed) return
    syncing = true
    try {
      for (const param of shown) {
        proxy[param.path] = getAt(data, param.path)
      }
      folder.refresh()
    } finally {
      syncing = false
    }
    syncButtons()
  }

  const refresh = () => {
    syncFromData(getConfig(configName) as Record<string, any>)
  }

  for (const param of shown) {
    const target = param.folder ? folderMap.get(param.folder)! : folder
    const binding = target.addBinding(proxy, param.path, buildBindingOptions(param))
    if (param.description && binding?.element) {
      binding.element.title = param.description
    }
    binding.on('change', (ev: { value: unknown; last?: boolean }) => {
      if (syncing || disposed) return
      applyingLocal = true
      try {
        updateConfig(configName, { [param.path]: ev.value }, { broadcast: true })
      } finally {
        applyingLocal = false
      }
      syncButtons()
      if (ev.last) {
        const canonical = getAt(getConfig(configName), param.path)
        if (!isEqual(canonical, proxy[param.path])) {
          refresh()
        }
      }
    })
  }

  const actions = document.createElement('div')
  actions.className = 'dm-dev-actions'

  const saveBtn = document.createElement('button')
  saveBtn.type = 'button'
  saveBtn.className = 'dm-dev-btn'
  saveBtn.dataset.variant = 'primary'
  saveBtn.textContent = 'Save'
  saveBtn.title = `Save ${schema.label} to ${schema.file}`

  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.className = 'dm-dev-btn'
  resetBtn.textContent = 'Reset'
  resetBtn.title = `Revert unsaved changes for ${schema.label}`

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'dm-dev-btn'
  copyBtn.textContent = 'Copy JSON'
  copyBtn.title = `Copy current ${schema.label} JSON to clipboard`

  let saveFeedbackTimer: ReturnType<typeof setTimeout> | null = null
  let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null

  saveBtn.addEventListener('click', async () => {
    if (saving || disposed) return
    saving = true
    saveBtn.disabled = true
    resetBtn.disabled = true
    saveBtn.textContent = 'Saving…'
    try {
      await saveConfig(configName)
      if (!disposed) {
        saveBtn.textContent = 'Saved'
        opts?.onStatus?.(`Saved ${schema.label} → ${schema.file}`)
        if (saveFeedbackTimer) clearTimeout(saveFeedbackTimer)
        saveFeedbackTimer = setTimeout(() => {
          if (!disposed) saveBtn.textContent = 'Save'
        }, 1200)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!disposed) {
        saveBtn.textContent = 'Save'
        opts?.onStatus?.(`Save failed: ${msg}`)
      }
    } finally {
      saving = false
      if (!disposed) {
        saveBtn.disabled = false
        syncButtons()
      }
    }
  })

  resetBtn.addEventListener('click', () => {
    if (disposed) return
    resetConfig(configName, { broadcast: true })
    refresh()
    opts?.onStatus?.(`Reset ${schema.label}`)
  })

  copyBtn.addEventListener('click', async () => {
    if (disposed) return
    const json = JSON.stringify(getConfig(configName), null, 2)
    const ok = await copyText(json)
    copyBtn.textContent = ok ? 'Copied' : 'Failed'
    opts?.onStatus?.(ok ? `Copied ${schema.label} JSON` : 'Clipboard unavailable')
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer)
    copyFeedbackTimer = setTimeout(() => {
      if (!disposed) copyBtn.textContent = 'Copy JSON'
    }, 1200)
  })

  actions.append(saveBtn, resetBtn, copyBtn)
  body.appendChild(actions)
  syncButtons()

  const unsub = subscribe(configName, (next) => {
    if (disposed) return
    if (applyingLocal) {
      syncButtons()
      return
    }
    syncFromData(next as Record<string, any>)
  })

  const dispose = () => {
    if (disposed) return
    disposed = true
    unsub()
    if (saveFeedbackTimer) clearTimeout(saveFeedbackTimer)
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer)
    folder.dispose()
  }

  return { folder, refresh, dispose }
}

const GROUP_LABELS: Record<NavBookmark['group'], string> = {
  station: 'Stations',
  landmark: 'Landmarks',
  preset: 'Presets',
}

export function buildNavFolder(
  parent: Pane | FolderApi,
  opts: NavFolderOptions,
): NavFolderHandle {
  ensurePanelStyles()
  const folder = parent.addFolder({
    title: 'Navigation',
    expanded: opts.expanded ?? true,
  }) as FolderApi

  const body = getFolderBody(folder)

  const row = document.createElement('div')
  row.className = 'dm-dev-row'

  const labelEl = document.createElement('label')
  labelEl.className = 'dm-dev-label'
  labelEl.textContent = 'Bookmark'

  const select = document.createElement('select')
  select.className = 'dm-dev-select'
  const selectId = `dm-dev-bm-${Math.random().toString(36).slice(2, 8)}`
  select.id = selectId
  labelEl.htmlFor = selectId

  const placeholder = document.createElement('option')
  placeholder.value = ''
  placeholder.textContent = 'Jump to location…'
  select.appendChild(placeholder)

  const byId = new Map<string, NavBookmark>()
  const groups: NavBookmark['group'][] = ['station', 'landmark', 'preset']
  for (const group of groups) {
    const items = BOOKMARKS.filter((b) => b.group === group)
    if (items.length === 0) continue
    const optgroup = document.createElement('optgroup')
    optgroup.label = `${GROUP_LABELS[group]} (${items.length})`
    for (const bm of items) {
      byId.set(bm.id, bm)
      const opt = document.createElement('option')
      opt.value = bm.id
      opt.textContent = bm.label
      optgroup.appendChild(opt)
    }
    select.appendChild(optgroup)
  }

  const navState = {
    chainage: round(opts.world.fly.chainage || 0, 1),
  }

  let disposed = false

  const onSelectChange = () => {
    const bm = byId.get(select.value)
    if (!bm) return
    teleport(opts.world, opts.sim, bm)
    navState.chainage = round(bm.chainage, 1)
    folder.refresh()
    opts.onStatus?.(`→ ${bm.label}`)
  }
  select.addEventListener('change', onSelectChange)

  row.append(labelEl, select)
  body.appendChild(row)

  folder.addBinding(navState, 'chainage', {
    label: 'Chainage (m)',
    min: 0,
    step: 50,
  })

  const goBtn = folder.addButton({ title: 'Go to Chainage' })
  goBtn.on('click', () => {
    teleportChainage(opts.world, opts.sim, navState.chainage)
    opts.onStatus?.(`→ ${Math.round(navState.chainage)} m`)
  })

  const poseBtn = folder.addButton({ title: 'Copy Pose JSON' })
  poseBtn.on('click', async () => {
    const pos = opts.world.fly.position
    const rot = opts.world.fly.rotation
    const pose = {
      x: round(pos.x, 2),
      y: round(pos.y, 2),
      z: round(pos.z, 2),
      yaw: round(rot.y, 4),
      pitch: round(rot.x, 4),
      chainage: round(opts.world.fly.chainage, 1),
      hour: round(opts.world.clock.hour, 2),
    }
    const ok = await copyText(JSON.stringify(pose, null, 2))
    opts.onStatus?.(ok ? 'Copied camera pose JSON' : 'Clipboard unavailable')
  })

  const dispose = () => {
    if (disposed) return
    disposed = true
    select.removeEventListener('change', onSelectChange)
    folder.dispose()
  }

  return { folder, dispose }
}

export function buildEnvControls(
  parent: Pane | FolderApi,
  opts: EnvControlsOptions,
): EnvControlsHandle {
  const folder = parent.addFolder({
    title: 'Time & Camera',
    expanded: true,
  }) as FolderApi

  const state: { hour: number; speed: number; flying: boolean } = {
    hour: opts.getHour(),
    speed: opts.getSpeed ? opts.getSpeed() : 1,
    flying: opts.isFlying ? opts.isFlying() : false,
  }

  let syncing = false
  let disposed = false

  const hourBinding = folder.addBinding(state, 'hour', {
    label: 'Hour',
    min: 0,
    max: 24,
    step: 0.05,
  })
  hourBinding.on('change', (ev: { value: number }) => {
    if (syncing || disposed) return
    const speed = opts.getSpeed ? state.speed : undefined
    opts.setHour(ev.value, speed)
  })

  if (opts.getSpeed) {
    const speedBinding = folder.addBinding(state, 'speed', {
      label: 'Speed',
      options: SPEED_OPTIONS,
    })
    speedBinding.on('change', (ev: { value: number }) => {
      if (syncing || disposed) return
      opts.setHour(opts.getHour(), ev.value)
    })
  }

  if (opts.isFlying && opts.toggleFly) {
    const flyBinding = folder.addBinding(state, 'flying', {
      label: 'Flycam',
    })
    flyBinding.on('change', (ev: { value: boolean }) => {
      if (syncing || disposed) return
      if (Boolean(ev.value) !== Boolean(opts.isFlying!())) {
        opts.toggleFly!()
      }
    })
  }

  const refresh = () => {
    if (disposed) return
    syncing = true
    try {
      state.hour = opts.getHour()
      if (opts.getSpeed) state.speed = opts.getSpeed()
      if (opts.isFlying) state.flying = opts.isFlying()
      folder.refresh()
    } finally {
      syncing = false
    }
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    folder.dispose()
  }

  return { folder, refresh, dispose }
}
