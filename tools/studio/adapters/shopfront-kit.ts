// Studio adapter for the modular shop kit (src/shopgen/kit): a row of seeded grocery shops.
import { buildRow } from '../../../src/shopgen/kit/assemble'
import { planShops } from '../../../src/shopgen/kit/plan'
import { kitRowView } from './kit-row'

export const adapter = kitRowView({
  id: 'shopfront-kit',
  label: 'Grocery kit row',
  summary: 'Seeded grocery shops assembled from the modular kit',
  plan: planShops,
  build: buildRow,
})
