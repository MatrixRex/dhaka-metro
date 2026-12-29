// Plays the city soundscape around a listener. Everything has a place in the world, so turning turns
// the sound:
// - layers: long pre-mixed takes cut into random overlapping pieces (street, people and quiet round
//   the listener; traffic at junctions; crowds on platforms),
// - vehicles driving the roads (traffic.ts), with their engines, tyres, Doppler shift and horns,
// - scattered creatures and construction sites (soundscape.ts).
// Cheap panners (equalpower, not HRTF); a kind of file is loaded when it is first needed.
import { playBell, playCut, playHorn, hornPattern } from './horns.ts'
import { areaLevels, createSoundscape, KINDS, type CityDescription, type Firing, type SoundscapeOptions } from './soundscape.ts'
import { createTraffic, doppler, VEHICLES, type Honk, type TrafficOptions, type Vehicle, type VehicleKind } from './traffic.ts'
import mix from './mix.json' with { type: 'json' }

export type AmbienceLevels = typeof mix.ambience
/**
 * World metres; fx, fz is the way the listener faces, on the ground. `inside` the train the city is
 * muffled by the `inside...` levels, less so as the doors open (`doors`, 0 to 1).
 */
export type Listener = { x: number; y: number; z: number; fx: number; fz: number; inside?: boolean; doors?: number }

const CITY = '/audio/city/'
/** Recordings elsewhere that are layers here. */
const OTHERS: Record<string, string[]> = {
  crowd: ['/audio/crowd/crowd-mid.ogg'],
  birds: ['/audio/environment/birds.ogg'],
  wind: ['/audio/environment/wind.ogg'],
}
const BEDS = ['junction', 'street', 'people', 'quiet'] as const
const ENGINES = ['truck', 'bus', 'car', 'bike', 'cng'] as const
const CLIPS = ['car', 'bus', 'bike', 'bell', 'crow', 'bird', 'build', 'dog'] as const
const GROUPS = [...Object.keys(OTHERS), ...BEDS.map((n) => `beds/${n}`), ...ENGINES.map((n) => `engines/${n}`), ...CLIPS]

/** A piece of a layer is this long, and overlaps the next by FADE seconds. */
const PIECE = [8, 16]
const FADE = 3
const FADE_IN = Float32Array.from({ length: 32 }, (_, i) => Math.sin((i / 31) * (Math.PI / 2)))
const FADE_OUT = Float32Array.from(FADE_IN).reverse()

/** Layers round the listener: the files, the level when fully there, and the two ways they come from (degrees). */
const AROUND = [
  { group: 'beds/street', area: 'street', gain: 0.55, angles: [30, 210] },
  { group: 'beds/people', area: 'people', gain: 0.4, angles: [120, 300] },
  { group: 'beds/quiet', area: 'quiet', gain: 0.24, angles: [75, 255] },
  { group: 'birds', area: 'quiet', gain: 0.1, angles: [160] },
  { group: 'wind', area: 'quiet', gain: 0.1, angles: [340] },
] as const
const AWAY = 10

/** Engine level, and the distance it is heard at full level, for each vehicle. */
const VOICES: Record<VehicleKind, { gain: number; ref: number; bank?: 'car' | 'bus' | 'bike'; bankRate?: number }> = {
  truck: { gain: 0.9, ref: 10, bank: 'bus', bankRate: 0.85 },
  bus: { gain: 0.8, ref: 10, bank: 'bus' },
  car: { gain: 0.45, ref: 7, bank: 'car' },
  bike: { gain: 0.45, ref: 7, bank: 'bike' },
  cng: { gain: 0.55, ref: 7, bank: 'bike', bankRate: 1.15 },
  rickshaw: { gain: 0, ref: 6 },
}
/** Most horns and bells at once. */
const HORNS_AT_ONCE = 5

export function createAmbience(
  ctx: BaseAudioContext,
  output: AudioNode,
  city: CityDescription,
  options: Omit<SoundscapeOptions, 'seconds'> & Pick<TrafficOptions, 'honkRate'> & { onFire?: (firing: Firing) => void } = {},
) {
  let disposed = false
  const manifest: Promise<string[]> = fetch(`${CITY}index.json`)
    .then((response) => response.json())
    .catch(() => [])
  const groups = new Map<string, { list: AudioBuffer[]; bytes: number; done: Promise<void> }>()

  /** Every sound here comes from a point, so one channel is enough, and half the memory. */
  function mono(buffer: AudioBuffer) {
    if (buffer.numberOfChannels === 1) return buffer
    const one = ctx.createBuffer(1, buffer.length, buffer.sampleRate)
    const out = one.getChannelData(0)
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c)
      for (let i = 0; i < out.length; i++) out[i] += data[i] / buffer.numberOfChannels
    }
    return one
  }
  async function load(url: string) {
    try {
      const response = await fetch(url)
      if (!response.ok) return
      return mono(await ctx.decodeAudioData(await response.arrayBuffer()))
    } catch {
      // A missing recording is left out.
    }
  }
  /** A kind of recording: its buffers, loaded from the first time this is asked. */
  function need(name: string) {
    let group = groups.get(name)
    if (group) return group
    const made = (group = { list: [] as AudioBuffer[], bytes: 0, done: Promise.resolve() })
    groups.set(name, made)
    const variant = new RegExp(`^${name}(-\\d+)?\\.ogg$`)
    made.done = manifest.then(async (files) => {
      const urls = OTHERS[name] ?? files.filter((file) => variant.test(file)).map((file) => CITY + file)
      for (const buffer of await Promise.all(urls.map(load))) {
        if (!buffer) continue
        made.list.push(buffer)
        made.bytes += buffer.length * 4
      }
    })
    return made
  }

  const scape = createSoundscape(city, {
    ...options,
    seconds: (kind, pick) => {
      const { list } = need(kind)
      return list.length ? list[Math.floor(pick * list.length)].duration : 0
    },
  })
  const traffic = createTraffic(city.roads, city.junctions, { seed: options.seed, honkRate: options.honkRate })

  function gain(to: AudioNode, value = 1) {
    const node = ctx.createGain()
    node.gain.value = value
    node.connect(to)
    return node
  }
  function lowpass(to: AudioNode) {
    const node = ctx.createBiquadFilter()
    node.type = 'lowpass'
    node.frequency.value = 20000
    node.connect(to)
    return node
  }
  const master = gain(output, 0)
  // Two ways to the ears: the steady city, and the loud things (horns, heavy vehicles), which come
  // through the train's body a little better.
  const steadyFilter = lowpass(master)
  const steady = gain(steadyFilter)
  const loudFilter = lowpass(master)
  const loud = gain(loudFilter)
  const buses = {
    bed: gain(steady),
    traffic: gain(steady),
    crowd: gain(steady),
    oneOffs: gain(steady),
    light: gain(steady),
    heavy: gain(loud),
    horns: gain(loud),
  }

  function panner(to: AudioNode, ref: number) {
    const node = ctx.createPanner()
    node.panningModel = 'equalpower'
    node.distanceModel = 'inverse'
    node.refDistance = ref
    node.connect(to)
    return node
  }
  const ease = (param: AudioParam, value: number, seconds: number) => param.setTargetAtTime(value, ctx.currentTime, seconds)
  // Places and the listener step to each new value, twenty times a second, and are never eased: while
  // one of them is gliding, Chrome works out every panner sample by sample, at six times the cost.
  function set(param: AudioParam, value: number) {
    if (param.value === Math.fround(value)) return
    param.cancelScheduledValues(0)
    param.setValueAtTime(value, ctx.currentTime)
  }
  function place(node: PannerNode, x: number, y: number, z: number) {
    if (!node.positionX) return node.setPosition(x, y, z)
    set(node.positionX, x)
    set(node.positionY, y)
    set(node.positionZ, z)
  }

  // The layers. A chain is one run of cross-faded random pieces from one direction or place; two
  // chains of a layer never repeat together.
  type Chain = { level: GainNode; panner: PannerNode; next: number; sources: Set<AudioBufferSourceNode> }
  function chain(bus: AudioNode, ref: number): Chain {
    const level = gain(bus, 0)
    return { level, panner: panner(level, ref), next: 0, sources: new Set() }
  }
  function feed(c: Chain, group: string) {
    const { list } = need(group)
    if (!list.length) return
    const now = ctx.currentTime
    while (c.next < now + 3) {
      const start = Math.max(c.next, now + 0.01)
      const length = PIECE[0] + Math.random() * (PIECE[1] - PIECE[0])
      const buffer = list[Math.floor(Math.random() * list.length)]
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.playbackRate.value = 0.96 + Math.random() * 0.08
      const fade = ctx.createGain()
      fade.gain.value = 0
      fade.gain.setValueCurveAtTime(FADE_IN, start, FADE)
      fade.gain.setValueCurveAtTime(FADE_OUT, start + length, FADE)
      source.connect(fade).connect(c.panner)
      source.start(start, Math.random() * buffer.duration)
      source.stop(start + length + FADE)
      source.onended = () => {
        fade.disconnect()
        c.sources.delete(source)
      }
      c.sources.add(source)
      c.next = start + length
    }
  }
  function silence(c: Chain) {
    if (!c.next) return
    c.next = 0
    ease(c.level.gain, 0, 0.3)
    for (const source of c.sources) source.stop(ctx.currentTime + 1.5)
  }

  const around = AROUND.map((spec) => ({
    ...spec,
    chains: spec.angles.map((angle) => ({ ...chain(buses.bed, AWAY), dx: Math.sin((angle * Math.PI) / 180), dz: -Math.cos((angle * Math.PI) / 180) })),
  }))
  /** Layers that stay where they are, made when they first come within earshot. */
  const spots = [
    ...city.junctions.map(({ x, z, size }) => ({
      group: 'beds/junction', bus: buses.traffic, ref: 35, range: 230, gain: 0.7 + 0.8 * size,
      // Two places a little apart, so that it has width.
      places: [[x - 13, 2, z - 8], [x + 13, 2, z + 8]],
    })),
    ...city.stations.map(({ x, z, dirX, dirZ, length, y = 14 }) => {
      const along = length / 4 / (Math.hypot(dirX, dirZ) || 1)
      return { group: 'crowd', bus: buses.crowd, ref: 12, range: 150, gain: 0.8, places: [-along, along].map((s) => [x + dirX * s, y + 1.5, z + dirZ * s]) }
    }),
  ].map((spec) => ({ ...spec, chains: null as Chain[] | null }))

  // One-off voices: a panner each, kept; the source and its fade are made for each play.
  const voices: { panner: PannerNode; source: AudioBufferSourceNode | null; fade: GainNode | null }[] = []
  function play(firing: Firing) {
    const { list } = need(firing.source.kind)
    if (!list.length) return
    const voice = (voices[firing.voice] ??= { panner: panner(buses.oneOffs, 10), source: null, fade: null })
    if (voice.source) {
      voice.fade!.gain.setTargetAtTime(0, ctx.currentTime, 0.01)
      voice.source.stop(ctx.currentTime + 0.05)
    }
    voice.panner.refDistance = KINDS[firing.source.kind].ref
    place(voice.panner, firing.source.x, firing.source.y, firing.source.z)
    const fade = gain(voice.panner, firing.level)
    const source = ctx.createBufferSource()
    source.buffer = list[Math.floor(firing.pick * list.length)]
    source.playbackRate.value = firing.rate
    source.connect(fade)
    source.onended = () => {
      source.disconnect()
      fade.disconnect()
      if (voice.source === source) voice.source = voice.fade = null
    }
    source.start()
    voice.source = source
    voice.fade = fade
  }

  // The vehicles' tyres on the road: one low rumble of noise, used by all of them.
  const noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate)
  {
    const data = noise.getChannelData(0)
    let low = 0
    for (let i = 0; i < data.length; i++) data[i] = low = low * 0.9 + (Math.random() * 2 - 1) * 0.12
  }
  type Voice = {
    panner: PannerNode
    engine: AudioBufferSourceNode | null
    engineLevel: GainNode
    tyres: AudioBufferSourceNode
    tyreLevel: GainNode
    horn: PannerNode | null
    /** When its last horn ends. */
    hornUntil: number
    /** The Doppler shift it was last heard with. */
    shift: number
  }
  const driving = new Map<number, Voice>()
  function loop(buffer: AudioBuffer, to: AudioNode, rate = 1) {
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.playbackRate.value = rate
    source.connect(to)
    source.start(0, Math.random() * buffer.duration)
    return source
  }
  function drive(v: Vehicle) {
    let voice = driving.get(v.id)
    if (voice) return voice
    const heavy = v.kind === 'truck' || v.kind === 'bus'
    const node = panner(heavy ? buses.heavy : buses.light, VOICES[v.kind].ref)
    const engineLevel = gain(node, 0)
    const tyreLevel = gain(node, 0)
    voice = { panner: node, engine: null, engineLevel, tyres: loop(noise, tyreLevel), tyreLevel, horn: null, hornUntil: 0, shift: 1 }
    driving.set(v.id, voice)
    return voice
  }
  function park(voice: Voice) {
    const now = ctx.currentTime
    ease(voice.engineLevel.gain, 0, 0.1)
    ease(voice.tyreLevel.gain, 0, 0.1)
    voice.engine?.stop(now + 0.5)
    voice.tyres.onended = () => {
      voice.panner.disconnect()
      // A horn still sounding is left to finish.
      setTimeout(() => voice.horn?.disconnect(), Math.max(0, voice.hornUntil - now) * 1000)
    }
    voice.tyres.stop(now + 0.5)
  }

  let horns: number[] = []
  let honked = 0
  function honk({ vehicle, seed }: Honk, voice: Voice) {
    const now = ctx.currentTime
    horns = horns.filter((until) => until > now)
    if (horns.length >= HORNS_AT_ONCE || voice.hornUntil > now) return
    voice.horn ??= panner(buses.horns, 12)
    place(voice.horn, vehicle.x, 1.2, vehicle.z)
    const spec = VOICES[vehicle.kind]
    // A recording now and then, among the ones made here.
    const bank = need(vehicle.kind === 'rickshaw' ? 'bell' : spec.bank!).list
    const recorded = bank.length && seed % 10 < 3 ? bank[(seed >>> 4) % bank.length] : null
    let seconds: number
    if (recorded) seconds = playCut(ctx, voice.horn, recorded, seed, 0.6, voice.shift * (spec.bankRate ?? 1))
    else if (vehicle.kind === 'rickshaw') seconds = playBell(ctx, voice.horn, vehicle.voice, seed, 1, voice.shift)
    else seconds = playHorn(ctx, voice.horn, vehicle.kind, hornPattern(vehicle.kind, vehicle.voice, seed), 1, voice.shift)
    voice.hornUntil = now + seconds
    horns.push(voice.hornUntil)
    honked++
  }

  const ears = ctx.listener
  let updated = -Infinity
  let busy = 0
  let ms = 0
  let heard: readonly Vehicle[] = []
  let px = NaN
  let pz = NaN

  /** Call every frame; it works about twenty times a second. */
  function update(listener: Listener, levels: AmbienceLevels = mix.ambience) {
    const now = ctx.currentTime
    if (disposed || now - updated < 0.049) return
    const dt = now - updated
    updated = now
    const began = performance.now()
    const { x, y, z } = listener
    const length = Math.hypot(listener.fx, listener.fz) || 1
    const fx = listener.fx / length
    const fz = listener.fz / length
    if (ears.positionX) {
      set(ears.positionX, x)
      set(ears.positionY, y)
      set(ears.positionZ, z)
      set(ears.forwardX, fx)
      set(ears.forwardY, 0)
      set(ears.forwardZ, fz)
      set(ears.upX, 0)
      set(ears.upY, 1)
      set(ears.upZ, 0)
    } else {
      ears.setPosition(x, y, z)
      ears.setOrientation(fx, 0, fz, 0, 1, 0)
    }
    ease(master.gain, levels.master, 0.1)
    for (const name of ['bed', 'traffic', 'crowd', 'oneOffs'] as const) ease(buses[name].gain, levels[name], 0.1)
    for (const name of ['light', 'heavy'] as const) ease(buses[name].gain, levels.vehicles, 0.1)
    ease(buses.horns.gain, levels.horns, 0.1)
    // How far the listener is shut in from the city.
    const shut = listener.inside ? 1 - (listener.doors ?? 0) * mix.inside.doorsOpen : 0
    ease(steady.gain, 1 + (levels.insideLevel - 1) * shut, 0.15)
    ease(loud.gain, 1 + (levels.insideLoud - 1) * shut, 0.15)
    ease(steadyFilter.frequency, 20000 * (levels.insideMuffle / 20000) ** shut, 0.15)
    ease(loudFilter.frequency, 20000 * (levels.insideLoudMuffle / 20000) ** shut, 0.15)

    busy = scape.busyness(x, z)
    const areas = areaLevels(busy)
    // High above the streets the background thins out.
    const height = 1 / (1 + Math.max(0, y - 20) / 40)
    for (const layer of around) {
      const level = layer.gain * areas[layer.area] * height
      for (const c of layer.chains) {
        place(c.panner, x + c.dx * AWAY, y, z + c.dz * AWAY)
        if (level < 0.005) silence(c)
        else {
          ease(c.level.gain, level, 0.4)
          feed(c, layer.group)
        }
      }
    }
    for (const spot of spots) {
      const [a, b] = spot.places
      const d = Math.hypot((a[0] + b[0]) / 2 - x, a[1] - y, (a[2] + b[2]) / 2 - z)
      if (d > spot.range * 1.15) {
        spot.chains?.forEach(silence)
        continue
      }
      if (d >= spot.range) continue
      spot.chains ??= spot.places.map(([px, py, pz]) => {
        const c = chain(spot.bus, spot.ref)
        place(c.panner, px, py, pz)
        return c
      })
      // Down to nothing at the edge of its range.
      const t = Math.min(1, (spot.range - d) / (spot.range * 0.3))
      for (const c of spot.chains) {
        ease(c.level.gain, spot.gain * t * t * (3 - 2 * t), 0.2)
        feed(c, spot.group)
      }
    }

    // The listener's own speed, for the Doppler shift; a jump of the camera is not a speed.
    let vx = (x - px) / dt
    let vz = (z - pz) / dt
    if (!(Math.hypot(vx, vz) < 50)) vx = vz = 0
    px = x
    pz = z
    const step = traffic.step(x, z, now)
    heard = step.vehicles
    const ids = new Set(heard.map((v) => v.id))
    for (const [id, voice] of driving)
      if (!ids.has(id)) {
        park(voice)
        driving.delete(id)
      }
    for (const v of heard) {
      const voice = drive(v)
      const spec = VOICES[v.kind]
      const d = Math.hypot(v.x - x, v.z - z) || 1
      voice.shift = doppler((v.x - x) / d, (v.z - z) / d, v.vx, v.vz, vx, vz)
      place(voice.panner, v.x, 1.2, v.z)
      if (voice.horn && voice.hornUntil > now) place(voice.horn, v.x, 1.2, v.z)
      const edge = Math.min(1, Math.max(0, (traffic.hearing - d) / (traffic.hearing * 0.3)))
      const going = v.speed / VEHICLES[v.kind].speed
      const rate = (0.8 + 0.4 * going) * (0.9 + 0.2 * v.voice) * voice.shift
      if (v.kind !== 'rickshaw') {
        const { list } = need(`engines/${v.kind}`)
        if (!voice.engine && list.length) voice.engine = loop(list[0], voice.engineLevel, rate)
        if (voice.engine) ease(voice.engine.playbackRate, rate, 0.05)
        ease(voice.engineLevel.gain, spec.gain * edge * (0.55 + 0.45 * Math.min(1, going)), 0.15)
      }
      ease(voice.tyreLevel.gain, edge * (v.kind === 'rickshaw' ? 0.08 : 0.5 * Math.min(1.3, v.speed / 12) ** 2), 0.15)
    }
    for (const sounding of step.honks) {
      const voice = driving.get(sounding.vehicle.id)
      if (voice) honk(sounding, voice)
    }

    for (const firing of scape.step(x, z, now)) {
      play(firing)
      options.onFire?.(firing)
    }
    ms += (performance.now() - began - ms) * 0.05
  }

  return {
    update,
    /** Loads everything now, rather than as it is needed. */
    load: () => Promise.all(GROUPS.map((name) => need(name).done)).then(() => {}),
    busyness: scape.busyness,
    sourcesIn: scape.sourcesIn,
    /** The vehicles that can be heard now. */
    vehicles: () => heard,
    stats() {
      const memory = { beds: 0, engines: 0, others: 0 }
      let files = 0
      for (const [name, group] of groups) {
        memory[name.startsWith('beds/') ? 'beds' : name.startsWith('engines/') ? 'engines' : 'others'] += group.bytes
        files += group.list.length
      }
      return {
        busyness: busy,
        voices: scape.playing(ctx.currentTime),
        /** Layer chains now playing. */
        layers: [...around, ...spots].reduce((n, l) => n + (l.chains?.filter((c) => c.next).length ?? 0), 0),
        vehicles: heard.length,
        horns: horns.filter((until) => until > ctx.currentTime).length,
        /** Horns and bells sounded so far. */
        honked,
        /** Time taken by an update, smoothed. */
        ms,
        files,
        memory,
        bytes: memory.beds + memory.engines + memory.others,
      }
    },
    dispose() {
      disposed = true
      for (const layer of [...around, ...spots]) for (const c of layer.chains ?? []) for (const source of c.sources) source.stop()
      for (const voice of driving.values()) park(voice)
      driving.clear()
      for (const voice of voices) voice?.source?.stop()
      master.disconnect()
    },
  }
}
