// What was built along the line is kept when the line is edited elsewhere: its chainages shift and it is
// resampled, so it is compared by where it lies, within a tolerance.
import { line6 } from './route.ts'

/** Metres and the like that may differ: station stops are rounded to 0.1 m. */
export const SAME = 0.15

/** The same but for numbers up to `tol` apart. */
export function alike(a: unknown, b: unknown, tol = SAME): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= tol
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined)
  return keys(x).length === keys(y).length && keys(x).every((k) => alike(x[k], y[k], tol))
}

/** Where the line lies between two chainages: x, z and rail level about every 10 m. */
export function lineStretch(from: number, to: number): number[] {
  const n = Math.max(1, Math.round((to - from) / 10))
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = from + ((to - from) * i) / n
    const f = line6.frame(s)
    return [f.x, f.z, line6.grade(s)]
  }).flat()
}
