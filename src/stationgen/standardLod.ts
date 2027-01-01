// Faithful LOD1, LOD2, and LOD3 shells for standard (non-Uttara) stations matching buildingkit's
// 4-level LOD pyramid:
//   LOD0 (full detail)
//   LOD1 (preserves core visual identity: vault skylight / shell crown vents & diagrid, brick
//         parapet, platform screen doors, benches, clocks, LED boards, roundels, end rooms, rails)
//   LOD2 (simplified architectural vault/shell + piers + platforms/trackbeds + entrances LOD2)
//   LOD3 (distant HLOD silhouette block, 0 shadows)
import { Ctx, v3 } from './geom'
import { C } from './kit'
import { frameLines, pierLines } from './structure'
import { arc, RIDGE, SPINE } from './roof'
import { SHELLS, shellGeom, VENT, ventCentres } from './roofShells'
import { entrances } from './entrance'
import type { SignAtlas } from './signs'
import type { StationSpec } from './types'

export type StandardFarLod = 1 | 2 | 3

const LED_Y = 3.55
const CLOCK_Y = 3.4

function ptsAcross(x0: number, x1: number, yAt: (x: number) => number, off: number, segs: number): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i <= segs; i++) {
    const x = x0 + ((x1 - x0) * i) / segs
    out.push([x, yAt(x) + off])
  }
  return out
}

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
    // Ultra-low extruded roof block matching crest/eave silhouette & primary color.
    const yMid = (yEave + yCrest) * 0.5
    ctx.box(-E, E, yEave - (isShells ? 0.1 : 0.5), yMid + 0.6, -L2, L2, isShells ? C.shellGreen : C.roof, 'ny')
    ctx.box(-E * 0.62, E * 0.62, yMid + 0.5, yCrest, -L2, L2, isShells ? C.shellRed : C.roof, 'ny')
    for (const s of [-1, 1]) ctx.box(s * (E - 0.05), s * (E + 0.14), yEave - 0.6, yEave + 0.12, -L2, L2, fasciaStyle)
    for (const e of [-1, 1]) ctx.box(-E - 0.1, E + 0.1, yEave - 0.6, yEave + 0.12, e * L2, e * (L2 + 0.14), fasciaStyle)
    return
  }

  if (isShells) {
    // Preserve alternating green/red corrugated shell stripes across the bays.
    const top = ptsAcross(E, -E, yAt, 0, segs)
    const bot = ptsAcross(-E, E, yAt, -0.22, segs)
    const frames = frameLines(spec)
    const step = lod === 1 ? 1 : 2
    for (let k = 0; k < frames.length; k += step) {
      const z0 = k === 0 ? -L2 : (frames[k - 1] + frames[k]) * 0.5
      const zEndIdx = Math.min(frames.length - 1, k + step - 1)
      const z1 = zEndIdx === frames.length - 1 ? L2 : (frames[zEndIdx] + frames[zEndIdx + 1]) * 0.5
      const mat = k % 2 === 0 ? C.shellGreen : C.shellRed
      ctx.prism(top, z0, z1, mat, { smooth: true, open: true, swapUV: true })
    }
    ctx.prism(bot, -L2, L2, C.roofUnder, { smooth: true, open: true, swapUV: true })

    // LOD1: diamond crown vents conforming to the curved vault roof, matching LOD0 daylight openings.
    if (lod === 1) {
      const vx = VENT.halfX
      const vl = d.bay * 0.9
      for (const zv of ventCentres(spec)) {
        const yC = yAt(0) - 0.16
        const yM = yAt(vx * 0.5) - 0.16
        const yX = yAt(vx) - 0.16
        const pN = v3(0, yC, zv - vl)
        const pS = v3(0, yC, zv + vl)
        const pNE = v3(vx * 0.5, yM, zv - vl * 0.5)
        const pE = v3(vx, yX, zv)
        const pSE = v3(vx * 0.5, yM, zv + vl * 0.5)
        const pNW = v3(-vx * 0.5, yM, zv - vl * 0.5)
        const pW = v3(-vx, yX, zv)
        const pSW = v3(-vx * 0.5, yM, zv + vl * 0.5)
        // Curved underside skylight strips (faces -Y).
        ctx.quad(pN, pNE, pSE, pS, C.skylight)
        ctx.poly([pNE, pE, pSE], C.skylight)
        ctx.quad(pN, pS, pSW, pNW, C.skylight)
        ctx.poly([pNW, pSW, pW], C.skylight)
        // Raised off-white vent panel visible from above (faces +Y).
        const lift = 0.42
        const tN = v3(0, yC + lift, zv - vl)
        const tS = v3(0, yC + lift, zv + vl)
        const tNE = v3(vx * 0.5, yM + lift, zv - vl * 0.5)
        const tE = v3(vx, yX + lift, zv)
        const tSE = v3(vx * 0.5, yM + lift, zv + vl * 0.5)
        const tNW = v3(-vx * 0.5, yM + lift, zv - vl * 0.5)
        const tW = v3(-vx, yX + lift, zv)
        const tSW = v3(-vx * 0.5, yM + lift, zv + vl * 0.5)
        ctx.quad(tN, tS, tSE, tNE, C.ventPanel)
        ctx.poly([tNE, tSE, tE], C.ventPanel)
        ctx.quad(tN, tNW, tSW, tS, C.ventPanel)
        ctx.poly([tNW, tW, tSW], C.ventPanel)
      }
    }

    // Eave & gable fascia bands (top is +E->-E, bot is -E->+E: forms a thin rim, not a filled bowtie).
    for (const s of [-1, 1]) ctx.box(s * (E - 0.05), s * (E + 0.14), yEave - 0.6, yEave + 0.12, -L2, L2, fasciaStyle)
    for (const e of [-1, 1]) {
      const band: [number, number][] = [
        ...top.map(([x, y]) => [x, y + 0.12] as [number, number]),
        ...bot.map(([x, y]) => [x, y - 0.4] as [number, number]),
      ]
      ctx.prism(band, e * L2, e * (L2 + 0.14), fasciaStyle)
    }
    return
  }

  // Vault roof: split either side of SPINE on LOD1 so the bright daylight skylight slot matches LOD0.
  if (lod === 1) {
    const halfSegs = Math.max(5, Math.ceil(segs / 2))
    for (const s of [-1, 1]) {
      const a = s * SPINE
      const b = s * E
      const topHalf = ptsAcross(Math.max(a, b), Math.min(a, b), yAt, 0, halfSegs)
      const botHalf = ptsAcross(Math.min(a, b), Math.max(a, b), yAt, -0.2, halfSegs)
      ctx.prism(topHalf, -L2, L2, C.roof, { smooth: true, open: true, swapUV: true })
      ctx.prism(botHalf, -L2, L2, C.roofUnder, { smooth: true, open: true, swapUV: true })
    }
    // Raised ridge cap + bright daylight skylight underside across the central opening.
    const { top: cT, under: cU, edge: cE } = RIDGE
    const LC = L2 + 0.6
    const capTop = ptsAcross(SPINE + cE, -SPINE - cE, yAt, cT, 4)
    const capUnder = ptsAcross(-SPINE - cE, SPINE + cE, yAt, cU, 4)
    ctx.prism(capTop, -LC, LC, C.roofCap, { smooth: true, open: true, swapUV: true })
    ctx.prism(capUnder, -LC, LC, C.skylight, { smooth: true, open: true, swapUV: true })
    // Steel side mullions under the skylight slot so daylight reads framed, not a floating plane.
    for (const x of [-1.8, 0, 1.8]) {
      ctx.box(x - 0.04, x + 0.04, yAt(x) + cU - 0.07, yAt(x) + cU, -LC, LC, C.steelGrey, 'py')
    }
  } else {
    const top = ptsAcross(E, -E, yAt, 0, segs)
    const bot = ptsAcross(-E, E, yAt, -0.22, segs)
    ctx.prism(top, -L2, L2, C.roof, { smooth: true, open: true, swapUV: true })
    ctx.prism(bot, -L2, L2, C.roofUnder, { smooth: true, open: true, swapUV: true })
    const yr = yAt(SPINE)
    ctx.box(-SPINE - 0.2, SPINE + 0.2, yr + 0.48, yr + 0.72, -L2 + 0.5, L2 - 0.5, C.roofCap, 'ny')
  }

  // Eave & gable fascia bands keep the exact Dhaka Metro red/green signature silhouette (thin rim).
  for (const s of [-1, 1]) ctx.box(s * (E - 0.05), s * (E + 0.14), yEave - 0.6, yEave + 0.12, -L2, L2, fasciaStyle)
  const fullTop = ptsAcross(E, -E, yAt, 0, segs)
  const fullBot = ptsAcross(-E, E, yAt, -0.22, segs)
  for (const e of [-1, 1]) {
    const band: [number, number][] = [
      ...fullTop.map(([x, y]) => [x, y + 0.12] as [number, number]),
      ...fullBot.map(([x, y]) => [x, y - 0.4] as [number, number]),
    ]
    ctx.prism(band, e * L2, e * (L2 + 0.14), fasciaStyle)
  }
}

/** Main structural frame: piers, soffit, deck, brick facade walls, open-arch columns & diagrid. */
function simpleBody(ctx: Ctx, spec: StationSpec, lod: StandardFarLod) {
  const d = spec.dims
  const isShells = spec.roofType === 'shells'
  const L2 = d.length / 2
  const H = d.half

  // Concourse box + soffit slab.
  ctx.box(-H, H, d.ySoffit, d.yDeckBottom, -L2, L2, C.concrete, 'py')
  // Side facade brick/concrete massing (warm brick tone visible inside & outside).
  for (const s of [-1, 1]) {
    ctx.box(s * (H - 0.4), s * H, d.ySoffit, d.yConcourse + 0.1, -L2, L2, C.concrete)
    ctx.box(s * (H - 0.36), s * (H - 0.04), d.yConcourse + 0.1, d.yPlatform, -L2, L2, C.brick)
    // Concrete base parapet + inner brick band matching LOD0 platform perimeter walls.
    ctx.box(s * (H - 0.35), s * (H + 0.06), d.yPlatform, d.yPlatform + 0.35, -L2, L2, C.concrete)
    ctx.box(s * (H - 0.32), s * (H + 0.02), d.yPlatform + 0.35, d.yPlatform + 1.12, -L2, L2, C.brick)
    ctx.box(s * (H - 0.36), s * (H + 0.08), d.yPlatform + 1.12, d.yPlatform + 1.24, -L2, L2, C.concrete)
    if (lod === 1 && !isShells) {
      // Top concrete rail + subtle glass balustrade ribbon on open-sided vault stations.
      ctx.box(s * (H - 0.24), s * (H - 0.12), d.yPlatform + 2.35, d.yPlatform + 2.52, -L2 + 0.6, L2 - 0.6, C.steelWhite)
      ctx.quad(
        v3(s * (H - 0.18), d.yPlatform + 1.24, -L2 + 0.6),
        v3(s * (H - 0.18), d.yPlatform + 1.24, L2 - 0.6),
        v3(s * (H - 0.18), d.yPlatform + 2.35, L2 - 0.6),
        v3(s * (H - 0.18), d.yPlatform + 2.35, -L2 + 0.6),
        C.glass,
        'glass',
      )
    }
    if (lod <= 2) {
      // Dark glazing ribbon band so concourse windows read cleanly without 3D mullions.
      ctx.box(s * (H - 0.02), s * (H + 0.02), d.yConcourse + 0.7, d.yConcourse + 2.3, -L2 + 1.5, L2 - 1.5, C.window)
    }
  }
  // End parapet beams.
  for (const e of [-1, 1]) ctx.box(-H, H, d.yDeckBottom, d.yDeck, e * L2 - 0.3, e * L2 + 0.3, C.concrete)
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
        ctx.tube(v3(cx, d.yPlatform + 1.15, pz), v3(cx, yTop, pz), 0.16, C.steelWhite, 4, false)
        if (lod === 1 && !isShells) {
          const bx = s * (H - 2.3)
          ctx.tube(v3(cx, d.yEave - 1.8, pz), v3(bx, yAt(bx) - 0.22, pz), 0.11, C.steelWhite, 4, false)
        }
      }
    }
  }

  // Roof cross-arches (and simplified cream diagrid diagonals on 'shells') on LOD1.
  if (lod === 1) {
    const yAt = isShells ? (x: number) => shellGeom(spec).base(x) : arc(spec)
    const E = isShells ? shellGeom(spec).Es - 0.08 : d.eave - 0.28
    const nSeg = isShells ? 10 : 8
    const ribStyle = isShells ? C.rib : C.steelWhite
    for (let i = 0; i < piers.length; i += 2) {
      const pz = piers[i].z
      const pts = Array.from({ length: nSeg + 1 }, (_, k) => {
        const x = -E + (2 * E * k) / nSeg
        return v3(x, yAt(x) - 0.28, pz)
      })
      ctx.pipe(pts, 0.16, ribStyle, 4, false)
    }
    if (isShells) {
      // Simplified diagonal diagrid ribs between bay lines — key interior identity of shells stations.
      for (let i = 0; i + 2 < piers.length; i += 2) {
        const z0 = piers[i].z
        const z1 = piers[i + 2].z
        for (const s of [-1, 1]) {
          for (const [xa, xb] of [
            [s * (E - 0.4), s * 6.0],
            [s * 6.0, 0],
          ]) {
            const ya = yAt(xa) - 0.28
            const yb = yAt(xb) - 0.28
            ctx.tube(v3(xa, ya, z0), v3(xb, yb, z1), 0.13, C.rib, 4, false)
            ctx.tube(v3(xb, yb, z0), v3(xa, ya, z1), 0.13, C.rib, 4, false)
          }
        }
      }
    }
  }
}

/** Playable platforms, screen doors, tactile strips, steel rails, and core furniture on LOD1. */
function simplePlatforms(ctx: Ctx, spec: StationSpec, atlas: SignAtlas, lod: StandardFarLod) {
  if (lod === 3) return
  const d = spec.dims
  const L2 = d.length / 2
  const P = d.platformHalf
  const yP = d.yPlatform
  const isShells = spec.roofType === 'shells'
  const yAt = isShells ? (x: number) => shellGeom(spec).base(x) : arc(spec)

  for (const p of spec.platforms) {
    ctx.box(p.x0, p.x1, d.yDeck, yP, -L2 + 0.3, L2 - 0.3, C.floor, 'ny')
    if (lod !== 1) continue

    const xc = (p.x0 + p.x1) / 2
    for (const e of p.edges) {
      const xe = e > 0 ? p.x1 : p.x0
      // Stone coping + yellow tactile warning strip.
      const sx0 = Math.min(xe, xe - e * 0.32)
      const sx1 = Math.max(xe, xe - e * 0.32)
      ctx.box(sx0, sx1, yP, yP + 0.004, -P, P, C.stone, 'ny')
      const tx0 = Math.min(xe - e * 0.5, xe - e * 1.1)
      const tx1 = Math.max(xe - e * 0.5, xe - e * 1.1)
      ctx.box(tx0, tx1, yP, yP + 0.008, -P + 0.5, P - 0.5, C.tactile, 'ny')

      // Simplified continuous platform screen doors (stainless base/frame + dark glass band).
      const xf = xe - e * 0.1
      const xb = xe - e * 0.24
      const px0 = Math.min(xf, xb)
      const px1 = Math.max(xf, xb)
      ctx.box(px0, px1, yP, yP + 0.36, -P, P, C.stainless, 'ny')
      ctx.box(px0 - 0.02, px1 + 0.02, yP + 1.44, yP + 1.56, -P, P, C.stainless)
      const gx = (px0 + px1) * 0.5
      ctx.quad(v3(gx, yP + 0.36, -P), v3(gx, yP + 0.36, P), v3(gx, yP + 1.44, P), v3(gx, yP + 1.44, -P), C.glassDark, 'glass')
      // Door posts every ~12 m for rhythmic perspective matching LOD0.
      for (let z = -P + 4; z <= P - 4; z += 12) {
        ctx.box(px0 - 0.03, px1 + 0.03, yP + 0.36, yP + 1.62, z - 0.18, z + 0.18, C.stainless, 'ny')
        ctx.box(gx - 0.04, gx + 0.04, yP + 1.62, yP + 1.7, z - 0.04, z + 0.04, C.lamp, 'ny')
      }

      // Thin lighting rail beam above the waiting line + LED departure boards + hanging clocks.
      const lx = xe - e * 1.3
      const railY = yP + 4.35
      ctx.box(lx - 0.08, lx + 0.08, railY, railY + 0.14, -P, P, C.steelGrey)
      for (const z of [-46, -14, 18, 50]) {
        const yLed = yP + LED_Y
        ctx.box(lx - 0.72, lx + 0.72, yLed - 0.24, yLed + 0.24, z - 0.1, z + 0.1, C.dark)
        ctx.card(lx, yLed, z + 0.105, 1.36, 0.4, (e > 0) === (spec.kind === 'island') ? atlas.rect.ledNorth : atlas.rect.ledSouth, C.signWhite, 'glow')
        ctx.card(lx, yLed, z - 0.105, 1.36, 0.4, (e > 0) === (spec.kind === 'island') ? atlas.rect.ledSouth : atlas.rect.ledNorth, C.signWhite, 'glow', true)
        ctx.tube(v3(lx, yLed + 0.24, z), v3(lx, railY, z), 0.025, C.steelGrey, 4, false)
      }
      if (spec.kind !== 'island') {
        for (const z of [-30, 30]) {
          const yc = yP + CLOCK_Y
          ctx.tube(v3(lx, yc + 0.3, z), v3(lx, railY, z), 0.025, C.steelGrey, 4, false)
          ctx.disc(lx, yc, z + 0.06, 0.3, atlas.rect.clock, C.signWhite)
          ctx.disc(lx, yc, z - 0.06, 0.3, atlas.rect.clock, C.signWhite, 'sign', 12, true)
        }
      }
    }

    // Island clocks hung from the centre roof curve.
    if (spec.kind === 'island') {
      for (const z of [-30, 30]) {
        const yc = yP + CLOCK_Y
        ctx.tube(v3(xc, yc + 0.3, z), v3(xc, yAt(xc) - 0.28, z), 0.025, C.steelGrey, 4, false)
        ctx.disc(xc, yc, z + 0.06, 0.3, atlas.rect.clock, C.signWhite)
        ctx.disc(xc, yc, z - 0.06, 0.3, atlas.rect.clock, C.signWhite, 'sign', 12, true)
      }
    }

    // Core benches (simple seat + 2 legs) & roundel station signs at LOD0 positions.
    const towardTrack = p.edges[0]
    const bx = spec.kind === 'island' ? xc : xc - towardTrack * 0.9
    for (let z = -56; z <= 56; z += 16) {
      ctx.box(bx - 0.26, bx + 0.26, yP + 0.4, yP + 0.48, z - 0.95, z + 0.95, C.dark, 'ny')
      ctx.box(bx - 0.22, bx + 0.22, yP, yP + 0.4, z - 0.78, z - 0.68, C.steelGrey, 'ny')
      ctx.box(bx - 0.22, bx + 0.22, yP, yP + 0.4, z + 0.68, z + 0.78, C.steelGrey, 'ny')
    }
    for (const z of [-50, -34, 34, 50]) {
      ctx.tube(v3(xc, yP, z), v3(xc, yP + 2.45, z), 0.055, C.signPost, 4, false)
      ctx.box(xc - 0.04, xc + 0.04, yP + 1.85, yP + 2.55, z - 0.46, z + 0.46, C.signRing)
      ctx.push().translate(xc + 0.05, yP + 2.2, z).rotateY(Math.PI / 2)
      ctx.card(0, 0, 0, 0.86, 0.62, atlas.rect.roundel, C.signWhite)
      ctx.pop()
      ctx.push().translate(xc - 0.05, yP + 2.2, z).rotateY(-Math.PI / 2)
      ctx.card(0, 0, 0, 0.86, 0.62, atlas.rect.roundel, C.signWhite)
      ctx.pop()
    }

    // End service rooms closing the ends of each platform just like LOD0.
    const rx0 = p.x0 + (p.edges.includes(-1) ? 1.2 : 0.1)
    const rx1 = p.x1 - (p.edges.includes(1) ? 1.2 : 0.1)
    ctx.box(rx0, rx1, yP, yP + 2.9, -L2 + 0.5, -P - 1.0, C.concreteDark, 'ny')
    ctx.box(rx0, rx1, yP, yP + 2.9, P + 1.0, L2 - 0.5, C.concreteDark, 'ny')
  }

  // Trackbeds & steel rails.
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
  simplePlatforms(ctx, spec, atlas, lod)
  if (lod <= 2) {
    entrances(ctx, spec, atlas, lod as 1 | 2, 'station_LOD' + lod)
  }
}
