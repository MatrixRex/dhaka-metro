// The colours of the motorcycle and its rider, picked by the vehicle's seed. The bike is painted like
// the sedan (paint.ts). The rider's picks are independent of it and of each other.
import { Color } from 'three'
import { registerLiveHandler } from '../editor/live.ts'
import { acceptConfigHmr } from '../editor/store.ts'
import defaults from './motorcycle-paint.json' with { type: 'json' }
import { BodyPaint } from './paint.ts'

export type MotorcycleParams = typeof defaults
interface Writable {
  setXYZ(i: number, x: number, y: number, z: number): unknown
}

/** The lists of `MotorcycleParams` that dress the rider. */
export const WORN = ['shirts', 'trousers', 'helmets', 'skin'] as const
export type Worn = (typeof WORN)[number]

export class RiderColours {
  private lists!: Record<Worn, { hex: number[]; weights: number[]; total: number }>
  private linear: Color[] = []

  constructor(params: MotorcycleParams) {
    this.apply(params)
  }

  apply(params: MotorcycleParams) {
    const list = (worn: Worn) => {
      const weights = params[worn].map((c) => Math.max(0, c.weight))
      return { hex: params[worn].map((c) => parseInt(c.colour.slice(1), 16)), weights, total: weights.reduce((a, b) => a + b, 0) }
    }
    this.lists = { shirts: list('shirts'), trousers: list('trousers'), helmets: list('helmets'), skin: list('skin') }
    this.linear = params.shirts.map((c) => new Color(c.colour))
  }

  /** What a seed wears, as an index into one of the lists. */
  pick(seed: number, worn: Worn) {
    const { weights, total } = this.lists[worn]
    let left = hash(seed, 11 + WORN.indexOf(worn)) * total
    for (let i = 0; i < weights.length; i++) if ((left -= weights[i]) < 0) return i
    return 0
  }

  /** The palette attributes that a full-colour model leaves unused carry the rider: `stripe` the linear
   * shirt, and `trim` trousers, helmet and skin as one 0xRRGGBB number each, which a float holds exactly. */
  write(stripe: Writable, trim: Writable, i: number, seed: number) {
    const { r, g, b } = this.linear[this.pick(seed, 'shirts')]
    const light = 1 + 0.12 * (2 * hash(seed, 17) - 1)
    stripe.setXYZ(i, r * light, g * light, b * light)
    const own = (worn: Worn) => this.lists[worn].hex[this.pick(seed, worn)]
    trim.setXYZ(i, own('trousers'), own('helmets'), own('skin'))
  }
}

/** 0..1 for a seed, as in paint.ts. */
function hash(seed: number, salt: number) {
  let h = Math.imul((seed + 1) ^ Math.imul(salt + 1, 0x9e3779b1), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f)
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32
}

export const motorcyclePaint = new BodyPaint(defaults)
export const motorcycleRider = new RiderColours(defaults)
registerLiveHandler('motorcycle', (next) => {
  motorcyclePaint.apply(next)
  motorcycleRider.apply(next)
})
if (import.meta.hot) {
  import.meta.hot.accept('./motorcycle-paint.json', (m) => m && acceptConfigHmr('motorcycle', m))
}
