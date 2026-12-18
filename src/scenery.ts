import { stage } from './loading'
import * as T from 'three'
import { loadSurfaces, tiledBox } from './materials'
import { bend, guideway } from './guideway'
import { mergeSteps, type Part } from './merge'
import { stations } from './sim'
import { loadCorridor } from './corridor'
import { cityStream } from './stream'
import { patch } from './nightlight'
import type { FleetKit } from './kits'

let seed = 601
function rand() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}
function pick<T>(a: T[]) {
  return a[Math.floor(rand() * a.length)]
}
const box = new T.BoxGeometry(),
  cyl = new T.CylinderGeometry(0.5, 0.5, 1, 12)
const solid = new T.MeshLambertMaterial()
export const bulbs = new T.MeshBasicMaterial()
const head = new T.SphereGeometry(0.5, 8, 6)
let concrete: T.Material, trackBed: T.Material, platform: T.Material
const mat = (map: T.Texture) => new T.MeshLambertMaterial({ map })
function canvas(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  paint(el.getContext('2d')!)
  const tex = new T.CanvasTexture(el)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}
const up = new T.Vector3(0, 1, 0)
const turn = new T.Quaternion(),
  yaw = new T.Quaternion(),
  euler = new T.Euler()
/** Collects parts laid out in straight-line coordinates and bends them onto the route. */
class Batch {
  items = new Map<T.Material, Part[]>()
  origin: T.Vector3
  /** The z that a rigid object is placed at; without it, each part follows the line by itself. */
  anchor: number | undefined
  constructor(origin: T.Vector3) {
    this.origin = origin
  }
  private point(x: number, z: number) {
    const p = bend(x, this.anchor ?? z),
      back = z - (this.anchor ?? z)
    return { x: p.x + Math.sin(p.heading) * back, z: p.z + Math.cos(p.heading) * back, heading: p.heading }
  }
  add(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: string,
    m: T.Material = solid,
    g: T.BufferGeometry = box,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    // Long rigid-less boxes are cut into chords of the curve.
    const long = this.anchor === undefined && d > 9
    const count = long ? Math.ceil(d / 7) : 1,
      length = d / count
    const geometry = g === box && m.userData.metric ? tiledBox(w, h, length) : g
    for (let i = 0; i < count; i++) {
      const mid = z - d / 2 + (i + 0.5) * length
      let p = this.point(x, mid),
        stretched = length
      if (long) {
        const a = this.point(x, mid - length / 2),
          b = this.point(x, mid + length / 2)
        p = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, heading: Math.atan2(b.x - a.x, b.z - a.z) }
        stretched = Math.hypot(b.x - a.x, b.z - a.z)
      }
      turn.setFromEuler(euler.set(rx, ry, rz)).premultiply(yaw.setFromAxisAngle(up, p.heading))
      const matrix = new T.Matrix4().compose(
        new T.Vector3(p.x, y, p.z).sub(this.origin),
        turn,
        new T.Vector3(w, h, stretched),
      )
      this.push(m, geometry, matrix, col)
    }
  }
  push(m: T.Material, geometry: T.BufferGeometry, matrix: T.Matrix4, col: string) {
    if (!this.items.has(m)) this.items.set(m, [])
    this.items.get(m)!.push({ geometry, matrix, color: new T.Color(col) })
  }
  beam(a: number[], b: number[], w: number, d: number, color: string) {
    const [A, B] = [a, b].map(([x, y, z]) => {
      const p = this.point(x, z)
      return new T.Vector3(p.x, y, p.z).sub(this.origin)
    })
    turn.setFromUnitVectors(up, B.clone().sub(A).normalize())
    const matrix = new T.Matrix4().compose(
      A.clone().lerp(B, 0.5),
      turn,
      new T.Vector3(w, A.distanceTo(B), d),
    )
    this.push(solid, box, matrix, color)
  }
  *finish(group: T.Object3D, shadows = true, station = false, cast = shadows) {
    group.position.copy(this.origin)
    for (const [material, parts] of this.items) {
      const mesh = new T.Mesh(yield* mergeSteps(parts), material)
      mesh.castShadow = cast && (!station || material === solid)
      mesh.receiveShadow = shadows
      // The low-cost reflection pass includes the station shell and the city blocks.
      if (station) mesh.layers.enable(7)
      group.add(mesh)
      yield
    }
  }
}
const base = -14
const metal = '#687781',
  light = '#e9e7dc'
const cement = '#e4dfd2'
function* station(scene: T.Object3D, index: number) {
  seed = seedFor(1000 + index)
  const { en, bn, at } = stations[index],
    z = 60 - at,
    centre = bend(2.15, z),
    origin = new T.Vector3(centre.x, 0, centre.z),
    b = new Batch(origin),
    add = b.add.bind(b),
    // Small fittings receive shadows but stay out of the shadow pass.
    fittings = new Batch(origin),
    fit = fittings.add.bind(fittings)
  const banner = mat(
    canvas(1024, 224, (c) => {
      c.fillStyle = '#123833'
      c.fillRect(0, 0, 1024, 224)
      c.fillStyle = '#ea483a'
      c.fillRect(0, 202, 1024, 22)
      c.font = 'bold 80px "Noto Sans Bengali",sans-serif'
      c.textAlign = 'center'
      c.fillStyle = 'white'
      c.fillText(bn, 512, 93, 990)
      c.font = 'bold 72px Arial'
      c.fillText(en, 512, 175, 990)
    }),
  )
  banner.userData.own = true
  banner.vertexColors = true
  patch(banner, { station: true })
  yield
  const glass = '#71959e',
    trim = '#b9bfbe'
  for (const s of [-1, 1]) {
    const x = 2.15 + s * 6.94
    add(x, 0.18, z, 6.4, 1.82, 139, '#d4edff', platform)
    // Platform joints, service ducts and suspended fluorescent fixtures.
    for (let j = -69; j < 70; j += 1.5) fit(x, 1.094, z + j, 6.38, 0.006, 0.018, '#898a82')
    for (let r = -2; r <= 2; r++) fit(x + r * 1.24, 1.094, z, 0.018, 0.006, 139, '#898a82')
    for (let l of [-1, 1]) {
      fit(x + l * 1.48, 5.49, z, 0.25, 0.2, 139, metal)
      for (let j = -67; j < 69; j += 5) {
        fit(x + l * 1.48, 5.36, z + j, 0.21, 0.08, 3.88, '#fffae5', bulbs)
        fit(x + l * 1.48, 5.93, z + j, 0.05, 0.92, 0.05, trim)
      }
    }
    for (let j = -60; j <= 60; j += 15) {
      const bx = x + s * 1.96,
        bz = z + j
      fit(bx, 1.61, bz, 0.61, 0.095, 3.35, '#337b80')
      fit(bx + s * 0.31, 1.93, bz, 0.085, 0.6, 3.35, '#46878e')
      for (let d of [-1, 1]) fit(bx, 1.36, bz + d * 1.31, 0.4, 0.51, 0.09, metal)
    }
    for (let j = 0; j < 23; j++) {
      const px = x + s * (0.69 + rand() * 0.8),
        pz = z - 61 + j * 5.4 + rand() * 1.6
      const clothing = pick(['#d8d1bc', '#cd5839', '#286870', '#c2903e', '#544873', '#c74d63', '#20364b'])
      const ht = 0.86 + rand() * 0.21
      const skin = pick(['#995d40', '#c0845b', '#744634'])
      const person = (
        dx: number,
        y: number,
        dz: number,
        w: number,
        h: number,
        d: number,
        color: string,
        geo: T.BufferGeometry = cyl,
      ) => fit(px + dx, 1.095 + y * ht, pz + dz, w, h * ht, d, color, solid, geo)
      for (let leg of [-1, 1]) {
        person(0, 0.42, 0.112 * leg, 0.174, 0.79, 0.169, '#2c3541')
        person(-s * 0.055, 0.047, 0.112 * leg, 0.28, 0.092, 0.16, '#1e2829', box)
        person(0, 1.075, 0.246 * leg, 0.115, 0.525, 0.134, clothing)
        person(0, 0.813, 0.246 * leg, 0.113, 0.125, 0.108, skin, head)
      }
      person(0, 1.08, 0, 0.28, 0.716, 0.43, clothing)
      person(0, 1.43, 0, 0.27, 0.21, 0.425, clothing, head)
      person(0, 1.59, 0, 0.244, 0.317, 0.216, skin, head)
      person(0.026 * s, 1.672, 0, 0.244, 0.205, 0.238, '#302825', head)
    }
    fit(x - s * 2.39, 1.11, z, 0.34, 0.025, 138, '#ffb817')
    add(x + s * 2.96, 2, z, 0.23, 2.2, 139, trim)
    add(x + s * 2.96, 4.25, z, 0.14, 2.3, 139, glass)
    for (let i = -65; i <= 65; i += 5) {
      add(x + s * 2.84, 3.31, z + i, 0.28, 4.53, 0.3, light)
      if (i % 20 === 0) {
        fit(x + s * 0.43, 4.33, z + i, 0.16, 1.22, 5.6, '#ffffff', banner)
        for (let l of [-1, 1]) fit(x + s * 0.43, 5.42, z + i + l * 2.31, 0.063, 1.2, 0.061, metal)
      }
    }
    for (let j = 0; j < 6; j++)
      for (const off of [3.25, 7.75, 12.25, 16.75]) {
        const p = j * 20 + off - at,
          u = 2.15 + s * 3.79
        for (let dir of [1, -1]) {
          const half = (off === 3.25 && dir === -1) || (off === 16.75 && dir === 1) ? 3.25 : 2.25
          const l = half - 1.05
          fit(u, 1.72, p + dir * (1.05 + l / 2), 0.104, 1.25, l, glass)
          fit(u, 2.36, p + dir * (1.05 + l / 2), 0.14, 0.07, l, trim)
          fit(u, 1.75, p + dir * 1.05, 0.17, 1.34, 0.24, trim)
        }
      }
    yield
  }
  for (let i = -12; i < 12; i++) {
    const a = ((i + 0.5) * Math.PI) / 24
    for (let j = 0; j < 14; j++) {
      add(
        2.15 + 10.25 * Math.sin(a),
        5.39 + 4.62 * Math.cos(a),
        z - 65 + j * 10,
        Math.hypot(10.25 * Math.cos(a), 4.62 * Math.sin(a)) * 0.132,
        0.14,
        10.01,
        Math.abs(i) < 2 ? '#97cad2' : j % 3 === 0 ? '#a83933' : '#26795e',
        solid,
        box,
        0,
        0,
        -Math.atan2(4.62 * Math.sin(a), 10.25 * Math.cos(a)),
      )
    }
    for (let j = -70; j <= 70; j += 10)
      add(
        2.15 + 10.25 * Math.sin(a),
        5.28 + 4.62 * Math.cos(a),
        z + j,
        Math.hypot(10.25 * Math.cos(a), 4.62 * Math.sin(a)) * 0.136,
        0.25,
        0.24,
        light,
        solid,
        box,
        0,
        0,
        -Math.atan2(4.62 * Math.sin(a), 10.25 * Math.cos(a)),
      )
  }
  add(2.15, -2.29, z, 20, 3, 138, '#b5aea1', concrete)
  for (let j = -60; j <= 60; j += 15) {
    add(2.15, 5.95, z + j, 20, 0.17, 0.21, light)
    for (let s of [-1, 1]) add(2.15 + 7 * s, -8, z + j, 1.3, 12, 1.4, cement, concrete)
  }
  yield* b.finish(scene, true, true)
  yield* fittings.finish(scene, true, true, false)
  // Passengers and fittings cast into the station's own lights only (lights.ts).
  scene.userData.station = true
  for (const o of scene.children)
    if ((o as T.Mesh).material === solid && !o.castShadow) o.userData.spotCaster = true
}
function seedFor(n: number) {
  return Math.imul(n + 601, 2654435761) >>> 0
}
const CHUNK = 144
const BEHIND = 600,
  AHEAD = 900,
  KEEP = 300

// One 144 m slice of viaduct, covering chainage 144j - 144 to 144j.
function* chunk(railGroup: T.Group, j: number) {
  seed = seedFor(j)
  const z = -CHUNK * j
  const centre = bend(2.15, z + CHUNK / 2),
    rails = new Batch(new T.Vector3(centre.x, 0, centre.z))
  yield* guideway(rails, CHUNK * (j - 1), CHUNK * j, { concrete, trackBed, paint: solid })
  yield* rails.finish(railGroup)
}

type Piece = { from: number; to: number; rail: boolean; groups: T.Group[]; build: () => Generator }

/** Builds the line around the train a few milliseconds at a time and drops what falls behind. */
function stream(scene: T.Object3D) {
  const pieces: Piece[] = []
  const piece = (from: number, to: number, rail: boolean, build: (group: T.Group) => Generator) => {
    const p: Piece = { from, to, rail, groups: [], build: () => build((p.groups = [new T.Group()])[0]) }
    pieces.push(p)
  }
  const end = stations[stations.length - 1].at + 250
  for (let j = -3; j <= Math.ceil((end + AHEAD) / CHUNK); j++)
    piece(CHUNK * (j - 1), CHUNK * j, true, (group) => chunk(group, j))
  stations.forEach(({ at }, i) => piece(at - 130, at + 10, false, (group) => station(group, i)))

  const built = new Set<Piece>()
  let job: { piece: Piece; work: Generator } | undefined
  const near = (p: Piece, at: number, keep: number) =>
    p.to >= at - BEHIND - keep && p.from <= at + AHEAD + keep
  function next(at: number) {
    let best: Piece | undefined
    const gap = (p: Piece) => Math.abs((p.from + p.to) / 2 - at)
    for (const p of pieces)
      if (!built.has(p) && near(p, at, 0) && (!best || gap(p) < gap(best))) best = p
    return best
  }
  function dispose(p: Piece) {
    for (const group of p.groups) {
      scene.remove(group)
      for (const child of group.children) {
        const mesh = child as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>
        // Materials are shared, apart from each station's banner.
        if (mesh.material.userData.own) {
          mesh.material.map!.dispose()
          mesh.material.dispose()
        }
        mesh.geometry.dispose()
      }
    }
    built.delete(p)
  }
  function update(at: number, budget: number) {
    for (const p of built) if (!near(p, at, KEEP)) dispose(p)
    if (job && !near(job.piece, at, KEEP)) job = undefined
    const start = performance.now()
    do {
      if (!job) {
        const p = next(at)
        if (!p) return
        job = { piece: p, work: p.build() }
      }
      if (job.work.next().done) {
        scene.add(...job.piece.groups)
        built.add(job.piece)
        job = undefined
      }
    } while (performance.now() - start < budget)
  }
  const pending = (at: number) => pieces.filter((p) => !built.has(p) && near(p, at, 0)).length
  return { built, update, pending }
}

export async function scenery(scene: T.Scene, world: T.Object3D, start: number, fleet: Promise<FleetKit>) {
  const loader = new T.TextureLoader()
  const [sky, surfaces, corridor, vehicles] = await Promise.all([
    loader.loadAsync('./sky.webp'),
    loadSurfaces(),
    loadCorridor(),
    fleet,
  ])
  sky.mapping = T.EquirectangularReflectionMapping
  sky.colorSpace = T.SRGBColorSpace
  scene.background = sky
  scene.backgroundRotation.y = 0.32
  concrete = surfaces.concrete
  platform = surfaces.platform
  trackBed = surfaces.track
  await stage(45, 'Building city scenery…', 'Map data © OpenStreetMap contributors')
  const city = cityStream(world, corridor, surfaces.asphalt, vehicles)
  // Merged chunks carry their tints per vertex.
  for (const m of [solid, bulbs, concrete, platform, trackBed, surfaces.asphalt])
    (m as T.MeshLambertMaterial).vertexColors = true
  for (const m of [solid, concrete, platform, trackBed]) patch(m, { station: true })
  const ground = new T.Mesh(
    new T.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2),
    // Pushed back in depth so the roads and parks lying on it always win.
    new T.MeshLambertMaterial({ color: '#99978a', polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 }),
  )
  // Drawn after the city, so that hidden stretches of it cost nothing.
  ground.renderOrder = 1
  scene.add(ground)
  // Fades out above the roofs, so the far city melts into the sky.
  const fade = canvas(4, 64, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 64)
    g.addColorStop(0, '#000')
    g.addColorStop(0.2, '#fff')
    c.fillStyle = g
    c.fillRect(0, 0, 4, 64)
  })
  fade.colorSpace = T.NoColorSpace
  const haze = new T.Mesh(
    new T.CylinderGeometry(1, 1, 0.34, 48, 1, true),
    new T.MeshBasicMaterial({ side: T.BackSide, color: 0xd1deeb, alphaMap: fade, transparent: true, depthWrite: false }),
  )
  // Before the glazing, which must blend over it.
  haze.renderOrder = -1
  scene.add(haze)
  // The building worker gets going at once, alongside the rest of the loading.
  city.buildings.prefetch(start)
  const line = stream(world)
  const total = line.pending(start)
  for (let done = 0; line.pending(start); done++) {
    await stage(
      49 + Math.floor((18 * done) / total),
      'Building the route…',
      done + 1 + ' of ' + total + ' sections',
    )
    // A zero budget advances one step, so finish a section before the next paint.
    const left = line.pending(start)
    while (line.pending(start) === left) line.update(start, 0)
  }
  const sections = city.pending(start)
  while (city.pending(start)) {
    await stage(68, 'Building the city…', sections - city.pending(start) + 1 + ' of ' + sections + ' blocks')
    const left = city.pending(start)
    while (city.pending(start) === left) city.update(start, 1000, 0)
  }
  return {
    corridor,
    vehicles,
    traffic: city.traffic,
    trees: city.trees,
    buildings: city.buildings,
    haze: haze.material,
    steel: surfaces.steel,
    updateScene: (p: number, far: number, budget = 3) => {
      // Haze and ground stay under the train, in render space.
      const here = bend(0, -p)
      haze.position.set(here.x + world.position.x, -0.11 * far, here.z + world.position.z)
      ground.position.set(haze.position.x, base - 0.01, haze.position.z)
      haze.scale.setScalar(0.89 * far)
      const began = performance.now()
      line.update(p, budget)
      // The city takes what the viaduct left of the frame's budget.
      city.update(p, far, Math.max(1, budget - (performance.now() - began)))
      for (const { from, to, rail, groups } of line.built) {
        // Stations stay visible; only the long run of chunks is distance culled.
        if (rail) {
          const visible = Math.abs((from + to) / 2 - p) < far + 70
          for (const group of groups) group.visible = visible
        }
      }
    },
  }
}
