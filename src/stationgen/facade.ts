// Facades, after the square-on Farmgate side elevation (farmgate-streetview-side.png) and the
// Agargaon photos (ext018, ext019, ext027, agargaon-streetview-south-end.png). Bottom to top in
// every one of the 24 bays: open ground; concrete beam at the concourse slab; brick sill and a
// many-mullioned window row; concrete band; brick sill, two window strips (the upper one louvred in
// some bays), brick band; concrete band at the platform deck; brick parapet. On side stations a
// low window ribbon stands on the parapet, open above to the roof (Farmgate); at Agargaon the
// platform sides stay open. A few bays are solid brick. End walls: two tiers of brick in a concrete grid and the white
// name band over the road (ext028).
//
// Farmgate has three window tiers and a taller roof; the kit keeps the game's levels (concourse,
// platform, rail) and fits two window tiers into them (NOTES.md).
import { Ctx, lit, v3 } from './geom'
import { C } from './kit'
import type { StationSpec } from './types'
import { baySpan, frameLines, PARAPET } from './structure'
import { shellGeom } from './roofShells'
import type { SignAtlas } from './signs'

/** Heights of the facade tiers (rail top = 0). */
export const TIER = {
  beam: [-9.3, -7.6],
  sillA: [-7.6, -6.85],
  winA: [-6.85, -5.45],
  bandA: [-5.45, -4.8],
  sillB: [-4.8, -4.45],
  winB1: [-4.45, -3.65],
  winB2: [-3.6, -2.8],
  brickB: [-2.8, -1.75],
  deck: [-1.75, -0.55],
} as const
/**
 * Window ribbon at platform level (side stations): a low band of white-framed windows on the
 * parapet, sill 1.2 m and head 2.8 m over the platform floor (roof-type1-interior-night.png: the
 * head sits below the hanging signs; Farmgate: small panes under a transom, tall panes, head),
 * open air from the head up to the roof, the columns passing through.
 */
export const GLAZING = { y0: PARAPET.glazed, transom: 2.62, y1: 3.9 }
/** The shells come down almost onto the parapet (roof-type2-vaults-streetview.png): a shorter band. */
export const glazing = (spec: StationSpec) => (spec.roofType === 'shells' ? { ...GLAZING, y1: 3.1 } : GLAZING)
/** Doors from a footbridge: glass up to here, the bridge roof just above. */
export const DOOR_TOP = -4.6

/** Small deterministic hash for the irregular bays. */
function hash(i: number, s: number, k: number) {
  let h = (i * 374761393 + (s > 0 ? 668265263 : 0) + k * 2246822519) >>> 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** One window strip in the facade plane: sill, head, reveals, glass or louvre, close mullions. */
function windowRow(ctx: Ctx, s: number, X: number, z0: number, z1: number, y0: number, y1: number, o: { louvre?: boolean; transom?: number; pitch?: number; sill?: boolean } = {}) {
  const xo = (a: number) => s * a
  if (o.sill !== false)
    ctx.prism(
      s > 0
        ? [
            [X - 0.3, y0 - 0.1],
            [X + 0.16, y0 - 0.1],
            [X + 0.16, y0 - 0.05],
            [X - 0.3, y0 + 0.02],
          ]
        : [
            [-X - 0.16, y0 - 0.1],
            [-X + 0.3, y0 - 0.1],
            [-X + 0.3, y0 + 0.02],
            [-X - 0.16, y0 - 0.05],
          ],
      z0,
      z1,
      C.concrete,
    )
  ctx.box(xo(X - 0.3), xo(X + 0.04), y1, y1 + 0.08, z0, z1, C.concrete)
  for (const z of [z0, z1]) ctx.box(xo(X - 0.3), xo(X + 0.02), y0, y1, z - 0.05, z + 0.05, C.concrete)
  const gx = s * (X - 0.16)
  if (o.louvre) ctx.box(gx - 0.03, gx + 0.03, y0, y1, z0, z1, C.louvre)
  // the window's own night brightness (read from aLit by the shader)
  else ctx.box(gx - 0.02, gx + 0.02, y0, y1, z0, z1, lit(C.window, hash(Math.round(z0 * 10), s, Math.round(y0 * 10))))
  const n = Math.max(2, Math.round((z1 - z0) / (o.pitch ?? 0.75)))
  const fx = s * (X - 0.12)
  for (let i = 1; i < n; i++) {
    const z = z0 + ((z1 - z0) * i) / n
    ctx.box(fx - 0.04, fx + 0.04, y0, y1, z - 0.03, z + 0.03, C.steelGrey, 'ny py')
  }
  if (!o.louvre && o.transom !== undefined) ctx.box(fx - 0.04, fx + 0.04, o.transom - 0.03, o.transom + 0.03, z0, z1, C.steelGrey)
}

function brickPanel(ctx: Ctx, s: number, X: number, z0: number, z1: number, y0: number, y1: number, stripe?: number, depth = 0.28) {
  ctx.box(s * (X - depth), s * X, y0, y1, z0, z1, C.brick)
  if (stripe !== undefined) ctx.box(s * (X - 0.02), s * (X + 0.012), stripe - 0.06, stripe + 0.06, z0, z1, C.brickLight)
}

/** Horizontal concrete band along a facade, broken where `gaps` (z ranges) are. */
function band(ctx: Ctx, s: number, X: number, y0: number, y1: number, a: number, b: number, gaps: [number, number][], out = 0.06) {
  let z = a
  for (const [g0, g1] of [...gaps].sort((p, q) => p[0] - q[0])) {
    if (g0 > z) ctx.box(s * (X - 0.45), s * (X + out), y0, y1, z, g0, C.concrete)
    z = Math.max(z, g1)
  }
  if (b > z) ctx.box(s * (X - 0.45), s * (X + out), y0, y1, z, b, C.concrete)
}

export function facades(ctx: Ctx, spec: StationSpec, atlas: SignAtlas) {
  const d = spec.dims
  const L2 = d.length / 2
  const X = d.half
  const frames = frameLines(spec)
  const bays = frames.length - 1
  // bay index -> the footbridge's z, so that the doors line up with the bridge
  const doorAt = new Map(spec.entrances.map((e) => [e.side + ':' + Math.floor((e.z + L2) / d.bay), e.z]))
  const doorZ = (k: string, z0: number, z1: number) => Math.min(z1 - 2.25, Math.max(z0 + 2.25, doorAt.get(k)!))
  const glazed = spec.platformGlazing
  const parTop = glazed ? PARAPET.glazed - 0.15 : 2.6
  ctx.group = 'facade'
  for (const s of [-1, 1]) {
    const doors: [number, number][] = []
    for (let i = 0; i < bays; i++) {
      const k = s + ':' + i
      if (!doorAt.has(k)) continue
      const { z0, z1 } = baySpan(spec, i)
      const zc = doorZ(k, z0, z1)
      doors.push([zc - 2.2, zc + 2.2])
    }
    // continuous horizontal bands: slab beam, middle band (broken over the doors), deck band, coping
    band(ctx, s, X, TIER.beam[0], TIER.beam[1], -L2 - 0.2, L2 + 0.2, [])
    band(ctx, s, X, TIER.bandA[0], TIER.bandA[1], -L2 - 0.2, L2 + 0.2, doors)
    band(ctx, s, X, TIER.deck[0], TIER.deck[1], -L2 - 0.2, L2 + 0.2, [], 0.08)
    ctx.box(s * (X - 0.5), s * (X + 0.15), parTop, parTop + 0.15 + (glazed ? 0 : 0.15), -L2 - 0.2, L2 + 0.2, C.concrete)
    for (let i = 0; i < bays; i++) {
      const { z0, z1 } = baySpan(spec, i)
      const k = s + ':' + i
      const door = doorAt.has(k)
      // irregular bays (Farmgate): a few solid brick, louvres in some upper strips
      const solidA = !door && hash(i, s, 1) < 0.1
      const solidB = hash(i, s, 2) < 0.08
      const louvre = !solidB && hash(i, s, 3) < 0.4
      // lower tier: brick sill and a window row (concourse)
      if (door) {
        const zc = doorZ(k, z0, z1)
        for (const [a, b] of [
          [z0, zc - 2.2],
          [zc + 2.2, z1],
        ]) {
          brickPanel(ctx, s, X, a, b, TIER.sillA[0], TIER.sillA[1], TIER.sillA[0] + 0.3)
          windowRow(ctx, s, X, a, b, TIER.winA[0], TIER.winA[1], { transom: -6.0 })
          brickPanel(ctx, s, X, a, b, TIER.sillB[0], TIER.sillB[1], TIER.sillB[0] + 0.25)
        }
        brickPanel(ctx, s, X, zc - 2.2, zc + 2.2, DOOR_TOP + 0.05, TIER.sillB[1])
        // glazed doors from the footbridge
        const gx = s * (X - 0.2)
        ctx.box(gx - 0.02, gx + 0.02, d.yConcourse, DOOR_TOP, zc - 2.2, zc + 2.2, C.window)
        for (const z of [zc - 2.2, zc - 0.75, zc + 0.75, zc + 2.2]) ctx.box(gx - 0.07, gx + 0.07, d.yConcourse, DOOR_TOP, z - 0.05, z + 0.05, C.stainlessOut)
        ctx.box(gx - 0.07, gx + 0.07, DOOR_TOP - 0.1, DOOR_TOP + 0.05, zc - 2.25, zc + 2.25, C.stainlessOut)
      } else {
        brickPanel(ctx, s, X, z0, z1, TIER.sillA[0], TIER.sillA[1], TIER.sillA[0] + 0.3)
        if (solidA) brickPanel(ctx, s, X, z0, z1, TIER.winA[0], TIER.winA[1] + 0.08)
        else windowRow(ctx, s, X, z0, z1, TIER.winA[0], TIER.winA[1], { transom: -6.0 })
      }
      // upper tier: brick sill, two strips, brick band
      if (!door) brickPanel(ctx, s, X, z0, z1, TIER.sillB[0], TIER.sillB[1], TIER.sillB[0] + 0.25)
      if (solidB) brickPanel(ctx, s, X, z0, z1, TIER.winB1[0], TIER.winB2[1] + 0.08)
      else {
        windowRow(ctx, s, X, z0, z1, TIER.winB1[0], TIER.winB1[1], {})
        ctx.box(s * (X - 0.3), s * X, TIER.winB1[1] + 0.08, TIER.winB2[0], z0, z1, C.concrete)
        windowRow(ctx, s, X, z0, z1, TIER.winB2[0], TIER.winB2[1], { louvre, sill: false })
      }
      brickPanel(ctx, s, X, z0, z1, TIER.winB2[1] + 0.08, TIER.brickB[1])
      // platform-level parapet
      brickPanel(ctx, s, X, z0, z1, TIER.deck[1], parTop, 1.35, 0.35)
    }
    // Interior lining of the concourse walls: cream tile dado (int025, int061), plaster band.
    ctx.inGroup('concourse', () => {
      for (let i = 0; i < bays; i++) {
        const { z0, z1 } = baySpan(spec, i)
        const k = s + ':' + i
        const door = doorAt.has(k)
        const zc = door ? doorZ(k, z0, z1) : 0
        const runs = door
          ? [
              [z0, zc - 2.2],
              [zc + 2.2, z1],
            ]
          : [[z0, z1]]
        // the ceiling soffit comes down to DOOR_TOP; below it a plaster band over the windows
        for (const [a, b] of runs) {
          ctx.box(s * (X - 0.42), s * (X - 0.28), d.yConcourse, TIER.winA[0], a, b, C.tile)
          ctx.box(s * (X - 0.42), s * (X - 0.28), TIER.winA[1], DOOR_TOP, a, b, C.plaster)
        }
      }
      // pilasters inside: tiled
      for (const z of frames) ctx.box(s * (X - 1.0), s * (X - 0.28), d.yConcourse, DOOR_TOP, z - 0.75, z + 0.75, C.tile)
    })
  }

  // End walls (ext028): two tiers of brick in a concrete grid over the road, name band on the slab edge.
  for (const e of [-1, 1]) {
    const Z = e * (L2 + 0.2)
    const zi = e * (L2 - 0.15)
    const zo = Z
    const span = (x0: number, x1: number, y0: number, y1: number, st = C.brick) => ctx.box(x0, x1, y0, y1, Math.min(zi, zo), Math.max(zi, zo), st)
    span(-X - 0.06, X + 0.06, TIER.beam[0], TIER.beam[1], C.concrete)
    span(-X, X, TIER.bandA[0], TIER.bandA[1], C.concrete)
    span(-X - 0.08, X + 0.08, TIER.deck[0], TIER.deck[1], C.concrete)
    const cols = [-X, -5.5, 0, 5.5, X]
    for (let i = 0; i < cols.length - 1; i++) {
      const a = cols[i] + 0.45,
        b = cols[i + 1] - 0.45
      span(a, b, TIER.beam[1], TIER.bandA[0])
      span(a, b, TIER.bandA[1], TIER.deck[0])
      ctx.box(a, b, TIER.sillA[0] + 0.25, TIER.sillA[0] + 0.37, Math.min(zo, zo + e * 0.012), Math.max(zo, zo + e * 0.012), C.brickLight)
    }
    for (const x of cols) ctx.box(x - 0.45, x + 0.45, TIER.beam[0], TIER.deck[1], Math.min(zi, zo + e * 0.25), Math.max(zi, zo + e * 0.25), C.concrete)
    // name band, both ends
    // proud of the pilasters, like the white panel band on ext028
    ctx.push().translate(0, -8.1, zo + e * 0.34)
    if (e < 0) ctx.rotateY(Math.PI)
    ctx.box(-8.1, 8.1, -1.05, 1.05, -0.12, 0, C.stainlessOut)
    ctx.card(0, 0, 0.01, 15.8, 1.9, atlas.rect.nameBand, C.signWhite)
    ctx.pop()
    // platform level: walls beside the track openings
    const open = spec.tracks.map((t) => [t - 1.9, t + 1.9] as [number, number])
    const solid: [number, number][] = []
    let x = -X
    for (const [a, b] of open.sort((p, q) => p[0] - q[0])) {
      if (a > x + 0.2) solid.push([x, a])
      x = b
    }
    if (X > x + 0.2) solid.push([x, X])
    for (const [a, b] of solid) {
      if (spec.roofType === 'shells') {
        // the shells come down low at the sides: brick and coping follow the arch, under the sheet
        const base = shellGeom(spec).base
        const xs = Array.from({ length: 13 }, (_, i) => a + ((b - a) * i) / 12)
        const top: [number, number][] = xs.map((x) => [x, Math.min(5.2, base(x) - 0.45)])
        const down = (d: number) => top.map(([x, y]) => [x, y + d] as [number, number]).reverse()
        ctx.prism([[a, TIER.deck[1]], [b, TIER.deck[1]], ...down(0)], Math.min(zi, zo), Math.max(zi, zo), C.brick)
        ctx.prism([...top, ...down(0.2)], Math.min(zi, zo) - 0.05, Math.max(zi, zo) + 0.05, C.concrete)
      } else {
        span(a, b, TIER.deck[1], 5.2)
        ctx.box(a - 0.1, b + 0.1, 5.2, 5.45, Math.min(zi, zo) - 0.05, Math.max(zi, zo) + 0.05, C.concrete)
      }
      ctx.box(a, b, 2.1, 2.25, Math.min(zo, zo + e * 0.012), Math.max(zo, zo + e * 0.012), C.brickLight)
    }
  }
}
