// Vehicles that come in one body colour each. The atlas holds everything but the paint, the paint
// mask in the surface map says how much paint shows and how shaded it is, and the seed picks a
// colour from a weighted list. See `PAINT` in shader.ts for how they are put together.
import { Color } from 'three'
import { registerLiveHandler } from '../editor/live.ts'
import { acceptConfigHmr } from '../editor/store.ts'
import defaults from './sedan-paint.json' with { type: 'json' }

export type PaintParams = typeof defaults

export class BodyPaint {
  /** Share of vehicles that drive with the cabin light on by night. */
  readonly cabinLit = { value: 0 }
  /** How much more lacquer reflects face on than other gloss paint. */
  readonly shine = { value: 0 }
  names: string[] = []
  private linear: Color[] = []
  private weights: number[] = []
  private total = 0
  private lightness = 0

  constructor(params: PaintParams) {
    this.apply(params)
  }

  apply({ colours, lightness, cabinLit, shine }: PaintParams) {
    this.names = colours.map((c) => c.name)
    this.linear = colours.map((c) => new Color(c.colour)) // three keeps colours linear
    this.weights = colours.map((c) => Math.max(0, c.weight))
    this.total = this.weights.reduce((sum, w) => sum + w, 0)
    this.lightness = lightness
    this.cabinLit.value = cabinLit
    this.shine.value = shine
  }

  /** The colour of a seed, as an index into the list. */
  pick(seed: number) {
    let left = hash(seed, 0) * this.total
    for (let i = 0; i < this.weights.length; i++) if ((left -= this.weights[i]) < 0) return i
    return 0
  }

  /** Linear colour of one vehicle, a little lighter or darker than the next in the same paint. */
  write(out: { setXYZ(i: number, x: number, y: number, z: number): unknown }, i: number, seed: number, index = this.pick(seed)) {
    const { r, g, b } = this.linear[index]
    const light = 1 + this.lightness * (2 * hash(seed, 1) - 1)
    out.setXYZ(i, r * light, g * light, b * light)
  }
}

/** 0..1 for a seed. An integer hash, as neighbouring seeds must not look alike. */
function hash(seed: number, salt: number) {
  let h = Math.imul((seed + 1) ^ Math.imul(salt + 1, 0x9e3779b1), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f)
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32
}

export const sedanPaint = new BodyPaint(defaults)
registerLiveHandler('sedan', (next) => sedanPaint.apply(next))
if (import.meta.hot) {
  import.meta.hot.accept('./sedan-paint.json', (m) => m && acceptConfigHmr('sedan', m))
}
