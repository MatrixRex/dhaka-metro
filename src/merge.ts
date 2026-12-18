import * as T from 'three'

export type Part = { geometry: T.BufferGeometry; matrix: T.Matrix4; color?: T.Color; interior?: boolean }

const normal = new T.Matrix3(),
  white = new T.Color(1, 1, 1)

/** Bakes transformed, tinted copies into one vertex-coloured geometry, pausing every few parts. */
export function* mergeSteps(parts: Part[], every = 250): Generator<undefined, T.BufferGeometry> {
  let vertices = 0,
    count = 0
  for (const { geometry } of parts) {
    vertices += geometry.attributes.position.count
    count += geometry.index?.count ?? geometry.attributes.position.count
  }
  const position = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3),
    uv = new Float32Array(vertices * 2),
    color = new Float32Array(vertices * 3),
    index = new Uint32Array(count),
    inside = parts.some((p) => p.interior) ? new Float32Array(vertices) : undefined
  let base = 0,
    at = 0,
    done = 0
  // Written out by hand: this runs for millions of vertices while the line streams in.
  for (const { geometry, matrix, color: tint = white, interior } of parts) {
    const a = geometry.attributes,
      total = a.position.count,
      p = a.position.array,
      n = a.normal?.array,
      t = a.uv?.array,
      m = matrix.elements,
      k = normal.getNormalMatrix(matrix).elements
    for (let i = 0; i < total; i++) {
      const o = (base + i) * 3,
        x = p[i * 3],
        y = p[i * 3 + 1],
        z = p[i * 3 + 2]
      position[o] = m[0] * x + m[4] * y + m[8] * z + m[12]
      position[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
      position[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
      if (n) {
        const nx = n[i * 3],
          ny = n[i * 3 + 1],
          nz = n[i * 3 + 2]
        const u = k[0] * nx + k[3] * ny + k[6] * nz,
          v = k[1] * nx + k[4] * ny + k[7] * nz,
          w = k[2] * nx + k[5] * ny + k[8] * nz
        const size = Math.sqrt(u * u + v * v + w * w) || 1
        normals[o] = u / size
        normals[o + 1] = v / size
        normals[o + 2] = w / size
      }
      if (t) {
        uv[(base + i) * 2] = t[i * 2]
        uv[(base + i) * 2 + 1] = t[i * 2 + 1]
      }
      color[o] = tint.r
      color[o + 1] = tint.g
      color[o + 2] = tint.b
    }
    const source = geometry.index,
      length = source?.count ?? total,
      mirrored = matrix.determinant() < 0
    for (let i = 0; i < length; i++) {
      const k = mirrored && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i
      index[at++] = base + (source ? source.getX(k) : k)
    }
    if (interior) inside!.fill(1, base, base + total)
    base += total
    if (++done % every === 0) yield
  }
  const merged = new T.BufferGeometry()
  merged.setAttribute('position', new T.BufferAttribute(position, 3))
  merged.setAttribute('normal', new T.BufferAttribute(normals, 3))
  merged.setAttribute('uv', new T.BufferAttribute(uv, 2))
  merged.setAttribute('color', new T.BufferAttribute(color, 3))
  if (inside) merged.setAttribute('interior', new T.BufferAttribute(inside, 1))
  merged.setIndex(new T.BufferAttribute(index, 1))
  return merged
}

export function merge(parts: Part[]) {
  const steps = mergeSteps(parts)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}
