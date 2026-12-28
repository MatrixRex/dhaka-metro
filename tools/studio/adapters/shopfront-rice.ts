// Studio adapter for the hand-laid rice hotel (src/shopgen/rice.ts).
import { buildRice, RICE_LAMPS, RICE_SIGN, RICE_VIEW } from '../../../src/shopgen/rice'
import { foodShopView } from './food-shop'

export const adapter = foodShopView({
  id: 'shopfront-rice',
  label: 'Rice hotel copy',
  picture: new URL('../../../Docs/Features/shopfronts/art/food/target-ricehotel.jpeg', import.meta.url).href,
  sign: RICE_SIGN,
  lamps: RICE_LAMPS,
  view: RICE_VIEW,
  build: buildRice,
})
