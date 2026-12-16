import { stage } from './loading'
import * as T from 'three'
import { loadSurfaces, tiledBox } from './materials'
import { bend, clearOfTrack, guideway } from './guideway'
import { mergeSteps, type Part } from './merge'
import { stations } from './sim'

let seed = 601
function rand() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}
function pick<T>(a: T[]) {
  return a[Math.floor(rand() * a.length)]
}
const box = new T.BoxGeometry(),
  cyl = new T.CylinderGeometry(0.5, 0.5, 1, 12),
  crown = canopy()
const solid = new T.MeshLambertMaterial()
const bulbs = new T.MeshBasicMaterial()
const head = new T.SphereGeometry(0.5, 8, 6)
const facades: T.Material[] = []
let concrete: T.Material, leaf: T.Material, trackBed: T.Material, asphalt: T.Material, platform: T.Material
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
function facade(type: number, plaster: T.MeshStandardMaterial) {
  const map = canvas(512, 768, (c) => {
    const glass = type === 4
    c.fillStyle = glass ? '#7092a1' : '#fffcf7'
    c.fillRect(0, 0, 512, 768)
    if (!glass) {
      c.globalAlpha = 0.74
      c.drawImage(plaster.map!.image as HTMLImageElement, 0, 0, 512, 768)
      c.globalAlpha = 1
    }
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 4; i++) {
        let x = i * 128,
          y = j * 128
        const balcony = (type === 1 && i % 2 === 0) || (type === 2 && i === 1)
        const w = glass ? 125 : balcony ? 118 : type === 3 ? 55 : 85
        x += (128 - w) / 2
        const h = glass ? 124 : balcony ? 103 : 72
        const yy = y + (glass ? 2 : 18)
        c.fillStyle = glass ? '#325775' : '#c2bab2'
        c.fillRect(x - 3, yy - 3, w + 6, h + 9)
        c.fillStyle = pick(
          glass ? ['#54869b', '#487489', '#74a6b5'] : ['#385163', '#263945', '#465766', '#647581', '#252e32'],
        )
        c.fillRect(x, yy, w, h)
        if (rand() < 0.37) {
          c.fillStyle = pick(['#849398', '#bec6c3', '#f0debc', '#87949a'])
          c.fillRect(x + 1, yy + 1, w * 0.45, h * 0.88)
        }
        c.fillStyle = 'rgba(15,18,24,.45)'
        c.fillRect(x, yy, w, glass ? 4 : 11)
        c.fillStyle = '#a4a59f'
        c.fillRect(x + w * 0.5, yy, 3, h)
        c.fillRect(x, yy + h * 0.6, w, 2)
        if (balcony) {
          c.fillStyle = '#31363b'
          c.fillRect(x, yy + 59, w, 4)
          for (let q = 0; q < w; q += 10) c.fillRect(x + q, yy + 62, 2, 32)
          c.fillStyle = '#dfded3'
          c.fillRect(x - 5, yy + 85, w + 10, 21)
          if (rand() < 0.6) {
            c.fillStyle = pick(['#ad4343', '#197992', '#df8934', '#fafafa'])
            c.fillRect(x + 20, yy + 61, 29, 26)
          }
        }
        if (!glass && rand() < 0.34) {
          c.fillStyle = '#6d6962'
          c.fillRect(x + 9, yy + h + 5, 36, 22)
          c.fillStyle = '#e4e2d6'
          c.fillRect(x + 7, yy + h + 4, 35, 19)
          c.fillStyle = '#797d79'
          c.beginPath()
          c.arc(x + 19, yy + h + 13, 8, 0, 7)
          c.fill()
        }
        if (!glass) {
          c.fillStyle = 'rgba(28,29,34,.21)'
          c.fillRect(i * 128, y, 128, 7)
        }
      }
    for (let k = 0; k < 3000; k++) {
      c.fillStyle = 'rgba(20,19,16,.055)'
      c.fillRect(rand() * 512, rand() * 768, rand() * 4, rand() * 10)
    }
  })
  if (type === 4) return new T.MeshStandardMaterial({ map, metalness: 0.32, roughness: 0.27 })
  return new T.MeshStandardMaterial({
    map,
    normalMap: plaster.normalMap,
    normalScale: plaster.normalScale,
    roughnessMap: plaster.roughnessMap,
  })
}
// Low-poly crown, jittered by vertex position so shared corners stay joined.
function canopy() {
  const geometry = new T.IcosahedronGeometry(1, 1)
  const points = geometry.attributes.position,
    v = new T.Vector3()
  for (let i = 0; i < points.count; i++) {
    v.fromBufferAttribute(points, i)
    const key = Math.round(v.x * 100) * 12.9898 + Math.round(v.y * 100) * 78.233 + Math.round(v.z * 100) * 37.719
    const noise = Math.sin(key + 601) * 43758.5453
    v.multiplyScalar(0.76 + 0.42 * (noise - Math.floor(noise)))
    points.setXYZ(i, v.x, v.y, v.z)
    // Radial normals shade the crown as one soft mass instead of hard facets.
    v.normalize()
    geometry.attributes.normal.setXYZ(i, v.x, v.y, v.z)
  }
  return geometry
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
      mesh.castShadow = cast && material !== leaf && (!station || material === solid)
      mesh.receiveShadow = shadows
      // Low-cost reflection pass includes the skyline, foliage and station shell.
      // Omit fasteners, under-track geometry and the traffic below the viaduct.
      if (station || material === leaf || facades.includes(material)) mesh.layers.enable(7)
      group.add(mesh)
      yield
    }
  }
}
const base = -14
const roof = '#baa995',
  metal = '#687781',
  light = '#e9e7dc'
function* city(b: Batch, z0: number) {
  const add = b.add.bind(b)
  for (const side of [-1, 1]) {
    for (let row = 0; row < 9; row++) {
      for (let k = 0; k < 6; k++) {
        const z = z0 + 24 * k + rand() * 5
        const x = 2.15 + side * (35 + row * 29 + rand() * 9)
        if (rand() < (row === 0 ? 0.42 : 0.15)) continue
        // Curves and switchbacks must not put a building on the line.
        const spot = bend(x, z)
        if (!clearOfTrack(spot.x, spot.z, 30)) continue
        b.anchor = z
        const w = 11 + rand() * 11,
          d = 12 + rand() * 9,
          h = (row < 2 ? 6 : 10) + Math.floor(rand() * (row < 2 ? 6 : 11)) * 3
        const y = base + h
        const type = rand() < 0.12 ? 4 : Math.floor(rand() * 4)
        const col =
          type === 4
            ? '#ffffff'
            : pick([
                '#ffedda',
                '#edc8a1',
                '#ecebdc',
                '#dabab2',
                '#f9efe0',
                '#d2d6cc',
                '#c78970',
                '#f2d6c1',
                '#d7d6ba',
                '#c2d5d7',
              ])
        add(x, base + h / 2, z, w, h, d, col, facades[type])
        add(x, y, z, w + 0.35, 0.32, d + 0.4, roof)
        add(x, y + 1.5, z, 5, 3, 4, col)
        add(x + 3, y + 1.2, z + 4, 2.4, 2.4, 2.4, '#454440', solid, cyl)
        if (row < 3) {
          for (let s of [-1, 1]) {
            add(x + s * (w / 2 - 0.08), y + 0.4, z, 0.18, 0.8, d, col)
            add(x, y + 0.4, z + (s * d) / 2, w, 0.8, 0.17, col)
          }
          if (type === 1 || type === 2) {
            for (let f = 0; f < 6; f++)
              add(x - side * (w / 2 + 0.3), base + (f * h) / 6 + 0.2, z, 1, 0.23, d + 0.2, light)
          }
          add(x - (side * w) / 2, y - h / 2, z + d * 0.42, 0.24, h, 0.18, '#86796a')
          if (rand() < 0.4) {
            add(x - 2, y + 3, z - 4, 0.08, 6, 0.08, metal)
            add(x - 2, y + 5.8, z - 4, 1.4, 0.045, 0.045, metal)
          }
        }
      }
      yield
    }
    for (let i = 0; i < 95; i++) {
      const x = 2.15 + side * (14 + rand() ** 2 * 62),
        z = z0 + rand() * 144
      const size = 5 + rand() * 8.5,
        y = base + size * (0.58 + rand() * 0.46)
      const spot = bend(x, z)
      if (!clearOfTrack(spot.x, spot.z, 11)) continue
      b.anchor = z
      add(x, (base + y) / 2, z, 0.36, y - base, 0.38, '#5a4833')
      const col = pick(['#faffe1', '#cde6df', '#d2dcaf', '#a9cfc2', '#ffffcb'])
      add(x, y, z, size * 0.44, size * 0.4, size * 0.44, col, leaf, crown, 0, x * 1.7 + z)
    }
    yield
    b.anchor = undefined
    const sx = 2.15 + side * 7
    add(sx, base + 0.02, z0 + 72, 11, 0.05, 144, '#c4c5c6', asphalt)
    for (let j = 0; j < 48; j++) {
      add(sx + side * 5.44, base + 0.15, z0 + 1.5 + j * 3, 0.28, 0.27, 3, j % 2 ? '#393f41' : '#e6ded2')
      add(sx - side * 5.32, base + 0.15, z0 + 1.5 + j * 3, 0.46, 0.27, 3, j % 2 ? '#f8c749' : '#272e31')
    }
    for (let j = 0; j < 6; j++) {
      const x = sx + side * 5.7,
        z = z0 + 12 + 24 * j
      b.anchor = z
      add(x, base + 5.45, z, 0.13, 11, 0.13, metal)
      b.beam([x, base + 10.38, z], [x - side * 2.5, base + 11.4, z], 0.09, 0.09, metal)
      add(x - side * 2.8, base + 11.36, z, 1.03, 0.17, 0.4, '#34424b')
      add(x - side * 2.8, base + 11.25, z, 0.85, 0.065, 0.34, '#fff7d6', bulbs)
    }
    for (let i = 0; i < 16; i++) {
      b.anchor = z0 + i * 9
      add(sx, base + 0.07, z0 + i * 9, 0.15, 0.02, 4, light)
      if (rand() < 0.5) continue
      const x = sx + pick([-2.4, 2.4]),
        z = z0 + i * 9
      const bus = rand() < 0.25
      add(
        x,
        base + (bus ? 1.5 : 0.72),
        z,
        2,
        bus ? 2.8 : 1,
        bus ? 8 : 4,
        pick(['#127467', '#f1ca42', '#ebebe6', '#b1322c', '#46818e']),
      )
      add(x, base + (bus ? 2.2 : 1.38), z, bus ? 2.02 : 1.8, bus ? 1 : 0.56, bus ? 7.6 : 2.4, '#253444')
      for (let s of [-1, 1]) {
        for (let dir of [-1, 1]) {
          add(
            x + 0.95 * s,
            base + 0.41,
            z + dir * (bus ? 2.61 : 1.27),
            0.25,
            0.75,
            0.75,
            '#222426',
            solid,
            cyl,
            0,
            0,
            1.57,
          )
          add(
            x + 0.6 * s,
            base + 0.87,
            z + dir * (bus ? 4 : 2),
            0.42,
            0.19,
            0.045,
            dir === 1 ? '#d63821' : '#fff8cd',
          )
        }
        if (bus)
          for (let k = -3; k <= 3; k++) add(x + 1.02 * s, base + 2.18, z + k, 0.048, 1.04, 0.063, metal)
      }
      add(x, base + 0.093, z, 2.37, 0.03, bus ? 8.26 : 4.45, '#303336')
      add(x, base + (bus ? 2.93 : 1.7), z, 1.93, 0.13, bus ? 8 : 2.6, light)
    }
    b.anchor = undefined
    yield
  }
}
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
}
function seedFor(n: number) {
  return Math.imul(n + 601, 2654435761) >>> 0
}
const CHUNK = 144
const BEHIND = 600,
  AHEAD = 900,
  KEEP = 300

// One 144 m slice of city and viaduct, covering chainage 144j - 144 to 144j.
function* chunk(cityGroup: T.Group, railGroup: T.Group, j: number) {
  seed = seedFor(j)
  const z = -CHUNK * j
  const centre = bend(2.15, z + CHUNK / 2),
    origin = new T.Vector3(centre.x, 0, centre.z)
  const district = new Batch(origin),
    rails = new Batch(origin)
  yield* city(district, z)
  yield* guideway(rails, CHUNK * (j - 1), CHUNK * j, { concrete, trackBed, paint: solid })
  yield* district.finish(cityGroup, false)
  yield* rails.finish(railGroup)
}

type Piece = { from: number; to: number; groups: T.Group[]; build: () => Generator }

/** Builds the line around the train a few milliseconds at a time and drops what falls behind. */
function stream(scene: T.Object3D) {
  const pieces: Piece[] = []
  const piece = (from: number, to: number, count: number, build: (groups: T.Group[]) => Generator) => {
    const p: Piece = { from, to, groups: [], build: () => build((p.groups = Array.from({ length: count }, () => new T.Group()))) }
    pieces.push(p)
  }
  const end = stations[stations.length - 1].at + 250
  for (let j = -3; j <= Math.ceil((end + AHEAD) / CHUNK); j++)
    piece(CHUNK * (j - 1), CHUNK * j, 2, ([a, b]) => chunk(a, b, j))
  stations.forEach(({ at }, i) => piece(at - 130, at + 10, 1, ([group]) => station(group, i)))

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

export async function scenery(scene: T.Scene, world: T.Object3D, start: number) {
  const loader = new T.TextureLoader()
  const [sky, lightMap, surfaces] = await Promise.all([
    loader.loadAsync('./sky.webp'),
    loader.loadAsync('./lighting.jpg'),
    loadSurfaces(),
  ])
  sky.mapping = T.EquirectangularReflectionMapping
  sky.colorSpace = T.SRGBColorSpace
  lightMap.mapping = T.EquirectangularReflectionMapping
  lightMap.colorSpace = T.SRGBColorSpace
  scene.background = sky
  scene.environment = lightMap
  scene.environmentIntensity = 0.52
  scene.backgroundRotation.y = 0.32
  concrete = surfaces.concrete
  platform = surfaces.platform
  trackBed = surfaces.track
  asphalt = surfaces.asphalt
  await stage(45, 'Building city scenery…', 'Trees and building façades')
  leaf = new T.MeshLambertMaterial({ color: '#3f7537' })
  for (let n = 0; n < 5; n++) facades.push(facade(n, surfaces.plaster))
  // Merged chunks carry their tints per vertex.
  for (const m of [solid, bulbs, leaf, concrete, platform, trackBed, asphalt, ...facades])
    (m as T.MeshLambertMaterial).vertexColors = true
  const ground = new T.Mesh(
    new T.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2),
    new T.MeshLambertMaterial({ color: '#7a8852' }),
  )
  // Drawn after the city, so that hidden stretches of it cost nothing.
  ground.renderOrder = 1
  scene.add(ground)
  const haze = new T.Mesh(
    new T.CylinderGeometry(1, 1, 0.34, 48, 1, true),
    new T.MeshBasicMaterial({ side: T.BackSide, color: 0xd1deeb }),
  )
  scene.add(haze)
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
  return {
    steel: surfaces.steel,
    updateScene: (p: number, far: number, budget = 3) => {
      // Haze and ground stay under the train, in render space.
      const here = bend(0, -p)
      haze.position.set(here.x + world.position.x, -0.138 * far, here.z + world.position.z)
      ground.position.set(haze.position.x, base - 0.01, haze.position.z)
      haze.scale.setScalar(0.89 * far)
      line.update(p, budget)
      for (const { from, to, groups } of line.built) {
        // Stations stay visible; only the long run of chunks is distance culled.
        if (groups.length === 2) {
          const visible = Math.abs((from + to) / 2 - p) < far + 70
          for (const group of groups) group.visible = visible
        }
      }
    },
  }
}
