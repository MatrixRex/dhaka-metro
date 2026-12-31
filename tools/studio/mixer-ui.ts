/**
 * The mixing desk's panel (src/sound/mixer.ts), docked over the bottom of the viewport: groups on the
 * left, a strip for each channel with its meter and fader, and the master. It edits the `mixer` part
 * of soundMix, which the Studio's Save writes; solo is for this session only.
 */
import { saveConfig, isDirty, getConfig, subscribe, updateConfig } from '../../src/editor/store'
import { CHANNEL_COLOURS, DESK } from '../../src/sound/channels'
import { CONFIG_SCHEMAS } from '../../src/editor/schemas'
import { gainToDb, MAX_DB, MIN_DB, type Mixer } from '../../src/sound/mixer'
import { createFilesUi, type LiveMix } from './files-ui'

export type MixerToggle = { label: string; on: boolean; set: (on: boolean) => void }
export type MixerUiOptions = {
  desk: Mixer
  /** The page's live mix, for the Files tab. */
  live: LiveMix
  toggles?: MixerToggle[]
  /** A channel picked by its name, or none. */
  onSelect?: (channel: string | null) => void
  onStatus?: (message: string) => void
  /** The page's say on the listener inside the train and in the station, for those tabs. */
  inside?: { preview: (on: boolean) => void; status: () => string; reverbStatus: () => string }
}

const STORE = 'dhaka-studio.mixer.v1'
const TICKS = [12, 0, -12, -24, -36, -48, -60]
/** Where a level stands on the meters and faders, 0 bottom to 1 top. */
const place = (db: number) => Math.min(1, Math.max(0, (db - MIN_DB) / (MAX_DB - MIN_DB)))
const readDb = (db: number) => (db <= MIN_DB ? '-∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: Element, text?: string) {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  parent?.append(node)
  return node
}

export function createMixerUi(host: HTMLElement, { desk, live, toggles = [], onSelect, onStatus, inside }: MixerUiOptions) {
  const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as { height?: number; open?: boolean }
  const view = { height: saved.height ?? 350, open: saved.open ?? true, group: null as string | null, playing: false, picked: null as string | null }
  const remember = () => localStorage.setItem(STORE, JSON.stringify({ height: view.height, open: view.open }))

  const root = el('div', 'mixer', host)
  const grip = el('div', 'mx-grip', root)
  const head = el('div', 'mx-head', root)
  const body = el('div', 'mx-body', root)
  host.classList.add('has-mixer')

  /** A button that does not keep the keyboard, which belongs to the viewport. */
  function button(className: string, parent: Element, text: string, title: string, click: () => void) {
    const node = el('button', className, parent, text)
    node.type = 'button'
    node.title = title
    node.addEventListener('click', () => {
      click()
      node.blur()
    })
    return node
  }
  function check(parent: Element, label: string, on: boolean, change: (on: boolean) => void) {
    const wrap = el('label', 'mx-check', parent)
    const box = el('input', '', wrap)
    box.type = 'checkbox'
    box.checked = on
    box.addEventListener('change', () => {
      change(box.checked)
      box.blur()
    })
    wrap.append(label)
    return box
  }

  function size() {
    view.height = Math.min(Math.max(240, view.height), Math.max(240, host.clientHeight - 120))
    root.style.height = view.open ? `${view.height}px` : ''
    body.hidden = !view.open
    fold.textContent = view.open ? '▾ Mixer' : '▸ Mixer'
    host.style.setProperty('--mixer-h', `${root.offsetHeight}px`)
  }
  const fold = button('mx-fold', head, '', 'Show or hide the mixer', () => {
    view.open = !view.open
    size()
    remember()
  })
  type Tab = 'levels' | 'files' | 'inside' | 'reverb'
  let tab: Tab = 'levels'
  const tabs = (
    [
      ['levels', 'Levels', 'Faders'],
      ['files', 'Files', 'Every sound file, to listen to by itself'],
      ['inside', 'Inside the train', 'How each group sounds to a listener in the train'],
      ['reverb', 'Station reverb', 'The echo round a station'],
    ] as const
  ).map(([id, label, title]) => ({
    id,
    node: button('mx-btn mx-tab', head, label, title, () => {
      tab = id
      view.open = true
      size()
      refresh()
      if (id === 'files') files.show()
    }),
  }))
  const status = el('span', 'mx-status', head)
  if (inside) check(head, 'preview inside', false, inside.preview)
  check(head, 'playing only', false, (on) => {
    view.playing = on
  })
  if (toggles.length) {
    el('span', 'mx-label', head, 'gizmos')
    for (const toggle of toggles) check(head, toggle.label, toggle.on, toggle.set)
  }
  el('span', 'mx-space', head)
  const unsolo = button('mx-btn', head, 'Clear solo', 'Hear everything that is not muted', () => {
    desk.clearSolo()
    refresh()
  })
  const save = button('mx-btn', head, 'Save', 'Save the mix to src/sound/mix.json (Ctrl+S)', () => {
    saveConfig('soundMix').then(
      () => onStatus?.('Saved the mix'),
      (error) => onStatus?.(`Save failed: ${error.message}`),
    )
  })

  grip.addEventListener('pointerdown', (start) => {
    if (!view.open) return
    const from = view.height
    grip.setPointerCapture(start.pointerId)
    const move = (event: PointerEvent) => {
      view.height = from + start.clientY - event.clientY
      size()
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener(
      'lostpointercapture',
      () => {
        grip.removeEventListener('pointermove', move)
        remember()
      },
      { once: true },
    )
  })

  const set = (path: string, value: number | boolean) => void updateConfig('soundMix', { [`mixer.${path}`]: value })
  /** Run on every change of the mix or of solo. */
  const painters: (() => void)[] = []
  type Meter = { id: string; strip: HTMLElement; covers: HTMLElement[]; shown: number[] }
  const meters: Meter[] = []

  /** Meter, scale and fader in one column, all on the same dB scale. */
  function column(strip: HTMLElement, id: string, path: string, read: () => number) {
    const col = el('div', 'mx-col', strip)
    const scale = el('div', 'mx-scale', col)
    for (const db of TICKS) el('span', '', scale, db <= MIN_DB ? '-∞' : `${db > 0 ? '+' : ''}${db}`).style.top = `${(1 - place(db)) * 100}%`
    const bars = el('div', 'mx-meter', col)
    const covers = [0, 1].map(() => el('i', '', el('div', 'mx-bar', bars)))
    meters.push({ id, strip, covers, shown: [-1, -1] })

    const fader = el('div', 'mx-fader', col)
    fader.title = 'Drag; Shift for fine steps; double-click for 0 dB'
    const thumb = el('div', 'mx-thumb', fader)
    painters.push(() => {
      const db = read()
      thumb.style.top = `${(1 - place(db)) * 100}%`
      thumb.textContent = readDb(db)
    })
    fader.addEventListener('pointerdown', (start) => {
      start.preventDefault()
      fader.setPointerCapture(start.pointerId)
      let y = start.clientY
      let db = read()
      const move = (event: PointerEvent) => {
        db += ((y - event.clientY) / fader.clientHeight) * (MAX_DB - MIN_DB) * (event.shiftKey ? 0.2 : 1)
        db = Math.min(MAX_DB, Math.max(MIN_DB, db))
        y = event.clientY
        set(path, Math.round(db * 10) / 10)
      }
      fader.addEventListener('pointermove', move)
      fader.addEventListener('lostpointercapture', () => fader.removeEventListener('pointermove', move), { once: true })
    })
    fader.addEventListener('dblclick', () => set(path, 0))
  }

  function muteSolo(parent: Element, id: string, kind: 'groups' | 'channels') {
    const mute = button('mx-m', parent, 'M', 'Mute', () => set(`${kind}.${id}.mute`, !getConfig('soundMix').mixer[kind][id as never]['mute']))
    const solo = button('mx-s', parent, 'S', 'Solo (not saved)', () => {
      desk.toggleSolo(id)
      refresh()
    })
    painters.push(() => {
      mute.setAttribute('aria-pressed', String((getConfig('soundMix').mixer[kind] as Record<string, { mute: boolean }>)[id].mute))
      solo.setAttribute('aria-pressed', String(desk.solo.has(id)))
    })
  }

  const side = el('div', 'mx-side', body)
  el('div', 'mx-label', side, 'Groups')
  const rows = new Map<string | null, HTMLElement>()
  function row(id: string | null, name: string, colour: string) {
    const node = el('div', 'mx-row', side)
    rows.set(id, node)
    const pick = button('mx-pick', node, name, id ? `Show only ${name}` : 'Show every group', () => {
      view.group = id
      refresh()
    })
    pick.style.setProperty('--group', colour)
    if (id) muteSolo(node, id, 'groups')
  }
  row(null, 'Master', '#cfd3da')

  // The master stays put at the left of the strips.
  const master = el('div', 'mx-strip mx-master', body)
  el('div', 'mx-name', master, 'Master')
  column(master, 'master', 'output.db', () => getConfig('soundMix').mixer.output.db)
  for (const [key, label, min, max, text] of [
    ['width', 'Stereo width', 0, 1, (v: number) => (v === 0 ? 'mono' : `${Math.round(v * 100)}%`)],
    ['balance', 'Balance', -1, 1, (v: number) => (v === 0 ? 'centre' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}%`)],
  ] as const) {
    const wrap = el('label', 'mx-slide', master)
    const caption = el('span', '', wrap, label)
    const value = el('b', '', caption)
    const input = el('input', '', wrap)
    input.type = 'range'
    input.min = String(min)
    input.max = String(max)
    input.step = '0.01'
    input.title = 'Double-click for the default'
    input.setAttribute('aria-label', label)
    input.addEventListener('input', () => set(`output.${key}`, Number(input.value)))
    input.addEventListener('pointerup', () => input.blur())
    input.addEventListener('dblclick', () => set(`output.${key}`, CONFIG_SCHEMAS.soundMix.defaults.mixer.output[key]))
    painters.push(() => {
      const v = getConfig('soundMix').mixer.output[key]
      input.value = String(v)
      value.textContent = text(v)
    })
  }

  // The normaliser after the desk (src/sound/master.ts), to compare with and without.
  for (const [key, label] of [
    ['on', 'Normaliser'],
    ['leveller', 'Leveller'],
  ] as const) {
    const box = check(master, label, false, (on) => void updateConfig('soundMix', { [`normaliser.${key}`]: on }))
    painters.push(() => {
      box.checked = getConfig('soundMix').normaliser[key]
    })
  }

  const scroll = el('div', 'mx-scroll', body)
  // The wheel runs along the strips, which only scroll sideways.
  scroll.addEventListener('wheel', (event) => (scroll.scrollLeft += event.deltaY), { passive: true })
  const blocks = DESK.map((group) => {
    row(group.id, group.name, group.color)
    const block = el('section', 'mx-group', scroll)
    block.style.setProperty('--group', group.color)
    el('div', 'mx-group-name', block, group.name)
    const strips = el('div', 'mx-strips', block)

    const all = el('div', 'mx-strip mx-bus', strips)
    el('div', 'mx-name', all, 'Group')
    column(all, group.id, `groups.${group.id}.db`, () => getConfig('soundMix').mixer.groups[group.id].db)
    muteSolo(el('div', 'mx-buttons', all), group.id, 'groups')

    const channels = group.channels.map(([id, name]) => {
      const strip = el('div', 'mx-strip', strips)
      strip.dataset.channel = id
      strip.style.setProperty('--source', CHANNEL_COLOURS[id])
      const label = button('mx-name', strip, name, 'Show where it comes from', () => {
        view.picked = view.picked === id ? null : id
        onSelect?.(view.picked)
        refresh()
      })
      const playing = el('div', 'mx-now', strip)
      column(strip, id, `channels.${id}.db`, () => getConfig('soundMix').mixer.channels[id].db)
      const buttons = el('div', 'mx-buttons', strip)
      muteSolo(buttons, id, 'channels')
      button('mx-f', buttons, '♪', 'Show its files', () => {
        tab = 'files'
        refresh()
        files.jump(id)
      })
      painters.push(() => {
        label.setAttribute('aria-pressed', String(view.picked === id))
        const state = getConfig('soundMix').mixer
        const off = state.channels[id].mute || state.groups[group.id].mute || (desk.solo.size > 0 && !desk.solo.has(id) && !desk.solo.has(group.id))
        strip.classList.toggle('is-off', off)
      })
      return { id, strip, playing, off: () => strip.classList.contains('is-off') }
    })
    return { id: group.id, block, all, channels }
  })

  const filesPane = el('div', 'mx-pane mx-files', body)
  const files = createFilesUi(filesPane, live)
  const insidePane = el('div', 'mx-pane', body)
  const reverbPane = el('div', 'mx-pane', body)

  /** A sideways slider with its value beside it; double-click for `neutral`. */
  function slider(parent: Element, label: string, min: number, max: number, step: number, read: () => number, write: (v: number) => void, text: (v: number) => string, neutral: number) {
    const wrap = el('label', 'mx-set', parent)
    const input = el('input', '', wrap)
    input.type = 'range'
    input.min = String(min)
    input.max = String(max)
    input.step = String(step)
    input.title = `${label}; double-click for ${text(neutral)}`
    input.setAttribute('aria-label', label)
    const value = el('b', '', wrap)
    input.addEventListener('input', () => write(Number(input.value)))
    input.addEventListener('pointerup', () => input.blur())
    input.addEventListener('dblclick', () => write(neutral))
    painters.push(() => {
      input.value = String(read())
      value.textContent = text(read())
    })
  }
  const put = (path: string, value: number | boolean) => void updateConfig('soundMix', { [path]: value })
  const percent = (v: number) => `${Math.round(v * 100)}%`
  /** The muffle's slider goes by ratios, 100 Hz to 20 kHz. */
  const hz = (at: number) => Math.round((100 * 200 ** at) / 10) * 10

  const table = el('div', 'mx-table', insidePane)
  for (const title of ['Inside the train', 'Volume (dB)', 'Muffle (low-pass)', 'Lifted by open doors']) el('span', 'mx-label', table, title)
  for (const group of DESK) {
    el('span', 'mx-table-name', table, group.name).style.setProperty('--group', group.color)
    const get = () => getConfig('soundMix').interior[group.id]
    const path = `interior.${group.id}`
    slider(table, `${group.name} volume inside`, MIN_DB, MAX_DB, 0.5, () => get().db, (v) => put(`${path}.db`, v), readDb, 0)
    slider(table, `${group.name} muffle inside`, 0, 1, 0.001, () => Math.log(get().muffle / 100) / Math.log(200), (v) => put(`${path}.muffle`, hz(v)),
      (at) => (hz(at) >= 20000 ? 'none' : hz(at) >= 1000 ? `${(hz(at) / 1000).toFixed(1)} kHz` : `${hz(at)} Hz`), 1)
    slider(table, `${group.name} lifted by open doors`, 0, 1, 0.01, () => get().open, (v) => put(`${path}.open`, v), percent, 0.7)
  }

  const reverb = el('div', 'mx-table mx-reverb', reverbPane)
  const on = check(el('div', 'mx-wide', reverb), 'Station reverb on (train, doors and station groups)', false, (value) => put('stationReverb.on', value))
  painters.push(() => {
    on.checked = getConfig('soundMix').stationReverb.on
  })
  const zoneStatus = el('div', 'mx-wide mx-status', reverb)
  for (const [key, label, min, max, step, text] of [
    ['amount', 'Amount', 0, 1.5, 0.01, percent],
    ['decay', 'Decay', 0.3, 3, 0.05, (v: number) => `${v.toFixed(2)} s`],
    ['preDelay', 'Pre-delay', 0, 80, 1, (v: number) => `${v} ms`],
    ['damping', 'Damping (highs above)', 500, 16000, 100, (v: number) => `${(v / 1000).toFixed(1)} kHz`],
    ['fade', 'Zone fade', 0, 30, 0.5, (v: number) => `${v} m`],
    ['inside', 'Heard in the closed train', 0, 1, 0.01, percent],
  ] as const) {
    el('span', '', reverb, label)
    slider(reverb, label, min, max, step, () => getConfig('soundMix').stationReverb[key], (v) => put(`stationReverb.${key}`, v), text, CONFIG_SCHEMAS.soundMix.defaults.stationReverb[key])
  }

  function refresh() {
    for (const paint of painters) paint()
    for (const { id, node } of tabs) node.setAttribute('aria-pressed', String(tab === id))
    side.hidden = master.hidden = scroll.hidden = tab !== 'levels'
    filesPane.hidden = tab !== 'files'
    insidePane.hidden = tab !== 'inside'
    reverbPane.hidden = tab !== 'reverb'
    for (const [id, node] of rows) node.classList.toggle('is-picked', view.group === id)
    for (const { id, block } of blocks) block.classList.toggle('is-filtered', view.group !== null && view.group !== id)
    unsolo.disabled = !desk.solo.size
    save.dataset.dirty = isDirty('soundMix') ? '1' : '0'
  }

  const strips = new Map(blocks.flatMap((block) => block.channels.map((channel) => [channel.id, channel] as const)))
  let listed = 0
  /** Which files sound now, five times a second. */
  function nowPlaying() {
    if (performance.now() - listed < 200) return
    listed = performance.now()
    files.update((id) => !strips.get(id)!.off() && desk.level(id).active, view.playing)
    for (const [id, { playing }] of strips) {
      const names = files.playing(id)
      const text = names.length ? `${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}` : ''
      if (playing.textContent !== text) playing.textContent = text
      playing.title = names.join('\n')
    }
  }

  let frame = 0
  function draw() {
    frame = requestAnimationFrame(draw)
    if (inside) {
      const now = inside.status()
      if (status.textContent !== now) status.textContent = now
      status.classList.toggle('is-inside', now.startsWith('INSIDE'))
      const zone = inside.reverbStatus()
      if (zoneStatus.textContent !== zone) zoneStatus.textContent = zone
    }
    // Kept up with the mixer shut too, for the markers' tooltips.
    nowPlaying()
    if (!view.open) return
    for (const meter of meters) {
      const level = desk.level(meter.id)
      ;[level.left, level.right].forEach((peak, i) => {
        // Falls back slowly, so that a short sound can be seen.
        const now = Math.max(place(gainToDb(peak)), meter.shown[i] - 0.012)
        if (Math.abs(now - meter.shown[i]) < 0.004) return
        meter.shown[i] = now
        meter.covers[i].style.transform = `scaleY(${1 - now})`
      })
      meter.strip.classList.toggle('is-live', level.active)
    }
    for (const { block, all, channels } of blocks) {
      let any = false
      for (const { id, strip } of channels) {
        const quiet = view.playing && !desk.level(id).active
        strip.classList.toggle('is-quiet', quiet)
        any ||= !quiet
      }
      all.classList.toggle('is-quiet', !any)
      block.classList.toggle('is-silent', !any)
    }
  }

  const unsubscribe = subscribe('soundMix', refresh)
  const resize = new ResizeObserver(size)
  resize.observe(host)
  size()
  refresh()
  draw()

  return {
    /** The names of a channel's files sounding now. */
    playing: files.playing,
    dispose() {
      files.dispose()
      cancelAnimationFrame(frame)
      unsubscribe()
      resize.disconnect()
      root.remove()
      host.classList.remove('has-mixer')
      host.style.removeProperty('--mixer-h')
    },
  }
}
