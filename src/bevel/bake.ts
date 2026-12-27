// Bevel sub shader, part 1: the bake. Finds the hard edges of a mesh and writes, for every
// triangle that sits near one, how far each vertex is from the nearest hard edges and whether
// each edge is convex or concave. The shader (src/bevel/shader.ts) turns that into a rounded
// normal, so edges under ~3 cm need no geometry.
//
// Why per-vertex distances work: the distance from a point in a plane to a straight line is an
// affine function of the position, so interpolating the three vertex values gives the exact
// distance at every fragment, for any triangle size.
//
// Attributes written (BEVEL_SLOTS = 4 edges per triangle: a quad's two triangles each touch all
// four of the quad's edges):
//   aBevelD  float32 x4   distance (model units, metres) from this vertex to the edge's line
//   aBevelA  int8 x4 norm signed dihedral angle / PI: + convex, - concave, 0 = slot unused
// An all-zero aBevelA (also what a mesh without the attributes reads) means no bevel.
import * as T from 'three'

export const BEVEL_SLOTS = 4

export interface BevelBakeOptions {
  /** Edges meeting at more than this (radians) are bevelled. Default 35 deg, the same
   *  threshold as toCreasedNormals, so smooth-shaded edges never get a bevel. */
  creaseAngle?: number
  /** Widest bevel the shader may draw, in model units. Triangles farther than this from an
   *  edge do not carry it. Default 0.3 m. */
  maxWidth?: number
  /** Vertices closer than this are the same point when finding shared edges. Default 1e-4. */
  weld?: number
  /** Leave edges unbevelled where the mesh's own normals are continuous (shaded smooth), even if
   *  the facets meet at more than `creaseAngle`: low-segment tubes and rings. Default false. */
  smoothNormals?: boolean
}

export interface BevelBakeStats {
  triangles: number
  bevelTriangles: number
  hardEdges: number
  convexEdges: number
  concaveEdges: number
  /** Edges shared by more than two triangles: left unbevelled. */
  nonManifoldEdges: number
  verticesBefore: number
  verticesAfter: number
}

const COPLANAR = (0.5 * Math.PI) / 180
const TOO_FOLDED = (175 * Math.PI) / 180
/** Faces with more hard edges than this only carry their own triangle's edges (keeps the bake linear). */
const MAX_FACE_EDGES = 160

interface Edge {
  a: number
  b: number
  t0: number
  t1: number
  count: number
  /** Signed dihedral angle: + convex, - concave. 0 = not a hard edge. */
  signed: number
}

function find(parent: Int32Array, i: number): number {
  while (parent[i] !== i) {
    parent[i] = parent[parent[i]]
    i = parent[i]
  }
  return i
}

/**
 * Returns a copy of `source` with the bevel attributes. Triangles near a hard edge get their
 * own three vertices; every other triangle keeps its (shared) vertices with the slots at zero.
 * Run it last, after normals are creased and parts are merged; it keeps triangle order, so
 * draw groups stay valid. Source is not modified.
 */
export function bakeBevel(
  source: T.BufferGeometry,
  options: BevelBakeOptions = {},
): { geometry: T.BufferGeometry; stats: BevelBakeStats } {
  const crease = options.creaseAngle ?? T.MathUtils.degToRad(35)
  const maxWidth = options.maxWidth ?? 0.3
  const tol = options.weld ?? 1e-4
  const normals = options.smoothNormals ? source.getAttribute('normal') : undefined

  const pos = source.getAttribute('position')
  const vcount = pos.count
  const srcIndex = source.index
  const triCount = Math.floor((srcIndex ? srcIndex.count : vcount) / 3)
  const px = new Float64Array(vcount * 3)
  for (let v = 0; v < vcount; v++) {
    px[v * 3] = pos.getX(v)
    px[v * 3 + 1] = pos.getY(v)
    px[v * 3 + 2] = pos.getZ(v)
  }
  const corner = (t: number, c: number) => (srcIndex ? srcIndex.getX(t * 3 + c) : t * 3 + c)

  // 1. Weld vertices by position so edges are found across split (hard-shaded) vertices.
  const weldOf = new Int32Array(vcount)
  const buckets = new Map<number, number[]>()
  const qx: number[] = []
  const qy: number[] = []
  const qz: number[] = []
  const wpos: number[] = []
  const inv = 1 / tol
  for (let v = 0; v < vcount; v++) {
    const ix = Math.round(px[v * 3] * inv)
    const iy = Math.round(px[v * 3 + 1] * inv)
    const iz = Math.round(px[v * 3 + 2] * inv)
    const h = Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)
    let list = buckets.get(h)
    let id = -1
    if (list) {
      for (const w of list) if (qx[w] === ix && qy[w] === iy && qz[w] === iz) { id = w; break }
    } else {
      list = []
      buckets.set(h, list)
    }
    if (id < 0) {
      id = qx.length
      qx.push(ix)
      qy.push(iy)
      qz.push(iz)
      wpos.push(px[v * 3], px[v * 3 + 1], px[v * 3 + 2])
      list.push(id)
    }
    weldOf[v] = id
  }
  const wcount = qx.length

  // 2. Face normals; degenerate triangles are ignored.
  const nrm = new Float64Array(triCount * 3)
  const valid = new Uint8Array(triCount)
  for (let t = 0; t < triCount; t++) {
    const a = corner(t, 0) * 3, b = corner(t, 1) * 3, c = corner(t, 2) * 3
    const ux = px[b] - px[a], uy = px[b + 1] - px[a + 1], uz = px[b + 2] - px[a + 2]
    const vx = px[c] - px[a], vy = px[c + 1] - px[a + 1], vz = px[c + 2] - px[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-12) continue
    nrm[t * 3] = nx / len
    nrm[t * 3 + 1] = ny / len
    nrm[t * 3 + 2] = nz / len
    valid[t] = 1
  }

  // 3. Edges of the welded mesh, and which triangles use each.
  const edges: Edge[] = []
  const edgeIndex = new Map<number, number>()
  for (let t = 0; t < triCount; t++) {
    if (!valid[t]) continue
    for (let c = 0; c < 3; c++) {
      const wa = weldOf[corner(t, c)]
      const wb = weldOf[corner(t, (c + 1) % 3)]
      if (wa === wb) continue
      const lo = Math.min(wa, wb), hi = Math.max(wa, wb)
      const key = lo * wcount + hi
      const hit = edgeIndex.get(key)
      if (hit === undefined) {
        edgeIndex.set(key, edges.length)
        edges.push({ a: lo, b: hi, t0: t, t1: -1, count: 1, signed: 0 })
      } else {
        const e = edges[hit]
        e.count++
        if (e.count === 2) e.t1 = t
      }
    }
  }

  // 4. Classify each two-triangle edge, and group coplanar triangles into flat faces.
  const parent = new Int32Array(triCount)
  for (let t = 0; t < triCount; t++) parent[t] = t
  const stats: BevelBakeStats = {
    triangles: triCount,
    bevelTriangles: 0,
    hardEdges: 0,
    convexEdges: 0,
    concaveEdges: 0,
    nonManifoldEdges: 0,
    verticesBefore: vcount,
    verticesAfter: vcount,
  }
  for (const e of edges) {
    if (e.count > 2) { stats.nonManifoldEdges++; continue }
    if (e.count < 2) continue
    const d = nrm[e.t0 * 3] * nrm[e.t1 * 3] + nrm[e.t0 * 3 + 1] * nrm[e.t1 * 3 + 1] + nrm[e.t0 * 3 + 2] * nrm[e.t1 * 3 + 2]
    const angle = Math.acos(Math.max(-1, Math.min(1, d)))
    if (angle < COPLANAR) {
      parent[find(parent, e.t0)] = find(parent, e.t1)
      continue
    }
    if (angle < crease || angle > TOO_FOLDED) continue
    if (normals && smoothAcross(e)) continue
    // Convex when the far corner of the neighbour lies behind this triangle's plane.
    let far = -1
    for (let c = 0; c < 3; c++) {
      const w = weldOf[corner(e.t1, c)]
      if (w !== e.a && w !== e.b) far = w
    }
    if (far < 0) continue
    const ox = wpos[far * 3] - wpos[e.a * 3]
    const oy = wpos[far * 3 + 1] - wpos[e.a * 3 + 1]
    const oz = wpos[far * 3 + 2] - wpos[e.a * 3 + 2]
    const side = nrm[e.t0 * 3] * ox + nrm[e.t0 * 3 + 1] * oy + nrm[e.t0 * 3 + 2] * oz
    e.signed = side < 0 ? angle : -angle
    stats.hardEdges++
    if (e.signed > 0) stats.convexEdges++
    else stats.concaveEdges++
  }

  // True when both ends of the edge carry the same normal in both triangles (not split).
  function smoothAcross(e: Edge) {
    for (const w of [e.a, e.b]) {
      let p = -1,
        q = -1
      for (let c = 0; c < 3; c++) {
        if (weldOf[corner(e.t0, c)] === w) p = corner(e.t0, c)
        if (weldOf[corner(e.t1, c)] === w) q = corner(e.t1, c)
      }
      if (p < 0 || q < 0) return false
      const dot = normals!.getX(p) * normals!.getX(q) + normals!.getY(p) * normals!.getY(q) + normals!.getZ(p) * normals!.getZ(q)
      if (dot < 0.9995) return false
    }
    return true
  }

  const faceEdges = new Map<number, number[]>()
  edges.forEach((e, i) => {
    if (e.signed === 0) return
    for (const t of [e.t0, e.t1]) {
      const root = find(parent, t)
      let list = faceEdges.get(root)
      if (!list) faceEdges.set(root, (list = []))
      list.push(i)
    }
  })

  // 5. Pick the edges each triangle carries and their per-vertex distances.
  interface Slot { edge: number; dist: [number, number, number]; own: boolean; min: number }
  const perTri = new Map<number, Slot[]>()
  for (let t = 0; t < triCount; t++) {
    if (!valid[t]) continue
    const list = faceEdges.get(find(parent, t))
    if (!list) continue
    const own = list.length > MAX_FACE_EDGES
    const slots: Slot[] = []
    for (const ei of list) {
      const e = edges[ei]
      const isOwn = e.t0 === t || e.t1 === t
      if (own && !isOwn) continue
      const ax = wpos[e.a * 3], ay = wpos[e.a * 3 + 1], az = wpos[e.a * 3 + 2]
      const ex = wpos[e.b * 3] - ax, ey = wpos[e.b * 3 + 1] - ay, ez = wpos[e.b * 3 + 2] - az
      const el = Math.hypot(ex, ey, ez)
      if (el < 1e-9) continue
      const dist: [number, number, number] = [0, 0, 0]
      let min = Infinity
      for (let c = 0; c < 3; c++) {
        const v = corner(t, c) * 3
        const rx = px[v] - ax, ry = px[v + 1] - ay, rz = px[v + 2] - az
        const cx = ey * rz - ez * ry, cy = ez * rx - ex * rz, cz = ex * ry - ey * rx
        dist[c] = Math.hypot(cx, cy, cz) / el
        if (dist[c] < min) min = dist[c]
      }
      if (min >= maxWidth) continue
      slots.push({ edge: ei, dist, own: isOwn, min })
    }
    if (!slots.length) continue
    slots.sort((p, q) => (p.own === q.own ? p.min - q.min : p.own ? -1 : 1))
    perTri.set(t, slots.slice(0, BEVEL_SLOTS))
  }

  // 6. Write the new geometry: bevel triangles get their own vertices.
  const bevelTris = [...perTri.keys()]
  stats.bevelTriangles = bevelTris.length
  const total = vcount + bevelTris.length * 3
  stats.verticesAfter = total
  const out = new T.BufferGeometry()
  for (const name of Object.keys(source.attributes)) {
    const a = source.getAttribute(name)
    const size = a.itemSize
    const Ctor = ((a as T.BufferAttribute).isBufferAttribute ? (a.array.constructor as new (n: number) => T.TypedArray) : Float32Array)
    const arr = new Ctor(total * size)
    if ((a as T.BufferAttribute).isBufferAttribute) {
      arr.set(a.array as ArrayLike<number> as never)
    } else {
      for (let v = 0; v < vcount; v++) for (let k = 0; k < size; k++) arr[v * size + k] = a.getComponent(v, k)
    }
    bevelTris.forEach((t, i) => {
      for (let c = 0; c < 3; c++) {
        const from = corner(t, c)
        const to = vcount + i * 3 + c
        // Raw values: getComponent() denormalizes, which zeroes normalized integer attributes
        // (vertex colours, AO) on the copied vertices.
        for (let k = 0; k < size; k++)
          arr[to * size + k] = (a as T.BufferAttribute).isBufferAttribute ? a.array[from * size + k] : a.getComponent(from, k)
      }
    })
    out.setAttribute(name, new T.BufferAttribute(arr, size, a.normalized))
  }

  const D = new Float32Array(total * BEVEL_SLOTS)
  const A = new Int8Array(total * BEVEL_SLOTS)
  const index = total < 65536 ? new Uint16Array(triCount * 3) : new Uint32Array(triCount * 3)
  const bevelOf = new Map<number, number>()
  bevelTris.forEach((t, i) => bevelOf.set(t, i))
  for (let t = 0; t < triCount; t++) {
    const k = bevelOf.get(t)
    if (k === undefined) {
      for (let c = 0; c < 3; c++) index[t * 3 + c] = corner(t, c)
      continue
    }
    const slots = perTri.get(t)!
    for (let c = 0; c < 3; c++) {
      const v = vcount + k * 3 + c
      index[t * 3 + c] = v
      slots.forEach((s, j) => {
        D[v * BEVEL_SLOTS + j] = s.dist[c]
        A[v * BEVEL_SLOTS + j] = Math.round((edges[s.edge].signed / Math.PI) * 127)
      })
    }
  }
  out.setIndex(new T.BufferAttribute(index, 1))
  out.setAttribute('aBevelD', new T.BufferAttribute(D, BEVEL_SLOTS))
  out.setAttribute('aBevelA', new T.BufferAttribute(A, BEVEL_SLOTS, true))
  for (const g of source.groups) out.addGroup(g.start, g.count, g.materialIndex)
  return { geometry: out, stats }
}

/** Drops the vertices no triangle uses any more: the bake gives bevel triangles their own
 *  copies and keeps the originals. */
export function compact(g: T.BufferGeometry): T.BufferGeometry {
  const index = g.index!
  const count = g.getAttribute('position').count
  const remap = new Int32Array(count).fill(-1)
  let used = 0
  for (let i = 0; i < index.count; i++) {
    const v = index.getX(i)
    if (remap[v] < 0) remap[v] = used++
  }
  if (used === count) return g
  const out = new T.BufferGeometry()
  for (const [name, attr] of Object.entries(g.attributes) as [string, T.BufferAttribute][]) {
    const size = attr.itemSize
    const src = attr.array
    const arr = new (src.constructor as new (n: number) => T.TypedArray)(used * size)
    for (let v = 0; v < count; v++) {
      const to = remap[v]
      if (to < 0) continue
      for (let k = 0; k < size; k++) arr[to * size + k] = src[v * size + k]
    }
    out.setAttribute(name, new T.BufferAttribute(arr, size, attr.normalized))
  }
  const idx = used < 65536 ? new Uint16Array(index.count) : new Uint32Array(index.count)
  for (let i = 0; i < index.count; i++) idx[i] = remap[index.getX(i)]
  out.setIndex(new T.BufferAttribute(idx, 1))
  for (const group of g.groups) out.addGroup(group.start, group.count, group.materialIndex)
  return out
}
