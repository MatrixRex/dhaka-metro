// Roof type 2, 'shells' (roof-type2-vaults-streetview.png): a tall barrel vault across the station
// made of one corrugated shell on every frame line, alternating green and red. Each shell springs
// from a coloured box shoe over the pier at both eaves, narrow there, and flares upwards to the full
// bay width; above that the shells run edge to edge over the crown, all lying in one smooth vault (the
// crown line is straight, not scalloped; SHELLS.camber stays 0). Between neighbouring shells, over every bay, a pointed glazed triangle
// with a triangulated frame stands on the eave, low over the platform. White downpipes from the
// shoes. Four roof vents on the crown (roof-type2-bijoy-sarani-satellite-annotated.png): diamonds in
// plan cut out of the sheet, the cut-out panel lifted on short posts over a kerb so that hot air
// escapes through the open gap (`roofVent`). Inside (roof-type2-interior-diagrid.png): a
// diagrid of cream ribs under the sheet; the shell edges come down as paired inclined legs onto the
// shoes on the column lines, the glazed triangles between them. The ends are closed by a gable band
// and a glazed tympanum above the overhead line.
//
// Surface: the base vault y = base(x) (an elliptic arch, steep at the eaves), parameterised by t,
// the arc length fraction from the eave (0) to the crown (1). A shell centred on frame line zk:
//   z = zk + s * w(t), y = base(x(t)) + camber(t) * (1 - s²), s in [-1, 1].
// Glass and shell edges meet on the base surface (camber 0 at the edges).
import * as T from 'three'
import { Ctx, v3, type Style } from './geom'
import { C } from './kit'
import type { StationSpec } from './types'
import { frameLines, pierLines, pierTop } from './structure'

/**
 * Eave (springing, top of the shoes): just over the parapet on open sides, over a low glazed band
 * on glazed sides. Crown of the base vault, shell tip half-width, camber (fraction of the shell's
 * half-width), overhang past the end frames, bottom of the end tympanum, rib section offset.
 */
export const SHELLS = { yEave: { open: 3.4, glazed: 3.55 }, yCrown: 11.0, tipHalf: 0.5, camber: 0, overhang: 1.0, tympanum: 6.6, rib: 0.32, leafTip: 7.5 }

/**
 * Crown vents, read from roof-type2-bijoy-sarani-satellite-annotated.png (0.185 m/px): diamonds in
 * plan centred on the crown over every sixth frame from the fourth (k = 3, 9, 15, 21 of 24 bays,
 * red shells), reaching `halfX` across (plan) and one bay along the station. Straight edges in
 * plan. The cut-out panel is lifted `lift` along the roof normal (its top; its underside `under`)
 * over a kerb `kerb` high and `kerbW` wide; the open gap between is where the hot air leaves.
 */
export const VENT = { every: 6, first: 3, halfX: 7, lift: 0.5, under: 0.42, kerb: 0.1, kerbW: 0.08, post: 0.035 }

/** z of the vent centres (frame lines k = first, first + every, ... clear of the end shells). */
export function ventCentres(spec: StationSpec) {
  const f = frameLines(spec)
  return f.filter((_, k) => k % VENT.every === VENT.first && k >= 2 && k <= f.length - 3)
}

export interface ShellGeom {
  /** springing half-width (x of the eave line) */
  Es: number
  ys: number
  yc: number
  /** base vault height at x */
  base(x: number): number
  /** unit normal of the base vault in the xy plane at x (pointing out/up; nx has the sign of x) */
  normal(x: number): [number, number]
  /** |x| at arc fraction t (0 eave .. 1 crown) */
  xAt(t: number): number
  tAt(x: number): number
  /** arc length eave → crown */
  S: number
  /** t where the shells reach full width (apex of the glazed triangles) */
  tj: number
  /** half bay */
  W: number
  /** half-width of a shell at t */
  w(t: number): number
  camber(t: number): number
}

const cache = new WeakMap<StationSpec, ShellGeom>()

export function shellGeom(spec: StationSpec): ShellGeom {
  const hit = cache.get(spec)
  if (hit) return hit
  const d = spec.dims
  const Es = d.half + 0.05
  const ys = spec.platformGlazing ? SHELLS.yEave.glazed : SHELLS.yEave.open,
    yc = SHELLS.yCrown
  const rise = yc - ys
  // elliptic arch with its axis a little below the springing: nearly upright at the eaves, round
  // at the crown, so that from the street the shells rise straight off the shoes
  const A = Es * 1.06
  const B = rise / (1 - Math.sqrt(1 - (Es / A) ** 2))
  const y0 = yc - B
  const base = (x: number) => y0 + B * Math.sqrt(Math.max(0, 1 - (x / A) ** 2))
  const normal = (x: number): [number, number] => {
    const q = Math.sqrt(Math.max(1e-6, 1 - (x / A) ** 2))
    const slope = (-B * x) / (A * A * q)
    const l = Math.hypot(slope, 1)
    return [-slope / l, 1 / l]
  }
  // arc length table from the eave to the crown
  const N = 400
  const xs: number[] = [],
    ss: number[] = [0]
  for (let i = 0; i <= N; i++) xs.push(Es * (1 - i / N))
  for (let i = 1; i <= N; i++) ss.push(ss[i - 1] + Math.hypot(xs[i] - xs[i - 1], base(xs[i]) - base(xs[i - 1])))
  const S = ss[N]
  const xAt = (t: number) => {
    const s = Math.min(1, Math.max(0, t)) * S
    let i = 1
    while (i < N && ss[i] < s) i++
    const f = (s - ss[i - 1]) / (ss[i] - ss[i - 1] || 1)
    return xs[i - 1] + (xs[i] - xs[i - 1]) * f
  }
  const tAt = (x: number) => {
    const ax = Math.min(Es, Math.abs(x))
    const i = Math.min(N, Math.max(1, Math.ceil((1 - ax / Es) * N)))
    const f = (xs[i - 1] - ax) / (xs[i - 1] - xs[i] || 1)
    return (ss[i - 1] + (ss[i] - ss[i - 1]) * f) / S
  }
  // apex of the glazed triangles well below half the rise: above it the shells meet edge to edge,
  // so from the street each colour reads as a V widening off its shoe
  let tj = 0.5
  for (let i = 0; i <= 200; i++) {
    const t = i / 200
    if (base(xAt(t)) >= ys + 0.42 * rise) {
      tj = t
      break
    }
  }
  const W = d.bay / 2,
    w0 = SHELLS.tipHalf
  // the shell's edges leave the shoe diverging (a V, no stem) and bow outwards: the glass is a
  // wide, low pointed arch, g(r) = g0 (1 - r)(1 + 0.6 r)
  const w = (t: number) => {
    if (t >= tj) return W
    const r = t / tj
    return W - (W - w0) * (1 - r) * (1 + 0.6 * r)
  }
  const camber = (t: number) => SHELLS.camber * w(t)
  const g: ShellGeom = { Es, ys, yc, base, normal, xAt, tAt, S, tj, W, w, camber }
  cache.set(spec, g)
  return g
}

/** Curve samples from the shoe to the glass apex: sheet, rims, glass and legs share them, so that
 *  their edges coincide with no slivers between. */
const TIP = 6

/** Underside of the rib layer at x: hangers end here. */
function ribBottom(g: ShellGeom, x: number) {
  return g.base(x) - 0.16 - SHELLS.rib - 0.12
}

/** Bottom of the diagrid at x, for the overhead line droppers. */
export function shellRibBottom(spec: StationSpec, x: number) {
  return ribBottom(shellGeom(spec), x)
}

/** Where a vertical hanger at (x, z) meets the roof steel: the diagrid (dense enough anywhere). */
export function shellHangTop(spec: StationSpec, x: number, _z: number) {
  return ribBottom(shellGeom(spec), x) + 0.04
}

/** Palette of the shells: green and red alternate frame by frame, the ends green. */
const SHELL_STYLE = {
  green: { sheet: C.shellGreen, paint: C.shoeGreen },
  red: { sheet: C.shellRed, paint: C.shoeRed },
}

export function shellRoof(ctx: Ctx, spec: StationSpec) {
  const d = spec.dims
  const g = shellGeom(spec)
  const frames = frameLines(spec)
  const last = frames.length - 1
  ctx.group = 'roof'
  const { Es, ys } = g
  const OV = SHELLS.overhang

  // t samples along one half: TIP rows below the apex of the glass (shared with rims, glass and
  // legs), then rows by plan distance over the crown, with a row exactly on every edge that the
  // sheet is cut along: the red leaf tip, the vent corner and where a vent edge crosses from one
  // shell to the next (so the cuts are straight in plan with no stair-steps)
  const ts: number[] = []
  for (let i = 0; i <= TIP; i++) ts.push((g.tj * i) / TIP)
  const VX = VENT.halfX,
    VL = d.bay,
    xCross = VX * (1 - g.W / VL)
  const brk = [g.xAt(g.tj), SHELLS.leafTip, VX, xCross, 0]
  for (let b = 0; b < brk.length - 1; b++) {
    const n = Math.max(1, Math.ceil((brk[b] - brk[b + 1]) / 1.8 - 1e-6))
    for (let i = 1; i <= n; i++) ts.push(b === brk.length - 2 && i === n ? 1 : g.tAt(brk[b] + ((brk[b + 1] - brk[b]) * i) / n))
  }
  // the full arch, eave (-x) to eave (+x): [side, t]
  const arch: [number, number][] = [...ts.map((t) => [-1, t] as [number, number]), ...[...ts].reverse().slice(1).map((t) => [1, t] as [number, number])]
  const ax = arch.map(([, t]) => g.xAt(t))

  // the vents: the part of a vent inside the shell at zk at plan distance a from the centre line,
  // as an interval of s (clamped to the shell; empty at the vent's corners), or null
  const vents = ventCentres(spec)
  const hole = (zk: number, a: number): [number, number] | null => {
    if (a > VX + 1e-6) return null
    for (const zc of vents) {
      if (Math.abs(zc - zk) > VL + g.W + 1e-6) continue
      const h = VL * Math.max(0, 1 - a / VX)
      const c = (v: number) => Math.min(1, Math.max(-1, v))
      return [c((zc - h - zk) / g.W), c((zc + h - zk) / g.W)]
    }
    return null
  }
  /** Index ranges [i0, i1] of consecutive rows where `f` holds. */
  const runs = (f: (i: number) => boolean) => {
    const out: [number, number][] = []
    for (let i = 0; i < arch.length; i++) {
      if (!f(i)) continue
      if (out.length && out[out.length - 1][1] === i - 1) out[out.length - 1][1] = i
      else out.push([i, i])
    }
    return out
  }
  const lerpCols = (a: (t: number) => number, b: (t: number) => number, n: number) => Array.from({ length: n + 1 }, (_, j) => (t: number) => a(t) + ((b(t) - a(t)) * j) / n)

  frames.forEach((zk, k) => {
    const st = k % 2 === 0 ? SHELL_STYLE.green : SHELL_STYLE.red
    // across the shell: s from -1 to 1; at the station ends a flat run out to the gable
    const end = k === 0 ? -1 : k === last ? 1 : 0
    const sTop = [-1, -0.5, 0, 0.5, 1]
    const sUnder = [-1, 0, 1]
    const top = (rows: [number, number][]) => {
      if (st === SHELL_STYLE.red) {
        // red is only a pointed leaf rising from the shoe, ending at |x| = leafTip just short of
        // the vents: the crown is green all the way along (roof-type2-crown-openings-aerial.png)
        const tip = g.tAt(SHELLS.leafTip)
        const r = (t: number) => Math.min(1, Math.max(0, (tip - t) / (tip - g.tj)))
        const green = SHELL_STYLE.green.sheet
        shellSheet(ctx, g, zk, rows, [-1, (t) => -(1 + r(t)) / 2, (t) => -r(t)], end, OV, green, false)
        shellSheet(ctx, g, zk, rows, [(t) => -r(t), 0, r], end, OV, st.sheet, false)
        shellSheet(ctx, g, zk, rows, [r, (t) => (1 + r(t)) / 2, 1], end, OV, green, false)
      } else shellSheet(ctx, g, zk, rows, sTop, end, OV, st.sheet, false)
    }
    const holes = arch.map((_, i) => hole(zk, ax[i]))
    const open = holes.map((h) => !!h && h[1] - h[0] > 1e-6)
    if (!open.some(Boolean)) {
      top(arch)
      shellSheet(ctx, g, zk, arch, sUnder, end, OV, C.roofUnder, true)
    } else {
      // whole rows clear of the vent
      for (const [i0, i1] of runs((i) => !open[i])) {
        if (i1 === i0) continue
        const rows = arch.slice(i0, i1 + 1)
        top(rows)
        shellSheet(ctx, g, zk, rows, sTop, 0, OV, C.roofUnder, true)
      }
      // rows the vent cuts: the sheet either side of the cut, and the lifted panel over it. The
      // runs take one row more at each end, where the cut closes to a point or meets the shell
      // edge, so the strips meet the whole rows on the same samples (no slits)
      for (const [i0, i1] of runs((i) => open[i])) {
        const j0 = Math.max(0, i0 - 1),
          j1 = Math.min(arch.length - 1, i1 + 1)
        const rows = arch.slice(j0, j1 + 1)
        const H = (t: number) => hole(zk, g.xAt(t)) ?? ([0, 0] as [number, number])
        const lo = (t: number) => H(t)[0],
          hi = (t: number) => H(t)[1]
        const span = (f: (i: number) => number) => Math.max(...rows.map((_, i) => f(i + j0)))
        const nOf = (w: number) => Math.max(2, Math.round(w / 1.0))
        const wL = span((i) => (holes[i] ?? [0, 0])[0] + 1),
          wR = span((i) => 1 - (holes[i] ?? [0, 0])[1]),
          wH = span((i) => (holes[i] ? holes[i]![1] - holes[i]![0] : 0))
        const pieces: [(t: number) => number, (t: number) => number, number][] = []
        if (wL > 1e-6) pieces.push([() => -1, lo, nOf(wL)])
        if (wR > 1e-6) pieces.push([hi, () => 1, nOf(wR)])
        for (const [a, b, n] of pieces) {
          shellSheet(ctx, g, zk, rows, lerpCols(a, b, n), 0, OV, SHELL_STYLE.green.sheet, false)
          shellSheet(ctx, g, zk, rows, lerpCols(a, b, n), 0, OV, C.roofUnder, true)
        }
        const cols = lerpCols(lo, hi, nOf(wH))
        shellSheet(ctx, g, zk, rows, cols, 0, OV, C.ventPanel, false, VENT.lift)
        shellSheet(ctx, g, zk, rows, cols, 0, OV, C.skylight, true, VENT.under)
      }
    }
    // rims along the glass edges, from the shoe to the apex
    for (const side of [-1, 1])
      for (const e of [-1, 1]) {
        if (e === end) continue
        rim(ctx, g, zk, side, e, st.sheet)
      }
    // shoes and downpipes at both eaves
    for (const side of [-1, 1]) {
      const x0 = side * (Es - 0.25),
        x1 = side * (Es + 0.75),
        x2 = side * (Es + 0.95)
      const prof: [number, number][] = [
        [x0, ys - 0.75],
        [x1, ys - 0.75],
        [x2, ys + 0.12],
        [x0, ys + 0.12],
      ]
      ctx.prism(prof, zk - 0.75, zk + 0.75, st.paint)
      ctx.box(side * (Es - 0.25), side * (Es + 1.02), ys + 0.12, ys + 0.2, zk - 0.82, zk + 0.82, st.paint)
      const px = side * (Es + 0.5),
        pz = zk + (k === last ? -0.45 : 0.45)
      const dz = k === last ? -0.4 : 0.4
      ctx.pipe([v3(px, ys - 0.7, pz), v3(px, ys - 1.35, pz), v3(px, ys - 1.6, pz + dz), v3(px, Math.min(pierTop(spec) + 0.2, ys - 2.2), pz + dz)], 0.085, C.steelWhiteOut, 4)
    }
  })

  // glazed pointed triangles between neighbouring shells, both sides, every bay
  for (let k = 0; k < last; k++) for (const side of [-1, 1]) glassBay(ctx, g, frames[k], frames[k + 1], side)

  // eave beam under the glass, the full length
  for (const side of [-1, 1]) {
    const zA = frames[0] - OV,
      zB = frames[last] + OV
    ctx.box(side * (Es - 0.45), side * (Es + 0.12), ys - 0.42, ys + 0.04, zA, zB, C.panelGrey)
  }

  // inside: diagrid ribs and the paired legs, posts on the piers
  diagrid(ctx, g, frames[0] - OV, frames[last] + OV, frames[0], d.bay)
  frames.forEach((zk, k) => {
    for (const side of [-1, 1])
      for (const e of [-1, 1]) {
        if ((k === 0 && e < 0) || (k === last && e > 0)) continue
        leg(ctx, g, zk, side, e)
      }
  })
  const y0 = pierTop(spec)
  const cx = d.half - 0.2
  for (const { z, half } of pierLines(spec))
    for (const s of [-1, 1]) {
      ctx.box(s * cx - 0.4, s * cx + 0.4, y0, y0 + 0.15, z - Math.min(0.4, half), z + Math.min(0.4, half), C.steelGrey)
      ctx.box(s * cx - 0.3, s * cx + 0.3, y0 + 0.15, ys - 0.75, z - Math.min(0.32, half - 0.08), z + Math.min(0.32, half - 0.08), C.rib)
    }

  // the vents' kerbs, posts and panel edges, on the crown rows (|x| <= halfX)
  const crown = ts.filter((t) => g.xAt(t) <= VX + 1e-6).reverse()
  for (const zc of vents) roofVent(ctx, g, zc, VL, crown)

  // ends: gable band over the end shells and a glazed tympanum above the overhead line
  for (const e of [-1, 1]) {
    const zg = e * (d.length / 2 + OV)
    const top = (x: number) => g.base(x) + g.camber(g.tAt(x))
    const band: [number, number][] = []
    const xsA: number[] = []
    for (let i = 0; i <= 28; i++) xsA.push(-Es + (2 * Es * i) / 28)
    for (const x of [...xsA].reverse()) band.push([x, top(x) + 0.1])
    for (const x of xsA) band.push([x, top(x) - 0.55])
    ctx.prism(band, zg, zg + e * 0.16, C.shoeGreen)
    // tympanum: glass from the band down to a white transom, mullions
    const yT = SHELLS.tympanum
    const zt = zg - e * 0.12
    let xe = Es
    while (top(xe) - 0.55 < yT && xe > 0) xe -= 0.02
    const pts: T.Vector3[] = [v3(-xe, yT, zt), v3(xe, yT, zt)]
    for (let i = 1; i < 20; i++) {
      const x = xe - (2 * xe * i) / 20
      pts.push(v3(x, top(x) - 0.55, zt))
    }
    ctx.poly(pts, C.glassDark, 'glass')
    ctx.box(-xe - 0.1, xe + 0.1, yT - 0.3, yT, zt - 0.12, zt + 0.12, C.steelWhiteOut)
    for (let x = -xe + 2.4; x < xe - 0.5; x += 2.4) ctx.box(x - 0.06, x + 0.06, yT, top(x) - 0.5, zt - 0.08, zt + 0.08, C.steelWhiteOut, 'ny py')
  }
}

/** One shell's top sheet or underside: a grid over the arch (along) × s (across). */
function shellSheet(ctx: Ctx, g: ShellGeom, zk: number, arch: [number, number][], ss: (number | ((t: number) => number))[], end: number, OV: number, st: Style, under: boolean, lift?: number) {
  ctx.solid(() => shellSheetNow(ctx, g, zk, arch, ss, end, OV, st, under, lift))
}
function shellSheetNow(ctx: Ctx, g: ShellGeom, zk: number, arch: [number, number][], ss: (number | ((t: number) => number))[], end: number, OV: number, st: Style, under: boolean, lift?: number | undefined) {
  // offset along the vault normal: the underside 0.16 under the top (as the rims), a vent panel
  // lifted off the sheet
  const off = lift ?? (under ? -0.16 : 0)
  // across: s values; an end shell keeps its inner half and runs flat (at its crown) to the gable
  // s may vary up the arch (the edge of the red leaf); end shells only take fixed values
  type Col = { s: number | ((t: number) => number); flat: number }
  let cols: Col[] = ss.map((s) => ({ s, flat: 0 }))
  if (end !== 0) cols = cols.filter((c) => (c.s as number) * end <= 0)
  if (end < 0) cols.unshift({ s: 0, flat: -1 })
  if (end > 0) cols.push({ s: 0, flat: 1 })
  const reach = OV + 0.16
  const P = (side: number, t: number, c: Col) => {
    const x = side * g.xAt(t)
    const cam = g.camber(t)
    const [nx, ny] = g.normal(x)
    if (c.flat) return v3(x + nx * off, g.base(x) + cam + ny * off, zk + c.flat * reach)
    const sv = typeof c.s === 'function' ? c.s(t) : c.s
    return v3(x + nx * off, g.base(x) + cam * (1 - sv * sv) + ny * off, zk + sv * g.w(t))
  }
  const buf = ctx.buf('surface')
  const first = buf.count
  const rows = arch.length,
    ncol = cols.length
  const grid: T.Vector3[][] = arch.map(([side, t]) => cols.map((c) => P(side, t, c)))
  // v: arc length along the arch; u across, following the shell (the ribs fan out with it)
  const vAt = arch.map(([side, t]) => side * (1 - t) * g.S)
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < ncol; j++) {
      const p = grid[i][j]
      const a = grid[Math.min(rows - 1, i + 1)][j].clone().sub(grid[Math.max(0, i - 1)][j])
      const b = grid[i][Math.min(ncol - 1, j + 1)].clone().sub(grid[i][Math.max(0, j - 1)])
      const n = new T.Vector3().crossVectors(b, a)
      if (n.lengthSq() < 1e-10) {
        const [nx, ny] = g.normal(p.x)
        n.set(nx, ny, 0)
      }
      n.normalize()
      if (n.y < 0) n.negate()
      if (under) n.negate()
      const c = cols[j]
      // true distance along the station, so the corrugations stay straight where the shell narrows
      const u = p.z - zk
      const shade = n.y < -0.5 ? 0.78 : n.y > 0.5 ? 1 : 0.94
      buf.vert(ctx.world(p.x, p.y, p.z), ctx.worldDir(n), u, vAt[i], st, shade)
    }
  for (let i = 0; i < rows - 1; i++)
    for (let j = 0; j < ncol - 1; j++) {
      const a = first + i * ncol + j,
        b = a + 1,
        c = a + ncol,
        e = c + 1
      // rows run along +x, columns along +z: (a, b, e) faces up
      if (under) buf.idx.push(a, e, b, a, c, e)
      else buf.idx.push(a, b, e, a, e, c)
    }
}

/** Quad facing roughly along `want`, with its own UVs (u, v per corner, metres). */
function face(ctx: Ctx, q: T.Vector3[], uv: number[], want: T.Vector3, st: Style) {
  const n = new T.Vector3().crossVectors(q[1].clone().sub(q[0]), q[3].clone().sub(q[0]))
  if (n.dot(want) >= 0) ctx.poly(q, st, 'surface', uv)
  else ctx.poly([q[0], q[3], q[2], q[1]], st, 'surface', [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5], uv[2], uv[3]])
}

/** Thick rim along one shell edge (e = ±1) on one side, from the shoe to the glass apex. */
function rim(ctx: Ctx, g: ShellGeom, zk: number, side: number, e: number, st: Style) {
  ctx.solid(() => rimNow(ctx, g, zk, side, e, st))
}
function rimNow(ctx: Ctx, g: ShellGeom, zk: number, side: number, e: number, st: Style) {
  // down only to the sheet's underside: from inside the leg is what shows
  const up = 0.22,
    down = 0.16,
    out = 0.07,
    inn = 0.14
  // cross-section (off the vault, out of the shell): from the sheet, up, over, down the glass side
  // and back under, so that no slot shows from any side
  const sec: [number, number][] = [
    [-0.02, -inn],
    [up, -inn],
    [up, out],
    [-down, out],
    [-down, -0.02],
  ]
  const rings: T.Vector3[][] = []
  const normals: T.Vector3[] = []
  const run: number[] = [0]
  for (let i = 0; i <= TIP; i++) {
    const t = (g.tj * i) / TIP
    const x = side * g.xAt(t)
    const [nx, ny] = g.normal(x)
    const N = v3(nx, ny, 0)
    const E = v3(x, g.base(x), zk + e * g.w(t))
    normals.push(N)
    rings.push(sec.map(([a, b]) => E.clone().addScaledVector(N, a).addScaledVector(v3(0, 0, e), b)))
    if (i) run.push(run[i - 1] + rings[i][2].distanceTo(rings[i - 1][2]))
  }
  let across = 0
  for (let f = 0; f < sec.length - 1; f++) {
    const [a0, b0] = sec[f],
      [a1, b1] = sec[f + 1]
    const width = Math.hypot(a1 - a0, b1 - b0)
    // outward normal of this face in the section: (-db, da)
    const oa = b1 - b0,
      ob = a0 - a1
    for (let i = 0; i < TIP; i++) {
      const want = normals[i].clone().multiplyScalar(oa).addScaledVector(v3(0, 0, e), ob)
      face(ctx, [rings[i][f], rings[i + 1][f], rings[i + 1][f + 1], rings[i][f + 1]], [across, run[i], across, run[i + 1], across + width, run[i + 1], across + width, run[i]], want, st)
    }
    across += width
  }
  // closed where the rim stops, at the apex of the glass
  const end = rings[TIP]
  face(ctx, [end[0], end[1], end[2], end[3]], [0, 0, 0, 0.3, 0.2, 0.3, 0.2, 0], end[2].clone().sub(rings[TIP - 1][2]), st)
}

/** A pointed glazed triangle between shells at zA and zB on one side, triangulated, with bars. */
function glassBay(ctx: Ctx, g: ShellGeom, zA: number, zB: number, side: number) {
  ctx.solid(() => glassBayNow(ctx, g, zA, zB, side))
}
function glassBayNow(ctx: Ctx, g: ShellGeom, zA: number, zB: number, side: number) {
  const N = TIP
  const rows: T.Vector3[][] = []
  for (let i = 0; i <= N; i++) {
    const t = (g.tj * i) / N
    const x = side * g.xAt(t)
    const y = g.base(x)
    const a = zA + g.w(t),
      b = zB - g.w(t)
    const row: T.Vector3[] = []
    const m = N - i
    for (let j = 0; j <= m; j++) row.push(v3(x, y, m === 0 ? (a + b) / 2 : a + ((b - a) * j) / m))
    rows.push(row)
  }
  // facets
  for (let i = 0; i < N; i++) {
    const lo = rows[i],
      hi = rows[i + 1]
    for (let j = 0; j < lo.length - 1; j++) {
      ctx.poly([lo[j], lo[j + 1], hi[j]], C.glassShell, 'glass')
      if (j < hi.length - 1) ctx.poly([lo[j + 1], hi[j + 1], hi[j]], C.glassShell, 'glass')
    }
  }
  // bars: horizontals above the eave and the inner diagonals (the outer ones sit under the rims)
  const bar = (p: T.Vector3, q: T.Vector3) => glazingBar(ctx, g, p, q)
  for (let i = 1; i < N; i++) for (let j = 0; j < rows[i].length - 1; j++) bar(rows[i][j], rows[i][j + 1])
  for (let i = 0; i < N; i++)
    for (let j = 0; j < rows[i].length - 1; j++) {
      if (j > 0) bar(rows[i][j], rows[i + 1][j])
      if (j < rows[i].length - 2) bar(rows[i][j + 1], rows[i + 1][j])
    }
}

/** A flat white glazing bar between two points on the glass: a strip above and one below. */
function glazingBar(ctx: Ctx, g: ShellGeom, p: T.Vector3, q: T.Vector3) {
  const mx = (p.x + q.x) / 2
  const [nx, ny] = g.normal(mx)
  const N = v3(nx, ny, 0)
  const dir = q.clone().sub(p).normalize()
  const W = new T.Vector3().crossVectors(N, dir).normalize().multiplyScalar(0.035)
  const o = N.clone().multiplyScalar(0.03)
  const A = p.clone().add(o),
    B = q.clone().add(o)
  ctx.quad(A.clone().sub(W), B.clone().sub(W), B.clone().add(W), A.clone().add(W), C.panelGrey)
  const Au = p.clone().sub(o),
    Bu = q.clone().sub(o)
  ctx.quad(Au.clone().add(W), Bu.clone().add(W), Bu.clone().sub(W), Au.clone().sub(W), C.rib)
}

/** A point of the rib layer: on the base vault at arc coordinate v (-S left eave .. S right eave). */
function ribPoint(g: ShellGeom, v: number, z: number, drop = SHELLS.rib) {
  const side = v < 0 ? -1 : 1
  const t = 1 - Math.abs(v) / g.S
  const x = side * g.xAt(t)
  const [nx, ny] = g.normal(x)
  const d = 0.16 + drop
  return v3(x - nx * d, g.base(x) - ny * d, z)
}

/**
 * Diagrid over the upper vault (between the glass apexes on both sides): two families of ribs,
 * z = c ± m v, half a bay apart. Every rib through a glass apex lands on the apex on the other
 * side too, so the legs below carry it down.
 */
function diagrid(ctx: Ctx, g: ShellGeom, zMin: number, zMax: number, anchor: number, bay: number) {
  const vJ = (1 - g.tj) * g.S
  const m = bay / (2 * vJ)
  const step = bay / 3
  // m vJ = bay / 2: a line through a glass apex (mid-bay) lands on one on the other side
  const j0 = Math.floor((zMin - m * vJ - anchor) / step) - 1,
    j1 = Math.ceil((zMax + m * vJ - anchor) / step) + 1
  for (const dir of [-1, 1])
    for (let j = j0; j <= j1; j++) {
      const c = anchor + j * step
      // clip z = c + dir m v to the roof length
      let va = -vJ,
        vb = vJ
      const vAtZ = (z: number) => (z - c) / (dir * m)
      const lo = Math.min(vAtZ(zMin), vAtZ(zMax)),
        hi = Math.max(vAtZ(zMin), vAtZ(zMax))
      va = Math.max(va, lo)
      vb = Math.min(vb, hi)
      if (vb - va < 0.3) continue
      const n = Math.max(2, Math.round(((vb - va) / (2 * vJ)) * 4))
      const pts: T.Vector3[] = []
      for (let i = 0; i <= n; i++) {
        const v = va + ((vb - va) * i) / n
        pts.push(ribPoint(g, v, c + dir * m * v))
      }
      ctx.pipe(pts, 0.12, C.rib, 4, false)
    }
  // crown and apex lines along the station
  for (const v of [-vJ, 0, vJ]) ctx.tube(ribPoint(g, v, zMin), ribPoint(g, v, zMax), 0.09, C.rib, 5, false)
}

/** An inclined leg under one shell edge, from the shoe up to the glass apex. */
function leg(ctx: Ctx, g: ShellGeom, zk: number, side: number, e: number) {
  ctx.solid(() => legNow(ctx, g, zk, side, e))
}
function legNow(ctx: Ctx, g: ShellGeom, zk: number, side: number, e: number) {
  const pts: T.Vector3[] = []
  for (let i = 0; i <= TIP; i++) {
    const t = (g.tj * i) / TIP
    pts.push(ribPoint(g, side * (1 - t) * g.S, zk + e * (g.w(t) - 0.1), SHELLS.rib + 0.1))
  }
  // start on the post under the shoe
  pts[0].set(side * (g.Es - 0.25), g.ys - 0.75, zk + e * 0.2)
  ctx.pipe(pts, 0.24, C.rib, 6)
}

/** A point of a swept member: position, the two section axes (a, b). */
type Frame = { P: T.Vector3; A: T.Vector3; B: T.Vector3 }

/**
 * Sweeps a polygonal section [a, b] (a along A, b along B) through `path`: one face per section
 * edge (open section, faces from point f to f + 1), each facing away from the section's centre,
 * with UVs in metres (across the section, along the path).
 */
function sweep(ctx: Ctx, path: Frame[], sec: [number, number][], st: Style) {
  const ca = sec.reduce((s, p) => s + p[0], 0) / sec.length,
    cb = sec.reduce((s, p) => s + p[1], 0) / sec.length
  const rings = path.map(({ P, A, B }) => sec.map(([a, b]) => P.clone().addScaledVector(A, a).addScaledVector(B, b)))
  const run: number[] = [0]
  for (let i = 1; i < path.length; i++) run.push(run[i - 1] + path[i].P.distanceTo(path[i - 1].P))
  let across = 0
  for (let f = 0; f < sec.length - 1; f++) {
    const [a0, b0] = sec[f],
      [a1, b1] = sec[f + 1]
    const width = Math.hypot(a1 - a0, b1 - b0)
    let na = b1 - b0,
      nb = a0 - a1
    if (na * ((a0 + a1) / 2 - ca) + nb * ((b0 + b1) / 2 - cb) < 0) (na = -na), (nb = -nb)
    for (let i = 0; i < path.length - 1; i++) {
      const want = path[i].A.clone().multiplyScalar(na).addScaledVector(path[i].B, nb)
      face(ctx, [rings[i][f], rings[i + 1][f], rings[i + 1][f + 1], rings[i][f + 1]], [across, run[i], across, run[i + 1], across + width, run[i + 1], across + width, run[i]], want, st)
    }
    across += width
  }
}

/**
 * The frame of a crown vent centred on the crown at zc (the sheet is cut and the panel lifted in
 * shellRoof): a diamond in plan, |x| / halfX + |z - zc| / halfZ <= 1, its edges straight in plan
 * and following the roof. Round the hole a kerb closes the cut sheet; short posts on it carry the
 * panel's edge band `VENT.lift` up the roof normal; between kerb and band the gap is open.
 * `crown` holds the arch samples from the crown (t = 1) down to the vent corner: the outline runs
 * through the same points as the cut in the sheet.
 */
function roofVent(ctx: Ctx, g: ShellGeom, zc: number, halfZ: number, crown: number[]) {
  ctx.solid(() => roofVentNow(ctx, g, zc, halfZ, crown))
}
function roofVentNow(ctx: Ctx, g: ShellGeom, zc: number, halfZ: number, crown: number[]) {
  const VX = VENT.halfX
  // shell surface at (x, z), on the shell whose frame is nearest
  const bay = 2 * g.W
  const surf = (t: number, x: number, z: number) => {
    const zk = zc + Math.round((z - zc) / bay) * bay
    const s = (z - zk) / g.w(t)
    return g.base(x) + g.camber(t) * (1 - s * s)
  }
  // outline: four edges, each sampled on the crown rows; the outward plan normal of each edge
  const pts: { t: number; x: number; z: number; e: number[] }[] = []
  const edge = (sx: number, sz: number, up: boolean) => {
    const rows = up ? crown : [...crown].reverse()
    for (const t of rows) {
      const a = g.xAt(t)
      pts.push({ t, x: sx * a, z: zc + sz * halfZ * Math.max(0, 1 - a / VX), e: [sx, sz] })
    }
  }
  // from the tip at -z round by +x, +z, -x; neighbouring edges share their end point
  edge(1, -1, true)
  edge(1, 1, false)
  edge(-1, 1, true)
  edge(-1, -1, false)
  const loop: typeof pts = []
  for (const p of pts) {
    const q = loop[loop.length - 1]
    if (q && Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.z - p.z) < 1e-6) q.e.push(...p.e)
    else loop.push({ ...p, e: [...p.e] })
  }
  const first = loop[0],
    lastP = loop[loop.length - 1]
  if (Math.abs(first.x - lastP.x) < 1e-6 && Math.abs(first.z - lastP.z) < 1e-6) {
    first.e.push(...lastP.e)
    loop.pop()
  }
  const out = (sx: number, sz: number) => new T.Vector2(sx * halfZ, sz * VX).normalize()
  const path: Frame[] = loop.map(({ t, x, z, e }) => {
    // outward in plan: the edge normal, or at a corner the mitre of the two
    const ns: T.Vector2[] = []
    for (let i = 0; i < e.length; i += 2) ns.push(out(e[i], e[i + 1]))
    const m = ns.reduce((s, n) => s.add(n), new T.Vector2()).normalize()
    const k = 1 / Math.max(0.5, m.dot(ns[0]))
    const [nx, ny] = g.normal(x)
    const A = v3(nx, ny, 0)
    const B = v3(m.x * k, 0, m.y * k)
    B.addScaledVector(A, -B.dot(A))
    return { P: v3(x, surf(t, x, z), z), A, B }
  })
  path.push(path[0])
  // kerb: from under the sheet's underside up past the sheet and back down on the outside
  const { kerb, kerbW, lift, under } = VENT
  sweep(
    ctx,
    path,
    [
      [-0.02, kerbW],
      [kerb, kerbW],
      [kerb, 0],
      [-0.2, 0],
      [-0.2, kerbW],
    ],
    C.ventKerb,
  )
  // the panel's edge band, round its top and underside
  sweep(
    ctx,
    path,
    [
      [under - 0.04, -0.03],
      [under - 0.04, 0.05],
      [lift + 0.04, 0.05],
      [lift + 0.04, -0.03],
      [under - 0.04, -0.03],
    ],
    C.steelWhiteOut,
  )
  // posts: at the corners and on every other sample between
  path.slice(0, -1).forEach(({ P, A, B }, i) => {
    if (i % 2 && loop[i].e.length < 4) return
    const a = P.clone().addScaledVector(B, kerbW / 2)
    ctx.tube(a.clone().addScaledVector(A, kerb), a.clone().addScaledVector(A, under - 0.04), VENT.post, C.steelWhiteOut, 5, false)
  })
}
