# P8: island stations and custom approaches (planned 2026-12-27, Fable planner)

## Approach
- The line stays put: `line6` stays the reference rail (viaduct centre - 2.15 m) and chainage its arc length. Never bake the bulge into `line6`.
- One pure function `half(s)`: track centres either side of the viaduct centre, 2.15 normally, 7.09 through an island station, quintic ease over each approach. Planner, catenary, 2D, ghost and trains all read it. Drags redraw only tracks and deck edges.
- Approach length vs least radius (L^2 / 28.5): 65 m -> 148 m (40 km/h), 90 m default -> 284 m (60), 120 m -> 505 m (80). Cars are placed by true track distance, as `src/return-track.ts` does.
- Uttara North: chainage 0 is its stop mark, nothing shifts; no train runs north of it; about 240 m of viaduct stands north of the box; first crossover is 669 m south.

## P8.0 Demo (no game or data change; the user checks this first)
1. New `src/metro/spread.ts` (pure, no imports) + `spread.test.ts`: `TRACK = 2.15`, `ISLAND = 7.09`, `ease(t)` quintic, `minRadius(length)`, `type Split = { length: number; apart: number }`, `halfAt(spreads, s)` with a spread `{ a, b, north?: Split, south?: Split }` (absent side holds the spread to the line's end).
2. `src/viaductgen/types.ts` `SplitPiece`: add `ease?: [number, number]`, the part of the whole transition this piece covers, clamped.
3. `src/viaductgen/layout.ts` (~117-122): use `ease` over that range instead of `smooth`; (~189, ~195) for an `exact` split or portal piece the support is 'portal' only when asked, else 'common'.
4. New `src/viaductgen/spread-pieces.ts` + test: `spreadPiece(a, b, zones, base): PieceSpec | null`; a bay in an `apart` zone -> `{type:'portal', spans:1, span, track: ISLAND}` (two single girders); a bay in a taper -> `{type:'split', dir, length, to: ISLAND, ease}`.
5. `tools/studio/metro-demo/`: `model.ts` Station gains `kind`, `north`, `south: Split`, ops `setKind`, `setApproach`, `layerTexts` writes them; `pieces.ts` (~91-125) bays go through `spreadPiece`, station piece takes the kind; `scene3d.ts` `dimsFor(kind)`, `stationSpec(kind)`; `edit.ts` HALF by kind and a handle at the far end of each approach, dragged along the line; `plan2d.ts` both tracks and deck edge from `halfAt`; `scene3d.ts` a train on track 0 with position slider and Run (as `adapters/viaduct.ts`).
6. `tools/studio/adapters/metro-edit.ts` station folder: Platform (Side / Island), north and south approach length (65-200), "single girders next to the station" (0-120), read-out of least radius and limit, `__metroDemo` hooks.

Acceptance: island shows one central platform and three columns across; tracks, rails, wires continuous at both station ends (gap < 5 cm); dragging an approach handle moves tracks on every pointer move (2D and ghost), rebuild on release; train passes with even car spacing; side mode identical to today.

Constraints: kit changes additive (no `ease`/`exact` -> unchanged); planner never swaps a pillar type, only warns.

## Later phases
- P8.1 data and line: `types.ts` approach `apart` (limits split 65-200, apart 0-120), `format.ts`, `metro/check.ts` validation, `route.ts` Station `kind`/`split`/door `side`, `Route.half(s)`, `metro/line.ts` speed limits from both real tracks, `station-edit.ts` neighbours clear approaches.
- P8.2 viaduct: `viaductgen/plan.ts` uses `spreadPiece` (warnings for a pier under a deck > ~9 m, etc.); deck half-width by chainage in `placement.ts`, `buildingspec.ts`, `shadowproxy.ts`, `treeplan.ts`; `stationsite.ts` STATION_HALF per station.
- P8.3 station building: `stationsite.ts` site/dims/lamps by kind; `stationgen/entrance-shape.ts` bay, `concourse.ts` column in stair well. Report triangles/draw calls per LOD.
- P8.4 trains: `return-track.ts` per track; `world.ts` train on track 0; `pantograph.ts`; doors on +X too (`tools/train/build.py`, `saloon.py`, re-export from MRT6.blend; `train.ts`, `saloon.ts`, `sim.ts`, `cab.ts`, `check.mjs`). Must finish before P8.6.
- P8.5 World Map: platform type, approach lengths, crossover list in Properties; approach/crossover handles; outlines by kind; drags via previews.
- P8.6 data: st1 and st9 become island in `mapdata/metro-stations.json`; ~12 pillars in approaches become portals; bake; update tests.

## Risks
Train rebuild in Blender is the largest unknown; island kit never ran in the game; rail join on curved approaches may open by cm; lower limits change timings; wider Agargaon box may touch buildings/trees.

## Open questions
1. North of Uttara North: rejoin before the end of the line (recommended) or stay apart?
2. Doors on the island side need the train rebuilt: before the stations switch (recommended) or after?
3. Approach look: one widening deck, or two single girders on portal frames next to the station then widening (as Agargaon)? Demo has a slider.
