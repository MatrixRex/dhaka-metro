// The train's public address: plays the announcements one after another through a small, boxy
// speaker. Heard clearly inside the train and only faintly from outside it.
import { sentences, type Line } from './lines.ts'
import { named, sounding } from './now-playing.ts'

export const SPEAKER_URL = '/audio/announce/speaker.wav'
export const announceUrl = (id: string) => `/audio/announce/${id}.ogg`

/**
 * The loudspeaker and the car around it, matched to a recording from a real train (see
 * tools/audio/speaker.py): its tone and reverb, then the squeeze and slight rasp of the amplifier.
 */
export function createSpeaker(ctx: BaseAudioContext, response: AudioBuffer | Promise<AudioBuffer | undefined>) {
  const input = ctx.createGain()
  const room = ctx.createConvolver()
  room.normalize = false
  void Promise.resolve(response).then((buffer) => buffer && (room.buffer = buffer))
  const press = ctx.createDynamicsCompressor()
  press.threshold.value = -24
  press.ratio.value = 4
  press.attack.value = 0.005
  press.release.value = 0.2
  const rasp = ctx.createWaveShaper()
  rasp.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(((i - 512) / 512) * 1.8) / 1.8)
  const output = ctx.createGain()
  input.connect(room).connect(press).connect(rasp).connect(output)
  return { input, output }
}

export function createAnnouncer(ctx: AudioContext, output: AudioNode) {
  const response = fetch(SPEAKER_URL)
    .then(async (res) => (res.ok ? ctx.decodeAudioData(await res.arrayBuffer()) : undefined))
    .catch(() => undefined)
  const speaker = createSpeaker(ctx, response)
  const volume = ctx.createGain()
  const wall = ctx.createBiquadFilter()
  wall.type = 'lowpass'
  wall.frequency.value = 20000
  speaker.output.connect(volume).connect(wall).connect(output)

  const clips = new Map<string, Promise<AudioBuffer | undefined>>()
  function load(id: string) {
    let clip = clips.get(id)
    if (!clip) {
      clip = fetch(announceUrl(id))
        .then(async (res) => (res.ok ? named(await ctx.decodeAudioData(await res.arrayBuffer()), announceUrl(id)) : undefined))
        .catch(() => undefined)
      clips.set(id, clip)
    }
    return clip
  }

  const queue: string[][] = []
  let sources: AudioBufferSourceNode[] = []
  let busy = false
  let turn = 0

  async function play() {
    if (busy || !queue.length) return
    busy = true
    const mine = turn
    const [buffers] = await Promise.all([Promise.all(queue[0].map(load)), response])
    if (mine !== turn) return
    let at = ctx.currentTime + 0.05
    sources = []
    for (const buffer of buffers) {
      if (!buffer) continue
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(speaker.input)
      source.start(at)
      sounding(buffer, at, at + buffer.duration)
      sounding(SPEAKER_URL, at, at + buffer.duration)
      at += buffer.duration + 0.15
      sources.push(source)
    }
    const done = () => {
      if (mine !== turn) return
      queue.shift()
      // The real train leaves about a second between sentences.
      setTimeout(() => {
        if (mine !== turn) return
        busy = false
        void play()
      }, 1100)
    }
    if (sources.length) sources[sources.length - 1].onended = done
    else done()
  }

  function halt() {
    turn++
    busy = false
    for (const source of sources) source.stop()
    sources = []
  }

  return {
    say(lines: Line[], side?: 'left' | 'right') {
      queue.push(...sentences(lines, side))
      void play()
    },
    /** Each frame or so: how loud, and whether the listener is inside. A held sentence starts over. */
    hear(level: number, inside: boolean, held = false) {
      volume.gain.setTargetAtTime(level * (inside ? 1 : 0.3), ctx.currentTime, 0.08)
      wall.frequency.setTargetAtTime(inside ? 20000 : 900, ctx.currentTime, 0.08)
      if (held) halt()
      else void play()
    },
    clear() {
      halt()
      queue.length = 0
    },
  }
}
