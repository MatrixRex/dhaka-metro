// The baked road network (scripts/osm/roads-bake.mjs).
//
// Layout (little endian, gzipped): uint32 header length, JSON header padded to four bytes,
// then Int16 words; a "long" is two words, high first. A line is a point count, the first
// x, z as longs, then x, z deltas, all in centimetres. Each edge is profile index, rank,
// along (long, cm), its line, then per point a height, a left and a right footpath width (cm,
// one whole array after another). Each junction is rank, its outline, a corner count and per
// corner its kerb point count and its ring.
// After the junctions, header.islands (absent = 0) island rings, each a line. The first of them, one per
// entry of header.strips, are medians that run on through a junction: the ring is the left side from
// one end to the other, then the right side back, as many points each. Those after them, one per entry of
// header.circles, are the islands of roundabouts.
// The last header.caps junctions (absent = 0) close dead ends.
import { assetUrl } from '../assets.ts'
import type { Circle, Junction, MedianKind, Profile, RoadEdge, RoadIsland, RoadNetwork } from './types.ts'

export function decodeRoads(bytes: ArrayBuffer): RoadNetwork {
  const length = new DataView(bytes).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length))) as {
    version: number
    edges: number
    junctions: number
    caps?: number
    islands?: number
    strips?: { type: MedianKind; painted: boolean }[]
    circles?: Circle[]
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
    junctions.push({ id, outline, corners, rank, ...(id >= header.junctions - (header.caps ?? 0) && { cap: true }) })
  }
  const islands = Array.from({ length: header.islands ?? 0 }, (_, k): RoadIsland => {
    const ring = line(),
      kind = header.strips?.[k]
    const circle = header.circles?.[k - (header.strips?.length ?? 0)]
    if (!kind) return circle ? { ring, circle } : { ring }
    const n = ring.length / 4,
      points = new Float32Array(n * 2),
      half = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const o = 2 * (2 * n - 1 - i)
      points[2 * i] = (ring[2 * i] + ring[o]) / 2
      points[2 * i + 1] = (ring[2 * i + 1] + ring[o + 1]) / 2
      half[i] = Math.hypot(ring[2 * i] - ring[o], ring[2 * i + 1] - ring[o + 1]) / 2
    }
    return { ring, strip: { points, half, ...kind } }
  })
  return { edges, junctions, islands }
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
