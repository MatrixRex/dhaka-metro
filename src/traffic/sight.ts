// Which roads the train's cameras can see. A link hidden behind buildings or under the deck
// needs no traffic: this is theatre, and vehicles nobody can see are not simulated.
// Rays are walked over a coarse height grid of the mapped buildings, and the answers kept.
import { BUILDING, type Corridor } from '../corridor.ts'
import { specBasics, nearestDeck } from '../buildingspec.ts'
import { deckHalfAt, GROUND } from '../placement.ts'
import { line6 } from '../route.ts'
import type { Link } from './types.ts'

/** Metres of a height grid cell. */
const CELL = 4
/** Metres of line that share one viewpoint. */
export const BUCKET = 40
/** Viewpoints behind and ahead of the train that keep a road alive, so that it fills unseen. */
const BEHIND = 40,
  AHEAD = 80
/** Camera heights above the rails: the cab and the usual chase view, and the orbit raised high. */
const EYES = [6, 30]
/** A camera above this height over the rails sees as the raised one. */
const RAISED = 9
/** What is seen of a vehicle, metres above the street. */
const TARGET = 1.6
/** The deck hides what a ray reaches through it, at this height above the street. */
const DECK = -GROUND - 0.5
/** Metres between samples along a link, and along a ray. */
const ALONG = 12,
  STEP = 4

export function createSight(corridor: Corridor, reach: number) {
  /** Height in metres of the tallest building over each cell; cells without one are absent. */
  const heights = new Map<number, number>()
  const done = new Uint8Array(corridor.count)
  const key = (i: number, k: number) => (i + 32768) * 65536 + (k + 32768)

  function rasterise(j: number) {
    done[j] = 1
    for (const f of corridor.features(j)) {
      if (f.kind !== BUILDING) continue
      const ring = f.rings[0],
        n = ring.length / 2,
        height = specBasics(f).floors * 3.2 + 0.8
      let z0 = Infinity,
        z1 = -Infinity
      for (let i = 1; i < ring.length; i += 2) {
        z0 = Math.min(z0, ring[i])
        z1 = Math.max(z1, ring[i])
      }
      // Each row of cells is filled between the walls its middle crosses.
      for (let k = Math.floor(z0 / CELL); k <= Math.floor(z1 / CELL); k++) {
        const z = (k + 0.5) * CELL,
          cuts: number[] = []
        for (let i = 0; i < n; i++) {
          const b = (i + 1) % n,
            az = ring[i * 2 + 1],
            bz = ring[b * 2 + 1]
          if (az > z === bz > z) continue
          cuts.push(ring[i * 2] + ((ring[b * 2] - ring[i * 2]) * (z - az)) / (bz - az))
        }
        cuts.sort((a, b) => a - b)
        for (let c = 0; c + 1 < cuts.length; c += 2)
          for (let i = Math.ceil(cuts[c] / CELL - 0.5); (i + 0.5) * CELL < cuts[c + 1]; i++) {
            const at = key(i, k)
            if (height > (heights.get(at) ?? 0)) heights.set(at, height)
          }
      }
    }
  }

  /** Whether the straight line from the eye to a point on the street is clear. */
  function clear(ex: number, ez: number, eye: number, s: number, x: number, z: number) {
    const d = Math.hypot(x - ex, z - ez)
    // The deck: where the ray passes its height, it must be beside it.
    const through = (eye - DECK) / (eye - TARGET)
    const deck = nearestDeck(ex + (x - ex) * through, ez + (z - ez) * through, s, d + 40)
    if (deck.lateral < deckHalfAt(deck.s)) return false
    for (let a = STEP; a < d - STEP; a += STEP) {
      const t = a / d
      const h = heights.get(key(Math.floor((ex + (x - ex) * t) / CELL), Math.floor((ez + (z - ez) * t) / CELL)))
      if (h !== undefined && h > eye + (TARGET - eye) * t) return false
    }
    return true
  }

  const known = new Map<number, boolean>()
  /** Whether any of the link is in sight from the viewpoint of this bucket of line. */
  function fromBucket(link: Link, bucket: number, high: number) {
    const id = (link.id * 2048 + bucket + 8) * 2 + high
    let seen = known.get(id)
    if (seen !== undefined) return seen
    const s = bucket * BUCKET,
      f = line6.frame(s),
      eye = -GROUND + EYES[high]
    for (let j = 0; j < corridor.count; j++) if (!done[j] && Math.abs(corridor.middle(j) - s) < reach + 300) rasterise(j)
    seen = false
    const n = Math.max(1, Math.ceil(link.length / ALONG))
    for (let k = 0, i = 1; k <= n && !seen; k++) {
      const at = (link.length * k) / n
      while (i < link.x.length - 1 && link.cum[i] < at) i++
      const span = link.cum[i] - link.cum[i - 1] || 1,
        t = (at - link.cum[i - 1]) / span,
        x = link.x[i - 1] + (link.x[i] - link.x[i - 1]) * t,
        z = link.z[i - 1] + (link.z[i] - link.z[i - 1]) * t
      const d = Math.hypot(x - f.x, z - f.z)
      if (d > reach + BUCKET) continue
      // Left of travel is (tz, -tx).
      const lx = (link.z[i] - link.z[i - 1]) / span,
        lz = -(link.x[i] - link.x[i - 1]) / span
      const from = link.inner[i] + 0.8,
        to = link.outer[i] - 0.8
      for (const u of [from, (from + to) / 2, to])
        if (clear(f.x, f.z, eye, s, x + lx * u, z + lz * u)) {
          seen = true
          break
        }
    }
    known.set(id, seen)
    return seen
  }

  /**
   * Whether a train at this chainage, with its camera this high over the rails, can see the
   * link now or is about to.
   */
  function sees(link: Link, at: number, camera: number) {
    const high = camera > RAISED ? 1 : 0
    for (let b = Math.floor((at - BEHIND) / BUCKET); b <= Math.ceil((at + AHEAD) / BUCKET); b++)
      if (fromBucket(link, b, high)) return true
    return false
  }

  /** Whether the link can be seen from anywhere on the line, with the camera raised high. */
  sees.ever = (link: Link) => {
    const mid = link.x.length >> 1
    const f = { x: 0, z: 0, dirX: 0, dirZ: 0, heading: 0 }
    for (let b = 0; b * BUCKET <= line6.length; b++) {
      line6.frame(b * BUCKET, f)
      if (Math.hypot(link.x[mid] - f.x, link.z[mid] - f.z) < reach + link.length / 2 && fromBucket(link, b, 1)) return true
    }
    return false
  }
  return sees
}
