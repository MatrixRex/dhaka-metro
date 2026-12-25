// The finished roads while some of them are being edited: a new network with the roads that are held
// left as they were shown. For the Studio, where a result can arrive in the middle of a drag.
import type { Junction, RoadEdge, RoadIsland, RoadNetwork } from '../roads/types.ts'
import { project } from './roadedit.ts'
import type { Ring } from './types.ts'

/** The solver evens a road out by up to about this much, metres. */
const NEAR = 2.5

type Held = { line: Ring; x0: number; z0: number; x1: number; z1: number }
const held = (lines: readonly Ring[]): Held[] =>
  lines.map((line) => {
    const out = { line, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
    for (let i = 0; i < line.length; i += 2) {
      out.x0 = Math.min(out.x0, line[i])
      out.x1 = Math.max(out.x1, line[i])
      out.z0 = Math.min(out.z0, line[i + 1])
      out.z1 = Math.max(out.z1, line[i + 1])
    }
    return out
  })

/** Whether a stretch of the edge runs along one of the lines; one that only ends at it does not count. */
function along(e: RoadEdge, lines: readonly Held[]): boolean {
  // Places about two metres apart: the edge's own points are far apart where it is straight.
  const p = e.points,
    spots: [number, number][] = []
  for (let i = 2; i < p.length; i += 2) {
    const n = Math.max(1, Math.ceil(Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]) / 2))
    for (let k = 0; k < n; k++) spots.push([p[i - 2] + ((p[i] - p[i - 2]) * (k + 0.5)) / n, p[i - 1] + ((p[i + 1] - p[i - 1]) * (k + 0.5)) / n])
  }
  const need = Math.min(4, spots.length / 2)
  return lines.some((h) => {
    let on = 0
    for (const [x, z] of spots) {
      if (x < h.x0 - NEAR || x > h.x1 + NEAR || z < h.z0 - NEAR || z > h.z1 + NEAR) continue
      if (project(h.line, x, z).d <= NEAR && ++on >= need) return true
    }
    return false
  })
}

export function inside(ring: ArrayLike<number>, x: number, z: number): boolean {
  let c = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    if (ring[i + 1] > z !== ring[j + 1] > z && x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) c = !c
  return c
}
/** Whether one of the lines begins, bends or ends in the crossing. */
const reaches = (j: Junction, lines: readonly Held[]) => lines.some((h) => h.line.some((v, i) => i % 2 === 0 && inside(j.outline, v, h.line[i + 1])))
const within = (island: RoadIsland, junctions: readonly Junction[], lines: readonly Held[]) => {
  const p = island.strip?.points ?? island.ring
  const k = 2 * (p.length >> 2)
  return junctions.some((j) => inside(j.outline, p[k], p[k + 1])) || lines.some((h) => project(h.line, p[k], p[k + 1]).d <= NEAR)
}

/**
 * The network `next`, but with the held roads and the crossings they reach as in `shown`. A held road
 * is given by its line as shown and its line in `next`, which differ when it was changed in between.
 */
export function holdRoads(shown: RoadNetwork, next: RoadNetwork, was: readonly Ring[], now: readonly Ring[]): RoadNetwork {
  if (!was.length && !now.length) return next
  const split = (net: RoadNetwork, lines: readonly Held[], keep: boolean) => {
    const mine = net.junctions.filter((j) => reaches(j, lines))
    const set = new Set(mine)
    return {
      edges: net.edges.filter((e) => along(e, lines) === keep),
      junctions: net.junctions.filter((j) => set.has(j) === keep),
      islands: net.islands.filter((i) => within(i, mine, lines) === keep),
    }
  }
  const old = split(shown, held(was), true),
    rest = split(next, held(now), false)
  return {
    edges: [...rest.edges, ...old.edges].map((e, id) => ({ ...e, id })),
    junctions: [...rest.junctions, ...old.junctions].map((j, id) => ({ ...j, id })),
    islands: [...rest.islands, ...old.islands],
  }
}
