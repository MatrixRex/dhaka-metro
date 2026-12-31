// Builds planned buildings into geometry, one layer per atlas (a layer is one material): many buildings merge into
// each. The shell, floor modules, ground modules and grocery shops go in the base layer; every other trade goes in
// the layer of its kit's atlas.
import * as T from 'three'
import { hashSeed, Rng } from '../buildinggen/rng.ts'
import type { ShopArt } from '../shopgen/assets'
import { Builder, type Look } from '../shopgen/build.ts'
import type { SignRect } from '../shopgen/kit/assemble'
import { createKit, type Kit, type TargetMeta } from '../shopgen/kit/ctx.ts'
import type { Lamp, SignPlan } from '../shopgen/layout'
import { KIND, MAX_SHOPS } from '../shopgen/kinds.ts'
import type { ShopSurfaces } from '../shopgen/shared'
import { FLOOR_MODULES } from './floors/index.ts'
import { SHOP_KITS } from './shops/index.ts'
import { boundaryWall, GROUND_MODULES, raisedBase } from './street/index.ts'
import { plainSide } from './shell.ts'
import { BAY_DEPTH, type BayCtx, type BayModule, type BayPlan, type BuildingPlan, type EdgePlan, type Pt, type SlotShop, type Trade } from './types.ts'

/** The atlas the shell, the modules and the grocery shops are drawn from. */
export const BASE_ATLAS = SHOP_KITS.grocery.atlas
/** Every atlas a building may draw from, the base one first. */
export const ATLASES = [...new Set([BASE_ATLAS, ...Object.values(SHOP_KITS).map((k) => k.atlas)])]

/** Lamp and age slot of everything that has none of its own: walls, floors, and shops past the material's limit. */
const DARK = MAX_SHOPS - 1
const PARAPET = 0.9

export interface Layer {
  atlas: string
  b: Builder
  kit: Kit
  /** this layer's boards in `signsOf` order, from `drawSigns`; set before building */
  rects: SignRect[]
  /** for the game: picks a shop's board from drawn ones, overwriting its words and colours; `rects` is then unused */
  pick?: (shop: SlotShop, bay: BayPlan) => SignRect
  /** for the game's material: no lamp lists, a shop's unit only says that it is lit, and 0 that it is not */
  baked: boolean
  /** boards taken so far */
  signs: number
  /** per unit, in world space, for the material's `setLamps` and `setAges` */
  lamps: Lamp[][]
  ages: { wear: number; weather: number }[]
  /** whether anything was drawn; an unused layer's builder has nothing to build */
  used: boolean
}

export type Layers = Map<string, Layer>

export function createLayer(atlas: string, art: ShopArt, meta: TargetMeta, shared: ShopSurfaces, lod: 0 | 1, rects: SignRect[] = []): Layer {
  const b = new Builder(art.meta)
  return { atlas, b, kit: createKit(b, meta, shared, lod), rects, baked: false, signs: 0, lamps: [], ages: [], used: false }
}

export interface ShopRef {
  atlas: string
  trade: Trade
  shop: SlotShop
  plan: BuildingPlan
  edge: EdgePlan
  bay: BayPlan
}

const planShop = (bay: BayPlan) => SHOP_KITS[bay.trade!].plan(bay.seed, bay.width)

/** Every shop of the buildings, in the order they are built. */
export function shopsOf(plans: BuildingPlan[]): ShopRef[] {
  return plans.flatMap((plan) =>
    plan.edges.flatMap((edge) =>
      edge.bays.filter((b) => b.kind === 'shop').map((bay) => ({ atlas: SHOP_KITS[bay.trade!].atlas, trade: bay.trade!, shop: planShop(bay), plan, edge, bay })),
    ),
  )
}

/** Each atlas's boards, in the order `buildBuilding` takes their places in that layer's sign picture. */
export function signsOf(plans: BuildingPlan[]): Map<string, SignPlan[]> {
  const out = new Map<string, SignPlan[]>(ATLASES.map((a) => [a, []]))
  for (const s of shopsOf(plans)) out.get(s.atlas)!.push(s.shop.sign)
  return out
}

/** The unit of everything that is no shop. */
const darkUnit = (layer: Layer) => (layer.baked ? 0 : DARK)

/** A planned shop, ready to draw, and where its board's picture is. */
export function openShop(layer: Layer, bay: BayPlan) {
  const shop = planShop(bay)
  const rect: SignRect = layer.pick?.(shop, bay) ?? layer.rects[layer.signs++] ?? [0, 0, 0, 0]
  return { shop, rect }
}

/** A side's frame: where local (x along the side, z out of it) lands in the world. */
export function sideFrame(edge: EdgePlan, origin: { x: number; z: number }) {
  const dx = (edge.b.x - edge.a.x) / edge.length
  const dz = (edge.b.z - edge.a.z) / edge.length
  // the outward normal is (-dz, dx)
  return {
    yaw: Math.atan2(-dz, dx),
    at: (along: number, out = 0): Pt => ({ x: origin.x + edge.a.x + dx * along - dz * out, z: origin.z + edge.a.z + dz * along + dx * out }),
  }
}

export function layerOf(layers: Layers, atlas: string) {
  const layer = layers.get(atlas)
  if (!layer) throw new Error(`no layer for atlas ${atlas}`)
  layer.used = true
  return layer
}

function ground(plan: BuildingPlan, edge: EdgePlan, origin: { x: number; y: number; z: number }, layers: Layers) {
  const f = sideFrame(edge, origin)
  const y = origin.y + plan.lift
  for (const bay of edge.bays) {
    const at = f.at(bay.x)
    const seed = (bay.seed % 9973) / 9973
    if (bay.kind !== 'shop') {
      module(layerOf(layers, BASE_ATLAS), plan, edge, GROUND_MODULES[bay.kind], bay, at, y, f.yaw, plan.groundH, bay.seed)
      continue
    }
    const layer = layerOf(layers, SHOP_KITS[bay.trade!].atlas)
    const { shop, rect } = openShop(layer, bay)
    const unit = layer.baked ? 1 + (bay.seed % (MAX_SHOPS - 1)) : layer.lamps.length < DARK ? layer.lamps.length : DARK
    if (!layer.baked && unit < DARK) {
      const [cos, sin] = [Math.cos(f.yaw), Math.sin(f.yaw)]
      // a tube is measured along world x, which a turned side no longer follows: a point then
      layer.lamps.push(shop.lamps.map((l) => ({ ...l, x: at.x + l.x * cos + l.z * sin, y: y + l.y, z: at.z - l.x * sin + l.z * cos, len: Math.abs(sin) < 0.01 ? l.len : 0 })))
      layer.ages.push(shop.age)
    }
    const b = layer.b
    b.unit = unit
    b.seed = seed
    b.placed(at.x, y, at.z, f.yaw, () => SHOP_KITS[bay.trade!].build(layer.kit, shop, rect))
  }
}

function module(layer: Layer, plan: BuildingPlan, edge: EdgePlan, draw: BayModule, bay: BayPlan, at: Pt, y: number, yaw: number, height: number, seed: number) {
  const b = layer.b
  b.unit = darkUnit(layer)
  b.seed = (seed % 9973) / 9973
  const ctx: BayCtx = { kit: layer.kit, width: bay.width, height, seed, rng: new Rng(seed), style: plan.style, role: edge.role }
  b.placed(at.x, y, at.z, yaw, () => draw(ctx))
}

/** The plinth under a raised floor, its steps and the way down to parking. */
function plinth(plan: BuildingPlan, edge: EdgePlan, origin: { x: number; y: number; z: number }, kit: Kit, rampHere: boolean) {
  const f = sideFrame(edge, origin)
  const mid = f.at(edge.length / 2)
  const half = edge.length / 2
  const entered = edge.role === 'street' || (edge.role === 'courtyard' && edge.bays.some((b) => b.kind === 'shop'))
  kit.b.placed(mid.x, origin.y, mid.z, f.yaw, () => {
    if (!entered) return kit.wall(-half, half, 0, plan.lift, 0, 'plaster', '#a39d92')
    const rampX = rampHere && edge.length >= 5.5 ? (plan.seed % 2 ? 1 : -1) * (half - 1.6) : null
    const stairs: number[] = []
    const clear = (x: number, gap: number) => stairs.every((s) => Math.abs(s - x) >= gap) && (rampX === null || Math.abs(x - rampX) >= 2.1)
    // the ways up first, then enough among the shops that none is far from one
    const wanted = [...edge.bays.filter((b) => b.kind === 'stair' || b.kind === 'lobby'), ...edge.bays.filter((b) => b.kind === 'shop')]
    for (const bay of wanted) {
      const x = Math.max(-half + 0.65, Math.min(half - 0.65, bay.x - half))
      if (clear(x, bay.kind === 'shop' ? 5.5 : 1.3)) stairs.push(x)
    }
    // inside a notch one flight is enough
    // the steps stop short of the kerb, or of the plot's wall
    const out = Math.max(1, Math.min(2.2, plan.offset - (plan.setback === 'wall' ? 0.35 : 0.12)))
    raisedBase(kit, { width: edge.length, lift: plan.lift, stairs: edge.role === 'courtyard' ? stairs.slice(0, 1) : stairs, rampX, style: plan.style, out })
  })
}

/** The wall along the kerb line of a set-back plot, its gate before the way in, and returns back to the building. */
function compound(plan: BuildingPlan, origin: { x: number; y: number; z: number }, kit: Kit) {
  const s = plan.streetDir
  // across the plot (x) and toward the road (z)
  const local = (v: Pt) => ({ x: v.x * s.z - v.z * s.x, z: v.x * s.x + v.z * s.z })
  const points = plan.footprint.map(local)
  const x0 = Math.min(...points.map((p) => p.x))
  const x1 = Math.max(...points.map((p) => p.x))
  const front = Math.max(...points.map((p) => p.z)) + plan.offset
  const entrance = (kind: 'gate' | 'lobby') => {
    for (const e of plan.edges) {
      if (e.role !== 'street') continue
      const bay = e.bays.find((b) => b.kind === kind)
      if (bay) return local({ x: e.a.x + ((e.b.x - e.a.x) * bay.x) / e.length, z: e.a.z + ((e.b.z - e.a.z) * bay.x) / e.length }).x
    }
    return undefined
  }
  const gateW = Math.min(3, x1 - x0 - 0.8)
  const centre = (x0 + x1) / 2
  const gateX = Math.max(-(x1 - x0) / 2 + gateW / 2 + 0.3, Math.min((x1 - x0) / 2 - gateW / 2 - 0.3, (entrance('gate') ?? entrance('lobby') ?? centre) - centre))
  kit.b.placed(origin.x, origin.y, origin.z, Math.atan2(s.x, s.z), () => {
    kit.b.placed(centre, 0, front, 0, () => // no room for a guard's hut before raised steps or in a shallow yard
      boundaryWall(kit, { width: x1 - x0, gateX, gateW, seed: plan.seed, style: plan.style, booth: plan.lift > 0 || plan.offset < 1.8 ? false : undefined }))
    for (const [x, inner] of [[x0, x0 + 0.18], [x1 - 0.18, x1]]) {
      const edgeX = x === x0 ? x0 : x1
      const from = Math.max(...points.filter((p) => Math.abs(p.x - edgeX) < 0.3).map((p) => p.z))
      const [surface, colour] = plan.style.surface === 'brick' ? (['brick', '#e3cfc2'] as const) : (['plaster', plan.style.wall] as const)
      kit.block(x, inner, 0, 1.9, from, front - 0.02, surface, colour, {}, 'lrt')
    }
  })
}

/** A point of the footprint at least `margin` from every side, or null when none was found. */
function roofSpot(poly: Pt[], margin: number, rng: Rng): Pt | null {
  const xs = poly.map((p) => p.x)
  const zs = poly.map((p) => p.z)
  for (let tries = 0; tries < 40; tries++) {
    const p = { x: rng.range(Math.min(...xs), Math.max(...xs)), z: rng.range(Math.min(...zs), Math.max(...zs)) }
    let odd = false
    let near = Infinity
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]
      if (a.z > p.z !== b.z > p.z && p.x < a.x + ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z)) odd = !odd
      const [dx, dz] = [b.x - a.x, b.z - a.z]
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)))
      near = Math.min(near, Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t))
    })
    if (odd && near >= margin) return p
  }
  return null
}

/** Roof slab, parapet and what stands on a roof. */
export function roof(plan: BuildingPlan, origin: { x: number; y: number; z: number }, kit: Kit, top: number) {
  const b = kit.b
  const layer = kit.shared.layers.plaster
  const y = origin.y + top
  const contour = plan.footprint.map((p) => new T.Vector2(p.x, p.z))
  const slab: Look = { kind: KIND.surf, tint: layer.layer, colour: '#9a958a' }
  for (const face of T.ShapeUtils.triangulateShape(contour, [])) {
    let [i, j, k] = face
    const p = plan.footprint
    // wound to face up
    if ((p[j].z - p[i].z) * (p[k].x - p[i].x) - (p[j].x - p[i].x) * (p[k].z - p[i].z) < 0) [j, k] = [k, j]
    const at = [i, j, k].map((n): [number, number, number] => [origin.x + p[n].x, y, origin.z + p[n].z])
    const uv = [b.white.x, b.white.y]
    const local = [50, 50, 100, 100]
    b.tri(at, [[0, 1, 0], [0, 1, 0], [0, 1, 0]], [uv, uv, uv], [local, local, local], slab, [i, j, k].map((n) => [p[n].x / layer.w, p[n].z / layer.h]))
  }

  const high = plan.floors.length ? PARAPET : 0.28
  const surface = plan.style.surface
  plan.edges.forEach((edge, i) => {
    const f = sideFrame(edge, origin)
    const mid = f.at(edge.length / 2)
    const half = edge.length / 2
    // a hair apart, so two parapets' tops never fight at a corner
    const h = high + (i % 2) * 0.004
    b.placed(mid.x, y, mid.z, f.yaw, () => {
      kit.wall(-half, half, -0.02, h, 0.02, surface, plan.style.wall)
      kit.sheet([half, 0, -0.14], [-edge.length, 0, 0], [0, h, 0], surface, plan.style.wall)
      kit.block(-half, half, h, h + 0.07, -0.17, 0.06, 'plaster', plan.style.trim, {}, 'flrtb')
    })
  })

  const rng = new Rng(hashSeed(plan.seed, 'roof'))
  const yaw = Math.atan2(plan.streetDir.x, plan.streetDir.z)
  const head = plan.floors.length ? roofSpot(plan.footprint, 2, rng) : null
  if (head) {
    b.placed(origin.x + head.x, y, origin.z + head.z, yaw, () => {
      kit.block(-1.2, 1.2, 0, 2.3, -1.3, 1.3, surface, plan.style.wall, {}, 'flrt')
      kit.sheet([1.2, 0, -1.3], [-2.4, 0, 0], [0, 2.3, 0], surface, plan.style.wall)
      kit.block(-1.35, 1.35, 2.3, 2.42, -1.45, 1.45, 'plaster', plan.style.trim, {}, 'flrtb')
      b.card(-0.45, 0.45, 0, 1.95, 1.31, kit.flat('#4a3b30'))
    })
  }
  const tanks = plan.floors.length ? rng.int(1, 3) : rng.int(0, 1)
  for (let t = 0; t < tanks; t++) {
    const p = roofSpot(plan.footprint, 0.9, rng)
    if (!p || (head && Math.hypot(p.x - head.x, p.z - head.z) < 2.6)) continue
    const colour = rng.pick(['#1f2224', '#1f2224', '#2c5b8c', '#d8d4c8'])
    b.placed(origin.x + p.x, y, origin.z + p.z, yaw, () => {
      if (kit.near) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.box(sx * 0.4 - 0.04, sx * 0.4 + 0.04, 0, 0.55, sz * 0.4 - 0.04, sz * 0.4 + 0.04, { colour: '#6f6a62' }, ['front', 'back', 'left', 'right'])
      kit.block(-0.55, 0.55, 0.55, 0.65, -0.55, 0.55, 'plaster', '#b9b4a8', {}, 'flrtb')
      b.lathe(0, 0.65, 0, [[0.56, 0], [0.56, 1], [0.34, 1.14], [0.18, 1.15]], kit.near ? 12 : 7, { colour })
    })
  }
}

/** A dark wall behind every bay's depth, so a gap in a module never shows the sky through the building. */
function backing(plan: BuildingPlan, edge: EdgePlan, origin: { x: number; y: number; z: number }, kit: Kit, top: number) {
  const f = sideFrame(edge, origin)
  const mid = f.at(edge.length / 2)
  const half = edge.length / 2 - Math.min(BAY_DEPTH, edge.length / 2 - 0.05)
  kit.b.placed(mid.x, origin.y, mid.z, f.yaw, () => kit.b.card(-half, half, 0, top, -BAY_DEPTH - 0.02, { colour: '#2b2824', deep: 0.8 }))
}

/**
 * Draws one building into the layers, its plan's ground coordinates offset by `origin`. `lod` must be the one the
 * layers were made with.
 */
export function buildBuilding(plan: BuildingPlan, origin: { x: number; y?: number; z: number }, layers: Layers, lod: 0 | 1, plainSides = false) {
  const o = { x: origin.x, y: origin.y ?? 0, z: origin.z }
  const base = layerOf(layers, BASE_ATLAS)
  if (base.kit.lod !== lod) throw new Error('the layers were made for another level of detail')
  const top = plan.lift + plan.groundH + plan.floors.length * plan.floorH
  const rampEdge = plan.ramp ? plan.edges.filter((e) => e.role === 'street').sort((a, b) => b.length - a.length)[0] : undefined
  const shell = () => {
    base.b.unit = darkUnit(base)
    base.b.seed = (plan.seed % 9973) / 9973
  }

  for (const edge of plan.edges) {
    shell()
    // sides and backs as the game has them: painted wall and windows, a few triangles
    if (plainSides && (edge.role === 'side' || edge.role === 'back')) {
      plainSide(plan, edge, o, base.kit)
      continue
    }
    backing(plan, edge, o, base.kit, top)
    if (plan.lift > 0) plinth(plan, edge, o, base.kit, edge === rampEdge)
    ground(plan, edge, o, layers)
    plan.floors.forEach((use, i) => {
      const f = sideFrame(edge, o)
      for (const bay of edge.bays) module(base, plan, edge, FLOOR_MODULES[use], bay, f.at(bay.x), o.y + plan.lift + plan.groundH + i * plan.floorH, f.yaw, plan.floorH, hashSeed(bay.seed, 'floor', i) % 1000000)
    })
  }
  shell()
  roof(plan, o, base.kit, top)
  if (plan.setback === 'wall') compound(plan, o, base.kit)
}
