# Real lights, street lamps and painted light

The full account, including shadow casting into spot lights and shader limits, is in the [lighting notes](../Features/lighting/NOTES.md). The request is in [requirements](../Features/lighting/REQUIREMENTS.md).

## What it does
- Real spot lights: train headlights (20°, 120 m; 700 cd day, 1700 night) and station lights (60°, 14 m, 95 cd, off by day) over the hall within 230 m of the camera.
- Fake light: street lamps (posts, glowing lenses, painted pools) and vehicle beams.

## Key files
[lights.ts](../../src/lights.ts), [spotless.ts](../../src/spotless.ts), [streetlights.ts](../../src/streetlights.ts), [placement.ts](../../src/placement.ts) `streetLamps`, [groundlight.ts](../../src/groundlight.ts), [beams.ts](../../src/beams.ts).

| Quality | Headlights | Station lights | Headlight shadows | Station shadows |
|---|---|---|---|---|
| Low | 1 | 0 | no | 0 |
| Balanced, Auto | 2 | 4 | no | 2 |
| High | 2 | 6 | yes | 2 |

## Rules and traps
- The light set is fixed at load from the saved quality. Lowering it in play puts lights out; raising it applies at next load.
- Never add, remove or hide a light in play, or toggle `castShadow`.
- All lights are also on layer 7.
- Never more than 4 spot shadows. New scenery groups need `userData.noSpot`; station fittings use `userData.station` and `spotCaster`.
- A station light moves only while faded out (0.4 s).
- `lightSpots()` in [stationsite.ts](../../src/stationsite.ts) is the only place that knows where station lights hang; `stationLightSpots(at)` places it at a station. `nightlight.ts` dims the painted station fill near real ones (`uStationLit`).

## Street lamps
Every 35 m on trunk and primary roads, 45 m on secondary, within 260 m of the deck. By default (`?roads=new`), `lampRoadsFromNetwork()` places posts at footpath height (`GROUND + 0.32`), 0.85 m outside each kerb (behind the two-step kerb blocks), and skips carriageways, medians, and junctions via `groundAt`. Pools remain at `GROUND + 0.07`. In `?roads=old` mode, posts stand 0.5 m outside one corridor kerb at `GROUND`. None stand under the deck, in stations, in footprints or on another road. Warm on main roads, sodium on secondary. Their lenses feed bloom (`post.lamp`) and glare (`post.emitter`).

## Verify
`npm test` (placement). Night at a station and between stations on each quality level; `metroPerf()` program and light counts stay constant.

## Limits
Painted light does not fall on vehicles or walls. No shadows from street lamps.
