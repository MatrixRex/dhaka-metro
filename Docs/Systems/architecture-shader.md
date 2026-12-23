# Architecture Master Shader

Reusable layered surface material (`src/architecture/material.ts`) shared by city buildings
(`src/buildinggen/materials.ts`), station architecture (`src/stationgen/materials.ts`), and the
Studio Workbench page (`tools/studio/adapters/architecture.ts`, one generated building per family).

It uses a patched `MeshStandardMaterial` so shadows, hemisphere fill, fog, AgX tone mapping,
emissive windows, reflections, and `nightlight.patch()` all stay in the main game pipeline.

## Why It Exists

Older building and station shaders relied on 256×256 procedural greyscale maps, sine-based hash
noise (which degrades far from the world origin), and a blurry `wear` texture that produced
muddy smudges and small-scale speckle from the game camera (15–46 m above ground, facades seen
at 10–200 m).

This shader replaces those core architectural surfaces with **four neutral 1K PBR layers**
packed into two `DataArrayTexture` bindings (`sampler2DArray`), paired with **architecturally
motivated weathering masks** and **computed roughness breakup** driven by the shared tiling
`envNoise()` map.

## Inputs & Textures

Folder: **`public/materials/architecture/`**

| Layer | Name | Color map (sRGB) | Normal map (OpenGL) | Default tile (m) |
|---|---|---|---|---|
| 0 | `plaster` | `plaster-color.webp` | `plaster-normal.webp` | 2.4 |
| 1 | `concrete` | `concrete-color.webp` | `concrete-normal.webp` | 2.8 |
| 2 | `brick` | `brick-color.webp` | `brick-normal.webp` | 2.0 |
| 3 | `metal` | `metal-color.webp` | `metal-normal.webp` | 2.0 |

Optional height maps (`<layer>-height.webp`) are packed into the normal array's alpha channel
when present; otherwise luminance is used as a soft height source for close-up micro-normal
relief (`dFdx`/`dFdy` with zero extra fetches).

### Swapping in real textures
Replace any of the eight `.webp` files in `public/materials/architecture/` with seamlessly tiling
1K or 2K WebP images (same filenames, OpenGL tangent-space normals: +X right, +Y up, +Z out).
Keep colour maps **neutral and blotch-free** because buildings and stations multiply them by
per-vertex tint colours (`buildinggen` brick vertices are already terracotta `#aa6552`;
`stationgen` applies its own terracotta tint to neutral brick). By default (`size = 0`), the
loader preserves native resolution up to `2048×2048`.

To regenerate the procedural 1K placeholders:
```bash
python tools/architecture-textures/generate.py
```

The generator applies a periodic FFT high-pass flatten to `plaster`, `concrete`, and `metal`
so broad blotches never reveal tiling across 10–200 m facades.

## How the Shader Works

- **Floating-origin-locked coordinates:** Uses integer hashing (`archHash1`/`archHash2`, no sine
  hashes) and `fract(local / scale) + fract(uOrigin / scale)` with `textureGrad` so weathering
  never swims or loses precision after origin moves.
- **No small-scale speckle:** Built for 15–46 m camera heights. Every mask has a readable
  architectural cause:
  1. **Rain streaks:** Long vertical runs with varied drop length, heavier under sills and in
     crevices (baked `aExtra.y` / AO) and below the roofline on far-LOD boxes.
  2. **Rising damp & splashback grime:** Clear dirty band rising from street/plinth height
     (`grimeHeight` 4.4 m default), modulated smoothly over metres with an organic wave top edge.
  3. **Broad damp/fade drift:** Large (~15 m), smooth across the facade.
  4. **Per-building age, tint & fade:** Wide integer-hashed distribution (~20% fairly clean, ~50%
     moderate, ~30% heavily monsoon-aged) with warm/cool tint, lightness drift, and slight
     desaturation (zero extra draw calls or materials).
  5. **Flat roofs:** Large water stains, faint ponding rings and parapet-edge dirt (the 1K
     concrete layer on `PART.roof` and far-LOD roof caps).
- **No hard-edged shapes in weathering:** tone that steps at an assumed floor, bay or world cell
  reads as a seam or a stray rectangle. Parts without a seed take the building's
  (`MeshBuilder.buildingSeed`).
- **Mask-driven roughness:** No roughness texture is fetched. Per-surface base roughness from
  `src/architecture/params.json` is modulated in the shader: damp streaks and shaded panels get
  slightly smoother; rising grime, dust, and distant surfaces get rougher.
- **Distance-faded normals:** Base normal relief and close-up micro-normal fade smoothly to
  flat between `normalFadeStart` (32 m) and `normalFadeEnd` (110 m). Past `normalFadeEnd`, normal
  sampling is skipped completely.
- **Mask debugging:** Append `?archdebug=rain|grime|panel|roof|seed` to the game URL to visualize
  each mask directly across `near`, `mid`, and `far` LODs (`Docs/Features/architecture/capture-debug.mjs`).

## Integration Scope

- **City buildings (`src/buildinggen/materials.ts`):** Plaster, concrete, trim, paint, brick,
  metal, and void use the 1K master shader layers. Specialty parts (shutters, signs, tiles,
  grilles, tin, wood, plastic, roof, ACP panel, corrugated sheet) keep their existing procedural
  layers while adopting the shared architectural weathering and computed roughness. Glass interior
  mapping, night window glow (`bGlow` / `fGlow`), vertex AO, and far LOD window grids remain
  unchanged.
- **Stations (`src/stationgen/materials.ts`):** Concrete, brick (terracotta-tinted), plaster,
  painted metal, steel, and markings use the 1K master shader layers. Specialty station layers
  (granite, tactile/guide tiles, roof/deck sheeting, ceramic, baffle, paver, asphalt, louvre,
  grass), moving escalator/clock vertex animation (`move`), and interior `vSLit` / lamp / window
  / skylight lighting remain unchanged.
- **Walls (`src/wallgen/material.ts`):** Boundary walls use the plaster layer for panels, plinth
  and posts and the concrete layer for coping and post caps, through the same vertex attributes
  as the buildings (`aArchLayer`, `aAO`, `aSeed`, `aUnder`, UVs in metres). The wall material
  defines `ARCH_OVERLAY` and a function `archOverlay(base, texCol, uv, layer)` (uv: the tiled
  texture UV, layer: the layer index; the walls use them for per-brick variation and painted
  metal); the master shader calls it after the plaster texture and before `archApplyWeather`, so posters, slogans, murals and stains
  are weathered with the wall (rain streaks and grime fall over them). Without the define the
  shader is unchanged. Shader order: wall block, then `compileArchitecture`, then `withBevel`.
  See [walls.md](walls.md).
- **Viaduct (`src/viaductgen/materials.ts`):** Left untouched. The viaduct already ships its own
  dedicated generated textures under `public/materials/viaduct/` (`girder`, `pier`, `parapet`,
  `deck`, `galv`, `rail`, `streaks`), and migrating it would discard that texture work.

## Texture Fetch Count Per Pixel

Extra samplers bound by the master shader: **3** (`uArchColor`, `uArchNormal`, `uArchNoise`).

| Distance | Color (`sampler2DArray`) | Normal (`sampler2DArray`) | Masks (`envNoise`) | Total master fetches |
|---|---|---|---|---|
| Far (> `normalFadeEnd`, default 110 m) | 1 | 0 | 2 | **3** |
| Close (< `normalFadeEnd`) | 1 | 1 | 2 | **4** |

- Close-up micro-normal relief reuses screen-space derivatives of the normal map's alpha height
  channel (**0 extra fetches**).
- Total active fragment texture samplers on buildings/stations (including legacy specialty
  arrays + shadow map) is **6** — well within WebGL 2's minimum of 16.
- Per-pixel draw calls are unchanged: **0 extra materials or draw calls**.

## Tuning & Preview

- Tunable parameters live in `src/architecture/params.json`, validated by
  `src/editor/schemas.ts`, and synced live across:
  - **Studio Workbench** (`npm run studio` → **Shaders → Architecture**)
  - **In-Game Dev Inspector** (`` ` `` → **Shaders → Architecture**)
  - Live city buildings and stations
- Studio adapter: `tools/studio/adapters/architecture.ts`.
- Capture scripts:
  - `node Docs/Features/architecture/capture-studio.mjs`
  - `node Docs/Features/architecture/capture-arch.mjs <prefix>`

## Known Limits

- City building `far` LOD boxes still use procedural window grids (upgraded to the shared 1K
  plaster texture and world-locked weathering, but no geometric depth or parallax).
- Specialty non-architecture building/station layers (shutters, signs, tiles, pavers, roofs)
  still come from the legacy 256×256 procedural `uAlbedo`/`uNormal` arrays.
- Stations currently apply a gentler uniform upper-wall streak weight because station geometry
  does not bake an explicit per-vertex `under`-sill attribute like `buildinggen`.
- Shader bevels live in the separate bevel sub shader (`createArchitectureMaterial({ bevel: true })`, see `bevel-shader.md`); the building and station generators do not bake it yet.
