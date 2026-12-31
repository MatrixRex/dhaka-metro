import { planHardware, type HardwareShop } from '../../shopgen/kit/hardwareplan.ts'
import { buildHardware } from '../../shopgen/kit/hardwarerow.ts'
import type { ShopKit } from '../types.ts'

export const hardwareKit: ShopKit<HardwareShop> = {
  trade: 'hardware',
  atlas: '/shops/hardware',
  minW: 2.4,
  maxW: 4.5,
  plan: planHardware,
  build: buildHardware,
}
