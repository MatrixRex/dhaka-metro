import * as T from 'three'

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
  const rings = [
    [-0.162, 0.253, 0.66],
    [-0.13, 0.253, 0.9],
  ]
  if (lod < 2) {
    const folds = lod === 0 ? 4 : 3,
      pitch = 0.236 / folds
    for (let j = 0; j < folds; j++) {
      const z = -0.118 + j * pitch
      rings.push([z, 0.187, 0.39])
      if (!lod) rings.push([z + 0.32 * pitch, 0.244, 0.79])
      rings.push([z + 0.5 * pitch, 0.252, 1])
      if (!lod) rings.push([z + 0.68 * pitch, 0.244, 0.79])
    }
    rings.push([0.118, 0.187, 0.39])
  }
  rings.push([0.13, 0.253, 0.9], [0.162, 0.253, 0.66])
  const tinted = new T.Color()
  for (let car = 0; car < count - 1; car++) {
    for (let j = 0; j < rings.length - 1; j++) {
      // Hard creases at the roots and retaining bands. Rounded moulded tips.
      const first = p.length / 3
      for (const r of [j, j + 1]) {
        const [z, radius, ao] = rings[r]
        const frame = Math.abs(z) > 0.12
        const tilt = (rings[j][1] - rings[j + 1][1]) / (rings[j + 1][0] - rings[j][0])
        const nz = !frame && radius === 0.252 ? 0 : tilt
        const scale = 1 / Math.hypot(1, nz)
        const weight = T.MathUtils.clamp((z + 0.15) / 0.3, 0, 1)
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
  const bones = cars.map((car) => {
    const bone = new T.Bone()
    car.add(bone)
    return bone
  })
  const mesh = new T.SkinnedMesh(geometry[0], rubber())
  mesh.name = 'Inter-car bellows'
  mesh.bind(new T.Skeleton(bones), new T.Matrix4())
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  return {
    mesh,
    select(level: number) {
      mesh.geometry = geometry[level]
      mesh.castShadow = level < 2
    },
    dispose() {
      mesh.skeleton.dispose()
      mesh.material.normalMap?.dispose()
      mesh.material.dispose()
      geometry.forEach((g) => g.dispose())
    },
  }
}
