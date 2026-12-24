// The road solver of the bake, off the main thread: the map data as edited in, roads.bin bytes out.
// One cache serves every solve, so that only what an edit changed is worked out again.
// @ts-expect-error a plain module without types
import { createSolveCache, solveRoads } from '../../../scripts/map/roads-solve.mjs'
import { decodeCorridor, type Corridor } from '../../../src/corridor.ts'
import { packCorridor, type CorridorLayers } from '../../../src/worldmap/pack.ts'
import type { Corner, LayerFile, Road, RoadIsland, RoadNode } from '../../../src/worldmap/types.ts'

export type SolveRequest = {
  id: number
  roads: LayerFile<Road>
  roadNodes: LayerFile<RoadNode>
  corners: LayerFile<Corner>
  islands: LayerFile<RoadIsland>
  /** What the building walls come from; only sent when it changed. */
  ground?: CorridorLayers
}
export type SolveReply = { id: number; ms: number } & ({ raw: Uint8Array; ignored: string[] } | { error: string; where?: { x: number; z: number }[] })

const cache = createSolveCache()
let corridor: Corridor | undefined

onmessage = ({ data }: MessageEvent<SolveRequest>) => {
  const start = performance.now()
  try {
    if (data.ground) corridor = decodeCorridor(packCorridor(data.ground).raw.buffer as ArrayBuffer)
    const { raw, ignored = [] } = solveRoads(data.roadNodes, data.roads, corridor, cache, { corners: data.corners, islands: data.islands }) as { raw: Uint8Array; ignored?: string[] }
    postMessage({ id: data.id, ms: performance.now() - start, raw, ignored } satisfies SolveReply, { transfer: [raw.buffer] })
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    postMessage({ id: data.id, ms: performance.now() - start, error, where: (e as { where?: { x: number; z: number }[] }).where } satisfies SolveReply)
  }
}
