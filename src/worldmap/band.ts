// The outline of a road that is not finished yet: its centreline with the kerbs and the edges of the
// footpaths beside it. The 3D view lays it on the ground while a road is dragged. Pure and tested.

/** Points along the line no further apart than `step`, each with its distance along and the segment it is on. */
export type Spaced = { pts: number[]; s: number[]; seg: number[] }

export function spaced(line: ArrayLike<number>, step: number): Spaced {
  const out: Spaced = { pts: [line[0], line[1]], s: [0], seg: [0] }
  let along = 0
  for (let i = 0; i + 3 < line.length; i += 2) {
    const dx = line[i + 2] - line[i],
      dz = line[i + 3] - line[i + 1]
    const len = Math.hypot(dx, dz)
    // Two points in one place have no direction.
    if (len < 1e-6) continue
    const n = Math.max(1, Math.ceil(len / step))
    for (let k = 1; k <= n; k++) {
      out.pts.push(line[i] + (dx * k) / n, line[i + 1] + (dz * k) / n)
      out.s.push(along + (len * k) / n)
      out.seg.push(i / 2)
    }
    along += len
  }
  return out
}

/** The line moved sideways by off(i) metres at each point, positive to the left (tz, -tx) of its direction. */
export function offsetLine(line: ArrayLike<number>, off: (i: number) => number): number[] {
  const n = line.length / 2
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const at = (a: number, b: number) => {
      const dx = line[2 * b] - line[2 * a],
        dz = line[2 * b + 1] - line[2 * a + 1],
        l = Math.hypot(dx, dz) || 1
      return [dz / l, -dx / l]
    }
    const before = i ? at(i - 1, i) : at(0, Math.min(1, n - 1)),
      after = i < n - 1 ? at(i, i + 1) : before
    let nx = before[0] + after[0],
      nz = before[1] + after[1]
    const l = Math.hypot(nx, nz)
    if (l < 1e-6) [nx, nz] = before
    else {
      nx /= l
      nz /= l
    }
    // Further out at a corner, so that the sides stay parallel; a hairpin is cut off.
    const d = off(i) / Math.max(0.5, nx * after[0] + nz * after[1])
    out.push(line[2 * i] + nx * d, line[2 * i + 1] + nz * d)
  }
  return out
}

/** Metres from the centreline to the kerbs, and the footpaths beyond them. */
export type Half = { left: number; right: number; footLeft: number; footRight: number }

/** The kerbs, and where each footpath ends. */
export function bandOf(line: ArrayLike<number>, half: (i: number) => Half) {
  return {
    left: offsetLine(line, (i) => half(i).left),
    right: offsetLine(line, (i) => -half(i).right),
    footLeft: offsetLine(line, (i) => half(i).left + half(i).footLeft),
    footRight: offsetLine(line, (i) => -half(i).right - half(i).footRight),
  }
}

export type Screen = { x: number; y: number } | null

/** The place of the line drawn nearest to (x, y) within `tol` pixels. Points behind the camera are null. */
export function nearestOnScreen(shown: readonly Screen[], x: number, y: number, tol: number): { index: number; t: number; d: number } | null {
  let best: { index: number; t: number; d: number } | null = null
  for (let i = 0; i + 1 < shown.length; i++) {
    const a = shown[i],
      b = shown[i + 1]
    if (!a || !b) continue
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len2 = dx * dx + dy * dy
    const t = len2 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0
    const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y)
    if (d <= (best?.d ?? tol)) best = { index: i, t, d }
  }
  return best
}
