// What a biryani house puts out: huge pots wrapped in red cloth on a cloth-covered table, under a blue tarp held up
// by bamboo that stands on the ground. Also the plastic bin beside it and the water drum inside.
import * as T from 'three'
import { KIND } from '../material.ts'
import { type Kit, type Look, type V } from './ctx.ts'

/** A round pole from `a` to `c`, smooth shaded, the bamboo picture running up it. */
export function pole(k: Kit, a: V, c: V, radius: number) {
  const { b, near, sub, pic } = k
  const d = new T.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])
  const long = d.length()
  d.normalize()
  const s = new T.Vector3().crossVectors(d, Math.abs(d.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize()
  const u = new T.Vector3().crossVectors(s, d)
  const sides = near ? 6 : 3
  // one length of the picture to 1.3 m, so the nodes keep their spacing on any pole
  const lengths = near ? Math.max(1, Math.round(long / 1.3)) : 1
  const around = (i: number): V => {
    const angle = (i / sides) * Math.PI * 2
    return [s.x * Math.cos(angle) + u.x * Math.sin(angle), s.y * Math.cos(angle) + u.y * Math.sin(angle), s.z * Math.cos(angle) + u.z * Math.sin(angle)]
  }
  const at = (n: V, t: number): V => [a[0] + d.x * long * t + n[0] * radius, a[1] + d.y * long * t + n[1] * radius, a[2] + d.z * long * t + n[2] * radius]
  for (let l = 0; l < lengths; l++)
    for (let i = 0; i < sides; i++) {
      const [p, q] = [around(i), around(i + 1)]
      const [from, to] = [l / lengths, (l + 1) / lengths]
      const look = pic(sub('bamboo', i / sides, 0, (i + 1) / sides, 1), { lit: 0.4, colour: '#b4a489' })
      b.quad(at(q, from), at(p, from), at(p, to), at(q, to), look, [q, p, p, q])
    }
}

/**
 * A tarpaulin from the wall out to its lip, held at each of `poles` and sagging between, with a short flap off the front.
 * One picture covers the whole of it once, its folds drawn for where it is tied; the shading is smooth.
 */
export function tarpAwning(k: Kit, o: { x0: number; x1: number; wallY: number; lipY: number; out: number; poles: number[]; tint?: string }) {
  const { b, near, sub, pic } = k
  const { x0, x1, wallY, lipY, out } = o
  const spans = o.poles.length - 1
  const per = near ? Math.ceil(16 / spans) : 2
  const rows = near ? 4 : 1
  const sag = 0.11
  // how far below the straight line from pole to pole: level at each pole as well, so the sheet has no ridge there
  const hang = (x: number) => {
    let i = 0
    while (i < spans - 1 && x > o.poles[i + 1]) i++
    const t = Math.min(1, Math.max(0, (x - o.poles[i]) / (o.poles[i + 1] - o.poles[i])))
    return Math.sin(t * Math.PI) ** 2
  }
  // `v` 0 at the wall, 1 at the lip; the wall edge hangs straight
  const at = (x: number, v: number, drop = 0): V => [x, wallY + (lipY - wallY) * v - sag * hang(x) * v - 0.03 * Math.sin(v * Math.PI) - drop, out * v]
  // the surface's own normal at a point, the same for every quad that meets there
  const normal = (x: number, v: number, up = 1): V => {
    const e = 0.004
    const [p, q, r, t] = [at(x - e, v), at(x + e, v), at(x, v - e), at(x, v + e)]
    const n = new T.Vector3(t[0] - r[0], t[1] - r[1], t[2] - r[2]).cross(new T.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2])).normalize().multiplyScalar(up)
    return [n.x, n.y, n.z]
  }
  const xs: number[] = []
  for (let i = 0; i < spans; i++) for (let j = 0; j < per; j++) xs.push(o.poles[i] + ((o.poles[i + 1] - o.poles[i]) * j) / per)
  xs.push(o.poles[spans])
  xs[0] = x0
  xs[xs.length - 1] = x1
  const colour = o.tint ?? '#a9b0bc'
  // the picture's lowest part is its hem, which is the flap
  const hem = 0.93
  const u = (x: number) => (x - x0) / (x1 - x0)
  for (let i = 0; i + 1 < xs.length; i++) {
    const [a, c] = [xs[i], xs[i + 1]]
    for (let r = 0; r < rows; r++) {
      const [v0, v1] = [r / rows, (r + 1) / rows]
      // the tile is the same span of the picture counted from its foot, for the relief map
      const look: Look = { ...pic(sub('awning_tarp', u(a), v0 * hem, u(c), v1 * hem), { lit: 0.4 }), kind: KIND.cloth, colour, tile: [u(a), 1 - v1 * hem, u(c), 1 - v0 * hem] }
      b.quad(at(a, v1), at(c, v1), at(c, v0), at(a, v0), look, [normal(a, v1), normal(c, v1), normal(c, v0), normal(a, v0)])
      // the underside is in its own shade
      b.quad(at(a, v0, 0.012), at(c, v0, 0.012), at(c, v1, 0.012), at(a, v1, 0.012), { ...look, lit: 0.8, colour: '#8a93a0' }, [normal(a, v0, -1), normal(c, v0, -1), normal(c, v1, -1), normal(a, v1, -1)])
    }
    b.quad(at(a, 1, 0.09), at(c, 1, 0.09), at(c, 1), at(a, 1), { ...pic(sub('awning_tarp', u(a), hem, u(c), 1), { lit: 0.4 }), kind: KIND.cloth, colour, tile: [u(a), 0, u(c), 1 - hem] })
  }
}

/**
 * A piece of cloth, or anything turned, as one smooth mesh. `point(u, t)` is its surface, `u` along it and `t` from its hem (0) up.
 * The picture repeats `repeats` times along it, every other one mirrored, so no join shows; `light` darkens folds.
 */
function drapery(k: Kit, columns: number, rows: number[], repeats: number, point: (u: number, t: number) => V, light: (u: number, t: number) => number, look: Look, picture = 'red_cloth') {
  const { b, sub, pic } = k
  const normal = (u: number, t: number): V => {
    const e = 0.004
    const [p, q] = [point(u - e, t), point(u + e, t)]
    const [r, s] = [point(u, Math.max(0, t - e)), point(u, Math.min(1, t + e))]
    const n = new T.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).cross(new T.Vector3(s[0] - r[0], s[1] - r[1], s[2] - r[2])).normalize()
    // at a point the surface closes to, straight up
    return n.lengthSq() ? [n.x, n.y, n.z] : [0, 1, 0]
  }
  const per = columns / repeats
  for (let i = 0; i < columns; i++) {
    const [u0, u1] = [i / columns, (i + 1) / columns]
    const odd = Math.floor(i / per) % 2 === 1
    const across = (f: number) => (odd ? 1 - f : f) * 0.9 + 0.05
    const [f0, f1] = [across((i % per) / per), across(((i % per) + 1) / per)]
    for (let j = 0; j + 1 < rows.length; j++) {
      const [t0, t1] = [rows[j], rows[j + 1]]
      const uv = sub(picture, f0, 0.95 - 0.9 * t1, f1, 0.95 - 0.9 * t0)
      b.quad(point(u0, t0), point(u1, t0), point(u1, t1), point(u0, t1), { ...pic(uv, look), shade: [light(u0, t0), light(u1, t0), light(u1, t1), light(u0, t1)] }, [normal(u0, t0), normal(u1, t0), normal(u1, t1), normal(u0, t1)])
    }
  }
}

/** A huge dekchi, red cloth hanging round it from the neck to what it stands on, under a wide aluminium lid. */
export function dekchi(k: Kit, x: number, y: number, z: number, r: number, turn: number) {
  const { near } = k
  const h = r * 1.05
  // [height, radius, how deep its folds are], the hem first: it falls outside the belly and never tucks under it
  const fall: [number, number, number][] = [[0, 1.015, 0.05], [0.18, 0.995, 0.032], [0.45, 1, 0.012], [0.7, 0.95, 0], [0.88, 0.83, 0], [1, 0.755, 0]]
  const at = (t: number) => {
    let i = 0
    while (i < fall.length - 2 && t > fall[i + 1][0]) i++
    const f = (t - fall[i][0]) / (fall[i + 1][0] - fall[i][0])
    return [fall[i][1] + (fall[i + 1][1] - fall[i][1]) * f, fall[i][2] + (fall[i + 1][2] - fall[i][2]) * f]
  }
  // whole numbers of waves round, so the folds close on themselves
  const fold = (u: number) => 0.65 * Math.sin((u * 7 + turn) * Math.PI * 2) + 0.35 * Math.sin((u * 3 + turn * 5) * Math.PI * 2)
  const point = (u: number, t: number): V => {
    const [wide, deep] = at(t)
    const angle = (u + turn) * Math.PI * 2
    const radius = r * (wide + deep * fold(u))
    return [x + Math.sin(angle) * radius, y + h * t, z + Math.cos(angle) * radius]
  }
  const light = (u: number, t: number) => (1 - 0.3 * Math.max(0, -fold(u)) * (1 - t)) * (t < 0.1 ? 0.75 : 1)
  drapery(k, near ? 24 : 8, near ? fall.map((f) => f[0]) : [0, 0.45, 1], near ? 4 : 2, point, light, { lit: 0.5, colour: '#cbbfbc' })
  lid(k, x, y + h - 0.004, z, r)
}

/** The wide aluminium lid: the neck under it, a rounded rim and a slightly raised middle. */
function lid(k: Kit, x: number, y: number, z: number, r: number) {
  const { b, near, sub, pic } = k
  // [radius, height], from the neck up to where the flat of the lid begins
  const profile: [number, number][] = near
    ? [[0.74, 0], [0.745, 0.04], [0.91, 0.046], [0.955, 0.054], [0.965, 0.065], [0.945, 0.076], [0.82, 0.081], [0.78, 0.09], [0.73, 0.099]]
    : [[0.74, 0], [0.96, 0.055], [0.73, 0.099]]
  const rows = profile.map((_, i) => i / (profile.length - 1))
  const columns = near ? 24 : 8
  const point = (u: number, t: number): V => {
    const at = t * (profile.length - 1)
    const i = Math.min(profile.length - 2, Math.max(0, Math.floor(at)))
    const f = at - i
    const radius = r * (profile[i][0] + (profile[i + 1][0] - profile[i][0]) * f)
    const angle = u * Math.PI * 2
    return [x + Math.sin(angle) * radius, y + profile[i][1] + (profile[i + 1][1] - profile[i][1]) * f, z + Math.cos(angle) * radius]
  }
  drapery(k, columns, rows, 4, point, (_, t) => (t < 0.2 ? 0.7 : 1), { lit: 0.6, colour: '#d2d4d4' }, 'case_alu')
  // the flat of it takes one patch of the metal laid straight across, so nothing pinches at the middle
  const look = pic(sub('case_alu'), { lit: 0.8, colour: '#e6e8e8' })
  const rect = sub('case_alu', 0.03, 0.08, 0.37, 0.72)
  const top = profile[profile.length - 1]
  const middle: V = [x, y + top[1] + 0.006, z]
  const uv = (p: V) => [rect.x + rect.w * (0.5 + (p[0] - x) / (2 * r)), rect.y + rect.h * (0.5 + (p[2] - z) / (2 * r))]
  const flat = [0, 0, 1, 1]
  const up: V = [0, 1, 0]
  for (let i = 0; i < columns; i++) {
    const corners = [middle, point(i / columns, 1), point((i + 1) / columns, 1)]
    b.tri(corners, [up, up, up], corners.map(uv), [flat, flat, flat], look)
  }
}

/** A table under a red cloth that hangs to the floor in folds, round its front and both ends. */
export function clothTable(k: Kit, o: { x0: number; x1: number; z0: number; z1: number; top: number }) {
  const { b, near, sub, pic } = k
  const { x0, x1, z0, z1, top } = o
  // the way round the table: back along the left end, the front, back along the right end; corners rounded
  const round = 0.13
  // the radius the cloth turns over the table's edge with, and how far up the drape that turn begins
  const edge = 0.05
  const turn = 0.88
  const depth = z1 - z0 - round
  const width = x1 - x0 - round * 2
  const corner = (Math.PI / 2) * round
  const length = depth * 2 + width + corner * 2
  /** where `s` metres along is, and which way is out: [x, z, outX, outZ] */
  const path = (s: number): [number, number, number, number] => {
    if (s <= depth) return [x0, z0 + s, -1, 0]
    s -= depth
    if (s <= corner) {
      const a = s / round
      return [x0 + round - Math.cos(a) * round, z1 - round + Math.sin(a) * round, -Math.cos(a), Math.sin(a)]
    }
    s -= corner
    if (s <= width) return [x0 + round + s, z1, 0, 1]
    s -= width
    if (s <= corner) {
      const a = s / round
      return [x1 - round + Math.sin(a) * round, z1 - round + Math.cos(a) * round, Math.sin(a), Math.cos(a)]
    }
    return [x1, z1 - round - (s - corner), 1, 0]
  }
  const fold = (u: number) => {
    const s = u * length
    return 0.65 * Math.sin((s / 0.25) * Math.PI * 2) + 0.35 * Math.sin((s / 0.61) * Math.PI * 2 + 2)
  }
  const point = (u: number, t: number): V => {
    const [px, pz, nx, nz] = path(Math.min(length, Math.max(0, u * length)))
    // above `turn` a quarter circle over the edge; below it folds, spreading where they meet the floor
    const f = Math.min(1, t / turn)
    const over = (Math.max(0, t - turn) / (1 - turn)) * (Math.PI / 2)
    const out = (1 - f) * (0.015 + 0.028 * fold(u)) + 0.03 * Math.max(0, 1 - f * 7) - (1 - Math.cos(over)) * edge
    return [px + nx * out, t < turn ? 0.004 + (top - edge - 0.004) * f : top - edge + Math.sin(over) * edge, pz + nz * out]
  }
  const light = (u: number, t: number) => (1 - 0.35 * Math.max(0, -fold(u)) * (1 - t)) * (t < 0.05 ? 0.7 : 1)
  const columns = near ? 48 : 8
  drapery(k, columns, near ? [0, 0.13, 0.5, turn, 0.94, 1] : [0, turn, 1], near ? 4 : 2, point, light, { lit: 0.4, colour: '#9c8c8a' })
  // the top, filled out to where the cloth turns over, darker toward the back
  const look = pic(sub('red_cloth'), { lit: 0.4, colour: '#9c8c8a' })
  const rect = sub('red_cloth', 0.05, 0.05, 0.95, 0.95)
  const middle: V = [(x0 + x1) / 2, top, z0]
  const uv = (p: V) => [rect.x + (rect.w * (p[0] - x0)) / (x1 - x0), rect.y + (rect.h * (p[2] - z0)) / (z1 - z0)]
  const flat = [0, 0, 1, 1]
  const up: V = [0, 1, 0]
  for (let i = 0; i < columns; i++) {
    const corners = [middle, point(i / columns, 1), point((i + 1) / columns, 1)]
    b.tri(corners, [up, up, up], corners.map(uv), [flat, flat, flat], look, undefined, corners.map((p) => 0.55 + (0.45 * (p[2] - z0)) / (z1 - z0)))
  }
}

/** A tapered plastic bin with a rim, dark inside. */
export function plasticBin(k: Kit, x: number, y: number, z: number, r: number, h: number, colour: string) {
  const { b, near } = k
  const sides = near ? 12 : 6
  const body: Look = { colour, lit: 0.45 }
  b.lathe(x, y, z, [[r * 0.78, 0], [r * 0.97, h * 0.9]], sides, body, { open: true, soft: true })
  b.lathe(x, y + h * 0.9, z, [[r * 1.07, 0], [r * 1.07, h * 0.1]], sides, body, { cap: { colour: '#1d241f', lit: 0.3 } })
}

/** The big plastic drum of drinking water, on a low stand. */
export function waterDrum(k: Kit, x: number, y: number, z: number, r: number, extra: Look) {
  const { b, near, block } = k
  const sides = near ? 12 : 6
  const blue: Look = { ...extra, colour: '#1f4f96' }
  const h = r * 3.1
  if (near) block(x - r, x + r, y, y + 0.22, z - r, z + r, 'timber', '#6f5a49', extra, 'flrt')
  b.lathe(x, y + 0.22, z, [[r * 0.9, 0], [r, h * 0.08], [r, h * 0.9], [r * 0.82, h]], sides, blue, { soft: true, cap: { ...blue, colour: '#173a70' } })
  if (near) for (const f of [0.3, 0.68]) b.lathe(x, y + 0.22 + h * f, z, [[r * 1.04, 0], [r * 1.04, 0.025]], sides, blue, { open: true })
}
