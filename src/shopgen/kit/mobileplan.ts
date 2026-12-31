// Pure, seeded plan of one mobile or electronics shop: a phone shop with glass counters and walls of boxes, or an
// electronics shop with TVs, fans and cartons spilling onto the pavement.
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import { aspect0, type CartonKey } from './mobileart.ts'
import { clamp, planBase, shuffled, type SignWords } from './mobilebase.ts'
import { STEP_FRONT, type KitShop } from './plan.ts'

export interface Carton {
  key: CartonKey
  x: number
  /** its foot */
  y: number
  z: number
  w: number
  h: number
  d: number
  yaw: number
}

export interface Paper {
  key: string
  x: number
  y: number
  z: number
  w: number
  h: number
  tilt: number
}

export interface Tv {
  x: number
  y: number
  z: number
  w: number
  yaw: number
  /** which poster it is showing */
  show: number
}

export interface Fan {
  x: number
  y: number
  z: number
  h: number
  yaw: number
  colour: string
}

export interface MobileShop extends KitShop {
  focus: 'phone' | 'electro'
  /** the glass counter's stretch, or none */
  counterRun: [number, number] | null
  trim: string
  cartons: Carton[]
  /** posters hung under the lintel or pasted on the counter */
  papers: Paper[]
  tvs: Tv[]
  fans: Fan[]
  /** a board of accessories stood by one jamb */
  rack: { x: number; z: number; w: number; h: number; yaw: number } | null
  /** a poster on a stand out on the pavement */
  standee: { x: number; z: number; yaw: number; poster: number } | null
  ceilingFan: number | null
}

const FIRST: [string, string][] = [
  ['স্মার্ট', 'SMART'], ['ডিজিটাল', 'DIGITAL'], ['নিউ ফ্যাশন', 'NEW FASHION'], ['রাজধানী', 'RAJDHANI'], ['তাসফিয়া', 'TASFIA'], ['মক্কা', 'MAKKA'],
  ['স্কাই', 'SKY'], ['গ্যালাক্সি জোন', 'GALAXY ZONE'], ['নিউ স্টার', 'NEW STAR'], ['সিটি', 'CITY'], ['রিমঝিম', 'RIMJHIM'],
]
const PHONE_TRADE: [string, string][] = [['টেলিকম', 'TELECOM'], ['মোবাইল সেন্টার', 'MOBILE CENTER'], ['মোবাইল জোন', 'MOBILE ZONE'], ['ফোন গ্যালারী', 'PHONE GALLERY']]
const ELECTRO_TRADE: [string, string][] = [['ইলেকট্রনিক্স', 'ELECTRONICS'], ['ইলেকট্রনিক্স মার্ট', 'ELECTRONICS MART'], ['টিভি সেন্টার', 'TV CENTER']]
const PHONE_LINES = ['সকল প্রকার মোবাইল সেট ও এক্সেসরিজ', 'ফ্লেক্সিলোড, বিকাশ ও সার্ভিসিং', 'অরিজিনাল চার্জার ও হেডফোন পাওয়া যায়', 'পুরাতন ফোন কেনা-বেচা হয়']
const ELECTRO_LINES = ['টিভি, ফ্রিজ, ফ্যান ও হোম এপ্লায়েন্স', 'সহজ কিস্তিতে পণ্য বিক্রয়', 'গ্যারান্টি সহ খুচরা ও পাইকারী', 'এখানে টিভি মেরামত করা হয়']
const ADDRESSES = ['দোকান নং ৭, হাজী মার্কেট, মিরপুর-১০', '১৪/বি, স্টেশন রোড, উত্তরা, ঢাকা', 'নিচ তলা, রাজু প্লাজা, কাজীপাড়া', '৩৩ নং লেক রোড, পশ্চিম বাজার']

const words = (focus: 'phone' | 'electro') => (rng: Rng): SignWords => {
  const a = rng.pick(FIRST)
  const b = rng.pick(focus === 'phone' ? PHONE_TRADE : ELECTRO_TRADE)
  return { bn: `${a[0]}|${b[0]}`, en: `${a[1]} ${b[1]}`, line: rng.pick(focus === 'phone' ? PHONE_LINES : ELECTRO_LINES), lines: [rng.pick(ADDRESSES), focus] }
}

const FRAMES: KitShop['frame'][] = [
  { surface: 'plaster', colour: '#c9ccd1', boards: '#8a8d86' },
  { surface: 'plaster', colour: '#35609a', boards: '#2c4e80' },
  { surface: 'plaster', colour: '#b8322c', boards: '#8a2a24' },
  { surface: 'timber', colour: '#e1dad4', boards: '#8b715e' },
]

/** Cartons' sizes: width, height, depth in metres. */
const SIZE: Record<CartonKey, [number, number, number]> = {
  carton_tv: [0.8, 0.52, 0.13], carton_fan: [0.46, 0.48, 0.2], carton_cooker: [0.36, 0.33, 0.32],
  carton_speaker: [0.3, 0.42, 0.24], carton_phone: [0.1, 0.17, 0.06], carton_blender: [0.26, 0.4, 0.24],
}
const BIG: CartonKey[] = ['carton_cooker', 'carton_fan', 'carton_speaker', 'carton_blender']

/** A huddle of cartons standing on `y` from `x`, heavier ones below, none square to the next. */
function pile(rng: Rng, x: number, y: number, z: number, room: number): Carton[] {
  const out: Carton[] = []
  let used = 0
  for (let i = 0; i < 3; i++) {
    const key = rng.pick(BIG)
    const scale = rng.range(0.82, 1)
    const [w, h, d] = SIZE[key].map((v) => v * scale)
    if (used + w > room) break
    const cx = x + used + w / 2
    const cz = z + rng.jitter(0.04) + (i % 2) * 0.03
    out.push({ key, x: cx, y, z: cz, w, h, d, yaw: rng.jitter(0.22) })
    if (rng.chance(0.55)) {
      const top = rng.pick(BIG)
      const k = rng.range(0.6, 0.82)
      const [tw, th, td] = SIZE[top].map((v) => v * k)
      out.push({ key: top, x: cx + rng.jitter(0.05), y: y + h, z: cz + rng.jitter(0.03), w: tw, h: th, d: td, yaw: rng.jitter(0.4) })
    }
    used += w + rng.range(0.005, 0.05)
  }
  return out
}

export function planMobile(seed: number, width: number): MobileShop {
  const rng = new Rng(hashSeed('mobile-goods', seed))
  const focus = rng.chance(0.55) ? 'phone' : 'electro'
  const base = planBase('mobile', seed, width, words(focus), FRAMES)
  const shop: MobileShop = { ...base, focus, counterRun: null, trim: rng.pick(['#b9bcbf', '#b9bcbf', '#3b3d42', '#c9a24a']), cartons: [], papers: [], tvs: [], fans: [], rack: null, standee: null, ceilingFan: null }
  if (shop.state === 'closed') return shop
  const { openL, openR, openTop, step } = shop
  const ow = openR - openL
  const half = width / 2
  const side = rng.chance(0.5) ? -1 : 1
  const posters = shuffled(rng, [0, 1, 2, 3, 4, 5])
  const paper = (n: number, x: number, y: number, z: number, h: number, tilt = 0.05): Paper => ({ key: `poster${posters[n % 6]}`, x, y, z, h, w: h / aspect0, tilt: rng.jitter(tilt) })

  // posters strung under the lintel, of different sizes, with gaps
  if (rng.chance(focus === 'phone' ? 0.85 : 0.55)) {
    let x = openL + rng.range(0.08, 0.4)
    for (let n = 0; n < 6; n++) {
      const h = rng.chance(0.3) ? rng.range(0.52, 0.66) : rng.range(0.26, 0.46)
      const w = h / aspect0
      if (x + w > openR - 0.08) break
      shop.papers.push(paper(n, x + w / 2, openTop - h / 2 - rng.range(0.02, 0.07), -0.05 - (n % 2) * 0.025, h))
      x += w + (rng.chance(0.6) ? rng.range(0.01, 0.06) : rng.range(0.25, 0.6))
    }
  }

  if (focus === 'phone') {
    const gap = clamp(ow * rng.range(0.24, 0.34), 0.55, 0.85)
    shop.counterRun = side < 0 ? [openL + 0.07, openR - gap] : [openL + gap, openR - 0.07]
    const [a, b] = shop.counterRun
    const top = step + 0.88
    // stacked and single phone boxes standing on the glass, at its two ends
    for (const end of [a + 0.14, b - 0.3]) {
      if (rng.chance(0.25)) continue
      for (let i = 0, x = end; i < rng.int(2, 4); i++) {
        const k = rng.range(0.9, 1.3)
        const [w, h, d] = SIZE.carton_phone.map((v) => v * k)
        // never off the counter's end
        if (x + w > b - 0.02) break
        shop.cartons.push({ key: 'carton_phone', x, y: top, z: -0.3 + rng.jitter(0.05), w, h, d, yaw: rng.jitter(0.4) })
        if (rng.chance(0.3)) shop.cartons.push({ key: 'carton_phone', x: x + rng.jitter(0.015), y: top + h, z: -0.3, w: h * 0.9, h: d, d: w, yaw: rng.jitter(0.5) })
        x += w + rng.range(0.015, 0.09)
      }
    }
    if (rng.chance(0.8)) {
      const h = rng.range(1.05, 1.45)
      shop.rack = { x: side < 0 ? openR - 0.26 : openL + 0.26, z: rng.range(0.02, 0.09), w: rng.range(0.38, 0.46), h, yaw: rng.jitter(0.2) }
    }
    // a few papers pasted on the counter's front
    let x = a + rng.range(0.1, 0.5)
    for (let n = 3; n < 5; n++) {
      const h = rng.range(0.3, 0.44)
      if (x + h / aspect0 > b - 0.1 || (n > 3 && rng.chance(0.3))) break
      shop.papers.push(paper(n, x + h / aspect0 / 2, step + 0.14 + h / 2 + rng.range(0, 0.1), -0.015, h, 0.08))
      x += h / aspect0 + rng.range(0.2, 0.7)
    }
  } else {
    // TVs on a low stand along one side of the opening, stepped in size
    const from = side < 0 ? openL + 0.08 : openR - 0.08
    let x = from
    const stand = step + 0.5
    for (let i = 0; i < 3; i++) {
      const w = rng.range(0.5, 0.78)
      if (Math.abs(x - from) + w > ow * 0.66) break
      shop.tvs.push({ x: x - (side * w) / 2, y: stand + (i % 2) * 0.02, z: -0.26 - (i % 2) * 0.05, w, yaw: rng.jitter(0.12), show: posters[i] })
      // one more on a higher shelf behind
      if (rng.chance(0.65)) shop.tvs.push({ x: x - (side * w) / 2 + rng.jitter(0.08), y: stand + rng.range(0.55, 0.68), z: -0.52, w: w * rng.range(0.75, 0.95), yaw: rng.jitter(0.1), show: posters[i + 3] })
      x -= side * (w + rng.range(0.02, 0.1))
    }
    shop.counterRun = side < 0 ? [openL + 0.06, x] : [x, openR - 0.06]
    for (let i = rng.int(1, 3), at = side < 0 ? openR - 0.28 : openL + 0.28; i > 0; i--) {
      shop.fans.push({ x: at + rng.jitter(0.05), y: step, z: -0.08 - rng.range(0, 0.2), h: rng.range(1.0, 1.3), yaw: rng.jitter(0.5), colour: rng.pick(['#e8e6df', '#2f5fa8', '#d7d4cc', '#2b2d31']) })
      at += side * 0.36
      if (at < openL + 0.2 || at > openR - 0.2) break
    }
    if (rng.chance(0.6)) shop.ceilingFan = -side * rng.range(0.1, ow * 0.25)
  }

  // cartons huddled on the pavement: more in front of the electronics shops
  const z = STEP_FRONT + 0.2
  const sides = focus === 'electro' ? (rng.chance(0.7) ? [-1, 1] : [side]) : rng.chance(0.35) ? [-side] : []
  for (const s of sides) {
    const room = focus === 'electro' ? Math.min(width * 0.36, 1.1) : 0.5
    shop.cartons.push(...pile(rng, s < 0 ? -half + 0.04 : half - 0.04 - room, 0, z, room))
  }
  // a flat TV carton leaning against a pier
  if (focus === 'electro' && rng.chance(0.55)) {
    const s = sides.length === 1 ? -sides[0] : side
    const [w, h, d] = SIZE.carton_tv
    shop.cartons.push({ key: 'carton_tv', x: s * (half - w / 2 - 0.05), y: 0, z: STEP_FRONT + 0.1, w, h, d, yaw: rng.jitter(0.12) })
  }
  if (rng.chance(focus === 'phone' ? 0.55 : 0.3) && !sides.includes(side)) shop.standee = { x: side * (half - 0.32), z: rng.range(0.4, 0.55), yaw: -side * rng.range(0.15, 0.5), poster: posters[5] }
  return shop
}
