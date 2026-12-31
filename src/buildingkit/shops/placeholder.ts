// Stands in for a trade that is not built yet: a dark opening under a plain board.
import { KIND } from '../../shopgen/kinds.ts'
import { SHOP_H, type ShopKit, type SlotShop, type Trade } from '../types.ts'

export function placeholderShop(trade: Trade, colour: string): ShopKit {
  return {
    trade,
    atlas: '/shops/target',
    minW: 2.4,
    maxW: 4,
    plan: (seed, width): SlotShop => ({
      width,
      lamps: [],
      age: { wear: 1, weather: 1 },
      sign: { layout: 'plain', x: 0, y: 2.8, w: width - 0.3, h: 0.6, bn: trade, en: trade, line: '', lines: [], bg: colour, fg: '#ffffff', accent: '#ffd23a', lightbox: false, fade: 0.1, seed: seed % 100000 },
    }),
    build(k, s, [u0, v0, u1, v1]) {
      const h = s.width / 2
      k.wall(-h, h, 0, SHOP_H, -0.02, 'plaster', '#d8d2c4')
      k.b.card(-h + 0.2, h - 0.2, 0.22, 2.4, 0, k.flat('#2b2a27'))
      k.b.card(-s.sign.w / 2, s.sign.w / 2, s.sign.y, s.sign.y + s.sign.h, 0.03, { kind: KIND.sign, tile: [u0, v1, u1, v0], data: s.sign.fade, seed: 0.5 })
    },
  }
}
