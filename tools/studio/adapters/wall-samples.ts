// The Walls page's sample walls, shared with Docs/Features/walls/export-samples.ts. Pure.
import type { WallSpec } from '../../../src/wallgen/types.ts'

/** The sample walls' lines and gates (heights and thickness come from the panel). */
export function sampleLines(t: number): { id: string; line: number[]; gates?: WallSpec['gates']; h?: number }[] {
  const arc: number[] = []
  const r = 20,
    cx = 34,
    cz = 26
  for (let a = 180; a >= 60 - 1e-6; a -= 5) {
    const rad = (a * Math.PI) / 180
    arc.push(cx + r * Math.cos(rad), cz - r * Math.sin(rad))
  }
  const bend = Math.tan((15 * Math.PI) / 180) * 14
  const sharp = (135 * Math.PI) / 180
  return [
    // Straight 24 m with a 3.5 m gate in the middle.
    { id: 'w1', line: [-12, 0, 12, 0], gates: [{ at: 12, width: 3.5, kind: 'opening' }] },
    // L corner, 12 m + 10 m.
    { id: 'w2', line: [-40, -6, -28, -6, -28, 4] },
    // 120 degree arc, r = 20 m, 5 degree steps.
    { id: 'w3', line: arc },
    // 15 degree bend, and a short wall drawn up to its face (a T join).
    { id: 'w4', line: [-44, 24, -30, 24, -16, 24 + bend] },
    { id: 'w5', line: [-36, 33, -36, 24 + t / 2] },
    // 135 degree sharp corner.
    { id: 'w6', line: [4, -22, 18, -22, 18 + 9 * Math.cos(sharp), -22 + 9 * Math.sin(sharp)] },
  ]
}
