/**
 * Sound Mix: try the station, street and environment layers together. The levels live in
 * src/sound/mix.json (save from the panel); busyness, switches and test files are only for this session.
 */
import * as T from 'three'
import { buildConfigFolder } from '../../../src/editor/panel'
import { registerLiveHandler } from '../../../src/editor/live'
import { getConfig } from '../../../src/editor/store'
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
const FIGURES = 60
/** Random mix: each piece is this long, and overlaps the next by FADE seconds. */
const PIECE = [7, 14]
const FADE = 2.5
const FADE_IN = Float32Array.from({ length: 32 }, (_, i) => Math.sin((i / 31) * (Math.PI / 2)))
const FADE_OUT = Float32Array.from(FADE_IN).reverse()

export const adapter: StudioAdapter = {
  id: 'sound',
  label: 'Sound Mix',
  group: 'World & Infra',
  summary: 'Station, street and environment layers, mixed by ear',
  hideGround: false,
  async mount(stage, panel) {
    const ctx = new AudioContext()
    const buffers = new Map<string, AudioBuffer>()
    await Promise.all(
      Object.values(LAYERS)
        .flatMap((layer) => Object.values(layer))
        .map(async (url) => {
          const res = await fetch(url)
          if (!res.ok) throw new Error(`Missing sound ${url}`)
          buffers.set(url, await ctx.decodeAudioData(await res.arrayBuffer()))
        }),
    )

    // sources -> bus -> muffle -> master -> meter -> speakers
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
    master.connect(meter).connect(ctx.destination)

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

    const gains = new Map<string, GainNode>()
    const voices: { buffer: AudioBuffer; to: GainNode; next: number; sources: Set<AudioBufferSourceNode> }[] = []
    for (const [layer, sounds] of Object.entries(LAYERS)) {
      for (const [id, url] of Object.entries(sounds)) {
        const node = gain(layer === 'station' ? station : bus)
        node.gain.value = 0
        gains.set(`${layer}.${id}`, node)
        voices.push({ buffer: buffers.get(url)!, to: node, next: 0, sources: new Set() })
      }
    }

    const state = {
      stationBusy: 0.5,
      streetBusy: 0.5,
      station: true,
      street: true,
      environment: true,
      wind: true,
      birds: true,
      night: false,
      inside: false,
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

    const ramp = (param: AudioParam, value: number) => param.setTargetAtTime(value, ctx.currentTime, 0.08)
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
      for (const layer of ['station', 'street'] as const) {
        const w = weights(state[`${layer}Busy`])
        for (const id of ['low', 'mid', 'heavy'] as const) set(`${layer}.${id}`, state[layer] ? w[id] * mix[layer][id] : 0)
      }
      for (const id of ['wind', 'birds', 'night'] as const) {
        set(`environment.${id}`, state.environment && state[id] ? mix.environment[id] : 0)
      }
      ramp(master.gain, mix.master)
      ramp(muffle.frequency, state.inside ? mix.space.muffle : 20000)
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

    // One figure per few people, so the busyness can be seen as well as heard.
    const figures = Array.from({ length: FIGURES }, (_, i) => {
      const person = stage.makePerson()
      const r = Math.sqrt((i + 0.5) / FIGURES) * 9
      person.position.set(r * Math.cos(i * 2.4), 0, r * Math.sin(i * 2.4))
      stage.adapterRoot.add(person)
      return person as T.Object3D
    })
    const showFigures = () =>
      figures.forEach((person, i) => (person.visible = i < Math.round(state.stationBusy * FIGURES)))

    const play = panel.addFolder({ title: 'Play' })
    play.addButton({ title: 'Start / pause' }).on('click', () => {
      void (ctx.state === 'running' ? ctx.suspend() : ctx.resume())
    })
    play.addBinding(state, 'inside', { label: 'inside train' }).on('change', apply)
    play.addBinding(state, 'random', { label: 'random mix' }).on('change', restart)
    play.addButton({ title: 'Clap (hear the reverb)' }).on('click', clap)

    const toggle = (folder: typeof play, key: keyof typeof state, label: string) =>
      folder.addBinding(state, key, { label }).on('change', apply)
    for (const [layer, title] of [['station', 'Station crowd'], ['street', 'Street']] as const) {
      const folder = panel.addFolder({ title })
      toggle(folder, layer, 'on')
      folder.addBinding(state, `${layer}Busy`, { label: 'busyness', min: 0, max: 1, step: 0.01 }).on('change', () => {
        apply()
        showFigures()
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
    showFigures()

    const samples = new Float32Array(meter.fftSize)
    return {
      presets: [{ label: 'Platform', eye: [14, 9, 18], target: [0, 1, 0], fov: 45 }],
      stats() {
        if (ctx.state !== 'running') return 'paused: press Start / pause'
        meter.getFloatTimeDomainData(samples)
        const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0)
        const db = peak > 0 ? (20 * Math.log10(peak)).toFixed(0) : '-∞'
        return `peak ${db} dB${peak >= 1 ? ' CLIPPING' : ''}`
      },
      dispose() {
        clearInterval(timer)
        unregister()
        config.dispose()
        void ctx.close()
      },
    }
  },
}
