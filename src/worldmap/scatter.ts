// Scattered trees of an area: a jittered grid anchored at the world origin, one candidate per cell,
// so that editing a vertex of the area only adds or removes the trees at its edge.
import { hashSeed, Rng } from '../buildinggen/rng.ts'
import { inside, nearTrack, REACH } from './layout.ts'
import { treeOnLine } from './site.ts'
import type { Site } from './site.ts'
import type { Area } from './types.ts'

const round = (v: number) => Math.round(v * 10) / 10

/** x, z of the trees of an area, flat, empty when trees per hectare is not set. */
export function scatterTrees(area: Area, site: Site): number[] {
  const out: number[] = []
  const density = area.trees ?? 0
  if (!(density > 0) || !area.rings?.length || area.rings[0].length < 6) return out
  const outer = area.rings[0],
    holes = area.rings.slice(1)
  const cell = Math.sqrt(10000 / density)
  const seed = area.seed ?? (Number(/(\d+)$/.exec(area.id)?.[1]) || 0)
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity
  for (let i = 0; i < outer.length; i += 2) {
    x0 = Math.min(x0, outer[i])
    x1 = Math.max(x1, outer[i])
    z0 = Math.min(z0, outer[i + 1])
    z1 = Math.max(z1, outer[i + 1])
  }
  for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++)
    for (let cz = Math.floor(z0 / cell); cz <= Math.floor(z1 / cell); cz++) {
      const rng = new Rng(hashSeed(seed, cx, cz))
      const x = round((cx + rng.next()) * cell),
        z = round((cz + rng.next()) * cell)
      if (!inside(x, z, outer) || holes.some((hole) => inside(x, z, hole))) continue
      if (nearTrack(x, z, REACH).d > REACH) continue // the corridor holds only 300 m either side
      if (site.blocked([x - 0.2, z - 0.2, x - 0.2, z + 0.2, x + 0.2, z + 0.2, x + 0.2, z - 0.2])) continue
      if (site.onRoad(x, z, 0) || treeOnLine(x, z)) continue
      out.push(x, z)
    }
  return out
}
