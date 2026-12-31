/**
 * The Sound Mix panel's train (sound-train.ts, with its levels from soundMix) heard on a train that
 * moves through the Soundscape's loop. The listener is given in the train's own frame: x to the side,
 * y as in sound-space, z back from the front.
 */
import type * as T from 'three'
import type { ChannelId } from '../../../src/sound/channels'
import { createClips, THUMP_CLIP } from '../../../src/sound/clips'
import { createExterior } from '../../../src/sound/exterior'
import { createWhine } from '../../../src/sound/motor-whine'
import { named, sounding } from '../../../src/sound/now-playing'
import { getConfig } from '../../../src/editor/store'
import { listen, nearness } from './sound-space'
import { createRunning, METAL_SOUNDS, motorStages, SCREECH_LOOP, SURGE_LOOP, TRAIN_LOOPS, trainLoops, type TrainState } from './sound-train'

/** How long the train's layers take to blend in or out when the power changes (about three times this). */
const BLEND = 0.6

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

/** Each of the train's sounds goes to `to` of its mixer channel (channels.ts). */
export async function createTrainSound(ctx: BaseAudioContext, to: (channel: ChannelId) => AudioNode) {
  // The engine's parts are typed for a live context; only what an offline one also has is used.
  const live = ctx as AudioContext
  const buffers = new Map<string, AudioBuffer>()
  await Promise.all(
    [...Object.values(TRAIN_LOOPS), ...Object.values(METAL_SOUNDS), SURGE_LOOP, SCREECH_LOOP].map(async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Missing sound ${url}`)
      buffers.set(url, named(await ctx.decodeAudioData(await response.arrayBuffer()), url))
    }),
  )

  function gain(to: AudioNode, value = 1) {
    const node = ctx.createGain()
    node.gain.value = value
    node.connect(to)
    return node
  }
  function lowpass(to: AudioNode) {
    const node = ctx.createBiquadFilter()
    node.type = 'lowpass'
    node.frequency.value = 20000
    node.connect(to)
    return node
  }
  // Each channel has its own way out: a muffle for inside the car where it needs one, then how much
  // of it is heard from where the listener is.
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
  // Dips the rumble's middle outside; flat inside.
  const dip = ctx.createBiquadFilter()
  dip.type = 'peaking'
  dip.frequency.value = 230
  dip.Q.value = 0.8
  dip.gain.value = 0
  dip.connect(rumble)
  // The car's own roof units.
  const aircon = path('aircon', 'roof')

  function loop(url: string, to: AudioNode) {
    const source = ctx.createBufferSource()
    source.buffer = buffers.get(url)!
    source.loop = true
    source.connect(to)
    source.start(0, Math.random() * source.buffer.duration)
    return source
  }
  const loops = Object.entries(TRAIN_LOOPS).map(([id, url]) => {
    const level = gain({ aircon, rumble: dip, growl, motors }[loopChannel(id)], 0)
    return { id, level, source: loop(url, level) }
  })
  /** Loops that fade in and out as the power level calls for them: the "TOUU" and the screech. */
  function held(url: string, to: AudioNode, attack: number, release: number) {
    const level = gain(to)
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
  // The doors and the thump are heard the same anywhere along the train; the adapter's level is all.
  const clips = createClips(live, to('doors'), { platform: to('beeps'), thump: to('thump') })
  const ramp = (param: AudioParam, value: number, seconds = 0.08) => param.setTargetAtTime(value, ctx.currentTime, seconds)

  /** `local` is the camera in the train's frame; `open` how far the doors are, 0 to 1. */
  function update(state: TrainState, local: T.Vector3, open: number) {
    const mix = getConfig('soundMix')
    const heard = listen(local)
    const leak = mix.inside.doorsOpen * open
    const outside: Partial<Record<string, number>> = mix.outside
    const within = (id: 'motors' | 'rumble' | 'rolling' | 'rattle' | 'mechanical' | 'joints' | 'hum' | 'aircon' | 'wind' | 'whoosh' | 'pantograph') =>
      heard.inside ? mix.inside[id] : (outside[id] ?? 1)
    whine.set(state.train ? state.speed : 0, state.notch, heard.inside ? 0 : mix.outside.whine, closing(local))
    ramp(dip.gain, heard.inside ? 0 : mix.outside.rumbleDip)
    exterior.set(
      state.train ? state.speed : 0,
      // The rumble is from its recorded loops here; the made layer is for the game.
      0,
      heard.inside ? 0 : mix.outside.ring,
      closing(local),
    )
    screech.set(state.notch === -8 && state.speed > 3)
    const stages = motorStages(state)
    fourth.set(stages.fourth > 0 && (state.notch > 0 || state.speed > 4))
    ramp(fourth.source.playbackRate, 0.88 + 0.18 * Math.min(1, state.speed / 70))
    ramp(fourth.level, 2 * stages.fourth * mix.train.p4 * (heard.inside ? mix.inside.motors : mix.outside.surge))
    ramp(screech.level, heard.inside ? mix.inside.motors : 1)
    if (stages.fourth > 0 && (state.notch > 0 || state.speed > 4)) sounding(SURGE_LOOP, ctx.currentTime)
    if (state.notch === -8 && state.speed > 3) sounding(SCREECH_LOOP, ctx.currentTime)
    const shaped = trainLoops(state, mix.train)
    for (const { id, level, source } of loops) {
      const channel = loopChannel(id)
      // Inside the car the growl goes by the motors' share.
      const family = channel === 'growl' ? 'motors' : channel
      ramp(level.gain, shaped[id].gain * within(family), BLEND)
      if (shaped[id].gain > 0.02) sounding(source.buffer, ctx.currentTime)
      ramp(source.playbackRate, shaped[id].rate, 0.15)
    }
    for (const filter of muffles) ramp(filter.frequency, heard.inside ? mix.inside.trainMuffle : 20000)
    for (const filter of outers) ramp(filter.frequency, heard.inside ? mix.inside.trainMuffle * (20000 / mix.inside.trainMuffle) ** leak : 20000)
    clips.hear(mix.master * mix.train.doors * (heard.inside ? 1 : heard.track), heard.inside, open, mix.inside.platformBeeps)
    const levels = { ...mix.train }
    for (const id of ['rolling', 'rattle', 'mechanical', 'joints', 'hum', 'wind', 'whoosh', 'pantograph'] as const) levels[id] *= within(id)
    running(state.speed, state.train, levels, nearness(local), Math.min(120, Math.max(0, local.z)))
    for (const { where, level } of outputs) ramp(level.gain, heard[where] * mix.master, 0.15)
    return heard
  }

  /** How far the listener is ahead of the train's middle, as a share of the way to it. */
  const closing = (local: T.Vector3) => {
    const ahead = 60 - local.z
    return ahead / Math.hypot(local.x, local.y - 11, ahead || 1)
  }

  return {
    update,
    doors: (opening: boolean) => clips.doors(opening),
    thump: () => clips.play(THUMP_CLIP),
  }
}
