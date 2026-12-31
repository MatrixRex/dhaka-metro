import { planGlassfront, type GlassShop } from '../../shopgen/kit/glassplan.ts'
import { buildGlassfront } from '../../shopgen/kit/glassrow.ts'
import type { ShopKit } from '../types.ts'

export const glassfrontKit: ShopKit<GlassShop> = {
  trade: 'glassfront',
  atlas: '/shops/glassfront',
  minW: 2.2,
  maxW: 4.5,
  plan: planGlassfront,
  build: buildGlassfront,
}
