// Pure, seeded plan of one pharmacy: the grocery's shell, awning, shutter and board dressed for another trade, with a
// solid counter across the whole opening, shelves on three walls and posters pasted on the counter's face.
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import type { SignPlan } from '../layout.ts'
import { SIGN_COLOURS } from '../names.ts'
import { planShop, type KitShop } from './plan.ts'

export type Finish = 'alu' | 'wood'

/** A thing pasted on the counter: its picture, middle, size and lean. */
export interface Poster {
  key: string
  x: number
  y: number
  w: number
  h: number
  tilt: number
}

/** A carton on the counter: a medicine box, or the brown case some of them stand on. */
export interface Carton {
  /** its middle and its foot, above the counter's top */
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  yaw: number
  /** which medicine box face, or -1 for the brown case */
  face: number
}

export interface PharmacyShop extends KitShop {
  finish: Finish
  shelves: Finish
  posters: Poster[]
  cartons: Carton[]
  /** the medicine fridge's middle, or none */
  fridge: number | null
}

/** Each poster's height over width, as packed, and how tall it is pasted. */
export const POSTERS: Record<string, { aspect: number; h: [number, number] }> = {
  poster0: { aspect: 1.36, h: [0.38, 0.46] },
  poster1: { aspect: 1.36, h: [0.38, 0.46] },
  poster2: { aspect: 1.3, h: [0.3, 0.38] },
  poster3: { aspect: 1.0, h: [0.24, 0.3] },
  scrap0: { aspect: 1.1, h: [0.22, 0.42] },
  scrap1: { aspect: 0.9, h: [0.18, 0.34] },
}

/** How high the counter's top stands over the step. */
export const COUNTER_H = 0.82

const NAMES: [string, string][] = [
  ['জনতা', 'JONOTA'], ['নিরাময়', 'NIRAMOY'], ['শাপলা', 'SHAPLA'], ['আরোগ্য', 'AROGGO'], ['সেবা', 'SHEBA'], ['মুক্তি', 'MUKTI'],
  ['পলাশ', 'POLASH'], ['রুপালি', 'RUPALI'], ['আপন', 'APON'], ['মেঘনা', 'MEGHNA'], ['দোয়েল', 'DOEL'], ['নোঙর', 'NONGOR'],
]
const TRADE: [string, string][] = [['ফার্মেসী', 'PHARMACY'], ['ফার্মেসী', 'PHARMACY'], ['মেডিকেল হল', 'MEDICAL HALL'], ['ড্রাগ হাউস', 'DRUG HOUSE']]
const LINES = [
  'এখানে সকল প্রকার ঔষধ পাওয়া যায়',
  'দেশী ও বিদেশী ঔষধ বিক্রেতা',
  'প্রেসক্রিপশন অনুযায়ী ঔষধ সরবরাহ করা হয়',
  'পাইকারী ও খুচরা ঔষধ বিক্রেতা',
  'সুলভ মূল্যে খাঁটি ঔষধ পাওয়া যায়',
]
const FRAMES: KitShop['frame'][] = [
  { surface: 'plaster', colour: '#8fa3ae', boards: '#5f7e8e' },
  { surface: 'plaster', colour: '#a9aca4', boards: '#8a8d86' },
  { surface: 'timber', colour: '#e1dad4', boards: '#8b715e' },
  { surface: 'plaster', colour: '#6f9480', boards: '#5e8661' },
]

const medicine = (rng: Rng, x: number, y: number, z: number, yaw: number): Carton => {
  const w = rng.range(0.11, 0.19)
  return { x, y, z, w, h: rng.range(0.05, 0.095), d: rng.range(0.07, 0.11), yaw, face: rng.int(0, 5) }
}

/** One end's boxes round `x` (`side` -1 left, 1 right), clear of the jamb's cabinet: a brown case with a few on top, or a short untidy stack beside a single one. */
function pile(rng: Rng, x: number, side: number): Carton[] {
  const z = -0.2 + rng.jitter(0.03)
  const out: Carton[] = []
  let y = 0
  if (rng.chance(0.6)) {
    const box: Carton = { x, y: 0, z, w: rng.range(0.3, 0.38), h: rng.range(0.14, 0.2), d: rng.range(0.2, 0.24), yaw: rng.jitter(0.12), face: -1 }
    out.push(box)
    y = box.h
    // two side by side on the case, then perhaps one more across them
    for (const half of [-1, 1]) if (half < 0 || rng.chance(0.75)) out.push({ ...medicine(rng, x + half * box.w * 0.22, y, z + rng.jitter(0.03), rng.jitter(0.35)), w: rng.range(0.11, 0.15) })
    if (rng.chance(0.5)) out.push(medicine(rng, x + rng.jitter(0.05), y + Math.max(...out.slice(1).map((c) => c.h)), z + rng.jitter(0.03), rng.jitter(0.6)))
    return out
  }
  for (let i = rng.int(2, 3); i > 0; i--) {
    const c = medicine(rng, x + rng.jitter(0.02), y, z + rng.jitter(0.02), rng.jitter(0.4))
    out.push(c)
    y += c.h
  }
  if (rng.chance(0.6)) out.push(medicine(rng, x - side * 0.17, 0, z + rng.jitter(0.05), rng.jitter(0.7)))
  return out
}

export function planPharmacy(seed: number, bayWidth?: number): PharmacyShop {
  const base = planShop(seed, bayWidth)
  const rng = new Rng(hashSeed('pharmacy', seed))
  const finish: Finish = rng.chance(0.5) ? 'alu' : 'wood'
  const [a, b] = [rng.pick(NAMES), rng.pick(TRADE)]
  const [bg, fg, accent] = rng.pick(SIGN_COLOURS.pharmacy)
  const line = rng.pick(LINES)
  // these boards are crowded with print, so they stand taller than the grocery's
  const taller = base.sign.h * 0.28
  const sign: SignPlan = {
    ...base.sign,
    h: base.sign.h + taller,
    layout: 'pharmacy',
    bn: `${a[0]}|${b[0]}`,
    en: `${a[1]} ${b[1]}`,
    line,
    lines: [line, rng.pick(LINES)],
    bg,
    fg,
    accent,
  }
  // many have no board at all, the name brushed onto the wall by a sign painter
  const painter = new Rng(hashSeed('pharmacy-wall', seed))
  if (painter.chance(0.45)) {
    sign.painted = painter.chance(0.55) ? 'panel' : 'bare'
    sign.lightbox = false
  }
  const shop: PharmacyShop = {
    ...base,
    height: base.height + taller,
    finish,
    shelves: rng.chance(0.8) ? finish : finish === 'alu' ? 'wood' : 'alu',
    frame: rng.pick(FRAMES),
    sign,
    post: null,
    counter: null,
    jars: [],
    strips: [],
    goods: [],
    lamps: [],
    posters: [],
    cartons: [],
    fridge: null,
  }
  if (shop.state === 'closed') return shop

  const { openL, openR, openTop, step } = shop
  const [x0, x1] = [openL + 0.09, openR - 0.09]
  const top = step + COUNTER_H
  // posters in a loose run along the face: no two alike, gaps of bare counter between
  const keys = Object.keys(POSTERS)
  for (let i = keys.length - 1; i > 0; i--) {
    const j = rng.int(0, i)
    ;[keys[i], keys[j]] = [keys[j], keys[i]]
  }
  let x = x0 + rng.range(0.02, 0.35)
  for (const key of keys.slice(0, rng.int(3, 6))) {
    const p = POSTERS[key]
    const h = rng.range(...p.h)
    const w = h / p.aspect
    if (x + w > x1) break
    const y = rng.range(step + 0.14 + h / 2, top - 0.12 - h / 2)
    shop.posters.push({ key, x: x + w / 2, y, w, h, tilt: rng.jitter(0.05) })
    x += w + (rng.chance(0.55) ? rng.range(0.01, 0.07) : rng.range(0.14, 0.45))
  }

  // a few boxes at the two ends only; the middle is where people are served, and stays clear
  const ends = rng.chance(0.7) ? [-1, 1] : [rng.chance(0.5) ? -1 : 1]
  for (const side of ends) shop.cartons.push(...pile(rng, side < 0 ? x0 + rng.range(0.47, 0.55) : x1 - rng.range(0.47, 0.55), side))

  if (rng.chance(0.65)) shop.fridge = rng.chance(0.5) ? openL + rng.range(0.65, 0.85) : openR - rng.range(0.65, 0.85)

  const len = Math.min(1.1, (openR - openL) * 0.42)
  const tube = (side: number) => ({ kind: 'tube' as const, x: ((openR - openL) / 4) * side, y: openTop - 0.02, z: -0.28, len, power: rng.range(1.05, 1.35), colour: rng.pick(['#e4efff', '#f2f7ff', '#e9fff4']) })
  shop.lamps = [tube(-1), tube(1), { kind: 'bulb', x: rng.jitter(shop.width * 0.25), y: 2.0, z: 1.45, len: 0, power: 0.6, colour: '#e8f0ff' }]
  return shop
}

/** A row of pharmacies; the same row seed gives the same shops, whatever the count. */
export function planPharmacies(seed: number, count: number): PharmacyShop[] {
  return Array.from({ length: count }, (_, i) => planPharmacy(hashSeed('pharmacy-row', seed, i)))
}
