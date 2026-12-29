// What the city sounds like where, with no Web Audio in it: how busy a place is, how much of each
// area layer is heard there, and which of the scattered one-offs (crows, birds, dogs, construction)
// fire now. Vehicles are in traffic.ts. ambience.ts plays it all.
import { mulberry32 } from '../vehiclegen/specs.ts'

/** A road junction; `size` 0 to 1 is how busy it is. */
export type CityJunction = { x: number; z: number; size: number }
/** A station: its middle, the direction of the track, and its length. `y` is the platforms' height. */
export type CityStation = { x: number; z: number; dirX: number; dirZ: number; length: number; y?: number }
/** A road's middle line, x, z, x, z, ...; `traffic` 0 to 1 is how many vehicles are on it. */
export type CityRoad = { pts: number[]; traffic: number }
/** A building under construction. */
export type CitySite = { x: number; z: number }
/** A closed outline, x, z, x, z, ... */
export type Ring = ArrayLike<number>
/** World XZ metres. Everywhere not listed is ordinary built-up city. */
export type CityDescription = {
  junctions: CityJunction[]
  stations: CityStation[]
  roads: CityRoad[]
  sites: CitySite[]
  water: Ring[]
  open: Ring[]
}

/** Height in metres (from, to), distance it is heard at full level, level, and seconds it lasts if no one says. */
export const KINDS = {
  crow: { low: 7, high: 15, ref: 10, level: 0.7, seconds: 2 },
  bird: { low: 4, high: 10, ref: 8, level: 0.5, seconds: 2 },
  build: { low: 3, high: 15, ref: 16, level: 0.7, seconds: 3 },
  dog: { low: 0.5, high: 0.5, ref: 10, level: 0.6, seconds: 2 },
}
export type Kind = keyof typeof KINDS

export type Source = {
  kind: Kind
  x: number
  y: number
  z: number
  /** Mean seconds between firings. */
  every: number
  /** When it fires next; the scheduler's. */
  next: number
  /** Firings left in a construction site's burst of work. */
  burst?: number
}

/** A one-off to start now. The object is reused by the next step. */
export type Firing = {
  source: Source
  /** Which of the voices plays it; whatever that voice was playing is to be stopped. */
  voice: number
  /** 0 to 1, to choose among a kind's recordings. */
  pick: number
  rate: number
  level: number
  seconds: number
}

export type SoundscapeOptions = {
  seed?: number
  maxVoices?: number
  /** One-offs farther than this from the listener do not fire, metres. */
  radius?: number
  /** How long a recording lasts; 0 when there is none, and then nothing fires. */
  seconds?: (kind: Kind, pick: number) => number
}

const CELL = 50
/** How busy ordinary streets are, and beside water or empty land. */
const CITY = 0.5
const QUIET = 0.15
/** Over how many metres from a lake or empty land the city comes back. */
const SHORE = 120
/** A junction is at its full busyness within the first of these, and gone at the second. */
const JUNCTION = [20, 170]
const NATURE: [Kind, number][] = [['crow', 0.5], ['bird', 0.35], ['dog', 0.15]]

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/** How much of each layer round the listener is heard, 0 to 1, where the busyness is `busy`. */
export function areaLevels(busy: number) {
  return {
    street: 0.15 + 0.85 * smooth(QUIET, CITY, busy),
    people: smooth(0.2, 0.75, busy),
    quiet: 1 - smooth(QUIET, CITY, busy),
  }
}

function inside(ring: Ring, x: number, z: number) {
  let odd = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    if (ring[i + 1] > z !== ring[j + 1] > z && x < ring[i] + ((z - ring[i + 1]) / (ring[j + 1] - ring[i + 1])) * (ring[j] - ring[i])) odd = !odd
  return odd
}

function distance(ring: Ring, x: number, z: number) {
  if (inside(ring, x, z)) return 0
  let best = Infinity
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const dx = ring[i] - ring[j]
    const dz = ring[i + 1] - ring[j + 1]
    const t = Math.min(1, Math.max(0, ((x - ring[j]) * dx + (z - ring[j + 1]) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - ring[j] - dx * t, z - ring[j + 1] - dz * t))
  }
  return best
}

export function createSoundscape(city: CityDescription, options: SoundscapeOptions = {}) {
  const { seed = 1, maxVoices = 6, radius = 200, seconds = (kind: Kind) => KINDS[kind].seconds } = options
  // Boxes round the quiet outlines, so that most of them cost nothing to pass over.
  const quiet = [...city.water, ...city.open].map((ring) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < ring.length; i += 2) {
      box[0] = Math.min(box[0], ring[i] - SHORE)
      box[1] = Math.min(box[1], ring[i + 1] - SHORE)
      box[2] = Math.max(box[2], ring[i] + SHORE)
      box[3] = Math.max(box[3], ring[i + 1] + SHORE)
    }
    return { ring, box }
  })

  /** 0 quiet to 1 the busiest junction. */
  function busyness(x: number, z: number) {
    let near = SHORE
    for (const { ring, box } of quiet)
      if (x > box[0] && z > box[1] && x < box[2] && z < box[3]) near = Math.min(near, distance(ring, x, z))
    const base = QUIET + (CITY - QUIET) * smooth(0, SHORE, near)
    let busy = base
    for (const junction of city.junctions) {
      const dx = x - junction.x
      const dz = z - junction.z
      if (Math.abs(dx) >= JUNCTION[1] || Math.abs(dz) >= JUNCTION[1]) continue
      const share = 1 - smooth(JUNCTION[0], JUNCTION[1], Math.hypot(dx, dz))
      busy = Math.max(busy, base + (0.65 + 0.35 * junction.size - base) * share)
    }
    return busy
  }

  const cells = new Map<number, Source[]>()
  /** The creatures of one square of ground: the same ones every visit. */
  function cell(i: number, j: number) {
    const key = i * 1e6 + j
    let sources = cells.get(key)
    if (sources) return sources
    cells.set(key, (sources = []))
    const random = mulberry32((Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(seed, 83492791)) >>> 0)
    const busy = busyness((i + 0.5) * CELL, (j + 0.5) * CELL)
    const count = Math.floor((1 - busy) * 1.2 + random())
    for (let n = 0; n < count; n++) {
      const x = (i + random()) * CELL
      const z = (j + random()) * CELL
      let roll = random()
      const kind = (NATURE.find(([, share]) => (roll -= share) < 0) ?? NATURE[0])[0]
      const { low, high } = KINDS[kind]
      sources.push({ kind, x, y: low + (high - low) * random(), z, every: (12 + 30 * busy) * (0.7 + 0.6 * random()), next: -1 })
    }
    return sources
  }

  /** Construction is heard only where something is being built. */
  const sites: Source[] = city.sites.map(({ x, z }) => ({ kind: 'build', x, y: 8, z, every: 2, next: -1, burst: 0 }))

  /** The sources in a box, for showing them. */
  function sourcesIn(x0: number, z0: number, x1: number, z1: number) {
    const found: Source[] = []
    const within = (source: Source) => source.x >= x0 && source.x <= x1 && source.z >= z0 && source.z <= z1
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) found.push(...cell(i, j).filter(within))
    found.push(...sites.filter(within))
    return found
  }

  const random = mulberry32(seed ^ 0x5eed)
  const voices = Array.from({ length: maxVoices }, () => ({ until: 0, priority: 0 }))
  const pool: Firing[] = []
  const fired: Firing[] = []
  const due: { source: Source; priority: number }[] = []
  const spare: typeof due = []
  const near: Source[][] = []
  let here = NaN

  /** Seconds to the next sound of a site: a burst of a few close together, then a long pause. */
  function work(source: Source) {
    if (source.burst! > 0) {
      source.burst!--
      return 1 + 2 * random()
    }
    source.burst = 3 + Math.floor(random() * 4)
    return 20 + 30 * random()
  }

  /** What starts now, for a listener at x, z at `time` seconds. Call about twenty times a second. */
  function step(x: number, z: number, time: number): readonly Firing[] {
    const i = Math.floor(x / CELL)
    const j = Math.floor(z / CELL)
    if (i * 1e6 + j !== here) {
      here = i * 1e6 + j
      near.length = 0
      near.push(sites)
      const reach = Math.ceil(radius / CELL)
      for (let a = i - reach; a <= i + reach; a++) for (let b = j - reach; b <= j + reach; b++) near.push(cell(a, b))
    }
    while (due.length) spare.push(due.pop()!)
    for (const sources of near)
      for (const source of sources) {
        if (time < source.next) continue
        const d = Math.hypot(source.x - x, source.z - z)
        if (d > radius) continue
        // Newly in earshot, or long overdue: wait a random while, so that arriving somewhere is no burst.
        const stale = source.next < 0 || time - source.next > 1
        if (source.burst === undefined) source.next = time + source.every * (stale ? random() : 0.5 + random())
        else source.next = time + (stale ? 4 * random() : work(source))
        if (stale) continue
        const candidate = spare.pop() ?? { source, priority: 0 }
        candidate.source = source
        candidate.priority = (KINDS[source.kind].level * KINDS[source.kind].ref) / (KINDS[source.kind].ref + d)
        due.push(candidate)
      }
    due.sort((a, b) => b.priority - a.priority)
    fired.length = 0
    for (const { source, priority } of due) {
      // A free voice, or else the faintest, if this is clearly louder than it.
      let voice = -1
      let faintest = priority / 1.3
      for (let v = 0; v < maxVoices; v++) {
        if (voices[v].until <= time) {
          voice = v
          break
        }
        if (voices[v].priority < faintest) [voice, faintest] = [v, voices[v].priority]
      }
      if (voice < 0) continue
      const pick = random()
      const rate = 0.94 + 0.12 * random()
      const lasts = seconds(source.kind, pick) / rate
      if (!(lasts > 0)) continue
      voices[voice].until = time + lasts
      voices[voice].priority = priority
      const firing = (pool[fired.length] ??= {} as Firing)
      firing.source = source
      firing.voice = voice
      firing.pick = pick
      firing.rate = rate
      firing.level = KINDS[source.kind].level * (0.7 + 0.3 * random())
      firing.seconds = lasts
      fired.push(firing)
    }
    return fired
  }

  /** How many voices are busy at `time`. */
  const playing = (time: number) => voices.reduce((n, voice) => n + (voice.until > time ? 1 : 0), 0)

  return { busyness, sourcesIn, step, playing, radius }
}
