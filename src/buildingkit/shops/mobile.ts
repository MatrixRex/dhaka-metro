import { planMobile, type MobileShop } from '../../shopgen/kit/mobileplan.ts'
import { buildMobile } from '../../shopgen/kit/mobilerow.ts'
import type { ShopKit } from '../types.ts'

export const mobileKit: ShopKit<MobileShop> = {
  trade: 'mobile',
  atlas: '/shops/mobile',
  minW: 2.4,
  maxW: 4.5,
  plan: planMobile,
  build: buildMobile,
}
