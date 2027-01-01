import { RATE } from './daynight'
import { stations, type Sim } from './sim'
import { line6 } from './route.ts'
import { dimsFor } from './stationgen/types.ts'
import { createStationReverb, reverbShare, zoneAmount, type Zone } from './sound/station-reverb.ts'
import mix from './sound/mix.json' with { type: 'json' }
import { createAnnouncer } from './sound/announcer'
import { createAzan, PRAYERS, type PrayerClock } from './sound/azan.ts'
import durations from './sound/azan-clips.json' with { type: 'json' }
import { createAzanPlayer, type AzanListener } from './sound/azan-player.ts'
import { DESK } from './sound/channels.ts'
import { createMixer, dbToGain, type Mixer } from './sound/mixer.ts'
import mosques from './sound/mosques.json' with { type: 'json' }
import { createClips, THUMP_CLIP } from './sound/clips.ts'
import { createExterior } from './sound/exterior.ts'
import { createWhine } from './sound/motor-whine.ts'
import { createNormaliser } from './sound/master.ts'
import { createWatch } from './sound/lines'
import { createAmbience, type Listener } from './sound/ambience.ts'
import type { CityDescription } from './sound/soundscape.ts'
import { createTrainSound, type TrainSound } from './sound/train.ts'
import { DECK, type Vec3 } from './sound/space.ts'

// Saving the mix in the Studio must not reload the page; new levels are taken up as they are.
if (import.meta.hot) import.meta.hot.accept('./sound/mix.json', (fresh) => void (fresh && Object.assign(mix, fresh.default)))

const HORN_VOLUMES = [0.17, 0.14, 0.058, 0.04]
/**
 * Fallback train synth levels (used only in the Studio Sound Mix panel's synth mode, or briefly
 * while the recorded train loops are still decoding).
 */
const DECK_LEVEL = 0.85
const BODY_LEVEL = 0.3
const RING_LEVEL = 0.12
const WHINE_LEVEL = 0.09
const WHEELS_OUT = 0.43
const WIND_OUT = 0.03
const JOINTS_OUT = 0.17

const DEFAULT_INSIDE: Vec3 = { x: 0, y: DECK + 2.5, z: 4.5 }
const DEFAULT_OUTSIDE: Vec3 = { x: -4.7, y: DECK + 2.3, z: 12 }

const STATION_ZONES = stations.map(stationZone)

/** The box round a station's platforms. Its middle is 60 m short of the stop mark, between the two tracks. */
function stationZone({ at, length }: (typeof stations)[number]): Zone {
  const dims = dimsFor('side', length)
  const { x, z, dirX, dirZ } = line6.frame(at - 60)
  const rail = line6.grade(at - 60)
  return { x: x - dirZ * 2.15, z: z + dirX * 2.15, dirX, dirZ, halfLength: dims.length / 2, halfWidth: dims.half, bottom: rail + dims.yDeck, top: rail + dims.yEave }
}

function createSound(ctx: AudioContext, output: AudioNode) {
  const master = ctx.createGain()
  master.gain.value = 0
  master.connect(output)

  const cabin = ctx.createBiquadFilter()
  cabin.type = 'lowpass'
  cabin.frequency.value = 12000
  cabin.Q.value = -3
  cabin.connect(master)

  function level(input: AudioNode, dest: AudioNode = cabin) {
    const gain = ctx.createGain()
    gain.gain.value = 0
    input.connect(gain).connect(dest)
    return gain.gain
  }

  // Each band draws from one loop of generated noise.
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
  const horn = [tone(311, 'triangle'), tone(370, 'triangle'), tone(466), tone(622)]

  function knock(now: number, amount: number) {
    for (const [gain, peak, decay] of [
      [joint.gain, 1.7, 0.032],
      [impact.gain, 0.45, 0.014],
    ] as const) {
      gain.setTargetAtTime(peak * amount, now, 0.002)
      gain.setTargetAtTime(0, now + 0.007, decay)
    }
  }
  return { master, cabin, wind, drive, inverter, hiss, horn, knock }
}

/** Horn synth only (used alongside the recorded train engine in the game). */
function createHorn(ctx: AudioContext, output: AudioNode) {
  const master = ctx.createGain()
  master.gain.value = 1
  master.connect(output)
  const notes = [311, 370, 466, 622].map((hz, i) => {
    const osc = ctx.createOscillator()
    osc.type = i < 2 ? 'triangle' : 'sine'
    osc.frequency.value = hz
    const gain = ctx.createGain()
    gain.gain.value = 0
    osc.connect(gain).connect(master)
    osc.start()
    return gain.gain
  })
  return { master, notes }
}

/** Steel wheels on the rail (fallback while recorded train engine loads). */
function createWheels(ctx: AudioContext, output: AudioNode) {
  const gain = ctx.createGain()
  gain.gain.value = 0
  gain.connect(output)
  const source = ctx.createBufferSource()
  source.loop = true
  source.connect(gain)
  void fetch('/audio/train/wheels.ogg')
    .then((response) => response.arrayBuffer())
    .then((data) => ctx.decodeAudioData(data))
    .then((buffer) => {
      source.buffer = buffer
      source.start()
    })
    .catch(() => {})
  return { gain: gain.gain, rate: source.playbackRate }
}

export class TrainAudio {
  private context?: AudioContext
  private mixerMuted?: boolean
  private lastMix?: typeof mix.mixer
  private normaliser?: ReturnType<typeof createNormaliser>
  /** Where everything is played to (before the normaliser). */
  private output?: AudioNode
  private mixer?: Mixer
  private reverb?: ReturnType<typeof createStationReverb>
  private sound?: ReturnType<typeof createSound>
  private hornSynth?: ReturnType<typeof createHorn>
  private wheels?: ReturnType<typeof createWheels>
  private exterior?: ReturnType<typeof createExterior>
  private whine?: ReturnType<typeof createWhine>
  private trainSound?: TrainSound
  private trainLoading = false
  private announcer?: ReturnType<typeof createAnnouncer>
  private watched?: Sim
  private watch = createWatch()
  private hornHeld = false
  private previousPosition?: number
  private clips?: ReturnType<typeof createClips>
  private doorsAsked = false
  private standing = false
  private targets = new WeakMap<AudioParam, number>()
  private schedule = createAzan(mosques, durations)
  private mosques?: { player: ReturnType<typeof createAzanPlayer>; outputs: GainNode[] }
  private azanSince = 0
  private cityDesc?: CityDescription
  private ambience?: ReturnType<typeof createAmbience>
  private ambienceGain?: GainNode
  /** Turns off the synth's wind and brake noise, for when recorded loops play them. */
  recordedRolling = false
  /** Turns off the synth's motor and inverter tones, for when the caller plays its own. */
  ownMotor = true
  private standalone = false

  /** Without arguments it makes its own context on the first `start`; the Studio passes its own. */
  constructor(context?: AudioContext, output?: AudioNode) {
    if (!context) return
    this.standalone = true
    this.context = context
    this.output = output ?? this.master(context)
    this.sound = createSound(context, this.output)
  }

  private master(context: AudioContext) {
    this.normaliser = createNormaliser(context, context.destination, mix.normaliser)
    return this.normaliser.input
  }

  start() {
    if (typeof AudioContext === 'undefined') return
    if (!this.context) {
      // 'playback' gives a larger hardware buffer so occasional render stalls don't crackle/drop audio.
      const ctx = (this.context = new AudioContext({ latencyHint: 'playback' }))
      this.output = this.master(ctx)
      const mixer = (this.mixer = createMixer(ctx, this.output, DESK, undefined, { meters: false }))
      mixer.set(mix.mixer)
      // Station reverb returns under the master fader, fed by train, door, and station groups
      // (including platform crowd and announcements).
      const reverb = (this.reverb = createStationReverb(ctx, mixer.master))
      for (const id of ['train', 'door', 'station'] as const) mixer.group(id).connect(reverb.input)
      // Horn goes through the train's motors channel so it shares interior trim and station reverb.
      this.hornSynth = createHorn(ctx, mixer.input('motors'))
      this.announcer = createAnnouncer(ctx, mixer.input('announce'))
      // Load the full recorded Dhaka Metro train engine; only fall back to synth if loading fails
      // (otherwise the fallback's duplicate oscillators/whine keep burning the audio thread silently).
      if (!this.trainLoading && !this.trainSound) {
        this.trainLoading = true
        void createTrainSound(ctx, (ch) => mixer.input(ch), () => mix)
          .then((engine) => {
            this.trainSound = engine
            if (this.sound) this.sound.master.gain.setTargetAtTime(0, ctx.currentTime, 0.08)
          })
          .catch((err) => {
            console.warn('Recorded train audio failed to load; using synth fallback.', err)
            this.ensureFallback(ctx, mixer)
          })
      }
    }
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
  }

  private ensureFallback(ctx: AudioContext, mixer: Mixer) {
    if (this.sound) return
    this.sound = createSound(ctx, mixer.input('motors'))
    this.wheels = createWheels(ctx, this.sound.cabin)
    this.exterior = createExterior(ctx, { rumble: this.sound.cabin, roll: this.sound.cabin, body: this.sound.cabin })
    this.whine = createWhine(ctx, this.sound.cabin)
    this.clips = createClips(ctx, mixer.input('doors'), { platform: mixer.input('beeps'), thump: mixer.input('thump') })
  }

  /** Gives the positioned city soundscape the map data to play from. */
  setCity(city: CityDescription) {
    this.cityDesc = city
    if (this.ambience) {
      this.ambience.dispose()
      this.ambience = undefined
    }
  }

  /** Call every frame: the positioned city soundscape round the listener, routed through the desk. */
  city(paused: boolean, muted: boolean, listener: Listener) {
    const ctx = this.context
    if (!ctx || !this.cityDesc || ctx.state !== 'running') return
    if (!this.ambience) {
      const mixer = this.mixer
      if (mixer) {
        this.ambience = createAmbience(ctx, mixer.master, this.cityDesc, {
          channel: (id) => mixer.input(id),
        })
      } else {
        this.ambienceGain = ctx.createGain()
        this.ambienceGain.gain.value = 0
        this.ambienceGain.connect(this.output!)
        this.ambience = createAmbience(ctx, this.ambienceGain, this.cityDesc)
      }
    }
    if (this.ambienceGain) {
      const target = paused || muted ? 0 : dbToGain(mix.mixer.output.db)
      this.ambienceGain.gain.setTargetAtTime(target, ctx.currentTime, 0.08)
    }
    if (!paused && !muted) this.ambience.update(listener, mix.ambience)
  }

  /** Stops the calls to prayer where they are; `prayers` takes them up again. */
  hush() {
    this.mosques?.player.hush()
  }

  /**
   * Call every frame: the calls to prayer, on the game's clock and from the mosques round the
   * `listener`. While `paused` they stand still; muted, they go on unheard.
   */
  prayers(dt: number, clock: PrayerClock & { speed: number }, paused: boolean, muted: boolean, listener: AzanListener) {
    if (paused) return this.hush()
    this.schedule.tick(Math.min(dt, 0.25), clock)
    const ctx = this.context
    if (ctx?.state !== 'running') return
    this.azanSince += dt
    if (this.azanSince < 0.2) return
    this.azanSince = 0
    if (!this.mosques) {
      const mixer = this.mixer
      const outputs = [ctx.createGain(), ctx.createGain()]
      if (mixer) {
        outputs[0].connect(mixer.input('azanRegular'))
        outputs[1].connect(mixer.input('azanFajr'))
      } else {
        for (const node of outputs) node.connect(this.output!)
      }
      const player = createAzanPlayer(ctx, this.schedule, mosques, {
        output: (fajr) => outputs[+fajr],
        width: () => mix.mixer.output.width,
        doorsOpen: () => mix.inside.doorsOpen,
      })
      this.mosques = { player, outputs }
    }
    this.mosques.outputs.forEach((node) => {
      node.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.05)
    })
    const soon = clock.frozen ? [] : PRAYERS.filter((p) => (((this.schedule.times[p] - clock.hour + 24) % 24) * 3600) / (RATE * clock.speed) < 10)
    void this.mosques.player.prepare(soon.flatMap((p) => (p === 'fajr' ? ['fajr' as const] : ['azeez' as const, 'beautiful' as const])))
    this.mosques.player.update(listener, mix.azan)
  }

  /** Call every frame: mixer desk levels, inside-train muffling, and station reverb. */
  surroundings(listener: AzanListener, muted = false) {
    if (this.context?.state !== 'running') return
    const { x, y, z, inside = false, doors = 0 } = listener
    if (this.mixer) {
      if (import.meta.hot || this.mixerMuted !== muted || this.lastMix !== mix.mixer) {
        this.mixerMuted = muted
        this.lastMix = mix.mixer
        this.mixer.set(muted ? { ...mix.mixer, output: { ...mix.mixer.output, db: -60 } } : mix.mixer)
      }
      this.mixer.interior(mix.interior, inside, doors)
    }
    if (this.reverb) {
      const settings = mix.stationReverb
      let near = 0
      for (const zone of STATION_ZONES) {
        const amt = zoneAmount(zone, x, y, z, settings.fade)
        if (amt > near) near = amt
      }
      this.reverb.update(settings, near * reverbShare(inside, doors, settings.inside))
    }
  }

  horn(on: boolean) {
    this.hornHeld = on
  }

  update(sim: Sim, paused: boolean, muted: boolean, cab: boolean, local?: Vec3) {
    if (this.context?.state !== 'running') return
    this.normaliser?.set(mix.normaliser)
    const now = this.context.currentTime
    const silent = paused || muted
    const smooth = (param: AudioParam, value: number, tau = 0.065) => {
      if (this.targets.get(param) === value) return
      this.targets.set(param, value)
      param.setTargetAtTime(value, now, tau)
    }

    if (this.announcer) {
      if (this.watched !== sim) {
        this.watched = sim
        this.watch = createWatch()
        this.announcer.clear()
        this.doorsAsked = sim.openRequested
        this.standing = false
      }
      for (const group of this.watch(sim))
        if (!paused) this.announcer.say(group.map(({ cue, station }) => ({ cue, station: stations[station].en })))
      this.announcer.hear(muted ? 0 : mix.announce, cab, paused)
    }

    if (paused) this.hornHeld = false

    // Recorded train engine (game mode)
    if (this.trainSound && !this.standalone) {
      const pos: Vec3 = local ?? (cab ? DEFAULT_INSIDE : DEFAULT_OUTSIDE)
      const heard = this.trainSound.update(
        { train: !silent, speed: sim.speed, notch: sim.notch, inside: cab, oldNoise: false, position: sim.position },
        pos,
        sim.doors,
      )
      if (!silent && sim.openRequested !== this.doorsAsked) this.trainSound.doors(sim.openRequested)
      if (!sim.speed) this.standing = true
      else if (this.standing && sim.notch > 0 && sim.speed >= mix.thumpSpeed) {
        this.standing = false
        if (!silent && cab) this.trainSound.thump()
      }
      this.doorsAsked = sim.openRequested
      if (this.hornSynth) {
        const level = this.hornHeld && !silent ? mix.master * (cab ? 1 : heard.track) : 0
        this.hornSynth.notes.forEach((gain, i) => {
          smooth(gain, level * HORN_VOLUMES[i], this.hornHeld ? 0.022 : 0.065)
        })
      }
      if (this.sound) smooth(this.sound.master.gain, 0, 0.05)
      this.previousPosition = sim.position
      return
    }

    // Fallback synth (Studio Sound Mix synth mode, or briefly while recorded loops decode)
    const audio = this.sound
    if (!audio) return
    if (this.clips) {
      this.clips.hear(silent ? 0 : mix.train.doors * (cab ? 1 : 0.6), cab, sim.doors, mix.inside.platformBeeps)
      if (!silent && sim.openRequested !== this.doorsAsked) this.clips.doors(sim.openRequested)
      if (!sim.speed) this.standing = true
      else if (this.standing && sim.notch > 0 && sim.speed >= mix.thumpSpeed) {
        this.standing = false
        if (!silent && cab) this.clips.play(THUMP_CLIP)
      }
      this.doorsAsked = sim.openRequested
    }
    const speed = sim.speed / 80
    const rolling = Math.sqrt(speed)
    const load = sim.notch > 0 ? sim.notch / 4 : -sim.notch / 12
    const motor = Math.min(1, sim.speed / 4) * (0.012 + 0.053 * load)
    const pitch = 55 + 2.6 * sim.speed
    const out = (share: number) => (cab ? 1 : share)
    this.exterior?.set(sim.speed, cab ? 0 : mix.outside.deck * DECK_LEVEL, cab ? 0 : mix.outside.ring * RING_LEVEL, 0, cab ? 0 : mix.outside.deck * BODY_LEVEL)
    this.whine?.set(sim.speed, sim.notch, cab ? 0 : mix.outside.whine * WHINE_LEVEL)
    smooth(audio.master.gain, silent ? 0 : cab ? 0.22 : 0.3, 0.025)
    smooth(audio.cabin.frequency, cab ? 1700 : 12000)
    if (this.wheels) {
      smooth(this.wheels.rate, 0.8 + 0.3 * speed)
      smooth(this.wheels.gain, rolling * out(mix.outside.rolling * WHEELS_OUT))
    }
    smooth(audio.wind.frequency, 470 + speed * 560)
    smooth(audio.wind.gain, this.recordedRolling ? 0 : 0.36 * speed * out(mix.outside.wind * WIND_OUT))
    smooth(audio.drive.frequency, pitch)
    smooth(audio.drive.gain, this.ownMotor ? motor * out(mix.outside.motors) : 0)
    smooth(audio.inverter.frequency, pitch * 4.02)
    smooth(audio.inverter.gain, this.ownMotor ? motor * 0.27 * out(mix.outside.motors) : 0)
    audio.horn.forEach((note, i) => {
      smooth(note.gain, this.hornHeld ? HORN_VOLUMES[i] : 0, this.hornHeld ? 0.022 : 0.065)
    })

    const previous = this.previousPosition ?? sim.position
    if (!silent && Math.abs(sim.position - previous) < 10) {
      for (const axle of [0, 2.2]) {
        if (Math.floor((previous - axle) / 25) !== Math.floor((sim.position - axle) / 25)) {
          audio.knock(now, rolling * out(mix.outside.joints * JOINTS_OUT))
          break
        }
      }
    }
    this.previousPosition = sim.position

    const sliding = sim.doors > 0 && sim.doors < 1
    const braking = Math.max(0, -sim.notch / 8) * Math.min(1, sim.speed / 5)
    smooth(audio.hiss.gain, sliding ? 0.21 : this.recordedRolling ? 0 : braking * 0.093)
  }
}
