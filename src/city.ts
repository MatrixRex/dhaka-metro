// Meshes for the flat layers of the mapped city: roads, water and parks.
import * as T from 'three'
import { GREEN, ROAD, WATER, type Corridor, type Feature } from './corridor'
import { reflect } from './nightlight'

export const GROUND = -14
const white = new T.Color('#ffffff'),
  marking = new T.Color('#d9d6c8'),
  path = new T.Color('#aba392')

/** A triangle list with its own vertex colours. */
class Soup {
  position: number[] = []
  normal: number[] = []
  uv: number[] = []
  color: number[] = []
  index: number[] = []
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: T.Color) {
    this.position.push(x, y, z)
    this.normal.push(nx, ny, nz)
    this.uv.push(u, v)
    this.color.push(c.r, c.g, c.b)
    return this.position.length / 3 - 1
  }
  /** A flat polygon with holes, facing up. */
  cap(rings: Float32Array[], ox: number, oz: number, y: number, c: T.Color) {
    const [contour, ...holes] = rings.map((r) =>
      Array.from({ length: r.length / 2 }, (_, i) => new T.Vector2(r[i * 2] - ox, r[i * 2 + 1] - oz)),
    )
    const faces = T.ShapeUtils.triangulateShape(contour, holes)
    const points = contour.concat(...holes)
    const base = this.position.length / 3
    for (const p of points) this.vertex(p.x, y, p.y, 0, 1, 0, p.x, p.y, c)
    for (const [i, j, k] of faces) {
      const a = points[i],
        b = points[j],
        d = points[k]
      const up = (b.y - a.y) * (d.x - a.x) - (b.x - a.x) * (d.y - a.y) > 0
      this.index.push(base + i, base + (up ? j : k), base + (up ? k : j))
    }
  }
  mesh(group: T.Group, material: T.Material, order = 0) {
    if (!this.index.length) return
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.position, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normal, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(this.color, 3))
    g.setIndex(
      this.position.length / 3 > 65535
        ? new T.Uint32BufferAttribute(this.index, 1)
        : new T.Uint16BufferAttribute(this.index, 1),
    )
    const mesh = new T.Mesh(g, material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    return mesh
  }
}

export function cityMeshes(corridor: Corridor, asphalt: T.Material) {
  // Flat layers are drawn in order over the ground and leave the depth alone, so they
  // cannot fight with each other however far away they are.
  asphalt.depthWrite = false
  const flat = new T.MeshLambertMaterial({ vertexColors: true, depthWrite: false })
  const water = reflect(
    new T.MeshStandardMaterial({
      color: '#5c8288',
      roughness: 0.15,
      metalness: 0.15,
      vertexColors: true,
      depthWrite: false,
    }),
  )
  function group(j: number) {
    const g = new T.Group()
    const [x, z] = corridor.origin(j)
    g.position.set(x, 0, z)
    return g
  }

  function road(soup: Soup, ring: Float32Array, width: number, ox: number, oz: number, c: T.Color) {
    const n = ring.length / 2
    let along = 0
    const base = soup.position.length / 3
    for (let i = 0; i < n; i++) {
      const x = ring[i * 2] - ox,
        z = ring[i * 2 + 1] - oz
      const unit = (a: number, b: number) => {
        const dx = ring[b * 2] - ring[a * 2],
          dz = ring[b * 2 + 1] - ring[a * 2 + 1],
          l = Math.hypot(dx, dz) || 1
        return [dx / l, dz / l]
      }
      const into = unit(Math.max(0, i - 1), Math.max(1, i)),
        out = unit(Math.min(n - 2, i), Math.min(n - 1, i + 1))
      let tx = into[0] + out[0],
        tz = into[1] + out[1]
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
      const half = width / 2 / Math.max(0.5, tx * out[0] + tz * out[1])
      if (i) along += Math.hypot(ring[i * 2] - ring[i * 2 - 2], ring[i * 2 + 1] - ring[i * 2 - 1])
      soup.vertex(x + tz * half, GROUND, z - tx * half, 0, 1, 0, 0, along, c)
      soup.vertex(x - tz * half, GROUND, z + tx * half, 0, 1, 0, width, along, c)
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2
      soup.index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
  }

  function roads(g: T.Group, features: Feature[], ox: number, oz: number, ranks: number) {
    const footways = new Soup(),
      minor = new Soup(),
      main = new Soup(),
      lines = new Soup()
    for (const f of features) {
      if (f.kind !== ROAD || f.param > ranks) continue
      const ring = f.rings[0]
      if (f.param === 4) road(footways, ring, f.height, ox, oz, path)
      else road(f.param >= 2 ? minor : main, ring, f.height, ox, oz, white)
      if (f.param === 0) road(lines, ring, 0.18, ox, oz, marking)
    }
    footways.mesh(g, flat, 5)
    minor.mesh(g, asphalt, 6)
    main.mesh(g, asphalt, 7)
    lines.mesh(g, flat, 8)
  }

  /** Water and parks of a run of chunks. They are cheap, so they are built once and kept. */
  function areas(from: number, to: number) {
    const g = group(from),
      [ox, oz] = corridor.origin(from)
    const green = new Soup(),
      blue = new Soup()
    const park = new T.Color('#6d8749')
    for (let j = from; j < to; j++)
      for (const f of corridor.features(j))
        if (f.kind === GREEN) green.cap(f.rings, ox, oz, GROUND, park)
        else if (f.kind === WATER) blue.cap(f.rings, ox, oz, GROUND, white)
    green.mesh(g, flat, 2)
    blue.mesh(g, water, 3)
    return g
  }

  /** Every road of a chunk, footways included. */
  function* near(j: number) {
    const g = group(j),
      [ox, oz] = corridor.origin(j)
    roads(g, corridor.features(j), ox, oz, 4)
    return g
  }

  /** The main roads only. */
  function* far(j: number) {
    const g = group(j),
      [ox, oz] = corridor.origin(j)
    roads(g, corridor.features(j), ox, oz, 1)
    return g
  }

  return { areas, near, far }
}
