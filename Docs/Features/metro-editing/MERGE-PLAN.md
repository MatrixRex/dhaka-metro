# Metro Editor (demo) into the World Map: plan

Status: proposed 2026-12-28, not started.

## Approach
- Data: extra tracks and crossovers become two new map layers, anchored like pillars (`span` + `along` + offset `u`), so they follow line edits and line height.
- Planning: `placeTracks` runs once per gap between stations inside `src/viaductgen/plan.ts`; 2D, 3D, checks, bake and game read that result.
- Demo: no new features. Its pure logic moves to `src/metro/` phase by phase; delete it after phase 5.

## Depot satellite pictures (user, 2026-12-28): changes phase 1
The Diabari depot is a yard: the two running tracks fan into dozens through ladders of turnouts, several curve well away from the line into the workshop and stabling sheds, all on open ground with mast gantries across many tracks. So:
- Tracks are **free-drawn splines in world coordinates** (like roads), branching from the line or from any track, at any angle. This replaces the offset-from-the-line anchoring (`span`, `along`, `u`) in Approach and phase 1. Moving the line carries the tracks joined beside it.
- On the ground a track is its own ballast/sleepers/rail, no deck and no parapets; a shared deck only where tracks run together on viaduct or ramp.
- Ladders need turnouts off curved and non-parallel tracks: warnings only.
- Performance: a yard is a lot of rail; instance sleepers and clips, add track LODs, cull by section.
- Sheds with tracks running into them are a separate later item.
- Check the served imagery (`EXTRA_AREAS`) reaches the west end of the sheds.
Phase 1's track data and planner steps must be re-planned for this before building.

## Found in the code
- `segmentKey`, `layoutKey` (`plan.ts`), `deckOf`, `deckShape` (`viaductgen/game.ts`) compare piece specs only; dragging a siding would not rebuild 3D. Add placed tracks to all four, tolerance 0.02 m or finer (`SAME` is 0.15).
- A low stretch (under 7 m) is one long piece; sidings there need cuts about every 30 m without a pillar.
- `drawSegment` (game) never calls `trackwork` or `trackWires`; `trackWires` ignores catenary "none".
- Station sizes are fixed to the side type (`stationsite.ts`, `plan.ts`, `metro-draw.ts`, `metro-edit.ts`).
- Portal middle legs cannot be added; pillar type cannot be set for several pillars at once.

## Phases

### 1. Sidings at any height, depot included (L)
Status 2026-12-28: built as free-drawn tracks (`PHASE1-PLAN.md`, increments 1-4, wired together: structures, shared decks, branches off the line, bake and game). Waiting for the user's test. The bullets below are the replaced offset design. Open: square step where a shared deck splits, no OHE on drawn tracks or past a branch handover, game ground ends before the west of the depot, some main-thread tasks after a line-point release are still over 50 ms. Phase 4 (background rebuild, `PHASE4-PLAN.md`) is built: the worst task went from about 1.2 s to 180 ms; the 50 ms target is not met. The yard NaN positions found during phase 4 (some joined tracks) are fixed (commit f84146d). Measurements in `NOTES.md`.

- Layers `metroTracks` (`mapdata/metro-tracks.json`, `mt`) and `metroLinks` (`metro-links.json`, `ml`). Track: `{id, points:[{span,along,u,carry}], start, end}`; an end is `join {to,span,along}`, `buffer {span,along}`, `station` or `line`.
- `src/metro/tracks.ts`: `start` and `stations: [a,b][]` in place of `half`. New `src/metro/track-edit.ts` + test from the demo's model and tool. `followLine` carries track and link anchors in the same undo step.
- `plan-input.ts`, `pack.ts`, `plan.ts` (`deck` pieces, low cuts, keys), `layout.ts` (no joint at a cut without support).
- New `src/viaductgen/draw.ts` used by both `buildLine` and `drawSegment`. Portals over very wide decks.
- World Map: Line / Station / Tracks modes, `track-tool.ts` (preview, Backspace, Ctrl-click), 3D `track-handles.ts`, track list in Properties, layers, legend, clipboard, locks.
- Remove the 80 m offset limit; add/remove middle legs; multi-select pillar type.
- Warnings only: tight bends, tracks too close, pier under a wide deck, building or tree on a siding.
- Check: five sidings at 0.7 m, on the ramp and at 14 m; drag a control point beside them; undo; save; bake; look in the game; record edit-to-view time.

### 2. Crossovers and scissors (M)
Status 2026-12-28: built (`PHASE2-PLAN.md`): layer `metroLinks`, the two scissors converted, tools `J` and `U`. Waiting for the user's test. Measurements in `NOTES.md`.
Tool with preview and length (drag or metres). Convert the two existing scissors (`st1`, `st11`) to links once, keeping their signals and gantries (`equipment()` in `crossover.ts`); then remove `crossovers` from `plan-input.ts`. Risk: they change from one girder to separate spans; compare shots, run `crossovercheck.mjs`.

### 3. The real Uttara North (L)
- Station field `model: "uttara"`; `kind` stays `side` (running tracks at ±2.15), so the train is unchanged.
- Per-station dimensions in `stationgen/types.ts`; update every fixed-size user.
- Game build: merged meshes, no `copies`; register its LOD1/LOD2 with `LodController`.
- Tracks end at ±13.5 m (demo used ±11.3). Write the layout into map files once; no preset button.
- Measure frame time, draws, triangles, load before and after (417k triangles near).

Status 2026-12-28: built (`PHASE3-PLAN.md`): Uttara North is its real model in the game and the World Map, drawn tracks join its four service-line ports, open ports have buffer stops. The line and the entrances were not moved. Measurements in `NOTES.md`. Waiting for the user's test; the service tracks are the user's to draw.

### 4. Background rebuild (M)
`world3d/viaduct-build.worker.ts`, replan only changed gaps, station bending in a worker. Move it right after phase 1 if an edit there blocks over 100 ms. Target: no block over 50 ms.

### 5. Island stations, custom approaches, Agargaon (L)
Station field `split: {north?, south?}` (`length`, `apart`); `spreadPiece` in the planner; approach handles and radius read-out; write the Agargaon layout into the map; delete the demo. The bake still writes `side` for the game, with a warning.

Status 2026-12-28: built (`PHASE5-PLAN.md`): Agargaon is an island in the map with its middle track and crossover, and the demo editor is deleted. The 15 piers under the spread were not retyped (user). The game keeps side platforms until phase 6 (`PHASE6-PLAN.md`). Measurements in `NOTES.md`.

### 6. Islands in the game (XL)
Trains by true track position, speed limits from real tracks, doors on the other side (Blender re-export), lift the bake override.

Status 2026-12-28: built (`PHASE6-PLAN.md`): the game runs both tracks through the island at Agargaon with the drawn third track and crossover, and `game-layers.ts` is deleted. The door side is turned in code, so there was no Blender re-export. The island station body has no far levels yet. Measurements in `NOTES.md`.

Station LOD/HLOD (deferred, see NOTES): between phases 5 and 6.

## Rules
- Never move, retype or delete drawn data except by the user's own edit; save and close the World Map before an agent writes `mapdata/`.
- With no tracks drawn, plans, triangle counts and baked files stay identical.
- Layer files stay canonical; ids never reused. No Studio `copies: true` in the game. AGENTS.md LOD/geometry rules.
- One commit per phase, no push.
- Each phase: `tsc`, `npm test`, `vite build`, `map:check`, viaduct/live3d verify scripts, new `verify-map-tracks.mjs`.

## Decisions for the user (recommended default)
| Decision | Default |
|---|---|
| Siding height | Same as the line beside it |
| Siding shape | Answered by the depot pictures: free-drawn |
| Pillars under a widened deck | Warn only; change them yourself |
| Walls beside tracks on the ground | Drop deck parapets near the ground (changes the line's look there too) |
| Uttara North line is 25-35 m east of real | Drag it onto the satellite before phase 3 |
| Entrances inside the wider Uttara box | Move out to 30 m, same undo step |
| Demo extras (quadratic curve, preset lists, train slider) | Drop |
| Island stations in the game | Done in phase 6 |
