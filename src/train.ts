import * as T from 'three'
import { rounded, sideWalls } from './shell'
import { articulate } from './consist'
import { patchTree } from './nightlight'
import { trainReflect } from './reflections/shared'

type Vec = [number, number, number]
const PI = Math.PI
const green = 0x008257,
  red = 0xd71429,
  pearl = 0xf7faf8
const aluminium = 0xbcc4c7,
  bright = 0xe6e9e6,
  rubber = 0x151b22,
  iron = 0x37424e

function paint(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d')!)
  const t = new T.CanvasTexture(canvas)
  t.colorSpace = T.SRGBColorSpace
  t.anisotropy = 4
  return t
}

function emblem() {
  const map = paint(256, 192, (c) => {
    c.fillStyle = '#fff'
    c.beginPath()
    c.ellipse(128, 99, 112, 87, 0, 0, 2 * PI)
    c.fill()
    c.fillStyle = '#da1128'
    c.beginPath()
    c.arc(133, 92, 79, PI, 2 * PI)
    c.fill()
    c.lineCap = 'round'
    for (const [color, w] of [
      ['white', 28],
      ['#008359', 18],
    ] as const) {
      c.lineWidth = w
      c.strokeStyle = color
      c.beginPath()
      c.moveTo(35, 147)
      c.bezierCurveTo(90, 25, 138, 41, 209, 134)
      c.stroke()
      c.beginPath()
      c.moveTo(57, 149)
      c.quadraticCurveTo(129, 92, 212, 113)
      c.stroke()
    }
    c.fillStyle = '#004c3d'
    c.font = 'bold 30px Arial'
    c.textAlign = 'center'
    c.fillText('MRT', 138, 163)
  })
  const material = new T.MeshBasicMaterial({ map, alphaTest: 0.45 })
  // Unlit paint, which has to be dimmed with the daylight.
  material.userData.paint = true
  return material
}

function display() {
  const map = paint(512, 128, (c) => {
    c.fillStyle = '#0c1116'
    c.fillRect(0, 0, 512, 128)
    c.font = 'bold 85px "Consolas", monospace'
    c.fillStyle = '#ffe095'
    c.shadowColor = '#ff8d25'
    c.shadowBlur = 10
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText('MOTIJHEEL', 256, 68, 460)
    c.shadowBlur = 0
    c.fillStyle = '#0a142260'
    for (let i = 0; i < 512; i += 5) c.fillRect(i, 0, 1, 128)
    for (let i = 0; i < 128; i += 5) c.fillRect(0, i, 512, 1)
  })
  return new T.MeshBasicMaterial({ map, toneMapped: false })
}

// A unit rounded rectangle facing +Z with normalized UVs.
function panel(rx: number, ry: number) {
  const pos = [0, 0, 0],
    uv = [0.5, 0.5],
    indices: number[] = []
  for (let i = 0; i < 4; i++) {
    const cx = i === 0 || i === 3 ? 0.5 - rx : rx - 0.5
    const cy = i < 2 ? 0.5 - ry : ry - 0.5
    for (let j = 0; j <= 5; j++) {
      const theta = ((i + j / 5) * PI) / 2
      const x = cx + Math.cos(theta) * rx,
        y = cy + Math.sin(theta) * ry
      pos.push(x, y, 0)
      uv.push(x + 0.5, y + 0.5)
      const k = i * 6 + j + 1
      indices.push(0, k, k === 24 ? 1 : k + 1)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// Group all cars by primitive, finish and moving assembly. Only the two
// sets of door leaves have to change transforms while the train is running.
function factory(glass: T.Material) {
  const group = new T.Group()
  const sliding = [new T.Group(), new T.Group()]
  group.add(...sliding)
  const enamel = trainReflect(new T.MeshStandardMaterial({ metalness: 0.12, roughness: 0.3 }), 'paint')
  const alloy = trainReflect(new T.MeshStandardMaterial({ metalness: 0.32, roughness: 0.4 }), 'metal')
  const dark = new T.MeshStandardMaterial({ roughness: 0.7 })
  const light = new T.MeshBasicMaterial({ toneMapped: false })
  // Lamps outside the train, which shine far brighter than the lit strips inside (post.ts).
  light.userData.glow = 'lamp'
  const badge = emblem(),
    sign = display()
  const cube = new T.BoxGeometry(),
    wheel = new T.CylinderGeometry(0.5, 0.5, 1, 20)
  const pane = panel(0.05, 0.1),
    narrow = panel(0.14, 0.075),
    square = panel(0.04, 0.04)
  const states = new Map<
    string,
    {
      geo: T.BufferGeometry
      mat: T.Material
      parent: T.Group
      transforms: T.Matrix4[]
      colors: number[]
    }
  >()
  const euler = new T.Euler(),
    vector = new T.Vector3(),
    rotation = new T.Quaternion()
  function part(
    geo: T.BufferGeometry,
    mat: T.Material,
    color: number,
    center: Vec,
    size: Vec,
    angles: Vec = [0, 0, 0],
    parent = group,
  ) {
    const key = [geo.id, mat.uuid, parent.id].join('-')
    let batch = states.get(key)
    if (!batch) {
      batch = { geo, mat, parent, transforms: [], colors: [] }
      states.set(key, batch)
    }
    rotation.setFromEuler(euler.set(...angles))
    batch.transforms.push(new T.Matrix4().compose(new T.Vector3(...center), rotation, vector.set(...size)))
    batch.colors.push(color)
  }
  function box(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: T.Material = alloy,
    parent = group,
  ) {
    part(cube, mat, color, [x, y, z], [w, h, d], undefined, parent)
  }
  function rod(color: number, a: Vec, b: Vec, width: number, mat: T.Material = dark) {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b)
    const dir = end.clone().sub(start)
    const r = new T.Euler().setFromQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize()),
    )
    part(
      cube,
      mat,
      color,
      start.lerp(end, 0.5).toArray(),
      [width, dir.length() + width / 2, width],
      [r.x, r.y, r.z],
    )
  }
  function flush() {
    for (const { geo, mat, parent, transforms, colors } of states.values()) {
      const mesh = new T.InstancedMesh(geo, mat, transforms.length)
      transforms.forEach((matrix, i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, new T.Color(colors[i]))
      })
      mesh.castShadow = mat !== light && geo !== pane && geo !== narrow && geo !== square
      mesh.receiveShadow = mat !== light
      parent.add(mesh)
    }
    states.clear()
  }
  return {
    group,
    sliding,
    enamel,
    alloy,
    dark,
    light,
    glass,
    badge,
    sign,
    wheel,
    pane,
    narrow,
    square,
    part,
    box,
    rod,
    flush,
  }
}

type Kit = ReturnType<typeof factory>

// Run quads over a parametric surface. Vertices are shared across adjacent
// cells for smooth shading, including the rounded fillet between nose and side.
function skin(
  parent: T.Group,
  nx: number,
  ny: number,
  mat: T.Material,
  sample: (u: number, v: number) => Vec,
) {
  const geo = new T.BufferGeometry()
  const indices: number[] = [],
    uv: number[] = [],
    pos: number[] = []
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      pos.push(...sample(i / nx, j / ny))
      uv.push(i / nx, j / ny)
      const k = i + j * (nx + 1)
      if (i < nx && j < ny) indices.push(k, k + nx + 1, k + 1, k + 1, k + nx + 1, k + nx + 2)
    }
  }
  geo.setIndex(indices)
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  mat.side = T.DoubleSide
  const mesh = new T.Mesh(geo, mat)
  mesh.receiveShadow = mesh.castShadow = true
  parent.add(mesh)
}

function cab(kit: Kit) {
  const { group, part, box, rod, enamel, alloy, wheel, light, dark, glass, badge, square, sign } = kit
  const colorMat = (color: number) => new T.MeshStandardMaterial({ color, roughness: 0.33, metalness: 0.1 })
  const greenMat = trainReflect(colorMat(green), 'paint'),
    redMat = trainReflect(colorMat(red), 'paint')
  const pearlMat = trainReflect(colorMat(pearl), 'paint')
  const lerp = T.MathUtils.lerp
  const rise = (y: number) => Math.max(0, y - 1.73) * 0.109
  const faceZ = (x: number, y: number) => 0.038 + 0.048 * x * x + rise(y)
  // The green band runs up over the brow and sweeps back to meet the
  // narrow sill above the side windows. The red valance follows below.
  function cross(u: number) {
    const p = Math.abs(u * 2 - 1)
    const s = Math.sign(u - 0.5)
    const a = (Math.min(1, Math.max(0, (p - 0.7) / 0.2)) * PI) / 2
    const x = s * ((Math.min(0.7, p) / 0.7) * 1.18 + 0.295 * Math.sin(a))
    const side = Math.max(0, (p - 0.9) * 10)
    const z = 0.038 + 0.048 * Math.min(x * x, 1.18 ** 2) + 0.34 * (1 - Math.cos(a)) + side * 0.55516
    const wrap = Math.sin(((Math.max(0, p - 0.7) / 0.3) * PI) / 2) ** 2
    const base = 1.005 + 0.285 * (1 - Math.cos(a)) + 0.048 * side
    const brow = 1.76 + 0.19 * (x / 1.475) ** 2 + 1.36 * wrap
    const top = 3.46 - 0.065 * p * p
    return { x, z, side, base, brow, top }
  }
  function nose(u: number, y: number): Vec {
    const { x, z, side } = cross(u)
    return [x, y, z + rise(y) * (1 - side)]
  }
  skin(group, 100, 4, redMat, (u, v) => nose(u, lerp(0.94, cross(u).base, v)))
  skin(group, 100, 9, pearlMat, (u, v) => {
    const { base, brow } = cross(u)
    return nose(u, lerp(base, brow, v))
  })
  // The front is a perforated curved sheet. Return only its outer corners
  // to the parametric shell to leave a clear view through both windows.
  for (const side of [-1, 1])
    skin(group, 24, 9, greenMat, (t, v) => {
      const u = side < 0 ? t * 0.13 : 0.87 + t * 0.13
      const { brow, top } = cross(u)
      return nose(u, lerp(brow, top, v))
    })
  const browShape = new T.Shape()
  for (let j = 0; j <= 96; j++) {
    const q = cross(0.13 + (0.74 * j) / 96)
    if (!j) browShape.moveTo(q.x, q.brow)
    else browShape.lineTo(q.x, q.brow)
  }
  for (let j = 96; j >= 0; j--) {
    const q = cross(0.13 + (0.74 * j) / 96)
    browShape.lineTo(q.x, q.top)
  }
  const rubberMat = colorMat(0x10181b)
  function curvedFront(shape: T.Shape, mat: T.Material, inset: number) {
    const g = new T.ShapeGeometry(shape, 6)
    // Subdivide the two wide winding panes so their reflection follows
    // the actual curvature rather than two flat triangles.
    const source = g.toNonIndexed().attributes.position
    const result: number[] = []
    function patch(a: T.Vector3, b: T.Vector3, c: T.Vector3, depth: number) {
      const d = [a.distanceToSquared(b), b.distanceToSquared(c), c.distanceToSquared(a)]
      const m = Math.max(...d)
      if (depth > 0 && m > 0.028) {
        const v = [a, b, c],
          i = d.indexOf(m)
        const x = v[i],
          y = v[(i + 1) % 3],
          z = v[(i + 2) % 3],
          mid = x.clone().lerp(y, 0.5)
        patch(x, mid, z, depth - 1)
        patch(mid, y, z, depth - 1)
      } else for (const p of [a, b, c]) result.push(p.x, p.y, faceZ(p.x, p.y) - inset)
    }
    const vertex = (i: number) => new T.Vector3().fromBufferAttribute(source, i)
    for (let i = 0; i < source.count; i += 3) patch(vertex(i), vertex(i + 1), vertex(i + 2), 9)
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(result, 3))
    const normals: number[] = []
    for (let i = 0; i < result.length; i += 3) {
      normals.push(...new T.Vector3(-0.096 * result[i], -0.109, 1).normalize().toArray())
    }
    geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
    mat.side = T.DoubleSide
    const mesh = new T.Mesh(geo, mat)
    mesh.castShadow = mesh.receiveShadow = mat !== glass
    group.add(mesh)
    g.dispose()
  }
  for (const [l, r] of [
    [-1.262, 0.525],
    [0.565, 1.262],
  ]) {
    const x = (l + r) / 2
    browShape.holes.push(rounded(x, 2.6225, r - l - 0.02, 1.115, 0.089))
    const frame = rounded(x, 2.6225, r - l, 1.135, 0.095)
    const window = rounded(x, 2.6175, r - l - 0.114, 0.987, 0.072)
    frame.holes.push(window)
    curvedFront(frame, rubberMat, 0.014)
    curvedFront(window, glass, 0.012)
  }
  curvedFront(browShape, greenMat, 0)
  skin(group, 100, 14, greenMat, (u, v) => {
    const { x, top, side } = cross(u)
    const a = (v * PI) / 2
    const y = top + Math.sin(a) * (0.305 - 0.027 * x * x)
    const z = nose(u, top)[2] + (1 - Math.cos(a)) * 0.275 * (1 - side)
    return [x * (1 - 0.19 * (1 - Math.cos(a))), y, z]
  })
  // Close the crown above the driver's desk.
  skin(group, 80, 1, greenMat, (u, v) => {
    const { x, top, side } = cross(u)
    const z = nose(u, top)[2] + 0.275 * (1 - side)
    return [x * 0.81, top + 0.305 - 0.027 * x * x, lerp(z, 1.01, v)]
  })
  // Flush safety glass, rubber seals, emergency exit and number plate.
  function curvedPane(
    left: number,
    right: number,
    bottom: number,
    top: number,
    radius: number,
    inset: number,
    mat: T.Material,
  ) {
    skin(group, 32, 24, mat, (u, v) => {
      const y = lerp(bottom, top, v)
      const edge = Math.max(0, radius - (y - bottom), radius - (top - y))
      const cut = radius - Math.sqrt(Math.max(0, radius ** 2 - edge ** 2))
      const x = lerp(right - cut, left + cut, u)
      return [x, y, faceZ(x, y) - inset]
    })
  }
  const seal = colorMat(0x10181b)
  curvedPane(-0.536, 0.536, 3.225, 3.533, 0.029, 0.024, seal)
  curvedPane(-0.485, 0.485, 3.251, 3.506, 0.018, 0.032, sign)
  const number = paint(128, 64, (c) => {
    c.font = 'bold 60px Arial'
    c.fillStyle = '#ffffff'
    c.fillText('006', 3, 53)
  })
  const plate = new T.MeshBasicMaterial({ map: number, alphaTest: 0.5 })
  plate.userData.paint = true
  part(
    square,
    plate,
    0xffffff,
    [-1.025, 3.008, faceZ(-1.025, 3.008) - 0.04],
    [0.25, 0.125, 1],
    [0.109, PI + 0.096, 0],
  )
  part(square, badge, 0xffffff, [0, 1.905, faceZ(0, 1.905) - 0.015], [0.318, 0.23, 1], [0.109, PI, 0])
  const seam = (x: number, y: number, depth = 0.019): Vec => [x, y, faceZ(x, y) - depth]
  for (const x of [0.545, 1.285]) {
    rod(0x4d5757, seam(x, 1.156), seam(x, 1.73), 0.012)
    rod(0x4d5757, seam(x, 1.73), seam(x, 3.19), 0.012)
  }
  rod(0x4d5757, seam(0.545, 1.156), seam(1.285, 1.156), 0.012)
  for (const [x, x2] of [
    [-0.985, -0.31],
    [0.69, 1.03],
  ]) {
    rod(rubber, seam(x, 2.015, 0.068), seam(x2, 2.26, 0.062), 0.027)
    rod(iron, seam(x + 0.045, 2.021, 0.07), seam(x2, 2.238, 0.069), 0.014)
    rod(rubber, seam(x2 - 0.23, 2.277, 0.088), seam(x2 + 0.183, 2.247, 0.088), 0.023)
    part(wheel, dark, rubber, seam(x, 2.015, 0.065), [0.069, 0.047, 0.069], [PI / 2, 0, 0])
  }
  const halo = paint(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 3, 64, 64, 64)
    g.addColorStop(0, '#fffdebf5')
    g.addColorStop(0.28, '#fff0adb5')
    g.addColorStop(0.54, '#ffdd8e47')
    g.addColorStop(1, '#ffd98000')
    c.fillStyle = g
    c.fillRect(0, 0, 128, 128)
  })
  const glow = new T.SpriteMaterial({
    map: halo,
    blending: T.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  })
  for (const s of [-1, 1]) {
    for (const isMain of [true, false]) {
      const x = (isMain ? 0.823 : 1.12) * s
      const y = isMain ? 1.46 : 1.575
      const diameter = isMain ? 0.227 : 0.186
      const lamp = (size: number, depth: number, color: number, mat: T.Material) =>
        part(wheel, mat, color, seam(x, y, depth), [size, 0.026, size], [PI / 2, 0, 0])
      lamp(diameter + 0.045, 0.011, bright, enamel)
      lamp(diameter, 0.023, 0x626a6b, alloy)
      lamp(diameter - 0.025, 0.032, 0x181f23, dark)
      lamp(diameter - 0.057, 0.047, isMain ? 0xfffefa : 0xffefc3, light)
      const sprite = new T.Sprite(glow)
      sprite.position.set(...seam(x, y, 0.084))
      sprite.scale.setScalar(isMain ? 0.71 : 0.43)
      group.add(sprite)
    }
    // Tapered plough and recessed coupler.
    skin(group, 28, 6, redMat, (u, v) => {
      const { x, z } = cross(0.5 + s * (0.16 + 0.34 * u))
      return [
        s * (0.54 + (Math.abs(x) - 0.54) * (0.66 + 0.34 * v)),
        0.233 + v * 0.68,
        z + 0.035 + (1 - v) * 0.235,
      ]
    })
    box(iron, s * 0.89, 0.727, 0.731, 0.65, 0.4, 0.48, dark)
    box(rubber, s * 0.776, 0.93, 0.337, 1.05, 0.041, 0.42, dark)
    box(iron, s * 0.25, 0.396, 0.49, 0.034, 0.17, 0.52)
    rod(iron, [s * 0.14, 0.675, 0.261], [s * 0.393, 0.446, 0.34], 0.06)
  }
  box(0xa30a17, 0, 0.254, 0.421, 1.45, 0.088, 0.303, enamel)
  box(0x202831, 0, 0.618, 0.684, 1.23, 0.69, 0.329, dark)
  box(iron, 0, 0.716, 0.365, 0.23, 0.22, 0.65)
  box(0x868b87, 0, 0.719, 0.059, 0.358, 0.263, 0.167)
  box(iron, 0, 0.715, -0.036, 0.264, 0.182, 0.039)
  box(0x596063, -0.067, 0.727, -0.089, 0.106, 0.141, 0.117)
  box(iron, 0, 0.521, 0.107, 0.3, 0.079, 0.112)
  box(0x343a40, 0, 0.957, 0.061, 0.516, 0.118, 0.122, dark)
  for (const x of [-0.141, 0.141])
    for (const y of [0.627, 0.804]) {
      part(wheel, alloy, bright, [x, y, -0.036], [0.034, 0.039, 0.034], [PI / 2, 0, 0])
    }
}

function carriage(kit: Kit, car: number, roof: T.Material) {
  const { group, sliding, box, part, alloy, enamel, dark, light, pane, narrow, glass, badge, square } = kit
  const offset = car * 20
  const start = offset + (car === 0 ? 1 : 0.15)
  const end = offset + (car === 5 ? 19 : 19.85)
  const mid = (start + end) / 2,
    length = end - start
  box(0x606c72, 0, 1.044, mid, 2.95, 0.11, length, dark)
  box(iron, 0, 0.964, mid, 2.89, 0.065, length, dark)
  box(0x232a31, 0, 0.878, mid, 2.59, 0.12, length, dark)
  box(green, 0, 3.394, mid, 2.951, 0.17, length, enamel)
  box(bright, 0, 3.485, mid, 2.948, 0.03, length)
  box(aluminium, 0, 3.554, mid, 2.76, 0.14, length)
  skin(group, 32, 1, roof, (u, v) => {
    const a = (u - 0.5) * PI
    return [1.473 * Math.sin(a), 3.493 + 0.248 * Math.cos(a), start + v * length]
  })
  for (const s of [-1, 1]) {
    const yaw: Vec = [0, (s * PI) / 2, 0]
    const stripe = (y: number, h: number, color: number) => box(color, 1.476 * s, y, mid, 0.004, h, length)
    stripe(1.04, 0.019, bright)
    stripe(3.293, 0.01, bright)
    for (const z of [start + 0.035, end - 0.035]) {
      box(0x69757c, s * 1.476, 2.244, z, 0.006, 2.475, 0.012)
    }
    if (car === 0 || car === 5) {
      const mirror = car === 0 ? 1 : -1
      const z = car === 0 ? 1.486 : 118.514
      for (let edge of [-1, 1]) {
        box(iron, s * 1.478, 2.174, z + 0.407 * edge, 0.008, 2.174, 0.014)
        box(iron, s * 1.478, 2.174 + 1.08 * edge, z, 0.008, 0.014, 0.816)
      }
      box(iron, s * 1.494, 1.233, z, 0.013, 0.022, 0.408)
      box(iron, s * 1.513, 1.955, z + 0.274 * mirror, 0.05, 0.082, 0.091)
      box(bright, s * 1.546, 1.955, z + 0.204 * mirror, 0.025, 0.029, 0.188)
      part(square, badge, 0xffffff, [s * 1.481, 2.599, z + 0.7 * mirror], [0.33, 0.248, 1], yaw)
    }
    for (const dz of [3.25, 7.75, 12.25, 16.75]) {
      const z = offset + dz
      box(bright, s * 1.497, 1.082, z, 0.057, 0.042, 1.604)
      box(iron, s * 1.483, 3.257, z, 0.03, 0.05, 0.148)
      box(0xffefd5, s * 1.504, 3.259, z, 0.014, 0.026, 0.11, light)
      for (const d of [-1, 1]) {
        const parent = s === -1 ? sliding[d === -1 ? 0 : 1] : group
        box(red, s * 1.506, 2.15, z + d * 0.066, 0.012, 2.099, 0.089, enamel, parent)
        box(rubber, s * 1.511, 2.15, z + d * 0.012, 0.011, 2.106, 0.021, dark, parent)
        box(iron, s * 1.515, 1.27, z + d * 0.066, 0.018, 0.155, 0.062, alloy, parent)
        box(bright, s * 1.528, 1.273, z + d * 0.066, 0.013, 0.098, 0.028, alloy, parent)
      }
    }
  }
  // The coupler; the gangway itself is lofted between cars in consist.ts.
  if (car < 5) box(iron, 0, 0.653, offset + 19.9, 0.248, 0.275, 0.97)
}

function machinery(kit: Kit, car: number) {
  const { part, wheel, box, rod, alloy, dark } = kit
  const base = car * 20
  for (const dz of [2.76, 17.24]) {
    const z = base + dz
    box(rubber, 0, 0.683, z, 2.05, 0.372, 3.136, dark)
    for (const d of [-1, 1]) {
      const axle = z + 1.057 * d
      part(wheel, dark, iron, [0, 0.414, axle], [0.16, 2.13, 0.16], [0, 0, PI / 2])
      for (const s of [-1, 1]) {
        const hoop = (color: number, x: number, r: number, w: number) =>
          part(wheel, alloy, color, [s * x, 0.414, axle], [r, w, r], [0, 0, PI / 2])
        hoop(0x5c6268, 0.7175, 0.828, 0.137)
        hoop(0x262d31, 0.814, 0.723, 0.061)
        hoop(0x454d54, 0.867, 0.489, 0.097)
        box(0x383e45, 1.093 * s, 0.441, axle, 0.393, 0.28, 0.436)
        hoop(0x62696d, 1.277, 0.244, 0.097)
        hoop(0x363a40, 1.336, 0.154, 0.037)
      }
    }
    for (const s of [-1, 1]) {
      box(iron, 1.127 * s, 0.62, z, 0.161, 0.15, 2.59)
      box(0x474f55, 1.132 * s, 0.473, z, 0.168, 0.18, 1.01)
      for (const d of [-1, 1]) {
        rod(iron, [s * 1.12, 0.466, z + 0.47 * d], [s * 1.12, 0.619, z + 0.783 * d], 0.129)
        part(wheel, dark, rubber, [1.08 * s, 0.756, z + 0.67 * d], [0.281, 0.287, 0.281])
        for (let i = 0; i < 4; i++)
          box(0x62676c, 1.101 * s, 0.681 + i * 0.053, z + 0.67 * d, 0.288, 0.02, 0.258)
      }
    }
  }
  for (let i = 0; i < 5; i++) {
    const z = base + 5.535 + i * 2.23
    box(i % 2 ? 0x626a6c : 0x444b4e, 0, 0.629, z, 2.29, 0.571, 2.028)
    for (const s of [-1, 1]) {
      box(0x555e61, s * 1.169, 0.602, z, 0.075, 0.418, 1.93)
      for (const d of [-1, 1]) {
        box(0x979b97, s * 1.208, 0.642, z + 0.876 * d, 0.024, 0.562, 0.051)
        box(0x363f45, s * 1.209, 0.589, z + 0.441 * d, 0.021, 0.264, 0.723)
        for (let j = 0; j < 4; j++)
          box(0x767c7d, s * 1.226, 0.51 + 0.052 * j, z + 0.441 * d, 0.026, 0.019, 0.69)
      }
    }
  }
  for (const dz of [5.524, 14.476]) {
    const z = base + dz
    box(0x515859, 0, 3.745, z, 2.043, 0.119, 4.296)
    box(0xbac0c1, 0, 3.902, z, 1.985, 0.273, 4.155)
    box(0xcbd0d2, 0, 4.042, z, 1.69, 0.028, 3.876)
    for (const s of [-1, 1]) {
      box(iron, s * 0.997, 3.898, z, 0.019, 0.205, 2.447)
      for (let j = 0; j < 4; j++) box(0x969da1, s * 1.012, 3.831 + 0.047 * j, z, 0.018, 0.013, 2.456)
      part(wheel, alloy, iron, [0, 4.068, z + s * 0.843], [1.093, 0.009, 1.093])
      for (let j = -6; j <= 6; j++) {
        box(0x787f82, 0.079 * j, 4.08, z + s * 0.843, 0.026, 0.015, Math.sqrt(1.16 - 0.025 * j * j))
      }
    }
  }
  if (car === 1 || car === 4) {
    const z = base + 10
    box(iron, 0, 3.844, z, 1.399, 0.109, 2.23)
    for (const s of [-1, 1]) {
      for (const d of [-1, 1]) {
        part(wheel, alloy, 0x654235, [0.53 * s, 3.975, z + 0.745 * d], [0.107, 0.177, 0.107])
      }
      rod(iron, [0.379 * s, 4.021, z + 1.064], [0.379 * s, 4.589, z - 0.984], 0.071)
      rod(iron, [0.379 * s, 4.589, z - 0.984], [0.335 * s, 5.163, z + 0.203], 0.045)
      rod(iron, [0.353 * s, 4.555, z - 0.809], [0.296 * s, 5.057, z + 0.203], 0.023)
      rod(iron, [0.6 * s, 5.204, z + 0.203], [0.81 * s, 5.091, z + 0.203], 0.028)
    }
    box(iron, 0, 5.177, z + 0.203, 1.227, 0.083, 0.152)
    box(0x77645b, 0, 5.235, z + 0.203, 1.235, 0.03, 0.069)
  }
}

/** Six-car set. Coordinates are relative to the front end at rail height.
 *  Positive Z runs down the train. Only the platform (-X) side opens.
 *  Fittings are built in the same coordinates. Until placed, the cars lie straight. */
export function createTrain(steel: T.Material, glass: T.Material, ...fittings: T.Object3D[]) {
  const assembly = factory(glass)
  const { group, sliding } = assembly
  const head = factory(glass)
  cab(head)
  head.flush()
  const rear = head.group.clone()
  rear.rotation.y = PI
  rear.position.z = 120
  // Reuse the body and window geometry. Only the rear marker lamps
  // have a different aspect from the headlights on the leading cab.
  rear.traverse((node) => {
    if (node instanceof T.InstancedMesh && node.material === head.light) {
      const marker = head.light.clone()
      marker.color.set(0xff1321)
      node.material = marker
    }
    if (node instanceof T.Sprite) {
      node.material = node.material.clone()
      node.material.color.set(0xff1a29)
      node.scale.multiplyScalar(0.61)
    }
  })
  group.add(head.group, rear)
  const roof = trainReflect(new T.MeshStandardMaterial({ color: 0xb7bfc3, metalness: 0.29, roughness: 0.48 }), 'roof')
  for (let car = 0; car < 6; car++) {
    carriage(assembly, car, roof)
    machinery(assembly, car)
  }
  assembly.flush()
  sideWalls(steel, glass, group, sliding)
  if (fittings.length) group.add(...fittings)
  const train = articulate(group, sliding)
  patchTree(train.group, { interior: 'attribute', station: true })
  return train
}
