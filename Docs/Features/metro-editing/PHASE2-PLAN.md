# Phase 2: crossovers and scissors

Planned 2026-12-28.

- **Goal**: Add crossovers and scissors to the World Map as their own drawn features, with a clear preview and an adjustable length. The two existing scissors (st1, st11) move onto the same data.

- **Approach**:
  - Add a new layer, `metroLinks`. Each link is one feature: a world-space toe on one track, the other track, a direction and an optional length. This fits phase 1's free-drawn tracks; `span/along/u` does not.
  - Phase 1's track joined at both ends is not reused. Between tracks 0 and 1, `branchTracks` would emit it twice, and a scissors has to be one object to select, resize and delete.
  - A link that touches the running line is drawn by the viaduct planner. A link between two drawn tracks is drawn by the yard. Both use one shared turnout shape.
  - The planner gets only plain numbers, so phase 4's worker takes links unchanged.

**Data format**: `mapdata/metro-links.json`, layer `metro-links`, id prefix `ml`.

```ts
MetroLink = { id: string; kind: 'crossover' | 'scissors'; from: 0 | 1 | string; to: 0 | 1 | string;
  x: number; z: number;   // toe on `from`, 0.01 m
  dir: 1 | -1;            // way it runs along `from`
  length?: number }       // toe to toe, 20-300 m; absent = standard 1:9 (59.7 m on the line)
```

A scissors is the crossover plus its mirror between the same two places.

## Steps

Line numbers are from commit `66433c3`, and phase 4 may have moved them, so find symbols by name. Paths are relative to `E:\Nazmul\02 Personal\Random\dhaka-metro\`.

**A. Data layer**

1. `src/worldmap/types.ts:315-365`: add `MetroLink`, `LINK_LIMITS = { length: [20, 300] }`, `Layers.metroLinks` and its `LAYERS` entry.
2. Follow every place that handles `metroTracks` and add `metroLinks`:
   - `src/worldmap/format.ts:93`: writer; omit `length` when absent.
   - `src/worldmap/validate.ts:245`: errors only for malformed values.
   - `src/worldmap/spatial.ts:111-128, 196, 403`: box and pick. A link has no `line`, so pass its laid route in the way `opts.trackLine` does.
   - `mapdata/metro-links.json`: new and empty, in the same shape as `metro-tracks.json`.
   - `mapdata/README.md:26`.

**B. Shape and laying (pure)**

3. `src/metro/turnout.ts`: add `linkLead(D, length?)`.
   - No length: `lead(D, 9, 190)`.
   - Length at or above the R 190 minimum: the angle solve now inside `crossover()` in `src/metro/yard.ts:193-262`. Move it here and call it from there; phase 1 results must not change.
   - Shorter: an S-curve with `R = (L² + D²) / (4D)`. Return the radius so callers can warn. Never refuse for length.
4. `src/metro/yard.ts:429`: `layYard(features, prev, line, quiet, links = [])`.
   - `Yard` gains `links: Map<string, LaidLink>`. `LaidLink` holds one or two routes (`ml1`, `ml1:b`) as sampled curves, plus toe, far, D, length, standard length and faults.
   - Where the separation varies, scale the offset by `apart(x)` as `crossover()` does.
   - Reuse unchanged links, and still return `prev` itself when nothing changed.
   - Keep links out of `yard.tracks`, so `warningsOf`, `joinGeometry` and `branchTracks` do not see them.
   - Faults: track missing, tracks not side by side, curve under 190 m, runs past a track's end, overlaps another turnout.
5. New `src/metro/link-edit.ts`:
   - `linkAt(yard, line, point, kind)`: nearest track plus its neighbour on the pointer's side, as `planCross` does in `tools/studio/metro-demo/tool.ts:110-157`.
   - `slideLink`, `resizeLink`, `flipLink`.
   - `followLinks(links, trackEdits, before, after)`: keeps the toe's arc place, using the "stays" logic in `src/metro/yard-edit.ts:199-203`. Returns `after: null` for links whose track is deleted.

**C. Planner (links touching track 0 or 1)**

6. `src/metro/plan-input.ts:10-20`: add `PlanLink = { id, kind, from, to, s0, s1 }` with `s0 < s1`, normalised for `dir`, rounded to 0.02 m. Add `MetroPlanInput.links?`, omitted when empty.
7. `src/metro/branch-input.ts`: add `planLinks(yard, g)`, returning the links with at least one end on 0 or 1.
8. `src/metro/tracks.ts:348-383`: `branchLayout(branches, length, clip, links = [])`.
   - Per route, add a `LaidTrack` with `link: { from, to }`, two switches (dir 1 at `s0`, dir -1 at `s1` with opposite sigma), one join and one zone. Model: `placeTracks`, lines 232-278.
9. `src/viaductgen/plan.ts`:
   - Add `placeLinks` beside `placeBranches` (130). A link in a station, past the viaduct's end, or on a track whose branch deck stops short raises an issue with the link's id and is not built.
   - In `layPieces` (169), bays a link touches become `deck` pieces through `branched` (184). For links between 0 and 1, set the new `DeckPiece.gantry: true` and default `ohe` to `'portal'`.
   - Raise an issue for a heavy pillar inside a link, because the haunch is lost.
   - Drop the scissors refusal in `placeBranches` (153).
   - Carry `links` through `ViaductSegmentPlan`, `segmentKey` (37), `layoutKey` (298), `piecesOf` (299) and `planSegment` (302). Add nothing to the keys when a segment has no links.
10. `src/viaductgen/types.ts:~172`, `layout.ts:402,424,458` and `ohe.ts:521-628`: `DeckPiece.gantry?`. Gantry bays get masts at most 15 m apart, drawn with `gantryMast` and `dropRegistration`, and registrations for the link wires taken from the layout.
11. `src/viaductgen/game.ts`:
    - `deckOf` (68) includes links.
    - `segmentContexts` (110) draws link wires. Restrict `trackWires` to tracks with `.link`, so branches still get none.
    - Draw the equipment once per link between 0 and 1.
12. `src/viaductgen/crossover.ts:1120`: export `equipment`, taking `{ switches, xa, xb, x0, x1 }` and an anchor chainage instead of `Placed` and the full plan. The existing `crossover()` calls it with the same values. Keep `CrossoverPiece`: `tools/studio/adapters/viaduct.ts:532` and `tools/viaduct-preview` use it.

**D. Yard (links between two drawn tracks)**

13. `src/viaductgen/yard-build.ts:244` (`planYard`):
    - Build a render copy of the yard with link routes added as tracks. Use the same object when there are none.
    - Feed their joins to `clustersOf` (90), so a scissors becomes one cluster and `railPlan` draws the diamond.
    - `planDecks` must put routes on their parents' deck: include them in the turnout zone's `tracks`, never as owners.
    - A link overlapping a `gone` interval from `yard-handover.ts` is warned about and not built.
    - Check `limits()` (352) for bed slivers and z-fighting at the diamond.

**E. Store, bake, game**

14. `tools/studio/worldmap/store.ts:224-245, 335-350, 476-484`:
    - `follow` also returns `followLinks` edits, in the same undo step.
    - Bump `trackRev` and revalidate links on track, line or link edits.
    - `shownTracks` also returns links.
15. `tools/studio/worldmap/metro-edit.ts:40-75`: `yardOf` passes links and counts link previews as "shown". `planInput` must not return early when there are links but no tracks.
16. Bake and load:
    - `scripts/map/bake.mjs:148-168` and `src/worldmap/pack.ts:272-289`: write `links` in the plan module, and `yardLinks` in `src/metro/yard.data.ts`.
    - `src/scenery.ts:374-376`: pass `yardLinks` to `layYard`.
    - `tools/studio/world3d/world.ts:95-109` (`rereadBaked`): delete `metroPlanData.links` and refill `yardLinks`.
    - `tools/studio/worldmap/viaduct-check.ts:77`: map prefix `ml` to the layer.

**F. World Map tool and editing**

17. New `tools/studio/worldmap/link-tool.ts`: one factory, two tools, `crossover` and `scissors`. Register them where the track tool is, and in the Metro group (`toolbox.ts:62`). Suggested keys are `J` and `U`; grep that they are unused.
    - **Hover:** light up only the two tracks to be joined, with one ghost of exactly what a click adds. Label at the pointer: "Click to add a scissors: southbound and northbound, 60 m".
    - **Problem:** amber ghost with the reason; the click still works.
    - **Nothing to add:** no ghost, and "Move over two tracks side by side".
    - **Click** adds at standard length. **Press and drag** sets the length, and dragging back flips the direction. **Esc** leaves.
    - **After adding:** the link is selected and Select returns, with "Scissors added. Ctrl+Z undoes it." Shift-click stays in the tool.
18. `tools/studio/worldmap/select-tool.ts`: pick, name, delete, and a `link` drag kind modelled on `station` (press 905, preview 1064, commit 1230, dots 1648). The middle handle slides and the end handles set the length. Exclude links from `startMove`.
19. New `tools/studio/worldmap/link-handles.ts`, modelled on `station-handles.ts`: the same handles in 3D plus an overlay line. Register it in `split-view.ts:658-671`. While dragging, only the 2D drawing and the overlay move; the build runs on release.
20. `tools/studio/worldmap/properties.ts` (KIND 235, `infoText` 439, near 959, subscriptions 1236/1250): type, length m, "Standard length (1:9)", flip direction, warnings.
21. Display and housekeeping:
    - `metro-draw.ts:39,317`: links in their own colour with a short label. Existing scissors are not drawn in 2D today.
    - `layers.ts:46,79,111,142,165`, `legend.ts:69`, `palette.ts:41`, `edit-groups.ts:23`, `split-view.ts:334-355,551,616,712`, `adapters/worldmap.ts:58,73,76,125,272`.
    - `clipboard.ts:13`: links are not copied.
    - `track-tool.ts`: when both ends of a two-click track lie on side-by-side tracks, hint "Use Crossover (J) for this".

**G. Conversion, once, in the same change**

22. The user saves and closes the World Map first. Then edit the files with a throwaway scratchpad script:
    - Remove the crossover entries from `south` of st1 and st11 in `mapdata/metro-stations.json`.
    - Add `ml1` and `ml2`: `scissors`, from 0 to 1, `dir: 1`, no `length`. Toes go at chainage about 715.14 and 13445.07, which keeps today's centres of 744.99 and 13474.92. Convert to x, z on track 0 (u = -2.15). Set `nextId` to 3.
23. Remove the old form:
    - `MetroApproach`'s crossover variant (`types.ts:292`), `format.ts:61`, `check.ts:100-103`, and `gapped` in `station-edit.ts:50-59`.
    - `PlanCrossover`, `CROSSOVER_SPAN` and `crossovers` in `plan-input.ts`, `pack.ts:280`, `plan.ts:64-70,171-216` and `metro-edit.ts:377`.
    - Then run `npm run map:bake`.

**H. Docs**

24. Update `Docs/Systems/studio-editor.md` (139, 161, 318-328), `MERGE-PLAN.md` and `NOTES.md`.

## Constraints

- Warnings only: a faulty link stays in the data. No clean-up or conversion buttons. Ids are never reused.
- With no links on a segment, its key and geometry stay identical. Only the two scissors segments may change.
- Never send a `TrackLayout` to the worker; it holds functions.
- Studio adapters only, no standalone HTML. Follow the geometry and LOD rules in `AGENTS.md`.
- Do not touch the user's `src/main.ts`, `src/sky.ts`, `src/reflections/sky-test.ts` or the untracked `shots/`.
- Steps 22 and 23 land together, or the scissors vanish or double.
- After edits, check that the running Studio server is not serving a half-written module.
- Leave committing to the lead; no push.

## Verification

1. **New or extended tests.** List new files in `package.json:5`.
   - `yard.test.ts`: standard, 45, 60 and 120 m; scissors mirror; `prev` identity; phase 1 crossovers unchanged.
   - `link-edit.test.ts`: slide, resize, flip, follow, delete with track.
   - `branch.test.ts`: converted toes within 0.05 m of the old ones; only that segment's key changes; refusal in a station; mast gap at most 15 m; triangles per LOD against the old crossover piece.
2. **Update existing tests:** `plan.test.ts:77`, `branch.test.ts:59,117`, `format.test.ts:51`, `station-edit.test.ts:69`, `edit-groups.test.ts`.
3. **Commands:** `npx tsc --noEmit`, `npm test`, `npx vite build`, `npm run map:bake`, `npm run map:check`, and `node tools/viaduct-preview/crossovercheck.mjs` with links added to `crossovercheck.ts`.
4. **New `tools/studio/verify-map-links.mjs`,** built like `verify-map-tracks.mjs` with the save intercepted: hover text, click, drag length, flip, undo, handles in 2D and 3D, Properties, deleting a track with its link, and a scissors between two drawn tracks. Rerun `verify-map-tracks`, `verify-live3d`, `verify-viaduct3d` and `verify-edit-groups`.
5. **Look closely.** Before and after shots of both scissors, near, mid, far and at low sun: diamond, bed, gantries, wires, signals, cabinet. Record triangles, draw calls and edit-to-view time in `NOTES.md`.

## Open questions

1. The two existing scissors would stand on separate girders between pillars instead of one continuous girder. **Default: accept, and compare the shots.**
2. Should every crossover between the two running tracks get signals, the 40 board and the cabinet automatically? **Default: yes.**
3. Should deleting a track also delete its crossovers, in the same undo step? **Default: yes.**
4. Crossovers between drawn yard tracks would have no overhead wires, like the tracks themselves. **Default: accept for now.**
