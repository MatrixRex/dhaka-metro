// Where the calls to prayer come from: real mosques by the line, from OpenStreetMap.
//
//   node --experimental-strip-types tools/audio/mosques.mjs
//
// Reads Docs/Features/audio/source/azan/mosques-osm.json (every Muslim place of worship in an
// Overpass query of 23.71,90.33 to 23.89,90.43; data (c) OpenStreetMap contributors, ODbL) and
// writes src/sound/mosques.json: those within REACH of the metro line, at least APART from each other,
// named and nearer ones first. Baitul Mukarram is always kept, its speakers up on its two minarets.
import { readFileSync, writeFileSync } from 'node:fs'
import { fromLatLon } from '../../src/worldmap/geo.ts'

const REACH = 600
const APART = 250
/** Height of a neighbourhood mosque's loudspeakers, m. */
const HEIGHT = 15

const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))
const round = (v) => Math.round(v * 10) / 10

const points = new Map(read('mapdata/metro-points.json').features.map((p) => [p.id, p]))
const spans = read('mapdata/metro-spans.json').features.map(({ a, b }) => [points.get(a), points.get(b)])
function fromLine(x, z) {
  let best = Infinity
  for (const [a, b] of spans) {
    const dx = b.x - a.x
    const dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t))
  }
  return best
}

// The minarets where src/landmarks.ts builds them: 26.5 m to each side and 30.5 m behind the middle.
const site = read('mapdata/landmarks.json').features.find((f) => f.id === 'lm-mosque')
const cos = Math.cos(site.yaw)
const sin = Math.sin(site.yaw)
const kept = [{
  id: site.id,
  name: 'Baitul Mukarram National Mosque',
  x: round(site.x),
  z: round(site.z),
  at: [-26.5, 26.5].map((x) => [round(site.x + x * cos - 30.5 * sin), 39, round(site.z - x * sin - 30.5 * cos)]),
}]

const near = read('Docs/Features/audio/source/azan/mosques-osm.json')
  .map(({ id, lat, lon, name }) => {
    const { x, z } = fromLatLon(lat, lon)
    return { id, name, x: round(x), z: round(z), line: fromLine(x, z) }
  })
  .filter((m) => m.line <= REACH)
  .sort((a, b) => !a.name - !b.name || a.line - b.line || a.id.localeCompare(b.id))
for (const { id, name, x, z } of near)
  if (kept.every((other) => Math.hypot(other.x - x, other.z - z) >= APART)) kept.push({ id, name, x, z, at: [[x, HEIGHT, z]] })

writeFileSync(
  new URL('../../src/sound/mosques.json', import.meta.url),
  `[\n${kept.map((m) => `  ${JSON.stringify(m)}`).join(',\n')}\n]\n`,
)
const st = read('mapdata/metro-stations.json').features
console.log(`${near.length} within ${REACH} m of the line, ${kept.length} kept (${kept.filter((m) => m.name).length} named)`)
console.log(`Baitul Mukarram is ${fromLine(site.x, site.z).toFixed(0)} m from the line`)
console.log(`Farthest a station is from a kept mosque: ${Math.max(...st.map((s) => Math.min(...kept.map((m) => Math.hypot(m.x - s.x, m.z - s.z))))).toFixed(0)} m`)
