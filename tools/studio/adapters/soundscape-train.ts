/**
 * The Sound Mix panel's train (sound-train.ts, with its levels from soundMix) heard on a train that
 * moves through the Soundscape's loop. The listener is given in the train's own frame: x to the side,
 * y as in sound-space, z back from the front.
 */
import type * as T from 'three'
import { createClips, THUMP_CLIP } from '../../../src/sound/clips'
import { getConfig } from '../../../src/editor/store'
import { listen, nearness } from './sound-space'
import { createRunning, METAL_SOUNDS, motorStages, SCREECH_LOOP, SURGE_LOOP, TRAIN_LOOPS, trainLoops, type TrainState } from './sound-train'

/** How long the train's layers take to blend in or out when the power changes (about three times this). */
const BLEND = 0.6

export async function createTrainSound(ctx: BaseAudioContext, output: AudioNode) {
  // The engine's parts are typed for a live context; only what an offline one also has is used.
  const live = ctx as AudioContext
  const buffers = new Map<string, AudioBuffer>()
  await Promise.all(
    [...Object.values(TRAIN_LOOPS), ...Object.values(METAL_SOUNDS), SURGE_LOOP, SCREECH_LOOP].map(async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Missing sound ${url}`)
      buffers.set(url, await ctx.decodeAudioData(await response.arrayBuffer()))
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
  const master = gain(output, 0)
  const heardTrack = gain(master)
  const heardRoof = gain(master)
  // Sounds from outside the car's own body, muffled for a listener inside it.
  const outer = lowpass(master)
  const heardPass = gain(outer)
  const heardCollector = gain(outer)
  const heardFan = gain(master)
  const heardWind = gain(outer)
  const heardDeck = gain(master)
  const trainMuffle = lowpass(heardTrack)
  const rumbleMuffle = lowpass(heardDeck)

  function loop(url: string, to: AudioNode) {
    const source = ctx.createBufferSource()
    source.buffer = buffers.get(url)!
    source.loop = true
    source.connect(to)
    source.start(0, Math.random() * source.buffer.duration)
    return source
  }
  const loops = Object.entries(TRAIN_LOOPS).map(([id, url]) => {
    const level = gain(id === 'aircon' ? heardRoof : id.startsWith('rumble') ? rumbleMuffle : trainMuffle, 0)
    return { id, level, source: loop(url, level) }
  })
  /** Loops that fade in and out as the power level calls for them: the "TOUU" and the screech. */
  function held(url: string, attack: number, release: number) {
    const level = gain(trainMuffle)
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
  const fourth = held(SURGE_LOOP, 0.7, 0.8)
  const screech = held(SCREECH_LOOP, 0.08, 0.15)
  const running = createRunning(live, { track: trainMuffle, wind: heardWind, pass: heardPass, hum: heardRoof, fan: heardFan, collector: heardCollector }, {
    air: buffers.get(METAL_SOUNDS.air)!,
    buffet: buffers.get(METAL_SOUNDS.buffet)!,
    rattle: buffers.get(METAL_SOUNDS.rattle)!,
    bogie: buffers.get(METAL_SOUNDS.bogie)!,
    joints: [METAL_SOUNDS.joint1, METAL_SOUNDS.joint2, METAL_SOUNDS.joint3, METAL_SOUNDS.joint4].map((url) => buffers.get(url)!),
    whooshes: [METAL_SOUNDS.whoosh1, METAL_SOUNDS.whoosh2, METAL_SOUNDS.whoosh3, METAL_SOUNDS.whoosh4].map((url) => buffers.get(url)!),
  })
  const clips = createClips(live, master)
  const ramp = (param: AudioParam, value: number, seconds = 0.08) => param.setTargetAtTime(value, ctx.currentTime, seconds)

  /** `local` is the camera in the train's frame; `open` how far the doors are, 0 to 1. */
  function update(state: TrainState, local: T.Vector3, open: number) {
    const mix = getConfig('soundMix')
    const heard = listen(local)
    const leak = mix.inside.doorsOpen * open
    const within = (id: 'motors' | 'rumble' | 'rolling' | 'rattle' | 'mechanical' | 'joints' | 'hum' | 'aircon' | 'wind' | 'whoosh' | 'pantograph') =>
      heard.inside ? mix.inside[id] : 1
    screech.set(state.notch === -8 && state.speed > 3)
    const stages = motorStages(state)
    fourth.set(stages.fourth > 0 && (state.notch > 0 || state.speed > 4))
    ramp(fourth.source.playbackRate, 0.88 + 0.18 * Math.min(1, state.speed / 70))
    ramp(fourth.level, 2 * stages.fourth * mix.train.p4 * within('motors'))
    ramp(screech.level, within('motors'))
    const shaped = trainLoops(state, mix.train)
    for (const { id, level, source } of loops) {
      const family = id === 'aircon' ? 'aircon' : id.startsWith('rumble') ? 'rumble' : 'motors'
      ramp(level.gain, shaped[id].gain * within(family), BLEND)
      ramp(source.playbackRate, shaped[id].rate, 0.15)
    }
    for (const filter of [trainMuffle, rumbleMuffle]) ramp(filter.frequency, heard.inside ? mix.inside.trainMuffle : 20000)
    ramp(outer.frequency, heard.inside ? mix.inside.trainMuffle * (20000 / mix.inside.trainMuffle) ** leak : 20000)
    clips.hear(mix.train.doors * (heard.inside ? 1 : heard.track), heard.inside, open, mix.inside.platformBeeps)
    const levels = { ...mix.train }
    for (const id of ['rolling', 'rattle', 'mechanical', 'joints', 'hum', 'wind', 'whoosh', 'pantograph'] as const) levels[id] *= within(id)
    running(state.speed, state.train, levels, nearness(local), Math.min(120, Math.max(0, local.z)))
    const groups = { pass: heardPass, track: heardTrack, collector: heardCollector, roof: heardRoof, fan: heardFan, wind: heardWind, deck: heardDeck }
    for (const [name, node] of Object.entries(groups)) ramp(node.gain, heard[name as keyof typeof groups], 0.15)
    ramp(master.gain, mix.master)
    return heard
  }

  return {
    update,
    doors: (opening: boolean) => clips.doors(opening),
    thump: () => clips.play(THUMP_CLIP),
  }
}
