// A station's reverb: a box round its platforms, and one convolver with a made-up response of a
// semi-open concrete platform under a roof. Sounds are sent to `input`; how much reverb there is
// goes by where the listener is. Settings are `stationReverb` in mix.json.
import { mulberry32 } from '../vehiclegen/specs.ts'

export type ReverbSettings = {
  on: boolean
  amount: number
  /** Seconds to -60 dB. */
  decay: number
  /** Milliseconds. */
  preDelay: number
  /** The tail loses what is above this, Hz. */
  damping: number
  /** Metres outside the box over which it fades away. */
  fade: number
  /** How much is heard inside the train with its doors shut, 0 to 1. */
  inside: number
}

/** World metres: the middle, the way of the track, and the box round it. */
export type Zone = { x: number; z: number; dirX: number; dirZ: number; halfLength: number; halfWidth: number; bottom: number; top: number }

/** 1 in the box, down to 0 at `fade` metres out of it. */
export function zoneAmount(zone: Zone, x: number, y: number, z: number, fade: number) {
  const length = Math.hypot(zone.dirX, zone.dirZ) || 1
  const dx = x - zone.x
  const dz = z - zone.z
  const along = Math.abs(dx * zone.dirX + dz * zone.dirZ) / length
  const across = Math.abs(dz * zone.dirX - dx * zone.dirZ) / length
  const out = Math.hypot(Math.max(0, along - zone.halfLength), Math.max(0, across - zone.halfWidth), Math.max(0, zone.bottom - y, y - zone.top))
  if (!out) return 1
  const t = Math.max(0, 1 - out / Math.max(fade, 1e-6))
  return t * t * (3 - 2 * t)
}

/** How much of the reverb reaches the listener: less in the closed train, all of it with the doors open. */
export const reverbShare = (inside: boolean, doors: number, share: number) => (inside ? share + (1 - share) * Math.min(1, Math.max(0, doors)) : 1)

/**
 * The response, left and right: a few early reflections off the floor, roof and walls, then noise
 * dying away, its highs sooner. Each side has the energy of one, so an amount of 1 is about as loud as
 * the dry sound. The two sides are alike enough not to sound wide.
 */
export function impulseResponse(rate: number, { decay, preDelay, damping }: Pick<ReverbSettings, 'decay' | 'preDelay' | 'damping'>) {
  const random = mulberry32(7)
  const noise = () => random() * 2 - 1
  const start = Math.round((preDelay / 1000) * rate)
  const length = start + Math.ceil(decay * rate)
  const sides = [new Float32Array(length), new Float32Array(length)]
  const low = [0, 0]
  /** The tail comes in as the early reflections thin out. */
  const onset = 0.03 * rate
  let pole = 0
  for (let i = start; i < length; i++) {
    const t = (i - start) / rate
    if ((i - start) % 64 === 0) {
      const cutoff = damping + (Math.max(damping, 12000) - damping) * Math.exp(-t / (decay * 0.15))
      pole = Math.exp((-2 * Math.PI * Math.min(cutoff, rate * 0.45)) / rate)
    }
    const size = 10 ** ((-3 * t) / decay) * Math.min(1, (i - start) / onset) * 0.3
    const common = noise()
    const apart = noise()
    for (let c = 0; c < 2; c++) {
      low[c] = (1 - pole) * (common + (c ? -0.4 : 0.4) * apart) * size + pole * low[c]
      sides[c][i] = low[c]
    }
  }
  // Milliseconds after the pre-delay, and their size.
  for (const [ms, size] of [[0, 1], [4.3, 0.8], [9.1, 0.7], [15.7, 0.55], [23.9, 0.5], [31.3, 0.4], [44.6, 0.3]])
    for (let c = 0; c < 2; c++) {
      const at = start + Math.round(((ms + (c ? 0.6 : 0)) / 1000) * rate)
      if (at < length) sides[c][at] += size * 0.5
    }
  for (const data of sides) {
    let energy = 0
    for (const v of data) energy += v * v
    const scale = 1 / Math.sqrt(energy)
    for (let i = 0; i < data.length; i++) data[i] *= scale
  }
  return sides as [Float32Array, Float32Array]
}

export function createStationReverb(ctx: BaseAudioContext, to: AudioNode) {
  const input = ctx.createGain()
  const send = ctx.createGain()
  send.gain.value = 0
  const wet = ctx.createGain()
  wet.gain.value = 0
  wet.connect(to)
  let room: ConvolverNode | null = null
  let made = ''
  let quiet = 0
  function idle() {
    if (!room) return
    input.disconnect()
    send.disconnect()
    room.disconnect()
    room = null
  }
  const targets = new WeakMap<AudioParam, number>()
  const ramp = (param: AudioParam, value: number) => {
    const prev = targets.get(param)
    if (prev !== undefined && (prev === value || Math.abs(prev - value) < 1e-4)) return
    targets.set(param, value)
    if (ctx.state === 'running') param.setTargetAtTime(value, ctx.currentTime, 0.15)
    else param.value = value
  }
  return {
    /** Where the sounds that echo are connected. */
    input: input as AudioNode,
    /** Call every frame or so; `level` 0 to 1 is how far into the zone the listener is. */
    update(settings: ReverbSettings, level: number) {
      const sent = settings.on && settings.amount > 0 ? level : 0
      if (sent > 0.001) {
        const key = `${settings.decay}|${settings.preDelay}|${settings.damping}`
        if (!room || key !== made) {
          idle()
          made = key
          const sides = impulseResponse(ctx.sampleRate, settings)
          const buffer = ctx.createBuffer(2, sides[0].length, ctx.sampleRate)
          sides.forEach((data, c) => buffer.getChannelData(c).set(data))
          room = ctx.createConvolver()
          room.normalize = false
          room.buffer = buffer
          input.connect(send).connect(room).connect(wet)
        }
        quiet = ctx.currentTime
        ramp(send.gain, sent)
        ramp(wet.gain, settings.amount)
      } else if (room) {
        ramp(send.gain, 0)
        if (!settings.on) ramp(wet.gain, 0)
        // Left to die away, then let go of.
        if (ctx.currentTime - quiet > settings.decay + settings.preDelay / 1000 + 0.5) idle()
      }
    },
    /** Whether the convolver is running. */
    active: () => !!room,
    dispose() {
      idle()
      wet.disconnect()
    },
  }
}
