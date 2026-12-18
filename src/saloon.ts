import * as T from 'three'

type XYZ = [number, number, number]
const PI = Math.PI

function map(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function routeSign() {
  const texture = map(1536, 196, (c) => {
    c.fillStyle = '#f4f6eb'
    c.fillRect(0, 0, 1536, 196)
    c.fillStyle = '#036847'
    c.fillRect(0, 0, 222, 196)
    c.fillStyle = '#fff'
    c.textAlign = 'center'
    c.font = 'bold 37px Arial'
    c.fillText('MRT LINE', 111, 58)
    c.font = 'bold 115px Arial'
    c.fillText('6', 111, 165)
    c.fillStyle = '#06865d'
    c.fillRect(378, 91, 998, 14)
    c.font = 'bold 34px Arial'
    const names = ['Uttara North', 'Uttara Center', 'Uttara South', 'Pallabi', 'Motijheel']
    const bangla = ['উত্তরা উত্তর', 'উত্তরা সেন্টার', 'উত্তরা দক্ষিণ', 'পল্লবী', 'মতিঝিল']
    for (let i = 0; i < 5; i++) {
      const x = 378 + i * 250
      c.fillStyle = '#0c322e'
      c.font = 'bold 33px Arial'
      c.fillText(names[i], x, 162)
      c.font = 'bold 37px "Noto Sans Bengali", sans-serif'
      c.fillText(bangla[i], x, 58)
      c.beginPath()
      c.arc(x, 98, 19, 0, PI * 2)
      c.fillStyle = i === 4 ? '#cc2033' : '#095f46'
      c.fill()
      c.fillStyle = '#fff'
      c.beginPath()
      c.arc(x, 98, 10, 0, PI * 2)
      c.fill()
    }
    for (let i = 0; i < 5; i++) c.fillRect(1190 + 28 * i, 91, 8, 14)
  })
  return new T.MeshBasicMaterial({ map: texture })
}

// A folded, injection-moulded seat bucket with a rounded lip and raised sides.
// Face normals are shared along the curves to catch the carriage highlights.
function seatShell() {
  const profile = [
    [-0.218, -0.054],
    [-0.244, -0.032],
    [-0.249, 0.003],
    [-0.226, 0.018],
    [0.115, -0.008],
    [0.145, 0.007],
    [0.157, 0.043],
    [0.199, 0.365],
    [0.22, 0.391],
    [0.249, 0.384],
    [0.19, 0.014],
    [0.138, -0.04],
  ]
  const vertices: number[] = [],
    indices: number[] = []
  const n = profile.length
  for (const z of [-0.49, -0.365, 0.365, 0.49]) {
    const lip = Math.abs(z) > 0.4
    profile.forEach(([x, y], i) => {
      vertices.push(x - (lip && i > 5 ? 0.026 : 0), y + (lip && i < 7 ? 0.022 : 0), z)
    })
  }
  for (let row = 0; row < 3; row++)
    for (let i = 0; i < n; i++) {
      const k = row * n + i,
        next = row * n + ((i + 1) % n)
      indices.push(k, k + n, next, next, k + n, next + n)
    }
  // Close the two L-shaped ends with separate backrest and seat fans.
  for (const offset of [0, n * 3]) {
    for (const loop of [
      [5, 11, 0, 1, 2, 3, 4],
      [5, 6, 7, 8, 9, 10, 11],
    ]) {
      for (let j = 1; j < loop.length - 1; j++) {
        const [a, b, c] = [loop[0], loop[j], loop[j + 1]].map((i) => i + offset)
        if (offset === 0) indices.push(a, b, c)
        else indices.push(a, c, b)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

// Hollow triangular grab handle in the longitudinal plane.
function handle() {
  const profile = [
    [0, 0.079],
    [0.019, 0.07],
    [0.081, -0.032],
    [0.081, -0.048],
    [0.068, -0.062],
    [-0.068, -0.062],
    [-0.081, -0.048],
    [-0.081, -0.032],
    [-0.019, 0.07],
  ]
  const vertices: number[] = [],
    indices: number[] = []
  for (const [x, k] of [
    [-0.011, 1],
    [0.011, 1],
    [0.011, 0.695],
    [-0.011, 0.695],
  ]) {
    for (const [z, y] of profile) vertices.push(x, y * k, z * k)
  }
  const n = profile.length
  for (let i = 0; i < n; i++)
    for (let side = 0; side < 4; side++) {
      const next = (side + 1) % 4,
        j = (i + 1) % n
      const a = side * n + i,
        b = side * n + j,
        c = next * n + i,
        d = next * n + j
      indices.push(a, b, c, b, d, c)
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

function floorFinish() {
  const texture = map(512, 512, (c) => {
    const gradient = c.createLinearGradient(0, 0, 512, 0)
    for (const [x, color] of [
      [0, '#37474e'],
      [0.16, '#6b7d82'],
      [0.23, '#8d9998'],
      [0.5, '#9ba6a4'],
      [0.77, '#8d9998'],
      [0.84, '#6b7d82'],
      [1, '#37474e'],
    ] as const) {
      gradient.addColorStop(x, color)
    }
    c.fillStyle = gradient
    c.fillRect(0, 0, 512, 512)
    let seed = 130
    const rand = () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296
    for (let i = 0; i < 21500; i++) {
      c.fillStyle = i % 2 ? '#20273439' : '#fff9db42'
      c.fillRect(rand() * 512, rand() * 512, 1 + rand(), 1)
    }
    c.fillStyle = '#48576180'
    for (const x of [85, 426]) c.fillRect(x, 0, 2, 512)
  })
  texture.wrapT = T.RepeatWrapping
  texture.repeat.y = 7
  return new T.MeshStandardMaterial({ map: texture, roughness: 0.49, metalness: 0.03 })
}

/** Fixed saloon fittings, relative to the leading cab. No duplicate glazing or door leaves. */
export function createSaloon(): T.Group {
  const group = new T.Group()
  group.name = 'Line 6 • Passenger fittings'
  group.userData.interior = true
  const shell = seatShell(),
    strap = handle()
  const cube = new T.BoxGeometry(),
    tube = new T.CylinderGeometry(0.5, 0.5, 1, 8, 1, true)
  const flat = new T.PlaneGeometry()
  const steel = new T.MeshStandardMaterial({ roughness: 0.24, metalness: 0.65 })
  const plastic = new T.MeshStandardMaterial({ roughness: 0.39, metalness: 0.07 })
  const cupboards = new T.MeshLambertMaterial()
  const lit = new T.MeshBasicMaterial({ toneMapped: false })
  const diagram = routeSign(),
    vinyl = floorFinish()
  const groups = new Map<
    string,
    { g: T.BufferGeometry; m: T.Material; matrices: T.Matrix4[]; colors: number[] }
  >()
  const pose = new T.Object3D()
  function put(
    g: T.BufferGeometry,
    m: T.Material,
    color: number,
    position: XYZ,
    size: XYZ,
    rotation: XYZ = [0, 0, 0],
  ) {
    pose.position.set(...position)
    pose.scale.set(...size)
    pose.rotation.set(...rotation)
    pose.updateMatrix()
    const key = g.id + ':' + m.uuid
    let group = groups.get(key)
    if (!group) {
      group = { g, m, matrices: [], colors: [] }
      groups.set(key, group)
    }
    group.matrices.push(pose.matrix.clone())
    group.colors.push(color)
  }
  const box = (
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    m: T.Material = cupboards,
  ) => put(cube, m, c, [x, y, z], [w, h, d])
  function rod(a: XYZ, b: XYZ, diameter = 0.032) {
    const first = new T.Vector3(...a),
      last = new T.Vector3(...b)
    const direction = last.clone().sub(first)
    const rotation = new T.Euler().setFromQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), direction.clone().normalize()),
    )
    put(
      tube,
      steel,
      0xe3e7e6,
      first.lerp(last, 0.5).toArray(),
      [diameter, direction.length(), diameter],
      [rotation.x, rotation.y, rotation.z],
    )
  }
  const ivory = 0xe7e9dd,
    gray = 0x989f9d,
    trim = 0x354349,
    alloy = 0xcdd5d8
  for (let car = 0; car < 6; car++) {
    const base = 20 * car
    const start = base + (car === 0 ? 2.38 : 0.12),
      end = base + (car === 5 ? 17.62 : 19.88)
    const mid = (start + end) / 2,
      len = end - start
    put(flat, vinyl, 0xffffff, [0, 1.111, mid], [2.84, len, 1], [-PI / 2, 0, 0])
    box(ivory, 0, 3.315, mid, 2.845, 0.055, len)
    box(0xb3bdbc, 0, 3.273, mid, 0.57, 0.031, len)
    for (let j = -4; j <= 4; j++) box(0x677577, 0.052 * j, 3.251, mid, 0.027, 0.01, len)
    for (let z = base + 3.25; z <= base + 16.75; z += 4.5) {
      box(0xd7d9ce, 0, 3.234, z, 0.7, 0.034, 0.93)
      for (let k = -3; k <= 3; k++) box(0x607075, 0, 3.212, z + 0.104 * k, 0.55, 0.011, 0.042)
      for (let side of [-1, 1]) {
        box(0xf5bd41, 1.337 * side, 1.116, z, 0.135, 0.008, 1.517)
        box(0xd8dedb, 1.288 * side, 3.208, z, 0.147, 0.157, 1.585)
        put(flat, diagram, 0xffffff, [1.211 * side, 3.208, z], [1.45, 0.163, 1], [0, (-side * PI) / 2, 0])
        for (let j of [-1, 1]) {
          box(0x4c5758, 1.391 * side, 2.126, z + 0.787 * j, 0.049, 2.035, 0.042)
          box(0x8d9a96, 1.36 * side, 2.126, z + 0.804 * j, 0.032, 2.035, 0.035)
        }
      }
    }
    for (const side of [-1, 1]) {
      const x = 0.765 * side
      // Ceiling diffusers, coving, continuous suspended rail and support brackets.
      box(gray, x, 3.261, mid, 0.283, 0.061, len)
      box(0xfff7df, x, 3.225, mid, 0.211, 0.031, len - 0.045, lit)
      box(ivory, 1.226 * side, 3.262, mid, 0.431, 0.051, len)
      rod([x, 3.092, start + 0.14], [x, 3.092, end - 0.14], 0.034)
      for (let z = start + 0.15; z < end - 0.05; z += 1.8) {
        box(trim, x, 3.212, z, 0.219, 0.012, 0.037)
        rod([x, 3.1, z], [x, 3.232, z], 0.032)
      }
      const bays = [
        [5.5, 2.84, 6],
        [10, 2.84, 6],
        [14.5, 2.84, 6],
      ]
      if (car !== 0) bays.push([1.31, 2.19, 4])
      if (car !== 5) bays.push([18.69, 2.19, 4])
      for (const [zs, width, count] of bays) {
        const z = base + zs
        const priority = count === 4 && side === 1
        box(0x778689, 1.227 * side, 1.318, z, 0.337, 0.407, width)
        box(trim, 1.052 * side, 1.168, z, 0.031, 0.1, width)
        box(0xd8dedb, 1.37 * side, 1.756, z, 0.055, 0.438, width)
        box(alloy, 1.163 * side, 1.486, z, 0.485, 0.068, width, steel)
        box(0x6c797c, 1.367 * side, 1.993, z, 0.097, 0.043, width)
        for (let i = 0; i < count; i++) {
          const zp = z + width * ((i + 0.5) / count - 0.5)
          put(
            shell,
            plastic,
            priority ? 0x65a84a : i % 2 ? 0x187eac : 0x1886b6,
            [1.143 * side, 1.549, zp],
            [1, 1, width / count],
            [0, side === 1 ? 0 : PI, 0],
          )
          box(trim, x, 3.09, zp, 0.047, 0.048, 0.054)
          box(0xf4eddb, x, 3.006, zp, 0.013, 0.152, 0.036)
          put(strap, plastic, priority ? 0xf7bd32 : 0xfff3d0, [x, 2.856, zp], [1, 1, 1])
        }
        for (const edge of [-1, 1]) {
          const p = z + edge * (width / 2 + 0.008)
          box(ivory, 1.153 * side, 1.649, p, 0.48, 0.617, 0.039)
          box(0x0d7d67, 1.153 * side, 1.935, p, 0.48, 0.034, 0.043)
          rod([0.901 * side, 1.495, p], [0.901 * side, 2.003, p], 0.042)
          rod([0.901 * side, 2.003, p], [x, 2.199, p], 0.039)
          rod([x, 2.199, p], [x, 3.095, p], 0.039)
          rod([x, 2.199, p], [1.348 * side, 2.199, p], 0.033)
          box(0xedac31, x, 2.119, p, 0.045, 0.079, 0.041)
        }
      }
    }
    for (const direction of [-1, 1]) {
      if ((direction < 0 && car === 0) || (direction > 0 && car === 5)) continue
      const z = direction < 0 ? start + 0.056 : end - 0.056
      for (const s of [-1, 1]) {
        box(ivory, 0.997 * s, 2.194, z, 0.805, 2.185, 0.083)
        box(trim, 0.609 * s, 2.038, z, 0.053, 1.889, 0.105)
        rod([0.69 * s, 1.426, z - 0.105 * direction], [0.69 * s, 2.765, z - 0.105 * direction])
      }
      box(0xc3cdca, 0, 3.137, z, 1.265, 0.304, 0.088)
      box(trim, 0, 2.994, z, 1.243, 0.043, 0.107)
      put(
        flat,
        diagram,
        0xffffff,
        [0, 3.134, z - 0.048 * direction],
        [1.33, 0.192, 1],
        [0, direction === 1 ? PI : 0, 0],
      )
      box(alloy, 0, 1.105, z, 1.203, 0.016, 0.39, steel)
    }
  }
  for (const { g, m, matrices, colors } of groups.values()) {
    const mesh = new T.InstancedMesh(g, m, matrices.length)
    for (let i = 0; i < matrices.length; i++) {
      mesh.setMatrixAt(i, matrices[i])
      mesh.setColorAt(i, new T.Color(colors[i]))
    }
    mesh.name = 'Interior • ' + g.type
    group.add(mesh)
  }
  return group
}
