# Merge Guide: `feat/buildings-rework` → `main`

This guide covers merging `feat/buildings-rework` (trees, walls, world map, metro editor, shopfronts, and the modular building kit) with `main` (vehicle rework).

## 1. Branch state

- **Current branch:** `feat/buildings-rework` (worktree root: `C:\Users\matra\.t3\worktrees\dhaka-metro\feat-buildings-rework-ee1358f27ca89ee3`)
- **Base:** `6c0f599` (common ancestor with local `main`)
- **Ahead of `main`:** 40+ commits covering:
  - Trees (`mehegani`, `bush`, `tall bush`, branch cards, atlas)
  - Walls (wall creator, `wallfill`, chunk streaming, world map tools)
  - World Map & Metro Editor (2D roads, bends, kerbs, medians, metro spline/spans/pillars)
  - Shopfronts (grocery, food, pharmacy, glass front, mobile, hardware, graphic signage)
  - Modular building kit (`src/buildingkit/`, wired into `src/kits.ts`, `src/stream.ts`, `src/lod/classes.json`, Studio adapters)
- **`main` ahead of base:** 37 commits covering low-poly Blender vehicles (CNG, bus, sedan, microbus, truck, rickshaw, van, motorcycle, pickup, pedalling riders, Bangla lettering tool, vehicle editor configs).

## 2. Recommended merge order

Merge `main` into `feat/buildings-rework` first, resolve conflicts and verify in this worktree, then fast-forward or merge into `main`.

```powershell
# 1. Start from a clean working tree on feat/buildings-rework
git status

# 2. Fetch latest refs
git fetch --prune

# 3. Merge local main (or origin/main if pushed) into this branch
git merge main
```

If you prefer a clean merge back to `main` from the main repo checkout:

```powershell
git checkout main
git merge --no-ff feat/buildings-rework
```

## 3. Expected conflict files (9 total)

Every overlapping file between `main` and `feat/buildings-rework` is **additive on both sides**. Keep **both** sides' additions.

| File | What `feat/buildings-rework` added | What `main` added | Resolution |
|---|---|---|---|
| `.gitignore` | Work/temp ignore entries (6 lines) | `__pycache__/` and `*.blend1` | Keep both; deduplicate the duplicate `__pycache__/` line from `main` if desired. |
| `package.json` | New test files in `scripts.test` (`src/buildingkit/plan.test.ts`, road/wall/metro/shopgen tests) | Vehicle test files in `scripts.test` (`bus`, `sedan`, `microbus`, `truck`, `rickshaw`, `van`, `pedals`, `motorcycle`, `pickup`) + devDep `@fontsource/baloo-da-2` | Combine **all** test file paths in `scripts.test` and keep `@fontsource/baloo-da-2` in `devDependencies`. |
| `src/editor/types.ts` | 2 new `ConfigName` union members | `microbus`, `motorcycle`, `vehicles`, `sedan`, `rickshaw` | Keep all union members from both branches. |
| `src/editor/store.ts` | 2 new entries in `savedState` and `currentState` | `microbus`, `motorcycle`, `vehicles`, `sedan`, `rickshaw` in both maps | Keep all entries in both `savedState` and `currentState`. |
| `src/editor/schemas.ts` | World Map / walls / building schemas (+182/-31) | Vehicle paint/param schemas (+125) | Keep both sets of schemas, imports, and entries in the literal `import.meta.hot.accept([...])` array. |
| `src/editor/schemas.test.ts` | 2 new entries in `ALL_CONFIGS` | `microbus`, `motorcycle`, `vehicles`, `sedan`, `rickshaw` | Keep all entries in `ALL_CONFIGS`. |
| `src/kits.ts` | Imports and loads `buildingKit` (`loadKitAssets`, `useBuildingKit`, `kitWorker`) in `loadBuildings()` and returns it from `loadKits()` | `light.lamps = light.night = night.uLamps` in `loadKits()` | Keep both edits (different functions/lines). |
| `tools/studio/stage.ts` | Studio stage additions (+29/-3) | `InstancedMesh` wire material override and live `count` getter | Keep both edits. |
| `tools/studio/vite-editor-plugin.ts` | New `CONFIG_FILES` entries and editor plugin routes (+66/-3) | `microbus`, `motorcycle`, `vehicles`, `sedan`, `rickshaw` in `CONFIG_FILES` | Keep all `CONFIG_FILES` entries from both sides. |

## 4. Verification after merging

Run these from the repo root:

```powershell
# Type check
npx tsc --noEmit

# Unit tests
npm test

# Production build
npx vite build
```

Note on existing test status:
- Before merging, `feat/buildings-rework` has **2 known flaky/failing road tests** (not caused by the building kit).
- Verify `src/buildingkit/plan.test.ts`, `src/shopgen/kit/plan.test.ts`, `src/editor/schemas.test.ts`, and all vehicle tests from `main` pass.
- Note that `package-web.mjs` was updated to handle `public/shops/` packaging; verify `npx vite build` succeeds. Single-file HTML bundling remains a known pre-existing issue.

## 5. Manual smoke test in Studio & game

Start Studio with `npm run studio` and check:

1. **Building kit adapters** (group `Building kit`):
   - `building-kit` (whole buildings)
   - `building-floor-bays` (upper floor fronts)
   - `building-street-bays` (gates, passages, stairs, shutters)
2. **Shopfront adapters** (group `Shopfronts`):
   - `shopfront-mobile-kit`
   - `shopfront-hardware-kit`
   - `shopfront-glassfront-kit`
   - Plus existing grocery, food, and pharmacy rows
3. **Vehicles from `main`** still load and render in Studio and in-game with their night lights/skins.
4. **In-game toggle:**
   - Default `/` uses the new building kit.
   - `/?buildings=old` switches back to the earlier facades for side-by-side comparison.
   - Note: Studio's live world view still uses the earlier facades (`!('__studio' in window)` in `src/kits.ts`).

## 6. Known follow-ups on `feat/buildings-rework`

These are intentionally left uncommitted/unfixed in this checkpoint:

1. **Side and back walls** look plainer/speckled compared to the old buildings from the train view.
2. **Fake writing** on some wall notices, name plates, and shutter lettering still uses placeholder strokes rather than real Bangla text.
3. **Trade shopfront textures** (glass front, mobile, hardware) were drawn by code (`scripts/shops/draw-trades.py`) because Google Flow could not open a project during that run.
4. **Performance:** near-detail building build times and p95 frame times are higher than the old facades (`src/lod/classes.json` defines `buildingKit.close` and `buildingKit.near`).
5. **Studio live world view** does not yet preview the new building kit.
6. **CRLF warnings:** `tools/studio/main.ts` had line-ending normalization changes; actual code diff is +50/-1 lines (`git diff -w tools/studio/main.ts`).
