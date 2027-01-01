// Six hand-built landmarks beside the line. Each replaces the generic OSM extrusion of
// one mapped building; position, footprint size, orientation and facing come from the
// OSM footprint through src/landmarks.data.ts. All textures are painted in code.
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createGlassMaterial } from './glass/material'
import { reflect } from './nightlight'
import { GROUND } from './city'
import { landmarkSites, type LandmarkSite } from './landmarks.data'

const yAxis = new T.Vector3(0, 1, 0)
const UNIT_BOX = new T.BoxGeometry(1, 1, 1)
const UNIT_SPHERE = new T.SphereGeometry(1, 16, 12)
const UNIT_HEMI = new T.SphereGeometry(1, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2)

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function paint(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  draw(el.getContext('2d')!)
  const tex = new T.CanvasTexture(el)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** Draws a pointed (Indo-Saracenic) arch path. */
function pointedArch(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rise = 0.42) {
  const apex = y - h,
    spring = y - h * rise,
    mid = x + w / 2
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(x, spring)
  c.quadraticCurveTo(x + w * 0.22, apex + h * 0.16, mid, apex)
  c.quadraticCurveTo(x + w * 0.78, apex + h * 0.16, x + w, spring)
  c.lineTo(x + w, y)
  c.closePath()
}

function brickFill(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, R: () => number) {
  const bh = 8,
    bw = 22
  c.fillStyle = '#8d3d30'
  c.fillRect(x, y, w, h)
  for (let row = 0; row * bh < h; row++) {
    const off = (row % 2) * (bw / 2)
    for (let bx = -bw; bx < w; bx += bw) {
      const tones = ['#9f4938', '#a6503d', '#964234', '#ad5843', '#a04a39']
      c.fillStyle = tones[Math.floor(R() * tones.length)]
      c.fillRect(x + bx + off + 1, y + row * bh + 1, bw - 2, bh - 2)
    }
  }
}

function textPlate(text: string, w: number, h: number, bg: string, fg: string, size: number) {
  return paint(w, h, (c) => {
    c.fillStyle = bg
    c.fillRect(0, 0, w, h)
    c.strokeStyle = 'rgba(255,255,255,.22)'
    c.lineWidth = Math.max(2, h * 0.04)
    c.strokeRect(h * 0.08, h * 0.08, w - h * 0.16, h - h * 0.16)
    c.fillStyle = fg
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    let px = size
    c.font = `600 ${px}px system-ui, "Segoe UI", sans-serif`
    const room = w - h * 0.42
    const fit = c.measureText(text).width
    if (fit > room) {
      px = Math.floor((px * room) / fit)
      c.font = `600 ${px}px system-ui, "Segoe UI", sans-serif`
    }
    c.fillText(text, w / 2, h / 2 + px * 0.04)
  })
}

const textures = {
  stadium: paint(512, 256, (c) => {
    c.fillStyle = '#d5cfc1'
    c.fillRect(0, 0, 512, 256)
    c.fillStyle = '#35718f'
    c.fillRect(0, 0, 512, 22)
    c.fillStyle = 'rgba(255,255,255,.25)'
    c.fillRect(0, 3, 512, 3)
    for (let i = 0; i < 8; i++) {
      const x = i * 64
      c.fillStyle = i % 2 ? '#cfc8b9' : '#d8d2c4'
      c.fillRect(x, 22, 64, 214)
      c.fillStyle = '#2b4f63'
      c.fillRect(x + 15, 48, 34, 168)
      c.fillStyle = 'rgba(150,190,205,.3)'
      c.beginPath()
      c.moveTo(x + 15, 150)
      c.lineTo(x + 49, 86)
      c.lineTo(x + 49, 118)
      c.lineTo(x + 15, 182)
      c.closePath()
      c.fill()
      c.fillStyle = '#93a0a3'
      c.fillRect(x + 15, 108, 34, 4)
      c.fillRect(x + 31, 48, 2, 168)
      c.fillStyle = '#e4ded0'
      c.fillRect(x + 11, 41, 42, 7)
      c.fillStyle = 'rgba(60,55,46,.25)'
      c.fillRect(x, 22, 3, 214)
    }
    c.fillStyle = '#9e988c'
    c.fillRect(0, 232, 512, 24)
  }),
  conference: paint(512, 256, (c) => {
    c.fillStyle = '#ddd6c7'
    c.fillRect(0, 0, 512, 256)
    c.fillStyle = 'rgba(130,120,104,.16)'
    for (let y = 0; y < 256; y += 32) c.fillRect(0, y, 512, 2)
    for (let row = 0; row < 2; row++) {
      const y = row ? 148 : 44
      c.fillStyle = '#2b4c5b'
      c.fillRect(10, y, 492, 58)
      c.fillStyle = 'rgba(150,196,208,.28)'
      for (let i = 0; i < 8; i++) {
        c.beginPath()
        c.moveTo(12 + i * 62, y + 54)
        c.lineTo(38 + i * 62, y + 4)
        c.lineTo(56 + i * 62, y + 4)
        c.lineTo(30 + i * 62, y + 54)
        c.closePath()
        c.fill()
      }
      c.fillStyle = '#c9c1b0'
      for (let i = 0; i <= 8; i++) c.fillRect(i * 64 - 3, y - 4, 6, 66)
      c.fillStyle = '#ebe5d8'
      c.fillRect(0, y + 58, 512, 8)
      c.fillStyle = 'rgba(70,60,48,.25)'
      c.fillRect(0, y + 66, 512, 4)
    }
    c.fillStyle = '#e9e3d6'
    c.fillRect(0, 0, 512, 18)
    c.fillStyle = 'rgba(70,60,48,.22)'
    c.fillRect(0, 18, 512, 4)
    c.fillStyle = '#b6af9f'
    c.fillRect(0, 238, 512, 18)
  }),
  sonargaon: paint(512, 512, (c) => {
    c.fillStyle = '#c8b594'
    c.fillRect(0, 0, 512, 512)
    for (let row = 0; row < 8; row++) {
      const y = row * 64
      c.fillStyle = row % 2 ? '#bfa987' : '#cdb997'
      c.fillRect(0, y + 22, 512, 42)
      c.fillStyle = '#2c505f'
      c.fillRect(0, y + 24, 512, 24)
      c.fillStyle = 'rgba(158,196,204,.25)'
      for (let i = 0; i < 8; i++) {
        c.beginPath()
        c.moveTo(i * 64 + 4, y + 47)
        c.lineTo(i * 64 + 30, y + 25)
        c.lineTo(i * 64 + 44, y + 25)
        c.lineTo(i * 64 + 18, y + 47)
        c.closePath()
        c.fill()
      }
      c.fillStyle = '#d7c3a0'
      for (let i = 0; i <= 4; i++) c.fillRect(i * 128 - 7, y, 14, 64)
      c.fillStyle = '#e5d7ba'
      c.fillRect(0, y + 48, 512, 5)
      c.fillStyle = 'rgba(74,58,38,.3)'
      c.fillRect(0, y + 53, 512, 4)
      c.fillStyle = 'rgba(74,58,38,.22)'
      c.fillRect(0, y, 512, 3)
    }
    c.fillStyle = '#e2d4b8'
    c.fillRect(0, 0, 512, 14)
  }),
  museum: paint(512, 256, (c) => {
    c.fillStyle = '#dcd4c3'
    c.fillRect(0, 0, 512, 256)
    c.fillStyle = 'rgba(120,108,88,.14)'
    for (let x = 0; x < 512; x += 64) c.fillRect(x, 0, 2, 256)
    for (let i = 0; i < 3; i++) {
      const y = 30 + i * 68
      for (const bx of [0, 256]) {
        for (const wx of [38, 146]) {
          const x = bx + wx
          c.fillStyle = '#bcb29d'
          c.fillRect(x - 8, y - 8, 92, 60)
          c.fillStyle = '#2e4753'
          c.fillRect(x, y, 76, 46)
          c.fillStyle = 'rgba(150,186,196,.25)'
          c.beginPath()
          c.moveTo(x, y + 34)
          c.lineTo(x + 30, y)
          c.lineTo(x + 46, y)
          c.lineTo(x + 14, y + 46)
          c.closePath()
          c.fill()
          c.fillStyle = '#a79c86'
          c.fillRect(x + 37, y, 2, 46)
          c.fillRect(x, y + 22, 76, 2)
          c.fillStyle = '#ede7da'
          c.fillRect(x - 12, y - 16, 100, 8)
          c.fillStyle = 'rgba(60,52,40,.28)'
          c.fillRect(x - 12, y - 8, 100, 4)
        }
      }
      c.fillStyle = 'rgba(110,98,80,.2)'
      c.fillRect(0, y + 56, 512, 4)
    }
    c.fillStyle = '#ece5d5'
    c.fillRect(0, 0, 512, 20)
    c.fillStyle = 'rgba(70,60,46,.28)'
    c.fillRect(0, 20, 512, 5)
    c.fillStyle = '#a39b8c'
    c.fillRect(0, 234, 512, 22)
    const R = rng(77)
    for (let k = 0; k < 260; k++) {
      c.fillStyle = 'rgba(72,62,48,.06)'
      c.fillRect(R() * 512, R() * 256, 2 + R() * 5, 6 + R() * 16)
    }
  }),
  curzon: paint(512, 256, (c) => {
    const R = rng(31)
    brickFill(c, 0, 0, 512, 256, R)
    // Stone plinth and cornice.
    c.fillStyle = '#d9cdb4'
    c.fillRect(0, 238, 512, 18)
    c.fillStyle = 'rgba(70,48,34,.35)'
    c.fillRect(0, 238, 512, 3)
    c.fillStyle = '#e0d4ba'
    c.fillRect(0, 0, 512, 22)
    c.fillStyle = 'rgba(70,48,34,.28)'
    c.fillRect(0, 22, 512, 5)
    for (let i = 0; i < 32; i++) c.fillStyle = R() < 0.5 ? '#d0c2a5' : '#e8dcc4', c.fillRect(i * 16 + 2, 3, 9, 15)
    // Two pointed arch bays with cream surrounds and pilasters.
    for (let bay = 0; bay < 2; bay++) {
      const x = bay * 256
      c.fillStyle = '#d7c9ad'
      c.fillRect(x + 8, 22, 18, 216)
      c.fillRect(x + 224, 22, 18, 216)
      c.fillStyle = 'rgba(60,40,28,.25)'
      c.fillRect(x + 26, 22, 4, 216)
      // Cusped outer frame.
      pointedArch(c, x + 38, 238, 174, 176, 0.45)
      c.fillStyle = '#e3d6bb'
      c.fill()
      c.lineWidth = 5
      c.strokeStyle = 'rgba(80,52,36,.35)'
      c.stroke()
      pointedArch(c, x + 54, 238, 142, 152, 0.45)
      c.fillStyle = '#27383c'
      c.fill()
      // Glass reflection and inner colonnettes.
      c.save()
      pointedArch(c, x + 54, 238, 142, 152, 0.45)
      c.clip()
      c.fillStyle = 'rgba(130,170,178,.24)'
      c.beginPath()
      c.moveTo(x + 54, 160)
      c.lineTo(x + 140, 80)
      c.lineTo(x + 176, 80)
      c.lineTo(x + 90, 238)
      c.lineTo(x + 54, 238)
      c.closePath()
      c.fill()
      c.fillStyle = '#3d5154'
      c.fillRect(x + 122, 100, 5, 138)
      c.fillRect(x + 60, 148, 130, 4)
      c.fillStyle = 'rgba(225,208,170,.4)'
      c.fillRect(x + 70, 104, 42, 36)
      c.fillRect(x + 136, 104, 42, 36)
      c.restore()
      // Cream banded columns inside the arch.
      for (const cx of [x + 52, x + 190]) {
        c.fillStyle = '#dfd2b6'
        c.fillRect(cx, 148, 10, 90)
        c.fillStyle = '#a59172'
        c.fillRect(cx, 172, 10, 4)
        c.fillRect(cx, 204, 10, 4)
      }
      // Spandrel roundels.
      for (const rx of [x + 46, x + 210]) {
        c.fillStyle = '#e0d3b8'
        c.beginPath()
        c.arc(rx, 54, 11, 0, 7)
        c.fill()
        c.fillStyle = '#8c7a5d'
        c.beginPath()
        c.arc(rx, 54, 5, 0, 7)
        c.fill()
      }
    }
    // Weathering.
    for (let k = 0; k < 80; k++) {
      c.fillStyle = 'rgba(50,30,22,.08)'
      c.fillRect(R() * 512, 22 + R() * 216, 2 + R() * 4, 8 + R() * 20)
    }
  }),
  mosque: paint(512, 512, (c) => {
    const R = rng(51)
    c.fillStyle = '#dcd5c5'
    c.fillRect(0, 0, 512, 512)
    c.fillStyle = 'rgba(120,112,96,.2)'
    for (let y = 0; y < 512; y += 64) c.fillRect(0, y, 512, 3)
    for (let bay = 0; bay < 2; bay++) {
      const x = bay * 256
      c.fillStyle = '#cfc7b4'
      c.fillRect(x, 0, 16, 512)
      c.fillRect(x + 240, 0, 16, 512)
      // Geometric concrete screen: stepped diamonds in recessed rectangles.
      for (let row = 0; row < 6; row++) {
        const y = 24 + row * 78
        c.fillStyle = '#c6bea9'
        c.fillRect(x + 28, y, 200, 64)
        c.fillStyle = '#e6dfd0'
        c.fillRect(x + 32, y + 4, 192, 56)
        for (let k = 0; k < 4; k++) {
          const cx = x + 56 + k * 48,
            cy = y + 32
          c.save()
          c.translate(cx, cy)
          c.rotate(Math.PI / 4)
          c.fillStyle = '#b8af98'
          c.fillRect(-15, -15, 30, 30)
          c.fillStyle = '#dad2bf'
          c.fillRect(-11, -11, 22, 22)
          c.fillStyle = '#8e8878'
          c.fillRect(-5, -5, 10, 10)
          c.restore()
        }
        c.fillStyle = 'rgba(70,64,52,.25)'
        c.fillRect(x + 28, y + 60, 200, 4)
      }
      // Narrow blue-green glazing strips between the panels.
      for (let k = 0; k < 3; k++) {
        const gx = x + 78 + k * 62
        c.fillStyle = '#25464f'
        c.fillRect(gx, 20, 12, 472)
        c.fillStyle = 'rgba(160,200,206,.25)'
        c.fillRect(gx + 2, 20, 3, 472)
      }
    }
    c.fillStyle = '#e8e1d2'
    c.fillRect(0, 0, 512, 16)
    c.fillStyle = 'rgba(70,64,52,.3)'
    c.fillRect(0, 16, 512, 5)
    c.fillStyle = '#b3aa96'
    c.fillRect(0, 490, 512, 22)
    for (let k = 0; k < 180; k++) {
      c.fillStyle = 'rgba(70,62,50,.06)'
      c.fillRect(R() * 512, R() * 512, 2 + R() * 4, 8 + R() * 18)
    }
  }),
  mosqueArch: paint(512, 640, (c) => {
    c.fillStyle = '#ded7c7'
    c.fillRect(0, 0, 512, 640)
    c.fillStyle = 'rgba(120,112,96,.2)'
    for (let i = 0; i < 640; i += 80) c.fillRect(0, i, 512, 3)
    for (const x of [20, 472]) {
      c.fillStyle = '#cfc6b2'
      c.fillRect(x, 0, 20, 640)
    }
    // Outer decorated frame.
    pointedArch(c, 70, 632, 372, 560, 0.5)
    c.fillStyle = '#b6ad97'
    c.fill()
    pointedArch(c, 94, 626, 324, 522, 0.5)
    c.fillStyle = '#e6dfcf'
    c.fill()
    // Recessed blue-green glass arch.
    pointedArch(c, 118, 620, 276, 476, 0.5)
    c.fillStyle = '#1e3d48'
    c.fill()
    c.save()
    pointedArch(c, 118, 620, 276, 476, 0.5)
    c.clip()
    c.fillStyle = 'rgba(130,180,190,.2)'
    c.beginPath()
    c.moveTo(118, 420)
    c.lineTo(290, 200)
    c.lineTo(350, 200)
    c.lineTo(190, 620)
    c.lineTo(118, 620)
    c.closePath()
    c.fill()
    // Lattice doors and fanlight.
    c.strokeStyle = 'rgba(212,196,150,.6)'
    c.lineWidth = 4
    for (let x = 118; x <= 394; x += 46) {
      c.beginPath()
      c.moveTo(x, 356)
      c.lineTo(x, 620)
      c.stroke()
    }
    for (let y = 420; y < 620; y += 42) {
      c.beginPath()
      c.moveTo(118, y)
      c.lineTo(394, y)
      c.stroke()
    }
    for (let x = 146; x < 394; x += 46) {
      c.beginPath()
      c.moveTo(x, 356)
      c.lineTo(x + 23, 316)
      c.lineTo(x + 46, 356)
      c.stroke()
    }
    c.restore()
    // Diamond frieze above the arch and green cornice band.
    c.fillStyle = '#375b5b'
    c.fillRect(20, 34, 472, 26)
    c.fillStyle = '#d6c28e'
    for (let x = 40; x < 480; x += 34) {
      c.save()
      c.translate(x, 47)
      c.rotate(Math.PI / 4)
      c.fillRect(-8, -8, 16, 16)
      c.restore()
    }
  }),
}

class Geo {
  pos: number[] = []
  nrm: number[] = []
  col: number[] = []
  idx: number[] = []
  add(geo: T.BufferGeometry, m: T.Matrix4, color: T.ColorRepresentation) {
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
    }
    const index = geo.index
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i))
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i)
  }
  mesh(material: T.Material) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    const mesh = new T.Mesh(g, material)
    mesh.matrixAutoUpdate = false
    return mesh
  }
}

type Kind = 'matte' | 'metal' | 'glass'

function kit(group: T.Group) {
  const geos: Record<Kind, Geo> = { matte: new Geo(), metal: new Geo(), glass: new Geo() }
  const m = new T.Matrix4(),
    p = new T.Vector3(),
    s = new T.Vector3(),
    q = new T.Quaternion(),
    e = new T.Euler(),
    d = new T.Vector3()
  const matCache = new Map<string, T.MeshLambertMaterial>()
  function lam(tex: T.Texture, rx: number) {
    const key = tex.uuid + ':' + rx
    let mat = matCache.get(key)
    if (!mat) {
      const t = tex.clone()
      t.wrapS = T.RepeatWrapping
      t.wrapT = T.ClampToEdgeWrapping
      t.repeat.set(rx, 1)
      t.needsUpdate = true
      mat = new T.MeshLambertMaterial({ map: t })
      matCache.set(key, mat)
    }
    return mat
  }
  return {
    box(w: number, h: number, d0: number, x: number, y: number, z: number, color: string, ry = 0, rx = 0, rz = 0, kind: Kind = 'matte') {
      e.set(rx, ry, rz, 'YXZ')
      q.setFromEuler(e)
      m.compose(p.set(x, y, z), q, s.set(w, h, d0))
      geos[kind].add(UNIT_BOX, m, color)
    },
    cyl(rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, color: string, rx = 0, rz = 0, kind: Kind = 'matte') {
      const g = new T.CylinderGeometry(rt, rb, h, seg)
      e.set(rx, 0, rz, 'YXZ')
      q.setFromEuler(e)
      m.compose(p.set(x, y, z), q, s.set(1, 1, 1))
      geos[kind].add(g, m, color)
      g.dispose()
    },
    ball(rx: number, ry: number, rz: number, x: number, y: number, z: number, color: string, half = false, kind: Kind = 'matte') {
      q.identity()
      m.compose(p.set(x, y, z), q, s.set(rx, ry, rz))
      geos[kind].add(half ? UNIT_HEMI : UNIT_SPHERE, m, color)
    },
    bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number, color: string, kind: Kind = 'metal') {
      d.set(bx - ax, by - ay, bz - az)
      const len = d.length()
      if (len < 1e-4) return
      d.normalize()
      q.setFromUnitVectors(yAxis, d)
      m.compose(p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, s.set(t, len, t))
      geos[kind].add(UNIT_BOX, m, color)
    },
    /** Box whose walls carry a tiled canvas texture, with three draw groups (sides, roof, ends). */
    wall(w: number, h: number, d0: number, x: number, y: number, z: number, tex: T.Texture, repFront: number, roof: string, repSide = repFront) {
      const g = new T.BoxGeometry(w, h, d0)
      g.clearGroups()
      g.addGroup(0, 12, 0)
      g.addGroup(12, 12, 1)
      g.addGroup(24, 12, 2)
      const mesh = new T.Mesh(g, [lam(tex, repSide), new T.MeshLambertMaterial({ color: roof }), lam(tex, repFront)])
      mesh.position.set(x, y, z)
      group.add(mesh)
      return mesh
    },
    plane(w: number, h: number, x: number, y: number, z: number, tex: T.Texture, lit = true) {
      const mesh = new T.Mesh(
        new T.PlaneGeometry(w, h),
        lit ? new T.MeshLambertMaterial({ map: tex }) : new T.MeshBasicMaterial({ map: tex }),
      )
      mesh.position.set(x, y, z)
      group.add(mesh)
      return mesh
    },
    finish(matte: T.Material, metal: T.Material, glass: T.Material) {
      for (const [kind, material] of [['matte', matte], ['metal', metal], ['glass', glass]] as const) {
        const geo = geos[kind]
        if (geo.pos.length) group.add(geo.mesh(material))
      }
    },
  }
}

const matteMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02 })
const metalMaterial = reflect(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.72 }))
const glassMaterial = createGlassMaterial({ vertexColors: true, pane: [1.4, 2.8], interior: {} })

/** Shaheed Suhrawardi Indoor Stadium (Mirpur): ribbed metal dome over a panelled hall. */
function stadium(group: T.Group, site: LandmarkSite) {
  const k = kit(group),
    { w, d } = site,
    hw = w * 0.68,
    hd = d * 0.6,
    base = 3.2,
    wallH = 14
  k.box(hw + 8, base, hd + 7, 0, base / 2, -1, '#b9b3a6')
  k.wall(hw, wallH, hd, 0, base + wallH / 2, 0, textures.stadium, 4, '#8d8a80', 4)
  // Fascia band.
  const fy = base + wallH - 0.3,
    blue = '#2d6886'
  k.box(hw + 1.4, 1.5, 0.8, 0, fy, hd / 2 + 0.4, blue, 0, 0, 0, 'metal')
  k.box(hw + 1.4, 1.5, 0.8, 0, fy, -hd / 2 - 0.4, blue, 0, 0, 0, 'metal')
  k.box(0.8, 1.5, hd + 1.4, hw / 2 + 0.4, fy, 0, blue, 0, 0, 0, 'metal')
  k.box(0.8, 1.5, hd + 1.4, -hw / 2 - 0.4, fy, 0, blue, 0, 0, 0, 'metal')
  // Elliptical dome with ribs.
  const dx = hw * 0.54,
    dz = hd * 0.54,
    dy = 12.5,
    y0 = base + wallH
  k.ball(dx, dy, dz, 0, y0, 0, '#9aabb4', true, 'metal')
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2
    let px = dx * 1.01 * Math.cos(a),
      py = y0 + 0.15,
      pz = dz * 1.01 * Math.sin(a)
    for (let j = 1; j <= 5; j++) {
      const phi = (j / 5) * (Math.PI / 2) * 0.97
      const nx = dx * 1.015 * Math.cos(phi) * Math.cos(a),
        ny = y0 + dy * 1.015 * Math.sin(phi),
        nz = dz * 1.015 * Math.cos(phi) * Math.sin(a)
      k.bar(px, py, pz, nx, ny, nz, 0.34, '#7f939f')
      px = nx
      py = ny
      pz = nz
    }
  }
  k.ball(dx * 0.12, 1.1, dz * 0.12, 0, y0 + dy - 0.2, 0, '#c7d0d4', false, 'metal')
  // Entrance stairs, glazing, canopy.
  for (let i = 0; i < 4; i++)
    k.box(26 - i * 2.2, 0.5, 1.7, 0, 0.25 + i * 0.42, hd / 2 + 5 - i * 1.1, '#d3cec1')
  k.box(19, 8.4, 0.5, 0, base + 4.2, hd / 2 + 0.35, '#2f576b', 0, 0, 0, 'glass')
  for (let i = -2; i <= 2; i++) k.box(0.35, 8.4, 0.7, i * 4.2, base + 4.2, hd / 2 + 0.5, '#c8cccb')
  k.box(23, 1.0, 10, 0, base + 8.7, hd / 2 + 5.2, '#c5cccf', 0, 0, 0, 'metal')
  for (const cx of [-9.5, -3.2, 3.2, 9.5])
    for (const cz of [hd / 2 + 1.2, hd / 2 + 9.2])
      k.cyl(0.42, 0.5, base + 8.3, 8, cx, (base + 8.3) / 2, cz, '#c8c4b7')
  k.plane(13, 2.1, 0, base + 10.6, hd / 2 + 5.3, textPlate('SHAHEED SUHRAWARDI INDOOR STADIUM', 1024, 160, '#1d455d', '#f1e9d2', 56))
  // Corner floodlight masts.
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * (hw / 2 + 2.2),
        z = sz * (hd / 2 + 1.6)
      k.cyl(0.26, 0.38, 22, 8, x, 11, z, '#6f777a', 0, 0, 'metal')
      k.box(3.4, 1.8, 0.7, x, 22.4, z, '#d9d6c6', Math.atan2(-x, -z), 0, 0, 'metal')
    }
  k.finish(matteMaterial, metalMaterial, glassMaterial)
}

/** Bangabandhu (Bangladesh-China Friendship) International Conference Centre, Agargaon. */
function conference(group: T.Group, site: LandmarkSite) {
  const k = kit(group),
    { w, d } = site
  k.box(w * 0.76, 2.0, d * 0.66, 0, 1.0, 0, '#d3ccbd')
  // Low terraces and steps.
  for (let i = 0; i < 3; i++) k.box(42 - i * 3, 0.5, 1.8, 0, 0.25 + i * 0.5, d * 0.33 + 2.6 - i * 1.0, '#ddd6c7')
  // Flanking wings with ribbon glazing.
  k.wall(38, 15, 40, -w * 0.27, 2 + 7.5, -6, textures.conference, 4, '#8d897f', 4)
  k.wall(38, 15, 40, w * 0.27, 2 + 7.5, -6, textures.conference, 4, '#8d897f', 4)
  // Central glazed rotunda with concrete fins and rings.
  const rz = -4,
    rad = 21
  k.cyl(rad, rad, 19.5, 36, 0, 2 + 9.75, rz, '#4a7b92', 0, 0, 'glass')
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2
    k.box(0.7, 20, 1.5, Math.cos(a) * (rad + 0.2), 2 + 9.9, rz + Math.sin(a) * (rad + 0.2), '#e2dccf', -a + Math.PI / 2)
  }
  for (const y of [2.7, 11.6, 20.2]) k.cyl(rad + 0.8, rad + 0.8, 1.2, 36, 0, y, rz, '#e9e3d6')
  // Sweeping metal crown roof.
  k.ball(rad + 4.5, 7.4, rad + 4.5, 0, 21.4, rz, '#bfc8cc', true, 'metal')
  k.cyl(3.2, 4.6, 2.4, 20, 0, 28.4, rz, '#8d9aa1', 0, 0, 'metal')
  // Glass entrance hall and wide cantilevered canopy.
  k.box(34, 12, 1.0, 0, 8, d * 0.29, '#3a6478', 0, 0, 0, 'glass')
  for (let i = -4; i <= 4; i++) k.box(0.55, 12, 1.4, i * 4.1, 8, d * 0.295, '#d5d0c2')
  k.box(46, 1.3, 19, 0, 14.6, d * 0.29 + 8, '#d7d2c5', 0, 0, 0, 'metal')
  for (const cx of [-19, -10, 10, 19])
    k.cyl(0.55, 0.68, 14, 10, cx, 7, d * 0.29 + 15.5, '#d8d3c6')
  k.plane(38, 2.2, 0, 16.7, d * 0.29 + 17.55, textPlate('BANGLADESH-CHINA FRIENDSHIP CONFERENCE CENTRE', 1400, 128, '#254c5c', '#f0e7cf', 46))
  // Blank banner panels, reflecting pool and flagpoles.
  for (const sx of [-1, 1]) {
    k.box(14, 5, 0.5, sx * 33, 6, d * 0.29 + 2, '#c8c2b2')
    k.box(12, 3.6, 0.6, sx * 33, 6, d * 0.29 + 2.3, sx < 0 ? '#9a4036' : '#2a6a5f')
    k.box(18, 0.25, 7, sx * 32, 2.2, d * 0.29 + 17, '#3f6e7b', 0, 0, 0, 'glass')
  }
  for (let i = 0; i < 8; i++) {
    const x = -21 + i * 6,
      z = d * 0.33 + 8
    k.cyl(0.12, 0.16, 11, 6, x, 5.5, z, '#d9d6cc')
    const cols = ['#2c7a53', '#c8452f', '#2a5c96', '#d6a531']
    k.box(2.2, 1.3, 0.08, x + 1.2, 10.2, z, cols[i % 4])
  }
  k.finish(matteMaterial, metalMaterial, glassMaterial)
}

/** Pan Pacific Sonargaon hotel, Karwan Bazar: podium, tower, pool terrace and porte-cochere. */
function sonargaon(group: T.Group, site: LandmarkSite) {
  const k = kit(group),
    { w, d } = site
  const pw = Math.min(w * 0.84, 56),
    pd = 40,
    pz = 14
  k.wall(pw, 10.5, pd, 0, 5.25, pz, textures.sonargaon, 4, '#8f887a', 3)
  // Tower rising behind the podium.
  const tw = 34,
    td = 20,
    tx = -4,
    tz = -14,
    th = site.h - 8
  k.wall(tw, th, td, tx, 8 + th / 2, tz, textures.sonargaon, 3, '#938b7d', 2)
  // Vertical piers and crown.
  for (const sx of [-1, 1]) {
    k.box(2.6, th + 1, td + 1.4, tx + sx * (tw / 2 - 0.6), 8 + th / 2, tz, '#d3c1a0')
    k.box(1.6, th, 1.8, tx + sx * 7, 8 + th / 2, tz + td / 2 + 0.3, '#decbaa')
    k.box(1.6, th, 1.8, tx + sx * 7, 8 + th / 2, tz - td / 2 - 0.3, '#decbaa')
  }
  k.box(tw + 2.4, 2.6, td + 2.4, tx, 8 + th + 1.2, tz, '#d8c6a5')
  k.box(tw * 0.48, 4.2, td * 0.5, tx, 8 + th + 4.4, tz - 2, '#bfa989')
  k.box(tw * 0.34, 2.2, td * 0.34, tx + 3, 8 + th + 7.4, tz - 3, '#a8957a')
  // Rooftop plant and water tank.
  k.box(6, 2.6, 5, tx - 8, 8 + th + 4.5, tz + 3, '#9e978b')
  k.cyl(2.4, 2.4, 4, 10, tx + 11, 8 + th + 4.8, tz + 2, '#8f8779')
  // Balcony bands on the tower.
  for (let f = 0; f < 8; f++) {
    const y = 13 + f * 5.1
    if (y > 8 + th - 2) break
    k.box(tw + 1.8, 0.45, td + 1.8, tx, y, tz, '#ddcdae')
    k.box(tw + 2.4, 0.18, td + 2.4, tx, y - 0.3, tz, '#b7a584')
  }
  // Podium roof pool and terrace.
  const roofY = 10.5
  k.box(22, 0.35, 10, 11, roofY + 0.2, pz + 9, '#3d7f96', 0, 0, 0, 'glass')
  k.box(23.4, 0.3, 11.4, 11, roofY + 0.05, pz + 9, '#e1d5bc')
  for (let i = 0; i < 4; i++) {
    const x = 2 + i * 6,
      z = pz + 15.3
    k.cyl(0.08, 0.08, 2.3, 5, x, roofY + 1.15, z, '#8b8478')
    k.cyl(1.5, 0.2, 0.7, 8, x, roofY + 2.4, z, i % 2 ? '#e6dfd0' : '#c95f45')
  }
  // Ground-floor entrance and porte-cochere facing the line.
  const fz = pz + pd / 2
  k.box(18, 7.4, 0.6, 0, 3.7, fz + 0.25, '#2c4f5e', 0, 0, 0, 'glass')
  for (let i = -3; i <= 3; i++) k.box(0.5, 7.4, 0.8, i * 2.9, 3.7, fz + 0.4, '#d9c9a8')
  k.box(26, 0.9, 12, 0, 7.8, fz + 5.5, '#d9cfbc', 0, 0, 0, 'metal')
  k.box(26.6, 0.5, 12.6, 0, 8.4, fz + 5.5, '#8f6e4e')
  for (const cx of [-11, -4, 4, 11]) k.cyl(0.55, 0.72, 7.4, 10, cx, 3.7, fz + 10.6, '#e1d7c2')
  k.plane(13, 1.8, 0, 9.4, fz + 11.7, textPlate('SONARGAON', 768, 108, '#3c3328', '#e6c98a', 58))
  // Driveway and low garden walls.
  k.box(pw * 0.86, 0.12, 22, 0, 0.12, fz + 15, '#5e5c58')
  for (const sx of [-1, 1]) {
    k.box(12, 1.1, 0.5, sx * (pw / 2 - 7), 0.55, fz + 24, '#cfc5b0')
    k.cyl(2.6, 2.9, 0.9, 12, sx * (pw / 2 - 7), 0.45, fz + 22.5, '#b9a27d')
  }
  k.finish(matteMaterial, metalMaterial, glassMaterial)
}

/** Bangladesh National Museum, Shahbagh: long stone-clad block, colonnade and plaza. */
function museum(group: T.Group, site: LandmarkSite) {
  const k = kit(group),
    { w, d } = site
  const mw = 78,
    md = 42,
    mh = 13.5,
    mz = -14
  // Paved plaza and steps.
  k.box(w * 0.9, 1.2, d * 0.84, 0, 0.6, 4, '#c7bfae')
  for (let i = 0; i < 4; i++) k.box(34 - i * 2, 0.55, 1.8, 0, 1.2 + 0.275 + i * 0.55, 30 - i * 1.4, '#d8d0bf')
  // Main block and end pavilions.
  k.wall(mw, mh, md, 0, 1.2 + mh / 2, mz, textures.museum, 8, '#8b867c', 4)
  for (const sx of [-1, 1]) k.wall(13, mh + 1.4, md + 6, sx * (mw / 2 - 5), 1.2 + (mh + 1.4) / 2, mz + 1, textures.museum, 2, '#858076', 4)
  // Cornice and parapet.
  k.box(mw + 2, 0.9, md + 2, 0, 1.2 + mh + 0.2, mz, '#eae3d4')
  k.box(mw + 2.6, 0.45, md + 2.6, 0, 1.2 + mh + 0.95, mz, '#b9b09d')
  // Projecting entrance portico with six tall columns.
  const pz = mz + md / 2 + 5
  k.box(30, mh + 2.2, 10, 0, 1.2 + (mh + 2.2) / 2, pz, '#e0d8c7')
  k.box(32, 2.2, 11.6, 0, 1.2 + mh + 2.2, pz + 0.3, '#ece5d5')
  k.box(32.6, 0.6, 12.2, 0, 1.2 + mh + 3.5, pz + 0.3, '#c4b9a4')
  for (let i = -2; i <= 2; i++) {
    const x = i * 5.4
    k.box(1.5, 11.5, 1.5, x, 1.2 + 5.75 + 0.6, pz + 4.8, '#e9e2d2')
    k.box(1.9, 0.5, 1.9, x, 1.2 + 0.6 + 0.25, pz + 4.8, '#c9bfab')
    k.box(1.9, 0.5, 1.9, x, 1.2 + 11.9, pz + 4.8, '#d5cbb7')
  }
  k.box(18, 8.5, 0.5, 0, 1.2 + 0.6 + 4.25, pz + 4.2, '#294350', 0, 0, 0, 'glass')
  for (let i = -2; i <= 2; i++) k.box(0.3, 8.5, 0.7, i * 3.3, 1.2 + 4.85, pz + 4.4, '#c7c2b5')
  k.plane(27, 2.0, 0, 1.2 + mh - 0.4, pz + 5.08, textPlate('BANGLADESH NATIONAL MUSEUM', 1280, 128, '#3b352c', '#ecdfc0', 52))
  // Wing end towers, rooftop plant.
  for (const sx of [-1, 1]) {
    k.wall(11, 10.5, 16, sx * (mw / 2 + 2.5), 1.2 + 5.25, mz - 4, textures.museum, 2, '#8b867c', 2)
    k.box(12, 0.7, 17, sx * (mw / 2 + 2.5), 1.2 + 10.8, mz - 4, '#e5dece')
  }
  for (const [x, z] of [[-22, mz - 4], [20, mz - 6], [4, mz - 2]])
    k.box(5, 2.2, 4, x, 1.2 + mh + 2.1, z, '#9b968c')
  // Fountain basin, flagpoles and low hedges on the plaza.
  k.cyl(5.2, 5.6, 0.9, 24, 0, 1.6, 34, '#cfc7b6')
  k.cyl(4.5, 4.5, 0.2, 24, 0, 2.08, 34, '#4a8296', 0, 0, 'glass')
  k.cyl(0.25, 0.5, 1.8, 10, 0, 3.0, 34, '#bfc9cc', 0, 0, 'metal')
  for (let i = 0; i < 3; i++) {
    const x = -22 + i * 22,
      z = 38
    k.cyl(0.1, 0.14, 10, 6, x, 5.8, z, '#d9d5c9')
    k.box(2.4, 1.4, 0.06, x + 1.3, 10, z, '#2c7a53')
  }
  for (const sx of [-1, 1]) {
    k.box(24, 0.9, 1.6, sx * 27, 1.7, 31, '#5f7d4a')
    k.box(1.6, 0.9, 16, sx * 36, 1.7, 23, '#5f7d4a')
  }
  k.finish(matteMaterial, metalMaterial, glassMaterial)
}

/** Curzon Hall, Dhaka University: red brick Indo-Saracenic block with corner domes. */
function curzon(group: T.Group, site: LandmarkSite) {
  const k = kit(group),
    { w } = site
  const bw = Math.min(w * 0.9, 86),
    bd = 22,
    bh = 10.4,
    bz = -5
  // Stone plinth and front steps.
  k.box(bw + 4, 2.2, bd + 8, 0, 1.1, bz + 1, '#7d5c4c')
  for (let i = 0; i < 3; i++) k.box(22 - i * 2, 0.55, 1.6, 0, 2.2 + 0.275 + i * 0.55, bz + bd / 2 + 6.2 - i * 1.1, '#d2c3a7')
  k.wall(bw, bh, bd, 0, 2.2 + bh / 2, bz, textures.curzon, Math.round(bw / 9.6), '#8e7a66', Math.round(bd / 9.6))
  k.box(bw + 1.6, 0.8, bd + 1.6, 0, 2.2 + bh + 0.2, bz, '#dfd2b7')
  k.box(bw + 2.4, 0.45, bd + 2.4, 0, 2.2 + bh + 0.8, bz, '#c7b696')
  // Front colonnade strip and hung verandah roof.
  const frontZ = bz + bd / 2
  for (let i = 0; i <= Math.round(bw / 5.4); i++) {
    const x = -bw / 2 + 2 + (i * (bw - 4)) / Math.round(bw / 5.4)
    k.box(0.75, bh - 1.4, 0.75, x, 2.2 + (bh - 1.4) / 2, frontZ + 2.4, '#e0d3b8')
    k.box(1.15, 0.5, 1.15, x, 2.45 + 0.25, frontZ + 2.4, '#c6b596')
  }
  k.box(bw - 2, 0.7, 3.6, 0, 2.2 + bh - 1.0, frontZ + 1.6, '#d9cbae')
  // Corner pavilions with chhatri domes.
  for (const sx of [-1, 1]) {
    const px = sx * (bw / 2 - 4.5)
    k.wall(11.5, bh + 1.4, bd + 4, px, 2.2 + (bh + 1.4) / 2, bz + 1, textures.curzon, 2, '#8e7a66', 3)
    k.box(13, 0.9, bd + 5.4, px, 2.2 + bh + 1.7, bz + 1, '#e2d5ba')
    k.cyl(3.8, 4.1, 1.6, 8, px, 2.2 + bh + 2.9, bz + 1, '#d8c8aa')
    k.ball(4.3, 3.6, 4.3, px, 2.2 + bh + 3.6, bz + 1, '#ebe0c9')
    k.cyl(0.16, 0.3, 1.6, 6, px, 2.2 + bh + 8.6, bz + 1, '#c9a85c', 0, 0, 'metal')
    k.ball(0.45, 0.45, 0.45, px, 2.2 + bh + 9.3, bz + 1, '#d9b45e', false, 'metal')
    // Small side chhatris.
    for (const oz of [-6, 7]) {
      k.cyl(0.22, 0.3, 4.4, 6, px - sx * 6.2, 2.2 + bh + 2.4, bz + oz, '#ddcfb3')
      k.ball(1.25, 1.0, 1.25, px - sx * 6.2, 2.2 + bh + 4.6, bz + oz, '#e9ddc6')
    }
  }
  // Central entrance block with pediment and main dome.
  const cz = frontZ + 3
  k.wall(19, bh + 1.8, 8, 0, 2.2 + (bh + 1.8) / 2, cz, textures.curzon, 2, '#8e7a66', 2)
  k.box(21, 0.9, 9.6, 0, 2.2 + bh + 2.1, cz, '#e4d7bc')
  // Pointed gable pediment.
  k.box(13, 2.6, 2.4, 0, 2.2 + bh + 3.5, cz + 3, '#e0d2b5')
  k.box(8, 1.6, 1.2, 0, 2.2 + bh + 3.4, cz + 4.3, '#c9b696')
  // Main dome on the central block.
  k.cyl(5.2, 5.6, 2.8, 8, 0, 2.2 + bh + 4.3, cz - 1, '#d6c5a5')
  k.ball(5.9, 5.0, 5.9, 0, 2.2 + bh + 5.5, cz - 1, '#eee3cd')
  k.cyl(0.2, 0.38, 2.2, 6, 0, 2.2 + bh + 11.3, cz - 1, '#caa75d', 0, 0, 'metal')
  k.ball(0.55, 0.55, 0.55, 0, 2.2 + bh + 12.1, cz - 1, '#dbb760', false, 'metal')
  // Plaque over the entrance.
  k.plane(9, 1.5, 0, 2.2 + bh - 0.3, cz + 4.08, textPlate('CURZON HALL', 768, 128, '#3a2a20', '#e7d5ad', 62))
  // Crenellated parapet along the main roof edge.
  for (let x = -bw / 2 + 1; x <= bw / 2 - 1; x += 2.2) {
    if (Math.abs(x) < 11) continue
    k.box(1.1, 0.75, 0.4, x, 2.2 + bh + 1.35, frontZ + 0.35, '#dfd1b4')
  }
  k.finish(matteMaterial, metalMaterial, glassMaterial)
}

/** Baitul Mukarram National Mosque, Motijheel: cube-like hall, patterned screen and portal. */
function mosque(group: T.Group, site: LandmarkSite) {
  const k = kit(group),
    { w, d } = site
  const cw = 46,
    cd = 46,
    ch = 28,
    cz = -6
  // Plinth, courtyard paving and steps.
  k.box(w * 0.86, 2.0, d * 0.82, 0, 1.0, 0, '#cec7b7')
  for (let i = 0; i < 4; i++) k.box(38 - i * 2.4, 0.55, 1.8, 0, 2.0 + 0.275 + i * 0.55, 30 - i * 1.25, '#dcd5c5')
  // Main cube with the geometric screen texture.
  k.wall(cw, ch, cd, 0, 2 + ch / 2, cz, textures.mosque, 2, '#a29c8d', 2)
  k.box(cw + 1.8, 1.2, cd + 1.8, 0, 2 + ch + 0.4, cz, '#e5ded0')
  k.box(cw * 0.6, 2.4, cd * 0.6, 0, 2 + ch + 2.0, cz, '#d4ccba')
  // Roof lantern with arched vents.
  k.box(13, 3.4, 13, 0, 2 + ch + 4.6, cz, '#d8d0be')
  for (let i = -1; i <= 1; i++) {
    k.box(2.6, 2.2, 0.4, i * 3.7, 2 + ch + 4.7, cz + 6.55, '#24444f', 0, 0, 0, 'glass')
    k.box(0.4, 2.2, 2.6, i * 3.7, 2 + ch + 4.7, cz + 6.55, '#24444f', 0, 0, 0, 'glass')
  }
  k.box(15, 0.7, 15, 0, 2 + ch + 6.6, cz, '#e8e1d3')
  // Side wings (extensions), low and long.
  for (const sx of [-1, 1]) k.wall(24, 10, 34, sx * (cw / 2 + 11), 2 + 5, cz - 1, textures.mosque, 1.4, '#a29c8d', 2)
  // Grand front portal with the pointed-arch glazing.
  const pz = cz + cd / 2 + 2.4
  k.box(30, 25, 5.2, 0, 2 + 12.5, pz, '#ddd6c6')
  k.box(32, 1.6, 6.0, 0, 2 + 25.6, pz, '#e7e0d1')
  for (const sx of [-1, 1]) {
    k.box(1.5, 25, 5.8, sx * 15.4, 2 + 12.5, pz, '#cfc6b3')
    k.box(2.4, 2.4, 2.4, sx * 16.6, 2 + 27, pz + 1, '#d9d2c2')
    k.ball(1.1, 2.2, 1.1, sx * 16.6, 2 + 29.3, pz + 1, '#e6dfd0', true)
  }
  k.plane(27, 24, 0, 2 + 12.4, pz + 2.64, textures.mosqueArch)
  k.plane(20, 1.6, 0, 2 + 27.1, pz + 3.1, textPlate('BAITUL MUKARRAM', 900, 108, '#2a4f50', '#e7d6a2', 58))
  // Two slender rear minarets with balconies and green caps.
  for (const sx of [-1, 1]) {
    const mx = sx * (cw / 2 + 3.5),
      mz = cz - cd / 2 - 1.5
    k.cyl(1.9, 2.4, 6, 10, mx, 2 + 3, mz, '#d6cebd')
    k.cyl(1.55, 1.8, 32, 10, mx, 2 + 6 + 16, mz, '#e0d9c9')
    for (const y of [11, 19, 27]) {
      k.cyl(2.4, 2.4, 0.7, 10, mx, 2 + y, mz, '#cfc6b3')
      k.cyl(1.9, 2.3, 0.6, 10, mx, 2 + y + 0.65, mz, '#ded5c2')
    }
    k.cyl(2.2, 2.2, 3.0, 10, mx, 2 + 36.0, mz, '#d6cdba')
    k.ball(2.7, 3.4, 2.7, mx, 2 + 37.5, mz, '#5d8a78')
    k.cyl(0.12, 0.22, 2.2, 6, mx, 2 + 41.8, mz, '#c9a95c', 0, 0, 'metal')
    k.ball(0.36, 0.36, 0.36, mx, 2 + 43.0, mz, '#d9b65e', false, 'metal')
  }
  // Ablution basin and low arcade in the courtyard.
  k.cyl(5.5, 5.8, 0.8, 20, w * 0.36, 2.4, 22, '#d0c9b9')
  k.cyl(4.6, 4.6, 0.2, 20, w * 0.36, 2.86, 22, '#3f7480', 0, 0, 'glass')
  for (let i = 0; i < 5; i++) {
    const x = -w * 0.33 + i * 4.2
    k.box(0.65, 4.4, 0.65, x, 2 + 2.2, 28, '#ddd6c6')
  }
  k.box(19, 0.7, 2.4, -w * 0.33 + 8.4, 2 + 4.8, 28, '#e2dbcb')
  k.finish(matteMaterial, metalMaterial, glassMaterial)
}

const builders: Record<string, (group: T.Group, site: LandmarkSite) => void> = {
  stadium,
  conference,
  sonargaon,
  museum,
  curzon,
  mosque,
}

export function createLandmarks(scene: T.Object3D) {
  const root = new T.Group()
  root.name = 'Landmarks'
  // Too far from the line to throw anything into a lamp's shadow (lights.ts).
  root.userData.noSpot = true
  for (const site of landmarkSites) {
    const group = new T.Group()
    group.name = site.kind
    group.position.set(site.x, GROUND, site.z)
    group.rotation.y = site.yaw
    group.matrixAutoUpdate = false
    group.updateMatrix()
    const build = builders[site.kind]
    if (build) build(group, site)
    for (const child of group.children) child.updateMatrix()
    root.add(group)
  }
  // Merge matte/metal/glass meshes across all landmarks into 3 shared draws (HLOD-style batch).
  const byMat = new Map<T.Material, T.BufferGeometry[]>()
  const drop: T.Mesh[] = []
  root.updateMatrixWorld(true)
  for (const group of root.children) {
    for (const child of [...group.children]) {
      const m = child as T.Mesh
      if (!m.isMesh) continue
      const mat = m.material
      if (mat === matteMaterial || mat === metalMaterial || mat === glassMaterial) {
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()
        g.applyMatrix4(m.matrixWorld)
        let list = byMat.get(mat)
        if (!list) byMat.set(mat, (list = []))
        list.push(g)
        drop.push(m)
      }
    }
  }
  for (const m of drop) {
    m.geometry.dispose()
    m.removeFromParent()
  }
  for (const [mat, list] of byMat) {
    const merged = mergeGeometries(list, false)
    for (const g of list) g.dispose()
    if (!merged) continue
    const mesh = new T.Mesh(merged, mat)
    mesh.name = mat === matteMaterial ? 'landmarks-matte' : mat === metalMaterial ? 'landmarks-metal' : 'landmarks-glass'
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    root.add(mesh)
  }
  scene.add(root)
  return root
}
