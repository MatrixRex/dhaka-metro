// The street chicken grill: a steel cabinet on legs, open to the street here since its glass is not drawn, with
// three spits of chickens turning before the glowing elements.
import { KIND } from '../material.ts'
import { jitter, type Kit, type Look, type V } from './ctx.ts'

/** How wide and deep it stands, in metres. */
export const GRILL = { w: 0.98, d: 0.48 }

/**
 * A bird trussed along the spit: a plump six-sided spindle and its two drumsticks. It is lumpy and lopsided enough
 * that its turning shows. `roll` is how far round it starts.
 */
function bird(k: Kit, x: number, y: number, z: number, long: number, r: number, roll: number, skin: number) {
  const { b, sub } = k
  const around = 6
  /** [along the spit, of its length; thickness, of `r`] */
  const rings: [number, number][] = [[-0.46, 0.34], [-0.3, 0.92], [0.06, 1], [0.3, 0.66], [0.42, 0.3]]
  const angle = (j: number) => roll + (j / around) * Math.PI * 2
  // the breast side stands out further than the back
  const swell = (j: number) => [1.14, 1.04, 0.86, 0.76, 0.86, 1.04][j % around]
  const at = (i: number, j: number): V => {
    const [along, thick] = rings[i]
    const out = r * thick * swell(j)
    return [x + along * long, y + Math.cos(angle(j)) * out, z + Math.sin(angle(j)) * out]
  }
  const normal = (i: number, j: number): V => {
    const [a, c] = [rings[Math.max(0, i - 1)], rings[Math.min(rings.length - 1, i + 1)]]
    const slope = ((c[1] - a[1]) * r) / ((c[0] - a[0]) * long)
    const l = Math.hypot(1, slope)
    return [-slope / l, Math.cos(angle(j)) / l, Math.sin(angle(j)) / l]
  }
  const rect = sub(`chicken${skin % 3}`, 0.3, 0.27, 0.72, 0.73)
  const part = (u0: number, v0: number, u1: number, v1: number) => ({ x: rect.x + rect.w * u0, y: rect.y + rect.h * v0, w: rect.w * (u1 - u0), h: rect.h * (v1 - v0) })
  const look = (uv: ReturnType<typeof part>, colour = '#d8c0a4'): Look => ({ kind: KIND.art, uv, lit: 0.6, colour })
  for (let i = 0; i + 1 < rings.length; i++)
    for (let j = 0; j < around; j++)
      b.quad(at(i, j + 1), at(i + 1, j + 1), at(i + 1, j), at(i, j), look(part(i / 4, j / around, (i + 1) / 4, (j + 1) / around)), [normal(i, j + 1), normal(i + 1, j + 1), normal(i + 1, j), normal(i, j)])
  // both ends closed about the spit
  const uv = [rect.x + rect.w / 2, rect.y + rect.h / 2]
  const local = [0, 0, 1, 1]
  for (const [i, side] of [[0, -1], [rings.length - 1, 1]] as const) {
    const n: V = [side, 0, 0]
    const mid: V = [x + rings[i][0] * long, y, z]
    for (let j = 0; j < around; j++) {
      const p: V[] = side < 0 ? [mid, at(i, j + 1), at(i, j)] : [mid, at(i, j), at(i, j + 1)]
      b.tri(p, [n, n, n], [uv, uv, uv], [local, local, local], look(rect, '#a98a6c'))
    }
  }
  // the drumsticks, lying back along the body and tied together at one end: fat at the thigh, blunt at the knuckle
  for (const turn of [-0.75, 0.75]) {
    const roll2 = roll + turn
    /** a three-sided ring round the leg's line, `out` from the spit and `along` it */
    const ring = (along: number, out: number, thick: number, j: number): V => {
      const t = (j / 3) * Math.PI * 2
      const [p, q] = [Math.cos(t) * thick, Math.sin(t) * thick]
      return [x + long * along, y + Math.cos(roll2) * (out + p) - Math.sin(roll2) * q, z + Math.sin(roll2) * (out + p) + Math.cos(roll2) * q]
    }
    const parts: [number, number, number][] = [[-0.02, r * 0.74, r * 0.5], [0.3, r * 0.94, r * 0.4], [0.5, r * 0.46, r * 0.17]]
    for (let i = 0; i + 1 < parts.length; i++)
      for (let j = 0; j < 3; j++) {
        const [p0, p1, p2, p3] = [ring(...parts[i], j + 1), ring(...parts[i + 1], j + 1), ring(...parts[i + 1], j), ring(...parts[i], j)]
        b.quad(p0, p1, p2, p3, look(part(j / 3, 0.2, (j + 1) / 3, 0.8), i ? '#b4845a' : '#cfae8c'))
      }
    const knuckle: V[] = [0, 1, 2].map((j) => ring(...parts[parts.length - 1], j))
    b.tri(knuckle, outward(knuckle[0], knuckle[1], knuckle[2]), [uv, uv, uv], [local, local, local], look(rect, '#8e6a4a'))
  }
}

/** A flat triangle's own normal, three times over. */
function outward(a: V, b: V, c: V): V[] {
  const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const l = Math.hypot(...n) || 1
  const out: V = [n[0] / l, n[1] / l, n[2] / l]
  return [out, out, out]
}

export function grillMachine(k: Kit, o: { x0: number; z0: number; floor: number; seed: number }) {
  const { b, near, pic, sub, cut } = k
  const { x0, z0, floor } = o
  const [x1, z1] = [x0 + GRILL.w, z0 + GRILL.d]
  const [foot, top] = [floor + 0.46, floor + 1.36]
  const steel = (colour: string) => pic(sub('case_alu', 0, 0.3, 1, 0.7), { lit: 0.55, colour })
  const t = 0.035

  // the stand
  for (const x of [x0, x1 - t]) for (const z of near ? [z0, z1 - t] : [z1 - t]) b.box(x, x + t, floor, foot, z, z + t, steel('#83868a'), near ? ['front', 'left', 'right'] : ['front'])
  if (near) b.box(x0, x1, floor + 0.14, floor + 0.17, z0, z1, steel('#77797c'), ['front', 'top'])
  // the firebox under the spits
  b.box(x0, x1, foot, foot + 0.13, z0, z1, steel('#a4a6a6'), ['front', 'left', 'right', 'top'])
  // behind them, dark and sooty, with the elements glowing
  b.card(x0, x1, foot + 0.13, top, z0 + 0.02, pic(sub('case_alu', 0.1, 0.2, 0.9, 0.8), { lit: 0.25, colour: '#3c332c' }))
  const glow: Look = { kind: KIND.lamp, colour: '#d8561c' }
  for (const f of near ? [0.24, 0.52, 0.8] : [0.52]) {
    const y = foot + 0.13 + (top - foot - 0.13) * f
    b.card(x0 + 0.08, x1 - 0.08, y, y + 0.022, z0 + 0.03, glow)
  }
  // the sides, and a deep roof with a red lip
  b.box(x0, x0 + t, foot + 0.13, top, z0, z1, steel('#9a9c9e'), ['front', 'left', 'right'])
  b.box(x1 - t, x1, foot + 0.13, top, z0, z1, steel('#9a9c9e'), ['front', 'left', 'right'])
  b.box(x0, x1, top, top + 0.09, z0, z1, steel('#b4b6b6'), ['left', 'right', 'top', 'bottom'])
  b.card(x0, x1, top, top + 0.09, z1, { colour: '#8c2a20', lit: 0.5 })

  // three spits, three birds on each, no two alike or turned alike
  const inner = x1 - x0 - t * 2
  for (let row = 0; row < 3; row++) {
    const y = foot + 0.25 + row * 0.24
    const z = z0 + GRILL.d * 0.55
    if (near) b.box(x0 + t, x1 - t, y - 0.006, y + 0.006, z - 0.006, z + 0.006, steel('#c8caca'), ['front', 'top'])
    for (let i = 0; i < 3; i++) {
      const n = row * 3 + i
      const cx = x0 + t + (inner / 3) * (i + 0.5)
      const skin = Math.abs(Math.floor(jitter(o.seed, n) * 30))
      if (near) {
        b.spinning(y, z, () => bird(k, cx, y, z, inner / 3 - 0.07, 0.086 + jitter(o.seed + 2, n) * 0.006, jitter(o.seed + 1, n) * Math.PI, skin))
      } else {
        // too far to see it turn: its picture will do
        const rect = sub(`chicken${skin % 3}`)
        const w = (inner / 3) * 0.94
        b.card(cx - w / 2, cx + w / 2, y - 0.085, y + 0.085, z, { ...cut(rect), lit: 0.6, colour: '#d5bfa4' })
      }
    }
  }
}
