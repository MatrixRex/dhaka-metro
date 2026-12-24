// Which chunks of a road network look different in another one: for the Studio's live 3D view, which
// only builds those again.
import type { Island } from './islands.ts'
import type { RoadPart } from './mesh.ts'
import type { RoadNetwork } from './types.ts'

export type CutNetwork = { network: RoadNetwork; islands: Island[]; parts: ReadonlyMap<number, RoadPart> }

/** Metres of a cell. What lies up to one cell away counts as touched: roads trim, join and clear one another at the ends. */
const CELL = 24
const key = (i: number, j: number) => i * 100003 + j

/** The cells a line runs through. */
function* cellsOf(p: ArrayLike<number>, from = 0, to = p.length / 2 - 1) {
  for (let i = from; i <= to; i++) {
    const x = p[i * 2],
      z = p[i * 2 + 1]
    yield [Math.floor(x / CELL), Math.floor(z / CELL)]
    if (i === to) break
    const dx = p[i * 2 + 2] - x,
      dz = p[i * 2 + 3] - z
    const n = Math.floor(Math.hypot(dx, dz) / (CELL / 2))
    for (let k = 1; k <= n; k++) yield [Math.floor((x + (dx * k) / (n + 1)) / CELL), Math.floor((z + (dz * k) / (n + 1)) / CELL)]
  }
}

/** Everything drawn from the network, by what it looks like, with the lines it lies along. */
function things({ network, islands }: CutNetwork) {
  const out = new Map<string, ArrayLike<number>[]>()
  for (const { id: _id, points, heights, footLeft, footRight, ...rest } of network.edges)
    out.set(`e${JSON.stringify(rest)}|${points}|${heights}|${footLeft}|${footRight}`, [points])
  for (const { outline, corners, rank } of network.junctions)
    out.set(`j${rank}|${outline}|${corners.map((c) => `${c.kerb}:${c.ring}`).join('|')}`, [outline])
  for (const { ring, rails, strip, circle, ground, pillar } of islands)
    out.set(`i${ring}|${rails.join('|')}|${ground}|${JSON.stringify([circle, pillar])}|${strip ? `${strip.type}${strip.painted}${strip.points}|${strip.half}` : ''}`, [ring])
  return out
}

/** The chunks of either network that something new, gone or different lies in or beside. */
export function changedChunks(before: CutNetwork, after: CutNetwork): number[] {
  const a = things(before),
    b = things(after)
  const dirty = new Set<number>()
  const spoil = (lines: ArrayLike<number>[]) => {
    for (const line of lines)
      for (const [i, j] of cellsOf(line)) for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) dirty.add(key(i + u, j + v))
  }
  for (const [k, lines] of a) if (!b.has(k)) spoil(lines)
  for (const [k, lines] of b) if (!a.has(k)) spoil(lines)
  if (!dirty.size) return []

  const changed = new Set<number>()
  for (const { network, islands, parts } of [before, after])
    for (const [id, part] of parts) {
      if (changed.has(id)) continue
      const hit = (line: ArrayLike<number>, from?: number, to?: number) => {
        for (const [i, j] of cellsOf(line, from, to)) if (dirty.has(key(i, j))) return true
        return false
      }
      if (
        part.spans.some((s) => hit(network.edges[s.edge].points, s.from, s.to)) ||
        part.junctions.some((j) => hit(network.junctions[j].outline)) ||
        (part.islands ?? []).some((i) => hit(islands[i].ring))
      )
        changed.add(id)
    }
  return [...changed].sort((p, q) => p - q)
}
