// Turn the cached OSM data (scripts/osm/fetch.mjs) into src/route/line6.data.ts
// and public/route/corridor.bin.gz.
// Offline and deterministic. --check also verifies the station chainages.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { buildCorridor } from './corridor.mjs'

const LAT = 23.78195,
  LON = 90.38343
const STEP = 5,
  EXTEND = 400,
  LATERAL = 1.0, // m/s² on curves
  MERGE = 150,
  SPAN = 4, // samples either side used to measure the radius
  TOLERANCE = 1 // metres the faired track may move off the mapped one
// Southbound track, Uttara North to past Motijheel.
const chain = [1125634732, 1422433428, 1222449654, 1125709174, 612562211, 1184216723]
const stopIds = [
  10293351385, 10292253838, 10292253844, 10294007266, 10294007263, 10294007260, 10294007256, 10294007253,
  10294007250, 10294576110, 10294553596, 10294576118, 10294576121, 10294553576, 10294576123, 10293351384,
]
const expected = [
  0, 1092, 2643, 4865, 5663, 6896, 7982, 8970, 10443, 11821, 12990, 14144, 15448, 16423, 17750, 18993,
]

const elements = ['line6', 'extension'].flatMap(
  (name) => JSON.parse(readFileSync('.cache/osm/' + name + '.json', 'utf8')).elements,
)
const nodes = new Map(elements.filter((e) => e.type === 'node').map((e) => [e.id, e]))
const ways = new Map(elements.filter((e) => e.type === 'way').map((e) => [e.id, e]))

// Local tangent plane: x east, z south, metres.
const phi = (LAT * Math.PI) / 180
const perLat = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi)
const perLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi)
const local = (lat, lon) => [(lon - LON) * perLon, (LAT - lat) * perLat]
const project = (id) => local(nodes.get(id).lat, nodes.get(id).lon)

const ids = []
for (const wayId of chain) {
  let list = [...ways.get(wayId).nodes]
  if (ids.length) {
    const end = ids.at(-1)
    if (list.at(-1) === end) list.reverse()
    if (list[0] !== end) throw new Error('Way ' + wayId + ' does not join the chain')
    list = list.slice(1)
  } else if (list[0] !== stopIds[0]) list.reverse()
  ids.push(...list)
}
const points = ids.map(project)
// The expected chainages were measured on a mean-radius sphere, which runs long
// against the WGS84 ellipsoid at this latitude.
const SPHERE = perLat / ((6371008.8 * Math.PI) / 180)

// Centripetal Catmull-Rom through the OSM nodes, sampled about every metre.
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
const mirror = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1]]
const dense = [points[0]]
for (let i = 0; i < points.length - 1; i++) {
  const p1 = points[i],
    p2 = points[i + 1]
  const p0 = points[i - 1] ?? mirror(p1, p2),
    p3 = points[i + 2] ?? mirror(p2, p1)
  const t1 = Math.sqrt(dist(p0, p1)),
    t2 = t1 + Math.sqrt(dist(p1, p2)),
    t3 = t2 + Math.sqrt(dist(p2, p3))
  const mix = (a, b, ta, tb, t) => [0, 1].map((k) => a[k] + ((b[k] - a[k]) * (t - ta)) / (tb - ta))
  const count = Math.ceil(dist(p1, p2))
  for (let j = 1; j <= count; j++) {
    const t = t1 + ((t2 - t1) * j) / count
    const a1 = mix(p0, p1, 0, t1, t),
      a2 = mix(p1, p2, t1, t2, t),
      a3 = mix(p2, p3, t2, t3, t)
    dense.push(mix(mix(a1, a2, 0, t2, t), mix(a2, a3, t1, t3, t), t1, t2, t))
  }
}
const extend = (from, to) => {
  const d = dist(from, to)
  return [to[0] + ((to[0] - from[0]) / d) * EXTEND, to[1] + ((to[1] - from[1]) / d) * EXTEND]
}
dense.unshift(extend(dense[10], dense[0]))
dense.push(extend(dense.at(-11), dense.at(-1)))

// Chainage 0 is the first chain node, Uttara North.
let along
function resample() {
  along = [-EXTEND]
  for (let i = 1; i < dense.length; i++) along.push(along[i - 1] + dist(dense[i - 1], dense[i]))
  const out = []
  for (let s = -EXTEND, i = 0; s <= along.at(-1) + 1e-6; s += STEP) {
    while (i < dense.length - 2 && along[i + 1] < s) i++
    const f = (s - along[i]) / (along[i + 1] - along[i])
    out.push([0, 1].map((k) => dense[i][k] + (dense[i + 1][k] - dense[i][k]) * f))
  }
  return out
}
// The mapped nodes are unevenly placed, and a spline through every one of them kinks
// (74 m radius near Farmgate on a curve of about 180 m). Even out the changes of
// curvature without leaving the mapped line by more than the tolerance.
function fair(points) {
  const p = points.map((q) => [...q])
  for (let pass = 0; pass < 4000; pass++)
    for (let i = 2; i < p.length - 2; i++) {
      for (let k = 0; k < 2; k++)
        p[i][k] -= 0.06 * (p[i - 2][k] - 4 * p[i - 1][k] + 6 * p[i][k] - 4 * p[i + 1][k] + p[i + 2][k])
      const off = dist(p[i], points[i])
      if (off > TOLERANCE)
        for (let k = 0; k < 2; k++) p[i][k] = points[i][k] + ((p[i][k] - points[i][k]) * TOLERANCE) / off
    }
  return p
}
dense.splice(0, dense.length, ...fair(resample()))
const samples = resample()

function chainage(p) {
  let best = Infinity,
    at = 0
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1],
      b = dense[i],
      len = dist(a, b)
    const f = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (len * len)),
    )
    const d = Math.hypot(a[0] + (b[0] - a[0]) * f - p[0], a[1] + (b[1] - a[1]) * f - p[1])
    if (d < best) {
      best = d
      at = along[i - 1] + len * f
    }
  }
  if (best > 40) throw new Error('Stop is ' + best.toFixed(0) + ' m from the track')
  return Math.round(at * 10) / 10 || 0
}
const stations = stopIds.map((id) => {
  const { tags } = nodes.get(id)
  return { en: tags['name:en'], bn: tags.name, at: chainage(project(id)), side: -1 }
})

// Radius of the circle through three samples gives the comfortable speed.
const limit = samples.map((b, i) => {
  const a = samples[Math.max(0, i - SPAN)],
    c = samples[Math.min(samples.length - 1, i + SPAN)]
  const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
  const radius = cross > 1e-6 ? (dist(a, b) * dist(b, c) * dist(a, c)) / (2 * cross) : Infinity
  return Math.max(35, Math.min(80, Math.floor((Math.sqrt(radius * LATERAL) * 3.6) / 5) * 5))
})
// Remove segments shorter than MERGE. Limits are only ever lowered.
const minimum = Math.ceil(MERGE / STEP)
for (;;) {
  const runs = []
  for (let i = 0; i < limit.length; i++)
    if (i && limit[i] === limit[i - 1]) runs.at(-1).to = i + 1
    else runs.push({ from: i, to: i + 1, v: limit[i] })
  const short = runs
    .map((r, i) => ({ ...r, i }))
    .filter((r) => r.to - r.from < minimum && runs.length > 1)
    .sort((a, b) => a.to - a.from - (b.to - b.from) || a.from - b.from)[0]
  if (!short) break
  const near = [runs[short.i - 1]?.v, runs[short.i + 1]?.v].filter((v) => v !== undefined)
  const lower = near.filter((v) => v < short.v)
  if (lower.length) limit.fill(Math.max(...lower), short.from, short.to)
  else {
    const from = Math.max(
      0,
      Math.min(limit.length - minimum, short.from - Math.floor((minimum - short.to + short.from) / 2)),
    )
    for (let i = from; i < from + minimum; i++) limit[i] = Math.min(limit[i], short.v)
  }
}
const end = -EXTEND + (samples.length - 1) * STEP
const limits = []
for (let i = 0; i < limit.length; i++)
  if (!i || limit[i] !== limit[i - 1]) {
    const from = -EXTEND + i * STEP
    if (limits.length) limits.at(-1)[1] = from
    limits.push([from, end, limit[i]])
  }

const xz = Buffer.from(new Float32Array(samples.flat()).buffer).toString('base64')
mkdirSync('src/route', { recursive: true })
writeFileSync(
  'src/route/line6.data.ts',
  [
    '// Generated by scripts/osm/build.mjs. Do not edit.',
    '// Map data (c) OpenStreetMap contributors, ODbL.',
    'export const data = {',
    '  origin: [' + LAT + ', ' + LON + '],',
    '  step: ' + STEP + ',',
    '  start: ' + -EXTEND + ',',
    "  xz: '" + xz + "',",
    '  stations: [',
    ...stations.map((s) => '    ' + JSON.stringify(s) + ','),
    '  ],',
    '  limits: ' + JSON.stringify(limits) + ' as [number, number, number][],',
    '}',
    '',
  ].join('\n'),
)
console.log(samples.length, 'samples,', end, 'm,', limits.length, 'speed segments')
buildCorridor({ samples, step: STEP, start: -EXTEND, stations, project: local })

if (process.argv.includes('--check')) {
  let bad = 0
  stations.forEach((s, i) => {
    const off = s.at - expected[i] * SPHERE
    if (Math.abs(off) > 30) bad++
    console.log(s.en.padEnd(24), String(s.at).padStart(8), 'plan', expected[i], 'off', off.toFixed(1))
  })
  console.log('limits', limits.map(([a, b, v]) => a + '..' + b + ': ' + v).join('\n       '))
  if (bad) {
    console.error(bad + ' stations are more than 30 m out')
    process.exitCode = 1
  }
}
