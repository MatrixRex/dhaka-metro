// The baked road network (scripts/osm/roads-bake.mjs).
//
// Layout (little endian, gzipped): uint32 header length, JSON header padded to four bytes,
// then Int16 words; a "long" is two words, high first. A line is a point count, the first
// x, z as longs, then x, z deltas, all in centimetres. Each edge is profile index, rank,
// along (long, cm), its line, then per point a height, a left and a right footpath width (cm,
// one whole array after another). Each junction is rank, its outline, a corner count and per
// corner its kerb point count and its ring.
import { assetUrl } from '../assets.ts'
import type { Junction, Profile, RoadEdge, RoadNetwork } from './types.ts'

export function decodeRoads(bytes: ArrayBuffer): RoadNetwork {
  const length = new DataView(bytes).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length))) as {
    version: number
    edges: number
    junctions: number
    profiles: Profile[]
  }
  if (header.version !== 2) throw new Error('Unknown road data version ' + header.version)
  const words = new Int16Array(bytes, 4 + length)
  let at = 0
  const long = () => (words[at++] << 16) | (words[at++] & 0xffff)
  function line() {
    const count = words[at++]
    const out = new Float32Array(count * 2)
    let x = 0,
      z = 0
    for (let i = 0; i < count; i++) {
      x = i ? x + words[at++] : long()
      z = i ? z + words[at++] : long()
      out[i * 2] = x / 100
      out[i * 2 + 1] = z / 100
    }
    return out
  }
  const edges: RoadEdge[] = []
  for (let id = 0; id < header.edges; id++) {
    const profile = header.profiles[words[at++]],
      rank = words[at++],
      along = long() / 100,
      points = line()
    const perPoint = () => {
      const out = new Float32Array(points.length / 2)
      for (let i = 0; i < out.length; i++) out[i] = words[at++] / 100
      return out
    }
    const heights = perPoint(),
      footLeft = perPoint(),
      footRight = perPoint()
    edges.push({ id, points, heights, footLeft, footRight, along, rank, profile })
  }
  const junctions: Junction[] = []
  for (let id = 0; id < header.junctions; id++) {
    const rank = words[at++],
      outline = line(),
      corners = Array.from({ length: words[at++] }, () => {
        const kerb = words[at++]
        return { kerb, ring: line() }
      })
    junctions.push({ id, outline, corners, rank })
  }
  return { edges, junctions }
}

export async function loadRoads(url = './route/roads.bin.gz'): Promise<RoadNetwork> {
  const response = await fetch(assetUrl(url))
  if (!response.ok) throw new Error('The road data could not be loaded. Please retry.')
  let bytes = await response.arrayBuffer()
  // Some servers label .gz files so the browser has already unpacked them.
  const magic = new Uint8Array(bytes, 0, 2)
  if (magic[0] === 0x1f && magic[1] === 0x8b)
    bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  return decodeRoads(bytes)
}
