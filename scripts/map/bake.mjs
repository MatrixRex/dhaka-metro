// Pack mapdata/ into public/route/corridor.bin.gz, public/route/roads.bin.gz, src/landmarks.data.ts, src/footbridges.data.ts, src/metro/pillars.data.ts and src/walls.data.ts.
//
//   node scripts/map/bake.mjs [--check] [--json]
//
// --check writes nothing and exits 1 if anything would change or is wrong. --json prints a report
// as the last line of stdout: {ok, corridor:{changed,features}, roads:{changed,edges,junctions,stats},
// landmarks:{changed}, marks, issues, error?, stage?, where?}. Files are only written when every
// stage succeeded, and only when their content (gunzipped) changed. The corridor goes first: the
// road solver reads the building walls from the freshly packed corridor.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { decodeCorridor } from '../../src/corridor.ts'
import { decodeRoads } from '../../src/roads/network.ts'
import { buildTrafficGraph, nearestJunction, onRoad } from '../../src/traffic/graph.ts'
import { formatLayer, parseLayer } from '../../src/worldmap/format.ts'
import { branchTracks, planLinks } from '../../src/metro/branch-input.ts'
import { layYard } from '../../src/metro/yard.ts'
import { portsOf } from '../../src/metro/ports.ts'
import { forGame } from '../../src/metro/game-layers.ts'
import { lineCurve } from '../../src/metro/yard-edit.ts'
import { footbridgesModule, landmarksModule, packCorridor, metroPlanModule, wallsModule, yardModule } from '../../src/worldmap/pack.ts'
import { metroGeometry, metroPlanInput } from '../../src/metro/plan-input.ts'
import { LAYERS, LAYER_NAMES } from '../../src/worldmap/types.ts'
import { validateAll } from '../../src/worldmap/validate.ts'
import { SettleError, solveRoads } from './roads-solve.mjs'

const check = process.argv.includes('--check')
const json = process.argv.includes('--json')
const CORRIDOR = 'public/route/corridor.bin.gz',
  ROADS = 'public/route/roads.bin.gz',
  LANDMARKS = 'src/landmarks.data.ts',
  FOOTBRIDGES = 'src/footbridges.data.ts',
  METRO_PILLARS = 'src/metro/pillars.data.ts',
  WALLS = 'src/walls.data.ts',
  YARD = 'src/metro/yard.data.ts'
/** The gzipped corridor must stay under this; above WARN_BYTES a warning is shown. */
const MAX_BYTES = 1.5e6,
  WARN_BYTES = 1.2e6

const report = {
  ok: false,
  corridor: { changed: false, features: 0 },
  roads: { changed: false, edges: 0, junctions: 0, stats: {} },
  landmarks: { changed: false },
  footbridges: { changed: false },
  viaduct: { changed: false },
  walls: { changed: false },
  yard: { changed: false },
  marks: { checked: 0, warnings: [] },
  issues: [],
}
const say = (...args) => console.log(...args)
function finish(code) {
  if (json) console.log(JSON.stringify(report))
  process.exit(code)
}
function fail(stage, error, extra = {}) {
  report.stage = stage
  report.error = error
  Object.assign(report, extra)
  say('FAILED at', stage + ':', error)
  finish(1)
}
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
const readRaw = (file) => (existsSync(file) ? gunzipSync(readFileSync(file)) : undefined)
const same = (a, b) => a !== undefined && b !== undefined && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0
/** A dev server or scanner may hold the old file for a moment. */
async function write(file, data) {
  const temp = file + '.tmp'
  for (let attempt = 0; ; attempt++)
    try {
      writeFileSync(temp, data)
      renameSync(temp, file)
      return
    } catch (e) {
      if (attempt > 9) throw e
      await new Promise((r) => setTimeout(r, 1000))
    }
}

// ---- read and validate ----------------------------------------------------------------------------
const state = {}
for (const name of LAYER_NAMES) {
  const file = 'mapdata/' + LAYERS[name].file
  if (!existsSync(file)) fail('read', file + ' is missing')
  const text = readFileSync(file, 'utf8')
  try {
    state[name] = parseLayer(text, name)
  } catch (e) {
    fail('read', e.message)
  }
  if (formatLayer(state[name]) !== text)
    report.issues.push({ level: 'warning', layer: name, id: '-', msg: file + ' is not in canonical text; saving it from the editor fixes that', x: NaN, z: NaN })
}
report.issues.push(...validateAll(state))
const errors = report.issues.filter((i) => i.level === 'error')
for (const i of report.issues.slice(0, 60))
  say(i.level.toUpperCase().padEnd(7), i.layer, i.id, i.msg, Number.isNaN(i.x) ? '' : `(${i.x.toFixed(1)}, ${i.z.toFixed(1)})`)
say('validation:', errors.length, 'errors,', report.issues.length - errors.length, 'warnings')
if (errors.length) fail('validate', errors.length + ' errors in the map data')
// JSON has no NaN.
for (const i of report.issues) if (Number.isNaN(i.x)) i.x = i.z = null

// ---- corridor -------------------------------------------------------------------------------------
const packed = packCorridor(state)
report.corridor.features = packed.stats.buildings + packed.stats.streets + packed.stats.water + packed.stats.green + packed.stats.trees + packed.stats.parkTrees + packed.stats.zoneBuildings + packed.stats.scatterTrees
const oldCorridor = readRaw(CORRIDOR)
report.corridor.changed = !same(packed.raw, oldCorridor)
say('corridor:', packed.stats.chunks, 'chunks,', packed.raw.length, 'bytes,', report.corridor.changed ? 'CHANGED' : 'unchanged')
say('generated:', packed.stats.zoneBuildings, 'zone buildings,', packed.stats.scatterTrees, 'scattered trees')
const corridorGz = gzipSync(packed.raw, { level: 9 })
say('corridor size:', corridorGz.length, 'bytes gzipped (limit', MAX_BYTES + ')')
if (corridorGz.length > MAX_BYTES) fail('corridor', `the packed corridor is ${corridorGz.length} bytes gzipped, over the ${MAX_BYTES} limit`)
if (corridorGz.length > WARN_BYTES) {
  const msg = `the packed corridor is ${corridorGz.length} bytes gzipped, over ${WARN_BYTES}`
  report.issues.push({ level: 'warning', layer: 'corridor', id: '-', msg, x: null, z: null })
  say('WARNING corridor:', msg)
}

// ---- roads ----------------------------------------------------------------------------------------
let solved
try {
  solved = solveRoads(state.roadNodes, state.roads, decodeCorridor(ab(Buffer.from(packed.raw))), undefined, { corners: state.corners, islands: state.islands })
  for (const id of solved.ignored)
    report.issues.push({ level: 'warning', layer: 'corners', id, msg: 'the corner joins no two roads at a crossing', x: null, z: null })
} catch (e) {
  if (e instanceof SettleError) fail('roads', e.message, { where: e.where })
  fail('roads', e.stack ?? String(e))
}
const oldRoads = readRaw(ROADS)
report.roads = {
  changed: !same(solved.raw, oldRoads),
  edges: solved.stats.edges,
  junctions: solved.stats.junctions,
  stats: solved.stats,
}
say('roads:', solved.stats.edges, 'edges,', solved.stats.junctions, 'junctions,', solved.stats.profiles, 'profiles,', solved.stats.km.toFixed(1), 'km,', solved.raw.length, 'bytes,', report.roads.changed ? 'CHANGED' : 'unchanged')

// ---- landmarks ------------------------------------------------------------------------------------
const landmarksText = landmarksModule(state.landmarks.features)
report.landmarks.changed = !existsSync(LANDMARKS) || readFileSync(LANDMARKS, 'utf8') !== landmarksText
say('landmarks:', state.landmarks.features.length, 'sites,', report.landmarks.changed ? 'CHANGED' : 'unchanged')

// ---- footbridges ----------------------------------------------------------------------------------
const footbridgesText = footbridgesModule(state.footbridges.features)
report.footbridges.changed = !existsSync(FOOTBRIDGES) || readFileSync(FOOTBRIDGES, 'utf8') !== footbridgesText
say('footbridges:', state.footbridges.features.length, 'sites,', report.footbridges.changed ? 'CHANGED' : 'unchanged')

// ---- viaduct --------------------------------------------------------------------------------------
// Until the game has island platforms it is baked with side ones (src/metro/game-layers.ts).
const game = forGame({ points: state.metroPoints.features, spans: state.metroSpans.features, stations: state.metroStations.features, tracks: state.metroTracks.features, links: state.metroLinks.features })
for (const msg of game.left) say('WARNING game:', msg)
const plan = metroPlanInput(state.metroPoints.features, state.metroSpans.features, game.stations, state.metroPillars.features)
if (state.metroPoints.features.length && state.metroStations.features.length) {
  const curve = lineCurve(state.metroPoints.features, state.metroSpans.features)
  const yard = layYard(game.tracks, undefined, curve, true, game.links, portsOf(game.stations, curve))
  const g = metroGeometry(state.metroPoints.features, state.metroSpans.features, game.stations)
  const branches = branchTracks(yard, g),
    links = planLinks(yard, g)
  if (branches.length) plan.tracks = branches
  if (links.length) plan.links = links
}
const viaductText = metroPlanModule(plan)
report.viaduct.changed = !existsSync(METRO_PILLARS) || readFileSync(METRO_PILLARS, 'utf8') !== viaductText
say('viaduct:', plan.pillars.length, 'pillars,', plan.spans.length, 'spans,', report.viaduct.changed ? 'CHANGED' : 'unchanged')

// ---- walls ----------------------------------------------------------------------------------------
const wallsText = wallsModule(state.walls.features)
report.walls.changed = !existsSync(WALLS) || readFileSync(WALLS, 'utf8') !== wallsText
say('walls:', state.walls.features.length, 'walls,', report.walls.changed ? 'CHANGED' : 'unchanged')

// ---- drawn tracks ---------------------------------------------------------------------------------
const yardText = yardModule(game.tracks, state.metroPoints.features, state.metroSpans.features, game.links, game.stations)
report.yard.changed = !existsSync(YARD) || readFileSync(YARD, 'utf8') !== yardText
say('tracks:', game.tracks.length, 'drawn,', report.yard.changed ? 'CHANGED' : 'unchanged')

// ---- traffic marks --------------------------------------------------------------------------------
// Hand-marked junctions of src/traffic/map.json must still find their junction, and not far from
// where it was.
try {
  const map = JSON.parse(readFileSync('src/traffic/map.json', 'utf8'))
  const params = JSON.parse(readFileSync('src/traffic/params.json', 'utf8'))
  const network = decodeRoads(ab(Buffer.from(solved.raw)))
  const graph = buildTrafficGraph(network, map, params)
  const before = oldRoads ? buildTrafficGraph(decodeRoads(ab(oldRoads)), map, params) : undefined
  for (const mark of map.junctions) {
    report.marks.checked++
    const j = nearestJunction(graph.junctions, mark.x, mark.z)
    const was = before && nearestJunction(before.junctions, mark.x, mark.z)
    const at = `(${mark.x}, ${mark.z})`
    if (!j) report.marks.warnings.push(`junction mark ${at} has no junction within reach any more`)
    else if (was && Math.hypot(j.x - was.x, j.z - was.z) > 5)
      report.marks.warnings.push(`junction mark ${at}: its junction moved ${Math.hypot(j.x - was.x, j.z - was.z).toFixed(1)} m`)
  }
  for (const [x, z] of map.closed ?? []) {
    report.marks.checked++
    if (!network.edges.some((e) => onRoad(e, x, z))) report.marks.warnings.push(`closed road mark (${x}, ${z}) is no longer on a road`)
  }
} catch (e) {
  fail('marks', e.stack ?? String(e))
}
for (const w of report.marks.warnings) say('WARNING mark:', w)
say('traffic marks:', report.marks.checked, 'checked,', report.marks.warnings.length, 'warnings')

// ---- write ----------------------------------------------------------------------------------------
const pending = report.corridor.changed || report.roads.changed || report.landmarks.changed || report.footbridges.changed || report.viaduct.changed || report.walls.changed || report.yard.changed
if (check) {
  say(pending ? 'map:check: the baked files are out of date; run npm run map:bake' : 'map:check: the baked files are up to date')
  report.ok = !pending
  finish(pending ? 1 : 0)
}
if (report.corridor.changed) await write(CORRIDOR, corridorGz)
if (report.roads.changed) await write(ROADS, gzipSync(solved.raw, { level: 9 }))
if (report.landmarks.changed) await write(LANDMARKS, landmarksText)
if (report.footbridges.changed) await write(FOOTBRIDGES, footbridgesText)
if (report.viaduct.changed) await write(METRO_PILLARS, viaductText)
if (report.walls.changed) await write(WALLS, wallsText)
if (report.yard.changed) await write(YARD, yardText)
say(pending ? 'written.' : 'nothing to write.')
report.ok = true
finish(0)
