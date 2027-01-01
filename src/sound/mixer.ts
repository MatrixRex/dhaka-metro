// A small mixing desk on Web Audio, with no DOM: channels in groups, each with a fader in dB, mute,
// solo and meters, then a master fader and the output's stereo width and balance.
//
//   channel input -> fader -> group fader -> inside trim -> master fader -> width and balance -> destination
//
// The inside trim (interior.ts) does nothing to a listener outside the train.
//
// The destination is the normaliser's input (master.ts).
import { createInteriorBus, type InteriorSetting } from './interior.ts'

export const MIN_DB = -60
export const MAX_DB = 12
/** A channel with a peak above this, before its fader, is making sound. */
const ACTIVE = 10 ** (-55 / 20)
/** How long after its last sound a channel still counts as playing, ms. */
const HOLD = 3000

export type Strip = { db: number; mute: boolean }
export type MixerState = {
  output: { db: number; width: number; balance: number }
  groups: Record<string, Strip>
  channels: Record<string, Strip>
}
export type MixerGroup = { id: string; channels: readonly (readonly [id: string, name: string])[] }
export type Level = { left: number; right: number; active: boolean }

/** The fader's bottom is silence. */
export const dbToGain = (db: number) => (db <= MIN_DB ? 0 : 10 ** (db / 20))
export const gainToDb = (gain: number) => (gain > 0 ? Math.max(MIN_DB, 20 * Math.log10(gain)) : MIN_DB)

/**
 * A channel's gain before its group's fader. Mute wins over solo. With anything soloed, only soloed
 * channels, and the channels of soloed groups, are heard.
 */
export function channelGain(state: MixerState, solo: ReadonlySet<string>, group: string, channel: string) {
  const strip = state.channels[channel]
  if (strip?.mute || state.groups[group]?.mute) return 0
  if (solo.size && !solo.has(channel) && !solo.has(group)) return 0
  return dbToGain(strip?.db ?? 0)
}

/**
 * How much of each input goes to each output, [left to left, right to left, left to right, right to
 * right]. Width scales the side signal (0 mono, 1 as it is); balance -1 to 1 turns one side down.
 */
export function stereoMatrix(width: number, balance: number): [number, number, number, number] {
  const same = (1 + width) / 2
  const cross = (1 - width) / 2
  const left = 1 - Math.max(0, balance)
  const right = 1 + Math.min(0, balance)
  return [left * same, left * cross, right * cross, right * same]
}

/** `heard`, if given, is what reaches the speakers, for the master's meter. */
export function createMixer(
  ctx: BaseAudioContext,
  destination: AudioNode,
  layout: readonly MixerGroup[],
  heard?: AudioNode,
  options?: { meters?: boolean },
) {
  const withMeters = options?.meters !== false
  function stereo(to?: AudioNode) {
    const node = ctx.createGain()
    node.channelCount = 2
    node.channelCountMode = 'explicit'
    if (to) node.connect(to)
    return node
  }
  function analyser(from: AudioNode, output = 0) {
    const node = ctx.createAnalyser()
    node.fftSize = 2048
    from.connect(node, output)
    return node
  }
  function pair(from: AudioNode) {
    const split = ctx.createChannelSplitter(2)
    from.connect(split)
    return [analyser(split, 0), analyser(split, 1)] as const
  }

  // master -> split -> four gains -> merge -> destination
  const master = stereo()
  const split = ctx.createChannelSplitter(2)
  const merge = ctx.createChannelMerger(2)
  master.connect(split)
  const matrix = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([from, to]) => {
    const node = ctx.createGain()
    node.gain.value = from === to ? 1 : 0
    split.connect(node, from)
    node.connect(merge, 0, to)
    return node
  })
  merge.connect(destination)

  type Meter = { out: readonly [AnalyserNode, AnalyserNode]; before?: AnalyserNode; heard: number; read: number; level: Level }
  const meters = new Map<string, Meter>()
  const meter = (key: string, out: AudioNode, before?: AudioNode) => {
    if (!withMeters) return
    meters.set(key, { out: pair(out), before: before && analyser(before), heard: -Infinity, read: -Infinity, level: { left: 0, right: 0, active: false } })
  }
  meter('master', heard ?? merge)

  const groups = new Map<string, GainNode>()
  const interiors = new Map<string, ReturnType<typeof createInteriorBus>>()
  const inputs = new Map<string, GainNode>()
  const faders = new Map<string, { node: GainNode; group: string }>()
  for (const group of layout) {
    const bus = stereo()
    const interior = createInteriorBus(ctx, bus)
    interior.output.connect(master)
    groups.set(group.id, bus)
    interiors.set(group.id, interior)
    meter(group.id, interior.output)
    for (const [id] of group.channels) {
      const fader = stereo(bus)
      const input = stereo(fader)
      inputs.set(id, input)
      faders.set(id, { node: fader, group: group.id })
      meter(id, fader, input)
    }
  }

  const solo = new Set<string>()
  let state: MixerState | undefined
  const targets = new Map<AudioParam, number>()
  /** A short straight ramp, which ends exactly on its value, so that width 0 is exactly mono. */
  function ramp(param: AudioParam, value: number) {
    if (targets.get(param) === value) return
    targets.set(param, value)
    param.cancelScheduledValues(0)
    if (ctx.state !== 'running') {
      param.value = value
      return
    }
    param.setValueAtTime(param.value, ctx.currentTime)
    param.linearRampToValueAtTime(value, ctx.currentTime + 0.03)
  }
  function apply() {
    if (!state) return
    for (const [id, { node, group }] of faders) ramp(node.gain, channelGain(state, solo, group, id))
    for (const [id, node] of groups) ramp(node.gain, dbToGain(state.groups[id]?.db ?? 0))
    ramp(master.gain, dbToGain(state.output.db))
    stereoMatrix(state.output.width, state.output.balance).forEach((value, i) => ramp(matrix[i].gain, value))
  }

  const samples = new Float32Array(2048)
  function peak(node: AnalyserNode) {
    node.getFloatTimeDomainData(samples)
    let max = 0
    for (let i = 0; i < samples.length; i++) max = Math.max(max, Math.abs(samples[i]))
    return max
  }

  return {
    /** Where a channel's sound is to be connected. */
    input(id: string): AudioNode {
      const node = inputs.get(id)
      if (!node) throw new Error(`No mixer channel ${id}`)
      return node
    },
    /** A group as it goes to the master, to send elsewhere too. */
    group: (id: string): AudioNode => interiors.get(id)!.output,
    /** Where a return such as a reverb comes back, under the master fader. */
    master: master as AudioNode,
    /** Call as the listener gets in or out of the train, or its doors move. */
    interior(settings: Record<string, InteriorSetting>, inside: boolean, doors: number) {
      for (const [id, bus] of interiors) bus.set(settings[id], inside, doors)
    },
    set(next: MixerState) {
      state = next
      apply()
    },
    /** Soloed channels and groups; kept only for this session. */
    solo: solo as ReadonlySet<string>,
    toggleSolo(id: string) {
      if (!solo.delete(id)) solo.add(id)
      apply()
    },
    clearSolo() {
      solo.clear()
      apply()
    },
    /** Peaks of a channel, a group or 'master' after its own fader; read at most once a frame. */
    level(id: string): Level {
      const m = meters.get(id)
      if (!m) return { left: 0, right: 0, active: false }
      const now = performance.now()
      if (now - m.read < 12) return m.level
      m.read = now
      const running = ctx.state === 'running'
      m.level.left = running ? peak(m.out[0]) : 0
      m.level.right = running ? peak(m.out[1]) : 0
      if (running && (m.before ? peak(m.before) : Math.max(m.level.left, m.level.right)) > ACTIVE) m.heard = now
      m.level.active = now - m.heard < HOLD
      return m.level
    },
    dispose() {
      merge.disconnect()
    },
  }
}

export type Mixer = ReturnType<typeof createMixer>
