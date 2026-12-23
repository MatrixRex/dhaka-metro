// Which tree stands at each mapped point, and how big, so that no crown reaches into the viaduct.
// Pure, so that tests can load it.
import { DECK_HALF, DECK_UNDERSIDE, nearestOnViaduct } from './placement.ts'
import { stationHeadroom } from './stationsite.ts'
import { line6 } from './route.ts'
import type { SpeciesId } from './treegen/types.ts'

/** The deck's centre line runs this far right of the surveyed track. */
const CENTRE = 2.15
/** Half a pier shaft, with a little air. */
const PIER = 1.6

export const SPECIES: SpeciesId[] = ['mango', 'krishnachura', 'raintree', 'debdaru', 'coconut', 'kathbadam']
/** Two seeded trees of each species; a model is species * 2 + variant. */
export const VARIANT_SEEDS: Record<SpeciesId, [number, number]> = {
  mango: [1, 4],
  krishnachura: [3, 6],
  raintree: [1, 2],
  debdaru: [1, 3],
  coconut: [1, 2],
  kathbadam: [5, 4],
  mehegani: [1, 2],
  bush: [1, 2],
  tallbush: [1, 2],
}
export const MODELS = SPECIES.flatMap((species) => VARIANT_SEEDS[species].map((seed) => ({ species, seed })))
/** The generator grows open-ground trees; beside a street they are smaller. */
const BASE: Record<SpeciesId, number> = { mango: 0.8, krishnachura: 0.65, raintree: 0.7, debdaru: 0.85, coconut: 0.95, kathbadam: 0.85, mehegani: 0.8, bush: 1, tallbush: 1 }
// Shares in SPECIES order: mapped street trees, then the scatter in parks. Kathbadam lines streets and
// footpaths all over Dhaka, so it takes a fifth of the street trees and fewer in the parks.
const MIX = [
  [0.2, 0.16, 0.16, 0.16, 0.12, 0.2],
  [0.27, 0.13, 0.27, 0.13, 0.09, 0.11],
]

export function hash(x: number, z: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return n - Math.floor(n)
}

/** Crown radius and height of one model at scale 1. */
export type TreeSize = { radius: number; top: number }
export type Planting = { model: number; scale: number; rot: number }

/** Whether a tree this far from the deck's centre clears the piers, the deck and the stations. */
export function treeFits(lateral: number, s: number, radius: number, top: number) {
  const gap = lateral - radius
  if (gap <= PIER) return false
  if (gap <= DECK_HALF + 0.5 && top >= DECK_UNDERSIDE - 0.5) return false
  return top < stationHeadroom(s, gap)
}

/**
 * The tree for the point (x, z) near chainage `hint`, or nothing where none fits. A `species` of 0 or more
 * (an index into SPECIES) is a fixed choice: it only shrinks to fit, and is skipped where it still does not.
 */
export function planTree(
  x: number,
  z: number,
  park: number,
  hint: number,
  sizes: TreeSize[],
  species = -1,
): Planting | null {
  const { s } = nearestOnViaduct(x, z, hint)
  const f = line6.frame(s)
  const lateral = Math.hypot(x - f.x + f.dirZ * CENTRE, z - f.z - f.dirX * CENTRE)
  let r = hash(x * 0.731 + 3.1, z * 1.417 - 2.3)
  const mix = MIX[park ? 1 : 0]
  let pick = 0
  while (pick < mix.length - 1 && r >= mix[pick]) r -= mix[pick++]
  const fixed = species >= 0 && species < SPECIES.length
  const variant = +(hash(x * 0.213 - 5, z * 0.377 + 9) < 0.5)
  const size = 0.85 + hash(x * 0.37, z * 0.91) * 0.3
  const rot = hash(x * 1.11 + 7, z * 0.53 - 4) * Math.PI * 2
  // A smaller tree of the same kind first, then the narrow debdaru.
  for (const kind of fixed ? [species] : [pick, SPECIES.indexOf('debdaru')]) {
    const model = kind * 2 + variant
    for (const shrink of [1, 0.88, 0.75]) {
      const scale = BASE[SPECIES[kind]] * size * shrink
      if (treeFits(lateral, s, sizes[model].radius * scale, sizes[model].top * scale))
        return { model, scale, rot }
    }
  }
  return null
}
