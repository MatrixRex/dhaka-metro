// Geometry of walls on the map: arc length along the line, turns at its corners, the runs of wall
// left between gate openings, and how the ends of walls join (a shared post, a T into another
// wall, or a free end with its own post). Pure; imports only types, so the validator, the bake
// and the generator (src/wallgen) all use the same code.
import type { Ring, Wall, WallGate } from './types.ts'

/** Ends closer than this share one post. */
export const SHARED_END = 0.1
/** Slack past the other wall's face within which an end counts as a T join. */
export const T_SLACK = 0.05

export type WallLine = Pick<Wall, 'id' | 'h' | 't' | 'line'>
/** How one end of a wall finishes: post (it builds its own post), ext (metres the sweep runs on past the end), t and h (of the post). */
export type WallEnd = { post: boolean; ext: number; t: number; h: number }

const count = (line: Ring) => line.length >> 1

/** Arc length at each point of the line. */
export function vertexS(line: Ring): number[] {
  const n = count(line)
  const out = [0]
  for (let i = 1; i < n; i++) out.push(out[i - 1] + Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1]))
  return out
}

export function lineLength(line: Ring): number {
  const s = vertexS(line)
  return s[s.length - 1] ?? 0
}

/** The point s metres along the line (clamped to its ends) and the direction of the segment it is on. */
export function pointAt(line: Ring, s: number): { x: number; z: number; dirX: number; dirZ: number } {
  const n = count(line)
  let at = 0
  for (let i = 0; i < n - 1; i++) {
    const ax = line[2 * i],
      az = line[2 * i + 1]
    const dx = line[2 * i + 2] - ax,
      dz = line[2 * i + 3] - az
    const len = Math.hypot(dx, dz)
    if (len < 1e-9) continue
    if (s <= at + len || i === n - 2) {
      const f = Math.max(0, Math.min(len, s - at))
      return { x: ax + (dx / len) * f, z: az + (dz / len) * f, dirX: dx / len, dirZ: dz / len }
    }
    at += len
  }
  return { x: line[0] ?? 0, z: line[1] ?? 0, dirX: 1, dirZ: 0 }
}

/** Signed turn in degrees at each point (positive turns from +x toward +z); 0 at both ends. */
export function turnsDeg(line: Ring): number[] {
  const n = count(line)
  const out = new Array<number>(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const ax = line[2 * i] - line[2 * i - 2],
      az = line[2 * i + 1] - line[2 * i - 1]
    const bx = line[2 * i + 2] - line[2 * i],
      bz = line[2 * i + 3] - line[2 * i + 1]
    out[i] = (Math.atan2(ax * bz - az * bx, ax * bx + az * bz) * 180) / Math.PI
  }
  return out
}

/** The stretches [s0, s1] of wall left once the gate openings are cut out, in order. */
export function openRuns(line: Ring, gates: readonly WallGate[] | undefined): [number, number][] {
  const len = lineLength(line)
  const cuts = (gates ?? [])
    .map((g) => [g.at - g.width / 2, g.at + g.width / 2] as [number, number])
    .sort((a, b) => a[0] - b[0])
  const runs: [number, number][] = []
  let from = 0
  for (const [a, b] of cuts) {
    if (a > from + 1e-6) runs.push([from, Math.min(a, len)])
    from = Math.max(from, b)
  }
  if (len > from + 1e-6) runs.push([from, len])
  return runs
}

/** Whether two segments of an open line that are not neighbours cross. */
export function lineCrosses(line: Ring): boolean {
  const n = count(line)
  for (let i = 0; i < n - 1; i++)
    for (let j = i + 2; j < n - 1; j++) {
      const ax = line[2 * i],
        az = line[2 * i + 1]
      const rx = line[2 * i + 2] - ax,
        rz = line[2 * i + 3] - az
      const bx = line[2 * j],
        bz = line[2 * j + 1]
      const qx = line[2 * j + 2] - bx,
        qz = line[2 * j + 3] - bz
      const den = rx * qz - rz * qx
      if (Math.abs(den) < 1e-9) continue
      const t = ((bx - ax) * qz - (bz - az) * qx) / den,
        w = ((bx - ax) * rz - (bz - az) * rx) / den
      if (t > 1e-6 && t < 1 - 1e-6 && w > 1e-6 && w < 1 - 1e-6) return true
    }
  return false
}

/** Side of a cell of the look-ups by place, metres. */
const CELL = 16

/** The cells of a grid that a box reaches into. */
export function boxCells(x0: number, z0: number, x1: number, z1: number, visit: (cell: number) => void) {
  for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) visit(i * 0x100000 + j)
}

/** The cells within `reach` of a line, a segment at a time: one can come more than once. */
export function lineCells(line: Ring, reach: number, visit: (cell: number) => void) {
  for (let i = 0; i + 3 < line.length; i += 2)
    boxCells(Math.min(line[i], line[i + 2]) - reach, Math.min(line[i + 1], line[i + 3]) - reach, Math.max(line[i], line[i + 2]) + reach, Math.max(line[i + 1], line[i + 3]) + reach, visit)
}

/** How far from its line a wall can take in the end of another: a hair more than planJoints asks, for rounding. */
export const joinReach = (t: number) => t / 2 + T_SLACK + 1e-6

const idNumber = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? Infinity)

/**
 * How the ends of each wall join the others. Ends within SHARED_END of each other share one post:
 * the keeper (tallest, then thickest, then lowest id number) builds it, sized for the largest wall
 * there, and the others end at its centre without a post. An end that stops on another wall (within
 * its half thickness plus T_SLACK of its centre line) is a T join: no post, and the sweep runs on to
 * the other wall's centre line so its open end is hidden inside (only when it is not the taller of
 * the two). Any other end is free and builds a post. Who meets whom is looked up in a grid; the order
 * of the walls decides between equals, so the look-ups keep it.
 */
export function planJoints(walls: readonly WallLine[]): Map<string, [WallEnd, WallEnd]> {
  type Tip = { w: number; k: 0 | 1; x: number; z: number; dx: number; dz: number }
  const tips: Tip[] = []
  walls.forEach((wall, w) => {
    const n = count(wall.line)
    if (n < 2) return
    for (const k of [0, 1] as const) {
      const i = k === 0 ? 0 : n - 1
      const j = k === 0 ? 1 : n - 2
      const x = wall.line[2 * i],
        z = wall.line[2 * i + 1]
      const ox = x - wall.line[2 * j],
        oz = z - wall.line[2 * j + 1]
      const len = Math.hypot(ox, oz) || 1
      // Outward direction at this end.
      tips.push({ w, k, x, z, dx: ox / len, dz: oz / len })
    }
  })
  const out = new Map<string, [WallEnd, WallEnd]>()
  for (const wall of walls) {
    const free = (): WallEnd => ({ post: true, ext: 0, t: wall.t, h: wall.h })
    out.set(wall.id, [free(), free()])
  }
  const tipsIn = new Map<number, number[]>()
  tips.forEach((tip, i) =>
    boxCells(tip.x, tip.z, tip.x, tip.z, (cell) => {
      const list = tipsIn.get(cell)
      if (list) list.push(i)
      else tipsIn.set(cell, [i])
    }),
  )
  /** The ends within SHARED_END of one, and some a little farther, in order. */
  const tipsNear = (tip: Tip) => {
    const near: number[] = []
    boxCells(tip.x - SHARED_END, tip.z - SHARED_END, tip.x + SHARED_END, tip.z + SHARED_END, (cell) => near.push(...(tipsIn.get(cell) ?? [])))
    return near.sort((a, b) => a - b).map((i) => tips[i])
  }
  const done = new Set<Tip>()
  for (const tip of tips) {
    if (done.has(tip)) continue
    const group = tipsNear(tip).filter((o) => !done.has(o) && Math.hypot(o.x - tip.x, o.z - tip.z) < SHARED_END)
    if (group.length < 2) continue
    for (const o of group) done.add(o)
    const rank = (o: Tip) => walls[o.w]
    group.sort((a, b) => {
      const wa = rank(a),
        wb = rank(b)
      return wb.h - wa.h || wb.t - wa.t || idNumber(wa.id) - idNumber(wb.id) || a.k - b.k
    })
    const t = Math.max(...group.map((o) => walls[o.w].t))
    const h = Math.max(...group.map((o) => walls[o.w].h))
    group.forEach((o, i) => {
      out.get(walls[o.w].id)![o.k] = { post: i === 0, ext: 0, t, h }
    })
  }
  // Only the cells that a free end lies in are asked for.
  const wallsIn = new Map<number, number[]>()
  for (const tip of tips) if (!done.has(tip)) boxCells(tip.x, tip.z, tip.x, tip.z, (cell) => wallsIn.set(cell, []))
  walls.forEach((wall, w) =>
    lineCells(wall.line, joinReach(wall.t), (cell) => {
      const list = wallsIn.get(cell)
      if (list && list[list.length - 1] !== w) list.push(w)
    }),
  )
  for (const tip of tips) {
    if (done.has(tip)) continue
    const self = walls[tip.w]
    let best: { ext: number; d: number } | undefined
    let near: number[] = []
    boxCells(tip.x, tip.z, tip.x, tip.z, (cell) => (near = wallsIn.get(cell)!))
    for (const w of near) {
      if (w === tip.w) continue
      const other = walls[w]
      const n = count(other.line)
      for (let i = 0; i < n - 1; i++) {
        const ax = other.line[2 * i],
          az = other.line[2 * i + 1]
        const sx = other.line[2 * i + 2] - ax,
          sz = other.line[2 * i + 3] - az
        const len2 = sx * sx + sz * sz
        if (len2 < 1e-12) continue
        const f = Math.max(0, Math.min(1, ((tip.x - ax) * sx + (tip.z - az) * sz) / len2))
        const px = ax + sx * f,
          pz = az + sz * f
        const d = Math.hypot(tip.x - px, tip.z - pz)
        if (d > other.t / 2 + T_SLACK) continue
        // A wall taller than the one it stops on would show its open end above it: it keeps its post.
        if (self.h > other.h + 0.01) continue
        // Run on along the wall's own direction until it reaches the other wall's centre line.
        const len = Math.sqrt(len2)
        const nx = -sz / len,
          nz = sx / len
        const side = (tip.x - ax) * nx + (tip.z - az) * nz
        const toward = -(tip.dx * nx + tip.dz * nz) * Math.sign(side || 1)
        const ext = toward > 0.2 ? Math.max(0, Math.abs(side) / toward) : 0
        if (!best || d < best.d) best = { ext: Math.min(ext, other.t / 2 + T_SLACK + 0.1), d }
      }
    }
    if (best) out.get(self.id)![tip.k] = { post: false, ext: best.ext, t: self.t, h: self.h }
  }
  return out
}
