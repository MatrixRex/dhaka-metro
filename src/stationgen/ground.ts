// Street under and around the station (ext019, ext021, ext024, ext027): carriageways either
// side of a planted median, planted strips with black-and-white kerbs round the pier rows,
// service lanes, paved footpaths with a yellow guidance strip and stainless railings. Also the
// approach viaducts beyond the ends: separated girders on portal frames for the island layout
// (ext024, ext025), the standard deck on hammerhead piers for side platforms (src/guideway.ts).
import { Ctx, v3 } from './geom'
import { C } from './kit'
import type { StationSpec } from './types'
import { trackway } from './platform'
import { pier } from './structure'

const ROAD_HALF = 230

export function kerb(ctx: Ctx, x0: number, x1: number, z0: number, z1: number, y: number) {
  // alternating black and white blocks, 0.6 m
  const along = z1 - z0 > x1 - x0
  const len = along ? z1 - z0 : x1 - x0
  const n = Math.max(1, Math.round(len / 0.6))
  for (let i = 0; i < n; i++) {
    const a = i / n,
      b = (i + 1) / n
    const st = i % 2 ? C.kerbWhite : C.kerbBlack
    if (along) ctx.box(x0, x1, y, y + 0.18, z0 + (z1 - z0) * a, z0 + (z1 - z0) * b, st, 'ny')
    else ctx.box(x0 + (x1 - x0) * a, x0 + (x1 - x0) * b, y, y + 0.18, z0, z1, st, 'ny')
  }
}

export function planter(ctx: Ctx, x0: number, x1: number, z0: number, z1: number, y: number) {
  ctx.box(x0 + 0.15, x1 - 0.15, y, y + 0.12, z0 + 0.15, z1 - 0.15, C.grass, 'ny')
  kerb(ctx, x0, x0 + 0.15, z0, z1, y)
  kerb(ctx, x1 - 0.15, x1, z0, z1, y)
  kerb(ctx, x0, x1, z0, z0 + 0.15, y)
  kerb(ctx, x0, x1, z1 - 0.15, z1, y)
  // low shrubs (ext019)
  for (let z = z0 + 1.2; z < z1 - 1; z += 2.3) {
    const x = (x0 + x1) / 2 + Math.sin(z * 1.7) * (x1 - x0) * 0.2
    const h = 0.5 + 0.15 * Math.sin(z * 3.1)
    ctx.tube(v3(x, y + 0.1, z), v3(x, y + 0.12 + h, z), 0.55, C.shrub, 7, true, 0.3)
  }
}

function railing(ctx: Ctx, x: number, z0: number, z1: number, y: number) {
  ctx.box(x - 0.025, x + 0.025, y + 1.0, y + 1.05, z0, z1, C.stainlessOut)
  ctx.box(x - 0.02, x + 0.02, y + 0.15, y + 0.18, z0, z1, C.stainlessOut)
  for (let z = z0; z <= z1; z += 2) ctx.tube(v3(x, y, z), v3(x, y + 1.05, z), 0.03, C.stainlessOut, 6, false)
  for (let z = z0; z < z1; z += 0.25) ctx.box(x - 0.01, x + 0.01, y + 0.18, y + 1.0, z - 0.01, z + 0.01, C.stainlessOut, 'ny')
}

export function ground(ctx: Ctx, spec: StationSpec) {
  const d = spec.dims
  const y = d.yGround
  const Z = ROAD_HALF
  ctx.group = 'ground'
  // carriageways and service lanes
  ctx.box(-17, 17, y - 0.3, y, -Z, Z, C.asphalt, 'ny')
  // median under the station with the inner columns, planted (ext021)
  planter(ctx, -5.6, 5.6, -Z, Z, y)
  // strips with the outer pier rows
  for (const s of [-1, 1]) planter(ctx, Math.min(s * 10.0, s * 12.2), Math.max(s * 10.0, s * 12.2), -Z, Z, y)
  // lane markings
  for (const s of [-1, 1]) {
    for (const xm of [7.8]) for (let z = -Z; z < Z; z += 6) ctx.box(s * xm - 0.06, s * xm + 0.06, y, y + 0.005, z, z + 3, C.marking, 'ny')
    for (const xm of [5.85, 9.75, 12.45, 16.75]) ctx.box(s * xm - 0.07, s * xm + 0.07, y, y + 0.005, -Z, Z, xm > 16 ? C.yellowMark : C.marking, 'ny')
    // footpath, raised, pavers and a yellow guidance line
    ctx.box(Math.min(s * 17, s * 26), Math.max(s * 17, s * 26), y, y + 0.18, -Z, Z, C.paver)
    kerb(ctx, Math.min(s * 17, s * 17.2), Math.max(s * 17, s * 17.2), -Z, Z, y + 0.005)
    ctx.box(Math.min(s * 17.6, s * 17.9), Math.max(s * 17.6, s * 17.9), y + 0.18, y + 0.186, -Z, Z, C.guide)
    railing(ctx, s * 17.3, -Z, -64, y + 0.18)
    railing(ctx, s * 17.3, 64, Z, y + 0.18)
    // open ground beyond
    ctx.box(Math.min(s * 26, s * 160), Math.max(s * 26, s * 160), y - 0.3, y + 0.05, -Z, Z, C.grass, 'ny')
  }
  // zebra crossing at each end of the station
  for (const e of [-1, 1])
    for (let x = -16.5; x < 16.5; x += 1.0) {
      if (Math.abs(x) < 5.6 || Math.abs(Math.abs(x) - 11.1) < 1.2) continue
      ctx.box(x, x + 0.5, y, y + 0.006, e * 96 - 2, e * 96 + 2, C.marking, 'ny')
    }
  // yellow-black barriers at the median ends (ext024)
  for (const e of [-1, 1])
    for (let i = 0; i < 6; i++) {
      const x = -5.4 + i * 1.8
      ctx.box(x, x + 1.75, y, y + 0.9, e * (Z - 0.6) - 0.3, e * (Z - 0.6) + 0.3, i % 2 ? C.hazardYellow : C.kerbBlack)
    }
}

/** Approach viaducts for `reach` metres beyond each end of the station. */
export function approach(ctx: Ctx, spec: StationSpec, reach = 60) {
  const d = spec.dims
  const L2 = d.length / 2
  ctx.group = 'structure'
  for (const e of [-1, 1]) {
    const z0 = e * L2,
      z1 = e * (L2 + reach)
    const lo = Math.min(z0, z1),
      hi = Math.max(z0, z1)
    if (spec.kind === 'island') {
      // a box girder under each track, carried on portal frames (ext024, ext025)
      for (const t of spec.tracks) {
        ctx.prism(
          [
            [t - 2.1, d.yDeck],
            [t + 2.1, d.yDeck],
            [t + 2.1, d.yDeck - 0.5],
            [t + 1.2, d.yDeck - 2.0],
            [t - 1.2, d.yDeck - 2.0],
            [t - 2.1, d.yDeck - 0.5],
          ],
          lo,
          hi,
          C.concrete,
        )
        for (const s of [-1, 1]) ctx.box(t + s * 2.1 - (s > 0 ? 0.3 : 0), t + s * 2.1 + (s < 0 ? 0.3 : 0), d.yDeck, d.yDeck + 1.1, lo, hi, C.concrete)
        ctx.inGroup('platform', () => trackway(ctx, t, d.yDeck, lo, hi))
      }
      for (const z of [e * (L2 + 24), e * (L2 + 54)]) {
        if (Math.abs(z) > L2 + reach) continue
        // crossbeam with haunches over two columns
        ctx.box(spec.tracks[0] - 2.6, spec.tracks[1] + 2.6, d.yDeck - 3.6, d.yDeck - 2.0, z - 1.1, z + 1.1, C.concrete)
        for (const t of spec.tracks) {
          pier(ctx, t, z, 1.8, 1.8, d.yGround, d.yDeck - 3.6)
          ctx.prism(
            [
              [t - 0.9, d.yDeck - 5.0],
              [t + 0.9, d.yDeck - 5.0],
              [t + 1.9, d.yDeck - 3.6],
              [t - 1.9, d.yDeck - 3.6],
            ],
            z - 0.9,
            z + 0.9,
            C.concrete,
          )
        }
      }
    } else {
      // the line's standard deck (guideway.ts: 10.25 wide, parapets at ±4.92)
      ctx.box(-5.125, 5.125, -1.58, d.yDeck, lo, hi, C.concrete)
      ctx.prism(
        [
          [-3.95, -1.58],
          [3.95, -1.58],
          [3.2, -2.5],
          [-3.2, -2.5],
        ],
        lo,
        hi,
        C.concrete,
      )
      for (const s of [-1, 1]) ctx.box(s * 4.92 - 0.165, s * 4.92 + 0.165, d.yDeck, 0.55, lo, hi, C.concrete)
      for (const t of spec.tracks) ctx.inGroup('platform', () => trackway(ctx, t, d.yDeck, lo, hi))
      for (const z of [e * (L2 + 24), e * (L2 + 54)]) {
        if (Math.abs(z) > L2 + reach) continue
        pier(ctx, 0, z, 2.5, 2.2, d.yGround, -3.4)
        ctx.prism(
          [
            [-1.25, -5.4],
            [1.25, -5.4],
            [3.6, -3.4],
            [3.6, -2.5],
            [-3.6, -2.5],
            [-3.6, -3.4],
          ],
          z - 1.4,
          z + 1.4,
          C.concrete,
        )
      }
    }
  }
}
