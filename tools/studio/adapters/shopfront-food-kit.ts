// Studio adapter for the food kit (src/shopgen/kit/foodrow.ts): a row of seeded snack, biryani and rice shops.
import { planFoodShops } from '../../../src/shopgen/kit/foodplan'
import { buildFoodRow } from '../../../src/shopgen/kit/foodrow'
import { kitRowView } from './kit-row'

export const adapter = kitRowView({
  id: 'shopfront-food-kit',
  label: 'Food kit row',
  summary: 'Seeded snack, biryani and rice shops assembled from the food kit',
  atlas: '/shops/food',
  cloth: '/shops/food/tarp-normal.webp',
  sponsors: '/shops/target/sponsors.webp',
  dishes: true,
  plan: planFoodShops,
  build: buildFoodRow,
})
