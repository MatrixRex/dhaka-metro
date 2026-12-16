// The viaduct, track and overhead line, and the mapping from straight-line layout
// coordinates (x across the line, z = -chainage) onto the surveyed route.
import * as T from 'three'
import { line6 } from './route'
import { tiledBox } from './materials'
import { stations } from './sim'

const identity = new T.Matrix4()
const box = new T.BoxGeometry(),
  cyl = new T.CylinderGeometry(0.5, 0.5, 1, 12)

export function bend(x: number, z: number) {
  const f = line6.frame(-z)
  return { x: f.x - f.dirZ * x, z: f.z + f.dirX * x, heading: f.heading }
}

const CELL = 64
let cells: Map<string, number[][]> | undefined
/** True when no part of the line comes within the given distance of a world position. */
export function clearOfTrack(x: number, z: number, distance: number) {
  if (!cells) {
    cells = new Map()
    for (let s = line6.start; s <= line6.length; s += line6.step) {
      const f = line6.frame(s)
      const key = Math.floor(f.x / CELL) + ',' + Math.floor(f.z / CELL)
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key)!.push([f.x, f.z])
    }
  }
  const reach = Math.ceil(distance / CELL)
  for (let i = -reach; i <= reach; i++)
    for (let j = -reach; j <= reach; j++)
      for (const [px, pz] of cells.get(Math.floor(x / CELL) + i + ',' + (Math.floor(z / CELL) + j)) ?? [])
        if (Math.hypot(px - x, pz - z) < distance) return false
  return true
}

/** A rectangular section swept along the line: u across from the southbound track, y up. */
function ribbon(from: number, to: number, u0: number, u1: number, y0: number, y1: number, origin: T.Vector3) {
  const stops = [from]
  for (let s = (Math.floor(from / line6.step) + 1) * line6.step; s < to; s += line6.step) stops.push(s)
  stops.push(to)
  // Mitre the joints between the surveyed chords.
  const frames = stops.map((s) => {
    const a = line6.frame(s - 0.01),
      b = line6.frame(s + 0.01)
    const length = Math.hypot(a.dirX + b.dirX, a.dirZ + b.dirZ)
    const f = line6.frame(s)
    return { s, x: f.x - origin.x, z: f.z - origin.z, dx: (a.dirX + b.dirX) / length, dz: (a.dirZ + b.dirZ) / length }
  })
  const section = [
    [u0, y1],
    [u1, y1],
    [u1, y0],
    [u0, y0],
  ]
  const position: number[] = [],
    uv: number[] = [],
    index: number[] = []
  function vertex(i: number, k: number, along: number, across: number) {
    const { x, z, dx, dz } = frames[i],
      [u, y] = section[k % 4]
    position.push(x - dz * u, y, z + dx * u)
    uv.push(along, across)
    return position.length / 3 - 1
  }
  for (let k = 0; k < 4; k++) {
    const width = k % 2 ? y1 - y0 : u1 - u0
    const base = position.length / 3
    frames.forEach((f, i) => {
      vertex(i, k, f.s, 0)
      vertex(i, k + 1, f.s, width)
    })
    for (let i = 0; i < frames.length - 1; i++) {
      const a = base + i * 2
      index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
  }
  for (const [i, order] of [
    [0, [0, 3, 2, 0, 2, 1]],
    [frames.length - 1, [0, 1, 2, 0, 2, 3]],
  ] as const) {
    const corners = section.map(([u, y], k) => vertex(i, k, u, y))
    index.push(...order.map((k) => corners[k]))
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

export type Builder = {
  origin: T.Vector3
  push(m: T.Material, g: T.BufferGeometry, matrix: T.Matrix4, color: string): void
  add(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    m?: T.Material,
    g?: T.BufferGeometry,
  ): void
  beam(a: number[], b: number[], w: number, d: number, color: string): void
}

const cement = '#e4dfd2',
  metal = '#687781'

/** One slice of the viaduct between two chainages. */
export function* guideway(
  b: Builder,
  from: number,
  to: number,
  { concrete, trackBed, paint }: { concrete: T.Material; trackBed: T.Material; paint: T.Material },
) {
  const sweep = (
    u0: number,
    u1: number,
    y0: number,
    y1: number,
    color: string,
    m = paint,
    a = from,
    z = to,
  ) => b.push(m, ribbon(a, z, u0, u1, y0, y1, b.origin), identity, color)
  const centred = (u: number, y: number, w: number, h: number, color: string, m = paint, a = from, z = to) =>
    sweep(u - w / 2, u + w / 2, y - h / 2, y + h / 2, color, m, a, z)
  // Stations bring their own platform edges, so the parapet stops short of them.
  let open = [[from, to]]
  for (const { at } of stations) {
    const a = at - 134,
      z = at + 14
    open = open.flatMap(([p, q]) =>
      [
        [p, Math.min(q, a)],
        [Math.max(p, z), q],
      ].filter(([p, q]) => q - p > 0.1),
    )
  }
  centred(2.15, -1.06, 10.25, 1.04, cement, concrete)
  centred(2.15, -2, 7.9, 0.99, '#b6b5ad', concrete)
  for (const s of [-1, 1]) {
    const u = 2.15 + s * 4.92
    for (const [p, q] of open) {
      centred(u, -0.02, 0.33, 1.14, cement, concrete, p, q)
      centred(u, 0.56, 0.37, 0.09, '#d3d0c6', concrete, p, q)
      centred(u - s * 0.204, 0.15, 0.082, 0.16, metal, paint, p, q)
    }
  }
  yield
  for (const x of [0, 4.3]) {
    centred(x, -0.41, 2.72, 0.31, '#dfdfdf', trackBed)
    for (const s of [-1, 1]) {
      const u = x + s * 0.7175
      centred(u, -0.102, 0.082, 0.16, '#724936')
      centred(u, -0.168, 0.153, 0.028, '#704d3c')
      centred(u, -0.025, 0.078, 0.05, '#b7b5ab')
    }
    centred(x, 5.25, 0.024, 0.024, '#443d33')
    centred(x, 5.87, 0.019, 0.023, '#383738')
  }
  yield
  for (let s = from; s < to; s += 0.75) {
    for (const x of [0, 4.3])
      for (const side of [-1, 1]) {
        const u = x + side * 0.7175
        b.add(u, -0.232, -s, 0.57, 0.106, 0.28, '#746c60')
        b.add(u, -0.178, -s, 0.31, 0.05, 0.17, '#392e25')
      }
    if (s % 24 === 0) yield
  }
  for (let s = Math.ceil(from / 6) * 6; s < to; s += 6)
    for (const x of [0, 4.3]) b.add(x, 5.56, -s, 0.018, 0.62, 0.014, '#413c35')
  for (let s = Math.ceil(from / 30) * 30; s < to; s += 30) {
    b.add(2.15, -8.9, -s, 2.5, 12, 2.2, cement, concrete, tiledBox(2.5, 12, 2.2))
    b.add(2.15, -2.93, -s, 7.25, 0.9, 2.8, cement, concrete, tiledBox(7.25, 0.9, 2.8))
    for (const side of [-1, 1])
      b.beam([2.15 + side * 0.69, -5.4, -s], [2.15 + side * 2.93, -3.1, -s], 1.4, 2.1, '#a3a096')
  }
  // A centre mast leaves the train flank visible from the tracking camera.
  for (let s = Math.ceil(from / 48) * 48; s < to; s += 48) {
    const z = -s
    b.add(2.15, 2.91, z, 0.2, 7, 0.22, metal)
    b.add(2.15, -0.1, z, 0.54, 0.88, 0.51, cement, concrete, tiledBox(0.54, 0.88, 0.51))
    b.add(2.15, 6.28, z, 5.18, 0.095, 0.11, metal)
    for (const x of [0, 4.3]) {
      b.beam([2.15, 4.67, z], [x, 6.28, z], 0.079, 0.08, metal)
      b.add(x, 6.075, z, 0.11, 0.35, 0.11, '#343e42', paint, cyl)
      b.add(x, 5.32, z, 0.069, 0.16, 0.062, metal, paint, box)
      b.beam([x, 5.3, z], [2.15, 5.84, z], 0.043, 0.043, metal)
    }
    yield
  }
}
