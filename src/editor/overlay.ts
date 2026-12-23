import { Pane, type FolderApi } from 'tweakpane'
import { installDevGlobal, type DevWorld } from './nav.ts'
import {
  buildConfigFolder,
  buildEnvControls,
  buildNavFolder,
  type ConfigFolderHandle,
} from './panel.ts'
import { getSyncStatus } from './sync.ts'

const OVERLAY_STYLE_ID = 'data-dhaka-dev'

function injectOverlayStyles(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[${OVERLAY_STYLE_ID}]`)) return
  const style = document.createElement('style')
  style.setAttribute(OVERLAY_STYLE_ID, '')
  style.textContent = `
[data-dhaka-dev-root] {
  position: fixed;
  top: 76px;
  right: 14px;
  z-index: 9500;
  font-family: 'Inter Variable', 'Inter', system-ui, -apple-system, sans-serif;
  color: #e6eef2;
  pointer-events: none;
}
[data-dhaka-dev-root] * {
  box-sizing: border-box;
}
[data-dhaka-dev-pill] {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 10px 0 11px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(16, 20, 24, 0.86);
  backdrop-filter: blur(10px);
  color: #e6eef2;
  font: 600 11.5px/1 'Inter Variable', 'Inter', system-ui, sans-serif;
  letter-spacing: 0.01em;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.36);
  transition: background 140ms ease, border-color 140ms ease, transform 120ms ease;
}
[data-dhaka-dev-pill]:hover {
  background: rgba(24, 30, 36, 0.94);
  border-color: rgba(66, 224, 168, 0.45);
}
[data-dhaka-dev-pill] kbd {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.09);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #8ee8c5;
  font: 600 10.5px/1 ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, monospace;
}
[data-dhaka-dev-drawer] {
  pointer-events: auto;
  width: 316px;
  max-height: calc(100vh - 76px);
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(21, 24, 28, 0.94);
  backdrop-filter: blur(14px);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.52);
  overflow: hidden;
}
[data-dhaka-dev-drawer][hidden],
[data-dhaka-dev-pill][hidden] {
  display: none !important;
}
[data-dhaka-dev-header] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(14, 16, 19, 0.65);
  flex: none;
}
[data-dhaka-dev-title] {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font: 700 12px/1 'Inter Variable', 'Inter', system-ui, sans-serif;
  letter-spacing: 0.02em;
  color: #f0f6f8;
}
[data-dhaka-dev-dot] {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #2fd69d;
  box-shadow: 0 0 8px rgba(47, 214, 157, 0.7);
}
[data-dhaka-dev-head-actions] {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
[data-dhaka-dev-link] {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 4px;
  border: 1px solid rgba(66, 224, 168, 0.35);
  background: rgba(0, 170, 117, 0.14);
  color: #8ee8c5;
  text-decoration: none;
  font: 600 10.5px/1 'Inter Variable', 'Inter', system-ui, sans-serif;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease;
}
[data-dhaka-dev-link]:hover {
  background: rgba(0, 170, 117, 0.28);
  border-color: rgba(66, 224, 168, 0.65);
}
[data-dhaka-dev-close] {
  appearance: none;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 4px;
  border: 1px solid transparent;
  background: transparent;
  color: rgba(220, 232, 238, 0.72);
  font: 500 16px/1 system-ui, sans-serif;
  cursor: pointer;
  display: grid;
  place-items: center;
}
[data-dhaka-dev-close]:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}
[data-dhaka-dev-body] {
  flex: 1 1 auto;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;

  --tp-base-background-color: #1c1f24;
  --tp-base-shadow-color: transparent;
  --tp-button-background-color: #31363d;
  --tp-button-background-color-active: #434952;
  --tp-button-background-color-focus: #3b414a;
  --tp-button-background-color-hover: #3b414a;
  --tp-button-foreground-color: #e6eef2;
  --tp-container-background-color: rgba(255, 255, 255, 0.05);
  --tp-container-background-color-active: rgba(255, 255, 255, 0.11);
  --tp-container-background-color-focus: rgba(255, 255, 255, 0.09);
  --tp-container-background-color-hover: rgba(255, 255, 255, 0.08);
  --tp-container-foreground-color: #d6e2e8;
  --tp-groove-foreground-color: rgba(255, 255, 255, 0.08);
  --tp-input-background-color: #121518;
  --tp-input-background-color-active: #1a1e23;
  --tp-input-background-color-focus: #181c20;
  --tp-input-background-color-hover: #171a1f;
  --tp-input-foreground-color: #96f0cc;
  --tp-label-foreground-color: rgba(214, 226, 232, 0.72);
  --tp-monitor-background-color: #121518;
  --tp-monitor-foreground-color: rgba(214, 226, 232, 0.72);
  --tp-base-font-family: 'Inter Variable', 'Inter', system-ui, sans-serif;
  --tp-base-border-radius: 4px;
  --in-bg: #121518;
  --in-fg: #e6eef2;
  --lbl-fg: rgba(214, 226, 232, 0.72);
  --btn-bg: #31363d;
  --btn-bg-h: #3b414a;
  --btn-bg-a: #434952;
  --btn-fg: #e6eef2;
}
[data-dhaka-dev-body] .tp-dfwv {
  width: 100% !important;
  position: static !important;
}
[data-dhaka-dev-body] .tp-rotv {
  box-shadow: none !important;
  background: transparent !important;
}
[data-dhaka-dev-footer] {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(14, 16, 19, 0.75);
  font: 500 10.5px/1.2 ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, monospace;
}
[data-dhaka-dev-badges] {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
[data-dhaka-dev-badge] {
  padding: 2px 5px;
  border-radius: 3px;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(200, 214, 220, 0.45);
  background: rgba(255, 255, 255, 0.03);
}
[data-dhaka-dev-badge][data-on="1"] {
  color: #8ee8c5;
  border-color: rgba(66, 224, 168, 0.4);
  background: rgba(0, 170, 117, 0.18);
}
[data-dhaka-lod-hud] {
  position: fixed;
  left: 12px;
  bottom: 12px;
  z-index: 9998;
  min-width: 245px;
  padding: 9px 11px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(16, 19, 24, 0.88);
  backdrop-filter: blur(10px);
  color: #e6eef2;
  font: 500 11px/1.45 ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, monospace;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  pointer-events: none;
}
[data-dhaka-lod-hud][hidden] { display: none; }
[data-dhaka-lod-legend] {
  display: flex;
  gap: 10px;
  margin-bottom: 6px;
  padding-bottom: 5px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  font-weight: 700;
  font-size: 10.5px;
}
[data-dhaka-lod-dot] {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
  margin-right: 4px;
  vertical-align: middle;
}
[data-dhaka-lod-rows] {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 1px 10px;
  font-size: 10.5px;
  color: rgba(230, 238, 242, 0.86);
}
[data-dhaka-lod-rows] b {
  color: rgba(180, 198, 210, 0.72);
  font-weight: 600;
}
[data-dhaka-dev-toast] {
  flex: 1 1 auto;
  min-width: 0;
  text-align: right;
  color: rgba(220, 232, 238, 0.72);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
`
  document.head.appendChild(style)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return false
}

export function mountDevOverlay(ctx: { world: DevWorld; sim: any }): () => void {
  installDevGlobal(ctx.world, ctx.sim)
  injectOverlayStyles()

  const root = document.createElement('div')
  root.setAttribute('data-dhaka-dev-root', '')

  const pill = document.createElement('button')
  pill.type = 'button'
  pill.setAttribute('data-dhaka-dev-pill', '')
  pill.setAttribute('aria-expanded', 'false')
  pill.innerHTML = `<span>Studio</span><kbd>\`</kbd>`

  const drawer = document.createElement('aside')
  drawer.setAttribute('data-dhaka-dev-drawer', '')
  drawer.setAttribute('aria-label', 'Dev Studio')
  drawer.hidden = true

  const header = document.createElement('div')
  header.setAttribute('data-dhaka-dev-header', '')

  const title = document.createElement('div')
  title.setAttribute('data-dhaka-dev-title', '')
  title.innerHTML = `<span data-dhaka-dev-dot></span><span>Dev Studio</span>`

  const headActions = document.createElement('div')
  headActions.setAttribute('data-dhaka-dev-head-actions', '')

  const workbenchLink = document.createElement('a')
  workbenchLink.setAttribute('data-dhaka-dev-link', '')
  workbenchLink.target = '_blank'
  workbenchLink.rel = 'noopener noreferrer'
  workbenchLink.textContent = 'Open Workbench'
  const updateWorkbenchHref = () => {
    const h = Number.isFinite(ctx.world.clock.hour) ? ctx.world.clock.hour.toFixed(2) : '12.00'
    workbenchLink.href = `/tools/studio/index.html?hour=${encodeURIComponent(h)}`
  }
  updateWorkbenchHref()

  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.setAttribute('data-dhaka-dev-close', '')
  closeBtn.setAttribute('aria-label', 'Close Dev Studio')
  closeBtn.textContent = '×'

  headActions.append(workbenchLink, closeBtn)
  header.append(title, headActions)

  const body = document.createElement('div')
  body.setAttribute('data-dhaka-dev-body', '')

  const footer = document.createElement('div')
  footer.setAttribute('data-dhaka-dev-footer', '')

  const badges = document.createElement('div')
  badges.setAttribute('data-dhaka-dev-badges', '')

  const bcBadge = document.createElement('span')
  bcBadge.setAttribute('data-dhaka-dev-badge', '')
  bcBadge.textContent = 'BC'
  bcBadge.title = 'BroadcastChannel sync'

  const wsBadge = document.createElement('span')
  wsBadge.setAttribute('data-dhaka-dev-badge', '')
  wsBadge.textContent = 'WS'
  wsBadge.title = 'Vite HMR WebSocket sync'

  badges.append(bcBadge, wsBadge)

  const toastEl = document.createElement('span')
  toastEl.setAttribute('data-dhaka-dev-toast', '')
  toastEl.textContent = 'Ready'

  footer.append(badges, toastEl)
  drawer.append(header, body, footer)
  root.append(pill, drawer)
  document.body.appendChild(root)

  let toastTimer: ReturnType<typeof setTimeout> | null = null
  const onStatus = (msg: string) => {
    toastEl.textContent = msg
    toastEl.title = msg
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toastEl.textContent = 'Ready'
      toastEl.title = ''
    }, 3500)
  }

  const updateSyncBadges = () => {
    const { channel, ws } = getSyncStatus()
    bcBadge.dataset.on = channel ? '1' : '0'
    wsBadge.dataset.on = ws ? '1' : '0'
  }
  updateSyncBadges()

  const pane = new Pane({ container: body }) as Pane & {
    addTab: (params: { pages: Array<{ title: string }> }) => { pages: FolderApi[] }
  }
  const tabs = pane.addTab({
    pages: [{ title: 'Nav' }, { title: 'Shaders' }, { title: 'LODs' }],
  })

  const navPage = tabs.pages[0]
  const shadersPage = tabs.pages[1]
  const lodsPage = tabs.pages[2]

  const navHandle = buildNavFolder(navPage, {
    world: ctx.world,
    sim: ctx.sim,
    onStatus,
    expanded: true,
  })

  const envHandle = buildEnvControls(navPage, {
    getHour: () => ctx.world.clock.hour,
    setHour: (h, speed) => ctx.world.setTime(h, speed),
    getSpeed: () => ctx.world.clock.speed,
    isFlying: () => ctx.world.flying,
    toggleFly: () => ctx.world.toggleFly(ctx.sim),
  })

  const roadsState = {
    mode: new URLSearchParams(location.search).get('roads')?.toLowerCase() ?? 'new',
  }
  const roadsFolder = navPage.addFolder({ title: 'Roads', expanded: true })
  const roadsBinding = roadsFolder.addBinding(roadsState, 'mode', {
    label: 'Mode',
    options: {
      'New (whole line)': 'new',
      'New (Mirpur 10)': 'mirpur',
      'Old (legacy)': 'old',
    },
  })
  roadsBinding.on('change', (ev: { value: string }) => {
    const url = new URL(location.href)
    url.searchParams.set('roads', ev.value)
    location.href = url.toString()
  })

  const viaductState = {
    mode: new URLSearchParams(location.search).get('viaduct')?.toLowerCase() ?? 'new',
  }
  const viaductBinding = roadsFolder.addBinding(viaductState, 'mode', {
    label: 'Viaduct',
    options: {
      'New (modular kit)': 'new',
      'Old (legacy)': 'old',
    },
  })
  viaductBinding.on('change', (ev: { value: string }) => {
    const url = new URL(location.href)
    url.searchParams.set('viaduct', ev.value)
    location.href = url.toString()
  })

  const lodHud = document.createElement('div')
  lodHud.setAttribute('data-dhaka-lod-hud', '')
  lodHud.hidden = true
  const lodLegend = document.createElement('div')
  lodLegend.setAttribute('data-dhaka-lod-legend', '')
  lodLegend.innerHTML =
    '<span><i data-dhaka-lod-dot style="background:#33c25b"></i>LOD0</span>' +
    '<span><i data-dhaka-lod-dot style="background:#f2c230"></i>LOD1</span>' +
    '<span><i data-dhaka-lod-dot style="background:#e5483d"></i>LOD2</span>'
  const lodRows = document.createElement('div')
  lodRows.setAttribute('data-dhaka-lod-rows', '')
  lodHud.append(lodLegend, lodRows)
  document.body.appendChild(lodHud)

  const lodVizState = {
    enabled:
      Boolean(ctx.world.lodDebug) ||
      ['1', 'true', 'debug'].includes(new URLSearchParams(location.search).get('lod')?.toLowerCase() ?? ''),
  }
  const lodVizFolder = lodsPage.addFolder({ title: 'Visualization', expanded: true })
  let lodHudTimer: ReturnType<typeof setInterval> | null = null
  const renderLodHud = () => {
    const s = ctx.world.lodDebugStats?.()
    if (!s) return
    const fmt = (c: { near: number; mid: number; far: number }) => `${c.near} / ${c.mid} / ${c.far}`
    lodRows.innerHTML =
      `<b>Quality</b><span>${s.quality}</span>` +
      `<b>Buildings</b><span>${fmt(s.buildings)}</span>` +
      `<b>Viaduct</b><span>${fmt(s.viaduct)}</span>` +
      `<b>Roads</b><span>${fmt(s.roads)}</span>` +
      `<b>Trees</b><span>${fmt(s.trees)}</span>` +
      `<b>Vehicles</b><span>${fmt(s.vehicles)}</span>` +
      `<b>Stations</b><span>${s.stations.near} / ${s.stations.mid} / -</span>`
  }
  const applyLodViz = (on: boolean) => {
    ctx.world.setLodDebug?.(on)
    lodHud.hidden = !on
    if (on) {
      renderLodHud()
      if (lodHudTimer === null) lodHudTimer = setInterval(renderLodHud, 250)
    } else if (lodHudTimer !== null) {
      clearInterval(lodHudTimer)
      lodHudTimer = null
    }
  }
  const lodVizBinding = lodVizFolder.addBinding(lodVizState, 'enabled', {
    label: 'Color Overlay',
  })
  lodVizBinding.on('change', (ev: { value: boolean }) => applyLodViz(ev.value))
  if (lodVizState.enabled) applyLodViz(true)

  const configHandles: ConfigFolderHandle[] = [
    buildConfigFolder(shadersPage, 'glass', { expanded: true, onStatus }),
    buildConfigFolder(shadersPage, 'water', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'terrain', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'architecture', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'bevel', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'env', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'reflections', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'microbus', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'motorcycle', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'vehicles', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'sedan', { expanded: false, onStatus }),
    buildConfigFolder(shadersPage, 'rickshaw', { expanded: false, onStatus }),
    buildConfigFolder(lodsPage, 'lodQuality', { expanded: true, onStatus }),
    buildConfigFolder(lodsPage, 'lodClasses', { expanded: false, onStatus }),
  ]

  let open = false
  let pollTimer: ReturnType<typeof setInterval> | null = null

  const stopPolling = () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  const setOpen = (next: boolean) => {
    open = next
    drawer.hidden = !open
    pill.hidden = open
    pill.setAttribute('aria-expanded', open ? 'true' : 'false')
    if (open) {
      updateSyncBadges()
      updateWorkbenchHref()
      envHandle.refresh()
      stopPolling()
      pollTimer = setInterval(() => {
        if (!open) return
        updateSyncBadges()
        updateWorkbenchHref()
        envHandle.refresh()
      }, 500)
    } else {
      stopPolling()
    }
  }

  const onPillClick = () => setOpen(true)
  const onCloseClick = () => setOpen(false)
  const onWorkbenchPointerDown = () => updateWorkbenchHref()
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.code !== 'Backquote') return
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return
    if (isEditableTarget(ev.target)) return
    ev.preventDefault()
    setOpen(!open)
  }

  pill.addEventListener('click', onPillClick)
  closeBtn.addEventListener('click', onCloseClick)
  workbenchLink.addEventListener('pointerdown', onWorkbenchPointerDown)
  window.addEventListener('keydown', onKeyDown)

  return () => {
    stopPolling()
    if (lodHudTimer !== null) {
      clearInterval(lodHudTimer)
      lodHudTimer = null
    }
    ctx.world.setLodDebug?.(false)
    lodHud.remove()
    lodVizBinding.dispose()
    lodVizFolder.dispose()
    if (toastTimer) clearTimeout(toastTimer)
    pill.removeEventListener('click', onPillClick)
    closeBtn.removeEventListener('click', onCloseClick)
    workbenchLink.removeEventListener('pointerdown', onWorkbenchPointerDown)
    window.removeEventListener('keydown', onKeyDown)
    navHandle.dispose()
    envHandle.dispose()
    roadsBinding.dispose()
    viaductBinding.dispose()
    roadsFolder.dispose()
    for (const handle of configHandles) handle.dispose()
    pane.dispose()
    root.remove()
  }
}
