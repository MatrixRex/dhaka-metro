// Plans a building of the kit from a footprint: which side faces what, how each side is cut into ground-floor bays,
// which floors sit above. Pure and seeded: the same input always gives the same plan. No scene code.
//
// Ground coordinates are x/z metres. `streetDir` points from the building toward its road.
import { hashSeed, Rng } from '../buildinggen/rng.ts'
import { SHOP_KITS } from './shops/index.ts'
import { FLOOR_H, RAISED_H, SHOP_H, type BayPlan, type BuildingPlan, type BuildingType, type EdgePlan, type EdgeRole, type FloorUse, type GroundKind, type Pt, type Setback, type Style, type Trade } from './types.ts'

export interface PlanInput {
  seed: number
  type: BuildingType
  /** any simple polygon, either winding */
  footprint: Pt[]
  streetDir: Pt
  /** upper floors, above the ground floor; a shop strip never has any */
  floors?: number
  setback?: Setback
  /** metres between the kerb line and the nearest street side */
  offset?: number
  raised?: boolean
  ramp?: boolean
  /** force (or forbid) a gate or a narrow passage in the building's own front */
  gate?: boolean
  passage?: boolean
  /** by side of the normalised footprint: true where it also looks onto a road, whichever way streetDir points */
  fronts?: boolean[]
}

/** Buildings whose ground floor is shops. */
export const hasShops = (type: BuildingType) => type !== 'residential' && type !== 'office'

const TRADES: Trade[] = ['grocery', 'food', 'pharmacy', 'mobile', 'hardware', 'glassfront']

/** Widths of the bays that are not shops, metres. */
export const SPECIAL_W: Record<'gate' | 'passage' | 'stair' | 'lobby' | 'shutter', [number, number]> = {
  gate: [2.6, 3.2],
  passage: [1.0, 1.5],
  stair: [1.2, 1.6],
  lobby: [2.4, 3.4],
  shutter: [0.8, 2.6],
}

/** How far in front of a raised street side its steps reach. */
export const STAIR_RUN = 2

const WALLS = ['#e1ddd7', '#e7dcc4', '#cfd9dc', '#cfd8c4', '#e4ccc4', '#c9c6c0', '#d9c3a0', '#efe9dc']
const ACCENTS = ['#285198', '#74394c', '#2f6a72', '#a4472c', '#4c6b3c', '#8a6a2f']

const dot = (a: Pt, b: Pt) => a.x * b.x + a.z * b.z
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, z: a.z - b.z })
const cross = (a: Pt, b: Pt) => a.x * b.z - a.z * b.x

/**
 * The footprint without repeated or straight-through points, wound so that for a side a -> b the outward normal is
 * (-dz, dx): `a` is then the left end seen from outside.
 */
export function normaliseFootprint(points: Pt[]): Pt[] {
  const p = points.filter((v, i) => {
    const w = points[(i + points.length - 1) % points.length]
    return Math.hypot(v.x - w.x, v.z - w.z) > 0.02
  })
  for (let i = 0; p.length > 3 && i < p.length; i++) {
    const a = p[(i + p.length - 1) % p.length]
    const u = sub(p[i], a)
    const v = sub(p[(i + 1) % p.length], p[i])
    if (Math.abs(cross(u, v)) < 0.02 * Math.hypot(u.x, u.z) * Math.hypot(v.x, v.z) && dot(u, v) > 0) p.splice(i--, 1)
  }
  const area = p.reduce((sum, v, i) => sum + cross(v, p[(i + 1) % p.length]), 0)
  return (area > 0 ? [...p].reverse() : [...p]).map((v) => ({ x: v.x, z: v.z }))
}

/** The outward normal of a side of a normalised footprint. */
export function outward(a: Pt, b: Pt): Pt {
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1
  return { x: -(b.z - a.z) / l, z: (b.x - a.x) / l }
}

function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.z - b.z)
  const half = (list: Pt[]) => {
    const out: Pt[] = []
    for (const v of list) {
      while (out.length > 1 && cross(sub(out[out.length - 1], out[out.length - 2]), sub(v, out[out.length - 2])) <= 0) out.pop()
      out.push(v)
    }
    return out.slice(0, -1)
  }
  return [...half(p), ...half([...p].reverse())]
}

function segmentDistance(p: Pt, a: Pt, b: Pt) {
  const d = sub(b, a)
  const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)))
  return Math.hypot(p.x - a.x - d.x * t, p.z - a.z - d.z * t)
}

/** Whether a ray from `o` along `dir` meets any side of the polygon. */
function hits(o: Pt, dir: Pt, poly: Pt[]) {
  return poly.some((a, i) => {
    const e = sub(poly[(i + 1) % poly.length], a)
    const den = cross(dir, e)
    if (Math.abs(den) < 1e-9) return false
    const t = cross(sub(a, o), e) / den
    const u = cross(sub(a, o), dir) / den
    return t > 1e-3 && u >= 0 && u <= 1
  })
}

function rolesOf(poly: Pt[], street: Pt, fronts?: boolean[]): EdgeRole[] {
  const around = hull(poly)
  const facing: number[] = []
  const roles = poly.map((a, i): EdgeRole => {
    const b = poly[(i + 1) % poly.length]
    const n = outward(a, b)
    const s = dot(n, street)
    facing.push(s)
    const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }
    const recessed = Math.min(...around.map((h, j) => segmentDistance(mid, h, around[(j + 1) % around.length]))) > 0.4
    if (recessed) {
      const d = { x: n.z, z: -n.x }
      if (s > 0.7) {
        // a notch's back wall has the building standing further forward on both hands; a step back only on one
        const ahead = poly.filter((v) => dot(v, n) - dot(mid, n) > 0.5)
        if (ahead.some((v) => dot(v, d) <= dot(a, d) + 0.1) && ahead.some((v) => dot(v, d) >= dot(b, d) - 0.1)) return 'courtyard'
      } else {
        const out = { x: mid.x + n.x * 0.05, z: mid.z + n.z * 0.05 }
        if (hits(out, n, poly) && !hits(out, street, poly)) return 'courtyard'
      }
    }
    // a side on a second road is a street front too
    if (fronts?.length === poly.length && fronts[i]) return 'street'
    return s > 0.7 ? 'street' : s < -0.7 ? 'back' : 'side'
  })
  if (!roles.includes('street')) roles[facing.indexOf(Math.max(...facing))] = 'street'
  return roles
}

type Slot = { kind: BayPlan['kind']; trade?: Trade; width: number }

/** Cuts `length` into equal plain bays near `target` wide. */
function plain(length: number, kind: GroundKind, target: number): Slot[] {
  const n = Math.max(1, Math.round(length / target))
  return Array.from({ length: n }, () => ({ kind, width: length / n }))
}

const narrowest = () => Math.min(...TRADES.map((t) => SHOP_KITS[t].minW))

function filler(width: number, rng: Rng): Slot[] {
  if (width > SPECIAL_W.shutter[1]) return plain(width, 'shutter', 2)
  const kind: GroundKind = width >= 1.1 && width <= 1.8 && rng.chance(0.5) ? 'stair' : 'shutter'
  return [{ kind, width }]
}

/** Shops side by side filling `length` exactly, each within its kit's widths; what none can take is a filler bay. */
export function shopRun(length: number, rng: Rng, avoid?: Trade): Slot[] {
  const picked: { trade: Trade; min: number; max: number; want: number }[] = []
  let [min, max, want] = [0, 0, 0]
  let last = avoid
  while (want < length) {
    const fits = TRADES.filter((t) => min + SHOP_KITS[t].minW <= length + 1e-9)
    const pool = fits.filter((t) => t !== last)
    if (!fits.length) break
    const trade = rng.pick(pool.length ? pool : fits)
    const k = SHOP_KITS[trade]
    const w = rng.range(k.minW, Math.max(k.minW, k.minW + (k.maxW - k.minW) * 0.85))
    picked.push({ trade, min: k.minW, max: k.maxW, want: w })
    ;[min, max, want, last] = [min + k.minW, max + k.maxW, want + w, trade]
  }
  if (!picked.length) return length > 0.01 ? filler(length, rng) : []

  let room = length
  let gap = 0
  if (length > max) {
    gap = Math.min(Math.max(SPECIAL_W.shutter[0], length - max), length - min)
    if (gap < 0.3) gap = 0
    room = length - gap
  }
  room = Math.min(room, max)
  const shops: Slot[] = picked.map((p) => ({
    kind: 'shop',
    trade: p.trade,
    width: room < want ? p.want - (p.want - p.min) * ((want - room) / (want - min || 1)) : p.want + (p.max - p.want) * ((room - want) / (max - want || 1)),
  }))
  if (length - room > 0.01) shops.splice(rng.int(0, shops.length), 0, ...filler(length - room, rng))
  return shops
}

/** A shop front: the special ways in, at random places among the shops. */
function shopFront(length: number, specials: ('passage' | 'gate' | 'stair')[], rng: Rng): Slot[] {
  const taken: Slot[] = []
  let left = length
  for (const kind of specials) {
    const [lo, hi] = SPECIAL_W[kind]
    const width = Math.min(rng.range(lo, hi), left - narrowest())
    if (width < lo) continue
    taken.push({ kind, width })
    left -= width
  }
  if (!taken.length) return shopRun(length, rng)
  // the shops between the ways in: split what is left into stretches that each hold at least one
  const stretches = Math.min(taken.length + 1, Math.max(1, Math.floor(left / (narrowest() + 0.6))))
  const widths: number[] = []
  let rest = left
  for (let i = stretches; i > 1; i--) {
    const w = Math.max(narrowest(), Math.min(rest - narrowest() * (i - 1), (rest / i) * rng.range(0.7, 1.3)))
    widths.push(w)
    rest -= w
  }
  widths.push(rest)
  const out: Slot[] = []
  // ways in stand between the stretches, or at an end when there are more of them than gaps
  const lead = rng.chance(0.5) && taken.length >= stretches ? 1 : 0
  if (lead) out.push(taken[0])
  widths.forEach((w, i) => {
    out.push(...shopRun(w, rng, [...out].reverse().find((s) => s.trade)?.trade))
    if (taken[i + lead]) out.push(taken[i + lead])
  })
  out.push(...taken.slice(widths.length + lead))
  return out
}

/** A front without shops: one entrance, perhaps a car gate, plain bays between. */
function houseFront(length: number, gate: boolean, rng: Rng): Slot[] {
  const taken: Slot[] = []
  let left = length
  for (const kind of gate ? (['lobby', 'gate'] as const) : (['lobby'] as const)) {
    const [lo, hi] = SPECIAL_W[kind]
    const width = Math.min(rng.range(lo, hi), left)
    if (width < lo) continue
    taken.push({ kind, width })
    left -= width
  }
  if (!taken.length) return [{ kind: 'lobby', width: length }]
  // too little over for a bay of its own: the entrance takes it
  if (left < 1.2) {
    taken[0].width += left
    return taken
  }
  const out = plain(left, 'home', 3)
  for (const s of taken) out.splice(rng.int(0, out.length), 0, s)
  return out
}

function rollFloors(type: BuildingType, rng: Rng): FloorUse[] | number {
  if (type === 'strip') return 0
  if (type === 'shophouse') return rng.int(1, 4)
  if (type === 'market') return rng.int(2, 4)
  if (type === 'office') return rng.int(3, 7)
  return rng.int(3, 6)
}

function floorUses(type: BuildingType, count: number, rng: Rng): FloorUse[] {
  const lower = count > 3 ? rng.int(1, 2) : 1
  const front: FloorUse = rng.chance(0.6) ? 'showroom' : 'bank'
  const second: FloorUse = front === 'bank' ? 'showroom' : 'bank'
  return Array.from({ length: count }, (_, i): FloorUse => {
    if (type === 'market') return 'market'
    if (type === 'office') return 'office'
    if (type !== 'mixed') return 'residential'
    return i >= lower ? 'office' : i ? second : front
  })
}

const RAISED_CHANCE: Record<BuildingType, number> = { strip: 0, shophouse: 0.12, mixed: 0.22, market: 0.08, residential: 0.45, office: 0.5 }
const GATE_CHANCE: Record<BuildingType, number> = { strip: 0.08, shophouse: 0.15, mixed: 0.1, market: 0.05, residential: 0.5, office: 0.5 }
const PASSAGE_CHANCE: Record<BuildingType, number> = { strip: 0.15, shophouse: 0.22, mixed: 0.14, market: 0.1, residential: 0, office: 0 }

export function planBuilding(input: PlanInput): BuildingPlan {
  const { seed, type } = input
  const poly = normaliseFootprint(input.footprint)
  const sl = Math.hypot(input.streetDir.x, input.streetDir.z) || 1
  const streetDir = { x: input.streetDir.x / sl, z: input.streetDir.z / sl }
  // one stream a decision, so overriding one leaves the others alone
  const rng = (key: string) => new Rng(hashSeed('building', seed, key))
  const shops = hasShops(type)

  const rolledFloors = rollFloors(type, rng('floors')) as number
  const count = type === 'strip' ? 0 : Math.max(0, Math.round(input.floors ?? rolledFloors))
  const raised = input.raised ?? rng('raised').chance(RAISED_CHANCE[type])
  const ramp = raised && (input.ramp ?? rng('ramp').chance(0.5))
  const setRng = rng('setback')
  // shops stand at the street; a raised floor needs room for its steps
  const setback: Setback = input.setback ?? (!shops ? 'wall' : raised || setRng.chance(0.35) ? 'back' : 'kerb')
  const offsetRng = rng('offset')
  const rolled = setback === 'wall' ? offsetRng.range(2.6, 4.5) : setback === 'back' ? offsetRng.range(1, 2.4) : offsetRng.range(0.05, 0.3)
  const offset = input.offset ?? (raised ? Math.max(rolled, STAIR_RUN + 0.15) : rolled)

  const styleRng = rng('style')
  const style: Style = {
    wall: styleRng.pick(WALLS),
    trim: styleRng.pick(['#c8c6bf', '#b9b2a4', '#d6d2c8']),
    accent: styleRng.pick(ACCENTS),
    frame: styleRng.pick(['#5f6f78', '#6b4a34', '#37454f', '#8b8d8a']),
    grille: styleRng.pick(['#2f3a36', '#1f2f4a', '#5a2a24', '#3a3a3a']),
    surface: styleRng.chance(0.2) ? 'brick' : 'plaster',
  }

  const roles = rolesOf(poly, streetDir, input.fronts)
  const lengths = poly.map((a, i) => Math.hypot(poly[(i + 1) % poly.length].x - a.x, poly[(i + 1) % poly.length].z - a.z))
  // the ways in go on the longest street side
  const main = roles.reduce((best, r, i) => (r === 'street' && (best < 0 || lengths[i] > lengths[best]) ? i : best), -1)
  const way = rng('ways')
  // a raised floor leaves no level way in from the road
  const gate = input.gate ?? (way.chance(GATE_CHANCE[type]) && !raised)
  const passage = input.passage ?? (way.chance(PASSAGE_CHANCE[type]) && !raised)

  const edges = poly.map((a, i): EdgePlan => {
    const b = poly[(i + 1) % poly.length]
    const role = roles[i]
    const length = lengths[i]
    const r = rng(`edge${i}`)
    let slots: Slot[]
    if (role === 'street' && shops) {
      const specials: ('passage' | 'gate' | 'stair')[] = []
      if (i === main) {
        if (passage) specials.push('passage')
        if (gate) specials.push('gate')
        if (count > 0) specials.push('stair')
      }
      slots = shopFront(length, specials, r)
    } else if (role === 'street') slots = i === main ? houseFront(length, gate, r) : plain(length, 'home', 3)
    else if (role === 'courtyard' && shops && length >= narrowest()) slots = shopRun(length, r)
    else slots = plain(length, 'home', 3)

    let at = 0
    const bays = slots.map((s, j): BayPlan => {
      // the last bay takes up whatever rounding left
      const width = j === slots.length - 1 ? length - at : s.width
      const bay: BayPlan = { kind: s.kind, x: at + width / 2, width, seed: hashSeed(seed, 'bay', i, j) % 1000000 }
      if (s.trade) bay.trade = s.trade
      at += width
      return bay
    })
    return { a, b, role, length, bays }
  })

  return { seed, type, setback, offset, lift: raised ? RAISED_H : 0, ramp, groundH: SHOP_H, floorH: FLOOR_H, floors: floorUses(type, count, rng('uses')), style, edges, footprint: poly, streetDir }
}

/** A rectangle, or a U open to the street (+z), its front at z = 0 and its middle at x = `cx`. */
export function blockShape(shape: 'rect' | 'u' | 'l', cx: number, width: number, depth: number, front = 0): Pt[] {
  const [x0, x1, z0, z1] = [cx - width / 2, cx + width / 2, front - depth, front]
  if (shape === 'u') {
    const [n0, n1, nz] = [x0 + width * 0.29, x1 - width * 0.29, z1 - depth * 0.45]
    return [{ x: x0, z: z1 }, { x: n0, z: z1 }, { x: n0, z: nz }, { x: n1, z: nz }, { x: n1, z: z1 }, { x: x1, z: z1 }, { x: x1, z: z0 }, { x: x0, z: z0 }]
  }
  if (shape === 'l') {
    const [mx, mz] = [x0 + width * 0.55, z1 - depth * 0.35]
    return [{ x: x0, z: z1 }, { x: mx, z: z1 }, { x: mx, z: mz }, { x: x1, z: mz }, { x: x1, z: z0 }, { x: x0, z: z0 }]
  }
  return [{ x: x0, z: z1 }, { x: x1, z: z1 }, { x: x1, z: z0 }, { x: x0, z: z0 }]
}

export type BlockOverrides = Partial<Pick<PlanInput, 'floors' | 'setback' | 'raised' | 'ramp'>>

/**
 * A demo street: a row of mixed buildings along a straight road (the kerb line is z = 0, the road on +z), one of
 * them a U, and behind each front with a passage an inner building.
 */
export function planBlock(seed: number, overrides: BlockOverrides = {}): BuildingPlan[] {
  const rng = new Rng(hashSeed('block', seed))
  const list: { type: BuildingType; shape: 'rect' | 'u'; passage?: boolean; raised?: boolean; gate?: boolean }[] = [
    { type: 'mixed', shape: 'u', raised: false },
    { type: 'shophouse', shape: 'rect', passage: true, raised: false },
    { type: 'strip', shape: 'rect' },
    { type: 'residential', shape: 'rect' },
    { type: 'market', shape: 'rect', raised: false },
    { type: 'mixed', shape: 'rect', raised: true },
    { type: 'office', shape: 'rect' },
  ]
  for (let i = list.length - 1; i > 0; i--) {
    const j = rng.int(0, i)
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  const sizes = list.map((p) => ({
    width: p.shape === 'u' ? rng.range(17, 20) : p.type === 'strip' ? rng.range(10, 15) : rng.range(9, 14),
    depth: p.shape === 'u' ? rng.range(12, 14) : p.type === 'strip' ? rng.range(4.5, 6) : rng.range(8, 12),
    gap: rng.chance(0.3) ? rng.range(0.8, 2) : 0.06,
  }))
  let x = -sizes.reduce((sum, s, i) => sum + s.width + (i ? s.gap : 0), 0) / 2
  const out: BuildingPlan[] = []
  list.forEach((p, i) => {
    const { width, depth, gap } = sizes[i]
    if (i) x += gap
    const cx = x + width / 2
    x += width
    const input: PlanInput = { seed: hashSeed(seed, 'house', i) % 1000000, type: p.type, footprint: blockShape(p.shape, cx, width, depth), streetDir: { x: 0, z: 1 }, passage: p.passage, gate: p.gate, raised: p.raised, ...stripped(overrides) }
    // the offset is known only once planned: plan, then stand the footprint that far back from the kerb
    const { offset } = planBuilding(input)
    const plan = planBuilding({ ...input, offset, footprint: blockShape(p.shape, cx, width, depth, -offset) })
    out.push(plan)
    for (const edge of plan.edges) {
      const bay = edge.role === 'street' ? edge.bays.find((b) => b.kind === 'passage') : undefined
      if (!bay) continue
      const at = edge.a.x + ((edge.b.x - edge.a.x) * bay.x) / edge.length
      const front = -offset - depth - rng.range(1.6, 2.6)
      out.push(planBuilding({ seed: hashSeed(seed, 'inner', i) % 1000000, type: 'residential', footprint: blockShape('rect', at, rng.range(7, 10), rng.range(7, 9), front), streetDir: { x: 0, z: 1 }, setback: 'back', offset: -front, raised: false, floors: rng.int(3, 5) }))
    }
  })
  return out
}

/** Only the overrides that are set, so an absent one does not replace a building's own choice. */
const stripped = (o: BlockOverrides): BlockOverrides => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))
