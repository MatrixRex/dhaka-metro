// Recorded + procedural Dhaka Metro train sound engine, shared by the game (src/audio.ts) and
// the Studio Soundscape / Sound Mix panels. Reads mix.json directly so it has zero editor/dev
// dependencies in production builds.
import { BOGIES } from '../consist.ts'
import type { ChannelId } from './channels.ts'
import { createClips, THUMP_CLIP } from './clips.ts'
import { createExterior } from './exterior.ts'
import { createWhine } from './motor-whine.ts'
import { named, sounding } from './now-playing.ts'
import { DECK, listen, MAST_AT, MAST_GAP, nearness, TRAIN_LENGTH, type Vec3 } from './space.ts'
import mix from './mix.json' with { type: 'json' }

if (import.meta.hot) import.meta.hot.accept('./mix.json', (fresh) => void (fresh && Object.assign(mix, fresh.default)))

/** Speeds in km/h the loops were rendered at. */
const SPEEDS = [22, 35, 50]
/** The motor layers and the pitch of each against the first. `heavy` is the braking growl. */
const LAYERS = { motor: 1, second: 1.5, third: 2, heavy: 0.5 }
/** How long the train's layers take to blend in or out when the power changes (about three times this). */
const BLEND = 0.6

export const TRAIN_LOOPS: Record<string, string> = {
  ...Object.fromEntries(
    SPEEDS.flatMap((v) => [
      ...Object.keys(LAYERS).map((layer) => [`${layer}-${v}`, `/audio/train/motor-${v}.ogg`]),
      [`growl-${v}`, `/audio/train/growl-${v}.ogg`],
      [`rumble-${v}`, `/audio/train/rumble-${v}.ogg`],
    ]),
  ),
  aircon: '/audio/train/aircon.ogg',
}
export const SURGE_LOOP = '/audio/train/surge.ogg'
export const SCREECH_LOOP = '/audio/train/screech.ogg'

/** The generated wind and metal sounds that createRunning plays. */
export const METAL_SOUNDS = {
  rolling: '/audio/train/wheels.ogg',
  air: '/audio/train/wind-air.ogg',
  buffet: '/audio/train/wind-buffet.ogg',
  rattle: '/audio/train/rattle.ogg',
  bogie: '/audio/train/bogie.ogg',
  joint1: '/audio/train/joint-1.ogg',
  joint2: '/audio/train/joint-2.ogg',
  joint3: '/audio/train/joint-3.ogg',
  joint4: '/audio/train/joint-4.ogg',
  whoosh1: '/audio/train/whoosh-1.ogg',
  whoosh2: '/audio/train/whoosh-2.ogg',
  whoosh3: '/audio/train/whoosh-3.ogg',
  whoosh4: '/audio/train/whoosh-4.ogg',
}

const loopChannel = (id: string) =>
  id === 'aircon' ? 'aircon' : id.startsWith('rumble') ? 'rumble' : id.startsWith('growl') ? 'growl' : 'motors'
const METAL_CHANNEL: Record<keyof typeof METAL_SOUNDS, ChannelId> = {
  rolling: 'rolling', air: 'wind', buffet: 'wind', rattle: 'rattle', bogie: 'bogies',
  joint1: 'joints', joint2: 'joints', joint3: 'joints', joint4: 'joints',
  whoosh1: 'whoosh', whoosh2: 'whoosh', whoosh3: 'whoosh', whoosh4: 'whoosh',
}
/** The recordings this train plays, and the channel of each. */
export const TRAIN_FILES: (readonly [url: string, channel: ChannelId])[] = [
  ...Object.entries(TRAIN_LOOPS).map(([id, url]) => [url, loopChannel(id)] as const),
  [SURGE_LOOP, 'surge'],
  [SCREECH_LOOP, 'screech'],
  ...Object.entries(METAL_SOUNDS).map(([id, url]) => [url, METAL_CHANNEL[id as keyof typeof METAL_SOUNDS]] as const),
]

/** The first motor layer's level against its loop, to go with the growl (tools/audio/train-loops.py). */
const MOTOR_WITH_GROWL = 1.064
/** The first motor layer's volume when no power or brake is on. */
const HUM = 0.16

export type TrainState = {
  train: boolean
  speed: number
  notch: number
  inside: boolean
  oldNoise: boolean
  /** Optional chainage in metres so rail joints lock 1:1 with the track in the game. */
  position?: number
}

export function motorStages({ train, speed, notch }: TrainState) {
  const level = train ? Math.abs(notch) : 0
  const cruise = train && notch === 0 ? Math.min(1, speed / 30) : 0
  return {
    motor: level >= 1 ? 0.7 : train ? HUM + (0.6 - HUM) * cruise : 0,
    second: level >= 2 ? 0.5 : 0.2 * cruise,
    third: level >= 3 ? 0.4 : 0,
    fourth: level >= 4 ? 0.3 : 0,
    heavy: train && notch < 0 ? 0.5 + 0.1 * Math.min(4, level) : 0,
  }
}

export function trainLoops(state: TrainState, level: { p1: number; p2: number; p3: number; rumble: number; aircon: number }) {
  const { train, speed, notch, inside } = state
  const on = train ? 1 : 0
  const stages = motorStages(state)
  const rolling = on * Math.sin(Math.min(1, speed / 12) * (Math.PI / 2))
  const braking = notch < 0 ? Math.min(1, speed / 10) : 1
  const gains = {
    motor: (on * HUM + (stages.motor - on * HUM) * braking) * level.p1,
    second: stages.second * braking * level.p2,
    third: stages.third * braking * level.p3,
    heavy: stages.heavy * braking * level.p1,
  }
  const weightOfRumble = level.rumble * (0.6 + 0.4 * Math.min(1, speed / 50)) * (notch < 0 ? 1 + 0.12 * Math.min(4, -notch) : 1)
  const out: Record<string, { gain: number; rate: number }> = { aircon: { gain: on * level.aircon * (inside ? 1 : 0.5), rate: 1 } }
  const slowest = SPEEDS[0]
  const pitchSpeed = speed < slowest ? 10 + speed * (1 - 10 / slowest) : speed
  SPEEDS.forEach((v, i) => {
    const below = SPEEDS[i - 1]
    const above = SPEEDS[i + 1]
    let t = 1
    if (speed < v && below !== undefined) t = Math.max(0, (speed - below) / (v - below))
    else if (speed > v && above !== undefined) t = Math.max(0, (above - speed) / (above - v))
    const weight = Math.sin(t * (Math.PI / 2))
    const rate = Math.min(1.7, pitchSpeed / v)
    for (const [layer, pitch] of Object.entries(LAYERS)) {
      out[`${layer}-${v}`] = { gain: weight * gains[layer as keyof typeof LAYERS], rate: rate * pitch }
    }
    out[`growl-${v}`] = { gain: weight * gains.motor, rate }
    out[`motor-${v}`].gain *= MOTOR_WITH_GROWL
    out[`rumble-${v}`] = { gain: rolling * weight * weightOfRumble, rate: Math.sqrt(rate) }
  })
  return out
}

type RunningSounds = { rolling: AudioBuffer; air: AudioBuffer; buffet: AudioBuffer; rattle: AudioBuffer; bogie: AudioBuffer; joints: AudioBuffer[]; whooshes: AudioBuffer[] }
type RunningLevels = { rolling: number; rattle: number; wind: number; hum: number; mechanical: number; pantograph: number; joints: number; fan: number; whoosh: number }

function onsets(buffer: AudioBuffer) {
  const data = buffer.getChannelData(0)
  const step = Math.floor(buffer.sampleRate / 100)
  const loud: number[] = []
  for (let at = 0; at + step <= data.length; at += step) {
    let sum = 0
    for (let i = at; i < at + step; i++) sum += data[i] ** 2
    loud.push(Math.sqrt(sum / step))
  }
  const usual = [...loud].sort((a, b) => a - b)[loud.length >> 1]
  const found: number[] = []
  let held = 0
  for (let i = 8; i < loud.length - 50; i++) {
    const before = loud.slice(i - 8, i).reduce((a, b) => a + b, 0) / 8
    if (i >= held && loud[i] > usual * 1.3 && loud[i] > before * 1.5) {
      found.push((i - 1) / 100)
      held = i + 12
    }
  }
  return found.length ? found : [0]
}

export function createRunning(
  ctx: AudioContext,
  out: Record<'track' | 'wind' | 'pass' | 'hum' | 'fan' | 'collector', AudioNode> & Partial<Record<'rolling' | 'joints' | 'mechanical' | 'rattle', AudioNode>>,
  sounds: RunningSounds,
) {
  const rate = ctx.sampleRate
  function play(seconds: number, fill: (data: Float32Array) => void) {
    const buffer = ctx.createBuffer(1, seconds * rate, rate)
    fill(buffer.getChannelData(0))
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.start()
    return source
  }
  function filter(type: BiquadFilterType, frequency: number, q = 0.7) {
    const node = ctx.createBiquadFilter()
    node.type = type
    node.frequency.value = frequency
    node.Q.value = q
    return node
  }
  function volume(to: AudioNode) {
    const node = ctx.createGain()
    node.gain.value = 0
    node.connect(to)
    return node
  }

  const white = play(11, (data) => {
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  })
  const wheels = volume(out.rolling ?? out.track)
  const rail = ctx.createBufferSource()
  rail.buffer = sounds.rolling
  rail.loop = true
  rail.connect(wheels)
  rail.start(0, Math.random() * sounds.rolling.duration)

  const wind = volume(out.wind)
  const air = ctx.createBufferSource()
  air.buffer = sounds.air
  air.loop = true
  air.connect(wind)
  air.start(0, Math.random() * sounds.air.duration)
  const buffet = volume(out.wind)
  let nextPiece = 0
  function mixBuffet() {
    if (nextPiece > ctx.currentTime + 0.5) return
    const start = Math.max(nextPiece, ctx.currentTime)
    const length = 3 + Math.random() * 4
    const source = ctx.createBufferSource()
    source.buffer = sounds.buffet
    source.loop = true
    const fade = ctx.createGain()
    const strength = 0.3 + Math.random() * 0.9
    fade.gain.setValueAtTime(0, start)
    fade.gain.linearRampToValueAtTime(strength, start + 1.2)
    fade.gain.setValueAtTime(strength, start + length)
    fade.gain.linearRampToValueAtTime(0, start + length + 1.2)
    source.connect(fade).connect(buffet)
    source.start(start, Math.random() * sounds.buffet.duration)
    source.stop(start + length + 1.2)
    source.onended = () => fade.disconnect()
    nextPiece = start + length
  }

  const whooshRate = (speed: number) => Math.min(1.5, Math.max(0.85, 0.8 + speed / 110))
  function whoosh(speed: number, loud: number) {
    const source = ctx.createBufferSource()
    source.buffer = sounds.whooshes[Math.floor(Math.random() * sounds.whooshes.length)]
    source.playbackRate.value = whooshRate(speed)
    const level = ctx.createGain()
    level.gain.value = loud
    source.connect(level).connect(out.pass)
    source.start()
    if (loud > 0) sounding(source.buffer, ctx.currentTime, ctx.currentTime + source.buffer!.duration / source.playbackRate.value)
    source.onended = () => level.disconnect()
  }

  function loop(buffer: AudioBuffer, to: AudioNode) {
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(to)
    source.start(0, Math.random() * buffer.duration)
    return source
  }

  const AXLES = [0, 1, 2, 3, 4, 5].flatMap((car) => BOGIES.flatMap((bogie) => [-1.1, 1.1].map((side) => car * 20 + bogie + side)))
  let travelled = 0
  let last = ctx.currentTime
  let lastPos: number | undefined
  function crossJoints(speed: number, loud: number, near: (z: number) => number, position?: number) {
    const before = position !== undefined && lastPos !== undefined ? lastPos : travelled
    if (position !== undefined) {
      travelled = position
      lastPos = position
    } else {
      travelled += (speed / 3.6) * Math.min(0.25, ctx.currentTime - last)
    }
    last = ctx.currentTime
    if (Math.abs(travelled - before) > 10) return before
    for (const axle of AXLES) {
      if (Math.floor((before - axle) / 25) === Math.floor((travelled - axle) / 25)) continue
      const n = near(axle)
      if (n < 0.03) continue
      const source = ctx.createBufferSource()
      source.buffer = sounds.joints[Math.floor(Math.random() * sounds.joints.length)]
      source.playbackRate.value = 0.92 + Math.random() * 0.16
      const level = ctx.createGain()
      level.gain.value = loud * n * 0.8 * (0.15 + 0.85 * Math.min(1, speed / 70))
      source.connect(level).connect(out.joints ?? out.track)
      source.start()
      if (level.gain.value > 0) sounding(source.buffer, ctx.currentTime, ctx.currentTime + source.buffer!.duration)
    }
    return before
  }

  function blows(buffer: AudioBuffer, to = out.track) {
    const bed = volume(to)
    const source = loop(buffer, bed)
    const hits = volume(to)
    const starts = onsets(buffer)
    const targets = new WeakMap<AudioParam, number>()
    const setTarget = (param: AudioParam, value: number, now: number) => {
      const prev = targets.get(param)
      if (prev !== undefined && (prev === value || Math.abs(prev - value) < 1e-4)) return
      targets.set(param, value)
      param.setTargetAtTime(value, now, 0.1)
    }
    let next = 0
    return (perSecond: number, level: number, pace: number) => {
      const now = ctx.currentTime
      setTarget(source.playbackRate, pace, now)
      setTarget(bed.gain, level * 0.45, now)
      setTarget(hits.gain, level, now)
      if (level > 0) sounding(buffer, now)
      if (next < now) next = now
      while (perSecond > 0 && level > 0 && next < now + 0.12) {
        const hit = ctx.createBufferSource()
        hit.buffer = buffer
        hit.playbackRate.value = 0.93 + Math.random() * 0.14
        const shape = ctx.createGain()
        const length = 0.16 + Math.random() * 0.18
        shape.gain.setValueAtTime(0, next)
        shape.gain.linearRampToValueAtTime(0.6 + Math.random() * 0.6, next + 0.008)
        shape.gain.setTargetAtTime(0, next + length * 0.5, length * 0.2)
        hit.connect(shape).connect(hits)
        hit.start(next, starts[Math.floor(Math.random() * starts.length)])
        hit.stop(next + length * 1.5)
        hit.onended = () => shape.disconnect()
        next += (0.55 + Math.random() * 0.9) / perSecond
      }
    }
  }
  const bogies = blows(sounds.bogie, out.mechanical)
  const chatter = blows(sounds.rattle, out.rattle)

  const grit = play(7, (data) => {
    let hold = 0
    let level = 0
    for (let i = 0; i < data.length; i++) {
      if (i % Math.floor(rate * 0.012) === 0) hold = 0.25 + Math.random() ** 2
      level += (hold - level) * 0.02
      data[i] = (Math.random() * 2 - 1) * level * 0.7
    }
    for (let at = 0; at < data.length; at += Math.floor((0.2 + Math.random() * 1.4) * rate)) {
      const size = 0.5 + Math.random()
      for (let i = 0; i < 0.012 * rate && at + i < data.length; i++) data[at + i] += size * (Math.random() * 2 - 1) * Math.exp(-i / (0.002 * rate))
    }
  })
  const scrape = volume(out.collector)
  grit.connect(filter('bandpass', 3400, 1.2)).connect(scrape)
  const sing = volume(out.collector)
  grit.connect(filter('bandpass', 1250, 6)).connect(sing)

  const roofFan = volume(out.fan)
  const chop = ctx.createGain()
  chop.gain.value = 0.16
  const blades = ctx.createOscillator()
  blades.frequency.value = 38
  const depth = ctx.createGain()
  depth.gain.value = 0.06
  blades.connect(depth).connect(chop.gain)
  blades.start()
  white.connect(filter('bandpass', 850, 0.6)).connect(chop).connect(roofFan)
  const whirr = ctx.createOscillator()
  whirr.type = 'triangle'
  whirr.frequency.value = 228
  const quiet = ctx.createGain()
  quiet.gain.value = 0.025
  whirr.connect(quiet).connect(roofFan)
  whirr.start()

  const machines = volume(out.hum)
  for (const [hz, size] of [[100, 0.5], [200, 1], [400, 0.45]]) {
    const tone = ctx.createOscillator()
    tone.frequency.value = hz
    const gain = ctx.createGain()
    gain.gain.value = size * 0.012
    tone.connect(gain).connect(machines)
    tone.start()
  }
  const fans = ctx.createGain()
  fans.gain.value = 0.012
  white.connect(filter('lowpass', 600)).connect(fans).connect(machines)

  const runTargets = new WeakMap<AudioParam, number>()
  return (speed: number, on: boolean, level: RunningLevels, near: (z: number) => number = () => 0.35, listener = 30, position?: number) => {
    const s = on ? Math.min(1.25, speed / 80) : 0
    const set = (param: AudioParam, value: number) => {
      const prev = runTargets.get(param)
      if (prev !== undefined && (prev === value || Math.abs(prev - value) < 1e-4)) return
      runTargets.set(param, value)
      param.setTargetAtTime(value, ctx.currentTime, 0.1)
    }
    set(wheels.gain, level.rolling * 0.8 * s ** 0.65)
    set(rail.playbackRate, 0.8 + 0.3 * s)
    if (level.rolling * s > 0) sounding(sounds.rolling, ctx.currentTime)
    set(wind.gain, level.wind * 1.15 * s ** 1.5)
    set(air.playbackRate, 0.9 + 0.2 * s)
    set(buffet.gain, level.wind * s ** 2.2)
    if (level.wind * s > 0) {
      sounding(sounds.air, ctx.currentTime)
      sounding(sounds.buffet, ctx.currentTime)
    }
    mixBuffet()
    const before = crossJoints(on ? speed : 0, level.joints, near, position)
    const lead = ((speed / 3.6) * 0.25) / whooshRate(speed)
    const passed = (at: number) => Math.floor((at + lead + MAST_AT - listener) / MAST_GAP)
    if (on && speed > 8 && Math.abs(travelled - before) < 10 && passed(before) !== passed(travelled)) whoosh(speed, level.whoosh * 0.6 * Math.min(1, speed / 70) ** 0.7)
    const moving = Math.min(1, speed / 6) * (on ? 1 : 0)
    bogies(on ? speed && 0.8 + speed / 9 : 0, level.mechanical * moving * (0.3 + 0.3 * s), 0.75 + 0.5 * s)
    chatter(on ? speed && 1.5 + speed / 5 : 0, level.rattle * moving * (0.22 + 0.3 * s), 0.8 + 0.45 * s)
    set(grit.playbackRate, 0.8 + 0.35 * s)
    set(scrape.gain, level.pantograph * moving * (0.35 + 0.48 * s))
    set(sing.gain, level.pantograph * moving * (0.48 + 0.8 * s))
    set(machines.gain, on ? level.hum : 0)
    set(roofFan.gain, on ? level.fan : 0)
    for (const [key, loud] of [
      ['pantograph', level.pantograph * moving],
      ['fan', on ? level.fan : 0],
      ['hum', on ? level.hum : 0],
    ] as const)
      if (loud > 0) sounding(`code:${key}`, ctx.currentTime)
    return travelled
  }
}

/** Loads all recorded train loops and wires them into the mixing desk's channels. */
export async function createTrainSound(
  ctx: BaseAudioContext,
  to: (channel: ChannelId) => AudioNode,
  getMix: () => typeof mix = () => mix,
) {
  const live = ctx as AudioContext
  const buffers = new Map<string, AudioBuffer>()
  const urls = Array.from(new Set([...Object.values(TRAIN_LOOPS), ...Object.values(METAL_SOUNDS), SURGE_LOOP, SCREECH_LOOP]))
  await Promise.all(
    urls.map(async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Missing sound ${url}`)
      buffers.set(url, named(await ctx.decodeAudioData(await response.arrayBuffer()), url))
    }),
  )

  function gain(dest: AudioNode, value = 1) {
    const node = ctx.createGain()
    node.gain.value = value
    node.connect(dest)
    return node
  }
  function lowpass(dest: AudioNode) {
    const node = ctx.createBiquadFilter()
    node.type = 'lowpass'
    node.frequency.value = 20000
    node.connect(dest)
    return node
  }

  type Where = 'track' | 'roof' | 'pass' | 'collector' | 'fan' | 'wind' | 'deck'
  const outputs: { where: Where; level: GainNode }[] = []
  const muffles: BiquadFilterNode[] = []
  const outers: BiquadFilterNode[] = []
  function path(channel: ChannelId, where: Where, filters?: BiquadFilterNode[]) {
    const level = gain(to(channel), 0)
    outputs.push({ where, level })
    if (!filters) return level
    const filter = lowpass(level)
    filters.push(filter)
    return filter
  }
  const motors = path('motors', 'track', muffles)
  const growl = path('growl', 'track', muffles)
  const surge = path('surge', 'track', muffles)
  const brakes = path('screech', 'track', muffles)
  const rumble = path('rumble', 'deck', muffles)
  const dip = ctx.createBiquadFilter()
  dip.type = 'peaking'
  dip.frequency.value = 230
  dip.Q.value = 0.8
  dip.gain.value = 0
  dip.connect(rumble)
  const aircon = path('aircon', 'roof')

  function loop(url: string, dest: AudioNode) {
    const source = ctx.createBufferSource()
    source.buffer = buffers.get(url)!
    source.loop = true
    source.connect(dest)
    source.start(0, Math.random() * source.buffer.duration)
    return source
  }
  const loops = Object.entries(TRAIN_LOOPS).map(([id, url]) => {
    const level = gain({ aircon, rumble: dip, growl, motors }[loopChannel(id)], 0)
    return { id, level, source: loop(url, level) }
  })
  function held(url: string, dest: AudioNode, attack: number, release: number) {
    const level = gain(dest)
    const envelope = gain(level, 0)
    const source = loop(url, envelope)
    let playing = false
    return {
      level: level.gain,
      source,
      set(on: boolean) {
        if (on === playing) return
        playing = on
        envelope.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, on ? attack : release)
      },
    }
  }
  const fourth = held(SURGE_LOOP, surge, 0.7, 0.8)
  const screech = held(SCREECH_LOOP, brakes, 0.08, 0.15)
  const rolling = path('rolling', 'track', muffles)
  const exterior = createExterior(ctx, { rumble: path('rumble', 'deck'), roll: path('rolling', 'track') })
  const whine = createWhine(ctx, path('motors', 'track'))
  const running = createRunning(live, {
    track: rolling,
    joints: path('joints', 'track', muffles),
    mechanical: path('bogies', 'track', muffles),
    rattle: path('rattle', 'track', muffles),
    wind: path('wind', 'wind', outers),
    pass: path('whoosh', 'pass', outers),
    collector: path('pantograph', 'collector', outers),
    hum: path('hum', 'roof'),
    fan: path('fans', 'fan'),
  }, {
    rolling: buffers.get(METAL_SOUNDS.rolling)!,
    air: buffers.get(METAL_SOUNDS.air)!,
    buffet: buffers.get(METAL_SOUNDS.buffet)!,
    rattle: buffers.get(METAL_SOUNDS.rattle)!,
    bogie: buffers.get(METAL_SOUNDS.bogie)!,
    joints: [METAL_SOUNDS.joint1, METAL_SOUNDS.joint2, METAL_SOUNDS.joint3, METAL_SOUNDS.joint4].map((url) => buffers.get(url)!),
    whooshes: [METAL_SOUNDS.whoosh1, METAL_SOUNDS.whoosh2, METAL_SOUNDS.whoosh3, METAL_SOUNDS.whoosh4].map((url) => buffers.get(url)!),
  })
  const clips = createClips(live, to('doors'), { platform: to('beeps'), thump: to('thump') })
  const targets = new WeakMap<AudioParam, number>()
  const ramp = (param: AudioParam, value: number, seconds = 0.08) => {
    const prev = targets.get(param)
    if (prev !== undefined && (prev === value || Math.abs(prev - value) < 1e-4)) return
    targets.set(param, value)
    param.setTargetAtTime(value, ctx.currentTime, seconds)
  }
  const closing = (local: Vec3) => {
    const ahead = TRAIN_LENGTH / 2 - local.z
    return ahead / Math.hypot(local.x, local.y - DECK, ahead || 1)
  }

  function update(state: TrainState, local: Vec3, open: number) {
    const m = getMix()
    const heard = listen(local)
    const leak = m.inside.doorsOpen * open
    const outside: Partial<Record<string, number>> = m.outside
    const within = (id: 'motors' | 'rumble' | 'rolling' | 'rattle' | 'mechanical' | 'joints' | 'hum' | 'aircon' | 'wind' | 'whoosh' | 'pantograph') =>
      heard.inside ? m.inside[id] : (outside[id] ?? 1)
    whine.set(state.train ? state.speed : 0, state.notch, heard.inside ? 0 : m.outside.whine, closing(local))
    ramp(dip.gain, heard.inside ? 0 : m.outside.rumbleDip)
    exterior.set(
      state.train ? state.speed : 0,
      0,
      heard.inside ? 0 : m.outside.ring,
      closing(local),
    )
    screech.set(state.train && state.notch === -8 && state.speed > 3)
    const stages = motorStages(state)
    fourth.set(state.train && stages.fourth > 0 && (state.notch > 0 || state.speed > 4))
    ramp(fourth.source.playbackRate, 0.88 + 0.18 * Math.min(1, state.speed / 70))
    ramp(fourth.level, 2 * stages.fourth * m.train.p4 * (heard.inside ? m.inside.motors : m.outside.surge))
    ramp(screech.level, heard.inside ? m.inside.motors : 1)
    if (state.train && stages.fourth > 0 && (state.notch > 0 || state.speed > 4)) sounding(SURGE_LOOP, ctx.currentTime)
    if (state.train && state.notch === -8 && state.speed > 3) sounding(SCREECH_LOOP, ctx.currentTime)
    const shaped = trainLoops(state, m.train)
    for (const { id, level, source } of loops) {
      const channel = loopChannel(id)
      const family = channel === 'growl' ? 'motors' : channel
      ramp(level.gain, shaped[id].gain * within(family), BLEND)
      if (shaped[id].gain > 0.02) sounding(source.buffer, ctx.currentTime)
      ramp(source.playbackRate, shaped[id].rate, 0.15)
    }
    for (const filter of muffles) ramp(filter.frequency, heard.inside ? m.inside.trainMuffle : 20000)
    for (const filter of outers) ramp(filter.frequency, heard.inside ? m.inside.trainMuffle * (20000 / m.inside.trainMuffle) ** leak : 20000)
    clips.hear(state.train ? m.master * m.train.doors * (heard.inside ? 1 : heard.track) : 0, heard.inside, open, m.inside.platformBeeps)
    const levels = { ...m.train }
    for (const id of ['rolling', 'rattle', 'mechanical', 'joints', 'hum', 'wind', 'whoosh', 'pantograph'] as const) levels[id] *= within(id)
    running(state.speed, state.train, levels, nearness(local), Math.min(TRAIN_LENGTH, Math.max(0, local.z)), state.position)
    for (const { where, level } of outputs) ramp(level.gain, heard[where] * m.master, 0.15)
    return heard
  }

  return {
    update,
    doors: (opening: boolean) => clips.doors(opening),
    thump: () => clips.play(THUMP_CLIP),
  }
}

export type TrainSound = ReturnType<typeof createTrainSound> extends Promise<infer R> ? R : never
