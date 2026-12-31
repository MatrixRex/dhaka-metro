// Studio adapter for the glass-and-aluminium fronts (src/buildingkit/shops/glassfront.ts): a row of seeded shops.
import { glassfrontKit } from '../../../src/buildingkit/shops/glassfront'
import { buildKitRow, planRow } from '../../../src/shopgen/kit/mobilebase'
import { kitRowView } from './kit-row'

export const adapter = kitRowView({
  id: 'shopfront-glassfront-kit',
  label: 'Glass front kit row',
  summary: 'Seeded clothes, tailor and optical shops: aluminium glazing with a door, goods behind it, a step',
  atlas: glassfrontKit.atlas,
  plan: (seed, count) => planRow(glassfrontKit, glassfrontKit.trade, seed, count),
  build: (meta, art, shared, shops, rects, lod) => buildKitRow(glassfrontKit, meta, art, shared, shops, rects, lod),
})
