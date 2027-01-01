// Foot overbridge generator, after the Dhaka ones: a steel deck whose open lattice sides are the
// guard rail, a curved tin canopy, round columns, planters and hung banners, steel stairs on the
// footpaths. A straight bridge is one deck run with a landing at each end; a junction bridge is a
// central tower with a run out to each corner. Geometry uses the building generator's MeshBuilder
// and vertex layout, so the building materials (weathering, stains, AO) draw it.
import * as T from 'three'
import { Frame, MeshBuilder, PART, makeStyle, cloneStyle, mergeBuildingGeos, type Style as Paint } from '../buildinggen/geom.ts'
import type { BuildingMaterials } from '../buildinggen/materials.ts'
import { Rng, hashSeed } from '../buildinggen/rng.ts'
import type { LodGeometry } from '../buildinggen/types.ts'
import type { Arm, Crossing, JunctionSpec, Overbridge, OverbridgeSpec, Stairs, StraightSpec, Style } from './types.ts'

export * from './types.ts'

type Detail = 'LOD0' | 'LOD1' | 'LOD2'

const SCHEMES = [
  { steel: '#6c7d72', trim: '#8d9a90', roof: '#8c3a30' },
  { steel: '#687a80', trim: '#aab2b0', roof: '#8c3a30' },
  { steel: '#4f6f5c', trim: '#c9c6b6', roof: '#2f6b55' },
  { steel: '#7c8084', trim: '#b9bcbd', roof: '#2d5689' },
]
const BANNERS = ['#e8e4d8', '#1f5f9e', '#b9372f', '#e0b52e', '#2e7d5b', '#d9d6cc', '#d96b27']
const LEAVES = ['#41632c', '#55752f', '#2f4f27', '#6b7f36']

const RISER = 0.17,
  TREAD = 0.29,
  SLAB = 0.12,
  GIRDER = 0.45,
  /** top chord of the lattice above the deck */
  SIDE = 1.35,
  ROOF_H = 2.55,
  VAULT = 0.55,
  BAY = 2.4

/** A road without a Profile: one kerb to kerb width, median included. */
export function crossingFromWidth(width: number, median = 0, footpath = 3): Crossing {
  const half = (width - median) / 2
  return { left: half, right: half, median, footLeft: footpath, footRight: footpath }
}

type Kit = {
  mb: MeshBuilder
  detail: Detail
  deckW: number
  deckY: number
  stairW: number
  spec: Style
  paint: { steel: Paint; trim: Paint; roof: Paint; concrete: Paint; tread: Paint; black: Paint; white: Paint; brick: Paint; clad: Paint }
  columns: Overbridge['columns']
}

const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)

/** A rectangular section from a to b: `wide` across, `deep` in the vertical plane of the member. */
function beam(mb: MeshBuilder, a: T.Vector3, b: T.Vector3, wide: number, deep: number, s: Paint) {
  const along = b.clone().sub(a)
  const len = along.length()
  if (len < 0.01) return
  along.normalize()
  const flat = Math.hypot(along.x, along.z)
  const side = flat > 1e-4 ? v(-along.z / flat, 0, along.x / flat) : v(0, 0, 1)
  const up = side.clone().cross(along).normalize()
  const old = mb.frame
  mb.frame = new Frame(a.clone(), along, up, along.clone().cross(up))
  mb.box(len / 2, 0, 0, len, deep, wide, s)
  mb.frame = old
}

/** A round steel column on a kerb-painted square pedestal. */
function column(kit: Kit, x: number, z: number, top: number, r: number) {
  const { mb, detail, paint } = kit
  const size = r * 2
  if (detail === 'LOD2') {
    mb.box(x, top / 2, z, size, top, size, paint.steel, { top: false, bottom: false })
    return
  }
  const band = 0.2,
    foot = size + 0.22
  for (let i = 0; i < 3; i++) mb.box(x, band * (i + 0.5), z, foot, band, foot, i % 2 ? paint.white : paint.black, { bottom: false, top: i === 2 })
  const segs = detail === 'LOD0' ? 16 : 8
  mb.cyl([x, 0.6, z], [x, top, z], r, r, segs, paint.steel, false)
  if (detail === 'LOD0') for (const y of [0.66, top - 0.06]) mb.cyl([x, y - 0.05, z], [x, y + 0.05, z], r + 0.05, r + 0.05, segs, paint.trim)
}

/**
 * A rectangular section bent along a path that stays in one vertical plane, mitred at every bend so
 * that no wedge opens between its pieces. The two ends are cut plumb. `smooth` is for paths that
 * follow a curve: the top and bottom then shade as one surface instead of creasing at each bend.
 */
function strip(mb: MeshBuilder, path: T.Vector3[], wide: number, deep: number, s: Paint, smooth = false) {
  const dirs = path.slice(1).map((p, i) => p.clone().sub(path[i]).normalize())
  const run = path[path.length - 1].clone().sub(path[0]).setY(0).normalize()
  const side = v(-run.z, 0, run.x)
  const normals = dirs.map((d) => side.clone().cross(d).normalize())
  // half the section at each point, measured along the mitre
  const half = path.map((_, i) => {
    const before = normals[i - 1],
      after = normals[i]
    if (before && after) {
      const mitre = before.clone().add(after).normalize()
      return mitre.multiplyScalar(deep / 2 / Math.max(0.3, mitre.dot(before)))
    }
    return v(0, deep / 2 / Math.max(0.3, (before ?? after).y), 0)
  })
  const corner = (i: number, up: number, out: number) => path[i].clone().addScaledVector(half[i], up).addScaledVector(side, (out * wide) / 2)
  const face = (pts: T.Vector3[], normal: T.Vector3, uvs: number[], each?: T.Vector3[]) => {
    const turn = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0]))
    if (turn.dot(normal) >= 0) return mb.polyWorld(pts, each ?? normal, s, uvs)
    mb.polyWorld([...pts].reverse(), each ? [...each].reverse() : normal, s, [6, 4, 2, 0].flatMap((k) => [uvs[k], uvs[k + 1]]))
  }
  let along = 0
  for (let i = 0; i < dirs.length; i++) {
    const to = along + path[i].distanceTo(path[i + 1])
    for (const up of [1, -1]) {
      const a = half[i].clone().setLength(up),
        b = half[i + 1].clone().setLength(up)
      face([corner(i, up, -1), corner(i + 1, up, -1), corner(i + 1, up, 1), corner(i, up, 1)], normals[i].clone().multiplyScalar(up), [along, 0, to, 0, to, wide, along, wide], smooth ? [a, b, b, a] : undefined)
    }
    for (const out of [1, -1]) face([corner(i, -1, out), corner(i + 1, -1, out), corner(i + 1, 1, out), corner(i, 1, out)], side.clone().multiplyScalar(out), [along, 0, to, 0, to, deep, along, deep])
    along = to
  }
  for (const [i, way] of [[0, -1], [dirs.length, 1]]) face([corner(i, -1, -1), corner(i, -1, 1), corner(i, 1, 1), corner(i, 1, -1)], run.clone().multiplyScalar(way), [0, 0, wide, 0, wide, deep, 0, deep])
}

/** Guard rail along a stair's pitch line and rests: continuous tubes, posts and close-up pickets. */
function railing(kit: Kit, path: T.Vector3[]) {
  const { mb, detail, paint } = kit
  const up = (h: number) => path.map((p) => v(p.x, p.y + h, p.z))
  if (detail === 'LOD2') {
    strip(mb, up(0.6), 0.03, 0.8, paint.steel)
    return
  }
  strip(mb, up(1.05), 0.07, 0.07, paint.trim)
  strip(mb, up(0.6), 0.04, 0.04, paint.steel)
  strip(mb, up(0.14), 0.04, 0.04, paint.steel)
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k],
      b = path[k + 1]
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    const posts = Math.max(1, Math.round(len / 1.2))
    for (let i = k ? 1 : 0; i <= posts; i++) {
      const p = a.clone().lerp(b, i / posts)
      mb.box(p.x, p.y + 0.53, p.z, 0.075, 1.06, 0.075, paint.steel)
    }
    if (detail !== 'LOD0') continue
    const bars = Math.round(len / 0.16)
    for (let i = 1; i < bars; i++) {
      const p = a.clone().lerp(b, i / bars)
      mb.box(p.x, p.y + 0.58, p.z, 0.02, 0.92, 0.02, paint.steel, { top: false, bottom: false })
    }
  }
}

/** The lattice side of the deck between two points at deck height, one panel per bay. */
function lattice(kit: Kit, a: T.Vector3, b: T.Vector3) {
  const { mb, detail, paint } = kit
  const up = (p: T.Vector3, h: number) => v(p.x, p.y + h, p.z)
  const len = a.distanceTo(b)
  if (len < 0.1) return
  if (detail === 'LOD2') {
    beam(mb, up(a, SIDE * 0.55), up(b, SIDE * 0.55), 0.04, SIDE * 0.8, paint.steel)
    return
  }
  beam(mb, up(a, SIDE), up(b, SIDE), 0.12, 0.11, paint.steel)
  beam(mb, up(a, 0.08), up(b, 0.08), 0.1, 0.09, paint.steel)
  beam(mb, up(a, 0.95), up(b, 0.95), 0.05, 0.05, paint.trim)
  const panels = Math.max(1, Math.round(len / (BAY / 2)))
  for (let i = 0; i <= panels; i++) {
    const p = a.clone().lerp(b, i / panels)
    beam(mb, up(p, 0), up(p, SIDE), 0.09, 0.08, paint.steel)
    if (detail === 'LOD0') beam(mb, up(p, 0.06), up(p, 0.24), 0.11, 0.2, paint.trim)
    if (i === panels) break
    const q = a.clone().lerp(b, (i + 1) / panels)
    beam(mb, up(p, i % 2 ? SIDE : 0.08), up(q, i % 2 ? 0.08 : SIDE), 0.06, 0.07, paint.steel)
    // close-up: pickets so that nobody slips through the lattice
    if (detail === 'LOD0') {
      const bars = Math.round(p.distanceTo(q) / 0.17)
      for (let k = 1; k < bars; k++) {
        const c = p.clone().lerp(q, k / bars)
        mb.box(c.x, c.y + 0.52, c.z, 0.018, 0.86, 0.018, paint.trim, { top: false, bottom: false })
      }
    }
  }
}

/** Deck and girders from x0 to x1 along local x, without the sides. */
function deck(kit: Kit, x0: number, x1: number) {
  const { mb, detail, paint, deckW, deckY } = kit
  const half = deckW / 2,
    under = deckY - SLAB,
    len = x1 - x0,
    mid = (x0 + x1) / 2
  mb.box(mid, deckY - SLAB / 2, 0, len, SLAB, deckW + 0.12, paint.concrete)
  for (const z of [-half, half]) {
    if (detail === 'LOD2') {
      mb.box(mid, under - GIRDER / 2, z, len, GIRDER, 0.16, paint.steel)
      continue
    }
    // an I section: web, two flanges, stiffeners at the bay joints
    mb.box(mid, under - GIRDER / 2, z, len, GIRDER, 0.05, paint.steel)
    mb.box(mid, under - 0.03, z, len, 0.06, 0.2, paint.steel)
    mb.box(mid, under - GIRDER + 0.03, z, len, 0.06, 0.2, paint.steel)
  }
  if (detail === 'LOD2') return
  const bays = Math.max(1, Math.round(len / BAY)),
    step = len / bays
  for (let i = 0; i <= bays; i++) {
    const x = Math.min(x1 - 0.06, Math.max(x0 + 0.06, x0 + i * step))
    mb.box(x, under - 0.11, 0, 0.1, 0.2, deckW, paint.steel)
    if (detail !== 'LOD0') continue
    for (const z of [-half, half]) mb.box(x, under - GIRDER / 2, z, 0.05, GIRDER - 0.1, 0.16, paint.steel)
    // cross bracing under the deck
    if (i < bays) beam(mb, v(x, under - 0.3, i % 2 ? half : -half), v(x + step - 0.12, under - 0.3, i % 2 ? -half : half), 0.05, 0.05, paint.steel)
  }
}

/** A barrel canopy on thin posts from x0 to x1. */
function canopy(kit: Kit, x0: number, x1: number) {
  const { mb, detail, paint, deckW, deckY } = kit
  if (kit.spec.roof === false) return
  const half = deckW / 2,
    lip = half + 0.28,
    eave = deckY + ROOF_H
  const segs = detail === 'LOD0' ? 12 : detail === 'LOD1' ? 5 : 2
  const arc = (i: number) => {
    const t = -Math.PI / 2 + (i / segs) * Math.PI
    return v(0, eave - 0.12 + VAULT * Math.cos(t), lip * Math.sin(t))
  }
  const under = cloneStyle(paint.roof, { ao: 0.95 })
  // the ellipse's own normal at each rib, so that the sheet shades as one curve
  const turn = (i: number) => -Math.PI / 2 + (i / segs) * Math.PI
  const smooth = (i: number) => v(0, lip * Math.cos(turn(i)), VAULT * Math.sin(turn(i))).normalize()
  const bays = Math.max(1, Math.round((x1 - x0) / BAY)),
    step = (x1 - x0) / bays
  const sheets = detail === 'LOD2' ? 1 : bays
  const sheet = (x1 - x0) / sheets
  for (let n = 0; n < sheets; n++) {
    const a = x0 + n * sheet,
      b = a + sheet
    for (let i = 0; i < segs; i++) {
      const p = arc(i),
        q = arc(i + 1)
      const np = smooth(i),
        nq = smooth(i + 1)
      const cp = Math.cos(turn(i)),
        cq = Math.cos(turn(i + 1))
      const pts = [v(a, p.y, p.z), v(a, q.y, q.z), v(b, q.y, q.z), v(b, p.y, p.z)]
      mb.polyWorld(pts, [np, nq, nq, np], paint.roof, [a, p.z, a, q.z, b, q.z, b, p.z], [cp, cq, cq, cp])
      const drop = (c: T.Vector3, nv: T.Vector3) => c.clone().addScaledVector(nv, -0.03)
      const ip = np.clone().negate(),
        iq = nq.clone().negate()
      mb.polyWorld([drop(pts[3], np), drop(pts[2], nq), drop(pts[1], nq), drop(pts[0], np)], [ip, iq, iq, ip], under, [b, p.z, b, q.z, a, q.z, a, p.z])
    }
  }
  if (detail === 'LOD2') return
  for (let n = 0; n <= bays; n++) {
    const x = Math.min(x1 - 0.05, Math.max(x0 + 0.05, x0 + n * step))
    for (const z of [-half, half]) mb.box(x, deckY + ROOF_H / 2, z, 0.06, ROOF_H, 0.06, paint.white, { bottom: false })
    if (detail === 'LOD0') strip(mb, Array.from({ length: segs + 1 }, (_, i) => arc(i).setX(x).add(v(0, -0.06, 0))), 0.05, 0.05, paint.white, true)
  }
  // the fascia hangs wholly below the sheet's edge
  const fascia = makeStyle(paint.roof.color, PART.paint, 1, paint.roof.seed)
  for (const z of [-lip + 0.03, lip - 0.03]) mb.box((x0 + x1) / 2, eave - 0.2, z, x1 - x0, 0.12, 0.03, fascia)
}

/** A trough of greenery hung on the outside of the lattice. */
function planter(kit: Kit, x: number, z: number, face: number, rng: Rng) {
  const { mb, detail, paint, deckY } = kit
  if (detail === 'LOD2') return
  const y = deckY + 0.12,
    out = z + face * 0.24,
    w = rng.range(1.0, 1.7)
  mb.box(x, y, out, w, 0.26, 0.3, paint.trim)
  const count = detail === 'LOD0' ? Math.round(w * 55) : Math.round(w * 9)
  const size = detail === 'LOD0' ? 0.12 : 0.28
  const height = rng.range(0.35, 0.85)
  const shades = LEAVES.map((c) => makeStyle(c, PART.plaster, 1, rng.next()))
  for (let i = 0; i < count; i++) {
    const h = rng.next()
    const c = v(x + rng.jitter(w / 2), y + 0.14 + h * height, out + rng.jitter(0.22 * (1.2 - h)))
    const a = v(rng.jitter(1), rng.jitter(1), rng.jitter(1)).normalize().multiplyScalar(size * rng.range(0.6, 1.3))
    const b = v(rng.jitter(1), rng.jitter(1), rng.jitter(1)).cross(a).setLength(size * 0.45)
    const pts = [c.clone().sub(a), c.clone().add(b), c.clone().add(a), c.clone().sub(b)]
    const normal = a.clone().cross(b).normalize().negate()
    const s = cloneStyle(shades[i % shades.length], { ao: 0.6 + 0.4 * h })
    mb.polyWorld(pts, normal, s)
    mb.polyWorld([...pts].reverse(), normal.clone().negate(), s)
  }
}

/** A printed flex banner: a board with a few blocks standing in for the print. */
function banner(kit: Kit, x: number, y: number, z: number, face: number, w: number, h: number, rng: Rng) {
  const { mb, detail } = kit
  const colour = BANNERS[rng.int(0, BANNERS.length - 1)]
  mb.box(x, y, z, w, h, 0.03, makeStyle(colour, PART.sign, 1, rng.next()))
  if (detail !== 'LOD0') return
  const ink = makeStyle(colour === '#e8e4d8' || colour === '#d9d6cc' || colour === '#e0b52e' ? '#2b3440' : '#e9e6da', PART.sign, 1, rng.next())
  const front = z + face * 0.02
  const picture = w > h * 1.6 && rng.chance(0.7)
  if (picture) mb.box(x - w / 2 + h * 0.45, y, front, h * 0.6, h * 0.76, 0.006, makeStyle(BANNERS[rng.int(1, BANNERS.length - 1)], PART.sign, 1, rng.next()))
  const left = x - w / 2 + (picture ? h * 0.9 : w * 0.08),
    room = x + w / 2 - w * 0.06 - left
  for (let row = 0; row < 3; row++) {
    // a line of words
    let at = left
    const tall = h * (row === 0 ? 0.2 : 0.09),
      yy = y + h * [0.24, -0.04, -0.26][row]
    const end = left + room * rng.range(0.6, 1)
    while (at < end - 0.08) {
      const word = Math.min(end - at, rng.range(0.6, 2.2) * tall)
      mb.box(at + word / 2, yy, front, word * 0.86, tall, 0.006, ink)
      at += word
    }
  }
}

/** Planters and banners along the outer faces of a run. */
function dressing(kit: Kit, x0: number, x1: number, seed: number) {
  const { deckW, deckY, spec } = kit
  for (const face of [-1, 1]) {
    const rng = new Rng(hashSeed(seed, face))
    const z = face * (deckW / 2 + 0.1)
    let x = x0 + 0.4
    while (x1 - x > 2) {
      const w = Math.min(x1 - x - 0.3, rng.range(1.8, 4.5))
      const roll = rng.next()
      if (roll < 0.34 && spec.banners !== false) {
        const h = rng.range(0.7, 1.15)
        banner(kit, x + w / 2, deckY + SIDE - h / 2 + rng.range(0, 0.15), z + face * 0.04, face, w - 0.15, h, rng)
      } else if (roll < 0.66 && spec.planters !== false) planter(kit, x + w / 2, z, face, rng)
      x += w
    }
  }
}

const wants = (stairs: Stairs, zDir: number) => stairs === 'both' || stairs === (zDir > 0 ? 'forward' : 'back')

/** One stair from the deck down to the footpath, in flights with flat rests between them.
 * Built along +z from `z = 0`; the caller turns it. */
function stair(kit: Kit) {
  const { mb, detail, paint, deckY, stairW: w } = kit
  const steps = Math.ceil(deckY / RISER)
  const rise = deckY / steps
  const flights = Math.ceil(steps / 13)
  const rest = 1.2
  let z = 0,
    y = deckY,
    done = 0
  // the pitch line, down every flight and along every rest
  const path = [v(0, y, z)]
  for (let f = 0; f < flights; f++) {
    const n = Math.round(((f + 1) * steps) / flights) - done
    done += n
    const z1 = z + n * TREAD,
      y1 = y - n * rise
    if (detail === 'LOD2') beam(mb, v(0, y - 0.15, z), v(0, y1 - 0.15, z1), w, 0.25, paint.concrete)
    else
      for (let i = 0; i < n; i++) {
        const sz = z + TREAD * (i + 0.5),
          sy = y - rise * (i + 1)
        mb.box(0, sy - 0.025, sz, w - 0.1, 0.05, TREAD + 0.02, paint.tread)
        if (detail === 'LOD0') {
          mb.box(0, sy + rise / 2 - 0.035, sz - TREAD / 2, w - 0.1, rise, 0.02, paint.concrete)
          mb.box(0, sy + 0.004, sz + TREAD / 2 - 0.02, w - 0.1, 0.012, 0.05, paint.white)
        }
      }
    z = z1
    y = y1
    path.push(v(0, y, z))
    if (f === flights - 1) break
    mb.box(0, y - SLAB / 2, z + rest / 2, w, SLAB, rest, paint.concrete)
    for (const e of [-1, 1]) column(kit, (e * (w - 0.08)) / 2, z + rest / 2, y - SLAB, 0.08)
    z += rest
    path.push(v(0, y, z))
  }
  for (const e of [-1, 1]) {
    const ex = (e * (w - 0.08)) / 2
    const side = path.map((p) => v(ex, p.y, p.z))
    if (detail !== 'LOD2') strip(mb, side.map((p) => p.clone().setY(p.y - 0.14)), 0.09, 0.3, paint.steel)
    railing(kit, side)
  }
  return { length: z, rest: stairRest(deckY) }
}

/** Where a stair's rest columns stand, measured along it. */
function stairRest(deckY: number) {
  const steps = Math.ceil(deckY / RISER),
    flights = Math.ceil(steps / 13)
  const at: number[] = []
  let z = 0,
    done = 0
  for (let f = 0; f < flights - 1; f++) {
    const n = Math.round(((f + 1) * steps) / flights) - done
    done += n
    z += n * TREAD
    at.push(z + 0.6)
    z += 1.2
  }
  return at
}

// ---------------------------------------------------------------- pieces placed with a transform

type Part = { wall: T.BufferGeometry | null; tris: number }

/** Run `fill` in its own builder and move the result into the bridge's frame. */
function part(base: Kit, matrix: T.Matrix4, out: Part[], fill: (kit: Kit) => void) {
  const mb = new MeshBuilder()
  const columns: Overbridge['columns'] = []
  // the soffit shades the columns and whatever stands under the deck
  mb.addOccluder(-400, 400, base.deckY - GIRDER, base.deckY, -base.deckW / 2, base.deckW / 2, 0.9, 0.72)
  fill({ ...base, mb, columns })
  mb.bakeAO()
  const wall = mb.build()
  wall?.applyMatrix4(matrix)
  out.push({ wall, tris: mb.tris })
  for (const c of columns) {
    const p = v(c.x, 0, c.z).applyMatrix4(matrix)
    base.columns.push({ x: p.x, z: p.z, size: c.size })
  }
}

/**
 * An end landing whose middle is at local x, the deck having arrived from -x (`dir` 1) or from +x
 * (`dir` -1): columns, the closing lattice and the stairs.
 */
function terminal(base: Kit, run: T.Matrix4, x: number, dir: number, stairs: Stairs, out: Part[]) {
  const w = base.stairW,
    half = base.deckW / 2
  part(base, run, out, (kit) => {
    const outer = x + (dir * w) / 2
    for (const z of [-half, half]) kit.mb.box(outer - dir * 0.06, kit.deckY + (SIDE + 0.07) / 2, z, 0.14, SIDE + 0.07, 0.14, kit.paint.steel)
    if (stairs !== 'ahead') lattice(kit, v(outer - dir * 0.06, kit.deckY, -half), v(outer - dir * 0.06, kit.deckY, half))
    const top = kit.deckY - SLAB - GIRDER
    const cx = x + dir * (w / 2 - 0.18)
    for (const z of [-half + 0.1, half - 0.1]) {
      column(kit, cx, z, top, 0.15)
      kit.columns.push({ x: cx, z, size: 0.52 })
    }
    kit.mb.box(cx, top + 0.08, 0, 0.3, 0.16, kit.deckW + 0.2, kit.paint.steel)
  })
  const ways: { rotate: number; at: T.Vector3 }[] = []
  for (const zDir of [1, -1]) if (wants(stairs, zDir)) ways.push({ rotate: zDir > 0 ? 0 : Math.PI, at: v(x, 0, zDir * half) })
  if (stairs === 'ahead') ways.push({ rotate: (dir * Math.PI) / 2, at: v(x + (dir * w) / 2, 0, 0) })
  for (const way of ways) {
    const matrix = run.clone().multiply(new T.Matrix4().makeRotationY(way.rotate).setPosition(way.at))
    part(base, matrix, out, (kit) => {
      // local occluder of the deck does not apply under a stair
      kit.mb.occluders.length = 0
      stair(kit)
      for (const z of stairRest(kit.deckY)) kit.columns.push({ x: 0, z, size: 0.3 })
    })
  }
}

/** Sides of a run, left open where an end landing has its stair. */
function sides(kit: Kit, x0: number, x1: number, ends: { x: number; stairs: Stairs }[]) {
  const half = kit.deckW / 2 - 0.02
  for (const zDir of [1, -1]) {
    let a = x0,
      b = x1
    for (const end of ends) {
      if (!wants(end.stairs, zDir)) continue
      if (end.x < (x0 + x1) / 2) a = end.x + kit.stairW / 2
      else b = end.x - kit.stairW / 2
    }
    lattice(kit, v(a, kit.deckY, zDir * half), v(b, kit.deckY, zDir * half))
  }
}

function bayCount(length: number) {
  return Math.max(1, Math.round(length / BAY))
}

// ---------------------------------------------------------------- straight bridge

function straight(spec: StraightSpec, base: Kit, out: Part[]) {
  const r = spec.road
  const kerbL = -(r.median / 2 + r.left),
    kerbR = r.median / 2 + r.right
  // the landing sits on the footpath, clear of the kerb
  const centre = (foot: number) => Math.max(0.45 + base.stairW / 2, foot / 2)
  const xl = kerbL - centre(r.footLeft),
    xr = kerbR + centre(r.footRight)
  const x0 = xl - base.stairW / 2,
    x1 = xr + base.stairW / 2
  const left = spec.stairsLeft ?? 'back',
    right = spec.stairsRight ?? 'forward'
  const middle = r.median >= 0.6 && x1 - x0 > (spec.maxSpan ?? 24)
  const identity = new T.Matrix4()
  part(base, identity, out, (kit) => {
    deck(kit, x0, x1)
    sides(kit, x0, x1, [{ x: xl, stairs: left }, { x: xr, stairs: right }])
    canopy(kit, x0, x1)
    dressing(kit, kerbL, kerbR, spec.seed)
    if (middle) {
      const top = kit.deckY - SLAB - GIRDER
      column(kit, 0, 0, top - 0.25, Math.min(0.3, r.median / 2 - 0.05))
      kit.mb.box(0, top - 0.13, 0, 0.5, 0.26, kit.deckW + 0.24, kit.paint.steel)
      kit.columns.push({ x: 0, z: 0, size: 0.8 })
    }
  })
  terminal(base, identity, xl, -1, left, out)
  terminal(base, identity, xr, 1, right, out)
  const ends = [xl + base.stairW / 2 - 0.18, xr - base.stairW / 2 + 0.18]
  const supports = middle ? [ends[0], 0, ends[1]] : ends
  return { bays: bayCount(x1 - x0), spans: supports.slice(1).map((x, i) => x - supports[i]) }
}

// ---------------------------------------------------------------- junction bridge

/** The clad tower in the middle of a roundabout, with its posters and screen. */
function tower(kit: Kit, size: number, seed: number) {
  const { mb, detail, paint, deckY } = kit
  const top = deckY - SLAB - 0.05,
    belt = top * 0.55
  mb.box(0, belt / 2, 0, size * 0.82, belt, size * 0.82, paint.brick, { bottom: false })
  mb.box(0, (belt + top) / 2, 0, size, top - belt, size, paint.clad)
  kit.columns.push({ x: 0, z: 0, size: size * 0.82 })
  if (detail === 'LOD2') return
  mb.box(0, belt, 0, size + 0.16, 0.14, size + 0.16, paint.white)
  mb.box(0, top - 0.06, 0, size + 0.12, 0.12, size + 0.12, paint.steel)
  const rng = new Rng(hashSeed(seed, 'tower'))
  const half = (size * 0.82) / 2
  const old = mb.frame
  for (let side = 0; side < 4; side++) {
    const a = (side * Math.PI) / 2
    const n = v(Math.sin(a), 0, Math.cos(a)),
      right = v(Math.cos(a), 0, -Math.sin(a))
    // posters pasted over the base
    mb.frame = new Frame(n.clone().multiplyScalar(half + 0.012), right, v(0, 1, 0), n)
    for (let y = 0.5; y < belt - 0.8; y += 0.72)
      for (let u = -half + 0.1; u < half - 0.55; u += 0.56)
        if (rng.chance(0.7)) mb.unitQuad(u, y + rng.jitter(0.08), u + 0.5, y + 0.66 + rng.jitter(0.08), rng.range(0, 0.012), 1, makeStyle(BANNERS[rng.int(0, BANNERS.length - 1)], PART.sign, 1, rng.next()))
    // a screen on two faces
    if (side % 2 === 0) {
      mb.frame = new Frame(n.clone().multiplyScalar(size / 2 + 0.02), right, v(0, 1, 0), n)
      mb.box(0, (belt + top) / 2, 0.02, size * 0.62, (top - belt) * 0.7, 0.06, makeStyle('#11151c', PART.void, 1, 0))
    }
  }
  mb.frame = old
}

function island(kit: Kit, radius: number) {
  const { mb, detail, paint } = kit
  const n = detail === 'LOD0' ? 48 : detail === 'LOD1' ? 24 : 12
  const at = (i: number, r: number, y: number) => v(Math.cos((i / n) * Math.PI * 2) * r, y, Math.sin((i / n) * Math.PI * 2) * r)
  for (let i = 0; i < n; i++) {
    mb.polyWorld([at(i, radius, 0.3), v(0, 0.3, 0), at(i + 1, radius, 0.3)], v(0, 1, 0), paint.tread)
    const out = at(i, 1, 0),
      next = at(i + 1, 1, 0)
    mb.polyWorld([at(i, radius, 0), at(i, radius, 0.3), at(i + 1, radius, 0.3), at(i + 1, radius, 0)], [out, out, next, next], i % 2 ? paint.white : paint.black, [0, 0, 0, 0.3, 1, 0.3, 1, 0])
  }
}

/** A way off a platform: its heading and width. */
type Mouth = { a: number; w: number; roofed?: boolean }

/** How far from the centre the mouths of a platform must start so that neighbours do not overlap. */
function platformRadius(mouths: Mouth[]) {
  const turn = Math.PI * 2
  const sorted = mouths.map((m) => ((m.a % turn) + turn) % turn).sort((a, b) => a - b)
  const gap = Math.min(...sorted.map((a, i) => (i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + turn) - a))
  const wide = Math.max(...mouths.map((m) => m.w))
  return Math.max(wide / 2 + 0.3, wide / 2 / Math.tan(Math.min(gap, Math.PI * 0.9) / 2) + 0.35)
}

/**
 * One slice of a platform's domed roof, from the apex down to its eave edge. `edge` is the eave as
 * points with their height above the eave line: the arm's barrel arc at a mouth, else flat.
 */
function dome(kit: Kit, { edge, axis }: Eave, eave: number) {
  const { mb, detail, paint } = kit
  const apex = VAULT + 0.25
  const levels = detail === 'LOD0' ? 6 : detail === 'LOD1' ? 3 : 1
  const under = cloneStyle(paint.roof, { ao: 0.95 })
  // `f` runs from the apex (0) to the eave (1)
  const at = (e: T.Vector3, f: number) => v(e.x * f, eave + e.y + (apex - e.y) * Math.cos((f * Math.PI) / 2), e.z * f)
  // by position only, so that neighbouring slices share it and show no seam
  const normal = (e: T.Vector3, f: number) => {
    const r = Math.hypot(e.x, e.z)
    const slope = (apex - e.y) * (Math.PI / 2) * Math.sin((f * Math.PI) / 2)
    return v((e.x / r) * slope, r, (e.z / r) * slope).normalize()
  }
  // the dust follows the barrel's across a mouth and thins to nothing at a plain eave
  const crown = (e: T.Vector3, f: number) => (1 - f * f) + (f * f * e.y) / VAULT
  for (let k = 0; k + 1 < edge.length; k++)
    for (let i = 0; i < levels; i++) {
      const a = i / levels,
        b = (i + 1) / levels
      const quad: [T.Vector3, number][] = [[edge[k], a], [edge[k + 1], a], [edge[k + 1], b], [edge[k], b]]
      if (!i) quad.shift()
      // wind it to face up
      const [o, m, n] = quad.slice(-3).map(([e, f]) => at(e, f))
      if (m.clone().sub(o).cross(n.clone().sub(o)).y < 0) quad.reverse()
      const pts = quad.map(([e, f]) => at(e, f))
      const normals = quad.map(([e, f]) => normal(e, f))
      mb.polyWorld(pts, normals, paint.roof, pts.flatMap((c) => [c.dot(axis), c.z * axis.x - c.x * axis.z]), quad.map(([e, f]) => crown(e, f)))
      const back = [...pts].reverse()
      mb.polyWorld(back.map((c) => c.clone().setY(c.y - 0.03)), [...normals].reverse().map((n) => n.clone().negate()), under, back.flatMap((c) => [c.dot(axis), c.z * axis.x - c.x * axis.z]))
    }
}

/** A stretch of a platform's eave, and the direction the sheet's ribs are spaced along. */
type Eave = { edge: T.Vector3[]; axis: T.Vector3 }

/** The eave of a platform's roof, piece by piece around it. */
function roofEdges(mouths: Mouth[], radius: number): Eave[] {
  const turn = Math.PI * 2
  const pieces = mouths.map((m) => {
    const lip = m.w / 2 + 0.28
    const point = (s: number, y: number) => v(Math.cos(m.a) * radius - Math.sin(m.a) * s, y, Math.sin(m.a) * radius + Math.cos(m.a) * s)
    const segs = m.roofed ? 12 : 1
    return Array.from({ length: segs + 1 }, (_, i) => {
      const t = -Math.PI / 2 + (i / segs) * Math.PI
      return m.roofed ? point(lip * Math.sin(t), VAULT * Math.cos(t)) : point(lip * (i ? 1 : -1), 0)
    })
  })
  return pieces.flatMap((piece, i) => {
    // then the stretch of eave running on to the next mouth, rounded out if it is wide
    const next = pieces[(i + 1) % pieces.length]
    const gap = (mouths[(i + 1) % mouths.length].a - mouths[i].a + turn) % turn || turn
    const extra = Math.ceil(gap / 1.9) - 1
    const round = Array.from({ length: extra }, (_, k) => {
      const a = mouths[i].a + (gap * (k + 1)) / (extra + 1)
      return v(Math.cos(a) * radius, 0, Math.sin(a) * radius)
    })
    const flat = [piece[piece.length - 1], ...round, next[0]]
    const chord = flat[flat.length - 1].clone().sub(flat[0]).setY(0).normalize()
    // across a mouth the ribs carry on as on the deck's barrel
    return [
      { edge: piece, axis: v(Math.cos(mouths[i].a), 0, Math.sin(mouths[i].a)) },
      { edge: flat, axis: chord },
    ]
  })
}

/** A platform joining any number of decks and stairs: railed between them, with its own roof. */
function platform(kit: Kit, mouths: Mouth[], radius: number) {
  const { mb, detail, paint, deckY } = kit
  const turn = Math.PI * 2
  const dir = (a: number) => v(Math.cos(a), 0, Math.sin(a)),
    across = (a: number) => v(-Math.sin(a), 0, Math.cos(a))
  const sorted = mouths.map((m) => ({ ...m, a: ((m.a % turn) + turn) % turn })).sort((a, b) => a.a - b.a)
  // `open` marks the edge that starts at this point as a way in
  const ring: { p: T.Vector3; open: boolean }[] = []
  sorted.forEach((m, i) => {
    const corner = (side: number) => dir(m.a).multiplyScalar(radius).addScaledVector(across(m.a), (side * m.w) / 2)
    ring.push({ p: corner(-1), open: true }, { p: corner(1), open: false })
    // round out a wide side so that its rail does not cut across the middle
    const gap = (sorted[(i + 1) % sorted.length].a - m.a + turn) % turn || turn
    const extra = Math.ceil(gap / 1.9) - 1
    for (let k = 1; k <= extra; k++) ring.push({ p: dir(m.a + (gap * k) / (extra + 1)).multiplyScalar(radius), open: false })
  })
  const lift = (p: T.Vector3, y: number) => v(p.x, y, p.z)
  const roofY = deckY + ROOF_H - 0.12
  if (kit.spec.roof !== false) roofEdges(sorted, radius).forEach((edge) => dome(kit, edge, roofY))
  // blocks and posts that cover the joints where rails and girders turn
  for (const { p } of ring) {
    mb.box(p.x, deckY - SLAB - GIRDER / 2, p.z, 0.2, GIRDER, 0.2, paint.steel)
    mb.box(p.x, deckY + (SIDE + 0.07) / 2, p.z, 0.14, SIDE + 0.07, 0.14, paint.steel)
  }
  for (let i = 0; i < ring.length; i++) {
    const { p, open } = ring[i],
      q = ring[(i + 1) % ring.length].p
    mb.polyWorld([lift(p, deckY), v(0, deckY, 0), lift(q, deckY)], v(0, 1, 0), paint.concrete)
    mb.polyWorld([lift(q, deckY - SLAB), v(0, deckY - SLAB, 0), lift(p, deckY - SLAB)], v(0, -1, 0), paint.concrete)
    if (open) continue
    beam(mb, lift(p, deckY - SLAB - GIRDER / 2), lift(q, deckY - SLAB - GIRDER / 2), 0.1, GIRDER, paint.steel)
    lattice(kit, lift(p, deckY), lift(q, deckY))
    if (detail !== 'LOD2' && kit.spec.roof !== false) for (const c of [p, q]) mb.box(c.x, deckY + (ROOF_H - 0.14) / 2, c.z, 0.08, ROOF_H - 0.14, 0.08, paint.white, { bottom: false })
  }
}

/** The landing over a corner's footpath, where an arm ends and its stairs start. */
function corner(base: Kit, arm: Arm, radius: number, mouths: Mouth[], out: Part[]) {
  const at = v(Math.cos(arm.angle) * arm.length, 0, Math.sin(arm.angle) * arm.length)
  part(base, new T.Matrix4().makeTranslation(at), out, (kit) => {
    platform(kit, mouths, radius)
    const top = kit.deckY - SLAB - GIRDER
    // close under the middle, so that they stay on the footpath
    const across = v(-Math.sin(arm.angle), 0, Math.cos(arm.angle)).multiplyScalar(0.65)
    for (const side of [-1, 1]) {
      column(kit, across.x * side, across.z * side, top, 0.15)
      kit.columns.push({ x: across.x * side, z: across.z * side, size: 0.52 })
    }
    beam(kit.mb, across.clone().multiplyScalar(-1.4).setY(top + 0.09), across.clone().multiplyScalar(1.4).setY(top + 0.09), 0.3, 0.18, kit.paint.steel)
  })
  for (const heading of arm.stairs ?? [arm.angle]) {
    const start = at.clone().add(v(Math.cos(heading) * radius, 0, Math.sin(heading) * radius))
    const matrix = new T.Matrix4().makeRotationY(Math.PI / 2 - heading).setPosition(start)
    part(base, matrix, out, (kit) => {
      kit.mb.occluders.length = 0
      stair(kit)
      for (const z of stairRest(kit.deckY)) kit.columns.push({ x: 0, z, size: 0.3 })
    })
  }
}

function junction(spec: JunctionSpec, base: Kit, out: Part[]) {
  const hubMouths = spec.arms.map((a) => ({ a: a.angle, w: base.deckW, roofed: true }))
  const radius = Math.max(2.4, platformRadius(hubMouths))
  const size = radius * 1.6
  part(base, new T.Matrix4(), out, (kit) => {
    kit.mb.occluders.length = 0
    platform(kit, hubMouths, radius)
    tower(kit, size, spec.seed)
    const r = spec.island ?? radius + 2
    if (r > 0) island(kit, r)
  })
  let bays = 0
  const spans: number[] = []
  spec.arms.forEach((arm, i) => {
    const mouths: Mouth[] = [{ a: arm.angle + Math.PI, w: base.deckW, roofed: true }, ...(arm.stairs ?? [arm.angle]).map((a) => ({ a, w: base.stairW }))]
    const landing = platformRadius(mouths)
    const x1 = arm.length - landing
    // three's rotation about y turns +x toward -z, arm angles the other way
    const run = new T.Matrix4().makeRotationY(-arm.angle)
    part(base, run, out, (kit) => {
      deck(kit, radius, x1)
      sides(kit, radius, x1, [])
      canopy(kit, radius, x1)
      dressing(kit, radius + 0.3, x1 - 0.2, hashSeed(spec.seed, i))
    })
    corner(base, arm, landing, mouths, out)
    bays += bayCount(x1 - radius)
    spans.push(arm.length - size / 2)
  })
  return { bays, spans }
}

// ---------------------------------------------------------------- build

function buildLod(spec: OverbridgeSpec, detail: Detail) {
  const scheme = spec.colours ?? SCHEMES[new Rng(spec.seed).int(0, SCHEMES.length - 1)]
  const seed = (spec.seed % 997) / 997
  const deckY = (spec.clearance ?? 5.5) + GIRDER + SLAB
  const deckW = spec.deckWidth ?? 2.8
  const s = (colour: string, p: number) => makeStyle(colour, p, 1, seed)
  let stairW = Math.min(2.2, Math.max(1.5, deckW - 0.6))
  const footpath = 'road' in spec ? Math.min(spec.road.footLeft, spec.road.footRight) : spec.footpath
  if (footpath !== undefined) stairW = Math.max(1.4, Math.min(stairW, footpath - 0.8))
  const kit: Kit = {
    mb: new MeshBuilder(),
    detail,
    deckW,
    deckY,
    stairW,
    spec,
    columns: [],
    paint: {
      steel: s(scheme.steel, PART.paint),
      trim: s(scheme.trim, PART.paint),
      roof: s(scheme.roof, PART.dustyTin),
      concrete: s('#8f8b82', PART.concrete),
      tread: s('#807c73', PART.concrete),
      black: s('#232322', PART.concrete),
      white: s('#c9c6bc', PART.paint),
      brick: s('#9a8578', PART.brick),
      clad: s('#c4c3bd', PART.panel),
    },
  }
  const out: Part[] = []
  const info = 'road' in spec ? straight(spec, kit, out) : junction(spec, kit, out)
  const wall = mergeBuildingGeos(out.flatMap((p) => (p.wall ? [p.wall] : [])))
  wall?.computeBoundingBox()
  for (const p of out) p.wall?.dispose()
  const tris = out.reduce((n, p) => n + p.tris, 0)
  const lod: LodGeometry = { wall, cutout: null, tris, trisWall: tris, trisCutout: 0 }
  return { lod, info, deckY, columns: kit.columns }
}

export function buildOverbridge(spec: OverbridgeSpec): Overbridge {
  const lod0 = buildLod(spec, 'LOD0')
  return {
    lods: { LOD0: lod0.lod, LOD1: buildLod(spec, 'LOD1').lod, LOD2: buildLod(spec, 'LOD2').lod },
    deckY: lod0.deckY,
    height: lod0.deckY + (spec.roof !== false ? ROOF_H + VAULT + 0.3 : SIDE),
    bays: lod0.info.bays,
    spans: lod0.info.spans,
    columns: lod0.columns,
  }
}

/** One renderable group, drawn with the building materials. */
export function makeOverbridgeMesh(built: Overbridge, lod: Detail, materials: BuildingMaterials): T.Group {
  const group = new T.Group()
  group.name = 'overbridge'
  const { wall } = built.lods[lod]
  // `materials.far` draws window grids, so every LOD here uses the wall material
  if (wall) {
    const mesh = new T.Mesh(wall, materials.wall)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}

/** Turn a straight bridge to span a road at (x, z) with unit tangent (tx, tz), "left" as in src/roads. */
export function placeOverbridge(group: T.Object3D, x: number, z: number, tx: number, tz: number, ground = 0) {
  group.position.set(x, ground, z)
  group.rotation.y = Math.atan2(-tx, -tz)
}
