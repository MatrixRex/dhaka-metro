/**
 * Every sound the Soundscape page can play, by mixer channel, taken from the players' own lists: the
 * recordings, and what is made in code. `createPreview` plays one of them by itself, past distance and
 * the desk, but through the normaliser.
 */
import { getConfig } from '../../src/editor/store'
import { stations } from '../../src/sim'
import { channelOfKind, CITY, OTHERS, tyreNoise } from '../../src/sound/ambience'
import { announceUrl, SPEAKER_URL } from '../../src/sound/announcer'
import azanDurations from '../../src/sound/azan-clips.json'
import { URL_OF as azanUrl } from '../../src/sound/azan-player'
import type { ClipName } from '../../src/sound/azan'
import type { ChannelId } from '../../src/sound/channels'
import { DOOR_CLIPS, THUMP_CLIP } from '../../src/sound/clips'
import { hornPattern, playHorn } from '../../src/sound/horns'
import { CUES, sentences } from '../../src/sound/lines'
import { createNormaliser } from '../../src/sound/master'
import { createRunning } from './adapters/sound-train'
import { TRAIN_FILES } from './adapters/soundscape-train'

export type SoundFile = {
  /** A recording's URL, or `code:...` for a sound made in code; what now-playing.ts is told. */
  key: string
  channel: ChannelId
  name: string
  note: string
  /** For a sound made in code: plays it into `to`, and returns its seconds. */
  make?: (ctx: AudioContext, to: AudioNode) => number
}

const HORNS = ['truck', 'bus', 'car', 'bike', 'cng'] as const
const TYRES = [...HORNS, 'rickshaw'] as const
/** The train's sounds with no recording: channel, createRunning's level, name. */
const RUNNING = [
  ['pantograph', 'pantograph', 'Pantograph on the wire'],
  ['fans', 'fan', 'Roof fan'],
  ['hum', 'hum', 'Machine hum'],
] as const
const PREVIEW_SECONDS = 4

function runningSound(key: (typeof RUNNING)[number][1]) {
  return (ctx: AudioContext, to: AudioNode) => {
    // None of its recordings are wanted here.
    const silence = ctx.createBuffer(1, 1, ctx.sampleRate)
    const run = createRunning(ctx, { track: to, wind: to, pass: to, hum: to, fan: to, collector: to }, {
      rolling: silence, air: silence, buffet: silence, rattle: silence, bogie: silence, joints: [silence], whooshes: [silence],
    })
    const levels = { rolling: 0, rattle: 0, wind: 0, hum: 0, mechanical: 0, pantograph: 0, joints: 0, fan: 0, whoosh: 0, [key]: 1 }
    const step = () => run(60, true, levels)
    step()
    const timer = setInterval(() => (ctx.state === 'closed' ? clearInterval(timer) : step()), 100)
    return PREVIEW_SECONDS
  }
}

const made: SoundFile[] = [
  ...HORNS.map((kind): SoundFile => ({
    key: `code:horn-${kind}`,
    channel: 'horns',
    name: `${kind} horn`,
    note: 'blasts, different each time',
    make: (ctx, to) => playHorn(ctx, to, kind, hornPattern(kind, 0.5, Math.floor(Math.random() * 1e9)), 1),
  })),
  ...TYRES.map((kind): SoundFile => ({
    key: `code:tyres-${kind}`,
    channel: kind,
    name: `${kind} tyres`,
    note: 'tyres on the road',
    make(ctx, to) {
      const source = ctx.createBufferSource()
      source.buffer = tyreNoise(ctx)
      source.loop = true
      source.connect(to)
      source.start()
      return PREVIEW_SECONDS
    },
  })),
  ...RUNNING.map(([channel, level, name]): SoundFile => ({ key: `code:${level}`, channel, name, note: 'as at 60 km/h', make: runningSound(level) })),
]

export async function listSounds(): Promise<SoundFile[]> {
  const city: string[] = await fetch(`${CITY}index.json`)
    .then((response) => response.json())
    .catch(() => [])
  const files: SoundFile[] = []
  function add(url: string, channel: ChannelId | undefined, note: string) {
    if (channel && !files.some((f) => f.key === url)) files.push({ key: url, channel, name: url.replace('/audio/', ''), note })
  }
  for (const file of city) {
    const kind = file.replace(/(-\d+)?\.ogg$/, '')
    const channel = channelOfKind(kind)
    add(CITY + file, channel, kind.startsWith('beds/') ? 'background take' : kind.startsWith('engines/') ? 'engine loop' : channel === 'horns' ? `recorded ${kind} horn` : 'one-off')
  }
  for (const [kind, urls] of Object.entries(OTHERS)) for (const url of urls) add(url, channelOfKind(kind), 'background loop')
  for (const [url, channel] of TRAIN_FILES) add(url, channel, 'train')
  add(THUMP_CLIP, 'thump', 'as the train pulls away')
  for (const [name, url] of Object.entries(DOOR_CLIPS))
    add(url, name.startsWith('platform') ? 'beeps' : 'doors', name.toLowerCase().endsWith('open') ? 'doors opening' : 'doors closing')
  for (const { en } of stations)
    for (const cue of CUES)
      for (const side of ['left', 'right'] as const)
        for (const id of sentences([{ cue, station: en }], side).flat()) add(announceUrl(id), 'announce', 'announcement')
  add(SPEAKER_URL, 'announce', 'the speaker’s echo, shaping every announcement')
  for (const clip of Object.keys(azanDurations) as ClipName[]) add(azanUrl(clip), clip === 'fajr' ? 'azanFajr' : 'azanRegular', 'call to prayer')
  return [...files, ...made]
}

/** One preview at a time, in a context of its own, so that it plays with the live mix paused too. */
export function createPreview(onChange: () => void) {
  let current: { key: string; ctx: AudioContext; timer?: ReturnType<typeof setTimeout> } | null = null
  function stop() {
    if (!current) return
    clearTimeout(current.timer)
    void current.ctx.close()
    current = null
    onChange()
  }
  async function toggle(file: SoundFile) {
    const same = current?.key === file.key
    stop()
    if (same) return
    const ctx = new AudioContext()
    const mine: NonNullable<typeof current> = (current = { key: file.key, ctx })
    onChange()
    const normaliser = createNormaliser(ctx, ctx.destination, getConfig('soundMix').normaliser)
    if (file.make) {
      mine.timer = setTimeout(stop, file.make(ctx, normaliser.input) * 1000 + 200)
      return
    }
    try {
      const response = await fetch(file.key)
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
      if (current !== mine) return
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(normaliser.input)
      source.onended = () => current === mine && stop()
      source.start()
    } catch {
      if (current === mine) stop()
    }
  }
  return { toggle, stop, playing: () => current?.key ?? null }
}
