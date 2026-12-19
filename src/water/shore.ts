// How far every spot is from the nearest shore, baked once from the mapped water polygons.
// The water shader uses it to sink the surface below its banks (src/water/material.ts), and
// the same edges carry the strip of earth round each lake. See Docs/Systems/water.md.
import * as T from 'three'

/** One stretch of water: an outer ring and its holes, as flat x, z pairs in surveyed metres. */
export type Polygon = Float32Array[]

export const SHORE_CELL = 4,
  /** Metres either side of a shore that are told apart. */
  SHORE_REACH = 40,
  SHORE_STEPS = 3.2

export type Shore = {
  /** 128 on the shore, higher over water, SHORE_STEPS to the metre. */
  texture: T.DataTexture
  /** x, z of the corner, then one over the width and depth, for the texture coordinate. */
  rect: T.Vector4
  /** A strip of bank, `width` metres out from every edge with land on one side. */
  bank(width: number): T.BufferGeometry
}

export function buildShore(polygons: Polygon[]): Shore | undefined {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity
  for (const [outer] of polygons)
    for (let i = 0; i < outer.length; i += 2) {
      x0 = Math.min(x0, outer[i])
      x1 = Math.max(x1, outer[i])
      z0 = Math.min(z0, outer[i + 1])
      z1 = Math.max(z1, outer[i + 1])
    }
  if (!polygons.length) return
  x0 -= SHORE_REACH
  z0 -= SHORE_REACH
  const cols = Math.ceil((x1 + SHORE_REACH - x0) / SHORE_CELL),
    rows = Math.ceil((z1 + SHORE_REACH - z0) / SHORE_CELL)

  // Which cells are water: even-odd within a polygon, so holes are land, and any polygon counts.
  const wet = new Uint8Array(cols * rows)
  for (const rings of polygons) {
    const crossings = new Map<number, number[]>()
    for (const ring of rings)
      for (let i = 0, n = ring.length; i < n; i += 2) {
        const ax = ring[i],
          az = ring[i + 1],
          bx = ring[(i + 2) % n],
          bz = ring[(i + 3) % n]
        const first = Math.ceil((Math.min(az, bz) - z0) / SHORE_CELL - 0.5),
          last = Math.ceil((Math.max(az, bz) - z0) / SHORE_CELL - 0.5)
        for (let r = first; r < last; r++) {
          const z = z0 + (r + 0.5) * SHORE_CELL
          let row = crossings.get(r)
          if (!row) crossings.set(r, (row = []))
          row.push(ax + ((bx - ax) * (z - az)) / (bz - az))
        }
      }
    for (const [r, xs] of crossings) {
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.ceil((xs[k] - x0) / SHORE_CELL - 0.5),
          to = Math.ceil((xs[k + 1] - x0) / SHORE_CELL - 0.5)
        wet.fill(1, r * cols + from, r * cols + to)
      }
    }
  }
  const isWet = (x: number, z: number) => {
    const c = Math.floor((x - x0) / SHORE_CELL),
      r = Math.floor((z - z0) / SHORE_CELL)
    return c >= 0 && r >= 0 && c < cols && r < rows && wet[r * cols + c] === 1
  }

  // Edges with land on one side. Where two pieces of water meet there is no shore.
  type Edge = { ax: number; az: number; bx: number; bz: number; out: number[][] }
  const edges: Edge[] = []
  for (const rings of polygons)
    rings.forEach((ring, index) => {
      const n = ring.length / 2
      let area = 0
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1]
      }
      // Turns an edge's direction into the normal that points at the land.
      const side = (area > 0 ? 1 : -1) * (index ? -1 : 1)
      const normal = (i: number) => {
        const j = (i + 1) % n,
          dx = ring[j * 2] - ring[i * 2],
          dz = ring[j * 2 + 1] - ring[i * 2 + 1],
          l = Math.hypot(dx, dz) || 1
        return [(dz / l) * side, (-dx / l) * side]
      }
      /** The mitre at a corner, held short at sharp ones. */
      const corner = (i: number) => {
        const a = normal((i + n - 1) % n),
          b = normal(i),
          k = 1 / Math.max(0.5, 1 + a[0] * b[0] + a[1] * b[1])
        return [(a[0] + b[0]) * k, (a[1] + b[1]) * k]
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n,
          [nx, nz] = normal(i),
          ax = ring[i * 2],
          az = ring[i * 2 + 1],
          bx = ring[j * 2],
          bz = ring[j * 2 + 1],
          off = SHORE_CELL * 1.5
        if (isWet((ax + bx) / 2 + nx * off, (az + bz) / 2 + nz * off)) continue
        edges.push({ ax, az, bx, bz, out: [corner(i), corner(j)] })
      }
    })

  const near = new Float32Array(cols * rows).fill(SHORE_REACH)
  for (const { ax, az, bx, bz } of edges) {
    const dx = bx - ax,
      dz = bz - az,
      l2 = dx * dx + dz * dz || 1
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - SHORE_REACH - x0) / SHORE_CELL)),
      c1 = Math.min(cols - 1, Math.floor((Math.max(ax, bx) + SHORE_REACH - x0) / SHORE_CELL)),
      r0 = Math.max(0, Math.floor((Math.min(az, bz) - SHORE_REACH - z0) / SHORE_CELL)),
      r1 = Math.min(rows - 1, Math.floor((Math.max(az, bz) + SHORE_REACH - z0) / SHORE_CELL))
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const px = x0 + (c + 0.5) * SHORE_CELL - ax,
          pz = z0 + (r + 0.5) * SHORE_CELL - az,
          t = Math.max(0, Math.min(1, (px * dx + pz * dz) / l2)),
          d = Math.hypot(px - dx * t, pz - dz * t),
          k = r * cols + c
        if (d < near[k]) near[k] = d
      }
  }

  const data = new Uint8Array(cols * rows)
  for (let k = 0; k < data.length; k++)
    data[k] = Math.max(0, Math.min(255, Math.round(128 + (wet[k] ? near[k] : -near[k]) * SHORE_STEPS)))
  const texture = new T.DataTexture(data, cols, rows, T.RedFormat, T.UnsignedByteType)
  texture.magFilter = texture.minFilter = T.LinearFilter
  texture.unpackAlignment = 1
  texture.needsUpdate = true

  function bank(width: number) {
    const position: number[] = [],
      color: number[] = [],
      index: number[] = []
    // Wet mud at the edge, then trodden earth and weeds fading into the ground.
    const bands = [
      [0, new T.Color('#3d3a2a'), 1],
      [0.3, new T.Color('#575c34'), 0.95],
      [1, new T.Color('#6a6b45'), 0],
    ] as const
    for (const { ax, az, bx, bz, out } of edges) {
      const base = position.length / 3
      for (const [at, c, alpha] of bands)
        [
          [ax, az],
          [bx, bz],
        ].forEach(([x, z], end) => {
          position.push(x + out[end][0] * width * at, 0, z + out[end][1] * width * at)
          color.push(c.r, c.g, c.b, alpha)
        })
      for (let b = 0; b < bands.length - 1; b++) {
        const i = base + b * 2
        // Wound to face up whichever way the edge runs.
        const up = (bz - az) * out[0][0] - (bx - ax) * out[0][1] > 0
        if (up) index.push(i, i + 1, i + 2, i + 2, i + 1, i + 3)
        else index.push(i, i + 2, i + 1, i + 2, i + 3, i + 1)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(position.map((_, i) => +(i % 3 === 1)), 3))
    g.setAttribute('color', new T.Float32BufferAttribute(color, 4))
    g.setIndex(index)
    return g
  }

  return { texture, rect: new T.Vector4(x0, z0, 1 / (cols * SHORE_CELL), 1 / (rows * SHORE_CELL)), bank }
}
