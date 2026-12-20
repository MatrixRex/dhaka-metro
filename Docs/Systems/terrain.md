# Terrain Shader

Flat ground and park terrain material (`createTerrainMaterial()` in `src/terrain/material.ts`),
used by the 2400 m ground plane (`src/scenery.ts`) and park polygons (`src/city.ts`).

A patched `MeshStandardMaterial` so shadows, hemisphere fill, fog, AgX tone mapping and
`nightlight.patch()` all come from the main game pipeline. No terrain height carving is performed;
geometry and depth layering stay unchanged (`polygonOffset` and `renderOrder = 1` on ground,
`depthWrite = false` and `renderOrder = 2` on parks, layer `7` on ground for reflection probes).

## Inputs & Textures

Three tiling PBR layers packed into two `DataArrayTexture` bindings (`sampler2DArray`):
- Layer 0: `soil`
- Layer 1: `grass`
- Layer 2: `dust`

Folder: **`public/materials/terrain/`**

| File | Description |
|---|---|
| `soil-color.webp` | Base colour (sRGB), 1024×1024 or larger |
| `soil-normal.webp` | Tangent-space normal (OpenGL: +X right, +Y up, +Z out) |
| `grass-color.webp` | Base colour (sRGB), 1024×1024 or larger |
| `grass-normal.webp` | Tangent-space normal (OpenGL) |
| `dust-color.webp` | Base colour (sRGB), 1024×1024 or larger |
| `dust-normal.webp` | Tangent-space normal (OpenGL) |

Optional height maps (`soil-height.webp`, `grass-height.webp`, `dust-height.webp`) are loaded
into the normal array's alpha channel if present. When omitted, a soft height is derived from
base colour luminance for subtle close-up cavity shading.

### Swapping in real textures
Replace any of the six `.webp` files in `public/materials/terrain/` with seamlessly tiling
1K or 2K WebP textures (same filenames, OpenGL normal orientation). By default (`size = 0`),
the loader preserves the native square texture size up to `2048×2048`.

To regenerate the procedural 1K placeholders:
```bash
python tools/terrain-textures/generate.py
```

## How the shader works
- **World-locked coordinates:** Uses render-space position + `atmosphere.uOrigin` split into
  cell integer + local fraction so textures and masks never swim or lose precision after
  floating-origin moves (or while the ground plane moves with the train).
- **Large-scale layer masks:** Reads the shared `envNoise()` map at `macroScale` ~210 m and
  `midScale` ~46 m to mix soil, grass and dusty earth, add broad lightness/warm-cool shifts, and
  darken damp hollows slightly. A third read (`detailScale` ~26 m, "Patch Edge Breakup" in Studio)
  only bends the other two so patch edges are irregular.
- **Judge it from the game camera,** about 15 m (lowest) to 46 m (highest) over the ground:
  `node Docs/Features/terrain/capture-heights.mjs <prefix>`. Variation smaller than a few metres
  reads as speckle from there, so don't add small-scale noise. The placeholder generator strips
  blotches wider than about 10 cm from the colour maps for the same reason.
- **Anti-tiling:** Samples layers with a stochastic equilateral-triangle (simplex) lattice using
  integer hashing (`uvec3`), per-vertex random translation and continuous rotation, and a
  contrast-preserving weight bias. Normal samples are un-rotated back into world XZ slope.
- **Distance-faded normals & roughness:** Normal relief and cavity shading fade smoothly to flat
  between `normalFadeStart` (26 m) and `normalFadeEnd` (75 m). Per-layer roughness is computed
  in the shader and raised slightly with distance and dampness adjustment.
- **Park variant:** `variant: 'park'` raises the grass mask weight while allowing worn soil and
  dusty earth pockets so parks blend naturally with the city ground.

## Texture fetch count per pixel
Extra samplers bound: **3** (`uTerrainColor`, `uTerrainNormal`, `uTerrainNoise`).

| Distance | Noise | Colour (`sampler2DArray`) | Normal (`sampler2DArray`) | Total |
|---|---|---|---|---|
| Far (> `normalFadeEnd`, default 75 m) | 3 | 3 typical (6 border, 9 max) | 0 | **6–9** typical (12 max) |
| Close (< `normalFadeEnd`) | 3 | 3 typical (6 border, 9 max) | 3 typical (6 border, 9 max) | **9–15** typical (21 max) |

Inactive layers with weight `< 0.025` skip both colour and normal sampling completely.

## Tuning & Preview
- Tunable parameters live in `src/terrain/params.json` and sync live between the **Studio
  Workbench** (`npm run studio` → **Shaders → Terrain**) and the in-game dev inspector (`` ` ``).
- Studio adapter: `tools/studio/adapters/terrain.ts`.

## Limits
- Flat plane only: no height displacement, carved riverbanks or raised terrain.
- Park polygons use hard OSM outlines (`renderOrder = 2`, `depthWrite = false`); soft edge
  feathering would require shoreline/park SDF baking.
- On lower-end mobile GPUs, reducing `normalFadeEnd` or using a 2-tap variant can further cut
  close-range texture bandwidth.
