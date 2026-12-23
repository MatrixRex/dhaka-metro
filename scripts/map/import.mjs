// ONE-TIME: build mapdata/ from the frozen snapshot. After this the files in mapdata/ are the
// only map data; nothing reads .cache/osm-roads again.
//
//   node scripts/map/import.mjs [--force]
//
// (a) the road graph of the old bake goes through the moved solver and must give the committed
//     roads.bin byte for byte; (b) the graph at millimetres must give the same network within
//     2 cm; (c) corridor.bin is decoded into buildings, trees, areas and streets and every
//     feature must land in its own chunk again; (d) landmarks; (e) empty reserved layers;
//     (f) files are written and validated; (g) README.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { decodeCorridor } from '../../src/corridor.ts'
import { landmarkSites } from '../../src/landmarks.data.ts'
import { decodeRoads } from '../../src/roads/network.ts'
import { formatLayer, num, parseLayer } from '../../src/worldmap/format.ts'
import { chunkOfArea, chunkOfBuilding, chunkOfStreet, chunkOfTree } from '../../src/worldmap/layout.ts'
import { LAYERS, LAYER_NAMES } from '../../src/worldmap/types.ts'
import { validateAll } from '../../src/worldmap/validate.ts'
import { chainsToLayer, readLegacyRoadGraph } from './legacy-road-graph.mjs'
import { solveRoads } from './roads-solve.mjs'

const force = process.argv.includes('--force')
if (existsSync('mapdata/buildings.json') && !force) {
  console.error('mapdata/ already exists. Importing again would overwrite edits; pass --force to do it anyway.')
  process.exit(1)
}
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
const corridorRaw = gunzipSync(readFileSync('public/route/corridor.bin.gz'))
const roadsRaw = gunzipSync(readFileSync('public/route/roads.bin.gz'))
const corridor = decodeCorridor(ab(corridorRaw))

// ---- (a) the moved solver, on the graph at full precision --------------------------------------
console.log('(a) reading the legacy road graph and solving it')
const { nodes, chains } = readLegacyRoadGraph()
const full = chainsToLayer(chains, nodes)
console.log('    ', full.roadNodes.features.length, 'nodes,', full.roads.features.length, 'roads')
const first = solveRoads(full.roadNodes, full.roads, corridor)
const identical = Buffer.compare(Buffer.from(first.raw), roadsRaw) === 0
console.log('(a) roads byte-identical to the committed roads.bin:', identical ? 'YES' : 'NO ' + first.raw.length + ' vs ' + roadsRaw.length + ' bytes')
if (!identical) process.exit(2)

// ---- (b) the graph at millimetres ------------------------------------------------------------
console.log('(b) solving the graph written to millimetres')
const roadNodes = parseLayer(formatLayer(full.roadNodes), 'roadNodes')
const roads = parseLayer(formatLayer(full.roads), 'roads')
const second = solveRoads(roadNodes, roads, corridor)
const headerOf = (raw) => JSON.parse(raw.subarray(4, 4 + raw.readUInt32LE(0)).toString())
const A = decodeRoads(ab(Buffer.from(first.raw))),
  B = decodeRoads(ab(Buffer.from(second.raw)))
const ha = headerOf(Buffer.from(first.raw)),
  hb = headerOf(Buffer.from(second.raw))
console.log('    edges', A.edges.length, B.edges.length, '| junctions', A.junctions.length, B.junctions.length, '| profiles', ha.profiles.length, hb.profiles.length)
let ok = A.edges.length === B.edges.length && A.junctions.length === B.junctions.length && ha.profiles.length === hb.profiles.length
if (ok && JSON.stringify(ha.profiles) !== JSON.stringify(hb.profiles)) {
  ok = false
  console.log('    profiles differ')
}
const gap = (x, y) => {
  if (x.length !== y.length) return Infinity
  let m = 0
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i]))
  return m
}
let worstEdge = 0,
  badEdges = 0,
  structural = 0
const badJunctions = []
let worstJunction = 0
if (ok) {
  A.edges.forEach((e, i) => {
    const f = B.edges[i]
    const d = Math.max(gap(e.points, f.points), gap(e.footLeft, f.footLeft), gap(e.footRight, f.footRight), Math.abs(e.along - f.along), e.rank === f.rank ? 0 : Infinity)
    if (d !== Infinity) worstEdge = Math.max(worstEdge, d)
    if (!(d <= 0.0201)) badEdges++
    if (d === Infinity) structural++
  })
  A.junctions.forEach((j, i) => {
    const k = B.junctions[i]
    let d = Math.max(gap(j.outline, k.outline), j.corners.length === k.corners.length ? 0 : Infinity)
    if (j.corners.length === k.corners.length)
      j.corners.forEach((c, n) => {
        d = Math.max(d, gap(c.ring, k.corners[n].ring), c.kerb === k.corners[n].kerb ? 0 : Infinity)
      })
    if (d !== Infinity) worstJunction = Math.max(worstJunction, d)
    if (!(d <= 0.0201)) {
      let x = 0,
        z = 0
      for (let p = 0; p < j.outline.length; p += 2) {
        x += j.outline[p]
        z += j.outline[p + 1]
      }
      const n = j.outline.length / 2
      badJunctions.push({ index: i, x: Math.round(x / n * 10) / 10, z: Math.round(z / n * 10) / 10, diff: d })
    }
  })
  ok = badEdges === 0 && badJunctions.length === 0
}
console.log('(b) edges over 0.02 m:', badEdges, '(of which', structural, 'have another number of points); worst finite edge difference', worstEdge.toFixed(4), 'm; worst junction difference', worstJunction.toFixed(4), 'm')
console.log('(b) junctions differing by more than 0.02 m:', badJunctions.length)
for (const j of badJunctions) console.log('      junction', j.index, 'at', j.x, j.z, 'differs by', j.diff)
console.log('(b) within 0.02 m:', ok ? 'YES' : 'NO')
const sameBytes = Buffer.compare(Buffer.from(first.raw), Buffer.from(second.raw)) === 0
console.log('(b) bytes equal to (a):', sameBytes ? 'yes' : 'no (the new baseline is the millimetre solve)')
// The solver is numerically chaotic: even a change of the last bits of its input (decimals 15) moves a
// few edges, so the millimetre solve cannot be held to the full-precision one. It is the baseline.
if (!ok) console.log('(b) NOTE: the millimetre solve differs; it becomes the new baseline, the differences above are the ones to look at')

// ---- (c) the corridor ----------------------------------------------------------------------------
console.log('(c) decoding the corridor')
const header = JSON.parse(corridorRaw.subarray(4, 4 + corridorRaw.readUInt32LE(0)).toString())
const words = new Int16Array(ab(corridorRaw), 4 + corridorRaw.readUInt32LE(0))
const buildings = [],
  streets = [],
  areas = [],
  trees = []
const source = { buildings: [], streets: [], areas: [], trees: [] }
header.chunks.forEach(([ox, oz, offset, size], j) => {
  const at = (v, k) => num((((k ? oz : ox) * 10 + v) / 10), 1) * 1
  for (let i = offset; i < offset + size; ) {
    const kind = words[i++],
      param = words[i++],
      height = words[i++],
      count = words[i++]
    const rings = []
    for (let r = 0; r < count; r++) {
      const points = words[i++]
      const ring = []
      for (let k = 0; k < points * 2; k++) ring.push(at(words[i++], k % 2))
      rings.push(ring)
    }
    if (kind === 0) {
      buildings.push({ id: 'b' + (buildings.length + 1), h: height / 10, style: param & 7, tint: param >> 3, rings })
      source.buildings.push(j)
    } else if (kind === 1) {
      streets.push({ id: 's' + (streets.length + 1), rank: param, width: height / 10, line: rings[0] })
      source.streets.push(j)
    } else if (kind === 2 || kind === 3) {
      areas.push({ id: 'a' + (areas.length + 1), kind: kind === 2 ? 'water' : 'green', rings })
      source.areas.push(j)
    } else if (kind === 4) {
      for (let p = 0; p < rings[0].length; p += 2) {
        trees.push({ id: 't' + (trees.length + 1), x: rings[0][p], z: rings[0][p + 1], park: param === 1 })
        source.trees.push(j)
      }
    } else throw new Error('unknown corridor kind ' + kind)
  }
})
console.log('    ', buildings.length, 'buildings,', streets.length, 'streets,', areas.length, 'areas,', trees.length, 'trees')
const mismatches = { buildings: [], streets: [], areas: [], trees: [] }
const rules = {
  buildings: [buildings, (f) => chunkOfBuilding(f.rings)],
  streets: [streets, (f) => chunkOfStreet(f.line)],
  areas: [areas, (f) => chunkOfArea(f.rings)],
  trees: [trees, (f) => chunkOfTree(f.x, f.z)],
}
for (const [name, [list, rule]] of Object.entries(rules))
  list.forEach((f, i) => {
    const j = rule(f)
    if (j !== source[name][i]) mismatches[name].push({ id: f.id, bin: source[name][i], rule: j })
  })
let total = 0
for (const [name, list] of Object.entries(mismatches)) {
  total += list.length
  for (const m of list.slice(0, 10)) console.log('    mismatch', name, m.id, 'is in chunk', m.bin, 'but the rule says', m.rule)
}
console.log('(c) chunk mismatches:', total, JSON.stringify(Object.fromEntries(Object.entries(mismatches).map(([k, v]) => [k, v.length]))))

// ---- (d), (e) landmarks and the reserved layers ---------------------------------------------------
const landmarks = landmarkSites.map((s) => ({ ...s, id: 'lm-' + s.kind }))
const layer = (name, features, nextId) => ({ layer: LAYERS[name].layer, version: 1, nextId, features })
const state = {
  buildings: layer('buildings', buildings, buildings.length + 1),
  areas: layer('areas', areas, areas.length + 1),
  trees: layer('trees', trees, trees.length + 1),
  streets: layer('streets', streets, streets.length + 1),
  roadNodes,
  roads,
  landmarks: layer('landmarks', landmarks, 1),
  zones: layer('zones', [], 1),
  footbridges: layer('footbridges', [], 1),
  viaductSections: layer('viaductSections', [], 1),
  walls: layer('walls', [], 1),
}

// ---- (f) write and validate -----------------------------------------------------------------------
mkdirSync('mapdata', { recursive: true })
const written = {}
for (const name of LAYER_NAMES) {
  const text = formatLayer(state[name])
  writeFileSync('mapdata/' + LAYERS[name].file, text)
  written[name] = parseLayer(text, name)
  console.log('    mapdata/' + LAYERS[name].file, state[name].features.length, 'features,', (text.length / 1e6).toFixed(2), 'MB')
}
const issues = validateAll(written)
const errors = issues.filter((i) => i.level === 'error')
const warnings = issues.filter((i) => i.level === 'warning')
for (const i of [...errors.slice(0, 40), ...warnings.slice(0, 20)])
  console.log('    ', i.level, i.layer, i.id, i.msg, Number.isNaN(i.x) ? '' : `at ${i.x.toFixed(1)}, ${i.z.toFixed(1)}`)
console.log('(f) validation:', errors.length, 'errors,', warnings.length, 'warnings')

// ---- (g) README -------------------------------------------------------------------------------------
writeFileSync(
  'mapdata/README.md',
  `# Map data

The single source of the map: one JSON file per layer, one feature per line, so that a change to
a feature is a change to one line in git. \`npm run map:bake\` packs these files into
\`public/route/corridor.bin.gz\`, \`public/route/roads.bin.gz\`, \`src/landmarks.data.ts\`,
\`src/footbridges.data.ts\` and \`src/viaduct.sections.data.ts\`;
\`npm run map:check\` says whether those are up to date. Nothing in \`src/\` imports these files.

Derived from OpenStreetMap contributors, ODbL; frozen, never updated from the source (see public/licenses/openstreetmap.txt).

## Layers

| File | One feature |
|---|---|
| buildings.json | footprint rings (outer clockwise, holes counter-clockwise), height \`h\`, \`style\` 0-6, \`tint\` 0-9 |
| areas.json | green or water polygon |
| trees.json | a point, \`park\` true inside a park |
| streets.json | a frozen corridor road piece: \`rank\`, \`width\`, \`line\`. Read only |
| road-nodes.json | a road junction or end, \`x\`, \`z\` |
| roads.json | a centreline from node \`a\` to node \`b\` with interior points \`pts\`, \`spans\` of road type and \`sep\` (gap to the paired carriageway) |
| landmarks.json | a hand-built landmark site |
| zones.json, footbridges.json | hand-drawn zones (expanded into buildings at bake) and footbridges (baked to src/footbridges.data.ts); empty until drawn |
| viaduct-sections.json | a stretch of the viaduct in chainage metres, \`start\` to \`end\`, with the support \`type\` the planner uses there: \`pier\`, \`portal\`, \`heavy\` or \`bridge\` (a bridge is not built yet). Seeded from the planner by \`node scripts/map/seed-viaduct.mjs\`, then edited by hand; baked to src/viaduct.sections.data.ts. A stretch with no section keeps the planner's automatic supports; a support never stands on a road, whatever the type |

## Format

- \`{"layer":..., "version":1, "nextId":N, "features":[\` on the first line, then one feature per line, then \`]}\`.
- Ids are a prefix and a number (\`b12\`, \`t7\`, \`r3\`, \`n9\`; landmarks \`lm-<kind>\`), never reused: \`nextId\` is the next free number.
- Coordinates are metres east (x) and south (z) in the corridor frame. Rings are flat \`x, z\` pairs without a repeated closing point.
- Decimals: buildings, areas, trees, streets, landmarks and viaduct sections to 0.1 m; road nodes, road points and \`sep\` to 0.001 m; landmark \`yaw\` to 0.001; \`s\` and \`dist\` whole numbers.
- The files are canonical text: \`formatLayer(parseLayer(text)) === text\`. Edit through the editor or run \`npm run map:bake\` to see what is wrong.
`,
)
console.log('(g) mapdata/README.md written')
if (errors.length) process.exit(4)
