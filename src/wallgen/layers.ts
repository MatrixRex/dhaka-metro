// Layer index of each architecture shader surface, as ARCH_LAYER in src/architecture/material.ts
// (kept here so the pure generator does not load the material and its editor code).
import type { ArchSurfaceName } from '../architecture/material'

export const ARCH_LAYER_INDEX: Record<ArchSurfaceName, number> = { plaster: 0, concrete: 1, brick: 2, metal: 3 }
