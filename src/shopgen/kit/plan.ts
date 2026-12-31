// Pure, seeded assembler: one shop of the grocery kit as plain data. Metres, x centred on the shop, y up from the
// pavement, z = 0 the facade and the shop running to -z. The levels of detail are built from the same plan.
import { Rng, hashSeed } from '../../buildinggen/rng.ts'
import type { SignPlan, Lamp } from '../layout.ts'
import { underSlope } from './slope.ts'
import { BN_LINES, SIGN_COLOURS, type SignLayout } from '../names.ts'
import type { JarSpec } from './counter.ts'
import type { StripSpec } from './hanging.ts'

export type KitState = 'open' | 'half' | 'closed'
export type KitAwning = 'none' | 'tin' | 'slab'
export type Surface = 'plaster' | 'brick' | 'tin' | 'redwood' | 'timber'

export type GoodKind = 'icebox' | 'cooler' | 'crates' | 'cartons' | 'sack-rice' | 'sack-lentil' | 'jug' | 'gas'

export interface Good {
  kind: GoodKind
  /** its centre, and where it stands */
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  yaw: number
  /** crates and cartons: one entry per box of the stack, its shift and turn */
  stack: { dx: number; dz: number; yaw: number; tint: number }[]
  /** what rides on top */
  top?: 'waterpack' | 'sack'
  seed: number
  /** a cooler's colour, see coolers.ts */
  tint?: number
}

export interface Bay {
  x0: number
  x1: number
  /** where the picture's crop starts and how much of it, as fractions */
  crop: [number, number]
  colour: string
}

export interface Panel {
  x0: number
  x1: number
  /** a glass case, horizontal boards, or one framed panel; all painted as the shop's frame is */
  key: 'case' | 'boards' | 'panel'
  /** what stands in a case */
  stock: number
}

export interface KitShop {
  seed: number
  width: number
  /** top of the facade */
  height: number
  state: KitState
  /** multipliers on edge wear and weathering */
  age: { wear: number; weather: number }
  openL: number
  openR: number
  openTop: number
  /** top of the step the shop stands on */
  step: number
  wall: string
  upper: { surface: Surface; colour: string }
  /** `boards` is the tint that brings the pale plank picture to the frame's colour */
  frame: { surface: Surface; colour: string; boards: string }
  post: number | null
  /** the customer's way in: neither the counter nor the goods stand across it */
  gap: [number, number]
  sign: SignPlan
  awning: { kind: KitAwning; wallY: number; lipY: number; out: number; tints: string[] }
  shutter: { colour: string; y0: number } | null
  room: { bays: Bay[] }
  /** none where the shop is left open to walk into; `runs` are the stretches it covers */
  counter: { top: number; runs: [number, number][]; panels: Panel[] } | null
  jars: JarSpec[]
  strips: StripSpec[]
  goods: Good[]
  lamps: Lamp[]
}

export const COUNTER_Z = -0.2
export const ROOM_Z = -0.85
/** depth of the step in front of the facade */
export const STEP_FRONT = 0.16

const WALLS = ['#e1ddd7', '#e7dcc4', '#cfd9dc', '#cfd8c4', '#e4ccc4', '#d9c08c', '#c9c6c0', '#b9cbd6']
const TIN = [['#d2d3d3', '#d0d1d1', '#d5d3d0', '#dbc9bf'], ['#c3d2dc', '#bccbd6', '#d0d1d1'], ['#d8c3b4', '#c9b3a4', '#d5d3d0']]
const SHUTTERS = ['#c4c6c4', '#3f74a8', '#3f8a5e', '#a8503f', '#d0a63a', '#2f8890', '#8a8f96', '#7d6a93']
const LIDS = ['#b0201a', '#b0201a', '#d8ae18', '#d8d6cc', '#1f4f9e', '#c07a8c']
const LAYOUTS: SignLayout[] = ['plain', 'huge', 'english', 'emblem', 'split', 'address', 'cutout']
const FIRST: [string, string][] = [
  ['রুপালি', 'RUPALI'], ['শাপলা', 'SHAPLA'], ['নোঙর', 'NONGOR'], ['সবুজ', 'SHOBUJ'], ['নীল পদ্ম', 'NIL PODDO'], ['ধানসিঁড়ি', 'DHANSHIRI'],
  ['জোনাকি', 'JONAKI'], ['মায়াবী', 'MAYABI'], ['আপন', 'APON'], ['পলাশ', 'POLASH'], ['শিমুল', 'SHIMUL'], ['দোয়েল', 'DOEL'], ['মেঘনা', 'MEGHNA'], ['বনলতা', 'BONOLOTA'],
]
const LAST: [string, string][] = [['স্টোর', 'STORE'], ['ট্রেডার্স', 'TRADERS'], ['ভাণ্ডার', 'BHANDAR'], ['ভ্যারাইটি', 'VARIETY'], ['এন্টারপ্রাইজ', 'ENTERPRISE']]

/** A shuffle that draws the same numbers in every engine, which a random sort does not. */
function shuffled<T>(rng: Rng, list: readonly T[]): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

function planSign(rng: Rng, openTop: number, ow: number, age: number): SignPlan {
  // many shops' boards are a sponsor's gift
  const layout: SignLayout = rng.chance(0.4) ? 'brand' : rng.pick(LAYOUTS)
  const [bg, fg, accent] = rng.pick(SIGN_COLOURS[layout])
  const [a, b] = [rng.pick(FIRST), rng.pick(LAST)]
  const lines = shuffled(rng, BN_LINES).slice(0, 5)
  return {
    layout,
    x: 0,
    y: openTop + 0.06,
    // as wide as the lintel under it, never past the frame
    w: ow + 0.1,
    h: rng.range(0.36, 0.52),
    bn: `${a[0]} ${b[0]}`,
    en: a[1],
    line: rng.pick(BN_LINES),
    lines,
    bg,
    fg,
    accent,
    lightbox: rng.chance(0.3),
    fade: age * 0.7,
    seed: rng.int(1, 1e6),
  }
}

/** Half widths along x and z of a box turned by `yaw`. */
export const reach = (w: number, d: number, yaw: number): [number, number] => {
  const [c, s] = [Math.abs(Math.cos(yaw)), Math.abs(Math.sin(yaw))]
  return [(c * w + s * d) / 2, (s * w + c * d) / 2]
}

/** The ground a good takes, from its parts: x0, x1, z0, z1. */
export function footprint(g: Good): [number, number, number, number] {
  const parts = g.stack.length ? g.stack : [{ dx: 0, dz: 0, yaw: g.yaw }]
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const p of parts) {
    const [hx, hz] = reach(g.w, g.d, ROUND.includes(g.kind) ? 0 : p.yaw)
    x0 = Math.min(x0, g.x + p.dx - hx)
    x1 = Math.max(x1, g.x + p.dx + hx)
    z0 = Math.min(z0, g.z + p.dz - hz)
    z1 = Math.max(z1, g.z + p.dz + hz)
  }
  return [x0, x1, z0, z1]
}

/** Everything that hangs, stands or is fixed in a shop, as x spans, for checking it stays inside the width. */
export function spans(s: KitShop): { what: string; x0: number; x1: number }[] {
  const at = (what: string, x: number, half: number) => ({ what, x0: x - half, x1: x + half })
  return [
    at('sign', s.sign.x, s.sign.w / 2),
    { what: 'opening', x0: s.openL, x1: s.openR },
    ...(s.post === null ? [] : [at('post', s.post, 0.07)]),
    ...s.room.bays.map((b) => ({ what: 'bay', x0: b.x0, x1: b.x1 })),
    ...(s.counter?.panels ?? []).map((p) => ({ what: 'panel', x0: p.x0, x1: p.x1 })),
    ...s.jars.map((j) => at('jar', j.x, j.w / 2)),
    ...s.strips.map((t) => at('strip', t.x + (t.lean * t.height) / 2, t.width / 2 + Math.abs((t.lean * t.height) / 2) + 0.012)),
    ...s.goods.map((g) => {
      const [x0, x1] = footprint(g)
      return { what: g.kind, x0, x1 }
    }),
    ...s.lamps.map((l) => at('lamp', l.x, l.len / 2)),
  ]
}

/** Round things take the same ground however they are turned. */
const ROUND: GoodKind[] = ['jug', 'gas', 'sack-rice', 'sack-lentil']

/** One thing in a group: its ground from the group's left edge, and how far its back stands off the step. */
type Member = Omit<Good, 'x' | 'z'> & { left: number; off: number }

/**
 * Goods stand as a shopkeeper sets them down: each kind in one tight group, the groups side by side from the outer
 * edge in, heavy things against the step. A half-shut shop has put out less.
 */
function planGoods(rng: Rng, s: Pick<KitShop, 'openL' | 'openR' | 'post' | 'step' | 'width' | 'gap' | 'state'>): Good[] {
  const half = s.width / 2
  const back = STEP_FRONT + 0.012
  const base = (kind: GoodKind, w: number, d: number, h: number, turn: number): Omit<Good, 'x' | 'z'> => ({
    kind, y: 0, w, d, h, yaw: rng.jitter(turn), stack: [], seed: rng.int(1, 99),
  })
  const stack = (n: number, turn: number, tints: () => number) => Array.from({ length: n }, (_, i) => ({ dx: i ? rng.jitter(0.008) : 0, dz: i ? rng.jitter(0.006) : 0, yaw: rng.jitter(turn), tint: tints() }))
  /** the ground a thing takes, standing at 0, 0 */
  const size = (g: Omit<Good, 'x' | 'z'>) => {
    const [x0, x1, z0, z1] = footprint({ ...g, x: 0, z: 0 })
    return [x1 - x0, z1 - z0]
  }
  /** `n` things in one row, or two packed rows with the front one filling the back one's hollows */
  const rows = (n: number, two: boolean, make: (i: number) => Omit<Good, 'x' | 'z'>): Member[] => {
    const behind = two ? Math.ceil(n / 2) : n
    const out: Member[] = []
    let [at0, at1, deep] = [0, 0, 0]
    for (let i = 0; i < n; i++) {
      const g = make(i)
      const [w, d] = size(g)
      if (i < behind) {
        out.push({ ...g, left: at0, off: 0 })
        at0 += w + 0.012
        deep = Math.max(deep, d)
      } else {
        if (i === behind) at1 = w / 2
        out.push({ ...g, left: at1, off: deep + 0.012 })
        at1 += w + 0.012
      }
    }
    return out
  }

  const GROUPS: Record<'icebox' | 'cooler' | 'gas' | 'sacks' | 'jugs' | 'crates' | 'cartons', () => Member[]> = {
    icebox: () => rows(1, false, () => ({ ...base('icebox', rng.range(0.95, 1.2), 0.6, 0.87, 0.035), tint: rng.pick([0, 0, 4, 5]) })),
    cooler: () => rows(1, false, () => ({ ...base('cooler', 0.66, 0.6, 1.86, 0.035), tint: rng.pick([0, 0, 6, 7]) })),
    gas: () => rows(rng.int(1, 2), false, () => ({ ...base('gas', 0.31, 0.31, 0.6, 0), yaw: rng.range(0.9, 2.2) })),
    sacks: () =>
      rows(rng.int(2, 4), true, () => {
        const w = rng.range(0.29, 0.34)
        return base(rng.pick(['sack-rice', 'sack-lentil'] as const), w * 1.12, w * 0.9, rng.range(0.38, 0.47), 0)
      }),
    jugs: () => rows(rng.int(3, 6), true, () => ({ ...base('jug', 0.25, 0.25, rng.range(0.45, 0.48), 0), yaw: rng.jitter(0.9) })),
    crates: () =>
      rows(rng.int(1, 3), false, (i) => {
        const n = rng.int(i ? 1 : 2, 3)
        return { ...base('crates', 0.33, 0.3, 0.31 * n, 0.05), stack: stack(n, 0.05, () => rng.int(0, 3)), top: n < 3 && rng.chance(0.4) ? ('waterpack' as const) : undefined }
      }),
    cartons: () => {
      const w = rng.range(0.28, 0.34)
      const h = rng.range(0.23, 0.28)
      return rows(rng.int(2, 3), false, () => {
        const n = rng.int(1, 3)
        return { ...base('cartons', w, 0.31, h * n, 0.09), stack: stack(n, 0.09, () => 0), top: n < 3 && rng.chance(0.2) ? ('sack' as const) : undefined }
      })
    },
  }

  const goods: Good[] = []
  // how far in from each outer edge is taken; the customer's gap is never entered
  const used: [number, number] = [0, 0]
  const room: [number, number] = [s.gap[0] - (-half + 0.03), half - 0.03 - s.gap[1]]
  const put = (side: 0 | 1, group: Member[]) => {
    // where there is not room for all of it, the group is smaller
    for (let n = group.length; n > 0; n--) {
      const part = group.slice(0, n)
      const wide = Math.max(...part.map((g) => g.left + size(g)[0]))
      if (used[side] + wide > room[side]) continue
      for (const { left, off, ...g } of part) {
        // a leaning stack reaches further one way than the other
        const [x0, x1, z0] = footprint({ ...g, x: 0, z: 0 })
        const x = side === 0 ? -half + 0.03 + used[0] + left - x0 : half - 0.03 - used[1] - left - x1
        goods.push({ ...g, x, z: back + off - z0 })
      }
      used[side] += wide + rng.range(0.025, 0.07)
      return true
    }
    return false
  }

  const kinds = (['gas', 'sacks', 'jugs', 'crates', 'cartons'] as const).map((k) => [rng.next(), k] as const).sort((a, b) => a[0] - b[0]).map((e) => e[1])
  const count = s.state === 'half' ? rng.int(1, 2) : rng.int(2, 4)
  let side = rng.int(0, 1) as 0 | 1
  // the coolers are the heaviest: first, at the outer edges. A shop half shut has taken them in
  if (s.state === 'open') {
    // where the way in takes one edge, it goes to the other
    for (const kind of ['icebox', 'cooler'] as const) {
      if (!rng.chance(0.45)) continue
      const group = GROUPS[kind]()
      if (put(side, group) || put(side ? 0 : 1, group)) side = side ? 0 : 1
    }
  }
  const chosen = kinds.slice(0, count)
  for (const kind of chosen) {
    const group = GROUPS[kind]()
    if (put(side, group) || put(side ? 0 : 1, group)) side = side ? 0 : 1
  }

  // or the sacks stand together on the step, just inside the opening
  if (!chosen.includes('sacks') && rng.chance(0.45)) {
    const left = rng.chance(0.5)
    const lo = left ? s.openL + 0.08 : Math.max(s.gap[1], s.post !== null && s.post > 0 ? s.post + 0.1 : s.gap[1])
    const hi = left ? Math.min(s.gap[0], s.post !== null && s.post < 0 ? s.post - 0.1 : s.gap[0]) : s.openR - 0.08
    let at = 0
    for (let i = rng.int(2, 3); i > 0; i--) {
      // within the step's depth and clear of the counter
      const w = rng.range(0.27, 0.31)
      const g = base(rng.pick(['sack-rice', 'sack-lentil'] as const), w, w * 0.9, rng.range(0.36, 0.46), 0)
      if (at + w > hi - lo) break
      goods.push({ ...g, y: s.step, x: left ? lo + at + w / 2 : hi - at - w / 2, z: 0.005 })
      at += w + 0.012
    }
  }
  return goods
}

/** `bayWidth` fits the shop to a building's bay; without it the width is the seed's own. */
export function planShop(seed: number, bayWidth?: number): KitShop {
  const rng = new Rng(seed)
  // drawn either way, so a given width changes nothing that does not depend on it
  const own = Math.round(rng.range(2, 4) * 20) / 20
  const width = bayWidth ?? own
  const half = width / 2
  const roll = rng.next()
  const state: KitState = roll < 0.72 ? 'open' : roll < 0.86 ? 'half' : 'closed'
  const age = rng.next()
  const pier = rng.range(0.15, 0.24)
  const openL = -half + pier
  const openR = half - pier
  const ow = openR - openL
  const openTop = rng.range(2.2, 2.42)
  const step = 0.22
  const counterTop = rng.range(0.88, 0.96)

  const sign = planSign(rng, openTop, ow, age)
  const kind = rng.pick(['tin', 'tin', 'tin', 'tin', 'slab', 'none'] as const)
  // the awning shades the opening and the board stands over it, where the train reads it
  const out = kind === 'slab' ? rng.range(0.3, 0.45) : rng.range(0.5, 0.68)
  const lipY = openTop + 0.08 + rng.range(0, 0.04)
  const wallY = lipY + rng.range(0.19, 0.28)
  if (kind === 'tin') sign.y = wallY + 0.07
  else if (kind === 'slab') sign.y = lipY + 0.17
  const signTop = sign.y + sign.h
  const awning = {
    kind,
    wallY,
    lipY,
    out,
    tints: rng.pick(TIN),
  }
  const height = Math.max(signTop + rng.range(0.75, 1.7), wallY + 0.35)
  const wall = rng.pick(WALLS)
  const upper = rng.chance(0.35) ? { surface: 'brick' as const, colour: '#e8ddd7' } : { surface: 'plaster' as const, colour: rng.pick(WALLS) }
  const frame = rng.pick([
    { surface: 'redwood' as const, colour: '#dcc3bf', boards: '#a45145' },
    { surface: 'redwood' as const, colour: '#dcc3bf', boards: '#a45145' },
    { surface: 'timber' as const, colour: '#e1dad4', boards: '#8b715e' },
    { surface: 'plaster' as const, colour: '#5f86a3', boards: '#5f7e8e' },
    { surface: 'plaster' as const, colour: '#5e8f70', boards: '#5e8661' },
  ])

  // the way in, and the counter beside it: open in the middle or at one side, only part of the front, or none
  const gapW = clamp(width * rng.range(0.24, 0.32), 0.62, 1.05)
  const layout = rng.pick(['middle', 'middle', 'middle', 'side', 'side', 'side', 'part', 'part', 'none'] as const)
  const atLeft = rng.chance(0.5)
  const gapAt = rng.jitter(Math.min(0.3, width * 0.08))
  let gap: [number, number] = [gapAt - gapW / 2, gapAt + gapW / 2]
  let runs: [number, number][] = [[openL, gap[0]], [gap[1], openR]]
  if (layout === 'side') {
    gap = atLeft ? [openL, openL + gapW] : [openR - gapW, openR]
    runs = [atLeft ? [gap[1], openR] : [openL, gap[0]]]
  } else if (layout === 'part') {
    const long = clamp(ow * rng.range(0.38, 0.55), 0.6, ow - gapW)
    gap = atLeft ? [openL + long, openL + long + gapW] : [openR - long - gapW, openR - long]
    runs = [atLeft ? [openL, gap[0]] : [gap[1], openR]]
  } else if (layout === 'none') runs = []
  runs = runs.filter(([a, b]) => b - a > 0.35)
  // a post stands where the way in ends, never against a jamb
  const edges = [gap[0] - 0.02, gap[1] + 0.02].filter((x) => x > openL + 0.25 && x < openR - 0.25)
  const post = state === 'open' && width >= 2.9 && edges.length && rng.chance(0.4) ? rng.pick(edges) : null

  const s: KitShop = {
    seed: (seed % 9973) / 9973,
    width,
    height,
    state,
    age: { wear: 0.35 + age * 1.3, weather: 0.4 + age * 1.6 },
    openL,
    openR,
    openTop,
    step,
    wall,
    upper,
    frame,
    post,
    gap,
    sign,
    awning,
    shutter: state === 'open' ? null : { colour: rng.pick(SHUTTERS), y0: state === 'closed' ? step : openTop - rng.range(0.6, 0.78) },
    room: { bays: [] },
    counter: null,
    jars: [],
    strips: [],
    goods: [],
    lamps: [],
  }
  if (state === 'closed') return s

  // the back wall in bays, each its own stretch of the shelves picture
  const bays = Math.max(2, Math.round(ow / rng.range(0.85, 1.25)))
  const cuts = [openL, ...Array.from({ length: bays - 1 }, (_, i) => openL + (ow * (i + 1 + rng.jitter(0.18))) / bays), openR]
  // one stretch may stand in shadow; nothing is left as a black hole
  const dim = rng.chance(0.3) ? rng.int(0, bays - 1) : -1
  for (let i = 0; i < bays; i++) {
    const frac = Math.min(0.6, (cuts[i + 1] - cuts[i]) / 3.2)
    s.room.bays.push({ x0: cuts[i], x1: cuts[i + 1], crop: [rng.range(0.02, 0.97 - frac), frac], colour: i === dim ? '#6e675e' : rng.pick(['#efece8', '#ece9e6', '#d9d3c6', '#cfd6da']) })
  }

  const counterRuns = runs
  if (counterRuns.length) {
    const NATURAL = { case: 1.4, boards: 1.05, panel: 0.7 }
    const panels: Panel[] = []
    for (const [from, to] of counterRuns) {
      for (let x = from; x < to - 1e-6; ) {
        let key = rng.pick(['case', 'case', 'boards', 'boards', 'panel'] as const)
        let w = NATURAL[key] * rng.range(0.85, 1.1)
        // no slivers: the last panel takes what is left
        if (to - x - w < 0.3) w = to - x
        // a case narrower than its goods would read is boarded
        if (key === 'case' && w < 0.6) key = 'boards'
        panels.push({ x0: x, x1: Math.min(to, x + w), key, stock: rng.int(0, 2) })
        x += w
      }
    }
    s.counter = { top: counterTop, runs: counterRuns, panels }
  }

  // jars in clusters at the counter's ends
  const picks = [rng.int(0, 5), rng.int(0, 5), rng.int(0, 5), rng.int(0, 5)]
  const both = rng.chance(0.7)
  const first = rng.int(0, 1)
  // one stretch of counter has two ends of its own
  const mid = counterRuns.length === 1 ? (counterRuns[0][0] + counterRuns[0][1]) / 2 : 0
  const ends = counterRuns.length === 1 ? [[counterRuns[0][0], mid], [mid, counterRuns[0][1]]] : counterRuns
  for (let e = 0; e < ends.length; e++) {
    if (!both && ends.length > 1 && e !== first) continue
    const side = e === 0 ? -1 : 1
    const lo = ends[e][0] + 0.02
    const hi = ends[e][1] - 0.02
    const run = (z: number, small: boolean, keep: number) => {
      let edge = rng.range(0, small ? 0.2 : 0.06)
      for (let n = 0; n < 12; n++) {
        const big = !small && rng.chance(0.4)
        const w = big ? rng.range(0.17, 0.2) : rng.range(0.11, 0.135)
        const h = big ? rng.range(0.27, 0.33) : rng.range(0.21, 0.27)
        if (edge + w > (hi - lo) * keep) break
        const x = side < 0 ? lo + edge + w / 2 : hi - edge - w / 2
        edge += w + (rng.chance(0.18) ? rng.range(0.07, 0.16) : rng.range(0.004, 0.04))
        if (s.post !== null && Math.abs(x - s.post) < w / 2 + 0.08) continue
        s.jars.push({ x, y: counterTop, z: z + rng.jitter(0.008), w, h, pick: rng.pick(picks), lid: rng.pick(LIDS), yaw: rng.jitter(0.6) })
      }
    }
    run(-0.28, false, rng.range(0.55, 1))
    if (rng.chance(0.65)) run(-0.43, true, rng.range(0.4, 0.95))
  }

  // strips of packets: in the opening, shorter over the customer, and long ones out at the sides
  const kinds = shuffled(rng, [...Array(9).keys()]).slice(0, rng.int(3, 6))
  const pitch = rng.range(0.11, 0.16)
  const longness = rng.range(0.7, 1.15)
  if (state === 'open') {
    let i = 0
    for (let x = openL + 0.14; x < openR - 0.13; x += pitch * rng.range(0.85, 1.25)) {
      i++
      if (rng.chance(0.18)) continue
      if (s.post !== null && Math.abs(x - s.post) < 0.13) continue
      const middle = x > gap[0] && x < gap[1]
      s.strips.push({ x, top: openTop - 0.02, z: [-0.02, -0.09, -0.15][i % 3], width: 0.108, height: (middle ? rng.range(0.2, 0.38) : rng.range(0.27, 0.66)) * longness, kind: rng.pick(kinds), lean: rng.jitter(0.02), key: i + x * 10 })
    }
  }
  for (const side of [-1, 1]) {
    const n = rng.int(0, state === 'open' ? 4 : 2)
    for (let i = 0; i < n; i++) {
      const x = side * (half - 0.11 - i * 0.135 - rng.range(0, 0.03))
      s.strips.push({ x, top: openTop - rng.range(0, 0.04), z: rng.range(0.08, 0.15), width: 0.13, height: rng.range(0.6, 1.25) * longness, kind: rng.pick(kinds), lean: rng.jitter(0.015), key: 40 + i * side + x * 10 })
    }
  }
  s.goods = planGoods(rng, s)

  const bulbX = clamp(rng.jitter(ow * 0.25), openL + 0.15, openR - 0.15)
  // the bare bulb hangs under a tin sheet, or else stands off the wall over the signboard (or over the ledge)
  const bulbZ = awning.kind === 'tin' ? awning.out * 0.65 : 0.12
  const bulbY = awning.kind === 'tin' ? underSlope(awning)(bulbZ, 0) - 0.1 : signTop + 0.16
  s.lamps = [
    { kind: 'bulb', x: bulbX, y: bulbY, z: bulbZ, len: 0, power: rng.range(0.85, 1.25), colour: rng.pick(['#ffc47a', '#ffc47a', '#fff0d0']) },
    { kind: 'tube', x: clamp(rng.jitter(ow * 0.3), openL + 0.5, Math.max(openL + 0.5, openR - 0.5)), y: openTop + 0.01, z: -0.42, len: Math.min(0.9, ow - 0.2), power: rng.range(0.9, 1.35), colour: rng.pick(['#dceaff', '#dceaff', '#eafff0']) },
    // the light the shop spills onto what stands in front of it
    { kind: 'bulb', x: clamp(rng.jitter(width * 0.3), openL, openR), y: 2.0, z: 1.45, len: 0, power: 0.75, colour: '#ffd6a0' },
  ]
  return s
}

/** A row of shops; the same row seed gives the same shops, whatever the count. */
export function planShops(seed: number, count: number): KitShop[] {
  return Array.from({ length: count }, (_, i) => planShop(hashSeed('shop', seed, i)))
}

/** Where each shop's middle stands along x, the row centred on 0. */
export function centres(shops: { width: number }[]): number[] {
  let x = -shops.reduce((sum, s) => sum + s.width, 0) / 2
  return shops.map((s) => (x += s.width) - s.width / 2)
}
