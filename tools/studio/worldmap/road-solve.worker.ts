// The road solver of the bake, off the main thread: the map data as edited in, roads.bin bytes out.
// One cache serves every solve, so that only what an edit changed is worked out again. The last result and the
// cache are kept between page loads (keep-db.ts): the same map data is not solved twice, and after a reload an
// edit costs no more than before it.
// @ts-expect-error a plain module without types
import { createSolveCache, solveRoads } from '../../../scripts/map/roads-solve.mjs'
import { decodeCorridor, type Corridor } from '../../../src/corridor.ts'
import { packCorridor, type CorridorLayers } from '../../../src/worldmap/pack.ts'
import { signOf } from '../../../src/keep.ts'
import { line6, type RouteData } from '../../../src/route.ts'
import { openKeeper } from '../keep-db'
import type { Corner, LayerFile, Road, RoadIsland, RoadNode } from '../../../src/worldmap/types.ts'

export type SolveRequest = {
  id: number
  roads: LayerFile<Road>
  roadNodes: LayerFile<RoadNode>
  corners: LayerFile<Corner>
  islands: LayerFile<RoadIsland>
  /** The metro line as edited. */
  line: RouteData
  /** What the building walls come from, sent when it changed; 'keep' packs the last ones again, along another line. */
  ground?: CorridorLayers | 'keep'
}
export type SolveReply = { id: number; ms: number } & ({ raw: Uint8Array; ignored: string[] } | { error: string; where?: { x: number; z: number }[] })

type Result = { raw: Uint8Array; ignored: string[] }
let cache = createSolveCache() as Record<string, unknown>
/** Milliseconds of rest before the cache, some 50 MB, is put away. */
const REST = 6000
let corridor: Corridor | undefined
let layers: CorridorLayers | undefined
/** What the walls of the corridor are, for the cross-sections in the cache. */
let ground = ''
const opened = openKeeper('roads')
/** Both are read at once; the result, which is small, is there first. */
const last = opened.then((k) => k?.get('result'))
let older: Promise<{ sign: string; data: unknown } | undefined> | undefined = opened.then((k) => k?.get('cache'))
let resting = 0

/** Takes what an earlier page left, once. */
async function takeCache() {
  const had = older && (await older)
  older = undefined
  if (!had) return
  Object.assign(cache, had.data)
  // The same walls: what was measured to them holds.
  if (had.sign === ground) cache.corridor = corridor
}
async function putCache() {
  // The corridor and its walls are made anew with every page.
  const { corridor: _c, walls: _w, ...rest } = cache
  ;(await opened)?.put('cache', ground, rest)
}

async function solve(data: SolveRequest): Promise<Result> {
  // Another line: nothing worked out along the old one holds.
  if (line6.set(data.line)) {
    cache = createSolveCache() as Record<string, unknown>
    older = undefined
  }
  const walls = data.ground === 'keep' ? layers && { ...layers, roads: data.roads, roadNodes: data.roadNodes } : data.ground
  if (walls) {
    const { raw } = packCorridor((layers = walls))
    ground = signOf(raw)
    corridor = decodeCorridor(raw.buffer as ArrayBuffer)
  }
  const sign = signOf(line6.sign(), ground, data.roads.features, data.roadNodes.features, data.corners.features, data.islands.features)
  if (older) {
    const had = await last
    if (had?.sign === sign) {
      // A copy: the bytes are given away.
      const { raw, ignored } = had.data as Result
      return { raw: raw.slice(), ignored }
    }
    await takeCache()
  }
  const { raw, ignored = [] } = solveRoads(data.roadNodes, data.roads, corridor, cache, { corners: data.corners, islands: data.islands }) as Result
  ;(await opened)?.put('result', sign, { raw, ignored })
  clearTimeout(resting)
  resting = setTimeout(putCache, REST) as unknown as number
  return { raw, ignored }
}

onmessage = async ({ data }: MessageEvent<SolveRequest>) => {
  const start = performance.now()
  clearTimeout(resting)
  try {
    const { raw, ignored } = await solve(data)
    postMessage({ id: data.id, ms: performance.now() - start, raw, ignored } satisfies SolveReply, { transfer: [raw.buffer] })
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    postMessage({ id: data.id, ms: performance.now() - start, error, where: (e as { where?: { x: number; z: number }[] }).where } satisfies SolveReply)
  }
}
