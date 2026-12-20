# Frame loop, world and streaming

## What it does
`main.ts` reads settings, creates the world and runs the frame loop. `world.ts` owns the renderer and every visual system. `stream.ts` builds the city around the train and drops it behind.

## Key files
- [main.ts](../../src/main.ts): input, HUD, saved settings, `requestAnimationFrame` loop.
- [world.ts](../../src/world.ts): `createWorld`, `prepare`, `draw`, `rebuild`, `setQuality`.
- [stream.ts](../../src/stream.ts): chunk streaming.
- [corridor.ts](../../src/corridor.ts): loads `public/route/corridor.bin.gz` (buildings, roads, water, green areas, trees). Made by `scripts/osm/fetch.mjs` then `build.mjs`.
- [route.ts](../../src/route.ts): the line. `s` is chainage from Uttara North, `line6.frame(s)` gives position and direction.
- [loading.ts](../../src/loading.ts), [assets.ts](../../src/assets.ts): progress stages; `assetUrl()` for assets inlined in the single-file build.

## One frame
1. `main.ts` steps the sim (delta capped at 0.15 s) and service scoring, or the autopilot.
2. `world.draw(sim, dt, active)`. A parked, unchanged game draws nothing.
3. In Auto, render scale is adjusted every 2 s (down above 21 ms per frame, up below 17.8, floor 0.56). Below 0.8 the camera range and fog shorten.
4. Clock advances (only while playing) and light is applied to sky, fog, probes, vehicles, halos, shadows.
5. Surroundings refresh, origin check, oncoming train, cab, camera for the view.
6. Probes, then `traffic.present` (culling and LOD need the final camera), street lamps, casters, lights, shadows.
7. `post.render`.

`prepare()` does the slow work behind the loading screen: interior reflections, nearby buildings, model warm-up, shader compile, one draw of each view.

## Construction order (matters)
Renderer, post, sun and hemisphere, `createShadows`, `createLights`, textures, day/night, scenery and kits, `createShadowScene`, street lamps, sky, train and cabs. `createLights` must come before `createShadowScene`, which wraps the shadow pass around it.

## Floating origin
When the train is more than 1 km from the origin, `locate()` moves `worldRoot`. Data stays in surveyed metres; only the drawing shifts. Anything that keeps world positions must be told (vehicles `setOrigin`, roads `setOrigin`, lights `invalidate`, shadows snap in surveyed coordinates). Put new scenery under `worldRoot`.

## Streaming
- New 3D roads (`src/roads/game.ts`, default): 250 m chunks along chainage with three LODs (`near` `[160, 240, 70]`, `mid` `[380, 560, 120]`, `far` `[650, 1250, 200]`), real viaduct and station pier footprints (`pillarIslands`), `lamps: false`, and nearby decals only (bounded to `±360 m` and `32,767` records to avoid the 768 m grid wrap). Switch with `?roads=new|mirpur|old` or the Dev Studio drawer (`\`` → Nav → Roads).
- Old flat roads (`?roads=old`, and areas outside 6.70–7.00 km in `?roads=mirpur`): near window `[300, 700, 100]`, far `[600, 1500, 200]` in `stream.ts`, built by generators one time-budgeted step per frame, nearest first. Water and parks are grouped in blocks of 5 and only hidden.
- Buildings have their own windows ([buildings.md](buildings.md)). Trees and traffic update per chainage.
- `stream.pending(at)` says how much is still to build.

## Tune
Streaming windows in `stream.ts` and `buildings.ts`; auto-scale limits and reduced range in `world.draw`.

## Verify
`npm run dev`, add `?perf` for the overlay, drive past 1 km (rebase) and use free camera (V). `node tests/perf.mjs`.

## Limits
Frame spikes while chunks attach are possible. The oncoming train is built the first time it is needed. Only the nearest northbound train is drawn.
