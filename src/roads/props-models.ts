// The roadside props, modelled in code after Docs/Features/roads/refs. Vertex colours tint the
// texture layers of ./props-layers.ts; banners, board faces and bills are cells of the print atlas.
// Instanced models are in a local frame: +X points at the carriageway (for median props, across
// the road), +Y up, Z along the road, the foot at the origin. Runs (railings, guard rails) and
// wires are built straight into a chunk from their posts' positions.
import * as T from 'three'
import { PropMesh, hash01, rgb, shade, type PropGeometry, type Rgb } from './props-kit.ts'
import { LAYER, PRINT, printRect } from './props-layers.ts'

export type PropLod = 'near' | 'mid'

export const COLOUR = {
  concrete: rgb(0x8e8a82),
  steel: rgb(0x4b4f52),
  galvanised: rgb(0x9a9e9f),
  stainless: rgb(0xaeb2b3),
  lamp: rgb(0x646c70),
  lens: rgb(0xeeeadc),
  yellow: rgb(0xd9a81e),
  white: rgb(0xe9e8e2),
  black: rgb(0x1e1e1e),
  red: rgb(0xb3231d),
  wire: rgb(0x141414),
  bamboo: rgb(0xb39a62),
  grate: rgb(0x221f1d),
  bars: rgb(0x5d554c),
  transformer: rgb(0x77806f),
  insulator: rgb(0xb8ad9c),
  leaves: [rgb(0x4d7a2f), rgb(0x3e6a29), rgb(0x60893a), rgb(0x2f5826), rgb(0x6f8f3a)],
  /** Printed faces: the print carries the colour. */
  print: [1, 1, 1] as Rgb,
}

/** Designs in the print atlas (tools/road-textures/process-props.mjs draws them). */
export const PRINTS = { banners: PRINT.banner.count, boards: PRINT.board.count, bills: PRINT.bill.count }

const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)

// ---------------------------------------------------------------------------- utility pole

export const POLE = {
  height: 10.5,
  /** Wire attachment points in the pole's frame: x across, y up. Power on the arms, cables lower. */
  wires: [
    { x: -0.6, y: 9.78, r: 0.02, sag: 1 },
    { x: 0.1, y: 9.78, r: 0.02, sag: 1 },
    { x: 0.8, y: 9.78, r: 0.02, sag: 1 },
    { x: -0.6, y: 8.88, r: 0.022, sag: 1.2 },
    { x: 0.8, y: 8.88, r: 0.022, sag: 1.2 },
    // Telecom bundles, tied to the pole and sagging a lot.
    { x: 0.16, y: 6.9, r: 0.025, sag: 2.2 },
    { x: -0.16, y: 6.2, r: 0.03, sag: 2.8 },
  ],
}

/** Variant % 3: 0 plain, 1 with a transformer, 2 with a cable coil; variant / 3 picks the bill. */
export function utilityPole(lod: PropLod, variant: number): PropMesh {
  const m = new PropMesh()
  const bill = Math.floor(variant / 3)
  variant %= 3
  const H = POLE.height
  const concrete = COLOUR.concrete
  if (lod === 'mid') {
    m.use(LAYER.concrete).post(0, 0, 0, H, 0.3, 0.22, 0.14, 0.12, concrete, false)
    m.use(LAYER.iron).beam(v(-0.75, 9.6, 0), v(0.95, 9.6, 0), 0.08, 0.08, COLOUR.steel, 3)
    if (variant === 1) m.use(LAYER.steel).post(-0.5, 0, 6.6, 7.6, 0.5, 0.5, 0.5, 0.5, COLOUR.transformer)
    return m
  }
  m.use(LAYER.concrete).post(0, 0, 0, H, 0.3, 0.22, 0.14, 0.12, concrete, true, 0.3)
  // A low white band and the number plate: every Dhaka pole has them.
  m.post(0, 0, 0.9, 1.25, 0.292, 0.216, 0.29, 0.215, COLOUR.white, false)
  // Two cross arms of steel angle, each with one brace.
  m.use(LAYER.iron)
  for (const y of [9.6, 8.7]) {
    m.beam(v(-0.75, y, 0), v(0.95, y, 0), 0.07, 0.07, COLOUR.steel, 4)
    m.beam(v(0.55, y - 0.02, 0), v(0, y - 0.5, 0), 0.035, 0.035, COLOUR.steel, 3)
  }
  m.use(LAYER.plain)
  for (const w of POLE.wires.slice(0, 5)) m.beam(v(w.x, w.y - 0.17, 0), v(w.x, w.y, 0), 0.08, 0.08, COLOUR.insulator, 3)
  // Cable clamps where the bundles are tied.
  for (const w of POLE.wires.slice(5)) m.post(w.x * 0.6, 0, w.y - 0.08, w.y + 0.08, 0.12, 0.3, 0.12, 0.3, COLOUR.wire, false)
  // A pasted bill facing the road.
  m.panel(v(0.152, 2.1, 0.18), v(0.152, 2.1, -0.18), v(0.152, 2.55, -0.18), v(0.152, 2.55, 0.18), COLOUR.print, printRect('bill', bill))
  if (variant === 1) {
    // Pole-mounted transformer on a frame, away from the road.
    m.use(LAYER.iron).beam(v(0, 6.4, 0), v(-0.75, 6.4, 0), 0.08, 0.08, COLOUR.steel, 4, true)
    m.use(LAYER.steel).tube(v(-0.55, 6.45, 0), v(-0.55, 7.35, 0), 0.3, 0.3, 8, COLOUR.transformer, true)
    m.use(LAYER.plain)
    for (const x of [-0.7, -0.55, -0.4]) m.tube(v(x, 7.35, 0), v(x, 7.6, 0), 0.03, 0.02, 4, COLOUR.insulator)
  } else if (variant === 2) {
    // A loose coil of spare cable hung on the pole.
    const ring: T.Vector3[] = []
    for (let k = 0; k <= 8; k++) {
      const t = (k / 8) * Math.PI * 2
      ring.push(v(0.2 + Math.sin(t) * 0.05, 5.0 + Math.cos(t) * 0.38, Math.sin(t) * 0.36))
    }
    for (let k = 0; k < 8; k++) m.beam(ring[k], ring[k + 1], 0.06, 0.06, COLOUR.wire, 3)
  }
  return m
}

// ---------------------------------------------------------------------------- lamp post

export const LAMP = { height: 9, reach: 2 }

/** The game's street lamp shape (src/streetlights.ts): tapered pole, bent arm over the road (+X). */
export function lampPost(lod: PropLod): PropMesh {
  const m = new PropMesh()
  const { height, reach } = LAMP
  const bend = height - 0.7
  const sides = lod === 'near' ? 6 : 4
  const c = COLOUR.lamp
  m.use(LAYER.steel)
  if (lod === 'near') m.tube(v(0, 0, 0), v(0, 0.7, 0), 0.19, 0.15, sides, c)
  m.tube(v(0, lod === 'near' ? 0.7 : 0, 0), v(0, bend, 0), lod === 'near' ? 0.12 : 0.13, 0.075, sides, c)
  const arm = lod === 'near'
    ? [v(0, bend, 0), v(0.2, bend + 0.42, 0), v(0.62, bend + 0.64, 0), v(reach - 0.3, height, 0)]
    : [v(0, bend, 0), v(0.62, bend + 0.64, 0), v(reach - 0.3, height, 0)]
  for (let k = 0; k < arm.length - 1; k++) m.tube(arm[k], arm[k + 1], 0.065, 0.05, lod === 'near' ? 4 : 3, c)
  m.post(reach, 0, height - 0.08, height + 0.08, 0.72, 0.34, 0.62, 0.3, c)
  // The lens underneath.
  m.use(LAYER.plain).quad(v(reach - 0.3, height - 0.085, -0.13), v(reach + 0.3, height - 0.085, -0.13), v(reach + 0.3, height - 0.085, 0.13), v(reach - 0.3, height - 0.085, 0.13), COLOUR.lens)
  return m
}

// ---------------------------------------------------------------------------- advert board

/** A board on two legs in the wall median, facing along the road both ways. */
export function advertBoard(lod: PropLod, variant: number, width = 1.3): PropMesh {
  const m = new PropMesh()
  const h = 1.7,
    bottom = 0.85,
    top = bottom + h,
    half = width / 2
  const print = printRect('board', variant)
  const legs = [-half + 0.12, half - 0.12]
  /** The printed face on both sides, `b` in from the edge, `dz` out from the frame. */
  const faces = (b: number, dz: number) => {
    for (const z of [-dz, dz]) {
      if (z > 0) m.panel(v(-half + b, bottom + b, z), v(half - b, bottom + b, z), v(half - b, top - b, z), v(-half + b, top - b, z), COLOUR.print, print)
      else m.panel(v(half - b, bottom + b, z), v(-half + b, bottom + b, z), v(-half + b, top - b, z), v(half - b, top - b, z), COLOUR.print, print)
    }
  }
  if (lod === 'mid') {
    m.use(LAYER.board).post(0, 0, bottom, top, width, 0.08, width, 0.08, COLOUR.white)
    faces(0.07, 0.042)
    m.use(LAYER.steel)
    for (const x of legs) m.quad(v(x - 0.03, 0, 0), v(x + 0.03, 0, 0), v(x + 0.03, bottom, 0), v(x - 0.03, bottom, 0), COLOUR.steel)
    return m
  }
  m.use(LAYER.steel)
  for (const x of legs) m.post(x, 0, 0, top - 0.1, 0.06, 0.06, 0.06, 0.06, COLOUR.steel, false, 0.3)
  // White frame (a box), then the face inset on both sides.
  m.use(LAYER.board).post(0, 0, bottom, top, width, 0.08, width, 0.08, COLOUR.white)
  m.quad(v(half, bottom, -0.04), v(-half, bottom, -0.04), v(-half, bottom, 0.04), v(half, bottom, 0.04), COLOUR.white)
  faces(0.07, 0.042)
  return m
}

// ---------------------------------------------------------------------------- small things

/** A drain intake in the kerb face. The face is the plane x = 0, the road toward +X. */
export function drainGrate(): PropMesh {
  const m = new PropMesh().use(LAYER.iron)
  const w = 0.62,
    y0 = 0.015,
    y1 = 0.145
  m.quad(v(0.004, y0 - 0.01, w / 2 + 0.03), v(0.004, y0 - 0.01, -w / 2 - 0.03), v(0.004, y1 + 0.01, -w / 2 - 0.03), v(0.004, y1 + 0.01, w / 2 + 0.03), COLOUR.grate)
  for (let k = 0; k < 7; k++) {
    const z = -w / 2 + 0.04 + (k * (w - 0.08)) / 6
    m.quad(v(0.008, y0, z + 0.014), v(0.008, y0, z - 0.014), v(0.008, y1, z - 0.014), v(0.008, y1, z + 0.014), COLOUR.bars)
  }
  return m
}

/** The height of a boom barrier's arm. */
export const BARRIER = { height: 0.98 }

/**
 * A boom barrier, down: the housing at the origin, the arm along +X to a rest `length` metres away, a round
 * no-entry sign on its middle, facing both ways along Z.
 */
export function boomBarrier(lod: PropLod, length: number): PropMesh {
  const m = new PropMesh()
  const y = BARRIER.height
  m.use(LAYER.steel)
  m.post(0, 0, 0, y + 0.12, 0.36, 0.3, 0.34, 0.28, COLOUR.white)
  m.post(0, 0, y + 0.12, y + 0.2, 0.4, 0.34, 0.36, 0.3, COLOUR.red)
  m.post(length, 0, 0, y - 0.05, 0.1, 0.1, 0.1, 0.1, COLOUR.steel)
  const from = 0.17,
    to = length + 0.12,
    stripes = Math.max(3, Math.round((to - from) / 0.55) | 1)
  for (let k = 0; k < stripes; k++) {
    const a = from + ((to - from) * k) / stripes,
      b = from + ((to - from) * (k + 1)) / stripes
    m.beam(v(a, y, 0), v(b, y, 0), 0.05, 0.11, k % 2 ? COLOUR.white : COLOUR.red, 4, k === stripes - 1)
  }
  const middle = (from + to) / 2,
    r = 0.27,
    half = 0.04
  m.use(LAYER.plain)
  for (const s of [1, -1]) {
    m.tube(v(middle, y, 0), v(middle, y, s * half), r, r, lod === 'near' ? 16 : 8, COLOUR.red, true)
    const z = s * (half + 0.004),
      w = 0.19 * s
    m.quad(v(middle - w, y - 0.045, z), v(middle + w, y - 0.045, z), v(middle + w, y + 0.045, z), v(middle - w, y + 0.045, z), COLOUR.white)
  }
  return m
}

/** Painted concrete bollard, black and white. */
export function bollard(): PropMesh {
  const m = new PropMesh().use(LAYER.concrete)
  const bands: [number, number, Rgb][] = [
    [0, 0.32, COLOUR.white],
    [0.32, 0.52, COLOUR.black],
    [0.52, 0.8, COLOUR.white],
  ]
  for (const [a, b, c] of bands) m.tube(v(0, a, 0), v(0, b, 0), 0.1, a > 0.5 ? 0.085 : 0.1, 6, c, b === 0.8)
  return m
}

/** A sapling in the metro median: a thin stem and a small crown, sometimes tied to a bamboo stake. */
export function sapling(variant: number, size: number): PropMesh {
  const m = new PropMesh()
  const h = 0.55 + size * 0.75
  const leaves = COLOUR.leaves[variant % COLOUR.leaves.length]
  // A thin stem as one sliver triangle each way.
  const stem = rgb(0x5a4632)
  m.use(LAYER.bamboo).triangle(v(-0.015, 0, 0), v(0.015, 0, 0), v(0, h, 0), stem)
  m.triangle(v(0, 0, -0.015), v(0, 0, 0.015), v(0, h, 0), stem)
  // One rough, upright crown on the top half of the stem.
  const r = 0.16 + size * 0.12
  m.use(LAYER.foliage).blob((hash01(variant, 1) - 0.5) * 0.08, h - r * 0.9, (hash01(variant, 2) - 0.5) * 0.08, r, r * 1.35, r * 0.9, leaves, variant * 13 + 5)
  if (variant % 3 !== 2) m.use(LAYER.bamboo).quad(v(0.06, -0.1, -0.018), v(0.06, -0.1, 0.018), v(0.06, 1.45, 0.018), v(0.06, 1.45, -0.018), COLOUR.bamboo)
  return m
}

/** A bush in the wall median. */
export function shrub(variant: number, size: number): PropMesh {
  const m = new PropMesh()
  const r = 0.35 + size * 0.75
  m.use(LAYER.foliage).blob(0, r * 0.55, 0, r, r * 0.75, r * 0.9, COLOUR.leaves[variant % COLOUR.leaves.length], variant * 7 + 3)
  return m
}

// ---------------------------------------------------------------------------- runs

/** Post positions are at the foot of each post, in the chunk's frame. */
export type RunPost = T.Vector3

const _d = new T.Vector3(),
  _s = new T.Vector3()

/** The across-the-run direction (horizontal) for the bay a to b. */
function acrossOf(a: T.Vector3, b: T.Vector3) {
  _d.subVectors(b, a).setY(0).normalize()
  return new T.Vector3(_d.z, 0, -_d.x)
}

export const RAILING = { height: 1.05, bay: 2, low: 0.12, gap: 0.18 }

/** One bay of the stainless median railing, from post a to post b (b's post is the next bay's). */
export function railingBay(m: PropMesh, a: T.Vector3, b: T.Vector3, lod: PropLod, lastPost: boolean) {
  const H = RAILING.height,
    c = COLOUR.stainless
  m.use(LAYER.steel)
  const up = (p: T.Vector3, y: number) => p.clone().setY(p.y + y)
  if (lod === 'mid') {
    // A top rail and the posts as flat strips, seen from the deck at a distance.
    m.quad(up(a, H - 0.05), up(b, H - 0.05), up(b, H), up(a, H), c)
    m.quad(up(a, 0), up(a, 0).addScaledVector(_s.subVectors(b, a).normalize(), 0.05), up(a, H).addScaledVector(_s, 0.05), up(a, H), c)
    if (lastPost) m.quad(up(b, 0).addScaledVector(_s, -0.05), up(b, 0), up(b, H), up(b, H).addScaledVector(_s, -0.05), c)
    return
  }
  const length = a.distanceTo(b)
  const dir = _s.subVectors(b, a).divideScalar(length).clone()
  // Posts and the bottom rail are flat strips facing across, the top rail a three-sided tube.
  const strip = (p: T.Vector3, q: T.Vector3, y0: number, y1: number, col: Rgb) => m.quad(up(p, y0), up(q, y0), up(q, y1), up(p, y1), col)
  for (const p of lastPost ? [a, b] : [a]) strip(p.clone().addScaledVector(dir, -0.025), p.clone().addScaledVector(dir, 0.025), 0, H + 0.03, c)
  m.beam(up(a, H), up(b, H), 0.045, 0.045, c, 3)
  strip(a, b, RAILING.low - 0.02, RAILING.low + 0.02, shade(c, 0.9))
  // Each upright bar is one sliver triangle, turned the other way every other bar.
  const count = Math.max(1, Math.round(length / RAILING.gap) - 1)
  for (let k = 1; k <= count; k++) {
    const p = a.clone().lerp(b, k / (count + 1))
    const [y0, y1] = k % 2 ? [RAILING.low, H] : [H, RAILING.low]
    m.triangle(up(p, y0).addScaledVector(dir, -0.013), up(p, y0).addScaledVector(dir, 0.013), up(p, y1), c)
  }
}

export const GUARD = { height: 1.0, bay: 2.4, low: 0.3, bannerLow: 0.34, bannerHigh: 0.96 }

/** One bay of the yellow footpath guard rail, with a banner (an index of the print atlas) or without. */
export function guardBay(m: PropMesh, a: T.Vector3, b: T.Vector3, lod: PropLod, banner: number | undefined, lastPost: boolean) {
  const { height: H, low, bannerLow, bannerHigh } = GUARD
  const c = COLOUR.yellow
  m.use(LAYER.yellow)
  const up = (p: T.Vector3, y: number) => p.clone().setY(p.y + y)
  const dir = _s.subVectors(b, a).normalize().clone()
  const inset = 0.08
  const a1 = a.clone().addScaledVector(dir, inset),
    b1 = b.clone().addScaledVector(dir, -inset)
  const print = banner === undefined ? undefined : printRect('banner', banner)
  /** The banner seen from one side, reading left to right from there, `out` metres off the frame. */
  const face = (side: number, out: number) => {
    const o = acrossOf(a, b).multiplyScalar(side * out)
    const [p, q] = side > 0 ? [b1, a1] : [a1, b1]
    m.panel(up(p, bannerLow).add(o), up(q, bannerLow).add(o), up(q, bannerHigh).add(o), up(p, bannerHigh).add(o), COLOUR.print, print!)
  }
  if (lod === 'mid') {
    m.quad(up(a, H - 0.06), up(b, H - 0.06), up(b, H), up(a, H), c)
    if (print) {
      face(1, 0.004)
      face(-1, 0.004)
    }
    m.quad(up(a, 0), up(a, 0).addScaledVector(dir, 0.06), up(a, H).addScaledVector(dir, 0.06), up(a, H), c)
    if (lastPost) m.quad(up(b, 0).addScaledVector(dir, -0.06), up(b, 0), up(b, H), up(b, H).addScaledVector(dir, -0.06), c)
    return
  }
  for (const p of lastPost ? [a, b] : [a]) m.beam(p, up(p, H + 0.04), 0.06, 0.06, c, 4)
  m.beam(up(a, H), up(b, H), 0.05, 0.05, c, 3)
  m.beam(up(a, low), up(b, low), 0.04, 0.04, c, 3)
  if (!print) {
    // An empty frame: two thin uprights.
    for (const t of [1 / 3, 2 / 3]) {
      const p = a.clone().lerp(b, t)
      m.quad(up(p, low).addScaledVector(dir, -0.012), up(p, low).addScaledVector(dir, 0.012), up(p, H).addScaledVector(dir, 0.012), up(p, H).addScaledVector(dir, -0.012), c)
    }
    return
  }
  face(1, 0.004)
  face(-1, 0.004)
}

/**
 * A sagging wire from a to b along a parabola: one ribbon, tilted 45 degrees between upright and
 * flat so that it shows from the street and from the deck alike. Two triangles a segment.
 */
export function wire(m: PropMesh, a: T.Vector3, b: T.Vector3, sag: number, radius: number, segments: number, c: Rgb = COLOUR.wire) {
  m.use(LAYER.plain)
  const start = m.vertices
  const length = a.distanceTo(b)
  const flat = new T.Vector3(b.z - a.z, 0, a.x - b.x).normalize()
  const width = flat.clone().add(new T.Vector3(0, 1, 0)).normalize().multiplyScalar(radius * 1.6)
  for (let k = 0; k <= segments; k++) {
    const t = k / segments
    const p = a.clone().lerp(b, t).setY(a.y + (b.y - a.y) * t - 4 * sag * t * (1 - t))
    const slope = (b.y - a.y - 4 * sag * (1 - 2 * t)) / (length || 1)
    const n = new T.Vector3(b.x - a.x, slope * length, b.z - a.z).normalize().cross(width).normalize()
    m.vertex(p.x - width.x, p.y - width.y, p.z - width.z, n.x, n.y, n.z, 0, t * length, c)
    m.vertex(p.x + width.x, p.y + width.y, p.z + width.z, n.x, n.y, n.z, radius * 3.2, t * length, c)
  }
  for (let k = 0; k < segments; k++) {
    const i = start + k * 2
    m.index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2)
  }
}

// ---------------------------------------------------------------------------- cache

const cache = new Map<string, PropGeometry>()
/** A model built once and kept. */
export function model(key: string, make: () => PropMesh): PropGeometry {
  let g = cache.get(key)
  if (!g) cache.set(key, (g = make().done()))
  return g
}
