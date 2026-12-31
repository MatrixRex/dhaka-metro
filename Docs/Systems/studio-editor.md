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

**Header toolbar** (every adapter, new ones included, with nothing to wire up): **Draw mode** (Shaded, Solid, Roughness, Normals), **Wireframe** overlay and **HDRI**. Camera presets are in the dropdown at the bottom right.

Roughness and Normals (`tools/studio/view-modes.ts`) show each built-in lit material's own shaded value (roughness as grey, world normal as RGB), with no post-processing. Unlit materials, and Lambert or Phong in the roughness view, are dark violet. The vehicle shader shows its own normal, and its gloss inverted as roughness; other `ShaderMaterial`s (water, tree cards, glare) draw as usual. A new one joins in as described at the top of `view-modes.ts`.

**Test HDRI** (header **HDRI** button, settings under its ▾, `tools/studio/hdri.ts`): a made-up HDR surrounding (sun disc, sky, skyline blocks, dark ground) to check reflections in any adapter. **HDRI** puts it in `scene.environment`, **Intensity** scales it, **Show behind** draws it in place of the sky, **Rotation** turns it. Off on every page load. It adds diffuse light as well as reflections, is not blocked by roofs or walls, and does not reach materials with their own `envMap` (`nightlight.reflect`: parts of the train, cab, saloon, landmarks) or ones that are not Standard or Physical.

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

## Mesh inspector

**Inspector** in the Stage folder, in every 3D adapter (off at first; off, it does nothing). A click without a drag selects what is under the cursor. **Scope** is *Part* (the triangles joined to the clicked one through shared positions; merged meshes such as a shop need this) or *Mesh* (the whole object, or the clicked instance). Edge overlays, each with a toggle: **UV seams** (magenta), **hard edges** (cyan: the normals differ across the edge; face normals for flat shading) and **open borders** (yellow). **UV view** shows the selection's `uv` over the material's `map` (else a checkerboard); it is the attribute as stored, so what a shader samples from other coordinates is not shown. A hidden LOD keeps the selection until it is shown again; a rebuild drops it. The code is `tools/studio/inspect/` (the analysis, tested, in `edges.ts`).

---

## World Map editing

The **World Map** adapter (`tools/studio/adapters/worldmap.ts`, code in `tools/studio/worldmap/`) edits the game's map data over Esri satellite imagery (a tracing backdrop only; served within 600 m of the line's bounding box and over the places in `EXTRA_AREAS` of `src/worldmap/tiles.ts`, the Diabari depot). **The files in `mapdata/` are the single source of the map**: the game's corridor, roads, landmarks and footbridges are baked from them (`npm run map:bake`) and nothing is fetched from any outside map service. Never re-import from or refer to an outside map source; fix the data here.

### Edit by layer

The **Edit** bar under the 2D / Split / 3D switch says what is being worked on; `Tab` goes to the next group, `Shift+Tab` to the one before. The choice is kept.

| Group | Can be edited | Tools |
|---|---|---|
| All | everything | all |
| Roads | roads, crossings, corners, islands | Draw road, Split, Corner, Round, Island |
| Structures | footbridges | Footbridge |
| Metro | the line's control points, stations and entrances, viaduct spans and pillars, drawn tracks, crossovers and scissors | Draw track, Crossover, Scissors |
| Buildings & walls | buildings, building zones, walls | Polygon, Rectangle, Line |
| Land & trees | land cover, water, trees | Polygon, Rectangle, Tree, Line |

In a group only its features can be picked, on the map and in 3D, and the others are drawn faintly. A click goes through what belongs to another group; when there is nothing else under the pointer, a note says where that is edited. The New list and the buttons of Map data show only what fits. The hotkey of a tool of another group switches to that group. Rounding the corner of a building or an area needs **All**, since Round is a road tool. **Solo** at the end of the Edit bar (not in All) draws only the layers of the chosen group over the imagery, with the selection and its handles; the issue markers of other things, the corridor band, chunk boundaries and the old track and station layers go too. It lies over the layer checkboxes and does not change them; turning it off gives them back. In 3D only the group's parts and the ground are drawn (Metro: deck, piers, track, OHE and stations), and the **3D layers** checkboxes stay as they were. The choice is kept. What a group keeps is `shows` (map drawings) and `scene` (3D layers) in `EDIT_GROUPS`.

The groups are `EDIT_GROUPS` in `tools/studio/worldmap/edit-groups.ts` (tested in `edit-groups.test.ts`; in the browser: `node tools/studio/verify-edit-groups.mjs`).

### Tools and hotkeys

The palette is a vertical toolbar on the left edge of the map, under the title: one button per tool with its hotkey, in groups (Roads, Structures, Metro, Land and buildings; `GROUPS` in `toolbox.ts`), then **Snap**, the **New** list (what the drawing tools make) and **Controls**. The active tool's one-line hint shows in a small chip at the bottom of the map; **Controls** (or `?`) opens a popover with the tool's full help, such as every select-tool gesture. Hotkeys never use `h` or digits 1-9, which belong to the Studio shell.

| Key | Tool |
|---|---|
| `V` | Select: click, Shift-click adds, drag empty ground box-selects (features fully inside), drag a selection to move all of it, drag a corner to reshape, drag an edge middle to add a corner, Ctrl-click a corner or Delete on a clicked corner removes it (never below 3 points) |
| `P` | Polygon: click adds a point, Enter or double-click finishes, Backspace removes the last point, Esc cancels |
| `R` | Oriented rectangle: three clicks (one edge, then the depth) |
| `T` | Tree: one click |
| `L` | Line: a row of trees at the spacing in the "New" settings (default 8 m), or a wall when New is Wall (drawn at its thickness); Enter or double-click finishes, Backspace removes the last point |
| `B` | Footbridge, in two modes (buttons under the palette, or press `B` again): **Line**, hover a road and a bridge square to it is fitted from the baked road widths, click adds it; **Roundabout**, click where the middle of the bridge goes: it stays exactly there, and the arms reach to the footpath corners of the crossing within 25 m (a default X of four 20 m arms on free ground) |
| `W` | Wall around selection (Select tool, with buildings, areas or zones selected): a closed wall round each, see Walls below |
| `D` | Draw road: click points, Enter or double-click finishes, Backspace removes the last point, Esc cancels. The ends snap to a crossing, else to a road (which is split there); every road crossed gets a node and both are split. Alt (or snapping off) leaves a click where it is |
| `Y` | Draw track: hand-drawn metro tracks, see Drawn tracks below |
| `J` / `U` | Crossover / Scissors between two tracks side by side, see Crossovers and scissors below |
| `X` | Split road: click a road to cut it in two at a new node, so each part can have its own type and width |
| `C` | Corner: drag from one road's kerb to another's to set the kerb of a crossing by hand (see Corners and islands) |
| `I` | Island: draw a raised traffic island like a polygon (see Corners and islands) |
| `G` | View in 3D: the live 3D view beside the map, at the cursor |
| `Shift+G` | View in game (see below) |
| `?` | Show or hide the controls of the active tool |
| `N` | Snapping on or off (corners, edges, right angles); hold Alt to skip it for one click |
| `Ctrl+C` / `Ctrl+V` / `Ctrl+D` | Copy, paste at the pointer, duplicate 4 m away (one step, fresh ids; zones and footbridges too) |
| `Ctrl+Z` / `Ctrl+Y` | Undo, redo |
| `Delete` | Delete everything selected, as one step |

**Roads: points and straight pieces.** A road is straight from its point `a` to its point `b`; it bends only at a point where exactly two roads meet, which is rounded by that point's **bend radius** (automatic by road type, 60 m main roads to 8 m lanes, limited by what fits; 0 is sharp). Widths, kerbs and footpath belong to the points; type, surface, one-way, name, median and fence to the road. The geometry is in `src/worldmap/bend.ts` (the only road line), `roadedit.ts` and `roadchain.ts` (what the solver is given).

**Select and roads.** Click a road or a road point to select it (near its line a road is picked before land cover and building zones). Drag a road's line to add a point there and move it. Drag a round point to move that point alone, also at a crossing, with its roads following; a moving road shows a dashed line where it was and the distance moved. Dropped within 3 m of another point it becomes that one. **Ctrl-click** a point removes it. `Delete` removes the selected roads and then the points nothing uses. Roads are left out of box-select, copy, paste, duplicate and convert. Nothing here needs a bake to show; Bake publishes it to the game. While you drag a road, or change it again before the last edit is worked out, that road and the crossings it reaches stay as they were shown; only the other roads are replaced (`src/worldmap/hold.ts`). Check the tools in the browser with `node tools/studio/verify-road-edit.mjs` (starts its own server on port 5312, saves nothing).

**Corners and islands.** These make a crossing's kerbs match the real ones in the satellite picture. Both show on the finished roads at once, and Bake publishes them to the game.

- **Corner (`C`).** Press on one road's kerb, drag to the other road's kerb and let go (or click one, then the other). The ends snap to the kerbs of the finished roads, also a little past the end of a kerb, where the real corner often starts. **Alt** (or snapping off) leaves a point where it is; it still takes the direction of the nearest kerb within 25 m. The radius starts at the largest that fits and is shown while you drag. Two kerbs side by side, with a strip of ground between the roads, are closed with a rounded end. A corner drawn where one already is replaces it.
- **Changing a corner.** Pick **Select** (`V`) and click its line. Drag a square end along the kerbs, or drag the round handle in the middle of the curve to change the radius. Properties has a radius slider, the largest radius that fits, and Delete (the `Delete` key works too). A corner is not moved or copied as a whole, and box-select leaves it out.
- **Red corner.** A corner that reaches no crossing is drawn red, and the status line under the Map data buttons lists its id.
- **Island (`I`).** Draw a raised traffic island like a polygon; its points are rounded (Properties, 1 m at first). With Select you can drag its corners, move it, copy, duplicate and delete it, like a building zone.
- **Roundabout.** Select the crossing's point and tick **roundabout** in Properties; drag the point to the middle of the circle on the satellite picture. **island radius**, **road round it** (width up to the outer kerb) and **island footpath** (0 for none) are set there. While its point is selected two light blue circles show it: the full one is the kerb of the island, the dashed one the outer kerb of the road round it, both with their measures. A slider shows in 2D (and as circles in 3D) while it moves, in the colours of the finished road; the finished road itself follows some seconds after letting go. The road points inside the outer edge become part of it, every road opens into it, and its medians stop short. The outer footpath follows the roads' own. A corner drawn by hand still wins. Stored as `roundabout` on the road node, in the finished roads as `circle` on the island; `ringKerb` in the solver shapes it, and traffic goes round it. Samples: Roads 3D, network *Synthetic test*, views `roundabout` and `fence`.
- **Width.** Select a road or a point: square kerb handles show the width, from 2 pixels to a metre. Dragging one moves both kerbs, with **Shift** only the grabbed one; **Ctrl-click** makes it automatic. Both roads at a point between two roads get the same. With both ends of a road set the width changes evenly between them, with one set it changes from that to the automatic width. **width here**, **left kerb**, **right kerb** and **footpath here** in Properties type them. Stored as `ends.a` / `ends.b` on the road (`left`, `right` as the road runs from a to b, `foot`). The rules are in `src/worldmap/kerbedit.ts` and `roadwidth.ts`; check with `node tools/studio/verify-road-kerb.mjs`.
- **Mouth points.** Where each road comes out of a crossing (or meets a roundabout) there is a mouth point, read off the finished roads and not stored. Click it for its widths; drag it along its road to move where the road begins, or nearer than that to take the median on into the crossing. **Ctrl-click** or `Delete` makes it automatic. Stored as `at` in that end of the road, metres from the crossing.
- **Bend radius.** A point between two roads has a diamond handle where its arc leaves the straight: drag it along the road, onto the point for a sharp corner, double-click for automatic. Stored as `r` on the road node (absent: automatic, 0: sharp).
- **Copy and paste properties.** **Ctrl+Shift+C** / **Ctrl+Shift+V**, or the buttons in Properties: of a road (type, link, surface, one-way, name, median, fence, barrier, internal) or a point (widths, footpath, bend radius). Paste applies to everything selected, as one step. Check with `node tools/studio/verify-road-points.mjs`.
- **A turning lane of its own (slip road).** Widen the main road up to where the lane parts (drag one kerb with **Shift** at the points there; split the road first if it has none). Draw a road from the point there to the side street, adding points along the lane's own line, and tick **one-way**. The strip between is the island: close both ends with the Corner tool, from one kerb to the other. Traffic does not know one-way roads yet.
- **Sliders show at once.** While a width, median, footpath, fence or surface setting is being moved, the finished road is drawn with it right away, in 2D and (1-3 s behind) in 3D, without touching the crossings (`src/worldmap/trial.ts`). The crossings are blended in after letting go.
- **Changes of width.** Where a road runs on into one of another width, kerbs, median and footpaths ease over by themselves. A short stretch (under about 40 m at its own width) of automatic width between two widths set by hand is passed over, so the road does not pinch. A footpath keeps its width past buildings, also where one stands on it: move the building or set the footpath's width. Only another road close beside it narrows it, gently on main roads (`FOOT.gentle`, `FOOT.level` in `src/roads/presets.ts`). Nothing to press: it is in the solver.
- **Round (`O`).** On a point between two roads it sets the bend radius: press on it and drag away, the further the rounder; a click uses the last radius. It also rounds corners of buildings, areas, zones and islands. Not a crossing of three or more roads: that is the Corner tool's. (`src/worldmap/round.ts`, `tools/studio/worldmap/round-tool.ts`.)
- **Dissolve point.** On a point between two roads, Ctrl-click, Delete or the *Dissolve point* button takes it out: the two become one straight road from the point before to the point after. The longer road gives its id and properties; each far end keeps its own widths. A point of a crossing goes into the point beside it (the nearest along a road, up to 30 m), which stays where it is. Select several points of a crossing (Shift-click) and press the button or Delete to make them one. The end of a road stays: delete the road instead. The rules are in `takeOut` and `mergeNodes`.
- **Median tool (`K`).** A road's median runs its whole length, or a range of it (orange dots: drag one to move that end). Press on a median and drag along the road to take a stretch out (a click takes 12 m); in the middle of a road this splits it, and each part ends its median at the gap. Click a gap to make the median whole again. At a crossing, click the median that runs through to open it, the opening to close it; Ctrl-click makes it automatic. On the metro's road a gap should fall between two pillars. Stored as `inset: [fromA, fromB]` on the road, metres without a median from each end point. The rules are in `src/worldmap/medianedit.ts`, the solver's part in `breaksOn`; check with `node tools/studio/verify-road-median.mjs`.
- **Where a median ends.** A median keeps its full width up to the place where the road goes on without one and ends round there; only the kerbs ease, on the side without a median. A median under 0.8 m is none.
- **Median at a junction.** A median runs on without a gap, also past lanes on both sides; it is open only at a crossing, where main roads come in from both sides. A fence does the same. Click the road node and set *median here*: automatic, closed, or gap (with its width). Past a closed median, traffic only turns left in and out, and the game shows no right-turn arrows, zebra or box there. Stored as `gap` on the road node (`mapdata/road-nodes.json`), 0 for closed.
- **Road surface.** **surface** in a road's Properties is asphalt (the default, internal roads too) or concrete. Concrete has no lane lines, litter or patches. A crossing is concrete only when every road that meets there is. There is no blend between the two: they meet in a straight edge. On the map a concrete road has a light fill. Samples: Roads 3D, network *Synthetic test*, view `concrete`; concrete ground in Terrain, preset *Concrete*. (`surface` on the road and in the finished road's profile.)
- **Internal roads.** The type **internal (no traffic)** in a road's Properties (and for Draw road) makes it a private road inside a compound (a shopping complex, say): no footpath (unless set) or lane lines. **barrier at entrances** (off at first) adds a boom barrier in 3D where it opens on a public road; places with gates of their own do not need it. The traffic graph leaves it out after Save and Bake. On the map: a dashed orange line, and a no-entry sign per barrier. Yards that are not road-shaped are areas of concrete ground (kind `paved` in the data, drawn with the roads' own concrete texture). Sample: Roads 3D, network *Synthetic test*, view `internal`. (`internal` on the road and in the finished road's profile; `barrierSpots` and `boomBarrier` in `src/roads/`.)
- **Merging.** A crossing drawn, or dropped after a drag, within 3 m of another becomes that one. When a road is drawn or deleted, a short piece (under 40 m) that only carries a road on into a crossing becomes part of that road and takes its type and median. A piece with its own width, footpath or median stays. **Split road** never joins. The rules are in `settle` (`src/worldmap/roadedit.ts`).

The shapes are in `src/worldmap/corner.ts`, kerb snapping in `src/worldmap/kerb.ts`, tidying in `tidyCrossings` (`src/worldmap/roadedit.ts`), the tool in `tools/studio/worldmap/corner-tools.ts`. Check them in the browser with `node tools/studio/verify-road-corners.mjs` (starts its own server on port 5313, saves nothing).

What the polygon, rectangle, tree and line tools make is chosen in the **New** list: building, area (green, bare ground, scrub, concrete, water), tree region (a green area with 150 trees per hectare), building zone, tree, tree row, wall, road (which picks Draw road; its default type is residential). Defaults for it are in the Properties folder when nothing is selected and are kept in `localStorage` (`dhaka-studio.worldmap-defaults.v1`). Drawing onto a hidden layer shows it; a **locked** layer refuses.

### Layers

"Map data layers" turns each layer on or off and has a **lock** checkbox per editable layer (buildings, land cover and water, trees, building zones, footbridges, viaduct pillars, viaduct spans, roads, walls): locked layers cannot be picked, box-selected or drawn on. Land cover is coloured by kind. Building zones are dashed outlines; **Zone lots (preview)** draws the lots the bake will make, and **Scattered trees (preview)** the trees it will scatter (from 0.3 px/m). Footbridges show the deck with stair marks; landmarks are read-only boxes. **Metro: deck, tracks and platforms** draws the viaduct deck at its true width (10.17 m) with both tracks, a tick across it at each span end, and the platforms at their true width, brighter over the public 126 m; **Metro: catenary masts** (from 0.6 px/m) puts a dot at each pole and a line for its cantilever arm or portal beam, from the same layout as the 3D masts (`lineMasts` in `src/viaductgen/plan.ts`, `mastReach` in `layout.ts`). Both follow edits. During a drag only the line and the outline of what is dragged follow the pointer (the deck follows the curve of a dragged control point); the tracks, ticks, platforms, masts and the other stations, entrances and pillars catch up on letting go. **Metro: pillars** shows every pillar with its type, and **Metro: viaduct centre** the line the spans are picked on (see Viaduct pillars and spans). **Walls** are cream lines at the wall's thickness (at least 1.5 px), with a gap at each gate.

Each layer toggle has a tooltip that says what it shows. Some names are not obvious: **Streets (frozen, old)** are the old street pieces, still used for facade direction and the map view; **Road centrelines (map data)** are the editable road graph the solver builds roads from (the layer the road tools and **Lock roads** work on); **Finished roads** (filled, and as kerb lines) are the roads as the game will have them: the bake's own solver runs in a worker after every edit (`road-live.ts`), so they need no bake to look at. The live 3D view beside the map shows them too; the **World 3D** adapter, the traffic and the game keep the baked roads until **Bake**.

**When the finished roads do not change:** a note at the bottom left of the map says *Updating the roads…* while they are worked out. A road with an error is left out and named there in red, with **Show** to go to it; all the others are still built. A road whose end point is missing gets it back when the map is loaded (`mendRoads` in `src/worldmap/edits.ts`), and the status text says which. In the browser: `node tools/studio/verify-roundabout.mjs`.

### Legend

The **Legend** folder in the inspector (open the first time, then as you left it) explains every line and fill: buildings, each land cover kind, trees, zones and their lot preview, scattered trees, roads, the track, stations, the pillar types, corridor band, chunk boundaries, footbridges, landmarks, error and warning markers, the selection, corner and edge handles, snap markers and the imagery. Its swatches are drawn from `tools/studio/worldmap/palette.ts`, the same colours the layers, previews and tools draw with: change a colour there and the map and legend change together. Add a line to `legend.ts` when a new layer is drawn.

### View in 3D

The switch at the top right of the map has **2D**, **Split** and **3D**. Split shows the map as edited, not as baked, in 3D beside it; nothing has to be saved or baked. `G` (at the cursor) and **View in 3D** in the Map data folder (at the selection, else the middle of the view) open it there. The first time it takes about 15 s to build, on later page loads about half that (see What is kept between page loads); it stays while the World Map is open. While only the map is shown, nothing is worked out for 3D; it catches up in one go when it is shown again.

- **Follows every edit by itself:** roads with their markings, medians, footpaths and props, viaduct supports, footbridges, land cover, water with its banks, trees (also those scattered over an area), median bushes and street lamps. While a road is dragged, its kerbs, footpath edges and a light blue fill lie on the ground at its real width, and stay there until the finished road is ready; other things show as a white line. The finished road takes the 1-3 s the solver and the new meshes need. Only the road chunks and viaduct segments that changed are built again, and the old ones stay until then.
- **Edit roads in 3D:** with the Select tool active, click a road to select it (its Properties open as on the map). Drag its blue line to add a point there, or a round point to move it. The handles are the map's, and do the same: white kerb points (both kerbs, with **Shift** only the grabbed one; **Ctrl-click** makes it automatic), the small mouth points of its crossings, and on a point between two roads the green bend handle (double-click: automatic). Kerb, mouth and bend handles show where a metre is at least 2 pixels. Dragging anywhere else turns the camera. `Ctrl`-click removes a point, `Escape` drops a drag, `Delete` removes the road. A road behind a building cannot be clicked: look from another side or hide the buildings in **3D layers**.
- **Edit footbridges in 3D:** click a footbridge to select it, then drag the bridge itself or its outline on the ground: the model moves with the pointer. The round ends move one landing each; a junction bridge also has a point for its middle and one for each run of stairs. The rules are those of the map (see Moving footbridges). `Delete`, undo and `Escape` work. A drag on the map moves the model in 3D as well.
- **Edit trees in 3D:** click a tree by its crown or trunk, then drag it, or the round point under it; several selected trees move together. A tree that is moved keeps its species, size and turn: they are written into it (`species`, `look`), since otherwise they follow from the place. A copy gets a look of its own. Where the game would not plant it, on a carriageway or too near the line, the text at the bottom says so. A click on a tree that was scattered over an area selects the area. Median bushes come with the road. This works while the map's own **Trees** layer is off, but not when it is locked.
- **Edit buildings in 3D:** click a building to select it, then drag it by its walls or roof. A round point reshapes it, a small white one adds a corner (`Ctrl`-click removes one), and the point over the roof changes the number of floors. Several selected buildings move together; `Delete` removes them. The hint says so when it stands on the line, in a station or on a carriageway. A building that is moved keeps its look (`look`, written into it), only its front turns to the nearest street when you let go. It is shown in the detail the game gives that place: far from the line it is a plain box.  A click on a building of a zone selects the zone; the zone's buildings follow when you let go.
- **Edit walls in 3D:** click a wall to select it, then drag the wall itself (or its blue line) to move it. A round point reshapes it; at an end where walls meet, theirs come along (`Alt` leaves them). A small white one adds a point, `Ctrl`-click removes one. The point over the wall changes its height, the point in a gate slides the gate along the wall and `Ctrl`-click takes the gate out. The hint says so when it crosses a carriageway. `Delete` removes the wall.
- **Edit land and water in 3D:** click the ground of an area, then drag a round point to reshape it, a small white one to add a corner, or the blue outline to move all of it; `Ctrl`-click removes a corner. The land and its trees follow the drag. `Delete` removes the corner last clicked (orange), or else the area.
- **Does not follow yet:** landmarks and the old streets, which are not edited here, and the entrances of a station whose neighbours change. Should landmarks or streets change (an undo, a reload), a note offers **Update 3D**, which builds the world again in about 7 s with the camera kept. There is no traffic in this view. The distant row of trees on the horizon is also as when the world was built.
- **Camera:** it starts looking north, so that what is up on the map is away in 3D. With **Follow** on, 3D moves along with the map and goes to what is selected when that is out of sight; flying out of the map takes the map along. The yellow cone on the map is the 3D camera, the cross is the pointer over 3D. The yellow ring in 3D is the pointer over the map, the light blue line the selection. Double-click in 3D centres the map there.
- Drag the divider to resize, double-click it for halves. In **3D** alone there is only the Select tool, for roads, footbridges, buildings, zones, trees, areas, walls, pillars and spans; `Delete`, undo, save and `G` work. **3D layers** at the end of the inspector hides buildings, trees and so on in 3D.
- **How it works:** `worldmap/split-view.ts` owns the switch, the cameras and the world. `createWorld3d(..., live)` builds the same `scenery()` from the map store in memory (`packCorridor`). `world3d/live-roads.worker.ts` works out sections, viaduct plan, chunk layout and meshes away from the page; `src/roads/diff.ts` says which chunks changed; `GameRoads.replace` / `supply` and `GameViaduct.replan` swap them in. The stage canvas is moved with `stage.setViewLeft`. While the pointer is over the map, 3D is drawn at about 16 frames a second, so that the map stays quick.
- **What is kept between page loads:** Save writes only what was drawn (centre lines, widths, settings of crossings), never what is built from it. The built things are kept in the browser's own database on this computer (`tools/studio/keep-db.ts`, IndexedDB `dhaka-studio.kept`; the slots are in `src/keep.ts`): the solved roads with the solver's memory, the 3D meshes of the roads, viaduct segments, walls, trees and vehicles, and the building and road textures. Each has a sign of what it was made from, so after a reload only what changed is made again. All of a part is made again when its code changed: the dev server says which code that is (`KEPT` in `vite-editor-plugin.ts`, `/__editor/code-id`). **A new worker or module that keeps something must be reached from an entry in `KEPT`**, and everything it is made from must be in its sign. Nothing is kept any more once Vite swapped a module under the open page. The game keeps nothing. Stations are still built on every load. To start afresh, delete that database in the browser's developer tools.
- **Handles:** `worldmap/scene-handles.ts` has the pointer, the round dots and the clicks, for any kind of feature; `road-handles.ts`, `bridge-handles.ts`, `tree-handles.ts`, `building-handles.ts`, `area-handles.ts`, `wall-handles.ts` and `metro-handles.ts` each say what can be taken hold of and draw the outline (a new kind is one more such `SceneEditor`). The edit itself is `pressRoad`, `pressBridge`, `pointerMove` and `pointerUp` of `select-tool.ts`. A road's outline is made in `src/worldmap/band.ts`. A footbridge's model is moved as it is and built again, at most every 120 ms, only when its shape changed (`src/footbridges.ts`).
- **Land and trees:** `src/worldmap/land.ts` keeps them by corridor chunk just as `packCorridor` writes them (tested against it on the real map), and says which chunks an edit touched; `setLand` in `src/stream.ts` builds only those again. Trees that did not change are taken over. The shore map of the water covers the whole line (about 70 ms), so during a drag it is made less often than the rest.
- **Walls:** `src/worldmap/wallsites.ts` keeps them as the bake writes them (tested against it on the real map), with their joints; `refreshWalls` builds again only the 128 m chunks whose walls or joints changed, in the wall workers. Walls that are being dragged are taken out of their chunks and drawn by themselves (`holdWalls`). See [walls.md](walls.md).
- Check it with `node tools/studio/verify-live3d.mjs`, `node tools/studio/verify-road3d.mjs`, `node tools/studio/verify-follow3d.mjs`, `node tools/studio/verify-bridge3d.mjs`, `node tools/studio/verify-land3d.mjs`, `node tools/studio/verify-building3d.mjs`, `node tools/studio/verify-viaduct3d.mjs` and `node tools/studio/verify-wall3d.mjs` (they start their own servers and save nothing).

### View in game

**View in game (Shift+G)** in the Map data folder opens the real game in a new tab at the chainage nearest to the cursor (hotkey `G`) or to the middle of the view (the button), with a free camera 45 m behind and 30 m above the spot, looking at it, at 15:30. (Shift+G was plain G before World 3D took that key.) The game shows the **last baked** map. With unsaved changes, or changes saved but not baked in this session, nothing opens: the note says so and offers **Save + bake, then view** (it refuses while the checks find errors) or **View the last bake anyway**. Dev only: the game reads `?chainage=<m>`, optionally `&x=<m>&z=<m>` (look at that map point) or `&side=<m>&height=<m>` (a spot beside the track), in `src/editor/url-view.ts`, loaded behind `import.meta.env.DEV`, so production builds have no trace of it. The camera is the game's free camera (`WASD`, `Q`/`E`, `V` to exit), so you can fly anywhere afterwards.

### Convert to

The Properties folder has a **convert to** list and a **Convert** button for a selection that can be converted; it is one undo step, the new features get fresh ids, the originals are deleted and the outline is kept (rings with holes stay for buildings and areas; a zone keeps only its outer ring). Selected buildings, areas (any kind) and zones can become any of building, area (green, bare ground, scrub, concrete, water), tree region (green, 150 trees per hectare), building zone, or a **tree row**: trees every row spacing (the "New: Tree row" setting, 8 m) along the polygon's longest edge or its whole outline. Points that fail the checks (on a road, in another building, on the line) are skipped and the message says how many trees were made and skipped. Three or more selected trees become a **tree region**: the convex hull of the trees, which are deleted. The new features take the "New" defaults (building height, zone floors and lots, trees per hectare of an area or tree region, tree species and park flag). The geometry is in `src/worldmap/convert.ts` (tested in `convert.test.ts`).

### Moving footbridges

The same on the map and in 3D. Select the footbridge first; until then a drag over it does what it does elsewhere.

- **Drag the bridge:** within 15 m of a road it stays on the road's middle and square to it, and takes the widths of the road there. A turn or a landing distance set by hand is kept. **Alt**, or snapping off, puts it anywhere as it is.
- **Drag an end** (white square on the map, round dot in 3D): along the bridge it moves that landing in or out, sideways it turns the bridge; within 4 degrees of square it goes square.
- **Junction bridge:** drag a deck to move all of it. It has three kinds of handle:
  - The **middle** moves alone; the landings stay on their footpaths.
  - A **landing** turns its arm and makes it longer or shorter. Within 1.2 m of the middle of a footpath it goes onto it, on a corner onto both, and its stairs turn along the road there.
  - The **round point beyond a landing** turns the stairs. Within 8 degrees of a footpath's direction they go along it. Stairs keep 45 degrees from the deck and from each other.
  - **Alt** turns all of this snapping off.
- When the road under a bridge changes, the bridge goes along (see What follows a road). **Re-fit to road** in Properties fits it afresh.

The geometry is in `src/worldmap/footbridge-edit.ts` (tested in `footbridge-edit.test.ts`).

### What follows a road

When a road or a crossing is moved, bent or made wider, what stands along it goes along in the same undo step, and is shown moving during the drag:

- **Walls** whose points are within 4 m of the back of the footpath keep their distance to it; at a corner, to both roads. Gates keep their place along the road. A generated wall stays generated.
- **Straight footbridges** stay over the road's middle, square to it, and take its widths.
- **Junction footbridges** keep their middle where it was put; each landing goes with its footpath corner, and its stairs turn with the road.

Between two roads that are pushed together a wall can end up touching one: the checks then warn about it. Making a roundabout's radius larger does not push walls. The code is `src/worldmap/follow.ts` (tested in `follow.test.ts`); the store's `commit` adds the moves. In the browser: `node tools/studio/verify-follow3d.mjs`.

### Junction footbridges

A junction footbridge is a footbridge over a roundabout or junction, built by the generator's junction type (an X for four roads, a Y or T for three; see `Docs/Features/overbridge/GUIDE.md`). On the map it is a deck per arm with a square landing at the end of each arm and an arrow run of stairs. Arms from the roads run along the diagonals between each two neighbouring roads; the length puts the landing in the middle of the footpath corner of the baked junction, or `(inner + max(foot / 2, 1.7)) / sin(gap / 2)` when no corner is found (`autoArms` in `src/worldmap/junction.ts`). Select it to edit: the Properties folder has the seed, deck width, footpath, island, roof and rotation, and for each arm the angle (degrees), length and stair headings (degrees, comma separated), with **Add arm**, **Remove arm** and **Rebuild arms from roads**. **Rebuild arms from roads** keeps the middle. For dragging the middle, the landings and the stairs see Moving footbridges. The checks want 2-8 arms, lengths 8-80 m, footpath 1-8 m, island 0-20 m, and an arm that passes under the viaduct is a warning, not an error (the Mirpur 10 X bridge does exactly that, standing on the roundabout); keep its landings clear of the pier columns.

### Viaduct pillars and spans

Every pillar of the viaduct is one feature (`metroPillars`) with its own type (pier, portal, heavy, L) and distances; the planner and the game build exactly those. Nothing chooses, moves or swaps a pillar by itself: what is odd (a leg on a carriageway, a girder over 56 m) is only reported. A heavy pillar has the haunched girder; the catenary is the span's (`metroSpans`). The control points and stations are edited in the Metro group too: a control point is dragged (dragging the control line adds one, Ctrl-click removes one), a station is slid along the line or made longer by its round handles, and its entrances are dragged; see the hint of the selected thing.

- **Select:** a click on a pillar picks it; a click on the deck between pillars picks the span. On the map a span is picked only where nothing but land or trees lies under the pointer (choose **Metro** in the Edit bar to reach it over a road). In 3D a hit on the viaduct within 3 m (along the line) of a pillar is that pillar.
- **Drag:** a pillar goes along the line, at least 5 m from its neighbours and 1 m clear of the stations; the round handle on a portal leg or an L column goes across. The same on the map and in 3D. `Delete` removes the pillar; a span is part of the line and cannot be deleted. Pillars are left out of box-select and copy / paste.
- **Pillar properties:** type, the chainage and span it stands in, `along` (metres of the viaduct centre from the start of its span), its distances (offset and width, legs, or column side and distance), **Add pillar after**, **Delete** and the checks. A new portal gets the legs the planner would give it over the present roads; a heavy pillar is one block until **Stand on two legs**.
- **Span properties:** the type new pillars get, spacing (lays that span's pillars out again at exactly that spacing, from the pillar or station end before them to the one after; the k-th pillar keeps its id, type and distances), catenary type and mast spacing (0: a mast at every pillar), **Lay pillars at this spacing** and **Add pillar**.
- **Warnings:** 250 ms after a span or pillar changes, and after a bake changes the roads, the planner runs in a worker and its issues show as warning markers, in Next issue and in Properties (`viaduct-check.ts`).
- **In 3D** the supports, girders and pillar islands follow as they do for any edit; a dragged pillar is followed once the pointer rests (150 ms), and the meshes of a segment are built again a moment after that.

The code is `src/metro/edit.ts` (moving, re-laying, types; tested in `edit.test.ts`), `src/metro/plan-input.ts` (what the planner takes), and `tools/studio/worldmap/metro-edit.ts`, `metro-handles.ts`, `metro-draw.ts`. In the browser: `node tools/studio/verify-viaduct3d.mjs`.

### Island stations

A station's **platform** is Side or Island in its Properties. An island holds the running tracks 14.18 m apart through the station and eases them back to 4.3 m over an **approach** on each side, after staying apart for **apart** metres from the station end (`split` in `metro-stations.json`; a side without values has 90 m and 60 m). At an end of the line a side can stay apart to the end.

- **Edit:** a selected island has a handle for each approach beside the ones for moving and length, on the map and in 3D. Properties has both numbers and the radius and speed of each approach curve. Middle-leg and pier-style choices for the pillars are under the span and pillar properties.
- **Drawn tracks and links** join the running track where it stands. A drawn track that stays on the widened deck ends there on a buffer stop or back on a running line, with its own overhead wire.
- **Warnings only:** a pillar with one column under tracks far apart, no haunched girder where the tracks stand apart, approaches outside 65-250 m or running into a neighbouring station. Nothing is retyped.
- **The game** builds what the map draws: both running tracks spread through an island, with the drawn tracks and links on the widened deck. Run `npm run map:bake` after a change. An island lowers the speed limits on its approach curves.

The model is `src/metro/running.ts`, `spread.ts` and `lineSpreads` in `plan-input.ts`. Check with `node tools/studio/verify-map-island.mjs`.

### Height of the line

Each control point can have a height `h`: the rail above the ground there, 0.7 (on the ground) to 20 m, absent 14. The profile is the same cubic B-spline as the plan (`src/metro/height.ts`).

- **Set:** select points (Metro group) and use **height m**, **On the ground** or **Viaduct height** in Properties, or **Page Up / Page Down** (0.5 m, with Shift 0.1 m). With two points selected, **Slope evenly between them** grades the points between by distance.
- **Go on past an end:** select the first or last point, **Extend the line from here** adds a point 80 m ahead; drag it where it belongs. Where it is at pillar height the new piece gets pillars. An end point can be removed again when its span has no pillars.
- **What it does:** from 7 m up the viaduct stands on its pillars. Lower, the deck stands on a solid ramp with retaining walls and no pillar is built (they stay in the data and come back when the line is raised); near the ground the ramp is buried. Track and catenary follow. Gradients over 4% and stations not at 14 m are warned about; station boxes are always built at 14 m, and the game's train does not climb.
- **On the map:** the ramp is orange, the line on the ground brown, and each point with a height of its own is labelled.

### Walls

A wall is an open line with a type, height, thickness, seed and overlay density (see `mapdata/README.md` and [walls.md](walls.md)).

- **Draw:** pick **Wall** in the New list and use Line (`L`): each click adds a point, Enter or double-click finishes, Backspace steps back, Esc cancels. The rubber band is drawn at the wall's thickness. A wall needs at least 2 points and 1 m; points are rounded to 0.1 m and the seed is the id number. The New defaults are type, `h` (2.4 m), `t` (0.25 m) and overlays (0.4).
- **Select and edit:** a click picks a wall by its line (after footbridges, before land cover); beside a road or a corner the nearer of the two is picked. A selected wall is drawn as a line with a white square at each point and a diamond at each segment middle (none from the last point back to the first): drag a square to move a point, a diamond to add one, Ctrl-click a square to remove it (never below 2). Points snap to other walls' points and sides and to building, area and zone outlines. Copy, paste, duplicate, move and Delete work as for other features. An end that other walls share takes their ends along, in one step (`Alt` leaves them).
- **Properties:** type, `h` 1-5, `t` 0.1-0.6, seed, overlays 0-1, a read-only line with the length, post count and gates, and the checks. The checks refuse turns over 135 degrees, lines under 1 m and gates in the wrong place, and warn about a wall that crosses itself, crosses a road or is over 300 m from the track.
- **Gates:** *Add a gate* in Properties puts one in the middle of the longest stretch without one. Drag the round point in a gate to slide it along the wall, `Ctrl`-click it to take it out. While a wall is reshaped its gates stay where they are in the world; one that no longer fits moves up to 6 m, else it goes (the text by the pointer says so). The rules are in `src/worldmap/wall-edit.ts`. The width is set in `mapdata/walls.json`.
- **Fill walls** (Map data folder): walls along the back of the footpaths of every road near the line (main to minor roads), in the gaps between buildings, along open lots and parks, with gate openings every 25-40 m on long walls; left open at junctions, side roads, buildings that front the street, the viaduct band, stations, pillar footprints, footbridges, landmarks and water. The type follows the land behind: parks brick with railing, bare ground and open lots chain-link, built land plastered. One undo step; the note reports the count, kilometres and gates by type (the full report, with what was left open and why, is in the console as `[worldmap] fill walls`). Generated walls carry `gen: true`; running Fill again replaces only those, so a second run changes nothing. Editing or pasting a generated wall makes it yours (the flag goes) and Fill leaves it alone. Hand-drawn walls are never touched. **Clear generated walls** deletes every flagged wall. The whole line takes about 6 seconds.
- **Wall around selection (W)** (button in Map data, or `W` with the Select tool): a closed wall round each selected building, area or zone, pushed out by half its thickness and about 0.1 m, its two ends meeting in the middle of the longest side (one shared post), one gate on the side nearest a road; type by the land (building and zone plastered, green and water brick with railing, bare and scrub chain-link). One undo step; the walls are yours (no `gen`).
- **See it:** in **Split** or **3D** walls follow every edit without a bake, and are edited there too (see View in 3D). The World 3D page and the game show the baked ones; the Layers row is **Walls**.

The code is the `walls` branches of `tools/studio/worldmap/` (factory, draw-tools, select-tool, properties, layers, clipboard, `wall-fill.ts` for Fill and Wall around), `shapesOf` / `withShapes` in `src/worldmap/spatial.ts`, the joint planning in `src/worldmap/walls.ts`, editing in `src/worldmap/wall-edit.ts`, and the bulk walls in `src/worldmap/wallfill.ts` (see [walls.md](walls.md)).

### Properties

The Properties folder follows the selection; an edit is one undo step on every selected feature of the layer (`Set h of 5 buildings`). It shows the checks (errors stop the bake) for the selected feature, the lot count of a zone with a **Convert to buildings** button (deletes the zone and adds its lots as buildings, one step), the estimated tree count of an area, what the generator makes of a wall (`80.6 m · 29 posts · 1 gate`), and **Re-fit to road** for a footbridge.

For selected roads it has **type**, **as built** (the width and median the finished road has), with several selected **Make like (first)** (gives the others the shape of the road selected first), **whole road** (one width, kerb to kerb, median included; 0 = automatic), **footpath** on each side (-1 = automatic), **middle** (line, fence or median: every road is two-way with any of them), **median** (metres, 0 = none; the kerbs do not move with it, unless less than 2.5 m would be left on a side; not used on the metro's own road), **surface**, **one-way**, **name** and the **length**; an edit is set on every selected road. A selected point has **bend radius**, **width here**, **left kerb**, **right kerb**, **footpath here** and, on a mouth point, **mouth**. An automatic width is one carriageway width from crossing to crossing, so changing only the type of a split part may not widen it; setting the width by hand does.

With several features selected, a field they differ in says *mixed* and keeps every feature's own value until it is set. A value being typed goes to the features the field was opened for, also when another one is clicked meanwhile. Properties, convert, paste, duplicate and `Delete` leave features of a locked or hidden layer alone and say so.

### Drawn tracks

Depot and siding tracks are free-drawn splines in world coordinates (`mapdata/metro-tracks.json`, layer `metroTracks`, ids `mt`), edited in the Metro group.

- **Draw (`Y`):** click the control points, Enter or double-click finishes. A first or last point on a drawn track or a running track of the line joins it with a turnout; **Alt** draws free. An end joined to nothing gets a buffer stop. Dragging an end onto a track joins it, off it leaves a buffer. Moving a parent takes what joins it along, in the same undo step; deleting one leaves buffers.
- **Height:** per control point, **height m** in Properties or **Page Up / Page Down**; a point without one follows its neighbours, and a track with none lies on the ground. Under 1.5 m the track is on a ballast bank, from 1.5 to 7 m on a solid ramp, above 7 m on its own girder and piers.
- **Shared decks:** tracks under 5.9 m apart and within 0.3 m of the same height share one deck. Where their decks would run into each other at different heights, a warning says so.
- **Off the main line:** a track that joins the line stays level with it until it is 8 m from the line's centre and 60 m beyond, then takes its own heights. The viaduct planner widens its deck for it (`src/metro/branch-input.ts`), and the drawn track's deck starts where that ends (`src/viaductgen/yard-handover.ts`). A branch inside a station or scissors is warned about and not built.
- **Warnings only:** bends tighter than 190 m, centres under 3.6 m, gradients over 4%, crossings, a pier on a carriageway.
- **3D:** 64 m cells, built a little each frame while the old mesh stands. While a point is dragged, the control line follows; the built track and the viaduct catch up on letting go.
- **Limits:** drawn tracks off the line's deck have no overhead wires, and a branch has no catenary or cable trough past the handover. The game's ground reaches 1200 m from the line, so the west end of the Diabari depot has none under it there.

The model is `src/metro/yard.ts` and `yard-edit.ts`, the meshes `src/viaductgen/yard*.ts`. Bake writes `src/metro/yard.data.ts`. Check with `node tools/studio/verify-map-tracks.mjs`.

### Crossovers and scissors

Links between two tracks side by side (`mapdata/metro-links.json`, layer `metroLinks`, ids `ml`), between the line's running tracks or drawn tracks, edited in the Metro group.

- **Add (`J` crossover, `U` scissors):** hover between two tracks for a preview, click for the standard 1:9 length (about 60 m at 4.3 m centres), or press and drag to set the length; dragging back runs it the other way.
- **Edit:** a selected link has a handle over its middle (slide) and one over each end (length), on the map and in 3D. Properties has **type**, **length m**, **Standard length (1:9)** and **Flip direction**. `Delete` removes it.
- **With the tracks:** links follow their tracks when those are edited. Deleting a track deletes its links in the same undo step.
- **On the line:** the deck under a link is one girder per track with mast gantries over it, automatic signals, the 40 board and the cabinet. Scissors between drawn tracks have no wires.
- **Warnings only:** turnouts tighter than 190 m, tracks too close or too far apart, overlapping turnouts, a heavy pillar under a link.

The model is `layLink` in `src/metro/yard.ts` and `src/metro/link-edit.ts`; the planner takes links on the line from `planLinks` (`src/metro/branch-input.ts`). Check with `node tools/studio/verify-map-links.mjs`.

### Save and bake

An edit made while a save is under way stays unsaved and in the draft. `Ctrl+S` or Save writes the changed layers to `mapdata/` (the dev server refuses if the files changed on disk or the checks find errors). Unsaved edits are kept in `localStorage` as a draft. **Bake** (or `npm run map:bake`) writes the metro track (`src/route/line6.data.ts`, from the `metro-*.json` layers) and packs the data into `public/route/corridor.bin.gz`, `public/route/roads.bin.gz`, `src/landmarks.data.ts`, `src/footbridges.data.ts`, `src/metro/pillars.data.ts`, `src/metro/yard.data.ts` and `src/walls.data.ts`; the report names which changed. Commit the data and the baked files together. A bake that rewrites `src/landmarks.data.ts`, `src/footbridges.data.ts`, `src/metro/pillars.data.ts` or `src/walls.data.ts` does not reload the Studio (the dev plugin tells the page with `editor:asset-changed` instead); World 3D marks itself as updated on disk and **Reload baked world** (or the Reload button of the notice) re-reads them.

## World 3D

The **World 3D** adapter (`tools/studio/adapters/world3d.ts`, glue in `tools/studio/world3d/`) shows the **baked** Line 6 world drawn by the game's own `scenery()` on the shared Studio stage: the same buildings, roads, viaduct, stations, footbridges, landmarks, trees, water, traffic and street lamps, with the Studio's sky, fog, shadows and post chain, under the free-fly camera (RMB + WASD / Q / E, wheel for speed; LMB orbits around the point under the middle of the view). It is the place to look at what will be in the game, with its traffic; for what is being edited use the World Map's own 3D view (above): switch with the sidebar or the address `?adapter=world3d&chainage=<m>` or `&x=<m>&z=<m>`. It is also where the traffic is debugged and marked: the old `?adapter=traffic` address opens it at the Mirpur 10 crossing (J285).

- **Shown first, then streamed:** a mount builds only what is nearest the start (`scenery()`'s `nearOnly` option: one station section, one viaduct segment, four road meshes, plus the buildings in view), shows the world, and streams the rest in the frame loop. The Status line reads `Streaming… n left` until it is done, and the load timings table (`[world3d] load timings`, with its `first view` and `all streamed` rows) is logged after that.
- **Reload baked world** in the View folder (or the "updated on disk" notice) re-reads the baked corridor, roads and the four `src/*.data.ts` files without restarting the Studio, and keeps the camera. The baked arrays are re-imported with a cache-busting query and copied in place into the arrays the game modules hold (`landmarkSites`, `footbridgeSites`, `metroPlanData`, `wallSites`).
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
| `trees.json` | points, `park`, optional `species` and `look` (0-511: size, turn and model) | corridor tree groups: param `park (1) | 2*species | 32*look`, species = index in `TREE_SPECIES` + 1 and look = `look` + 1, 0 for automatic (`src/treeparam.ts`) |
| `zones.json` | a ring, floors, density, lot size, gap, styles, seed | **expanded at bake** by `zoneLots` into buildings (not stored in the data) |
| `footbridges.json` | straight: `x`, `z` (middle of the median), `dir`, road widths, deck width, stairs, roof. Junction (`"kind":"junction"`): `x`, `z` (centre of the junction), `dir` (turns the arm frame), `width`, `roof`, `footpath`, `island`, `seed`, `arms` (`angle` rad from +x toward +z, `length` to the middle of the corner landing, `stairs` headings) | `src/footbridges.data.ts`, built in the game by `src/footbridges.ts` (a junction through `buildOverbridge` with `rotation.y = -dir`) |
| `metro-points.json`, `metro-spans.json`, `metro-stations.json`, `metro-pillars.json`, `metro-links.json` | the line, its spans, stations, pillars, crossovers and scissors (see `mapdata/README.md`) | `src/route/line6.data.ts` and `src/metro/pillars.data.ts` (every pillar at its chainage, read by `planLine6` in `src/viaductgen/plan.ts`) |
| `corners.json`, `islands.json` | a corner's two ends with the heading of the kerb at each, and its radius; an island's ring and rounding | `roads.bin.gz`, through the road solver |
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
