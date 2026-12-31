# Dhaka Metro — Coding Agent Guide

## 3D Generation Rules

These apply to every generated mesh: buildings, stations, viaduct, roads, terrain, vehicles, props. Older generators that break them are fixed when they are next worked on.

### Always

1. **Everything looks connected.** No gaps, cracks, floating parts or parts that only just touch. A part that meets another runs into it or shares its edge. Swept pieces share their end rings, including across chunk borders, and bends are mitred.
2. **Smooth by angle.** Faces meeting at less than 35° share a smooth normal; sharper edges stay hard. Use `toCreasedNormals(geometry, THREE.MathUtils.degToRad(35))` from `three/addons/utils/BufferGeometryUtils.js`, or write the same result while generating. Plain `computeVertexNormals()` does not do this: it smooths every shared vertex and splits none. Normals must also match across chunk borders.
3. **Curves look round, not faceted.** Turn at most 10° per segment on anything seen close (platforms, pillars, rails, arches, kerbs) and 20° on distant LODs. Check the outline against the sky: smooth normals cannot hide a polygon silhouette.

### Geometry

- No two faces in the same plane and overlapping: they flicker (z-fighting). Trim one, or put it clearly in front. Flat ground layers may instead turn off depth writing and set a render order (`src/city.ts`).
- Edges the eye gets close to are not razor sharp. Rounding over 3 cm is real geometry. Smaller bevels are done in the shader, from each vertex's distance to the nearest hard edge: run `bakeBevel()` (`src/bevel/bake.ts`) last and chain the bevel sub shader from the master material (`withBevel`). See [Docs/Systems/bevel-shader.md](Docs/Systems/bevel-shader.md).
- Real-world scale in metres. UVs are in metres too, so one texture repeats at the same size everywhere. No stretched or mirrored patterns on curves.
- Delete faces nobody can see (buried ends, undersides on the ground).
- Winding faces outwards. Do not use `DoubleSide` to hide a winding mistake.

### Data and performance

- Vertex data for shaders: part ID, baked ambient occlusion and a random seed per object or part, so one material can vary without more textures or draw calls.
- Merge by material and instance repeats. Every model has LOD levels (below).
- State the triangle count and draw calls of a new generator.

### Before calling it done

Look at it in the Studio Workbench, and report what you saw:

- close up, at street level and far away;
- against the sky, for faceted outlines and gaps;
- with a low sun, for bad normals and shading seams;
- while moving, for flicker and popping;
- at each LOD switch distance.

## LOD Rules

Every generator and model ships with levels of detail, built together with it.

1. **Names:** `LOD0` is the most detailed, then `LOD1`, `LOD2`. Meshes are named `<asset>_LOD0`. At least `LOD0` and `LOD1`. Old `near` / `mid` / `far` code means `LOD0` / `LOD1` / `LOD2`; rename it when you work on it.
2. **Switch by size, not by system.** One system holds several LOD classes with their own distances. On a road chunk, the carriageway keeps its detail far longer than the props and decals on it. So keep them as separate meshes or instance groups that switch independently.
3. **Starting distances** (camera distance in metres to the item's bounds, not to the train):

   | Class | Examples | LOD0 | LOD1 | LOD2 | Gone |
   |---|---|---|---|---|---|
   | `large` | main roads, viaduct, stations, buildings, terrain | under 150 | 150–500 | over 500 | never, within view |
   | `medium` | side roads, vehicles, trees, lamp posts, railings | under 60 | 60–200 | over 200 | 500 |
   | `small` | bins, bollards, benches, manholes, people | under 30 | over 30 | none | 100 |
   | `detail` | decals, litter, cracks, bolts, wires' fittings | under 40 | over 40 | none | 80 |

4. **Use the shared LOD system in `src/lod/`.** Register each item with `LodController` under its `lodClass`; its levels, bounds, hysteresis and shadows are handled there. The numbers live in `src/lod/classes.json`, with per-quality scaling in `src/lod/quality.json`. Do not write your own switching code or add another `lod.json`.
5. **No visible switch.** A level keeps the silhouette, colour, brightness and pivot of the one above, so it cannot jump or shift. Use 10% hysteresis. Fade out small items and decals before removing them. Cross-fade levels with the one shared dither, the trees' screen-door noise on the shared timer (`src/lod/dither.ts`): register with `fade: true` and call `withLodDither(material)` last on the material; instanced items carry the value per instance as the trees do.
6. **Each step is cheaper:** about 40% of the triangles of the level above or fewer. Far levels also drop shadow casting, separate materials and draw calls. Bake what disappears (window frames, markings) into colour or the shader.
7. **Report** triangles and draw calls for each level.

## Generators & Previews: Always Use the Studio Editor

Do **not** create new standalone `tools/*-preview/` HTML apps, duplicated sky/lighting/camera rigs, or bespoke dev servers for new generators, shaders, or visual features.

All new generators, shaders, and previews belong inside the unified **Studio Workbench** (`npm run studio`, `tools/studio/index.html`) and share parameters with the **In-Game Dev Inspector** (`` ` `` in `npm run dev`).

Full guide and copy-paste recipe: [Docs/Systems/studio-editor.md](Docs/Systems/studio-editor.md).

### Rules for every coding agent

1. **New preview = new Studio adapter:** Create `tools/studio/adapters/<id>.ts` exporting `export const adapter: StudioAdapter` and register it lazily in `tools/studio/main.ts`.
   - Reuse the shared `stage` (sky, atmosphere, day/night, AgX, fog, shadows, Unity-like camera, `stage.makePerson()`). Do not create your own `WebGLRenderer`, sky dome, or `OrbitControls`.
   - Mount all meshes under `stage.adapterRoot` and clean up non-shared resources/folders in `dispose()`.
   - Use **root-relative** URLs for `public/` assets (`/buildings/...`, `/vehicles/...`, `/materials/...`, `/route/...`, `/trees/...`), never `./...`.
   - Wrap slow/blocking rebuild handlers in `stage.runBusy('Rebuilding <thing>…', () => ...)` so the spinner paints before the main thread blocks.
2. **Tunable parameters = disk JSON + live sync:** Never bury eye-tuned shader or LOD numbers as hardcoded constants or download-only buttons.
   - Store defaults in `src/<system>/params.json` or `lod.json` (allowlist in `tools/studio/vite-editor-plugin.ts`).
   - Add a schema in `src/editor/schemas.ts` and include the JSON path in its **literal** `import.meta.hot.accept([...])` array so saving never triggers a full page reload.
   - Bind controls via `buildConfigFolder(panel, '<name>')` (`src/editor/panel.ts`) and apply updates via `registerLiveHandler` / `registerLiveObject` (`src/editor/live.ts`).
   - Use `attachHotCompile` (`src/editor/shader-hot.ts`) **before** `nightlight.patch()` so GLSL edits hot-reload cleanly.
3. **Zero dev bloat in production:** Gate all in-game editor imports behind `import.meta.env.DEV` (dynamic `import()`). `tweakpane` is a `devDependency` and must never appear in `dist/assets/*.js`.
4. **In-game camera & Playwright automation:** Use `window.__dev.teleport(...)` / `window.__dev.getPose()` / `window.__dev.setHour(...)` (`src/editor/nav.ts`) instead of `page.route` monkey-patching `src/flycam.ts`.
5. **Existing standalone previews:** Leave existing `tools/*-preview/` HTML builders intact unless the user explicitly asks to remove them.

### Quick verification

```bash
npx tsc --noEmit
npm test
npx vite build
```
