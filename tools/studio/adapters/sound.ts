/**
 * Sound Mix: try the train, station, street and environment sounds together. The levels live in
 * src/sound/mix.json (save from the panel); busyness, switches and test files are only for this session.
 */
import { buildConfigFolder } from '../../../src/editor/panel'
import { registerLiveHandler } from '../../../src/editor/live'
import { getConfig } from '../../../src/editor/store'
import { createAnnouncer } from '../../../src/sound/announcer'
import { CUES, type Cue } from '../../../src/sound/lines'
import { createNormaliser } from '../../../src/sound/master'
import { createClips, THUMP_CLIP } from '../../../src/sound/clips'
import { createExterior } from '../../../src/sound/exterior'
import { createWhine } from '../../../src/sound/motor-whine'
import { DOOR_TIMING, stations } from '../../../src/sim'
import { createScene, listen, nearness, PRESETS } from './sound-space'
import { createDrive, createRunning, createSynth, METAL_SOUNDS, motorStages, RUN_CLIPS, SCREECH_LOOP, SURGE_LOOP, TRAIN_LOOPS, trainLoops } from './sound-train'
import type { StudioAdapter } from './types'

/** Loops by layer. Station and street go from quiet to busy; environment sounds are separate. */
const LAYERS = {
  station: {
    low: '/audio/crowd/crowd-low.ogg',
    mid: '/audio/crowd/crowd-mid.ogg',
    heavy: '/audio/crowd/crowd-heavy.ogg',
  },
  street: {
    low: '/audio/street/street-low.ogg',
    mid: '/audio/street/street-mid.ogg',
    heavy: '/audio/street/street-heavy.ogg',
  },
  environment: {
    wind: '/audio/environment/wind.ogg',
    birds: '/audio/environment/birds.ogg',
    night: '/audio/environment/night.ogg',
  },
}
type Layer = keyof typeof LAYERS
/** The speed the Depart button stops powering at, and Approach starts from. */
const CRUISE = 70
/** Random mix: each piece is this long, and overlaps the next by FADE seconds. */
const PIECE = [7, 14]
const FADE = 2.5
const FADE_IN = Float32Array.from({ length: 32 }, (_, i) => Math.sin((i / 31) * (Math.PI / 2)))
const FADE_OUT = Float32Array.from(FADE_IN).reverse()

export const adapter: StudioAdapter = {
  id: 'sound',
  label: 'Sound Mix',
  group: 'World & Infra',
  summary: 'Train, station, street and environment sounds, mixed by ear',
  hideGround: false,
  async mount(stage, panel) {
    const scene = await createScene(stage)
    const ctx = new AudioContext()
    const buffers = new Map<string, AudioBuffer>()
    await Promise.all(
      [...Object.values(LAYERS), TRAIN_LOOPS, RUN_CLIPS, METAL_SOUNDS, { surge: SURGE_LOOP, screech: SCREECH_LOOP }]
        .flatMap((layer) => Object.values(layer))
        .map(async (url) => {
          const res = await fetch(url)
          if (!res.ok) throw new Error(`Missing sound ${url}`)
          buffers.set(url, await ctx.decodeAudioData(await res.arrayBuffer()))
        }),
    )

    // sources -> bus -> muffle -> master -> normaliser (src/sound/master.ts) -> speakers, and a meter
    // The station crowd and test sounds also pass through the station's reverb.
    const bus = ctx.createGain()
    const station = ctx.createGain()
    station.connect(bus)
    const muffle = ctx.createBiquadFilter()
    muffle.type = 'lowpass'
    const reverb = ctx.createConvolver()
    // Levelled in impulse() instead, so a Reverb of 1 is as loud as the dry sound.
    reverb.normalize = false
    const wet = ctx.createGain()
    const master = ctx.createGain()
    const meter = ctx.createAnalyser()
    bus.connect(muffle)
    muffle.connect(master)
    station.connect(reverb).connect(wet).connect(bus)
    const normaliser = createNormaliser(ctx, ctx.destination, getConfig('soundMix').normaliser)
    master.connect(normaliser.input)
    normaliser.output.connect(meter)

    function gain(to: AudioNode) {
      const node = ctx.createGain()
      node.connect(to)
      return node
    }
    function loop(buffer: AudioBuffer, to: AudioNode) {
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.connect(to)
      source.start()
      return source
    }

    // Each family of train sound has one volume, set by where the camera is.
    const heardTrack = gain(master)
    const heardRoof = gain(master)
    // Sounds from outside the car's own body, muffled for a listener inside it.
    const outer = ctx.createBiquadFilter()
    outer.type = 'lowpass'
    outer.connect(master)
    const heardPass = gain(outer)
    const heardCollector = gain(outer)
    const heardFan = gain(master)
    const heardWind = gain(outer)
    const heardDeck = gain(master)
    const heardStation = ctx.createGain()
    const heardStreet = ctx.createGain()
    heardStation.connect(station)
    heardStreet.connect(bus)
    const gains = new Map<string, GainNode>()
    const voices: { buffer: AudioBuffer; to: GainNode; next: number; sources: Set<AudioBufferSourceNode> }[] = []
    for (const [layer, sounds] of Object.entries(LAYERS)) {
      for (const [id, url] of Object.entries(sounds)) {
        const node = gain(layer === 'station' ? heardStation : layer === 'street' ? heardStreet : bus)
        node.gain.value = 0
        gains.set(`${layer}.${id}`, node)
        voices.push({ buffer: buffers.get(url)!, to: node, next: 0, sources: new Set() })
      }
    }

    // The train has its own muffle for inside the car, at the same cutoff, and no station reverb.
    const trainMuffle = ctx.createBiquadFilter()
    trainMuffle.type = 'lowpass'
    trainMuffle.connect(heardTrack)
    // The rumble has its own, since it grows near the viaduct and the other train sounds do not.
    const rumbleMuffle = ctx.createBiquadFilter()
    rumbleMuffle.type = 'lowpass'
    rumbleMuffle.connect(heardDeck)
    // Dips the rumble's middle outside; flat inside.
    const dip = ctx.createBiquadFilter()
    dip.type = 'peaking'
    dip.frequency.value = 230
    dip.Q.value = 0.8
    dip.gain.value = 0
    dip.connect(rumbleMuffle)
    const trainSources = new Map<string, AudioBufferSourceNode>()
    for (const [id, url] of Object.entries(TRAIN_LOOPS)) {
      const node = gain(id === 'aircon' ? heardRoof : id.startsWith('rumble') ? dip : trainMuffle)
      node.gain.value = 0
      gains.set(`train.${id}`, node)
      const source = ctx.createBufferSource()
      source.buffer = buffers.get(url)!
      source.loop = true
      source.connect(node)
      source.start(0, Math.random() * source.buffer.duration)
      trainSources.set(id, source)
    }
    // Loops that fade in and out as the power level calls for them: the "TOUU" and the screech.
    function held(url: string, attack: number, release: number) {
      const level = gain(trainMuffle)
      const envelope = gain(level)
      envelope.gain.value = 0
      const source = ctx.createBufferSource()
      source.buffer = buffers.get(url)!
      source.loop = true
      source.connect(envelope)
      source.start()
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
    let screechOff = 0
    let screechTried = false
    /** The screech for a few seconds, from the button. */
    function tryScreech() {
      void ctx.resume()
      screechTried = true
      apply()
      clearTimeout(screechOff)
      screechOff = window.setTimeout(() => {
        screechTried = false
        apply()
      }, 3000)
    }
    const clips = createClips(ctx, master)
    /** The last door button pressed, so that open doors let the outside in as they would in the game. */
    let door = { opening: false, at: -Infinity }
    /** How far the doors are open, 0 to 1. */
    function doorsOpen() {
      const since = ctx.currentTime - door.at
      const moved = (wait: number, time: number) => Math.min(1, Math.max(0, (since - wait) / time))
      return door.opening ? moved(DOOR_TIMING.openWait, DOOR_TIMING.openTime) : 1 - (door.at < 0 ? 1 : moved(DOOR_TIMING.closeWait, DOOR_TIMING.closeTime))
    }
    function moveDoors(opening: boolean) {
      void ctx.resume()
      door = { opening, at: ctx.currentTime }
      clips.doors(opening)
    }
    const announcer = createAnnouncer(ctx, master)
    const synthGain = gain(heardTrack)
    const running = createRunning(ctx, { track: trainMuffle, wind: heardWind, pass: heardPass, hum: heardRoof, fan: heardFan, collector: heardCollector }, {
      rolling: buffers.get(METAL_SOUNDS.rolling)!,
      air: buffers.get(METAL_SOUNDS.air)!,
      buffet: buffers.get(METAL_SOUNDS.buffet)!,
      rattle: buffers.get(METAL_SOUNDS.rattle)!,
      bogie: buffers.get(METAL_SOUNDS.bogie)!,
      joints: [METAL_SOUNDS.joint1, METAL_SOUNDS.joint2, METAL_SOUNDS.joint3, METAL_SOUNDS.joint4].map((url) => buffers.get(url)!),
      whooshes: [METAL_SOUNDS.whoosh1, METAL_SOUNDS.whoosh2, METAL_SOUNDS.whoosh3, METAL_SOUNDS.whoosh4].map((url) => buffers.get(url)!),
    })
    const exterior = createExterior(ctx, { rumble: rumbleMuffle, roll: trainMuffle })
    const whine = createWhine(ctx, trainMuffle)
    const physics = createDrive()
    const synth = createSynth(ctx, synthGain)

    const state = {
      train: true,
      speed: 0,
      notch: 0,
      oldNoise: false,
      stationBusy: 0.5,
      streetBusy: 0.5,
      station: true,
      street: true,
      environment: true,
      wind: true,
      birds: true,
      night: false,
      inside: false,
      camera: true,
      random: true,
    }

    /**
     * Keeps every layer supplied a few seconds ahead. With random mix on, a layer is a chain of
     * cross-faded pieces from random places in its loop, so it does not repeat on a fixed period.
     */
    function schedule() {
      for (const voice of voices) {
        while (voice.next < ctx.currentTime + 3) {
          const start = Math.max(voice.next, ctx.currentTime)
          const source = ctx.createBufferSource()
          source.buffer = voice.buffer
          source.loop = true
          voice.sources.add(source)
          if (!state.random) {
            source.connect(voice.to)
            source.start(start)
            voice.next = Infinity
            continue
          }
          const length = PIECE[0] + Math.random() * (PIECE[1] - PIECE[0])
          const fade = ctx.createGain()
          fade.gain.value = 0
          fade.gain.setValueCurveAtTime(FADE_IN, start, FADE)
          fade.gain.setValueCurveAtTime(FADE_OUT, start + length, FADE)
          source.playbackRate.value = 0.97 + Math.random() * 0.06
          source.connect(fade).connect(voice.to)
          source.start(start, Math.random() * voice.buffer.duration)
          source.stop(start + length + FADE)
          source.onended = () => {
            fade.disconnect()
            voice.sources.delete(source)
          }
          voice.next = start + length
        }
      }
    }

    function restart() {
      for (const voice of voices) {
        for (const source of voice.sources) source.stop()
        voice.sources.clear()
        voice.next = 0
      }
      schedule()
    }
    schedule()
    const timer = setInterval(schedule, 500)

    /** How much of each loop a busyness slider asks for, at equal power. */
    function weights(busyness: number) {
      const x = busyness * 2
      const rise = (t: number) => Math.sin((Math.min(1, Math.max(0, t)) * Math.PI) / 2)
      // Below 0.25 the low loop also fades to silence.
      const present = rise(busyness * 4)
      return { low: rise(1 - x) * present, mid: rise(1 - Math.abs(x - 1)), heavy: rise(x - 1) }
    }

    const ramp = (param: AudioParam, value: number, seconds = 0.08) => param.setTargetAtTime(value, ctx.currentTime, seconds)
    /** How long the train's layers take to blend in or out when the power changes (about three times this). */
    const BLEND = 0.6
    let reverbTime = 0
    function impulse(seconds: number) {
      const buffer = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate)
      for (let c = 0; c < 2; c++) {
        const data = buffer.getChannelData(c)
        let energy = 0
        for (let i = 0; i < data.length; i++) {
          data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3
          energy += data[i] ** 2
        }
        const scale = 1 / Math.sqrt(energy)
        for (let i = 0; i < data.length; i++) data[i] *= scale
      }
      return buffer
    }

    function apply() {
      const mix = getConfig('soundMix')
      const set = (key: string, value: number) => ramp(gains.get(key)!.gain, value)
      // Without the camera, everything is heard evenly, as from a platform.
      const heard = state.camera
        ? listen(stage.camera.position)
        : { inside: false, track: 1, collector: 0, roof: 1, fan: 0, wind: 1, pass: 0.7, deck: 1, station: 1, street: 1 }
      state.inside = heard.inside
      // Open doors let the outside world into the car.
      const open = doorsOpen()
      const leak = mix.inside.doorsOpen * open
      const through = (cutoff: number) => (heard.inside ? cutoff * (20000 / cutoff) ** leak : 20000)
      /** How loud a sound is inside the car, as a share of its level outside. */
      const within = (id: Exclude<keyof typeof mix.inside, 'trainMuffle' | 'outsideMuffle' | 'doorsOpen' | 'platformBeeps'>) => {
        if (!heard.inside) return (mix.outside as Partial<Record<string, number>>)[id] ?? 1
        const share = mix.inside[id]
        return id === 'station' || id === 'street' || id === 'environment' ? share + Math.max(0, 1 - share) * leak : share
      }
      for (const layer of ['station', 'street'] as const) {
        const w = weights(state[`${layer}Busy`])
        for (const id of ['low', 'mid', 'heavy'] as const) set(`${layer}.${id}`, state[layer] ? w[id] * mix[layer][id] : 0)
      }
      for (const id of ['wind', 'birds', 'night'] as const) {
        set(`environment.${id}`, state.environment && state[id] ? mix.environment[id] * within('environment') : 0)
      }
      // Only the emergency brake screeches; ordinary slowing does not.
      screech.set(screechTried || (state.train && state.notch === -8 && state.speed > 3))
      const stages = motorStages(state)
      fourth.set(stages.fourth > 0 && (state.notch > 0 || state.speed > 4))
      // The fourth layer climbs a little with speed, like the others, without leaving its own range.
      ramp(fourth.source.playbackRate, 0.88 + 0.18 * Math.min(1, state.speed / 70))
      ramp(fourth.level, 2 * stages.fourth * mix.train.p4 * (heard.inside ? mix.inside.motors : mix.outside.surge))
      ramp(screech.level, heard.inside ? mix.inside.motors : 1)
      whine.set(state.train ? state.speed : 0, state.notch, heard.inside ? 0 : mix.outside.whine)
      ramp(dip.gain, heard.inside ? 0 : mix.outside.rumbleDip)
      // The rumble is from its recorded loops here; the made layer is for the game.
      exterior.set(state.train ? state.speed : 0, 0, heard.inside ? 0 : mix.outside.ring)
      for (const [id, { gain: level, rate }] of Object.entries(trainLoops(state, mix.train))) {
        const family = id === 'aircon' ? 'aircon' : id.startsWith('rumble') ? 'rumble' : 'motors'
        ramp(gains.get(`train.${id}`)!.gain, level * within(family), BLEND)
        ramp(trainSources.get(id)!.playbackRate, rate, 0.15)
      }
      for (const filter of [trainMuffle, rumbleMuffle]) ramp(filter.frequency, heard.inside ? mix.inside.trainMuffle : 20000)
      ramp(outer.frequency, through(mix.inside.trainMuffle))
      clips.hear(mix.train.doors, heard.inside, open, mix.inside.platformBeeps)
      ramp(synthGain.gain, mix.train.synth * (heard.inside ? mix.inside.motors : 1))
      const levels = { ...mix.train }
      for (const id of ['rolling', 'rattle', 'mechanical', 'joints', 'hum', 'wind', 'whoosh', 'pantograph'] as const) levels[id] *= within(id)
      const travelled = running(
        state.speed,
        state.train,
        levels,
        state.camera ? nearness(stage.camera.position) : undefined,
        // Where along the train the listener is, for the masts going by.
        state.camera ? Math.min(120, Math.max(0, stage.camera.position.z)) : 30,
      )
      scene.travel(travelled)
      const groups = { pass: heardPass, track: heardTrack, collector: heardCollector, roof: heardRoof, fan: heardFan, wind: heardWind, deck: heardDeck, station: heardStation, street: heardStreet }
      for (const [name, node] of Object.entries(groups)) {
        const share = name === 'station' || name === 'street' ? within(name) : 1
        ramp(node.gain, heard[name as keyof typeof groups] * share, 0.15)
      }
      ramp(master.gain, mix.master)
      normaliser.set(mix.normaliser)
      // The same speaker the game uses; without the camera it is heard as from inside.
      announcer.hear(mix.announce, state.camera ? heard.inside : true)
      ramp(muffle.frequency, through(mix.inside.outsideMuffle))
      ramp(wet.gain, mix.space.reverb)
      if (reverbTime !== mix.space.reverbTime) {
        reverbTime = mix.space.reverbTime
        reverb.buffer = impulse(reverbTime)
      }
    }

    /** A short burst of noise, to hear the room's tail on its own. */
    function clap() {
      void ctx.resume()
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.03), ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() - 0.5) * (1 - i / data.length)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(station)
      source.start()
    }

    /** +1 while departing, -1 while arriving, 0 when the power level is set by hand. */
    let drive = 0
    let standing = false
    let shownNotch = 0
    function start(direction: 1 | -1) {
      void ctx.resume()
      drive = direction
      state.speed = direction > 0 ? 0 : CRUISE
      physics.reset(state.speed)
    }
    function run(dt: number) {
      if (ctx.state !== 'running') return
      if (drive > 0) {
        // Gentle away from the platform, then full power, which sets off the surge.
        state.notch = state.speed < 15 ? 2 : 4
        if (state.speed >= CRUISE) [drive, state.notch] = [0, 0]
      } else if (drive < 0) {
        state.notch = -5
      }
      state.speed = physics.step(Math.min(dt, 0.1), state.notch)
      if (!state.speed) standing = true
      else if (standing && state.notch > 0 && state.speed >= getConfig('soundMix').thumpSpeed) {
        standing = false
        if (state.train && state.inside) clips.play(THUMP_CLIP)
      }
      if (drive < 0 && state.speed === 0) [drive, state.notch] = [0, 0]
      apply()
      if (drive || state.notch !== shownNotch) panel.refresh()
      shownNotch = state.notch
    }
    function power(step: number) {
      drive = 0
      state.notch = Math.max(-8, Math.min(4, state.notch + step))
      apply()
      panel.refresh()
    }
    function onKey(event: KeyboardEvent) {
      if (event.target instanceof HTMLInputElement) return
      if (event.key === 'ArrowUp') power(1)
      else if (event.key === 'ArrowDown') power(-1)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)

    let clip: AudioBufferSourceNode | null = null
    function stopClip() {
      clip?.stop()
      clip = null
    }
    function playRun(url: string) {
      void ctx.resume()
      stopClip()
      clip = ctx.createBufferSource()
      clip.buffer = buffers.get(url)!
      clip.connect(trainMuffle)
      clip.start()
    }
    let hornOff = 0
    function horn() {
      void ctx.resume()
      synth.horn(true)
      clearTimeout(hornOff)
      hornOff = window.setTimeout(() => synth.horn(false), 1200)
    }

    const test = { volume: 0.7, source: null as AudioBufferSourceNode | null }
    const testGain = gain(station)
    testGain.gain.value = test.volume
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = 'audio/*'
    function stopTest() {
      test.source?.stop()
      test.source = null
    }
    picker.addEventListener('change', async () => {
      const file = picker.files?.[0]
      picker.value = ''
      if (!file) return
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer())
      if (ctx.state === 'closed') return
      stopTest()
      test.source = loop(buffer, testGain)
      void ctx.resume()
    })

    const play = panel.addFolder({ title: 'Play' })
    play.addButton({ title: 'Start / pause' }).on('click', () => {
      void (ctx.state === 'running' ? ctx.suspend() : ctx.resume())
    })
    play.addBinding(state, 'camera', { label: 'hear from camera' }).on('change', apply)
    play.addBinding(state, 'inside', { label: 'inside train', readonly: true })
    play.addBinding(state, 'random', { label: 'random mix' }).on('change', restart)
    play.addButton({ title: 'Clap (hear the reverb)' }).on('click', clap)

    const toggle = (folder: typeof play, key: keyof typeof state, label: string) =>
      folder.addBinding(state, key, { label }).on('change', apply)
    const train = panel.addFolder({ title: 'Train' })
    toggle(train, 'train', 'on')
    train.addBinding(state, 'notch', { label: 'power (↑ ↓)', min: -8, max: 4, step: 1 }).on('change', () => {
      drive = 0
      apply()
    })
    train.addBinding(state, 'speed', { label: 'speed km/h', readonly: true, format: (v: number) => v.toFixed(0) })
    train.addButton({ title: 'Depart' }).on('click', () => start(1))
    train.addButton({ title: 'Approach and stop' }).on('click', () => start(-1))
    train.addButton({ title: 'Open doors' }).on('click', () => moveDoors(true))
    train.addButton({ title: 'Close doors' }).on('click', () => moveDoors(false))
    train.addButton({ title: 'Departure thump' }).on('click', () => {
      void ctx.resume()
      clips.play(THUMP_CLIP)
    })
    train.addButton({ title: 'Horn' }).on('click', horn)
    train.addButton({ title: 'Emergency screech' }).on('click', tryScreech)
    toggle(train, 'oldNoise', 'old synth wind and brakes')
    train.addButton({ title: 'Play motor start-up' }).on('click', () => playRun(RUN_CLIPS.startup))
    train.addButton({ title: 'Stop' }).on('click', stopClip)

    const call = { cue: 'next-station' as Cue, station: stations[1].en, side: 'left' as 'left' | 'right' }
    const speech = panel.addFolder({ title: 'Announcements' })
    const options = (names: string[]) => Object.fromEntries(names.map((name) => [name, name]))
    speech.addBinding(call, 'cue', { options: options(CUES) })
    speech.addBinding(call, 'station', { options: options(stations.map((s) => s.en)) })
    speech.addBinding(call, 'side', { label: 'doors on the', options: options(['left', 'right']) })
    speech.addButton({ title: 'Announce' }).on('click', () => {
      void ctx.resume()
      announcer.say([call], call.side)
    })
    // The groups the game says together, for the chosen station and side.
    const group = (title: string, cues: Cue[]) =>
      speech.addButton({ title }).on('click', () => {
        void ctx.resume()
        announcer.say(cues.map((cue) => ({ cue, station: cue === 'destination' ? stations.at(-1)!.en : call.station })), call.side)
      })
    group('Departing', ['destination', 'next-station'])
    group('Arriving', ['station', 'doors', 'mind-gap'])
    group('Arriving at the last stop', ['station', 'doors', 'mind-gap', 'thank-you'])
    group('Before the doors close', ['stand-clear'])
    speech.addButton({ title: 'Stop announcing' }).on('click', () => announcer.clear())

    for (const [layer, title] of [['station', 'Station crowd'], ['street', 'Street']] as const) {
      const folder = panel.addFolder({ title })
      toggle(folder, layer, 'on')
      folder.addBinding(state, `${layer}Busy`, { label: 'busyness', min: 0, max: 1, step: 0.01 }).on('change', () => {
        apply()
        })
    }
    const environment = panel.addFolder({ title: 'Environment' })
    toggle(environment, 'environment', 'on')
    for (const id of ['wind', 'birds', 'night'] as const) toggle(environment, id, id)

    const tryFolder = panel.addFolder({ title: 'Try a file', expanded: false })
    tryFolder.addButton({ title: 'Loop a file…' }).on('click', () => picker.click())
    tryFolder.addBinding(test, 'volume', { min: 0, max: 2, step: 0.01 }).on('change', () => ramp(testGain.gain, test.volume))
    tryFolder.addButton({ title: 'Stop file' }).on('click', stopTest)

    const config = buildConfigFolder(panel, 'soundMix')
    const unregister = registerLiveHandler('soundMix', apply)
    apply()

    const samples = new Float32Array(meter.fftSize)
    return {
      presets: PRESETS,
      update(dt) {
        run(dt)
        synth.update(state)
        apply()
        scene.train.updateLod(stage.camera)
      },
      stats() {
        if (ctx.state !== 'running') return 'paused: press Start / pause'
        meter.getFloatTimeDomainData(samples)
        const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0)
        const db = peak > 0 ? (20 * Math.log10(peak)).toFixed(0) : '-∞'
        return `peak ${db} dB${peak >= 1 ? ' CLIPPING' : ''}`
      },
      dispose() {
        clearInterval(timer)
        announcer.clear()
        window.removeEventListener('keydown', onKey)
        clearTimeout(hornOff)
        clearTimeout(screechOff)
        unregister()
        config.dispose()
        void ctx.close()
        scene.dispose()
      },
    }
  },
}
