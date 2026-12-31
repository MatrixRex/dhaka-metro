// Editing a boundary wall by hand: its gates keep their place in the world while its line is reshaped, slide
// along it, and go only where the checks allow them; walls that share an end can be moved together.
import type { Ring, Wall, WallGate } from './types.ts'
import { WALL_LIMITS } from './types.ts'
import { SHARED_END, lineLength, pointAt, turnsDeg, vertexS } from './walls.ts'

/** The validator's rules for gates: room for the post at the ends, no sharper corner in the opening (degrees), room between two. */
export const GATE_END = 0.35,
  GATE_CORNER = 20,
  GATE_APART = 0.5
/** A gate that no longer fits where it was is looked a place for this far along the wall, metres. */
const GATE_SEEK = 6
/** The width a new gate is given, metres. */
export const NEW_GATE = 3.5

const r1 = (v: number) => Math.round(v * 10) / 10

/** Whether a gate fits the validator's rules on this line, beside the gates already there. */
export function gateFits(line: Ring, gates: readonly WallGate[], g: WallGate): boolean {
  const len = lineLength(line)
  const a = g.at - g.width / 2,
    b = g.at + g.width / 2
  if (g.width < WALL_LIMITS.gateWidth[0] || g.width > WALL_LIMITS.gateWidth[1]) return false
  if (a < GATE_END + 1e-3 || b > len - GATE_END - 1e-3) return false
  const vs = vertexS(line),
    turns = turnsDeg(line)
  for (let i = 1; i < vs.length - 1; i++) if (vs[i] > a - GATE_END && vs[i] < b + GATE_END && Math.abs(turns[i]) > GATE_CORNER - 1) return false
  for (const o of gates) if (b + GATE_APART + 0.05 > o.at - o.width / 2 && a - GATE_APART - 0.05 < o.at + o.width / 2) return false
  return true
}

/** The gate at the place along the line nearest to `s` where it fits, not further than `reach`; null when there is none. */
export function seatGate(line: Ring, others: readonly WallGate[], gate: WallGate, s: number, reach = Infinity): WallGate | null {
  const from = r1(s)
  const most = Math.min(reach, lineLength(line) + 1)
  for (let d = 0; d <= most; d = r1(d + 0.1))
    for (const at of d ? [r1(from - d), r1(from + d)] : [from]) {
      const g = { ...gate, at }
      if (gateFits(line, others, g)) return g
    }
  return null
}

/** Metres along the line of its point nearest to a place. */
export function alongAt(line: Ring, x: number, z: number): number {
  const vs = vertexS(line)
  let best = 0,
    least = Infinity
  for (let i = 0; i + 1 < vs.length; i++) {
    const ax = line[2 * i],
      az = line[2 * i + 1],
      dx = line[2 * i + 2] - ax,
      dz = line[2 * i + 3] - az
    const l2 = dx * dx + dz * dz
    const f = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0
    const d = Math.hypot(x - ax - dx * f, z - az - dz * f)
    if (d < least) {
      least = d
      best = vs[i] + Math.sqrt(l2) * f
    }
  }
  return best
}

const withGates = <W extends Pick<Wall, 'line' | 'gates'>>(wall: W, gates: WallGate[]): W => {
  const { gates: _, ...rest } = wall
  return (gates.length ? { ...rest, gates: gates.sort((a, b) => a.at - b.at) } : rest) as W
}

/** The wall along another line. Its gates stay where they are in the world, or go where `carry` takes them, as nearly as the rules let them; one that fits nowhere near is left out. */
export function reshapeWall<W extends Pick<Wall, 'line' | 'gates'>>(wall: W, line: Ring, carry = (x: number, z: number) => ({ x, z })): W {
  const next = { ...wall, line }
  if (!wall.gates?.length) return next
  const gates: WallGate[] = []
  for (const g of wall.gates) {
    const on = pointAt(wall.line, g.at)
    const p = carry(on.x, on.z)
    const seat = seatGate(line, gates, g, alongAt(line, p.x, p.z), GATE_SEEK)
    if (seat) gates.push(seat)
  }
  return withGates(next, gates)
}

/** The wall with gate `k` as near to `s` metres along it as it fits. */
export function slideGate<W extends Pick<Wall, 'line' | 'gates'>>(wall: W, k: number, s: number): W {
  const gates = wall.gates ?? []
  const others = gates.filter((_, i) => i !== k)
  const seat = gates[k] && seatGate(wall.line, others, gates[k], s)
  // The order stays: whoever drags it knows it by its number.
  return seat && seat.at !== gates[k].at ? { ...wall, gates: gates.map((g, i) => (i === k ? seat : g)) } : wall
}

export const dropGate = <W extends Pick<Wall, 'line' | 'gates'>>(wall: W, k: number): W => withGates(wall, (wall.gates ?? []).filter((_, i) => i !== k))

/** The wall with one more gate, near the middle of its longest stretch without one; null when none fits. */
export function addGate<W extends Pick<Wall, 'line' | 'gates'>>(wall: W): W | null {
  const len = lineLength(wall.line)
  const gates = wall.gates ?? []
  const ends = [0, ...gates.map((g) => g.at).sort((a, b) => a - b), len]
  let k = 0
  for (let i = 1; i + 1 < ends.length; i++) if (ends[i + 1] - ends[i] > ends[k + 1] - ends[k]) k = i
  // A short wall gets a narrow one.
  for (const width of [NEW_GATE, 2, 1.2]) {
    const seat = seatGate(wall.line, gates, { at: 0, width, kind: 'opening' }, (ends[k] + ends[k + 1]) / 2)
    if (seat) return withGates(wall, [...gates, seat])
  }
  return null
}

/** The walls with an end at a place, and which point of theirs it is. */
export function endsAt(walls: Iterable<Pick<Wall, 'id' | 'line'>>, x: number, z: number): { id: string; vertex: number }[] {
  const out: { id: string; vertex: number }[] = []
  for (const w of walls) {
    const n = w.line.length / 2
    for (const vertex of [0, n - 1]) if (Math.hypot(w.line[2 * vertex] - x, w.line[2 * vertex + 1] - z) < SHARED_END) out.push({ id: w.id, vertex })
  }
  return out
}
