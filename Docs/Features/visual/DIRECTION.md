# Art and tech direction

Set by the user on 2026-12-16. Items marked *(proposed)* are not yet confirmed.

## Look
- Realistic. Game reference: Train Sim World 3.
- Textures: CC0 sources, plus shader-generated and Gemini-generated.
- Environment reference: real street views of the line (see "References").
- Target 30 FPS. Looks matter as much as performance.
- Ship a self-contained downloadable build for dedicated graphics. *(proposed)* A desktop wrapper (Electron), which can request the dedicated GPU; an HTML file cannot.
- First block: Mirpur 10. *(proposed)* Chainage 6.70 to 7.00 km.

## Materials: hybrid, low VRAM
- No photo projection.
- Small seamless textures, with effects layered in shaders (stains, dirt, wear), driven by cavity maps and world normal.
- *(proposed)* Pack occlusion, roughness, cavity into one texture; ship GPU-compressed (KTX2/Basis) to actually save VRAM; PNG/WebP only save download size.
- *(proposed)* Trim sheets for bevels, frames, kerbs and ledges.

## Detail by distance
- Near the train: more polygons, bevels, high-res textures.
- Further out: lower LODs, down to flat impostors.

## Trees: one reusable generator
- Species presets produce trunk, branches and plane-based leaf cards, with near, mid and impostor LODs.
- Wind in the vertex shader (trunk sway, branch bend, leaf flutter).
- Watch overdraw: large alpha-tested planes were a main cause of the early slowness. Cut card meshes tight to the leaves, use alpha-to-coverage, limit layers near the camera.

## Vehicles
- One black-and-white texture atlas per vehicle type, plus a colour-segment map; recolour per instance, so buses share a skin and differ in colour.
- *(proposed)* Segment map in RGB(A) channels: body, stripe, trim; unmasked areas keep fixed colours (tyres, lamps, glass).
- Text is a separate decal quad with grunge, damage and weathering in the shader. *(proposed)* Render Bangla and English lettering with real fonts, not image generation.
- Far vehicles: a projected rectangle under each for contact shadow.

## Traffic: simulate once, replay
- Offline simulation with obstacle avoidance, signals and jams; record a good run; loop it at runtime.
- *(proposed)* Loop length is a multiple of the signal cycle, with start and end states blended so the seam is invisible. Store per-vehicle path and distance over time, not transforms. Bake per road zone.
- Replayed traffic cannot react to the player, which is fine while nothing can interact with it.

## References
- Buildings: Codex generates front and side views from Street View buildings, used to build facades (user's decision; Google's terms were raised).
- Other storable references: Mapillary, Wikimedia Commons, own photos.

## Renderer
- WebGL 2 only. Drop the WebGPU path, so each shader is written once (GLSL).

## Buildings
- Iconic buildings: hand-made, as faithful to the real ones as possible.
- Generic buildings: filler, modular, tileable textures with colour overlay and shader grunge/weathering.
- Research: Docs/Features/buildings/research/.

## Vehicles (user, 2026-12-16)
- Windows mostly opaque and dark; no interiors. Rickshaws, vans and other open vehicles are the exception.
- Greyscale base colour; colour overlay, weathering and damage in one shader; text on a floating decal layer.
- Emissive head and tail lights.
- Buses and trucks: wide damage range. Cars, microbuses and other private vehicles: mostly undamaged.
- Open vehicles have a driver: a plain static mannequin of basic shapes, no skinning.
