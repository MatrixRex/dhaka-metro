# Road vehicles
_Last updated 2026-12-23_

## CNG in game
The default `cng` shares a 1024 × 1024 full-colour atlas across three instanced LODs. The baked green bypasses palette tint. Use `?cng=classic` for the procedural version. Open `/tools/studio/index.html?adapter=vehicle&vehicle=cng` to compare variants, move the wheels, test lamps or force a detail level. Auto uses the traffic pixel thresholds.

After exporting `public/vehicles/cng_LOD{0,1,2}.glb`, run `node tools/vehicle-preview/build.mjs --reuse-atlases`. The converter writes `src/vehiclegen/cng-mesh.json` and `public/vehicles/cng-projected.webp`. It maps the three rigid wheel joints to axle IDs. Fleet centres the rear-axle origin using the specification and draws one batch per occupied LOD. The game needs no live skeleton. Run `node --experimental-strip-types --test src/vehiclegen/cng.test.ts` for focused checks.

## Local bus in game
`city-bus` is one Blender shell with three instanced LODs and a 512 × 512 atlas per skin (`cream-red`, `lime-green`), picked by seed. The skins sit in one texture array, so mixed skins share a draw call. There is no palette tint, and lamp masks are in the atlas alpha. Choose a skin in Studio → Vehicles. To add a skin or change the shell, see `tools/vehicle-preview/bus/README.md`. Buses carry no lettering or logos, and reference sheets stay outside the repository.

## Cycle rickshaw in game
`cycle-rickshaw` is an open Blender model with a puller, three instanced LODs and a 512 × 256 atlas. The seed picks the seat, the two hood tones and the back of the hood from the lists in `src/vehiclegen/rickshaw-colours.json`. Studio → Vehicles edits the lists live, and **Mode: Variants · 48** shows 48 seeds side by side. The wheelbase is 1.75 m. To change the model or the atlas, see `tools/vehicle-preview/rickshaw/README.md`.

## Cycle van in game
`cycle-van` is the flatbed of the same family: the rickshaw's bicycle, wheels and puller from `tools/vehicle-preview/pedal`, with its own 512 × 256 atlas. The seed picks the saddle, the tone of the boards, the frame colour and the puller's clothes. It carries no cargo yet. See `tools/vehicle-preview/van/README.md`.

## Goal and visual direction
The original procedural generator and offline quality preview follow BRIEF.md and use SPEC.md for wheel placement, proportions and colours. The following notes and measurements describe that preview.

## Budgets and integration
WebGL 2, 30 FPS for 300 instanced vehicles. Metres, +Z forward, +X passenger side. Rebuild with node tools/vehicle-preview/build.mjs. Work in src/vehiclegen, tools/vehicle-preview, public/vehicles and this folder.

## Decisions
- Keep the supplied dimensions and triangle builder. Replace the variable-size fillet loops with corresponding cross sections. The original atlas packing overflows on the bus. Use fixed regions for shared material details and UVs, and batch lettering and contacts with the body.
- This is a continuation of the requested code generator with the supplied UV and texture workflow. The brief excludes subagents, external generation, and changes outside the vehicle scope.

## Rendering and controls
- Each type has a 1024 × 1024 grayscale lossless WebP with alpha and a matching RGB segment map. The two sides share a region. Red selects body, green stripe, blue trim. Solid parts use dedicated swatches. Additional 512 × 512 RGB maps pack dirt, dust, streaks, rust, scratches, chips, tangent-space dent normals and repaint coverage. Canvas renders the Bengali and Latin lettering on separate floating geometry.
- Fleet in src/vehiclegen/index.ts batches by type and LOD. Each instance supplies a transform, linear palette, weather, damage, seed and lights. A separate instanced plane provides contact shadows. The preview uses a directional shadow map as well. A browser loading the generator directly needs the Bengali font URL and public/vehicles. The standalone preview embeds both.
- Studio starts at LOD 0. Auto street LOD changes at 12 and 34 metres. The damage slider is relative to each class. Heavy corner deformation is limited to the bus and truck. Street mode has four moving lanes and two stationary lanes. Each lane loops independently. Wheels and riders are static.
- The visual checks led to reshaped windscreens and crowns, wraparound headlights, shorter trim around wheel openings, a passenger door ahead of the bus axle, an open ribbed pickup bed and separate truck tailgate hardware. Text casts no rectangular shadow. The scale marker follows the visible side in Studio.

## Verification
Run node tools/vehicle-preview/build.mjs and then node tools/vehicle-preview/check.mjs with project dependencies and installed Chrome. The latter uses file URLs at 1600 × 900, checks all geometry attributes, captures 48 stills and writes previews/results.json. Both the project TypeScript check and a separate strict preview check passed. Chrome reported no console or page errors.

The final 4.5-second sample averaged 103.5 FPS on the RTX 3060 Laptop GPU with 300 vehicles and automatic LOD. The sampled frame reported 946,384 triangles and 30 calls in the main render pass. This is an isolated preview measurement. Timing varies with GPU load. Per-mesh counts exclude the two contact-plane triangles.

|Vehicle|LOD 0|LOD 1|LOD 2|
|---|---:|---:|---:|
|City bus (Blender)|566|236|114|
|Sedan|18154|7262|2176|
|Microbus|22042|8534|2232|
|CNG (projected, default)|1200|474|198|
|CNG (classic)|16292|6204|1520|
|Cycle rickshaw (Blender)|694|300|128|
|Cycle van (Blender)|512|214|90|
|Truck|28250|9408|2646|
|Motorcycle|9308|3040|1024|
|Pickup|20818|7992|2218|

## Limits
Procedural reflections approximate the sky and skyline. Up close, some panel seams, lamp housings and cabin corners are simplified. The weather masks can repeat on long panels. Static mannequins, decals and wheel faces are designed for traffic views. The independent preview excludes the game environment and baked traffic playback.
