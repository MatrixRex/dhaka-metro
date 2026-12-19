// Decode the baked roads, buildings and track to JSON for render.py.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { BUILDING, loadCorridor } from '../../src/corridor.ts'
import { line6 } from '../../src/route.ts'
import { decodeRoads } from '../../src/roads/network.ts'

const packed = gunzipSync(readFileSync('public/route/roads.bin.gz'))
const net = decodeRoads(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength))
globalThis.metroFiles = {
  './route/corridor.bin.gz':
    'data:application/octet-stream;base64,' + readFileSync('public/route/corridor.bin.gz').toString('base64'),
}
const corridor = await loadCorridor()
const round = (a) => Array.from(a, (v) => Math.round(v * 100) / 100)
const buildings = []
for (let j = 0; j < corridor.count; j++)
  for (const f of corridor.features(j)) if (f.kind === BUILDING) buildings.push(round(f.rings[0]))
const track = []
for (let s = line6.start; s <= line6.length; s += 5) {
  const f = line6.frame(s)
  track.push([s, f.x - f.dirZ * 2.15, f.z + f.dirX * 2.15].map((v) => Math.round(v * 100) / 100))
}
mkdirSync('.cache/road-preview', { recursive: true })
writeFileSync(
  '.cache/road-preview/scene.json',
  JSON.stringify({
    edges: net.edges.map((e) => ({ ...e, points: round(e.points), heights: undefined, footLeft: round(e.footLeft), footRight: round(e.footRight) })),
    junctions: net.junctions.map((j) => ({ rank: j.rank, outline: round(j.outline), corners: j.corners.map((c) => round(c.ring)) })),
    buildings,
    track,
    stations: line6.stations.map((s) => ({ name: s.en, at: s.at })),
  }),
)
