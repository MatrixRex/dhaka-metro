# Generators in the game: notes
_Last updated 2026-12-18_

## Status
- Stage 0 (baseline, `placement.ts`, `assetUrl`) and stage 1 (vehicles) are done. Not committed.
- Stage 2 (trees) is done. Not committed.
- Stages 3a, 3b (buildings) and 4 (cleanup) are done, with the open items below. Not committed.

## Stage 1: what is in
- `src/kits.ts` loads the vehicle materials with the scenery, prebuilds all 27 geometries and drives the light uniforms from the clock.
- `src/traffic.ts` rewritten: nine types, lanes, car following, roads that continue into each other, camera-based LOD and culling.
- Vehicle textures are lossless WebP (pixel-identical, 7.8 MB to 3.6 MB). `atlas.ts` writes WebP too.
- `Dhaka Metro.html` grew from 4.1 to 9.0 MB.

## Differences from the plan
- LOD and culling run in `world.draw` after the camera is set (`traffic.present`), not from the previous frame's eye. A parked game draws one frame per input, so a one-frame lag would have stayed on screen.
- Vehicles outside the view are not drawn (closer than 45 m they still are, for shadows).
- Road joins are wider than planned: an end within 8 m with a turn under 120°, or a road passing by. With the planned rule a quarter of road ends led nowhere and queues never cleared. A vehicle held 10 s and over 45 m away is removed.

## Measured (GTX 1080 Ti, 1920×1080, worst of Mirpur 10 and Karwan Bazar, 15.5 h and 22 h)
| | Before | After | Budget |
|---|---:|---:|---:|
| Draw calls | 198 | 222 | 300 |
| Triangles | 0.75M | 1.33M | 2.5M |
| p95 frame, vsync | 14.3 ms | 14.5 ms | 33 ms |
| p95 frame, uncapped | 6.6 ms | 10 ms | 33 ms |
| CPU per frame, median | 2.2 ms | 3.5 ms | |
| Load, median of 16 | 2.6–2.9 s | 4.8–5.3 s | 6 s |
| Load, worst | 6.6 s | 10.9 s | 6 s |

Raw runs are `perf-stage0-*.json` and `perf-stage1-*.json`. "default" and "high-performance" are the same adapter on this machine, and no integrated GPU was measured. VRAM was not measured.

## Open
- Load time is near the budget before trees and buildings. Plan step 22 (move builds to a worker) is likely needed.
- Vehicles add about 0.55M triangles at Mirpur 10, a little over their 0.5M share. Raise the LOD thresholds if it matters.
- Vehicles cross through each other at junctions (no junction logic).
- The corridor data has no one-way flag, so each carriageway carries both directions, as before.
- The unused `lamps` branch in `nightlight.ts` goes in stage 4.
- In the vehicle preview, vehicles now take the preview's scene fog (16–94 m) instead of their own longer one.

## Stage 2: what is in
- `src/treeplan.ts` picks species, variant and size per mapped point and keeps crowns out of the piers, deck and stations (4815 of 4818 planted).
- `src/trees.ts` rewritten: 10 generated trees (two per species), near, mid and baked billboard levels with cross-fade, culled per instance.
- `src/models.worker.ts` (with `modelpack.ts`) builds tree and vehicle geometry in two workers while textures load.
- Billboards are baked at 128 px per view under fixed light and follow the clock through one `uLight` uniform.
- `world.ts`: only the kit loader and the warm-up lines changed. Trees are presented through the traffic handle in `stream.ts`.

### Differences from the plan
- Trees are scaled down from the generator's open-ground size (krishnachura 0.65, rain tree 0.7, mango 0.8, debdaru 0.85, coconut 0.95, then ±15%). Real crown radii reach 12 to 13 m, well over the plan's figures.
- Crowns must also clear the pier shafts (1.6 m from the deck centre).
- LOD, culling and wind run every drawn frame, not every 0.25 s.
- The foliage atlas stays PNG (7.8 MB): a canvas WebP copy was only 6.0 MB and not pixel-identical.

### Measured (same machine and runs as stage 1; another agent was testing at times)
| | Stage 1 | Stage 2 | Budget |
|---|---:|---:|---:|
| Draw calls, worst | 222 | 230 | 300 |
| Triangles, worst | 1.33M | 1.33M | 2.5M |
| p95 frame, vsync | 14.5 ms | 14.1 ms | 33 ms |
| Load, median of 16 (HTTP, perf.mjs) | 4.8-5.3 s | 4.5-4.7 s | 6 s |
| Load, worst | 10.9 s | 7.9 s | 6 s |

From the single file over file://, `startup.mjs` reached "ready" in 7.4 to 7.8 s. `Dhaka Metro.html` grew from 9.0 to 20.6 MB (mostly the foliage atlas).

### Open
- Crowns can poke into buildings: placement only checks the viaduct and stations.
- All near and mid trees cast shadows, including ones outside the shadow box. Revisit with the new shadow work.
- Programs rise by one when driving starts (52 to 53). Stages 0 and 1 do the same (44 to 45, 46 to 47).
- The perf station views show almost no trees; `previews/stage2-close-*` and `stage2-high-*` do.
- Integrated GPU and video memory are still not measured.

## Stages 3a, 3b and 4: what is in
- `src/buildingspec.ts` turns a mapped footprint into a building (style, floors, detail band, compact near the viaduct).
- `src/buildings.ts` and `buildings.worker.ts`: far boxes, mid detail per chunk and near detail per 50 m cell, built in two workers, with building textures generated there too. A far box stands in if a building fails.
- Night windows come from the building materials and the clock. `city.ts` keeps only the flat layers (ground areas, roads).
- Buildings receive shadows and never cast; `shadowproxy.ts` proxies cast, at the generated roof height.
- Trees near a wall are scaled down (to 0.6 at least) so crowns poke into buildings less.
- Cleanup: the facade and shop textures, the `windows` and `lamps` branches in `nightlight.ts` and the plaster textures are gone. The foliage atlas is lossless WebP (7.8 to 5.6 MB, pixel-identical); `process.mjs` now needs Python with Pillow. The source PNG is in `Docs/Features/trees/textures-baked/`.
- `Dhaka Metro.html` is 18.3 MB (20.6 after stage 2).

### Differences from the plan
- Courtyards are dropped. Mid detail runs 300 to 700 m and band B ends at 130 m.
- Compact buildings are made by squashing how far parts stick out.
- To save draws, proxy cells are 600 m and the train casts as boxes from the second cascade (texels over 4 cm).

### Measured (GTX 1080 Ti; other programs were using the machine, CPU about 60%)
| | Result | Budget |
|---|---:|---:|
| Draw calls, median frame, worst view | 298 | 300 |
| Draw calls, single worst frame | 322 | 300 |
| Triangles, median frame / worst frame | 2.25M / 2.66M | 2.5M |
| p95 frame, vsync | 16.4 ms or less | 33 ms |
| Load over HTTP, `load.mjs` | 5.0 to 6.0 s warm, 9.9 s cold | 6 s |
| Load over file://, `load.mjs` | 5.9 to 6.7 s warm, 9.8 s cold | 6 s |
| Load, median per `perf.mjs` run | 7.1 to 10.5 s | 6 s |

A second `load.mjs` run under the same load as `perf.mjs` gave 5.4 to 8.4 s (HTTP) and 6.9 to 9.1 s (file). `startup.mjs` reached "ready" in 8.9 to 9.3 s. Raw runs are `perf-stage3-*.json`; stills are `previews/stage3-*.jpg`.

### Open
- Load time is over budget when cold, from the file, or on a busy machine. Re-measure on an idle one.
- Peak frames go over the draw and triangle budgets (Mirpur 10 at night, Karwan Bazar exterior).
- Building detail levels switch abruptly, with no cross-fade. After a route restart, buildings fill in over a couple of seconds.
- Integrated GPU and video memory are not measured.

