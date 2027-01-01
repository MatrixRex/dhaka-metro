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
import { DIMS, dimsFor, type StationNames, type StationSpec } from './types.ts'
import { stationSpec } from './layout.ts'
import type { SignAtlas } from './signs'
import { arc, overheadLine } from './roof'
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
/** Platform columns, one on every frame line: centre, shaft radius, height of the strut head. */
const VX = 10.05
const COL_R = 0.3
const NODE = 5.0
/** Depth under the sheet of the cantilever arms and the tie tubes. */
const ARM = 0.42
/** The wall between a boarding platform and its service strip: centre line, half thickness. */
const WALL = { x: 9.45, half: 0.08, base: 1.25, top: 2.55 }
/** Doorways through that wall, clear of the columns, lifts and stair wells (bays from the middle). */
const DOORWAYS = [-6.5, -0.5, 0.5, 6.5]
const DOORWAY_HALF = 1

const S = {
  roof: style('#3fe288', PART.sheet),
  roofDark: style('#1f6e42', PART.paint),
  under: style('#6c665a', PART.soffit, 1),
  steel: style('#bebdb3', PART.coated, 1),
  rafter: style('#48453e', PART.coated, 1),
  bolt: style('#6f716c', PART.coated, 1),
  gantry: style('#c3c9cc', PART.paint),
  orange: style('#c9793a', PART.paint),
  stripe: style('#e6a562', PART.paint),
  louvre: style('#b7a389', PART.paint),
  concrete: C.concrete,
  dim: style('#4a4d50', PART.paint),
}

export function uttaraSpec(names: StationNames, params: UttaraParams = UTTARA, length = 183): StationSpec {
  const dims = dimsFor('side', length, 'uttara')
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
    doorAt: FX,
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
  ctx.solid(() => extrudeNow(ctx, profile, z0, z1, s, caps, uAt))
}
function extrudeNow(ctx: Ctx, profile: P2[], z0: number, z1: number, s: ReturnType<typeof style>, caps: boolean, uAt: P2 | undefined) {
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

// ------------------------------------------------------------------ roof steel

/**
 * A smooth round member from a to b, radius r to r2. Vertex colour carries only a soft occlusion
 * toward the ends (`ao`, 1 = none), where it runs into what it joins.
 */
function rod(ctx: Ctx, a: T.Vector3, b: T.Vector3, r: number, s: ReturnType<typeof style>, sides: number, ao = 1, r2 = r, caps = false) {
  ctx.solid(() => rodNow(ctx, a, b, r, s, sides, ao, r2, caps))
}
function rodNow(ctx: Ctx, a: T.Vector3, b: T.Vector3, r: number, s: ReturnType<typeof style>, sides: number, ao: number, r2: number, caps: boolean) {
  const axis = b.clone().sub(a)
  const len = axis.length()
  if (len < 1e-3) return
  axis.divideScalar(len)
  const u = new T.Vector3().crossVectors(Math.abs(axis.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0), axis).normalize()
  const v = new T.Vector3().crossVectors(axis, u)
  const e = Math.min(0.3, len * 0.3)
  const rings: [number, number][] = ao < 1 ? [[0, ao], [e, 1], [len - e, 1], [len, ao]] : [[0, 1], [len, 1]]
  const buf = ctx.buf('surface')
  const base = buf.count
  const dir = (i: number) => u.clone().multiplyScalar(Math.cos((i / sides) * Math.PI * 2)).addScaledVector(v, Math.sin((i / sides) * Math.PI * 2))
  for (const [t, shade] of rings) {
    const rt = r + ((r2 - r) * t) / len
    for (let i = 0; i <= sides; i++) {
      const n = dir(i)
      const p = a.clone().addScaledVector(axis, t).addScaledVector(n, rt)
      const nn = n.addScaledVector(axis, (r - r2) / len).normalize()
      buf.vert(ctx.world(p.x, p.y, p.z), ctx.worldDir(nn), (i / sides) * Math.PI * 2 * r, t, s, shade)
    }
  }
  const row = sides + 1
  for (let j = 0; j < rings.length - 1; j++)
    for (let i = 0; i < sides; i++) {
      const k = base + j * row + i
      buf.idx.push(k, k + 1, k + row, k + row, k + 1, k + row + 1)
    }
  if (!caps) return
  for (const [c, rc, sign] of [
    [a, r, -1],
    [b, r2, 1],
  ] as const) {
    const pts = Array.from({ length: sides }, (_, i) => c.clone().addScaledVector(dir(i), rc))
    ctx.poly(sign > 0 ? pts : pts.reverse(), s, 'surface', undefined, ao)
  }
}

/** A tubular strut off a column head: a sleeve where it leaves the head, a flange where it lands. */
function strut(ctx: Ctx, a: T.Vector3, b: T.Vector3, r: number, lod: EntranceLod) {
  rod(ctx, a, b, r, S.steel, lod ? 5 : 12, lod ? 1 : 0.66)
  if (lod) return
  const d = b.clone().sub(a).normalize()
  const at = (t: number) => a.clone().addScaledVector(d, t)
  rod(ctx, at(0.24), at(0.62), r * 1.2, S.steel, 12, 0.8, r * 1.2, true)
  const end = (t: number) => b.clone().addScaledVector(d, -t)
  rod(ctx, end(0.3), end(0.22), r * 1.35, S.steel, 12, 1, r * 1.35, true)
}

/**
 * A platform column on its tiled plinth: bolted base plate, gussets and a tapered shoe, the shaft,
 * a collar under the head, the struts that carry the roof, and the rain-water pipe.
 */
function roofColumn(ctx: Ctx, spec: StationSpec, y: (x: number) => number, s: number, z: number, lod: EntranceLod) {
  ctx.solid(() => roofColumnNow(ctx, spec, y, s, z, lod))
}
function roofColumnNow(ctx: Ctx, spec: StationSpec, y: (x: number) => number, s: number, z: number, lod: EntranceLod) {
  const d = spec.dims
  const L2 = d.length / 2
  const x = s * VX
  const yp = d.yPlatform
  const P = (px: number, py: number, pz = z) => v3(px, py, pz)
  // the end columns stand past the platform slab, so their plinths go down to the deck
  const foot = Math.abs(z) > L2 - 0.8 ? d.yDeck : yp
  const top = y(VX) - ARM
  ctx.box(x - 0.5, x + 0.5, foot, yp + 0.5, z - 0.5, z + 0.5, C.tile, 'ny py')
  ctx.box(x - 0.52, x + 0.52, yp + 0.5, yp + 0.55, z - 0.52, z + 0.52, C.tile)
  // struts: out to the cantilever arm, in to the middle truss, up, and both ways along the line
  const head = P(x, NODE - 0.12)
  strut(ctx, head, P(s * 15.5, y(15.5) - ARM), 0.16, lod)
  strut(ctx, head, P(s * 5.8, y(5.8) - TRUSS.bot), 0.14, lod)
  if (lod) return void rod(ctx, P(x, yp + 0.55), P(x, top), COL_R * 0.95, S.steel, 8)
  strut(ctx, head, P(x, top), 0.13, lod)
  for (const e of [-1, 1]) if (Math.abs(z + e * 2.6) < L2) strut(ctx, head, P(x, top, z + e * 2.6), 0.095, lod)
  // base plate, bolts, gussets, shoe
  rod(ctx, P(x, yp + 0.55), P(x, yp + 0.59), 0.34, S.steel, 36, 1, 0.34, true)
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * Math.PI * 2
    const bx = x + Math.cos(a) * 0.28,
      bz = z + Math.sin(a) * 0.28
    rod(ctx, P(bx, yp + 0.59, bz), P(bx, yp + 0.66, bz), 0.028, S.bolt, 6, 1, 0.028, true)
  }
  for (const [dx, dz] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ])
    ctx.box(x + dx * 0.14 - (dx ? 0.15 : 0.014), x + dx * 0.14 + (dx ? 0.15 : 0.014), yp + 0.59, yp + 0.84, z + dz * 0.14 - (dz ? 0.15 : 0.014), z + dz * 0.14 + (dz ? 0.15 : 0.014), S.steel, 'ny')
  rod(ctx, P(x, yp + 0.59), P(x, yp + 0.98), 0.17, S.steel, 36, 0.7, COL_R)
  // shaft, head cap, collar
  rod(ctx, P(x, yp + 0.98), P(x, NODE + 0.22), COL_R, S.steel, 36, 0.74)
  rod(ctx, P(x, NODE + 0.22), P(x, NODE + 0.3), COL_R + 0.025, S.steel, 36, 1, COL_R - 0.06, true)
  rod(ctx, P(x, NODE - 0.6), P(x, NODE - 0.5), COL_R + 0.028, S.steel, 36, 1, COL_R + 0.028, true)
  // rain-water pipe down the column and a cable up to the arm
  const zs = z > 0 ? -1 : 1
  const pz = z + zs * (COL_R + 0.09)
  ctx.pipe([v3(s * 12.4, NODE + 2.2, pz), v3(x, NODE - 0.25, pz), v3(x, yp + 0.95, pz), v3(x, yp + 0.56, pz + zs * 0.16)], 0.065, S.steel, 8, false)
  ctx.pipe([v3(x - s * (COL_R + 0.02), NODE - 0.9, z), v3(x - s * (COL_R + 0.1), NODE - 0.1, z + 0.1), v3(x - s * 0.14, top - 0.05, z + 0.12)], 0.018, S.dim, 5, false)
}

/** The lit lattice over the walkway strip: a ladder of two chords, a top chord, lamp boxes. */
function lampGantry(ctx: Ctx, y: (x: number) => number, s: number, frames: number[], lod: EntranceLod) {
  const x = s * (VX + 0.75)
  const lo = 6.05,
    hi = 6.5,
    w = 0.24
  const z0 = frames[0] + 0.4,
    z1 = frames[frames.length - 1] - 0.4
  if (lod) return void ctx.box(x - w, x + w, lo, lo + 0.14, z0, z1, S.steel)
  for (const dx of [-w, w]) rod(ctx, v3(x + dx, lo, z0), v3(x + dx, lo, z1), 0.045, S.steel, 8, 1, 0.045, true)
  rod(ctx, v3(x, hi, z0), v3(x, hi, z1), 0.05, S.steel, 8, 1, 0.05, true)
  let k = 0
  for (let z = z0; z < z1 - 0.1; z += 0.76, k++) {
    const zb = Math.min(z1, z + 0.76)
    rod(ctx, v3(x - w, lo, z), v3(x + w, lo, z), 0.02, S.steel, 4)
    for (const dx of [-w, w]) rod(ctx, v3(x + dx, lo, k % 2 ? zb : z), v3(x, hi, k % 2 ? z : zb), 0.02, S.steel, 4)
    if (k % 3 === 1) {
      ctx.box(x - 0.19, x + 0.19, lo - 0.13, lo - 0.02, z + 0.1, z + 0.62, S.steel)
      ctx.box(x - 0.14, x + 0.14, lo - 0.136, lo - 0.13, z + 0.16, z + 0.56, C.lamp, 'py')
    }
  }
  for (const z of frames) {
    const zc = Math.min(z1, Math.max(z0, z))
    rod(ctx, v3(x, hi, zc), v3(x, y(VX + 0.75) - ARM, zc), 0.025, S.steel, 5)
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
    for (const z of frameLines(spec))
      for (const s of [-1, 1]) {
        ctx.box(s * VX - 0.27, s * VX + 0.27, d.yPlatform, y(VX) - ARM, z - 0.27, z + 0.27, S.steel, 'ny py')
        ctx.beam(v3(s * VX, NODE, z), v3(s * 15.5, y(15.5) - ARM, z), 0.26, 0.26, S.steel)
      }
    for (const e of [-1, 1]) ctx.prism([...arcPts(y, 17.5, -17.5, -0.8, n), ...arcPts(y, -17.5, 17.5, -1.2, n)], e * L2 - 0.08, e * L2 + 0.08, S.steel)
    return
  }

  const frames = frameLines(spec)
  const sides = lod ? 3 : 6
  const post = 17.15
  const yt = (x: number) => y(x) - TRUSS.top
  // on every frame: the lattice truss over the middle, and a round cantilever arm out to each eave
  // (the end frames' gable trusses run the full width)
  frames.forEach((z, i) => {
    const end = i === 0 || i === frames.length - 1
    const half = end ? post : VX
    const m = lod ? 6 : 14
    const deep = end ? 2.2 : TRUSS.bot
    const top = arcPts(y, -half, half, -ARM, m).map(([x, yy]) => v3(x, yy, z))
    const bot = arcPts(y, -half, half, -deep, m).map(([x, yy]) => v3(x, yy, z))
    if (lod !== 1 || i % 2 === 0 || end) {
      ctx.pipe(top, end ? 0.18 : 0.11, S.steel, sides)
      ctx.pipe(bot, end ? 0.18 : 0.1, S.steel, sides)
      if (!lod || end)
        for (let k = 0; k <= m; k++) {
          rod(ctx, bot[k], top[k], end ? 0.09 : 0.05, S.steel, lod ? 3 : 6)
          if (k < m) rod(ctx, k % 2 ? top[k] : bot[k], k % 2 ? bot[k + 1] : top[k + 1], end ? 0.08 : 0.045, S.steel, lod ? 3 : 6)
        }
    }
    for (const s of [-1, 1]) {
      const arm = arcPts(y, s * (end ? post - 0.4 : VX), s * (E - 1.25), -ARM, lod ? 3 : 8).map(([x, yy]) => v3(x, yy, z))
      ctx.pipe(arm, end ? 0.17 : 0.14, S.steel, lod ? 5 : 12)
      if (!lod) {
        const [a, b] = [arm[arm.length - 2], arm[arm.length - 1]]
        const dir = b.clone().sub(a).normalize()
        rod(ctx, b.clone().addScaledVector(dir, -0.04), b.clone().addScaledVector(dir, 0.04), 0.18, S.steel, 12, 1, 0.18, true)
      }
      roofColumn(ctx, spec, y, s, z, lod)
    }
  })
  // round tie tubes along the line; the overhead line hangs from the ones over the tracks
  for (const x of lod ? [VX, 17.4] : [RUN, 6, VX, spec.uttara!.outer, 17.4]) for (const s of [-1, 1]) rod(ctx, v3(s * x, y(x) - ARM, -LR + 0.3), v3(s * x, y(x) - ARM, LR - 0.3), x === VX ? 0.12 : 0.085, S.steel, lod ? 4 : 10, 1, x === VX ? 0.12 : 0.085, true)
  // dark purlins the sheet lies on
  for (const x of lod ? [7, 14] : [1.6, 3.6, 5.6, 7.6, 9.4, 11.4, 13, 14.9, 16.6, 18.4]) for (const s of [-1, 1]) ctx.box(s * x - 0.055, s * x + 0.055, y(x) - 0.32, y(x) - 0.13, -LR + 0.1, LR - 0.1, S.rafter)
  for (const s of [-1, 1]) lampGantry(ctx, y, s, frames, lod)
  if (lod) return
  // wind bracing in the roof plane: the end bays
  for (const i of [0, frames.length - 2]) {
    for (let x = -post; x < post - 0.1; x += post / 4) {
      const x1 = x + post / 4
      rod(ctx, v3(x, yt(x), frames[i]), v3(x1, yt(x1), frames[i + 1]), 0.04, S.steel, 6)
      rod(ctx, v3(x, yt(x), frames[i + 1]), v3(x1, yt(x1), frames[i]), 0.04, S.steel, 6)
    }
  }
  overheadLine(ctx, spec, (x) => y(x) - ARM)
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
  const cuts = [-L2, ...DOORWAYS.flatMap((k) => [k * d.bay - DOORWAY_HALF, k * d.bay + DOORWAY_HALF]), L2]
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
  }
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
  const L2 = d.length / 2
  for (const p of spec.platforms) {
    ctx.box(p.x0, p.x1, d.yDeck, d.yPlatform, -L2 + 0.3, L2 - 0.3, C.floor, 'ny')
    // Keep yellow warning strip visible along the boarding edge on Low/LOD1.
    for (const edge of p.edges) {
      const ex = edge > 0 ? p.x1 - 0.45 : p.x0 + 0.45
      ctx.box(ex - 0.16, ex + 0.16, d.yPlatform, d.yPlatform + 0.008, -L2 + 0.5, L2 - 0.5, C.tactile, 'ny')
    }
  }
  for (const t of spec.tracks) {
    ctx.box(t - 0.85, t + 0.85, d.yDeck, -0.27, -L2, L2, C.trackBed, 'ny')
    // Two simple rail strips per track (~16 tris/track) so docked LOD1 never looks rail-less.
    for (const s of [-1, 1]) ctx.box(t + s * 0.7175 - 0.04, t + s * 0.7175 + 0.04, -0.27, 0.01, -L2, L2, C.railSteel, 'ny')
  }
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
