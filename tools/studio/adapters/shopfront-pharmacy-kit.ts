// Studio adapter for the pharmacy kit (src/shopgen/kit/pharmacyrow.ts): a row of seeded pharmacies.
import { planPharmacies } from '../../../src/shopgen/kit/pharmacyplan'
import { buildPharmacyRow } from '../../../src/shopgen/kit/pharmacyrow'
import { kitRowView } from './kit-row'

export const adapter = kitRowView({
  id: 'shopfront-pharmacy-kit',
  label: 'Pharmacy kit row',
  summary: 'Seeded pharmacies: the grocery shell with shelves, a solid counter and posters',
  atlas: '/shops/pharmacy',
  plan: planPharmacies,
  build: buildPharmacyRow,
})
