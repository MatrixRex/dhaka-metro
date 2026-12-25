// How wide a road is and how wide its footpaths are, along it: what its ends say (`ends` of a road), left and
// right as it runs from a to b. With both ends set a measure changes evenly, with one it changes from that
// one to the automatic value, and with none it is automatic. The solver blends the same way
// (./roadchain.ts). Pure and tested.
import { METRO, PRESETS } from '../roads/presets.ts'
import { middleWidth } from './nose.ts'
import type { Road } from './types.ts'

/** Metres from the middle line to the kerbs: half the median and the lanes. */
export type Sides = { left: number; right: number }
/** The same seen from the other end of the road. */
export const turned = <S extends Sides>(s: S): S => ({ ...s, left: s.right, right: s.left })

const preset = (road: Road) => PRESETS[road.type] ?? PRESETS.residential
/** The room the middle of a road takes, as built. */
export const medianOf = (road: Road): number => (road.metro ? METRO.median : middleWidth(road))
/** Half the width of a road with nothing set by hand, as its type says (buildings may narrow the finished one). */
export const autoHalf = (road: Road): number => (road.metro ? METRO.total : preset(road).width + (road.median ?? 0)) / 2
export const autoFoot = (road: Road): number => (road.metro ? METRO.foot : preset(road).foot)

const mix = (a: number | undefined, b: number | undefined, auto: number, f: number) => {
  if (a === undefined && b === undefined) return auto
  const from = a ?? auto
  return from + ((b ?? auto) - from) * f
}

/** The sides at the share f of the way from a to b; `set`: something of them was set by hand. */
export function sidesAt(road: Road, f: number): Sides & { set: boolean } {
  const { a, b } = road.ends ?? {},
    auto = autoHalf(road)
  const set = [a?.left, a?.right, b?.left, b?.right].some((v) => v !== undefined)
  return { left: mix(a?.left, b?.left, auto, f), right: mix(a?.right, b?.right, auto, f), set }
}

export const footAt = (road: Road, f: number): number => mix(road.ends?.a?.foot, road.ends?.b?.foot, autoFoot(road), f)
