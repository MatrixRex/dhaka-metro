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

## Production & Automation Rules

- Keep `tweakpane` as a `devDependency`. Never import `src/editor/overlay.ts`, `src/editor/panel.ts`, or `tweakpane` unconditionally from game code — use `if (import.meta.env.DEV) { import(...) }`.
- In Playwright scripts, use `window.__dev.teleport('landmark-conference')` (or `station-0`..`station-15`, `landmark-museum`, `landmark-sonargaon`, `landmark-mosque`, `landmark-curzon`, `landmark-stadium`, `teleportChainage(m)`). Do **not** use `page.route` to patch `src/flycam.ts`.
- Leave existing `tools/*-preview/` standalone offline builders intact unless asked to remove them.

## Verification Checklist

1. `npx tsc --noEmit` → exit `0`.
2. `npm test` → all tests pass (includes `src/editor/schemas.test.ts` and `src/editor/sync.test.ts`).
3. `npx vite build` → succeeds, and `dist/assets/*.js` contains **zero** matches for `tweakpane` / `tp-dfwv` / `dhaka-metro-editor`.
4. Open `npm run studio`, load your adapter, test LMB orbit / RMB+WASD fly / MMB pan / rebuild spinner, and confirm zero console or page errors.
