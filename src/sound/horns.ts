// Horns and rickshaw bells made as they are needed, so that no two are alike: a random pattern of
// blasts on a vehicle's own pair of notes, or a random cut of a recording.
import { mulberry32 } from '../vehiclegen/specs.ts'
import type { VehicleKind } from './traffic.ts'

type HornKind = Exclude<VehicleKind, 'rickshaw'>
/** The two notes (Hz), their waves, where the horn's trumpet rings, and its level. */
const HORNS: Record<HornKind, { notes: [number, number]; wave: OscillatorType; tone: number; level: number }> = {
  truck: { notes: [233, 294], wave: 'sawtooth', tone: 900, level: 1 },
  bus: { notes: [311, 370], wave: 'sawtooth', tone: 1200, level: 0.9 },
  car: { notes: [415, 494], wave: 'square', tone: 1800, level: 0.65 },
  bike: { notes: [523, 532], wave: 'square', tone: 2400, level: 0.45 },
  cng: { notes: [660, 830], wave: 'square', tone: 2900, level: 0.45 },
}

export type HornPattern = {
  /** Seconds from the start and length of each blast. */
  blasts: [at: number, length: number][]
  notes: [number, number]
  tone: number
  seconds: number
}

/** A single, double or triple beep, or a long lean on it; `voice` (0 to 1) is the vehicle's own pitch. */
export function hornPattern(kind: HornKind, voice: number, seed: number): HornPattern {
  const random = mulberry32(seed)
  const between = (low: number, high: number) => low + (high - low) * random()
  const roll = random()
  const count = roll < 0.4 ? 1 : roll < 0.65 ? 2 : roll < 0.8 ? 3 : 0
  const blasts: HornPattern['blasts'] = []
  if (!count) blasts.push([0, between(0.8, 2.2)])
  else {
    let at = 0
    for (let i = 0; i < count; i++) {
      const length = count === 1 ? between(0.12, 0.6) : between(0.07, 0.24)
      blasts.push([at, length])
      at += length + between(0.05, 0.16)
    }
  }
  const [a, b] = HORNS[kind].notes
  const pitch = 0.85 + 0.3 * voice
  const last = blasts.at(-1)!
  return { blasts, notes: [a * pitch, b * pitch * between(0.99, 1.01)], tone: HORNS[kind].tone * between(0.8, 1.25), seconds: last[0] + last[1] + 0.05 }
}

const curves = new WeakMap<BaseAudioContext, Float32Array<ArrayBuffer>>()
/** A soft clip, which gives the two notes their brassy edge. */
function curve(ctx: BaseAudioContext) {
  let shape = curves.get(ctx)
  if (!shape) curves.set(ctx, (shape = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 3))))
  return shape
}

/** Plays a pattern into `to`, the notes `rate` times as high (the Doppler shift). Returns its seconds. */
export function playHorn(ctx: BaseAudioContext, to: AudioNode, kind: HornKind, pattern: HornPattern, level: number, rate = 1) {
  const now = ctx.currentTime + 0.01
  const shaper = ctx.createWaveShaper()
  shaper.curve = curve(ctx)
  const trumpet = ctx.createBiquadFilter()
  trumpet.type = 'bandpass'
  trumpet.frequency.value = pattern.tone
  trumpet.Q.value = 0.7
  const envelope = ctx.createGain()
  envelope.gain.value = 0
  const full = 0.3 * level * HORNS[kind].level
  for (const [at, length] of pattern.blasts) {
    envelope.gain.setValueAtTime(0, now + at)
    envelope.gain.linearRampToValueAtTime(full, now + at + 0.012)
    envelope.gain.setValueAtTime(full, now + at + length)
    envelope.gain.linearRampToValueAtTime(0, now + at + length + 0.035)
  }
  shaper.connect(trumpet).connect(envelope).connect(to)
  const oscillators = pattern.notes.map((hz) => {
    const osc = ctx.createOscillator()
    osc.type = HORNS[kind].wave
    osc.frequency.value = hz * rate
    osc.connect(shaper)
    osc.start(now)
    osc.stop(now + pattern.seconds)
    return osc
  })
  oscillators[0].onended = () => envelope.disconnect()
  return pattern.seconds
}

/** A recording cut to a random length and faded, at a random rate, so it is not heard as the same one. */
export function playCut(ctx: BaseAudioContext, to: AudioNode, buffer: AudioBuffer, seed: number, level: number, rate = 1) {
  const random = mulberry32(seed)
  const now = ctx.currentTime + 0.01
  const speed = (0.85 + 0.3 * random()) * rate
  const offset = random() * 0.15 * buffer.duration
  const whole = (buffer.duration - offset) / speed
  const length = whole * (0.45 + 0.55 * random())
  const fade = ctx.createGain()
  fade.gain.value = 0
  fade.gain.setValueAtTime(0, now)
  fade.gain.linearRampToValueAtTime(level, now + 0.01)
  fade.gain.setValueAtTime(level, now + length * 0.75)
  fade.gain.linearRampToValueAtTime(0, now + length)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = speed
  source.connect(fade).connect(to)
  source.onended = () => fade.disconnect()
  source.start(now, offset)
  source.stop(now + length)
  return length
}

/** A rickshaw's bell: two to five strikes of three ringing partials. Returns its seconds. */
export function playBell(ctx: BaseAudioContext, to: AudioNode, voice: number, seed: number, level: number, rate = 1) {
  const random = mulberry32(seed)
  const now = ctx.currentTime + 0.01
  const pitch = (1700 + 700 * voice) * rate * (0.98 + 0.04 * random())
  const strikes: number[] = []
  for (let i = 0, at = 0, count = 2 + Math.floor(random() * 4); i < count; i++) {
    strikes.push(at)
    at += random() < 0.3 ? 0.22 + 0.2 * random() : 0.07 + 0.05 * random()
  }
  const seconds = strikes.at(-1)! + 0.6
  const bus = ctx.createGain()
  bus.gain.value = 0.22 * level
  bus.connect(to)
  const partials = [[1, 1], [2.76, 0.5], [5.4, 0.2]].filter(([ratio]) => pitch * ratio < ctx.sampleRate / 2)
  partials.forEach(([ratio, size], i) => {
    const osc = ctx.createOscillator()
    osc.frequency.value = pitch * ratio
    const ring = ctx.createGain()
    ring.gain.value = 0
    for (const at of strikes) {
      ring.gain.setTargetAtTime(size * (0.6 + 0.4 * random()), now + at, 0.001)
      ring.gain.setTargetAtTime(0, now + at + 0.006, 0.11 / ratio ** 0.5)
    }
    osc.connect(ring).connect(bus)
    osc.start(now)
    osc.stop(now + seconds)
    if (!i) osc.onended = () => bus.disconnect()
  })
  return seconds
}
