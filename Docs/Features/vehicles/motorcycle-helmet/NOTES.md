# Motorcycle helmet texture

_Last updated: 2026-12-26_

## Goal
Improve the rider helmet readability as a full-face commuter helmet while preserving per-rider helmet tinting. The follow-up increases LOD0 and LOD1 geometry while keeping LOD2 unchanged.

## Look and feel
- Bold visor frame and blue-grey sky reflection
- Defined chin bar with vent, rubber lower trim, crown vents, and side pivots
- Subtle shell shading/highlight that remains visible for black and white helmet colours
- No marks or lettering

## Budgets and specs
- LOD0 / LOD1 / LOD2 totals are now 1000 / 446 / 156 triangles, with rider portions 284 / 164 / 64
- LOD0 / LOD1 helmet meshes are 116 / 60 triangles, LOD2 geometry remains unchanged
- Auto UV remains atlas UV with mirrored left/right use of one helmet tile
- Helmet atlas tile expanded from 64x40 to 64x96 by repacking unchanged rider tiles into free atlas space
- Paint mask continues to tint only shell texels. Fixed visor, trim, seals, and vents retain their own colours

## Integration
- `tools/vehicle-preview/motorcycle/layout.json` owns atlas tile placement
- `tools/vehicle-preview/motorcycle/skin.py` paints the helmet tile
- `tools/vehicle-preview/motorcycle/build.py` owns the LOD geometry and smoothing angles

## Decisions log
- 2026-12-26: Repacked the atlas to make a 64x96 helmet tile because the lower-right atlas area could hold shirt, trousers, shoe, and dark tiles without changing their sizes.
- 2026-12-26: Use texture-led detail with a shell stripe, visor reflection, chin vent, bottom rubber trim, crown vents, and mirrored side pivots.
- 2026-12-26: Slightly pulled the existing LOD0 and LOD1 lower helmet rings forward to support the chin-bar silhouette without adding triangles. LOD2 remains the coarse proxy.
- 2026-12-26: Removed the explicit dark UV-edge seam that caused the black line down the helmet back. Shell colour now continues through both wrapped edges, avoiding a seam at mip levels and LODs.
- 2026-12-26: Increased LOD0 to 1000 triangles and LOD1 to 446 triangles across wheels, helmet, fender, exhaust, cowl, handlebar, and rider arms/legs. LOD2 remains 156 triangles.
- 2026-12-26: Raised the default crease angle to 55 degrees and the wheel crease to 55 degrees so exported GLBs shade smoothly while explicit high-crease rider and helmet parts retain their intended hard transitions.
- 2026-12-26: Round-2 renders in `.cache/motorcycle/helmet/round2/` show no dark back seam in LOD0, LOD1, or LOD2. The wireframe views show the denser helmet, wheel and limb meshes exported through the preview shader.
- 2026-12-26: Focused motorcycle tests, typecheck, Vite build, Blender mesh checks, GLB conversion, colour renders, and LOD renders pass. The repository-wide test command still reports three unrelated failures in scenery species fitting, real-road timing, and canonical map-data text.

## Status
- [x] Asset texture and atlas layout
- [x] Blender and GLB rebuild
- [x] Preview renders and tests
- 2026-12-26: Smoothing is now one bike angle (`CREASE`, 80 degrees) in `build.py`. The rider has one custom normal per position across regions, limbs and helmet halves (`weld_normals`). This replaces the 55 degree entry above.
