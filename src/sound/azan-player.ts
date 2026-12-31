// The mosques' loudspeakers in Web Audio. Each of the nearest few that are calling is a voice:
// quieter and duller with distance, a little to one side, with an echo off the streets. The car's
// body muffles them all. azan.ts says who calls when.
import type { Azan, ClipName, Mosque } from './azan.ts'
import { sounding } from './now-playing.ts'

export type AzanLevels = {
  level: number
  insideLevel: number
  insideMuffle: number
  echo: number
  ref: number
  range: number
}
/**
 * World metres; fx, fz is the way the listener faces, on the ground. `inside` the train, less so as
 * the doors open (`doors`, 0 to 1, times `doorsOpen`).
 */
export type AzanListener = { x: number; y: number; z: number; fx: number; fz: number; inside?: boolean; doors?: number }

export const URL_OF = (clip: ClipName) => `/audio/azan/${clip}.ogg`
/** The recordings' rate; they are kept at it in memory too. */
const RATE = 22050
/** Most mosques heard at once. */
const VOICES = 4
/** A voice coming or going fades over about this, s. */
const FADE = 0.6

export function createAzanPlayer(
  ctx: BaseAudioContext,
  azan: Azan,
  mosques: Mosque[],
  options: {
    /** Where the Fajr call and the others go. */
    output: (fajr: boolean) => AudioNode
    /** How far to a side a mosque can be, 0 to 1; 1 where a mixing desk narrows it afterwards. */
    width: () => number
    /** How far open doors let the outside in (mix.json inside.doorsOpen). */
    doorsOpen: () => number
  },
) {
  const buffers = new Map<ClipName, AudioBuffer>()
  const loading = new Map<ClipName, Promise<void>>()
  /** Clips wanted before they are called for. */
  let ahead = new Set<ClipName>()
  let disposed = false

  function load(clip: ClipName) {
    if (buffers.has(clip) || loading.has(clip)) return loading.get(clip)
    const made = fetch(URL_OF(clip))
      .then((response) => response.arrayBuffer())
      .then((data) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(data))
      .then((buffer) => void (disposed || buffers.set(clip, buffer)))
      // A missing recording is left out, and not asked for again.
      .catch(() => new Promise<void>(() => {}))
      .finally(() => loading.delete(clip))
    loading.set(clip, made)
    return made
  }

  // One bus for the Fajr call and one for the others: dry, and an echo that dies away.
  type Bus = { input: GainNode; echo: GainNode; out: GainNode }
  const buses: Bus[] = []
  function bus(fajr: boolean) {
    return (buses[+fajr] ??= (() => {
      const out = ctx.createGain()
      out.connect(options.output(fajr))
      const input = ctx.createGain()
      input.connect(out)
      const delay = ctx.createDelay(1)
      delay.delayTime.value = 0.27
      const dull = ctx.createBiquadFilter()
      dull.type = 'lowpass'
      dull.frequency.value = 1800
      const again = ctx.createGain()
      again.gain.value = 0.3
      const echo = ctx.createGain()
      echo.gain.value = 0
      input.connect(delay).connect(dull)
      dull.connect(again).connect(delay)
      dull.connect(echo).connect(out)
      return { input, echo, out }
    })())
  }

  type Speaker = { gain: GainNode; pan: StereoPannerNode; air: BiquadFilterNode }
  type Voice = { source: AudioBufferSourceNode; fade: GainNode; speakers: Speaker[]; start: number }
  const playing = new Map<number, Voice>()

  function begin(mosque: number, clip: ClipName, start: number, at: number) {
    const buffer = buffers.get(clip)!
    if (at >= buffer.duration) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const fade = ctx.createGain()
    // From the top the recording has its own fade; joined part way, it is faded in.
    if (at > 0.2) {
      fade.gain.value = 0
      fade.gain.setTargetAtTime(1, ctx.currentTime, FADE / 3)
    }
    // A horn speaker has no bass.
    const horn = ctx.createBiquadFilter()
    horn.type = 'highpass'
    horn.frequency.value = 250
    source.connect(horn).connect(fade)
    const output = bus(clip === 'fajr').input
    const speakers = mosques[mosque].at.map(() => {
      const air = ctx.createBiquadFilter()
      air.type = 'lowpass'
      air.Q.value = -3
      const gain = ctx.createGain()
      gain.gain.value = 0
      const pan = ctx.createStereoPanner()
      fade.connect(air).connect(gain).connect(pan).connect(output)
      return { gain, pan, air }
    })
    source.start(0, Math.max(0, at))
    const voice = { source, fade, speakers, start }
    source.onended = () => {
      source.disconnect()
      horn.disconnect()
      fade.disconnect()
      for (const { air, gain, pan } of speakers) for (const node of [air, gain, pan]) node.disconnect()
      if (playing.get(mosque) === voice) playing.delete(mosque)
    }
    playing.set(mosque, voice)
    return voice
  }
  function end(mosque: number, voice: Voice, seconds = FADE) {
    voice.fade.gain.setTargetAtTime(0, ctx.currentTime, seconds / 4)
    voice.source.stop(ctx.currentTime + seconds)
    playing.delete(mosque)
  }

  /** Call about four times a second or more, after the schedule's tick. */
  function update(listener: AzanListener, levels: AzanLevels) {
    if (disposed) return
    const needed = azan.needed()
    for (const clip of needed) load(clip)
    for (const clip of buffers.keys()) if (!needed.has(clip) && !ahead.has(clip)) buffers.delete(clip)

    const now = ctx.currentTime
    const heard = azan.nearest(listener.x, listener.y, listener.z, VOICES, levels.range, new Set(playing.keys()))
    const wanted = new Set(heard.map((h) => h.mosque))
    for (const [mosque, voice] of playing) if (!wanted.has(mosque)) end(mosque, voice)

    const shut = listener.inside ? 1 - (listener.doors ?? 0) * options.doorsOpen() : 0
    const length = Math.hypot(listener.fx, listener.fz) || 1
    const fx = listener.fx / length
    const fz = listener.fz / length
    const width = options.width()
    for (const { mosque, clip, start, at } of heard) {
      let voice = playing.get(mosque)
      if (voice && voice.start !== start) {
        end(mosque, voice)
        voice = undefined
      }
      const fresh = !voice
      if (!voice) {
        if (!buffers.has(clip)) continue
        voice = begin(mosque, clip, start, at)
        if (!voice) continue
      }
      mosques[mosque].at.forEach(([x, y, z], i) => {
        const { gain, pan, air } = voice.speakers[i]
        const d = Math.hypot(x - listener.x, y - listener.y, z - listener.z)
        const flat = Math.hypot(x - listener.x, z - listener.z) || 1
        // Full within `ref`, then as 1 / distance, down to nothing at the edge of the range.
        const edge = Math.min(1, Math.max(0, (levels.range - d) / (levels.range * 0.3)))
        const loud = (Math.min(1, levels.ref / Math.max(d, 1)) * edge) / mosques[mosque].at.length
        const level = loud * levels.level * (1 + (levels.insideLevel - 1) * shut)
        if (level > 0.001) sounding(URL_OF(clip), now, now + 0.5)
        const side = ((x - listener.x) * -fz + (z - listener.z) * fx) / flat
        // The air takes the top off a far voice; the car's body takes much more.
        const open = 800 + 6000 * Math.exp(-d / 350)
        const cutoff = open * (Math.min(open, levels.insideMuffle) / open) ** shut
        for (const [param, value] of [[gain.gain, level], [pan.pan, side * width], [air.frequency, cutoff]] as const) {
          if (fresh) param.setValueAtTime(value, now)
          else param.setTargetAtTime(value, now, 0.2)
        }
      })
    }
    for (const b of buses) b?.echo.gain.setTargetAtTime(levels.echo, now, 0.2)
  }

  return {
    update,
    /** Has these ready before they are called, and lets go of any asked for before. */
    prepare(clips: ClipName[]) {
      ahead = new Set(clips)
      return Promise.all(clips.map(load))
    },
    /** Stops every voice; the next update takes each up again where it should be by then. */
    hush() {
      for (const [mosque, voice] of playing) end(mosque, voice, 0.15)
    },
    stats: () => ({ voices: playing.size, loaded: [...buffers.keys()] }),
    dispose() {
      disposed = true
      for (const [mosque, voice] of playing) end(mosque, voice, 0.05)
      buffers.clear()
      for (const b of buses) b?.out.disconnect()
    },
  }
}
