// How a mixer group sounds to a listener inside the train, on top of everything else: a level, a
// muffle, and how much of both is lifted while the doors are open. `interior` in mix.json has one
// setting for each group (channels.ts).
import { dbToGain } from './mixer.ts'

export type InteriorSetting = {
  /** dB, inside with the doors shut. */
  db: number
  /** Low-pass cutoff, Hz; 20000 is none. */
  muffle: number
  /** How much of both goes away with the doors fully open, 0 to 1. */
  open: number
}

/** A cutoff from here up filters nothing. */
export const NO_MUFFLE = 20000
const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** How far the listener is shut in, 0 (outside) to 1; `doors` is how far they are open. */
export const interiorShut = (inside: boolean, doors: number, open: number) => (inside ? 1 - clamp(doors) * clamp(open) : 0)
export const interiorGain = (s: InteriorSetting, shut: number) => (shut >= 1 ? dbToGain(s.db) : 10 ** ((s.db * shut) / 20))
export const interiorCutoff = (s: InteriorSetting, shut: number) => NO_MUFFLE * (Math.min(NO_MUFFLE, s.muffle) / NO_MUFFLE) ** shut

/** input -> muffle -> level -> output; neutral until `set` says otherwise. */
export function createInteriorBus(ctx: BaseAudioContext, input: GainNode = ctx.createGain()) {
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  // At the top of the band a low-pass lets everything through.
  filter.frequency.value = ctx.sampleRate / 2
  // A lowpass's Q is given in dB: no bump at the cutoff.
  filter.Q.value = -3
  const output = ctx.createGain()
  input.connect(filter).connect(output)
  const targets = new Map<AudioParam, number>()
  function ramp(param: AudioParam, value: number) {
    if (targets.get(param) === value) return
    targets.set(param, value)
    if (ctx.state === 'running') param.setTargetAtTime(value, ctx.currentTime, 0.2)
    else param.value = value
  }
  return {
    input,
    output,
    set(s: InteriorSetting, inside: boolean, doors: number) {
      const shut = interiorShut(inside, doors, s.open)
      const cutoff = interiorCutoff(s, shut)
      ramp(output.gain, interiorGain(s, shut))
      ramp(filter.frequency, cutoff >= NO_MUFFLE * 0.999 ? ctx.sampleRate / 2 : cutoff)
    },
  }
}
