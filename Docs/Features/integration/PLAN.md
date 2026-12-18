# Generators in the game: plan

Replace the placeholder buildings, trees and traffic with `buildinggen`, `treegen` and `vehiclegen` across the streamed corridor. Night windows and vehicle lamps keep working, 30 FPS on the RTX 3060, load under 6 s, single-file and web builds keep working. One system per stage; every stage leaves the game runnable.

## Measured facts
- 16,144 buildings (up to 972 in one 200 m chunk), 4,818 trees.
- Buildings within 35 / 45 / 130 / 300 m of the viaduct centre: about 1,150 / 1,449 / 5,511 / 16,143. Busiest chunk: 60 within 45 m, 197 within 130 m.
- Vehicles: 27 geometries take about 1.9 s and 12 MB.
- Trees: 0.04–0.12 s each; near 3.5–6.5k triangles, mid 0.6–3.7k. Crown radius: krishnachura 9.5 m, raintree 8 m, debdaru 2.7 m; coconut 15 m tall.
- Buildings project up to 1.26 m past the footprint (shop-house parts up to 13.6 m high).
- Buildings: near LOD 21 ms mean, 130 ms worst, 15.5k triangles (needs a Web Worker); mid 1 ms; far 0.05 ms. Building textures take about 0.7 s to make.

## Stage 0: baseline and helpers
1. `tests/perf.mjs` at Mirpur 10 (`PERF_FROM=5`) and Karwan Bazar (`11`), `PERF_HOUR` 15.5 and 22.
2. `src/placement.ts` (pure): `GROUND=-14`, `DECK_HALF=5.125`, `DECK_UNDERSIDE=10.6`, `STATION_HALF=10.65`, station window `[at-132, at+12]`, `nearestOnViaduct`, `inStation`.
3. `assetUrl()` for loads that bypass the loading manager (`treegen/textures.ts`, `buildinggen/textures.ts` use `new Image()`).
4. `package-web.mjs`: png and json types; embed each generator's folder as its stage lands.

## Stage 1: vehicles
5. Vehicle shader: scene fog, tone mapping, shared sun/sky/ground uniforms, `reflections` level, shared lamp uniform, amber off in game. Preview defaults unchanged.
6. `vehiclegen/index.ts`: lettering from a loaded font family, uniform options, `prebuild()`, per-LOD shadow casting, partial buffer uploads.
7. `traffic.ts`: types, palettes, weather and damage from `SPECS`; recolour only on respawn. Left-hand lanes `max(1, floor(width/2/3.2))`; buses, CNG, cycles keep the kerb lane; cars, microbuses, pickups, trucks the others; motorcycles any. Car following (speed capped at gap/1.5 s), spawn into free gaps. Continuation roads (end within 4 m, turn under 60°); otherwise despawn only out of view, else queue. LOD by projected length (300 / 90 px, ±10%). Mix on main roads: bus 12, sedan 22, microbus 10, CNG 18, motorcycle 18, pickup 6, truck 4, rickshaw 8, van 2; secondary roads: rickshaw 25, bus 5, rest scaled. Pool 300, Low 150.
8. Load vehicle materials with the scenery, prebuild with progress, drive the uniforms from the clock. Only LOD0 and LOD1 cast shadows.

## Stage 2: trees
9. `treegen/impostor.ts`: shared `uLight` uniform multiplies the baked colour. Bake under fixed reference lights (sun 60°, hemisphere 2.33), never the live ones. Each frame `uLight = (sky·ambient + sun·power·max(0,sun.y)) / reference`. `cell = 128` (about 14 MB of atlases).
10. `src/treeplan.ts` (pure): 2 seeds per species; mix by hash and feature `param` (street: mango 25, krishnachura 20, raintree 20, debdaru 20, coconut 15; park: mango 30, raintree 30, krishnachura 15, debdaru 15, coconut 10); scale 0.85–1.15; `treeFits`: under the deck only if `top < DECK_UNDERSIDE-0.5`, in stations `lateral-crownR > STATION_HALF+0.5` or `top < 4`; else scale to 0.75, then debdaru, then drop.
11. Replace `trees.ts`: per model 5 InstancedMeshes (near/mid foliage and bark, far) with `aFade`, as in `tools/tree-preview/main.ts`; caps far 1500, mid 200, near 40; `lodWeights`; re-sort after 2 m or 0.25 s; wind; near and mid cast shadows.

## Stage 3a: buildings, far and mid
12. `buildinggen/materials.ts`: shared `windows`, `litFraction`, `offset` uniforms. Use `vBWorld + offset` for masks and heights (offset = `(origin.x, -GROUND, origin.z)`), plain `vBWorld` for view vectors. Night emission on glass parts 3, 12, 16 per window (tints as `windowTint`), parts 14 and 16 at shop height lit at 1.6× fraction, far shader reuses its window grid.
13. `BuildingSpec.compact`: skip projecting parts (awnings, balconies, signs, AC, hoods, deep fins). Floors clamp at 24.
14. `src/buildingspec.ts` (pure): outer ring minus chunk origin (courtyards dropped); `floors = clamp(round((height-0.8)/3.2),1,24)`; seed from first point; street side towards nearest road within 25 m else the viaduct. Family by style: 4 glass-panel, 5 brick-infill, 3 and 6 ribbed if ≥5 floors else brick-infill; 0–2: 1 floor shop-strip, 2–3 shop-house, 4+ tiled-grille (style 2) else ribbed/tiled by hash. `compact` in stations within 12.2 m and over 10 m. Bands by distance: A < 35 m, B < 130 m, C beyond; `cell = floor(s/50)`.
15. `src/buildings.worker.ts` as `?worker&inline`: `buildLodGeometry`/`buildFarGeometry` + `mergeBuildingGeos`, transferables, per-building try/catch falling back to the far box.
16. `src/buildings.ts`: per chunk `farInner` (A, B) and `farOuter` (C) on layer 7 for probes, layer 0 as in `stream.ts`; `midB` per chunk, `midA` per 50 m cell; no cast shadows; one finished group added per frame; `setSky` from the clock.
17. Remove building code from `city.ts` (keep areas, roads).
18. Loading screen waits on the worker (`buildings.idle()`); maps via `loadBuildingMaps` with `assetUrl`.

## Stage 3b: buildings, near
19. `nearA` for band A cells within [-80, +120] m of the train; hide `midA` once it is in the scene; worker queue nearest-first, look ahead 300 m.
20. Low quality: no near buildings, no near trees.

## Stage 4: cleanup
21. Delete unused `windows`/`lamps` branches in `nightlight.ts`; README, notes, texture credits; remaining PNG textures to lossless WebP.
22. If loading is over 6 s, move vehicle LOD0, tree and texture builds into the worker.

## Constraints
- No shader recompiles or light-count changes during play: warm every generator mesh in `prepare()`.
- Generators keep working in their preview tools; `vehiclegen` keeps `.ts` import extensions; node tests bundle `buildinggen`/`treegen` with esbuild.
- Buildings relative to the chunk origin; vehicles and trees in surveyed metres under `worldRoot`.
- Do not commit; do not tick `visual/CHECKLIST.md`.

## Budgets (exterior, worst of Karwan Bazar and Mirpur 10)
Draws ≤ 300; triangles ≤ 2.5M (buildings ≤ 1.2M, vehicles ≤ 0.5M, trees ≤ 0.4M); p95 ≤ 33 ms on both adapters; added VRAM ≤ 250 MB; `loadMs` ≤ 6 s.

## Verification
`npm test` (plus `placement.test.ts`, later `scenery.test.ts` for footprint projection and tree clearance), `npm run build`, the three generator preview checks, `tests/browser.mjs`, `loading.mjs`, `startup.mjs`, `camera.mjs`, `drive-check.mjs`, `perf.mjs` after every stage. Night check: `?hour=16&timespeed=60`, programs and lights unchanged after warm-up, no frame over 50 ms.

## Defaults taken (user may change)
No building shadows; lossless WebP textures; tree and traffic mixes as above; civic, academic and hospital buildings use the nearest family; old placeholders deleted.
