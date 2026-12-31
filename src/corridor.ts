// The baked OpenStreetMap corridor (scripts/osm/corridor.mjs describes the layout).
import { assetUrl } from './assets.ts'

export const BUILDING = 0,
  ROAD = 1,
  WATER = 2,
  GREEN = 3,
  TREE = 4

/** Set in the param of a building whose look was written down: its last ring is then no outline but one pair of words, the look. */
export const OWN_LOOK = 1024

/** Rings are flat x, z pairs in surveyed metres. */
export type Feature = {
  kind: number
  param: number
  height: number
  rings: Float32Array[]
  /** The look a building took with it when it was moved (src/buildingspec.ts). */
  look?: number
  /** What it is on the map; only in the Studio's live 3D view. */
  id?: string
}
export type Corridor = {
  count: number
  /** Chainage of the middle of a chunk. */
  middle(j: number): number
  origin(j: number): [number, number]
  features(j: number): Feature[]
}

export async function loadCorridor(url = './route/corridor.bin.gz'): Promise<Corridor> {
  const response = await fetch(assetUrl(url))
  if (!response.ok) throw new Error('The map data could not be loaded. Please retry.')
  let bytes = await response.arrayBuffer()
  // Some servers label .gz files so the browser has already unpacked them.
  const magic = new Uint8Array(bytes, 0, 2)
  if (magic[0] === 0x1f && magic[1] === 0x8b)
    bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  return decodeCorridor(bytes)
}

/** The Corridor of a gunzipped corridor.bin. */
export function decodeCorridor(bytes: ArrayBuffer): Corridor {
  const length = new DataView(bytes).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length))) as {
    chunk: number
    start: number
    chunks: [number, number, number, number][]
  }
  const words = new Int16Array(bytes, 4 + length)

  function features(j: number) {
    const [ox, oz, offset, size] = header.chunks[j]
    const out: Feature[] = []
    for (let i = offset; i < offset + size; ) {
      const kind = words[i++],
        param = words[i++],
        height = words[i++] / 10,
        count = words[i++]
      const rings: Float32Array[] = []
      for (let r = 0; r < count; r++) {
        const points = words[i++]
        const ring = new Float32Array(points * 2)
        for (let k = 0; k < points * 2; k++) ring[k] = (k % 2 ? oz : ox) + words[i++] / 10
        rings.push(ring)
      }
      if (kind === BUILDING && param & OWN_LOOK) {
        rings.pop()
        out.push({ kind, param: param - OWN_LOOK, height, rings, look: words[i - 2] * 65536 + words[i - 1] + 32768 })
      } else out.push({ kind, param, height, rings })
    }
    return out
  }
  return {
    count: header.chunks.length,
    middle: (j) => header.start + (j + 0.5) * header.chunk,
    origin: (j) => [header.chunks[j][0], header.chunks[j][1]],
    features,
  }
}
