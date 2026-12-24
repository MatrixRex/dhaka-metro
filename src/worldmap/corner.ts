// The shape of a crossing's kerbs set by hand: a corner between two points with a radius, and an island
// with rounded points. The road solver and the Studio's preview both use these, so what is shown while
// dragging is what is built.
import type { Corner, Ring } from './types.ts'

type P = [number, number]
/** An arc is drawn with a point about every this many radians. */
const STEP = Math.PI / 24

const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0]
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1]
const go = (p: P, d: P, s: number): P => [p[0] + d[0] * s, p[1] + d[1] * s]
const way = (angle: number): P => [Math.cos(angle), Math.sin(angle)]

/** Where the two kerb lines meet: metres ahead of each end, and the angle the kerb turns; null when they do not. */
function meeting(c: Omit<Corner, 'id' | 'r'>) {
  const a: P = [c.ax, c.az],
    b: P = [c.bx, c.bz],
    d = way(c.adir),
    e = way(c.bdir)
  const den = cross(d, e)
  // Under about 3 degrees they run side by side or on into one another.
  if (Math.abs(den) < 0.05) return null
  const q: P = [b[0] - a[0], b[1] - a[1]]
  const s = cross(q, e) / den,
    t = cross(q, d) / den
  if (s <= 0.05 || t <= 0.05) return null
  const turn = Math.acos(Math.max(-1, Math.min(1, -dot(d, e))))
  return { a, b, d, e, s, t, turn }
}

/**
 * Two kerbs side by side that both run on the same way, under about 20 degrees apart: the ground between
 * two roads, to be closed with a rounded end. `ahead` is that way, `across` the way from a to b square to it, `wide` how far
 * apart they are, and `level` how far along `ahead` from a the end begins: at the one that reaches furthest.
 */
export function capOf(c: Omit<Corner, 'id' | 'r'>) {
  const d = way(c.adir),
    e = way(c.bdir)
  if (dot(d, e) < 0.94) return null
  const l = Math.hypot(d[0] + e[0], d[1] + e[1])
  const ahead: P = [(d[0] + e[0]) / l, (d[1] + e[1]) / l]
  const q: P = [c.bx - c.ax, c.bz - c.az]
  const along = dot(q, ahead),
    side = cross(ahead, q)
  const wide = Math.abs(side)
  // One behind the other rather than side by side: a bend in one kerb.
  if (wide < 1 || wide < 0.4 * Math.abs(along)) return null
  const across: P = side > 0 ? [-ahead[1], ahead[0]] : [ahead[1], -ahead[0]]
  return { d, e, ahead, across, wide, along, level: Math.max(0, along) }
}

/** The largest radius that fits between the two ends, or null when the kerb lines do not meet ahead of both. */
export function largestRadius(c: Omit<Corner, 'id' | 'r'>): number | null {
  const cap = capOf(c)
  if (cap) return cap.wide / 2
  const m = meeting(c)
  return m && Math.min(m.s, m.t) / Math.tan(m.turn / 2)
}

/**
 * The kerb from a to b as x, z pairs, both ends included: straight on from each end and a circular arc of
 * the radius between. A radius that does not fit is made as large as fits. Kerb lines that do not meet
 * are joined by a smooth curve instead, and the radius has no say. Two kerbs side by side are closed with
 * a rounded end: half a circle at the largest radius, else straight across between two arcs.
 */
export function cornerLine(c: Omit<Corner, 'id'>): Ring {
  const cap = capOf(c)
  if (!cap) return arcLine(c)
  const { d, e, ahead, across, wide, along, level } = cap
  const r = Math.min(c.r, wide / 2)
  // Each kerb runs on to the line across the tip; the two corners there are ordinary ones.
  const pa = go([c.ax, c.az], d, (level + r) / dot(d, ahead)),
    pb = go([c.bx, c.bz], e, (level - along + r) / dot(e, ahead))
  const mid: P = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]
  const angle = Math.atan2(across[1], across[0])
  const first = arcLine({ ax: c.ax, az: c.az, adir: c.adir, bx: mid[0], bz: mid[1], bdir: angle + Math.PI, r }),
    second = arcLine({ ax: mid[0], az: mid[1], adir: angle, bx: c.bx, bz: c.bz, bdir: c.bdir, r })
  return [...first, ...second.slice(2)]
}

/** The kerb round one turn, however sharp. */
export function arcLine(c: Omit<Corner, 'id'>): Ring {
  const m = meeting(c)
  const a: P = [c.ax, c.az],
    b: P = [c.bx, c.bz]
  if (!m) {
    const h = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.5
    const p = go(a, way(c.adir), h),
      q = go(b, way(c.bdir), h)
    return Array.from({ length: 17 }, (_, i) => {
      const t = i / 16,
        u = 1 - t
      return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * p[k] + 3 * u * t * t * q[k] + t * t * t * b[k])
    }).flat()
  }
  const { d, e, s, t, turn } = m
  const half = Math.tan(turn / 2)
  const length = Math.min(s, t, c.r * half),
    r = length / half
  const from = go(a, d, s - length),
    to = go(b, e, t - length)
  // The centre is square to the first kerb line, on the side the kerb turns to.
  const side = Math.sign(cross(d, [-e[0], -e[1]])) || 1
  const centre = go(from, [-d[1] * side, d[0] * side], r)
  const start = Math.atan2(from[1] - centre[1], from[0] - centre[0])
  const steps = Math.max(2, Math.ceil(turn / STEP))
  const out: P[] = []
  if (s - length > 0.05) out.push(a)
  for (let i = 0; i <= steps; i++) {
    const v = start + (side * turn * i) / steps
    out.push(i === 0 ? from : i === steps ? to : [centre[0] + r * Math.cos(v), centre[1] + r * Math.sin(v)])
  }
  if (t - length > 0.05) out.push(b)
  return out.flat()
}

/** A ring with every point rounded by r, each held to half of the shorter side beside it. */
export function roundRing(ring: Ring, r: number): Ring {
  const n = ring.length / 2
  if (n < 3 || r <= 0) return ring.slice()
  const at = (i: number): P => [ring[((i + n) % n) * 2], ring[((i + n) % n) * 2 + 1]]
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const p = at(i),
      half = ([q, s]: [P, P]) => Math.hypot(q[0] - s[0], q[1] - s[1]) / 2
    const reach = Math.min(half([at(i - 1), p]), half([p, at(i + 1)]))
    const head = ([q]: [P]): number => Math.atan2(q[1] - p[1], q[0] - p[0])
    const before = head([at(i - 1)]),
      after = head([at(i + 1)])
    const a = go(p, way(before), reach),
      b = go(p, way(after), reach)
    if (reach < 0.05) {
      out.push(...p)
      continue
    }
    const line = arcLine({ ax: a[0], az: a[1], adir: before + Math.PI, bx: b[0], bz: b[1], bdir: after + Math.PI, r })
    // A point on a straight side stays one point; the ends halfway along the sides are not needed.
    const straight = Math.abs(cross(way(before), way(after))) < 0.05
    if (straight) out.push(...p)
    else {
      let from = 0,
        to = line.length
      if (Math.hypot(line[0] - a[0], line[1] - a[1]) < 1e-9 && Math.hypot(line[2] - a[0], line[3] - a[1]) > 0.05 && line.length > 6) from = 2
      if (Math.hypot(line[to - 2] - b[0], line[to - 1] - b[1]) < 1e-9 && to - from > 6) to -= 2
      out.push(...line.slice(from, to))
    }
  }
  // Two arcs that meet halfway along a side share that point.
  const kept: number[] = []
  for (let i = 0; i < out.length; i += 2) {
    const k = kept.length
    if (k && Math.hypot(out[i] - kept[k - 2], out[i + 1] - kept[k - 1]) < 0.02) continue
    kept.push(out[i], out[i + 1])
  }
  if (kept.length > 6 && Math.hypot(kept[0] - kept[kept.length - 2], kept[1] - kept[kept.length - 1]) < 0.02) kept.length -= 2
  return kept
}
