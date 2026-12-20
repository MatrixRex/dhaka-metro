# Road vehicles and traffic

## What it does
Nine vehicle types drive on the mapped roads around the train, keeping left, queuing and continuing onto joined roads.

## Key files
- [traffic.ts](../../src/traffic.ts): roads, spawning, following, LOD, culling.
- [vehiclegen/](../../src/vehiclegen): models, materials, `Fleet` instancing.
- [kits.ts](../../src/kits.ts): loads materials, prebuilds geometry, drives the light uniforms.
- [beams.ts](../../src/beams.ts): painted head and tail light patches.

## Data flow
By default (`?roads=new`), `roadsFromNetwork(network)` reads the baked road network (`public/route/roads.bin.gz`), keeps each vehicle strictly inside its left-hand carriageway using `widthsAt()` (staying clear of medians and kerbs), and bridges junction polygons with straight connector segments so vehicles flow across junctions. In `?roads=old` mode, corridor roads (param ≤ 1, width ≥ 8 m) → `connect()` links road ends. Both paths run `update(chainage)` → `present(view)` hands only visible vehicles to `Fleet`, nearest first.

## Numbers
Pool 300 (150 on Low), range 232 m, one vehicle per 15 m of road, lane 3.2 m. LOD by on-screen pixels (300 and 90, with 10% hysteresis). Type mix per road class is the `TRAITS` table. Rickshaws and vans keep to the kerb lane.

## Rules and traps
- Left-hand traffic.
- Vehicles appear, vanish or change type only out of sight (over 150 m or outside the frustum). A jump of more than 100 m refills at once.
- Off-screen vehicles closer than 45 m are still drawn, for shadows.
- The fleet is `noSpot`, and vehicle materials use `spotless(m, true)`: no spot lights on vehicles.
- No real lights: lamps glow with `night.uLamps` and beams are painted.

## Tune
Constants at the top of `traffic.ts`; `TRAITS` there; models in `vehiclegen`.

## Verify
`node tools/vehicle-preview/build.mjs` then `check.mjs`. In game, watch a junction and a long road.

## Limits
No junction logic, so vehicles pass through each other. No one-way data, so every carriageway runs both ways. Wheels and riders are static. See [vehicles notes](../Features/vehicles/NOTES.md) and [integration notes](../Features/integration/NOTES.md).
