// A pool of boards for each trade, drawn once into the trade's sign picture; every shop in the game takes one of
// them. The pool is planned the same way on the page, which draws it, and in the worker, which picks from it.
import { hashSeed } from '../../buildinggen/rng.ts'
import type { SignPlan } from '../../shopgen/layout.ts'
import type { SignRect } from '../../shopgen/kit/assemble.ts'
import { SHOP_KITS } from '../shops/index.ts'
import type { BayPlan, SlotShop, Trade } from '../types.ts'

/** Boards of each width class, and at most this many painted on the wall. */
const BOARDS = 7,
  PAINTED = 2

export function signPool(trade: Trade): SignPlan[] {
  const kit = SHOP_KITS[trade]
  const out: SignPlan[] = []
  for (const [w, width] of [kit.minW + 0.15, (kit.minW + kit.maxW) / 2, kit.maxW - 0.2].entries()) {
    const taken = new Map<string, number>()
    for (let i = 0; i < 40; i++) {
      const sign = kit.plan(hashSeed('sign-pool', trade, w, i) % 1000000, width).sign
      const kind = sign.painted ? 'painted' : 'board'
      const n = taken.get(kind) ?? 0
      if (n >= (sign.painted ? PAINTED : BOARDS)) continue
      taken.set(kind, n + 1)
      out.push(sign)
    }
  }
  return out
}

/** Gives a shop one of the drawn boards: its words and colours, at the shop's own place and size. */
export function picker(pool: SignPlan[], rects: SignRect[]) {
  return (shop: SlotShop, bay: BayPlan): SignRect => {
    const own = shop.sign
    const same = pool.map((s, i) => i).filter((i) => !!pool[i].painted === !!own.painted)
    const from = same.length ? same : pool.map((_, i) => i)
    // the nearest in shape, so that no lettering is stretched far
    const off = (i: number) => Math.abs(Math.log(pool[i].w / pool[i].h / (own.w / own.h)))
    const best = Math.min(...from.map(off))
    const near = from.filter((i) => off(i) <= best + 0.18)
    const i = near[hashSeed('sign', bay.seed) % near.length]
    shop.sign = { ...pool[i], x: own.x, y: own.y, w: own.w, h: own.h }
    return rects[i]
  }
}
