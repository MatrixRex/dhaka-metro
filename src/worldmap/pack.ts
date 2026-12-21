// Pack the corridor layers into public/route/corridor.bin (gunzipped form), and the landmarks into
// src/landmarks.data.ts. Layout (little endian): uint32 header length, JSON header padded to an
// even number of bytes, then Int16 words. Each chunk is 200 m of chainage and holds features
// [kind, param, height, rings, (points, x, z ...)...] in decimetres from the chunk origin.
import { CLIP, CHUNK, START, chunkLayout, chunkOfArea, chunkOfBuilding, chunkOfStreet, chunkOfTree } from './layout.ts'
import type { Area, Building, Landmark, LayerFile, Ring, Street, Tree } from './types.ts'

/** The kinds of src/corridor.ts. */
const BUILDING = 0,
  ROAD = 1,
  WATER = 2,
  GREEN = 3,
  TREE = 4

export type CorridorLayers = {
  buildings: LayerFile<Building>
  areas: LayerFile<Area>
  trees: LayerFile<Tree>
  streets: LayerFile<Street>
}
export type PackStats = {
  chunks: number
  buildings: number
  streets: number
  water: number
  green: number
  trees: number
  parkTrees: number
  bytes: number
}
type Packed = { kind: number; param: number; height: number; rings: Ring[] }

/** Sutherland-Hodgman against a square, so that coordinates stay within Int16 decimetres. */
export function clipBox(ring: Ring, cx: number, cz: number, half: number): Ring {
  let out = ring
  for (const [k, sign] of [
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
  ]) {
    const limit = (k ? cz : cx) * sign + half,
      next: number[] = []
    const n = out.length / 2
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const ax = out[2 * i],
        az = out[2 * i + 1],
        bx = out[2 * j],
        bz = out[2 * j + 1]
      const va = (k ? az : ax) * sign,
        vb = (k ? bz : bx) * sign
      if (va <= limit) next.push(ax, az)
      if (va <= limit !== vb <= limit) {
        const f = (limit - va) / (vb - va)
        next.push(ax + (bx - ax) * f, az + (bz - az) * f)
      }
    }
    out = next
  }
  return out
}

/** Pack the corridor layers: each feature goes to its chunk by the rules of layout.ts. */
export function packCorridor(layers: CorridorLayers): { raw: Uint8Array; stats: PackStats } {
  const { count, origins } = chunkLayout()
  const chunks: { buildings: Packed[]; streets: Packed[]; areas: Packed[]; trees: Ring; park: Ring }[] = Array.from(
    { length: count },
    () => ({ buildings: [], streets: [], areas: [], trees: [], park: [] }),
  )
  const stats: PackStats = { chunks: count, buildings: 0, streets: 0, water: 0, green: 0, trees: 0, parkTrees: 0, bytes: 0 }
  for (const b of layers.buildings.features) {
    chunks[chunkOfBuilding(b.rings)].buildings.push({ kind: BUILDING, param: b.style + 8 * b.tint, height: b.h, rings: b.rings })
    stats.buildings++
  }
  for (const s of layers.streets.features) {
    chunks[chunkOfStreet(s.line)].streets.push({ kind: ROAD, param: s.rank, height: s.width, rings: [s.line] })
    stats.streets++
  }
  for (const a of layers.areas.features) {
    const j = chunkOfArea(a.rings)
    const chunk = chunks[j]
    const [ox, oz] = origins[j]
    const rings = a.rings.map((r) => clipBox(r, ox, oz, CLIP)).filter((r) => r.length >= 6)
    if (!rings.length) continue
    chunk.areas.push({ kind: a.kind === 'water' ? WATER : GREEN, param: 0, height: 0, rings })
    stats[a.kind === 'water' ? 'water' : 'green']++
  }
  for (const t of layers.trees.features) {
    const chunk = chunks[chunkOfTree(t.x, t.z)]
    ;(t.park ? chunk.park : chunk.trees).push(t.x, t.z)
    stats[t.park ? 'parkTrees' : 'trees']++
  }

  const words: number[] = []
  const word = (v: number) => {
    if (!Number.isInteger(v) || v < -32768 || v > 32767) throw new Error('Value out of Int16 range: ' + v)
    words.push(v)
  }
  const index: number[][] = []
  chunks.forEach((chunk, j) => {
    const [ox, oz] = origins[j]
    const from = words.length
    const features: Packed[] = [
      ...chunk.buildings,
      ...chunk.streets,
      ...chunk.areas,
      ...(chunk.trees.length ? [{ kind: TREE, param: 0, height: 0, rings: [chunk.trees] }] : []),
      ...(chunk.park.length ? [{ kind: TREE, param: 1, height: 0, rings: [chunk.park] }] : []),
    ]
    for (const { kind, param, height, rings } of features) {
      word(kind)
      word(param)
      word(Math.round(height * 10))
      word(rings.length)
      for (const ring of rings) {
        word(ring.length / 2)
        for (let i = 0; i < ring.length; i += 2) {
          word(Math.round((ring[i] - ox) * 10))
          word(Math.round((ring[i + 1] - oz) * 10))
        }
      }
    }
    index.push([ox, oz, from, words.length - from])
  })
  let header = JSON.stringify({ chunk: CHUNK, start: START, chunks: index })
  if (header.length % 2) header += ' '
  const head = new TextEncoder().encode(header)
  const raw = new Uint8Array(4 + head.length + words.length * 2)
  const view = new DataView(raw.buffer)
  view.setUint32(0, head.length, true)
  raw.set(head, 4)
  words.forEach((w, i) => view.setInt16(4 + head.length + i * 2, w, true))
  stats.bytes = raw.length
  return { raw, stats }
}

/** The text of src/landmarks.data.ts. */
export function landmarksModule(list: Landmark[]): string {
  return [
    '// Generated by scripts/map/bake.mjs from mapdata/landmarks.json. Do not edit.',
    'export type LandmarkSite = {',
    '  id: string',
    '  kind: string',
    '  x: number',
    '  z: number',
    '  yaw: number',
    '  w: number',
    '  d: number',
    '  h: number',
    '  s: number',
    '  dist: number',
    '}',
    'export const landmarkSites: LandmarkSite[] = [',
    ...list.map(
      (f) =>
        '  ' +
        JSON.stringify({ id: f.id, kind: f.kind, x: f.x, z: f.z, yaw: f.yaw, w: f.w, d: f.d, h: f.h, s: f.s, dist: f.dist }) +
        ',',
    ),
    ']',
    '',
  ].join('\n')
}
