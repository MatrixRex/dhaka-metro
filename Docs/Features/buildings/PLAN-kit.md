# Building kit: generation plan (proposed 2026-12-28, awaiting go)

Shows the plan agreed in chat; the ground-floor and upper-floor rules are in `../shopfronts/NOTES.md`.

## Generation
1. Inputs: footprint polygon (any shape, as `buildinggen` already takes), floors, style family, seed.
2. Site: at the kerb, a little back, or behind wall and gate; street level or raised half a floor; parking ramp or none. Each footprint side is street, side, courtyard or back.
3. Floor uses: street shop, showroom (see-through glass), bank, market (opaque glass), office, residential.
4. Bays: street and courtyard sides divide into bays; one module per bay, wide tenants take several.
5. Build: near, mid and far LODs; performance measured on whole buildings.

Shop slot: the building owns piers, bay width, floor height and everything above; the shop owns opening, goods, shutter, awning and a sign band.

## Order
1. Rough building stack in the Studio (placeholders). 2. Shop slot for grocery, food, pharmacy; replace text-only signs.
3. Shutter, stair and gate bays, raised base, ramp, boundary wall. 4. Upper-floor fronts (showroom interiors faked in shader).
5. LODs and into the game on real footprints. 6. More shop types.

## Open (defaults)
Floor heights follow the six current families' ranges; the families stay as style presets; draw calls (one atlas per shop trade) measured at step 5.

## Gates and passages (added 2026-12-29)
Ground-floor bays can also be a gate (in the building's own front) or a narrow passage between shops leading to inner buildings behind.

## Build (started 2026-12-29, user: "go, keep building till all steps are done")
Contract: `src/buildingkit/types.ts`. Modules draw bay-local; `Builder.placed(x,y,z,yaw)` lays them on a footprint.
Files by owner: assembler `buildingkit/{plan,assemble}.ts`; shop slot `buildingkit/shops/{grocery,food,pharmacy}.ts`;
upper floors `buildingkit/floors/`; ground bays `buildingkit/street/`; new trades `buildingkit/shops/{mobile,hardware,glassfront}.ts`,
`shopgen/signs-trades.ts`. LODs and game integration come after these are joined.

## In the game (step 5, built 2026-12-29)
The kit is the default; `?buildings=old` runs the previous path (`buildinggen`, `buildings.ts`) for comparison.
Code: `src/buildingkit/game/` (`map` footprint → plan, `worker`, `stream`, `assets`, `signpool`, `pack`), `buildingkit/shell.ts`
(mid level). The Studio's live world view still shows the old buildings.

**Footprints.** Type from the map's family and floors; shops where a side stands on a road, including a second road side of
a corner plot (within 12 m). Street fronts are drawn in 0.55 m (0.95 m beside the viaduct). Walled or raised plots shrink
the house; none on corner plots or where the straight wall would leave the outline. Unplannable outline → grey box.
Measured: under 0.1 % of near vertices more than 0.5 m outside their footprint, worst 1.1 m (one upper front).

**Signs** are a pool per trade drawn once; the worker picks by rectangle. **Night** in the game is baked into the shop
shader (`uBaked`): each shop its own warm or cool light, windows follow `night.uWindows`/`uLitFraction`. Studio keeps lamps.

| level | what | tris / building | draws |
|---|---|---|---|
| far | plain coloured box | as before | as before |
| mid | shell: walls, window cards, sign boards | ~450 | 1 per atlas per chunk (~5.5) |
| close | kit LOD1, per 50 m cell | ~1,800 | ~5 per cell |
| near | kit LOD0 + bevel, band beside the line | ~12,600 | ~6 per cell |

Distances: `src/lod/classes.json` → `overrides.buildingKit`.

**Old vs new** (headless Chrome, RTX 3060, 1600×900, High, hour 10, 25 s settle, one run each):

| chainage | frame p50 / p95 ms old | new | draws old → new | tris old → new | buffers MB | textures MB |
|---|---|---|---|---|---|---|
| 5600 | 15.9 / 18.8 | 15.7 / 22.4 | 454 → 520 | 4.67M → 4.48M | 407 → 405 | 1107 → 1227 |
| 7500 | 14.7 / 17.9 | 15.0 / 19.8 | 428 → 495 | 4.94M → 4.66M | 471 → 466 | 1129 → 1250 |
| 13200 | 16.0 / 19.2 | 15.8 / 19.2 | 391 → 606 | 3.23M → 4.03M | 313 → 283 | 1176 → 1296 |

Worker ms per job, mean / max, old → new: far 204/1448 → 191/1589, mid 478/1437 → 687/1645, near 397/3015 → 1369/3152;
close (new only) 736/4173. Main-thread attach of kit geometry: mean 3 ms, max 17 ms. Load 67 → 71 s.
Riding at 22 m/s for 40 s (pose set every frame, so compare only old with new): p95 61 → 71 ms, frames over 50 ms 220 → 264.

Open: near cells take over three times the worker time of the old near job; side and back walls read plainer than the old
facades; texture memory +120 MB.
