// Meshes for the mapped city: buildings, roads, water, parks and trees.
import * as T from 'three'
import { BUILDING, GREEN, ROAD, TREE, WATER, type Corridor, type Feature } from './corridor'

export const GROUND = -14
const BAY = 3.2,
  FLOOR = 3.2,
  SHOP = 3.6

const tints = [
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
].map((c) => new T.Color(c))
// Average colour of each facade texture, for the untextured far blocks.
const shade = ['#b0aaa2', '#a7a29b', '#a8a39c', '#b9b3aa', '#557b91'].map((c) => new T.Color(c))
const roofs = ['#baa995', '#a9a49a', '#c4b8a2', '#9d8f80'].map((c) => new T.Color(c))
const white = new T.Color('#ffffff'),
  hut = new T.Color('#cfc8b8'),
  tank = new T.Color('#4d4b47'),
  trunk = new T.Color('#5a4833'),
  marking = new T.Color('#d9d6c8'),
  path = new T.Color('#aba392')
const leaves = ['#faffe1', '#cde6df', '#d2dcaf', '#a9cfc2', '#ffffcb'].map((c) => new T.Color(c))

/** A stable number from a position, for details that are not in the data. */
function hash(x: number, z: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return n - Math.floor(n)
}

function canvas(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  paint(el.getContext('2d')!)
  const tex = new T.CanvasTexture(el)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  return tex
}

let seed = 601
function rand() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}
function pick<V>(a: V[]) {
  return a[Math.floor(rand() * a.length)]
}

/** Four bays by six floors. */
function facadeTexture(type: number, plaster: T.MeshStandardMaterial) {
  return canvas(512, 768, (c) => {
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
}
/** Ground floor: shutters and blank signboards, four bays wide. */
function shopTexture() {
  return canvas(512, 128, (c) => {
    c.fillStyle = '#b7aea0'
    c.fillRect(0, 0, 512, 128)
    for (let i = 0; i < 4; i++) {
      const x = i * 128
      c.fillStyle = pick(['#2f6f63', '#a8433a', '#28527a', '#c39a3b', '#d9d5c9', '#6d3f68'])
      c.fillRect(x + 6, 8, 116, 30)
      c.fillStyle = 'rgba(255,255,255,.55)'
      c.fillRect(x + 18, 17, 40 + rand() * 50, 6)
      const open = rand() < 0.6
      c.fillStyle = open ? '#2a2d2f' : '#7e8588'
      c.fillRect(x + 10, 42, 108, 86)
      c.fillStyle = open ? '#8a7a5c' : '#666d71'
      for (let y = 48; y < 128; y += open ? 26 : 9) c.fillRect(x + 12, y, 104, open ? 7 : 2)
    }
  })
}

/** A triangle list with its own vertex colours. */
class Soup {
  position: number[] = []
  normal: number[] = []
  uv: number[] = []
  color: number[] = []
  index: number[] = []
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: T.Color) {
    this.position.push(x, y, z)
    this.normal.push(nx, ny, nz)
    this.uv.push(u, v)
    this.color.push(c.r, c.g, c.b)
    return this.position.length / 3 - 1
  }
  /** An upright face from a to b, facing left of that direction seen from above. */
  wall(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, u0: number, u1: number, v1: number, c: T.Color) {
    const len = Math.hypot(bx - ax, bz - az) || 1,
      nx = -(bz - az) / len,
      nz = (bx - ax) / len
    const i = this.vertex(ax, y0, az, nx, 0, nz, u0, 0, c)
    this.vertex(bx, y0, bz, nx, 0, nz, u1, 0, c)
    this.vertex(bx, y1, bz, nx, 0, nz, u1, v1, c)
    this.vertex(ax, y1, az, nx, 0, nz, u0, v1, c)
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  /** A flat polygon with holes, facing up. */
  cap(rings: Float32Array[], ox: number, oz: number, y: number, c: T.Color) {
    const [contour, ...holes] = rings.map((r) =>
      Array.from({ length: r.length / 2 }, (_, i) => new T.Vector2(r[i * 2] - ox, r[i * 2 + 1] - oz)),
    )
    const faces = T.ShapeUtils.triangulateShape(contour, holes)
    const points = contour.concat(...holes)
    const base = this.position.length / 3
    for (const p of points) this.vertex(p.x, y, p.y, 0, 1, 0, p.x, p.y, c)
    for (const [i, j, k] of faces) {
      const a = points[i],
        b = points[j],
        d = points[k]
      const up = (b.y - a.y) * (d.x - a.x) - (b.x - a.x) * (d.y - a.y) > 0
      this.index.push(base + i, base + (up ? j : k), base + (up ? k : j))
    }
  }
  solid(geometry: T.BufferGeometry, x: number, y: number, z: number, sx: number, sy: number, sz: number, c: T.Color, turn = 0) {
    const p = geometry.attributes.position,
      n = geometry.attributes.normal,
      cos = Math.cos(turn),
      sin = Math.sin(turn)
    const base = this.position.length / 3
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i) * sx,
        pz = p.getZ(i) * sz,
        nx = n.getX(i) / sx,
        ny = n.getY(i) / sy,
        nz = n.getZ(i) / sz,
        l = Math.hypot(nx, ny, nz) || 1
      this.vertex(
        x + px * cos + pz * sin,
        y + p.getY(i) * sy,
        z - px * sin + pz * cos,
        (nx * cos + nz * sin) / l,
        ny / l,
        (nz * cos - nx * sin) / l,
        0,
        0,
        c,
      )
    }
    const index = geometry.index
    for (let i = 0; i < (index?.count ?? p.count); i++) this.index.push(base + (index ? index.getX(i) : i))
  }
  mesh(group: T.Group, material: T.Material, order = 0) {
    if (!this.index.length) return
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.position, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normal, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(this.color, 3))
    g.setIndex(
      this.position.length / 3 > 65535
        ? new T.Uint32BufferAttribute(this.index, 1)
        : new T.Uint16BufferAttribute(this.index, 1),
    )
    const mesh = new T.Mesh(g, material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    return mesh
  }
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

export function cityMeshes(corridor: Corridor, plaster: T.MeshStandardMaterial, asphalt: T.Material) {
  const facades = [0, 1, 2, 3, 4].map((type) => {
    const map = facadeTexture(type, plaster)
    return type === 4
      ? new T.MeshStandardMaterial({ map, metalness: 0.32, roughness: 0.27, vertexColors: true })
      : new T.MeshStandardMaterial({
          map,
          normalMap: plaster.normalMap,
          normalScale: plaster.normalScale,
          roughnessMap: plaster.roughnessMap,
          vertexColors: true,
        })
  })
  // Beyond 150 m the plaster relief is below a pixel.
  const distant = facades.map((m, type) => {
    if (type === 4) return m
    const flat = m.clone()
    flat.normalMap = flat.roughnessMap = null
    flat.roughness = 0.9
    return flat
  })
  const shop = new T.MeshLambertMaterial({ map: shopTexture(), vertexColors: true })
  const solid = new T.MeshLambertMaterial({ vertexColors: true })
  const leaf = new T.MeshLambertMaterial({ color: '#3f7537', vertexColors: true })
  // Flat layers are drawn in order over the ground and leave the depth alone, so they
  // cannot fight with each other however far away they are.
  asphalt.depthWrite = false
  const flat = new T.MeshLambertMaterial({ vertexColors: true, depthWrite: false })
  const water = new T.MeshStandardMaterial({
    color: '#5c8288',
    roughness: 0.15,
    metalness: 0.15,
    vertexColors: true,
    depthWrite: false,
  })
  const crown = canopy(),
    box = new T.BoxGeometry(),
    cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 8)

  function group(j: number) {
    const g = new T.Group()
    const [x, z] = corridor.origin(j)
    g.position.set(x, 0, z)
    return g
  }

  function road(soup: Soup, ring: Float32Array, width: number, ox: number, oz: number, c: T.Color) {
    const n = ring.length / 2
    let along = 0
    const base = soup.position.length / 3
    for (let i = 0; i < n; i++) {
      const x = ring[i * 2] - ox,
        z = ring[i * 2 + 1] - oz
      const unit = (a: number, b: number) => {
        const dx = ring[b * 2] - ring[a * 2],
          dz = ring[b * 2 + 1] - ring[a * 2 + 1],
          l = Math.hypot(dx, dz) || 1
        return [dx / l, dz / l]
      }
      const into = unit(Math.max(0, i - 1), Math.max(1, i)),
        out = unit(Math.min(n - 2, i), Math.min(n - 1, i + 1))
      let tx = into[0] + out[0],
        tz = into[1] + out[1]
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
      const half = width / 2 / Math.max(0.5, tx * out[0] + tz * out[1])
      if (i) along += Math.hypot(ring[i * 2] - ring[i * 2 - 2], ring[i * 2 + 1] - ring[i * 2 - 1])
      soup.vertex(x + tz * half, GROUND, z - tx * half, 0, 1, 0, 0, along, c)
      soup.vertex(x - tz * half, GROUND, z + tx * half, 0, 1, 0, width, along, c)
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2
      soup.index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
  }

  function roads(g: T.Group, features: Feature[], ox: number, oz: number, ranks: number) {
    const footways = new Soup(),
      minor = new Soup(),
      main = new Soup(),
      lines = new Soup()
    for (const f of features) {
      if (f.kind !== ROAD || f.param > ranks) continue
      const ring = f.rings[0]
      if (f.param === 4) road(footways, ring, f.height, ox, oz, path)
      else road(f.param >= 2 ? minor : main, ring, f.height, ox, oz, white)
      if (f.param === 0) road(lines, ring, 0.18, ox, oz, marking)
    }
    footways.mesh(g, flat, 5)
    minor.mesh(g, asphalt, 6)
    main.mesh(g, asphalt, 7)
    lines.mesh(g, flat, 8)
  }

  /** Water and parks of a run of chunks. They are cheap, so they are built once and kept. */
  function areas(from: number, to: number) {
    const g = group(from),
      [ox, oz] = corridor.origin(from)
    const green = new Soup(),
      blue = new Soup()
    const park = new T.Color('#6d8749')
    for (let j = from; j < to; j++)
      for (const f of corridor.features(j))
        if (f.kind === GREEN) green.cap(f.rings, ox, oz, GROUND, park)
        else if (f.kind === WATER) blue.cap(f.rings, ox, oz, GROUND, white)
    green.mesh(g, flat, 2)
    blue.mesh(g, water, 3)
    return g
  }

  /** Full detail: textured facades, roof furniture, all roads and trees. */
  function* near(j: number) {
    const g = group(j),
      [ox, oz] = corridor.origin(j),
      features = corridor.features(j)
    const walls = facades.map(() => new Soup()),
      shops = new Soup(),
      details = new Soup(),
      foliage = new Soup()
    let done = 0
    for (const f of features) {
      if (f.kind === TREE) {
        for (const ring of f.rings)
          for (let i = 0; i < ring.length; i += 2) {
            const x = ring[i] - ox,
              z = ring[i + 1] - oz,
              r = hash(ring[i], ring[i + 1])
            const size = 4 + r * 5,
              y = GROUND + size * 0.85
            details.solid(box, x, (GROUND + y) / 2, z, 0.34, y - GROUND, 0.34, trunk)
            foliage.solid(crown, x, y, z, size * 0.46, size * 0.4, size * 0.46, leaves[Math.floor(r * 977) % 5], r * 6)
            if (++done % 40 === 0) yield
          }
        continue
      }
      if (f.kind !== BUILDING) continue
      const style = f.param & 7,
        tint = style === 4 ? white : tints[(f.param >> 3) % tints.length],
        first = f.rings[0],
        r = hash(first[0], first[1])
      const roof = GROUND + f.height,
        band = style !== 4 && f.height > 6 && r < 0.6 ? SHOP : 0,
        floors = (f.height - band) / FLOOR / 6,
        offset = Math.floor(r * 4) / 4
      for (const ring of f.rings) {
        const n = ring.length / 2
        for (let i = 0; i < n; i++) {
          const k = (i + 1) % n
          const ax = ring[i * 2] - ox,
            az = ring[i * 2 + 1] - oz,
            bx = ring[k * 2] - ox,
            bz = ring[k * 2 + 1] - oz
          const length = Math.hypot(bx - ax, bz - az)
          const bays = length < 2 ? length / BAY : Math.round(length / BAY)
          const u0 = offset,
            u1 = offset + bays / 4
          if (band) shops.wall(ax, az, bx, bz, GROUND, GROUND + band, u0, u1, 1, tint)
          walls[style].wall(ax, az, bx, bz, GROUND + band, roof, u0, u1, floors, tint)
          // Parapet, both faces.
          details.wall(ax, az, bx, bz, roof, roof + 0.85, 0, 0, 0, style === 4 ? shade[4] : tint)
          details.wall(bx, bz, ax, az, roof, roof + 0.85, 0, 0, 0, roofs[0])
        }
      }
      details.cap(f.rings, ox, oz, roof, roofs[Math.floor(r * 131) % roofs.length])
      // Stair hut and water tank, only where the roof clearly has room.
      const n = first.length / 2
      let cx = 0,
        cz = 0,
        twice = 0
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n
        cx += first[i * 2] / n
        cz += first[i * 2 + 1] / n
        twice += (first[i * 2] - first[0]) * (first[k * 2 + 1] - first[1])
        twice -= (first[k * 2] - first[0]) * (first[i * 2 + 1] - first[1])
      }
      if (Math.abs(twice) > 120) {
        const turn = Math.atan2(first[2] - first[0], first[3] - first[1])
        details.solid(box, cx - ox, roof + 1.3, cz - oz, 2.8, 2.6, 2.8, hut, turn)
        details.solid(cylinder, cx - ox + 2.2 * Math.sin(turn), roof + 0.8, cz - oz + 2.2 * Math.cos(turn), 1.6, 1.6, 1.6, tank)
      }
      if (++done % 12 === 0) yield
    }
    yield
    for (const [type, soup] of walls.entries()) {
      const mesh = soup.mesh(g, facades[type])
      if (mesh) mesh.userData.style = type
      yield
    }
    shops.mesh(g, shop)
    details.mesh(g, solid)
    yield
    foliage.mesh(g, leaf)?.layers.enable(7)
    roads(g, features, ox, oz, 4)
    return g
  }

  /** Far detail: flat-coloured blocks and the main roads. */
  function* far(j: number) {
    const g = group(j),
      [ox, oz] = corridor.origin(j),
      features = corridor.features(j)
    const blocks = new Soup(),
      color = new T.Color()
    let done = 0
    for (const f of features) {
      if (f.kind !== BUILDING) continue
      const style = f.param & 7,
        roof = GROUND + f.height + 0.4
      color.copy(shade[style])
      if (style !== 4) color.multiply(tints[(f.param >> 3) % tints.length])
      for (const ring of f.rings) {
        const n = ring.length / 2
        for (let i = 0; i < n; i++) {
          const k = (i + 1) % n
          blocks.wall(ring[i * 2] - ox, ring[i * 2 + 1] - oz, ring[k * 2] - ox, ring[k * 2 + 1] - oz, GROUND, roof, 0, 0, 0, color)
        }
      }
      blocks.cap(f.rings, ox, oz, roof, roofs[Math.floor(hash(f.rings[0][0], f.rings[0][1]) * 131) % roofs.length])
      if (++done % 40 === 0) yield
    }
    yield
    const mesh = blocks.mesh(g, solid)
    const flats = new T.Group()
    roads(flats, features, ox, oz, 1)
    g.add(flats)
    return { group: g, blocks: mesh, roads: flats }
  }

  /** Swaps the facade relief with distance. */
  function detail(g: T.Group, close: boolean) {
    for (const child of g.children) {
      const type = child.userData.style as number | undefined
      if (type !== undefined) (child as T.Mesh).material = (close ? facades : distant)[type]
    }
  }

  return { areas, near, far, detail }
}
