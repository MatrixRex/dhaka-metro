// Studio adapter for the hand-laid biryani house (src/shopgen/biryani.ts).
import { BIRYANI_LAMPS, BIRYANI_SIGN, BIRYANI_VIEW, buildBiryani } from '../../../src/shopgen/biryani'
import { foodShopView } from './food-shop'

export const adapter = foodShopView({
  id: 'shopfront-biryani',
  label: 'Biryani house copy',
  picture: new URL('../../../Docs/Features/shopfronts/art/food/target-biryani-v3.jpeg', import.meta.url).href,
  sign: BIRYANI_SIGN,
  lamps: BIRYANI_LAMPS,
  view: BIRYANI_VIEW,
  build: buildBiryani,
})
