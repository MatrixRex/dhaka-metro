# Phase 4: background rebuild

Planned 2026-12-28.

- **Goal**: After a metro line point or drawn track is released, undone or redone in Studio World Map, no main-thread task exceeds 50 ms, and the old geometry stays up until the new is ready.

- **Approach**: Most of the block is not geometry. It is the line curve being recomputed 5-6 times, plus a full map validation. So first apply exact speedups on the main thread, then slice validation and planning, then build viaduct segments, stations and yard cells in a worker. Planning stays on the main thread because `ViaductSegmentPlan.pieces[].layout` holds closures and `structuredClone` throws on it. The worker rebuilds pieces from the specs instead. The game keeps its current code path.

## Where the time goes

I measured this in headless Chrome against the running Studio (POSTs blocked, nothing saved), plus node timings. Releasing a line point gave long tasks of **1034, 803 and 1165 ms**, then about 20 tasks of 70-470 ms. With 6 joined tracks the first three were 1136, 640 and 1020 ms.

| Cost | Cause |
|---|---|
| 160-220 ms per call, 5-6 calls per release | `centreCurve` (`src/metro/line.ts:41`). `evalSpline` (`src/metro/spline.ts:33`) builds the full knot array for every sample. An exact fix I tested in node took it from about 310 to 33 ms with byte-identical `centreCurve` and `routeData` output. |
| about 1000 ms, 50 ms after release | `validateAll(state)` in a timer (`tools/studio/worldmap/store.ts:356`) |
| 220-320 ms inside the commit | `revalidate(ids)` (`store.ts:351`) calls `checkMetro`: the curve again, plus `standsIn` at 60-130 ms (`src/metro/check.ts:31`) |
| 120-160 ms per frame for seconds | `stream(hurry ? 120 : 8, dt)` (`tools/studio/world3d/world.ts:488`) |
| 80-160 ms single steps | Station `slice`/bend (`src/stationbend.ts`) and `slabs` (`src/stations.ts:35`) |
| 230-400 ms single step | `buildChunks` (`src/viaductgen/lod.ts:364`) plus `keeper.put` at 90-100 ms (`src/viaductgen/game.ts:290`) |
| 250-300 ms | Shader link in the first draw after a station rebuild. Likely cause: `scenery.ts:278` disposes the old station's cloned sign materials first, which frees the program. |
| 45-85 ms, repeated up to 3 times | `branchTracks` → `joinGeometry` → whole-line `nearest` (`src/metro/yard.ts:544`); no memo on `planInput` |
| 60-80 ms | `send` in `road-live.ts:109`: `linesNow` plus the ground clone |
| 73, 97 and 160 ms, about 11 s later | Road replies: `planInput` plus network clone, `buildEdgeCells`, then `planLine6` (`world.ts:526`), including 51 ms of `groundIndex` |

`planLine6` itself is only 25-45 ms. Track release: 270, 233, 89, 74 and 344 ms, from the same causes plus single `trackwork` steps of 50-150 ms.

## Steps

**A. Exact speedups**

1. `src/metro/spline.ts:33` `evalSpline`: replace `knots(n, p)` with `t(i) = i <= p ? 0 : i > n ? n - p + 1 : i - p`. Unroll degree 3 without arrays, keeping the operation order. Leave `knots` for its other callers.
2. `src/metro/line.ts`:
   - `centreCurve`: keep the last 4 results, keyed by `JSON.stringify` of each point's x, z, h. Return the same object on a hit, because `layYard` compares by identity.
   - `trackCurve`: memo in a `WeakMap` by centre.
3. `src/metro/check.ts:31` `standsIn`: work out the nearby buildings once per station, not per entrance, with a bounding box each. Reject by box before `inside`.
4. `src/metro/yard.ts:532` `joinGeometry`: look for each foot near the previous one (±64 samples). Fall back to the global `nearest` when the hit is at the window's edge.
5. `tools/studio/worldmap/store.ts`: add `metroRev`, raised in `applied()` for any `metro*` op and in `discard()`. In `metro-edit.ts:66`, memo `planInput` by `metroRev` when there are no previews.
6. `src/viaductgen/plan.ts:320`: drop `inJunction` from the notes and summary. Nothing reads it, and it forces `groundIndex`.

**B. Slice validation and the commit**

7. `src/worldmap/site.ts:163` and `src/worldmap/validate.ts:404`: add generators `siteSteps` and `validateSteps`. Yield between layers and every 200 or so features. `makeSite` and `validateAll` drain them, so other callers do not change.
8. `store.ts:345-360`:
   - When `lineMoved`, skip the synchronous `revalidate(ids)`. Run `validateSteps` in 8 ms slices and swap `issues` once at the end.
   - Any later `applied()` or `discard()` restarts the run. Pause it while `previewCount > 0`.
9. `split-view.ts:600-626`: the subscriber must not call `followLine()`. Call it from `update()` (`:905`), just before `if (!lineMoved())`. Mark roads and footbridges due so they are sent after it; `sendRoads` and `sendFootbridges` currently return without setting their flag while the line has moved.
10. `metro-draw.ts:249-301`: rebuild at most one of `built`, `pillars`, `stations`, `entrances`, `platforms`, `masts` per draw. Draw the previous one meanwhile and request a redraw until all are done.

**C. Slice planning**

11. `plan.ts:645`: add `planSteps(sections, input)`, yielding after `layLine` and after each `planSegment`. `planLine6` drains it.
12. `game.ts:387-404`:
    - `reline(input)` and `replan(input, sections)` start one `planning` job. `update()` advances it within the budget, swaps `plan` and `sections` together, then runs `keep(seg)` one segment per step.
    - `pending()` counts a running job. `remark()` during one restarts it with the new input.
    - Add an `onPlanned` callback. `world.ts` uses it for `planned()` in place of the calls at `:528` and `:577`.
    - `world.ts:525-526` passes input and sections instead of calling `planLine6`. Keep the `stands` shortcut.

**D. Worker for geometry**

13. New `src/viaductgen/build-parts.ts` (pure):
    - `wireOf(seg)`: the segment without `pieces` and `plans`.
    - `segmentParts(wire, sections)`: re-lays pieces through an exported `piecesFor` in `plan.ts` (`from` is minus the leading station marker's length, else 0). Then `segmentContexts` → `buildChunks` → `partsOf`.
    - `cellParts(plan, cell)`: the same for a yard cell, plus a `Float32Array` of sleepers.
14. New `src/stationmeshes.ts` (pure): move the build, `slabs` and bend part of `buildKitStation` (`src/stations.ts:93-137`) here. It yields plain records: part, level, material key, flags, attributes, index, bounding sphere. `buildKitStation` assembles meshes from them on both paths.
15. New `tools/studio/world3d/viaduct-build.worker.ts`, using the transfer pattern of `metro-demo/build.worker.ts`, and a client `viaduct-build.ts`:

| Message | Data | Reply |
|---|---|---|
| `line` | `line6.data()`, when the sign changes | none |
| `sections` | packed section table with its `start` | none |
| `segment` | token, wire | `ChunkParts[]` |
| `station` | token, index, origin, atlas `rect` | mesh records |
| `yard` | version, track features, metro points and spans, `[{start, branches}]`, `have: [key, sign][]` | all keys, then one changed cell per message |

    - Run two instances: one for segments, one for stations and yard. Send at most one segment or station job to each; keep the rest in a main-side list that a new edit clears.
    - The yard job gives up a macrotask between cells, so a newer version replaces it.
    - The worker does `keeper.put` for segments (`openKeeper('world')`). Add the new files to `KEPT.world.from` (`vite-editor-plugin.ts:44`).
16. `src/roads/section.ts:347`: add `packTable`/`unpackTable` (a `Float64Array`, 6 numbers per sample) and an optional `start` on `RoadSectionTable`, used in place of `line6.start`. The worker makes sections from an empty network plus the table. Use the packed form in `live-roads.worker.ts` replies too.
17. `game.ts`: add `useBuilder(source)`.
    - With a source and `budgetMs > 0`, fill the existing `left` map from the worker with `{sign, parts, seg}`. `null` means waiting, and `nextMissing` already skips that.
    - Delete a segment's `left` entry when it goes stale. If the sign no longer matches: same deck, build from `had.seg` and let the existing `refit` finish; otherwise ask again. Never fall through to `drawSegment`.
18. `src/scenery.ts:211` `stream`: a station piece with a source is offered by `next()` only once its records are in; asking happens there. Return `useStationBuilder`.
19. `src/viaductgen/yard.ts`: with a source, `set` and `setPlan` only mark it due. `update()` sends one request and puts arrived cells in place. `pending()` stays above 0 while waiting. `world.setYard` also takes the raw features, points and spans.
20. `src/stations.ts:83`: share the atlas and `withAtlas` materials by station names with a reference count. The old station then keeps the shader and the 2048 px canvas alive during the swap.
21. `world.ts`: create the client after `scenery()` returns, attach all three sources, and dispose it in `cleanups`. Remove `hurry`; the budget is always 8.

**E. Road traffic after the edit**

22. `road-live.ts`: reuse the last `linesNow()` map unless roads or road nodes changed. On a line-only change send `ground: 'keep'`; `road-solve.worker.ts` keeps the last ground layers and repacks them with the request's roads and nodes.
23. `section.ts:90`: make `groundIndex` a generator with a `warm()` on the sections. `live-roads.ts` warms it in slices before `listener.network`, holding later replies in `backlog`.
24. `layers.ts:742`: build edge cells in slices after `setNetwork`, drawing the old ones until done. Send the network to the live-roads worker in a later task than the decode (`road-live.ts:171`).

## Stale results and undo

- The token is `line6.sign()` plus the segment sign, the station's `shape()` compared with `alike`, or the yard version. Drop any reply whose token is not current.
- Undo and redo go through `applied()`, so they need no path of their own. If undo brings back what is shown, `keep()` finds it alike, and the waiting job is dropped.
- Worker error: log it, and build that item on the main thread once. Do not retry in a loop.

## Constraints

- Do not touch or stage `src/main.ts`, `src/sky.ts` or `src/reflections/sky-test.ts`. One commit for the phase, no push.
- A zero budget must stay synchronous and never use a source: `scenery()` loops until pieces are done and would hang.
- The game passes no source. Baked files, plans and triangle counts stay identical.
- Do not write to `mapdata/`. Do not use the user's server on 5173 for tests: it can serve half-written files.
- Pillar drags stay on the synchronous `remark` and `refit` path.
- Order: A, B, C, D, E. Measure after each.

## Verification

1. Node tests, added to the `npm test` list in `package.json`:
   - `evalSpline` equals the old formula exactly for degrees 2 and 3.
   - Drained `validateSteps` and `planSteps` equal the direct calls.
   - `segmentParts(structuredClone(wireOf(seg)))` equals the direct build byte for byte, with and without branches. The same for one station and one yard cell.
2. New `tools/studio/verify-map-edit-time.mjs`, starting its own server like `verify-map-tracks.mjs`. Use real mouse drags near Agargaon, wait for `world.left === 0`, then 15 s more for the road replies. Cases:
   - line point without tracks, then with 6 joined tracks; undo; redo; track point;
   - a second release 200 ms after the first.
   - Fail on any `longtask` over 50 ms and print its top functions from a CDP profile. List tasks that are at least 80% garbage collection separately. Print release-to-visible time (now about 4-6 s).
   - After the double release, supports must match a fresh `planLine6` of the final data.
3. Run `npx tsc --noEmit`, `npm test`, `npx vite build` and `npm run map:check`. Then run `verify-map-tracks.mjs`, `verify-viaduct3d.mjs` and `verify-live3d.mjs`.
4. Look in the Studio: no gap or flash at the swap, sign lettering intact, deck and station ends meet.
5. Update the timing table in `NOTES.md` and the phase 4 status in `MERGE-PLAN.md`.

**Two places may still go over 50 ms:**
- The commit with many joined tracks: my node estimate is 65-100 ms with 8 tracks, and Chrome ran the curve faster than node. If it fails, compute `lineEdits` in the pointer-up task and commit in the next one.
- The first draw of a swapped segment (27-47 MB across its levels). If it fails, add its chunks over several frames with a draw range of 0, then swap.
