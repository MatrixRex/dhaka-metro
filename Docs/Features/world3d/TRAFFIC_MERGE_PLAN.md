# Plan: merge the traffic 3D preview into World 3D

Status: done 2026-12-23 (stages 1-5 and the Stage 6 'now' hand-off; commits 2fb2900, e2d4ccb, 552a329, 02b5bce, 32d4763, 086c48f, dbd0cfb). The in-place 2D/3D World Map toggle is not built. Decisions: marks editor = 2D mode inside World 3D (Stage 4); World Map = two-way G hand-off now, in-place toggle later; traffic at start = the game's rule (roads the train sees). Line numbers were read on 2026-12-22 at commit 0941d32; match on symbols.

**Goal**: move all of the Traffic adapter's live 3D debugging (sim controls, overlays, vehicle inspector) into World 3D, running on the game's own traffic instance from `scenery()`. Then retire the separate traffic 3D preview without losing any feature.

**Approach**:
- **One sim, the game's.** World 3D already runs the game's traffic. `cityStream` builds it in `src/stream.ts:50-52`, but only a wrapper (`moving`) reaches World 3D. One data-only debug handle in `src/traffic/index.ts` exposes the rest. Its defaults do exactly what the game does now. It carries:
  - drive overrides: pause, time scale, single step, where the sim is centred, which roads get traffic
  - a rebuild from the map being edited and the live params
  - read access to graph, control, sim and routes
- **Drawing moves.** All drawing moves from `tools/studio/traffic-preview.ts` into new `tools/studio/world3d/traffic-*.ts` files. Overlays are parented under World 3D's `worldRoot`, so they use surveyed coordinates and origin rebasing needs no extra work.
- **Dropped from the preview:** its own roads, Fleet and lamps, because the game already draws all three.
- **Rejected alternative:** keeping the preview's own sim inside World 3D. That means two sims and two fleets, and it does not show what the game does.

## Feature inventory

| # | Feature (old location) | In World 3D |
|---|---|---|
| 1 | View switch Map editor / Live 3D (`adapters/traffic.ts:733-735`, `setMode:610`) | "Marks editor (2D)" toggle in the Traffic folder (Stage 4) |
| 2 | Jump to station / chainage / whole network (`:736-747`) | World 3D's Jump to. "Whole network" goes to the 2D editor only |
| 3 | Time of day slider (`:749`) | The Stage hour. The game resets traffic on a clock jump over 0.5 h (`index.ts:126-130`) |
| 4 | Time scale 0.25-8 and Pause (`:754-755`). Sub-steps 0.05 s, at most 12 (`traffic-preview.ts:575-577`) | `drive.scale`, `drive.paused`, and a new Step button (`drive.stepOnce`) |
| 5 | Overlay and labels: queue strips (`drawOverlay:331`), bays (`drawBays:372`), junction names (`buildNames:142`), overseer rings, badges and role rings (`:211-284`) | Ported to `world3d/traffic-overlay.ts`. Rebuilt when the focus moves |
| 6 | Only seen roads (`unseen` from `sight.ever`, `adapters/traffic.ts:73-84`) | `drive.sees`: `'game'` (train sight at `at`), `'ever'` (the old default) or `'all'` |
| 7 | Police debug lamps (`buildLamps:304`) | Dropped. The game's `createSignalLights` (`src/traffic/lights.ts`) shows them, overseer all-red included |
| 8 | Overseer status line (`:758`, `overseerSummary:598`) | Read-only line in the Traffic folder |
| 9 | Restart traffic here (`:759`) | `debug.reset()` |
| 10 | Traffic params folder with a 500 ms debounced restart (`:764-771`) | The same, calling `debug.rebuild(store.map, getConfig('traffic'))` inside `runBusy` |
| 11 | Vehicle pick by box-ray (`pick:489`), inspector lines and rings (`drawInspect:447`), inspect card with history and #id links, Esc (`adapters/traffic.ts:636-724`) | Ported. The ray is converted to surveyed space by adding the world origin |
| 12 | Stats: junction near the view centre, ms/step, vehicles/pool, overseer (`stats:607`) | Traffic folder read-only text, plus `veh n · x ms/step` in the World 3D status line |
| 13 | Presets Mirpur 10 / Train eye / Street / Above (`:551-580`) | World 3D presets in surveyed metres. Mirpur 10 at J285 is fixed; the others are re-aimed at the view centre every 0.5 s |
| 14 | Marks editor: junction card, road bus stops, bus routes, closed roads, save, discard, draft, Ctrl+S (`:59-540`, `traffic-model.ts`, `traffic-view.ts`) | `world3d/traffic-editor.ts`, a 2D overlay mode inside World 3D (Stage 4; open question 1) |
| 15 | Own road meshes within 700 m, with pier islands and origin-relative drawing (`buildRoads:106`) | Dropped. World 3D shows the game's roads with pier islands and the real viaduct |
| 16 | Network scope: whole-network graph, sim around the view centre, graph rebuilt when moving over 50 m (`startPreview:582`) | The whole line streams with no rebuilds. `drive.focusAt` is the camera target (default) or `null` (the train, as in the game) |

## Stages

Each stage can be committed and tested on its own.

### Stage 1: shared code, no visible change

1. **New `src/traffic/drive.ts`** (pure):
   - `export type TrafficDrive = { paused: boolean; scale: number; stepOnce: number; focusAt: (() => {x:number;z:number}) | null; sees: 'game'|'ever'|'all' }`
   - `export const gameDrive = (): TrafficDrive`
   - `export function plan(dtReal, drive): { dt: number; steps: number }`. With the defaults it returns `{dt: dtReal, steps: 1}`. When paused it runs `stepOnce`, then 0. Otherwise it returns `dtReal*scale`, split into `min(12, ceil(dt/0.05))` steps.
   - Tests in `src/traffic/drive.test.ts`.
2. **`src/traffic/lights.ts:66-72`**: add `dispose()` (removeFromParent, then dispose geometry and material).
3. **`src/traffic/index.ts`**:
   - Make `graph`, `routes`, `control`, `signalControl` and `signals` `let`.
   - Add `let base = params` and use it in `resize()` (`:210-218` reads `params.pool` / `params.poolLow`).
   - Add `const drive = gameDrive()`, `let recording = false` and an EMA `stepMs`.
   - **`update(at)`** (`:121-137`): with default `drive`, keep the current code path exactly. Otherwise sub-step with `plan()`.
     - Focus = `drive.focusAt?.() ?? line6.frame(at)`, and the same focus goes to `signals.update`.
     - `sees`: `'game'` gives the current `sight && ...`, `'ever'` gives `sight?.ever`, and `'all'` gives `undefined`.
   - Re-apply `sim.recordHistory?.(recording)` after every `createSim` (in `resize` and `rebuild`).
   - Return (`:232`) `debug: { drive, network, sight, get graph(), get routes(), get control(), get sim(), get params(), get t(), get stepMs(), record(on), reset(), rebuild(map: TrafficMap, params: TrafficParams) }`.
   - `rebuild` rebuilds graph, routes, control, sim, `signalControl` and signals with the same `islands`. It disposes the old ones and clears `items`.
   - Add a literal `if (import.meta.hot) import.meta.hot.accept(['./params.json','./map.json'], () => { if (!('__studio' in window)) import.meta.hot!.invalidate() })`. The game's dev reload stays as it is. In the Studio, a saved map or params no longer marks World 3D "updated on disk".
4. **`src/stream.ts:50-52,186`**: split into `const dhaka = roadData ? createDhakaTraffic(...) : undefined; const traffic = dhaka ?? createTraffic(...)` and return `trafficDebug: dhaka?.debug`. In `src/scenery.ts:382-388`, add `trafficDebug: city.trafficDebug`.
5. **`tools/studio/world3d/world.ts`**:
   - Destructure `trafficDebug`.
   - Create `const overlays = new T.Group()` under `worldRoot`, in surveyed coordinates. It cannot be picked because `worldRoot.raycast` returns false.
   - Return `traffic: trafficDebug`, `overlays`, `get origin()` (a copy) and `toSurveyed(v: T.Vector3)`.

### Stage 2: Traffic folder with sim controls

6. **New `tools/studio/world3d/traffic-panel.ts`**: `createTrafficPanel(stage, panel, world)`, returning `{ update(dt), stats(), save(), presets, dispose() }`.
   - **Controls:** Pause; Time scale 0.25-8, step 0.25; Step 0.1 s; Traffic follows (View centre, which is `focusAt` from `stage.controls.target` + origin, or Train, which is `null`); Roads with traffic (`sees`); Record history (default on, calls `debug.record`); Restart.
   - **Read-only lines:** Overseer and Stats. Port `lookingAt` and `overseerSummary` from `traffic-preview.ts:287-302,598-615`, using `debug.sim.overseerStats()`.
   - **Params:** `buildConfigFolder(panel, 'traffic', { expanded: false })`, plus `subscribe('traffic', …)` debounced 500 ms, which runs `stage.runBusy('Rebuilding traffic…', () => debug.rebuild(store.map, getConfig('traffic')))`.
   - **Map store:** `createMapStore` (`traffic-model.ts:33`). On mount, if `store.dirty()` or the config differs from `debug.params`, rebuild once so the map being edited is live.
7. **`tools/studio/adapters/world3d.ts`**:
   - Add the panel after the Layers folder. Its `update` runs after `live.update(dt)`, and its `stats()` is appended to the status line.
   - Return `presets` and `save: () => traffic.save()`, and call `dispose` on unmount.
   - When the "Traffic" layer is off, hide `world.overlays` too.

### Stage 3: overlays and inspector

8. **New `tools/studio/world3d/traffic-overlay.ts`**: `createTrafficOverlay(stage, world)`.
   - Port from `traffic-preview.ts`: queue strips, bays, junction names, overseer rings, badge and role rings, the inspector path, box, link lines and rings, and `INSPECT_COLOURS`.
   - Remove every `- origin.x/z`, since everything sits under `world.overlays`.
   - Rebuild names, overseer markers and bays when the focus moves more than 150 m from the last build (`ROAD_REACH` 700). Queues update every 10 frames; role rings and the overseer pulse every frame.
   - Read `debug.sim` and `debug.control` every frame. When the `sim` identity changes, clear the selection.
   - `pick(px, py, w, h)`: port `:489-527`, with `local.origin` in surveyed space (`ray.origin + world.origin`). The ground-plane fallback uses y = 0 in render space plus the origin.
9. **In `traffic-panel.ts`**:
   - Port the click detection (pointer moved under 5 px, `adapters/traffic.ts:643-662`), the inspect card (`:664-724`; its CSS `.traffic-card .traffic-inspect` is already in `tools/studio/style.css:1010+`) and Esc.
   - Add an "Overlay & labels" toggle.
   - Expose `window.__studioTraffic = { selectNearest(), select(id), inspect(), stats(), drive }` for Playwright, and delete it in `dispose()`.

### Stage 4: marks editor as a 2D mode inside World 3D

10. Move `adapters/traffic.ts:59-540` into `tools/studio/world3d/traffic-editor.ts`.
    - What moves: the editor graph, automatic stands, `unseen` from `debug.sight.ever`, `nearestRoad`, `junctionMarkers`, `routeLines`, `scene()`, `click`, the cards and save.
    - Signature: `createTrafficEditor(stage, host, network = debug.network, store)`, returning `{ show(on), dispose() }`. `traffic-view.ts` and `traffic-model.ts` stay as they are.
    - Build the editor graph (`emptyMap()`, no islands) the first time the editor opens, inside `runBusy`.
    - On leaving 2D, if `store.revision` changed, call `debug.rebuild(store.map, getConfig('traffic'))`.
11. **`tools/studio/stage.ts`**:
    - Add `setRenderPaused(on)`. While it is set, the tick skips `shadows.update` and the render.
    - In `main.ts`, `switchAdapter` calls `stage.setRenderPaused(false)` after `stage.clearAdapter()`.
    - World 3D skips `live.update` while the 2D editor is shown.

### Stage 5: retire the old adapter

12. Delete `tools/studio/adapters/traffic.ts` and `tools/studio/traffic-preview.ts`.
13. **`tools/studio/main.ts`**:
    - Remove the `traffic` entry.
    - Add an alias `{ traffic: 'world3d' }`, resolved in `switchAdapter` and for the initial adapter id, so `?adapter=traffic` opens World 3D.
    - Call `requestView` at J285 when no view is pending.
    - Remove `'traffic'` from `PUBLIC_ASSET_ADAPTERS`.
14. Docs:
    - `Docs/Systems/studio-editor.md`
    - `Docs/Systems/vehicles-and-traffic.md:27`
    - `Docs/Features/traffic/PLAN.md`
    - `Docs/Features/traffic/AVOIDANCE_PLAN.md:46`

### Stage 6 (optional): World Map

15. **Now: a two-way hand-off.** In World 3D, a "View on map" button and hotkey write the camera target and the selected junction or vehicle to `requestMapView` in `world3d/target.ts`. The World Map reads it on mount.
    - **Later, if wanted: a 2D/3D toggle inside one adapter.** It reuses the Stage 4 overlay-mode pattern and `setRenderPaused`. The `worldmap.ts` mount becomes `mountWorldMap(stage, folder, host)` with show/hide.
    - **Not recommended: split view.** It needs one full-viewport renderer, both views pay full cost, and the 3D side shows the last bake next to live edits.

## Constraints

- **Game behaviour must not change.**
  - With default `drive`, `update` takes the original path: one `sim.step`, same dt, t and focus.
  - Game code never touches `rebuild`, `drive` or `debug`.
  - No editor or tweakpane imports in `src/traffic/*`.
  - `import.meta.hot` must be the literal call.
- **Fleet capacity** is `POOL` = 300 (`src/kits.ts:22`). The old preview used its own Fleet of 1000. Show "capped by fleet" in the stats and leave `POOL` as it is.
- **Overlays** go under `world.overlays` (in `worldRoot`), never directly under `stage.adapterRoot`. Otherwise rebasing every kilometre puts them in the wrong place.
- **`debug.sim`** is replaced on every quality change and every rebuild, so never cache it.
- **`overseerRole(id)`** is O(P) per call (`sim.ts:5934`). Keep the 128-ring cap and call it only while an overseer is active.
- No standalone preview pages. A verify `.mjs` script is fine.

## Verification

**Every stage:**
- Run `npx tsc --noEmit`, `npm test` (including `drive.test.ts`, `sim.test.ts` and `control.test.ts`) and `npx vite build`.
- Then `grep -l "tweakpane\|tp-dfwv\|dhaka-metro-editor" dist/assets/*.js` must print nothing.

**Stage 1:**
- Run `node tools/studio/verify-world3d.mjs`. The shots must match the pre-change run, memory must stay flat over 5 reloads, and the console must be clean.
- In the game, run `window.metroPerf()` at s 6900 and 12930 by day. Vehicle counts and ms must match `Docs/Features/traffic/BASELINE.md`.

**Stages 2-3:** add `tools/studio/verify-world3d-traffic.mjs`, which runs these checks:
- **Pause, step and scale:** pause and read vehicle positions twice; they must be equal. Step once; they must change. At scale 4, vehicles must cover about 4x the distance per second of scale 1.
- **Inspector:** screenshot it.
- **Overlays:** take shots with overlays on and off, and record frame time for each. Target: overlays add less than 1 ms mean, at Mirpur 10 and at s 12930.
- **Step time:** record ms/step with history on and off.
- **Memory:** do 5 reloads with a vehicle selected; memory must stay flat.
- **Rebase:** fly 1.2 km and check the overlays stay on the roads after a rebase.
- **Console:** must be clean.
- **Parity:** before Stage 5, take the same shot and ms/step from the old `?adapter=traffic`.

**Stage 4:**
- Mark a junction stand in 2D, return to 3D, and check it is used live.
- Ctrl+S writes `src/traffic/map.json`, and World 3D must not show "updated on disk".
- Frame time while 2D is shown must be about idle.

**Stage 5:**
- `?adapter=traffic` opens World 3D at J285 with no "Unknown adapter" toast.
- `grep -r "traffic-preview\|adapters/traffic" tools src Docs` must find nothing.

## Open questions for the user

1. **Where should the traffic marks editor live?** It covers junction marks, bus stops, routes and closed roads.
   - (a) A 2D mode inside World 3D, which is Stage 4 as written. Recommended.
   - (b) A slim "Traffic Map" adapter with a hand-off to World 3D.
   - (c) Later, as a layer of the World Map.
2. **World Map:** is the two-way G hand-off enough for now, or should the in-place 2D/3D toggle come straight after the traffic merge? Recommended: hand-off now, toggle later.
3. **Which roads get traffic when World 3D starts?** Either the roads the train sees, as in the game, or every road ever seen from the line, which was the old preview's default. The plan defaults to the game's rule.
