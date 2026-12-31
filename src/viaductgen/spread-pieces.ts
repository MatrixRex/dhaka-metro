// The kit piece for one bay where the tracks stand apart or are on their way there.
import { ISLAND, type Spread } from '../metro/spread.ts'
import type { PieceSpec, PortalPiece, SplitPiece } from './types.ts'

type Base = Omit<PortalPiece, 'type' | 'spans' | 'span' | 'track' | 'legs' | 'stacked'>
/** Bay ends this close to a zone's end count as inside it. */
const EPS = 0.01

/**
 * The bay from a to b: two single girders where all of it is at full spread outside the station, a
 * widening or narrowing deck where it takes part in a transition, or null (the usual girder).
 */
export function spreadPiece(a: number, b: number, zones: readonly Spread[], base: Base): PortalPiece | SplitPiece | null {
  const length = b - a
  const single: PieceSpec = { ...base, type: 'portal', spans: 1, span: length, track: ISLAND }
  for (const z of zones) {
    const north = b <= z.a + EPS
    if (!north && a < z.b - EPS) continue
    const side = north ? z.north : z.south
    if (!side) return single
    /** Where the full spread ends, going away from the station. */
    const edge = north ? z.a - side.apart : z.b + side.apart
    if (north ? a >= edge - EPS : b <= edge + EPS) return single
    const from = north ? edge - side.length : edge
    if (b <= from + EPS || a >= from + side.length - EPS) continue
    return { ...base, type: 'split', dir: north ? 'split' : 'merge', length, span: length, to: ISLAND, ease: [(a - from) / side.length, (b - from) / side.length] }
  }
  return null
}
