// Bends station geometry along the route, matching the guideway's swept ribbons: triangles are
// cut at the surveyed samples and every vertex is placed between the mitred frames there.
import * as T from 'three'
import { line6 } from './route.ts'

/** The kit's centre line, right of the surveyed track. */
const CENTRE = 2.15
/** Below this a whole mesh is turned rigidly instead of being cut up. */
const RIGID = 0.02

export type Frame = { x: number; z: number; dx: number; dz: number }

/** The line at a sample, with the direction halfway between the chords that meet there. */
export function mitred(s: number): Frame {
  const a = line6.frame(s - 0.01),
    b = line6.frame(s + 0.01)
  const length = Math.hypot(a.dirX + b.dirX, a.dirZ + b.dirZ)
  const f = line6.frame(s)
  return { x: f.x, z: f.z, dx: (a.dirX + b.dirX) / length, dz: (a.dirZ + b.dirZ) / length }
}

const knots = new Map<number, Frame>()
line6.onChange(() => knots.clear())
function knot(k: number) {
  let f = knots.get(k)
  if (!f) knots.set(k, (f = mitred(k * line6.step)))
  return f
}

/**
 * The frame at any chainage, straight between its two samples. A point u across from the track
 * is (x - dz u, z + dx u).
 */
export function frameAt(s: number): Frame {
  const k = Math.floor(s / line6.step),
    t = s / line6.step - k,
    a = knot(k),
    b = knot(k + 1)
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    dx: a.dx + (b.dx - a.dx) * t,
    dz: a.dz + (b.dz - a.dz) * t,
  }
}

type Mapper = (s: number) => Frame

/** A line geometry can be bent onto: frames are linear between samples `step` apart. */
export type BendLine = { step: number; frame(s: number): Frame }

/** A line from any frames, sampled once every `step` metres. */
export function knotted(at: (s: number) => Frame, step: number): BendLine {
  const cache = new Map<number, Frame>()
  const get = (k: number) => {
    let f = cache.get(k)
    if (!f) cache.set(k, (f = at(k * step)))
    return f
  }
  return {
    step,
    frame(s) {
      const k = Math.floor(s / step),
        t = s / step - k,
        a = get(k),
        b = get(k + 1)
      return {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        dx: a.dx + (b.dx - a.dx) * t,
        dz: a.dz + (b.dz - a.dz) * t,
      }
    },
  }
}

/** The surveyed route. */
const SURVEY: BendLine = {
  get step() {
    return line6.step
  },
  frame: frameAt,
}

/** Chainage to frame: the bent line, or a straight one where it strays too little to matter. */
function mapper(line: BendLine, from: number, to: number, u0: number, u1: number): { rigid: boolean; frame: Mapper } {
  const frameAt: Mapper = (s) => line.frame(s)
  const middle = (from + to) / 2,
    m = frameAt(middle),
    length = Math.hypot(m.dx, m.dz),
    dx = m.dx / length,
    dz = m.dz / length
  const straight: Mapper = (s) => ({ x: m.x + dx * (s - middle), z: m.z + dz * (s - middle), dx, dz })
  const stops = [from, to]
  for (let s = Math.ceil(from / line.step) * line.step; s < to; s += line.step) stops.push(s)
  const rigid = stops.every((s) => {
    const a = frameAt(s),
      b = straight(s)
    return [u0, u1].every((u) => Math.hypot(a.x - a.dz * u - b.x + b.dz * u, a.z + a.dx * u - b.z - b.dx * u) < RIGID)
  })
  return { rigid, frame: rigid ? straight : frameAt }
}

/** Cuts every triangle where it crosses a sample, so that it can follow the line. */
function slice(line: BendLine, g: T.BufferGeometry, chainage: (i: number) => number) {
  const names = Object.keys(g.attributes)
  const sizes = names.map((n) => g.attributes[n].itemSize)
  const data = names.map((n) => Array.from(g.attributes[n].array as ArrayLike<number>))
  // each keeps its kind of array: the bevel's angles are bytes read as fractions
  const kinds = names.map((n) => g.attributes[n] as T.BufferAttribute)
  const count = g.attributes.position.count
  const s: number[] = []
  for (let i = 0; i < count; i++) s.push(chainage(i))
  const cuts = new Map<string, number>()
  /** The vertex where the edge a-b meets sample k: one for both triangles that share the edge. */
  function cut(a: number, b: number, k: number) {
    if (a > b) [a, b] = [b, a]
    const key = a + ',' + b + ',' + k
    let at = cuts.get(key)
    if (at !== undefined) return at
    const plane = k * line.step,
      t = (plane - s[a]) / (s[b] - s[a])
    at = s.length
    s.push(plane)
    data.forEach((values, n) => {
      const size = sizes[n]
      for (let c = 0; c < size; c++) values.push(values[a * size + c] + (values[b * size + c] - values[a * size + c]) * t)
    })
    cuts.set(key, at)
    return at
  }
  const source = g.index!,
    index: number[] = []
  const fan = (poly: number[]) => {
    for (let i = 1; i < poly.length - 1; i++) index.push(poly[0], poly[i], poly[i + 1])
  }
  const EPS = 1e-4
  for (let i = 0; i < source.count; i += 3) {
    let poly = [source.getX(i), source.getX(i + 1), source.getX(i + 2)]
    const lo = Math.min(s[poly[0]], s[poly[1]], s[poly[2]]),
      hi = Math.max(s[poly[0]], s[poly[1]], s[poly[2]])
    for (let k = Math.floor((lo + EPS) / line.step) + 1; k * line.step < hi - EPS; k++) {
      const plane = k * line.step,
        below: number[] = [],
        above: number[] = []
      for (let e = 0; e < poly.length; e++) {
        const a = poly[e],
          b = poly[(e + 1) % poly.length],
          da = s[a] - plane,
          db = s[b] - plane
        if (da <= EPS) below.push(a)
        if (da >= -EPS) above.push(a)
        if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) {
          const v = cut(a, b, k)
          below.push(v)
          above.push(v)
        }
      }
      fan(below)
      poly = above
    }
    fan(poly)
  }
  const out = new T.BufferGeometry()
  names.forEach((n, i) => {
    const Kind = kinds[i].array.constructor as new (values: ArrayLike<number>) => T.TypedArray
    const values = Kind === (Float32Array as unknown) ? data[i] : data[i].map(Math.round)
    out.setAttribute(n, new T.BufferAttribute(new Kind(values), sizes[i], kinds[i].normalized))
  })
  out.setIndex(s.length > 65535 ? new T.Uint32BufferAttribute(index, 1) : new T.Uint16BufferAttribute(index, 1))
  return { geometry: out, chainage: s }
}

/**
 * Lays station-space geometry of the station at chainage `at` onto the route, relative to
 * `origin`. Returns new geometry, or the one passed in where the line is straight enough.
 * Optional `step` coarsens the bend slicing on far LODs so long boxes do not explode into slivers.
 */
export function bendGeometry(g: T.BufferGeometry, at: number, origin: T.Vector3, step?: number) {
  const line = step && step > SURVEY.step ? knotted(frameAt, step) : SURVEY
  return bendAlong(g, line, (z) => at - 60 - z, (x) => x + CENTRE, origin)
}

/** The same onto any line: `sOf` gives the chainage of a local z, `uOf` the distance across of a local x. */
export function bendAlong(g: T.BufferGeometry, line: BendLine, sOf: (z: number) => number, uOf: (x: number) => number, origin: T.Vector3) {
  const p = g.attributes.position
  let from = Infinity,
    to = -Infinity,
    u0 = Infinity,
    u1 = -Infinity
  for (let i = 0; i < p.count; i++) {
    const s = sOf(p.getZ(i)),
      u = uOf(p.getX(i))
    from = Math.min(from, s)
    to = Math.max(to, s)
    u0 = Math.min(u0, u)
    u1 = Math.max(u1, u)
  }
  const { rigid, frame } = mapper(line, from, to, u0, u1)
  let out = g,
    chainage: number[] | undefined
  if (!rigid) ({ geometry: out, chainage } = slice(line, g, (i) => sOf(p.getZ(i))))
  const position = out.attributes.position,
    normal = out.attributes.normal
  for (let i = 0; i < position.count; i++) {
    const s = chainage ? chainage[i] : sOf(position.getZ(i)),
      u = uOf(position.getX(i)),
      f = frame(s)
    position.setXYZ(i, f.x - f.dz * u - origin.x, position.getY(i) - origin.y, f.z + f.dx * u - origin.z)
    const length = Math.hypot(f.dx, f.dz),
      dx = f.dx / length,
      dz = f.dz / length,
      nx = normal.getX(i),
      ny = normal.getY(i),
      nz = normal.getZ(i)
    const x = -nx * dz - nz * dx,
      z = nx * dx - nz * dz,
      size = Math.hypot(x, ny, z) || 1
    normal.setXYZ(i, x / size, ny / size, z / size)
  }
  if (out !== g) g.dispose()
  position.needsUpdate = normal.needsUpdate = true
  out.boundingBox = null
  out.computeBoundingSphere()
  return out
}

/** Moving parts keep their own coordinates; only the frame each one stands on is moved. */
export function bendMoving(g: T.BufferGeometry, at: number, origin: T.Vector3) {
  return bendMovingAlong(g, SURVEY, (z) => at - 60 - z, (x) => x + CENTRE, origin)
}

/** The same onto any line (bendAlong). */
export function bendMovingAlong(g: T.BufferGeometry, line: BendLine, sOf: (z: number) => number, uOf: (x: number) => number, origin: T.Vector3) {
  const b = g.attributes.aMoveB
  for (let i = 0; i < b.count; i++) {
    const f = line.frame(sOf(b.getZ(i))),
      u = uOf(b.getX(i))
    b.setXYZW(
      i,
      f.x - f.dz * u - origin.x,
      b.getY(i) - origin.y,
      f.z + f.dx * u - origin.z,
      b.getW(i) + Math.atan2(-f.dx, -f.dz),
    )
  }
  b.needsUpdate = true
  return g
}
