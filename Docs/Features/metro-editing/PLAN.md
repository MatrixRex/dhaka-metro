# Editable metro infrastructure: plan

Root for every path below: `E:/Nazmul/02 Personal/Random/dhaka-metro`.

## Goal
Make the metro line, its spans, stations and entrances map data that is edited in the World Map with 3D following, starting with an isolated demo editor, and fix the four-across pillars under stations.

## Approach
- **One truth.** The line is a chain of control points for the viaduct centre, evaluated as a clamped uniform B-spline. Spans, stations and entrances hang on it. Chainage is always derived and never stored.
- **Game untouched.** The bake regenerates `src/route/line6.data.ts` in its present shape, so the game keeps reading `line6` as it does now. Everything else keyed by chainage is re-derived in the same bake.
- **Demo first.** It runs on a real 600 m stretch at Shahbagh (the station there turns 13.3 degrees) and reuses the viaduct kit, station kit, station bend and the World Map's 2D view.
- **Alternative not taken.** Points with a bend radius, as roads have, suit a rail alignment well, but you asked for a B-spline.

## Steps

### A. Data model (real system, built from P2 on)
Three new layers in `E:/Nazmul/02 Personal/Random/dhaka-metro/mapdata/`, in canonical one-feature-per-line text.

1. **`metro-points.json`** (prefix `mp`): `{"id","x","z"}` to 0.01 m. These are points of the viaduct centre, not of the southbound track; the bake shifts 2.15 m left for `line6`.
2. **`metro-spans.json`** (prefix `ms`): `{"id","a","b"}`, where a to b is the direction of travel. The spans must form one open chain.
   - Optional fields, absent meaning automatic: `pier` (`pier|portal|heavy|bridge`), `pierStyle` (`plain`), `spacing` (18-56 m, default 30), `ohe` (`portal|none`, default cantilever), `oheSpacing` (default 32 m), `limit` (km/h).
   - A span covers the curve between the Greville places of its two points.
   - A cut adds a point on the control piece, and both halves inherit the attributes.
   - Points and spans are separate features because new features are appended (`src/worldmap/edits.ts:41-55`), so file order cannot carry the chain.
3. **`metro-stations.json`** (prefix `st`): `{"id","en","bn","x","z","length","kind":"side"|"island","roof","edge","lifts","north":[…],"south":[…],"entrances":[…]}`.
   - `x,z` is the station centre on the line. No rotation is stored.
   - `north` / `south` are approach pieces from the station end outward: `{type:"split",length}` or `{type:"crossover",kind,gap,spans}`. These map onto the existing `PieceSpec`s; Tejgaon becomes Farmgate's `south` crossover with `gap` 470.
   - An entrance is `{"id":"A","side":-1|1,"along":m from the centre in travel direction,"out":m from the station centre line (19.6 default),"dir":1|-1,"type":"stair"|"double-stair"|"lift"|"escalator","lifts":n}`. It lives in station space, so it moves and bends with the station. I have taken "elevator" to mean lift.

**Station rule (recommended): the line carries the station.**
- Position is one place along the line and direction is the line's direction there. The kit is bent onto the line as today (`src/stationbend.ts`).
- Move means slide along the line.
- A sideways drag or the rotate handle is a compound line edit: the control points under the station move rigidly with it, in one undo step.
- When the line is edited elsewhere, each station is re-projected to the nearest point and written in the same undo step (the `src/worldmap/follow.ts` pattern).

### B. Conversion and everything keyed by chainage (the main risk)

**Conversion** (`scripts/map/convert-metro.mjs`, run once by the agent):
- Offset the surveyed track 2.15 m right and fit it by adaptive least squares: split the worst interval until it is within tolerance, then remove points that are not needed.
- Checks: every 5 m survey sample within tolerance of the curve, station stop marks moved less than the tolerance, total length change reported.
- Tests it must still satisfy: `src/route.test.ts` (5 m gaps, kinks under 0.12 rad, stations within 30 m) and the return-track pitch test.

**Measured with a throwaway prototype** (1 km windows, 5 m floor between knots), so treat these as a guide:

| Tolerance | Quadratic points | Cubic points | Worst deviation |
|---|---|---|---|
| 0.25 m | about 350 | about 255 | about 0.4-0.5 m |
| 0.5 m | about 260 | about 200 | about 0.7-0.8 m |
| 1 m | about 165 | about 150 | about 1.3 m |

- The 0.25 m and 0.5 m rows overshoot their tolerance in the worst window, so the production fit needs a smaller floor or more points to truly hold it.
- The survey is derived from OpenStreetMap and smoothed (`scripts/osm/build.mjs`), so its kinks cost points.
- The Shahbagh 600 m stretch takes 13 points quadratic (0.60 m worst) or 8 cubic (0.24 m worst) at 0.5 m.
- The prototype is at `C:/Users/matra/AppData/Local/Temp/claude/446aced17dc34822/c36942ea-90e8-4a5c-9fe2-b9c5693e59d2/scratchpad/fit-proto2.mjs` (temporary).

**Rule: s is arc length on the current line, with s = 0 at the first station's stop mark.**

| Keyed by chainage today | Where | After |
|---|---|---|
| Track samples | `src/route/line6.data.ts` (`xz`, `start`, `step`), `src/route.ts:16-37` | Written by new `scripts/map/bake-line.mjs`: spline shifted, resampled every 5 m, 400 m run-in. Same file shape. |
| Station stops `at` | `line6.data.ts:8-25`; `src/sim.ts:4`, `src/stationsite.ts:20-26`, `src/world.ts:85,168,362`, `src/scenery.ts:130-217` | Derived: projection of station `x,z`, plus 60. |
| Speed limits | `line6.data.ts:26`; `src/route.ts:39-48`, `src/sim.ts:47-63`, `src/timetable.ts:14` | Derived from curvature by the rule of `scripts/osm/build.mjs:144-176`; a span's `limit` overrides. |
| Viaduct sections | `mapdata/viaduct-sections.json`, `src/worldmap/viaduct.ts:23-56`, `src/viaductgen/plan.ts:233` | Become span attributes (P3), before the line can move. |
| Crossover places | `src/viaductgen/plan.ts:56-59` (`CROSSOVERS`) | Station `north` / `south` data. |
| Landmark `s`, `dist` | `mapdata/landmarks.json`, `src/worldmap/format.ts:54`, `src/worldmap/pack.ts:155`, `src/editor/nav.ts:102` | Derived at bake with `nearTrack`; dropped from the file. |
| Corridor chunks and origins | `src/worldmap/layout.ts:19-26,133-146`, `src/worldmap/pack.ts:45`, `src/corridor.ts:77`, `src/stream.ts:68` | Derived in the same bake; the whole corridor is repacked. |
| Road chunks, sections table, pillar islands | `src/roads/chunks.ts:18,21,70`, `src/roads/section.ts:69`, `scripts/map/road-geom.mjs` | Derived at bake or load. |
| Footbridge `s` | `src/worldmap/pack.ts`, `src/footbridges.ts:132-139` | Derived at bake. |
| Clearance of buildings and trees | `src/worldmap/site.ts:42-80`, `src/stationsite.ts:55-68` | Recomputed. The checks list what now stands on the line; nothing is deleted for you. |
| Viaduct plan and segments | `src/viaductgen/plan.ts:33,311-355`, `src/viaductgen/game.ts:55,165,185` | Recomputed. A segment is "changed" by its local geometry, not absolute `start`/`end`, so an edit upstream does not rebuild every gap downstream. |
| Module-level caches of the line | `src/worldmap/layout.ts:22-26,73-79,134`, `src/stationbend.ts:22`, `src/stationsite.ts:9` (`SITES`), `src/return-track.ts:12`, `src/viaductgen/path.ts:157` | P6: `line6.set(data)` bumps `line6.rev`, and these follow the revision. |
| Bake and Studio reload | `scripts/map/bake.mjs` (imports the route when it loads), `tools/studio/vite-editor-plugin.ts:34,416,523` | `map:bake` runs `bake-line.mjs`, then `bake.mjs` as a second process. `src/route/line6.data.ts` joins `BAKED_MODULES` so the Studio does not reload. |
| Tests with literal chainages | `src/roads/section.test.ts:107`, `src/worldmap/pillars.test.ts:8`, `src/viaductgen/plan.test.ts` | Replaced by look-ups by station. |

Between bakes the Studio keeps chunk membership as baked, since it only indexes absolute coordinates. It recomputes what must be true to the track: viaduct, stations, pillar footprints, road sections and clearance checks.

### C. Editor (real system)

**2D layers**, each with a toggle, a lock and a legend line:
- control line and points;
- track;
- spans (band coloured by pillar type, tick at each boundary);
- pillars (planned footprints);
- catenary masts;
- stations (bent outline, platforms, three pillar rows);
- entrances (symbol by type, link to the facade, letter);
- approaches.

**Edit group "Metro"** in `tools/studio/worldmap/edit-groups.ts`.

**Tools:**
- Select (`V`): drag a point; drag the control line to cut and move; Ctrl-click removes a point; click a control piece to select its span.
- Station (`S`): place a station.
- Entrance (`E`): add one to the selected station.
- While a cut or drag is under way, the old curve is shown dashed with the shift in metres.

**Properties:**
- span: the four attributes, plus the resulting pillar and mast counts;
- station: length, kind, roof, turn and least radius, approaches;
- entrance: type, side, along, distance, direction.

**3D follow:**
- During a drag: a ribbon of the deck, pillar markers and the station outline.
- On release, 1-3 s: the changed station gaps are planned and built again and the stations re-bent.
- Roads and pillar islands follow as they do for viaduct sections today.

**3D handles** (a new `SceneEditor`, `metro-handles.ts`):
- points at rail height with a stem;
- span selected by clicking the viaduct;
- station centre, ends, rotate dot;
- entrance dots.

### D. The 4-vs-3 pillar bug (P1, small, independent)

**Cause.** The reference photo shows three columns across: left facade pier, one middle column on the median beside the service room, right facade pier. The code builds two facade rows plus two inner rows:
- `src/stationgen/structure.ts:80` draws the facade piers at `±(half − 0.2)`.
- `src/stationgen/structure.ts:81` uses `spec.columns ?? [-4.5, 4.5]`.
- The game never sets `spec.columns` (`src/stations.ts:161-164`), so every station gets four.
- The same default is repeated in `src/roads/chunks.ts:58` (pillar islands), `src/worldmap/pillars.ts:27` (hard-coded), `src/viaductgen/road.ts:238` (`stationFit`) and `src/stationgen/concourse.ts:25-28`.

**Fix.**
1. `E:/Nazmul/02 Personal/Random/dhaka-metro/src/stationgen/types.ts`: add `export const INNER_COLUMNS: readonly number[] = [0]` and update the doc of `columns` (line 147). It goes here because this file has no imports, so `pillars.ts` can load it under Node.
2. Use it at `structure.ts:81`, `chunks.ts:58` and `pillars.ts:27` (replace the literal loop).
3. `road.ts:238`: `INNER_COLUMNS.map(...)`. The existing fallback that puts one row on the median stays.
4. `concourse.ts:25-28`: loop over `spec.columns ?? INNER_COLUMNS`.
5. Update the wording in `Docs/Features/viaduct/NOTES.md` (stations bullet) and `Docs/Features/stations/NOTES.md` (structure row).

`src/worldmap/pillars.test.ts:31` still holds. No bake is needed, since the islands are made at load.

### E. Phase 0: demo editor (first to build)
Adapter id `metro-edit`, label "Metro Editor (demo)", group `World & Infra`. The model is in memory with a draft in `localStorage` (`dhaka-studio.metro-demo.v1`). It reads `line6` once to make the sample and writes nothing to `mapdata/` or the game.

**Kit touches (additive, behaviour kept):**
1. `E:/Nazmul/02 Personal/Random/dhaka-metro/src/viaductgen/types.ts:35-44`: add `mastGap?: number` to `Base`.
2. `E:/Nazmul/02 Personal/Random/dhaka-metro/src/viaductgen/layout.ts:260`: `const maxGap = ('mastGap' in p.spec && p.spec.mastGap) || (existing expression)`.
3. `E:/Nazmul/02 Personal/Random/dhaka-metro/src/stationbend.ts`: add
   - `export type BendLine = { step: number; frame(s: number): Frame }`
   - `knotted(at, step): BendLine` (frames cached at `k*step`, linear between)
   - `bendAlong(g, line, sOf, uOf, origin)` and `bendMovingAlong(...)`
   
   `mapper` and `slice` take `line` instead of `line6.step` / `frameAt`. `bendGeometry(g, at, origin)` becomes `bendAlong(g, SURVEY, z => at - 60 - z, x => x + CENTRE, origin)`, and `bendMoving` likewise. `src/stationbend.test.ts` must pass unchanged.

**New files:**
4. `E:/Nazmul/02 Personal/Random/dhaka-metro/src/metro/spline.ts` (pure, no imports):
   - `evalSpline(pts, degree: 2|3, u)` by de Boor on knots `[0×(p+1), 1 … n−p, (n−p+1)×(p+1)]`.
   - `greville(n, p)`.
   - `sampleSpline(pts, degree, step = 1)` returns `{ xz, step, length, sAt[] }`, with `sAt[i]` the arc length at point i's Greville place.
   - `frameAt(sampled, s)` returns `{x, y: 0, z, dx, dz}`, straight beyond the ends.
   - `nearest(sampled, x, z)` returns `{s, d, side}`.
   - `fitSpline(xz, spacing, {tol, degree, minGap = 5})` as in B.
   - Tests in `spline.test.ts`: collinear points give straight track; a quadratic touches the middle of interior control pieces; the Shahbagh fit reaches the stated deviation.
5. `E:/Nazmul/02 Personal/Random/dhaka-metro/tools/studio/metro-demo/model.ts` (pure):
   - `DemoModel { degree; points: {id, x, z, span}[]; station: {x, z, length, entrances[]} }`.
   - `span = { pier: 'auto'|'pier'|'portal'; pierStyle: 'street'|'plain'; spacing; ohe: 'cantilever'|'portal'|'none'; oheSpacing }`.
   - Entrance `type: 'stair'|'stair-lift'|'double-stair'|'escalator'|'lift'`.
   - Ops: `movePoint`, `cutSpan`, `removePoint`, `setSpan`, `slideStation`, `shiftStation`, `rotateStation`, `setLength`, `moveEntrance`, `addEntrance`, `removeEntrance`.
   - `sample()`: `lineToWorld(s, 0)` (`src/roads/section.ts:69`) every 5 m from chainage 15018.8 to 15618.8, fitted at 0.5 m; station at `lineToWorld(15318.8)`, length 183; four entrances from `stationSpec('side', …)`.
6. `…/tools/studio/metro-demo/pieces.ts` (pure, tested): `piecesOf(model, sampled)` returns `{ specs: PieceSpec[], centre, spans }`.
   - Each span range is taken minus the station range. Parts under 12 m merge into their neighbour.
   - Each part is `{type:'common', spans: n = max(1, round(len/spacing)), span: len/n, pier: pierStyle, support: pier, ohe, mastGap: oheSpacing}`, with `{type:'station', kind:'side', length}` between.
   - Lengths sum to `sampled.length`.
7. `…/tools/studio/metro-demo/scene3d.ts`:
   - Fixed local origin; `path.frame = frameAt(sampled, s) − origin`.
   - `buildLine(specs, path, mats, { road: { width: 24, median: 4 }, lod: false })`.
   - Station: `stationSpec('side', names, { ...dimsFor('side'), length, bay: length / 24 })`, `spec.columns = [0]`, entrances of type `stair` / `stair-lift` (lifts 1) mapped with `z = -along`, `dir` negated. Then `buildStation(spec, mats, atlas, { approach: false, ground: false })`.
   - Every mesh is bent with `bendAlong` (`sOf = z => centre - z`, `uOf = x => x`). Meshes carrying `aMoveB` use `bendMovingAlong`. They are added to an identity group.
   - Handles follow the pattern of `tools/studio/worldmap/scene-handles.ts:442`: capture-phase `pointerdown`, `stopImmediatePropagation()` only when a handle is within 12 px, drag on the plane y = 0, otherwise the camera orbits.
8. `…/tools/studio/metro-demo/plan2d.ts`:
   - `createWorldMapView` (`tools/studio/worldmap/view.ts:46`) in a `worldmap-pane` at 50%, `stage.setViewLeft(0.5)`, a 2D / Split / 3D switch, `createImagery(...).layer` underneath.
   - Layers bottom to top: surveyed centre (dashed grey), spans, pillars, catenary, track, station, entrances, control line, handles. Colours from `tools/studio/worldmap/palette.ts`.
   - One Select tool. Hit order: entrance, station handles, point, control piece, station body.
9. `…/tools/studio/adapters/metro-edit.ts`:
   - Mount, Properties by selection (as in C), Layers toggles, Curve (Quadratic / Cubic), read-out "N points, X m off the surveyed line", undo and redo by snapshots.
   - Data folder: copy the three proposed layer texts; reset the sample.
   - Stats line (points, triangles, draw calls, rebuild ms).
   - `dispose()` restores `setViewLeft(0)`, `setRenderPaused(false)`, ground, shadow range and `night.uStationBox`.
   - Slow rebuilds go through `stage.runBusy`. Hotkeys never use `h` or digits.
10. Register in `E:/Nazmul/02 Personal/Random/dhaka-metro/tools/studio/main.ts` after the `viaduct` entry (line 81). Add `metro-edit` to the `public/materials/viaduct/` and `public/train/` rows at line 849. Add the two new tests to the list in `package.json:5`.

**Reused generators:** `buildLine` (girders, piers, portals, track, OHE), `stationSpec` / `buildStation` including real stairs and lift towers, the station bend, the 2D map view and imagery.

**Stand-in geometry** (flat colours, tagged `userData.standin`):
- the road ribbon and median;
- entrances of type double stair, escalator and lift-only (blocks with a label and a link to the facade);
- the drag ghost (deck ribbon, pillar markers, station outline).

**Rebuild policy:** only the ghost and the 2D view update per pointer move. The real build runs on release.

**Acceptance:**
- Dragging a point moves the curve in 2D on every move, and the viaduct follows within about 2 s of release.
- Dragging the control line adds a point.
- A span set to Portal shows frames only in that span, in both views.
- Pillar and catenary spacing change the counts shown.
- The station bends with the track, with no gap over 5 cm at the deck joins.
- Length 150-220 works.
- There are three columns across at every frame line.
- Entrances drag along and out; the type changes the model.
- Undo works.
- No console errors.

### F. Later phases (each ships alone; the pillar fix can go first)

| Phase | Size | Scope |
|---|---|---|
| **P1** | S | Three pillars (D). |
| **P2** | L | Line as data: layers, format, checks, `convert-metro.mjs`, a compare script, `bake-line.mjs`, limits rule, landmarks derived, plugin changes. The game then runs from the converted line; the map shows it read-only. |
| **P3** | M | Spans replace viaduct sections. The planner reads span attributes (`plan.ts:61-63,85`, `layout.ts:260`), the layer and the `M` tool are converted, and the 2D spans, pillars and catenary layers arrive. |
| **P4** | M | 2D line editing (group, tools, properties, follow, checks). 3D through **Update 3D**. |
| **P5** | L | Stations as data. Per-station length, kind and roof replace `SITES` and the `dimsFor('side')` assumptions (`stationsite.ts:9-26`, `worldmap/viaduct.ts:23-40`, `plan.ts:312-349`, `site.ts:62`, `pantograph.ts:23`). Bay count by length; handles. |
| **P6** | L | Live 3D follow and 3D handles (`line6.set`, revision caches, gap-local replan). |
| **P7** | M | Entrances as data, with real double stair, lift-only and escalator in `src/stationgen/entrance.ts`. `fitEntrances` (`stations.ts:84-115`) only seeds the data. |
| **P8** | L | Approaches: crossovers from data, then the island station with split tracks (needs train path and return-track work). |

## Constraints
- **Studio rules** (`AGENTS.md`):
  - A Studio adapter only; no standalone HTML.
  - Everything under `stage.adapterRoot`; no own renderer or controls.
  - Root-relative asset URLs.
  - `stage.runBusy` for slow rebuilds.
  - Report triangles and draw calls.
- **Uncommitted road work.** P0 and P1 touch none of the modified files. P2 edits `src/worldmap/{types,format,validate}.ts`, which carry uncommitted road changes; build on them, never revert, and do not commit.
- **No stored chainage** in new data. Files stay canonical (`formatLayer(parseLayer(t)) === t`). Ids are never reused.
- **Roads are the truth.** Pillars and the station centre row go to the median; no rule moves a road.
- **No one-off buttons.** Conversions are scripts run once on the files, with a backup.
- **Served modules.** After editing Studio files, touch them and curl the served module before asking for a reload; the dev server can hold a half-written copy.
- **Kit touches are additive.** `bendGeometry` / `bendMoving` keep their signatures and results.

## Verification
- `npx tsc --noEmit`, `npm test`, `npx vite build`, with no `tweakpane` in `dist/assets/*.js`.
- `node --experimental-strip-types --test src/metro/spline.test.ts tools/studio/metro-demo/pieces.test.ts src/stationbend.test.ts src/viaductgen/plan.test.ts src/worldmap/pillars.test.ts`
- New `node tools/studio/verify-metro-demo.mjs`, modelled on `tools/studio/verify-viaduct3d.mjs` (own port, saves nothing). It opens `?adapter=metro-edit`, drives a point drag, a cut, a span change, a station length and an entrance type through `window.__metroDemo`, and asserts the acceptance list and zero console errors.
- P1: open World Map 3D or World 3D at Agargaon from the photo's viewpoint and see three columns; `node tools/studio/verify-viaduct3d.mjs` still passes.
- P2: `npm run map:check` clean, and the compare script reports the deviation, point count and station shifts.

## Open questions
1. **Quadratic or cubic curve?**
   - Recommend quadratic: the track touches the middle of every control piece, and three points in a row give exactly straight track, which stations need.
   - Cubic is smoother and fits in about a quarter fewer points, but never touches the control line.
   - The demo has both, quadratic by default.
2. **Station and line.** Recommend "the line carries the station" (A). The other way, a free station that drags the track through itself, gives two truths. The demo does the recommended one.
3. **Fit tolerance.** Recommend 0.5 m (about 260 points; 0.25 m is about 350, 1 m about 165). As with roads, this assumes a clean copy matters more than keeping every wiggle of the survey. The demo uses 0.5 m.
4. **A cut beside a bend tightens that bend a little**, because the new point shapes the curve; a cut on straight track changes nothing. Recommend keeping it as you asked, with the old curve shown while cutting. The alternative is separate marker points that only bound a span. The demo does it as asked.
5. **Viaduct sections.** The 67 were seeded from the planner. Recommend that conversion keeps only those that differ from what the planner picks by itself and makes the rest automatic. Is that loss acceptable?
6. **Agargaon island with split tracks** needs the train to run on diverging tracks. Recommend parking it as the last phase; the data can already say `island`. The demo has side platforms only.
