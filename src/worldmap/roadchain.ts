// The roads as the chains the solver takes (scripts/map/roads-solve.mjs): one per road, its points the line of ./bend.ts, one
// attribute set per point. Pure and tested.
import { PRESETS } from '../roads/presets.ts'
import { bendAt, netOf, roadPath } from './bend.ts'
import { placeBy } from './nose.ts'
import type { Road, RoadNode } from './types.ts'

type Point = [number, number]
export type Chain = {
  points: Point[]
  info: { a: Record<string, unknown> }[]
  /** Indices of its two nodes. */
  ends: [number, number]
  breaks?: Point[][]
  noses?: ({ x: number; z: number } | null)[]
  /** How far apart the solver resamples it, metres; only where a bend is too tight for its usual 3 m. */
  step?: number
}

/** A road whose width or footpath changes along it gets points this far apart, metres. */
const EVERY = 3
const r3 = (v: number) => Math.round(v * 1000) / 1000

/** On a chain with a bend under TIGHT metres a step turns at most 10 degrees, and is no shorter than LEAST. */
const TIGHT = 17,
  STEP_TURN = (8 * Math.PI) / 180,
  LEAST = 0.75

/** A measure at the share f of a road from what its ends say: the value, and how much of it holds over the automatic one. */
function measure(a: number | undefined, b: number | undefined, f: number): [number, number] {
  if (a !== undefined && b !== undefined) return [r3(a + (b - a) * f), 1]
  if (a !== undefined) return [a, r3(1 - f)]
  return b !== undefined ? [b, r3(f)] : [0, 0]
}

/** The points of the line, and more between them so that none are further apart than EVERY. */
function dense(line: Point[]): Point[] {
  const out = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1],
      [bx, bz] = line[i],
      n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / EVERY))
    for (let k = 1; k <= n; k++) out.push(k === n ? line[i] : [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  return out
}

const distances = (line: Point[]) => {
  const out = [0]
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  return out
}

/** The part of a line between two distances along it, for a median cut. */
function stretch(line: Point[], at: number[], from: number, to: number): Point[] {
  const place = (s: number): Point => {
    let i = 0
    while (i < at.length - 2 && at[i + 1] < s) i++
    const f = Math.max(0, Math.min(1, (s - at[i]) / (at[i + 1] - at[i] || 1)))
    return [line[i][0] + (line[i + 1][0] - line[i][0]) * f, line[i][1] + (line[i + 1][1] - line[i][1]) * f]
  }
  const n = Math.max(1, Math.ceil((to - from) / EVERY))
  return Array.from({ length: n + 1 }, (_, k) => place(from + ((to - from) * k) / n))
}

/** nodes: where each node's roads meet, in the order of the given nodes (the middle of its bend, when it has one). */
export function chainsOf(nodes: readonly RoadNode[], roads: readonly Road[]): { nodes: Point[]; chains: Chain[] } {
  const net = netOf(nodes, roads)
  const index = new Map(nodes.map((n, i) => [n.id, i]))
  const chains = roads.map((road): Chain => {
    const path = roadPath(net, road)!
    const line: Point[] = []
    for (let i = 0; i < path.length; i += 2) line.push([path[i], path[i + 1]])
    const { a = {}, b = {} } = road.ends ?? {}
    const varies = (['left', 'right', 'foot'] as const).some((k) => a[k] !== b[k])
    const points = varies ? dense(line) : line
    const at = distances(points),
      length = at[at.length - 1]

    const base: Record<string, unknown> = { type: road.type, rank: PRESETS[road.type].rank, link: !!road.link, name: road.name ?? '', oneway: !!road.oneway }
    if (road.metro) base.metro = true
    if (road.surface) base.surface = road.surface
    if (road.internal) base.internal = true
    if (road.internal && road.barrier) base.barrier = true
    if (road.median !== undefined) base.median = road.median
    if (road.fence) base.fence = true
    if (road.hand) base.traced = true

    const measured = (f: number) => {
      const attrs = { ...base }
      const left = measure(a.left, b.left, f),
        right = measure(a.right, b.right, f),
        foot = measure(a.foot, b.foot, f)
      if (left[1] || right[1]) {
        // Set on both sides at both ends: a width of its own. Otherwise part of the way from the automatic one.
        const whole = [a.left, a.right, b.left, b.right].every((v) => v !== undefined)
        const uneven = a.left !== b.left || a.right !== b.right
        if (whole && !uneven && left[0] === right[0]) attrs.width = r3(2 * left[0])
        else if (whole) attrs.sides = [left[0], right[0]]
        else attrs.blend = { left, right }
        if (uneven || !whole) attrs.uneven = road.id
      }
      if (a.foot !== undefined && b.foot !== undefined) attrs.foot = foot[0]
      else if (foot[1]) attrs.footBlend = foot
      return attrs
    }
    const flat = varies ? null : { a: measured(0) }
    const chain: Chain = {
      points,
      info: points.map((_, i) => flat ?? { a: measured(length ? at[i] / length : 0) }),
      ends: [index.get(road.a)!, index.get(road.b)!],
    }
    const tightest = Math.min(bendAt(net, road.a)?.radius ?? Infinity, bendAt(net, road.b)?.radius ?? Infinity)
    if (tightest < TIGHT) chain.step = r3(Math.max(LEAST, tightest * STEP_TURN))

    if (road.inset) {
      const cuts = [
        [0, Math.min(length, road.inset[0])],
        [Math.max(0, length - road.inset[1]), length],
      ].filter(([from, to]) => to - from > 1e-6)
      if (cuts.length) chain.breaks = cuts.map(([from, to]) => stretch(points, at, from, to))
    }
    if (a.at !== undefined || b.at !== undefined)
      chain.noses = [a.at === undefined ? null : placeBy(points, a.at), b.at === undefined ? null : placeBy(points.slice().reverse(), b.at)]
    return chain
  })
  return {
    nodes: nodes.map((n): Point => bendAt(net, n.id)?.mid ?? [n.x, n.z]),
    chains,
  }
}
