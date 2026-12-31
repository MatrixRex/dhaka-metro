// The food shops in a building's bay: the seed picks snack shop, biryani house or rice hotel. The room is cut to the
// bay's depth; narrower than 3 m the case or the pots would leave no way in.
import { hashSeed } from '../../buildinggen/rng.ts'
import { planFoodShop, type FoodKind, type FoodPlan } from '../../shopgen/kit/foodplan.ts'
import { foodBay } from '../../shopgen/kit/foodrow.ts'
import { BAY_DEPTH, type ShopKit } from '../types.ts'

const KINDS: FoodKind[] = ['snack', 'biryani', 'rice']

export const foodKit: ShopKit<FoodPlan> = {
  trade: 'food',
  atlas: '/shops/food',
  minW: 3,
  maxW: 4.2,
  dishes: true,
  cloth: '/shops/food/tarp-normal.webp',
  sponsors: '/shops/target/sponsors.webp',
  plan: (seed, width) => planFoodShop(seed, KINDS[hashSeed('food-kind', seed) % KINDS.length], { width, room: 0.05 - BAY_DEPTH }),
  build: foodBay,
}
