// Edge analysis for the mesh inspector: welding, connected parts, UV seams, hard edges and open borders.
// `corners` holds three vertex indices per triangle; positions, uvs and normals are tightly packed per vertex.

export const WELD = 1e-4
const UV_EPS = 1e-5
const NORMAL_DOT = Math.cos(Math.PI / 180)

/** A welded id per vertex: vertices closer than `tolerance` on every axis share one. */
export function weld(positions: ArrayLike<number>, tolerance = WELD): Uint32Array {
  const count = positions.length / 3
  const ids = new Uint32Array(count)
  const cells = new Map<string, number[]>()
  let next = 0
  for (let v = 0; v < count; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2]
    // cells are two tolerances wide, so a match is in this cell or the neighbour on the near side of each axis
    const s = [x, y, z].map((c) => c / (tolerance * 2))
    const c = s.map(Math.floor)
    const d = s.map((n, i) => (n - c[i] < 0.5 ? -1 : 1))
    let found = -1
    for (let m = 0; m < 8 && found < 0; m++) {
      const list = cells.get(`${c[0] + (m & 1 ? d[0] : 0)},${c[1] + (m & 2 ? d[1] : 0)},${c[2] + (m & 4 ? d[2] : 0)}`)
      if (!list) continue
      for (const u of list) {
        if (
          Math.abs(positions[u * 3] - x) <= tolerance &&
          Math.abs(positions[u * 3 + 1] - y) <= tolerance &&
          Math.abs(positions[u * 3 + 2] - z) <= tolerance
        ) {
          found = u
          break
        }
      }
    }
    if (found >= 0) {
      ids[v] = ids[found]
      continue
    }
    ids[v] = next++
    const key = `${c[0]},${c[1]},${c[2]}`
    const list = cells.get(key)
    if (list) list.push(v)
    else cells.set(key, [v])
  }
  return ids
}

/** The triangles joined to `seed` through shared welded vertices, in ascending order. */
export function connectedPart(corners: ArrayLike<number>, welded: Uint32Array, seed: number): number[] {
  const parent = new Int32Array(welded.length).map((_, i) => i)
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  const tris = corners.length / 3
  for (let t = 0; t < tris; t++) {
    const a = find(welded[corners[t * 3]])
    parent[find(welded[corners[t * 3 + 1]])] = a
    parent[find(welded[corners[t * 3 + 2]])] = a
  }
  const root = find(welded[corners[seed * 3]])
  const out: number[] = []
  for (let t = 0; t < tris; t++) if (find(welded[corners[t * 3]]) === root) out.push(t)
  return out
}

export interface Edge {
  /** The edge's two vertex indices as each triangle has them, the same welded end first. */
  sides: [number, number][]
}

export interface EdgeSets {
  seams: Edge[]
  hard: Edge[]
  borders: Edge[]
}

export interface EdgeInput {
  positions: ArrayLike<number>
  corners: ArrayLike<number>
  welded: Uint32Array
  /** The triangles to look at; all of them when left out. */
  tris?: ArrayLike<number>
  uvs?: ArrayLike<number> | null
  /** Vertex normals; null for flat shading, where each face has its own. */
  normals?: ArrayLike<number> | null
}

export function classifyEdges({ positions, corners, welded, tris, uvs, normals }: EdgeInput): EdgeSets {
  const total = tris ? tris.length : corners.length / 3
  const edges = new Map<string, { sides: [number, number][]; faces: number[] }>()
  for (let i = 0; i < total; i++) {
    const t = tris ? tris[i] : i
    const v = [corners[t * 3], corners[t * 3 + 1], corners[t * 3 + 2]]
    const w = v.map((x) => welded[x])
    // a triangle welded down to a line or a point has no edges of its own
    if (w[0] === w[1] || w[1] === w[2] || w[2] === w[0]) continue
    for (let e = 0; e < 3; e++) {
      const f = (e + 1) % 3
      const swap = w[e] > w[f]
      const key = swap ? `${w[f]},${w[e]}` : `${w[e]},${w[f]}`
      const side: [number, number] = swap ? [v[f], v[e]] : [v[e], v[f]]
      const edge = edges.get(key)
      if (edge) {
        edge.sides.push(side)
        edge.faces.push(t)
      } else edges.set(key, { sides: [side], faces: [t] })
    }
  }

  const faceNormal = (t: number): [number, number, number] => {
    const [a, b, c] = [0, 1, 2].map((k) => corners[t * 3 + k] * 3)
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    const len = Math.hypot(x, y, z) || 1
    return [x / len, y / len, z / len]
  }
  const turned = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) =>
    ax * bx + ay * by + az * bz < NORMAL_DOT * Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz)

  const out: EdgeSets = { seams: [], hard: [], borders: [] }
  for (const { sides, faces } of edges.values()) {
    if (sides.length === 1) {
      out.borders.push({ sides })
      continue
    }
    const [first] = sides
    const rest = sides.slice(1)
    if (uvs && rest.some((s) => [0, 1].some((end) => [0, 1].some((k) => Math.abs(uvs[s[end] * 2 + k] - uvs[first[end] * 2 + k]) > UV_EPS)))) {
      out.seams.push({ sides })
    }
    let hard: boolean
    if (normals) {
      hard = rest.some((s) =>
        [0, 1].some((end) => {
          const a = first[end] * 3, b = s[end] * 3
          return turned(normals[a], normals[a + 1], normals[a + 2], normals[b], normals[b + 1], normals[b + 2])
        }),
      )
    } else {
      const n = faceNormal(faces[0])
      hard = faces.slice(1).some((t) => turned(...n, ...faceNormal(t)))
    }
    if (hard) out.hard.push({ sides })
  }
  return out
}
