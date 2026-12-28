// Compares the metro line of mapdata/ with a surveyed line6.data.ts, and reports how far the
// surveyed viaduct centre is from the drawn metro road centre lines.
//
//   node scripts/map/compare-metro.mjs [path of the surveyed line6.data.ts]
//
// Without a path, the file of the commit before the conversion is read from git (--rev <rev>).
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { centreCurve, chainPoints, lineData, OFFSET, STOP, trackCurve } from '../../src/metro/line.ts'
import { nearest } from '../../src/metro/spline.ts'
import { forGame } from '../../src/metro/game-layers.ts'
import { parseLayer } from '../../src/worldmap/format.ts'
import { LAYERS } from '../../src/worldmap/types.ts'

const args = process.argv.slice(2)
const rev = args[0] === '--rev' ? args[1] : 'HEAD'
const text = args[0] && args[0] !== '--rev' ? readFileSync(args[0], 'utf8') : execFileSync('git', ['show', rev + ':src/route/line6.data.ts'], { encoding: 'utf8', maxBuffer: 1e8 })
const number = (key) => Number(new RegExp(key + ': (-?[\\d.]+)').exec(text)[1])
const bytes = Buffer.from(/xz: '([^']+)'/.exec(text)[1], 'base64')
const xz = new Float32Array(Uint8Array.from(bytes).buffer)
const old = { step: number('step'), start: number('start'), stations: [...text.matchAll(/^\s*(\{"en".*\}),$/gm)].map((m) => JSON.parse(m[1])), limits: JSON.parse(/limits: (\[.*\]) as/.exec(text)[1]) }
const layer = (name) => parseLayer(readFileSync('mapdata/' + LAYERS[name].file, 'utf8'), name).features
const points = layer('metroPoints'),
  spans = layer('metroSpans'),
  stations = forGame({ points, spans, stations: layer('metroStations') }).stations
const chain = chainPoints(points, spans)
const centre = centreCurve(chain),
  track = trackCurve(centre),
  line = lineData(points, spans, stations)

const n = xz.length / 2
const frame = (s) => {
  const u = (s - old.start) / old.step
  const i = Math.max(0, Math.min(n - 2, Math.floor(u))),
    f = u - i
  const dx = xz[2 * i + 2] - xz[2 * i],
    dz = xz[2 * i + 3] - xz[2 * i + 1],
    d = Math.hypot(dx, dz)
  return { x: xz[2 * i] + dx * f, z: xz[2 * i + 1] + dz * f, dx: dx / d, dz: dz / d }
}
const oldCentre = (s) => {
  const f = frame(s)
  return [f.x - f.dz * OFFSET, f.z + f.dx * OFFSET]
}
const end = old.start + (n - 1) * old.step

let worst = 0,
  worstAt = 0,
  sum = 0
for (let i = 0; i < n; i++) {
  const s = old.start + i * old.step
  const p = oldCentre(s)
  const d = nearest(centre, p[0], p[1]).d
  sum += d
  if (d > worst) (worst = d), (worstAt = s)
}
console.log('control points', points.length, '(survey samples', n + ')')
console.log('deviation from the survey: worst', worst.toFixed(3), 'm at chainage', worstAt, ', mean', (sum / n).toFixed(3), 'm')

let turn = 0
for (let i = 1; i + 1 < chain.length; i++) {
  const [a, b, c] = [chain[i - 1], chain[i], chain[i + 1]]
  const d = Math.atan2(c.z - b.z, c.x - b.x) - Math.atan2(b.z - a.z, b.x - a.x)
  turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))))
}
console.log('control line: sharpest turn', ((turn * 180) / Math.PI).toFixed(1), 'degrees (over 90 would double back)')

/** Least radius of an even polyline, over chords of `chord` metres. */
const radius = (at, step, chord) => {
  const k = Math.round(chord / step)
  let least = Infinity
  for (let i = k; i + k < at.length / 2; i++) {
    const [ax, az, bx, bz, cx, cz] = [at[2 * (i - k)], at[2 * (i - k) + 1], at[2 * i], at[2 * i + 1], at[2 * (i + k)], at[2 * (i + k) + 1]]
    const cross = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax))
    if (cross > 1e-6) least = Math.min(least, (Math.hypot(bx - ax, bz - az) * Math.hypot(cx - bx, cz - bz) * Math.hypot(cx - ax, cz - az)) / (2 * cross))
  }
  return least
}
console.log('tightest radius (20 m chords): track', radius(track.xz, track.step, 20).toFixed(0), 'm, survey', radius(xz, old.step, 20).toFixed(0), 'm')
const newEnd = line.limits.at(-1)[1]
console.log('track end chainage', end, '->', newEnd, '(change', newEnd - end, 'm)')

console.log('station                  old at    new at   chainage shift  mark moved')
for (const st of old.stations) {
  const now = line.stations.find((s) => s.en === st.en)
  const a = frame(st.at)
  const s0 = nearest(track, a.x, a.z).s
  const zero = nearest(track, stations[0].x, stations[0].z).s + STOP
  console.log(st.en.padEnd(24), String(st.at).padStart(8), String(now.at).padStart(9), (now.at - st.at).toFixed(1).padStart(10), Math.abs(now.at - (s0 - zero)).toFixed(2).padStart(12), 'm')
}
const limitsText = (l) => l.map(([a, b, v]) => `${a}..${b}:${v}`).join(' ')
console.log('limits old', limitsText(old.limits))
console.log('limits new', limitsText(line.limits))

// The drawn metro roads against the surveyed viaduct centre.
const nodes = new Map(layer('roadNodes').map((p) => [p.id, p]))
const segments = layer('roads')
  .filter((r) => r.metro)
  .map((r) => [nodes.get(r.a), nodes.get(r.b), r])
  .filter(([a, b]) => a && b)
const offsets = []
for (let s = old.start; s <= end; s += 10) {
  const [x, z] = oldCentre(s)
  const f = frame(s)
  // Signed distance across the line, positive to the right of travel, to the nearest metro road.
  let best
  for (const [a, b] of segments) {
    const dx = b.x - a.x,
      dz = b.z - a.z,
      l = dx * dx + dz * dz
    const t = l ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l)) : 0
    const px = a.x + dx * t - x,
      pz = a.z + dz * t - z,
      d = Math.hypot(px, pz)
    if (!best || d < best.d) best = { d, u: px * -f.dz + pz * f.dx }
  }
  if (best) offsets.push({ s, ...best })
}
const near = offsets.filter((o) => o.d < 60)
const sorted = near.map((o) => o.d).sort((a, b) => a - b)
const q = (p) => sorted[Math.floor(p * (sorted.length - 1))].toFixed(1)
console.log('\nsurveyed viaduct centre to the drawn metro road centre lines (every 10 m,', segments.length, 'road pieces):')
console.log('  within 60 m of a metro road:', near.length, 'of', offsets.length, '; distance median', q(0.5), 'p90', q(0.9), 'max', q(1))
for (let from = old.start; from < end; from += 1000) {
  const part = near.filter((o) => o.s >= from && o.s < from + 1000)
  if (!part.length) console.log(`  ${from}..${from + 1000}: no metro road within 60 m`)
  else console.log(`  ${from}..${from + 1000}: mean distance ${(part.reduce((a, o) => a + o.d, 0) / part.length).toFixed(1)}, mean signed (+ road right of the line) ${(part.reduce((a, o) => a + o.u, 0) / part.length).toFixed(1)} m, ${part.length} samples`)
}
