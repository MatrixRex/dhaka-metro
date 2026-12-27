// Uttara North: 35 m across the structure, four tracks (the running pair and one single track on
// each side), after three photos: the station end from above (green vault on a steel truss with
// open ends, inverted-U catenary portals, side girders on flared piers), the road side (chamfered
// upper girder, louvres and orange panels at the concourse, flared column heads, deep beam, road
// underneath) and a close view of the concourse. Own structure, facades, roof, approaches and
// ground; platforms, stairs, lifts, concourse rooms and street entrances are the kit's.
//
// The outer tracks are service lines: passengers board on the running (inner) edges only. On each
// side a wall (tiled base, glazed band) parts the boarding platform from a walkway strip with the
// roof columns, which ends at a railing over the service track (platform photos, Feb 2026).
//
// Assumed (not seen in any photo): where the doorways through that wall are, and that the outer
// tracks run straight past. Outer track positions are a parameter.
import * as T from 'three'
import { Ctx, rectMinus, v3, lit, PART, style } from './geom'
import { C } from './kit'
import { DIMS, type StationNames, type StationSpec } from './types.ts'
import { stationSpec } from './layout.ts'
import type { SignAtlas } from './signs'
import { arc, hangTop, lightingTruss, overheadLine } from './roof'
import { frameLines } from './structure'
import { platformLevel, trackway } from './platform'
import { concourse } from './concourse'
import { circulationSet, wellRects } from './vertical'
import { entrances, type EntranceLod } from './entrance'
import { kerb, planter } from './ground'
import { DOOR_TOP } from './facade'

export interface UttaraParams {
  /** centre of the outer tracks from the station centre line */
  outer: number
}

export const UTTARA: UttaraParams = { outer: 13.5 }

/** Half the width across the structure (the user's figure: 35 m). */
const HALF = 17.5
const RUN = 2.15
/** Facade plane of the concourse, behind the columns. */
const FX = 16.5
/** Outer columns: centre, size across and along. */
const COL = { x: 16.2, w: 1.3, d: 1.4 }
/** Half the length of the wall's pilaster on the frame lines between the columns. */
const PILASTER = 0.25
/** Roof: overhang past the station ends; depth of the truss's chords under the sheet. */
const OVER = 2.5
const TRUSS = { top: 0.42, bot: 1.2 }
/** Inverted-U catenary portal. */
const GANTRY = { beam: 7.3, bend: 1.05, r: 0.15 }
/** Approaches: how far they run, where the north side merges into one wide deck. */
const REACH = 100
const MERGE = 60
const MID_HALF = 5.6
const SLOT = 9.5
const PIERS = [12, 34, 56, 78, 97]
/** Platform columns with the V struts. */
const VX = 10.05
const NODE = 5.3
/** The wall between a boarding platform and its service strip: centre line, half thickness. */
const WALL = { x: 9.45, half: 0.08, base: 1.25, top: 2.55 }
/** Doorways through that wall, clear of the columns, lifts and stair wells (z of the middle). */
const DOORWAYS = [-45.75, -4.6, 4.6, 45.75]
const DOORWAY_HALF = 1

const S = {
  roof: style('#3fe288', PART.sheet),
  roofDark: style('#1f6e42', PART.paint),
  under: style('#3f4447', PART.deck, 1),
  steel: style('#aab1b4', PART.paint),
  gantry: style('#c3c9cc', PART.paint),
  orange: style('#c9793a', PART.paint),
  stripe: style('#e6a562', PART.paint),
  louvre: style('#b7a389', PART.paint),
  concrete: C.concrete,
  dim: style('#4a4d50', PART.paint),
}

export function uttaraSpec(names: StationNames, params: UttaraParams = UTTARA, length = 183): StationSpec {
  const bay = length / 24
  const dims = { ...DIMS, length, bay, joints: [6, 18], half: HALF, eave: 19, yEave: 7.8, yCrest: 11.6 }
  const e = dims.edge
  // the boarding platforms, between the running tracks and the wall
  const inner = RUN + e,
    outer = WALL.x - WALL.half
  // stairs and lifts stand against the wall, leaving the walkway on the boarding side
  const xc = 7.35
  const base = stationSpec('island', names, dims)
  return {
    ...base,
    variant: 'uttara',
    uttara: params,
    tracks: [-params.outer, -RUN, RUN, params.outer],
    platforms: [
      { x0: -outer, x1: -inner, edges: [1] },
      { x0: inner, x1: outer, edges: [-1] },
    ],
    circulation: ([-1, 1] as const).flatMap((s) => [
      { x: s * xc, z: 27, dir: -1 as const, stairWidth: 2, escalators: 1, stairSide: s, running: [1 as const] },
      { x: s * xc, z: -27, dir: 1 as const, stairWidth: 2, escalators: 1, stairSide: s, running: [-1 as const] },
    ]),
    platformLifts: [
      { x: -xc, z: 0 },
      { x: xc, z: 0 },
    ],
    // the footbridges cross the service road to lift towers and stairs on the footpath
    entrances: base.entrances.map((en) => ({ ...en, x: 30 })),
    roofEdge: 'red',
    roofType: 'vault',
    platformGlazing: false,
    trainTrack: 1,
    columns: [0],
  }
}

// ------------------------------------------------------------------ helpers

type P2 = [number, number]

/**
 * A closed (x, y) profile swept from z0 to z1, with normals smoothed where faces meet at under
 * 35 degrees and hard elsewhere. `uAt` puts u = 0 at that point (matched on |x| and y), so two
 * profiles that share a face carry the texture across.
 */
function extrude(ctx: Ctx, profile: P2[], z0: number, z1: number, s: ReturnType<typeof style>, caps = true, uAt?: P2) {
  let area = 0
  profile.forEach(([ax, ay], i) => {
    const [bx, by] = profile[(i + 1) % profile.length]
    area += ax * by - bx * ay
  })
  const p = area < 0 ? [...profile].reverse() : profile
  if (z1 < z0) [z0, z1] = [z1, z0]
  const n = p.length
  const en = p.map(([ax, ay], i) => {
    const [bx, by] = p[(i + 1) % n]
    const l = Math.hypot(bx - ax, by - ay) || 1
    return [(by - ay) / l, -(bx - ax) / l] as P2
  })
  const soft = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1] > Math.cos((35 * Math.PI) / 180)
  const norm = (i: number, other: number) => {
    const a = en[i],
      b = en[other]
    if (!soft(a, b)) return ctx.worldDir(new T.Vector3(a[0], a[1], 0))
    return ctx.worldDir(new T.Vector3(a[0] + b[0], a[1] + b[1], 0))
  }
  const buf = ctx.buf('surface')
  let run = 0
  if (uAt)
    for (let i = 0; i < n && (Math.abs(p[i][0]) !== uAt[0] || p[i][1] !== uAt[1]); i++) {
      const [bx, by] = p[(i + 1) % n]
      run -= Math.hypot(bx - p[i][0], by - p[i][1])
    }
  for (let i = 0; i < n; i++) {
    const [ax, ay] = p[i],
      [bx, by] = p[(i + 1) % n]
    const len = Math.hypot(bx - ax, by - ay)
    const na = norm(i, (i + n - 1) % n),
      nb = norm(i, (i + 1) % n)
    const shade = en[i][1] < -0.5 ? 0.78 : en[i][1] > 0.5 ? 1 : 0.94
    const at = buf.count
    buf.vert(ctx.world(ax, ay, z0), na, run, z0, s, shade)
    buf.vert(ctx.world(bx, by, z0), nb, run + len, z0, s, shade)
    buf.vert(ctx.world(bx, by, z1), nb, run + len, z1, s, shade)
    buf.vert(ctx.world(ax, ay, z1), na, run, z1, s, shade)
    buf.idx.push(at, at + 1, at + 2, at, at + 2, at + 3)
    run += len
  }
  if (!caps) return
  const tris = T.ShapeUtils.triangulateShape(
    p.map(([x, y]) => new T.Vector2(x, y)),
    [],
  )
  for (const [z, dir] of [
    [z0, -1],
    [z1, 1],
  ])
    for (const t of tris) {
      const [a, b, c] = t.map((k) => v3(p[k][0], p[k][1], z))
      const ccw = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0
      ctx.poly(ccw === dir > 0 ? [a, b, c] : [a, c, b], s)
    }
}

const mirror = (s: number, p: P2[]) => p.map(([x, y]) => [s * x, y] as P2)

/** A profile in (z, y) swept across x0..x1. */
function across(ctx: Ctx, profile: P2[], x0: number, x1: number, s: ReturnType<typeof style>) {
  ctx.push().rotateY(-Math.PI / 2)
  extrude(ctx, profile, -x1, -x0, s)
  ctx.pop()
}

const arcPts = (y: (x: number) => number, x0: number, x1: number, off: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const x = x0 + ((x1 - x0) * i) / n
    return [x, y(x) + off] as P2
  })

/**
 * Outer face of the upper girder: the deep chamfer, a crease, then the parapet. The station and
 * both approaches share it, so the girder runs past the station in one line at one profile.
 */
const GIRDER_FACE: P2[] = [
  [16.25, -3.9],
  [17.3, -0.95],
  [17.5, -0.7],
  [17.5, 2.2],
  [17.35, 2.35],
  [17.05, 2.35],
]
/** Along the station: the face, closed against the platform-level deck. */
const SIDE_GIRDER: P2[] = [[15, -3.9], ...GIRDER_FACE, [17.05, DIMS.yDeck], [15, DIMS.yDeck]]
/** Along the approaches: the face, closed as the outer track's own girder. */
const APPROACH_GIRDER: P2[] = [[SLOT, DIMS.yDeck], [SLOT, -0.9], [11.4, -3.9], ...GIRDER_FACE, [17.05, DIMS.yDeck]]
/** Single pier under an approach girder: centred under its flat soffit, with the head's half-width. */
const OUTER_PIER = { x: 13.8, head: 2.75, top: -3.85 }

/** A segment joint across the girder face: down the parapet, then slanting down the chamfer. */
function joint(ctx: Ctx, s: number, z: number) {
  ctx.beam(v3(s * 17.505, 2.18, z), v3(s * 17.505, -0.7, z), 0.015, 0.07, S.dim)
  ctx.beam(v3(s * 17.505, -0.7, z), v3(s * 17.305, -0.95, z), 0.015, 0.07, S.dim)
  ctx.beam(v3(s * 17.31, -0.95, z), v3(s * 16.26, -3.9, z + 0.45), 0.015, 0.07, S.dim)
}

// ------------------------------------------------------------------ structure and facades

function column(ctx: Ctx, spec: StationSpec, s: number, z: number, tall: boolean, lod: EntranceLod) {
  const d = spec.dims
  const x0 = s * COL.x - COL.w / 2,
    x1 = s * COL.x + COL.w / 2
  const hz = COL.d / 2
  const top = tall ? -5.9 : -8.6
  ctx.box(x0, x1, d.yGround, top, z - hz, z + hz, S.concrete, 'ny py')
  if (!lod) ctx.box(x0 - 0.08, x1 + 0.08, d.yGround, d.yGround + 0.35, z - hz - 0.08, z + hz + 0.08, C.concreteDark, 'ny')
  if (!tall) return
  // flared head up into the girder, curving out along the line and a little outwards
  const n = [7, 3, 1][lod]
  const side: P2[] = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    return [hz + 0.8 * t * t, top + 1.1 * t] as P2
  })
  const prof: P2[] = [...side.map(([dz, y]) => [z + dz, y] as P2), [z + hz + 0.8, -3.55], [z - hz - 0.8, -3.55], ...side.map(([dz, y]) => [z - dz, y] as P2).reverse()]
  const a = s * (COL.x - COL.w / 2),
    b = s * 17.35
  across(ctx, prof, Math.min(a, b), Math.max(a, b), S.concrete)
}

function structure(ctx: Ctx, spec: StationSpec, lod: EntranceLod, ends: boolean) {
  const d = spec.dims
  const L2 = d.length / 2
  const frames = frameLines(spec)
  if (!lod) ctx.group = 'structure'
  frames.forEach((z, i) => {
    for (const s of [-1, 1]) if (lod < 2 || i % 2 === 0) column(ctx, spec, s, z, i % 2 === 0, lod)
  })
  // deep beam under the concourse, along both facades
  for (const s of [-1, 1]) ctx.box(s * 15.6, s * 16.75, -9.3, -7.6, -L2, L2, S.concrete)
  // middle columns in the road's median and the beams they carry
  frames.forEach((z, i) => {
    if (i % 2 === 0) ctx.box(-0.7, 0.7, d.yGround, -9, z - 0.7, z + 0.7, S.concrete, 'ny py')
    // (the end frames' beams stop inside the end walls, clear of the name band)
    if (!lod || (lod === 1 && i % 2 === 0)) ctx.box(-15.8, 15.8, -9, d.ySoffit, Math.max(z - 0.45, -L2 + 0.1), Math.min(z + 0.45, L2 - 0.1), S.concrete, 'py')
  })
  if (lod < 2) ctx.box(-0.45, 0.45, -9, d.ySoffit, -L2, L2, S.concrete, 'py')
  // concourse slab
  ctx.box(-FX + 0.1, FX - 0.1, d.ySoffit, d.yConcourse - 0.06, -L2, L2, S.concrete, lod ? 'px nx' : 'py')
  if (!lod) ctx.inGroup('concourse', () => ctx.box(-FX + 0.1, FX - 0.1, d.yConcourse - 0.06, d.yConcourse, -L2, L2, C.floorConcourse, 'ny'))
  // platform-level deck, open at the stair and lift wells
  if (!lod) ctx.group = 'platform'
  for (const r of rectMinus(-15, 15, -L2, L2, lod ? [] : wellRects(spec))) ctx.box(r.x0, r.x1, d.yDeckBottom, d.yDeck, r.z0, r.z1, S.concrete)
  // the upper girders either side, their chamfered walls the station's side elevation
  if (!lod) ctx.group = 'structure'
  for (const s of [-1, 1]) {
    // (with approaches the girder runs on past both ends, so it has no end faces of its own)
    extrude(ctx, mirror(s, SIDE_GIRDER), -L2, L2, S.concrete, ends, GIRDER_FACE[0])
    if (lod) continue
    // segment joints over the column heads
    frames.forEach((z, i) => {
      if (i % 2 || i === 0 || i === frames.length - 1) return
      joint(ctx, s, z)
    })
    // drain pipes beside the column heads
    frames.forEach((z, i) => {
      if (i % 4 !== 2) return
      ctx.pipe([v3(s * 16.9, -3.6, z + 1.0), v3(s * 16.98, -5.2, z + 0.82), v3(s * 16.98, d.yGround, z + 0.82)], 0.08, C.steelWhiteOut, 6, false)
    })
  }
}

/**
 * One bay of the concourse wall, z0..z1: orange panels, windows, louvres. An `end` bay has no
 * windows: the orange runs up to the louvres.
 */
function wallBay(ctx: Ctx, s: number, z0: number, z1: number, lod: EntranceLod, night: number, end: boolean) {
  const x = (a: number) => s * a
  if (lod === 2) return
  if (end) {
    ctx.box(x(FX - 0.25), x(FX), -7.6, -5.25, z0, z1, S.orange)
    if (!lod) ctx.box(x(FX), x(FX + 0.015), -6.75, -6.45, z0, z1, S.stripe, 'ny')
  } else {
    ctx.box(x(FX - 0.25), x(FX), -7.6, -6.35, z0, z1, S.orange)
    ctx.box(x(FX - 0.3), x(FX + 0.1), -6.35, -6.2, z0, z1, S.concrete)
    if (!lod) ctx.box(x(FX), x(FX + 0.015), -7.05, -6.88, z0, z1, S.stripe, 'ny')
    ctx.box(x(FX - 0.16), x(FX - 0.12), -6.2, -5.25, z0, z1, lit(C.window, night))
  }
  ctx.box(x(FX - 0.3), x(FX + 0.06), -5.25, -5.1, z0, z1, S.concrete)
  ctx.box(x(FX - 0.3), x(FX), -4.1, -3.6, z0, z1, S.concrete)
  if (lod === 1) return void ctx.box(x(FX - 0.2), x(FX - 0.08), -5.1, -4.1, z0, z1, S.louvre)
  ctx.box(x(FX - 0.3), x(FX - 0.24), -5.1, -4.1, z0, z1, C.dark)
  for (let y = -5.04; y < -4.15; y += 0.17) ctx.box(x(FX - 0.2), x(FX - 0.03), y, y + 0.08, z0, z1, S.louvre)
  const n = Math.max(2, Math.round((z1 - z0) / 1.1))
  for (let k = 0; k <= n; k++) {
    const z = z0 + 0.04 + ((z1 - z0 - 0.08) * k) / n
    if (!end) ctx.box(x(FX - 0.2), x(FX - 0.02), -6.2, -5.25, z - 0.035, z + 0.035, C.steelWhiteOut, 'ny py')
    if (k % 2 === 0) ctx.box(x(FX - 0.2), x(FX + 0.01), -5.1, -4.1, z - 0.06, z + 0.06, S.concrete, 'ny py')
  }
}

function facades(ctx: Ctx, spec: StationSpec, atlas: SignAtlas, lod: EntranceLod) {
  const d = spec.dims
  const L2 = d.length / 2
  const frames = frameLines(spec)
  if (!lod) ctx.group = 'facade'
  // the column bay at each end of the station
  const endBay = (i: number) => i < 2 || i >= frames.length - 3
  for (const s of [-1, 1]) {
    if (lod === 2) {
      const za = frames[2],
        zb = frames[frames.length - 3]
      for (const [a, b, top] of [
        [-L2, za, -5.1],
        [za, zb, -6.3],
        [zb, L2, -5.1],
      ]) {
        ctx.box(s * (FX - 0.3), s * FX, -7.6, top, a, b, S.orange, 'py ny')
        ctx.box(s * (FX - 0.3), s * (FX - 0.05), top, -3.6, a, b, S.louvre, 'py ny')
      }
      continue
    }
    for (let i = 0; i < frames.length - 1; i++) {
      // every second frame line has a column; on the others a pilaster closes the wall
      const half = (k: number) => (k % 2 ? PILASTER : COL.d / 2)
      const z0 = frames[i] + half(i) - 0.02,
        z1 = frames[i + 1] - half(i + 1) + 0.02
      if (i % 2) ctx.box(s * (FX - 0.3), s * (FX + 0.12), -7.6, -3.6, frames[i] - PILASTER, frames[i] + PILASTER, S.concrete, 'ny py')
      const door = spec.entrances.find((e) => e.side === s && e.z >= frames[i] && e.z < frames[i + 1])
      const night = 0.3 + 0.7 * (((i * 7 + s + 9) % 5) / 4)
      if (!door) {
        wallBay(ctx, s, z0, z1, lod, night, endBay(i))
        continue
      }
      const zc = Math.min(z1 - 2.25, Math.max(z0 + 2.25, door.z))
      for (const [a, b] of [
        [z0, zc - 2.2],
        [zc + 2.2, z1],
      ])
        if (b - a > 0.3) wallBay(ctx, s, a, b, lod, night, endBay(i))
        else ctx.box(s * (FX - 0.3), s * FX, -7.6, -3.6, a, b, S.concrete, 'ny py')
      // glazed doors from the footbridge
      ctx.box(s * (FX - 0.3), s * FX, -7.6, d.yConcourse, zc - 2.2, zc + 2.2, S.orange)
      ctx.box(s * (FX - 0.22), s * (FX - 0.18), d.yConcourse, DOOR_TOP, zc - 2.2, zc + 2.2, C.window)
      for (const z of [zc - 2.2, zc - 0.75, zc + 0.75, zc + 2.2]) ctx.box(s * (FX - 0.27), s * (FX - 0.13), d.yConcourse, DOOR_TOP, z - 0.05, z + 0.05, C.stainlessOut)
      ctx.box(s * (FX - 0.3), s * FX, DOOR_TOP, -3.6, zc - 2.2, zc + 2.2, S.concrete)
    }
  }
  // end walls of the concourse, with the name band
  for (const e of [-1, 1]) {
    const zi = e * (L2 - 0.4),
      zo = e * (L2 - 0.1)
    const span = (x0: number, x1: number, y0: number, y1: number, st: ReturnType<typeof style>, out = 0) => ctx.box(x0, x1, y0, y1, zi, zo + e * out, st)
    span(-16.75, 16.75, -9.3, -7.6, S.concrete, 0.12)
    span(-FX, FX, -7.6, -6.35, S.orange)
    span(-FX, FX, -6.35, -6.2, S.concrete, 0.1)
    span(-FX, FX, -6.2, -5.25, C.window, -0.08)
    span(-FX, FX, -5.25, -5.1, S.concrete, 0.08)
    span(-FX, FX, -5.1, -4.1, S.louvre, -0.04)
    span(-FX, FX, -4.1, d.yDeckBottom, S.concrete)
    if (lod === 2) continue
    for (let x = -15.6; x <= 15.7; x += 5.2) span(x - 0.3, x + 0.3, -7.6, -4.1, S.concrete, 0.14)
    ctx.push().translate(0, -8.45, zo + e * 0.14)
    if (e < 0) ctx.rotateY(Math.PI)
    ctx.card(0, 0, 0, 12, 1.45, atlas.rect.nameBand, C.signWhite)
    ctx.pop()
  }
}

// ------------------------------------------------------------------ roof

function roof(ctx: Ctx, spec: StationSpec, lod: EntranceLod) {
  const d = spec.dims
  const y = arc(spec)
  const E = d.eave
  const L2 = d.length / 2
  const LR = L2 + OVER
  if (!lod) ctx.group = 'roof'
  const n = [36, 12, 7][lod]
  ctx.prism(arcPts(y, E, -E, 0, n), -LR, LR, S.roof, { smooth: true, open: true, swapUV: true })
  ctx.prism(arcPts(y, -E, E, -0.14, n), -LR, LR, S.under, { smooth: true, open: true, swapUV: true })
  // red eaves along the sides, dark green band round the two gables
  for (const s of [-1, 1]) ctx.box(s * (E - 0.04), s * (E + 0.14), d.yEave - 0.42, d.yEave + 0.08, -LR, LR, C.fascia)
  for (const e of [-1, 1]) {
    const band: P2[] = [...arcPts(y, E + 0.14, -E - 0.14, 0.07, n), ...arcPts(y, -E - 0.14, E + 0.14, -0.3, n)]
    ctx.prism(band, e * (LR - 0.02), e * (LR + 0.12), S.roofDark)
  }
  // raised vent along the crown
  const crown = d.yCrest
  ctx.prism([...arcPts(y, 1.15, -1.15, 0.6, lod ? 2 : 6), ...arcPts(y, -1.15, 1.15, 0.46, lod ? 2 : 6)], -LR - 0.3, LR + 0.3, C.roofCap)
  if (lod < 2)
    for (const s of [-1, 1]) {
      const step = lod ? d.bay : d.bay / 4
      for (let z = -LR + 0.1; z <= LR; z += step) ctx.box(s * 0.98, s * 1.08, y(1.03) - 0.05, crown + 0.5, z - 0.05, z + 0.05, S.steel, 'ny py')
    }
  if (lod === 2) {
    for (const s of [-1, 1]) for (let z = -L2; z <= L2 + 0.1; z += d.bay * 4) ctx.box(s * 17.05, s * 17.3, 2.35, y(17.15) - 0.1, z - 0.12, z + 0.12, S.steel, 'ny py')
    for (const e of [-1, 1]) ctx.prism([...arcPts(y, 17.5, -17.5, -0.8, n), ...arcPts(y, -17.5, 17.5, -1.2, n)], e * L2 - 0.08, e * L2 + 0.08, S.steel)
    return
  }

  const frames = frameLines(spec)
  const sides = lod ? 3 : 6
  const post = 17.15
  const yb = (x: number) => y(x) - TRUSS.bot
  const yt = (x: number) => y(x) - TRUSS.top
  // a curved lattice truss on every frame, cantilevered past the posts to the eaves
  frames.forEach((z, i) => {
    const end = i === 0 || i === frames.length - 1
    if (lod === 1 && i % 2 && !end) return
    const m = lod ? 8 : 12
    const deep = end ? 2.2 : TRUSS.bot
    const top = arcPts(y, -post, post, -TRUSS.top, m).map(([x, yy]) => v3(x, yy, z))
    const bot = arcPts(y, -post, post, -deep, m).map(([x, yy]) => v3(x, yy, z))
    const r = end ? 0.2 : 0.1
    ctx.pipe([v3(-E + 0.3, y(E - 0.3) - 0.3, z), ...top, v3(E - 0.3, y(E - 0.3) - 0.3, z)], r, S.steel, sides)
    ctx.pipe(bot, r, S.steel, sides)
    if (!lod || end)
      for (let k = 0; k <= m; k++) {
        ctx.tube(bot[k], top[k], end ? 0.09 : 0.05, S.steel, lod ? 3 : 4, false)
        if (k < m) ctx.tube(k % 2 ? top[k] : bot[k], k % 2 ? bot[k + 1] : top[k + 1], end ? 0.08 : 0.045, S.steel, lod ? 3 : 4, false)
      }
    for (const s of [-1, 1]) ctx.tube(v3(s * post, yb(post), z), v3(s * (E - 0.3), y(E - 0.3) - 0.36, z), 0.09, S.steel, sides, false)
  })
  // slender posts on the girder walls every half bay, under an eave beam
  for (const s of [-1, 1]) {
    ctx.tube(v3(s * post, yb(post), -L2), v3(s * post, yb(post), L2), 0.14, S.steel, sides)
    const step = lod ? d.bay : d.bay / 2
    for (let z = -L2; z <= L2 + 0.1; z += step) ctx.tube(v3(s * post, 2.3, z), v3(s * post, yb(post), z), 0.13, S.steel, lod ? 3 : 8, false)
  }
  // purlins under the sheet
  for (const x of lod ? [7, 13] : [2, 4.6, 7.2, 9.8, 12.4, 15, 17.2]) for (const s of [-1, 1]) ctx.box(s * x - 0.07, s * x + 0.07, y(x) - 0.34, y(x) - 0.13, -LR + 0.1, LR - 0.1, S.dim)
  // platform columns with a V of struts up to the truss: both ends and every fourth frame
  frames.forEach((z, i) => {
    if (i % 4) return
    for (const s of [-1, 1]) {
      const end = i === 0 || i === frames.length - 1
      ctx.tube(v3(s * VX, d.yPlatform, z), v3(s * VX, NODE, z), end ? 0.36 : 0.33, S.steel, lod ? 5 : 16, false)
      for (const dx of [-5.6, 5.6]) {
        const x = VX + dx
        ctx.tube(v3(s * VX, NODE - 0.1, z), v3(s * x, y(x) - (end ? 2.2 : TRUSS.bot), z), end ? 0.24 : 0.14, S.steel, end ? 8 : sides, false)
      }
    }
  })
  if (lod) return
  // wind bracing in the roof plane: the end bays and every fourth
  for (let i = 0; i < frames.length - 1; i++) {
    if (i > 0 && i < frames.length - 2) continue
    for (let x = -post; x < post - 0.1; x += post / 4) {
      const x1 = x + post / 4
      ctx.tube(v3(x, yt(x), frames[i]), v3(x1, yt(x1), frames[i + 1]), 0.04, S.steel, 4, false)
      ctx.tube(v3(x, yt(x), frames[i + 1]), v3(x1, yt(x1), frames[i]), 0.04, S.steel, 4, false)
    }
  }
  overheadLine(ctx, spec, (x) => hangTop(spec, x, 0))
}

// ------------------------------------------------------------------ service sides

/**
 * Both outer sides at platform level: the separating wall, the walkway strip with the column
 * plinths, the railing over the service track, and the ledge and pipe rail along the parapet.
 */
function serviceSides(ctx: Ctx, spec: StationSpec, lod: EntranceLod) {
  const d = spec.dims
  const L2 = d.length / 2 - 0.3
  const y = d.yPlatform
  const outer = spec.uttara!.outer
  const edge = outer - d.edge
  const face = WALL.x + WALL.half
  // the wall's runs between the doorways
  const cuts = [-L2, ...DOORWAYS.flatMap((z) => [z - DOORWAY_HALF, z + DOORWAY_HALF]), L2]
  for (const s of [-1, 1]) {
    const box = (a: number, b: number, y0: number, y1: number, z0: number, z1: number, st: ReturnType<typeof style>, skip = '') => ctx.box(s * a, s * b, y0, y1, z0, z1, st, skip)
    // the strip itself (the wall stands on its inner edge)
    box(WALL.x - WALL.half, edge, d.yDeck, y - 0.05, -L2, L2, S.concrete, 'py')
    box(WALL.x - WALL.half, edge, y - 0.05, y, -L2, L2, C.floor, 'ny')
    // ledge along the parapet, past the service track
    const ledge = Math.max(15.2, outer + 1.6)
    if (lod < 2 && ledge < 17) box(ledge, 17.05, d.yDeck, 0.35, -d.length / 2, d.length / 2, C.concrete, s > 0 ? 'ny px' : 'ny nx')

    for (let i = 0; i < cuts.length; i += 2) {
      const a = cuts[i],
        b = cuts[i + 1]
      box(WALL.x - WALL.half, face, y, y + WALL.base, a, b, lod ? C.floor : C.tile, 'ny')
      if (lod === 2) continue
      // sill, head rail and the posts of the glazed band
      if (!lod) box(WALL.x - WALL.half - 0.03, face + 0.03, y + WALL.base, y + WALL.base + 0.08, a, b, C.stainless)
      box(WALL.x - 0.06, WALL.x + 0.06, y + WALL.top - 0.12, y + WALL.top, a, b, C.steelWhite)
      const n = Math.max(1, Math.round((b - a) / (lod ? 4.4 : 1.1)))
      for (let k = 0; k <= n; k++) {
        const z = a + 0.035 + ((b - a - 0.07) * k) / n
        box(WALL.x - 0.035, WALL.x + 0.035, y + WALL.base, y + WALL.top - 0.12, z - 0.035, z + 0.035, C.steelWhite, 'ny py')
      }
      if (!lod) ctx.quad(v3(s * WALL.x, y + WALL.base + 0.08, a + 0.07), v3(s * WALL.x, y + WALL.base + 0.08, b - 0.07), v3(s * WALL.x, y + WALL.top - 0.12, b - 0.07), v3(s * WALL.x, y + WALL.top - 0.12, a + 0.07), C.glass, 'glass')
    }

    if (lod === 2) continue
    // railing: along the edge over the service track, and across both ends of the strip
    const rx = edge - 0.1
    const steel = C.stainless
    box(rx - 0.035, rx + 0.035, y + 1.03, y + 1.1, -L2, L2, steel)
    const posts = Math.round((2 * L2) / (lod ? 3.6 : 1.8))
    for (let k = 0; k <= posts; k++) {
      const z = -L2 + 0.04 + ((2 * L2 - 0.08) * k) / posts
      box(rx - 0.035, rx + 0.035, y, y + 1.03, z - 0.035, z + 0.035, steel, 'ny py')
    }
    for (const z of [-L2 + 0.04, L2 - 0.04]) {
      box(face, rx - 0.035, y + 1.03, y + 1.1, z - 0.035, z + 0.035, steel)
      for (let x = face + 0.12; x < rx - 0.1; x += lod ? 0.9 : 0.14) box(x - 0.012, x + 0.012, y, y + 1.03, z - 0.012, z + 0.012, steel, 'ny py')
    }
    if (lod) continue
    for (const h of [0.14, 0.88]) box(rx - 0.02, rx + 0.02, y + h, y + h + 0.035, -L2, L2, steel)
    for (let z = -L2 + 0.11; z < L2 - 0.08; z += 0.14) box(rx - 0.009, rx + 0.009, y + 0.175, y + 0.88, z - 0.009, z + 0.009, steel, 'ny py')
    // coping, the yellow warning strip and the ribbed drain
    box(edge - 0.32, edge, y, y + 0.004, -L2, L2, C.stone, 'ny')
    box(edge - 0.85, edge - 0.55, y, y + 0.006, -L2 + 0.5, L2 - 0.5, C.tactile, 'ny')
    box(edge - 1.4, edge - 1.18, y, y + 0.005, -L2 + 0.5, L2 - 0.5, C.steelGrey, 'ny')
    // pipe rail on brackets along the parapet
    for (const h of [0.75, 1.0]) ctx.tube(v3(s * 16.96, h, -d.length / 2), v3(s * 16.96, h, d.length / 2), 0.03, C.steelGrey, 5, false)
    for (let z = -d.length / 2 + 1; z < d.length / 2; z += 3) box(16.94, 17.05, 0.7, 1.05, z - 0.02, z + 0.02, C.steelGrey)
    lightingTruss(ctx, spec, s * (edge - 1.3), -L2 + 1, L2 - 1)
  }
  if (lod === 2) return
  // the roof columns' tiled plinths and downpipes
  frameLines(spec).forEach((z, i) => {
    if (i % 4) return
    // (the end columns stand past the platform slab, so their plinths go down to the deck)
    const foot = Math.abs(z) > L2 - 0.5 ? d.yDeck : y
    const k = z > 0 ? -1 : 1
    for (const s of [-1, 1]) {
      ctx.box(s * VX - 0.45, s * VX + 0.45, foot, y + 0.5, z - 0.45, z + 0.45, C.tile, 'ny py')
      ctx.box(s * VX - 0.47, s * VX + 0.47, y + 0.5, y + 0.55, z - 0.47, z + 0.47, C.floor)
      if (!lod) ctx.pipe([v3(s * VX, NODE, z + k * 0.42), v3(s * VX, y + 0.75, z + k * 0.42), v3(s * VX, y + 0.55, z + k * 0.5)], 0.06, S.gantry, 6, false)
    }
  })
}

// ------------------------------------------------------------------ approaches

/** Inverted-U portal with rounded corners between posts at xl and xr. */
function portal(ctx: Ctx, spec: StationSpec, xl: number, xr: number, z: number, lod: EntranceLod) {
  const d = spec.dims
  const { beam, bend, r } = GANTRY
  if (lod === 2) {
    for (const x of [xl, xr]) ctx.box(x - 0.15, x + 0.15, d.yDeck, beam, z - 0.15, z + 0.15, S.gantry, 'ny')
    ctx.box(xl, xr, beam - 0.3, beam, z - 0.15, z + 0.15, S.gantry)
    return
  }
  const n = lod ? 2 : 9
  const corner = (cx: number, a0: number) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = a0 - (i / n) * (Math.PI / 2)
      return v3(cx + Math.cos(a) * bend, beam - bend + Math.sin(a) * bend, z)
    })
  ctx.pipe([v3(xl, d.yDeck, z), ...corner(xl + bend, Math.PI), ...corner(xr - bend, Math.PI / 2), v3(xr, d.yDeck, z)], r, S.gantry, lod ? 3 : 8, false)
  if (lod) return
  for (const x of [xl, xr]) ctx.box(x - 0.22, x + 0.22, d.yDeck, d.yDeck + 0.12, z - 0.22, z + 0.22, C.concreteDark, 'ny')
  // drop tubes, cross tube and registration arm over each track
  for (const t of spec.tracks) {
    if (t < xl || t > xr) continue
    for (const dx of [-0.9, 0.9]) ctx.tube(v3(t + dx, beam - r / 2, z), v3(t + dx, 6.2, z), 0.06, S.gantry, 6, false)
    ctx.tube(v3(t - 1.05, 6.25, z), v3(t + 1.05, 6.25, z), 0.05, S.gantry, 6)
    ctx.tube(v3(t + 0.9, 6.2, z), v3(t, 5.32, z), 0.022, S.gantry, 4, false)
  }
}

/** Single-column pier with a flared head under a girder of half-width hw at x. */
function pierFlared(ctx: Ctx, spec: StationSpec, x: number, z: number, hw: number, top: number, lod: EntranceLod) {
  const d = spec.dims
  const foot = top - 3.2
  ctx.box(x - 1, x + 1, d.yGround, foot, z - 1.1, z + 1.1, S.concrete, 'ny py')
  const n = [8, 3, 1][lod]
  const side: P2[] = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    return [1 + (hw - 1) * t * t, foot + 2.7 * t] as P2
  })
  extrude(ctx, [...side.map(([dx, y]) => [x + dx, y] as P2), [x + hw, top], [x - hw, top], ...side.map(([dx, y]) => [x - dx, y] as P2).reverse()], z - 1.1, z + 1.1, S.concrete)
}

/** A crossover: trackbed and rails along an S between two track centres. */
function link(ctx: Ctx, x0: number, x1: number, z0: number, z1: number, lod: EntranceLod) {
  const n = lod ? 4 : 16
  const at = (i: number) => {
    const t = i / n
    return [x0 + (x1 - x0) * t * t * (3 - 2 * t), z0 + (z1 - z0) * t]
  }
  for (let i = 0; i < n; i++) {
    const [xa, za] = at(i),
      [xb, zb] = at(i + 1)
    if (lod) {
      ctx.beam(v3(xa, -0.4, za), v3(xb, -0.4, zb), 1.7, 0.26, C.trackBed)
      continue
    }
    ctx.beam(v3(xa, -0.41, za), v3(xb, -0.41, zb), 2.3, 0.27, C.trackBed)
    for (const s of [-1, 1]) ctx.beam(v3(xa + s * 0.7175, -0.055, za), v3(xb + s * 0.7175, -0.055, zb), 0.07, 0.13, C.railSteel)
  }
}

/**
 * Both approaches. The running pair keeps its own middle deck and each outer track its own single
 * girder on flared piers, with a gap between. North (+z) they merge after MERGE metres into one
 * wide deck with the crossovers; south they stay apart.
 */
function approaches(ctx: Ctx, spec: StationSpec, lod: EntranceLod) {
  const d = spec.dims
  const L2 = d.length / 2
  const outer = spec.uttara!.outer
  const y = d.yDeck
  for (const e of [-1, 1]) {
    const z = (a: number) => e * (L2 + a)
    const apart = e > 0 ? MERGE : REACH
    if (!lod) ctx.group = 'structure'
    extrude(ctx, [[-MID_HALF, y], [-MID_HALF, -1.15], [-3.2, -2.9], [3.2, -2.9], [MID_HALF, -1.15], [MID_HALF, y]], z(0), z(REACH), S.concrete)
    for (const s of [-1, 1]) {
      extrude(ctx, mirror(s, APPROACH_GIRDER), z(0), z(REACH), S.concrete, true, GIRDER_FACE[0])
      if (!lod) for (const a of [0, ...PIERS]) joint(ctx, s, z(a))
      // parapets either side of the gap while apart (the outer one is part of the girder)
      ctx.box(s * (MID_HALF - 0.3), s * MID_HALF, y, 0.9, z(0), z(apart), S.concrete, 'ny')
      ctx.box(s * SLOT, s * (SLOT + 0.3), y, 0.9, z(0), z(apart), S.concrete, 'ny')
      if (e > 0) ctx.box(s * MID_HALF, s * SLOT, -1.15, y, z(MERGE), z(REACH), S.concrete, 'px nx')
      for (const a of PIERS) pierFlared(ctx, spec, s * OUTER_PIER.x, z(a), OUTER_PIER.head, OUTER_PIER.top, lod)
    }
    for (const a of PIERS) pierFlared(ctx, spec, 0, z(a), 3.6, -2.85, lod)
    if (!lod) ctx.group = 'platform'
    for (const t of spec.tracks) {
      if (!lod) trackway(ctx, t, y, z(0.2), z(REACH))
      else ctx.box(t - 0.85, t + 0.85, y, -0.27, z(0), z(REACH), C.trackBed, 'ny')
      if (!lod) for (const wy of [5.262, 5.87]) ctx.box(t - 0.011, t + 0.011, wy - 0.011, wy + 0.011, z(wy > 5.5 ? 1 : 3), z(REACH - 4), C.black)
    }
    if (e > 0) {
      for (const s of [-1, 1]) link(ctx, s * outer, s * RUN, z(MERGE + 2), z(REACH - 3), lod)
      link(ctx, -RUN, RUN, z(MERGE + 8), z(REACH - 6), lod)
      link(ctx, RUN, -RUN, z(MERGE + 8), z(REACH - 6), lod)
    }
    // portals: close together off the station's end
    for (let a = 3, k = 0; a < REACH - 2; a += 9.5, k++) {
      if (lod === 2 && k % 3) continue
      if (lod === 1 && k % 2) continue
      if (a >= apart) {
        portal(ctx, spec, -17, 0, z(a), lod)
        portal(ctx, spec, 0, 17, z(a), lod)
      } else {
        portal(ctx, spec, -MID_HALF + 0.15, MID_HALF - 0.15, z(a), lod)
        for (const s of [-1, 1]) portal(ctx, spec, Math.min(s * (SLOT + 0.45), s * 17), Math.max(s * (SLOT + 0.45), s * 17), z(a), lod)
      }
    }
  }
}

// ------------------------------------------------------------------ ground

function ground(ctx: Ctx, spec: StationSpec, lod: EntranceLod) {
  const y = spec.dims.yGround
  const Z = spec.dims.length / 2 + REACH + 20
  if (!lod) ctx.group = 'ground'
  ctx.box(-24, 24, y - 0.3, y, -Z, Z, C.asphalt, 'ny')
  for (const s of [-1, 1]) {
    ctx.box(s * 24, s * 36, y, y + 0.18, -Z, Z, C.paver, 'ny')
    ctx.box(s * 36, s * 110, y - 0.3, y + 0.05, -Z, Z, C.grass, 'ny')
  }
  if (lod) {
    // the planted strips stay as flat colour, so the road does not change at the switch
    for (const [a, b] of [[-2.2, 2.2], [-17.9, -14.9], [14.9, 17.9]]) ctx.box(a, b, y, y + 0.12, -Z, Z, C.grass, 'ny')
    return
  }
  // median with the middle columns, strips round the outer columns, service road outside them
  planter(ctx, -2.2, 2.2, -Z, Z, y)
  for (const s of [-1, 1]) {
    planter(ctx, Math.min(s * 14.9, s * 17.9), Math.max(s * 14.9, s * 17.9), -Z, Z, y)
    for (let z = -Z; z < Z - 3; z += 6) for (const x of [8.5, 21]) ctx.box(s * x - 0.06, s * x + 0.06, y, y + 0.005, z, z + 3, C.marking, 'ny')
    for (const x of [2.5, 14.6, 18.2, 23.6]) ctx.box(s * x - 0.07, s * x + 0.07, y, y + 0.005, -Z, Z, C.marking, 'ny')
    kerb(ctx, Math.min(s * 24, s * 24.2), Math.max(s * 24, s * 24.2), -Z, Z, y + 0.005)
  }
}

// ------------------------------------------------------------------ station

function platformsFar(ctx: Ctx, spec: StationSpec) {
  const d = spec.dims
  for (const p of spec.platforms) ctx.box(p.x0, p.x1, d.yDeck, d.yPlatform, -d.length / 2 + 0.3, d.length / 2 - 0.3, C.floor, 'ny')
  for (const t of spec.tracks) ctx.box(t - 0.85, t + 0.85, d.yDeck, -0.27, -d.length / 2, d.length / 2, C.trackBed, 'ny')
}

/**
 * The whole station at one level of detail. LOD0 keeps the kit's scene groups; LOD1 and LOD2 are
 * one group, `uttara_LOD1` / `uttara_LOD2`.
 */
export function* uttaraSteps(ctx: Ctx, spec: StationSpec, atlas: SignAtlas, lod: EntranceLod, opts: { ground?: boolean; approach?: boolean; entrances?: boolean; concourse?: boolean }): Generator<void, void> {
  const one = 'uttara_LOD' + lod
  if (lod) ctx.group = one
  structure(ctx, spec, lod, opts.approach === false)
  facades(ctx, spec, atlas, lod)
  yield
  roof(ctx, spec, lod)
  yield
  if (lod) {
    platformsFar(ctx, spec)
    serviceSides(ctx, spec, lod)
  } else {
    platformLevel(ctx, spec, atlas)
    yield
    for (const c of spec.circulation) {
      ctx.group = 'circulation'
      circulationSet(ctx, spec, c)
    }
    ctx.group = 'platform'
    serviceSides(ctx, spec, lod)
    // the concourse's rooms end at the facade plane, not at the girder's face
    if (opts.concourse !== false) concourse(ctx, { ...spec, dims: { ...spec.dims, half: FX } })
    yield
  }
  if (opts.entrances !== false) entrances(ctx, spec, atlas, lod, lod ? one : 'entrances')
  if (lod) ctx.group = one
  if (opts.approach !== false) approaches(ctx, spec, lod)
  if (lod) ctx.group = one
  if (opts.ground !== false) ground(ctx, spec, lod)
}
