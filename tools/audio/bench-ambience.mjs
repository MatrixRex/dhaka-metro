// What the city soundscape costs: the scheduler's time in Node, then in headless Chrome the audio
// thread's time for the worst case (every layer, the most vehicles, horns all the time), the train's
// sounds, and the recordings' memory. Also how big a step a passing vehicle's 20 Hz moves make.
// Run from the repo with the dev server up: node tools/audio/bench-ambience.mjs [http://localhost:5173]
import { chromium } from 'playwright'
import { createSoundscape } from '../../src/sound/soundscape.ts'
import { createTraffic } from '../../src/sound/traffic.ts'

const server = process.argv[2] ?? 'http://localhost:5173'

// A city about the size of a line's corridor: junctions, roads and lakes strewn along 20 km.
let seed = 1
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const spot = () => [random() * 20000, random() * 800 - 400]
const lake = () => {
  const [x, z] = spot()
  return Array.from({ length: 24 }, (_, i) => [x + 90 * Math.cos((i / 12) * Math.PI), z + 90 * Math.sin((i / 12) * Math.PI)][i % 2])
}
const city = {
  junctions: Array.from({ length: 120 }, () => {
    const [x, z] = spot()
    return { x, z, size: random() }
  }),
  stations: [],
  roads: [
    { pts: [0, 0, 20000, 0], traffic: 1 },
    ...Array.from({ length: 200 }, (_, i) => ({ pts: [i * 100, -400, i * 100, 400], traffic: random() })),
  ],
  sites: Array.from({ length: 10 }, () => {
    const [x, z] = spot()
    return { x, z }
  }),
  water: Array.from({ length: 80 }, lake),
  open: Array.from({ length: 80 }, lake),
}

// One update as the player does it, at 20 Hz along the line at 60 km/h: the busyness under the
// listener, the traffic and the one-offs. The first run finds its ground new; the second knows it.
const scape = createSoundscape(city)
const traffic = createTraffic(city.roads, city.junctions)
for (const [run, from] of [['new ground', 0], ['ground seen before', 2000]]) {
  const times = []
  let most = 0
  for (let i = 0; i < 20000; i++) {
    const x = (i * 0.833) % 16666
    const time = from + i * 0.05
    const began = performance.now()
    scape.busyness(x, 0)
    most = Math.max(most, traffic.step(x, 0, time).vehicles.length)
    scape.step(x, 0, time)
    times.push(performance.now() - began)
  }
  times.sort((a, b) => a - b)
  const mean = times.reduce((a, b) => a + b) / times.length
  console.log(`scheduler, ${run}: mean ${mean.toFixed(3)} ms, 99th ${times[Math.floor(times.length * 0.99)].toFixed(3)} ms, worst ${times.at(-1).toFixed(2)} ms, up to ${most} vehicles`)
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const page = await browser.newPage()
await page.route('**/blank.html', (route) => route.fulfill({ body: '<!doctype html>', contentType: 'text/html' }))
await page.goto(`${server}/blank.html`)
const result = await page.evaluate(async () => {
  const { createAmbience } = await import('/src/sound/ambience.ts')
  const rate = 48000
  const seconds = 20

  /**
   * Renders twenty seconds. `drive` is called twenty times a second, as a game's frames would, to
   * move things while the render waits; its own time is in the result, and is small.
   */
  async function render(build) {
    const ctx = new OfflineAudioContext(2, rate * seconds, rate)
    const drive = await build(ctx)
    for (let k = 1; k < seconds * 20; k++) {
      const t = (Math.round((k * 0.05 * rate) / 128) * 128) / rate
      ctx.suspend(t).then(() => {
        drive(t)
        ctx.resume()
      })
    }
    drive(0)
    const began = performance.now()
    await ctx.startRendering()
    return performance.now() - began
  }
  const median = async (build) => {
    const times = []
    for (let i = 0; i < 3; i++) times.push(await render(build))
    return times.sort((a, b) => a - b)[1]
  }

  // The worst case: beside a lake, so that the quiet layer is on with the others, two junctions and a
  // station within earshot, roads full, horns eight times as often as usual, the listener on the move.
  let heard
  let memory
  const player = async (ctx) => {
    const ambience = createAmbience(
      ctx,
      ctx.destination,
      {
        junctions: [{ x: 200, z: 0, size: 1 }, { x: -200, z: 0, size: 0.5 }],
        stations: [{ x: 40, z: -30, dirX: 1, dirZ: 0, length: 140 }],
        roads: [{ pts: [-600, 10, 600, 10], traffic: 1 }, { pts: [-600, -20, 600, -20], traffic: 1 }, { pts: [20, -600, 20, 600], traffic: 1 }],
        sites: [{ x: 30, z: 30 }],
        water: [[-100, 70, 100, 70, 100, 200, -100, 200]],
        open: [],
      },
      { honkRate: 8 },
    )
    await ambience.load()
    const most = { layers: 0, vehicles: 0, horns: 0, voices: 0, honked: 0 }
    return (t) => {
      ambience.update({ x: 20 * Math.sin(t / 3), y: 8, z: 20, fx: Math.cos(t), fz: Math.sin(t), inside: t > seconds / 2 })
      const now = ambience.stats()
      for (const key of Object.keys(most)) most[key] = Math.max(most[key], now[key])
      heard = most
      memory = { ...now.memory, total: now.bytes, files: now.files }
    }
  }

  let train
  try {
    const { createTrainSound } = await import('/tools/studio/adapters/soundscape-train.ts')
    train = await median(async (ctx) => {
      const sound = await createTrainSound(ctx, ctx.destination)
      // Only its x, y and z are read.
      const local = { x: 6, y: 13, z: 30 }
      return (t) => sound.update({ train: true, speed: 20 + t, notch: 4, inside: false, oldNoise: false }, local, 0)
    })
  } catch (error) {
    train = String(error)
  }

  // A vehicle 5 m off passing at 12 m/s, moved in steps: the largest jump of either ear's level at a
  // step, as a share of the sound's own level.
  async function jump(stepped) {
    const ctx = new OfflineAudioContext(2, rate * 2, rate)
    const tone = ctx.createOscillator()
    tone.frequency.value = 200
    const panner = ctx.createPanner()
    panner.panningModel = 'equalpower'
    panner.refDistance = 7
    tone.connect(panner).connect(ctx.destination)
    panner.positionZ.value = -5
    panner.positionX.value = -12
    for (let k = 1; k < 40; k++) panner.positionX[stepped ? 'setValueAtTime' : 'linearRampToValueAtTime'](-12 + (12 * k) / 20, k / 20)
    tone.start()
    const buffer = await ctx.startRendering()
    let worst = 0
    const w = (2 * Math.PI * 200) / rate
    for (let c = 0; c < 2; c++) {
      const x = buffer.getChannelData(c)
      // What a steady sine leaves of x[i] - 2cos(w)x[i-1] + x[i-2] is nothing; a step in level is not.
      for (let i = 2; i < x.length; i++) worst = Math.max(worst, Math.abs(x[i] - 2 * Math.cos(w) * x[i - 1] + x[i - 2]))
    }
    return 20 * Math.log10(worst + 1e-9)
  }

  return { player: await median(player), heard, memory, train, jumps: [await jump(true), await jump(false)] }
})
await browser.close()

const share = (ms) => `${ms.toFixed(0)} ms for 20 s, ${(ms / 200).toFixed(2)}% of real time`
const h = result.heard
console.log(`audio thread, city at its worst (${h.layers} layer chains, ${h.vehicles} vehicles, ${h.horns} horns at once, ${h.honked} in 20 s, ${h.voices} one-offs): ${share(result.player)}`)
console.log(`audio thread, the train's sounds: ${typeof result.train === 'number' ? share(result.train) : result.train}`)
const mb = (bytes) => (bytes / 2 ** 20).toFixed(1)
console.log(`decoded, all of it (${result.memory.files} files, mono): ${mb(result.memory.total)} MB: beds ${mb(result.memory.beds)}, engines ${mb(result.memory.engines)}, the rest ${mb(result.memory.others)}`)
console.log(`largest click from a passing vehicle: ${result.jumps[0].toFixed(0)} dB moved in 20 steps a second, ${result.jumps[1].toFixed(0)} dB moved smoothly (full scale)`)
