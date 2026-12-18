# City buildings

## What it does
Generates a building on each OpenStreetMap footprint near the line. Facades and most heights are invented.

## Key files
- [buildings.ts](../../src/buildings.ts): streaming, LOD, attach, hide.
- [buildingspec.ts](../../src/buildingspec.ts): footprint to family, floors, street direction.
- [buildings.worker.ts](../../src/buildings.worker.ts), [buildinggen/](../../src/buildinggen): geometry, materials, textures (made in workers).
- [landmarks.ts](../../src/landmarks.ts), `landmarks.data.ts`: six hand-built landmarks that replace their footprints.

## Data flow
Corridor footprint → spec → worker builds far, mid or near → one piece attached per frame → CPU arrays freed after upload.

## Levels
- Windows `[show, build ahead, …]`: far `[600,1500,200]`, mid `[300,700,100]`, near `[80,120,300]`. Cells of 50 m.
- Distance to the deck centre sets the band: A under 35 m, B under 130 m, C beyond.
- Mid is one mesh per chunk with index spans per cell, hidden where near detail shows. Low quality has no near level.
- Far inner buildings (bands A, B) are on the probe layer 7, and on layer 0 only while there is no mid.

## Family rules
`style = param & 7`: 4 glass panel; 5 brick infill; 3 and 6 ribbed when 5+ floors, else brick infill. Otherwise 1 floor is a shop strip, up to 3 a shop house, then tiled grille (style 2 or by hash) or ribbed. Floors = round((height − 0.8) / 3.2), 1 to 24. Narrow "compact" form near the deck and stations. Courtyards are dropped. The street side is the nearest road within 25 m, else the deck. If the detailed generator fails, the far box is used.

## Traps
- Buildings receive shadows only; `shadowproxy.ts` casts for them ([shadows.md](shadows.md)). Keep `userData.ownShadows` and `userData.noSpot`.
- Their materials go through `spotless()`: there are no spare varyings for spot shadows.
- Weathering is fixed to the ground, so the kit's `setOrigin` must follow the floating origin.
- Far footprint height comes from the same `resolveDims` as the proxies; change both together.

## Tune
Windows and bands in `buildings.ts`; family and floor rules in `buildingspec.ts`; look in `buildinggen`.

## Verify
`node tools/building-preview/build.mjs`, then `check-geometry.mjs` and `verify.mjs` there. In game, drive through Mirpur 10 and Karwan Bazar.

## Limits
LOD changes pop, facades repeat, room reflections are approximate. See [buildings notes](../Features/buildings/NOTES.md).
