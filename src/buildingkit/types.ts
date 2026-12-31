// The building kit's contract. A building is a footprint whose sides are cut into bays; each bay of each floor is
// drawn by one module. Modules draw about their own bay: x across (-width/2..width/2), y up from the bay's floor,
// z = 0 the facade plane and +z out toward whoever looks. Pure types and constants: no three.js scene code.
import type { Rng } from '../buildinggen/rng.ts'
import type { Kit } from '../shopgen/kit/ctx.ts'
import type { SignRect } from '../shopgen/kit/assemble.ts'
import type { Lamp, SignPlan } from '../shopgen/layout.ts'

/** A shop bay's height, footpath to the first floor slab. Signs, awnings and all stay under it. */
export const SHOP_H = 3.6
/** An upper floor's height. */
export const FLOOR_H = 3.1
/** How far a raised ground floor stands above the road. */
export const RAISED_H = 1.6
/** How far a bay module may reach back from the facade. */
export const BAY_DEPTH = 0.9

export type Trade = 'grocery' | 'food' | 'pharmacy' | 'mobile' | 'hardware' | 'glassfront'
export type FloorUse = 'showroom' | 'bank' | 'market' | 'office' | 'residential'
/** ground-floor bays that are not a shop */
export type GroundKind = 'gate' | 'passage' | 'stair' | 'shutter' | 'home' | 'lobby'
export type BuildingType = 'strip' | 'shophouse' | 'mixed' | 'market' | 'residential' | 'office'
export type Setback = 'kerb' | 'back' | 'wall'
export type EdgeRole = 'street' | 'side' | 'courtyard' | 'back'

export interface Pt {
  x: number
  z: number
}

/** A building's colours. `frame` and `grille` are painted metal or wood. */
export interface Style {
  wall: string
  trim: string
  accent: string
  frame: string
  grille: string
  surface: 'plaster' | 'brick'
}

export interface BayPlan {
  /** 'shop' when `trade` is set */
  kind: 'shop' | GroundKind
  trade?: Trade
  /** centre, measured along the edge from its left end as seen from outside */
  x: number
  width: number
  seed: number
}

export interface EdgePlan {
  /** ends in metres, `a` on the left as seen from outside */
  a: Pt
  b: Pt
  role: EdgeRole
  length: number
  /** ground-floor bays, left to right; upper floors share their lines */
  bays: BayPlan[]
}

export interface BuildingPlan {
  seed: number
  type: BuildingType
  setback: Setback
  /** metres between the kerb line and the nearest street side */
  offset: number
  /** the ground floor's height above the road: 0, or RAISED_H */
  lift: number
  ramp: boolean
  groundH: number
  floorH: number
  /** upper floors, first floor first; empty for a shop strip */
  floors: FloorUse[]
  style: Style
  edges: EdgePlan[]
  /** the footprint as planned: no spare points, and wound so each edge's a is its left end seen from outside */
  footprint: Pt[]
  /** unit, from the building toward its road */
  streetDir: Pt
}

/** What a floor module or a street module is told about its bay. */
export interface BayCtx {
  kit: Kit
  width: number
  height: number
  seed: number
  rng: Rng
  style: Style
  role: EdgeRole
}

export type BayModule = (c: BayCtx) => void

/** A planned shop as a building needs it. */
export interface SlotShop {
  width: number
  sign: SignPlan
  lamps: Lamp[]
  age: { wear: number; weather: number }
}

/**
 * One trade's shop, fitted to a bay. `build` draws the whole bay face up to SHOP_H (pier strips, wall over the
 * opening, step, frame, awning, sign, shutter, room and goods) and nothing above it, behind BAY_DEPTH or beside it.
 */
export interface ShopKit<P extends SlotShop = SlotShop> {
  trade: Trade
  /** the atlas's folder under public/ */
  atlas: string
  minW: number
  maxW: number
  /** food shops' boards carry dishes cut from the atlas */
  dishes?: boolean
  /** a normal map for hanging cloth */
  cloth?: string
  /** where the sponsors' goods are, when the atlas has none */
  sponsors?: string
  plan(seed: number, width: number): P
  build(kit: Kit, shop: P, rect: SignRect): void
}
