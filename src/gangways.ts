import * as T from 'three'

// Car bodies end GAP / 2 either side of each 20 m pitch line (tools/train/build.py BODY_END).
export const GAP = 0.8
const HALF = GAP / 2
// Gangway opening in the body end plates; the vestibule lining continues it.
const OPEN_X = 0.655,
  OPEN_TOP = 3.126,
  FLOOR = 1.111

// Each car's matrix already acts on the straight consist. Skin all five
// bellows to those same six transforms. Only a six-matrix palette changes.
// The fold crests follow the car end, 40 mm inside its skin, so nothing shows between the
// cars. Each point is stored 253 mm in along its normal: ring radii push it back out.
function endSection(steps: number) {
  const half = 1.435,
    floor = 0.93,
    rail = 3.48,
    top = 3.765,
    bend = 1.183,
    corner = 0.14
  const crest: [number, number][] = []
  const turn = (cx: number, cy: number, rx: number, ry: number, from: number, n: number) => {
    for (let i = 0; i <= n; i++) {
      const a = ((from + i / n) * Math.PI) / 2
      crest.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)])
    }
  }
  const low = Math.max(3, steps >> 1)
  turn(half - corner, floor + corner, corner, corner, -1, low)
  turn(bend, rail, half - bend, top - rail, 0, steps)
  for (let i = 1; i < 8; i++) {
    const x = bend * (1 - i / 4)
    crest.push([x, top + 0.052 * (1 - (x / bend) ** 2)])
  }
  turn(-bend, rail, half - bend, top - rail, 1, steps)
  turn(corner - half, floor + corner, corner, corner, 2, low)
  return crest.map(([x, y], i) => {
    const [ax, ay] = crest[(i + crest.length - 1) % crest.length],
      [bx, by] = crest[(i + 1) % crest.length]
    const length = Math.hypot(bx - ax, by - ay)
    const nx = (by - ay) / length,
      ny = (ax - bx) / length
    return [x - 0.253 * nx, y - 0.253 * ny, nx, ny]
  })
}

function bellows(count: number, lod: number) {
  const p: number[] = [],
    n: number[] = [],
    uv: number[] = [],
    color: number[] = []
  const index: number[] = [],
    bones: number[] = [],
    weights: number[] = []
  const section = endSection([9, 5, 5][lod])
  // Axial section in metres. The retaining flanges bury 12 mm into the
  // car ends. Keep the crown below the roof even at the shoulders.
  const band = HALF - 0.02,
    span = HALF - 0.032
  const rings = [
    [-HALF - 0.012, 0.253, 0.66],
    [-band, 0.253, 0.9],
  ]
  if (lod < 2) {
    const folds = lod === 0 ? 12 : 8,
      pitch = (2 * span) / folds
    for (let j = 0; j < folds; j++) {
      const z = -span + j * pitch
      rings.push([z, 0.187, 0.39])
      if (!lod) rings.push([z + 0.32 * pitch, 0.244, 0.79])
      rings.push([z + 0.5 * pitch, 0.252, 1])
      if (!lod) rings.push([z + 0.68 * pitch, 0.244, 0.79])
    }
    rings.push([span, 0.187, 0.39])
  }
  rings.push([band, 0.253, 0.9], [HALF + 0.012, 0.253, 0.66])
  const tinted = new T.Color()
  for (let car = 0; car < count - 1; car++) {
    for (let j = 0; j < rings.length - 1; j++) {
      // Hard creases at the roots and retaining bands. Rounded moulded tips.
      const first = p.length / 3
      for (const r of [j, j + 1]) {
        const [z, radius, ao] = rings[r]
        const frame = Math.abs(z) > span
        const tilt = (rings[j][1] - rings[j + 1][1]) / (rings[j + 1][0] - rings[j][0])
        const nz = !frame && radius === 0.252 ? 0 : tilt
        const scale = 1 / Math.hypot(1, nz)
        const weight = T.MathUtils.clamp((z + HALF) / GAP, 0, 1)
        tinted.setHex(frame ? 0x6e7476 : 0x50555a).multiplyScalar(ao)
        let length = 0
        for (let k = 0; k < section.length; k++) {
          const [x, y, dx, dy] = section[k]
          if (k) {
            const prev = section[k - 1]
            length += Math.hypot(x - prev[0] + 0.25 * (dx - prev[2]), y - prev[1] + 0.25 * (dy - prev[3]))
          }
          p.push(x + radius * dx, y + radius * dy, 20 * (car + 1) + z)
          n.push(dx * scale, dy * scale, nz * scale)
          uv.push(z * 4, length * 4)
          color.push(tinted.r, tinted.g, tinted.b)
          bones.push(car, car + 1, 0, 0)
          weights.push(1 - weight, weight, 0, 0)
          if (r === j) {
            const a = first + k,
              b = first + ((k + 1) % section.length),
              stride = section.length
            index.push(a, b, b + stride, a, b + stride, a + stride)
          }
        }
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setIndex(index)
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(n, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute(bones, 4))
  g.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4))
  return g
}

// Skinned buffers: each vertex follows car `a` and car `a + 1` by weight `w` (0 = car a).
class Skin {
  p: number[] = []
  n: number[] = []
  color: number[] = []
  index: number[] = []
  bones: number[] = []
  weights: number[] = []
  vertex(x: number, y: number, z: number, n: [number, number, number], c: T.Color, a: number, w: number) {
    this.p.push(x, y, z)
    this.n.push(...n)
    this.color.push(c.r, c.g, c.b)
    this.bones.push(a, a + 1, 0, 0)
    this.weights.push(1 - w, w, 0, 0)
    return this.p.length / 3 - 1
  }
  // Quad from four corners, wound so that its normal is `n`.
  quad(q: [number, number, number][], n: [number, number, number], c: T.Color, a: number, w: (z: number) => number, base: number) {
    const ids = q.map(([x, y, z]) => this.vertex(x, y, base + z, n, c, a, w(z)))
    const e1 = new T.Vector3(...q[1]).sub(new T.Vector3(...q[0])),
      e2 = new T.Vector3(...q[2]).sub(new T.Vector3(...q[0]))
    const flip = e1.cross(e2).dot(new T.Vector3(...n)) < 0
    const [i0, i1, i2, i3] = flip ? [ids[0], ids[3], ids[2], ids[1]] : ids
    this.index.push(i0, i1, i2, i0, i2, i3)
  }
  // Axis-aligned box, all six faces outward.
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: T.Color, a: number, w: number, base: number) {
    const W = () => w
    const X = [x0, x1],
      Y = [y0, y1],
      Z = [z0, z1]
    for (const axis of [0, 1, 2])
      for (const side of [0, 1]) {
        const n: [number, number, number] = [0, 0, 0]
        n[axis] = side ? 1 : -1
        const pts: [number, number, number][] = []
        for (const [i, j] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          const v = [0, 0, 0]
          v[axis] = side
          v[(axis + 1) % 3] = i
          v[(axis + 2) % 3] = j
          pts.push([X[v[0]], Y[v[1]], Z[v[2]]])
        }
        this.quad(pts, n, c, a, W, base)
      }
  }
  geometry() {
    const g = new T.BufferGeometry()
    g.setIndex(this.index)
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.n, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.color, 3))
    g.setAttribute('skinIndex', new T.Uint16BufferAttribute(this.bones, 4))
    g.setAttribute('skinWeight', new T.Float32BufferAttribute(this.weights, 4))
    return g
  }
}

// The walk-through inside the bellows: a pleated dark rubber lining continuing the end
// openings from body end to body end, a ribbed bridge plate in two halves (each hinged to its
// own car, the far half lapping the near one), stainless side guards and a ceiling light. All
// faces point into the passage; the material is double-sided as well, so no back face shows.
function vestibule(count: number, lod: number) {
  const skin = new Skin(),
    glow = new Skin()
  const rubberTint = new T.Color(0x3c4044),
    root = new T.Color(0x24272a),
    plateTint = new T.Color(0x9da2a5),
    ribTint = new T.Color(0xb7bbbe),
    guard = new T.Color(0xb3b7ba),
    lamp = new T.Color(0xfff4e0)
  const rc = 0.09,
    arc = lod === 0 ? 5 : 3
  // Open-bottom rounded rectangle on the opening, with inward normals.
  const section: [number, number, number, number][] = []
  section.push([OPEN_X, FLOOR, -1, 0])
  for (let i = 0; i <= arc; i++) {
    const a = ((i / arc) * Math.PI) / 2
    section.push([OPEN_X - rc + rc * Math.cos(a), OPEN_TOP - rc + rc * Math.sin(a), -Math.cos(a), -Math.sin(a)])
  }
  for (let i = 0; i <= arc; i++) {
    const a = Math.PI / 2 + ((i / arc) * Math.PI) / 2
    section.push([-OPEN_X + rc + rc * Math.cos(a), OPEN_TOP - rc + rc * Math.sin(a), -Math.cos(a), -Math.sin(a)])
  }
  section.push([-OPEN_X, FLOOR, 1, 0])
  // Axial rings (z from the pitch line, outward pleat depth, shade).
  const folds = lod === 0 ? 12 : 8,
    span = HALF - 0.032,
    pitch = (2 * span) / folds
  const rings: [number, number, number][] = [[-HALF, 0, 1]]
  for (let j = 0; j <= folds; j++) {
    const z = -span + j * pitch
    rings.push([z, 0, 1])
    if (j < folds) rings.push([z + pitch / 2, 0.03, 0.62])
  }
  rings.push([HALF, 0, 1])
  const weight = (z: number) => T.MathUtils.clamp((z + HALF) / GAP, 0, 1)
  const c = new T.Color()
  for (let car = 0; car < count - 1; car++) {
    const base = 20 * (car + 1)
    for (let j = 0; j < rings.length - 1; j++) {
      const first = skin.p.length / 3
      for (const [z, depth, shade] of [rings[j], rings[j + 1]]) {
        c.copy(depth > 0 ? root : rubberTint).multiplyScalar(shade > 0.9 ? 1 : 0.85)
        for (const [x, y, nx, ny] of section) skin.vertex(x - nx * depth, y - ny * depth, base + z, [nx, ny, 0], c, car, weight(z))
      }
      const stride = section.length
      for (let k = 0; k < stride - 1; k++) {
        const a = first + k,
          b = a + 1
        skin.index.push(a, b + stride, b, a, a + stride, b + stride)
      }
    }
    // Bridge plate halves: the near one hinged at car `car`, the far one at `car + 1`.
    for (const [half, z0, z1, top] of [
      [0, -HALF - 0.05, 0.05, FLOOR + 0.006],
      [1, -0.05, HALF + 0.05, FLOOR + 0.012],
    ] as const) {
      const w = half
      const zs = half ? [-0.05, HALF + 0.05] : [-HALF - 0.05, 0.05]
      skin.box(-OPEN_X, OPEN_X, top - 0.006, top, zs[0], zs[1], plateTint, car, w, base)
      if (lod === 0)
        for (let r = z0 + 0.04; r < z1 - 0.03; r += 0.05) skin.box(-0.56, 0.56, top, top + 0.003, r, r + 0.012, ribTint, car, w, base)
      // Side guards along the lining's foot, lapping the same way as the plate.
      for (const sx of [-1, 1]) {
        const inner = OPEN_X - 0.012 - half * 0.006
        skin.box(sx > 0 ? inner : -inner - 0.004, sx > 0 ? inner + 0.004 : -inner, FLOOR, FLOOR + 0.9, zs[0], zs[1], guard, car, w, base)
      }
    }
    // Ceiling light: a diffuser in a thin frame under the lining's crown.
    skin.box(-0.15, 0.15, OPEN_TOP - 0.012, OPEN_TOP + 0.01, -0.21, 0.21, plateTint, car, 0.5, base)
    glow.quad(
      [
        [-0.13, OPEN_TOP - 0.013, -0.19],
        [0.13, OPEN_TOP - 0.013, -0.19],
        [0.13, OPEN_TOP - 0.013, 0.19],
        [-0.13, OPEN_TOP - 0.013, 0.19],
      ],
      [0, -1, 0],
      lamp,
      car,
      () => 0.5,
      base,
    )
  }
  return { lining: skin.geometry(), light: glow.geometry() }
}

// Fine stipple on vulcanised fabric. R/G are tangent slopes, green also
// modulates roughness. Crevice occlusion is baked into ring vertex colours.
function rubber() {
  const size = 128,
    data = new Uint8Array(size * size * 4)
  let seed = 6405
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data[i] = 119 + (seed >>> 28)
    data[i + 1] = 122 + ((seed >>> 19) & 15)
    data[i + 2] = 254
    data[i + 3] = 255
  }
  const map = new T.DataTexture(data, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1.38,
    roughnessMap: map,
    normalMap: map,
  })
}

export function gangways(cars: T.Object3D[]) {
  const geometry = [0, 1, 2].map((l) => bellows(cars.length, l))
  const inside = [0, 1].map((l) => vestibule(cars.length, l))
  const bones = cars.map((car) => {
    const bone = new T.Bone()
    car.add(bone)
    return bone
  })
  const skeleton = new T.Skeleton(bones)
  const mesh = new T.SkinnedMesh(geometry[0], rubber())
  mesh.name = 'Inter-car bellows'
  mesh.bind(skeleton, new T.Matrix4())
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  // Inside the bellows, shown at LOD0 and LOD1 only. Lit by the scene, not shadowed by the
  // bellows round it (it stands for a lit passage).
  const lining = new T.SkinnedMesh(
    inside[0].lining,
    new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.12, side: T.DoubleSide }),
  )
  lining.name = 'Gangway vestibule'
  const light = new T.SkinnedMesh(inside[0].light, new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: T.DoubleSide }))
  light.material.color.setScalar(2.2)
  light.material.userData.glow = 'lamp'
  light.name = 'Gangway light'
  for (const m of [lining, light]) {
    m.bind(skeleton, new T.Matrix4())
    m.frustumCulled = false
    m.castShadow = m.receiveShadow = false
    mesh.add(m)
  }
  return {
    mesh,
    select(level: number) {
      mesh.geometry = geometry[level]
      mesh.castShadow = level < 2
      lining.visible = light.visible = level < 2
      if (level < 2) {
        lining.geometry = inside[level].lining
        light.geometry = inside[level].light
      }
    },
    dispose() {
      skeleton.dispose()
      mesh.material.normalMap?.dispose()
      mesh.material.dispose()
      lining.material.dispose()
      light.material.dispose()
      geometry.forEach((g) => g.dispose())
      inside.forEach((g) => (g.lining.dispose(), g.light.dispose()))
    },
  }
}
