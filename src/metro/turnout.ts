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

/** The tightest curve a link is laid with unwarned, metres (a 1:9 turnout). */
export const LINK_RADIUS = 190

/** The lead whose toes are L apart on curves of radius R: the crossing angle is what that asks for.
 *  Null when L is too short for them. */
export function fitLead(D: number, L: number, R: number): Lead | null {
  const most = Math.acos(1 - D / (2 * R))
  const shape = (a: number): Lead => {
    const arc = R * Math.sin(a),
      off = R * (1 - Math.cos(a)),
      straight = (D - 2 * off) / Math.tan(a)
    return { D, R, theta: a, arc, off, straight, length: 2 * arc + straight }
  }
  if (L < shape(most).length - 0.01) return null
  let lo = 1e-4,
    hi = most
  for (let i = 0; i < 50; i++) {
    const m = (lo + hi) / 2
    if (shape(m).length > L) lo = m
    else hi = m
  }
  return shape(hi)
}

/** Two curves back to back, L from toe to toe: the radius is what that asks for. */
function sCurve(D: number, L: number): Lead {
  const R = (L * L + D * D) / (4 * D)
  return { D, R, theta: Math.asin(L / (2 * R)), arc: L / 2, off: D / 2, straight: 0, length: L }
}

/** The lead of a link between tracks D apart: a standard 1:9, or `length` from toe to toe, however
 *  tight that makes it (`R`). */
export function linkLead(D: number, length?: number): Lead {
  if (length !== undefined) return fitLead(D, length, LINK_RADIUS) ?? sCurve(D, length)
  const std = lead(D, 9, LINK_RADIUS)
  return std.straight >= 0 ? std : sCurve(D, Math.sqrt(D * (4 * LINK_RADIUS - D)))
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
