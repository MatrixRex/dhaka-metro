# Mirpur 10 asset handoff

- [Generic presets](research/GENERIC.md) and [landmarks](research/ICONIC.md) distinguish observations from working sizes. The images in [refs](refs/) are paired left front and right side studies. Numbers match the preset headings. A generated side sometimes reads as a rear elevation. Use these for modelling, never as projected facades.
- [Raw PNGs](textures-raw/) are 1254 × 1254. Albedos are plaster, painted-concrete, brick, tile, raw-concrete, tin, acp and roof. Brick is salmon, so reduce saturation before strong tinting. Tin already has some shading on its ridges.
- Rain, dirt and stains are visually greyscale RGB masks. Sample one channel as linear data, white for strongest effect. Keep rain vertical. Offset or vary scale per building, particularly for the recognisable bright islands in stains.
- [Repeat previews](research/) named *-repeat.png show the same source repeated twice in each direction at 160 px per tile. No conspicuous broken grid or dividing line seen at this scale. This is a visual check, not proof of identical edge pixels or a full-resolution in-engine test.
- Window-slider, window-casement, grille, door, shutter and ac are RGBA. Each alpha plane spans 0–255 per FFmpeg signalstats. Check fringe specks around the AC, shutter and slider against contrasting backgrounds before atlas packing. Keep the grille separate from glazing.
- [Final prompts](research/PROMPTS.md) generated from descriptions alone with built-in imagegen. No Google imagery copied into the project. No runtime changes.

## Generator and offline viewer · 17 December 2026

- Baseline Chrome rendered an empty road. The layout produced 41 buildings, the HUD hardcoded 60, and building the batch called dispose before merging. The glass curtain wall was behind its own backing, frame faces had only corner patches, bevel faces missed their edges, the stair lid inherited a second transform, and the balcony builder had no callers. The previous FPS was for the empty road.
- The generator lives in `src/buildinggen`. Pass a simple footprint ring of metre-space x,z points, either winding, plus type, floors and seed to `BuildingKit.build`. A repeated closing point is fine. Use streetDir to orient retail and balconies, and osmId with registerIconicBuilding for a future landmark. A strip has one floor per study 01. Very short edges receive a solid panel. Optional roof pieces are omitted when clearance is insufficient.
- Shop-house verandas, continuous tiled grille galleries, ribbed hoods, glass spandrels, brick service flanks and shop fittings distinguish the six families. The shop bays can differ from the upper grid. Frames, grilles, shutters, doors and AC units use geometry or procedural detail rather than the supplied RGBA cutouts. Boards are intentionally blank. Curtains and office glazing use synthetic rooms and reflections.
- The 11 neutral PNGs in `public/buildings` were downsampled from the corresponding raw files using FFmpeg with `scale=256:256:flags=lanczos,format=gray,vflip`. Rain, stains and dirt occupy RGB in one linear wear layer. The rest provide tintable finishes and derived normals. The build inlines them. A browser client can call `await loadBuildingMaps(kit.materials.textures)` before first rendering to use the same finishes. The synchronous kit alone uses its procedural fallback.
- Build with `node tools/building-preview/build.mjs`. Open the root `Building Preview.html` directly. Check geometry with `node tools/building-preview/check-geometry.mjs` and run `node tools/building-preview/verify.mjs` for offline installed-Chrome verification. The full run refreshes [the report](previews/report.json) and 28 stills. Type-check the viewer separately because the root tsconfig includes only src.
- Street mode uses 30 parcels per side. Nearest distance to each building bounds selects near below 64 m and mid below 145 m. The viewer caches all three source LODs, remerges on transitions and reuses static shadows between changes. The batch owns its merged outputs. Call dispose to clear it. Limitations include abrupt LOD changes, possible frame spikes during remerging, repeated facade rhythms, approximate room reflections and potential detailing overlaps at tight concave corners. Courtyards with holes and self-intersecting paths are outside the single-ring input. The test road and scale markers are inspection aids.

### Verified 1600 × 900 in installed Chrome

No console errors or warnings. The geometry test, controls, project type check and standalone viewer type check passed. RTX 3060 Laptop GPU, high-performance flag, 164.7 FPS for a single tiled block, 165.2 FPS for street auto, 78.0 FPS moving through LOD changes and 163.7 FPS forcing all near. These are short averages in the isolated viewer. The static runs approach the 165 Hz cap.

| Representative family | Near | Mid | Far |
| --- | ---: | ---: | ---: |
| Shop strip | 2,526 | 272 | 10 |
| Shop-house | 8,384 | 606 | 10 |
| Tiled grille | 12,848 | 836 | 10 |
| Ribbed | 28,396 | 1,090 | 10 |
| Glass panel | 19,538 | 1,086 | 10 |
| Brick infill | 3,782 | 272 | 10 |

[Default street](previews/street-block.png) uses 21 near, 25 mid and 14 far, totalling 206,684 building triangles in five building draws. Including road, utilities and markers, the HUD reads 221,268 triangles in 20 draws. All near uses 620,656 building triangles in two draws. [All far](previews/street-block-far.png) uses 612 in one. The report separates building counts from renderer counters.
