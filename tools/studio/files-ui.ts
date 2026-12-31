/**
 * The mixer's Files tab: every sound by channel, with a preview button, and which of them sound in
 * the live mix now.
 */
import { CHANNEL_COLOURS, DESK, type ChannelId } from '../../src/sound/channels'
import { isSounding } from '../../src/sound/now-playing'
import { createPreview, listSounds, type SoundFile } from './sound-files'

/** A one-off stays marked this long after it ends, s. */
const HOLD = 1.5

export type LiveMix = {
  /** The audio context's time, or null while paused. */
  time: () => number | null
  toggle: () => void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent: Element, text = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  parent.append(node)
  return node
}
const short = (name: string) => name.replace(/^.*\//, '').replace(/\.\w+$/, '')
const clock = (s: number) => (s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`)

export function createFilesUi(pane: HTMLElement, live: LiveMix) {
  let files: SoundFile[] = []
  let disposed = false
  const rows = new Map<SoundFile, { row: HTMLElement; button: HTMLButtonElement; duration: HTMLElement }>()
  const heads = new Map<ChannelId, HTMLElement>()
  const sections: { head: HTMLElement; files: SoundFile[] }[] = []
  /** What sounds in the live mix now, by channel. */
  let sounding = new Map<ChannelId, SoundFile[]>()

  const bar = el('div', 'mx-files-bar', pane)
  const mix = el('button', 'mx-btn', bar)
  mix.type = 'button'
  mix.addEventListener('click', () => {
    live.toggle()
    mix.blur()
  })
  el('span', 'mx-label', bar, 'A preview plays the file by itself, past distance, faders, mute and solo. Green: sounding in the mix now.')

  const preview = createPreview(() => {
    for (const [file, { button, row }] of rows) {
      const on = preview.playing() === file.key
      button.textContent = on ? '■' : '▶'
      row.classList.toggle('is-previewing', on)
    }
  })

  const ready = listSounds().then((list) => {
    if (disposed) return
    files = list
    for (const group of DESK)
      for (const [id, name] of group.channels) {
        const own = files.filter((file) => file.channel === id)
        if (!own.length) continue
        const head = el('div', 'mx-files-head', pane, `${group.name} · ${name.replace('-', '')}`)
        head.style.setProperty('--source', CHANNEL_COLOURS[id])
        heads.set(id, head)
        sections.push({ head, files: own })
        for (const file of own) {
          const row = el('div', 'mx-file', pane)
          row.dataset.key = file.key
          const button = el('button', 'mx-play', row, '▶')
          button.type = 'button'
          button.title = 'Play or stop'
          button.addEventListener('click', () => {
            void preview.toggle(file)
            button.blur()
          })
          el('span', 'mx-file-name', row, file.name)
          el('span', 'mx-label', row, file.note)
          if (file.make) el('span', 'mx-made', row, 'made in code')
          rows.set(file, { row, button, duration: el('span', 'mx-duration', row) })
        }
      }
  })

  let measured = false
  /** Reads the recordings' lengths, the first time the tab is shown. */
  async function measure() {
    if (measured) return
    measured = true
    await ready
    const decoder = new OfflineAudioContext(1, 1, 22050)
    for (const [file, { duration }] of rows) {
      if (disposed) return
      if (file.make) continue
      try {
        const response = await fetch(file.key)
        duration.textContent = clock((await decoder.decodeAudioData(await response.arrayBuffer())).duration)
      } catch {
        duration.textContent = 'missing'
      }
    }
  }

  return {
    /** Call a few times a second. `audible` says whether the desk lets a channel be heard. */
    update(audible: (channel: ChannelId) => boolean, onlyPlaying: boolean) {
      const time = live.time()
      mix.textContent = time === null ? 'Start the mix' : 'Pause the mix'
      sounding = new Map()
      const lit = new Set<SoundFile>()
      if (time !== null)
        for (const file of files) {
          if (!isSounding(file.key, time, HOLD) || !audible(file.channel)) continue
          lit.add(file)
          const list = sounding.get(file.channel)
          if (list) list.push(file)
          else sounding.set(file.channel, [file])
        }
      for (const [file, { row }] of rows) {
        row.classList.toggle('is-sounding', lit.has(file))
        row.hidden = onlyPlaying && !lit.has(file) && preview.playing() !== file.key
      }
      for (const section of sections) section.head.hidden = onlyPlaying && section.files.every((file) => rows.get(file)!.row.hidden)
    },
    /** The names of a channel's files sounding now. */
    playing: (channel: ChannelId) => (sounding.get(channel) ?? []).map((file) => (file.make ? `${file.name} (code)` : short(file.name))),
    show() {
      void measure()
    },
    jump(channel: ChannelId) {
      void measure()
      void ready.then(() => heads.get(channel)?.scrollIntoView({ block: 'start' }))
    },
    dispose() {
      disposed = true
      preview.stop()
    },
  }
}
