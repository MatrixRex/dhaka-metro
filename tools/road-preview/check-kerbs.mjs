// The kerbs keep their line: none steps where the road on the piers joins another stretch, and
// none may bow into a road that runs through a junction. Every pair of arms that carry on
// from one another is walked across its junction, measuring sideways to where the asphalt ends or
// a kerbed corner begins: on both sides that must be as far as at the two mouths.
//   node tools/road-preview/check-kerbs.mjs            (--list for every case)
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { line6 } from '../../src/route.ts'
import { decodeRoads } from '../../src/roads/network.ts'
import { widthsAlong } from '../../src/roads/types.ts'

const file = process.argv.find((a) => a.endsWith('.gz')) ?? 'public/route/roads.bin.gz'
const packed = gunzipSync(readFileSync(file))
const net = decodeRoads(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength))

/** Metres a kerb may stand inside the road before it is listed, and before the check fails. */
const SLACK = 0.5,
  FAIL = 1
/** Two arms carry on from one another when they point this nearly opposite ways. */
const STRAIGHT = -0.75

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1]
const cross = (a, b) => a[0] * b[1] - a[1] * b[0]
const unit = (v) => {
  const l = Math.hypot(v[0], v[1]) || 1
  return [v[0] / l, v[1] / l]
}
const leftOf = (d) => [d[1], -d[0]]
const pairs = (a) => Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2], a[i * 2 + 1]])
function toSegment(p, a, b) {
  const v = sub(b, a)
  const t = Math.max(0, Math.min(1, dot(sub(p, a), v) / (dot(v, v) || 1)))
  return Math.hypot(...sub(p, add(a, v, t)))
}
const inside = (p, ring) =>
  ring.reduce((yes, a, i) => {
    const b = ring[(i + ring.length - 1) % ring.length]
    return a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !yes : yes
  }, false)

// Edge ends, found again by place.
const CELL = 16
const ends = new Map()
const keyOf = (i, j) => i * 100003 + j
for (const e of net.edges) {
  const p = pairs(e.points)
  for (const end of [0, 1]) {
    const run = end ? p.slice().reverse() : p
    let k = 1
    while (k < run.length - 1 && Math.hypot(...sub(run[k], run[0])) < 4) k++
    const w = end ? (e.profile.end ?? e.profile) : e.profile
    const hl = w.median / 2 + w.left,
      hr = w.median / 2 + w.right
    // Widths as seen looking out of the junction.
    const item = { e, at: run[0], d: unit(sub(run[k], run[0])), hl: end ? hr : hl, hr: end ? hl : hr }
    const key = keyOf(Math.floor(run[0][0] / CELL), Math.floor(run[0][1] / CELL))
    if (!ends.has(key)) ends.set(key, [])
    ends.get(key).push(item)
  }
}

function armsOf(outline) {
  const found = new Set()
  for (const q of outline) {
    const i = Math.floor(q[0] / CELL),
      j = Math.floor(q[1] / CELL)
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const end of ends.get(keyOf(i + a, j + b)) ?? []) found.add(end)
  }
  return [...found].filter((end) => outline.some((a, i) => toSegment(end.at, a, outline[(i + 1) % outline.length]) < 0.06))
}

/** Arms that are one road across the junction, the best matches first, each arm once. */
function through(arms) {
  const found = []
  arms.forEach((a, i) =>
    arms.slice(i + 1).forEach((b) => {
      if (a.e.rank <= 2 !== b.e.rank <= 2 || a.e.rank > 3 || b.e.rank > 3) return
      const straight = dot(a.d, b.d)
      if (straight > STRAIGHT) return
      // A slip road is not the continuation of a main road.
      if (Math.min(a.hl + a.hr, b.hl + b.hr) < 0.45 * Math.max(a.hl + a.hr, b.hl + b.hr)) return
      const across = sub(b.at, a.at),
        axis = unit(sub(a.d, b.d))
      const offset = Math.abs(cross(across, axis))
      if (dot(across, a.d) >= 0 || offset > Math.min(a.hl + a.hr, b.hl + b.hr) * 0.6) return
      found.push({ a, b, score: Math.max(a.e.rank, b.e.rank) * 10 + straight * 4 + offset / 10 })
    }),
  )
  const used = new Set()
  return found
    .sort((x, y) => x.score - y.score)
    .filter(({ a, b }) => !used.has(a) && !used.has(b) && used.add(a) && used.add(b))
}

// Every carriageway, as strips of the edges and the junctions' outlines, found again by place.
const asphalt = new Map()
function pave(ring) {
  const xs = ring.map((p) => p[0]),
    zs = ring.map((p) => p[1])
  for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++)
    for (let j = Math.floor(Math.min(...zs) / CELL); j <= Math.floor(Math.max(...zs) / CELL); j++) {
      const key = keyOf(i, j)
      if (!asphalt.has(key)) asphalt.set(key, [])
      asphalt.get(key).push(ring)
    }
}
for (const e of net.edges) {
  if (e.rank > 3) continue
  const p = pairs(e.points),
    widths = widthsAlong(e)
  const sides = p.map((q, i) => {
    const d = unit(sub(p[Math.min(p.length - 1, i + 1)], p[Math.max(0, i - 1)]))
    const w = widths[i]
    return [add(q, leftOf(d), w.median / 2 + w.left), add(q, leftOf(d), -(w.median / 2 + w.right))]
  })
  for (let i = 1; i < p.length; i++) pave([sides[i - 1][0], sides[i][0], sides[i][1], sides[i - 1][1]])
}
for (const j of net.junctions) pave(pairs(j.outline))
const paved = (p) => (asphalt.get(keyOf(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL))) ?? []).some((ring) => inside(p, ring))

/** Distance from p along unit d to where the asphalt ends or a corner begins, up to `far`. */
function clear(p, d, far, corners) {
  for (let t = 0.1; t < far; t += 0.1) {
    const q = add(p, d, t)
    // Two samples off the asphalt: strips and outlines meet with centimetre cracks.
    if (corners.some((ring) => inside(q, ring)) || (!paved(q) && !paved(add(p, d, t + 0.1)))) return t
  }
  return far
}

const samples = []
for (let s = 0; s <= line6.length; s += 5) {
  const f = line6.frame(s)
  samples.push({ s, x: f.x, z: f.z })
}
function chainage([x, z]) {
  let best = 80,
    at
  for (const q of samples) {
    const d = Math.hypot(q.x - x, q.z - z)
    if (d < best) [best, at] = [d, q.s]
  }
  return at
}

// Where two edges meet end to end (no junction), a kerb of the pier road must not jump sideways.
const joints = new Map()
for (const e of net.edges)
  for (const end of [0, 1]) {
    const i = end ? e.points.length - 2 : 0,
      key = Math.round(e.points[i] * 20) + ',' + Math.round(e.points[i + 1] * 20)
    const w = (end && e.profile.end) || e.profile
    if (!joints.has(key)) joints.set(key, [])
    joints.get(key).push({ e, end, at: [e.points[i], e.points[i + 1]], half: [w.median / 2 + w.left, w.median / 2 + w.right] })
  }
const steps = []
for (const [a, b, more] of joints.values()) {
  if (!b || more || (a.e.profile.medianType !== 'metro-rail' && b.e.profile.medianType !== 'metro-rail')) continue
  // Left and right swap where the two edges run against each other.
  const other = a.end === b.end ? [b.half[1], b.half[0]] : b.half
  const step = Math.max(Math.abs(a.half[0] - other[0]), Math.abs(a.half[1] - other[1]))
  if (step > 0.3) steps.push({ step, at: a.at })
}

const cases = []
let tested = 0
net.junctions.forEach((junction, id) => {
  const outline = pairs(junction.outline)
  const corners = junction.corners.map((c) => pairs(c.ring))
  for (const { a, b } of through(armsOf(outline))) {
    tested++
    const length = Math.hypot(...sub(b.at, a.at))
    // Handles that make a circular arc of a bend.
    const turn = Math.acos(Math.max(-1, Math.min(1, -dot(a.d, b.d))))
    const handle = length / (3 * Math.cos(turn / 4) ** 2)
    const p = [a.at, add(a.at, a.d, -handle), add(b.at, b.d, -handle), b.at]
    const count = Math.max(2, Math.ceil(length))
    let worst = 0,
      where
    for (let i = 1; i < count; i++) {
      const t = i / count,
        u = 1 - t
      const q = [0, 1].map((k) => u * u * u * p[0][k] + 3 * u * u * t * p[1][k] + 3 * u * t * t * p[2][k] + t * t * t * p[3][k])
      const along = unit(
        [0, 1].map((k) => u * u * (p[1][k] - p[0][k]) + 2 * u * t * (p[2][k] - p[1][k]) + t * t * (p[3][k] - p[2][k])),
      )
      const f = t * t * (3 - 2 * t)
      // Looking from a to b: a's right is on the left, b's left is b's own.
      for (const [normal, want] of [
        [leftOf(along), a.hr + (b.hl - a.hr) * f],
        [leftOf([-along[0], -along[1]]), a.hl + (b.hr - a.hl) * f],
      ]) {
        const short = want - clear(q, normal, want, corners)
        if (short > worst) [worst, where] = [short, q]
      }
    }
    if (worst > SLACK)
      cases.push({ junction: id, rank: Math.max(a.e.rank, b.e.rank), short: worst, at: where, s: chainage(where), width: a.hl + a.hr })
  }
})

cases.sort((a, b) => b.short - a.short)
const count = (test) => cases.filter(test).length
console.log(`kerb steps over 0.3 m where the pier road joins another stretch: ${steps.length}`)
for (const c of steps) console.log(`  ${c.step.toFixed(1)} m at ${c.at.map((v) => v.toFixed(1))}`)
console.log(`roads running through junctions: ${tested}`)
console.log(`with a kerb more than ${SLACK} m inside them: ${cases.length}`)
console.log(`  main and secondary roads: ${count((c) => c.rank <= 1)}, lanes: ${count((c) => c.rank === 2)}, service: ${count((c) => c.rank === 3)}`)
console.log(`  by more than 1 m: ${count((c) => c.short > 1)}, by more than 3 m: ${count((c) => c.short > 3)}`)
for (const c of process.argv.includes('--list') ? cases : cases.slice(0, 12))
  console.log(
    `  junction ${c.junction} rank ${c.rank} short ${c.short.toFixed(1)} m at ${c.at.map((v) => v.toFixed(1))}` +
      (c.s === undefined ? '' : `, chainage ${c.s}`),
  )
// Under FAIL it is the difference between two ways of fitting a curve round a bend, not a bulge.
if (steps.length || count((c) => c.short > FAIL)) process.exitCode = 1
