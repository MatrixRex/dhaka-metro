// Pure, seeded plan of one hardware and electrical shop: crammed walls, things strung up across the opening, and
// pipe coils, paint tins, buckets and pipes spilling over the step onto the pavement.
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import { clamp, planBase, shuffled, type SignWords } from './mobilebase.ts'
import { STEP_FRONT, type KitShop } from './plan.ts'

/** A hanging bunch: which picture, where its top is, how long and how it leans. */
export interface Hung {
  key: number
  x: number
  top: number
  z: number
  h: number
  tilt: number
}

export interface Tin {
  x: number
  y: number
  z: number
  r: number
  h: number
  label: number
  turn: number
}

/** A stack of coiled pipe lying flat, or one coil stood up against something. */
export interface Coil {
  x: number
  y: number
  z: number
  r: number
  /** the pipe's own radius */
  thick: number
  colour: string
  count: number
  upright: boolean
}

export interface Buckets {
  x: number
  z: number
  colour: string
  n: number
}

export interface Stock {
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  yaw: number
}

export interface HardwareShop extends KitShop {
  wallKey: 'wall_a' | 'wall_b'
  counterRun: [number, number] | null
  hung: Hung[]
  tins: Tin[]
  coils: Coil[]
  buckets: Buckets[]
  /** pipes stood in a corner */
  pipes: { x: number; z: number; h: number; colour: string; lean: number }[]
  /** open cartons of fittings */
  cartons: Stock[]
  ladder: { x: number; z: number; h: number; side: number } | null
  ceilingFans: { x: number; drop: number; colour: string }[]
  bulbs: { x: number; drop: number; colour: string }[]
}

const FIRST: [string, string][] = [
  ['ভাই ভাই', 'BHAI BHAI'], ['মেসার্স আলম', 'ALAM'], ['নিউ ঢাকা', 'NEW DHAKA'], ['যমুনা', 'JOMUNA'], ['রহমানিয়া', 'RAHMANIA'], ['বিসমিল্লাহ', 'BISMILLAH'],
  ['সুরমা', 'SURMA'], ['তিতাস', 'TITAS'], ['জননী', 'JONONI'], ['আল-আমিন', 'AL-AMIN'], ['পদ্মা', 'PODDA'],
]
const TRADE: [string, string][] = [['হার্ডওয়্যার', 'HARDWARE'], ['হার্ডওয়্যার স্টোর', 'HARDWARE STORE'], ['ইলেকট্রিক এন্ড হার্ডওয়্যার', 'ELECTRIC & HARDWARE'], ['স্যানিটারী', 'SANITARY'], ['পেইন্ট এন্ড হার্ডওয়্যার', 'PAINT & HARDWARE']]
const LINES = ['রং, পাইপ, ফিটিংস ও ইলেকট্রিক মালামাল', 'যাবতীয় স্যানিটারী ও হার্ডওয়্যার সামগ্রী', 'পাইকারী ও খুচরা বিক্রেতা', 'এখানে থাই পাইপ ও পাম্প মটর পাওয়া যায়']
const ADDRESSES = ['২১, কাঁচা বাজার রোড, মিরপুর, ঢাকা', 'হোল্ডিং ৯, বেড়িবাঁধ সড়ক, পশ্চিম পাড়া', 'দোকান # ২, মসজিদ মার্কেট, শেওড়াপাড়া', '৫৬/১, মেইন রোড, আগারগাঁও, ঢাকা']

const words = (rng: Rng): SignWords => {
  const [a, b] = [rng.pick(FIRST), rng.pick(TRADE)]
  return { bn: `${a[0]}|${b[0]}`, en: `${a[1]} ${b[1]}`, line: rng.pick(LINES), lines: [rng.pick(ADDRESSES)] }
}

const FRAMES: KitShop['frame'][] = [
  { surface: 'redwood', colour: '#dcc3bf', boards: '#a45145' },
  { surface: 'timber', colour: '#e1dad4', boards: '#8b715e' },
  { surface: 'plaster', colour: '#5f86a3', boards: '#5f7e8e' },
  { surface: 'plaster', colour: '#5e8f70', boards: '#5e8661' },
  { surface: 'plaster', colour: '#9a8f7c', boards: '#8a7a62' },
]
const PIPE = ['#23242a', '#23242a', '#1f4f9e', '#8b9096', '#d86a1c', '#1d7a46', '#c2261f']
const BUCKET = ['#c22d22', '#1f5fae', '#1c8a4a', '#e2a416', '#9aa0a6', '#b7448a']

export function planHardware(seed: number, width: number): HardwareShop {
  const base = planBase('hardware', seed, width, words, FRAMES)
  const rng = new Rng(hashSeed('hardware-goods', seed))
  const shop: HardwareShop = { ...base, wallKey: rng.chance(0.5) ? 'wall_a' : 'wall_b', counterRun: null, hung: [], tins: [], coils: [], buckets: [], pipes: [], cartons: [], ladder: null, ceilingFans: [], bulbs: [] }
  if (shop.state === 'closed') return shop
  const { openL, openR, openTop, step, state } = shop
  const ow = openR - openL
  const half = width / 2
  const open = state === 'open'
  const side = rng.chance(0.5) ? -1 : 1
  const at = (s: number, in_: number) => (s < 0 ? -half + in_ : half - in_)

  // a counter along most of one side
  if (rng.chance(0.8)) {
    const len = ow * rng.range(0.4, 0.62)
    shop.counterRun = side < 0 ? [openL + 0.07, openL + len] : [openR - len, openR - 0.07]
    const [a, b] = shop.counterRun
    const top = step + 0.86
    for (let x = a + 0.12; x < b - 0.12; x += rng.range(0.2, 0.42)) {
      if (rng.chance(0.55)) {
        const r = rng.range(0.06, 0.09)
        const h = r * rng.range(1.7, 2.2)
        const label = rng.int(0, 5)
        shop.tins.push({ x, y: top, z: -0.3 + rng.jitter(0.05), r, h, label, turn: rng.next() })
        if (rng.chance(0.35)) shop.tins.push({ x: x + rng.jitter(0.01), y: top + h, z: -0.3, r: r * 0.85, h: h * 0.85, label, turn: rng.next() })
      } else shop.cartons.push({ x, y: top, z: -0.3 + rng.jitter(0.05), w: rng.range(0.16, 0.26), h: rng.range(0.06, 0.13), d: rng.range(0.12, 0.18), yaw: rng.jitter(0.3) })
    }
  }

  // strung up from the lintel: a crowd at the two sides, a few over the middle, none alike in height
  const kinds = shuffled(rng, [0, 1, 2, 3, 4, 5])
  let n = 0
  const hang = (x: number, z: number, h: number) => shop.hung.push({ key: kinds[n++ % 6], x, top: openTop - rng.range(0, 0.08), z, h, tilt: rng.jitter(0.05) })
  for (const s of [-1, 1]) {
    for (let i = 0, count = rng.int(2, 3); i < count; i++) {
      hang(at(s, 0.17 + i * rng.range(0.19, 0.27)), rng.range(0.03, 0.12) + i * 0.012, rng.range(0.62, 1.2))
    }
  }
  if (open) for (let x = -ow * 0.18; x < ow * 0.2; x += rng.range(0.26, 0.5)) if (rng.chance(0.6)) hang(x, -rng.range(0.02, 0.16), rng.range(0.35, 0.62))

  for (let i = 0, count = rng.int(1, 3); i < count; i++) shop.ceilingFans.push({ x: clamp(-side * ow * 0.22 + (i - 1) * 0.62 + rng.jitter(0.1), openL + 0.45, openR - 0.45), drop: rng.range(0.22, 0.42) + (i % 2) * 0.16, colour: rng.pick(['#e8e4d8', '#7a4a2c', '#d8d4c4', '#2f5fa8']) })
  for (let x = openL + rng.range(0.15, 0.5); x < openR - 0.15; x += rng.range(0.16, 0.55)) if (rng.chance(0.55)) shop.bulbs.push({ x, drop: rng.range(0.05, 0.2), colour: rng.pick(['#fff4d8', '#fff4d8', '#e8f4ff', '#ffd9a0']) })

  // out on the pavement: the two sides take different things, the middle stays a way in
  const front = STEP_FRONT + 0.02
  const spill = shuffled(rng, ['coils', 'tins', 'buckets', 'coils', 'tins'] as const).slice(0, open ? 4 : 2)
  const used: [number, number] = [0.04, 0.04]
  const room = width * 0.4
  let turn = rng.int(0, 1)
  for (const kind of spill) {
    const i = turn++ % 2
    const s = i ? 1 : -1
    if (kind === 'coils') {
      const r = rng.range(0.22, 0.3)
      if (used[i] + r * 2 > room) continue
      const x = at(s, used[i] + r + 0.02)
      const colour = rng.pick(PIPE)
      const thick = rng.range(0.018, 0.028)
      shop.coils.push({ x, y: 0, z: front + r + rng.range(0, 0.08), r, thick, colour, count: rng.int(2, 4), upright: false })
      // a second, smaller stack leaning into it
      if (rng.chance(0.45)) shop.coils.push({ x: x - s * rng.range(0.08, 0.16), y: 0, z: front + r + 0.2, r: r * 0.7, thick: thick * 0.85, colour: rng.pick(PIPE), count: rng.int(2, 4), upright: false })
      used[i] += r * 2 + 0.05
    } else if (kind === 'tins') {
      const r = rng.range(0.1, 0.135)
      const h = r * 2.1
      const cols = rng.int(2, 3)
      if (used[i] + cols * r * 2 > room) continue
      const label = rng.int(0, 5)
      for (let row = 0; row < 3; row++) {
        const count = cols - row
        if (count < 1 || (row && rng.chance(0.2))) break
        for (let c = 0; c < count; c++) shop.tins.push({ x: at(s, used[i] + r + row * r + c * r * 2.04) + rng.jitter(0.008), y: row * h, z: front + r + 0.05 + rng.jitter(0.015), r, h, label: (label + (rng.chance(0.3) ? rng.int(1, 5) : 0)) % 6, turn: rng.next() })
      }
      // one or two more set down in front
      if (rng.chance(0.6)) shop.tins.push({ x: at(s, used[i] + r * rng.range(1.2, 3)), y: 0, z: front + r * 3 + 0.09, r: r * 0.9, h: h * 0.9, label: rng.int(0, 5), turn: rng.next() })
      used[i] += cols * r * 2.04 + 0.05
    } else {
      if (used[i] + 0.34 > room) continue
      for (let c = 0; c < rng.int(1, 2) && used[i] + 0.34 <= room; c++) {
        shop.buckets.push({ x: at(s, used[i] + 0.16), z: front + 0.17 + rng.range(0, 0.14), colour: rng.pick(BUCKET), n: rng.int(2, 6) })
        used[i] += 0.33
      }
    }
  }
  // pipes stood in one corner of the opening, and a ladder leant by the other
  const corner = rng.chance(0.5) ? -1 : 1
  if (rng.chance(0.85)) {
    const colour = rng.pick(['#d8d8d2', '#d8d8d2', '#8b9096', '#1f4f9e', '#d86a1c'])
    for (let i = 0, count = rng.int(5, 10); i < count; i++) {
      shop.pipes.push({ x: at(corner, 0.1 + (i % 4) * 0.062 + rng.jitter(0.012)), z: 0.05 + Math.floor(i / 4) * 0.06 + rng.jitter(0.01), h: rng.range(1.6, 2.5), colour: rng.chance(0.2) ? rng.pick(PIPE) : colour, lean: rng.jitter(0.025) })
    }
  }
  if (rng.chance(0.5)) shop.ladder = { x: at(-corner, 0.3), z: rng.range(0.2, 0.3), h: rng.range(1.7, 2.2), side: -corner }
  // cartons of fittings on the step, just inside
  for (let i = rng.int(1, 4), x = at(-side, pierIn(shop) + 0.22); i > 0; i--) {
    const w = rng.range(0.24, 0.36)
    const h = rng.range(0.16, 0.3)
    shop.cartons.push({ x, y: step, z: -0.16 + rng.jitter(0.05), w, h, d: 0.24, yaw: rng.jitter(0.25) })
    if (rng.chance(0.4)) shop.cartons.push({ x: x + rng.jitter(0.03), y: step + h, z: -0.17, w: w * 0.75, h: h * 0.7, d: 0.2, yaw: rng.jitter(0.5) })
    x += side * (w + 0.04)
  }
  return shop
}

const pierIn = (s: KitShop) => s.openL + s.width / 2
