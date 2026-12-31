// The tool palette of the World Map: a bar of buttons over the map, the hotkeys of the tools, the
// copy / paste / duplicate keys, and the one overlay layer that draws the active tool's rubber band.
// Tools are registered here (`register`), so a later tool, such as the footbridge tool on B, adds
// itself with one call and gets its button, hotkey and overlay.
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Clipboard, Put } from './clipboard'
import { createDrawTools } from './draw-tools'
import { groupForTool, hasTool, hasType } from './edit-groups'
import type { GroupId } from './edit-groups'
import { TYPES } from './factory'
import type { Factory, FeatureType, Shape } from './factory'
import type { SelectTool } from './select-tool'
import type { Edit, MapStore } from './store'
import type { DrawContext, MapLayer, MapTool, WorldMapView } from './view'

/** Whether points snap to other features; the select and drawing tools read it. */
export type SnapState = { on: boolean }

/** A tool of the palette. `key` is its hotkey (a single lower-case letter, never `h` or a digit). */
export interface EditorTool extends MapTool {
  id: string
  label: string
  key: string
  overlay(g: DrawContext): void
  activate(): void
  deactivate(): void
  /** Returns true when it used the key. */
  keyDown?(e: KeyboardEvent): boolean
  hint?(): string
  /** Lines of help for the "?" popover. */
  help?: string[]
  /** Modes of the tool, shown as a row of buttons under the palette while it is active. */
  modes?: { id: string; label: string }[]
  mode?: string
  setMode?(id: string): void
}

export type ToolboxEnv = {
  view: WorldMapView
  store: MapStore
  select: SelectTool
  factory: Factory
  clipboard: Clipboard
  snap: SnapState
  /** Why a type cannot be drawn now (its layer is locked or hidden); '' when it can. */
  blocked(type: FeatureType): string
  /** What is being edited: only its tools and types are shown. */
  group(): GroupId
  /** Edits another group; false when it cannot now. */
  setGroup(id: GroupId): boolean
  say(text: string, bad?: boolean): void
  onSnapChange?(): void
}

/** The shape of feature each drawing tool makes. */
const TOOL_SHAPE: Record<string, Shape> = { polygon: 'polygon', rectangle: 'polygon', point: 'point', line: 'line', road: 'road' }

/** The palette's groups, by tool id, in order; Select stands above them and a tool named nowhere goes last. */
const GROUPS: { title: string; tools: string[] }[] = [
  { title: 'Roads', tools: ['road', 'split', 'median', 'corner', 'round', 'island'] },
  { title: 'Structures', tools: ['footbridge'] },
  { title: 'Metro', tools: ['track', 'crossover', 'scissors'] },
  { title: 'Land and buildings', tools: ['polygon', 'rectangle', 'point', 'line'] },
]

export function createToolbox(env: ToolboxEnv) {
  const { view, store, select, factory, clipboard, snap } = env
  const tools: EditorTool[] = []
  let active: EditorTool = select.tool

  const bar = document.createElement('div')
  bar.className = 'worldmap-toolbox'
  const buttons = document.createElement('div')
  buttons.className = 'wm-buttons'
  const typeSelect = document.createElement('select')
  typeSelect.className = 'wm-type'
  typeSelect.title = 'What the drawing tools make'
  const snapBtn = document.createElement('button')
  snapBtn.className = 'wm-btn'
  snapBtn.type = 'button'
  const helpBtn = document.createElement('button')
  helpBtn.className = 'wm-btn wm-help-btn'
  helpBtn.type = 'button'
  helpBtn.innerHTML = '<kbd>?</kbd>Controls'
  helpBtn.title = 'What the active tool can do'
  const helpEl = document.createElement('div')
  helpEl.className = 'worldmap-help'
  helpEl.hidden = true
  const typeRow = document.createElement('label')
  typeRow.className = 'wm-row'
  const typeLabel = document.createElement('span')
  typeLabel.textContent = 'New'
  typeRow.append(typeLabel, typeSelect)
  const sep = document.createElement('div')
  sep.className = 'wm-sep'
  const modeRow = document.createElement('div')
  modeRow.className = 'wm-modes'
  bar.append(buttons, modeRow, sep, snapBtn, typeRow, helpBtn)
  // The active tool's hint: one line at the bottom of the map, above the cursor readout.
  const hintEl = document.createElement('div')
  hintEl.className = 'worldmap-hint'
  view.host.append(bar, helpEl, hintEl)

  function showHelp(on: boolean) {
    const lines = active.help ?? (active.hint ? [active.hint()] : [])
    helpEl.hidden = !on || !lines.length
    helpBtn.classList.toggle('is-active', !helpEl.hidden)
    if (helpEl.hidden) return
    helpEl.replaceChildren()
    const title = document.createElement('b')
    title.textContent = `${active.label} (${active.key.toUpperCase()})`
    const list = document.createElement('ul')
    for (const line of lines) list.appendChild(Object.assign(document.createElement('li'), { textContent: line }))
    helpEl.append(title, list)
  }
  helpBtn.addEventListener('click', () => {
    showHelp(helpEl.hidden)
    helpBtn.blur()
  })

  const buttonOf = new Map<string, HTMLButtonElement>()
  const groupEls = GROUPS.map(({ title, tools: ids }) => {
    const el = document.createElement('div')
    el.className = 'wm-group'
    el.setAttribute('role', 'group')
    el.setAttribute('aria-label', title)
    el.hidden = true
    const head = Object.assign(document.createElement('div'), { className: 'wm-group-title', textContent: title })
    el.appendChild(head)
    buttons.appendChild(el)
    return { el, head, ids }
  })
  /** Puts the button in its group, in the order of the group's list. */
  function place(id: string, b: HTMLButtonElement) {
    const group = groupEls.find((g) => g.ids.includes(id))
    if (!group) return void (id === 'select' ? buttons.prepend(b) : buttons.append(b))
    const after = group.ids.slice(group.ids.indexOf(id) + 1).map((v) => buttonOf.get(v)).find(Boolean)
    group.el.insertBefore(b, after ?? null)
  }
  function register(tool: EditorTool) {
    tools.push(tool)
    const b = document.createElement('button')
    b.className = 'wm-btn'
    b.type = 'button'
    b.title = `${tool.label} (${tool.key.toUpperCase()})`
    b.dataset.tool = tool.id
    b.innerHTML = `<kbd>${tool.key.toUpperCase()}</kbd>${tool.label}`
    b.addEventListener('click', () => {
      setActive(tool)
      b.blur()
    })
    place(tool.id, b)
    buttonOf.set(tool.id, b)
    syncUi()
  }

  /** The types drawn, the last one first. */
  const recent: string[] = []
  const used = (id: string) => void recent.splice(0, recent.length, id, ...recent.filter((v) => v !== id))
  /** What a tool draws in this group: the type drawn last, or else its first. */
  const typeFor = (shape: Shape) => {
    const list = TYPES.filter((t) => t.shape === shape && hasType(env.group(), t))
    return recent.map((id) => list.find((t) => t.id === id)).find(Boolean) ?? list[0]
  }

  let shownGroup: GroupId | null = null
  /** Shows the buttons and types of the group. */
  function syncGroup() {
    const now = env.group()
    for (const [id, b] of buttonOf) b.hidden = !hasTool(now, id)
    for (const { el, head, ids } of groupEls) {
      el.hidden = !ids.some((id) => buttonOf.has(id) && hasTool(now, id))
      head.hidden = now !== 'all'
    }
    if (now === shownGroup) return
    shownGroup = now
    typeSelect.replaceChildren(...TYPES.filter((t) => hasType(now, t)).map((t) => new Option(t.label, t.id)))
  }

  function syncUi() {
    syncGroup()
    for (const [id, b] of buttonOf) b.classList.toggle('is-active', id === active.id)
    snapBtn.innerHTML = `<kbd>N</kbd>Snap ${snap.on ? 'on' : 'off'}`
    snapBtn.classList.toggle('is-active', snap.on)
    snapBtn.title = 'Snap to corners, edges and right angles (N). Hold Alt to snap off for one click.'
    if (typeSelect.value !== factory.type.id) typeSelect.value = factory.type.id
    typeRow.hidden = !TOOL_SHAPE[active.id] || typeSelect.length < 2
    modeRow.replaceChildren()
    modeRow.hidden = !active.modes
    for (const m of active.modes ?? []) {
      const b = document.createElement('button')
      b.className = 'wm-btn wm-mode'
      b.type = 'button'
      b.textContent = m.label
      b.classList.toggle('is-active', active.mode === m.id)
      b.addEventListener('click', () => {
        active.setMode?.(m.id)
        b.blur()
        syncUi()
      })
      modeRow.appendChild(b)
    }
    if (!helpEl.hidden) showHelp(true)
    view.redraw()
  }

  /** A tool draws a type of its own shape and of the group. */
  function fitType(shape: Shape) {
    if (factory.type.shape !== shape || !hasType(env.group(), factory.type)) factory.setType(typeFor(shape).id)
  }

  function setActive(tool: EditorTool) {
    if (tool === active) return
    active.deactivate()
    active = tool
    view.setTool(tool)
    const shape = TOOL_SHAPE[tool.id]
    if (shape) fitType(shape)
    tool.activate()
    syncUi()
  }

  typeSelect.addEventListener('change', () => {
    factory.setType(typeSelect.value)
    typeSelect.blur()
  })
  factory.onChange(() => {
    const type = factory.type
    used(type.id)
    const shape = TOOL_SHAPE[active.id]
    if (shape !== type.shape) {
      const want = type.shape === 'polygon' ? 'polygon' : type.shape
      const next = tools.find((t) => t.id === want)
      if (next) setActive(next)
    }
    syncUi()
  })
  used(factory.type.id)

  snapBtn.addEventListener('click', () => {
    toggleSnap()
    snapBtn.blur()
  })
  function toggleSnap() {
    snap.on = !snap.on
    env.onSnapChange?.()
    env.say(`Snapping ${snap.on ? 'on' : 'off'}.`)
    syncUi()
  }

  /** Commits what a tool drew, selects it and reports what the checks think of it. */
  function commitDrawn(label: string, edits: Edit[]) {
    if (!store.commit(label, edits)) return
    const targets: Target[] = edits.filter((e) => e.after).map((e) => ({ layer: e.layer, id: e.id }))
    select.select(targets)
    const issues = targets.flatMap((t) => store.issuesFor(t.id))
    const ids = targets.length === 1 ? ` ${targets[0].id}` : ` (${targets.length} features)`
    const lines = issues.slice(0, 3).map((i) => `${i.level}: ${i.msg}`)
    if (issues.length > 3) lines.push(`and ${issues.length - 3} more`)
    env.say(`${label}${ids}.` + (lines.length ? '\n' + lines.join('\n') : ''), issues.some((i) => i.level === 'error'))
  }

  register(select.tool)
  for (const tool of createDrawTools({ view, store, factory, snap, blocked: env.blocked, commit: commitDrawn, say: env.say })) register(tool)
  view.setTool(active)
  select.tool.activate()
  syncUi()

  const layer: MapLayer = {
    id: 'tool',
    draw(g) {
      active.overlay(g)
    },
  }
  const at = view.layers.indexOf(select.layer)
  if (at >= 0) view.layers.splice(at + 1, 0, layer)
  else view.layers.push(layer)

  /** True, with a message, when only roads are selected: they cannot be copied. */
  function onlyRoads(): boolean {
    const sel = select.selection
    if (!sel.length || !sel.every((t) => t.layer === 'roads' || t.layer === 'roadNodes')) return false
    env.say('Roads cannot be copied. Draw a new one (D); "Make like" in Properties gives it the shape of another.', true)
    return true
  }
  const report = (done: Put) => ('error' in done ? env.say(done.error, true) : env.say(`${done.label}.`))

  let shownHint = ''
  let shownMode = active.mode

  return {
    layer,
    register,
    /** Commits what a tool drew as one step, selects it and reports the checks. */
    commit: commitDrawn,
    setActive(id: string) {
      const tool = tools.find((t) => t.id === id)
      if (tool) setActive(tool)
    },
    get active() {
      return active
    },
    /** Another group is edited: a tool it does not have gives way to Select. */
    groupChanged() {
      const shape = TOOL_SHAPE[active.id]
      if (!hasTool(env.group(), active.id)) setActive(select.tool)
      else if (shape) fitType(shape)
      syncUi()
    },
    /** Call every frame: keeps the hint line current. */
    update() {
      if (active.mode !== shownMode) {
        shownMode = active.mode
        syncUi()
      }
      const text = active.hint?.() ?? ''
      if (text !== shownHint) {
        hintEl.textContent = hintEl.title = shownHint = text
        hintEl.hidden = !text
      }
    },
    /** Offers a key press to the active tool and the palette; true when it was used. */
    keyDown(e: KeyboardEvent): boolean {
      const k = e.key.toLowerCase()
      if (e.ctrlKey || e.metaKey) {
        if (e.altKey || e.shiftKey) return false
        if (k === 'c') {
          if (onlyRoads()) return true
          const n = clipboard.copy()
          if (!n) return false
          env.say(`Copied ${n} ${n === 1 ? 'feature' : 'features'}.`)
        } else if (k === 'v') {
          report(clipboard.paste())
        } else if (k === 'd') {
          if (!onlyRoads()) report(clipboard.duplicate())
        } else return false
        return true
      }
      if (e.altKey) return false
      if (active.keyDown?.(e)) return true
      if (k === '?') {
        showHelp(helpEl.hidden)
        return true
      }
      if (e.shiftKey) return false
      if (k === 'escape' && active !== select.tool) {
        setActive(select.tool)
        return true
      }
      if (k === 'n') {
        toggleSnap()
        return true
      }
      const tool = tools.find((t) => t.key === k)
      if (tool) {
        // The key of another group's tool goes to that group.
        if (env.setGroup(groupForTool(tool.id, env.group()))) setActive(tool)
        return true
      }
      return false
    },
    dispose() {
      active.deactivate()
      bar.remove()
      helpEl.remove()
      hintEl.remove()
    },
  }
}

export type Toolbox = ReturnType<typeof createToolbox>
