// Lightweight LOD1, LOD2, and LOD3 shells for standard (non-Uttara) stations so all 15 stops
// match buildingkit's 4-level LOD pyramid:
//   LOD0 (full detail, 0..65 m on Balanced/High)
//   LOD1 (clean playable shell + rails + piers + fascia + roof curve, ~2–4k tris, 1 draw)
//   LOD2 (simplified architectural vault/box shell + pier stubs, ~600–1,200 tris, 1 draw)
//   LOD3 (distant HLOD silhouette block, ~120–250 tris, 1 draw, 0 shadows)
import { Ctx, v3 } from './geom'
import { C } from './kit'
import { frameLines, pierLines } from './structure'
import { arc, SPINE } from './roof'
import { SHELLS, shellGeom } from './roofShells'
import { entrances } from './entrance'
import type { SignAtlas } from './signs'
import type { StationSpec } from './types'

export type StandardFarLod = 1 | 2 | 3

/** Builds the curved roof sheet (outer + inner shell) matching either 'vault' or 'shells'. */
function simpleRoof(ctx: Ctx, spec: StationSpec, lod: StandardFarLod) {
  const d = spec.dims
  const isShells = spec.roofType === 'shells'
  const g = isShells ? shellGeom(spec) : null
  const L2 = d.length / 2 + (isShells ? SHELLS.overhang : 3.0)
  const E = isShells ? g!.Es : d.eave
  const yEave = isShells ? g!.ys : d.yEave
  const yCrest = isShells ? SHELLS.yCrown : d.yCrest
  const yAt = isShells ? (x: number) => g!.base(x) : arc(spec)
  const segs = lod === 1 ? 10 : lod === 2 ? 6 : 4
  const fasciaStyle = isShells ? C.shoeGreen : spec.roofEdge === 'green' ? C.greenOut : C.fascia

  if (lod === 3) {
    // Ultra-low extruded roof block matching crest/eave silhouette.
    const yMid = (yEave + yCrest) * 0.5
    const roofStyle = isShells ? C.shellGreen : C.roof
    ctx.box(-E, E, yEave - (isShells ? 0.1 : 0.5), yMid + 0.6, -L2, L2, roofStyle, 'ny')
    ctx.box(-E * 0.62, E * 0.62, yMid + 0.5, yCrest, -L2, L2, isShells ? C.shellRed : C.roof, 'ny')
    for (const s of [-1, 1]) ctx.box(s * (E - 0.05), s * (E + 0.14), yEave - 0.6, yEave + 0.12, -L2, L2, fasciaStyle)
    for (const e of [-1, 1]) ctx.box(-E - 0.1, E + 0.1, yEave - 0.6, yEave + 0.12, e * L2, e * (L2 + 0.14), fasciaStyle)
    return
  }

  // Curved vault strip (top faces +Y: +E -> -E; underside faces -Y: -E -> +E; see geom.ts prism).
  const top: [number, number][] = []
  const bot: [number, number][] = []
  for (let i = 0; i <= segs; i++) {
    const x = E - (2 * E * i) / segs
    const y = yAt(x)
    top.push([x, y])
    bot.push([x, y - 0.22])
  }
  if (isShells) {
    // Preserve alternating green/red corrugated shell stripes across the bays.
    const frames = frameLines(spec)
    const step = lod === 1 ? 1 : 2
    for (let k = 0; k < frames.length; k += step) {
      const z0 = k === 0 ? -L2 : (frames[k - 1] + frames[k]) * 0.5
      const zEndIdx = Math.min(frames.length - 1, k + step - 1)
      const z1 = zEndIdx === frames.length - 1 ? L2 : (frames[zEndIdx] + frames[zEndIdx + 1]) * 0.5
      const mat = k % 2 === 0 ? C.shellGreen : C.shellRed
      ctx.prism(top, z0, z1, mat, { smooth: true, open: true, swapUV: true })
    }
  } else {
    ctx.prism(top, -L2, L2, C.roof, { smooth: true, open: true, swapUV: true })
  }
  ctx.prism([...bot].reverse(), -L2, L2, C.roofUnder, { smooth: true, open: true, swapUV: true })
  // Eave & gable fascia bands keep the exact Dhaka Metro red/green signature silhouette.
  for (const s of [-1, 1]) {
    ctx.box(s * (E - 0.05), s * (E + 0.14), yEave - 0.6, yEave + 0.12, -L2, L2, fasciaStyle)
  }
  for (const e of [-1, 1]) {
    const band: [number, number][] = [
      ...top.map(([x, y]) => [x, y + 0.12] as [number, number]).reverse(),
      ...bot.map(([x, y]) => [x, y - 0.4] as [number, number]),
    ]
    ctx.prism(band, e * L2, e * (L2 + 0.14), fasciaStyle)
  }
  // Vault ridge cap silhouette.
  if (!isShells) {
    const yr = yAt(SPINE)
    ctx.box(-SPINE - 0.2, SPINE + 0.2, yr + 0.48, yr + 0.72, -L2 + 0.5, L2 - 0.5, C.roofCap, 'ny')
  }
}

/** Main structural frame: piers, soffit, deck, facade walls, and open-arch columns. */
function simpleBody(ctx: Ctx, spec: StationSpec, lod: StandardFarLod) {
  const d = spec.dims
  const isShells = spec.roofType === 'shells'
  const L2 = d.length / 2
  const H = d.half

  // Concourse box + soffit slab.
  ctx.box(-H, H, d.ySoffit, d.yDeckBottom, -L2, L2, C.concrete, 'py')
  // Side facade brick/concrete massing (matches real station height & warm brick tone).
  for (const s of [-1, 1]) {
    ctx.box(s * (H - 0.4), s * H, d.ySoffit, d.yConcourse + 0.1, -L2, L2, C.concrete)
    ctx.box(s * (H - 0.36), s * (H - 0.04), d.yConcourse + 0.1, d.yPlatform, -L2, L2, C.brick)
    // Concrete parapet band along platform level (always visible from exterior & interior).
    ctx.box(s * (H - 0.35), s * (H + 0.06), d.yPlatform, d.yPlatform + 1.15, -L2, L2, C.concrete)
    if (lod <= 2) {
      // Dark glazing ribbon band so windows read cleanly without 3D mullions.
      ctx.box(s * (H - 0.02), s * (H + 0.02), d.yConcourse + 0.7, d.yConcourse + 2.3, -L2 + 1.5, L2 - 1.5, C.window)
    }
  }
  // End parapet beams.
  for (const e of [-1, 1]) {
    ctx.box(-H, H, d.yDeckBottom, d.yDeck, e * L2 - 0.3, e * L2 + 0.3, C.concrete)
  }

  // Main deck slab.
  ctx.box(-H, H, d.yDeckBottom, d.yDeck, -L2, L2, C.concrete, 'py')

  // Piers under the station (fewer on far LODs).
  const piers = pierLines(spec)
  const step = lod === 1 ? 1 : lod === 2 ? 2 : 4
  for (let i = 0; i < piers.length; i += step) {
    const pz = piers[i].z
    for (const s of [-1, 1]) {
      const x = s * (H - 1.1)
      ctx.box(x - 0.55, x + 0.55, d.yGround, d.ySoffit, pz - 0.55, pz + 0.55, C.concrete, 'ny')
    }
  }

  // Open-sided roof support columns along the platform eaves on LOD1/LOD2.
  if (lod <= 2) {
    const colStep = lod === 1 ? 1 : 2
    const yTop = isShells ? shellGeom(spec).ys + 0.05 : d.yEave + 0.02
    const yAt = isShells ? (x: number) => shellGeom(spec).base(x) : arc(spec)
    for (let i = 0; i < piers.length; i += colStep) {
      const pz = piers[i].z
      for (const s of [-1, 1]) {
        const cx = s * (H - 0.25)
        ctx.tube(v3(cx, d.yPlatform + 1.1, pz), v3(cx, yTop, pz), 0.16, C.steelWhite, 4, false)
        if (lod === 1 && !isShells) {
          // Diagonal brace anchored from column straight into the vault underside.
          const bx = s * (H - 2.3)
          ctx.tube(v3(cx, d.yEave - 1.8, pz), v3(bx, yAt(bx) - 0.22, pz), 0.11, C.steelWhite, 4, false)
        }
      }
    }
  }
  // Roof cross-arches on LOD1 hugging the underside cleanly so nothing floats.
  if (lod === 1) {
    const yAt = isShells ? (x: number) => shellGeom(spec).base(x) : arc(spec)
    const E = isShells ? shellGeom(spec).Es - 0.08 : d.eave - 0.28
    const nSeg = isShells ? 10 : 8
    for (let i = 0; i < piers.length; i += 2) {
      const pz = piers[i].z
      const pts = Array.from({ length: nSeg + 1 }, (_, k) => {
        const x = -E + (2 * E * k) / nSeg
        return v3(x, yAt(x) - 0.30, pz)
      })
      ctx.pipe(pts, 0.16, isShells ? C.rib : C.steelWhite, 4, false)
    }
  }
}

/** Playable platforms, yellow warning strips, and steel rails on LOD1 (trackbeds only on LOD2). */
function simplePlatforms(ctx: Ctx, spec: StationSpec, lod: StandardFarLod) {
  if (lod === 3) return
  const d = spec.dims
  const L2 = d.length / 2
  for (const p of spec.platforms) {
    ctx.box(p.x0, p.x1, d.yDeck, d.yPlatform, -L2 + 0.3, L2 - 0.3, C.floor, 'ny')
    if (lod === 1) {
      for (const edge of p.edges) {
        const ex = edge > 0 ? p.x1 - 0.45 : p.x0 + 0.45
        ctx.box(ex - 0.16, ex + 0.16, d.yPlatform, d.yPlatform + 0.008, -L2 + 0.5, L2 - 0.5, C.tactile, 'ny')
      }
    }
  }
  for (const t of spec.tracks) {
    ctx.box(t - 0.9, t + 0.9, d.yDeck, -0.27, -L2, L2, C.trackBed, 'ny')
    if (lod === 1) {
      for (const s of [-1, 1]) {
        ctx.box(t + s * 0.7175 - 0.04, t + s * 0.7175 + 0.04, -0.27, 0.01, -L2, L2, C.railSteel, 'ny')
      }
    }
  }
}

/**
 * Generates one merged far level ('station_LOD1', 'station_LOD2', or 'station_LOD3') for any
 * standard station (vault or shells, side or island).
 */
export function buildStandardStationLod(
  ctx: Ctx,
  spec: StationSpec,
  atlas: SignAtlas,
  lod: StandardFarLod,
) {
  ctx.group = 'station_LOD' + lod
  simpleBody(ctx, spec, lod)
  simpleRoof(ctx, spec, lod)
  simplePlatforms(ctx, spec, lod)
  if (lod <= 2) {
    entrances(ctx, spec, atlas, lod as 1 | 2, 'station_LOD' + lod)
  }
}
