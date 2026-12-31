// What a train on the viaduct sounds like from outside and not heard from within it: the deck's low
// rumble, the wheels ringing on the rail at a few pitches, and their broad hiss.
// The motors' tones are not here (motor-whine.ts). Filtered noise, made
// here; its spectrum is set against a street recording of a passing train (none of which is used).

type Band = { to: 'rumble' | 'roll' | 'body'; gain: number; filters: [type: BiquadFilterType, hz: number, q: number][] }

const BANDS: Band[] = [
  { to: 'rumble', gain: 1, filters: [['highpass', 55, 0], ['lowpass', 115, 0]] },
  // The train's own middle rumble, for a caller without recorded loops of it.
  { to: 'body', gain: 1, filters: [['bandpass', 270, 0.7]] },
  { to: 'roll', gain: 0.6, filters: [['bandpass', 400, 9]] },
  { to: 'roll', gain: 0.3, filters: [['bandpass', 505, 12]] },
  { to: 'roll', gain: 0.7, filters: [['bandpass', 780, 10]] },
  { to: 'roll', gain: 1.7, filters: [['bandpass', 960, 10]] },
  { to: 'roll', gain: 0.3, filters: [['highpass', 1700, -3], ['lowpass', 4000, -3], ['lowpass', 5000, -3]] },
  { to: 'roll', gain: 0.12, filters: [['bandpass', 3000, 9]] },
]
/** Speed of sound, m/s. */
const SOUND = 343

export function createExterior(ctx: BaseAudioContext, out: { rumble: AudioNode; roll: AudioNode; body?: AudioNode }) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 7, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  // Its own numbers, so that the other sounds' random ones are not moved on.
  let seed = 9127
  for (let i = 0; i < data.length; i++) data[i] = ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  const noise = ctx.createBufferSource()
  noise.buffer = buffer
  noise.loop = true
  noise.start()

  const levels = { rumble: ctx.createGain(), roll: ctx.createGain(), body: ctx.createGain() }
  for (const id of ['rumble', 'roll', 'body'] as const) {
    levels[id].gain.value = 0
    const to = out[id]
    if (to && id !== 'roll') levels[id].connect(to)
  }
  // The ringing swells and eases as car after car and bogie after bogie goes by.
  const uneven = ctx.createGain()
  levels.roll.connect(uneven).connect(out.roll)
  const beats = [20, 12.6].map((metres) => {
    const wave = ctx.createOscillator()
    wave.frequency.value = 0
    const depth = ctx.createGain()
    depth.gain.value = 0.1
    wave.connect(depth).connect(uneven.gain)
    wave.start()
    return { metres, param: wave.frequency }
  })
  const rings: { hz: number; param: AudioParam }[] = []
  BANDS.forEach((band, i) => {
    let node: AudioNode = noise
    for (const [type, hz, q] of band.filters) {
      const filter = ctx.createBiquadFilter()
      filter.type = type
      filter.frequency.value = hz
      filter.Q.value = q
      if (type === 'bandpass') rings.push({ hz, param: filter.frequency })
      node = node.connect(filter)
    }
    const gain = ctx.createGain()
    gain.gain.value = band.gain
    node.connect(gain).connect(levels[band.to])
  })
  const targets = new Map<AudioParam, number>()
  function ramp(param: AudioParam, value: number) {
    if (targets.get(param) === value) return
    targets.set(param, value)
    param.setTargetAtTime(value, ctx.currentTime, 0.15)
  }

  return {
    /**
     * `speed` km/h; `rumble`, `roll` and `body` are levels, 0 inside the train. `closing` is how much of the
     * speed is towards the listener, -1 to 1, and bends the ringing as it goes by.
     */
    set(speed: number, rumble: number, roll: number, closing = 0, body = 0) {
      const moving = Math.min(1.5, speed / 40)
      ramp(levels.rumble.gain, rumble * moving)
      ramp(levels.roll.gain, roll * moving)
      ramp(levels.body.gain, body * moving)
      const bend = Math.round((1 + (closing * speed) / 3.6 / SOUND) * 1000) / 1000
      for (const { hz, param } of rings) ramp(param, hz * bend)
      for (const { metres, param } of beats) ramp(param, speed / 3.6 / metres)
    },
  }
}
