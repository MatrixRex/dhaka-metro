# Vehicle system (DeepSeek): original brief (first given to another model; unfinished)

Project: "E:\Nazmul\02 Personal\Random\dhaka-metro" (browser metro game, TypeScript + Three.js 0.182 + Vite). Build the **road vehicle system** and a **3D preview page** so the user can judge quality. Read Docs/Features/visual/DIRECTION.md first. Target: realistic, Train Sim World 3 quality, Dhaka. The current vehicles (src/traffic.ts) are basic untextured boxes and the user rejects them.

Scope: models, materials, preview only. No game integration and no traffic simulation (that comes later, baked). Add new files only (src/vehiclegen/, tools/vehicle-preview/, public/vehicles/). Do not edit existing files including package.json (others are editing): rebuild command is `node tools/vehicle-preview/build.mjs`. No commits, no subagents.

Inputs: another agent is writing Docs/Features/vehicles/SPEC.md, refs/, elements/ and masks/ over the next several minutes. Build the framework first, then follow them; say clearly what stayed placeholder.

Vehicles: city bus, sedan, microbus, CNG auto-rickshaw, cycle rickshaw, cycle van, truck, motorcycle, pickup. Real proportions, rounded/bevelled bodywork (not boxes), wheel arches, round wheels, mirrors.

Rules from the user:
- Closed vehicles: windows are opaque and dark; no interiors.
- Open vehicles (rickshaw, van, motorcycle, CNG): visible structure, and a driver as a simple static mannequin of basic shapes, no skinning, no facial detail, in a correct riding/pedalling/sitting pose. Instanceable.
- One greyscale base-colour atlas per vehicle plus a colour segment map (RGB(A) channels: body, stripe, trim; unmasked areas keep fixed values for tyres, lamps, glass). Build atlas and segment map in code from the same UV layout, composing the elements, so they can never misalign. Recolour per instance, so identical meshes differ in colour.
- One shader for colour overlay, weathering (dirt by height and world normal, rain streaks, dust, rust) and damage (scratches, chips, dents via normal map, repaint patches), with per-instance amount and seed. Buses and trucks span a wide damage range; cars, microbuses and other private vehicles are mostly undamaged.
- Text on a separate decal layer: floating quads just off the body, rendered with real fonts (Bangla and English, invented names, the project has Noto Sans Bengali), affected by the same weathering.
- Head and tail lights emissive, switchable.
- A projected soft contact-shadow quad under each vehicle.

Also: WebGL 2 only (GLSL); instanced rendering with per-instance colour/damage attributes, shared materials, few draw calls; three LODs with triangle counts; 30 FPS with about 300 vehicles on an RTX 3060.

Preview: self-contained offline "Vehicle Preview.html" in the project root: orbit camera, type, seed, colour, weathering and damage sliders, lights toggle, sun angle, LOD selector, wireframe, triangle/draw/FPS readout, a "street" mode with about 300 vehicles standing and slowly moving on a road, and a 1.7 m person marker.

Verify with Playwright and installed Chrome (--force-high-performance-gpu): no console errors; 1600x900 stills in Docs/Features/vehicles/previews/ (each type from front-three-quarter and side, clean and damaged, plus the street). Look at them and iterate until nothing reads as a box. Keep `npx tsc --noEmit` clean for your files. Report files, triangle counts, FPS, stills and weaknesses honestly.
