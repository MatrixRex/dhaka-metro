# Phase 5: island stations and Agargaon

Planned 2026-12-28.

Read-only check: I ran no tests, builds or bakes. Every path below is under the root `E:\Nazmul\02 Personal\Random\dhaka-metro\`. Line numbers are at commit `4b765d2`.

**Goal**: Make island stations with editable split approaches real in the World Map, write Agargaon into the map data, keep the baked game on side platforms, and delete the demo.

**Approach**:
- The spread becomes station data (`split`), and one pure function derives it. The planner, the running tracks, the 2D map and the surroundings all read that function, so they cannot disagree.
- The two running tracks become real curves wherever a spread exists. Joins, snapping and links then keep a constant offset of 0 from their parent.
- Without an island, every plan key, geometry and bake stays byte-identical.
- One pure module, `forGame`, holds the whole "game stays side" override, so phase 6 only has to delete it.

## Steps

Steps 1-8 must leave `npm run map:check` clean, because the map data has no island yet.

### A. Data and line

1. **Types, format, checks**
   - `src/worldmap/types.ts:296` `MetroStation`: add `split?: { north?: Split; south?: Split }`, with `Split` as a type import from `src/metro/spread.ts`. Add `METRO_LIMITS.approach = [65, 250]` and `METRO_LIMITS.apart = [0, 400]`.
   - `src/worldmap/format.ts:93` (`metro-stations` writer): write `split` after `model`, only when set. Leave the unused `north`/`south` arrays alone, so the other 15 lines stay identical.
   - `src/metro/check.ts:124`: error if a split value is not finite or `length <= 0`.
   - `src/metro/check.ts:197-201`: use the station's kind in `dimsFor`. Replace the "not built yet" text with "island: built in the World Map; the game gets side platforms until phase 6".
   - New warnings: value outside the limits, approach running into the neighbouring station, side missing on a station that is not the line's first or last, `island` together with `model`.

2. **Station record and spreads**
   - `src/route.ts:9` `Station`: add `kind?: 'island'` and `split?`.
   - `src/metro/line.ts:147` `lineData`: write `kind` and `split` only when the station is an island without a `model`. Data on a side station stays in the map file but has no effect.
   - New `src/metro/running.ts`:
     - `spreadsOf(stations): Spread[]` in chainage, with the centre at `at - 60` and ends at ± `length / 2`. A missing side means "apart to the line's end" only at the first or last station. Elsewhere it means `{length: 90, apart: 60}`; otherwise the spread would run through every other station.
     - `runningParent(line, k)` returns `{curve: line.running[k], u0: 0}`, or today's `{curve: line, u0: ±OFFSET}`.
   - `src/metro/line.ts` `trackCurve`: move its offset-and-resample part into `offsetCurve(centre, uAt)`, and have `trackCurve` call it. Its output must not change.
   - `tools/studio/worldmap/store.ts:297` (`applyLine` key): add `s.kind` and `s.split`.

3. **Game override**
   - New `src/metro/game-layers.ts`: `forGame(layers) → {stations, tracks, links, left: string[]}`. It makes islands `side` and drops their `split`.
   - It also leaves out drawn tracks and links that lie on a spread deck, plus anything joined to them. Otherwise the third track would sit between game tracks at ±2.15 m.
   - Use it in `scripts/map/bake-line.mjs:23`, `scripts/map/bake.mjs:149-169` (plan and `yardModule`) and `scripts/map/compare-metro.mjs:28`. Print one warning per station and per item left out.
   - Pillars bake as drawn.
   - Check whether `src/worldmap/mapdata.test.ts` and `src/worldmap/viaduct.test.ts` compare map data with baked files. If so, pass them through `forGame` too.

### B. Building it

4. **Station size users**
   - `src/stationsite.ts:11-17`: `siteOf` returns the station's kind (`side` when it has a `model`). `dimsOf` passes it to `dimsFor`. `halfOf` gives `DIMS.half` (11) for an island and keeps 10.65 and 17.5 for the others.
   - `src/stationgen/entrance-shape.ts:38` `snapAlong`: add a kind parameter, and pass it from its callers (including `src/metro/station-edit.ts`).
   - `src/worldmap/layout.ts` `clearance`: use `halfOf` for islands as well as for `model`.
   - `tools/studio/worldmap/metro-edit.ts:168`, `metro-draw.ts:140` and `station-handles.ts:110`: use the kind.
   - `src/stationmeshes.ts` needs no change; it already passes `site.kind` on.

5. **Planner, `src/viaductgen/plan.ts`**
   - `layLine` (~262): compute `spreadsOf(stations)`. Give each segment its local `spreads`, only those that reach it, and omit the field when empty.
   - Carry `spreads` through `ViaductSegmentPlan`, `segmentKey` (40), `layoutKey` (315), `piecesOf` (316), `piecesFor` (319) and `planSegment`. Do the same in `SegmentWire`/`wireOf` (`src/viaductgen/build-parts.ts:~140`) and `deckOf` (`src/viaductgen/game.ts:55`). Append only when present.
   - `layPieces` (199): for a bay that is not branched, try `spreadPiece(a, b, spreads, {...base, ohe})` first. Pass spreads to `girdersOf` (243) and `branchLayout`.
   - `src/metro/tracks.ts:350` `branchLayout`: add a `spreads` parameter in place of `halfAt([], s)`.
   - `placeBranches` (145): clear when `|u| >= CLEAR + halfAt(s) - TRACK`. `placeLinks` (178): use `±halfAt(s)`.
   - `marker` (297): pass the station's kind.
   - Report, never change: a heavy pillar inside a spread, and a pier or L pillar where the half spacing is over 3.4 m.
   - `frameAtArc` (`tools/studio/worldmap/metro-edit.ts:395`) needs no change. It plans through `planLine6`, so it picks up the wide girders.

6. **Joins on the running tracks**
   - `src/metro/yard-edit.ts:27`: `lineCurve(points, spans, stations = [])`. With no island it returns the same object as today. Otherwise it returns a cached curve with `running: [Sampled, Sampled]`, using half spacing by chainage.
   - `src/metro/plan-input.ts:31`: keep the last two geometries instead of one, so a drag does not rebuild the curve at every step.
   - Pass stations at each caller: `store.ts:225` (`lineWith`, including station edits), `src/scenery.ts:447`, `tools/studio/world3d/viaduct-build.worker.ts:81`, `bake.mjs:151`.
   - `PortStation` (`src/metro/ports.ts:12`): add `kind?` and `split?`.
   - Use `runningParent` at `src/metro/yard.ts:604,623`, `yard-edit.ts:58-59,130,190` and `src/metro/link-edit.ts:18`.
   - `yard.ts:706` `joinGeometry`: add an optional centre curve. For joins to 0 or 1, project on it and recompute `toe` and `u0` there. `src/metro/branch-input.ts:14` passes `g.centre`.
   - Apply the clear distance from step 5 in `branch-input.ts:22` and in `holdLevel` (`yard.ts:537`).
   - `followTracks`: the joined end follows its running track. Other points near the line follow the **centre** curve, so changing a split does not drag them sideways.

7. **Tracks that stay on the deck**
   - Problem today: such a track is run on to the next pillar. If that is over 8 m past its end, `src/viaductgen/yard-handover.ts:58` skips it and the yard draws it a second time. A track joined to the line at both ends is emitted twice.
   - Add `stop?: 'buffer' | 0 | 1` to `PlanTrack` and `Branch`. `branchTracks` sets it when the track never gets clear of the deck, and emits that track once.
   - `placeBranches`: with `stop`, the branch ends at its last place, not at a pillar.
   - `branchLayout`: `'buffer'` sets the laid track's buffer end, which `trackwork.ts:178` already draws. `0` or `1` adds the second turnout.
   - `handovers`: with `stop`, the whole track is the viaduct's, with no seam.
   - `build-parts.ts:~93,127`: also draw `trackWires` for tracks with `stop`.

8. **Surroundings**
   - Add `deckHalfAt(s)` to `src/placement.ts`; it equals `DECK_HALF` without a spread.
   - Use it at `placement.ts:234`, `src/buildingspec.ts:145`, `src/treeplan.ts:79` and `src/traffic/sight.ts:74`, and check the fixed width in `src/shadowproxy.ts:88`.

### C. Editing

9. **Properties, `tools/studio/worldmap/properties.ts:1108` `addStation`** (hidden when the station has a `model`)
   - Platform: Side / Island. Switching to Island writes `{90, 60}` on both sides if `split` is empty. Switching back keeps `split`.
   - For each end: approach length and tracks-apart length. "Stay apart to the line's end" appears only at a terminus.
   - Read-out per end: least radius (`minRadius`, combined with the line's own curve) and speed, `min(80, floor(sqrt(R) * 3.6 / 5) * 5)` km/h.
   - No pillar is retyped automatically.

10. **Handles and 2D**
    - `metro-edit.ts:263`: `StationHandle` gains `'north' | 'south'`. `stationHandles` puts them at centre ± (length/2 + apart + approach length), on islands only.
    - Add `planApproach(store, id, side, length)`, rounded to 1 m and clamped to the limits. Wire it in `select-tool.ts:783, 1085, 1280, 1692` and `station-handles.ts:85` (plus the hint text). One undo step on release.
    - `metro-draw.ts:~93-110`: draw tracks at `±halfAt`, and the deck as edge paths instead of a constant-width stroke. During an approach drag redraw only that stretch.
    - `metro-ghost.ts:68` and `metro-edit.ts` `spanAt`/`spanLines` (~130-146): follow the spread.

11. **Demo gaps to carry over**
    - `properties.ts:1061` `addMetro`: type for several selected pillars, in one undo step. Add `metro.types(ids, type)`, reusing `frameAtArc`.
    - `addPillar`: add and remove a middle leg.
    - `addSpan`: pier style, street or plain.
    - Station read-out: line bend in degrees and least radius.

### D. Agargaon

12. **Write the layout** (only after the user has saved and closed the World Map)
    - Use a throwaway script in the scratchpad, bundled with esbuild as `src/viaductgen/plan.test.ts:22` does. Write through `formatLayer`.
    - `st9`: `kind: "island"`, `split: {north: {length: 90, apart: 60}, south: {length: 160, apart: 350}}`. Length stays 183.
    - Places below are metres south of the station centre, and u is metres right of the line centre.
    - `mt1`: starts joined to track 0 (`dir: 1`) at +100, then points at u 0 at +170, +200, +215 and +435, with no end join (buffer).
    - `ml3`: crossover from track 1 to `mt1`, toe at +130, `dir: 1`. Set `nextId` to 2 for tracks and 4 for links.
    - The demo's curve was not a B-spline. Check that `mt1` is at least 190 m in radius with no yard warnings, and shift the +170 to +215 points if needed.
    - Pillars to portal, with legs from the planner over the real roads: `pl284`-`pl289` and `pl293`-`pl301` (15). `pl290`-`pl292` are already portals. `pl283` and `pl302` stay piers.
    - Run `npm run map:bake`. Expected diff: pillar entries in `src/metro/pillars.data.ts` only. If any other baked file changes, stop and report.

### E. Delete the demo

13. **Move first.** Nothing needs to move to `src/` as a file. `spread.ts`, `tracks.ts`, `turnout.ts` and `spread-pieces.ts` are already there, and steps 1, 9 and 10 carry over the limits, defaults and formulas.
    - `tools/viaduct-preview/crossovercheck.ts:18-19,167,230` imports the demo's `derive` and `LAYOUTS`. Replace them with its own Agargaon fixture on `branchLayout` with spreads.
    - Record its current failures before changing it. NOTES lists 18, all in the demo layouts. Any that remain in the new fixture are now real geometry: fix or report them.

14. **Delete**
    - `tools/studio/metro-demo/`, all 8 files: `build.worker.ts`, `edit.ts`, `model.ts`, `pieces.ts`, `pieces.test.ts`, `plan2d.ts`, `scene3d.ts`, `tool.ts`
    - `tools/studio/adapters/metro-edit.ts`
    - `tools/studio/verify-metro-demo.mjs` and `tools/studio/verify-metro-tracks.mjs`
    - `tools/studio/main.ts:82-89` (registry entry), and `'metro-edit'` in lines 882 and 884
    - The `pieces.test.ts` entry in `package.json:5`
    - In `src/metro/tracks.ts`: `placeTracks`, `ExtraTrack`, and the types and `tracks.test.ts` cases only they use. Grep each first. Keep `branchLayout`, `branchCurve`, `girdersOf`, `groupEdges`, `CLEAR`, `MIN_JOIN`, `MIN_CENTRES` and `EDGE`.
    - **Keep** `tools/studio/worldmap/metro-edit.ts` (the World Map's own file) and the `.wm-edit-bar` / `.wm-split-*` CSS, which the World Map uses.

15. **Docs**: update `Docs/Systems/studio-editor.md`, and in `Docs/Features/metro-editing/` the MERGE-PLAN status and NOTES (measurements, commands that no longer exist).

### Demo features still missing after this phase

- Choosing deck or single girder per track point
- Dragging a station sideways together with the line
- Warning for haunched bays under 40 m
- Bay and mast counts per span
- Portal leg "back to automatic"

Already decided to drop: quadratic curve, presets and train slider.

## Constraints

- Drawn data is truth: warnings only, no automatic retyping, no one-time buttons, ids never reused.
- Do not resize side stations, and do not make Uttara North an `island`. It is already built through `model: "uttara"`.
- Never put the spread into `line6`'s samples.
- New fields appear in keys, wires and files only when set.
- Station lamps and passengers assume side platforms. Leave them for phase 6.
- Keep the user's uncommitted `src/main.ts`, `src/sky.ts`, `src/reflections/sky-test.ts` and the untracked `shots/*` out of the commit. One commit for the phase, no push.
- After edits, check the modules served by the running Studio server; it can hold a half-written file.

## Verification

- `npx tsc --noEmit`, `npm test`, `npx vite build`, `npm run map:check`, `node tools/viaduct-preview/crossovercheck.mjs`
- **Before step 12:** `npm run map:bake` leaves no diff, and `planKey` for the real line is unchanged.
- **New tests**, added to the list in `package.json`:
  - `split` format round trip, and unchanged text without it
  - `spreadsOf`, including a missing side mid-line and at a terminus
  - `forGame`
  - rails continuous within 5 cm at station ends and bay joints
  - `lineCurve` returns the same object without islands
  - changing a split leaves free track points in place
  - an on-deck buffer track is drawn once; a track joined at both ends has two turnouts
- **Existing scripts** in `tools/studio/`: `verify-map-tracks.mjs`, `verify-map-links.mjs`, `verify-viaduct3d.mjs`, `verify-live3d.mjs`, `verify-map-edit-time.mjs`, `verify-edit-groups.mjs`
- **New `tools/studio/verify-map-island.mjs`**, with saving intercepted: set island, drag both approaches in 2D and 3D, undo, snap a track end to a spread track, slide the station.
- **By eye at Agargaon:** close, street level, far, against the sky, low sun, moving. Record triangles, draw calls and edit time in NOTES.
- **In the game:** Agargaon still has side platforms, trains stop correctly, and there is no third track.

## Open questions

1. **Turn the 15 piers under the split approaches into portal frames?** Default: yes. A single middle pier does not suit two girders 14 m apart.
2. **Accept those frames in the game before phase 6?** They would stand under the still-narrow deck. Default: yes, baked as drawn.
3. **Agargaon's width:** the island kit is 22 m across the structure; your figure is 25 m. Default: keep 22 m now and widen it in the later station work.
4. **Third track:** end at a buffer stop 435 m south of the station centre, or join back to the line? Default: buffer stop. The lengths are the demo's photo estimates and can be dragged afterwards.
5. **Overhead wires over the third track?** Default: yes.
6. **Are the carried-over items in step 11 the right ones?** Default: yes, and the missing features listed above are dropped.
