# Boundary walls

## What it does
Plastered boundary walls drawn as lines on the World Map. Each is built from a cross-section (grey plinth, cream plastered panel, concrete coping) swept along its line, with square posts with caps at the ends, at corners, beside gate openings and about every 3 m. Posters, collages, painted slogans, murals, stencilled ads and stains are painted by the wall shader, not by extra quads. One wall type for now: `plastered-concrete`.

## Key files
- [mapdata/walls.json](../../mapdata/walls.json): the walls (see [mapdata/README.md](../../mapdata/README.md)).
- [worldmap/walls.ts](../../src/worldmap/walls.ts): line helpers, the runs between gates, and `planJoints` (how each end meets other walls). Pure, tested.
- [walls.data.ts](../../src/walls.data.ts): baked by `npm run map:bake` (`wallsModule` in `src/worldmap/pack.ts`): each wall with its chainage range `s0`-`s1` and its two ends.
- [wallgen/](../../src/wallgen): the generator. `plan.ts` (posts, panels, sweeps, pieces), `build.ts` (geometry, three levels), `overlays.ts` (overlay layout and atlas cells), `types.ts` (wall types), `params.json` (numbers, the **Walls** config). Pure and tested, except `material.ts` (the shader) and `overlay-atlas.ts` (the canvas painter), which need a browser.
- [walls.ts](../../src/walls.ts): builds the walls near the train, called from `src/stream.ts`.
- Studio: the **Walls** page (`tools/studio/adapters/wall.ts`) and the wall tool of the World Map; see [studio-editor.md](studio-editor.md).

## Data flow
`mapdata/walls.json` → validate (`wallChecks`) → bake: `planJoints` over all walls, chainage range from the track → `src/walls.data.ts` → `createWalls` builds a wall when its chainage range comes within 1500 m of the train (one per update) and drops it beyond 2000 m → `makeWallGroup` → one group per wall, pieces of up to 120 m, three meshes per piece (`Wall_<id>[_k]_LOD0..2`) → `LodController` with the `medium` class (switch at 60 and 200 m, cull at 500 m).

A wall where at least half of the points sampled every 2 m along its line stand on a footpath (`groundAt`) sits on the kerb: base `GROUND + KERB`, buried `bury + KERB`. Otherwise its base is `GROUND`, buried `bury` (0.15 m) so it never floats on uneven ground.

## The geometry
- **Plan** (`planWall`): the runs between gates; corner posts where the line turns more than `cornerAngle` (20 degrees), square to the incoming segment for 75-105 degree turns and on the bisector otherwise; end posts unless the end joins another wall; a post each side of a gate, its face flush with the opening; mid posts evenly at no more than `postSpacing` (3 m). Posts that would overlap on a short run are merged. A sweep runs unbroken between corner posts and is mitred at gentler turns (5 degree arcs stay one sweep).
- **Joints** (`planJoints`): ends within 0.1 m are shared; the tallest (then thickest, then lowest id) wall builds one post sized for all of them, the others stop at the line end. An end on another wall's side (a T join) has no post and runs on to the other wall's centre line, unless it is the taller wall, which keeps its own post.
- **Levels:** LOD0 has the plinth ledge, a 2 cm chamfer, two panel rows, the coping's soffit, outer face and sloped top, and posts with a cap slab and a low pyramid. LOD1 has a flush plinth, a flat coping and box posts. LOD2 is plinth, panel and a flat top, no posts. Every band is split at the same stations, so there are no T-junctions. Normals are creased at 35 degrees (`toCreasedNormals`); LOD0 gets the bevel sub shader (`bakeBevel`, 3 cm).
- **No z-fighting:** posts stand at least 1 cm proud of the plinth and coping (`postProud` is raised to `max(plinthProud, copingOver) + 0.01` when it is less); at shared ends only one wall builds the post.
- **Vertex data:** position, normal, uv (metres: u along the line, side 1 runs `-s`; v up), colour (one of three plaster tints, 45/35/20 per cent, plus `tintVar`; grey plinth and coping), `aArchLayer` (plaster for panel, plinth and posts, concrete for coping and caps), `aAO`, `aSeed`, `aUnder`, `aPart` (panel, plinth, coping, post, cap), `aOverlayA`, `aOverlayB`, and on LOD0 `aBevelD`, `aBevelA`: 13 attributes.

## Overlays
Up to two items per panel face, picked from the seed: the first with probability `overlays`, the second with `overlays² × second`. The kind is weighted by `params.overlays` (poster, collage, slogan, mural, stain, stencil); the size keeps the art's aspect and stays between the plinth and the coping, inside the panel. Each vertex of the panel carries the item's rectangle as a local UV plus the atlas cell and a seed (`aOverlayA`, `aOverlayB`); the local UV is linear in the wall UV, so it interpolates exactly. LOD1 and LOD2 carry the same data, so nothing pops.

The atlas (`overlay-atlas.ts`) is a 2048 x 1024 canvas painted once at start: 8 posters, 4 collages, 4 slogans, 4 murals (river and boat, paddy and birds, rickshaw-art flowers, alpana), 6 stains and 6 stencilled ads, every cell with an 8 px gutter. It has generic text only (generic Bengali words, `01X-XXXX-XXXX` phone numbers): no real parties, candidates, symbols or brands. A painted PNG can replace it later through the `url` option.

The shader (`material.ts`) defines `ARCH_OVERLAY`; the architecture master shader calls `archOverlay(base, texCol)` after the plaster texture and before `archApplyWeather`, so rain streaks, grime and rising damp fall over the posters. Paper is torn at the edges, faded by age (`fadeMin`-`fadeMax`) and ragged (`tear`); paint is grainy and flakes; stains multiply. No extra draw call and no extra geometry: at most two atlas reads and one noise read per covered pixel.

## Budgets
- A 100 m straight wall: LOD0 about 2.7k triangles, LOD1 about 0.96k (36 per cent), LOD2 about 0.34k (35 per cent); 35 posts. Each level stays under 40 per cent of the one above (tested).
- The Studio sample set (six walls, about 150 m): LOD0 4,698, LOD1 1,902, LOD2 740 triangles; six pieces, one draw call each per level; 57 posts, 93 overlays.
- One material for all walls, sharing the architecture textures (`public/materials/architecture/`) with the buildings. Shadows from LOD0 and LOD1 only.

## Rules and traps
- `src/worldmap/types.ts` imports nothing; the test-imported wallgen modules import no DOM, editor or material code.
- Shader order: wall block, then `compileArchitecture`, then `withBevel`. 13 of 16 vertex attributes are used: add no more.
- LOD distances stay in `src/lod/classes.json` (`medium`).
- In dev, a change to the Walls config drops every built wall; `update` rebuilds them one at a time.
- Gates exist in the data and the generator (an opening with a post each side) but have no editor tool yet, and no gate leaves.

## Add a wall type
1. Add its id to `WALL_TYPES` in `src/worldmap/types.ts`.
2. Add its definition to `WALL_TYPE_DEFS` in `src/wallgen/types.ts` (label, the architecture layer of each part) and its numbers under `types` in `src/wallgen/params.json`; `types.test.ts` checks that the three agree.
3. Add its fields to `wallgenParams()` in `src/editor/schemas.ts` so the Walls config can tune it.
4. If its cross-section differs (a brick wall with no plaster, a grille on top), branch in `bandsFor` / `emitPost` in `build.ts` on a new `construction` value.

## Tune
Shape, tints and overlay weights in `src/wallgen/params.json` (Studio → Walls); weathering from the Architecture config.

## Verify
`npm test` (`src/worldmap/walls.test.ts`, `src/wallgen/*.test.ts`); Studio → Walls at the four presets and a low sun; draw a wall in the World Map, Save, Bake and **View in 3D (G)**. `node --experimental-strip-types Docs/Features/walls/export-samples.ts` exports the samples to `Docs/Features/walls/walls-samples.glb` for Blender.
