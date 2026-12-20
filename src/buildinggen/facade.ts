// Facade assembler: turns a footprint polygon + family + floors + seed into merged building geometry.
// One wall panel per edge per floor carries all openings (real recesses with reveals); modules from
// parts.ts fill them. Baked vertex AO: ground contact, reveal depth, opening-edge darkening and
// soft occlusion around slabs, awnings, parapets and rooftops.
import * as T from 'three'
import { cloneStyle, Frame, makeStyle, MeshBuilder, PART, type Style } from './geom'

type Op = { u0: number; u1: number; v0: number; v1: number }
import * as K from './parts'
import type { Detail, Kit } from './parts'
import { FAMILIES, type BuildingSpec, type Family, type FamilyId, type FootprintPoint, type LodGeometry } from './types'
import { Rng, hashSeed } from './rng'

const col = (hex: string) => new T.Color(hex)
const shade = (c: T.Color, k: number) => c.clone().multiplyScalar(k)

/** The value a building weathers by. Uses the 16 bits the far box carries, so every LOD agrees. */
const buildingSeed = (seed: number) => ((seed & 0xffff) % 997) / 17

interface Edge {
  a: FootprintPoint
  b: FootprintPoint
  L: number
  nx: number
  nz: number
  front: boolean
}

interface Dims {
  floors: number
  groundH: number
  upperH: number
  roofY: number
  bayW: number
}

interface Pal {
  wall: T.Color
  wall2: T.Color
  trim: T.Color
  accent: T.Color
  accent2: T.Color
  accent3: T.Color
  shutter: T.Color
  grille: T.Color
  tank: T.Color
  concrete: T.Color
  plinth: T.Color
  metal: T.Color
  leaves: T.Color
  mullion: T.Color
}

interface Ctx {
  kit: Kit
  fam: Family
  dims: Dims
  pal: Pal
  type: FamilyId
  seed: number
  frontEdge: number
  edgeCount: number
  serviceEdge: number
  blankEdge: number
  rng: Rng
}

function normaliseFootprint(pts: FootprintPoint[]): FootprintPoint[] {
  const out: FootprintPoint[] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.05) out.push({ x: p.x, z: p.z })
  }
  while (out.length > 1 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].z - out[out.length - 1].z) < 0.05) out.pop()
  let area = 0
  for (let i = 0; i < out.length; i++) {
    const a = out[i],
      b = out[(i + 1) % out.length]
    area += a.x * b.z - b.x * a.z
  }
  if (!Number.isFinite(area) || Math.abs(area) < 1e-6) throw new RangeError('Expected a simple footprint with nonzero area')
  if (area < 0) out.reverse()
  return out
}

function insidePoly(poly: FootprintPoint[], x: number, z: number, margin: number): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j]
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside
  }
  if (!inside) return false
  // margin: check distance to every edge
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length]
    const dx = b.x - a.x,
      dz = b.z - a.z
    const L = Math.hypot(dx, dz) || 1
    const t = T.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / (L * L), 0, 1)
    const d = Math.hypot(x - a.x - t * dx, z - a.z - t * dz)
    if (d < margin) return false
  }
  return true
}

function pickPalette(fam: Family, rng: Rng): Pal {
  const pick2 = (): [T.Color, T.Color] => {
    const a = rng.pick(fam.accents)
    let b = rng.pick(fam.accents)
    for (let i = 0; i < 4 && b === a; i++) b = rng.pick(fam.accents)
    return [col(a), col(b)]
  }
  const [accent, accent2] = pick2()
  const accent3 = col(rng.pick(fam.accents))
  const wall = col(rng.pick(fam.walls))
  // slight per-building colour drift
  const k = 0.94 + rng.next() * 0.12
  wall.multiplyScalar(k)
  return {
    wall,
    wall2: shade(wall, 0.88),
    trim: col(rng.pick(fam.trims)),
    accent,
    accent2,
    accent3,
    shutter: col(rng.pick(fam.shutters)),
    grille: col(rng.pick(fam.grilles.length ? fam.grilles : ['#2a2d30'])),
    tank: col(rng.pick(fam.tanks.length ? fam.tanks : ['#e0e0dc'])),
    concrete: col('#9c9992'),
    plinth: col('#7c7973'),
    metal: col('#8d9194'),
    leaves: col(rng.pick(['#2f5a3a', '#3c6b45', '#5a5a52'])),
    mullion: shade(col(rng.pick(fam.trims)), 0.82),
  }
}

// ---------------------------------------------------------------- helpers

function emitPanel(kit: Kit, f: Frame, L: number, v0: number, v1: number, ops: Op[], thickness: number, style: Style, revealAO?: number): void {
  style = cloneStyle(style, { seed: buildingSeed(kit.seed) })
  const sub = new Frame(f.toWorld(0, v0, 0), f.right, f.up, f.n)
  kit.mb.frame = sub
  kit.cut.frame = sub
  if (kit.detail === 'mid') {
    kit.mb.polyLocal([0, 0, 0, L, 0, 0, L, v1 - v0, 0, 0, v1 - v0, 0], [0, 0, 1], 0, 1, style)
  } else {
    kit.mb.panel(L, v1 - v0, ops.map((o) => ({ x0: o.u0, x1: o.u1, y0: o.v0 - v0, y1: o.v1 - v0 })), { thickness, revealAO }, style)
  }
  kit.mb.frame = f
  kit.cut.frame = f
}

function slabBand(kit: Kit, L: number, v: number, h: number, deep: number, s: Style): void {
  K.addLedge(kit, 0, L, v, h, deep, s)
}

// ---------------------------------------------------------------- per-family edge builders

function edgeShopStrip(ctx: Ctx, f: Frame, e: Edge, er: Rng): void {
  const { kit, dims, pal } = ctx
  const L = e.L
  const h = dims.groundH
  if (!e.front) {
    emitPanel(kit, f, L, 0, h, [], 0.16, makeStyle(0xc3bdb1, PART.tin))
    for (const y of [0.12, h - 0.1]) K.addLedge(kit, 0, L, y, 0.08, 0.06, makeStyle(pal.trim, PART.metal))
    for (let u = 0.07; u < L; u += 2.6) K.addColumn(kit, u, 0, h, 0.08, 0.1, makeStyle(pal.trim, PART.metal))
    return
  }
  const nBays = Math.max(1, Math.min(12, Math.round(L / dims.bayW)))
  const bw = L / nBays
  const concreteS = makeStyle(pal.concrete, PART.concrete, 0.95)
  const postS = makeStyle(shade(pal.concrete, 0.96), PART.concrete, 1)
  const ops: Op[] = []
  const bays: { b0: number; b1: number; u0: number; u1: number; v0: number; v1: number; kind: K.ShopfrontOpts['kind'] }[] = []
  for (let b = 0; b < nBays; b++) {
    const b0 = b * bw,
      b1 = b0 + bw
    const u0 = b0 + (b === 0 ? 0.18 : 0.1),
      u1 = b1 - (b === nBays - 1 ? 0.18 : 0.1)
    const v0 = 0.14,
      v1 = Math.min(h - 0.78, 2.62)
    const r = er.next()
    const kind: K.ShopfrontOpts['kind'] = r < 0.44 ? 'open' : r < 0.74 ? 'shutter' : r < 0.88 ? 'gate' : 'shutter'
    ops.push({ u0, u1, v0, v1 })
    bays.push({ b0, b1, u0, u1, v0, v1, kind })
  }
  emitPanel(kit, f, L, 0, h, ops, 0.22, makeStyle(pal.wall, PART.plaster, 0.95), 0.56)
  const trimS = makeStyle(pal.trim, PART.trim, 1)
  for (const b of bays) {
    K.addShopBay(kit, { u0: b.u0, u1: b.u1, v0: b.v0, v1: b.v1, seed: er.next() * 100, kind: b.kind, frame: trimS, shutter: b.kind === 'gate' ? pal.grille : pal.shutter, counter: false })
    // signboard above every bay (0.65-1.0 high)
    const boardH = Math.min(0.92, h - b.v1 - 0.16)
    const accent = er.pick([pal.accent, pal.accent2, pal.accent3])
    const strip = er.chance(0.6) ? shade(accent, 1.3) : null
    K.addSign(kit, { u0: b.b0 + 0.06, u1: b.b1 - 0.06, v0: b.v1 + 0.06, v1: b.v1 + 0.06 + boardH, colour: accent, seed: er.next() * 50, depth: 0.1, strip, frame: er.chance(0.5) ? pal.trim : undefined })
    // awning over some bays
    if (b.kind === 'open' || er.chance(0.55)) {
      const ac = er.chance(0.7) ? col('#285198') : er.pick([pal.accent, pal.accent2, pal.grille])
      K.addAwning(kit, { u0: b.b0 + 0.12, u1: b.b1 - 0.12, vTop: b.v1 + 0.05, drop: 0.26, proj: 0.9, colour: ac, part: PART.tin, seed: er.next() * 40, valance: 0.17 })
    }
  }
  // real posts at bay boundaries (0.16 wide)
  for (let b = 0; b <= nBays; b++) {
    const u = Math.max(0.08, Math.min(L - 0.08, b * bw))
    K.addColumn(kit, u, 0, h, 0.16, 0.2, postS)
  }
  // slim top slab edge / fascia cap
  if (kit.detail === 'near') kit.mb.chamferBox(L / 2, h - 0.07, 0.05, L + 0.04, 0.14, 0.26, 0.025, makeStyle(shade(pal.concrete, 0.92), PART.concrete, 1))
  else kit.mb.box(L / 2, h - 0.07, 0.05, L + 0.04, 0.14, 0.26, concreteS)
  // loose cables
  if (e.front) {
    for (let b = 1; b < nBays; b++) K.addWire(kit, b * bw, h - 0.22, (b + 1) * bw, h - 0.2 - er.next() * 0.1, 0.12 + er.next() * 0.1)
    K.addWire(kit, 0.1, h - 0.3, L - 0.1, h - 0.26, 0.25 + er.next() * 0.2, 0.17)
  }
}

function edgeShopHouse(ctx: Ctx, f: Frame, e: Edge, er: Rng): void {
  const { kit, dims, pal } = ctx
  const L = e.L
  const gh = dims.groundH,
    uh = dims.upperH
  const nBays = Math.max(1, Math.min(12, Math.round(L / dims.bayW)))
  const bw = L / nBays
  const wallS = makeStyle(pal.wall, PART.plaster, 1)
  const trimS = makeStyle(pal.trim, PART.trim, 1)
  const grilleS = makeStyle(pal.grille, PART.grille, 1)
  const sillS = makeStyle(shade(pal.concrete, 1.04), PART.concrete, 1)
  const eaveS = cloneStyle(trimS, { under: 1 })

  // ---- ground: glazed shopfronts + side stair door, full-width blue fascia
  const shopsN = Math.max(1, Math.round(L / 3.1))
  const shopW = L / shopsN
  const fasciaH = 0.92
  const stairBay = e.front && shopsN > 1 ? (er.chance(0.5) ? 0 : shopsN - 1) : -1
  const gOps: Op[] = []
  const shops: { u0: number; u1: number; v0: number; v1: number }[] = []
  const doorBays: number[] = []
  for (let b = 0; b < shopsN; b++) {
    const b0 = b * shopW,
      b1 = b0 + shopW
    if (b === stairBay) {
      const u0 = b0 + shopW / 2 - 0.5,
        u1 = u0 + 1.0
      gOps.push({ u0, u1, v0: 0.14, v1: 2.36 })
      doorBays.push(b)
    } else {
      const u0 = b0 + 0.24,
        u1 = b1 - 0.24,
        v0 = 0.18,
        v1 = gh - fasciaH - 0.06
      gOps.push({ u0, u1, v0, v1 })
      shops.push({ u0, u1, v0, v1 })
    }
  }
  emitPanel(kit, f, L, 0, gh, gOps, 0.24, wallS)
  for (const s of shops) K.addShopBay(kit, { u0: s.u0, u1: s.u1, v0: s.v0, v1: s.v1, seed: er.next() * 30, kind: 'glazed', frame: makeStyle(pal.trim, PART.metal, 1), shutter: pal.shutter, counter: er.chance(0.6) })
  for (const b of doorBays) {
    const b0 = b * shopW
    K.addDoor(kit, { u0: b0 + shopW / 2 - 0.5, u1: b0 + shopW / 2 + 0.5, v0: 0.14, v1: 2.36, colour: shade(pal.trim, 1.15), frame: trimS, seed: er.next() * 10, grille: grilleS })
  }
  // fascia
  K.addSign(kit, { u0: 0.05, u1: L - 0.05, v0: gh - fasciaH + 0.03, v1: gh - 0.07, colour: pal.accent, seed: er.next() * 20, depth: 0.12, strip: er.chance(0.7) ? pal.trim : null })
  // plinth
  if (kit.detail !== 'mid') K.addLedge(kit, 0, L, 0, 0.22, 0.05, makeStyle(pal.plinth, PART.concrete, 0.95))

  // One vertical stack of recessed doors and projecting verandas, as in study 02.
  const veranda = e.front && nBays >= 3 ? Math.floor((nBays - 1) / 2) : -1
  const services = new Rng(hashSeed(ctx.seed, 'services', L))
  for (let fl = 1; fl < dims.floors; fl++) {
    const y0 = gh + (fl - 1) * uh
    const ops: Op[] = []
    const wins: { u0: number; u1: number; v0: number; v1: number }[] = []
    for (let b = 0; b < nBays; b++) {
      const cx = b * bw + bw / 2
      if (b === veranda) {
        const door = { u0: cx - bw * 0.33, u1: cx + bw * 0.33, v0: y0 + 0.12, v1: y0 + 2.4 }
        ops.push(door)
        wins.push(door)
        continue
      }
      // leave a bay solid now and then on non-front edges
      if (!e.front && er.chance(0.16)) continue
      if (bw > 3.6 && er.chance(0.45)) {
        // paired narrow windows on wide bays
        for (const du of [-bw * 0.24, bw * 0.24]) {
          const u0 = cx + du - 0.55,
            u1 = u0 + 1.1
          ops.push({ u0, u1, v0: y0 + 0.95, v1: y0 + 2.35 })
          wins.push({ u0, u1, v0: y0 + 0.95, v1: y0 + 2.35 })
        }
      } else {
        const u0 = cx - 0.65,
          u1 = cx + 0.65
        ops.push({ u0, u1, v0: y0 + 0.95, v1: y0 + 2.35 })
        wins.push({ u0, u1, v0: y0 + 0.95, v1: y0 + 2.35 })
      }
    }
    emitPanel(kit, f, L, y0, y0 + uh, ops, 0.24, wallS)
    for (const w of wins) {
      if (w.v0 < y0 + 0.2) {
        K.addWindow(kit, { ...w, seed: er.next() * 1000, frame: trimS, mullion: true, transom: 0.82 })
        K.addBalcony(kit, {
          u0: w.u0 - 0.28, u1: w.u1 + 0.28, y: y0 + 0.08, depth: 0.95, seed: ctx.seed,
          slab: sillS, rail: wallS, grille: grilleS, trim: trimS, sideRail: true, parapetH: 0.24,
        })
        continue
      }
      K.addWindow(kit, { u0: w.u0, u1: w.u1, v0: w.v0, v1: w.v1, seed: er.next() * 1000, frame: trimS, sill: sillS, grille: er.chance(0.75) ? grilleS : null, mullion: true })
      // shade lip 0.45 above the window
      if (kit.detail !== 'mid') K.addLedge(kit, w.u0 - 0.14, w.u1 + 0.14, w.v1 + 0.05, 0.06, 0.45, eaveS)
      // AC under some windows
      if (kit.detail === 'near' && services.chance(0.3)) K.addAC(kit, { u: w.u1 - 0.15, v: y0 + 0.24, colour: 0xdcdcd6, seed: services.next() * 9 })
    }
    // thin sill band line at floor level on front
    if (e.front && kit.detail === 'near') slabBand(kit, L, y0 - 0.02, 0.1, 0.06, makeStyle(shade(pal.wall, 0.92), PART.plaster, 1))
  }
  // drainpipe at one end of front edges
  if (e.front && kit.detail !== 'mid') K.addPipe(kit, { u: er.chance(0.5) ? 0.22 : L - 0.22, v0: 0.1, v1: dims.roofY - 0.05, colour: 0xd9d9d4, seed: er.next() * 10 })
  // green eave band at roof (projects 0.5, dark drip line below)
  const ec = cloneStyle(eaveS, { occl: K.frameOccluder(kit, 0, L, dims.roofY - 0.16, dims.roofY + 0.02, 0, 0.52, 0.9, 0.45) })
  if (kit.detail === 'near') kit.mb.chamferBox(L / 2, dims.roofY - 0.07, 0.24, L + 0.08, 0.16, 0.52, 0.03, ec)
  else kit.mb.box(L / 2, dims.roofY - 0.07, 0.24, L + 0.08, 0.16, 0.52, ec)
}

function edgeTiledGrille(ctx: Ctx, f: Frame, e: Edge, er: Rng): void {
  const { kit, dims, pal } = ctx
  const L = e.L
  const gh = dims.groundH,
    uh = dims.upperH
  const nBays = Math.max(1, Math.min(12, Math.round(L / dims.bayW)))
  const bw = L / nBays
  const wallS = makeStyle(pal.wall, PART.tile, 1)
  const tileTrimS = makeStyle(pal.trim, PART.tile, 1)
  const grilleS = makeStyle(pal.grille, PART.grille, 1)
  const sillS = makeStyle(shade(pal.trim, 1.02), PART.concrete, 1)

  // ---- ground: shutter shops + shallow projecting boards 2.6 x 0.7
  const shopsN = Math.max(1, Math.round(L / 3.1))
  const shopW = L / shopsN
  const boardH = 0.68
  const gOps: Op[] = []
  const gb: { u0: number; u1: number; v0: number; v1: number }[] = []
  for (let b = 0; b < shopsN; b++) {
    const b0 = b * shopW,
      b1 = b0 + shopW
    const u0 = b0 + 0.22,
      u1 = b1 - 0.22
    const v0 = 0.14,
      v1 = gh - boardH - 0.22
    gOps.push({ u0, u1, v0, v1 })
    gb.push({ u0, u1, v0, v1 })
  }
  emitPanel(kit, f, L, 0, gh, gOps, 0.24, wallS, 0.6)
  for (const s of gb) {
    const kind = er.chance(0.78) ? 'shutter' : er.chance(0.5) ? 'gate' : 'open'
    K.addShopBay(kit, { u0: s.u0, u1: s.u1, v0: s.v0, v1: s.v1, seed: er.next() * 40, kind, frame: makeStyle(pal.trim, PART.trim, 1), shutter: kind === 'gate' ? pal.grille : pal.shutter, counter: false })
    const accent = er.pick([pal.accent, pal.accent2, pal.accent3])
    K.addSign(kit, { u0: s.u0 - 0.08, u1: s.u1 + 0.08, v0: gh - boardH - 0.12, v1: gh - 0.14, colour: accent, seed: er.next() * 30, depth: 0.14, frame: er.chance(0.4) ? pal.trim : undefined })
  }

  // ---- upper floors: grilled openings that wrap the corners
  for (let fl = 1; fl < dims.floors; fl++) {
    const y0 = gh + (fl - 1) * uh
    const ops: Op[] = []
    const wins: { u0: number; u1: number; v0: number; v1: number; wrap: boolean }[] = []
    const openH = 1.65
    for (let b = 0; b < nBays; b++) {
      const b0 = b * bw,
        b1 = b0 + bw
      const first = b === 0,
        last = b === nBays - 1
      const wide = e.front ? bw - 0.16 : Math.min(bw - 0.35, 1.65)
      let u0: number, u1: number
      if (first && e.front) u0 = 0.12
      else u0 = b0 + (bw - wide) / 2
      if (last && e.front) u1 = L - 0.12
      else u1 = b1 - (bw - wide) / 2
      if (nBays === 1) {
        u0 = 0.12
        u1 = L - 0.12
      }
      const v0 = y0 + 0.85,
        v1 = y0 + 0.85 + openH
      ops.push({ u0, u1, v0, v1 })
      wins.push({ u0, u1, v0, v1, wrap: first || last })
    }
    emitPanel(kit, f, L, y0, y0 + uh, ops, 0.24, wallS, 0.58)
    for (const w of wins) {
      if (kit.detail === 'mid') {
        K.addWindow(kit, { u0: w.u0, u1: w.u1, v0: w.v0, v1: w.v1, seed: er.next() * 1000, frame: tileTrimS, sill: null, grille: null, mullion: true })
        if (!e.front) kit.cut.unitQuad(w.u0, w.v0, w.u1, w.v1, 0.04, 1, grilleS, 0, true)
      } else {
        K.addWindow(kit, { u0: w.u0, u1: w.u1, v0: w.v0, v1: w.v1, seed: er.next() * 1000, frame: tileTrimS, sill: null, grille: e.front ? null : grilleS, mullion: true, transom: 0.7, recess: 0.2 })
      }
    }
    if (e.front) {
      const rail = cloneStyle(grilleS, { part: PART.metal })
      K.addBalcony(kit, { u0: 0, u1: L, y: y0 + 0.05, depth: 0.68, seed: ctx.seed,
        slab: tileTrimS, rail: wallS, grille: grilleS, trim: rail, sideRail: true, parapetH: 0.73, railH: 2.55 })
      K.addLedge(kit, 0, L, y0 + 2.55, 0.18, 0.7, wallS)
      for (let b = 1; b < nBays; b++) {
        if (kit.detail === 'near') kit.mb.box(b * bw, y0 + 1.67, 0.64, 0.05, 1.82, 0.055, rail)
      }
    }
    // slab band at each floor level
    K.addLedge(kit, 0, L, y0 + uh - 0.16, 0.16, 0.08, tileTrimS)
  }
  // Keep condensers on the side walls clear of the front grille.
  if (!e.front && kit.detail === 'near') {
    for (let fl = 1; fl < dims.floors; fl++) {
      if (!er.chance(0.35)) continue
      const y0 = gh + (fl - 1) * uh
      const b = er.int(0, nBays - 1)
      K.addAC(kit, { u: Math.min(L - 0.6, Math.max(0.6, b * bw + bw * 0.5)), v: y0 + 0.1, colour: 0xdedcd4, seed: er.next() * 9 })
    }
  }
}

function edgeRibbed(ctx: Ctx, f: Frame, e: Edge, er: Rng): void {
  const { kit, dims, pal } = ctx
  const L = e.L
  const gh = dims.groundH,
    uh = dims.upperH
  const nBays = Math.max(1, Math.min(12, Math.round(L / dims.bayW)))
  const bw = L / nBays
  const wallS = makeStyle(pal.wall, PART.plaster, 1)
  const finS = makeStyle(pal.wall.clone().lerp(pal.trim, 0.4).multiplyScalar(1.15), PART.paint, 1)
  const trimS = makeStyle(shade(pal.trim, 0.86), PART.metal, 1)
  const sillS = makeStyle(shade(pal.concrete, 1.02), PART.concrete, 1)

  // ---- ground: open retail + stacked unrelated boards
  const shopsN = Math.max(1, Math.round(L / 3.1))
  const shopW = L / shopsN
  const gOps: Op[] = []
  const gb: { b0: number; b1: number; u0: number; u1: number; v0: number; v1: number; kind: K.ShopfrontOpts['kind'] }[] = []
  const fascia = 1.15
  for (let b = 0; b < shopsN; b++) {
    const b0 = b * shopW,
      b1 = b0 + shopW
    const u0 = b0 + 0.26,
      u1 = b1 - 0.26,
      v0 = 0.14,
      v1 = gh - fascia
    const r = er.next()
    const kind: K.ShopfrontOpts['kind'] = r < 0.4 ? 'open' : r < 0.78 ? 'shutter' : 'gate'
    gOps.push({ u0, u1, v0, v1 })
    gb.push({ b0, b1, u0, u1, v0, v1, kind })
  }
  emitPanel(kit, f, L, 0, gh, gOps, 0.24, wallS, 0.58)
  for (const s of gb) {
    K.addShopBay(kit, { u0: s.u0, u1: s.u1, v0: s.v0, v1: s.v1, seed: er.next() * 40, kind: s.kind, frame: trimS, shutter: s.kind === 'gate' ? pal.grille : pal.shutter, counter: false })
    // two rows of unrelated boards with different colours and depths
    const c1 = er.pick([pal.accent, pal.accent2, pal.accent3])
    const c2 = er.pick([pal.accent, pal.accent2, pal.accent3])
    K.addSign(kit, { u0: s.b0 + 0.05, u1: s.b1 - 0.05, v0: gh - 0.68, v1: gh - 0.07, colour: c1, seed: er.next() * 30, depth: 0.16, strip: er.chance(0.5) ? pal.trim : null })
    K.addSign(kit, { u0: s.u0 - 0.12, u1: s.u1 + 0.12, v0: s.v1 + 0.04, v1: gh - 0.72, colour: c2, seed: er.next() * 30, depth: 0.1 })
  }

  // ---- upper floors: paired windows 1.6 x 1.5
  for (let fl = 1; fl < dims.floors; fl++) {
    const y0 = gh + (fl - 1) * uh
    const ops: Op[] = []
    const wins: { u0: number; u1: number; v0: number; v1: number }[] = []
    for (let b = 0; b < nBays; b++) {
      for (const s of [0, 1]) {
        const uc = b * bw + (bw * (s + 0.5)) / 2
        const ww = Math.min(1.6, bw / 2 - 0.48)
        if (ww < 0.7) continue
        const u0 = uc - ww / 2,
          u1 = uc + ww / 2
        ops.push({ u0, u1, v0: y0 + 0.88, v1: y0 + 2.38 })
        wins.push({ u0, u1, v0: y0 + 0.88, v1: y0 + 2.38 })
      }
    }
    emitPanel(kit, f, L, y0, y0 + uh, ops, 0.24, wallS, 0.6)
    for (const w of wins) {
      // mismatched windows: some get grilles / transoms
      K.addWindow(kit, { u0: w.u0, u1: w.u1, v0: w.v0, v1: w.v1, seed: er.next() * 1000, frame: trimS, sill: sillS, grille: er.chance(0.12) ? makeStyle(pal.grille, PART.grille, 1) : null, mullion: true, transom: er.chance(0.3) ? 0.68 : undefined })
    }
    if (fl === 1 && e.front) {
      for (let b = 0; b < nBays; b++) K.addArchedHood(kit, b * bw + 0.12, (b + 1) * bw - 0.12, y0 + 2.53, trimS)
    }
    // horizontal ledge / floor band (0.35 deep) at the floor line
    K.addLedge(kit, 0, L, y0 + uh - 0.3, 0.3, 0.34, finS)
  }
  // vertical fins 0.15 x 0.3 crossing the bands
  for (let b = 0; b <= nBays; b++) {
    const u = Math.max(0.08, Math.min(L - 0.08, b * bw))
    K.addFin(kit, u, gh, dims.roofY + 0.35, 0.15, 0.3, finS)
  }
  if (kit.detail === 'near' && e.front) {
    for (let fl = 1; fl < dims.floors; fl++) {
      if (!er.chance(0.3)) continue
      const y0 = gh + (fl - 1) * uh
      const b = er.int(0, nBays - 1)
      K.addAC(kit, { u: Math.min(L - 0.55, Math.max(0.55, b * bw + 0.25)), v: y0 + 0.18, colour: 0xdadad4, seed: er.next() * 9 })
    }
  }
}

function edgeGlassPanel(ctx: Ctx, f: Frame, e: Edge, er: Rng, idx: number): void {
  const { kit, dims, pal } = ctx
  const L = e.L
  const gh = dims.groundH,
    uh = dims.upperH
  const wallS = makeStyle(shade(pal.wall, 0.8), PART.plaster, 1)
  const concreteS = makeStyle(pal.concrete, PART.concrete, 0.95)
  const mullionS = makeStyle(pal.mullion ?? pal.trim, PART.metal, 1)
  const spandrelS = makeStyle(pal.wall, PART.panel, 1)
  const trimS = makeStyle(pal.trim, PART.metal, 1)
  const service = idx === ctx.serviceEdge
  const nBays = Math.max(1, Math.min(12, Math.round(L / dims.bayW)))
  const bw = L / nBays

  if (service) {
    // service side wall: mostly blank, stacked condensers
    for (let fl = 0; fl < dims.floors; fl++) {
      const y0 = fl === 0 ? 0 : gh + (fl - 1) * uh
      const v1 = fl === 0 ? gh : y0 + uh
      emitPanel(kit, f, L, y0, v1, fl === 0 ? [{ u0: L / 2 - 0.7, u1: L / 2 + 0.7, v0: 0.15, v1: 2.5 }] : [], 0.3, fl === 0 ? concreteS : wallS)
      if (fl === 0) {
        K.addShopBay(kit, { u0: L / 2 - 0.7, u1: L / 2 + 0.7, v0: 0.15, v1: 2.5, seed: 3, kind: 'shutter', frame: trimS, shutter: shade(pal.shutter, 0.8), counter: false })
      } else if (kit.detail !== 'mid') {
        const cols = Math.max(1, Math.floor((L - 1.6) / 1.5))
        for (let c = 0; c < cols; c++) {
          if (er.chance(0.2)) continue
          const u = (L * (c + 0.5)) / cols
          K.addAC(kit, { u, v: y0 + 0.35, colour: 0xe0e0da, seed: er.next() * 9 })
        }
      }
    }
    if (kit.detail === 'near') {
      K.addPipe(kit, { u: 0.45, v0: 0.1, v1: dims.roofY, colour: 0xcfd2d0, seed: 2 })
    }
    K.addLedge(kit, 0, L, dims.roofY - 0.12, 0.24, 0.1, concreteS)
    return
  }

  // ---- retail podium: glazed bays + full-width fascia 1.2 high
  const shopsN = Math.max(1, Math.round(L / 3.6))
  const shopW = L / shopsN
  const fasciaH = 1.2
  const gOps: Op[] = []
  const gb: { u0: number; u1: number; v0: number; v1: number }[] = []
  for (let b = 0; b < shopsN; b++) {
    const u0 = b * shopW + 0.18,
      u1 = (b + 1) * shopW - 0.18,
      v0 = 0.16,
      v1 = gh - fasciaH - 0.05
    gOps.push({ u0, u1, v0, v1 })
    gb.push({ u0, u1, v0, v1 })
  }
  emitPanel(kit, f, L, 0, gh, gOps, 0.3, concreteS)
  for (const s of gb) K.addShopBay(kit, { u0: s.u0, u1: s.u1, v0: s.v0, v1: s.v1, seed: er.next() * 30, kind: 'glazed', frame: makeStyle(pal.trim, PART.metal, 1), shutter: pal.shutter, counter: true })
  K.addSign(kit, { u0: 0.04, u1: L - 0.04, v0: gh - fasciaH + 0.02, v1: gh - 0.05, colour: pal.accent, seed: er.next() * 20, depth: 0.18, strip: er.chance(0.6) ? pal.trim : null, frame: pal.trim })
  // entrance canopy over the middle bay
  if (kit.detail !== 'mid' && er.chance(0.7)) {
    const cu = shopW * er.int(0, shopsN - 1) + shopW / 2
    const cw = Math.min(shopW - 0.6, 4.0)
    K.addAwning(kit, { u0: cu - cw / 2, u1: cu + cw / 2, vTop: gh - fasciaH - 0.02, drop: 0.1, proj: 1.25, colour: pal.trim, part: PART.metal, seed: 5, valance: 0.12 })
  }

  // ---- curtain wall
  for (let fl = 1; fl < dims.floors; fl++) {
    const y0 = gh + (fl - 1) * uh
    // backing wall: flat, no openings
    emitPanel(kit, f, L, y0, y0 + uh, [], 0.3, wallS)
    const glassH = uh - 0.85 - 0.08
    const nMod = Math.max(2, Math.round(bw / 1.15))
    for (let b = 0; b < nBays; b++) {
      for (let m = 0; m < nMod; m++) {
        const u0 = b * bw + (bw * m) / nMod
        const u1 = u0 + bw / nMod
        K.addCurtainModule(kit, { u0, u1, v0: y0 + 0.03, v1: y0 + uh - 0.03, seed: er.next() * 1000, glassH, mullion: mullionS, spandrel: spandrelS, frame: trimS })
      }
    }
  }
  if (kit.detail === 'near') K.addPipe(kit, { u: L - 0.3, v0: 0.1, v1: dims.roofY, colour: 0xb9bdbb, seed: 4 })
}

function edgeBrickInfill(ctx: Ctx, f: Frame, e: Edge, er: Rng, idx: number): void {
  const { kit, dims, pal } = ctx
  const L = e.L
  const gh = dims.groundH,
    uh = dims.upperH
  const nBays = Math.max(1, Math.min(12, Math.round(L / dims.bayW)))
  const bw = L / nBays
  const brickS = makeStyle(pal.wall, PART.brick, 1)
  const cementS = makeStyle(shade(pal.concrete, 0.93), PART.concrete, 0.95)
  const columnS = makeStyle(pal.concrete, PART.concrete, 1)
  const trimS = makeStyle(shade(pal.concrete, 0.88), PART.paint, 1)
  const grilleS = makeStyle(pal.grille, PART.grille, 1)
  const blank = !e.front && (idx === ctx.blankEdge || idx === (ctx.frontEdge + 1) % ctx.edgeCount)

  // ---- ground: metal shop gates
  const gOps: Op[] = []
  const gb: { u0: number; u1: number; v0: number; v1: number }[] = []
  if (!blank) {
    for (let b = 0; b < nBays; b++) {
      const u0 = b * bw + 0.34,
        u1 = (b + 1) * bw - 0.34
      if (u1 - u0 < 1.0) continue
      const v0 = 0.14,
        v1 = gh - 0.82
      gOps.push({ u0, u1, v0, v1 })
      gb.push({ u0, u1, v0, v1 })
    }
  }
  emitPanel(kit, f, L, 0, gh, gOps, 0.24, cementS, 0.55)
  for (const s of gb) {
    // metal gate: dark grey shutter; one narrow board 3 x 0.6 near the middle
    K.addShutter(kit, { u0: s.u0, u1: s.u1, v0: s.v0, v1: s.v1, colour: shade(pal.shutter, 0.82), seed: er.next() * 30 })
  }
  if (!blank && e.front) {
    const bStart = er.int(0, Math.max(0, nBays - 1))
    const uc = bStart * bw + bw / 2
    const bw3 = Math.min(3, L - 0.5)
    const u0 = Math.max(0.15, Math.min(L - 0.15 - bw3, uc - bw3 / 2))
    K.addSign(kit, { u0, u1: u0 + bw3, v0: gh - 0.76, v1: gh - 0.16, colour: pal.accent, seed: er.next() * 30, depth: 0.1 })
  }
  // concrete slab edge at ground-floor top
  K.addLedge(kit, 0, L, gh - 0.2, 0.2, 0.1, columnS)

  // ---- upper floors
  for (let fl = 1; fl < dims.floors; fl++) {
    const y0 = gh + (fl - 1) * uh
    const ops: Op[] = []
    const wins: { u0: number; u1: number; v0: number; v1: number }[] = []
    if (!blank) {
      for (let b = 0; b < nBays; b++) {
        if (er.chance(0.42)) continue
        const cx = b * bw + bw / 2
        const u0 = cx - 0.6,
          u1 = cx + 0.6,
          v0 = y0 + 0.9,
          v1 = y0 + 2.25
        ops.push({ u0, u1, v0, v1 })
        wins.push({ u0, u1, v0, v1 })
      }
    }
    emitPanel(kit, f, L, y0, y0 + uh, ops, 0.24, blank ? cementS : brickS, 0.58)
    for (const w of wins) {
      K.addWindow(kit, { u0: w.u0, u1: w.u1, v0: w.v0, v1: w.v1, seed: er.next() * 1000, frame: trimS, sill: er.chance(0.5) ? makeStyle(pal.concrete, PART.concrete, 1) : null, grille: er.chance(0.4) ? grilleS : null, mullion: false, recess: 0.2 })
    }
    if (blank && L > 3) {
      const vent = makeStyle(0x393b38, PART.metal)
      kit.mb.unitQuad(L * 0.5 - 0.36, y0 + 1.74, L * 0.5 + 0.36, y0 + 2.14, 0.02, 1, vent)
      if (kit.detail === 'near') for (let i = 0; i <= 5; i++) {
        kit.mb.box(L * 0.5, y0 + 1.74 + i * 0.08, 0.055, 0.74, 0.024, 0.1, trimS)
      }
    }
    // exposed concrete slab edge 0.2 high
    K.addLedge(kit, 0, L, y0 + uh - 0.2, 0.2, 0.1, columnS)
  }
  // concrete uprights 0.3 x 0.3 at bay boundaries
  for (let b = 0; b <= nBays; b++) {
    const u = Math.max(0.15, Math.min(L - 0.15, b * bw))
    K.addColumn(kit, u, 0, dims.roofY, 0.3, 0.36, columnS)
  }
  // rebar / column stubs above the roof on front edges
  if (e.front && kit.detail === 'near') {
    for (let b = 0; b <= nBays; b++) {
      if (!er.chance(0.5)) continue
      const u = Math.max(0.15, Math.min(L - 0.15, b * bw))
      kit.mb.box(u, dims.roofY + 0.42, 0.03, 0.26, 0.84, 0.3, columnS)
    }
  }
}

// ---------------------------------------------------------------- roof

interface RoofOpts {
  parapetH: number
  upstand: number
  stairRoom: boolean
  tank: boolean
  tankKind: 'plastic' | 'concrete'
  tarp: boolean
  plant: boolean
  antenna: boolean
  columnStubs: boolean
}

function buildRoof(ctx: Ctx, poly: FootprintPoint[], edges: Edge[], o: RoofOpts): void {
  const { kit, dims, pal } = ctx
  const mb = kit.mb
  const roofY = dims.roofY
  const upF = Frame.identity()
  kit.mb.frame = upF
  kit.cut.frame = upF
  const bSeed = buildingSeed(ctx.seed)
  const roofS = makeStyle(shade(pal.concrete, 0.94), ctx.type === 'shop-strip' ? PART.tin : PART.roof, 1, bSeed)
  const parapetS = makeStyle(ctx.type === 'brick-infill' || ctx.type === 'glass-panel' ? shade(pal.concrete, 0.96) : ctx.type === 'tiled-grille' ? pal.wall : pal.wall, ctx.type === 'tiled-grille' ? PART.tile : PART.plaster, 1, bSeed)
  const copingS = makeStyle(shade(pal.concrete, 1.06), PART.concrete, 1, bSeed)

  // roof slab (triangulated footprint)
  const contour = poly.map((p) => new T.Vector2(p.x, p.z))
  let tris: number[][] = []
  try {
    tris = T.ShapeUtils.triangulateShape(contour, []) as number[][]
  } catch {
    tris = []
  }
  const up = new T.Vector3(0, 1, 0)
  for (const t of tris) {
    const a = new T.Vector3(poly[t[0]].x, roofY, poly[t[0]].z)
    const b = new T.Vector3(poly[t[1]].x, roofY, poly[t[1]].z)
    const c = new T.Vector3(poly[t[2]].x, roofY, poly[t[2]].z)
    const cr = new T.Vector3().subVectors(b, a).cross(new T.Vector3().subVectors(c, a))
    if (cr.y < 0) mb.polyWorld([a, c, b], up, roofS)
    else mb.polyWorld([a, b, c], up, roofS)
  }

  // parapet / upstand around the footprint
  const pH = o.upstand > 0 ? o.upstand : o.parapetH
  for (const e of edges) {
    const f = Frame.edge(e.a.x, e.a.z, e.b.x, e.b.z, 0)
    kit.mb.frame = f
    kit.cut.frame = f
    const occl = K.frameOccluder(kit, 0, e.L, roofY, roofY + pH, -0.25, 0.03, 0.75, 0.6)
    const ps = cloneStyle(parapetS, { occl })
    if (ctx.type === 'glass-panel' && o.parapetH > 1.0) {
      // solid parapet wall with band
      mb.boxMinMax(0, e.L, roofY, roofY + pH, -0.26, 0.04, ps, { bottom: false })
      mb.box(e.L / 2, roofY + pH + 0.04, -0.11, e.L + 0.04, 0.08, 0.36, cloneStyle(copingS, { occl }))
    } else {
      mb.boxMinMax(0, e.L, roofY, roofY + pH, -0.24, 0.03, ps, { bottom: false })
      if (kit.detail === 'near') mb.chamferBox(e.L / 2, roofY + pH + 0.03, -0.1, e.L + 0.05, 0.07, 0.38, 0.02, cloneStyle(copingS, { occl }))
      else mb.box(e.L / 2, roofY + pH + 0.03, -0.1, e.L + 0.05, 0.07, 0.38, cloneStyle(copingS, { occl }))
    }
  }
  kit.mb.frame = upF
  kit.cut.frame = upF
  if (kit.detail === 'far') return

  // candidate roof spot: inside the polygon with margin, biased away from the street
  const xs = poly.map((p) => p.x),
    zs = poly.map((p) => p.z)
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minZ = Math.min(...zs),
    maxZ = Math.max(...zs)
  const cx = (minX + maxX) / 2,
    cz = (minZ + maxZ) / 2
  const hw = (maxX - minX) / 2,
    hd = (maxZ - minZ) / 2
  const er = new Rng(hashSeed(ctx.seed, 'roof'))
  const occupied: [number, number, number][] = []
  const findSpot = (margin: number): [number, number] | null => {
    const cands: [number, number][] = []
    for (const fx of [-0.95, -0.45, 0, 0.45, 0.95]) for (const fz of [-0.95, -0.45, 0, 0.45, 0.95]) cands.push([fx, fz])
    // shuffle deterministically
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(er.next() * (i + 1))
      ;[cands[i], cands[j]] = [cands[j], cands[i]]
    }
    for (const [fx, fz] of cands) {
      const x = cx + fx * Math.max(0, hw - margin - 0.4),
        z = cz + fz * Math.max(0, hd - margin - 0.4)
      if (!insidePoly(poly, x, z, margin + 0.22)) continue
      if (occupied.some(([ox, oz, r]) => Math.hypot(x - ox, z - oz) < margin + r)) continue
      occupied.push([x, z, margin])
      return [x, z]
    }
    return null
  }
  const wallS = makeStyle(pal.wall, ctx.type === 'tiled-grille' ? PART.tile : ctx.type === 'brick-infill' ? PART.concrete : PART.plaster, 1)
  const concS = makeStyle(shade(pal.concrete, 0.94), PART.concrete, 1)
  const trimS = makeStyle(pal.trim, PART.trim, 1)

  const stair = o.stairRoom && findSpot(2)
  if (stair) {
    const [sx, sz] = stair
    const sw = 2.3,
      sd = 2.7,
      sh = 2.55
    const occl = mb.addOccluder(sx - sw / 2, sx + sw / 2, roofY, roofY + sh + 0.14, sz - sd / 2, sz + sd / 2, 1.1, 0.55)
    const ws = cloneStyle(wallS, { occl })
    mb.chamferBox(sx, roofY + sh / 2, sz, sw, sh, sd, 0.03, ws, { bottom: false })
    // door on the street-facing side (+z default)
    const df = new Frame(new T.Vector3(sx - 0.5, roofY, sz + sd / 2), new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1))
    kit.mb.frame = df
    kit.cut.frame = df
    if (kit.detail === 'near') {
      mb.box(0.5, 1.0, -0.02, 0.95, 2.0, 0.06, makeStyle(shade(pal.trim, 0.9), PART.paint, 0.88))
      mb.ring(0.5, 1.0, 0.01, 1.02, 2.06, 0.05, 0.05, trimS)
    } else {
      mb.box(0.5, 1.0, 0.01, 0.95, 2.0, 0.04, makeStyle(shade(pal.trim, 0.8), PART.paint, 0.9))
    }
    K.setFrame(kit, upF)
    // slab lid with overhang
    mb.chamferBox(sx, roofY + sh + 0.07, sz, sw + 0.3, 0.14, sd + 0.3, 0.03, cloneStyle(concS, { occl }))
    // tiny parapet on the lid
    mb.boxMinMax(sx - sw / 2 - 0.06, sx + sw / 2 + 0.06, roofY + sh + 0.14, roofY + sh + 0.36, sz + sd / 2 - 0.02, sz + sd / 2 + 0.06, ws, { bottom: false })
    mb.boxMinMax(sx - sw / 2 - 0.06, sx + sw / 2 + 0.06, roofY + sh + 0.14, roofY + sh + 0.36, sz - sd / 2 - 0.06, sz - sd / 2 + 0.02, ws, { bottom: false })
    mb.boxMinMax(sx - sw / 2 - 0.06, sx - sw / 2 + 0.02, roofY + sh + 0.14, roofY + sh + 0.36, sz - sd / 2, sz + sd / 2, ws, { bottom: false })
    mb.boxMinMax(sx + sw / 2 - 0.02, sx + sw / 2 + 0.06, roofY + sh + 0.14, roofY + sh + 0.36, sz - sd / 2, sz + sd / 2, ws, { bottom: false })
    if (o.antenna && kit.detail === 'near') K.addAntenna(mb, sx + sw / 2 - 0.3, roofY + sh + 0.14, sz - sd / 2 + 0.3, 2.6, makeStyle(0x3a3c3f, PART.metal, 1))
    kit.mb.frame = upF
    kit.cut.frame = upF
  }
  const tank = o.tank && findSpot(1.25)
  if (tank) {
    const [tx, tz] = tank
    const baseH = 0.32
    const baseW = o.tankKind === 'concrete' ? 1.7 : 1.5
    mb.box(tx, roofY + baseH / 2, tz, baseW, baseH, baseW, concS)
    if (o.tankKind === 'concrete') {
      mb.chamferBox(tx, roofY + baseH + 0.7, tz, 1.35, 1.4, 1.35, 0.03, makeStyle(pal.tank, PART.concrete, 1), { bottom: false })
    } else {
      const ts = makeStyle(pal.tank, PART.plastic, 1)
      mb.cyl([tx, roofY + baseH, tz], [tx, roofY + baseH + 1.35, tz], 0.62, 0.62, 12, ts, true)
      mb.cyl([tx, roofY + baseH + 1.35, tz], [tx, roofY + baseH + 1.5, tz], 0.3, 0.3, 10, shadeStyle(ts, 0.92), true)
      // stiffening bands + outlet
      mb.cyl([tx, roofY + baseH + 0.38, tz], [tx, roofY + baseH + 0.44, tz], 0.64, 0.64, 12, shadeStyle(ts, 0.82), false)
      mb.cyl([tx, roofY + baseH + 0.9, tz], [tx, roofY + baseH + 0.96, tz], 0.64, 0.64, 12, shadeStyle(ts, 0.82), false)
      mb.cyl([tx, roofY + 0.05, tz + 0.35], [tx, roofY + baseH + 0.3, tz + 0.35], 0.035, 0.035, 6, makeStyle(0x8a8d8e, PART.metal, 0.9), false)
      mb.cyl([tx, roofY + 0.02, tz + 0.35], [tx, roofY + 0.03, tz + 1.3], 0.035, 0.035, 6, makeStyle(0x8a8d8e, PART.metal, 0.9), false)
    }
  }
  const tarp = o.tarp && findSpot(1.9)
  if (tarp) {
    const [tx, tz] = tarp
    const tw = 2.6,
      td = 2.2,
      h0 = 1.9,
      h1 = 2.45
    const ts = makeStyle(col('#3876bf'), PART.paint, 1)
    const poleS = makeStyle(0x5a5d60, PART.metal, 0.9)
    for (const [du, dd, hh] of [
      [-tw / 2, -td / 2, h0],
      [tw / 2, -td / 2, h0],
      [-tw / 2, td / 2, h1],
      [tw / 2, td / 2, h1],
    ]) {
      mb.cyl([tx + du, roofY, tz + dd], [tx + du, roofY + hh, tz + dd], 0.035, 0.035, 5, poleS, false)
    }
    const occl = mb.addOccluder(tx - tw / 2, tx + tw / 2, roofY + h0 - 0.1, roofY + h1 + 0.05, tz - td / 2, tz + td / 2, 0.9, 0.5)
    const ss = cloneStyle(ts, { occl })
    const A = new T.Vector3(tx - tw / 2 - 0.12, roofY + h0 - 0.04, tz - td / 2 - 0.1)
    const B = new T.Vector3(tx + tw / 2 + 0.12, roofY + h0 - 0.04, tz - td / 2 - 0.1)
    const C = new T.Vector3(tx + tw / 2 + 0.12, roofY + h1 + 0.02, tz + td / 2 + 0.1)
    const D = new T.Vector3(tx - tw / 2 - 0.12, roofY + h1 + 0.02, tz + td / 2 + 0.1)
    const nrm = new T.Vector3(0, td, h0 - h1).normalize()
    mb.quadW(A, B, C, D, nrm, ss)
    mb.quadW(A, B, C, D, nrm.clone().negate(), ss)
    mb.quadW(D, C, C.clone().setY(C.y - 0.35), D.clone().setY(D.y - 0.35), new T.Vector3(0, 0, 1), ss)
    // a few boxes of stored goods under the tarp
    mb.box(tx - 0.5, roofY + 0.3, tz, 0.7, 0.6, 0.7, makeStyle(0x7a6a55, PART.wood, 0.8))
    mb.box(tx + 0.45, roofY + 0.24, tz + 0.1, 0.6, 0.48, 0.6, makeStyle(0x6d7a86, PART.plastic, 0.8))
  }
  const plant = o.plant && findSpot(2.2)
  if (plant) {
    const [px, pz] = plant
    const ps = makeStyle(shade(pal.concrete, 0.98), PART.concrete, 1)
    mb.chamferBox(px - 0.8, roofY + 0.7, pz, 2.2, 1.4, 1.7, 0.04, ps, { bottom: false })
    mb.chamferBox(px + 1.1, roofY + 0.5, pz + 0.3, 1.5, 1.0, 1.3, 0.04, shadeStyle(ps, 0.9), { bottom: false })
    // louvre grille + fan on the big unit
    mb.disc(px - 0.8, roofY + 0.72, pz + 0.86, 0.42, 12, makeStyle(0x2c3034, PART.metal, 0.85))
    for (let i = 0; i < 6; i++) mb.box(px + 1.1, roofY + 0.2 + i * 0.13, pz + 0.96, 1.1, 0.04, 0.04, makeStyle(0x4a4e52, PART.metal, 0.9))
    // duct up
    mb.cyl([px - 1.6, roofY, pz - 0.3], [px - 1.6, roofY + 1.9, pz - 0.3], 0.11, 0.11, 8, makeStyle(0x9a9d9f, PART.metal, 0.95), true)
  }
  if (o.columnStubs && kit.detail === 'near') {
    // handled per-edge for brick-infill; tiled-grille gets corner posts
  }
}

function shadeStyle(s: Style, k: number): Style {
  return cloneStyle(s, { color: s.color.clone().multiplyScalar(k) })
}

// ---------------------------------------------------------------- main

export interface ResolvedBuilding {
  fam: Family
  seed: number
  dims: Dims
  pal: Pal
}

/** Deterministic dimensions + palette for a spec: the single RNG stream both LOD builders share. */
export function resolveAll(spec: BuildingSpec): ResolvedBuilding {
  const fam = FAMILIES[spec.type]
  const seed = hashSeed(spec.type, spec.seed)
  const rng = new Rng(seed)
  const floors = fam.id === 'shop-strip' ? 1 : Math.max(1, Math.min(24, Math.round(spec.floors || fam.floors[0])))
  const groundH = Math.round(rng.range(fam.groundH[0], fam.groundH[1]) * 10) / 10
  const upperH = Math.round(rng.range(fam.upperH[0], fam.upperH[1]) * 10) / 10
  const bayW = rng.range(fam.bayW[0], fam.bayW[1])
  const roofY = groundH + (floors - 1) * upperH
  const dims: Dims = { floors, groundH, upperH, roofY, bayW }
  const rng2 = new Rng(hashSeed(seed, 'pal'))
  const pal = pickPalette(fam, rng2)
  return { fam, seed, dims, pal }
}

export function buildLodGeometry(spec: BuildingSpec, detail: Detail): LodGeometry {
  const poly = normaliseFootprint(spec.footprint)
  const { fam, seed, dims, pal } = resolveAll(spec)
  const roofY = dims.roofY
  const rng = new Rng(hashSeed(seed, 'layout'))


  const n = poly.length
  const edges: Edge[] = []
  for (let i = 0; i < n; i++) {
    const a = poly[i],
      b = poly[(i + 1) % n]
    const dx = b.x - a.x,
      dz = b.z - a.z
    const L = Math.hypot(dx, dz)
    edges.push({ a, b, L, nx: dz / L, nz: -dx / L, front: false })
  }
  const sd = spec.streetDir ?? null
  if (sd) {
    const sl = Math.hypot(sd.x, sd.z) || 1
    for (const e of edges) e.front = (e.nx * sd.x + e.nz * sd.z) / sl > 0.25
  }
  if (!edges.some((e) => e.front)) {
    let best = 0
    for (let i = 1; i < edges.length; i++) if (edges[i].L > edges[best].L) best = i
    edges[best].front = true
  }
  // edge roles
  let frontEdge = 0
  for (let i = 0; i < n; i++) if (edges[i].front) frontEdge = i
  let serviceEdge = -1
  let blankEdge = -1
  {
    let worstDot = Infinity
    let blankL = -1
    for (let i = 0; i < n; i++) {
      const e = edges[i]
      const dot = sd ? (e.nx * sd.x + e.nz * sd.z) / (Math.hypot(sd.x, sd.z) || 1) : -e.nx
      if (!e.front && dot < worstDot && e.L > 4) {
        worstDot = dot
        serviceEdge = i
        if (e.L > blankL) {
          blankL = e.L
          blankEdge = i
        }
      }
    }
    if (blankEdge < 0) blankEdge = serviceEdge >= 0 ? serviceEdge : 0
    if (serviceEdge < 0) serviceEdge = blankEdge
  }

  const mb = new MeshBuilder()
  const cut = new MeshBuilder(true)
  mb.buildingSeed = cut.buildingSeed = buildingSeed(seed)
  const kit: Kit = { mb, cut, detail, rng, seed }
  const ctx: Ctx = { kit, fam, dims, pal, type: spec.type, seed, frontEdge, edgeCount: n, serviceEdge, blankEdge, rng }

  const roofOpts: RoofOpts = {
    parapetH: 0.8,
    upstand: 0,
    stairRoom: true,
    tank: false,
    tankKind: 'plastic',
    tarp: false,
    plant: false,
    antenna: false,
    columnStubs: false,
  }

  for (let i = 0; i < n; i++) {
    const e = edges[i]
    const f = Frame.edge(e.a.x, e.a.z, e.b.x, e.b.z, 0)
    f.squash = !!spec.compact
    K.setFrame(kit, f)
    const er = new Rng(hashSeed(seed, 'edge', i, Math.round(e.L * 10)))
    kit.rng = er
    if (e.L < 1.95) {
      emitPanel(kit, f, e.L, 0, roofY, [], 0.2, makeStyle(pal.wall, PART.plaster))
      continue
    }
    switch (spec.type) {
      case 'shop-strip':
        edgeShopStrip(ctx, f, e, er)
        roofOpts.upstand = 0.3
        break
      case 'shop-house':
        edgeShopHouse(ctx, f, e, er)
        roofOpts.parapetH = rng.range(0.55, 0.75)
        break
      case 'tiled-grille':
        edgeTiledGrille(ctx, f, e, er)
        roofOpts.parapetH = 0.78
        break
      case 'ribbed':
        edgeRibbed(ctx, f, e, er)
        roofOpts.parapetH = 0.85
        break
      case 'glass-panel':
        edgeGlassPanel(ctx, f, e, er, i)
        roofOpts.parapetH = 1.2
        break
      case 'brick-infill':
        edgeBrickInfill(ctx, f, e, er, i)
        roofOpts.parapetH = 0.45
        roofOpts.upstand = 0.45
        break
    }
    if (!e.front && detail === 'near' && e.L > 4 && spec.type !== 'shop-strip' && spec.type !== 'glass-panel') {
      const drain = spec.type === 'brick-infill' ? 0.52 : 0.25
      K.addPipe(kit, { u: drain, v0: 0.28, v1: roofY + 0.28, colour: 0xbfbcb2, seed })
      if (i === serviceEdge) K.addPipe(kit, { u: drain + 0.18, v0: 0.28, v1: roofY + 0.28, colour: 0xaba698, seed })
    }
  }

  // family roof treatments
  switch (spec.type) {
    case 'shop-strip':
      roofOpts.stairRoom = false
      roofOpts.upstand = 0.3
      roofOpts.tarp = rng.chance(0.5)
      break
    case 'shop-house':
      roofOpts.stairRoom = true
      roofOpts.tank = true
      roofOpts.tankKind = rng.chance(0.6) ? 'plastic' : 'concrete'
      break
    case 'tiled-grille':
      roofOpts.stairRoom = true
      roofOpts.tarp = true
      roofOpts.tank = rng.chance(0.5)
      break
    case 'ribbed':
      roofOpts.stairRoom = true
      roofOpts.antenna = true
      roofOpts.tank = rng.chance(0.6)
      break
    case 'glass-panel':
      roofOpts.stairRoom = false
      roofOpts.plant = true
      break
    case 'brick-infill':
      roofOpts.stairRoom = false
      roofOpts.upstand = 0.45
      roofOpts.columnStubs = true
      break
  }

  // corner posts where openings wrap around corners (tiled-grille) or for the brick frame
  const upF = Frame.identity()
  kit.mb.frame = upF
  kit.cut.frame = upF
  if (spec.type === 'tiled-grille' && detail !== 'far') {
    const colS = makeStyle(shade(pal.trim, 0.96), PART.tile, 1)
    const H = roofY + roofOpts.parapetH + 0.25
    for (let i = 0; i < n; i++) {
      const v = poly[i]
      if (detail === 'near') mb.chamferBox(v.x, H / 2, v.z, 0.3, H, 0.3, 0.025, colS)
      else mb.box(v.x, H / 2, v.z, 0.3, H, 0.3, colS)
    }
  }

  buildRoof(ctx, poly, edges, roofOpts)

  mb.bakeAO()
  cut.occluders = mb.occluders
  cut.bakeAO()

  const wall = mb.build()
  const cutG = cut.build()
  const trisWall = mb.tris
  const trisCut = cut.tris
  return { wall, cutout: cutG, tris: trisWall + trisCut, trisWall, trisCutout: trisCut }
}

/** Far LOD: footprint box, colour matched, window rows and grime drawn in the far shader. */
export function buildFarGeometry(spec: BuildingSpec, fam: Family, roofY: number, floors: number, groundH: number, wallColour: T.Color, seed: number, parapetH: number): LodGeometry {
  const poly = normaliseFootprint(spec.footprint)
  const mb = new MeshBuilder()
  const n = poly.length
  const H = roofY + parapetH
  for (let i = 0; i < n; i++) {
    const a = poly[i],
      b = poly[(i + 1) % n]
    const f = Frame.edge(a.x, a.z, b.x, b.z, 0)
    mb.frame = f
    const s = makeStyle(wallColour, groundH, 1, seed / 65536)
    s.under = H // far shader reads the wall height from vExtra.y
    const L = Math.hypot(b.x - a.x, b.z - a.z)
    mb.polyLocal([0, 0, 0, L, 0, 0, L, H, 0, 0, H, 0], [0, 0, 1], 0, 1, s, undefined, (roofY - groundH) / Math.max(1, floors - 1) || fam.upperH[0])
  }
  // roof cap
  mb.frame = Frame.identity()
  const contour = poly.map((p) => new T.Vector2(p.x, p.z))
  let tris: number[][] = []
  try {
    tris = T.ShapeUtils.triangulateShape(contour, []) as number[][]
  } catch {
    tris = []
  }
  const up = new T.Vector3(0, 1, 0)
  const rs = makeStyle(wallColour, PART.paint, 1, seed / 65536)
  rs.under = H
  for (const t of tris) {
    const A = new T.Vector3(poly[t[0]].x, H, poly[t[0]].z)
    const B = new T.Vector3(poly[t[1]].x, H, poly[t[1]].z)
    const C = new T.Vector3(poly[t[2]].x, H, poly[t[2]].z)
    const cr = new T.Vector3().subVectors(B, A).cross(new T.Vector3().subVectors(C, A))
    if (cr.y < 0) mb.polyWorld([A, C, B], up, rs)
    else mb.polyWorld([A, B, C], up, rs)
  }
  const wall = mb.build()
  return { wall, cutout: null, tris: mb.tris, trisWall: mb.tris, trisCutout: 0 }
}

/** Resolve the dimensions a spec would get, without building geometry (used by the far LOD). */
export function resolveDims(spec: BuildingSpec): { fam: Family; floors: number; groundH: number; upperH: number; roofY: number; rng: Rng; seed: number } {
  const fam = FAMILIES[spec.type]
  const seed = hashSeed(spec.type, spec.seed)
  const rng = new Rng(seed)
  const floors = fam.id === 'shop-strip' ? 1 : Math.max(1, Math.min(24, Math.round(spec.floors || fam.floors[0])))
  const groundH = Math.round(rng.range(fam.groundH[0], fam.groundH[1]) * 10) / 10
  const upperH = Math.round(rng.range(fam.upperH[0], fam.upperH[1]) * 10) / 10
  rng.range(fam.bayW[0], fam.bayW[1])
  const roofY = groundH + (floors - 1) * upperH
  return { fam, floors, groundH, upperH, roofY, rng, seed }
}
