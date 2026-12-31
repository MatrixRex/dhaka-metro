// Pure, seeded plan of one glass-and-aluminium front: a clothes shop, a tailor or an optician behind framed
// glazing with a door, up a step.
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import { clamp, planBase, shuffled, type SignWords } from './mobilebase.ts'
import type { KitShop } from './plan.ts'

export type GlassKind = 'clothes' | 'tailor' | 'optical'

export interface Dummy {
  key: number
  x: number
  z: number
  h: number
}

/** A garment on the rail, cut from the top half of a dummy's picture. */
export interface Garment {
  key: number
  x: number
  h: number
  shade: string
}

export interface Decal {
  shape: 'specs' | 'disc' | 'star' | 'tag'
  x: number
  y: number
  r: number
  colour: string
}

export interface GlassShop extends KitShop {
  kind: GlassKind
  metal: string
  /** the door's stretch of the opening */
  door: [number, number]
  /** how far the door stands open, radians, into the shop */
  swing: number
  /** the glazing's uprights, left to right, the jambs and the door's posts among them */
  mullions: number[]
  /** the height of the rail over the door */
  transom: number
  /** a frosted vinyl band across the fixed panes: its colour and the two stripes under it */
  band: { y: number; h: number; colour: string; stripe: string } | null
  decals: Decal[]
  dummies: Dummy[]
  garments: Garment[]
  /** a dummy stood out on the step */
  outside: Dummy | null
  /** what clads the piers, or none */
  cladding: string | null
}

const FIRST: [string, string][] = [
  ['রূপসী', 'RUPOSHI'], ['অঙ্গনা', 'ANGONA'], ['নবরূপ', 'NOBORUP'], ['ক্লাসিক', 'CLASSIC'], ['প্রিন্স', 'PRINCE'], ['রাজ', 'RAJ'], ['আঁচল', 'ANCHOL'],
  ['মডার্ন', 'MODERN'], ['সোনার তরী', 'SONAR TORI'], ['নিউ লুক', 'NEW LOOK'], ['দিগন্ত', 'DIGONTO'], ['ময়ূরী', 'MOYURI'],
]
const TRADE: Record<GlassKind, [string, string][]> = {
  clothes: [['ফ্যাশন হাউস', 'FASHION HOUSE'], ['বস্ত্র বিতান', 'BASTRA BITAN'], ['কালেকশন', 'COLLECTION']],
  tailor: [['টেইলার্স', 'TAILORS'], ['টেইলার্স এন্ড ফেব্রিক্স', 'TAILORS & FABRICS'], ['স্যুট হাউস', 'SUIT HOUSE']],
  optical: [['অপটিক্স', 'OPTICS'], ['অপটিক্যাল', 'OPTICAL'], ['চশমা ঘর', 'CHOSHMA GHOR']],
}
const LINES: Record<GlassKind, string[]> = {
  clothes: ['শাড়ী, থ্রি-পিস, পাঞ্জাবী ও রেডিমেড পোশাক', 'ঈদ কালেকশন চলছে', 'ছোট বড় সকলের পোশাক পাওয়া যায়'],
  tailor: ['স্যুট, সাফারী ও শার্ট-প্যান্ট তৈরি করা হয়', 'নিখুঁত মাপে, সময়মত ডেলিভারী', 'দেশী-বিদেশী কাপড়ের সমাহার'],
  optical: ['কম্পিউটার দ্বারা চক্ষু পরীক্ষা করা হয়', 'সকল প্রকার চশমা ও কন্টাক্ট লেন্স', 'পাওয়ার চশমা তৈরি করা হয়'],
}
const ADDRESSES = ['২য় গলি, নিউ সুপার মার্কেট, মিরপুর', '৪১, স্টেশন রোড, উত্তরা, ঢাকা', 'দোকান # ১৫, চাঁদনী কমপ্লেক্স', '৮/এ, কলেজ রোড, ফার্মগেট, ঢাকা']

const words = (kind: GlassKind) => (rng: Rng): SignWords => {
  const [a, b] = [rng.pick(FIRST), rng.pick(TRADE[kind])]
  return { bn: `${a[0]}|${b[0]}`, en: `${a[1]} ${b[1]}`, line: rng.pick(LINES[kind]), lines: [rng.pick(ADDRESSES), kind] }
}

const FRAMES: KitShop['frame'][] = [
  { surface: 'plaster', colour: '#8f9499', boards: '#5f6a72' },
  { surface: 'plaster', colour: '#c9b48c', boards: '#8a7a62' },
  { surface: 'plaster', colour: '#6a3f3c', boards: '#5a302c' },
]
const METAL = ['#c9ccd0', '#c9ccd0', '#8a6a45', '#e6e6e2', '#3a3c40']
const BAND = [['#e9edee', '#c8202a'], ['#e9edee', '#1f5fae'], ['#f0e6cf', '#8a1f4a'], ['#dfe9ec', '#14824a']]

export function planGlassfront(seed: number, width: number): GlassShop {
  const rng = new Rng(hashSeed('glass-goods', seed))
  const kind = rng.pick(['clothes', 'clothes', 'tailor', 'optical'] as const)
  const base = planBase('glassfront', seed, width, words(kind), FRAMES)
  const { openL, openR, openTop, step } = base
  const ow = openR - openL
  const doorW = clamp(ow * rng.range(0.3, 0.4), 0.72, 0.95)
  const place = rng.pick([0, 0.5, 1])
  const at = openL + 0.04 + (ow - 0.08 - doorW) * (place === 0.5 ? rng.range(0.3, 0.7) : place)
  const door: [number, number] = [at, at + doorW]
  // the fixed panes, none quite as wide as the next
  const mullions = [openL, openR, ...door]
  for (const [a, b] of [[openL, door[0]], [door[1], openR]]) {
    const n = Math.round((b - a) / rng.range(0.7, 1.0))
    for (let i = 1; i < n; i++) mullions.push(a + ((b - a) * (i + rng.jitter(0.14))) / n)
  }
  mullions.sort((a, b) => a - b)
  const uprights = mullions.filter((x, i) => i === 0 || x - mullions[i - 1] > 0.09)
  const [frost, stripe] = rng.pick(BAND)
  const shop: GlassShop = {
    ...base,
    kind,
    metal: rng.pick(METAL),
    door,
    swing: rng.chance(0.5) ? rng.range(0.5, 1.1) : 0,
    mullions: uprights,
    transom: openTop - rng.range(0.3, 0.4),
    band: rng.chance(0.65) ? { y: step + rng.range(0.55, 0.85), h: rng.range(0.1, 0.19), colour: frost, stripe } : null,
    decals: [],
    dummies: [],
    garments: [],
    outside: null,
    cladding: rng.chance(0.55) ? rng.pick(['#8a2a2a', '#2f4f7a', '#3f3f44', '#b89a5a', '#1f6b5a', '#d8d4ca']) : null,
  }
  if (shop.state === 'closed') return shop
  const fixed = ([[openL, door[0]], [door[1], openR]] as [number, number][]).filter(([a, b]) => b - a > 0.3)
  const keys = shuffled(rng, [0, 1, 2, 3])
  if (kind === 'tailor') keys.sort((a, b) => Number(b === 2) - Number(a === 2))
  let n = 0
  for (const [a, b] of fixed) {
    if (kind === 'optical') break
    const count = kind === 'tailor' ? 1 : Math.max(1, Math.floor((b - a) / 0.48))
    for (let i = 0; i < count && n < (kind === 'tailor' ? 1 : 4); i++, n++) {
      shop.dummies.push({ key: keys[n % 4], x: a + ((b - a) * (i + 0.5)) / count + rng.jitter(0.06), z: -rng.range(0.24, 0.42) - (i % 2) * 0.12, h: rng.range(1.5, 1.72) })
    }
  }
  if (kind !== 'optical') {
    for (let x = openL + 0.2; x < openR - 0.2; x += rng.range(0.13, 0.26)) {
      shop.garments.push({ key: rng.int(0, 3), x, h: rng.range(0.5, 0.72), shade: rng.pick(['#d8d4ce', '#c9d4e0', '#e0c9c4', '#c4d8c8', '#b8b4ae']) })
    }
  }
  // cut vinyl on the panes: spectacles for the optician, offer bursts and tags for the rest
  for (const [a, b] of fixed) {
    if (!rng.chance(kind === 'optical' ? 0.95 : 0.5)) continue
    const r = Math.min(rng.range(0.085, 0.14), (b - a) * 0.3)
    shop.decals.push({ shape: kind === 'optical' ? 'specs' : rng.pick(['disc', 'star', 'tag'] as const), x: rng.range(a + r + 0.08, Math.max(a + r + 0.09, b - r - 0.08)), y: step + rng.range(1.15, 1.6), r, colour: rng.pick(kind === 'optical' ? ['#1f3a70', '#b3141c', '#141518'] : ['#d5362a', '#e8a814', '#c8207a']) })
  }
  if (rng.chance(kind === 'clothes' ? 0.5 : 0.2) && width > 2.6) {
    const side = door[0] - openL > openR - door[1] ? -1 : 1
    shop.outside = { key: keys[3], x: side * (width / 2 - 0.27), z: rng.range(0.24, 0.3), h: rng.range(1.4, 1.52) }
  }
  return shop
}
