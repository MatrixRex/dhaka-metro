// How well the baked roads meet at their junctions, over the whole line and round Mirpur 10.
//   node tools/road-preview/check.mjs
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { line6 } from '../../src/route.ts'
import { decodeRoads } from '../../src/roads/network.ts'

const packed = gunzipSync(readFileSync('public/route/roads.bin.gz'))
const net = decodeRoads(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength))

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
const pointsOf = (a) => Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2], a[i * 2 + 1]])
function toSegment(p, a, b) {
  const dx = b[0] - a[0],
    dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)
}
const toRing = (p, ring) => Math.min(...ring.map((a, i) => toSegment(p, a, ring[(i + 1) % ring.length])))

const CELL = 60
const cells = new Map()
const junctions = net.junctions.map((j) => {
  const outline = pointsOf(j.outline)
  const corners = j.corners.map((c) => ({ kerb: c.kerb, ring: pointsOf(c.ring) }))
  const item = { outline, corners, arms: 0 }
  const xs = outline.map((p) => p[0]),
    zs = outline.map((p) => p[1])
  for (let i = Math.floor((Math.min(...xs) - 10) / CELL); i <= Math.floor((Math.max(...xs) + 10) / CELL); i++)
    for (let k = Math.floor((Math.min(...zs) - 10) / CELL); k <= Math.floor((Math.max(...zs) + 10) / CELL); k++) {
      if (!cells.has(i + ':' + k)) cells.set(i + ':' + k, [])
      cells.get(i + ':' + k).push(item)
    }
  return item
})
const near = (p) => cells.get(Math.floor(p[0] / CELL) + ':' + Math.floor(p[1] / CELL)) ?? []

const joints = new Map()
const key = (p) => Math.round(p[0] * 20) + ',' + Math.round(p[1] * 20)
const ends = []
for (const e of net.edges) {
  const p = pointsOf(e.points),
    n = p.length
  for (const end of [0, 1]) {
    const at = end ? p[n - 1] : p[0],
      next = end ? p[n - 2] : p[1]
    const l = dist(at, next) || 1
    const d = [(next[0] - at[0]) / l, (next[1] - at[1]) / l] // out of the junction, along the edge
    const i = end ? n - 1 : 0
    // In the point order, left of (tx, tz) is (tz, -tx).
    const t = end ? [-d[0], -d[1]] : d,
      left = [t[1], -t[0]]
    const side = (s) => [at[0] + left[0] * s, at[1] + left[1] * s]
    // An easing edge has other widths at its last point.
    const w = end ? (e.profile.end ?? e.profile) : e.profile
    const half = [w.median / 2 + w.left, -(w.median / 2 + w.right)]
    const item = { e, at, d, half, side, foot: [e.footLeft[i], e.footRight[i]], length: n }
    ends.push(item)
    if (!joints.has(key(at))) joints.set(key(at), [])
    joints.get(key(at)).push(item)
  }
}

const M10 = line6.frame(7008)
const inArea = (p) => Math.hypot(p[0] - M10.x, p[1] - M10.z) < 320
const zero = () => ({
  'arm ends': 0,
  'arm ends on a junction (within 1.2 m)': 0,
  'arm ends 1.2 to 8 m off a junction, joined to nothing': 0,
  'mouth kerb corners over 0.05 m off the outline': 0,
  'worst mouth kerb corner, m': 0,
  'corner kerb points': 0,
  'corner kerb points over 0.35 m off the outline': 0,
  'arm footpath ends': 0,
  'arm footpath ends with no matching corner': 0,
  'arm footpath ends 0.1 to 1 m from their corner': 0,
  corners: 0,
  'floating corners (touching no arm)': 0,
  'junctions with no arm': 0,
  'joints with a footpath step over 0.3 m': 0,
  'joints with a carriageway step over 0.3 m': 0,
  'steepest footpath taper, m per m': 0,
})
const all = zero(),
  area = zero()
const tally = (p, name, v = 1, max = false) => {
  for (const r of inArea(p) ? [all, area] : [all]) r[name] = max ? Math.round(Math.max(r[name], v) * 100) / 100 : r[name] + v
}

for (const end of ends) {
  const { at } = end
  tally(at, 'arm ends')
  let junction,
    best = Infinity
  for (const j of near(at)) {
    const d = toRing(at, j.outline)
    if (d < best) {
      best = d
      junction = j
    }
  }
  const linked = joints.get(key(at)).length > 1
  if (best >= 1.2) {
    if (best < 8 && !linked) tally(at, 'arm ends 1.2 to 8 m off a junction, joined to nothing')
    continue
  }
  tally(at, 'arm ends on a junction (within 1.2 m)')
  junction.arms++
  end.junction = junction
  end.half.forEach((half, k) => {
    const kerb = end.side(half)
    const off = toRing(kerb, junction.outline)
    if (off > 0.05) tally(at, 'mouth kerb corners over 0.05 m off the outline')
    tally(at, 'worst mouth kerb corner, m', off, true)
    const w = end.foot[k]
    if (w <= 0 || end.e.rank === 4) return
    tally(at, 'arm footpath ends')
    const outer = end.side(half + Math.sign(half) * w)
    const miss = Math.max(
      ...[kerb, outer].map((q) => Math.min(Infinity, ...junction.corners.flatMap((c) => c.ring.map((v) => dist(q, v))))),
    )
    if (miss > 1) tally(at, 'arm footpath ends with no matching corner')
    else if (miss > 0.1) tally(at, 'arm footpath ends 0.1 to 1 m from their corner')
  })
}

for (const j of junctions) {
  const p = j.outline[0]
  if (!j.arms) tally(p, 'junctions with no arm')
  for (const c of j.corners) {
    tally(p, 'corners')
    for (const q of c.ring.slice(0, c.kerb)) {
      tally(q, 'corner kerb points')
      if (toRing(q, j.outline) > 0.35) tally(q, 'corner kerb points over 0.35 m off the outline')
    }
  }
}
for (const j of junctions)
  for (const c of j.corners) {
    const touched = ends.some((e) => e.junction === j && e.half.some((h) => toRing(e.side(h), c.ring) < 0.3))
    if (!touched) tally(c.ring[0], 'floating corners (touching no arm)')
  }

for (const list of joints.values()) {
  if (list.length !== 2 || list[0].junction) continue
  const [a, b] = list
  // Sides swap where the two edges run against each other in their point order.
  const sa = a.side(1),
    sb = b.side(1)
  const swap = dist(sa, b.at) && (sa[0] - a.at[0]) * (sb[0] - b.at[0]) + (sa[1] - a.at[1]) * (sb[1] - b.at[1]) < 0
  const o = swap ? [1, 0] : [0, 1]
  if ([0, 1].some((k) => Math.abs(a.foot[k] - b.foot[o[k]]) > 0.3)) tally(a.at, 'joints with a footpath step over 0.3 m')
  if ([0, 1].some((k) => Math.abs(Math.abs(a.half[k]) - Math.abs(b.half[o[k]])) > 0.3))
    tally(a.at, 'joints with a carriageway step over 0.3 m')
}

for (const e of net.edges) {
  const p = pointsOf(e.points)
  for (let i = 1; i < p.length; i++) {
    const l = dist(p[i - 1], p[i])
    // Very short segments carry the rounding of the stored centimetres.
    if (l < 1) continue
    for (const f of [e.footLeft, e.footRight]) tally(p[i], 'steepest footpath taper, m per m', Math.abs(f[i] - f[i - 1]) / l, true)
  }
}

// The footpaths of the road on the piers, by track chainage round Mirpur 10.
const metro = { left: [], right: [] }
for (const e of net.edges) {
  if (e.profile.medianType !== 'metro-rail') continue
  const p = pointsOf(e.points)
  for (let i = 1; i < p.length; i++) {
    const mid = [(p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2]
    if (!inArea(mid)) continue
    const length = dist(p[i - 1], p[i])
    metro.left.push([(e.footLeft[i - 1] + e.footLeft[i]) / 2, length])
    metro.right.push([(e.footRight[i - 1] + e.footRight[i]) / 2, length])
  }
}
console.table(Object.fromEntries(Object.keys(all).map((k) => [k, { 'whole line': all[k], 'Mirpur 10 area': area[k] }])))
for (const [side, list] of Object.entries(metro)) {
  const total = list.reduce((s, x) => s + x[1], 0)
  const share = (test) => Math.round((100 * list.filter((x) => test(x[0])).reduce((s, x) => s + x[1], 0)) / total)
  console.log(
    `metro road, Mirpur 10 area, ${side} footpath: ${Math.round(total)} m of edge, ` +
      `5 m ${share((w) => w > 4.9)} %, 3 to 4.9 m ${share((w) => w >= 3 && w <= 4.9)} %, under 3 m ${share((w) => w < 3)} %, none ${share((w) => w === 0)} %, narrowest ${Math.min(...list.map((x) => x[0])).toFixed(2)} m`,
  )
}
