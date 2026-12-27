# Phase 1: free-drawn metro tracks

From the planner, 2026-12-28. Replaces the offset-from-the-line design of phase 1 in `MERGE-PLAN.md`.

**Goal**: free-drawn metro tracks in the World Map, stored as splines in world coordinates. They branch from the line or any track, run on the ground, on ramps or on viaduct, and show live in 3D, then in the bake and the game.

## Approach
- One new layer, `metroTracks`, stores the drawn control points. A pure model (`src/metro/yard.ts`) turns them into curves, joins, turnout zones and warnings.
- A separate renderer (`src/viaductgen/yard*.ts`) draws them in square cells, reusing the viaduct's sweeps, rails, LODs and material. The viaduct planner is not involved for ground tracks, ramps or a track's own viaduct.
- The planner is needed only where a track leaves the main line, until its deck is clear of the line's deck (increment 4).
- `src/metro/tracks.ts` stays as it is: its offsets from the line cannot describe a yard. Only its constants and `girdersOf` are reused.

## Data format (final from increment 1)
`mapdata/metro-tracks.json` starts as `{"layer":"metro-tracks","version":1,"nextId":1,"features":[]}` in `formatLayer`'s canonical text.

```
MetroTrack = { id: 'mt1', line: Ring /* flat x,z control points, 0.01 m */,
  h?: (number|null)[] /* per point, rail height over ground, 0.1 m; null = inherited */,
  start?: TrackJoin, end?: TrackJoin }
TrackJoin = { to: 0 | 1 | 'mtN', dir: 1 | -1 }
```
- `to` 0 is the southbound track (u = -2.15) and 1 the northbound. `dir` is the way the branch leaves along the parent.
- The first or last control point is the join place. No join means a buffer.
- Later sheds, crossovers and stations become own layers or optional keys. Nothing here blocks them.

## Increment 1: draw on the ground, see it in 3D, save
Commit: "World Map: free-drawn metro tracks on the ground"

1. **Layer plumbing**: `worldmap/types.ts` (types, `Layers.metroTracks`, `LAYERS` entry, prefix `mt`), `format.ts` writer, `spatial.ts` (like `walls` in `shapesOf`, `withShapes`, `SHAPE_LAYERS`, `PICKABLE`, `boxOf`; box padded 4 m; `pick` measures to the laid curve through optional `PickOptions.trackLine(id)`), `validate.ts` (at least 2 points, finite, `h` length matches, valid joins; bad geometry is a warning only), `mapdata/README.md` row.
2. **Model**: `src/metro/yard.ts` + `yard.test.ts`: `layYard(tracks, line, prev?) -> Yard { tracks: Map<id, {id, curve: Sampled, h(s)}>, warnings }`. `sampleSpline(pts, 3, 0.5)`, unchanged tracks reused from `prev`. Height: interpolate nulls between known values, hold the last known, 0.7 m if none, then the same B-spline as `centreCurve`. Warnings: radius under 190 m, centres under 3.6 m outside a join, grade over `MAX_GRADE`. Add the test to `package.json`.
3. **Drawing tool**: `tools/studio/worldmap/track-tool.ts` like `draw()` in `road-tools.ts`: clicks add points, Enter/double-click finishes, Backspace removes, Esc cancels; live curve, length, least radius. Register in `adapters/worldmap.ts` and the metro group of `edit-groups.ts`; update `edit-groups.test.ts`.
4. **2D and editing**: `metro-edit.ts` `yardOf(store, shown)` cached by features, `previewRev`, `line6.sign()`; `layers.ts`, `metro-draw.ts` (two rails near, one line far; control line and points when selected), `palette.ts`, `legend.ts`; `select-tool.ts` names, `reshape` keeps `h` in step, `metroPick` yields to a closer track; `clipboard.ts` moving/copying shifts `line`, a copy drops joins; `properties.ts` length, least radius, warnings; adapter lock, label, `IN_3D`, default.
5. **Ground bed**: `src/viaductgen/yard-build.ts` into `VCtx`. Rail top y = h - 14. Sleepers 2.5 x 0.25 x 0.2 m, top -0.17, every 0.65 m on a fixed arc grid. Ballast top half-width 1.6 at y -0.20, sloping 1:1.5 to ground, no underside; each side clipped at half the distance to the neighbouring track. Rails from `railProfile`/`railSweep`. No segment turns over 10 degrees at LOD0; strips break at fixed arc stations. Buffer stop (`bufferStop` from `trackwork.ts`) at each free end.
6. **Renderer**: `src/viaductgen/yard.ts` `createYard(parent, materials) -> { root, set, update, updateLod, pending, pick, setDebug, dispose }`. 64 m cells keyed by the samples within them plus 8 m (0.01 m); only changed cells rebuilt, time budgeted, old mesh kept until ready. `VCtx` per level, `buildChunks(ctxs, [0,1])`, `LineLod`. Sleepers one `InstancedMesh` per cell outside the chunk level groups: LOD0 with clips, LOD1 plain box, LOD2 none (tinted into ballast). `root.name = 'Yard'`, `Yard: 'track'` in `world3d/layers.ts` `NAMED`.
7. **Material**: `viaductgen/materials.ts`: apply `instanceMatrix` to `vVWorld`/`vVNormal` under `USE_INSTANCING`; parts `ballast` and `sleeper` (`VPART`, `PARTS`, `kit.ts` styles); a painted `ballast` layer in `VIADUCT_LAYERS`; cache key `v4`; expose `materials` on `GameViaduct`.
8. **Scene wiring**: `scenery.ts` creates the yard after the viaduct (shared materials), updates and disposes it; `world.ts` and `world3d/world.ts` LOD, pending, debug, `setYard`; `split-view.ts` `moveYard()` beside `moveViaduct` on every `previewRev`, baked data in `build()`, layer in `others`; 3D editing `track-handles.ts`.
9. **Ground plane** reaches 1200 m from the line; the depot's west end is about 1350 m beyond. Optional `eye` on `updateScene` to centre it when over 600 m from the line point (Studio only).
10. **Imagery**: no change to `EXTRA_AREAS` (sheds end near longitude 90.356, area starts at 90.352). Test points (23.8768, 90.3560), (23.8820, 90.3570) in `tiles.test.ts`.
11. **Bake**: `pack.ts` `yardModule` writes `src/metro/yard.data.ts`; `scripts/map/bake.mjs` writes, reports, includes in `pending`; also `vite-editor-plugin.ts`, `rereadBaked`, the bake message.

User test: draw several tracks at the depot, bend one, undo, look in Split, save, reload.

## Increment 2: joins, turnouts, tracks that follow
Commit: "World Map: metro tracks join with turnouts and follow what they join"

12. **Join geometry** in `yard.ts`, parents before children. A standard lead in the parent's frame (190 m arc to 1:9, then straight, until centres 3.6 m apart, about 43 m; side of the next control point), then the spline tangent to the lead's end (`railPlan` searches only 30 m for a blade end). Height at the join is the parent's. Missing parent, loop or too short: plain end and a warning.
13. **Turnout zones**: merge overlapping zones into one cluster in the rootmost parent's frame, 12 m padding; project tracks to u(x); build `RailInput`/`RailSwitch` as `trackPlans` does, `railPlan` + `drawRailPlan`. `bed: 'deck' | 'ballast'` option on `drawRailPlan` (long sleepers instead of bearers; default output unchanged). Shear the first ring of a branch's plain rail to the zone end plane. A zone belongs to the cell of its toe.
14. **Tool and dragging**: ends snap to a track or running track with a marker; Alt draws free; drag onto a track joins, off it makes a buffer. A join on the main line is stored but shows no turnout until increment 4.
15. **Following**: `src/metro/yard-edit.ts` + test, `followTracks(before, after, edits)`, called in `follow()` (`store.ts`) for one undo step. Joined ends and points within 15 m of the changed parent keep arc place and offset; repeat for grandchildren; deleting a parent makes buffers. For line edits compute the new centre with `centreCurve`. `revalidate` includes all track ids when a track or the line changes.

User test: a ladder of five tracks, drag the ladder track, undo once, delete the parent.

## Increment 3: heights, ramps, own viaduct
Commit: "World Map: metro tracks rise on ramps and viaducts"

16. Height per point in Properties and Page Up/Down (`raisePoints`); limits from `METRO_LIMITS.height`; clearing means inherited.
17. Structure by rail height: under 1.5 m ballast bank; 1.5 to 7 m girder on the solid `ramp` (`girder.ts`); over 7 m `girderRun` + `singleBox` on piers every 30 m (`support()`, road `null`). Deck track uses `plinthRail` and `baseplates`; close the bank end against the ramp.
18. Shared decks per 30 m bay: under 5.9 m apart, within 0.3 m height and 10 degrees: one deck in the longest track's frame, edges `EDGE.shared` beyond the outer tracks, varying width through `BoxParams`. Turnout zones force a shared deck with `bed: 'deck'`.
19. Warnings: pier on a carriageway, grade over 4%, crossing tracks with under 6 m between.

User test: raise one end to 14 m, see bank, ramp and piers, then run two tracks together and apart.

## Increment 4: leaving the main line on the viaduct
Commit: "Viaduct: metro tracks branch off the line"

20. `plan-input.ts` optional `tracks` (omitted when empty): for each track joined to 0/1, u(s) from the toe until 8 m from the line's centre. `plan.ts` `layPieces`: touched bays become `{type:'deck', girders: girdersOf(...)}` as `metro-demo/pieces.ts`; segment-local `TrackLayout` to `layoutLine`. Low stretches cut about every 30 m without a pillar (`noStart`), no joint there in `layout.ts`. A branch in a station or scissors warns and is not built.
21. Rebuild keys: placed tracks rounded to 0.02 m in `segmentKey`, `layoutKey`, `deckOf`, `deckShape`; nothing added when there are none.
22. `drawSegment` draws runs of deck bays with `trackPlans`/`trackwork`; the yard starts its deck at the pillar ending the last deck bay.
23. Docs: World Map section of `studio-editor.md`, phase 1 in `MERGE-PLAN.md`, measured frame time, draws, triangles in `NOTES.md`.

User test: branch north of Uttara North down to the depot, move a line point, bake, view in the game.

## Constraints
- One commit per increment, no push; each passes on its own.
- Have the user save and close the World Map before `mapdata/` is written. The empty JSON goes in the same commit as the type.
- With no tracks drawn, the plan, `pillars.data.ts` and viaduct triangle counts must not change.
- Never move, retype or delete drawn data except by the user's own edit. Bad geometry warns, never refused.
- AGENTS.md: no coplanar overlaps, no hidden faces, no DoubleSide, UVs in metres, each LOD about 40% of the one before, 10% hysteresis through `src/lod`.
- No standalone preview pages, no one-time clean-up buttons. After editing, check a running Studio server is not serving a half-written module.

## Verification (each increment)
- `npx tsc --noEmit`, `npm test`, `npx vite build`, `npm run map:check` (`npm run map:bake` first where baked output changed).
- `node tools/studio/verify-live3d.mjs`, `verify-viaduct3d.mjs`, `verify-wall3d.mjs`, `verify-edit-groups.mjs`.
- New `tools/studio/verify-map-tracks.mjs` (intercepts the save POST, writes nothing), growing per increment: (1) draw, drag, undo, save body, cells in 3D, only nearby cells rebuilt; (2) join, ladder of five, parent drag one undo, parent delete; (3) heights 0.7/5/14 m, shared deck; (4) branch off the line at 14 m, unchanged plan key with no tracks.
- Performance: 30 tracks of 500 m; report draws, triangles, edit-to-view time; if a drag step blocks over 50 ms, reduce the per-frame budget.
- Look at close, middle and far screenshots of a turnout, a cell border and a bank-to-ramp end.

## Open questions (defaults)
1. Overhead wires: none on free tracks in phase 1; yard gantries later.
2. The main line on the ground keeps its deck and parapets; only drawn tracks get bare ballast.
