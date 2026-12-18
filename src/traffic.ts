// Moving traffic on the main roads beside the line: buses, cars, CNG auto-rickshaws
// and cycle rickshaws. Four InstancedMeshes are created once up front for the whole
// pool of 300 vehicles; only the ones on roads near the train are drawn and simulated.
import * as T from 'three'
import { GROUND, } from './city'
import { ROAD, type Corridor } from './corridor'
import { line6 } from './route'
import { patch } from './nightlight'

const POOL = 300
const RANGE = 232 // metres from the train; vehicles beyond this are recycled
const SPACING = 15 // metres of active main road per vehicle

type Road = {
  x: Float32Array
  z: Float32Array
  cum: Float32Array
  len: number
  width: number
  param: number
  sRef: number
  dRef: number
}

type Vehicle = {
  type: number
  road: Road | null
  s: number
  dir: number
  speed: number
  lane: number
  scale: number
  mesh: T.InstancedMesh
  index: number
}

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function hash(x: number, z: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return n - Math.floor(n)
}

class Geo {
  pos: number[] = []
  nrm: number[] = []
  col: number[] = []
  idx: number[] = []
  /** 1 on headlamps, 2 on tail lamps. */
  lamp: number[] = []
  add(geo: T.BufferGeometry, m: T.Matrix4, color: T.ColorRepresentation) {
    const lamp = color === HEAD ? 1 : color === TAIL ? 2 : 0
    const c = color instanceof T.Color ? color : new T.Color(color)
    const p = geo.attributes.position,
      n = geo.attributes.normal,
      nm = new T.Matrix3().getNormalMatrix(m)
    const base = this.pos.length / 3
    const v = new T.Vector3()
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m)
      this.pos.push(v.x, v.y, v.z)
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize()
      this.nrm.push(v.x, v.y, v.z)
      this.col.push(c.r, c.g, c.b)
      this.lamp.push(lamp)
    }
    const index = geo.index
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i))
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i)
  }
  mesh() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setAttribute('lamp', new T.Float32BufferAttribute(this.lamp, 1))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

const UNIT_BOX = new T.BoxGeometry(1, 1, 1)

function builder() {
  const g = new Geo()
  const m = new T.Matrix4(),
    p = new T.Vector3(),
    s = new T.Vector3(),
    q = new T.Quaternion(),
    e = new T.Euler()
  return {
    box(w: number, h: number, d: number, x: number, y: number, z: number, color: T.ColorRepresentation, ry = 0, rx = 0) {
      e.set(rx, ry, 0, 'YXZ')
      q.setFromEuler(e)
      m.compose(p.set(x, y, z), q, s.set(w, h, d))
      g.add(UNIT_BOX, m, color)
    },
    cyl(r: number, len: number, seg: number, x: number, y: number, z: number, color: T.ColorRepresentation, axis: 'x' | 'y' = 'x') {
      const c = new T.CylinderGeometry(r, r, len, seg)
      e.set(0, 0, axis === 'x' ? Math.PI / 2 : 0)
      q.setFromEuler(e)
      m.compose(p.set(x, y, z), q, s.set(1, 1, 1))
      g.add(c, m, color)
      c.dispose()
    },
    done() {
      return g.mesh()
    },
  }
}

// Vertex colours are mostly white or neutral so the per-instance colour supplies the paint.
const GLASS = '#1b2830',
  GLASS_LIGHT = '#2a3c46',
  TYRE = '#101214',
  TRIM = '#2b2f33',
  WHITE = '#ffffff',
  HEAD = '#fff2c8',
  TAIL = '#a51e18'

function busGeometry() {
  const b = builder(),
    L = 11,
    W = 2.5,
    H = 3.05
  // Body, skirt and roof.
  b.box(W, 2.2, L, 0, 0.42 + 1.1, 0, WHITE)
  b.box(W + 0.03, 0.38, L + 0.02, 0, 0.56, 0, '#a8a8a8')
  b.box(W - 0.14, 0.16, L - 0.5, 0, 0.42 + 2.2 + 0.06, 0, '#d2d2d2')
  b.box(1.5, 0.2, 3.0, 0, H - 0.02, -1.2, '#8b9296')
  // Side windows split by pillars.
  for (let i = 0; i < 7; i++) {
    const z = -4.25 + i * 1.42
    for (const sx of [-1, 1]) b.box(0.05, 0.74, 1.08, sx * (W / 2 + 0.006), 2.06, z, GLASS)
  }
  // Windscreen, destination board, rear window.
  b.box(W - 0.34, 1.02, 0.06, 0, 2.0, L / 2 + 0.02, GLASS_LIGHT)
  b.box(1.35, 0.3, 0.06, 0, 2.68, L / 2 + 0.03, '#e8c35a')
  b.box(W - 0.5, 0.78, 0.06, 0, 2.12, -L / 2 - 0.02, GLASS)
  // Bumpers, lights.
  b.box(W, 0.3, 0.16, 0, 0.52, L / 2 + 0.06, TRIM)
  b.box(W, 0.3, 0.16, 0, 0.52, -L / 2 - 0.06, TRIM)
  for (const sx of [-1, 1]) {
    b.box(0.38, 0.2, 0.06, sx * 0.86, 0.84, L / 2 + 0.1, HEAD)
    b.box(0.3, 0.24, 0.06, sx * 0.9, 0.9, -L / 2 - 0.12, TAIL)
  }
  // Air intake on the sides, and wheels.
  for (const sx of [-1, 1]) b.box(0.05, 0.5, 1.4, sx * (W / 2 + 0.01), 0.95, -3.6, '#5d6468')
  for (const z of [-3.6, 3.5]) for (const sx of [-1, 1]) b.cyl(0.49, 0.3, 6, sx * (W / 2 - 0.12), 0.49, z, TYRE)
  return b.done()
}

function carGeometry() {
  const b = builder(),
    W = 1.78,
    L = 4.35
  b.box(W, 0.54, L, 0, 0.62, 0, WHITE)
  b.box(W - 0.04, 0.2, L - 0.3, 0, 0.4, 0, '#b4b4b4')
  // Cabin and glazing.
  b.box(W - 0.2, 0.5, 2.25, 0, 1.12, -0.22, '#f0f0f0')
  b.box(W - 0.36, 0.36, 0.06, 0, 1.12, 0.92, GLASS_LIGHT, 0, -0.32)
  b.box(W - 0.38, 0.34, 0.06, 0, 1.12, -1.36, GLASS, 0, 0.3)
  for (const sx of [-1, 1]) {
    b.box(0.05, 0.33, 1.72, sx * (W / 2 - 0.085), 1.12, -0.22, GLASS)
    // Wing mirrors.
    b.box(0.16, 0.1, 0.1, sx * (W / 2 + 0.06), 1.04, 0.72, WHITE)
  }
  // Bumpers, grille and lights.
  b.box(W + 0.02, 0.22, 0.14, 0, 0.44, L / 2 + 0.04, TRIM)
  b.box(W + 0.02, 0.2, 0.14, 0, 0.44, -L / 2 - 0.04, TRIM)
  b.box(0.8, 0.16, 0.06, 0, 0.68, L / 2 + 0.08, TRIM)
  for (const sx of [-1, 1]) {
    b.box(0.36, 0.14, 0.06, sx * 0.58, 0.7, L / 2 + 0.1, HEAD)
    b.box(0.34, 0.14, 0.06, sx * 0.6, 0.72, -L / 2 - 0.1, TAIL)
  }
  for (const z of [-1.36, 1.35]) for (const sx of [-1, 1]) b.cyl(0.31, 0.2, 6, sx * (W / 2 - 0.06), 0.31, z, TYRE)
  return b.done()
}

function cngGeometry() {
  const b = builder(),
    GREEN = '#2c6b3f',
    GREEN_D = '#1e4c2f',
    CANOPY = '#d9b23a',
    FRAME = '#15191a'
  // Chassis, green nose and rear body.
  b.box(1.2, 0.34, 2.3, 0, 0.46, 0, GREEN_D)
  b.box(0.82, 0.52, 0.62, 0, 0.78, 0.92, GREEN)
  b.box(1.3, 0.72, 1.58, 0, 0.98, -0.34, GREEN)
  // Yellow canopy with dark underside and cage bars.
  b.box(1.34, 0.14, 1.96, 0, 1.86, -0.28, CANOPY)
  b.box(1.26, 0.08, 1.84, 0, 1.76, -0.28, FRAME)
  for (const sx of [-1, 1]) {
    for (const z of [-1.16, 0.42]) b.box(0.07, 0.78, 0.07, sx * 0.6, 1.36, z, FRAME)
    b.box(0.05, 0.56, 1.5, sx * 0.655, 1.16, -0.34, '#0f1a12')
    b.box(0.07, 0.08, 1.64, sx * 0.6, 1.0, -0.34, FRAME)
  }
  // Windscreen and rear opening.
  b.box(1.08, 0.62, 0.06, 0, 1.36, 0.5, GLASS_LIGHT, 0, -0.16)
  b.box(1.06, 0.56, 0.05, 0, 1.32, -1.14, '#111a15')
  // Single headlamp, bumper and wheels (one front, two rear).
  b.box(0.26, 0.14, 0.06, 0, 0.84, 1.24, HEAD)
  b.box(1.22, 0.14, 0.12, 0, 0.42, 1.15, TRIM)
  b.cyl(0.25, 0.14, 6, 0, 0.25, 0.98, TYRE)
  for (const sx of [-1, 1]) b.cyl(0.27, 0.16, 6, sx * 0.58, 0.27, -0.76, TYRE)
  return b.done()
}

function rickshawGeometry() {
  const b = builder(),
    FRAME = '#16191b',
    SEAT = '#5a2a24'
  // Frame, footboard and passenger seat.
  b.box(0.92, 0.14, 1.95, 0, 0.64, 0.06, FRAME)
  b.box(1.02, 0.16, 0.86, 0.04, 0.98, -0.32, SEAT)
  b.box(1.22, 0.5, 0.12, 0, 1.24, -1.02, '#d8d8d8')
  // Hood: top, rear drop and side curtains (white base, tinted by the instance colour).
  b.box(1.28, 0.14, 1.56, 0, 1.9, -0.22, WHITE)
  b.box(1.28, 0.62, 0.1, 0, 1.55, -1.1, '#e4e4e4')
  for (const sx of [-1, 1]) {
    b.box(0.06, 0.56, 1.42, sx * 0.61, 1.56, -0.22, '#dcdcdc')
    b.box(0.05, 0.1, 1.52, sx * 0.61, 1.84, -0.22, '#bdbdbd')
  }
  // Rear reflector, driver seat, handlebar and fork.
  b.box(0.5, 0.14, 0.05, 0, 1.02, -1.16, '#d8d8d8')
  b.box(0.5, 0.12, 0.46, 0, 0.94, 0.66, SEAT)
  b.cyl(0.032, 0.62, 5, 0, 1.3, 0.9, FRAME, 'x')
  b.box(0.07, 0.62, 0.07, 0, 0.96, 0.9, FRAME, 0, 0.16)
  // Two rear wheels and the front wheel.
  for (const sx of [-1, 1]) b.cyl(0.42, 0.07, 8, sx * 0.56, 0.42, -0.56, TYRE)
  b.cyl(0.4, 0.07, 8, 0, 0.4, 0.96, TYRE)
  return b.done()
}

const TYPE_GEOMS = [busGeometry, carGeometry, cngGeometry, rickshawGeometry]
const TYPE_CAPS = [30, 124, 76, 76]

// One pattern slot per pool member: 0 bus, 1 car, 2 CNG, 3 rickshaw.
function slotTypes() {
  const R = rng(2026)
  const types: number[] = []
  for (let i = 0; i < 29; i++) types.push(0)
  for (let i = 0; i < 122; i++) types.push(1)
  for (let i = 0; i < 74; i++) types.push(2)
  for (let i = 0; i < 75; i++) types.push(3)
  for (let i = types.length - 1; i > 0; i--) {
    const j = Math.floor(R() * (i + 1))
    ;[types[i], types[j]] = [types[j], types[i]]
  }
  return types
}

const BUS_PAINT = ['#2f7d4d', '#2f7d4d', '#b23c30', '#b23c30', '#2d5f9e', '#c79a2e', '#d7d3c8', '#1f6f5c']
const CAR_PAINT = [
  '#d9dad6', '#d9dad6', '#bfc4c8', '#2b2f36', '#7f8a96', '#8f2f2a', '#24466e',
  '#c9c4b6', '#4b5157', '#6e3f48', '#d7d0c2', '#394c5e', '#a9a49a',
]
const CNG_PAINT = ['#ffffff', '#eaf2e7', '#dbe8de', '#f4f1e6', '#e3ecd0']
const RICKSHAW_PAINT = ['#c8352f', '#2c6cb0', '#d08a24', '#8f3aa0', '#2e8a57', '#c9457e', '#e0b63a', '#3b8ea5']
const PAINTS = [BUS_PAINT, CAR_PAINT, CNG_PAINT, RICKSHAW_PAINT]

function makeInstanced(scene: T.Object3D, geometry: T.BufferGeometry, material: T.Material, cap: number) {
  const mesh = new T.InstancedMesh(geometry, material, cap)
  mesh.count = 0
  mesh.visible = false
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  scene.add(mesh)
  return mesh
}

export function createTraffic(scene: T.Object3D, corridor: Corridor) {
  const material = patch(new T.MeshLambertMaterial({ vertexColors: true }), { lamps: true })
  const meshes = TYPE_GEOMS.map((make, t) => makeInstanced(scene, make(), material, TYPE_CAPS[t]))

  // --- Roads -------------------------------------------------------------------------
  const roads: Road[] = []
  for (let j = 0; j < corridor.count; j++) {
    for (const f of corridor.features(j)) {
      if (f.kind !== ROAD || f.param > 1 || f.height < 8 || !f.rings.length) continue
      const ring = f.rings[0],
        n = ring.length / 2
      if (n < 2) continue
      const cum = new Float32Array(n)
      for (let i = 1; i < n; i++)
        cum[i] = cum[i - 1] + Math.hypot(ring[i * 2] - ring[i * 2 - 2], ring[i * 2 + 1] - ring[i * 2 - 1])
      if (cum[n - 1] < 20) continue
      roads.push({
        x: Float32Array.from({ length: n }, (_, i) => ring[i * 2]),
        z: Float32Array.from({ length: n }, (_, i) => ring[i * 2 + 1]),
        cum,
        len: cum[n - 1],
        width: f.height,
        param: f.param,
        sRef: 0,
        dRef: 0,
      })
    }
  }
  // Nearest surveyed track sample for the middle of each road (for culling by chainage).
  const track: { s: number; x: number; z: number }[] = []
  for (let s = 0; s <= line6.length + 20; s += 20) {
    const f = line6.frame(s)
    track.push({ s, x: f.x, z: f.z })
  }
  for (const r of roads) {
    const n = r.x.length
    let best = Infinity,
      bs = 0,
      bd = 0
    for (const k of [0.2, 0.5, 0.8]) {
      const u = k * r.len
      let i = 1
      while (i < n - 1 && r.cum[i] < u) i++
      const span = r.cum[i] - r.cum[i - 1] || 1,
        f = (u - r.cum[i - 1]) / span
      const x = r.x[i - 1] + (r.x[i] - r.x[i - 1]) * f,
        z = r.z[i - 1] + (r.z[i] - r.z[i - 1]) * f
      for (const p of track) {
        const dx = p.x - x,
          dz = p.z - z,
          d = dx * dx + dz * dz
        if (d < best) {
          best = d
          bs = p.s
          bd = Math.sqrt(d)
        }
      }
    }
    r.sRef = bs
    r.dRef = bd
  }

  // --- Pool --------------------------------------------------------------------------
  const types = slotTypes()
  const vehicle: Vehicle[] = []
  const countByType = [0, 0, 0, 0]
  const R = rng(7719)
  for (let i = 0; i < POOL; i++) {
    const t = types[i],
      mesh = meshes[t]
    const index = countByType[t]++
    const paint = PAINTS[t][Math.floor(R() * PAINTS[t].length)]
    mesh.setColorAt(index, new T.Color(paint))
    vehicle.push({
      type: t,
      road: null,
      s: 0,
      dir: 1,
      speed: 0,
      lane: 0,
      scale: 0.94 + R() * 0.12,
      mesh,
      index,
    })
  }
  for (const m of meshes) if (m.instanceColor) m.instanceColor.needsUpdate = true

  function setSpeed(v: Vehicle) {
    if (v.type === 0) v.speed = 5.6 + R() * 2.6
    else if (v.type === 1) v.speed = 6.2 + R() * 3.8
    else if (v.type === 2) v.speed = 4.4 + R() * 2.2
    else v.speed = 2.7 + R() * 1.4
  }

  let active: Road[] = [],
    activeLen = 0,
    activeAt = Infinity,
    activeTarget = 0,
    activeCount = 0,
    lastTime = 0

  function refreshActive(at: number) {
    activeAt = at
    const f = line6.frame(at)
    active = []
    activeLen = 0
    for (const r of roads) {
      if (Math.abs(r.sRef - at) > 330 || r.dRef > 285) continue
      // Perpendicular reach can be off on long curved roads; test the nearest sample.
      const dm = Math.hypot((r.x[0] + r.x[r.x.length - 1]) / 2 - f.x, (r.z[0] + r.z[r.z.length - 1]) / 2 - f.z)
      if (dm > 300 && r.dRef > 260) continue
      active.push(r)
      activeLen += r.len
    }
    activeTarget = Math.max(12, Math.min(POOL, Math.round(activeLen / SPACING)))
    if (activeTarget < activeCount) {
      for (let i = activeTarget; i < activeCount; i++) vehicle[i].road = null
    }
    activeCount = activeTarget
    for (const m of meshes) m.count = 0
    // Each type draws its active instances in index order.
    const seen = [0, 0, 0, 0]
    for (let i = 0; i < activeCount; i++) seen[vehicle[i].type]++
    for (let t = 0; t < 4; t++) {
      meshes[t].count = seen[t]
      meshes[t].visible = seen[t] > 0
    }
  }

  function spawn(v: Vehicle, fx: number, fz: number) {
    // Buses only use the widest roads, CNG and rickshaws prefer the narrower ones.
    let fallback: { r: Road; s: number; d: number; x: number; z: number } | null = null
    for (let attempt = 0; attempt < 8; attempt++) {
      if (active.length) {
        const r = active[Math.floor(R() * active.length)]
        if (v.type === 0 && r.param > 0) {
          if (attempt < 7) continue
        }
        const s = 1 + R() * (r.len - 2),
          d = R() < 0.5 ? 1 : -1
        const n = r.x.length
        let i = 1
        while (i < n - 1 && r.cum[i] < s) i++
        const span = r.cum[i] - r.cum[i - 1] || 1,
          f = (s - r.cum[i - 1]) / span
        const x = r.x[i - 1] + (r.x[i] - r.x[i - 1]) * f,
          z = r.z[i - 1] + (r.z[i] - r.z[i - 1]) * f
        const dist = Math.hypot(x - fx, z - fz)
        fallback = { r, s, d, x, z }
        if (dist < RANGE - 4 && dist > 22) break
      }
    }
    if (!fallback) return
    const r = fallback.r
    if (v.type === 0) v.lane = r.width * 0.23
    else if (v.type === 1) v.lane = r.width * (0.2 + R() * 0.08)
    else if (v.type === 2) v.lane = r.width * 0.31
    else v.lane = r.width * 0.35
    v.road = r
    v.s = fallback.s
    v.dir = fallback.d
    v.scale = 0.93 + R() * 0.13
    setSpeed(v)
  }

  function place(v: Vehicle) {
    const r = v.road!
    const n = r.x.length
    let i = 1
    while (i < n - 1 && r.cum[i] < v.s) i++
    const span = r.cum[i] - r.cum[i - 1] || 1,
      f = (v.s - r.cum[i - 1]) / span
    const x = r.x[i - 1] + (r.x[i] - r.x[i - 1]) * f,
      z = r.z[i - 1] + (r.z[i] - r.z[i - 1]) * f
    let tx = r.x[i] - r.x[i - 1],
      tz = r.z[i] - r.z[i - 1]
    const tl = Math.hypot(tx, tz) || 1
    tx /= tl
    tz /= tl
    // Bangladesh drives on the left: left of the heading is (tz, -tx).
    const side = v.dir > 0 ? 1 : -1
    const ox = tz * v.lane * side,
      oz = -tx * v.lane * side
    const dx = tx * v.dir,
      dz = tz * v.dir
    const c = dx / (Math.hypot(dx, dz) || 1),
      s = dz / (Math.hypot(dx, dz) || 1)
    const arr = v.mesh.instanceMatrix.array as Float32Array,
      o = v.index * 16,
      k = v.scale
    // Rotation about Y with the nose (+Z) pointing along (c, s) = (dx, dz).
    arr[o] = s * k
    arr[o + 1] = 0
    arr[o + 2] = -c * k
    arr[o + 3] = 0
    arr[o + 4] = 0
    arr[o + 5] = k
    arr[o + 6] = 0
    arr[o + 7] = 0
    arr[o + 8] = c * k
    arr[o + 9] = 0
    arr[o + 10] = s * k
    arr[o + 11] = 0
    arr[o + 12] = x + ox
    arr[o + 13] = GROUND + 0.04
    arr[o + 14] = z + oz
    arr[o + 15] = 1
  }

  function update(at: number) {
    const now = performance.now()
    const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
    lastTime = now
    if (Math.abs(at - activeAt) > 12 || !active.length) refreshActive(at)
    const f = line6.frame(at)
    const fx = f.x,
      fz = f.z,
      range2 = RANGE * RANGE
    if (dt > 0) {
      for (let i = 0; i < activeCount; i++) {
        const v = vehicle[i]
        if (!v.road) {
          spawn(v, fx, fz)
          if (!v.road) continue
        }
        const r = v.road
        v.s += v.speed * v.dir * dt
        if (v.s < 1 || v.s > r.len - 1) {
          spawn(v, fx, fz)
          if (!v.road) continue
        } else {
          // Recycle once a vehicle drifts out of the train's neighbourhood.
          const n = r.x.length
          let k = 1
          while (k < n - 1 && r.cum[k] < v.s) k++
          const span = r.cum[k] - r.cum[k - 1] || 1,
            t = (v.s - r.cum[k - 1]) / span
          const px = r.x[k - 1] + (r.x[k] - r.x[k - 1]) * t,
            pz = r.z[k - 1] + (r.z[k] - r.z[k - 1]) * t
          const dx = px - fx,
            dz = pz - fz
          if (dx * dx + dz * dz > range2) {
            spawn(v, fx, fz)
            if (!v.road) continue
          }
        }
        place(v)
      }
    }
    for (const m of meshes) m.instanceMatrix.needsUpdate = true
  }

  return { update }
}
