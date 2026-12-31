// What the packed map says of a tree besides its place, in one 16-bit number: whether it stands in a park,
// its species when that is chosen, and its look (size, turn and which of the two models) when that is fixed.
// Whatever is left open follows from the place it stands on (treeplan.ts). Pure.

/** Looks run from 0 to here. */
export const LOOKS = 512
const SIZES = 8,
  TURNS = 32

export type TreeParam = {
  park: boolean
  /** An index into SPECIES, -1 for by place. */
  species: number
  /** -1 for by place. */
  look: number
}
export const packTree = ({ park, species, look }: TreeParam) => (park ? 1 : 0) | (2 * (species + 1)) | (32 * (look + 1))
export const readTree = (param: number): TreeParam => ({ park: (param & 1) === 1, species: ((param >> 1) & 15) - 1, look: (param >> 5) - 1 })

/** How a tree looks apart from its species: `size` runs from 0 to 1, `rot` is in radians. */
export type Look = { variant: 0 | 1; size: number; rot: number }
/** The number nearest to a look. */
export const packLook = ({ variant, size, rot }: Look) =>
  variant + 2 * Math.min(SIZES - 1, Math.max(0, Math.round(size * (SIZES - 1)))) + 2 * SIZES * ((((Math.round((rot / (2 * Math.PI)) * TURNS) % TURNS) + TURNS) % TURNS))
export const readLook = (look: number): Look => ({
  variant: (look & 1) as 0 | 1,
  size: ((look >> 1) & (SIZES - 1)) / (SIZES - 1),
  rot: (Math.floor(look / (2 * SIZES)) / TURNS) * 2 * Math.PI,
})
