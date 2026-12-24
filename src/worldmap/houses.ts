// Buildings as the game has them: how the pack writes one, and all of them kept up to date one at a time for
// the Studio's live 3D view, with the lots of building zones. Pure and tested.
import { lookAt } from '../buildingspec.ts'
import { BUILDING, OWN_LOOK, type Feature } from '../corridor.ts'
import { asPacked, chunkLayout, chunkOfBuilding } from './layout.ts'
import { BUILDING_FAMILIES } from './types.ts'
import type { Building, Ring, Zone } from './types.ts'
import type { Lot } from './zones.ts'

const familyOf = (b: Pick<Building, 'family'>) => (b.family === undefined ? 0 : BUILDING_FAMILIES.indexOf(b.family) + 1)

/** The look of a building as a number of its own: what was written down, or what its first corner gives it. */
export function lookOf(b: Pick<Building, 'look' | 'rings'>): number {
  if (b.look !== undefined) return b.look
  const [x, z] = asPacked(chunkOfBuilding(b.rings), b.rings[0].slice(0, 2))
  return lookAt(x, z)
}

/** The building with other outlines. Its look follows from its first corner otherwise, so one whose first corner changes has it written down. */
export function reshaped<B extends Pick<Building, 'look' | 'rings'>>(b: B, rings: Ring[]): B {
  const was = b.rings?.[0],
    now = rings[0]
  const kept = b.look !== undefined || !(was?.length >= 6) || !now || (was[0] === now[0] && was[1] === now[1])
  return kept ? { ...b, rings } : { ...b, look: lookOf(b), rings }
}

type Made = { kind: number; param: number; height: number; rings: Ring[]; look?: number }

/** A building as it is packed, and the chunk it goes to. */
export function buildingFeature(b: Pick<Building, 'h' | 'style' | 'tint' | 'family' | 'look' | 'rings'>): { chunk: number; feature: Made } {
  const param = b.style + 8 * b.tint + 128 * familyOf(b)
  return { chunk: chunkOfBuilding(b.rings), feature: { kind: BUILDING, param, height: b.h, rings: b.rings, look: b.look } }
}
/** A look as two 16-bit words, and back (src/corridor.ts reads them). */
export const lookWords = (look: number): [number, number] => [Math.floor(look / 65536), (look % 65536) - 32768]
export { OWN_LOOK }

/** The buildings of the map and the lots of its zones, by chunk, as `packCorridor` would have them. */
export function createHouses() {
  const chunks = Array.from({ length: chunkLayout().count }, () => new Map<string, Feature>())
  const sources = new Map<string, { source: Building; chunk: number }>()
  const lots = new Map<string, { text: string; chunk: number }>()
  const known = new Map<number, Feature[]>()

  function take(id: string, chunk: number, change: Set<number>) {
    chunks[chunk].delete(id)
    known.delete(chunk)
    change.add(chunk)
  }
  function add(id: string, b: Parameters<typeof buildingFeature>[0], change: Set<number>): number {
    const { chunk, feature } = buildingFeature(b)
    chunks[chunk].set(id, { ...feature, id, height: Math.round(feature.height * 10) / 10, rings: feature.rings.map((r) => asPacked(chunk, r)) })
    known.delete(chunk)
    change.add(chunk)
    return chunk
  }

  return {
    /** Puts a building as it is now, or takes it away; the chunks that are not what they were go into `change`. */
    set(id: string, next: Building | null, change: Set<number>) {
      const was = sources.get(id)
      if (was?.source === next || (!was && !next)) return
      if (was) take(id, was.chunk, change)
      if (next && next.rings?.[0]?.length >= 6) sources.set(id, { source: next, chunk: add(id, next, change) })
      else sources.delete(id)
    },
    /** All the lots there are now, by zone. Those that stayed the same stay as they are. */
    setLots(all: Map<Zone['id'], Lot[]>, change: Set<number>) {
      const next = new Map<string, Lot>([...all].flatMap(([zone, list]) => list.map((lot, i): [string, Lot] => [`${zone}/${i}`, lot])))
      for (const [id, was] of [...lots]) {
        const lot = next.get(id)
        if (lot && JSON.stringify(lot) === was.text) {
          next.delete(id)
          continue
        }
        take(id, was.chunk, change)
        lots.delete(id)
      }
      for (const [id, lot] of next) lots.set(id, { text: JSON.stringify(lot), chunk: add(id, lot, change) })
    },
    ids: () => [...sources.keys()],
    /** The buildings of a chunk; the same list, of the same objects, until they change. */
    features(j: number): Feature[] {
      let list = known.get(j)
      if (!list) known.set(j, (list = [...chunks[j].values()]))
      return list
    },
  }
}
export type Houses = ReturnType<typeof createHouses>
