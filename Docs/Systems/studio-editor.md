# Studio Editor & In-Game Dev Inspector

Unified workbench (`npm run studio`, served at `/tools/studio/index.html`) plus a dev-only in-game drawer (`` ` `` in `npm run dev`). Both share the same Tweakpane schemas, disk-backed JSON configs, and live cross-tab sync (`BroadcastChannel` + Vite WebSocket relay).

**Rule:** Any new generator, shader, or visual preview must be added as a **Studio adapter** here — do **not** create new standalone `tools/*-preview/` HTML pages, duplicate sky/lighting/camera rigs, or spin up separate dev servers.

---

## Architecture

| Piece | File | Purpose |
|---|---|---|
| Shared stage | `tools/studio/stage.ts` | WebGL2 renderer, AgX, `createDayNight`, `atmosphere` sky dome, fog, shadows, `makePerson()`, Unity-like camera, `runBusy()` spinner, `clearAdapter()` |
| Adapter contract | `tools/studio/adapters/types.ts` | `StudioAdapter`, `MountedAdapter`, `CameraPreset`, `StudioStage` |
| Workbench shell | `tools/studio/main.ts` | Grouped sidebar, lazy adapter loader, preset bar, Tweakpane dock, `Ctrl+S` save, `localStorage` persistence |
| Vite dev plugin | `tools/studio/vite-editor-plugin.ts` | `apply: 'serve'` only: `/__editor/configs/:name`, `/__editor/tree-tex/:slot`, dynamic `virtual:tree-assets`, `editor:patch` WS relay |
| Config schemas | `src/editor/schemas.ts` | Typed `CONFIG_SCHEMAS` for Tweakpane + validation/clamping + **literal** `import.meta.hot.accept(...)` JSON boundary |
| Store & sync | `src/editor/store.ts`, `src/editor/sync.ts` | Dirty tracking, `POST /__editor/configs/:name`, `BroadcastChannel` + Vite WS echo-suppressed sync |
| Live registries | `src/editor/live.ts` | `registerLiveHandler` & `WeakRef` `registerLiveObject` (no-op in prod builds) |
| GLSL hot reload | `src/editor/shader-hot.ts` | Revisioned `customProgramCacheKey` wrapper (safe under `nightlight.patch()`) |
| Shared UI | `src/editor/panel.ts` | `buildConfigFolder`, `buildNavFolder`, `buildEnvControls` (reused in both Workbench and game overlay) |
| In-game overlay | `src/editor/overlay.ts` | Collapsible drawer imported dynamically behind `import.meta.env.DEV` |
| Dev navigation | `src/editor/nav.ts` | 16 stations + 6 landmarks + chainage teleport, `window.__dev`, backed by `world.focus(chainage)` |

---

## Recipe: Add a New Generator or Shader Preview

### 1. Create `tools/studio/adapters/<id>.ts`

```ts
import type { StudioAdapter } from './types'

export const adapter: StudioAdapter = {
  id: 'my-prop',
  label: 'My Prop',
  group: 'Assets', // 'Shaders' | 'World & Infra' | 'Assets' | 'Nature'
  summary: 'Short one-line description',
  hideGround: false,
  async mount(stage, panel) {
    // 1. Put everything under stage.adapterRoot (never stage.scene directly).
    // 2. Use root-relative URLs for public/ assets: '/materials/foo.webp', NOT './materials/foo.webp'.
    // 3. Use stage.makePerson() for 1.7 m scale figures instead of copying capsule code.
    // 4. Wrap slow/blocking rebuilds so the spinner paints before the main thread blocks:
    const state = { seed: 7 }
    const rebuild = () =>
      void stage.runBusy('Rebuilding my prop…', () => {
        // rebuild meshes under stage.adapterRoot
      })

    panel.addBinding(state, 'seed', { min: 0, max: 9999, step: 1 }).on('change', rebuild)
    rebuild()

    return {
      presets: [
        { label: 'Hero', eye: [18, 10, 26], target: [0, 3, 0], fov: 45 },
      ],
      update(dt, elapsed) {
        // optional per-frame animation
      },
      stats() {
        return `seed ${state.seed}`
      },
      onHourChange(hour) {
        // optional hook when the Stage hour slider moves
      },
      dispose() {
        // dispose any configFolder handles, listeners, render targets, or custom resources.
        // Mark cached singleton textures/geometries with userData.shared = true so clearAdapter() skips them.
      },
    }
  },
}
```

### 2. Register it lazily in `tools/studio/main.ts`

Add an entry to `ADAPTERS`:

```ts
{
  id: 'my-prop',
  group: 'Assets',
  label: 'My Prop',
  summary: 'Short one-line description',
  cameraMode: 'orbit', // legacy field; unified Unity-style camera is always active
  loader: () => import('./adapters/my-prop.ts'),
},
```

### Camera & Viewport Conventions

- Do **not** create a `WebGLRenderer`, sky dome, fog rig, or `OrbitControls` inside an adapter.
- The viewport uses a single Unity-like camera (right-click context menu is disabled):
  - **LMB drag:** orbits around the center-of-view raycast hit (shows green ring reticle).
  - **RMB drag:** free-look; hold **RMB + WASD / Q / E** (+ **Shift** fast) to fly, wheel adjusts fly speed (shows center crosshair).
  - **MMB / Shift+LMB drag:** pan along view right/up (shows center crosshair).
  - **Wheel:** dolly zoom scaled to center raycast distance.
- Only attach raycastable meshes to `stage.adapterRoot` (invisible overlay discs with `transparent && opacity < 0.3 && !depthWrite` are automatically ignored when picking the orbit center).

---

## Recipe: Make Parameters Live-Editable & Saved to Disk

1. **Create a seed JSON** next to the system (e.g. `src/my-system/params.json`).
2. **Allowlist the file** in `CONFIG_FILES` inside `tools/studio/vite-editor-plugin.ts`.
3. **Add its type & schema** in `src/editor/schemas.ts`:
   - Add the key to `ConfigName` (`src/editor/types.ts`).
   - Add the schema entry to `CONFIG_SCHEMAS` with `min`, `max`, `step`, `folder`, and optional `note`.
   - **Add the relative JSON path to the literal `import.meta.hot.accept([...])` array** at the bottom of `src/editor/schemas.ts`. (It must be a literal `import.meta.hot.accept` call — never alias `import.meta.hot` to a variable or Vite's AST transform will miss it and full-reload the page on Save.)
4. **Consume & subscribe in runtime code:**
   - Read initial values from `./params.json`.
   - Register `registerLiveObject` / `registerLiveHandler` (`src/editor/live.ts`) to mutate existing uniforms/settings in place.
   - Add `if (import.meta.hot) { import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('mySystem', m)) }`.
   - For `onBeforeCompile` shaders, wrap the compile function with `attachHotCompile` (`src/editor/shader-hot.ts`) **before** calling `nightlight.patch()`, so GLSL edits bump `customProgramCacheKey` without colliding with `nightlight.ts`'s `WeakSet`.
5. **Mount in UI:** call `buildConfigFolder(panel, 'mySystem', { expanded: true })` inside your adapter (and dispose it in `dispose()`), and add it to the in-game drawer (`src/editor/overlay.ts`) if it should be tweaked in the full Dhaka Metro world.

---

## World Map editing

The **World Map** adapter (`tools/studio/adapters/worldmap.ts`, code in `tools/studio/worldmap/`) edits the game's map data over Esri satellite imagery (a tracing backdrop only). **The files in `mapdata/` are the single source of the map**: the game's corridor, roads, landmarks and footbridges are baked from them (`npm run map:bake`) and nothing is fetched from any outside map service. Never re-import from or refer to an outside map source; fix the data here.

### Tools and hotkeys

The palette is a vertical toolbar on the left edge of the map, under the title: one button per tool with its hotkey, then **Snap**, the **New** list (what the drawing tools make) and **Controls**. The active tool's one-line hint shows in a small chip at the bottom of the map; **Controls** (or `?`) opens a popover with the tool's full help, such as every select-tool gesture. Hotkeys never use `h` or digits 1-9, which belong to the Studio shell.

| Key | Tool |
|---|---|
| `V` | Select: click, Shift-click adds, drag empty ground box-selects (features fully inside), drag a selection to move all of it, drag a corner to reshape, drag an edge middle to add a corner, Ctrl-click a corner or Delete on a clicked corner removes it (never below 3 points) |
| `P` | Polygon: click adds a point, Enter or double-click finishes, Backspace removes the last point, Esc cancels |
| `R` | Oriented rectangle: three clicks (one edge, then the depth) |
| `T` | Tree: one click |
| `L` | Line: a row of trees at the spacing in the "New" settings (default 8 m), or a wall when New is Wall (drawn at its thickness); Enter or double-click finishes, Backspace removes the last point |
| `B` | Footbridge, in two modes (buttons under the palette, or press `B` again): **Line**, hover a road and a bridge square to it is fitted from the baked road widths, click adds it; **Roundabout**, hover near a junction of the baked roads (40 px) and it snaps to its centre, click adds a junction bridge with arms along the diagonals between the roads that meet there (a default X of four 20 m arms on free ground) |
| `M` | Viaduct sections, in five modes (buttons under the palette, or press `M` again to cycle): **Pier**, **Portal**, **Heavy**, **Bridge** (two clicks on the track paint a section) and **Split** (one click cuts a section in two); see Viaduct sections below |
| `O` | Wall around selection (Select tool, with buildings, areas or zones selected): a closed wall round each, see Walls below |
| `G` | View in 3D: opens World 3D (below) at the cursor |
| `Shift+G` | View in game (see below) |
| `?` | Show or hide the controls of the active tool |
| `N` | Snapping on or off (corners, edges, right angles); hold Alt to skip it for one click |
| `Ctrl+C` / `Ctrl+V` / `Ctrl+D` | Copy, paste at the pointer, duplicate 4 m away (one step, fresh ids; zones and footbridges too) |
| `Ctrl+Z` / `Ctrl+Y` | Undo, redo |
| `Delete` | Delete everything selected, as one step |

What the polygon, rectangle, tree and line tools make is chosen in the **New** list: building, area (green, bare ground, scrub, paved, water), tree region (a green area with 150 trees per hectare), building zone, tree, tree row, wall. Defaults for it are in the Properties folder when nothing is selected and are kept in `localStorage` (`dhaka-studio.worldmap-defaults.v1`). Drawing onto a hidden layer shows it; a **locked** layer refuses.

### Layers

"Map data layers" turns each layer on or off and has a **lock** checkbox per editable layer (buildings, land cover and water, trees, building zones, footbridges, viaduct sections, walls): locked layers cannot be picked, box-selected or drawn on. Land cover is coloured by kind. Building zones are dashed outlines; **Zone lots (preview)** draws the lots the bake will make, and **Scattered trees (preview)** the trees it will scatter (from 0.3 px/m). Footbridges show the deck with stair marks; landmarks are read-only boxes. **Viaduct sections** are one filled band per section along the viaduct centre, coloured by type (pier, portal, heavy, bridge), with a tick at each boundary and the type and length when zoomed in; the layer id is `viaductSections`. **Walls** are cream lines at the wall's thickness (at least 1.5 px), with a gap at each gate.

Each layer toggle has a tooltip that says what it shows. Some names are not obvious: **Streets (frozen, old)** are the old street pieces, still used for facade direction and the map view; **Road centrelines (map data)** are the editable road graph the solver builds roads from; **Road surfaces (last bake)** is the road geometry the last bake produced.

### Legend

The **Legend** folder in the inspector (open the first time, then as you left it) explains every line and fill: buildings, each land cover kind, trees, zones and their lot preview, scattered trees, roads, the track, stations, the four viaduct section types, corridor band, chunk boundaries, footbridges, landmarks, error and warning markers, the selection, corner and edge handles, snap markers and the imagery. Its swatches are drawn from `tools/studio/worldmap/palette.ts`, the same colours the layers, previews and tools draw with: change a colour there and the map and legend change together. Add a line to `legend.ts` when a new layer is drawn.

### View in 3D

**View in 3D (G)** in the Map data folder switches to the **World 3D** adapter (below) at the selection, or at the middle of the view when nothing is selected (the button), or at the point under the cursor (hotkey `G`). The camera stands 45 m behind the spot and 30 m above it, looking at it, and backs off when the selection is large. World 3D shows the **last baked** map, so the same prompt as for the game appears when you have unsaved changes or saved changes that are not baked yet: **Save + bake, then view** (refuses while the checks find errors; it waits a moment after the bake so that the file watcher does not call it an outside change) or **View the last bake anyway**. The page is not reloaded.

### View in game

**View in game (Shift+G)** in the Map data folder opens the real game in a new tab at the chainage nearest to the cursor (hotkey `G`) or to the middle of the view (the button), with a free camera 45 m behind and 30 m above the spot, looking at it, at 15:30. (Shift+G was plain G before World 3D took that key.) The game shows the **last baked** map. With unsaved changes, or changes saved but not baked in this session, nothing opens: the note says so and offers **Save + bake, then view** (it refuses while the checks find errors) or **View the last bake anyway**. Dev only: the game reads `?chainage=<m>`, optionally `&x=<m>&z=<m>` (look at that map point) or `&side=<m>&height=<m>` (a spot beside the track), in `src/editor/url-view.ts`, loaded behind `import.meta.env.DEV`, so production builds have no trace of it. The camera is the game's free camera (`WASD`, `Q`/`E`, `V` to exit), so you can fly anywhere afterwards.

### Convert to

The Properties folder has a **convert to** list and a **Convert** button for a selection that can be converted; it is one undo step, the new features get fresh ids, the originals are deleted and the outline is kept (rings with holes stay for buildings and areas; a zone keeps only its outer ring). Selected buildings, areas (any kind) and zones can become any of building, area (green, bare ground, scrub, paved, water), tree region (green, 150 trees per hectare), building zone, or a **tree row**: trees every row spacing (the "New: Tree row" setting, 8 m) along the polygon's longest edge or its whole outline. Points that fail the checks (on a road, in another building, on the line) are skipped and the message says how many trees were made and skipped. Three or more selected trees become a **tree region**: the convex hull of the trees, which are deleted. The new features take the "New" defaults (building height, zone floors and lots, trees per hectare of an area or tree region, tree species and park flag). The geometry is in `src/worldmap/convert.ts` (tested in `convert.test.ts`).

### Junction footbridges

A junction footbridge is a footbridge over a roundabout or junction, built by the generator's junction type (an X for four roads, a Y or T for three; see `Docs/Features/overbridge/GUIDE.md`). On the map it is a deck per arm with a square landing at the end of each arm and an arrow run of stairs. Arms from the roads run along the diagonals between each two neighbouring roads; the length puts the landing in the middle of the footpath corner of the baked junction, or `(inner + max(foot / 2, 1.7)) / sin(gap / 2)` when no corner is found (`autoArms` in `src/worldmap/junction.ts`). Select it to edit: the Properties folder has the seed, deck width, footpath, island, roof and rotation, and for each arm the angle (degrees), length and stair headings (degrees, comma separated), with **Add arm**, **Remove arm** and **Rebuild arms from roads**. Drag a white landing square with Select to move an arm's angle and length (1 degree and 1 m steps, Alt for free). The checks want 2-8 arms, lengths 8-80 m, footpath 1-8 m, island 0-20 m, and an arm that passes under the viaduct is a warning, not an error (the Mirpur 10 X bridge does exactly that, standing on the roundabout); keep its landings clear of the pier columns.

### Viaduct sections

A viaduct section is a stretch of the viaduct (chainage `start` to `end`) with the kind of support the planner uses there: `pier`, `portal`, `heavy` or `bridge` (see `mapdata/README.md`; the bridge geometry is not built yet, so a bridge section is saved and the planner reports "bridge not built yet"). They were seeded from the planner (67 sections) and are adjusted by hand; the planner only takes the type from a section, pillar positions do not move, and a support never stands on a road.

- **Mark (M):** pick Pier, Portal, Heavy or Bridge, click the start on the track, then the end; a live band shows between the first click and the pointer. The section is painted over whatever is there (covered sections are deleted, overlapped ones trimmed or split, a leftover under 10 m is absorbed). It cannot cross a station and stays between two stations, at least 10 m long (a bridge 40-120 m). Ends snap to station edges and to other boundaries within 8 px (**Snap**, `N`), otherwise to whole metres; Alt gives tenths of a metre with no snapping. Esc cancels the first click. **Split** cuts the section under the pointer in two of the same type (refused on a bridge and when a part would be under 10 m).
- **Select:** a click picks the band (after footbridges, before land cover and roads: hide or lock the layer to reach what is under it). A selected section has a white square at each end: drag one to move that boundary; a neighbour that touches it moves with it, in one undo step. Dragging the body does nothing, sections are left out of box-select and copy / paste / duplicate, and Delete removes the section and leaves a gap (the planner puts supports there itself and a warning says so).
- **Properties:** type, start and end (the same rules as dragging), a read-only line with the length, how many supports the planner put in the section and how many are the type asked for, and the checks and the planner's notes for it. There is no Convert.
- **Warnings:** 250 ms after a section changes, and after a bake changes the roads, the Studio runs the planner (`planLine6`) on the sections as drawn and shows its `sectionIssues` as warning markers at the spot on the viaduct, in Next issue and in Properties (`tools/studio/worldmap/viaduct-check.ts`; it builds the road sections once, about a second after the map opens). A "heavy block replaced by a heavy portal frame" note is a heavy section where the median is too narrow, which is accepted. The messages are listed in `mapdata/README.md`.
- **See it:** Save, Bake, then **View in 3D (G)** at the section: World 3D shows the baked supports.

The code is `tools/studio/worldmap/viaduct-tool.ts` (the tool), `viaduct-draw.ts` (bands, snapping), `viaduct-check.ts` (planner warnings), the `viaductSections` layer in `layers.ts`, and the geometry in `src/worldmap/viaduct.ts` (`paintSection`, `splitSection`, `moveBoundary`, tested in `viaduct.test.ts`, `edits.test.ts` and `spatial.test.ts`).

### Walls

A wall is an open line with a type, height, thickness, seed and overlay density (see `mapdata/README.md` and [walls.md](walls.md)).

- **Draw:** pick **Wall** in the New list and use Line (`L`): each click adds a point, Enter or double-click finishes, Backspace steps back, Esc cancels. The rubber band is drawn at the wall's thickness. A wall needs at least 2 points and 1 m; points are rounded to 0.1 m and the seed is the id number. The New defaults are type, `h` (2.4 m), `t` (0.25 m) and overlays (0.4).
- **Select and edit:** a click picks a wall by its line (after footbridges, before viaduct sections and land cover). A selected wall is drawn as a line with a white square at each point and a diamond at each segment middle (none from the last point back to the first): drag a square to move a point, a diamond to add one, Ctrl-click a square to remove it (never below 2). Points snap to other walls' points and sides and to building, area and zone outlines. Copy, paste, duplicate, move and Delete work as for other features.
- **Properties:** type, `h` 1-5, `t` 0.1-0.6, seed, overlays 0-1, a read-only line with the length, post count and gates, and the checks. The checks refuse turns over 135 degrees, lines under 1 m and gates in the wrong place, and warn about a wall that crosses itself, crosses a road or is over 300 m from the track.
- **Gates** (`gates` in the file) have no tool yet: add them by hand in `mapdata/walls.json` (Fill walls and Wall around place them).
- **Fill walls** (Map data folder): walls along the back of the footpaths of every road near the line (main to minor roads), in the gaps between buildings, along open lots and parks, with gate openings every 25-40 m on long walls; left open at junctions, side roads, buildings that front the street, the viaduct band, stations, pillar footprints, footbridges, landmarks and water. The type follows the land behind: parks brick with railing, bare ground and open lots chain-link, built land plastered. One undo step; the note reports the count, kilometres and gates by type (the full report, with what was left open and why, is in the console as `[worldmap] fill walls`). Generated walls carry `gen: true`; running Fill again replaces only those, so a second run changes nothing. Editing or pasting a generated wall makes it yours (the flag goes) and Fill leaves it alone. Hand-drawn walls are never touched. **Clear generated walls** deletes every flagged wall. The whole line takes about 6 seconds.
- **Wall around selection (O)** (button in Map data, or `O` with the Select tool): a closed wall round each selected building, area or zone, pushed out by half its thickness and about 0.1 m, its two ends meeting in the middle of the longest side (one shared post), one gate on the side nearest a road; type by the land (building and zone plastered, green and water brick with railing, bare and scrub chain-link). One undo step; the walls are yours (no `gen`).
- **See it:** Save, Bake, then **View in 3D (G)**: World 3D builds the wall with the game's code; its Layers row is **Walls**.

The code is the `walls` branches of `tools/studio/worldmap/` (factory, draw-tools, select-tool, properties, layers, clipboard, `wall-fill.ts` for Fill and Wall around), `shapesOf` / `withShapes` in `src/worldmap/spatial.ts`, the joint planning in `src/worldmap/walls.ts`, and the bulk walls in `src/worldmap/wallfill.ts` (see [walls.md](walls.md)).

### Properties

The Properties folder follows the selection; an edit is one undo step on every selected feature of the layer (`Set h of 5 buildings`). It shows the checks (errors stop the bake) for the selected feature, the lot count of a zone with a **Convert to buildings** button (deletes the zone and adds its lots as buildings, one step), the estimated tree count of an area, what the generator makes of a wall (`80.6 m · 29 posts · 1 gate`), and **Re-fit to road** for a footbridge.

### Save and bake

`Ctrl+S` or Save writes the changed layers to `mapdata/` (the dev server refuses if the files changed on disk or the checks find errors). Unsaved edits are kept in `localStorage` as a draft. **Bake** (or `npm run map:bake`) packs the data into `public/route/corridor.bin.gz`, `public/route/roads.bin.gz`, `src/landmarks.data.ts`, `src/footbridges.data.ts`, `src/viaduct.sections.data.ts` and `src/walls.data.ts`; the report names which changed. Commit the data and the baked files together. A bake that rewrites `src/landmarks.data.ts`, `src/footbridges.data.ts`, `src/viaduct.sections.data.ts` or `src/walls.data.ts` does not reload the Studio (the dev plugin tells the page with `editor:asset-changed` instead); World 3D marks itself as updated on disk and **Reload baked world** (or the Reload button of the notice) re-reads them.

## World 3D

The **World 3D** adapter (`tools/studio/adapters/world3d.ts`, glue in `tools/studio/world3d/`) shows the **baked** Line 6 world drawn by the game's own `scenery()` on the shared Studio stage: the same buildings, roads, viaduct, stations, footbridges, landmarks, trees, water, traffic and street lamps, with the Studio's sky, fog, shadows and post chain, under the free-fly camera (RMB + WASD / Q / E, wheel for speed; LMB orbits around the point under the middle of the view). It is the place to look at what you edited and baked in the World Map: switch with **View in 3D (G)** from the map, the sidebar, or the address `?adapter=world3d&chainage=<m>` or `&x=<m>&z=<m>`. It is also where the traffic is debugged and marked: the old `?adapter=traffic` address opens it at the Mirpur 10 crossing (J285).

- **Shown first, then streamed:** a mount builds only what is nearest the start (`scenery()`'s `nearOnly` option: one station section, one viaduct segment, four road meshes, plus the buildings in view), shows the world, and streams the rest in the frame loop. The Status line reads `Streaming… n left` until it is done, and the load timings table (`[world3d] load timings`, with its `first view` and `all streamed` rows) is logged after that.
- **Reload baked world** in the View folder (or the "updated on disk" notice) re-reads the baked corridor, roads and the four `src/*.data.ts` files without restarting the Studio, and keeps the camera. The baked arrays are re-imported with a cache-busting query and copied in place into the arrays the game modules hold (`landmarkSites`, `footbridgeSites`, `viaductSections`, `wallSites`).
- **View on map (G)** in the View folder opens the World Map at the selected vehicle (or, in the marks editor, the selected junction), else at where the view looks.
- **Jump to** has a station list, a chainage and a map x, z. Jumps over about 400 m show the spinner while the area is built. The camera pose is kept in surveyed metres; the drawing origin follows the camera (rebased every kilometre, `stage.setOrigin`).
- **Resolution** defaults to the game's own cap (pixel ratio 1.65 and 3.1 million pixels); the Studio default and a lower setting are in the list. The Stage quality list drives the LOD profile and the traffic quality as in the game (the game's Auto is not offered here, so far buildings and trees can differ from the game's default).
- The status line shows the kilometre and nearest station, the LOD counts of buildings, trees and vehicles, and the frame time.
- **Differences from the game:** no train, cab, station spot lights, lamp glare sprites or reflection probes; streaming follows the camera instead of the train; the traffic runs. Clicking and orbiting only pick the ground and the buildings' shadow blocks, since the buildings' own geometry is freed once uploaded.
- **Layers** shows and hides parts of the world: Terrain (with Ground, Land cover and Water under it), Roads, Street lights, Traffic, Deck / girders, Piers / portals, Track, OHE, Stations, Buildings, Unique buildings, Trees, Footbridges and Walls; Train is listed but disabled, since this viewer has no train. **All**, **None**, and per row **Solo** (or Alt+click the row). The choice is kept in `localStorage` (`world3d.layers`). A hidden layer casts no shadow, and hiding Traffic also skips its drawing work (the simulation still runs). Station passengers and the station's own columns belong to Stations. With Ground hidden, land cover and water write depth so that the sky does not paint over them.
- To add a part to the layers (`world3d/layers.ts`), give its object under the world a name listed in `NAMED` or set `userData.layer` where the game creates it. Anything unclaimed stays visible. The viaduct's four parts are draw groups of merged meshes, cut with `setGroupVisible` (`src/viaductgen/lod.ts`).
- Each mount logs one console table, `[world3d] load timings` (also `window.__world3dTimings`): the time of each loading step, `  | ` marking those that run side by side. `scenery()` and `loadKits()` report their steps through an optional `mark` callback that the game does not pass.
- **Traffic** (`world3d/traffic-panel.ts`) drives the game's own traffic, the one `scenery()` built: **Pause**, **Time scale** 0.25-8, **Step 0.1 s**, **Traffic follows** (view centre or train), **Roads with traffic** (seen by the train now, as in the game; ever seen; all), **Record history**, **Overlay & labels** (queues, waiting bays, junction names, overseer rings), **Restart traffic**, the overseer and step-time lines, and the `params.json` tuning folder (a change rebuilds the sim after 500 ms). Click a vehicle to inspect it (chosen way, what holds it, history; Esc closes). The presets 1-4 are Mirpur 10, Train eye, Street and Above; the last three look at the view centre. Drawing is in `world3d/traffic-overlay.ts`, under `world.overlays` in surveyed metres. Check with `tools/studio/verify-world3d-traffic.mjs`.
- **Marks editor (2D)** (in the Traffic folder, `world3d/traffic-editor.ts`) lays a top-down road map over the view for junction marks, road bus stops, bus routes and closed roads (`src/traffic/map.json`). While it is open the 3D view is not drawn and the traffic stands still; leaving it rebuilds the live traffic from the edited marks. It starts at the view centre and follows **Jump to**; **Whole network** is on its card. The **Marks** line shows unsaved edits, which are kept as a draft in `localStorage`, are applied to the live traffic (also after a reload) and are written by **Save marks** or Ctrl+S, or thrown away by **Discard unsaved marks**.
- Memory: the vehicle, tree and building models are built once and shared by every mount (`world3d/kit.ts`); everything else of a world is disposed when you leave or reload, and `tools/studio/verify-world3d.mjs` (dev server on port 5311) checks that the GPU memory stays flat over five reloads.

### Files and encodings

| File | Holds | Baked into |
|---|---|---|
| `buildings.json` | footprints, `h`, `style`, `tint`, optional `family` | corridor: param `style + 8*tint + 128*family` (family = index in `BUILDING_FAMILIES` + 1, 0 for automatic) |
| `areas.json` | `kind` green / bare / scrub / paved / water, optional `trees` per hectare, `species`, `seed` | corridor: water is its own group; the others are green-group polygons with param `COVER[kind]` (green 0, bare 1, scrub 2, paved 3) |
| `trees.json` | points, `park`, optional `species` | corridor tree groups: param `park (1) | 2*species`, species = index in `TREE_SPECIES` + 1, 0 for automatic |
| `zones.json` | a ring, floors, density, lot size, gap, styles, seed | **expanded at bake** by `zoneLots` into buildings (not stored in the data) |
| `footbridges.json` | straight: `x`, `z` (middle of the median), `dir`, road widths, deck width, stairs, roof. Junction (`"kind":"junction"`): `x`, `z` (centre of the junction), `dir` (turns the arm frame), `width`, `roof`, `footpath`, `island`, `seed`, `arms` (`angle` rad from +x toward +z, `length` to the middle of the corner landing, `stairs` headings) | `src/footbridges.data.ts`, built in the game by `src/footbridges.ts` (a junction through `buildOverbridge` with `rotation.y = -dir`) |
| `viaduct-sections.json` | stretches of the viaduct in chainage metres: `type` (`pier`, `portal`, `heavy`, `bridge`), `start`, `end`. Seeded from the planner (`node scripts/map/seed-viaduct.mjs`), then the source of truth; a stretch with no section keeps the automatic supports, and no support ever stands on a road | `src/viaduct.sections.data.ts`, read by `planLine6(sections, viaductSections)` in `src/viaductgen/plan.ts`; a section the planner cannot honour (bridge not built yet, no room off the carriageway) comes back in `sectionIssues` |
| `walls.json` | `type`, `h`, `t`, `seed`, `overlays`, open `line`, optional `gates` (`at`, `width`, `kind`) | `src/walls.data.ts` (each wall with the chainage range it covers and how its two ends join other walls), built in the game by `src/walls.ts` |
| `streets.json`, `road-nodes.json`, `roads.json`, `landmarks.json` | frozen street pieces, the road graph, landmark sites | corridor, `roads.bin.gz`, `src/landmarks.data.ts` |

Scattered trees of an area come from `scatterTrees` at bake time, anchored to a world grid so that moving one corner only changes the trees near it. See `mapdata/README.md` for the file format.

## Walls page

The **Walls** adapter (`tools/studio/adapters/wall.ts`, group World & Infra) shows six sample walls built by `src/wallgen` with the game's wall material: a straight 24 m wall with a 3.5 m gate, an L corner, a 120 degree arc in 5 degree steps, a 15 degree bend with a short wall drawn up to its face (a T join), and a 135 degree corner (the lines are in `tools/studio/adapters/wall-samples.ts`). The panel sets type, height, thickness, seed and overlay density, forces LOD 0, 1 or 2 or leaves it automatic, and shows the overlay rectangles and LOD colours; the **Walls** (`src/wallgen/params.json`) and **Architecture** config folders below edit the generator and shader live (shader numbers without a rebuild, shape numbers with one). Presets: Street eye, Corner close-up, Overview 40 m, Far 250 m. The stats line gives triangles per level, pieces, posts and overlays.

`node --experimental-strip-types Docs/Features/walls/export-samples.ts` writes the same samples (LOD0 and LOD1, vertex colours) to `Docs/Features/walls/walls-samples.glb` for Blender; `node Docs/Features/walls/capture-studio.mjs [port]` takes the screenshots in `Docs/Features/walls/shots/`. See [walls.md](walls.md).

## Production & Automation Rules

- Keep `tweakpane` as a `devDependency`. Never import `src/editor/overlay.ts`, `src/editor/panel.ts`, or `tweakpane` unconditionally from game code — use `if (import.meta.env.DEV) { import(...) }`.
- In Playwright scripts, use `window.__dev.teleport('landmark-conference')` (or `station-0`..`station-15`, `landmark-museum`, `landmark-sonargaon`, `landmark-mosque`, `landmark-curzon`, `landmark-stadium`, `teleportChainage(m)`). Do **not** use `page.route` to patch `src/flycam.ts`.
- Leave existing `tools/*-preview/` standalone offline builders intact unless asked to remove them.

## Verification Checklist

1. `npx tsc --noEmit` → exit `0`.
2. `npm test` → all tests pass (includes `src/editor/schemas.test.ts` and `src/editor/sync.test.ts`).
3. `npx vite build` → succeeds, and `dist/assets/*.js` contains **zero** matches for `tweakpane` / `tp-dfwv` / `dhaka-metro-editor`.
4. Open `npm run studio`, load your adapter, test LMB orbit / RMB+WASD fly / MMB pan / rebuild spinner, and confirm zero console or page errors.
