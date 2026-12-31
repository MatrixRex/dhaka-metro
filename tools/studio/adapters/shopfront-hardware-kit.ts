// Studio adapter for the hardware and electrical kit (src/buildingkit/shops/hardware.ts): a row of seeded shops.
import { hardwareKit } from '../../../src/buildingkit/shops/hardware'
import { buildKitRow, planRow } from '../../../src/shopgen/kit/mobilebase'
import { kitRowView } from './kit-row'

export const adapter = kitRowView({
  id: 'shopfront-hardware-kit',
  label: 'Hardware kit row',
  summary: 'Seeded hardware and electrical shops: tool walls, hanging goods, pipe coils and paint tins out front',
  atlas: hardwareKit.atlas,
  plan: (seed, count) => planRow(hardwareKit, hardwareKit.trade, seed, count),
  build: (meta, art, shared, shops, rects, lod) => buildKitRow(hardwareKit, meta, art, shared, shops, rects, lod),
})
