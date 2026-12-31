/**
 * The train part of the Sound Mix panel. The power level drives it as in the game, and the speed
 * follows. Motors come from power (their pitch from the speed), rolling noise, rattle and wind from
 * speed alone, and the machinery hum is always there.
 *
 * Motor and rumble loops are rebuilt from a phone video of a Dhaka Metro train
 * (tools/audio/train-loops.py); the wheels on the rail are a generated loop (tools/audio/wheels.py); rattle, wind and hum are
 * made here and in generated metal clips; the horn comes from the game's synth (src/audio.ts).
 */
import { TrainAudio } from '../../../src/audio'
import { sounding } from '../../../src/sound/now-playing'
import { BOGIES } from '../../../src/consist'
import { MAST_AT, MAST_GAP } from './sound-space'
import type { Sim } from '../../../src/sim'

/** Speeds in km/h the loops were rendered at. */
const SPEEDS = [22, 35, 50]
/** The motor layers and the pitch of each against the first. `heavy` is the braking growl. */
const LAYERS = { motor: 1, second: 1.5, third: 2, heavy: 0.5 }

export const TRAIN_LOOPS: Record<string, string> = {
  ...Object.fromEntries(
    SPEEDS.flatMap((v) => [
      ...Object.keys(LAYERS).map((layer) => [`${layer}-${v}`, `/audio/train/motor-${v}.ogg`]),
      [`growl-${v}`, `/audio/train/growl-${v}.ogg`],
      [`rumble-${v}`, `/audio/train/rumble-${v}.ogg`],
    ]),
  ),
  aircon: '/audio/train/aircon.ogg',
}
export const SURGE_LOOP = '/audio/train/surge.ogg'

/** The first motor layer's level against its loop, to go with the growl (tools/audio/train-loops.py). */
const MOTOR_WITH_GROWL = 1.064
/** The first motor layer's volume when no power or brake is on. */
const HUM = 0.16

/**
 * Which layers the power level brings in. Each level adds one to those below it: 1, 2 and 3 are
 * motor tones, 4 the "TOUU". Braking runs the motors in reverse, so it stacks the same way, with a
 * heavy growl under it. At power 0 the motors keep running to
 * hold the cruise: the first layer and a little of the second. Standing, the first hums quietly.
 */
export function motorStages({ train, speed, notch }: TrainState) {
  const level = train ? Math.abs(notch) : 0
  // How much of the cruising sound there is: none standing, all of it from 30 km/h.
  const cruise = train && notch === 0 ? Math.min(1, speed / 30) : 0
  return {
    motor: level >= 1 ? 0.7 : train ? HUM + (0.6 - HUM) * cruise : 0,
    second: level >= 2 ? 0.5 : 0.2 * cruise,
    third: level >= 3 ? 0.4 : 0,
    fourth: level >= 4 ? 0.3 : 0,
    heavy: train && notch < 0 ? 0.5 + 0.1 * Math.min(4, level) : 0,
  }
}
/** The platform start-up as one clip. */
export const RUN_CLIPS = {
  startup: '/audio/train/startup.ogg',
}
export const SCREECH_LOOP = '/audio/train/screech.ogg'

export type TrainState = { train: boolean; speed: number; notch: number; inside: boolean; oldNoise: boolean }

/** Each loop's volume and playback rate for the speed (km/h) and power level. */
export function trainLoops(state: TrainState, level: { p1: number; p2: number; p3: number; rumble: number; aircon: number }) {
  const { train, speed, notch, inside } = state
  const on = train ? 1 : 0
  const stages = motorStages(state)
  const rolling = on * Math.sin(Math.min(1, speed / 12) * (Math.PI / 2))
  // Power is heard even before the train moves. Braking eases into the quiet hum as the train comes to a stop.
  const braking = notch < 0 ? Math.min(1, speed / 10) : 1
  const gains = {
    motor: (on * HUM + (stages.motor - on * HUM) * braking) * level.p1,
    second: stages.second * braking * level.p2,
    third: stages.third * braking * level.p3,
    heavy: stages.heavy * braking * level.p1,
  }
  // The rumble grows a little with speed, and with how hard the motors are braking.
  const weightOfRumble = level.rumble * (0.6 + 0.4 * Math.min(1, speed / 50)) * (notch < 0 ? 1 + 0.12 * Math.min(4, -notch) : 1)
  const out: Record<string, { gain: number; rate: number }> = { aircon: { gain: on * level.aircon * (inside ? 1 : 0.5), rate: 1 } }
  // Under the slowest loop the pitch glides from a low hum at standstill, so it moves as soon as the train does.
  const slowest = SPEEDS[0]
  const pitchSpeed = speed < slowest ? 10 + speed * (1 - 10 / slowest) : speed
  SPEEDS.forEach((v, i) => {
    // Equal-power hand-over between the two loops nearest the speed; the end loops carry on beyond.
    const below = SPEEDS[i - 1]
    const above = SPEEDS[i + 1]
    let t = 1
    if (speed < v && below !== undefined) t = Math.max(0, (speed - below) / (v - below))
    else if (speed > v && above !== undefined) t = Math.max(0, (above - speed) / (above - v))
    const weight = Math.sin(t * (Math.PI / 2))
    const rate = Math.min(1.7, pitchSpeed / v)
    for (const [layer, pitch] of Object.entries(LAYERS)) {
      out[`${layer}-${v}`] = { gain: weight * gains[layer as keyof typeof LAYERS], rate: rate * pitch }
    }
    // The growl goes with the first motor layer, which is the big motor.
    out[`growl-${v}`] = { gain: weight * gains.motor, rate }
    out[`motor-${v}`].gain *= MOTOR_WITH_GROWL
    // The rumble's pitch follows the speed less than the motor's.
    out[`rumble-${v}`] = { gain: rolling * weight * weightOfRumble, rate: Math.sqrt(rate) }
  })
  return out
}

export function createSynth(ctx: AudioContext, output: AudioNode) {
  const synth = new TrainAudio(ctx, output)
  const run = { speed: 0, notch: 0, position: 0, doors: 0 }
  synth.ownMotor = false

  return {
    horn(on: boolean) {
      synth.horn(on)
    },
    update(state: TrainState) {
      run.speed = state.speed
      run.notch = state.notch
      synth.recordedRolling = !state.oldNoise
      synth.update(run as Sim, false, !state.train, state.inside)
    },
  }
}

// The game's physics (src/sim.ts), without its stations and speed limits.
const BRAKE_STEP = 0.15
const JERK = 0.8
const ROLLING = 0.017
const DRAG = 0.00011

/** Speed in km/h after `dt` seconds at a power level from -8 (emergency) to 4. */
export function createDrive() {
  let v = 0
  let effort = 0
  return {
    reset(kmh: number) {
      v = kmh / 3.6
      effort = 0
    },
    step(dt: number, notch: number) {
      const power = (Math.min(0.99, 11 / Math.max(1, v)) * notch) / 4
      const target = notch > 0 ? power : notch === -8 ? -1.4 : notch * BRAKE_STEP
      const change = (notch === -8 ? 3.5 : JERK) * dt
      effort += Math.max(-change, Math.min(change, target - effort))
      v = Math.max(0, v + (effort - ROLLING - DRAG * v * v) * dt)
      if (!v && target <= 0) effort = 0
      return v * 3.6
    },
  }
}

/** The generated wind and metal sounds that createRunning plays. */
export const METAL_SOUNDS = {
  rolling: '/audio/train/wheels.ogg',
  air: '/audio/train/wind-air.ogg',
  buffet: '/audio/train/wind-buffet.ogg',
  rattle: '/audio/train/rattle.ogg',
  bogie: '/audio/train/bogie.ogg',
  joint1: '/audio/train/joint-1.ogg',
  joint2: '/audio/train/joint-2.ogg',
  joint3: '/audio/train/joint-3.ogg',
  joint4: '/audio/train/joint-4.ogg',
  whoosh1: '/audio/train/whoosh-1.ogg',
  whoosh2: '/audio/train/whoosh-2.ogg',
  whoosh3: '/audio/train/whoosh-3.ogg',
  whoosh4: '/audio/train/whoosh-4.ogg',
}
type RunningSounds = { rolling: AudioBuffer; air: AudioBuffer; buffet: AudioBuffer; rattle: AudioBuffer; bogie: AudioBuffer; joints: AudioBuffer[]; whooshes: AudioBuffer[] }

type RunningLevels = { rolling: number; rattle: number; wind: number; hum: number; mechanical: number; pantograph: number; joints: number; fan: number; whoosh: number }

/**
 * Rolling wheels, rattling parts, the bogies, body and turning gear, the pantograph on its wire, and wind,
 * which follow the speed; the machinery hum, which does not; and the noise of one roof fan. Each goes to its own output, so that where the
 * listener stands can set them apart.
 */
/** Times in seconds where a clip has a blow: its loudness jumps well above what it was just before. */
function onsets(buffer: AudioBuffer) {
  const data = buffer.getChannelData(0)
  const step = Math.floor(buffer.sampleRate / 100)
  const loud: number[] = []
  for (let at = 0; at + step <= data.length; at += step) {
    let sum = 0
    for (let i = at; i < at + step; i++) sum += data[i] ** 2
    loud.push(Math.sqrt(sum / step))
  }
  const usual = [...loud].sort((a, b) => a - b)[loud.length >> 1]
  const found: number[] = []
  let held = 0
  for (let i = 8; i < loud.length - 50; i++) {
    const before = loud.slice(i - 8, i).reduce((a, b) => a + b, 0) / 8
    if (i >= held && loud[i] > usual * 1.3 && loud[i] > before * 1.5) {
      found.push((i - 1) / 100)
      held = i + 12
    }
  }
  return found.length ? found : [0]
}

export function createRunning(
  ctx: AudioContext,
  // Everything on the track goes to `track`, unless it is given an output of its own.
  out: Record<'track' | 'wind' | 'pass' | 'hum' | 'fan' | 'collector', AudioNode> & Partial<Record<'rolling' | 'joints' | 'mechanical' | 'rattle', AudioNode>>,
  sounds: RunningSounds,
) {
  const rate = ctx.sampleRate
  function play(seconds: number, fill: (data: Float32Array) => void) {
    const buffer = ctx.createBuffer(1, seconds * rate, rate)
    fill(buffer.getChannelData(0))
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.start()
    return source
  }
  function filter(type: BiquadFilterType, frequency: number, q = 0.7) {
    const node = ctx.createBiquadFilter()
    node.type = type
    node.frequency.value = frequency
    node.Q.value = q
    return node
  }
  function volume(to: AudioNode) {
    const node = ctx.createGain()
    node.gain.value = 0
    node.connect(to)
    return node
  }

  const white = play(11, (data) => {
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  })
  // Steel wheels on the rail (tools/audio/wheels.py), without the joints.
  const wheels = volume(out.rolling ?? out.track)
  const rail = ctx.createBufferSource()
  rail.buffer = sounds.rolling
  rail.loop = true
  rail.connect(wheels)
  rail.start(0, Math.random() * sounds.rolling.duration)
  // Wind at speed: a clean rush along the train, and over it pieces of a rough buffeting wind, taken
  // from random places at random strengths so it never repeats. Both generated.
  const wind = volume(out.wind)
  const air = ctx.createBufferSource()
  air.buffer = sounds.air
  air.loop = true
  air.connect(wind)
  air.start(0, Math.random() * sounds.air.duration)
  const buffet = volume(out.wind)
  let nextPiece = 0
  function mixBuffet() {
    if (nextPiece > ctx.currentTime + 0.5) return
    const start = Math.max(nextPiece, ctx.currentTime)
    const length = 3 + Math.random() * 4
    const source = ctx.createBufferSource()
    source.buffer = sounds.buffet
    source.loop = true
    const fade = ctx.createGain()
    const strength = 0.3 + Math.random() * 0.9
    fade.gain.setValueAtTime(0, start)
    fade.gain.linearRampToValueAtTime(strength, start + 1.2)
    fade.gain.setValueAtTime(strength, start + length)
    fade.gain.linearRampToValueAtTime(0, start + length + 1.2)
    source.connect(fade).connect(buffet)
    source.start(start, Math.random() * sounds.buffet.duration)
    source.stop(start + length + 1.2)
    source.onended = () => fade.disconnect()
    nextPiece = start + length
  }
  // A mast going by: one of a few generated swishes of air, quicker and sharper the faster the train.
  // Each is loudest 0.25 s into its clip.
  const whooshRate = (speed: number) => Math.min(1.5, Math.max(0.85, 0.8 + speed / 110))
  function whoosh(speed: number, loud: number) {
    const source = ctx.createBufferSource()
    source.buffer = sounds.whooshes[Math.floor(Math.random() * sounds.whooshes.length)]
    source.playbackRate.value = whooshRate(speed)
    const level = ctx.createGain()
    level.gain.value = loud
    source.connect(level).connect(out.pass)
    source.start()
    if (loud > 0) sounding(source.buffer, ctx.currentTime, ctx.currentTime + source.buffer!.duration / source.playbackRate.value)
    source.onended = () => level.disconnect()
  }

  function loop(buffer: AudioBuffer, to: AudioNode) {
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(to)
    source.start(0, Math.random() * buffer.duration)
    return source
  }
  // A wheel going over a rail joint; one of a few hits each time.
  // Joints are 25 m apart, and every wheelset of the train hits each one in its turn: two close
  // together for a bogie, then the next bogie. Distances are from the front of the train.
  const AXLES = [0, 1, 2, 3, 4, 5].flatMap((car) => BOGIES.flatMap((bogie) => [-1.1, 1.1].map((side) => car * 20 + bogie + side)))
  let travelled = 0
  let last = ctx.currentTime
  function crossJoints(speed: number, loud: number, nearness: (z: number) => number) {
    const before = travelled
    travelled += (speed / 3.6) * Math.min(0.25, ctx.currentTime - last)
    last = ctx.currentTime
    for (const axle of AXLES) {
      if (Math.floor((before - axle) / 25) === Math.floor((travelled - axle) / 25)) continue
      // The wheels near the listener are heard clearly, those far along the train faintly.
      const near = nearness(axle)
      if (near < 0.03) continue
      const source = ctx.createBufferSource()
      source.buffer = sounds.joints[Math.floor(Math.random() * sounds.joints.length)]
      source.playbackRate.value = 0.92 + Math.random() * 0.16
      const level = ctx.createGain()
      // Harder, and so louder, the faster the wheel meets it.
      level.gain.value = loud * near * 0.8 * (0.15 + 0.85 * Math.min(1, speed / 70))
      source.connect(level).connect(out.joints ?? out.track)
      source.start()
      if (level.gain.value > 0) sounding(source.buffer, ctx.currentTime, ctx.currentTime + source.buffer!.duration)
    }
  }
  // The bogies and the steel body on them, and loose parts rattling: a quiet bed of each clip, and
  // over it single blows cut from the same clip, which come faster the faster the train goes. So the
  // beat follows the speed without the metal changing its pitch.
  function blows(buffer: AudioBuffer, to = out.track) {
    const bed = volume(to)
    const source = loop(buffer, bed)
    const hits = volume(to)
    const starts = onsets(buffer)
    let next = 0
    return (perSecond: number, level: number, pace: number) => {
      const now = ctx.currentTime
      source.playbackRate.setTargetAtTime(pace, now, 0.1)
      bed.gain.setTargetAtTime(level * 0.45, now, 0.1)
      hits.gain.setTargetAtTime(level, now, 0.1)
      if (level > 0) sounding(buffer, now)
      if (next < now) next = now
      while (perSecond > 0 && level > 0 && next < now + 0.12) {
        const hit = ctx.createBufferSource()
        hit.buffer = buffer
        hit.playbackRate.value = 0.93 + Math.random() * 0.14
        const shape = ctx.createGain()
        const length = 0.16 + Math.random() * 0.18
        shape.gain.setValueAtTime(0, next)
        shape.gain.linearRampToValueAtTime(0.6 + Math.random() * 0.6, next + 0.008)
        shape.gain.setTargetAtTime(0, next + length * 0.5, length * 0.2)
        hit.connect(shape).connect(hits)
        hit.start(next, starts[Math.floor(Math.random() * starts.length)])
        hit.stop(next + length * 1.5)
        hit.onended = () => shape.disconnect()
        next += (0.55 + Math.random() * 0.9) / perSecond
      }
    }
  }
  const bogies = blows(sounds.bogie, out.mechanical)
  const chatter = blows(sounds.rattle, out.rattle)

  // The pantograph's carbon strip on the contact wire: a gritty scrape that catches unevenly, with
  // the odd spark, and the wire singing faintly.
  const grit = play(7, (data) => {
    let hold = 0
    let level = 0
    for (let i = 0; i < data.length; i++) {
      if (i % Math.floor(rate * 0.012) === 0) hold = 0.25 + Math.random() ** 2
      level += (hold - level) * 0.02
      data[i] = (Math.random() * 2 - 1) * level * 0.7
    }
    for (let at = 0; at < data.length; at += Math.floor((0.2 + Math.random() * 1.4) * rate)) {
      const size = 0.5 + Math.random()
      for (let i = 0; i < 0.012 * rate && at + i < data.length; i++) data[at + i] += size * (Math.random() * 2 - 1) * Math.exp(-i / (0.002 * rate))
    }
  })
  const scrape = volume(out.collector)
  grit.connect(filter('bandpass', 3400, 1.2)).connect(scrape)
  const sing = volume(out.collector)
  grit.connect(filter('bandpass', 1250, 6)).connect(sing)

  // Fans and power units: the two steady tones heard inside the car in the video, over soft air.
  // A roof fan: rushing air, chopped by its blades, over the motor's tone.
  const roofFan = volume(out.fan)
  const chop = ctx.createGain()
  chop.gain.value = 0.16
  const blades = ctx.createOscillator()
  blades.frequency.value = 38
  const depth = ctx.createGain()
  depth.gain.value = 0.06
  blades.connect(depth).connect(chop.gain)
  blades.start()
  white.connect(filter('bandpass', 850, 0.6)).connect(chop).connect(roofFan)
  const whirr = ctx.createOscillator()
  whirr.type = 'triangle'
  whirr.frequency.value = 228
  const quiet = ctx.createGain()
  quiet.gain.value = 0.025
  whirr.connect(quiet).connect(roofFan)
  whirr.start()

  const machines = volume(out.hum)
  for (const [hz, size] of [[100, 0.5], [200, 1], [400, 0.45]]) {
    const tone = ctx.createOscillator()
    tone.frequency.value = hz
    const gain = ctx.createGain()
    gain.gain.value = size * 0.012
    tone.connect(gain).connect(machines)
    tone.start()
  }
  const fans = ctx.createGain()
  fans.gain.value = 0.012
  white.connect(filter('lowpass', 600)).connect(fans).connect(machines)

  /** `nearness` says how loud a wheel that far along the train is to the listener, 0 to 1. */
  return (speed: number, on: boolean, level: RunningLevels, nearness: (z: number) => number = () => 0.35, listener = 30) => {
    const s = on ? Math.min(1.25, speed / 80) : 0
    const set = (param: AudioParam, value: number) => param.setTargetAtTime(value, ctx.currentTime, 0.1)
    set(wheels.gain, level.rolling * 0.8 * s ** 0.65)
    set(rail.playbackRate, 0.8 + 0.3 * s)
    if (level.rolling * s > 0) sounding(sounds.rolling, ctx.currentTime)
    set(wind.gain, level.wind * 1.15 * s ** 1.5)
    set(air.playbackRate, 0.9 + 0.2 * s)
    // The buffeting comes in more the faster the train goes.
    set(buffet.gain, level.wind * s ** 2.2)
    if (level.wind * s > 0) {
      sounding(sounds.air, ctx.currentTime)
      sounding(sounds.buffet, ctx.currentTime)
    }
    mixBuffet()
    const before = travelled
    crossJoints(on ? speed : 0, level.joints, nearness)
    // Started a moment early, so that it is loudest as the mast is level with the listener.
    const lead = ((speed / 3.6) * 0.25) / whooshRate(speed)
    const passed = (at: number) => Math.floor((at + lead + MAST_AT - listener) / MAST_GAP)
    if (on && speed > 8 && passed(before) !== passed(travelled)) whoosh(speed, level.whoosh * 0.6 * Math.min(1, speed / 70) ** 0.7)
    // Already there at walking pace, when the bogies are heard one bump at a time.
    const moving = Math.min(1, speed / 6) * (on ? 1 : 0)
    bogies(on ? speed && 0.8 + speed / 9 : 0, level.mechanical * moving * (0.3 + 0.3 * s), 0.75 + 0.5 * s)
    chatter(on ? speed && 1.5 + speed / 5 : 0, level.rattle * moving * (0.22 + 0.3 * s), 0.8 + 0.45 * s)
    set(grit.playbackRate, 0.8 + 0.35 * s)
    set(scrape.gain, level.pantograph * moving * (0.35 + 0.48 * s))
    set(sing.gain, level.pantograph * moving * (0.48 + 0.8 * s))
    set(machines.gain, on ? level.hum : 0)
    set(roofFan.gain, on ? level.fan : 0)
    for (const [key, loud] of [
      ['pantograph', level.pantograph * moving],
      ['fan', on ? level.fan : 0],
      ['hum', on ? level.hum : 0],
    ] as const)
      if (loud > 0) sounding(`code:${key}`, ctx.currentTime)
    return travelled
  }
}
