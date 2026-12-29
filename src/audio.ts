import { stations, type Sim } from './sim'
import mix from './sound/mix.json' with { type: 'json' }
import { createAnnouncer } from './sound/announcer'
import { createWatch } from './sound/lines'

const HORN_VOLUMES = [0.17, 0.14, 0.058, 0.04]

function createSound(ctx: AudioContext, output: AudioNode) {
  const master = ctx.createGain()
  master.gain.value = 0
  master.connect(output)

  const cabin = ctx.createBiquadFilter()
  cabin.type = 'lowpass'
  cabin.frequency.value = 12000
  cabin.Q.value = -3
  cabin.connect(master)

  function level(input: AudioNode, output: AudioNode = cabin) {
    const gain = ctx.createGain()
    gain.gain.value = 0
    input.connect(gain).connect(output)
    return gain.gain
  }

  // Each band draws from one loop of generated noise. The high wind and lower
  // rail bands change independently as the car accelerates.
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
  const samples = buffer.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  const noise = ctx.createBufferSource()
  noise.buffer = buffer
  noise.loop = true
  noise.start()
  function band(hz: number, q: number) {
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = hz
    filter.Q.value = q
    noise.connect(filter)
    return { frequency: filter.frequency, gain: level(filter) }
  }
  const wheels = band(85, 0.85)
  const wind = band(750, 0.62)
  const hiss = band(2000, 1.1)
  const joint = band(320, 2)
  const impact = band(1570, 2.3)

  function tone(hz: number, type: OscillatorType = 'sine') {
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.value = hz
    const gain = level(osc)
    osc.start()
    return { frequency: osc.frequency, gain }
  }
  const drive = tone(100, 'triangle')
  const inverter = tone(400)
  const chime = tone(740)
  const doorMotor = tone(315, 'triangle')
  const horn = [tone(311, 'triangle'), tone(370, 'triangle'), tone(466), tone(622)]

  function ring(closing: boolean, now: number) {
    const notes = closing ? [988, 740, 988, 740] : [659, 880]
    chime.gain.cancelScheduledValues(now)
    chime.frequency.cancelScheduledValues(now)
    chime.gain.setTargetAtTime(0, now, 0.005)
    notes.forEach((note, i) => {
      const time = now + 0.04 + 0.31 * i
      chime.frequency.setValueAtTime(note, time)
      chime.gain.setValueAtTime(0, time)
      chime.gain.linearRampToValueAtTime(0.086, time + 0.018)
      chime.gain.exponentialRampToValueAtTime(0.0001, time + 0.28)
    })
  }

  function knock(now: number, amount: number) {
    // Two resonances of the same short impulse for the bogie and rail.
    for (const [gain, peak, decay] of [
      [joint.gain, 1.7, 0.032],
      [impact.gain, 0.45, 0.014],
    ] as const) {
      gain.setTargetAtTime(peak * amount, now, 0.002)
      gain.setTargetAtTime(0, now + 0.007, decay)
    }
  }
  return { master, cabin, wheels, wind, drive, inverter, hiss, doorMotor, horn, ring, knock }
}

export class TrainAudio {
  private context?: AudioContext
  private sound?: ReturnType<typeof createSound>
  private announcer?: ReturnType<typeof createAnnouncer>
  private watched?: Sim
  private watch = createWatch()
  private hornHeld = false
  private previousPosition?: number
  private previousDoor = 0
  private doorMotion = 0
  private targets = new WeakMap<AudioParam, number>()
  /** Turns off the synth's wheel, wind and brake noise, for when recorded loops play them. */
  recordedRolling = false
  /** Turns off the synth's motor and inverter tones, for when the caller plays its own. */
  ownMotor = true

  /** Without arguments it makes its own context on the first `start`; the Studio passes its own. */
  constructor(context?: AudioContext, output?: AudioNode) {
    if (!context) return
    this.context = context
    this.sound = createSound(context, output ?? context.destination)
  }

  start() {
    if (typeof AudioContext === 'undefined') return
    if (!this.context) {
      this.context = new AudioContext()
      this.sound = createSound(this.context, this.context.destination)
      this.announcer = createAnnouncer(this.context, this.context.destination)
    }
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
  }

  horn(on: boolean) {
    this.hornHeld = on
  }

  update(sim: Sim, paused: boolean, muted: boolean, cab: boolean) {
    const audio = this.sound
    if (!audio || this.context?.state !== 'running') return
    const now = this.context.currentTime
    const silent = paused || muted
    if (this.announcer) {
      if (this.watched !== sim) {
        this.watched = sim
        this.watch = createWatch()
        this.announcer.clear()
      }
      // Nothing is queued while the run is held, such as the train driving itself behind the menu.
      for (const group of this.watch(sim))
        if (!paused) this.announcer.say(group.map(({ cue, station }) => ({ cue, station: stations[station].en })))
      this.announcer.hear(muted ? 0 : mix.announce, cab, paused)
    }
    const speed = sim.speed / 80
    const rolling = Math.sqrt(speed)
    const load = sim.notch > 0 ? sim.notch / 4 : -sim.notch / 12
    const motor = Math.min(1, sim.speed / 4) * (0.012 + 0.053 * load)
    const pitch = 55 + 2.6 * sim.speed
    const smooth = (param: AudioParam, value: number, tau = 0.065) => {
      if (this.targets.get(param) === value) return
      this.targets.set(param, value)
      param.setTargetAtTime(value, now, tau)
    }
    smooth(audio.master.gain, silent ? 0 : cab ? 0.22 : 0.3, 0.025)
    smooth(audio.cabin.frequency, cab ? 1700 : 12000)
    smooth(audio.wheels.frequency, 72 + speed * 65)
    smooth(audio.wheels.gain, this.recordedRolling ? 0 : 1.25 * rolling)
    smooth(audio.wind.frequency, 470 + speed * 560)
    smooth(audio.wind.gain, this.recordedRolling ? 0 : 0.36 * speed)
    smooth(audio.drive.frequency, pitch)
    smooth(audio.drive.gain, this.ownMotor ? motor : 0)
    smooth(audio.inverter.frequency, pitch * 4.02)
    smooth(audio.inverter.gain, this.ownMotor ? motor * 0.27 : 0)
    if (paused) this.hornHeld = false
    audio.horn.forEach((note, i) => {
      smooth(note.gain, this.hornHeld ? HORN_VOLUMES[i] : 0, this.hornHeld ? 0.022 : 0.065)
    })

    const previous = this.previousPosition ?? sim.position
    // Two axles 2.2 m apart crossing each 25 m joint, including in reverse.
    if (!silent && Math.abs(sim.position - previous) < 10) {
      for (const axle of [0, 2.2]) {
        if (Math.floor((previous - axle) / 25) !== Math.floor((sim.position - axle) / 25)) {
          audio.knock(now, rolling)
          break
        }
      }
    }
    this.previousPosition = sim.position

    const sliding = sim.doors > 0 && sim.doors < 1
    const motion = sliding ? Math.sign(sim.doors - this.previousDoor) || this.doorMotion : 0
    if (!silent && motion && motion !== this.doorMotion) audio.ring(motion < 0, now)
    if (!silent && !motion && this.doorMotion && !sim.speed) audio.knock(now, 0.85)
    const braking = Math.max(0, -sim.notch / 8) * Math.min(1, sim.speed / 5)
    smooth(audio.hiss.gain, sliding ? 0.21 : this.recordedRolling ? 0 : braking * 0.093)
    smooth(audio.doorMotor.frequency, 238 + 100 * Math.sin(Math.PI * sim.doors))
    smooth(audio.doorMotor.gain, sliding ? 0.039 : 0, 0.035)
    this.previousDoor = sim.doors
    this.doorMotion = motion
  }
}
