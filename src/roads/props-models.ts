// The roadside props, modelled in code after Docs/Features/roads/refs. Vertex colours tint the
// texture layers of ./props-layers.ts; banners, board faces and bills are cells of the print atlas.
// Instanced models are in a local frame: +X points at the carriageway (for median props, across
// the road), +Y up, Z along the road, the foot at the origin. Runs (railings, guard rails) and
// wires are built straight into a chunk from their posts' positions.
import * as T from 'three'
import { PropMesh, hash01, rgb, shade, type PropGeometry, type Rgb } from './props-kit.ts'
import { LAYER, PRINT, PROP_LAYERS, printPixels, printRect } from './props-layers.ts'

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

const POLE_H = 10.5
/** A spun-concrete pole: a round shaft tapering from R0 at the foot to R1 at the top. */
const R0 = 0.137,
  R1 = 0.09
/** How far clamp rings stand off the shaft at their middle. */
const BAND = 0.012
/** Sides round the shaft: 16 sides close up (round at street scale), 10 at LOD1. Clamp rings: 8. */
const SIDES = { near: 16, mid: 12, clamp: 8 }

/** Radius of the shaft at height y. */
export function poleRadius(y: number) {
  return R0 + ((R1 - R0) * y) / POLE_H
}
/** Outward lean of the shaft's surface normal (the taper). */
const SLOPE = (R0 - R1) / POLE_H

export type PoleWire = { x: number; y: number; r: number; sag: number; messy: boolean }

/** A telecom cable clamped to the side of the shaft (side +1 toward the road), touching its ring. */
const tel = (side: number, y: number, r: number, sag: number, messy = false): PoleWire => ({ x: side * (poleRadius(y) + BAND + r), y, r, sag, messy })

export const POLE = {
  height: POLE_H,
  /** Layouts: the first `messy` are messy poles (posters, coils, bundles, boxes), the other `clean` cleaner ones. */
  messy: 12,
  clean: 4,
  /**
   * Wire attachment points in the pole's frame: x across, y up. Power on the arms, cables lower, each
   * on a clamp ring. Every pole has the shared ones; `messy` ones only messy poles, so a span uses
   * them only between two messy poles and every wire ends on a clamp at both ends.
   */
  wires: [
    { x: -0.6, y: 9.78, r: 0.02, sag: 1, messy: false },
    { x: 0.1, y: 9.78, r: 0.02, sag: 1, messy: false },
    { x: 0.8, y: 9.78, r: 0.02, sag: 1, messy: false },
    { x: -0.6, y: 8.88, r: 0.022, sag: 1.2, messy: false },
    { x: 0.8, y: 8.88, r: 0.022, sag: 1.2, messy: false },
    tel(1, 7.45, 0.022, 1.6),
    tel(1, 6.9, 0.025, 2.2),
    tel(-1, 6.75, 0.02, 1.9),
    tel(-1, 6.2, 0.03, 2.6),
    tel(1, 7.9, 0.02, 1.3, true),
    tel(-1, 7.75, 0.018, 1.5, true),
    tel(-1, 7.15, 0.02, 1.9, true),
    tel(1, 6.45, 0.035, 2.3, true),
    tel(1, 6.05, 0.02, 3.0, true),
    tel(-1, 5.8, 0.028, 2.0, true),
    tel(1, 5.45, 0.04, 1.6, true),
    tel(-1, 5.1, 0.03, 1.3, true),
  ] as PoleWire[],
  /** Number of power wires (on insulators): the first ones of `wires`. */
  power: 5,
}

export const isMessyPole = (variant: number) => variant < POLE.messy

/**
 * Angles round the shaft: 0 faces +X (the road), then -Z, -X, +Z at quarter turns, so that a print
 * reads left to right from outside as the angle grows. `out` metres off the surface.
 */
function onRound(a: number, y: number, out: number) {
  const r = poleRadius(y) + out
  return v(r * Math.cos(a), y, -r * Math.sin(a))
}
/** Outward (horizontal) and along-the-surface-to-the-right directions at angle a. */
const radial = (a: number) => v(Math.cos(a), 0, -Math.sin(a))
const tangent = (a: number) => v(-Math.sin(a), 0, -Math.cos(a))
const QUARTER = Math.PI / 2

/** Something pasted on the pole: a print curved round the shaft. */
type Paste = {
  kind: 'bill' | 'poster' | 'strip' | 'sticker'
  cell: number
  /** Angle of its middle. */
  a: number
  y: number
  w: number
  h: number
  /** Lean: metres of rise per metre along. */
  lean: number
  tint: Rgb
  layer: number
}
/** On the shaft by angle: coils hang from a clamp ring, bundles run up from the foot. */
type Coil = { a: number; y: number; R: number; tilt: number; turns: number; r: number }
type PoleLayout = {
  messy: boolean
  pastes: Paste[]
  coils: Coil[]
  bundles: { a: number; top: number; r: number }[]
  /** A junction box on -X, where the -X bundle ends (bottom y), or none. */
  box?: number
  /** A meter box on the second bundle. */
  meter?: number
  transformer: 0 | 1 | 2
  light: boolean
}

/** Width over height of a print cell's content, so that what is pasted keeps the print's shape. */
const printAspect = (kind: Paste['kind']) => {
  const [, , w, h] = printPixels(kind, 0)
  return w / h
}

const layouts = new Map<number, PoleLayout>()
/** What goes on pole layout `variant`, worked out once: the same for its near and mid models. */
function poleLayout(variant: number): PoleLayout {
  const known = layouts.get(variant)
  if (known) return known
  const messy = isMessyPole(variant)
  const i = messy ? variant : variant - POLE.messy
  const r = (...k: number[]) => hash01(733, variant, ...k)
  const pastes: Paste[] = []
  /**
   * Pastes print `cell` `w` metres wide, its middle `offset` metres round from the middle of side
   * `face` (a quarter turn each); its height follows from the print's shape.
   */
  const add = (kind: Paste['kind'], cell: number, face: number, offset: number, y: number, w: number, lean: number, fade: number) => {
    const h = w / printAspect(kind)
    const k = 1 - fade
    pastes.push({ kind, cell, a: face * QUARTER + offset / poleRadius(y + h / 2), y, w, h, lean, tint: [k, k * 0.97, k * 0.9], layer: 0 })
  }
  const faceOf = (x: number) => (x < 0.42 ? 0 : x < 0.64 ? 1 : x < 0.86 ? 3 : 2)
  const bundles: PoleLayout['bundles'] = []
  const coils: Coil[] = []
  let box: number | undefined, meter: number | undefined
  const transformer: PoleLayout['transformer'] = messy ? (i % 4 === 1 ? (i === 5 ? 2 : 1) : 0) : i === 1 ? 1 : 0
  const light = messy ? i % 3 === 0 : i === 2
  if (messy) {
    // Layers of bills and posters, mostly between hand height and a ladder's reach.
    const count = 12 + Math.floor(r(1) * 6)
    for (let n = 0; n < count; n++) {
      const wide = r(2, n) < 0.25
      const y = 1.15 + ((r(3, n) + r(3, n, 1)) / 2) * 2.3 + (r(4, n) < 0.12 ? 0.9 : 0)
      const face = faceOf(r(5, n))
      if (wide) add('poster', Math.floor(r(6, n) * PRINT.poster.count), face, (r(7, n) - 0.5) * 0.2, y, 0.56, (r(8, n) - 0.5) * 0.12, 0.05 + r(9, n) * 0.3)
      else add('bill', Math.floor(r(6, n) * PRINT.bill.count), face, (r(7, n) - 0.5) * 0.25, y, 0.3 + r(10, n) * 0.14, (r(8, n) - 0.5) * 0.14, 0.03 + r(9, n) * 0.35)
    }
    // A strip banner or two, tied on.
    for (let n = 0; n < 1 + Math.floor(r(12) * 2); n++) {
      const face = [0, 1, 3][Math.floor(r(13, n) * 3)]
      add('strip', Math.floor(r(14, n) * PRINT.strip.count), face, (r(15, n) - 0.5) * 0.06, 1.9 + r(16, n) * 1.3, 0.155, (r(17, n) - 0.5) * 0.04, r(18, n) * 0.2)
    }
    for (let n = 0; n < 3 + Math.floor(r(19) * 4); n++)
      add('sticker', Math.floor(r(20, n) * PRINT.sticker.count), faceOf(r(21, n)), (r(22, n) - 0.5) * 0.1, 0.95 + r(23, n) * 1.3, 0.08, (r(24, n) - 0.5) * 0.45, r(25, n) * 0.25)
    // A bundle up the -X side into a junction box; another up a side along the road to the clamps.
    box = 3.5 + r(26) * 1.1
    bundles.push({ a: 2 * QUARTER, top: box + 0.05, r: 0.026 })
    const zFace = r(27) < 0.5 ? 1 : 3
    bundles.push({ a: zFace * QUARTER + (r(28) - 0.5) * 0.3, top: 6.9 + r(29) * 0.5, r: 0.022 })
    if (r(30) < 0.5) bundles.push({ a: zFace * QUARTER - 0.55 - r(31) * 0.2, top: 5.2 + r(32) * 1.2, r: 0.016 })
    if (r(33) < 0.6) meter = 2.3 + r(34) * 0.5
    // Coils of spare cable hung from the clamp rings, on any side but the bundle's; not where they
    // would hang into the transformer. Each ring holds one.
    const rings = POLE.wires.slice(POLE.power).map((w) => w.y).filter((y) => !transformer || y < 6.3)
    const faces = [0, 2, zFace === 1 ? 3 : 1]
    const n = 4 + Math.floor(r(35) * 4)
    const used = new Set<number>()
    for (let c = 0; c < n * 2 && coils.length < n; c++) {
      const y = rings[Math.floor(r(36, c) * rings.length)]
      const face = faces[Math.floor(r(44, c) * faces.length)]
      // Clear of the street light's arm.
      if (used.has(y) || (light && face === 0 && y > 7.2)) continue
      used.add(y)
      coils.push({ a: face * QUARTER + (r(37, c) - 0.5) * 0.6, y, R: 0.18 + r(38, c) * 0.24, tilt: 0.15 + r(39, c) * 0.45, turns: 2 + Math.floor(r(40, c) * 2), r: 0.012 + r(41, c) * 0.007 })
    }
  } else {
    if (i % 2 === 0) add('bill', Math.floor(r(6) * PRINT.bill.count), [0, 1, 3][i % 3], 0, 1.8 + r(3) * 0.8, 0.32, (r(8) - 0.5) * 0.1, 0.3)
    for (let n = 0; n < 1 + Math.floor(r(19) * 3); n++)
      add('sticker', Math.floor(r(20, n) * PRINT.sticker.count), faceOf(r(21, n)), (r(22, n) - 0.5) * 0.1, 1.0 + r(23, n) * 1.1, 0.08, (r(24, n) - 0.5) * 0.4, 0.15 + r(25, n) * 0.3)
    bundles.push({ a: 2 * QUARTER, top: 4.2 + r(26) * 1.2, r: 0.02 })
  }
  // Each paste goes one layer out from whatever it overlaps that was pasted before it.
  pastes.forEach((p, n) => {
    const rp = poleRadius(p.y + p.h / 2)
    for (const q of pastes.slice(0, n)) {
      if (p.y > q.y + q.h + 0.03 || q.y > p.y + p.h + 0.03) continue
      const d = Math.abs((((p.a - q.a) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI) * rp
      if (d < (p.w + q.w) / 2 + 0.04) p.layer = Math.max(p.layer, q.layer + 1)
    }
  })
  const layout: PoleLayout = { messy, pastes, coils, bundles, box, meter, transformer, light }
  layouts.set(variant, layout)
  return layout
}

/** Out from the shaft of paste layer n: far enough apart not to flicker at 60 m. */
const pasteOut = (layer: number) => 0.004 + 0.004 * Math.min(layer, 5)

/**
 * A print curved round the shaft `out` off it, one column per `step` radians at most, its u
 * proportional to arc length, so that it keeps the print's shape; [v0, v1] of the cell's rows.
 */
function curvedPrint(m: PropMesh, kind: Paste['kind'], cell: number, a: number, y: number, w: number, h: number, lean: number, out: number, tint: Rgb, step: number, rows?: [number, number]) {
  const [u0, cv0, u1, cv1] = printRect(kind, cell)
  const [v0, v1] = rows ?? [cv0, cv1]
  const rm = poleRadius(y + h / 2) + out
  const arc = w / rm
  const columns = Math.max(1, Math.ceil(arc / step - 1e-6))
  m.use(LAYER.print)
  const start = m.vertices
  for (let j = 0; j <= columns; j++) {
    const t = j / columns
    const angle = a - arc / 2 + arc * t
    const yb = y + lean * w * (t - 0.5)
    const n = radial(angle)
    const u = u0 + (u1 - u0) * t
    for (const [yy, vv] of [
      [yb, v1],
      [yb + h, v0],
    ]) {
      const p = onRound(angle, yy, out)
      m.vertex(p.x, p.y, p.z, n.x, n.y, n.z, u, vv, tint)
    }
  }
  for (let j = 0; j < columns; j++) {
    const b = start + j * 2
    // Bottom j, bottom j+1, top j: right x up faces out.
    m.index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3)
  }
  m.use(LAYER.plain)
}

/**
 * A coil of spare cable hanging from `top`: `turns` loops in the plane of e1 (across) and e2
 * (down), each a little different so that they read as a coil. 12 segments a loop: thin, so round enough.
 */
export function cableCoil(m: PropMesh, top: T.Vector3, e1: T.Vector3, e2: T.Vector3, R: number, turns: number, r: number, seed: number, segments = 12, sides = 3) {
  m.use(LAYER.plain)
  for (let j = 0; j < turns; j++) {
    const k = 1 + (hash01(seed, j, 1) - 0.5) * 0.16
    const lean = (hash01(seed, j, 2) - 0.5) * 0.12
    const down = e2.clone().addScaledVector(e1, lean).normalize()
    const across = e1.clone().addScaledVector(down, -e1.dot(down)).normalize()
    const t0 = top.clone().addScaledVector(across, (hash01(seed, j, 3) - 0.5) * 0.03)
    const centre = t0.clone().addScaledVector(down, R * k)
    const points: T.Vector3[] = []
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2
      points.push(centre.clone().addScaledVector(across, Math.sin(a) * R * k).addScaledVector(down, -Math.cos(a) * R * k))
    }
    m.sweep(points, r, sides, COLOUR.wire, true, new T.Vector3().crossVectors(across, down).normalize())
  }
}

/**
 * Darker at the foot, at hand height and in blotches: a multiplier for the shaft's colour at angle
 * a, height y. Smooth round the shaft (six control points), so neighbouring sides do not stripe.
 */
function poleGrime(a: number, y: number, variant: number, messy: boolean) {
  const foot = 0.42 * (1 - T.MathUtils.smoothstep(y, 0, 0.9))
  const hands = (messy ? 0.26 : 0.12) * T.MathUtils.smoothstep(y, 0.4, 1.0) * (1 - T.MathUtils.smoothstep(y, 1.8, 2.8))
  const s = (((a / (Math.PI * 2)) % 1) + 1) % 1 * 6
  const i0 = Math.floor(s),
    f = T.MathUtils.smoothstep(s - i0, 0, 1)
  const at = (salt: number, key: number) => {
    const h = (k: number) => hash01(salt, variant, k % 6, key)
    return h(i0) * (1 - f) + h(i0 + 1) * f
  }
  const blotch = (messy ? 0.3 : 0.16) * at(911, Math.round(y * 100))
  const streak = messy && y > 4 && y < 7.6 ? 0.12 * at(912, 0) : 0
  return T.MathUtils.clamp(1 - foot - hands - blotch - streak, 0.4, 1)
}

/** One ring of a surface of revolution: height, distance off the shaft, normal (out, up), colour at an angle. */
type Row = { y: number; out: number; n: [number, number]; colour: (a: number) => Rgb }

/**
 * A surface of revolution round the shaft through `rows`, smooth shaded, one ring of vertices a
 * row; consecutive rows at the same height start a new piece there (a colour edge, no crack).
 * u wraps a whole number of times; v is height.
 */
function revolve(m: PropMesh, rows: Row[], sides: number, cap = false) {
  const metres = PROP_LAYERS[LAYER.concrete].metres
  const turns = Math.max(1, Math.round((2 * Math.PI * R0) / metres))
  const start = m.vertices
  for (const row of rows)
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2
      const p = onRound(a, row.y, row.out)
      const d = radial(a)
      const n = new T.Vector3(d.x * row.n[0], row.n[1], d.z * row.n[0]).normalize()
      m.vertex(p.x, p.y, p.z, n.x, n.y, n.z, (k / sides) * turns, -row.y / metres, row.colour(a))
    }
  for (let r = 0; r + 1 < rows.length; r++) {
    if (rows[r + 1].y - rows[r].y < 1e-6) continue
    for (let k = 0; k < sides; k++) {
      const i = start + r * (sides + 1) + k,
        j = i + sides + 1
      m.index.push(i, i + 1, j, j, i + 1, j + 1)
    }
  }
  if (cap) {
    const top = rows[rows.length - 1]
    const c = top.colour(0)
    const centre = m.vertex(0, top.y, 0, 0, 1, 0, 0, 0, c)
    const ring = m.vertices
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2
      const p = onRound(a, top.y, top.out)
      m.vertex(p.x, p.y, p.z, 0, 1, 0, p.x / metres, p.z / metres, top.colour(a))
    }
    for (let k = 0; k < sides; k++) m.index.push(centre, ring + k, ring + k + 1)
  }
}

/** The shaft in stacked pieces sharing their rings, grimed by vertex colour, with the white band at 0.9-1.25 m. */
function shaft(m: PropMesh, cuts: number[], sides: number, variant: number, messy: boolean) {
  m.use(LAYER.concrete)
  const grey = (y: number) => (a: number) => shade(COLOUR.concrete, poleGrime(a, y, variant, messy))
  const white = (y: number) => (a: number) => shade(COLOUR.white, 0.6 + 0.3 * poleGrime(a, y, variant, messy))
  const n: [number, number] = [1, SLOPE]
  const rows: Row[] = []
  for (const y of cuts) {
    if (y === 0.9) rows.push({ y, out: 0, n, colour: grey(y) }, { y, out: 0, n, colour: white(y) })
    else if (y === 1.25) rows.push({ y, out: 0, n, colour: white(y) }, { y, out: 0, n, colour: grey(y) })
    else rows.push({ y, out: 0, n, colour: grey(y) })
  }
  revolve(m, rows, sides, true)
}

/** A clamp ring from y0 to y1: rounded, standing BAND off the shaft at its middle, its edges sunk in the shaft. */
function clampRing(m: PropMesh, y0: number, y1: number, c: Rgb) {
  const h = (y1 - y0) / 2,
    d = BAND + 0.002
  const colour = () => c
  revolve(
    m,
    [
      { y: y0, out: -0.002, n: [h, -d], colour },
      { y: (y0 + y1) / 2, out: BAND, n: [1, 0], colour },
      { y: y1, out: -0.002, n: [h, d], colour },
    ],
    SIDES.clamp,
  )
}

/** A box standing out radially at angle a from y0 to y1: `wide` round, `deep` out, its back sunk `sink` into the shaft. */
function radialBox(m: PropMesh, a: number, y0: number, y1: number, wide: number, deep: number, sink: number, c: Rgb) {
  const mid = poleRadius((y0 + y1) / 2) - sink + deep / 2
  const d = radial(a)
  const base = v(d.x * mid, y0, d.z * mid)
  m.beam(base, base.clone().setY(y1), wide, deep, c, 4, true, d)
}

/**
 * Pole layout `variant` (see POLE.messy / POLE.clean). Messy poles carry layers of torn bills and
 * posters, strip banners, stickers, cable bundles, a junction box, coils of spare cable and the
 * extra clamps for their extra wires; clean ones a bill or a sticker, one bundle and grime.
 */
export function utilityPole(lod: PropLod, variant: number): PropMesh {
  const m = new PropMesh()
  const L = poleLayout(variant)
  const H = POLE.height
  const grey = rgb(0x7f8487)
  const wiresHere = POLE.wires.filter((w, j) => j >= POLE.power && (L.messy || !w.messy))
  const step = (degrees: number) => T.MathUtils.degToRad(degrees)
  if (lod === 'mid') {
    shaft(m, [0, 0.9, 1.25, 2.6, H], SIDES.mid, variant, L.messy)
    m.use(LAYER.iron)
    for (const y of [9.6, 8.7]) m.beam(v(-0.75, y, 0), v(0.95, y, 0), 0.08, 0.08, COLOUR.steel, 3)
    if (L.transformer) m.use(LAYER.steel).post(-0.55, 0, 6.6, 7.6, 0.5, L.transformer === 2 ? 1.0 : 0.5, 0.5, L.transformer === 2 ? 1.0 : 0.5, COLOUR.transformer)
    if (L.light) {
      m.use(LAYER.steel).beam(v(0.05, 7.7, 0), v(0.6, 8.0, 0), 0.06, 0.06, COLOUR.lamp, 3)
      m.post(0.72, 0, 7.94, 8.02, 0.36, 0.14, 0.32, 0.12, COLOUR.lamp, true)
    }
    // The posters as a sleeve: rows of three whole bills right round, each at its print's shape,
    // in nine 40 degree columns (1 cm off the 18-sided shaft, so its chords clear it).
    const pasted = L.pastes.filter((p) => p.kind === 'bill' || p.kind === 'poster')
    if (L.messy && pasted.length) {
      const y0 = Math.min(...pasted.map((p) => p.y)),
        y1 = Math.min(4, Math.max(...pasted.map((p) => p.y + p.h)))
      const bills = pasted.filter((p) => p.kind === 'bill')
      const from = bills.length ? bills : pasted
      const width = ((2 * Math.PI * (poleRadius((y0 + y1) / 2) + 0.01)) / 3) * 0.999
      let n = 0
      for (let y = y0, row = 0; y < y1 - 0.05; row++) {
        const p0 = from[n % from.length]
        const h = Math.min(width / printAspect(p0.kind), y1 - y)
        for (let k = 0; k < 3; k++, n++) {
          const p = from[n % from.length]
          const [, v0, , v1] = printRect(p.kind, p.cell)
          const full = width / printAspect(p.kind)
          // A short last row shows the top of its prints rather than squashing them.
          const hh = Math.min(h, full)
          curvedPrint(m, p.kind, p.cell, (k + row * 0.5) * (Math.PI * 2 / 3), y, width, hh, 0, 0.01, p.tint, step(40), [v0, v0 + ((v1 - v0) * hh) / full])
        }
        y += h
      }
    } else for (const p of pasted) curvedPrint(m, p.kind, p.cell, p.a, p.y, p.w, p.h, p.lean, 0.012, p.tint, step(30))
    m.use(LAYER.steel)
    if (L.box !== undefined) m.post(-(poleRadius(L.box) + 0.065 - BAND), 0, L.box, L.box + 0.32, 0.13, 0.24, 0.13, 0.24, grey, false)
    // The three biggest coils as single plain loops, and the longest bundle as a strip.
    for (const c of [...L.coils].sort((a, b) => b.R - a.R).slice(0, 3)) {
      const { top, e1, e2 } = coilFrame(c)
      cableCoil(m, top, e1, e2, c.R, 1, c.r * 1.6, variant, 6, 3)
    }
    const b = L.bundles.find((b) => b.a !== 2 * QUARTER) ?? L.bundles[0]
    if (b) {
      const so = b.r + 0.03
      m.use(LAYER.plain).beam(onRound(b.a, 0, so), onRound(b.a, b.top, so), b.r * 2.2, b.r * 2.2, COLOUR.wire, 3)
    }
    return m
  }

  shaft(m, [0, 0.45, 0.9, 1.25, 2.2, 3.4, 5.5, H], SIDES.near, variant, L.messy)
  // Two cross arms of steel angle, each with one brace, through the shaft.
  m.use(LAYER.iron)
  for (const y of [9.6, 8.7]) {
    m.beam(v(-0.75, y, 0), v(0.95, y, 0), 0.07, 0.07, COLOUR.steel, 4)
    m.beam(v(0.55, y - 0.02, 0), v(0, y - 0.5, 0), 0.035, 0.035, COLOUR.steel, 3)
  }
  m.use(LAYER.plain)
  for (const w of POLE.wires.slice(0, POLE.power)) m.beam(v(w.x, w.y - 0.17, 0), v(w.x, w.y, 0), 0.08, 0.08, COLOUR.insulator, 3)
  // A clamp ring for every cable this pole carries: the cable meets it at its middle.
  m.use(LAYER.iron)
  for (const w of wiresHere) clampRing(m, w.y - 0.04, w.y + 0.04, shade(COLOUR.wire, 1.4))

  // What is pasted on, layer over layer, curved round the shaft.
  for (const p of L.pastes) curvedPrint(m, p.kind, p.cell, p.a, p.y, p.w, p.h, p.lean, pasteOut(p.layer), p.tint, step(10))

  // Cable bundles, strapped on, running into a box or into the shaft under a clamp.
  for (const b of L.bundles) {
    const so = b.r + 0.034
    const top = b.top
    // The one on -X ends inside the junction box; the others bend into the shaft.
    const path =
      L.box !== undefined && b.a === 2 * QUARTER
        ? [onRound(b.a, -0.05, so), onRound(b.a, top, so)]
        : [onRound(b.a, -0.05, so), onRound(b.a, top - 0.3, so), onRound(b.a, top - 0.1, so * 0.45), onRound(b.a, top + 0.02, -0.03)]
    m.use(LAYER.plain).sweep(path, b.r, 5, COLOUR.wire)
    m.use(LAYER.iron)
    for (let y = 0.9; y < top - 0.45; y += 1.35) radialBox(m, b.a, y, y + 0.045, b.r * 2 + 0.024, so + b.r + 0.022, 0.01, shade(COLOUR.wire, 1.6))
  }
  m.use(LAYER.steel)
  if (L.box !== undefined) {
    // The junction box the -X bundle runs into, its back sunk in the shaft; a cable out of its top into the shaft.
    const rb = poleRadius(L.box)
    m.post(-(rb + 0.065 - BAND), 0, L.box, L.box + 0.32, 0.13, 0.24, 0.13, 0.24, grey, true)
    m.use(LAYER.plain).sweep([v(-(rb + 0.07), L.box + 0.3, 0.05), v(-(rb + 0.07), L.box + 0.55, 0.05), v(-(poleRadius(L.box + 0.7) - 0.03), L.box + 0.72, 0.05)], 0.014, 4, COLOUR.wire)
  }
  if (L.meter !== undefined) {
    // A meter box over the second bundle, which runs into it.
    const b = L.bundles[1]
    m.use(LAYER.steel)
    radialBox(m, b.a, L.meter, L.meter + 0.24, 0.17, 0.12, 0.01, shade(grey, 1.15))
  }
  for (const [n, c] of L.coils.entries()) {
    const { top, e1, e2 } = coilFrame(c)
    cableCoil(m, top, e1, e2, c.R, c.turns, c.r, variant * 31 + n)
  }
  if (L.transformer) {
    // Pole-mounted transformer cans on a frame through the shaft, away from the road.
    const cans = L.transformer === 2 ? [-0.32, 0.32] : [0]
    m.use(LAYER.iron).beam(v(0, 6.4, 0), v(-0.75, 6.4, 0), 0.08, 0.08, COLOUR.steel, 4, true)
    if (cans.length > 1) m.beam(v(-0.55, 6.36, -0.6), v(-0.55, 6.36, 0.6), 0.08, 0.08, COLOUR.steel, 4, true)
    for (const z of cans) {
      m.use(LAYER.steel).tube(v(-0.55, 6.44, z), v(-0.55, 7.35, z), 0.26, 0.26, 10, COLOUR.transformer, true)
      m.use(LAYER.plain)
      for (const x of [-0.68, -0.55, -0.42]) m.tube(v(x, 7.35, z), v(x, 7.6, z), 0.03, 0.02, 4, COLOUR.insulator)
    }
  }
  if (L.light) {
    // A street light on a short bent arm over the footpath edge, rooted inside the shaft.
    m.use(LAYER.steel)
    const root = poleRadius(7.7) - 0.03
    m.tube(v(root, 7.7, 0), v(0.35, 7.92, 0), 0.03, 0.03, 6, COLOUR.lamp)
    m.tube(v(0.35, 7.92, 0), v(0.6, 7.98, 0), 0.03, 0.03, 6, COLOUR.lamp)
    m.post(0.72, 0, 7.94, 8.02, 0.36, 0.14, 0.32, 0.12, COLOUR.lamp, true)
    m.use(LAYER.plain).quad(v(0.56, 7.935, -0.06), v(0.88, 7.935, -0.06), v(0.88, 7.935, 0.06), v(0.56, 7.935, 0.06), COLOUR.lens)
  }
  return m
}

/** Where a coil on the shaft hangs from (touching a clamp ring) and the plane it hangs in: tangent to the shaft there, leaning out. */
function coilFrame(c: Coil) {
  const top = onRound(c.a, c.y - 0.03, BAND + c.r)
  const e1 = tangent(c.a)
  const e2 = new T.Vector3(0, -Math.cos(c.tilt), 0).addScaledVector(radial(c.a), Math.sin(c.tilt))
  return { top, e1, e2 }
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

/**
 * A sagging telecom cable from a to b along the same parabola as wire(), but round (a thin
 * three-sided tube, smooth shaded): seen close from the footpath, a flat ribbon reads as a strap.
 */
export function cable(m: PropMesh, a: T.Vector3, b: T.Vector3, sag: number, radius: number, segments: number, c: Rgb = COLOUR.wire) {
  const points: T.Vector3[] = []
  for (let k = 0; k <= segments; k++) {
    const t = k / segments
    points.push(a.clone().lerp(b, t).setY(a.y + (b.y - a.y) * t - 4 * sag * t * (1 - t)))
  }
  m.use(LAYER.plain).sweep(points, radius, 3, c)
}

// ---------------------------------------------------------------------------- cache

const cache = new Map<string, PropGeometry>()
/** A model built once and kept. */
export function model(key: string, make: () => PropMesh): PropGeometry {
  let g = cache.get(key)
  if (!g) cache.set(key, (g = make().done()))
  return g
}
