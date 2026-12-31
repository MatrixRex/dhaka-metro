// Studio adapter for the mobile and electronics kit (src/buildingkit/shops/mobile.ts): a row of seeded shops.
import { mobileKit } from '../../../src/buildingkit/shops/mobile'
import { buildKitRow, planRow } from '../../../src/shopgen/kit/mobilebase'
import { kitRowView } from './kit-row'

export const adapter = kitRowView({
  id: 'shopfront-mobile-kit',
  label: 'Mobile kit row',
  summary: 'Seeded mobile and electronics shops: glass counters, walls of boxes, TVs, fans and cartons',
  atlas: mobileKit.atlas,
  plan: (seed, count) => planRow(mobileKit, mobileKit.trade, seed, count),
  build: (meta, art, shared, shops, rects, lod) => buildKitRow(mobileKit, meta, art, shared, shops, rects, lod),
})
