// Studio adapter for the hand-laid snack shop (src/shopgen/food.ts).
import { buildFood, FOOD_LAMPS, FOOD_SIGN, FOOD_VIEW } from '../../../src/shopgen/food'
import { foodShopView } from './food-shop'

export const adapter = foodShopView({
  id: 'shopfront-food',
  label: 'Snack shop copy',
  picture: new URL('../../../Docs/Features/shopfronts/art/food/target-snack.jpeg', import.meta.url).href,
  sign: FOOD_SIGN,
  lamps: FOOD_LAMPS,
  view: FOOD_VIEW,
  build: buildFood,
})
