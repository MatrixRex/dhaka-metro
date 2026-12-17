// Modular facade kit: windows, grilles, balconies, shopfronts, awnings, signs, AC units, pipes,
// fins, bands, tanks, stair enclosures, wires. Everything is emitted in the current facade frame
// (u along the edge from its start, v = world height, w outward from the wall plane at w=0).
import * as T from 'three'
import { cloneStyle, Frame, makeStyle, MeshBuilder, PART, type Style } from './geom'
import { Rng } from './rng'

export type Detail = 'near' | 'mid' | 'far'

export interface Kit {
  mb: MeshBuilder
  cut: MeshBuilder
  detail: Detail
  rng: Rng
  seed: number
}

export function setFrame(kit: Kit, f: Frame) {
  kit.mb.frame = f
  kit.cut.frame = f
}

const V = (): T.Vector3 => new T.Vector3()

/** Register a world-space AABB occluder for box (u0..u1, v0..v1, w0..w1) given in the current frame. */
export function frameOccluder(kit: Kit, u0: number, u1: number, v0: number, v1: number, w0: number, w1: number, r = 0.9, strength = 0.42): number {
  const f = kit.mb.frame
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  for (const u of [u0, u1])
    for (const v of [v0, v1])
      for (const w of [w0, w1]) {
        const p = f.toWorld(u, v, w, V())
        x0 = Math.min(x0, p.x)
        x1 = Math.max(x1, p.x)
        y0 = Math.min(y0, p.y)
        y1 = Math.max(y1, p.y)
        z0 = Math.min(z0, p.z)
        z1 = Math.max(z1, p.z)
      }
  return kit.mb.addOccluder(x0, x1, y0, y1, z0, z1, r, strength)
}

// ---------------------------------------------------------------- windows

export interface WindowOpts {
  u0: number
  u1: number
  v0: number
  v1: number
  seed: number
  frame: Style
  sill?: Style | null
  grille?: Style | null
  recess?: number
  mullion?: boolean
  /** horizontal transom bar at this fraction from the bottom (e.g. 0.68) */
  transom?: number
  /** dark void behind instead of glass (open veranda / vent) */
  dark?: boolean
}

/**
 * Window inside an existing wall opening: aluminium frame ring + glass (interior mapping)
 * or a flat painted-frame quad for the mid LOD, plus projecting sill and an alpha-tested grille.
 */
export function addWindow(kit: Kit, o: WindowOpts): void {
  const { mb, cut } = kit
  const w = o.u1 - o.u0
  const h = o.v1 - o.v0
  const aspect = w / h
  if (kit.detail === 'mid') {
    const cs = makeStyle(o.frame.color, PART.glassFlat, 1, o.seed)
    mb.unitQuad(o.u0, o.v0, o.u1, o.v1, 0.012, 1, cs, aspect)
    if (o.grille) cut.unitQuad(o.u0, o.v0, o.u1, o.v1, 0.04, 1, o.grille, 0, true)
    return
  }
  const depth = o.dark ? 0.26 : o.recess ?? 0.15
  const cx = (o.u0 + o.u1) / 2
  const cy = (o.v0 + o.v1) / 2
  const bar = Math.min(0.06, w * 0.07, h * 0.07)
  if (o.dark) {
    const vs = makeStyle(0x14161a, PART.void)
    mb.unitQuad(o.u0, o.v0, o.u1, o.v1, -depth, 1, vs)
  } else {
    const gw = -depth - 0.05
    const gs = makeStyle(o.frame.color, PART.glass, 1, o.seed)
    mb.unitQuad(o.u0 + bar * 0.6, o.v0 + bar * 0.6, o.u1 - bar * 0.6, o.v1 - bar * 0.6, gw, 1, gs, (w - bar * 1.2) / (h - bar * 1.2))
    mb.ring(cx, cy, gw, w, h, bar, depth - 0.02, o.frame, (w - bar * 2) / (h - bar * 2))
    if (o.mullion && w > 0.85) mb.box(cx, cy, gw + 0.035, 0.05, h - bar * 1.6, 0.06, o.frame)
    if (o.transom) {
      const ty = o.v0 + h * o.transom
      mb.box(cx, ty, gw + 0.035, w - bar * 1.6, 0.05, 0.06, o.frame)
    }
  }
  if (o.sill) {
    const ss = cloneStyle(o.sill, { under: 1 })
    const scx = cx
    const sv = o.v0 - 0.045
    const sw = w + 0.16
    const sd = 0.16
    if (kit.detail === 'near') mb.chamferBox(scx, sv, 0.04, sw, 0.085, sd, 0.02, ss)
    else mb.box(scx, sv, 0.04, sw, 0.085, sd, ss)
  }
  if (o.grille) {
    cut.unitQuad(o.u0 - 0.01, o.v0 - 0.01, o.u1 + 0.01, o.v1 + 0.01, 0.03, 1, o.grille, 0, true)
  }
}

/** Full-height glazed curtain-wall module: glass + spandrel band, aluminium mullions. */
export function addCurtainModule(kit: Kit, o: { u0: number; u1: number; v0: number; v1: number; seed: number; glassH: number; mullion: Style; spandrel: Style; frame: Style }): void {
  const { mb } = kit
  const w = o.u1 - o.u0
  const gTop = o.v0 + o.glassH
  const cx = (o.u0 + o.u1) / 2
  const glass = makeStyle(0x397d88, PART.curtain, 1, o.seed)
  // The backing panel is at w=0. Keep the glass behind the caps but in front of that panel.
  mb.unitQuad(o.u0, o.v0, o.u1, gTop, 0.025, 1, glass, w / o.glassH)
  if (kit.detail === 'mid') {
    mb.unitQuad(o.u0, gTop, o.u1, o.v1, 0.04, 1, o.spandrel, 0, true)
    return
  }
  mb.box(cx, (gTop + o.v1) / 2, 0.054, w - 0.012, o.v1 - gTop - 0.01, 0.11, o.spandrel)
  const cy = (o.v0 + gTop) / 2
  mb.box(o.u0 + 0.015, cy, 0.05, 0.03, o.glassH, 0.105, o.mullion)
  mb.box(o.u1 - 0.015, cy, 0.05, 0.03, o.glassH, 0.105, o.mullion)
  mb.box(cx, gTop - 0.025, 0.06, w, 0.05, 0.1, o.mullion)
  mb.box(cx, o.v0 + 0.02, 0.06, w, 0.04, 0.1, o.mullion)
}

/** Shallow segmented aluminium canopy over the ribbed block's first row of windows. */
export function addArchedHood(kit: Kit, u0: number, u1: number, y: number, metal: Style): void {
  if (kit.detail !== 'near') return
  const id = frameOccluder(kit, u0, u1, y, y + 0.22, 0, 0.58, 0.65, 0.58)
  const cap = cloneStyle(metal, { occl: id, under: 0.75 })
  const lip = cloneStyle(cap, { color: cap.color.clone().multiplyScalar(1.26) })
  const rise = (t: number) => y + 0.7 * t * (1 - t)
  for (let i = 0; i < 8; i++) {
    const a = i / 8, b = (i + 1) / 8
    const x0 = u0 + a * (u1 - u0), x1 = u0 + b * (u1 - u0)
    const y0 = rise(a), y1 = rise(b)
    const slope = (y1 - y0) / (x1 - x0)
    const top = [x0, y0, 0, x1, y1, 0, x1, y1 - 0.08, 0.57, x0, y0 - 0.08, 0.57]
    kit.mb.polyLocal(top, [-slope, 1, 0.14], 0, 2, cap)
    kit.mb.polyLocal(top, [slope, -1, -0.14], 0, 2, cap)
    kit.mb.polyLocal([x0, y0 - 0.08, 0.57, x1, y1 - 0.08, 0.57, x1, y1 - 0.19, 0.57, x0, y0 - 0.19, 0.57], [0, 0, 1], 0, 1, lip)
  }
}

// ---------------------------------------------------------------- balcony / veranda

export interface BalconyOpts {
  u0: number
  u1: number
  /** floor level (slab top) in world y */
  y: number
  depth: number
  seed: number
  slab: Style
  rail: Style
  grille: Style | null
  parapetH?: number
  railH?: number
  /** wrap grille around the open ends of the slab (use for corner verandas) */
  sideRail?: boolean
  trim?: Style | null
}

/** Projecting RCC balcony: chamfered slab, parapet + top rail, alpha-tested grille panels, posts. */
export function addBalcony(kit: Kit, o: BalconyOpts): void {
  const { mb, cut } = kit
  const u0 = o.u0
  const u1 = o.u1
  const d = o.depth
  const slabT = 0.14
  const cx = (u0 + u1) / 2
  const wSpan = u1 - u0
  const occl = frameOccluder(kit, u0, u1, o.y - slabT, o.y + 0.05, 0, d, 1.0, 0.4)
  const slabStyle = cloneStyle(o.slab, { occl })
  if (kit.detail === 'mid') {
    mb.unitQuad(u0, o.y - slabT, u1, o.y, 0.06, 1, slabStyle, 0, true)
    const ph = o.parapetH ?? 0.42
    if (o.grille) cut.unitQuad(u0, o.y + ph, u1, o.y + (o.railH ?? 1.05), 0.07, 1, o.grille, 0, true)
    mb.unitQuad(u0, o.y, u1, o.y + ph, 0.06, 1, o.rail, 0, true)
    return
  }
  // slab with chamfered edges
  mb.chamferBox(cx, o.y - slabT / 2, d / 2 - 0.02, wSpan + 0.04, slabT, d + 0.04, 0.03, slabStyle)
  // thin drip groove shadow line under the slab front
  const ph = o.parapetH ?? 0.42
  const rh = o.railH ?? 1.05
  // front upstand + top rail
  mb.box(cx, o.y + ph / 2, d - 0.045, wSpan, ph, 0.07, o.rail)
  mb.box(cx, o.y + rh, d - 0.045, wSpan + 0.06, 0.06, 0.09, o.trim ?? o.rail)
  if (o.grille) cut.unitQuad(u0, o.y + ph, u1, o.y + rh, d - 0.03, 1, o.grille, 0, true)
  // posts at both ends
  for (const u of [u0 + 0.045, u1 - 0.045]) mb.box(u, o.y + rh / 2, d - 0.045, 0.07, rh, 0.07, o.rail)
  if (o.sideRail && o.grille) {
    // side rails run along w: parapet + top rail boxes, grille panels facing outwards
    for (const side of [0, 1]) {
      const uu = side === 0 ? u0 + 0.025 : u1 - 0.025
      const facing = side === 0 ? -1 : 1
      mb.box(uu, o.y + ph / 2, d / 2, 0.06, ph, d, o.rail)
      mb.box(uu, o.y + rh, d / 2, 0.08, 0.06, d, o.trim ?? o.rail)
      addSideGrille(kit, side === 0 ? u0 : u1, o.y + ph, o.y + rh, 0.0, d - 0.04, o.grille, facing)
    }
  }
}

/** Side grille quad between the wall and the balcony front, in the current facade frame. */
export function addSideGrille(kit: Kit, u: number, y0: number, y1: number, w0: number, w1: number, style: Style, facing: number): void {
  kit.cut.polyLocal([u, y0, w0, u, y0, w1, u, y1, w1, u, y1, w0], [facing, 0, 0], 2, 1, style)
}

// ---------------------------------------------------------------- shopfront pieces

/** Rolling shutter filling an opening, recessed; corrugated slats come from the shutter texture. */
export function addShutter(kit: Kit, o: { u0: number; u1: number; v0: number; v1: number; colour: T.ColorRepresentation; seed: number; housing?: boolean }): void {
  const { mb } = kit
  const s = makeStyle(o.colour, PART.shutter, 0.95, o.seed)
  const wD = kit.detail === 'mid' ? 0.012 : -0.1
  mb.unitQuad(o.u0, o.v0, o.u1, o.v1, wD, 1, s, 0, true)
  if (kit.detail === 'mid') return
  // housing box + guide rails + bottom rail
  mb.box((o.u0 + o.u1) / 2, o.v1 - 0.11, -0.04, o.u1 - o.u0, 0.22, 0.2, cloneStyle(s, { color: new T.Color(o.colour).multiplyScalar(0.8) }))
  mb.box(o.u0 + 0.025, (o.v0 + o.v1) / 2, -0.03, 0.05, o.v1 - o.v0, 0.1, cloneStyle(s, { color: new T.Color(o.colour).multiplyScalar(0.75) }))
  mb.box(o.u1 - 0.025, (o.v0 + o.v1) / 2, -0.03, 0.05, o.v1 - o.v0, 0.1, cloneStyle(s, { color: new T.Color(o.colour).multiplyScalar(0.75) }))
  mb.box((o.u0 + o.u1) / 2, o.v0 + 0.04, -0.05, o.u1 - o.u0, 0.08, 0.12, cloneStyle(s, { color: new T.Color(o.colour).multiplyScalar(0.7) }))
}

/** Folding collapsible gate (alpha-tested grille) in a shop opening. */
export function addFoldingGate(kit: Kit, o: { u0: number; u1: number; v0: number; v1: number; colour: T.ColorRepresentation; seed: number }): void {
  const s = makeStyle(o.colour, PART.grille, 0.95, o.seed)
  const flat = kit.detail === 'mid'
  kit.cut.unitQuad(o.u0, o.v0, o.u1, o.v1, flat ? 0.02 : -0.06, 1, s, 0, true)
  // dark interior behind
  kit.mb.unitQuad(o.u0, o.v0, o.u1, o.v1, flat ? 0.006 : -0.19, 1, makeStyle(0x15171a, PART.void))
}

/** Open shop: dark interior with a counter, shelves and a few boxed goods silhouettes. */
export function addOpenShop(kit: Kit, o: { u0: number; u1: number; v0: number; v1: number; seed: number; rng: { next(): number } }): void {
  const { mb } = kit
  mb.unitQuad(o.u0 - 0.05, o.v0, o.u1 + 0.05, o.v1 + 0.05, kit.detail === 'mid' ? 0.008 : -0.75, 1, makeStyle(0x141517, PART.void))
  if (kit.detail !== 'near') return
  const w = o.u1 - o.u0
  // interior side walls + ceiling (visible as you look in)
  const wallS = makeStyle(0x4a4a48, PART.concrete, 0.55)
  mb.polyLocal([o.u0, o.v0, -0.76, o.u0, o.v0, -0.1, o.u0, o.v1, -0.1, o.u0, o.v1, -0.76], [1, 0, 0], 2, 1, wallS)
  mb.polyLocal([o.u1, o.v0, -0.76, o.u1, o.v0, -0.1, o.u1, o.v1, -0.1, o.u1, o.v1, -0.76], [-1, 0, 0], 2, 1, wallS)
  mb.polyLocal([o.u0, o.v1, -0.76, o.u1, o.v1, -0.76, o.u1, o.v1, -0.1, o.u0, o.v1, -0.1], [0, -1, 0], 0, 2, wallS)
  // counter
  const cH = 0.92
  const woodC = makeStyle(0x7a5a3c, PART.wood, 0.9)
  mb.boxMinMax(o.u0 + 0.1, o.u1 - 0.1, o.v0, o.v0 + cH, -0.55, -0.12, woodC)
  mb.box((o.u0 + o.u1) / 2, o.v0 + cH, -0.31, w - 0.12, 0.065, 0.54, makeStyle(0xc4b49a, PART.paint))
  for (const u of [o.u0 + 0.06, o.u1 - 0.06]) {
    for (let i = 0; i < 3; i++) mb.box(u + (i - 1) * 0.05, (o.v0 + o.v1) / 2, -0.02, 0.027, o.v1 - o.v0, 0.12, makeStyle(0x763659, PART.metal))
  }
  // shelves and boxes on the back wall
  const goods = [0x8b3a3a, 0x3a5d8b, 0xb99a4a, 0x4e7d63, 0x9a9a95, 0x7b4f8a]
  const cols = Math.max(4, Math.floor(w / 0.28))
  const rows = 2
  for (let r = 0; r < rows; r++) {
    const y0 = o.v0 + cH + 0.28 + r * 0.52
    mb.box((o.u0 + o.u1) / 2, y0 - 0.02, -0.6, w - 0.3, 0.04, 0.24, woodC)
    for (let c = 0; c < cols; c++) {
      if (o.rng.next() < 0.12) continue
      const gw = (w - 0.5) / cols
      const gu = o.u0 + 0.25 + gw * (c + 0.5)
      const gh = 0.18 + o.rng.next() * 0.18
      const col = goods[Math.floor(o.rng.next() * goods.length)]
      const carton = makeStyle(col, PART.paint, 0.98)
      mb.box(gu, y0 + gh / 2, -0.56, gw * 0.9, gh, 0.2, carton)
      if (o.rng.next() < 0.7) mb.unitQuad(gu - gw * 0.38, y0 + gh * 0.48, gu + gw * 0.38, y0 + gh * 0.78, -0.455, 1, makeStyle(0xe1d3aa, PART.paint))
    }
  }
}

export interface ShopfrontOpts {
  u0: number
  u1: number
  v0: number
  v1: number
  seed: number
  kind: 'shutter' | 'glazed' | 'open' | 'gate'
  frame: Style
  shutter: T.Color
  counter: boolean
}

/** A single shop bay: shutter / glazed display / open counter / folding gate + top box. */
export function addShopBay(kit: Kit, o: ShopfrontOpts): void {
  const { mb } = kit
  const w = o.u1 - o.u0
  const h = o.v1 - o.v0
  const cx = (o.u0 + o.u1) / 2
  const cy = (o.v0 + o.v1) / 2
  if (o.kind === 'shutter') {
    addShutter(kit, { u0: o.u0, u1: o.u1, v0: o.v0, v1: o.v1, colour: o.shutter, seed: o.seed })
    return
  }
  if (o.kind === 'gate') {
    addFoldingGate(kit, { u0: o.u0, u1: o.u1, v0: o.v0, v1: o.v1, colour: o.shutter, seed: o.seed })
    return
  }
  if (o.kind === 'open') {
    addOpenShop(kit, { u0: o.u0, u1: o.u1, v0: o.v0, v1: o.v1, seed: o.seed, rng: new Rng(Math.floor(o.seed * 1e6)) })
    return
  }
  // glazed front: aluminium frame with 2-4 panes
  if (kit.detail === 'mid') {
    mb.unitQuad(o.u0, o.v0, o.u1, o.v1, 0.012, 1, makeStyle(o.frame.color, PART.glassFlat, 1, o.seed), w / h)
    return
  }
  const depth = 0.18
  const gw = -depth - 0.04
  const panes = Math.max(2, Math.round(w / 0.95))
  const bar = 0.06
  const gs = makeStyle(o.frame.color, PART.glass, 1, o.seed + 0.17)
  mb.unitQuad(o.u0, o.v0, o.u1, o.v1, gw, 1, gs, (w - bar * 2) / (h - 0.34))
  mb.ring(cx, cy, gw, w, h, bar, depth - 0.02, o.frame, (w - bar * 2) / (h - bar * 2))
  for (let i = 1; i < panes; i++) mb.box(o.u0 + (w * i) / panes, cy, gw + 0.035, 0.055, h - bar * 1.6, 0.065, o.frame)
  if (o.counter) {
    // low display plinth behind the glass + kick plate
    mb.box(cx, o.v1 - 0.1, -0.04, w - 0.04, 0.2, 0.1, o.frame)
    mb.box(cx, o.v0 + 0.09, -0.05, w - 0.04, 0.18, 0.14, cloneStyle(o.frame, { color: new T.Color(o.frame.color).multiplyScalar(0.7) }))
  }
}

/** Blank signboard: framed board, part 'sign', colour overlay; optional second strip below. */
export function addSign(kit: Kit, o: { u0: number; u1: number; v0: number; v1: number; colour: T.ColorRepresentation; seed: number; depth?: number; frame?: T.ColorRepresentation; strip?: T.ColorRepresentation | null }): void {
  const { mb } = kit
  const d = o.depth ?? 0.1
  const w = o.u1 - o.u0
  const h = o.v1 - o.v0
  const cx = (o.u0 + o.u1) / 2
  const cy = (o.v0 + o.v1) / 2
  const s = makeStyle(o.colour, PART.sign, 1.0, o.seed)
  if (kit.detail === 'mid') {
    mb.unitQuad(o.u0, o.v0, o.u1, o.v1, 0.05, 1, s, 0, true)
    return
  }
  if (kit.detail === 'near' && h > 0.35) {
    mb.chamferBox(cx, cy, d / 2, w, h, d, 0.02, s)
  } else {
    mb.box(cx, cy, d / 2, w, h, d, s)
  }
  if (o.strip) {
    const sw = 0.16
    mb.box(cx, o.v0 + sw / 2 + 0.01, d + 0.02, w - 0.1, sw, 0.03, makeStyle(o.strip, PART.sign, 1, o.seed + 0.3))
  }
  if (o.frame) {
    const fs = makeStyle(o.frame, PART.metal, 1)
    const t = 0.035
    mb.box(cx, o.v1, d + 0.008, w + 0.02, t, 0.03, fs)
    mb.box(cx, o.v0, d + 0.008, w + 0.02, t, 0.03, fs)
    mb.box(o.u0, cy, d + 0.008, t, h, 0.03, fs)
    mb.box(o.u1, cy, d + 0.008, t, h, 0.03, fs)
  }
}

/** Sloped corrugated / canvas awning projecting from the wall with a front valance and side cheeks. */
export function addAwning(kit: Kit, o: { u0: number; u1: number; vTop: number; drop?: number; proj?: number; colour: T.ColorRepresentation; part?: number; seed: number; valance?: number }): void {
  const { mb } = kit
  const proj = o.proj ?? 0.9
  const drop = o.drop ?? 0.32
  const val = o.valance ?? 0.16
  const s = makeStyle(o.colour, o.part ?? PART.tin, 0.95, o.seed)
  const yF = o.vTop - drop
  if (kit.detail === 'mid') {
    // single sloped quad
    mb.polyLocal([o.u0, o.vTop, 0.02, o.u1, o.vTop, 0.02, o.u1, yF, proj, o.u0, yF, proj], [0, 0.95, 0.3], 0, 2, s)
    return
  }
  const occl = frameOccluder(kit, o.u0, o.u1, yF - val, o.vTop, 0.05, proj, 1.0, 0.4)
  const ss = cloneStyle(s, { occl, under: 0.7 })
  const under = cloneStyle(s, { occl, under: 0.2, ao: 0.75 })
  // top surface, slight sag via mid-line
  const um = (o.u0 + o.u1) / 2
  mb.polyLocal([o.u0, o.vTop, 0.01, um, o.vTop - drop * 0.32, proj * 0.5, o.u1, o.vTop, 0.01], [0, 0.9, 0.3], 0, 2, ss)
  mb.polyLocal([o.u0, o.vTop, 0.01, um, o.vTop - drop * 0.32, proj * 0.5, um, yF, proj, o.u0, yF, proj], [0, 0.95, 0.3], 0, 2, ss)
  mb.polyLocal([um, o.vTop - drop * 0.32, proj * 0.5, o.u1, o.vTop, 0.01, o.u1, yF, proj, um, yF, proj], [0, 0.95, 0.3], 0, 2, ss)
  // underside
  mb.polyLocal([o.u0, yF, proj, um, yF, proj, um, o.vTop - drop * 0.32, proj * 0.5, o.u0, o.vTop, 0.01], [0, -0.95, -0.3], 0, 2, under)
  mb.polyLocal([um, yF, proj, o.u1, yF, proj, o.u1, o.vTop, 0.01, um, o.vTop - drop * 0.32, proj * 0.5], [0, -0.95, -0.3], 0, 2, under)
  // valance
  mb.polyLocal([o.u0, o.vTop, 0.01, um, o.vTop - drop * 0.32, proj * 0.5, o.u1, o.vTop, 0.01], [0, -0.9, -0.3], 0, 2, under)
  mb.box((o.u0 + o.u1) / 2, yF - val / 2, proj, o.u1 - o.u0, val, 0.025, cloneStyle(ss, { under: 0.4 }))
  // side cheeks (triangles)
  for (const u of [o.u0, o.u1]) {
    const dir = u === o.u0 ? -1 : 1
    mb.polyLocal([u, o.vTop, 0.01, u, yF, proj, u, yF - val, proj, u, yF - val, 0.0], [dir, 0, 0], 2, 1, ss)
  }
  // support struts
  const ms = makeStyle(0x505357, PART.metal, 0.9)
  for (const u of [o.u0 + 0.06, o.u1 - 0.06]) {
    mb.cyl([u, o.vTop - 0.55, 0.02], [u, yF - 0.02, proj - 0.06], 0.016, 0.016, 4, ms, false)
  }
}

/** Outdoor AC condenser on brackets, optional drip pipe. */
export function addAC(kit: Kit, o: { u: number; v: number; colour: T.ColorRepresentation; seed: number }): void {
  const { mb } = kit
  const s = makeStyle(o.colour, PART.metal, 0.95, o.seed)
  const w = 0.8,
    h = 0.55,
    d = 0.3
  const occl = frameOccluder(kit, o.u - w / 2, o.u + w / 2, o.v, o.v + h, 0.12, 0.12 + d, 0.7, 0.5)
  const ss = cloneStyle(s, { occl })
  const wc = 0.26
  if (kit.detail === 'mid') {
    mb.box(o.u, o.v + h / 2, wc + 0.05, w, h, d, ss)
    return
  }
  mb.box(o.u, o.v + h / 2, wc, w, h, d, ss)
  // fan grille
  const fs = makeStyle(0x23262a, PART.metal, 0.9)
  mb.disc(o.u - 0.12, o.v + h / 2, wc + d / 2 + 0.006, 0.2, 12, fs)
  mb.disc(o.u - 0.12, o.v + h / 2, wc + d / 2 + 0.012, 0.07, 8, makeStyle(0x4a4e52, PART.metal, 0.9))
  const grill = makeStyle(0xaaa99f, PART.metal)
  for (let i = -4; i <= 4; i++) {
    const y = i * 0.041
    const half = Math.sqrt(0.04 - y * y)
    mb.unitQuad(o.u - 0.12 - half, o.v + h / 2 + y, o.u - 0.12 + half, o.v + h / 2 + y + 0.011, wc + d / 2 + 0.016, 1, grill)
  }
  // side louvres as thin dark strips
  for (let i = 0; i < 5; i++) mb.box(o.u + 0.24, o.v + 0.12 + i * 0.075, wc + d / 2 + 0.004, 0.18, 0.03, 0.012, fs)
  // brackets
  const ms = makeStyle(0x3c3f42, PART.metal, 0.85)
  for (const du of [-0.32, 0.32]) {
    mb.box(o.u + du, o.v - 0.02, 0.2, 0.045, 0.045, 0.42, ms)
    mb.box(o.u + du, o.v - 0.16, 0.025, 0.04, 0.3, 0.04, ms)
  }
  // drip pipe
  mb.cyl([o.u + 0.34, o.v + 0.02, wc + 0.04], [o.u + 0.34, o.v - 0.5 - (o.seed % 1) * 0.7, wc + 0.04], 0.012, 0.012, 4, ms, false)
}

/** Vertical drainpipe with clamp brackets. */
export function addPipe(kit: Kit, o: { u: number; v0: number; v1: number; colour: T.ColorRepresentation; seed: number }): void {
  const { mb } = kit
  const s = makeStyle(o.colour, PART.plastic, 0.95, o.seed)
  const w = 0.085
  const r = 0.05
  if (kit.detail === 'mid') {
    mb.box(o.u, (o.v0 + o.v1) / 2, w - 0.02, 0.08, o.v1 - o.v0, 0.06, s)
    return
  }
  mb.cyl([o.u, o.v0, w], [o.u, o.v1, w], r, r, 8, s, true)
  const ms = makeStyle(0x666a6d, PART.metal, 0.9)
  const steps = Math.max(2, Math.round((o.v1 - o.v0) / 3.2))
  for (let i = 0; i <= steps; i++) {
    const y = o.v0 + ((o.v1 - o.v0) * i) / steps
    mb.box(o.u, y, w - 0.01, 0.14, 0.05, 0.06, ms)
  }
  // shoe at the bottom
  mb.cyl([o.u, o.v0 - 0.14, w], [o.u, o.v0, w], r, r, 8, s, true)
  mb.polyLocal([o.u - r, o.v0 - 0.14, w, o.u + r, o.v0 - 0.14, w, o.u + r, o.v0 - 0.22, w + 0.14, o.u - r, o.v0 - 0.22, w + 0.14], [0, 0.4, 0.9], 0, 2, s)
}

/** Vertical fin / rib and horizontal ledge used by the ribbed commercial family. */
export function addFin(kit: Kit, u: number, v0: number, v1: number, wide: number, deep: number, s: Style): void {
  const { mb } = kit
  if (kit.detail === 'mid') {
    mb.unitQuad(u - wide / 2, v0, u + wide / 2, v1, 0.09, 1, s, 0, true)
    return
  }
  if (kit.detail === 'near') mb.chamferBox(u, (v0 + v1) / 2, deep / 2, wide, v1 - v0, deep, 0.025, s)
  else mb.box(u, (v0 + v1) / 2, deep / 2, wide, v1 - v0, deep, s)
}

export function addLedge(kit: Kit, u0: number, u1: number, v: number, h: number, deep: number, s: Style): void {
  const { mb } = kit
  const cx = (u0 + u1) / 2
  if (kit.detail === 'mid') {
    mb.unitQuad(u0, v, u1, v + h, 0.08, 1, s, 0, true)
    return
  }
  if (kit.detail === 'near') mb.chamferBox(cx, v + h / 2, deep / 2, u1 - u0, h, deep, 0.03, s)
  else mb.box(cx, v + h / 2, deep / 2, u1 - u0, h, deep, s)
}

/** Concrete column / upright in front of the wall. */
export function addColumn(kit: Kit, u: number, v0: number, v1: number, wide: number, deep: number, s: Style): void {
  const { mb } = kit
  if (kit.detail === 'mid') {
    mb.unitQuad(u - wide / 2, v0, u + wide / 2, v1, 0.09, 1, s, 0, true)
    return
  }
  mb.box(u, (v0 + v1) / 2, deep / 2 - 0.02, wide, v1 - v0, deep, s)
}

/** Sagging cable between two points in the facade frame. */
export function addWire(kit: Kit, u0: number, v0: number, u1: number, v1: number, sag: number, w = 0.14): void {
  if (kit.detail !== 'near') return
  const s = makeStyle(0x1c1c1e, PART.plastic, 1)
  const segs = 4
  let pu = u0,
    pv = v0
  for (let i = 1; i <= segs; i++) {
    const t = i / segs
    const nu = u0 + (u1 - u0) * t
    const nv = v0 + (v1 - v0) * t - Math.sin(t * Math.PI) * sag
    kit.mb.cyl([pu, pv, w], [nu, nv, w], 0.013, 0.013, 4, s, false)
    pu = nu
    pv = nv
  }
}

/** Panelled door leaf (stair door, shop side door) inside an opening. */
export function addDoor(kit: Kit, o: { u0: number; u1: number; v0: number; v1: number; colour: T.ColorRepresentation; frame: Style; seed: number; grille?: Style | null }): void {
  const { mb, cut } = kit
  const w = o.u1 - o.u0
  const h = o.v1 - o.v0
  const cx = (o.u0 + o.u1) / 2
  const cy = (o.v0 + o.v1) / 2
  if (kit.detail === 'mid') {
    mb.unitQuad(o.u0, o.v0, o.u1, o.v1, 0.012, 1, makeStyle(o.colour, PART.wood, 1, o.seed))
    return
  }
  const ds = makeStyle(o.colour, PART.paint, 0.95, o.seed)
  mb.box(cx, cy, -0.12, w - 0.02, h - 0.02, 0.05, ds)
  mb.ring(cx, cy, -0.16, w, h, 0.06, 0.1, o.frame)
  // recessed panels
  const dark = cloneStyle(ds, { color: new T.Color(o.colour).multiplyScalar(0.82) })
  const ph = (h - 0.3) / 3
  for (let i = 0; i < 3; i++) mb.box(cx, o.v0 + 0.1 + ph * (i + 0.5), -0.095, w - 0.26, ph - 0.1, 0.012, dark)
  // handle
  mb.box(o.u1 - 0.16, o.v0 + h * 0.45, -0.07, 0.03, 0.14, 0.05, makeStyle(0x9a9c9e, PART.metal, 1))
  if (o.grille) cut.unitQuad(o.u0 - 0.02, o.v0, o.u1 + 0.02, o.v1 - 0.35, 0.03, 1, o.grille, 0, true)
}

/** Slim antenna mast with cross bars on the roof (world frame at x,y,z). */
export function addAntenna(mb: MeshBuilder, x: number, y: number, z: number, h: number, s: Style): void {
  mb.cyl([x, y, z], [x, y + h, z], 0.03, 0.02, 5, s, true)
  for (let i = 0; i < 4; i++) {
    const yy = y + h * (0.55 + i * 0.12)
    mb.cyl([x - 0.38 + i * 0.04, yy, z], [x + 0.38 - i * 0.04, yy, z], 0.012, 0.012, 4, s, false)
  }
}
