# Stations, viaduct and scenery

## What it does
Builds the elevated line, the station halls, platform figures and the flat street layer, then hands over to the city stream.

## Key files
- [scenery.ts](../../src/scenery.ts): station halls and people, surfaces, guideway, lamp materials (`bulbs`).
- [guideway.ts](../../src/guideway.ts): viaduct, track, overhead wire, and `bend()`.
- [city.ts](../../src/city.ts): roads, water, parks (flat). [materials.ts](../../src/materials.ts), [merge.ts](../../src/merge.ts).
- [placement.ts](../../src/placement.ts): where things stand relative to the line. Pure, tested.

## Data flow
Geometry is authored straight (x across, z = −chainage) and `bend()` maps it onto the route. Meshes are merged per material.

## Numbers and rules
- Street level is −14 m from rail datum. Deck half width 5.125 m, station half width 10.65 m, deck underside 10.6 m above street.
- The deck centre is 2.15 m to the right of the surveyed track. Right of travel is (−dirZ, dirX).
- A station covers chainage `at − 132` to `at + 12`.
- Stations are bent along the track; a straight platform would clip the train at some curves.
- Flat layers do not write depth and the ground is polygon-offset, so they do not z-fight.
- Keep `userData.station` and `spotCaster` tags; station lights depend on them ([lights-and-street-lamps.md](lights-and-street-lamps.md)).

## Tune
`station()` in `scenery.ts`; dimensions in `placement.ts`. If station geometry changes, also revisit `stationLightSpots` and `uStationBox`.

## Verify
`npm test` (scenery, placement, corridor, route). Visit curved stations in cab and exterior views.

## Limits
Station architecture is an approximation from public references. Line ends at Motijheel. See [full-line notes](../Features/full-line/NOTES.md) and [visual direction](../Features/visual/DIRECTION.md).
