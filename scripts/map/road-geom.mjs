// Plane geometry and the track, shared by the road solver and the one-time legacy import.
// Moved unchanged from scripts/osm/roads-bake.mjs.
import { line6 } from '../../src/route.ts'

export const VIADUCT = 2.15, // pier line, metres right of the mapped southbound track
  REACH = 300

export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k]
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]]
export const unit = (v) => {
  const d = Math.hypot(v[0], v[1]) || 1
  return [v[0] / d, v[1] / d]
}
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1]
export const cross = (a, b) => a[0] * b[1] - a[1] * b[0]
export const leftOf = (d) => [d[1], -d[0]]
export const rightOf = (d) => [-d[1], d[0]]

/** Items on a square grid, by their bounding box. */
export class Grid {
  constructor(cell) {
    this.cell = cell
    this.map = new Map()
  }
  insert(x0, z0, x1, z1, item) {
    const c = this.cell
    for (let i = Math.floor(Math.min(x0, x1) / c); i <= Math.floor(Math.max(x0, x1) / c); i++)
      for (let j = Math.floor(Math.min(z0, z1) / c); j <= Math.floor(Math.max(z0, z1) / c); j++) {
        const key = i * 100000 + j
        let list = this.map.get(key)
        if (!list) this.map.set(key, (list = []))
        list.push(item)
      }
  }
  /** Calls use for each item near a place; one in several cells comes more than once. */
  each([x, z], reach, use) {
    const c = this.cell
    for (let i = Math.floor((x - reach) / c); i <= Math.floor((x + reach) / c); i++)
      for (let j = Math.floor((z - reach) / c); j <= Math.floor((z + reach) / c); j++) {
        const list = this.map.get(i * 100000 + j)
        if (list) for (const item of list) use(item)
      }
  }
  near([x, z], reach) {
    const c = this.cell,
      out = new Set()
    for (let i = Math.floor((x - reach) / c); i <= Math.floor((x + reach) / c); i++)
      for (let j = Math.floor((z - reach) / c); j <= Math.floor((z + reach) / c); j++)
        for (const item of this.map.get(i * 100000 + j) ?? []) out.add(item)
    return out
  }
}

/** Closest point of segment ab to p: distance and parameter. */
export function closest(p, a, b) {
  const v = sub(b, a),
    len2 = dot(v, v)
  const f = len2 ? Math.max(0, Math.min(1, dot(sub(p, a), v) / len2)) : 0
  const q = add(a, v, f)
  return { d: dist(p, q), f, q }
}

// ---- The track -------------------------------------------------------------
let trackGrid
function sampleTrack() {
  trackGrid = new Grid(64)
  for (let s = line6.start; s <= line6.length; s += 5) {
    const f = line6.frame(s)
    const t = { s, p: [f.x, f.z], dir: [f.dirX, f.dirZ] }
    trackGrid.insert(...t.p, ...t.p, t)
  }
}
sampleTrack()
// The Studio's solver, when the map's line is edited.
line6.onChange(sampleTrack)
/** Chainage, metres right of the mapped track and its direction, or undefined far away. */
export function onTrack(p, reach = REACH) {
  let best,
    d = reach
  for (const t of trackGrid.near(p, reach)) {
    const e = dist(p, t.p)
    if (e < d) {
      d = e
      best = t
    }
  }
  if (!best) return
  const rel = sub(p, best.p)
  return { s: best.s + dot(rel, best.dir), u: dot(rel, rightOf(best.dir)), dir: best.dir, d }
}
export function pierPoint(s, off = VIADUCT) {
  const f = line6.frame(s)
  return [f.x - f.dirZ * off, f.z + f.dirX * off]
}
