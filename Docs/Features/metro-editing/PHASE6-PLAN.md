# Phase 6: islands in the game

Planned 2026-12-28.

- **Goal**: Agargaon runs in the game as a real island station: both trains follow their true tracks, obey limits from those tracks, and open their doors on the platform side. No train asset is regenerated.

- **Approach**: Sim, HUD and streaming stay in surveyed chainage. Each running track gets its own frame and distance mapping (a generalised `return-track.ts`), driven by the phase 5 `split` data through `halfAt` (`src/metro/spread.ts:22`). Doors need no Blender work. In both GLBs the closed +X leaves (`Fixed_*`) are the −X leaves (`SlideA/B_*`) turned 180° about the car centre (x→−x, z→20−z). I compared vertices: positions match everywhere, normals and colours almost everywhere, and only the steel grain UV shifts. So at island stations the three door batches are drawn turned 180°, with no added draws, triangles or memory.

## What assumes `side` or ±2.15 today

| Area | Where | Needs |
|---|---|---|
| Driven train | `src/world.ts:45,202` uses `line6.frame` (u = 0) | true track |
| Northbound train | `src/return-track.ts:7-10` fixed 4.3; `world.ts:214,224,229` | true track |
| Northbound stops | `src/auto.ts:70` stops its front at `at` | existing bug, step 3 |
| Doors | `src/train.ts:391,411-419`; `src/saloon.ts:371,475`; leaf shift in `saloon-shader.ts:78` | side flag |
| Cab | `src/cab.ts:66,122,170,193`; `src/cab-shader.ts:79-91` always enlarges camera 0 | side |
| Exterior camera | `world.ts:381` (−1.8) | side |
| Station lights, glare | `src/stationsite.ts:56-76`; `src/lights.ts:29-38`; `src/post.ts:321` | by kind |
| Passengers (static figures) | `src/scenery.ts:151,168,178` | by kind |
| Pantograph wire | `src/pantograph.ts:23-36` fixed 4.3·k at stations; on the viaduct it already follows `Placed.T` | stations only |
| Speed limits | `src/metro/line.ts:167`, `src/route.ts:103`, `src/auto.ts:80` | real tracks |
| Screen doors | `src/stationgen/platform.ts:45-99`: static, never open, both island edges already built | nothing |
| Station OHE | `src/stationgen/roof.ts:309` uses `spec.tracks` | nothing |
| Signals | `src/viaductgen/crossover.ts:1120-1170`: scenery only, no train logic | nothing |
| Sounds | `src/audio.ts`: no position or side | nothing |
| Headlights, probes, strap swing | follow the car matrix | nothing |

## Steps

### Increment 0: check what phase 5 left (no code)
1. Confirm these and adapt names below if they differ:
   - `Station` (`src/route.ts:9`) carries `kind` and `split`.
   - `siteOf`/`dimsOf` (`src/stationsite.ts:11,13`) and the station marker in `src/viaductgen/plan.ts` read `kind`.
   - One function turns stations into `Spread[]`, including what a missing `north`/`south` means. If it is private to the planner, export it as `spreadsOf(stations)` from a pure module. Trains and planner must share it.
   - Where the override to `side` sits (expected in `scripts/map/bake-line.mjs` or `lineData`).

### Increment 1: trains on true tracks (looks the same until the bake changes)
2. `src/return-track.ts`: add `southbound` and `northbound`, each `{ frame(d), distance(s), surveyAt(d) }`.
   - Offset from the survey is `u = 2.15 ∓ halfAt(spreads, s)`, placed with `stationbend.frameAt` as `(x − dz·u, z + dx·u)`.
   - Southbound distance starts at `line6.start` and adds `step × |offset chord| / |survey chord|` per sample, so it equals chainage exactly where u = 0.
   - Northbound keeps today's anchoring. Keep `returnDistance`, `returnFrame` and `surveyAtReturn` as aliases.
   - Rebuild the spreads inside `measure()`, which already listens to `line6.onChange`.
3. `src/auto.ts:70`: stop at `s.at - 120`. I measured the northbound train at Agargaon today: front at centre + 60, tail at centre + 180, so it opens its doors beyond the platform. Update the lower bound in `src/auto.test.ts:35` to −120.
4. `src/world.ts:202`: `train.place(southbound.frame, southbound.distance(p), origin, p)`. Keep `line6.frame` for the origin.
   - `src/train.ts` `place` takes an optional fourth argument, `chainage = s`, and passes it to `saloon.placed`.
   - Wrap the driven train's wire as line 224 does: `(d, …) => wire(southbound.surveyAt(d), …)`.
5. `src/pantograph.ts:28`: replace `4.3 * k` with that track's u at s.
6. New `src/return-track.test.ts`, added to the `test` list in `package.json`:
   - no split: `southbound.distance(s) === s` within 1e-9;
   - a synthetic split at Agargaon via `line6.set` (restore it afterwards): 20 m car chords stay within 19.9–20.01 m, u is −4.94 and 9.24 in the station, and both mappings round-trip.

### Increment 2: doors on either side
7. `src/train.ts`: `setDoors(fraction, side: -1 | 1 = -1)`.
   - Mark the `Fixed`, `SlideA` and `SlideB` batches `door: true`. Change `side` only while `doors === 0`, then `refresh()`. The early return must also compare `side`.
   - For door batches with side +1 the order is `car · T(0,0,i·20) · rear · T(0,0,slide·doors)`. Sliding before `rear` would move the leaves inwards.
   - Correct the comment above `createTrain`.
8. `src/saloon.ts`: `setDoors(travel, side)`. In `refresh()` (line 371) multiply `Leaves` and `LeafMetal` by `rear` when side is +1, for every car including car 5. No shader change.
9. `tools/studio/adapters/train.ts:80`: add a "Platform side" Left/Right control. `src/stationgen/layout.ts:41`: set the island `trainTrack` to 0, the southbound track.
10. `tools/train/check.mjs`: add a side +1 case. `SlideA` must have `elements[0] ≈ −1` and an in-car z of 20.751.

### Increment 3: everything that knows the platform side
11. `src/metro/line.ts:187`: write `side: 1` for island stations, −1 otherwise. For both directions the island is on the train's own right (+X).
12. `src/stationsite.ts`: add `platformSide(s)`, the `side` of the station whose `at` is nearest. It changes mid-run between stations, which hides the small steel grain shift.
13. `src/world.ts`:
    - line 348: `train.setDoors(s.doors, platformSide(p))`;
    - line 213: the same with `other.s`;
    - line 381: `1.8 * platformSide(p)`. The end wall opening is ±1.9 m, so it still fits.
14. `src/cab.ts`: read `stations[s.next].side`.
    - Mirror the texts ("PLATFORM SIDE CAM 02 RIGHT ▶", "RIGHT DOORS OPEN", "RIGHT ▶") and the strip label.
    - Add the side to the `state` array, or the screen will not redraw.
    - Set `feeds.arrival` to 1 for left, 2 for right.
    - `src/cab-shader.ts:79-91`: when `uArrival > 1.5`, camera 1 is the large picture and camera 0 takes the first strip slot.
15. `src/stationsite.ts:56-76`: `lightSpots(kind = 'side')` and `glareSpots(kind = 'side')`. Island lamp row is x' = 4.2 with the aim 0.7 m outwards; side values stay. Pass the kind from `lights.ts:29,153` and `post.ts:321`.
16. `src/scenery.ts:148-180`: for an island, stand passengers at `s * (3.45 + rand() * 0.5)`, clear of the stair wells (±3.0) and tactile strip (4.4), and flip the two facing offsets. Keep the number and order of `rand()` calls.

### Increment 4: speed limits from the real tracks
17. `src/metro/line.ts` `lineData`: run `curveLimits` on the offset southbound samples, reusing the original sample where u = 0. When any station has a split, also produce `limitsNorth` from the northbound offset. A span's own `limit` still wins (none is set today).
18. `src/route.ts`: optional `limitsNorth` in `RouteData`, `read`/`set` (including the equality check), `data()` and `sign()`; `limitAt(s, northbound = false)` falls back to `limits`. `lineModule` writes it only when present. `src/auto.ts:80` uses the northbound table.
19. Tests: baked output unchanged without splits. With this rule at Agargaon I get 50, 65 and 80 km/h for approaches of 65, 90 and 120 m. Timetable targets follow by themselves.

### Increment 5: switch Agargaon on
20. Run `node tools/train/benchmark-station.mjs` first, after adding an `AT=agargaon` pose set built from chainage 10334.2 (the station centre).
21. Widen the deck where the tracks part, unless phase 5 already did: add `deckHalfAt(s) = halfAt + 2.975` in `src/placement.ts` and use it at `placement.ts:234`, `treeplan.ts:79`, `buildingspec.ts:145` and `traffic/sight.ts:74`.
22. Remove the override and the warning at `src/metro/check.ts:199`. Update `src/stationsite.test.ts:10`. Run `npm run map:bake`.
23. New test: for every piece of `planLine6(undefined, metroPlanData)`, `|piece.T(s) − halfAt(spreads, start + s)| < 0.01`, and each island spec's tracks are ±7.09. This proves trains sit on the drawn rails.
24. `tools/train/check.mjs`: use `metroPlanData` in `planLine6` and `southbound` for track 0.
25. Repeat the benchmark. Update `NOTES.md`, `MERGE-PLAN.md` and `Docs/Systems/train-and-driving.md` (it says "offset 4.3 m").

## Constraints
- Never bake the spread into `line6.xz`; chainage and all map data depend on it.
- Until step 22, `npm run map:check` must report no change.
- The World Map must be saved and closed before `map:bake`.
- Uttara North stays `side` with `model: "uttara"`.
- Leave the uncommitted `src/main.ts`, `src/sky.ts` and `src/reflections/sky-test.ts` alone.
- No `copies: true` in the game. No GLB, Blender or interior probe re-bake.
- One commit for the phase, no push.

## Verification
- After each increment: `npx tsc --noEmit`, `npm test`, `npx vite build`, `npm run map:check`.
- With the Studio running: `node tools/train/check.mjs`. `maxGap` and `maxMiss` stay under 1e-5 on both tracks, and draws and triangles per LOD match the values before.
- Studio Train adapter, side Right: doors at 0, 0.5 and 1, inside and outside, cars 1 and 6, all three LODs.
- Game: set `dhaka-metro.route` to `{"from":7,"to":9}` and let the autopilot run Shewrapara, Agargaon, Bijoy Shoroni. Check all four views at the platform and on both approaches, by day and night:
  - wheels on rails, pantograph on the wire, no jump entering or leaving the spread;
  - right-hand doors open at Agargaon and left-hand doors at the other two;
  - the northbound train stands at the platform.
- Performance: compare p50/p95 frame time, draws, triangles, load time and heap before and after. The door change must add no draws. The island station body has no far levels yet, so report its cost.

## Open questions

| Decision | Recommended default |
|---|---|
| Fix the northbound train stopping 120 m off the platform at every station? | Yes, in increment 1 |
| Agargaon approach length, which sets the limit | 90 m, giving 65 km/h |
| Exterior camera at an island | Move to the platform side (the train's right) |
| Platform screen doors | Keep static, as at every station today |
| Station far levels (LOD/HLOD), planned between phases 5 and 6 | Go ahead without them, and build them next if the Agargaon benchmark is clearly worse |
