# Phase 3: the real Uttara North

Planned 2026-12-28.

**Goal**: Make Uttara North in the World Map and the game the 35 m, four-track `src/stationgen/uttara.ts` station, with merged meshes, LOD0 bevel, working LOD1/LOD2 and track joins at its ends.

**Approach**: Add an optional `model: 'uttara'` to the station data. Every fixed-size user then asks the station for its size, so stations without the field stay byte-identical. Both the World Map 3D view and the game build through `buildKitStation`, which bends stations vertex by vertex, so neither can use `copies`. `copies: true` stays in the Stations tool only. The outer service lines become "station ports" that drawn tracks snap to without a turnout.

I planned this from reading the code and read-only checks of the map data. I ran no tests, builds or bakes. Phase 4 lands first, so re-check line numbers before editing. If phase 4 moved station building or bending into a worker, make steps 3-4 there.

Paths below are relative to `E:\Nazmul\02 Personal\Random\dhaka-metro\`.

**Steps**

0. **Baseline, before any change.** Add `tools/train/benchmark-station.mjs`, following the Playwright pattern in `tools/train/benchmark.mjs` (`/?hour=14&timespeed=0`, wait for `#load` to detach).
   - Use fixed world poses, not poses derived from the station: platform, street at about 60 m, 200 m, 600 m, and a run south from Uttara North.
   - Run each quality level, day and night. Record `metroPerf` p50/p95 frame, CPU, draws, triangles, programs, load time, the `stations` mark and JS heap.
   - Separately record the World Map 3D build time and the rebuild time after a station edit.

1. **Data field `model?: 'uttara'`.** With no data using it, bakes must stay byte-identical.
   - Add it to `MetroStation` (`src/worldmap/types.ts:297`) and `Station` (`src/route.ts`).
   - Write it only when set in `lineData` (`src/metro/line.ts`) and in the `metro-stations` writer (`src/worldmap/format.ts`).
   - Validate the value in `src/metro/check.ts`.
   - Add `s.model` to the `applyLine` key (`tools/studio/worldmap/store.ts:265`), otherwise a model change goes unnoticed.

2. **Per-station size.**
   - `src/stationgen/types.ts`: add `StationModel`, `DIMS_UTTARA` and `dimsFor(kind, length?, model?)`, with an even bay count for uttara. Make `uttaraSpec` use it. Derive `DOORWAYS` in `uttara.ts` from the bay (±0.5 and ±6.5 bays).
   - `src/stationsite.ts:11-16,50-90`: put `model` in `Site` and pass it through `dimsOf`. Add `halfOf(st)` (10.65, or 17.5 for uttara), `stationHalfAt(s)` and a pure `stationFootprints(st)`.
   - Uttara footprints are 1.3 x 1.4 columns at u ±16.2 on every frame, and 1.4 x 1.4 at u 0 on even frames.
   - `stationHeadroom` uses `halfOf`, and `Math.floor(yEave - yGround)` in place of 22.
   - Then update every fixed-size user:

   | File | Change |
   |---|---|
   | `src/roads/chunks.ts:36-62`, `src/worldmap/pillars.ts:18-33` | Use `stationFootprints`, keeping today's order and numbers for other stations |
   | `src/placement.ts:3,9,234`, `src/buildingspec.ts:144`, `src/scenery.test.ts:162` | `stationHalfAt(s)` |
   | `src/worldmap/layout.ts:14` (`STATION_REACH`), `src/worldmap/site.ts:64` | Size per station |
   | `src/worldmap/wallfill.ts:52,275,336` | Its own `STATION_HALF = 26` becomes per station, covering the entrances |
   | `src/stationgen/entrance-shape.ts` (`snapAlong`), `src/metro/station-edit.ts:57` | Optional model argument |
   | `src/metro/check.ts:167,171` | Model dimensions; warn when an entrance overlaps the box |
   | `src/viaductgen/types.ts` (`StationPiece`), `plan.ts` (`marker`), `layout.ts:354` | Optional `half`, written only for uttara so other plan keys do not change |

3. **Geometry needed for merged bevel.**
   - `src/stationgen/materials.ts:471-489`: `withAtlas` must also return `surfaceBevel`, in the record type too. Without it the game gets no bevel.
   - `slabs()` in `src/stations.ts` and `slice()` in `src/stationbend.ts`: keep each attribute's array type and `normalized` flag, rounding integers. Today both turn the Int8 `aBevelA` into raw floats, which breaks the bevel.
   - `src/stationgen/instancing.ts`: make `surfaceMeshes` yield between the bake, the masters and the merge, so it is not one long block.

4. **Build it in `buildKitStation` (`src/stations.ts`).**
   - For the model, use `uttaraSpec` with `{ ground: false, approach: false, concourse: false }`, the map entrances, and no `copies`. Skip the `roofType`/`roofEdge` overrides.
   - `uttaraSteps` ignores `opts.lods` and builds one level per call, so call it once each for LOD0, LOD1 and LOD2.
   - Slab LOD0 only. Accept `surfaceBevel` wherever the code tests `mesh.material === rec.surface` (slabs, layer 7). Bend each level once.
   - Register two `LodController` items, class `large`, with the same bounds:
     - `shell`: LOD0 roof, facade, structure and entrances; then `uttara_LOD1`; then `uttara_LOD2`. All get `userData.noSpot`.
     - `inside`: LOD0 platform, circulation and concourse; then two empty groups.
   - Two items are needed because the spot-light pass in `src/lights.ts` (about 110-140) reads `noSpot` only on the station and its direct children.
   - Leave `src/nightlight.ts`, `LAMP_ROW`, `src/post.ts`, `src/pantograph.ts`, the passengers and `src/world.ts:364` alone. I checked that they fit.

5. **World Map tools (`tools/studio/worldmap/`).**
   - `metro-draw.ts:133-153`: uttara platforms, plus service lines at ±13.5.
   - `metro-edit.ts:137-151,159-235`: per-station half and dimensions; new entrances start clear of the box, and `clampOut` keeps them clear.
   - `metro-ghost.ts:91` and `station-handles.ts:110,115`: per-station size.
   - `properties.ts:1078-1112`: hide the roof choices for uttara and show the model read-only.

6. **Service lines at the station ends.**
   - Extend `TrackJoin` (`src/worldmap/types.ts`) with `{ to: 'stN', dir: 1 | -1, side: -1 | 1 }`. `dir` is the station end (+1 is with chainage) and `side` is the service line.
   - The port sits at `stationArc ± (length / 2 + 0.2)`, u = side x 13.5, tangent to and level with the line. It makes no turnout.
   - `src/metro/yard.ts` (`layYard`, `layTrack`): accept a ports map and fix the end tangent. Keep ports in a separate `ports` list on `YardTrack`, never in `leads`, because `clustersOf`, `handovers` and `branch-input.ts` treat leads as turnouts.
   - `src/metro/yard-edit.ts` (`snapTrack`, `rejoin`, `followTracks`): snap to ports. Moving the line or station carries the joined end in the same undo step.
   - Pass ports from every `layYard` caller: `src/scenery.ts:376`, `scripts/map/bake.mjs:151`, `metro-edit.ts:48`, `track-tool.ts:32,48`, `store.ts:222-236`. Also handle a port in `track-tool.ts:43,71,111` (join creation and labels).
   - `src/worldmap/validate.ts:361` and the `join` writer in `format.ts`: allow and write `side`.
   - `src/worldmap/pack.ts:289` (`yardModule`): bake the port inputs only when a track uses one.
   - `tools/studio/world3d/world.ts:108` refreshes `yardData` but not `yardLine`. Refresh `yardLine` and the port data there too.
   - `src/viaductgen/yard-build.ts:534`: count a port as joined, so no buffer stop is built. `yard-bays.ts`: put a deck joint at the port, with no pier.
   - Draw a `bufferStop` (`src/viaductgen/trackwork.ts:104`) at each port no track uses.
   - The running lines at ±2.15 need no change. A drawn track can leave a port and join the main line further out with an ordinary turnout.

7. **Tests.** Add any new test file to the `test` script in `package.json`. Cover:
   - Uttara dimensions, half, footprints and headroom
   - `aBevelA` surviving `slabs` and the bend
   - `model` and `side` format round trips
   - ports: tangent, level, following, and no turnout
   - `src/worldmap/pillars.test.ts`: its `|u| < 12` limit must become per station, since Uttara's columns are at 16.2

8. **Write the data**, only after the user confirms the World Map is saved and closed and has answered questions 1 and 2.
   - In `mapdata/metro-stations.json`, give `st1` `model: "uttara"` and the agreed entrance distances.
   - Run `npm run map:bake`. With no tracks drawn, only `src/route/line6.data.ts` should change. Stop and report if anything else does.

9. **Measure, document, commit.**
   - Repeat step 0 exactly, with bevel on and off.
   - Put both sets of numbers in `Docs/Features/metro-editing/NOTES.md` and remove its statement that Uttara North is unused.
   - Update the `MERGE-PLAN.md` status, `Docs/Systems/bevel-shader.md` and `Docs/Systems/stations-and-scenery.md`.
   - Make one commit and do not push.

**Constraints**
- Do not move the metro line, which is 25-35 m east of the real one here. Do not resize other stations or design new LODs.
- No one-time buttons, and no new preview pages outside the Studio.
- Leave out of the commit the existing uncommitted work: `src/main.ts`, `src/sky.ts`, `src/reflections/sky-test.ts` and the untracked shots.
- After editing, check that the running Studio server is not serving a half-written module.
- Leave alone `tools/studio/metro-demo/*`, `tools/*-preview*`, `tools/studio/adapters/road.ts` and `scripts/osm/*`.
- Drawn tracks have no overhead wire yet, so service-line wires will stop 3 m past the station.

**Verification**
- `npx tsc --noEmit`, `npm test`, `npx vite build`, `npm run map:check`.
- `node tools/studio/verify-viaduct3d.mjs`, `verify-live3d.mjs` and `verify-map-tracks.mjs` (same folder).
- After steps 1-7 and before step 8, `npm run map:bake` leaves no diff. Other stations' triangle counts and viaduct plan keys match the baseline.
- After step 8, the 25 frames of columns are checked against the baked roads. Today, 54 of this station's pier footprints stand on carriageway. With the new columns I found one, at u -16.2, and a road crossing at the north end frame.
- Look at it in both the World Map and the game: close, street, far, against the sky, low sun, moving, at the 150 m and 500 m switches, and at night with platform lights.
- In the World Map: drag a track end to each of the four ports, move the station, then undo once. The end must follow and return.

**Open questions**
1. **Will you move the line before step 8?** Recommended: yes, together with the roads. The road median matches today's line, so moving only the line puts columns on carriageway. Steps 0-7 do not depend on this. If you wait, entrances are placed for today's line and need checking again later.
2. **Where should the entrances go?** They are at 19.6 m now, which leaves almost no footbridge beside the wider box. The planned 30 m works on the west (A, B), but on the east it lands on the service road.
   - Recommended: A and B at 30, D at 39 and C at 39.5, across that road. C then stands on generated walls `w6937`/`w6938`, which would need refilling.
   - Alternative: keep C and D at about 19.6.
3. **Who draws the service tracks beyond the station?** Recommended: you do, snapping to the ports. Until then the ends have buffer stops.
4. **What if the game gets slower?** The new station has about 417k triangles up close, against about 285k now. Recommended: report the numbers, and turn the bevel off in the game first if needed.
