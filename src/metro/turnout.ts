// The centre line of a turnout pair between two parallel tracks D apart: a circular curve from the
// switch toe to the crossing angle, straight, then the reverse curve into the other track.
// Pure: no imports.

export interface Lead {
  /** offset between the two tracks */
  D: number
  R: number
  /** crossing angle */
  theta: number
  /** x length and offset of each lead curve */
  arc: number
  off: number
  /** x length of the straight between the curves (both crossings lie on it) */
  straight: number
  /** toe to toe */
  length: number
}

export function lead(D: number, ratio: number, R: number): Lead {
  const theta = Math.atan(1 / ratio)
  const arc = R * Math.sin(theta),
    off = R * (1 - Math.cos(theta))
  const straight = (D - 2 * off) / Math.tan(theta)
  return { D, R, theta, arc, off, straight, length: 2 * arc + straight }
}

/** How far the diverging centre line stands from its track x metres past the toe (0 to D). */
export function leadAt(ld: Lead, x: number) {
  if (x <= 0) return 0
  if (x >= ld.length) return ld.D
  const { R, arc, off, straight, theta, length, D } = ld
  if (x <= arc) return R - Math.sqrt(R * R - x * x)
  if (x >= length - arc) return D - (R - Math.sqrt(R * R - (length - x) ** 2))
  return off + Math.min(straight, x - arc) * Math.tan(theta)
}
