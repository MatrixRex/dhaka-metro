import * as T from 'three'
import { castByDetail } from './casters.ts'
import { merge, type Part } from './merge'

const CARS = 6,
  LENGTH = 20
export const BOGIES = [2.76, 17.24]

type Bucket = {
  material: T.Material
  slide: number
  cars: number[]
  parts: Part[]
  cast: boolean
  receive: boolean
}
type Piece = Bucket['parts'][number] & {
  material: T.Material
  slide: number
  car: number
  signature: string
  cast: boolean
  receive: boolean
}

// Untextured paints collapse into a few finishes and keep their colour per vertex.
function finishes() {
  const cache = new Map<string, T.Material>()
  return (source: T.Material) => {
    const m = source as T.MeshStandardMaterial
    const lit = m.type === 'MeshStandardMaterial' || m.type === 'MeshLambertMaterial'
    if (m.map || !m.visible || m.transparent || (!lit && m.type !== 'MeshBasicMaterial')) return { material: source, tinted: false }
    const glow = m.userData.glow as string | undefined
    const [name, roughness, metalness] = !lit
      ? [glow ? 'unlit ' + glow : 'unlit', 0, 0]
      : m.metalness > 0.5
        ? ['chrome', 0.26, 0.65]
        : m.metalness >= 0.25
          ? ['satin', 0.42, 0.31]
          : m.roughness < 0.45
            ? ['gloss', 0.33, 0.1]
            : ['matte', 0.66, 0.04]
    const key = name + m.side
    if (!cache.has(key)) {
      const material = lit
        ? new T.MeshStandardMaterial({ roughness: roughness as number, metalness: metalness as number })
        : new T.MeshBasicMaterial({ toneMapped: false })
      material.side = m.side
      if (glow) material.userData.glow = glow
      material.vertexColors = true
      material.name = name as string
      cache.set(key, material)
    }
    return { material: cache.get(key)!, tinted: true }
  }
}

// Every mesh instance below the root, expressed in the coordinates of the car that carries it.
function pieces(root: T.Object3D, sliding: T.Object3D[]) {
  const finish = finishes()
  const list: Piece[] = [],
    sprites: T.Sprite[] = []
  const box = new T.Box3(),
    centre = new T.Vector3(),
    colour = new T.Color()
  root.updateMatrixWorld(true)
  root.traverse((node) => {
    if (node instanceof T.Sprite) sprites.push(node)
    if (!(node instanceof T.Mesh)) return
    const geometry = node.geometry as T.BufferGeometry
    geometry.computeBoundingBox()
    const points = geometry.attributes.position
    const middle = new T.Vector3()
    for (let i = 0; i < points.count; i++) middle.add(centre.fromBufferAttribute(points, i))
    middle.divideScalar(points.count)
    const source = node.material as T.Material & { color?: T.Color }
    const { material, tinted } = finish(source)
    const instanced = node instanceof T.InstancedMesh ? node : undefined
    for (let i = 0; i < (instanced?.count ?? 1); i++) {
      const matrix = node.matrixWorld.clone()
      if (instanced) {
        const local = new T.Matrix4()
        instanced.getMatrixAt(i, local)
        matrix.multiply(local)
      }
      box.copy(geometry.boundingBox!).applyMatrix4(matrix)
      const car = T.MathUtils.clamp(Math.floor(box.getCenter(centre).z / LENGTH), 0, CARS - 1)
      matrix.premultiply(new T.Matrix4().makeTranslation(0, 0, -car * LENGTH))
      box.min.z -= car * LENGTH
      box.max.z -= car * LENGTH
      let color: T.Color | undefined
      if (tinted) {
        color = source.color!.clone()
        if (instanced?.instanceColor) {
          instanced.getColorAt(i, colour)
          color.multiply(colour)
        }
      }
      centre.copy(middle).applyMatrix4(matrix)
      let interior = false
      for (let o: T.Object3D | null = node; o; o = o.parent) interior ||= !!o.userData.interior
      const slide = sliding.indexOf(node.parent!)
      const signature = [
        material.uuid,
        slide,
        interior,
        color?.getHex(),
        points.count,
        ...[...box.min.toArray(), ...box.max.toArray(), ...centre.toArray()].map((n) =>
          Math.round(n * 500 + 0.137),
        ),
      ].join()
      const { castShadow: cast, receiveShadow: receive } = node
      list.push({ geometry, matrix, color, material, slide, car, signature, cast, receive, interior })
    }
  })
  return { list, sprites }
}

// Parts common to several cars are drawn once per finish, instanced over those cars.
function buckets(list: Piece[]) {
  const found = new Map<string, Piece[][]>()
  for (const p of list) {
    if (!found.has(p.signature)) found.set(p.signature, Array.from({ length: CARS }, () => []))
    found.get(p.signature)![p.car].push(p)
  }
  const result = new Map<string, Bucket>()
  function put(cars: number[], p: Piece) {
    const key = [p.material.uuid, p.slide, p.cast, cars].join()
    let b = result.get(key)
    if (!b) {
      b = { material: p.material, slide: p.slide, cars, parts: [], cast: false, receive: false }
      result.set(key, b)
    }
    b.parts.push(p)
    b.cast = p.cast
    b.receive ||= p.receive
  }
  for (const perCar of found.values()) {
    const most = Math.max(...perCar.map((l) => l.length))
    for (let n = 0; n < most; n++) {
      const cars = perCar.flatMap((l, car) => (l[n] ? [car] : []))
      const first = perCar[cars[0]][n]
      if (first.slide >= 0 && cars.length === CARS) {
        put(cars, first)
        continue
      }
      const inner = cars.filter((c) => c > 0 && c < CARS - 1)
      if (inner.length) put(inner, perCar[inner[0]][n])
      for (const c of cars) if (c === 0 || c === CARS - 1) put([c], perCar[c][n])
    }
  }
  return [...result.values()]
}

// The five concertina gangways are lofted between neighbouring car ends.
function gangways(cars: T.Object3D[]) {
  const outline = [
    [-1.3, 0.9],
    [-1.3, 3.46],
    [1.3, 3.46],
    [1.3, 0.9],
  ]
  const folds = 8
  const position = new Float32Array((CARS - 1) * folds * outline.length * 18),
    color = new Float32Array(position.length)
  const dark = [new T.Color(0x23282e), new T.Color(0x3a3f45)],
    floor = new T.Color(0x505559)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(position, 3).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('color', new T.BufferAttribute(color, 3))
  const mesh = new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({ roughness: 0.75, side: T.DoubleSide, vertexColors: true, flatShading: true }),
  )
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  const a = new T.Vector3(),
    b = new T.Vector3(),
    quad = [new T.Vector3(), new T.Vector3(), new T.Vector3(), new T.Vector3()]
  function corner(car: number, ring: number, k: number, out: T.Vector3) {
    const [x, y] = outline[k % outline.length]
    const inset = ring % 2 ? 0.955 : 1
    a.set(x * inset, y, car * LENGTH + 19.85).applyMatrix4(cars[car].matrix)
    b.set(x * inset, y, (car + 1) * LENGTH + 0.15).applyMatrix4(cars[car + 1].matrix)
    return out.lerpVectors(a, b, ring / folds)
  }
  function update() {
    let at = 0
    for (let car = 0; car < CARS - 1; car++)
      for (let ring = 0; ring < folds; ring++)
        for (let k = 0; k < outline.length; k++) {
          corner(car, ring, k, quad[0])
          corner(car, ring, k + 1, quad[1])
          corner(car, ring + 1, k, quad[2])
          corner(car, ring + 1, k + 1, quad[3])
          const tint = k === 3 ? floor : dark[ring % 2]
          for (const i of [0, 1, 2, 2, 1, 3]) {
            quad[i].toArray(position, at)
            tint.toArray(color, at)
            at += 3
          }
        }
    geometry.attributes.position.needsUpdate = true
    geometry.computeVertexNormals()
  }
  update()
  // Rewritten whenever the train moves; a static buffer would stall the driver.
  ;(geometry.attributes.normal as T.BufferAttribute).setUsage(T.DynamicDrawUsage)
  return { mesh, update }
}

/** Regroups a train built in straight-line coordinates into six cars that can turn. */
export function articulate(source: T.Object3D, sliding: T.Object3D[]) {
  const group = new T.Group()
  const cars = Array.from({ length: CARS }, () => {
    const car = new T.Group()
    car.matrixAutoUpdate = false
    group.add(car)
    return car
  })
  const { list, sprites } = pieces(source, sliding)
  for (const sprite of sprites) {
    sprite.matrixWorld.decompose(sprite.position, sprite.quaternion, sprite.scale)
    cars[sprite.position.z < 60 ? 0 : CARS - 1].add(sprite)
  }
  // Meshes on the same cars share their matrices: WebGL stalls on every rewritten buffer.
  const shared = new Map<string, T.InstancedBufferAttribute>()
  const meshes = buckets(list).map((b) => {
    const mesh = new T.InstancedMesh(merge(b.parts), b.material, b.cars.length)
    mesh.castShadow = b.cast
    mesh.receiveShadow = b.receive
    const key = b.cars + '/' + b.slide
    if (!shared.has(key)) shared.set(key, mesh.instanceMatrix.setUsage(T.DynamicDrawUsage))
    mesh.instanceMatrix = shared.get(key)!
    group.add(mesh)
    return { mesh, cars: b.cars, slide: b.slide }
  })
  // Far from the camera the shell of each car casts as one box: the many parts would be a
  // draw each, for a shadow too coarse to show them. It never draws in the colour pass.
  const hulls = new T.InstancedMesh(
    new T.BoxGeometry(2.6, 2.7, LENGTH - 0.6).translate(0, 2.3, LENGTH / 2),
    new T.MeshBasicMaterial(),
    CARS,
  )
  hulls.castShadow = true
  hulls.count = 0
  castByDetail(hulls, 'coarse')
  for (const { mesh } of meshes) if (mesh.castShadow) castByDetail(mesh, 'fine')
  group.add(hulls)
  const bellows = gangways(cars)
  castByDetail(bellows.mesh, 'fine')
  group.add(bellows.mesh)

  const matrix = new T.Matrix4(),
    local = new T.Matrix4()
  let travel = 0
  function pose(moving = false) {
    for (const { mesh, cars: list, slide } of meshes) {
      if (moving && slide < 0) continue
      const z = slide < 0 ? 0 : slide ? travel : -travel
      list.forEach((car, i) =>
        mesh.setMatrixAt(i, matrix.copy(cars[car].matrix).multiply(local.makeTranslation(0, 0, car * LENGTH + z))),
      )
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
    if (moving) return
    for (let car = 0; car < CARS; car++)
      hulls.setMatrixAt(car, matrix.copy(cars[car].matrix).multiply(local.makeTranslation(0, 0, car * LENGTH)))
    hulls.instanceMatrix.needsUpdate = true
    // The bounds are taken over the instances drawn, which outside the shadow passes is none.
    hulls.count = CARS
    hulls.computeBoundingSphere()
    hulls.count = 0
  }
  pose()
  function setDoors(fraction: number) {
    const next = T.MathUtils.clamp(fraction, 0, 1) * 0.751
    if (next === travel) return
    travel = next
    pose(true)
  }
  let placed = ''
  /** Sets each car on its two bogies, with the front of the train at chainage s. */
  function place(
    frameAt: (s: number) => { x: number; z: number },
    s: number,
    origin: { x: number; z: number },
  ) {
    // Buffers are only rewritten when the train has moved.
    const key = [s, origin.x, origin.z].join()
    if (key === placed) return
    placed = key
    cars.forEach((car, i) => {
      const [front, rear] = BOGIES.map((b) => {
        const f = frameAt(s - i * LENGTH - b)
        return { x: f.x - origin.x, z: f.z - origin.z }
      })
      car.matrix
        .makeTranslation((front.x + rear.x) / 2, 0, (front.z + rear.z) / 2)
        .multiply(local.makeRotationY(Math.atan2(rear.x - front.x, rear.z - front.z)))
        .multiply(local.makeTranslation(0, 0, -(i * LENGTH + LENGTH / 2)))
      car.matrixWorldNeedsUpdate = true
    })
    pose()
    bellows.update()
  }
  return { group, cars, setDoors, place }
}
