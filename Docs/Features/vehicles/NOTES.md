# Road vehicles
_Last updated 2026-12-23_

## CNG in game
The default `cng` is a low-poly Blender model with three instanced LODs and one 512 × 256 atlas (skin `green`), built like the local bus. It has no palette tint, and lamp masks are in the atlas alpha. A surface map adds gloss, a cabin light that few drivers use, turn signals (never used by the traffic) and wear per vehicle. The front wheel, fork and fender steer together. Use `?cng=classic` for the procedural version. Open `/tools/studio/index.html?adapter=vehicle&vehicle=cng` to compare variants, move the wheels, test lamps or force a detail level. It has five skins, picked evenly by the seed: four green ones (two with a phrase above the rear window, two with a made-up printed advert and no brand) and a pale blue-grey one. The rear axle sits 0.9 m behind the middle of the sheet, a wheelbase of 1.9 m. To add a skin or change the shell, see `tools/vehicle-preview/cng/README.md`.

The reference sheet's overhangs do not match the 2 m wheelbase, so the body keeps the sheet's scale and only its tail is shortened round the rear axle. The nose of the fender ends 7 cm inside the traffic footprint.

## Microbus in game
`microbus` is a low-poly Blender van: 576 / 272 / 118 triangles, one 512 × 256 atlas and one draw call per LOD. Eight body colours come from `src/vehiclegen/microbus-paint.json` by weight and seed, white the most common. The palettes in `SPECS.microbus` no longer colour it. Pick a colour in Studio → Vehicles. To change the van, see `tools/vehicle-preview/microbus/README.md`. It carries no brand marks or lettering, and the reference sheet stays outside the repository.

## Local bus in game
`city-bus` is one Blender shell with three instanced LODs and a 512 × 512 atlas per skin (`cream-red`, `lime-green`), picked by seed. The skins sit in one texture array, so mixed skins share a draw call. There is no palette tint, and lamp masks are in the atlas alpha. Choose a skin in Studio → Vehicles. To add a skin or change the shell, see `tools/vehicle-preview/bus/README.md`. The back carries one generic phrase, and no logos, routes or numbers. Reference sheets stay outside the repository.

## Sedan in game
`sedan` is a low-poly Blender car: 554 / 250 / 118 triangles, one 512 × 256 atlas and one draw call per LOD. Eleven body colours come from `src/vehiclegen/sedan-paint.json` by weight and seed, white and silver the most common. The palettes in `SPECS.sedan` no longer colour it. Pick a colour in Studio → Vehicles. To change the car, see `tools/vehicle-preview/sedan/README.md`. It carries no brand marks or lettering, and the reference sheet stays outside the repository.

## Truck in game
`truck` is a small tipper: one Blender shell with three instanced LODs, a 512 × 256 atlas and a surface map, like the bus. It has one skin, `yellow`, and no palette tint. The steel body is really open, because the camera looks down into it. Its cabin light is dimmer than the bus's and on in few trucks (`truckInterior` in `params.json`). See `tools/vehicle-preview/truck/README.md`. The older notes below on the truck's tailgate hardware describe the procedural model it replaced.

## Cycle rickshaw in game
`cycle-rickshaw` is an open Blender model with a puller, three instanced LODs and a 512 × 256 atlas. The seed picks the seat, the two hood tones and the back of the hood from the lists in `src/vehiclegen/rickshaw-colours.json`. Studio → Vehicles edits the lists live, and **Mode: Variants · 48** shows 48 seeds side by side. The wheelbase is 1.75 m. The puller pedals as it rolls, at about 64 turns a minute at 3.4 m/s. To change the model or the atlas, see `tools/vehicle-preview/rickshaw/README.md`.

## Cycle van in game
`cycle-van` is the flatbed of the same family: the rickshaw's bicycle, wheels and puller from `tools/vehicle-preview/pedal`, with its own 512 × 256 atlas. The seed picks the saddle, the tone of the boards, the frame colour and the puller's clothes. He pedals like the rickshaw's, at about 53 turns a minute at 2.8 m/s. It carries no cargo yet. See `tools/vehicle-preview/van/README.md`.

## Motorcycle in game
`motorcycle` is a low-poly Blender commuter bike with its rider in one mesh: 1240 / 462 / 156 triangles, one 512 × 256 atlas and one draw call per LOD. The body colour, shirt, trousers, helmet and skin come from `src/vehiclegen/motorcycle-paint.json` by weight and seed, each picked on its own. The palettes in `SPECS.motorcycle` no longer colour it. The fork, bar, cowl and hands turn with the front wheel. Pick a body colour in Studio → Vehicles. To change the bike, see `tools/vehicle-preview/motorcycle/README.md`. It carries no brand marks or lettering, its plates are blank, and the reference sheet stays outside the repository.

## Mini pickup in game
`pickup` is a Tata Ace type built like the bus: one Blender shell, three instanced LODs and a 512 × 256 atlas per skin (`blue`, `yellow`), picked by seed. The slatted rail and the headboard are cut by the atlas alpha, in shadows too (`openAbove` in `projected.ts`). Each skin has a surface map like the bus, for gloss, cabin light, turn signals and wear; `cabinShare` keeps most cabins dark. `yellow` is a recolour of `blue` by config. See `tools/vehicle-preview/pickup/README.md`, and `tools/vehicle-preview/lettering/README.md` for the Bangla lettering and its font licences. The pickup branches in `closed.ts` are no longer used.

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
|City bus (Blender)|578|244|122|
|Sedan (Blender)|554|250|118|
|Microbus (Blender)|576|272|118|
|CNG (Blender, default)|612|292|132|
|CNG (classic)|16292|6204|1520|
|Cycle rickshaw (Blender)|1400|300|128|
|Cycle van (Blender)|1170|214|90|
|Truck (Blender)|655|311|144|
|Motorcycle and rider (Blender)|1240|462|156|
|Mini pickup (Blender)|570|276|116|

## Limits
Procedural reflections approximate the sky and skyline. Up close, some panel seams, lamp housings and cabin corners are simplified. The weather masks can repeat on long panels. Static mannequins, decals and wheel faces are designed for traffic views. The independent preview excludes the game environment and baked traffic playback.
