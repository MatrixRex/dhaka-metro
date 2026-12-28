// Bakes mapdata/metro-*.json into src/route/line6.data.ts, the track the game and the map bake read.
// Run before scripts/map/bake.mjs (npm run map:bake does both).
//
//   node scripts/map/bake-line.mjs [--check]
//
// --check writes nothing and exits 1 if the file is out of date or the layers are wrong.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { checkMetro } from '../../src/metro/check.ts'
import { forGame } from '../../src/metro/game-layers.ts'
import { lineData, lineModule } from '../../src/metro/line.ts'
import { parseLayer } from '../../src/worldmap/format.ts'
import { LAYERS } from '../../src/worldmap/types.ts'

const OUT = 'src/route/line6.data.ts'
const [points, spans, stations, pillars] = ['metroPoints', 'metroSpans', 'metroStations', 'metroPillars'].map(
  (name) => parseLayer(readFileSync('mapdata/' + LAYERS[name].file, 'utf8'), name).features,
)
const issues = checkMetro(points, spans, stations, pillars)
for (const i of issues) console.log(i.level.toUpperCase().padEnd(7), i.layer, i.id, i.msg)
if (issues.some((i) => i.level === 'error')) {
  console.log('FAILED at line: errors in the metro layers')
  process.exit(1)
}
const game = forGame({ points, spans, stations })
for (const msg of game.left) console.log('WARNING', msg)
const data = lineData(points, spans, game.stations)
const text = lineModule(data)
const changed = !existsSync(OUT) || readFileSync(OUT, 'utf8').replaceAll('\r\n', '\n') !== text
console.log('line:', points.length, 'points,', data.samples.length, 'samples,', data.stations.length, 'stations,', data.limits.length, 'speed segments,', changed ? 'CHANGED' : 'unchanged')
if (process.argv.includes('--check')) process.exit(changed ? 1 : 0)
if (changed) {
  writeFileSync(OUT + '.tmp', text)
  renameSync(OUT + '.tmp', OUT)
}
