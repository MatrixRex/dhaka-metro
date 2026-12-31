import { RATE } from './daynight'
import { stations, type Sim } from './sim'
import { line6 } from './route.ts'
import { dimsFor } from './stationgen/types.ts'
import { createInteriorBus } from './sound/interior.ts'
import { createStationReverb, reverbShare, zoneAmount, type Zone } from './sound/station-reverb.ts'
import mix from './sound/mix.json' with { type: 'json' }
import { createAnnouncer } from './sound/announcer'
import { createAzan, PRAYERS, type PrayerClock } from './sound/azan.ts'
import durations from './sound/azan-clips.json' with { type: 'json' }
import { createAzanPlayer, type AzanListener } from './sound/azan-player.ts'
import { DESK } from './sound/channels.ts'
import { channelGain, dbToGain } from './sound/mixer.ts'
import mosques from './sound/mosques.json' with { type: 'json' }
import { createClips, THUMP_CLIP } from './sound/clips.ts'
import { createExterior } from './sound/exterior.ts'
import { createWhine } from './sound/motor-whine.ts'
import { createNormaliser } from './sound/master.ts'
import { createWatch } from './sound/lines'
import { createAmbience, type Listener } from './sound/ambience.ts'
import type { CityDescription } from './sound/soundscape.ts'

// Saving the mix in the Studio must not reload the page; new levels are taken up as they are.
if (import.meta.hot) import.meta.hot.accept('./sound/mix.json', (fresh) => void (fresh && Object.assign(mix, fresh.default)))

const HORN_VOLUMES = [0.17, 0.14, 0.058, 0.04]
/**
 * The train heard from outside in the game, which has no recorded motor or rumble loops: the levels of
 * the layers of sound/exterior.ts (rumble and body times mix.json outside.deck, ringing times
 * outside.ring), and of the synth's own sounds against their `outside` shares. Its motor tones give way to the
 * motors' whine (sound/motor-whine.ts, times mix.json outside.whine).
 */
const DECK_LEVEL = 0.85
const BODY_LEVEL = 0.3
const RING_LEVEL = 0.12
const WHINE_LEVEL = 0.09
const WHEELS_OUT = 0.43
const WIND_OUT = 0.03
const JOINTS_OUT = 0.17

/** The box round a station's platforms. Its middle is 60 m short of the stop mark, between the two tracks. */
function stationZone({ at, length }: (typeof stations)[number]): Zone {
  const dims = dimsFor('side', length)
  const { x, z, dirX, dirZ } = line6.frame(at - 60)
  const rail = line6.grade(at - 60)
  return { x: x - dirZ * 2.15, z: z + dirX * 2.15, dirX, dirZ, halfLength: dims.length / 2, halfWidth: dims.half, bottom: rail + dims.yDeck, top: rail + dims.yEave }
}

/** The game's part of the mixing desk's groups, each with its inside trim; all but the azan echo in stations. */
function createGroups(ctx: AudioContext, output: AudioNode) {
  const reverb = createStationReverb(ctx, output)
  const buses = { train: createInteriorBus(ctx), door: createInteriorBus(ctx), station: createInteriorBus(ctx), prayer: createInteriorBus(ctx) }
  for (const [id, bus] of Object.entries(buses)) {
    bus.output.connect(output)
    if (id !== 'prayer') bus.output.connect(reverb.input)
  }
  return { buses, reverb }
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

  function level(input: AudioNode, output: AudioNode = cabin) {
    const gain = ctx.createGain()
    gain.gain.value = 0
    input.connect(gain).connect(output)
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
    // Two resonances of the same short impulse for the bogie and rail.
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

/** Steel wheels on the rail (tools/audio/wheels.py), silent until the loop is loaded and the train moves. */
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
  private normaliser?: ReturnType<typeof createNormaliser>
  /** Where everything is played to. */
  private output?: AudioNode
  private sound?: ReturnType<typeof createSound>
  private wheels?: ReturnType<typeof createWheels>
  private exterior?: ReturnType<typeof createExterior>
  private whine?: ReturnType<typeof createWhine>
  private announcer?: ReturnType<typeof createAnnouncer>
  private groups?: ReturnType<typeof createGroups>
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

  /** Without arguments it makes its own context on the first `start`; the Studio passes its own. */
  constructor(context?: AudioContext, output?: AudioNode) {
    if (!context) return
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
      this.context = new AudioContext()
      this.output = this.master(this.context)
      this.groups = createGroups(this.context, this.output)
      const { train, door, station } = this.groups.buses
      this.sound = createSound(this.context, train.input)
      this.wheels = createWheels(this.context, this.sound.cabin)
      this.exterior = createExterior(this.context, { rumble: this.sound.cabin, roll: this.sound.cabin, body: this.sound.cabin })
      this.whine = createWhine(this.context, this.sound.cabin)
      this.announcer = createAnnouncer(this.context, station.input)
      this.clips = createClips(this.context, door.input, { thump: train.input })
    }
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
  }

  /** Gives the positioned city soundscape the map data to play from. */
  setCity(city: CityDescription) {
    this.cityDesc = city
    if (this.ambience) {
      this.ambience.dispose()
      this.ambience = undefined
    }
  }

  /** Call every frame: the positioned city soundscape round the listener. */
  city(paused: boolean, muted: boolean, listener: Listener) {
    const ctx = this.context
    if (!ctx || !this.cityDesc || ctx.state !== 'running') return
    if (!this.ambience) {
      this.ambienceGain = ctx.createGain()
      this.ambienceGain.gain.value = 0
      this.ambienceGain.connect(this.output!)
      this.ambience = createAmbience(ctx, this.ambienceGain, this.cityDesc)
    }
    const target = paused || muted ? 0 : dbToGain(mix.mixer.output.db)
    this.ambienceGain!.gain.setTargetAtTime(target, ctx.currentTime, 0.08)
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
      const outputs = [ctx.createGain(), ctx.createGain()]
      for (const node of outputs) node.connect(this.groups?.buses.prayer.input ?? this.output!)
      const player = createAzanPlayer(ctx, this.schedule, mosques, {
        output: (fajr) => outputs[+fajr],
        width: () => mix.mixer.output.width,
        doorsOpen: () => mix.inside.doorsOpen,
      })
      this.mosques = { player, outputs }
    }
    // The mixing desk's trims for these two strips count here too.
    const group = DESK.find((g) => g.id === 'prayer')!
    this.mosques.outputs.forEach((node, i) => {
      const trim = channelGain(mix.mixer, new Set(), group.id, group.channels[i][0]) * dbToGain(mix.mixer.groups.prayer.db + mix.mixer.output.db)
      node.gain.setTargetAtTime(muted ? 0 : trim, ctx.currentTime, 0.05)
    })
    // Fetched a few seconds ahead, so that the first mosques are on time.
    const soon = clock.frozen ? [] : PRAYERS.filter((p) => (((this.schedule.times[p] - clock.hour + 24) % 24) * 3600) / (RATE * clock.speed) < 10)
    void this.mosques.player.prepare(soon.flatMap((p) => (p === 'fajr' ? ['fajr' as const] : ['azeez' as const, 'beautiful' as const])))
    this.mosques.player.update(listener, mix.azan)
  }

  /** Call every frame: how each group sounds in the train, and the reverb of a station round the listener. */
  surroundings(listener: AzanListener) {
    if (!this.groups || this.context?.state !== 'running') return
    const { x, y, z, inside = false, doors = 0 } = listener
    for (const [id, bus] of Object.entries(this.groups.buses)) bus.set(mix.interior[id as keyof typeof mix.interior], inside, doors)
    const settings = mix.stationReverb
    const near = Math.max(...stations.map((station) => zoneAmount(stationZone(station), x, y, z, settings.fade)))
    this.groups.reverb.update(settings, near * reverbShare(inside, doors, settings.inside))
  }

  horn(on: boolean) {
    this.hornHeld = on
  }

  update(sim: Sim, paused: boolean, muted: boolean, cab: boolean) {
    const audio = this.sound
    if (!audio || this.context?.state !== 'running') return
    this.normaliser?.set(mix.normaliser)
    const now = this.context.currentTime
    const silent = paused || muted
    if (this.announcer) {
      if (this.watched !== sim) {
        this.watched = sim
        this.watch = createWatch()
        this.announcer.clear()
        this.doorsAsked = sim.openRequested
        this.standing = false
      }
      // Nothing is queued while the run is held, such as the train driving itself behind the menu.
      for (const group of this.watch(sim))
        if (!paused) this.announcer.say(group.map(({ cue, station }) => ({ cue, station: stations[station].en })))
      this.announcer.hear(muted ? 0 : mix.announce, cab, paused)
    }
    if (this.clips) {
      // The door sounds start with the button, ahead of the doors: they beep before they move.
      this.clips.hear(silent ? 0 : mix.train.doors * (cab ? 1 : 0.6), cab, sim.doors, mix.inside.platformBeeps)
      if (!silent && sim.openRequested !== this.doorsAsked) this.clips.doors(sim.openRequested)
      // Once each time the train pulls away from a stand, when it gets up to the thump's speed. It is only heard inside.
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
    // Heard from outside, some of the car's own sounds are weaker (mix.json `outside`).
    const out = (share: number) => (cab ? 1 : share)
    this.exterior?.set(sim.speed, cab ? 0 : mix.outside.deck * DECK_LEVEL, cab ? 0 : mix.outside.ring * RING_LEVEL, 0, cab ? 0 : mix.outside.deck * BODY_LEVEL)
    this.whine?.set(sim.speed, sim.notch, cab ? 0 : mix.outside.whine * WHINE_LEVEL)
    const smooth = (param: AudioParam, value: number, tau = 0.065) => {
      if (this.targets.get(param) === value) return
      this.targets.set(param, value)
      param.setTargetAtTime(value, now, tau)
    }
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
    if (paused) this.hornHeld = false
    audio.horn.forEach((note, i) => {
      smooth(note.gain, this.hornHeld ? HORN_VOLUMES[i] : 0, this.hornHeld ? 0.022 : 0.065)
    })

    const previous = this.previousPosition ?? sim.position
    // Two axles 2.2 m apart crossing each 25 m joint, including in reverse.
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
