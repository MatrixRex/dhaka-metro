# Stations, viaduct and scenery

## What it does
Builds the elevated line, the 16 stations, platform figures and the flat street layer, then hands over to the city stream.

## Key files
- [scenery.ts](../../src/scenery.ts): streaming, platform people, surfaces, guideway, lamp materials (`bulbs`).
- [stations.ts](../../src/stations.ts): builds the kit of [src/stationgen](../../src/stationgen) at each stop, fits its entrances between the mapped buildings, runs clocks, escalators and lamps.
- [stationsite.ts](../../src/stationsite.ts): which roof each stop has, the chainage it covers, lamp positions, headroom for trees and street lamps. Pure, tested.
- [stationbend.ts](../../src/stationbend.ts): cuts station meshes at the route samples and bends them with the mitred frames of the guideway. Tested.
- [guideway.ts](../../src/guideway.ts): legacy viaduct, track, overhead wire (`?viaduct=old`), and `bend()`.
- [viaductgen/game.ts](../../src/viaductgen/game.ts), [viaductgen/plan.ts](../../src/viaductgen/plan.ts): default modular viaduct kit (`?viaduct=new`), streaming inter-station segments with three LODs (`LineLod`), fixed `routePath` / `worldRoutePath` offset, two scissors crossovers (Uttara N→C and Tejgaon), greedy junction-skipping pier placement feeding exact support footprints to `pillarIslands()`, and `setOrigin()` for floating-origin weathering.
- [city.ts](../../src/city.ts): roads, water, parks (flat). [materials.ts](../../src/materials.ts), [merge.ts](../../src/merge.ts).
- [placement.ts](../../src/placement.ts): where things stand relative to the line. Pure, tested.

## Data flow
Geometry is authored straight (x across, z = −chainage) and `bend()` maps it onto the route. Meshes are merged per material. Station meshes are authored about the middle of the platform (chainage `at − 60`) and go through `stationbend.ts` instead. Each station has its own sign atlas and its own copies of the sign and glow materials; all other station materials are shared. Each surface mesh is cut into three lengths for culling, and stairs, lifts and the platform's glass, signs and moving parts are hidden beyond 350 m.

## Numbers and rules
- Street level is −14 m from rail datum. Deck half width 5.125 m, station half width 10.65 m, deck underside 10.6 m above street.
- The deck centre is 2.15 m to the right of the surveyed track. Right of travel is (−dirZ, dirX).
- A station covers chainage `at − 151.7` to `at + 31.7` (`stationSpan`). The guideway's deck, track and wires stop there, and it has no sleepers, droppers, piers or masts inside; the kit brings its own deck and track (no overhead wire).
- A station with `model: "uttara"` (Uttara North) is built by `stationgen/uttara.ts`: half width 17.5 m, its own columns (`stationFootprints`), LOD0/1/2 for the whole body through `LodController`, merged meshes with the bevel. Its service lines at 13.5 m from the centre end in four ports (`metro/ports.ts`); a drawn track can start at one, and an unused one has a buffer stop (`viaductgen/yard-build.ts`).
- Every other stop uses the side-platform layout. Bijoy Shoroni has the shell roof, Agargaon the green roof edge. Agargaon's island layout waits until the game's tracks can split.
- Street entrances move outwards (19.6, 21.5 or 23.5 m) to miss buildings, or are dropped; the console says which.
- Stations are bent along the track; a straight platform would clip the train at some curves.
- Flat layers do not write depth and the ground is polygon-offset, so they do not z-fight.
- Keep `userData.station` and `spotCaster` tags; station lights depend on them ([lights-and-street-lamps.md](lights-and-street-lamps.md)).

## Tune
The kit in `src/stationgen`; per-stop settings in `stationsite.ts`; people in `station()` in `scenery.ts`. If station geometry changes, also revisit the lamp positions in `stationsite.ts` and `uStationBox`.

## Verify
`npm test` (scenery, placement, corridor, route), and `node --experimental-strip-types --test src/stationsite.test.ts src/stationbend.test.ts`. Visit curved stations in cab and exterior views.

## Limits
Station architecture is an approximation from public references. Line ends at Motijheel. See [full-line notes](../Features/full-line/NOTES.md) and [visual direction](../Features/visual/DIRECTION.md).
