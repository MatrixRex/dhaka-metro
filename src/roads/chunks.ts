// The road system cut into streamed chunks, as plain data without any three.js scene: what the pillars
// under the line take up, which chunk each piece of road belongs to, and the meshes of one chunk.
// src/roads/game.ts builds with it on the main thread; the Studio's live view does so in a worker.
import { GROUND } from '../placement.ts'
import { line6 } from '../route.ts'
import { stations } from '../sim.ts'
import { stationSpec } from '../stationgen/layout'
import { INNER_COLUMNS } from '../stationgen/types.ts'
import { frameLines, pierLines } from '../stationgen/structure'
import { centreS, dimsOf, siteOf, stationFootprints, stationSpan } from '../stationsite.ts'
import { placeDecals, type Decal } from './decals.ts'
import { alongLine, crossbeams, pillarIslands, roadIslands, type Island, type PillarFootprint } from './islands.ts'
import { buildRoadGeometry, splitRoads, type Lod, type RoadGeometry, type RoadPart } from './mesh.ts'
import { buildPropGeometry, medianBushes, type MedianSpot, type PropGeometry } from './props.ts'
import type { RoadSections } from './section.ts'
import type { RoadNetwork } from './types.ts'

/** Metres of chainage in one chunk. */
export const CHUNK = 250

/** Exact pier and station column footprints (viaduct kit footprints when provided, else legacy guideway piers). */
export function collectPillarFootprints(viaductFootprints?: PillarFootprint[]): PillarFootprint[] {
  const pillars: PillarFootprint[] = []

  if (viaductFootprints) {
    pillars.push(...viaductFootprints)
  } else {
    const spans = stations.map(stationSpan)
    const covered = (s: number) => spans.some(([a, b]) => s > a && s < b)
    // Legacy guideway hammerhead piers every 30 m (guideway.ts: 2.5 m wide across, 2.2 m long along).
    for (let s = Math.ceil(-300 / 30) * 30; s <= line6.length + 300; s += 30) {
      if (!covered(s)) pillars.push({ s, u: 0, width: 2.5, length: 2.2 })
    }
  }

  // Station outer piers and inner concourse columns (stationgen/structure.ts).
  const first = stations[0]
  const last = stations[stations.length - 1]
  stations.forEach((st) => {
    const own = stationFootprints(st)
    if (own) return void pillars.push(...own)
    const site = siteOf(st)
    const spec = stationSpec(
      site.kind,
      {
        en: st.en,
        bn: st.bn,
        north: { en: first.en, bn: first.bn },
        south: { en: last.en, bn: last.bn },
      },
      dimsOf(st),
      site.lifts,
    )
    const mid = centreS(st.at)
    const outerU = spec.dims.half - 0.2
    for (const p of pierLines(spec)) {
      for (const side of [-1, 1]) {
        pillars.push({ s: mid - p.z, u: side * outerU, width: 1.2, length: p.half * 2 })
      }
    }
    const cols = spec.columns ?? INNER_COLUMNS
    for (const z of frameLines(spec)) {
      for (const x of cols) {
        pillars.push({ s: mid - z, u: x, width: 1.25, length: 1.25 })
      }
    }
  })

  return pillars
}

/** Fast O(1) lookup from surveyed (x, z) to approximate route chainage. */
export function makeChainageLookup() {
  const CELL = 64
  const samples = new Map<number, [number, number, number][]>()
  const key = (i: number, j: number) => i * 100003 + j
  const from = Math.floor(line6.start) - 400
  const to = Math.ceil(line6.length) + 400
  for (let s = from; s <= to; s += 10) {
    const f = line6.frame(s)
    const x = f.x - f.dirZ * 2.15
    const z = f.z + f.dirX * 2.15
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL))
    const list = samples.get(k)
    if (list) list.push([x, z, s])
    else samples.set(k, [[x, z, s]])
  }
  return (x: number, z: number): number => {
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    let best = Infinity
    let bestS = 0
    for (let r = 1; r <= 6; r++) {
      for (let a = -r; a <= r; a++) {
        for (let b = -r; b <= r; b++) {
          if (r > 1 && Math.abs(a) < r && Math.abs(b) < r) continue
          const list = samples.get(key(cx + a, cz + b))
          if (!list) continue
          for (const [px, pz, s] of list) {
            const d = (x - px) ** 2 + (z - pz) ** 2
            if (d < best) {
              best = d
              bestS = s
            }
          }
        }
      }
      if (best < Infinity && r >= 2) return bestS
    }
    // Fallback for points far from the line.
    for (let s = from; s <= to; s += 40) {
      const f = line6.frame(s)
      const d = (x - f.x) ** 2 + (z - f.z) ** 2
      if (d < best) {
        best = d
        bestS = s
      }
    }
    return bestS
  }
}

/** Where a chunk's meshes have their zero, so that vertices stay small. */
export function originOf(network: RoadNetwork, part: RoadPart, islands: Island[]): [number, number] {
  const first = part.spans[0]
  if (!first && !part.junctions.length && part.islands?.length) {
    const isl = islands[part.islands[0]]
    return [Math.round(isl.x), Math.round(isl.z)]
  }
  const points = first
    ? network.edges[first.edge].points
    : network.junctions[part.junctions[0]].outline
  const at = first ? first.from : 0
  return [Math.round(points[at * 2]), Math.round(points[at * 2 + 1])]
}

/** What the whole network needs worked out before any chunk of it can be built. */
export type RoadLayout = { islands: Island[]; parts: Map<number, RoadPart> }

export type LayoutOptions = { chunkSize?: number; keep?: (pillar: PillarFootprint) => boolean; from?: number; to?: number }

/** Lays a network out and builds the chunks of it. One per network. */
export function createRoadBuilder(
  network: RoadNetwork,
  sections: RoadSections,
  footprints: PillarFootprint[] | undefined,
  chainageAt: (x: number, z: number) => number,
  { chunkSize = CHUNK, keep, from = line6.start, to = line6.length }: LayoutOptions = {},
) {
  const all = collectPillarFootprints(footprints)
  const pillars = keep ? all.filter(keep) : all
  const islands = pillarIslands(network, sections, pillars).concat(roadIslands(network))
  const parts = splitRoads(network, (x, z) => Math.floor(chainageAt(x, z) / chunkSize), islands)
  const shared = {
    islands,
    beams: crossbeams(pillars),
    underLine: alongLine(from, to),
    // The game has its own street lamps (src/streetlights.ts), and its own bushes in the medians.
    lamps: false,
  }
  const layout: RoadLayout = { islands, parts }
  return {
    layout,
    road(part: RoadPart, origin: [number, number], lod: Lod): RoadGeometry {
      return buildRoadGeometry(network, lod, { origin, y: GROUND, part, islands })
    },
    /** Far has none. */
    props(part: RoadPart, origin: [number, number], lod: Lod): PropGeometry | undefined {
      return lod === 'far' ? undefined : buildPropGeometry(network, lod, { ...shared, origin, y: GROUND, part, bushes: true })
    },
    decals(part: RoadPart): Decal[] {
      return placeDecals(network, { part, islands })
    },
    medianBushes(): MedianSpot[] {
      return medianBushes(network, shared)
    },
  }
}
export type RoadBuilder = ReturnType<typeof createRoadBuilder>
