// The five calls to prayer: when they come on the game's clock, and which mosque is saying what at
// any moment. No DOM and no Web Audio here; azan-player.ts makes the sound.
import { elevationDeg, sunDir } from '../sun.ts'

export const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const
export type Prayer = (typeof PRAYERS)[number]
/** A mosque: where it is, and its loudspeakers as [x, y, z] in world metres. */
export type Mosque = { id: string; x: number; z: number; at: number[][] }
export type ClipName = 'azeez' | 'beautiful' | 'fajr'
/** The Fajr call has a line of its own, so it is never said at another time, nor another at Fajr. */
const REGULAR: ClipName[] = ['azeez', 'beautiful']
/** The longest a mosque is after the first to start, s of real time. */
export const SPREAD = 20

/** Sun below the horizon at dawn and at nightfall, as used in Bangladesh, degrees. */
const TWILIGHT = 18
/** The disc's upper edge on the horizon, with the air bending its light up. */
const SUNSET = -0.833
/** Dhuhr is called a little after the sun is highest, h. */
const AFTER_NOON = 5 / 60

const elevation = (hour: number) => elevationDeg(sunDir(hour))
/** The hour in [from, to] at which the sun passes `target`, rising or setting through that time. */
function passes(target: number, from: number, to: number) {
  const rising = elevation(to) > elevation(from)
  for (let i = 0; i < 40; i++) {
    const mid = (from + to) / 2
    if (elevation(mid) < target === rising) from = mid
    else to = mid
  }
  return (from + to) / 2
}

/** The hour of each call, from the same sun as the sky's. */
export function prayerTimes(): Record<Prayer, number> {
  // Asr, Hanafi: a thing's shadow is its noon shadow and twice its own length.
  const noonShadow = 1 / Math.tan((elevation(12) * Math.PI) / 180)
  const asr = (Math.atan(1 / (2 + noonShadow)) * 180) / Math.PI
  return {
    fajr: passes(-TWILIGHT, 0, 12),
    dhuhr: 12 + AFTER_NOON,
    asr: passes(asr, 12, 24),
    maghrib: passes(SUNSET, 12, 24),
    isha: passes(-TWILIGHT, 12, 24),
  }
}

/** A stable number in [0, 1) for a mosque. */
function chance(id: string, salt: string) {
  let h = 2166136261
  for (const c of id + salt) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32
}

/** `jumps` counts the times the clock was set rather than ran (daynight.ts). */
export type PrayerClock = { hour: number; jumps: number; frozen: boolean }
type Call = { clip: ClipName; start: number; end: number }
export type Sounding = { mosque: number; clip: ClipName; start: number; at: number; distance: number }

export function createAzan(mosques: Mosque[], durations: Record<ClipName, number>) {
  const times = prayerTimes()
  const voices = mosques.map(({ id }) => ({ offset: chance(id, 'start') * SPREAD, voice: REGULAR[Math.floor(chance(id, 'voice') * REGULAR.length)] }))
  /** Each mosque's call now or last, and the one waiting for it to finish. */
  const calls: { now?: Call; next?: Call }[] = mosques.map(() => ({}))
  /** Real seconds of play; it stands while the game is paused. */
  let time = 0
  let hour: number | undefined
  let jumps = 0
  /** When the last call now known ends. */
  let until = 0

  /** Every mosque calls, each after its own delay; `soon` takes the shortest delay off them all. */
  function call(prayer: Prayer, soon = false) {
    const least = soon ? Math.min(...voices.map((v) => v.offset)) : 0
    voices.forEach(({ offset, voice }, i) => {
      const clip = prayer === 'fajr' ? 'fajr' : voice
      const slot = calls[i]
      const due = time + offset - least
      // Still calling: this one waits for it to end. Only the newest waits.
      const start = slot.now && slot.now.end > due ? slot.now.end : due
      const made = { clip, start, end: start + durations[clip] }
      if (slot.now && slot.now.end > time) slot.next = made
      else {
        slot.now = made
        slot.next = undefined
      }
      until = Math.max(until, made.end)
    })
  }
  function clear() {
    for (const slot of calls) slot.now = slot.next = undefined
    until = 0
  }

  return {
    times,
    call,
    clear,
    get time() {
      return time
    },
    /**
     * Moves on by `dt` real seconds, and calls any prayer the clock has run past; reports which.
     * A clock that was set calls nothing it skipped, and stops what was being said.
     */
    tick(dt: number, clock: PrayerClock) {
      time += dt
      for (const slot of calls)
        if (slot.next && slot.now!.end <= time) {
          slot.now = slot.next
          slot.next = undefined
        }
      const fired: Prayer[] = []
      if (hour !== undefined && clock.jumps !== jumps) clear()
      else if (hour !== undefined && !clock.frozen) {
        const ran = (clock.hour - hour + 24) % 24
        // More than half a day forward is a step back.
        if (ran < 12) {
          for (const prayer of PRAYERS) {
            const to = (times[prayer] - hour + 24) % 24
            if (to > 0 && to <= ran) fired.push(prayer)
          }
          fired.sort((a, b) => ((times[a] - hour! + 24) % 24) - ((times[b] - hour! + 24) % 24))
        }
      }
      hour = clock.hour
      jumps = clock.jumps
      for (const prayer of fired) call(prayer)
      return fired
    },
    /** Whether any mosque is calling or about to. */
    get busy() {
      return time < until
    },
    /** The clips that are being said or are waiting. */
    needed() {
      const clips = new Set<ClipName>()
      if (time < until)
        for (const slot of calls) for (const c of [slot.now, slot.next]) if (c && c.end > time) clips.add(c.clip)
      return clips
    },
    /**
     * The `count` nearest mosques within `range` of the point that are calling now, and how far into
     * the call each is. Those in `held` count as a little nearer, so that two do not take turns.
     */
    nearest(x: number, y: number, z: number, count: number, range: number, held: ReadonlySet<number> = new Set()) {
      const best: (Sounding & { rank: number })[] = []
      if (time >= until) return best
      calls.forEach(({ now }, mosque) => {
        if (!now || now.start > time || now.end <= time) return
        const m = mosques[mosque]
        if (Math.abs(m.x - x) > range || Math.abs(m.z - z) > range) return
        const distance = Math.min(...m.at.map((p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z)))
        if (distance >= range) return
        const rank = held.has(mosque) ? distance * 0.85 : distance
        if (best.length === count && rank >= best[count - 1].rank) return
        let i = best.length
        while (i && best[i - 1].rank > rank) i--
        best.splice(i, 0, { mosque, clip: now.clip, start: now.start, at: time - now.start, distance, rank })
        if (best.length > count) best.pop()
      })
      return best
    },
  }
}

export type Azan = ReturnType<typeof createAzan>
