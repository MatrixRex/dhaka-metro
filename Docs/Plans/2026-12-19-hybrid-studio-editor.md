# Hybrid Studio & In-Game Inspector Implementation Plan

> **For agentic workers:** Follow the `model-router` skill (`~/.agents/skills/model-router/SKILL.md`) for delegation. Run tasks within the same **Wave** in parallel only where their owned file sets are disjoint. Never run two agents on the same file. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify Dhaka Metro's scattered generator previews and live-tweakable shaders/LODs into a **Hybrid Workbench (`tools/studio/`) + In-Game Dev Inspector** powered by **Tweakpane**, with instant cross-tab hot reload, disk-backed JSON configs via a Vite dev plugin, live GLSL shader reloading, and a central camera/teleport system — while keeping production builds untouched (zero dev bloat) and existing standalone offline HTML builds working.

**Architecture:**
- **Single source of truth for parameters:** Typed JSON config files next to each subsystem (`src/treegen/lod.json` already exists; add `src/viaductgen/lod.json`, `src/glass/params.json`, `src/water/params.json`, `src/env/params.json`, and `src/lod-settings.json`), paired with a tiny shared schema module (`src/editor/schemas.ts`) that drives Tweakpane UI, validation, Reset, and Save in *both* the Workbench and the In-Game Inspector.
- **Vite dev server plugin (`tools/studio/vite-editor-plugin.ts`):** Adds `GET /__editor/configs`, `POST /__editor/configs/:name` (writes formatted JSON to disk, triggering native Vite HMR), `POST /__editor/asset/:slot` (folds in `tools/tree-preview/serve.mjs` texture drop + defringe + repack so only one port is needed), and broadcasts `editor:patch` over `server.ws`.
- **Two-speed hot reload:**
  1. **Instant push (`<1 frame`):** `src/editor/sync.ts` sends patches over `BroadcastChannel` (same origin) and `import.meta.hot` WS to live uniform/LOD registries (`src/editor/live.ts`) so dragging a slider in the Studio Workbench updates the open game tab at 60 FPS *before* hitting Save.
  2. **Save + HMR + GLSL reload:** Writing JSON triggers `import.meta.hot.accept(...)` in consumers; editing shader code bumps a revisioned `customProgramCacheKey` via `src/editor/shader-hot.ts` and sets `material.needsUpdate = true` without losing camera pose or streamed city chunks.
- **Shared Viewport Stage (`tools/studio/stage.ts`) & Dev Navigation (`src/editor/nav.ts`):** Extracts the duplicated sky/atmosphere/day-night/AgX/fog/orbit+fly rig into one reusable stage for all Workbench generator adapters, and exposes a dev-only teleport/bookmark API (`window.__dev`) that streams the world around the flycam position instead of forcing Playwright scripts to monkey-patch `src/flycam.ts`.

**Tech Stack:** TypeScript 5.9, Vite 7, Three.js 0.182, Tweakpane (`devDependency`), Playwright (existing), Node built-in test runner (`npm test`).

---

## Important Working-Tree Guardrails

The repo currently has active uncommitted edits in: `package.json`, `src/city.ts`, `src/guideway.ts`, `src/kits.ts`, `src/lights.ts`, `src/motionblur.ts`, `src/placement.ts`, `src/post.ts`, `src/roads/*`, `src/scenery.ts`, `src/stream.ts`, `src/treeplan.ts`, `src/water/material.ts`, `src/world.ts`, `tools/road-preview-3d/main.ts`, `tools/water-preview/*`, plus untracked `src/stationgen/`, `src/stations.ts`, `src/treeline.ts`, `src/water/shore.ts`, `tools/station-preview/`, `tools/treeline-preview/`.

- **Do not revert or rewrite unrelated WIP edits** in those files.
- Keep edits to existing files (`src/world.ts`, `src/main.ts`, `src/glass/material.ts`, `src/water/material.ts`, `src/trees.ts`, etc.) surgical and localized.
- **One writer per file** during parallel execution.

---

## Key Codebase Facts (from Scout Pass)

1. **`src/world.ts` streaming anchor:** Currently drives `locate(p)`, `updateScene(p, camera.far)`, `casters.update(p, ...)`, `street.update(p)`, `lights.update(..., position: p)`, and `probes.update(p, ...)` from **train chainage `s.position`**, NOT `fly.position` / `fly.chainage`. Teleporting to landmarks/stations in flycam requires a dev focus hook in `world.ts`.
2. **`LineLod` (`src/viaductgen/lod.ts`):** Used by `viaduct-preview` (and soon the Workbench), **not wired into `src/scenery.ts`** yet (`scenery.ts` streams 144 m `guideway()` chunks). Label viaduct LOD clearly in UI as "Viaduct Kit (preview/future)".
3. **`nightlight.patch(material, flags)` (`src/nightlight.ts`):** Wraps `material.onBeforeCompile` in a closure and guards with `patched = new WeakSet()`. Hot-reloading GLSL on patched materials (`road`, `road-props`, etc.) must mutate an indirection layer *under* `patch()` rather than calling `patch()` twice.
4. **Vertex-colored landmark glass (`src/landmarks.ts:551`):** Calls `createGlassMaterial({ vertexColors: true, pane: [1.4, 2.8], interior: {} })`. Because `vertexColors: true` sets base `material.color` to `0xffffff`, shader tinting on landmarks is controlled by uniforms (`uGlassTint`, `uGlassF0`, `uGlassRough`, `uGlassPane`, `uGlassMullion`, `uGlassMullionColor`, `uGlassWave`, `uGlassDirt`, `uGlassRoom`) — **plus** we should expose an optional `color` override on non-vertex-colored glass (or multiply via a `uGlassTintColor` uniform if we want one color picker to tint landmark glass directly). Plan includes `uGlassColor` / `color` handling cleanly.
5. **Existing `window.*` hooks to preserve:** `window.metroProgress`, `window.metroFailure`, `window.metroPerf`, `globalThis.metroFiles`.
6. **Existing standalone builds to keep intact:** `Building Preview.html`, `Overbridge Preview.html`, `Station Preview.html`, `Tree Preview.html`, `Treeline Preview.html`, `Vehicle Preview.html`, `Viaduct Preview.html`, `tools/road-preview-3d/road-preview.html`.

---

## File Structure & Ownership Map

```text
vite.config.ts                       # Modify: register editorPlugin() (dev-only)
package.json                         # Modify: add tweakpane devDep + "studio" script

src/glass/params.json                # Create: glass shader defaults (disk source of truth)
src/water/params.json                # Create: water shader defaults
src/viaductgen/lod.json              # Create: { near, far, hysteresis }
src/env/params.json                  # Create: cloudCover, fogDensity, dayFill, daySun, indoor
src/lod-settings.json                # Create: buildings/roads/vehicles/stations LOD windows
src/treegen/lod.json                 # Existing (keep schema intact!)

src/editor/
  types.ts                           # Create: ParamSpec, ConfigName, PatchMsg, NavBookmark
  schemas.ts                         # Create: typed param specs + defaults + validators for all 6 configs
  store.ts                           # Create: reactive config store, load/apply/reset/save + HMR accept
  sync.ts                            # Create: BroadcastChannel + import.meta.hot WS bridge
  live.ts                            # Create: material/LOD/env live target registries (no-op in prod)
  shader-hot.ts                      # Create: WeakRef material tracker + rev-bumped customProgramCacheKey
  nav.ts                             # Create: unified bookmarks (16 stations + 6 landmarks + chainage) + window.__dev
  panel.ts                           # Create: shared Tweakpane inspector builder (used by BOTH views)
  overlay.ts                         # Create: In-Game Dev Studio drawer (lazy-loaded only in DEV)

tools/studio/
  index.html                         # Create: Workbench shell HTML
  style.css                          # Create: Workbench layout (sidebar + viewport + Tweakpane dock)
  vite-editor-plugin.ts              # Create: /__editor/configs, /__editor/asset, WS broadcast, tree-serve fold-in
  stage.ts                           # Create: shared sky/sun/hemisphere/fog/AgX/shadows/orbit+fly/HUD/person stage
  main.ts                            # Create: Workbench shell router, sidebar, sync, localStorage pose persistence
  adapters/
    types.ts                         # Create: StudioAdapter { id, label, group, mount(stage) }
    glass.ts                         # Create: migrates tools/glass-preview/main.ts (83 lines)
    water.ts                         # Create: migrates tools/water-preview/main.ts
    vehicle.ts                       # Create: migrates tools/vehicle-preview/main.ts (327 lines)
    fob.ts                           # Create: migrates tools/fob-preview/main.ts (229 lines)
    treeline.ts                      # Create: migrates tools/treeline-preview/main.ts (357 lines)
    station.ts                       # Create: migrates tools/station-preview/main.ts (612 lines)
    road.ts                          # Create: migrates tools/road-preview-3d/main.ts (760 lines)
    building.ts                      # Create: migrates tools/building-preview/main.ts (935 lines)
    viaduct.ts                       # Create: migrates tools/viaduct-preview/main.ts (1032 lines)
    tree.ts                          # Create: migrates tools/tree-preview/main.ts (1272 lines) + texture drop

src/editor/schemas.test.ts           # Create: unit tests (validate/clamp/merge/round-trip)
src/editor/sync.test.ts              # Create: unit tests (patch framing, echo suppression, origin tag)
```

---

## Parallel Execution Plan (Waves)

```mermaid
flowchart LR
  W0["Wave 0: Deps & Configs<br/>(inline, 2 min)"]
  W1A["W1-A: Editor Core<br/>(types, schemas, store, sync, live, shader-hot, tests)"]
  W1B["W1-B: Vite Plugin<br/>(vite-editor-plugin.ts + vite.config.ts)"]
  W1C["W1-C: Shared Stage<br/>(tools/studio/stage.ts + adapters/types.ts)"]
  W2A["W2-A: Material & LOD Hooks<br/>(glass, water, env, trees, lod-settings, viaduct)"]
  W2B["W2-B: Tweakpane UI & Overlay<br/>(panel.ts, overlay.ts)"]
  W2C["W2-C: Dev Nav + Game Wiring<br/>(nav.ts, world.ts, main.ts)"]
  W2D["W2-D: Workbench Shell<br/>(index.html, style.css, main.ts)"]
  W3A["W3-A: Small Adapters<br/>(glass, water, fob, vehicle, treeline)"]
  W3B["W3-B: Station & Viaduct Adapters<br/>(station.ts, viaduct.ts)"]
  W3C["W3-C: Building & Road Adapters<br/>(building.ts, road.ts)"]
  W3D["W3-D: Tree Adapter + Texture Drop<br/>(tree.ts)"]
  W4["Wave 4: Integration, GLSL HMR & Verify<br/>(tsc, npm test, Playwright smoke, game.mjs cleanup)"]

  W0 --> W1A & W1B & W1C
  W1A & W1B & W1C --> W2A & W2B & W2C & W2D
  W2A & W2B & W2C & W2D --> W3A & W3B & W3C & W3D
  W3A & W3B & W3C & W3D --> W4
```

*Model routing (`model-router`):*
- **Wave 0 & Wave 4 verification:** Main router inline.
- **Waves 1–3 implementation tasks:** Parallel **executor** subagents (mid model, medium effort), strictly disjoint file ownership.
- **Visual/browser inspection (Wave 4):** Main router reviews actual screenshots directly (never rely on a subagent description of visuals).

---

## Wave 0 — Dependency & Seed Config JSONs (Sequential, Inline)

### Task 0.1: Install `tweakpane` as a `devDependency` and add `studio` script
**Files:**
- Modify: `package.json`

- [ ] **Step 1:** Run `npm install -D tweakpane`
- [ ] **Step 2:** Add `"studio": "vite --open /tools/studio/index.html"` to `scripts` in `package.json` (do not alter existing scripts).
- [ ] **Step 3:** Confirm `npm run build` still succeeds without bundling `tweakpane` (`node_modules/tweakpane` must only be imported behind `import.meta.env.DEV` or inside `tools/studio/`).

### Task 0.2: Create seed JSON config files
**Files:**
- Create: `src/glass/params.json`
- Create: `src/water/params.json`
- Create: `src/viaductgen/lod.json`
- Create: `src/env/params.json`
- Create: `src/lod-settings.json`

- [ ] **Step 1:** Write `src/glass/params.json`:
```json
{
  "color": "#6f8f9c",
  "reflectivity": 0.14,
  "tint": 0.5,
  "roughness": 0.18,
  "paneW": 1.5,
  "paneH": 3.2,
  "mullion": 0.07,
  "mullionColor": "#8a9092",
  "waviness": 1.0,
  "dirt": 0.3,
  "interiorDepth": 4.5
}
```
- [ ] **Step 2:** Write `src/water/params.json`:
```json
{
  "color": "#4d5640",
  "wind": 1.0,
  "sunk": 1.5
}
```
- [ ] **Step 3:** Write `src/viaductgen/lod.json`:
```json
{
  "near": 60,
  "far": 250,
  "hysteresis": 0.1
}
```
- [ ] **Step 4:** Write `src/env/params.json`:
```json
{
  "cloudCover": 0.42,
  "fogDensity": 0.0022,
  "fogDensityReduced": 0.0032,
  "dayFill": 0.68,
  "daySun": 1.2,
  "indoor": 0.8
}
```
- [ ] **Step 5:** Write `src/lod-settings.json` (matching current hardcoded constants from `src/buildings.ts:42-45`, `src/stream.ts:13-14`, `src/traffic.ts:15,20`, `src/scenery.ts:317`):
```json
{
  "buildings": {
    "far": [600, 1500, 200],
    "mid": [300, 700, 100],
    "near": [80, 120, 300]
  },
  "roads": {
    "near": [300, 700, 100],
    "far": [600, 1500, 200]
  },
  "vehicles": {
    "detailPx": [300, 90],
    "range": 232
  },
  "stations": {
    "detailRange": 350
  }
}
```
- [ ] **Step 6:** Keep `src/treegen/lod.json` as-is (already matches `{ [species]: { near, mid } }`).

---

## Wave 1 — Foundation (3 Parallel Subagents)

> All three tasks in Wave 1 touch completely disjoint files and can run simultaneously.

### Task W1-A: Editor Core (types, schemas, store, sync, live registries, shader-hot, unit tests)
**Owned files:**
- Create: `src/editor/types.ts`
- Create: `src/editor/schemas.ts`
- Create: `src/editor/store.ts`
- Create: `src/editor/sync.ts`
- Create: `src/editor/live.ts`
- Create: `src/editor/shader-hot.ts`
- Create: `src/editor/schemas.test.ts`
- Create: `src/editor/sync.test.ts`

- [ ] **Step 1: Write `src/editor/types.ts`**
  Define:
  - `ConfigName = 'glass' | 'water' | 'env' | 'treeLod' | 'viaductLod' | 'worldLod'`
  - `ParamSpec`: discriminated union for `number` (`min`, `max`, `step`), `color` (hex string `#rrggbb`), `boolean`, `select` (`options`), each with `path` (dot-path, e.g. `'mango.near'`, `'vehicles.detailPx.0'`), `label`, `folder?`, `description?`, `unit?`.
  - `ConfigSchema<T>`: `{ name: ConfigName; label: string; file: string; note?: string; params: ParamSpec[]; defaults: T }`
  - `PatchMsg`: `{ type: 'patch'; config: ConfigName; patch: Record<string, unknown>; originId: string; ts: number } | { type: 'reset'; config: ConfigName; originId: string; ts: number } | { type: 'saved'; config: ConfigName; data: Record<string, unknown>; originId: string; ts: number }`
  - `NavBookmark`: `{ id: string; label: string; group: 'station' | 'landmark' | 'preset'; x: number; y: number; z: number; yaw: number; pitch: number; chainage: number; hour?: number }`

- [ ] **Step 2: Write `src/editor/schemas.ts`**
  - Import the 6 JSON files (`resolveJsonModule: true` is already enabled in `tsconfig.json`).
  - Export `CONFIG_SCHEMAS: Record<ConfigName, ConfigSchema<any>>` with exact bounds:
    - `glass`: `color`, `reflectivity (0..1, 0.01)`, `tint (0..1, 0.01)`, `roughness (0.02..1, 0.01)`, `paneW (0.3..10, 0.1)`, `paneH (0.5..10, 0.1)`, `mullion (0..0.4, 0.005)`, `mullionColor`, `waviness (0..3, 0.05)`, `dirt (0..1, 0.02)`, `interiorDepth (1..15, 0.25)`.
    - `water`: `color`, `wind (0..2.5, 0.05)`, `sunk (0..5, 0.1)`.
    - `env`: `cloudCover (0..1, 0.01)`, `fogDensity (0..0.01, 0.0001)`, `fogDensityReduced (0..0.015, 0.0001)`, `dayFill (0..2, 0.02)`, `daySun (0..3, 0.02)`, `indoor (0..2, 0.02)`.
    - `treeLod`: folder per species (`mango`, `krishnachura`, `raintree`, `coconut`, `debdaru`), `near (100..2500, 10)`, `mid (40..1200, 10)`.
    - `viaductLod`: note `"Used by Viaduct Preview / Workbench (not yet wired into scenery.ts)"`, `near (15..400, 5)`, `far (60..1200, 10)`, `hysteresis (0..0.5, 0.01)`.
    - `worldLod`: folders `Buildings`, `Roads`, `Vehicles`, `Stations` exposing the windows and pixel thresholds from `src/lod-settings.json`.
  - Export pure helpers: `getAt(obj, path)`, `setAt(obj, path, value)`, `validateConfig(schema, input)` (clamps numbers to `[min, max]`, validates `#rrggbb`, fills missing defaults), `diffPaths(a, b)`.

- [ ] **Step 3: Write `src/editor/store.ts`**
  - Holds current in-memory state (`current`) and last-saved state (`saved`) per `ConfigName`.
  - API:
    - `getConfig<T>(name): T`
    - `getSaved<T>(name): T`
    - `isDirty(name): boolean`
    - `updateConfig(name, patch, opts?: { broadcast?: boolean })` — validates, mutates in place, notifies local listeners, optionally broadcasts via `sync.ts`.
    - `resetConfig(name, opts?: { broadcast?: boolean })` — restores `saved[name]`.
    - `saveConfig(name)` — `POST /__editor/configs/${name}` with JSON body; on 200 updates `saved[name]` and broadcasts `saved`.
    - `reloadFromDisk(name, fresh)` — updates `saved[name]` + `current[name]` from Vite HMR module accept.
    - `subscribe(name, cb): () => void`
    - `acceptConfigHmr(name, mod)` helper for consumers.

- [ ] **Step 4: Write `src/editor/sync.ts`**
  - Generates per-tab `originId` (`crypto.randomUUID()` with fallback).
  - Opens `BroadcastChannel('dhaka-metro-editor')` when available.
  - Subscribes to `import.meta.hot?.on('editor:patch', ...)` and sends via `import.meta.hot?.send('editor:patch', msg)` when available (covers cross-browser/Playwright clients).
  - Suppresses echoes where `msg.originId === originId` and dedupes messages with same `(originId, ts, config)`.
  - Exports pure `createSyncBus(transport)` so `sync.test.ts` can test echo suppression and routing in Node without a browser.

- [ ] **Step 5: Write `src/editor/live.ts`**
  - In production (`!import.meta.env.DEV`), registries are lightweight no-ops.
  - Exports `registerLiveHandler(config: ConfigName, apply: (data) => void): () => void` — immediately calls `apply(getConfig(config))` and re-invokes whenever `store.subscribe(config, ...)` fires.
  - Exports `registerLiveObject<T>(config: ConfigName, ref: T, apply: (ref: T, data) => void): () => void` using `WeakRef` so preview/game materials and LOD managers are never leaked.

- [ ] **Step 6: Write `src/editor/shader-hot.ts`**
  - Tracks `onBeforeCompile` materials by `scope: string` (`'glass' | 'water' | 'tree' | 'viaduct' | 'road' | 'road-props' | 'building' | 'station'`).
  - `attachHotCompile(scope, material, baseKey, compileFn)`:
    - Stores a mutable entry `{ rev: 0, compile: compileFn }`.
    - Sets `material.customProgramCacheKey = () => `${baseKey}#r${entry.rev}``.
    - Sets `material.onBeforeCompile = (shader, renderer) => entry.compile(shader, renderer)` (**call BEFORE `nightlight.patch()`** so `patch()` wraps the stable indirection cleanly and never hits its `WeakSet` guard on reload!).
    - Tracks `WeakRef(material)` in a per-scope `Set`.
  - `reloadShaderScope(scope, nextCompileFn)`:
    - Updates `entry.compile = nextCompileFn`, increments `entry.rev`, sweeps dead `WeakRef`s, and sets `mat.needsUpdate = true` on every live material (including custom depth materials).
  - Also supports `ShaderMaterial` via `registerShaderMaterial(scope, mat)` + `reloadShaderSource(scope, { vertexShader, fragmentShader })`.

- [ ] **Step 7: Write tests & run**
  - `src/editor/schemas.test.ts`: validates clamping, hex color rejection/fallback, nested array paths (`vehicles.detailPx.0`), round-trip through `validateConfig`.
  - `src/editor/sync.test.ts`: validates echo suppression, cross-tab message dispatch, reset/saved events.
  - Run: `node --experimental-strip-types --test src/editor/schemas.test.ts src/editor/sync.test.ts`
  - Expected: All PASS.

---

### Task W1-B: Vite Dev Editor Plugin (replaces standalone port 5174 `serve.mjs`)
**Owned files:**
- Create: `tools/studio/vite-editor-plugin.ts`
- Modify: `vite.config.ts`

- [ ] **Step 1: Implement `tools/studio/vite-editor-plugin.ts`**
  Dev-only Vite plugin (`apply: 'serve'`, completely inert during `vite build`):
  - **Config allowlist map** (prevents arbitrary path traversal):
    ```ts
    const CONFIG_FILES = {
      glass: 'src/glass/params.json',
      water: 'src/water/params.json',
      env: 'src/env/params.json',
      treeLod: 'src/treegen/lod.json',
      viaductLod: 'src/viaductgen/lod.json',
      worldLod: 'src/lod-settings.json',
    } as const
    ```
  - **HTTP endpoints via `server.middlewares.use`:**
    - `GET /__editor/configs` → returns all 6 JSON objects keyed by `ConfigName`.
    - `GET /__editor/configs/:name` → returns raw JSON for `:name` (404 if not in allowlist).
    - `POST /__editor/configs/:name` → reads body (limit 256 KB), parses JSON, verifies object shape, writes atomically (`tmp` + `rename`) with `JSON.stringify(data, null, 2) + '\n'`. Replies `{ ok: true, file }`. Broadcasts `server.ws.send('editor:patch', { type: 'saved', config: name, data, originId: 'server', ts: Date.now() })`.
    - `GET /__editor/tree-prompt` → folds in `/api/prompt` from `tools/tree-preview/serve.mjs` (reads `Docs/Features/trees/texture-prompt/PROMPT.md`).
    - `GET /__editor/tree-tex/:slot` → folds in `/tex/:slot` from `tools/tree-preview/serve.mjs`.
    - `POST /__editor/tree-tex/:slot` → folds in `POST /api/texture?slot=...` from `tools/tree-preview/serve.mjs` (archives previous PNG to `Docs/Features/trees/textures-history/<slot>/`, runs `key.py` defringe or PIL convert, runs `node tools/tree-textures/process.mjs`, sends `server.ws.send('editor:tree-textures-updated', { slot, saved, ts: Date.now() })`). Guard with `busy` mutex (409 on concurrent drop).
  - **Virtual module for live dev previews (`virtual:tree-assets`):**
    - In Vite dev mode, resolve `virtual:tree-assets` dynamically from `public/trees/*` using **root-relative** `/trees/*.webp?t=<ts>` URLs (since the Workbench lives at `/tools/studio/index.html`, `./trees/...` would 404) + `atlas.json`, so `tree.ts` and `treeline.ts` Workbench adapters work with **zero pre-bundle step** and cache-bust cleanly on texture drop!
  - **WS relay:**
    - `server.ws.on('editor:patch', (msg) => server.ws.send('editor:patch', msg))` so any connected tab/browser/Playwright session receives live drag patches immediately.
  - **Security:** Only bind middleware during `vite` serve (never `build`), validate `:name` and `:slot` against strict allowlists, restrict request sizes.

- [ ] **Step 2: Register plugin in `vite.config.ts`**
  Keep existing `base: './'`, `optimizeDeps: { exclude: ['three'] }`, `build` config intact; add `plugins: [editorPlugin()]`.

- [ ] **Step 3: Verify dev server serves cleanly**
  - Start `npx vite --port 5199 --strictPort` briefly, check `GET http://127.0.0.1:5199/__editor/configs` returns all 6 configs JSON, stop server.

---

### Task W1-C: Shared Workbench Viewport Stage (`tools/studio/stage.ts` & `adapters/types.ts`)
**Owned files:**
- Create: `tools/studio/adapters/types.ts`
- Create: `tools/studio/stage.ts`

- [ ] **Step 1: Define `tools/studio/adapters/types.ts`**
  ```ts
  import type * as T from 'three'
  import type { FolderApi, Pane } from 'tweakpane'
  import type { StudioStage } from '../stage'

  export type CameraPreset = {
    label: string
    eye: [number, number, number]
    target: [number, number, number]
    fov?: number
  }

  export interface MountedAdapter {
    presets?: CameraPreset[]
    /** Called every animation frame. */
    update?: (dt: number, elapsed: number) => void
    /** Optional extra stats line for HUD (e.g. "LOD1 · 42k tris"). */
    stats?: () => string
    /** Clean up meshes, geometries, materials, listeners, and pane folders. */
    dispose: () => void
  }

  export interface StudioAdapter {
    id: string
    label: string
    group: 'Shaders' | 'World & Infra' | 'Assets' | 'Nature'
    /** Short description shown in sidebar tooltip/header. */
    summary: string
    /** Optional default camera mode when mounted. */
    cameraMode?: 'orbit' | 'fly'
    mount: (stage: StudioStage, panel: FolderApi, pane: Pane) => Promise<MountedAdapter> | MountedAdapter
  }
  ```

- [ ] **Step 2: Implement `tools/studio/stage.ts`**
  Unifies the duplicated boilerplate found in all 8 previews:
  - **Renderer:** `WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })`, `pixelRatio <= 2`, `AgXToneMapping`, `PCFSoftShadowMap`.
  - **Sky / Atmosphere / Day-Night / Fog:** Reuses `createDayNight(15.5, 0)`, `atmosphere`, `ATMOSPHERE_GLSL`, `setAtmosphere(s, s.exposure)`, `agxInverse(s.fog, s.exposure, fog.color)`, `SphereGeometry(2000, 32, 16)` `envSky(normalize(ray))` dome, `DirectionalLight` (shadow-casting, `4096` optional) + `HemisphereLight`, `FogExp2`. Subscribes to `registerLiveHandler('env', ...)` so cloud cover / fog / fill sliders update the Workbench stage live too!
  - **Dual camera controller:**
    - `orbit`: Three.js `OrbitControls` (damped `0.08`, polar max `0.496 * PI`).
    - `fly`: Reuses the game's `createFlycam()` (`src/flycam.ts`) with pointer-drag look + wheel speed + `WASD/Q/E/Shift`.
    - `setPose(eye, target, fov?)`, `getPose()`, `setCameraMode('orbit' | 'fly')`, `applyPreset(p)`.
  - **Shared utilities:**
    - `makePerson()` — single shared 1.7 m capsule figure (replaces 6 duplicated copies across previews).
    - `setGroundVisible(on)` / default neutral ground plane helper.
    - `setWireframe(on)` helper.
    - `invalidateShadows()` + `createShadows` optional hook.
    - Live HUD stats (`FPS · tris · draws` + adapter `stats()`).
    - `resetScene()` cleanly disposes adapter-added children before switching adapters (never leaks GPU memory!).
    - `setHour(h, speed?)` + `getHour()`.
    - Exposes `window.__studio = { adapter, stage, setPose, setHour, ready }`.

---

## Wave 2 — Runtime Integration, Shared Tweakpane UI & Workbench Shell (4 Parallel Subagents)

> Strictly disjoint file sets. All 4 tasks run concurrently.

### Task W2-A: Material & LOD Config/Live/Shader-Hot Hooks
**Owned files:**
- Modify: `src/glass/material.ts`
- Modify: `src/water/material.ts`
- Modify: `src/env/atmosphere.ts`
- Modify: `src/daynight.ts`
- Modify: `src/trees.ts`
- Modify: `src/treegen/lod.ts`
- Modify: `src/viaductgen/lod.ts`
- Modify: `src/buildings.ts`
- Modify: `src/stream.ts`
- Modify: `src/traffic.ts`
- Modify: `src/scenery.ts`
- Modify: `src/landmarks.ts` (line ~551 only: keep defaults driven from `glass/params.json`)

- [ ] **Step 1: `src/glass/material.ts`**
  - Import defaults from `./params.json`.
  - Keep `createGlassMaterial(options)` backward-compatible: any field omitted falls back to `params.json`.
  - Expose `material.userData.uniforms` (already present) **plus** `uGlassColor` tint multiplier (or update `material.color` when `!vertexColors` and add a uniform multiplier `uGlassTintColor` so vertex-colored landmarks also respond cleanly to the `color` picker in the shader editor).
  - Use `attachHotCompile('glass', material, 'glass', compileFn)` from `../editor/shader-hot`.
  - In `import.meta.env.DEV`, register every created glass material via `registerLiveObject('glass', material, applyGlassParams)` so both live pushes AND HMR of `params.json` update every active glass mesh immediately.
  - Add `if (import.meta.hot) { import.meta.hot.accept('./params.json', (m) => ...); }` and self-accept GLSL edits to bump the `'glass'` shader revision via `reloadShaderScope('glass', ...)`.

- [ ] **Step 2: `src/water/material.ts`** *(careful: preserve existing WIP edits!)*
  - Import defaults from `./params.json`.
  - Expose all uniforms on `material.userData.uniforms` (currently only `userData.wind` is exposed).
  - Wrap `onBeforeCompile` with `attachHotCompile('water', material, 'water', compileFn)` and register via `registerLiveObject('water', material, applyWaterParams)`.
  - Accept HMR for `./params.json`.

- [ ] **Step 3: `src/env/atmosphere.ts` & `src/daynight.ts`**
  - Read initial `uCloudCover` from `./params.json`.
  - Export mutable `envTuning` (`fogDensity`, `fogDensityReduced`, `dayFill`, `daySun`, `indoor`) seeded from `src/env/params.json`, updated by `registerLiveHandler('env', ...)`.
  - `daynight.ts` reads `envTuning.dayFill` / `envTuning.daySun` instead of hardcoded `const DAY_FILL = 0.68`, `const DAY_SUN = 1.2`.

- [ ] **Step 4: `src/trees.ts` & `src/treegen/lod.ts`**
  - In `src/treegen/lod.ts`: add `import.meta.hot?.accept('./lod.json', ...)` to mutate `LOD_PX` keys in place (never replace the exported object reference!) and register `registerLiveHandler('treeLod', (data) => Object.assign(LOD_PX, data))`.

- [ ] **Step 5: `src/viaductgen/lod.ts`**
  - Import defaults from `./lod.json`.
  - Seed `LineLod.settings` from `lod.json` (overridable by caller `settings`).
  - Register each `LineLod` instance via `registerLiveObject('viaductLod', this, (lod, d) => Object.assign(lod.settings, d))`.

- [ ] **Step 6: `src/buildings.ts`, `src/stream.ts`, `src/traffic.ts`, `src/scenery.ts`** *(preserve existing WIP edits!)*
  - Read initial streaming windows & pixel thresholds from `src/lod-settings.json` into mutable objects (`FAR`, `MID`, `NEAR`, `DETAIL`, `RANGE`, `STATION_DETAIL`).
  - Register `registerLiveHandler('worldLod', ...)` to mutate them in place so flying the corridor reflects updated LOD distances immediately without restart.

---

### Task W2-B: Shared Tweakpane Inspector Panel & In-Game Dev Drawer
**Owned files:**
- Create: `src/editor/panel.ts`
- Create: `src/editor/overlay.ts`

- [ ] **Step 1: Implement `src/editor/panel.ts`**
  Schema-driven Tweakpane builder reused by **both** the In-Game Inspector and the Studio Workbench:
  - `buildConfigFolder(parent: Pane | FolderApi, configName: ConfigName, opts?: { expanded?: boolean })`:
    - Generates folders/bindings from `CONFIG_SCHEMAS[configName]`.
    - Shows dirty indicator (`●` in folder title when `isDirty(configName)`).
    - Buttons row: **Save** (`store.saveConfig`), **Reset** (`store.resetConfig`), **Copy JSON**.
    - Calls `pane.refresh()` when external sync patches arrive from another tab (`store.subscribe`).
    - Returns `{ folder, dispose }`.
  - `buildNavFolder(parent, navApi, opts?)`:
    - Dropdown for **Stations (16)**, **Landmarks (6)**, **Chainage** input + **Go** button, **Copy pose** button.
  - `buildEnvFolder(parent, controls)`:
    - **Hour** slider (`0..24`), **Speed** select (`0 / 1 / 4 / 15`), **Flycam** toggle.

- [ ] **Step 2: Implement `src/editor/overlay.ts`**
  In-Game Dev Studio drawer (lazy-imported ONLY when `import.meta.env.DEV` is true):
  - Fixed right-side collapsible dock (`310px`, dark translucent theme matching Tweakpane, `pointer-events: auto` only on the panel, never blocks driving/orbit when collapsed).
  - Toggle button + keyboard shortcut **`Backquote` (`` ` ``)** (ignore when typing in inputs).
  - Tweakpane tabs:
    1. **Nav & Time** — Station/Landmark/Chainage teleport + Hour/Speed + Flycam + Copy/Save pose + "Open Workbench" link (`/tools/studio/index.html`).
    2. **Shaders** — `glass`, `water`, `env` schema folders.
    3. **LODs** — `treeLod`, `worldLod`, `viaductLod` (noted as preview/future) schema folders.
  - Status footer showing sync status (`WS connected` / `BroadcastChannel`) and last saved file toast.

---

### Task W2-C: Dev Navigation API + Minimal Game Wiring
**Owned files:**
- Create: `src/editor/nav.ts`
- Modify: `src/world.ts` *(minimal, surgical — preserve all WIP edits!)*
- Modify: `src/main.ts` *(minimal, surgical — dynamic `import('./editor/overlay')` behind `import.meta.env.DEV`)*

- [ ] **Step 1: Implement `src/editor/nav.ts`**
  - Builds unified `BOOKMARKS: NavBookmark[]` from:
    - `stations` (`src/sim.ts`): computes `(x, z)` from `line6.frame(st.at)`, `y = 14` (view overlooking platform), `chainage = st.at`.
    - `landmarkSites` (`src/landmarks.data.ts`): positions camera `back` metres in front of each site (`conference: 110, museum: 55, sonargaon: 85, mosque: 80, curzon: 75, stadium: 110`), `y = GROUND + up`, `chainage = site.s` — matches `tools/glass-preview/game.mjs` framing!
  - `teleport(world, bookmark)` enables flycam if inactive, sets `fly.position` / `fly.rotation`, calls `world.focus(bookmark.chainage)` so origin shifting + city/buildings/trees/shadows actually stream around the destination, and persists last pose in `sessionStorage`.
  - Attaches `window.__dev` (only in `import.meta.env.DEV`): `{ bookmarks, teleport, setHour, getPose, setPose, configs, saveConfig, reloadShader }`.

- [ ] **Step 2: Surgical hooks in `src/world.ts`**
  - Add optional dev streaming anchor `let devFocus: number | null = null` and method `focus(chainage: number | null)`:
    - In `draw()`, use `const streamAt = fly.active && devFocus !== null ? devFocus : p` for `locate`, `updateScene`, `probes.update`, `street.update`, `casters.update`.
    - Calling `focus(c)` forces `locate(c)`, `updateScene(c, camera.far, Infinity)`, `casters.update(c, shadows.range, true)`, and marks `dirty = true`.
    - Leaving flycam clears `devFocus = null` so normal train-anchored streaming resumes immediately.
  - Read `envTuning.fogDensity` / `envTuning.fogDensityReduced` inside `draw()` instead of hardcoded `0.0022` / `0.0032`.
  - Expose `focus`, `fly`, `setFogScale?` cleanly on the returned world object (typed).

- [ ] **Step 3: Surgical wiring in `src/main.ts`**
  - At startup, inside `if (import.meta.env.DEV)`:
    - Call `startSync()` (so BroadcastChannel/WS patches work in-game even while the drawer is closed!).
    - Dynamic `import('./editor/overlay').then((m) => m.mountDevOverlay({ world, sim }))`.
  - Note: Production `npm run build` will completely eliminate `tweakpane`, `overlay.ts`, `panel.ts`, and `nav.ts` from `dist/`.

---

### Task W2-D: Studio Workbench Shell (`tools/studio/`)
**Owned files:**
- Create: `tools/studio/index.html`
- Create: `tools/studio/style.css`
- Create: `tools/studio/main.ts`

- [ ] **Step 1: `tools/studio/index.html` & `style.css`**
  - Full-viewport 3-pane layout:
    - **Left sidebar (`210px`):** Grouped adapter switcher (`Shaders`, `World & Infra`, `Assets`, `Nature`), plus quick link **Open Game (`/?hour=...`)** so both tabs run side-by-side.
    - **Center canvas:** Shared WebGL viewport + compact bottom-left HUD (`FPS · tris · draws · adapter stats`) + top-left camera preset pills + orbit/fly toggle + hour badge.
    - **Right dock (`310px`):** Tweakpane mount (global Stage folder + Adapter folder + linked Config schema folder with Save/Reset).
  - Keyboard shortcuts: `H` toggles UI chrome, `1..9` jump to adapter camera presets, `Ctrl+S` saves dirty config(s).

- [ ] **Step 2: `tools/studio/main.ts`**
  - Calls `startSync()` so every slider edit broadcasts instantaneously to any open game tab.
  - Registers all 10 adapters (stub-safe lazy dynamic `import('./adapters/<id>')` so opening Glass doesn't parse buildings/trees/roads!).
  - Persists active adapter ID, hour, and last camera pose in `localStorage` (`dhaka-studio.state.v1`).
  - Supports deep-link query `?adapter=glass&hour=11`.
  - On adapter switch: disposes previous `MountedAdapter`, clears adapter pane folder, mounts new adapter cleanly with loading spinner during async loads (e.g. Mirpur 10 road binary).

---

## Wave 3 — Generator & Shader Adapters (4 Parallel Subagents)

> Each adapter migrates the logic from its corresponding `tools/*-preview/main.ts` into `tools/studio/adapters/<id>.ts` **without deleting** the original `tools/*-preview/` scripts (so standalone offline HTML builds keep working). Because the Workbench is served at `/tools/studio/index.html`, all static `public/` URLs inside adapters must be **root-relative** (`/buildings/...`, `/vehicles/...`, `/materials/...`, `/route/...`, `/trees/...`).

### Task W3-A: Small Adapters (`glass`, `water`, `fob`, `vehicle`, `treeline`)
**Owned files:**
- Create: `tools/studio/adapters/glass.ts`
- Create: `tools/studio/adapters/water.ts`
- Create: `tools/studio/adapters/fob.ts`
- Create: `tools/studio/adapters/vehicle.ts`
- Create: `tools/studio/adapters/treeline.ts`

- [ ] Migrate `tools/glass-preview/main.ts` (83 lines) → `glass.ts`: uses shared stage, renders the 4 glass blocks + drum + pool, binds `buildConfigFolder(panel, 'glass')`, presets for day/dusk/night hero angles.
- [ ] Migrate `tools/water-preview/main.ts` → `water.ts`: procedural lake + `buildShore` banks + viaduct piers + 300 boxes, binds `buildConfigFolder(panel, 'water')`, preserves floating origin + `?still` behavior.
- [ ] Migrate `tools/fob-preview/main.ts` (229 lines) → `fob.ts`: loads `public/buildings/*.png` via normal Vite URLs (no base64 define needed!), straight/X roundabout road, all existing Tweakpane bindings (shape, widths, stairs, roof/banners/planters/night, LOD, weathering), presets (`Overview`, `Street`, `Stair`, `On deck`).
- [ ] Migrate `tools/vehicle-preview/main.ts` (327 lines) → `vehicle.ts`: loads `public/vehicles/*.webp` directly via Vite static URLs (run existing atlas bake script only when source PNGs change), `Studio` / `Street · 300` toggle, type/seed/palette/weathering/damage/lights/LOD/wireframe/person/traffic, presets (`¾ Front`, `Side`, `Rear`).
- [ ] Migrate `tools/treeline-preview/main.ts` (357 lines) → `treeline.ts`: imports `virtual:tree-assets` (from `vite-editor-plugin.ts`), scrolling repeat corridor, all 10 anti-flatness checkboxes + `All fixes` / `Flat baseline`, distance sliders, context toggle.

### Task W3-B: Station & Viaduct Adapters (`station`, `viaduct`)
**Owned files:**
- Create: `tools/studio/adapters/station.ts`
- Create: `tools/studio/adapters/viaduct.ts`

- [ ] Migrate `tools/station-preview/main.ts` (612 lines) → `station.ts`: uses shared stage (replaces duplicated sky/AgX/orbit+fly code!), imports Noto Sans Bengali CSS + `public/materials/steel-*.webp` directly, preserves all station/layout/lift/roof controls, 6-car train + people + clock/escalator animations, layer toggles, and 10 camera presets.
- [ ] Migrate `tools/viaduct-preview/main.ts` (1,032 lines) → `viaduct.ts`: uses shared stage, reads `public/materials/viaduct/*.webp` directly, binds `buildConfigFolder(panel, 'viaductLod')` directly to `LineLod.settings` (with `Auto`/`Near`/`Mid`/`Far` + chunk debug color toggle!), preserves all 17 modules, road width sliders, crossover switch controls + animated train run-through, triangle breakdown monitor, and 12 camera presets.

### Task W3-C: Building & Road Adapters (`building`, `road`)
**Owned files:**
- Create: `tools/studio/adapters/building.ts`
- Create: `tools/studio/adapters/road.ts`

- [ ] Migrate `tools/building-preview/main.ts` (935 lines) → `building.ts`: uses shared stage + shared `makePerson()`, loads `public/buildings/*.png` directly, Single / Street Block (60 buildings) mode, family/seed/floors/width/depth/footprint shape, LOD buttons, weathering/wireframe/person toggles.
- [ ] Migrate `tools/road-preview-3d/main.ts` (760 lines) → `road.ts`: uses shared stage in `fly` mode by default, fetches `/route/roads.bin.gz` & `/route/corridor.bin.gz` and `/materials/road/**/*.webp` directly (root-relative, no 27.7 MB inline bundle!), Mirpur 10 / synthetic test toggle (no page reload required!), LOD buttons (`near`/`mid`/`far`), wireframe toggle, and dynamic camera preset dropdown.

### Task W3-D: Tree Adapter + Texture Drop (`tree`)
**Owned files:**
- Create: `tools/studio/adapters/tree.ts`

- [ ] Migrate `tools/tree-preview/main.ts` (1,272 lines) → `tree.ts`: uses shared stage + `virtual:tree-assets`, Single / Forest (360) mode, species/seed/LOD/ageVar/wind/wireframe/vertex AO controls.
- [ ] Bind `buildConfigFolder(panel, 'treeLod')` directly to `LOD_PX` (**replaces manual `lod.json` download/copy workflow!** Save now writes `src/treegen/lod.json` directly and hot-updates the running game).
- [ ] Integrate texture-drop UI against `/__editor/tree-prompt`, `/__editor/tree-tex/:slot`, and `POST /__editor/tree-tex/:slot` from `vite-editor-plugin.ts`, listening to `import.meta.hot.on('editor:tree-textures-updated', ...)` to reload the atlas textures in place with cache-busting query strings.

---

## Wave 4 — Integration, Cleanup & Verification (Main Router)

- [ ] **Step 1: Type-check & unit tests**
  - Run: `npx tsc --noEmit` → Expected: 0 errors.
  - Run: `npm test` (also add `src/editor/schemas.test.ts` & `src/editor/sync.test.ts` to the `test` script or run directly).
  - Run: `npm run build` → Expected: PASS, and confirm `tweakpane` does **not** appear in `dist/assets/*.js`.
- [ ] **Step 2: Clean up `tools/glass-preview/game.mjs`**
  - Replace the `page.route('**/src/flycam.ts*', ...)` monkey-patch with `window.__dev.teleport(...)` so Playwright uses the real dev navigation API.
- [ ] **Step 3: End-to-end Hot-Reload Smoke Test (Playwright + visual check by main router)**
  1. Launch `npx vite --port 5173 --strictPort`.
  2. Open Tab A (`/tools/studio/index.html?adapter=glass&hour=11`) and Tab B (`/?hour=11&timespeed=0`).
  3. Capture before-screenshot of `conference` landmark via `window.__dev.teleport(...)`.
  4. Drag/change `glass.color` and `glass.reflectivity` in Tab A → verify Tab B updates **instantly with no page reload**.
  5. Click **Save** in Tab A → verify `src/glass/params.json` updated on disk.
  6. Restore original `src/glass/params.json` and confirm Tab B reverts via HMR.
  7. Edit a comment/tweak in `src/glass/material.ts` GLSL and verify in-place shader recompile (camera pose preserved, zero WebGL console errors).
  8. Switch Workbench across `glass`, `water`, `fob`, `vehicle`, `treeline`, `station`, `viaduct`, `building`, `road`, `tree` — assert zero console/page errors and inspect screenshots directly.

---

## Out of Scope / Deferred (YAGNI)

- Visual node-graph shader editor (slid-and-code GLSL HMR covers current needs cleanly).
- Wiring `viaductgen` / `LineLod` into the live game (`scenery.ts` migration is a separate task).
- Removing existing `tools/*-preview/` standalone HTML builders (kept as optional offline exports).
- Undo/redo stack beyond per-config **Reset to Saved**.
- Deleting `tools/tree-preview/serve.mjs` until the user confirms the new `/__editor/tree-tex/:slot` drop flow replaces it.

---

## Quick Open Check Before Executing

1. For **vertex-colored landmark glass** (`src/landmarks.ts:551`), adding a `uGlassColor` tint multiplier lets one color picker in the Glass editor tint *both* preview towers and real landmarks. Good to include (default `#ffffff` on vertex-colored glass, or keep separate)?
2. Okay to keep `tools/tree-preview/serve.mjs` and the existing `tools/*-preview/` standalone builders intact during migration so nothing breaks?
3. When you're ready to execute, say go — I'll run **Wave 0** inline and fan out **Waves 1–3** in parallel using `executor` subagents.
