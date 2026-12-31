// Pure, seeded layout of one shop unit: a shallow recess built up in layers, its goods, lamps and signboards.
// Metres; x is centred on the unit, y is up from the pavement, z = 0 is the facade and the shop runs to -z.
import { Rng, hashSeed } from '../buildinggen/rng.ts'
import { BN_LINES, NAMES, SIGN_COLOURS, SIGN_LAYOUTS, type SignLayout } from './names.ts'

export type ShopState = 'open' | 'half' | 'closed'
export type Awning = 'none' | 'tin' | 'fascia'
export type CounterVariant = 'glass' | 'plain' | 'none'

export const UNIT = {
  step: 0.25,
  stepOut: 0.46,
  pier: 0.18,
  openH: 2.6,
  /** to the back shelves */
  depth: 0.85,
  /** how far the whole unit goes back; only the recess above is furnished */
  shellDepth: 5,
  wall: 0.14,
  /** bottom of a half-rolled shutter above the step */
  halfAt: 1.55,
  counterFront: -0.2,
  counterBack: -0.54,
} as const

export interface CatalogueItem {
  key: string
  sheet: string
  w: number
  h: number
  /** pixels per metre, where the art has a real scale */
  ppm?: number
}

/** A group of goods standing on a shelf. */
export interface Cluster {
  key: string
  x: number
  y: number
  z: number
  w: number
  h: number
  /** share of the picture's width that fits, from the left */
  keep: number
  shade: string
}

export interface Plank {
  y: number
  key: string
}

export interface Hanging {
  key: string
  x: number
  /** bottom */
  y: number
  z: number
  w: number
  h: number
  tint: number
}

export interface Jar {
  x: number
  y: number
  z: number
  r: number
  h: number
  art: string
  lid: string
  yaw: number
}

export type PropKind = 'sack' | 'drum' | 'gas' | 'bucket' | 'crate' | 'carton' | 'freezer' | 'waterpack' | 'broom'

export interface Prop {
  kind: PropKind
  /** centre x, bottom y, centre z */
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  yaw: number
  colour: string
  seed: number
  layer: 'front' | 'mid'
}

export interface Lamp {
  kind: 'tube' | 'bulb' | 'post'
  x: number
  y: number
  z: number
  /** tube length */
  len: number
  colour: string
  power: number
}

export interface SignPlan {
  layout: SignLayout
  /** centre x, bottom y */
  x: number
  y: number
  w: number
  h: number
  bn: string
  en: string
  line: string
  lines: string[]
  bg: string
  fg: string
  accent: string
  lightbox: boolean
  /** painted straight on the plaster, with no board: on a washed panel, or the bare lettering */
  painted?: 'panel' | 'bare'
  /** the invented brands that would pay for this trade's board; any when left out */
  brands?: number[]
  /** the dishes a food board may picture, see signs.ts */
  dishes?: number[]
  /** 0..1 how far the colours have faded */
  fade: number
  /** drives the layout's own random details and the lightbox tubes */
  seed: number
}

export interface ShopPlan {
  seed: number
  width: number
  state: ShopState
  awning: Awning
  /** top of the unit's facade */
  height: number
  counter: CounterVariant
  counterH: number
  planks: Plank[]
  clusters: Cluster[]
  hanging: Hanging[]
  jars: Jar[]
  props: Prop[]
  lamps: Lamp[]
  signs: SignPlan[]
  /** a small board sticking out from a pier: x is the pier, y its bottom */
  projecting: (SignPlan & { side: -1 | 1 }) | null
  wallColour: string
  pierColour: string
  shutterColour: string
  awningColour: string
}

export interface PlanInput {
  seed: number
  width: number
  state: ShopState
  awning: Awning | 'auto'
  catalogue: CatalogueItem[]
  /** layouts of the main and second board; by seed when left out */
  signLayouts?: [SignLayout, SignLayout]
  /** names of the main and second board as places in NAMES; by seed when left out */
  names?: [number, number]
}

const WALLS = ['#b9ad9a', '#c4beb0', '#a9a79c', '#bfa58c', '#b59a92', '#a4b0a4']
const PIERS = ['#7d8a8c', '#8e5f4f', '#a89b82', '#5f7a6b', '#99968e', '#7a6f8a']
// multiplied over the neutral grey art
const SHUTTERS = ['#e8e8e8', '#8fb0d8', '#9cc4a4', '#d8938a', '#c9b892', '#b4bcc4']
const AWNINGS = ['#8d9296', '#4f6f9c', '#9a5a45', '#5f8468']
const SHADES = ['#ffffff', '#f2e8d8', '#e2e8f2', '#d8d2c8', '#fff2dc']
const LIDS = ['#c4271f', '#e8b81c', '#1f7d45', '#2456b0', '#e9e2c8']
const BUCKETS = ['#2a63b8', '#c8452e', '#2e8a58', '#d9a01f', '#7b4ca0']
const COOL = '#dfeaff'
const WARM = '#ffc585'

export function planShop(input: PlanInput): ShopPlan {
  const { seed, state, catalogue } = input
  const width = Math.min(4, Math.max(2, input.width))
  // separate streams, so changing the state or awning never reshuffles the rest
  const stream = (name: string) => new Rng(hashSeed(name, seed))
  const look = stream('shop-look')
  const wallColour = look.pick(WALLS)
  const pierColour = look.pick(PIERS)
  const shutterColour = look.pick(SHUTTERS)
  const awningColour = look.pick(AWNINGS)
  const autoAwning = look.pick<Awning>(['tin', 'tin', 'fascia', 'none'])
  const awning = input.awning === 'auto' ? autoAwning : input.awning
  const counter = look.pick<CounterVariant>(['glass', 'glass', 'glass', 'glass', 'plain', 'plain', 'plain', 'none', 'none'])
  const counterH = counter === 'none' ? 0 : look.range(0.86, 0.98)

  const { signs, projecting, height } = planSigns(stream('shop-signs'), width, input.signLayouts, input.names)

  const plan: ShopPlan = { seed, width, state, awning, height, counter, counterH, planks: [], clusters: [], hanging: [], jars: [], props: [], lamps: [], signs, projecting, wallColour, pierColour, shutterColour, awningColour }
  if (state === 'closed') return plan

  const inner = width - UNIT.pier * 2
  planShelves(plan, stream('shop-shelves'), catalogue, inner)
  planHanging(plan, stream('shop-hanging'), catalogue, inner)
  planJars(plan, stream('shop-jars'), catalogue, inner)
  planProps(plan, stream('shop-props'), inner)
  planLamps(plan, stream('shop-lamps'), inner)
  return plan
}

function planShelves(plan: ShopPlan, rng: Rng, catalogue: CatalogueItem[], inner: number) {
  const clusters = catalogue.filter((c) => c.sheet === 'rows')
  const boards = catalogue.filter((c) => c.sheet === 'boards')
  if (!clusters.length) return
  const board = boards.length ? rng.pick(boards).key : ''
  const top = UNIT.step + UNIT.openH
  let bag = shuffle(clusters, rng)
  const draw = () => {
    if (!bag.length) bag = shuffle(clusters, rng)
    return bag.pop()!
  }
  let y = UNIT.step + rng.range(0.02, 0.14)
  while (y < top - 0.18) {
    plan.planks.push({ y, key: board })
    const floor = y + 0.03
    let tallest = 0.22
    let x = -inner / 2 + rng.range(0, 0.08)
    while (x < inner / 2 - 0.08) {
      const c = draw()
      const ppm = c.ppm ?? 341
      const w = c.w / ppm
      // cut by the shelf above the last level rather than squashed
      const h = Math.min(c.h / ppm, top - floor)
      const keep = Math.min(1, (inner / 2 - x) / w)
      plan.clusters.push({ key: c.key, x: x + (w * keep) / 2, y: floor, z: -UNIT.depth + rng.range(0.01, 0.07), w: w * keep, h, keep, shade: rng.pick(SHADES) })
      tallest = Math.max(tallest, h)
      x += w + (rng.chance(0.16) ? rng.range(0.14, 0.3) : rng.range(0.005, 0.06))
    }
    y = floor + tallest + rng.range(0.015, 0.06)
  }
}

function planHanging(plan: ShopPlan, rng: Rng, catalogue: CatalogueItem[], inner: number) {
  const art = catalogue.filter((c) => c.sheet === 'hanging')
  if (!art.length) return
  // the tallest strip of the sheet is this long
  const ppm = Math.max(...art.map((c) => c.h)) / 1.0
  const bag = shuffle(art, rng)
  const top = UNIT.step + UNIT.openH
  // bunches at uneven places rather than an even comb
  const count = Math.round(inner * rng.range(2.3, 3.2))
  for (let i = 0; i < count; i++) {
    const c = bag[i % bag.length]
    const scale = rng.range(0.82, 1.05)
    const w = (c.w / ppm) * scale
    const h = (c.h / ppm) * scale
    // thicker at the sides, so the middle stays open for serving
    const side = rng.chance(0.5) ? -1 : 1
    const out = i < count * 0.7 ? rng.range(0.45, 1) : rng.range(0, 0.45)
    const x = clampInside((side * out * inner) / 2, w, inner / 2 - 0.02)
    const drop = rng.chance(0.55) ? rng.range(0.03, 0.34) : 0
    plan.hanging.push({ key: c.key, x, y: top - drop - h, z: -0.035 - (i % 5) * 0.033 - rng.range(0, 0.015), w, h, tint: rng.int(0, 4) })
  }
}

function planJars(plan: ShopPlan, rng: Rng, catalogue: CatalogueItem[], inner: number) {
  const art = catalogue.filter((c) => c.sheet === 'jars')
  if (!art.length || plan.counter === 'none') return
  const top = UNIT.step + plan.counterH
  for (const side of [-1, 1] as const) {
    const zone = inner * rng.range(0.25, 0.34)
    let left = 0
    let total = 0
    // front row from the pier inwards, with uneven gaps
    while (total < 5) {
      const r = rng.range(0.055, 0.082)
      if (left + r * 2 > zone) break
      const x = side * (inner / 2 - 0.02 - left - r)
      plan.jars.push({ x, y: top, z: -0.29 + rng.range(-0.006, 0.006), r, h: r * rng.range(2.1, 3.3), art: rng.pick(art).key, lid: rng.pick(LIDS), yaw: rng.range(0, Math.PI * 2) })
      left += r * 2 + rng.range(0.008, 0.07)
      total++
    }
    // a few behind, peeking through the gaps
    let back = rng.range(0.02, 0.12)
    const extra = rng.int(1, 2)
    for (let n = 0; n < extra; n++) {
      const r = rng.range(0.052, 0.07)
      if (back + r * 2 > zone) break
      plan.jars.push({ x: side * (inner / 2 - 0.02 - back - r), y: top, z: -0.468 + rng.range(-0.006, 0.006), r, h: r * rng.range(2.8, 3.8), art: rng.pick(art).key, lid: rng.pick(LIDS), yaw: rng.range(0, Math.PI * 2) })
      back += r * 2 + rng.range(0.03, 0.12)
    }
  }
}

interface Shape {
  w: number
  h: number
  d: number
  /** how many may stand on one another */
  stack: number
  colour?: string[]
}

const SHAPES: Record<PropKind, Shape> = {
  sack: { w: 0.52, h: 0.46, d: 0.36, stack: 2 },
  drum: { w: 0.4, h: 0.6, d: 0.4, stack: 1 },
  gas: { w: 0.3, h: 0.6, d: 0.3, stack: 1, colour: ['#b8261c'] },
  bucket: { w: 0.34, h: 0.26, d: 0.34, stack: 3, colour: BUCKETS },
  crate: { w: 0.44, h: 0.29, d: 0.3, stack: 3, colour: ['#a32d28', '#d8d8d8', '#b9d0e8'] },
  carton: { w: 0.42, h: 0.32, d: 0.32, stack: 3 },
  freezer: { w: 0.74, h: 0.78, d: 0.44, stack: 1 },
  waterpack: { w: 0.36, h: 0.52, d: 0.24, stack: 1 },
  broom: { w: 0.4, h: 0.82, d: 0.1, stack: 1 },
}

function planProps(plan: ShopPlan, rng: Rng, inner: number) {
  const { width } = plan
  const half = width / 2
  const add = (kind: PropKind, x: number, y: number, z: number, scale: number, yaw: number, layer: Prop['layer']) => {
    const s = SHAPES[kind]
    const w = s.w * scale
    const h = s.h * scale * rng.range(0.9, 1.08)
    const prop: Prop = { kind, x: clampInside(x, w, half), y, z, w, h, d: s.d * scale, yaw, colour: rng.pick(s.colour ?? ['#ffffff']), seed: rng.int(1, 9999), layer }
    plan.props.push(prop)
    return prop
  }

  // mid layer: cartons and sacks stacked behind the counter, at the sides
  for (const side of [-1, 1] as const) {
    const stacks = plan.counter === 'none' ? rng.int(2, 3) : rng.int(0, 1)
    let edge = 0.02
    for (let i = 0; i < stacks; i++) {
      const kind: PropKind = rng.chance(0.6) ? 'carton' : 'sack'
      const scale = rng.range(0.75, 1)
      const w = SHAPES[kind].w * scale
      const x = side * (inner / 2 - edge - w / 2)
      let y: number = UNIT.step
      const high = rng.int(1, plan.counter === 'none' ? SHAPES[kind].stack : 3)
      for (let n = 0; n < high; n++) {
        const p = add(kind, x + rng.jitter(0.04), y, -0.67 + rng.jitter(0.015), scale * (1 - n * 0.08), rng.jitter(0.14), 'mid')
        y += p.h * (kind === 'sack' ? 0.9 : 1)
      }
      edge += w * 0.95
    }
  }
  if (plan.state !== 'open' && plan.state !== 'half') return

  // front: heavy things huddled at the sides, on the step and out on the pavement
  const heavy: PropKind[] = ['sack', 'sack', 'sack', 'drum', 'crate', 'crate', 'carton', 'gas', 'bucket']
  const freezerSide = rng.chance(0.4) ? (rng.chance(0.5) ? -1 : 1) : 0
  for (const side of [-1, 1] as const) {
    // nothing comes nearer the middle than this
    const reach = half - Math.max(0.36, width * 0.13)
    let used = 0
    if (side === freezerSide) used = add('freezer', side * (half - 0.4), 0, 0.72, 1, rng.jitter(0.12), 'front').w * 0.8
    const want = rng.int(2, 3)
    for (let i = 0; i < want && used < reach - 0.3; i++) {
      const kind = rng.pick(heavy)
      const scale = rng.range(0.82, 1.08)
      const w = SHAPES[kind].w * scale
      // alternate between the step and the pavement so neighbours overlap instead of lining up
      const onStep = i % 2 === 0 && side !== freezerSide
      const z = onStep ? rng.range(0.19, 0.27) : rng.range(0.66, 0.8)
      const x = side * (half - 0.02 - Math.min(used, reach - w) - w / 2)
      let y = onStep ? UNIT.step : 0
      const high = kind === 'crate' || kind === 'carton' || kind === 'bucket' ? rng.int(2, SHAPES[kind].stack) : 1
      const nested = kind === 'bucket'
      const turn = rng.jitter(0.3)
      for (let n = 0; n < high; n++) {
        const p = add(kind, x + (nested ? 0 : rng.jitter(0.03)), y, z + (nested ? 0 : rng.jitter(0.025)), scale, nested ? turn : rng.jitter(kind === 'sack' || kind === 'drum' ? 0.6 : 0.3), 'front')
        y += p.h * (nested ? 0.28 : 1)
      }
      // something light on top
      if (kind === 'sack' && rng.chance(0.4)) add('sack', x + rng.jitter(0.06), y - 0.04, z - 0.02, scale * 0.8, rng.jitter(0.8), 'front')
      else if (kind === 'drum' && rng.chance(0.5)) add('carton', x, y, z, 0.7, rng.jitter(0.5), 'front')
      used += w * rng.range(0.62, 0.86)
    }
    if (rng.chance(0.3)) add('broom', side * (half - 0.2), UNIT.step, 0.06, 1, 0, 'front')
    else if (rng.chance(0.35)) add('waterpack', side * (half - rng.range(0.25, 0.5)), UNIT.step, 0.13, rng.range(0.85, 1), rng.jitter(0.3), 'front')
  }
}

function planLamps(plan: ShopPlan, rng: Rng, inner: number) {
  const top = UNIT.step + UNIT.openH
  const count = rng.int(2, 4)
  const main = rng.chance(0.65) ? COOL : WARM
  const side = rng.chance(0.5) ? -1 : 1
  // the first is always a tube across the top
  const len = rng.range(0.6, Math.min(1.2, inner - 0.3))
  plan.lamps.push({ kind: 'tube', x: side * rng.range(0, Math.max(0, inner / 2 - len / 2 - 0.1)), y: top - 0.2, z: -0.27, len, colour: main, power: rng.range(0.85, 1.25) })
  plan.lamps.push({ kind: 'bulb', x: -side * rng.range(inner * 0.2, inner * 0.38), y: rng.range(1.9, 2.3), z: rng.range(-0.55, -0.4), len: 0, colour: WARM, power: rng.range(0.55, 1) })
  if (count > 2) plan.lamps.push({ kind: 'post', x: side * (inner / 2 - 0.06), y: rng.range(1.5, 1.9), z: -0.55, len: rng.range(0.5, 0.8), colour: COOL, power: rng.range(0.4, 0.7) })
  if (count > 3) plan.lamps.push({ kind: 'bulb', x: rng.jitter(inner * 0.2), y: rng.range(1.75, 2.1), z: -0.62, len: 0, colour: rng.chance(0.5) ? WARM : COOL, power: rng.range(0.4, 0.7) })
}

function planSigns(rng: Rng, width: number, layouts?: [SignLayout, SignLayout], names?: [number, number]) {
  const top = UNIT.step + UNIT.openH
  const main = layouts?.[0] ?? rng.pick(['plain', 'plain', 'plain', ...SIGN_LAYOUTS] as SignLayout[])
  const second = layouts?.[1] ?? rng.pick(['list', 'address', 'plain', 'sponsor', 'english'] as SignLayout[])
  // the second board is another business, so no shop says its name twice
  const own = rng.int(0, NAMES.length - 1)
  const other = (own + rng.int(1, NAMES.length - 1)) % NAMES.length
  const [mainName, secondName] = names ?? [own, other]

  const board = (layout: SignLayout, x: number, y: number, w: number, h: number, name = mainName): SignPlan => {
    const [bn, en] = NAMES[name % NAMES.length]
    const [bg, fg, accent] = rng.pick(SIGN_COLOURS[layout])
    return {
      layout,
      x,
      y,
      w,
      h,
      bn,
      en,
      line: rng.pick(BN_LINES),
      lines: shuffle(BN_LINES, rng).slice(0, 5),
      bg,
      fg,
      accent,
      lightbox: layout !== 'cutout' && rng.chance(0.45),
      fade: rng.range(0.05, 0.8),
      seed: rng.int(1, 9999),
    }
  }

  const tall: Partial<Record<SignLayout, [number, number]>> = { list: [0.85, 1.1], product: [0.75, 1], address: [0.7, 0.95], huge: [0.6, 0.85], cutout: [0.42, 0.62] }
  const [lo, hi] = tall[main] ?? [0.48, 0.92]
  const w = Math.min(width - 0.06, width * (rng.chance(0.4) ? rng.range(0.7, 0.88) : rng.range(0.92, 0.98)))
  const spare = (width - 0.06 - w) / 2
  const first = board(main, rng.jitter(spare), top + rng.range(0.2, 0.34), w, rng.range(lo, hi))
  const signs = [first]
  let height = first.y + first.h
  if (rng.chance(0.38)) {
    const w2 = Math.min(width - 0.08, width * rng.range(0.55, 0.96))
    const next = board(second, rng.jitter((width - 0.08 - w2) / 2), height + rng.range(0.03, 0.09), w2, rng.range(0.32, 0.62), secondName)
    signs.push(next)
    height = next.y + next.h
  }
  height = Math.max(3.75, height + rng.range(0.08, 0.3))

  let projecting: ShopPlan['projecting'] = null
  if (rng.chance(0.28)) {
    const side = rng.chance(0.5) ? -1 : 1
    projecting = { ...board('vertical', side * (width / 2 - 0.1), rng.range(3.12, 3.3), rng.range(0.34, 0.46), rng.range(0.7, 1.05)), side }
    height = Math.max(height, projecting.y + projecting.h + 0.05)
  }
  return { signs, projecting, height }
}

function clampInside(x: number, w: number, half: number) {
  return Math.min(half - w / 2, Math.max(-half + w / 2, x))
}

function shuffle<T>(list: readonly T[], rng: Rng): T[] {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** A row of units side by side: widths and, when mixing, states follow the seed; board layouts are dealt so none repeats early. */
export function planRow(input: PlanInput & { count: number; mix: boolean }): ShopPlan[] {
  const rng = new Rng(hashSeed('shop-row', input.seed))
  const states = shuffle<ShopState>(['open', 'open', 'closed', 'open', 'half', 'open'], rng)
  const deck = shuffle(SIGN_LAYOUTS, rng)
  const seconds = shuffle<SignLayout>(['list', 'address', 'sponsor', 'plain', 'english'], rng)
  const names = shuffle(NAMES.map((_, i) => i), rng)
  return Array.from({ length: input.count }, (_, i) =>
    planShop({
      ...input,
      seed: hashSeed(input.seed, i),
      width: Math.round((input.width + rng.jitter(0.55)) * 10) / 10,
      state: input.mix ? states[i % states.length] : input.state,
      signLayouts: [deck[i % deck.length], seconds[i % seconds.length]],
      names: [names[i % names.length], names[(i + Math.ceil(names.length / 2)) % names.length]],
    }),
  )
}
