// Round things these shops are built from: closed drums, discs and swept tubes, all smooth shaded.
import * as T from 'three'
import type { Kit, Look, V } from './ctx.ts'

/** A flat round facing up, or down with `up` -1. */
export function disc(k: Kit, cx: number, cy: number, cz: number, r: number, segments: number, look: Look, up: 1 | -1 = 1) {
  const white = [k.b.white.x, k.b.white.y]
  const uv = look.uv ? [look.uv.x + look.uv.w / 2, look.uv.y + look.uv.h / 2] : white
  const n: V = [0, up, 0]
  const at = (i: number): V => [cx + Math.sin((i / segments) * Math.PI * 2) * r, cy, cz + Math.cos((i / segments) * Math.PI * 2) * r]
  const local = [0.5, 0.5, 1, 1]
  for (let i = 0; i < segments; i++) {
    const [a, b] = up > 0 ? [at(i), at(i + 1)] : [at(i + 1), at(i)]
    k.b.tri([[cx, cy, cz], a, b], [n, n, n], [uv, uv, uv], [local, local, local], look)
  }
}

/** A drum standing on `y0`, closed at both ends; `side` may carry a picture that goes `repeat` times round. */
export function drum(k: Kit, x: number, y0: number, z: number, r: number, h: number, side: Look, lid: Look, o: { segments?: number; repeat?: number; base?: number; under?: boolean } = {}) {
  const segments = o.segments ?? (k.near ? 20 : 8)
  k.b.lathe(x, y0, z, [[r, 0], [r, h]], segments, side, { repeat: o.repeat ?? 1, cap: lid, base: o.base ?? 0 })
  if (o.under) disc(k, x, y0, z, r, segments, lid, -1)
}

/** A round bar through `path`, `closed` into a ring or else capped at both ends. */
export function tube(k: Kit, path: V[], r: number, sides: number, look: Look, closed = false) {
  const pts = path.map((p) => new T.Vector3(...p))
  const n = pts.length
  const white = [k.b.white.x, k.b.white.y]
  const local = [0.5, 0.5, 1, 1]
  const tangent = (i: number) => {
    const a = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)]
    const c = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)]
    return c.clone().sub(a).normalize()
  }
  // one side direction carried along, so rings never twist against each other
  let side = new T.Vector3()
  const rings = pts.map((p, i) => {
    const t = tangent(i)
    if (i === 0) side.crossVectors(t, Math.abs(t.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize()
    else side = side.clone().addScaledVector(t, -side.dot(t)).normalize()
    const up = new T.Vector3().crossVectors(t, side).normalize()
    return Array.from({ length: sides }, (_, s) => {
      const a = (s / sides) * Math.PI * 2
      const out = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a))
      return { at: p.clone().addScaledVector(out, r).toArray() as V, n: out.toArray() as V }
    })
  })
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [p, q] = [rings[i], rings[(i + 1) % n]]
    for (let s = 0; s < sides; s++) {
      const t = (s + 1) % sides
      const c = [p[s], p[t], q[t], q[s]]
      for (const f of [[0, 1, 2], [0, 2, 3]]) k.b.tri(f.map((j) => c[j].at), f.map((j) => c[j].n), [white, white, white], [local, local, local], look)
    }
  }
  if (closed) return
  for (const [i, sign] of [[0, -1], [n - 1, 1]]) {
    const normal = tangent(i).multiplyScalar(sign).toArray() as V
    const mid = path[i]
    for (let s = 0; s < sides; s++) {
      const [a, b] = [rings[i][s].at, rings[i][(s + 1) % sides].at]
      k.b.tri(sign > 0 ? [mid, a, b] : [mid, b, a], [normal, normal, normal], [white, white, white], [local, local, local], look)
    }
  }
}

/** The points of a level or upright ring. */
export function ring(cx: number, cy: number, cz: number, r: number, count: number, upright: boolean, squash = 1): V[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2
    const [u, v] = [Math.cos(a) * r, Math.sin(a) * r * squash]
    return upright ? [cx + u, cy + v, cz] : [cx + u, cy, cz + v]
  })
}
