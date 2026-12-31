// Roof type 'vault' (the default): a shallow sage-green steel vault, cut open along the ridge the
// whole length, an opaque ridge cap raised over the slot on short posts (hot air leaves through
// the open gap either side; from inside the cap's underside is bright by day), a red or green fascia (aer009, aer012, ext028, roof-type1-aerial.png),
// carried on white tubular arches hung under the sheet on struts (every pier line and mid-bay),
// framing under the cap, a truss over the arch crowns (roof-type1-roofless-frames.png), an
// arched truss under the gable at each open end, and columns on the facade piers that bend into
// the arches with a second tube out to the eave (roof-type1-interior-day/night.png).
// Roof type 'shells' is in roofShells.ts. Also, for both, the overhead line under the roof and the
// lighting trusses along the platforms. No fans on platforms.
import * as T from 'three'
import { Ctx, v3 } from './geom'
import { C } from './kit'
import type { StationSpec } from './types'
import { frameLines, pierLines, pierTop } from './structure'
import { glazing } from './facade'
import { shellHangTop, shellRibBottom, shellRoof } from './roofShells'

export function arc(spec: StationSpec) {
  const d = spec.dims
  const E = d.eave,
    h = d.yCrest - d.yEave
  const R = (E * E + h * h) / (2 * h)
  const cy = d.yCrest - R
  return (x: number) => cy + Math.sqrt(Math.max(0, R * R - x * x))
}

export const SPINE = 2.7

/**
 * Ridge vent over the slot |x| < SPINE (heights over the sheet at the slot edge): kerb top, cap
 * underside and top; the cap's edge reaches `edge` past the slot. `postsPerBay` posts a bay on each side.
 */
export const RIDGE = { kerb: 0.1, under: 0.6, top: 0.72, edge: 0.25, postsPerBay: 4 }

/**
 * The vault's steel (roof-type1-interior-day/night.png): white tubular arches hang `drop` under the
 * sheet on short struts. On every pier line the column rises to `rise` under the bend, then curves
 * into the arch (a quadratic bend reaching the arch line `bend` m inside the column), and a second
 * curved tube leaves it outwards to the eave. Arches at mid-bay start on the edge beam at the bend.
 */
const ARCH = { drop: 1.2, r: 0.22, bend: 2.2, rise: 1.5, strut: 0.07 }

interface ArchGeom {
  /** column line (|x|) */
  cx: number
  /** where the bend starts: top of the straight column, the edge beam */
  y0: number
  /** half path (x >= 0), from (cx, y0) to the crown, centre line of the tube */
  half: [number, number][]
}

const archCache = new WeakMap<StationSpec, ArchGeom>()

export function archGeom(spec: StationSpec): ArchGeom {
  const hit = archCache.get(spec)
  if (hit) return hit
  const y = arc(spec)
  const cx = spec.dims.half - 0.2
  const xj = cx - ARCH.bend
  const ay = (x: number) => y(x) - ARCH.drop
  const slope = (ay(xj + 0.01) - ay(xj - 0.01)) / 0.02
  // control point on the column line where the arch's tangent at xj meets it: the bend leaves the
  // column upright and joins the arch on its tangent
  const yc = ay(xj) + slope * (cx - xj)
  const y0 = yc - ARCH.rise
  const half: [number, number][] = []
  const nb = 5
  for (let i = 0; i < nb; i++) {
    const t = i / nb
    const a = (1 - t) ** 2,
      b = 2 * (1 - t) * t,
      c = t * t
    half.push([(a + b) * cx + c * xj, a * y0 + b * yc + c * ay(xj)])
  }
  const na = 8
  for (let i = 0; i <= na; i++) {
    const x = xj * (1 - i / na)
    half.push([x, ay(x)])
  }
  const g = { cx, y0, half }
  archCache.set(spec, g)
  return g
}

/** Centre line height of the arch at |x| (inside the column lines). */
function archY(spec: StationSpec, x: number) {
  const { half } = archGeom(spec)
  const ax = Math.min(Math.abs(x), half[0][0])
  for (let i = 1; i < half.length; i++) {
    const [x0, y0] = half[i - 1],
      [x1, y1] = half[i]
    if (ax <= x0 + 1e-9 && ax >= x1 - 1e-9) return y0 + ((y1 - y0) * (ax - x0)) / (x1 - x0 || 1)
  }
  return half[half.length - 1][1]
}

/**
 * z of the roof rafters: every frame line (≈7.7 m, the 24 bays); on the vault the arches on the
 * pier lines (two at each expansion joint).
 */
export function rafterLines(spec: StationSpec) {
  return spec.roofType === 'shells' ? frameLines(spec) : pierLines(spec).map((p) => p.z)
}

/** z of every vault arch: the pier lines and the middle of every bay. */
function archLines(spec: StationSpec) {
  const f = frameLines(spec)
  return [...rafterLines(spec), ...f.slice(1).map((z) => z - spec.dims.bay / 2)].sort((a, b) => a - b)
}

/** The rafter line nearest to z, for things hung from the roof. */
export function nearestRafter(spec: StationSpec, z: number) {
  return rafterLines(spec).reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a))
}

/**
 * Height where a vertical hanger at (x, z) meets the roof steel: the underside of the arch on the
 * frame line (or mid-bay) nearest to z. Ends a little inside the tube.
 */
export function hangTop(spec: StationSpec, x: number, z: number) {
  if (spec.roofType === 'shells') return shellHangTop(spec, x, z)
  return archY(spec, x) - ARCH.r + 0.06
}

export function roof(ctx: Ctx, spec: StationSpec) {
  if (spec.roofType === 'shells') {
    shellRoof(ctx, spec)
    // glazed sides: a low glazed band between the parapet and the shells' eave beam
    if (spec.platformGlazing) glazedBand(ctx, spec)
    overheadLine(ctx, spec, (x) => shellRibBottom(spec, x))
    return
  }
  const d = spec.dims
  const y = arc(spec)
  const L2 = d.length / 2 + 3
  const E = d.eave
  ctx.group = 'roof'
  const pts = (x0: number, x1: number, off: number, n: number) => {
    const out: [number, number][] = []
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n
      out.push([x, y(x) + off])
    }
    return out
  }
  // sheeting: green top, grey decking underneath, both halves either side of the spine
  for (const s of [-1, 1]) {
    const a = s * SPINE,
      b = s * E
    const top = pts(Math.max(a, b), Math.min(a, b), 0, 18)
    const under = pts(Math.min(a, b), Math.max(a, b), -0.16, 18)
    ctx.prism(top, -L2, L2, C.roof, { smooth: true, open: true, swapUV: true })
    ctx.prism(under, -L2, L2, C.roofUnder, { smooth: true, open: true, swapUV: true })
    // eave: fascia (red, or green with red corner pieces) and gutter
    for (const [z0, z1, st] of edgeRuns(spec, L2)) ctx.box(s * (E - 0.02), s * (E + 0.14), d.yEave - 0.6, d.yEave + 0.12, z0, z1, st)
    ctx.box(s * (E - 0.45), s * (E - 0.02), d.yEave - 0.45, d.yEave - 0.2, -L2, L2, C.steelGrey)
    // the slot: a low kerb closes the cut sheet; posts on it carry the cap, the gap between is open
    ctx.box(s * (SPINE - 0.08), s * (SPINE + 0.1), y(SPINE) - 0.2, y(SPINE) + RIDGE.kerb, -L2, L2, C.steelWhiteOut)
    const np = Math.round((2 * L2 * RIDGE.postsPerBay) / d.bay)
    for (let i = 0; i <= np; i++) {
      const z = -L2 + 0.05 + ((2 * L2 - 0.1) * i) / np
      ctx.box(s * (SPINE - 0.03), s * (SPINE + 0.05), y(SPINE) + RIDGE.kerb, y(SPINE) + RIDGE.under, z - 0.04, z + 0.04, C.steelWhiteOut, 'ny py')
    }
  }
  // gable fascia following the arc at both ends
  for (const e of [-1, 1]) {
    if (spec.roofEdge === 'red') {
      const band: [number, number][] = [...pts(E + 0.14, -E - 0.14, 0.12, 28), ...pts(-E - 0.14, E + 0.14, -0.62, 28)]
      ctx.prism(band, e * L2, e * (L2 + 0.14), C.fascia)
    } else {
      // green gable band with the red corner pieces turning round from the eaves
      const R = CORNER
      const runs: [number, number, typeof C.fascia][] = [
        [-E - 0.14, -E + R, C.fascia],
        [-E + R, E - R, C.greenOut],
        [E - R, E + 0.14, C.fascia],
      ]
      for (const [a, b, st] of runs) {
        const band: [number, number][] = [...pts(b, a, 0.12, 10), ...pts(a, b, -0.62, 10)]
        ctx.prism(band, e * L2, e * (L2 + 0.14), st)
      }
    }
  }
  // opaque ridge cap over the slot, raised on the posts, running a little past the ends
  // (roof-type1-aerial.png); a short edge strip hangs from each side, above the open gap
  const { top: cT, under: cU, edge: cE } = RIDGE
  const spineTop = (x: number) => y(x) + cT
  const LC = L2 + 0.6
  const cap = pts(SPINE + cE, -SPINE - cE, cT, 12)
  const capUnder = pts(-SPINE - cE, SPINE + cE, cU, 12)
  ctx.prism(cap, -LC, LC, C.roofCap, { smooth: true, open: true, swapUV: true })
  ctx.prism(capUnder, -LC, LC, C.skylight, { smooth: true, open: true, swapUV: true })
  for (const s of [-1, 1]) ctx.box(s * (SPINE + cE - 0.12), s * (SPINE + cE + 0.02), spineTop(SPINE + 0.2) - 0.2, spineTop(SPINE + 0.2) + 0.02, -LC, LC, C.roofCap)
  // the cap's ends
  for (const e of [-1, 1]) {
    const end: [number, number][] = [...pts(SPINE + cE + 0.02, -SPINE - cE - 0.02, cT + 0.02, 12), ...pts(-SPINE - cE - 0.02, SPINE + cE + 0.02, cU - 0.1, 12)]
    ctx.prism(end, e * LC, e * (LC + 0.06), C.roofCap)
    // the slot closed at the gable, from the gable band up to the cap
    const plate: [number, number][] = [...pts(SPINE + 0.1, -SPINE - 0.1, cU, 12), ...pts(-SPINE - 0.1, SPINE + 0.1, 0.05, 12)]
    ctx.prism(plate, e * L2, e * (L2 + 0.1), C.roofCap)
  }

  // under the cap: it is opaque, but daylight comes in through the gaps and lights it, so from
  // below it reads bright by day and dark at night (PART.skylight); its framing, purlins along and
  // tubes across every 1.3 m (roof-type1-interior-day.png)
  {
    const ys = y(SPINE) + cU - 0.05
    for (let z = -d.length / 2; z <= d.length / 2 + 1e-3; z += d.bay / 6) ctx.tube(v3(-SPINE - 0.1, ys, z), v3(SPINE + 0.1, ys, z), 0.03, C.steelWhite, 5, false)
    for (const x of [-1.8, -0.9, 0, 0.9, 1.8]) ctx.box(x - 0.03, x + 0.03, y(x) + cU - 0.06, y(x) + cU, -LC, LC, C.steelGrey, 'py')
  }

  // the arches, the columns curving into them, the outward branches to the eave
  const frames = frameLines(spec)
  const A = archGeom(spec)
  const { cx } = A
  const y0 = pierTop(spec)
  const half3 = (s: number, z: number) => A.half.map(([x, yy]) => v3(s * x, yy, z))
  const fullArch = (z: number, from: T.Vector3[]) => [...from, ...half3(-1, z), ...half3(1, z).reverse()]
  const purlinX = [4.2, 7.2]
  for (const { z, half } of pierLines(spec)) {
    // one tube from pier to pier: column, bend, arch, bend, column
    const path = fullArch(z, [v3(-cx, y0, z)])
    path.push(v3(cx, y0, z))
    ctx.pipe(path, ARCH.r, C.steelWhite, 8)
    for (const s of [-1, 1]) {
      // pedestal plate on the pier
      ctx.box(s * cx - 0.4, s * cx + 0.4, y0, y0 + 0.15, z - Math.min(0.4, half), z + Math.min(0.4, half), C.steelGrey)
      // outward branch: leaves the column upright and curves out to the eave purlin
      const bx = E - 0.8,
        by = y(bx) - 0.4
      const P0 = v3(s * cx, A.y0 - 0.7, z),
        Pc = v3(s * cx, A.y0 + 0.5, z),
        P2 = v3(s * bx, by, z)
      const br: T.Vector3[] = []
      for (let i = 0; i <= 5; i++) {
        const t = i / 5
        br.push(new T.Vector3().addScaledVector(P0, (1 - t) ** 2).addScaledVector(Pc, 2 * (1 - t) * t).addScaledVector(P2, t * t))
      }
      ctx.pipe(br, 0.16, C.steelWhite, 6)
    }
  }
  // arches at mid-bay, from the edge beam
  for (let i = 0; i < frames.length - 1; i++) ctx.pipe(fullArch((frames[i] + frames[i + 1]) / 2, []), ARCH.r * 0.9, C.steelWhite, 6)
  // short struts from every arch up to the purlins, and from the crown to the ridge cap
  for (const z of archLines(spec))
    for (const s of [-1, 1]) {
      for (const x of purlinX) ctx.tube(v3(s * x, archY(spec, x) + ARCH.r - 0.04, z), v3(s * x, y(x) - 0.36, z), ARCH.strut, C.steelWhite, 4, false)
      ctx.tube(v3(s * 1.6, archY(spec, 1.6) + ARCH.r - 0.04, z), v3(s * 1.6, y(SPINE) + RIDGE.under - 0.08, z), ARCH.strut, C.steelWhite, 4, false)
    }
  // purlins under the sheet (dark lines along the roof in both photos)
  for (const x of [2.9, ...purlinX, 9.8]) for (const s of [-1, 1]) ctx.box(s * x - 0.07, s * x + 0.07, y(x) - 0.4, y(x) - 0.17, -L2, L2, C.steelGrey)
  // eave tube carrying the outward branches
  for (const s of [-1, 1]) ctx.tube(v3(s * (E - 0.8), y(E - 0.8) - 0.4, -L2), v3(s * (E - 0.8), y(E - 0.8) - 0.4, L2), 0.14, C.steelWhite, 8)

  // ridge truss over the arches (roof-type1-roofless-frames.png): bottom chord on the arch crowns,
  // two top chords under the ridge light, a V on every half bay
  {
    const yb = archY(spec, 0) + 0.05
    const half = 1.4,
      yt = y(half) + 0.3
    const z0 = -d.length / 2,
      z1 = d.length / 2
    for (const s of [-1, 1]) ctx.tube(v3(s * half, yt, z0), v3(s * half, yt, z1), 0.07, C.steelWhite, 6, true)
    ctx.tube(v3(0, yb, z0), v3(0, yb, z1), 0.09, C.steelWhite, 6, true)
    const step = d.bay / 2
    for (let z = z0; z < z1 - 1e-3; z += step)
      for (const s of [-1, 1]) {
        ctx.tube(v3(s * half, yt, z), v3(0, yb, z + step / 2), 0.04, C.steelWhite, 4, false)
        ctx.tube(v3(0, yb, z + step / 2), v3(s * half, yt, z + step), 0.04, C.steelWhite, 4, false)
      }
  }
  // arched lattice truss under the gable at each open end (roof-type1-aerial.png)
  for (const e of [-1, 1]) {
    const z = e * (L2 - 0.35)
    const n = 24
    const top: T.Vector3[] = [],
      bot: T.Vector3[] = []
    for (let i = 0; i <= n; i++) {
      const x = -E + 0.5 + ((2 * E - 1) * i) / n
      top.push(v3(x, y(x) - 0.3, z))
      bot.push(v3(x, y(x) - 1.25, z))
    }
    ctx.pipe(top, 0.11, C.steelWhiteOut, 6)
    ctx.pipe(bot, 0.11, C.steelWhiteOut, 6)
    for (let i = 0; i < n; i++) ctx.tube(i % 2 ? top[i] : bot[i], i % 2 ? bot[i + 1] : top[i + 1], 0.045, C.steelWhiteOut, 4, false)
  }

  for (const s of [-1, 1]) {
    // edge beam along the column heads, where the bends start (carries the mid-bay arches)
    ctx.tube(v3(s * cx, A.y0, -d.length / 2), v3(s * cx, A.y0, d.length / 2), 0.15, C.steelWhite, 8)
    // V braces from the columns up to the edge beam at mid-bay (Farmgate side elevation)
    for (const { z } of pierLines(spec))
      for (const dz of [-1, 1]) {
        const f = frames.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a))
        const mz = f + dz * (d.bay / 2)
        if (Math.abs(mz) > d.length / 2 || (mz - z) * dz < 0) continue
        ctx.tube(v3(s * cx, A.y0 - 2.2, z), v3(s * cx, A.y0, mz), 0.08, C.steelWhite, 6)
      }
  }
  if (spec.platformGlazing) glazedBand(ctx, spec)

  overheadLine(ctx, spec, (x) => hangTop(spec, x, 0))
}

/** Overhead line: droppers from the roof steel (`top(x)`), messenger and contact wires over each track. */
export function overheadLine(ctx: Ctx, spec: StationSpec, top: (x: number) => number) {
  const d = spec.dims
  const rafterZ = rafterLines(spec)
  for (const t of spec.tracks) {
    for (const z of rafterZ) {
      ctx.tube(v3(t, top(t), z), v3(t, 6.2, z), 0.04, C.steelGrey, 5, false)
      ctx.box(t - 0.6, t + 0.6, 6.15, 6.25, z - 0.04, z + 0.04, C.steelGrey)
      ctx.tube(v3(t + 0.5, 6.15, z), v3(t, 5.32, z), 0.02, C.steelGrey, 4, false)
    }
    ctx.box(t - 0.012, t + 0.012, 5.25, 5.274, -d.length / 2 - 3, d.length / 2 + 3, C.black)
    ctx.box(t - 0.01, t + 0.01, 5.86, 5.883, -d.length / 2 - 3, d.length / 2 + 3, C.black)
    for (let z = -d.length / 2; z < d.length / 2; z += 6)
      for (const dz of [1.5, 3, 4.5]) ctx.box(t - 0.004, t + 0.004, 5.27, 5.86, z + dz - 0.004, z + dz + 0.004, C.black)
  }
}

/** Length of the red corner pieces on a green roof edge (Agargaon). */
const CORNER = 5

/** The eave fascia along z: all red, or green with red pieces at both ends. */
function edgeRuns(spec: StationSpec, L2: number): [number, number, typeof C.fascia][] {
  if (spec.roofEdge === 'red') return [[-L2, L2, C.fascia]]
  return [
    [-L2, -L2 + CORNER, C.fascia],
    [-L2 + CORNER, L2 - CORNER, C.greenOut],
    [L2 - CORNER, L2, C.fascia],
  ]
}

/**
 * Window ribbon on the platform parapet (side stations): white-framed windows, small panes under
 * a transom, tall panes, a deep white head; open air above, the columns passing through
 * (roof-type1-interior-night.png, Farmgate side elevation). Both roof types.
 */
function glazedBand(ctx: Ctx, spec: StationSpec) {
  const d = spec.dims
  const gx = d.half - 0.2
  const { y0, y1, transom } = glazing(spec)
  const head = 0.22
  const piers = pierLines(spec)
  const edge = spec.roofEdge === 'red' ? C.fascia : C.greenOut
  for (const s of [-1, 1]) {
    const x = s * gx
    for (let i = 0; i < piers.length - 1; i++) {
      const z0 = piers[i].z + 0.18,
        z1 = piers[i + 1].z - 0.18
      if (z1 - z0 < 0.5) continue
      ctx.quad(v3(x, y0, z0), v3(x, y0, z1), v3(x, y1 - head, z1), v3(x, y1 - head, z0), C.glassDark, 'glass')
      const n = Math.max(2, Math.round((z1 - z0) / 1.25))
      for (let k = 0; k <= n; k++) {
        const z = z0 + ((z1 - z0) * k) / n
        ctx.box(x - 0.05, x + 0.05, y0, y1 - head, z - 0.035, z + 0.035, C.steelWhiteOut, 'ny py')
      }
      ctx.box(x - 0.08, x + 0.08, y0, y0 + 0.07, z0, z1, C.steelWhiteOut)
      ctx.box(x - 0.05, x + 0.05, transom - 0.035, transom + 0.035, z0, z1, C.steelWhiteOut)
      // head: white box, the roof edge colour on its outer face (Farmgate's red line)
      ctx.box(x - 0.1, x + 0.06, y1 - head, y1, z0, z1, C.steelWhiteOut)
      ctx.box(s * (gx + 0.06), s * (gx + 0.08), y1 - head + 0.03, y1 - 0.03, z0, z1, edge, 'py ny')
    }
  }
}

/**
 * Lattice truss along a platform carrying the lamps (roof-type1-interior-day/night.png, int014):
 * triangular section 0.9 m deep, Warren diagonals on both faces, verticals, downlights under the
 * bottom chord every 3.6 m. Hung from the roof steel on every arch (vault) or every 6 m (shells).
 */
export function lightingTruss(ctx: Ctx, spec: StationSpec, x: number, z0: number, z1: number) {
  const top = 6.95,
    bot = 6.05,
    w = 0.32
  for (const s of [-1, 1]) ctx.tube(v3(x + s * w, top, z0), v3(x + s * w, top, z1), 0.04, C.steelWhite, 5)
  ctx.tube(v3(x, bot, z0), v3(x, bot, z1), 0.05, C.steelWhite, 5)
  const step = 1.2
  let k = 0
  for (let z = z0; z < z1 - 1e-3; z += step, k++) {
    const za = z,
      zb = Math.min(z1, z + step)
    // Warren: the diagonals alternate, so the faces read as a row of Vs
    for (const s of [-1, 1]) ctx.tube(v3(x + s * w, top, k % 2 ? za : zb), v3(x, bot, k % 2 ? zb : za), 0.02, C.steelWhite, 4, false)
    ctx.tube(v3(x - w, top, za), v3(x + w, top, za), 0.018, C.steelWhite, 4, false)
    if (k % 3 === 0) {
      ctx.box(x - 0.14, x + 0.14, bot - 0.2, bot - 0.05, z - 0.14, z + 0.14, C.steelGrey)
      ctx.box(x - 0.11, x + 0.11, bot - 0.205, bot - 0.2, z - 0.11, z + 0.11, C.lamp)
    }
  }
  if (spec.roofType === 'shells') {
    for (let z = Math.ceil(z0 / 6) * 6; z <= z1; z += 6) ctx.tube(v3(x, top, z), v3(x, hangTop(spec, x, z), z), 0.025, C.steelGrey, 4, false)
    return
  }
  // vault: a pair of rods up to every arch (frame lines and mid-bays)
  const zs = archLines(spec).filter((z) => z >= z0 && z <= z1)
  for (const z of zs) for (const s of [-1, 1]) ctx.tube(v3(x + s * w, top, z), v3(x + s * w, hangTop(spec, x + s * w, z), z), 0.02, C.steelGrey, 4, false)
}
