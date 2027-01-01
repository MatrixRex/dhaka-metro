// The last stage before the speakers, for the game and every Studio page that plays sound. Nothing
// else connects to the context's destination.
//
//   input -> low cut -> (leveller) -> (limiter -> soft clip) -> output -> destination
//
// The low cut takes out rumble below what speakers can play. The leveller, off unless asked for, holds
// loud stretches down. The limiter turns peaks down, and the soft clip after it keeps whatever gets
// through under the ceiling. Settings are `normaliser` in mix.json; switched off, the sound goes
// straight through, to compare.
import { dbToGain } from './mixer.ts'

export type NormaliserSettings = {
  on: boolean
  /** Hz, 24 dB an octave. */
  lowCut: number
  leveller: boolean
  /** The leveller's, dB and ratio. */
  threshold: number
  ratio: number
  limiter: boolean
  /** Nothing comes out above this while the limiter is on, dBFS. */
  ceiling: number
}

/** A Web Audio compressor turns its output up by itself, by this much in dB with no knee; taken off again. */
const makeup = (threshold: number, ratio: number) => -0.6 * threshold * (1 - 1 / ratio)

const LIMIT_RATIO = 20
/** The limiter starts this far under the ceiling, and the soft clip bends from this far under it, dB. */
const LIMIT_UNDER = 2
const CLIP_UNDER = 1
/** The soft clip reads this many times the ceiling before it runs out of curve. */
const SPAN = 4

export function createNormaliser(ctx: BaseAudioContext, destination: AudioNode, settings: NormaliserSettings) {
  const gain = (value = 1) => {
    const node = ctx.createGain()
    node.gain.value = value
    return node
  }
  const input = gain()
  const output = gain()
  output.channelCount = 2
  output.channelCountMode = 'explicit'
  output.connect(destination)

  const dry = gain(0)
  input.connect(dry).connect(output)

  // Two second-order halves of a fourth-order Butterworth; a highpass's Q is given in dB.
  const cuts = [0.5412, 1.3066].map((q) => {
    const node = ctx.createBiquadFilter()
    node.type = 'highpass'
    node.Q.value = 20 * Math.log10(q)
    return node
  })
  input.connect(cuts[0]).connect(cuts[1])

  function compressor(ratio: number, attack: number, release: number) {
    const node = ctx.createDynamicsCompressor()
    node.knee.value = 0
    node.ratio.value = ratio
    node.attack.value = attack
    node.release.value = release
    return node
  }

  // The leveller and its way round, so that off, no compressor is in the path.
  const levelled = gain()
  const plain = gain()
  const leveller = compressor(2, 0.03, 0.5)
  const levelTrim = gain(0)
  cuts[1].connect(plain).connect(levelled)
  cuts[1].connect(leveller).connect(levelTrim).connect(levelled)

  const wet = gain()
  const unlimited = gain(0)
  const limiter = compressor(LIMIT_RATIO, 0.002, 0.2)
  const limitTrim = gain()
  const into = gain()
  const clip = ctx.createWaveShaper()
  const knee = 10 ** (-CLIP_UNDER / 20)
  // In units of the ceiling: as it is up to the knee, then bent so that it never reaches 1.
  clip.curve = Float32Array.from({ length: 8193 }, (_, i) => {
    const x = (i / 4096 - 1) * SPAN
    const size = Math.abs(x)
    return size <= knee ? x : Math.sign(x) * (knee + (1 - knee) * Math.tanh((size - knee) / (1 - knee)))
  })
  const outOf = gain()
  levelled.connect(limiter).connect(limitTrim).connect(into).connect(clip).connect(outOf).connect(wet)
  levelled.connect(unlimited).connect(wet)
  wet.connect(output)

  let applied: NormaliserSettings | undefined
  function set(next: NormaliserSettings) {
    if (
      applied &&
      applied.on === next.on &&
      applied.lowCut === next.lowCut &&
      applied.leveller === next.leveller &&
      applied.threshold === next.threshold &&
      applied.ratio === next.ratio &&
      applied.limiter === next.limiter &&
      applied.ceiling === next.ceiling
    ) return
    const first = !applied
    applied = { ...next }
    const put = (param: AudioParam, value: number) => {
      if (first || ctx.state !== 'running') {
        param.cancelScheduledValues(0)
        param.value = value
      } else param.setTargetAtTime(value, ctx.currentTime, 0.02)
    }
    put(dry.gain, next.on ? 0 : 1)
    put(wet.gain, next.on ? 1 : 0)
    for (const node of cuts) put(node.frequency, next.lowCut)
    put(plain.gain, next.leveller ? 0 : 1)
    put(leveller.threshold, next.threshold)
    put(leveller.ratio, next.ratio)
    put(levelTrim.gain, next.leveller ? dbToGain(-makeup(next.threshold, next.ratio)) : 0)
    const threshold = next.ceiling - LIMIT_UNDER
    put(limiter.threshold, threshold)
    put(limitTrim.gain, next.limiter ? dbToGain(-makeup(threshold, LIMIT_RATIO)) : 0)
    put(unlimited.gain, next.limiter ? 0 : 1)
    put(into.gain, 1 / (dbToGain(next.ceiling) * SPAN))
    put(outOf.gain, dbToGain(next.ceiling))
  }
  set(settings)

  return {
    /** Where everything that is to be heard is connected. */
    input: input as AudioNode,
    /** What goes to the speakers, for a meter to read. */
    output: output as AudioNode,
    set,
    /** How much the limiter is turning the sound down now, dB. */
    reduction: () => limiter.reduction,
  }
}
