// Where the distant treeline stands: three rows on each side of the line, curving in and out of
// their distance, and left out where the map has a building or water. Pure, so that tests can load it.
import { BUILDING, WATER, type Corridor } from './corridor.ts'
import { line6 } from './route.ts'
import { Rng } from './treegen/rng.ts'

/** The deck's centre line runs this far right of the surveyed track. */
const CENTRE = 2.15
/** How far out each row runs, and how far it strays from that. */
const ROWS = [260, 400, 600]
const WANDER = [45, 55, 40]
/** No clump nearer than this to any part of the line, where it doubles back on itself. */
export const CLEAR = 190
const STEP = 28
/** The rows run on past both ends, as far as can be seen. */
const BEYOND = 700

export interface Clump {
  x: number
  z: number
  /** Chainage it stands beside. */
  s: number
  row: number
  scale: number
  mirror: number
  tint: number
  /** 0..1, choosing among the pictures. */
  pick: number
  /** A single tree standing above the clumps. */
  tall: boolean
}

const key = (x: number, z: number, size: number) => Math.floor(x / size) + ',' + Math.floor(z / size)

/** Whether a point is inside a building or on water. */
function occupied(corridor: Corridor) {
  const size = 64
  const grid = new Map<string, Float32Array[]>()
  for (let j = 0; j < corridor.count; j++)
    for (const f of corridor.features(j)) {
      if (f.kind !== BUILDING && f.kind !== WATER) continue
      const ring = f.rings[0]
      let x0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        z1 = -Infinity
      for (let i = 0; i < ring.length; i += 2) {
        x0 = Math.min(x0, ring[i])
        x1 = Math.max(x1, ring[i])
        z0 = Math.min(z0, ring[i + 1])
        z1 = Math.max(z1, ring[i + 1])
      }
      for (let a = Math.floor(x0 / size); a <= Math.floor(x1 / size); a++)
        for (let b = Math.floor(z0 / size); b <= Math.floor(z1 / size); b++) {
          const k = a + ',' + b
          if (!grid.has(k)) grid.set(k, [])
          grid.get(k)!.push(ring)
        }
    }
  return (x: number, z: number) =>
    (grid.get(key(x, z, size)) ?? []).some((ring) => {
      let inside = false
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
        if (
          ring[i + 1] > z !== ring[j + 1] > z &&
          x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]
        )
          inside = !inside
      return inside
    })
}

export function planTreeline(corridor: Corridor): Clump[] {
  const taken = occupied(corridor)
  const track = new Map<string, number[]>()
  for (let s = -BEYOND; s <= line6.length + BEYOND; s += 20) {
    const f = line6.frame(s)
    const k = key(f.x, f.z, CLEAR)
    if (!track.has(k)) track.set(k, [])
    track.get(k)!.push(f.x, f.z)
  }
  const byTheLine = (x: number, z: number) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = track.get(key(x + i * CLEAR, z + j * CLEAR, CLEAR)) ?? []
        for (let n = 0; n < list.length; n += 2) if (Math.hypot(x - list[n], z - list[n + 1]) < CLEAR) return true
      }
    return false
  }
  /** Inside a bend the clumps would pile up: one to a patch, for each row. */
  const filled = new Set<string>()
  const out: Clump[] = []
  const f = line6.frame(0)
  for (let row = 0; row < ROWS.length; row++)
    for (const side of [-1, 1]) {
      const r = new Rng(100 + row * 10 + side)
      const phase = row * 2.4 + side * 1.3
      for (let n = 0, at = -BEYOND; at <= line6.length + BEYOND; n++, at += STEP) {
        const pick = r.next(), gap = r.next(), jx = r.next(), jz = r.next(), size = r.next()
        const mirror = r.next(), tint = r.next(), tree = r.next(), which = r.next(), up = r.next()
        const s = at + (jz - 0.5) * 16 + row * 9
        const t = s / 1120
        const wander =
          WANDER[row] *
          (0.7 * Math.sin(t * Math.PI * 2 * [3, 2, 2][row] + phase) +
            0.3 * Math.sin(t * Math.PI * 2 * [7, 5, 4][row] + phase * 2.7))
        // swells and dips in height along the row
        const wave = Math.sin((s / 1120) * Math.PI * 2 * (3 + row) + row * 2 + side)
        const place = (along: number, further: number) => {
          line6.frame(along, f)
          const off = side * (ROWS[row] + (jx - 0.5) * 60 + wander + further)
          return {
            x: f.x - f.dirZ * (CENTRE + off),
            z: f.z + f.dirX * (CENTRE + off),
            s: along,
            row,
            mirror: mirror < 0.5 ? -1 : 1,
            tint: tint - 0.5,
          }
        }
        const free = (p: { x: number; z: number }) =>
          !byTheLine(p.x, p.z) && !taken(p.x, p.z) && !taken(p.x - 9, p.z) && !taken(p.x + 9, p.z)
        const base = place(s, 0)
        const patch = `${row}:${key(base.x, base.z, 18)}`
        if (gap > 0.1 && !filled.has(patch) && free(base)) {
          filled.add(patch)
          out.push({ ...base, scale: 0.8 + size * 0.3 + wave * 0.22, pick, tall: false })
        }
        if (tree < 0.16) {
          const tall = place(s + (up - 0.5) * STEP, 6)
          if (free(tall)) out.push({ ...tall, scale: 1 + up * 0.35, pick: which, tall: true })
        }
      }
    }
  return out
}
