// Pack the corridor layers into public/route/corridor.bin (gunzipped form), and the landmarks into
// src/landmarks.data.ts. Layout (little endian): uint32 header length, JSON header padded to an
// even number of bytes, then Int16 words. Each chunk is 200 m of chainage and holds features
// [kind, param, height, rings, (points, x, z ...)...] in decimetres from the chunk origin. A building with a
// look of its own has it as one more ring of one point, and says so in its param (OWN_LOOK).
import { CHUNK, chunkLayout, chunkOfStreet, chunkOfTree, nearTrack } from './layout.ts'
import { OWN_LOOK, buildingFeature, lookWords } from './houses.ts'
import { areaFeature, scatterParam, treeParam } from './land.ts'
import { scatterTrees } from './scatter.ts'
import { makeSite } from './site.ts'
import { WALL_TYPES } from './types.ts'
import type { MetroPlanInput } from '../metro/plan-input.ts'
import type { Area, Building, Footbridge, Landmark, LayerFile, Layers, MetroLink, MetroTrack, Ring, Road, RoadNode, Street, Tree, Wall, Zone, MetroPoint, MetroSpan, MetroStation } from './types.ts'
import { planJoints, type WallEnd } from './walls.ts'
import { zoneLots } from './zones.ts'

/** The kinds of src/corridor.ts. */
const ROAD = 1,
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
type Packed = { kind: number; param: number; height: number; rings: Ring[]; look?: number }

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
    const { chunk, feature } = buildingFeature(b)
    chunks[chunk].buildings.push(feature)
    stats.buildings++
  }
  for (const s of layers.streets.features) {
    chunks[chunkOfStreet(s.line)].streets.push({ kind: ROAD, param: s.rank, height: s.width, rings: [s.line] })
    stats.streets++
  }
  for (const a of layers.areas.features) {
    const made = areaFeature(a)
    if (!made) continue
    chunks[made.chunk].areas.push(made.feature)
    stats[a.kind === 'water' ? 'water' : 'green']++
  }
  for (const t of layers.trees.features) {
    plant(chunks[chunkOfTree(t.x, t.z)], treeParam(t), t.x, t.z)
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
        const { chunk, feature } = buildingFeature(lot)
        chunks[chunk].buildings.push(feature)
        stats.zoneBuildings++
      }
    for (const a of planted) {
      const points = scatterTrees(a, site)
      for (let i = 0; i < points.length; i += 2) plant(chunks[chunkOfTree(points[i], points[i + 1])], scatterParam(a), points[i], points[i + 1])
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
    for (const { kind, param, height, rings, look } of features) {
      word(kind)
      word(look === undefined ? param : param + OWN_LOOK)
      word(Math.round(height * 10))
      word(rings.length + +(look !== undefined))
      for (const ring of rings) {
        word(ring.length / 2)
        for (let i = 0; i < ring.length; i += 2) {
          word(Math.round((ring[i] - ox) * 10))
          word(Math.round((ring[i + 1] - oz) * 10))
        }
      }
      if (look !== undefined) for (const v of [1, ...lookWords(look)]) word(v)
    }
    index.push([ox, oz, from, words.length - from])
  })
  let header = JSON.stringify({ chunk: CHUNK, start: chunkLayout().start, chunks: index })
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

/** A landmark as the game has it (src/landmarks.data.ts). */
export function landmarkSite(f: Landmark) {
  // Where it is by the track, which the game and the camera jumps use.
  const near = nearTrack(f.x, f.z, 2000)
  return { id: f.id, kind: f.kind, x: f.x, z: f.z, yaw: f.yaw, w: f.w, d: f.d, h: f.h, s: Math.round(near.s), dist: Math.round(near.d) }
}

/** A footbridge as the game has it (src/footbridges.data.ts). */
export function footbridgeSite(f: Footbridge) {
  const s = Math.round(nearTrack(f.x, f.z).s)
  if (f.kind === 'junction')
    return {
      id: f.id,
      kind: 'junction' as const,
      x: f.x,
      z: f.z,
      dir: f.dir,
      width: f.width,
      roof: f.roof,
      footpath: f.footpath,
      island: f.island,
      arms: f.arms.map((a) => ({ angle: a.angle, length: a.length, stairs: a.stairs })),
      s,
      seed: f.seed,
    }
  return {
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
    s,
    seed: Number(/(\d+)$/.exec(f.id)?.[1]) || 0,
  }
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
    ...list.map((f) => '  ' + JSON.stringify(landmarkSite(f)) + ','),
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
    ...list.map((f) => '  ' + JSON.stringify(footbridgeSite(f)) + ','),
    ']',
    '',
  ].join('\n')
}

/** The text of src/metro/pillars.data.ts: what the viaduct planner builds from. */
export function metroPlanModule({ pillars, spans, tracks, links }: MetroPlanInput): string {
  const list = (name: string, all: object[]) => ['  ' + name + ': [', ...all.map((f) => '    ' + JSON.stringify(f) + ','), '  ],']
  return [
    '// Generated by scripts/map/bake.mjs from mapdata/metro-*.json. Do not edit.',
    "import type { MetroPlanInput } from './plan-input'",
    'export const metroPlanData: MetroPlanInput = {',
    ...list('pillars', pillars),
    ...list('spans', spans),
    ...(tracks?.length ? list('tracks', tracks) : []),
    ...(links?.length ? list('links', links) : []),
    '}',
    '',
  ].join('\n')
}

/** The text of src/metro/yard.data.ts: the drawn tracks, as the game lays them, with the line's
 *  control points when one of them joins it. */
export function yardModule(tracks: readonly MetroTrack[], points: readonly MetroPoint[] = [], spans: readonly MetroSpan[] = [], links: readonly MetroLink[] = [], stations: readonly MetroStation[] = []): string {
  // Only the stations whose port a track starts from.
  const used = new Set(tracks.flatMap((t) => [t.start, t.end].flatMap((j) => (j?.side ? [j.to] : []))))
  const running = tracks.some((t) => typeof t.start?.to === 'number' || typeof t.end?.to === 'number')
  // Where islands hold the running tracks apart, a track joined to one is laid on it: that takes
  // every station, which also place the chainage.
  const apart = running && stations.some((s) => s.kind === 'island' && !s.model)
  const ports = stations.filter((s) => apart || used.has(s.id)).map(({ id, x, z, length, model, kind, split }) => ({ id, x, z, length, model, ...(apart && { kind, split }) }))
  const joined = !!used.size || running
  // Links with an end on the line are the planner's.
  const drawn = links.filter((l) => typeof l.from === 'string' && typeof l.to === 'string')
  const list = (name: string, all: readonly object[]) => ['  ' + name + ': [', ...all.map((f) => '    ' + JSON.stringify(f) + ','), '  ],']
  return [
    '// Generated by scripts/map/bake.mjs from mapdata/metro-tracks.json. Do not edit.',
    `import type { ${drawn.length ? 'MetroLink, ' : ''}MetroPoint, MetroSpan, MetroTrack } from '../worldmap/types'`,
    'export const yardData: MetroTrack[] = [',
    ...tracks.map((t) => '  ' + JSON.stringify(t) + ','),
    ']',
    `export const yardLine: { points: MetroPoint[]; spans: MetroSpan[]${drawn.length ? '; links?: MetroLink[]' : '; links?: never'}${ports.length ? "; stations?: import('../metro/ports').PortStation[]" : ''} } = {`,
    ...list('points', joined ? points : []),
    ...list('spans', joined ? spans : []),
    ...(drawn.length ? list('links', drawn) : []),
    ...(ports.length ? list('stations', ports) : []),
    '}',
    '',
  ].join('\n')
}

/** The chainage range of a wall along the track, metres; null when a point of it is beyond the corridor's reach. */
export function wallRange(line: Ring): [number, number] | null {
  let s0 = Infinity,
    s1 = -Infinity
  for (let i = 0; i < line.length; i += 2) {
    const q = nearTrack(line[i], line[i + 1])
    if (q.d === Infinity) return null
    s0 = Math.min(s0, q.s)
    s1 = Math.max(s1, q.s)
  }
  return [Math.floor(s0), Math.ceil(s1)]
}

/** A wall as the game has it (src/walls.data.ts), with how its ends join (planJoints); null when a point of it is beyond the corridor's reach. */
export function wallSite(wall: Wall, ends: readonly [WallEnd, WallEnd], range = wallRange(wall.line)) {
  if (!range) return null
  const end = (e: WallEnd): WallEnd => ({ post: e.post, ext: Math.round(e.ext * 1000) / 1000, t: e.t, h: e.h })
  return {
    id: wall.id,
    type: wall.type,
    h: wall.h,
    t: wall.t,
    seed: wall.seed,
    overlays: wall.overlays,
    line: wall.line,
    gates: (wall.gates ?? []).map((g) => ({ at: g.at, width: g.width, kind: g.kind })),
    ends: [end(ends[0]), end(ends[1])] as [WallEnd, WallEnd],
    s0: range[0],
    s1: range[1],
  }
}

/**
 * The text of src/walls.data.ts: each wall with how its ends join (planJoints) and the chainage
 * range it spans (s0, s1), by s0. Walls with a point beyond the corridor's reach are left out.
 */
export function wallsModule(list: Wall[]): string {
  const kept = list.flatMap((wall) => {
    const range = wallRange(wall.line)
    return range ? [{ wall, range }] : []
  })
  kept.sort((a, b) => a.range[0] - b.range[0] || a.range[1] - b.range[1])
  const joints = planJoints(kept.map((k) => k.wall))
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
    ...kept.map(({ wall, range }) => '  ' + JSON.stringify(wallSite(wall, joints.get(wall.id)!, range)) + ','),
    ']',
    '',
  ].join('\n')
}
