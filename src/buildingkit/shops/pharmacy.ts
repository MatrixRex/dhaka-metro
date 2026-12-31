// The pharmacy in a building's bay. Narrower than 2.4 m its two cabinets and the counter's boxes run together.
import { planPharmacy, type PharmacyShop } from '../../shopgen/kit/pharmacyplan.ts'
import { pharmacyBay } from '../../shopgen/kit/pharmacyrow.ts'
import type { ShopKit } from '../types.ts'

export const pharmacyKit: ShopKit<PharmacyShop> = {
  trade: 'pharmacy',
  atlas: '/shops/pharmacy',
  minW: 2.4,
  maxW: 4,
  plan: planPharmacy,
  build: pharmacyBay,
}
