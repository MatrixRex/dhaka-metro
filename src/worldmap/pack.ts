// Pack the corridor layers into public/route/corridor.bin (gunzipped form), and the landmarks into
// src/landmarks.data.ts. Layout (little endian): uint32 header length, JSON header padded to an
// even number of bytes, then Int16 words. Each chunk is 200 m of chainage and holds features
// [kind, param, height, rings, (points, x, z ...)...] in decimetres from the chunk origin.
import { CLIP, CHUNK, START, chunkLayout, chunkOfArea, chunkOfBuilding, chunkOfStreet, chunkOfTree, nearTrack } from './layout.ts'
import { scatterTrees } from './scatter.ts'
import { makeSite } from './site.ts'
import { COVER, BUILDING_FAMILIES, TREE_SPECIES, WALL_TYPES } from './types.ts'
import type { Area, Building, Footbridge, Landmark, LayerFile, Layers, Ring, Road, RoadNode, Street, Tree, ViaductSection, Wall, Zone } from './types.ts'
import { planJoints } from './walls.ts'
import { zoneLots } from './zones.ts'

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
  /** Zones are filled with lots and areas with trees only when these are given too (roads and nodes keep the lots off the roads). */
  zones?: LayerFile<Zone>
  roads?: LayerFile<Road>
  roadNodes?: LayerFile<RoadNode>
}
export type PackStats = {
  chunks: number
  buildings: number
  streets: number
  water: number
  green: number
  trees: number
  parkTrees: number
  zoneBuildings: number
  scatterTrees: number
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
  const chunks: { buildings: Packed[]; streets: Packed[]; areas: Packed[]; trees: Map<number, Ring> }[] = Array.from(
    { length: count },
    () => ({ buildings: [], streets: [], areas: [], trees: new Map() }),
  )
  const stats: PackStats = {
    chunks: count,
    buildings: 0,
    streets: 0,
    water: 0,
    green: 0,
    trees: 0,
    parkTrees: 0,
    zoneBuildings: 0,
    scatterTrees: 0,
    bytes: 0,
  }
  const plant = (chunk: (typeof chunks)[number], param: number, x: number, z: number) => {
    let list = chunk.trees.get(param)
    if (!list) chunk.trees.set(param, (list = []))
    list.push(x, z)
  }
  for (const b of layers.buildings.features) {
    const family = b.family === undefined ? 0 : BUILDING_FAMILIES.indexOf(b.family) + 1
    chunks[chunkOfBuilding(b.rings)].buildings.push({ kind: BUILDING, param: b.style + 8 * b.tint + 128 * family, height: b.h, rings: b.rings })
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
    chunk.areas.push({ kind: a.kind === 'water' ? WATER : GREEN, param: a.kind === 'water' ? 0 : COVER[a.kind], height: 0, rings })
    stats[a.kind === 'water' ? 'water' : 'green']++
  }
  for (const t of layers.trees.features) {
    const species = t.species === undefined ? 0 : TREE_SPECIES.indexOf(t.species) + 1
    plant(chunks[chunkOfTree(t.x, t.z)], (t.park ? 1 : 0) | (2 * species), t.x, t.z)
    stats[t.park ? 'parkTrees' : 'trees']++
  }
  // Generated features go after the mapped ones, and see them as obstacles.
  const zones = layers.zones?.features ?? []
  const planted = layers.areas.features.filter((a) => (a.trees ?? 0) > 0)
  if (zones.length || planted.length) {
    const empty = <T>(layer: string): LayerFile<T> => ({ layer, version: 1, nextId: 1, features: [] })
    const site = makeSite({
      buildings: layers.buildings,
      streets: layers.streets,
      roads: layers.roads ?? empty('roads'),
      roadNodes: layers.roadNodes ?? empty('road-nodes'),
    } as unknown as Layers)
    for (const zone of zones)
      for (const lot of zoneLots(zone, site)) {
        chunks[chunkOfBuilding(lot.rings)].buildings.push({ kind: BUILDING, param: lot.style + 8 * lot.tint, height: lot.h, rings: lot.rings })
        stats.zoneBuildings++
      }
    for (const a of planted) {
      const species = a.species === undefined ? 0 : TREE_SPECIES.indexOf(a.species) + 1
      const points = scatterTrees(a, site)
      for (let i = 0; i < points.length; i += 2) plant(chunks[chunkOfTree(points[i], points[i + 1])], 1 | (2 * species), points[i], points[i + 1])
      stats.scatterTrees += points.length / 2
    }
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
      ...[...chunk.trees.keys()].sort((a, b) => a - b).map((param) => ({ kind: TREE, param, height: 0, rings: [chunk.trees.get(param)!] })),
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

/** The text of src/footbridges.data.ts. */
export function footbridgesModule(list: Footbridge[]): string {
  return [
    '// Generated by scripts/map/bake.mjs from mapdata/footbridges.json. Do not edit.',
    'export type StraightSite = {',
    "  kind?: 'straight'",
    '  id: string',
    '  x: number',
    '  z: number',
    '  dir: number',
    '  left: number',
    '  right: number',
    '  median: number',
    '  footLeft: number',
    '  footRight: number',
    '  width: number',
    "  stairsLeft: 'back' | 'forward' | 'both' | 'ahead' | 'none'",
    "  stairsRight: 'back' | 'forward' | 'both' | 'ahead' | 'none'",
    '  roof: boolean',
    '  road?: string',
    '  /** Chainage along the track, metres. */',
    '  s: number',
    '  seed: number',
    '}',
    '/** Over a roundabout or junction: x, z is its centre, the arm angles turn by dir (see src/fobgen/types.ts, JunctionSpec). */',
    'export type JunctionSite = {',
    "  kind: 'junction'",
    '  id: string',
    '  x: number',
    '  z: number',
    '  dir: number',
    '  width: number',
    '  roof: boolean',
    '  footpath: number',
    '  island: number',
    '  arms: { angle: number; length: number; stairs: number[] }[]',
    '  /** Chainage along the track, metres. */',
    '  s: number',
    '  seed: number',
    '}',
    'export type FootbridgeSite = StraightSite | JunctionSite',
    'export const footbridgeSites: FootbridgeSite[] = [',
    ...list.map((f) =>
      f.kind === 'junction'
        ? '  ' +
          JSON.stringify({
            id: f.id,
            kind: 'junction',
            x: f.x,
            z: f.z,
            dir: f.dir,
            width: f.width,
            roof: f.roof,
            footpath: f.footpath,
            island: f.island,
            arms: f.arms.map((a) => ({ angle: a.angle, length: a.length, stairs: a.stairs })),
            s: Math.round(nearTrack(f.x, f.z).s),
            seed: f.seed,
          }) +
          ','
        : '  ' +
        JSON.stringify({
          id: f.id,
          x: f.x,
          z: f.z,
          dir: f.dir,
          left: f.left,
          right: f.right,
          median: f.median,
          footLeft: f.footLeft,
          footRight: f.footRight,
          width: f.width,
          stairsLeft: f.stairsLeft,
          stairsRight: f.stairsRight,
          roof: f.roof,
          road: f.road,
          s: Math.round(nearTrack(f.x, f.z).s),
          seed: Number(/(\d+)$/.exec(f.id)?.[1]) || 0,
        }) +
        ',',
    ),
    ']',
    '',
  ].join('\n')
}

/** The text of src/viaduct.sections.data.ts: the sections by start chainage. */
export function viaductSectionsModule(list: ViaductSection[]): string {
  const sorted = [...list].sort((a, b) => a.start - b.start || a.end - b.end)
  return [
    '// Generated by scripts/map/bake.mjs from mapdata/viaduct-sections.json. Do not edit.',
    'export type ViaductSectionSite = {',
    '  id: string',
    "  type: 'pier' | 'portal' | 'heavy' | 'bridge'",
    '  /** Chainage along the track, metres. */',
    '  start: number',
    '  end: number',
    '}',
    'export const viaductSections: ViaductSectionSite[] = [',
    ...sorted.map((f) => '  ' + JSON.stringify({ id: f.id, type: f.type, start: f.start, end: f.end }) + ','),
    ']',
    '',
  ].join('\n')
}

/**
 * The text of src/walls.data.ts: each wall with how its ends join (planJoints) and the chainage
 * range it spans (s0, s1), by s0. Walls with a point beyond the corridor's reach are left out.
 */
export function wallsModule(list: Wall[]): string {
  const kept: { wall: Wall; s0: number; s1: number }[] = []
  for (const wall of list) {
    let s0 = Infinity,
      s1 = -Infinity,
      lost = false
    for (let i = 0; i < wall.line.length; i += 2) {
      const q = nearTrack(wall.line[i], wall.line[i + 1])
      if (q.d === Infinity) lost = true
      s0 = Math.min(s0, q.s)
      s1 = Math.max(s1, q.s)
    }
    if (!lost) kept.push({ wall, s0: Math.floor(s0), s1: Math.ceil(s1) })
  }
  kept.sort((a, b) => a.s0 - b.s0 || a.s1 - b.s1)
  const joints = planJoints(kept.map((k) => k.wall))
  const r3 = (v: number) => Math.round(v * 1000) / 1000
  return [
    '// Generated by scripts/map/bake.mjs from mapdata/walls.json. Do not edit.',
    "export type WallGateSite = { at: number; width: number; kind: 'opening' }",
    '/** How one end finishes: its own post, how far the sweep runs on past the end, and the size of the post. */',
    'export type WallEndSite = { post: boolean; ext: number; t: number; h: number }',
    'export type WallSite = {',
    '  id: string',
    '  type: ' + WALL_TYPES.map((t) => `'${t}'`).join(' | '),
    '  h: number',
    '  t: number',
    '  seed: number',
    '  overlays: number',
    '  /** Flat x, z pairs, metres. */',
    '  line: number[]',
    '  gates: WallGateSite[]',
    '  ends: [WallEndSite, WallEndSite]',
    '  /** Chainage range along the track, metres. */',
    '  s0: number',
    '  s1: number',
    '}',
    'export const wallSites: WallSite[] = [',
    ...kept.map(({ wall, s0, s1 }) => {
      const ends = joints.get(wall.id)!.map((e) => ({ post: e.post, ext: r3(e.ext), t: e.t, h: e.h }))
      return (
        '  ' +
        JSON.stringify({
          id: wall.id,
          type: wall.type,
          h: wall.h,
          t: wall.t,
          seed: wall.seed,
          overlays: wall.overlays,
          line: wall.line,
          gates: (wall.gates ?? []).map((g) => ({ at: g.at, width: g.width, kind: g.kind })),
          ends,
          s0,
          s1,
        }) +
        ','
      )
    }),
    ']',
    '',
  ].join('\n')
}
