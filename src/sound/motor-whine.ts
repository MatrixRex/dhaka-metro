// The traction motors' whine as heard from outside: a harmonic series whose pitch follows the speed, so
// it rises as the train gathers speed, holds at a steady one and falls under braking. Made of sine
// waves; how loud each harmonic is was measured on street recordings of a passing and an arriving
// train (no audio from them is used).

/** The fundamental's pitch, Hz for each km/h, the same as the recorded motor loops' (tools/audio/train-loops.py). */
export const WHINE_HZ_PER_KMH = 4.4
/** How loud the fundamental and each harmonic above it are, driving and braking, against the fourth. */
const DRIVING = [0.1, 0.38, 0.2, 1, 0.12, 0.12, 0.08, 0.12, 0.08, 0.12, 0.08, 0.1, 0.07, 0.09]
const BRAKING = [0.7, 1.1, 0.75, 1, 0.5, 0.3, 0.17, 0.18, 0.12, 0.16, 0.12, 0.12, 0.14, 0.1]
/** The fourth harmonic's amplitude at full level. */
const AMPLITUDE = 0.29
/** Several motors, each a touch off the others: [pitch, loudness]. It keeps the tones from sounding like a test signal. */
const MOTORS = [[1, 1], [1.006, 0.45], [0.995, 0.35]]
/** Speed of sound, m/s. */
const SOUND = 343
/** How far each motor's pitch wanders, cents (rms), and how fast, Hz: the recorded lines are not sharp. */
const WANDER = 14
const WANDER_HZ = 9

/** How loud the whine is for the power level, -8 to 4, and the speed, km/h; 0 to 1. */
export function whineLevel(speed: number, notch: number) {
  const effort = notch > 0 ? 0.7 + 0.3 * Math.min(1, notch / 4) : notch < 0 ? 0.6 + 0.4 * Math.min(1, -notch / 6) : 0.55
  return effort * Math.min(1, speed / 8)
}

export function createWhine(ctx: BaseAudioContext, output: AudioNode) {
  const gain = ctx.createGain()
  gain.gain.value = 0
  gain.connect(output)
  // One wander for each motor, from its own place in a loop of noise.
  const noise = ctx.createBuffer(1, ctx.sampleRate * 7, ctx.sampleRate)
  const data = noise.getChannelData(0)
  let seed = 4111
  for (let i = 0; i < data.length; i++) data[i] = ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  // What is left of the noise's rms (0.58) under the low-pass.
  const left = 0.58 * Math.sqrt(WANDER_HZ / (ctx.sampleRate / 2))
  const wanders = MOTORS.map((_, motor) => {
    const source = ctx.createBufferSource()
    source.buffer = noise
    source.loop = true
    const slow = ctx.createBiquadFilter()
    slow.type = 'lowpass'
    slow.frequency.value = WANDER_HZ
    const depth = ctx.createGain()
    depth.gain.value = WANDER / left
    source.connect(slow).connect(depth)
    source.start(0, (motor * noise.duration) / MOTORS.length)
    return depth
  })
  const harmonics = DRIVING.map((_, i) => {
    const level = ctx.createGain()
    level.gain.value = 0
    level.connect(gain)
    const tones = MOTORS.map(([pitch, loud], motor) => {
      const tone = ctx.createOscillator()
      tone.frequency.value = 0
      const share = ctx.createGain()
      share.gain.value = loud
      tone.connect(share).connect(level)
      wanders[motor].connect(tone.detune)
      // Started apart, so that they do not all peak together.
      tone.start(ctx.currentTime + (((i * 7 + motor * 3) % 11) / 11) * 0.01)
      return { pitch, param: tone.frequency }
    })
    return { level: level.gain, tones }
  })
  const targets = new Map<AudioParam, number>()
  function ramp(param: AudioParam, value: number, tau: number) {
    if (targets.get(param) === value) return
    targets.set(param, value)
    param.setTargetAtTime(value, ctx.currentTime, tau)
  }

  return {
    /**
     * `speed` km/h and the power level; `loud` is 0 inside the train. `closing` is how much of the
     * speed is towards the listener, -1 to 1, and bends the pitch as it goes by.
     */
    set(speed: number, notch: number, loud: number, closing = 0) {
      const level = loud * whineLevel(speed, notch)
      ramp(gain.gain, level * AMPLITUDE, 0.25)
      if (!level) return
      const braking = notch < 0 ? 1 : 0
      const hz = speed * WHINE_HZ_PER_KMH * (1 + (closing * speed) / 3.6 / SOUND)
      harmonics.forEach(({ level, tones }, i) => {
        ramp(level, braking ? BRAKING[i] : DRIVING[i], 0.4)
        for (const { pitch, param } of tones) ramp(param, Math.round((i + 1) * hz * pitch * 10) / 10, 0.1)
      })
    },
  }
}
