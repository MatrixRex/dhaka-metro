// Registry hook for hand-modelled iconic buildings.
// A building spec carrying an `osmId` whose id is registered here is replaced by the custom builder,
// so landmarks (the high cream slab at Mirpur 10, mosques, the station) can be hand-made later
// without touching the generic generator or the callers.
import type { BuiltBuilding, BuildingSpec } from './types'

export type IconicBuilder = (spec: BuildingSpec) => BuiltBuilding

const iconic = new Map<string, IconicBuilder>()

/** Register a hand-modelled replacement for a generic building (keyed by OSM id / any stable id). */
export function registerIconicBuilding(osmId: string, builder: IconicBuilder): void {
  iconic.set(String(osmId), builder)
}

export function unregisterIconicBuilding(osmId: string): void {
  iconic.delete(String(osmId))
}

export function hasIconicBuilding(osmId: string | undefined): boolean {
  return !!osmId && iconic.has(String(osmId))
}

export function getIconicBuilding(osmId: string | undefined): IconicBuilder | undefined {
  return osmId ? iconic.get(String(osmId)) : undefined
}

export function listIconicBuildings(): string[] {
  return [...iconic.keys()]
}
