import type { ShopKit, Trade } from '../types.ts'
import { foodKit } from './food.ts'
import { glassfrontKit } from './glassfront.ts'
import { groceryKit } from './grocery.ts'
import { hardwareKit } from './hardware.ts'
import { mobileKit } from './mobile.ts'
import { pharmacyKit } from './pharmacy.ts'

export const SHOP_KITS: Record<Trade, ShopKit> = {
  grocery: groceryKit,
  food: foodKit,
  pharmacy: pharmacyKit,
  mobile: mobileKit,
  hardware: hardwareKit,
  glassfront: glassfrontKit,
}
