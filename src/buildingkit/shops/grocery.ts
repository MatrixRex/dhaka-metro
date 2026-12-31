// The grocery in a building's bay: the grocery kit's planner at the bay's width, built without the row's own walls.
import { groceryBay } from '../../shopgen/kit/assemble.ts'
import { planShop, type KitShop } from '../../shopgen/kit/plan.ts'
import type { ShopKit } from '../types.ts'

export const groceryKit: ShopKit<KitShop> = {
  trade: 'grocery',
  atlas: '/shops/target',
  minW: 2,
  maxW: 4,
  plan: planShop,
  build: groceryBay,
}
