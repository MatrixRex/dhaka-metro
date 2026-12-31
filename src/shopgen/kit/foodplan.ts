// Pure, seeded assembler: one food shop as plain data. Metres, x centred on the shop, y up from the pavement,
// z = 0 the facade and the shop running to -z. The levels of detail are built from the same plan.
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import type { Lamp, SignPlan } from '../layout.ts'
import { SIGN_COLOURS } from '../names.ts'
import type { Food } from './food.ts'

export type FoodKind = 'snack' | 'biryani' | 'rice'
export type FoodAwning = 'tarp' | 'tin' | 'slab'

/** What stands out front, each with its left edge `x`. */
export type Stand =
  | { kind: 'case'; x: number; w: number; stock: Food[][] }
  | { kind: 'trays'; x: number; w: number; foods: Food[] }
  | { kind: 'pots'; x: number; w: number; pots: number; radius: number }
  | { kind: 'desk'; x: number; w: number }
  | { kind: 'grill'; x: number; w: number }
  | { kind: 'bin'; x: number; w: number; colour: string }
  | { kind: 'cooler'; x: number; w: number; tint: number }

export interface FoodPlan {
  seed: number
  kind: FoodKind
  state: 'open' | 'half' | 'closed'
  /** down to `y0`; none on a shop wide open */
  shutter: { colour: string; y0: number } | null
  width: number
  height: number
  age: { wear: number; weather: number }
  openL: number
  openR: number
  openTop: number
  step: number
  wall: string
  frame: string
  paint: string
  /** the tiled lower wall */
  tiles: 'wall_tiles' | 'mosaic'
  decor: ('wall_menu' | 'wall_picture' | 'calendar')[]
  basin: boolean
  gates: boolean
  stools: { x: number; z: number; colour: string }[]
  /** tables per side of the room, left then right */
  tables: [number, number]
  stands: Stand[]
  /** where the room's back wall stands, when not at ROOM: a building bay is shallower */
  room?: number
  sign: SignPlan
  awning: { kind: FoodAwning; wallY: number; lipY: number; out: number; tints: string[] }
  lamps: Lamp[]
}

export const ROOM = -1.65
/** the furthest the step runs out in front */
export const STEP_OUT = 0.66

const WALLS = ['#c6c0b2', '#c2a898', '#b7c0bd', '#d0c29a', '#bdb7a8', '#b9a9a0', '#aebbb0']
const FRAMES = ['#a8a394', '#8ea0a2', '#8d8a80', '#7f9a86', '#a58668']
const PAINTS = ['#b6917f', '#b9ab85', '#8fa394', '#a87c34', '#9aa6b4', '#c0a58c']
const TIN = [['#d2d3d3', '#d0d1d1', '#d5d3d0', '#d8d4cf'], ['#d5cfc6', '#cbc3ba', '#d1d3d3', '#cfc8bf'], ['#c3d2dc', '#bccbd6', '#d0d1d1']]
const STOOLS = ['#2b5190', '#8a2b23', '#2f6b4a']
const SHUTTERS = ['#c4c6c4', '#3f74a8', '#3f8a5e', '#a8503f', '#d0a63a', '#2f8890', '#8a8f96', '#7d6a93']
/** the drinks brands, in BRANDS' order: nobody sells biryani under a detergent's board */
const DRINKS = [0, 1, 2, 4]
/** what each trade pictures on its board, see signs.ts */
const DISHES: Record<FoodKind, number[]> = { snack: [7, 7, 5, 6], biryani: [0, 0, 1, 5], rice: [2, 3, 4, 1] }
const FARE: Record<FoodKind, string[]> = {
  snack: ['পরোটা • সিঙ্গারা • সমুচা • জিলাপি', 'গরম নাস্তা ও চা পাওয়া যায়', 'পরোটা • ডাল • ভাজি • মিষ্টি', 'বিকালের নাস্তা • পিয়াজু • বেগুনী'],
  biryani: ['কাচ্চি • তেহারী • বোরহানী', 'বিরিয়ানী • মোরগ পোলাও • বোরহানী', 'অর্ডার সরবরাহ করা হয় • ০১০০০-০০০০০০', 'খাসির কাচ্চি ও চিকেন বিরিয়ানী'],
  rice: ['ভাত • মাছ • মাংস • ভর্তা', 'ঘরোয়া পরিবেশে খাবার পরিবেশন করা হয়', 'ভাত • ডাল • সবজি • খিচুড়ি', 'সুলভ মূল্যে সুস্বাদু খাবার'],
}

const NAMES: Record<FoodKind, [string, string][]> = {
  snack: [['নিউ ঢাকা|হোটেল', 'NEW DHAKA HOTEL'], ['ভাই ভাই|রেস্তোরাঁ', 'BHAI BHAI RESTAURANT'], ['মতিঝিল|স্ন্যাকস', 'MOTIJHEEL SNACKS'], ['শাপলা|টি স্টল', 'SHAPLA TEA'], ['রাজধানী|হোটেল', 'RAJDHANI HOTEL'], ['আল মদিনা|নাস্তা ঘর', 'AL MADINA']],
  biryani: [['বিসমিল্লাহ বিরিয়ানী হাউজ', 'BISMILLAH BIRIYANI'], ['হাজী সাহেবের বিরিয়ানী', 'HAJI BIRIYANI'], ['ঢাকাইয়া কাচ্চি ঘর', 'DHAKAIYA KACCHI'], ['নবাবী তেহারী হাউজ', 'NAWABI TEHARI'], ['মামা ভাগ্নে বিরিয়ানী', 'MAMA BHAGNE']],
  rice: [['মায়ের দোয়া|ভাতের হোটেল', 'MAYER DOA'], ['ঘরোয়া|হোটেল', 'GHOROA HOTEL'], ['নিউ স্টার|ভাতের হোটেল', 'NEW STAR'], ['আপন|খাবার ঘর', 'APON KHABAR'], ['বিক্রমপুর|হোটেল', 'BIKRAMPUR HOTEL']],
}
const SNACKS: Food[] = ['singara', 'samosa', 'piyaju', 'porota', 'jilapi', 'beguni']

function shuffled<T>(rng: Rng, list: readonly T[]): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * What stands out front. The main thing takes one side and the drinks fridge the far end of the other; a second
 * thing stands between only if a person still fits past it. Laid out from the left, then mirrored by the seed.
 */
function planStands(rng: Rng, kind: FoodKind, openL: number, openR: number, state: FoodPlan['state'], narrow: boolean): Stand[] {
  if (state === 'closed') return []
  const flip = rng.chance(0.5)
  const [left, right] = flip ? [-openR, -openL] : [openL, openR]
  const stands: Stand[] = []
  const way = 0.45
  // a shop half shut has taken its fridge in
  const cooler = state === 'open' && rng.chance(kind === 'snack' ? 0.6 : 0.45)
  let end = right - 0.04
  if (cooler) {
    // out in front of the pier, where it is seen
    const x = right + 0.08 - 0.6
    stands.push({ kind: 'cooler', x, w: 0.6, tint: rng.int(0, 7) })
    end = x - 0.03
  }
  let first: Stand
  if (kind === 'snack') {
    const stock = () => shuffled(rng, SNACKS).slice(0, rng.int(2, 3))
    first = { kind: 'case', x: left + 0.04, w: rng.range(1.05, 1.25), stock: [stock(), stock(), stock()] }
  } else if (kind === 'biryani') {
    const pots = !cooler && rng.chance(0.3) ? 3 : 2
    const radius = pots === 3 ? 0.29 : cooler ? 0.33 : 0.36
    // the table's cloth reaches past the jamb
    first = { kind: 'pots', x: left - 0.1, w: pots * radius * 2 + 0.28, pots, radius }
  } else first = { kind: 'desk', x: left + 0.04, w: rng.range(0.8, 0.95) }
  // a bay narrower than any shop of the row: the main thing is cut down until a person still gets in past it
  if (narrow && first.kind === 'case') first.w = Math.min(first.w, end - first.x - way)
  if (narrow && first.kind === 'pots') {
    first.pots = 2
    first.radius = Math.min(first.radius, (end - first.x - way - 0.28) / 4)
    first.w = first.radius * 4 + 0.28
  }
  stands.push(first)

  const space = end - (first.x + first.w) - way
  const grill = rng.chance(kind === 'snack' ? 0.35 : kind === 'biryani' ? 0.4 : 0)
  if (grill && space >= 0.98) stands.push({ kind: 'grill', x: end - 0.98, w: 0.98 })
  else if (kind === 'snack' && space >= 0.6) {
    const w = Math.min(space, rng.range(0.95, 1.2))
    stands.push({ kind: 'trays', x: end - w, w, foods: shuffled(rng, SNACKS).slice(0, Math.max(1, Math.round(w / 0.4))) })
  } else if (kind !== 'snack' && space >= 0.36 && rng.chance(kind === 'biryani' ? 0.6 : 0.25)) stands.push({ kind: 'bin', x: end - 0.36, w: 0.36, colour: rng.pick(['#2f6b4a', '#2b5190', '#8a2b23']) })
  if (flip) for (const s of stands) s.x = -(s.x + s.w)
  return stands
}

/** The narrowest shop a seed draws for itself. */
const OWN_MIN = 3.4

/** `bay` fits the shop to a building's bay: its width, and how shallow the room must be. */
export function planFoodShop(seed: number, kind: FoodKind, bay?: { width: number; room: number }): FoodPlan {
  const rng = new Rng(hashSeed(seed, 0xf00d))
  const own = rng.range(OWN_MIN, 3.9)
  const width = bay?.width ?? own
  const half = width / 2
  const openTop = rng.range(2.02, 2.14)
  const openL = -half + rng.range(0.2, 0.36)
  const openR = half - rng.range(0.2, 0.36)
  const age = { wear: rng.range(0.7, 1.25), weather: rng.range(0.6, 1.35) }

  const roll = rng.next()
  const state: FoodPlan['state'] = roll < 0.72 ? 'open' : roll < 0.86 ? 'half' : 'closed'
  let awningKind: FoodAwning = kind === 'biryani' ? (rng.chance(0.7) ? 'tarp' : 'tin') : kind === 'snack' ? rng.pick(['tin', 'tin', 'tarp', 'slab'] as const) : rng.pick(['tin', 'tin', 'slab'] as const)
  // a tarp and its bamboos come down when the shop shuts
  if (state === 'closed' && awningKind === 'tarp') awningKind = 'tin'
  const [name, en] = rng.pick(NAMES[kind])
  // a board is the shop's own printing, or a drinks company's gift
  const layout = rng.chance(0.35) ? 'brand' : 'food'
  const [bg, fg, accent] = rng.pick(SIGN_COLOURS[layout])
  // the board stands over the awning; only a tarp is tied under it
  const signY = openTop + (awningKind === 'tin' ? 0.43 : awningKind === 'slab' ? 0.26 : 0.08)
  const signH = rng.range(0.48, 0.62)
  const sign: SignPlan = {
    layout, x: 0, y: signY, w: openR - openL + 0.2, h: signH,
    bn: layout === 'brand' ? name.replace('|', ' ') : name, en, line: rng.pick(FARE[kind]), lines: [],
    bg, fg, accent, lightbox: rng.chance(0.25), fade: age.weather * 0.25, seed: rng.int(1, 1e6),
    brands: DRINKS, dishes: DISHES[kind],
  }
  const signTop = signY + signH
  const out = awningKind === 'tarp' ? 0.85 : awningKind === 'tin' ? rng.range(0.42, 0.55) : rng.range(0.3, 0.4)
  const awning = awningKind === 'tarp'
    ? { kind: awningKind, wallY: signY - 0.03, lipY: signY - 0.32, out, tints: [] }
    : { kind: awningKind, wallY: openTop + 0.36, lipY: openTop + 0.09, out, tints: rng.pick(TIN) }
  const height = Math.max(rng.range(2.95, 3.35), signTop + 0.2)

  const step = rng.range(0.14, 0.24)
  const stands = planStands(rng, kind, openL, openR, state, width < OWN_MIN)
  const shutter = state === 'open' ? null : { colour: rng.pick(SHUTTERS), y0: state === 'closed' ? step : openTop - rng.range(0.55, 0.75) }
  const tube = (x: number, y: number, z: number, power: number): Lamp => ({ kind: 'tube', x, y, z, len: 0, power, colour: '#eef4d8' })
  const shop: FoodPlan = {
    seed: rng.range(0, 1),
    kind,
    state,
    shutter,
    width,
    height,
    age,
    openL,
    openR,
    openTop,
    step,
    wall: rng.pick(WALLS),
    frame: rng.pick(FRAMES),
    paint: rng.pick(PAINTS),
    tiles: rng.chance(kind === 'rice' ? 0.8 : 0.35) ? 'mosaic' : 'wall_tiles',
    decor: shuffled(rng, ['wall_menu', 'wall_picture', 'calendar'] as const).slice(0, rng.int(1, 2)),
    basin: rng.chance(kind === 'rice' ? 0.85 : 0.35),
    gates: state === 'open' && rng.chance(kind === 'rice' ? 0.8 : 0.3),
    stools: kind === 'rice'
      ? Array.from({ length: rng.int(1, 3) }, (_, i) => ({ x: rng.range(0.15, 0.4), z: -0.2 - i * 0.38, colour: rng.pick(STOOLS) }))
      : [],
    tables: [rng.int(1, 2), rng.int(1, 2)],
    stands,
    sign,
    awning,
    // nothing is lit behind a shutter that is down
    lamps: state === 'closed' ? [] : [tube(rng.range(-0.3, 0.3), openTop - 0.14, (bay?.room ?? ROOM) + 0.08, 1.9), tube(-half * 0.45, openTop - 0.15, -0.6, 1.1), { kind: 'bulb', x: -0.4, y: 1.75, z: 1.2, len: 0, power: 0.6, colour: '#ffd9a8' }],
  }
  if (bay) {
    // one table a side and no stool past the back wall
    shop.room = bay.room
    shop.tables = [1, 1]
    shop.stools = shop.stools.filter((s) => s.z - 0.17 > bay.room)
  }
  return shop
}

/** A row of `count` shops; the three kinds take turns in a shuffled order, so every row has them all. */
export function planFoodShops(seed: number, count: number): FoodPlan[] {
  const rng = new Rng(hashSeed(seed, 0xfeed))
  const kinds: FoodKind[] = []
  while (kinds.length < count) kinds.push(...shuffled(rng, ['snack', 'biryani', 'rice'] as const))
  return kinds.slice(0, count).map((kind, i) => planFoodShop(hashSeed(seed, i), kind))
}
