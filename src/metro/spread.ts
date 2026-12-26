// Where the two tracks stand either side of the viaduct centre: 2.15 m, or 7.09 m through an island
// station and along its single girders, eased over each approach. Pure: no imports.
export const TRACK = 2.15
export const ISLAND = 7.09

/** Quintic ease, 0 to 1 with no jump in slope or curvature; clamped outside 0..1. */
export function ease(t: number) {
  t = Math.min(1, Math.max(0, t))
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/** The least radius a straight line's track gets in an approach of this length. */
export const minRadius = (length: number) => (length * length) / 28.5

/** One side of a station: `apart` metres at full spread next to it, then `length` metres of easing. */
export type Split = { length: number; apart: number }
/** A station from a to b along the line; a side left out holds the spread to the line's end. */
export type Spread = { a: number; b: number; north?: Split; south?: Split }

export function halfAt(spreads: readonly Spread[], s: number) {
  let half = TRACK
  for (const { a, b, north, south } of spreads) {
    const side = s < a ? north : s > b ? south : undefined
    const d = s < a ? a - s : s - b
    const t = side ? 1 - (d - side.apart) / side.length : 1
    half = Math.max(half, TRACK + (ISLAND - TRACK) * ease(t))
  }
  return half
}
