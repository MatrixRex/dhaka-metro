# Lighting notes

What was asked is in REQUIREMENTS.md. This is how it is built and what to watch when changing it.

## What is lit

| | Where | What |
|---|---|---|
| Headlights | `lights.ts` | One spot light per train: 20° cone, penumbra 0.5, 120 m, decay 2. 700 cd by day, 1700 at night. |
| Station lights | `lights.ts` | 60° spots, 14 m, 95 cd, in a few slots over the platforms of the hall nearest the camera. Off by day. |
| Street lamps | `streetlights.ts`, `streetLamps` in `placement.ts` | Posts, glowing lenses and painted pools. No real lights. |
| Traffic | `beams.ts` | Painted beam and tail lamp patches on the road. No real lights. |

`groundlight.ts` draws the painted light for both fakes. Lamps and beams fade in with the game's
lamp level (`night.uLamps`), and the lamp lenses feed bloom (`post.lamp`) and glare
(`post.emitter`).

| Quality | Headlights | Station lights | Headlight shadows | Station shadows |
|---|---|---|---|---|
| Low | 1 | 0 | no | 0 |
| Balanced, Auto | 2 | 4 | no | 2 |
| High | 2 | 6 | yes | 2 |

The count is fixed when the game loads. Lowering the setting in play puts lights out; a higher
one takes effect at the next load. For that to be possible **the graphics setting is now saved**
(`dhaka-metro.quality` in local storage); before, every load started on Auto.

## Rules that keep it from stuttering

- Never add, remove, hide or show a light in play, or change its `castShadow`. Set its
  intensity to 0 instead. Anything else builds every lit shader again.
- All lights are on layer 7 too, or the reflection probes compile a second set of shaders.
- Spot shadow maps have `autoUpdate = false`. A headlight's is drawn again when a train moves;
  a station light's when it moves to a new place or a train passes beside it.
- A station light only moves while it is out: it fades down, jumps, fades up (0.4 s).

## What casts into the train and station lights

Three tests shadow casters against the main camera's layers, not the light's, so layers cannot
do this. Instead `lights.ts` draws each spot map on its own and hides every group marked
`userData.noSpot` while it does: traffic, street lamps, trees, buildings, landmarks and the sun's
shadow proxies. **Mark any new scenery group the same way.** The spot cameras also carry
`texel: 1`, so trains cast as their boxes (`casters.ts`). Station fittings and passengers
(`userData.spotCaster`, set in `scenery.ts`) cast into station lights only.

## Shader limits

- The vehicle, building and tree shaders had few varying vectors to spare, so `spotless.ts`
  takes the spot shadow coordinates out of them, and takes spot lights out of vehicles and far
  buildings altogether. three writes its light counts into the source as text, so they cannot
  be redefined; the shader chunks are pasted in with 0 in their place.
- There are never more than 4 spot shadows.
- three r182 gives each shadow map two texture units when it refreshes a material's lights. On
  High the ground materials then reach unit 18 and three warns every frame, although the shader
  samples only 12. `lights.ts` raises `renderer.capabilities.maxTextures` to the combined limit.
  Check again after upgrading three.

## New stations

`stationLightSpots(at)` in `lights.ts` is the only code that knows where a station light may
hang. It returns points and aims in the straight-line layout. Remap it for the new station
geometry, and look again at three things that go with it: `uStationBox` and the 0.7 cut of the
painted fill near a real light (`nightlight.ts`), and the `userData.station` / `spotCaster` tags.

## Street lamp placement

Every 35 m along trunk and primary roads and 45 m along secondary ones, 0.5 m outside the kerb,
on one side only: the kerb away from the metro, or a fixed side where both are as far. None under
the deck, in a station, inside a building footprint or on another road. Main roads are placed
first, so a side road gives way where they meet. `src/placement.test.ts` covers it.

## Performance

GTX 1080 Ti, Karwan Bazar, 1920x1080, headless Chrome, on a machine that was also running other
work. Baseline (6e80420) and this build were measured in turns, three times each, with vsync off;
the figures are median frame times.

| Quality, time, view | p50 before | p50 after | p95 before | p95 after | Draws |
|---|---|---|---|---|---|
| Auto, 15:30, cab | 7.1 ms | 9.2 ms | 11.9 ms | 13.2 ms | 230 → 252 |
| Auto, 15:30, exterior | 7.3 ms | 9.6 ms | 11.4 ms | 14.5 ms | 270 → 282 |
| Auto, 22:00, cab | 6.5 ms | 8.7 ms | 12.6 ms | 16.0 ms | 237 → 288 |
| Auto, 22:00, exterior | 5.4 ms | 8.9 ms | 8.2 ms | 14.4 ms | 280 → 318 |
| High, 22:00, cab | 6.9 ms | 9.9 ms | 18.9 ms | 17.1 ms | 294 → 349 |
| High, 22:00, exterior | 6.7 ms | 9.9 ms | 11.1 ms | 15.1 ms | 329 → 372 |

So the lights cost about 2 to 3.5 ms a frame here. By day too: a light at intensity 0 is still
in every lit shader's loop. With vsync on, `tests/perf.mjs` gives 13.3 ms at p50 before and
after in every view (day and night, same render scale); p95 was up to 4 ms worse in a few views.
JavaScript time with vsync rose by about 0.7 ms (day, cab).

Shader programs: 80 on Balanced against 77 before, 82 on High, 74 on Low. Lights: 10, 12 and 5,
against 4. Both counts hold while driving through dusk, changing view and jumping along the
line, apart from one program that comes and goes as it does on the baseline. A change of graphics
setting builds shaders again, as it did before.

## Known limits

- Pools and beams are painted flat on the ground: they do not light vehicles, walls or trees,
  and lamps cast no shadows.
- Buildings and trees receive the headlights and station lights without spot shadows; vehicles
  and far buildings do not receive them at all.
- The back walls of the platforms are as dark at night as they were before: the station lights
  aim at the platform floor.
- A dark wedge on the far horizon in high free-camera views at night was there before.
