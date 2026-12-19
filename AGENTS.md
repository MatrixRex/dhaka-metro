# Dhaka Metro — Coding Agent Guide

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
