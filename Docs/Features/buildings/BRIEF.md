# Generic building generator (DeepSeek): original brief (first given to another model; unfinished)

Project: "E:\Nazmul\02 Personal\Random\dhaka-metro" (browser metro game, TypeScript + Three.js 0.182 + Vite). Build a **modular generic-building generator** and a **3D preview page** so the user can judge quality. Read Docs/Features/visual/DIRECTION.md first. Target: realistic, Train Sim World 3 quality, Dhaka (Mirpur 10). The current game buildings are flat painted boxes and the user finds them barebones.

Scope: generator and preview only; no game integration. Add new files only (src/buildinggen/, tools/building-preview/, public/buildings/). Do not edit existing files, including package.json (another agent is editing it): your rebuild command is `node tools/building-preview/build.mjs`. Don't commit, don't start subagents.

Inputs: another agent is writing Docs/Features/buildings/research/GENERIC.md (building types seen on the street), refs/ (front/side views) and textures-raw/ (tileable textures, grunge masks, window/grille/door/shutter/AC details) over the next several minutes. Build the framework first, then wait for and follow that research; look at the reference images yourself. Say clearly if anything remained a placeholder.

Generator:
- WebGL 2 only (THREE.WebGLRenderer, GLSL).
- Input: a footprint polygon (any shape, as from OpenStreetMap), floors, type, seed. Also a rectangle mode for testing.
- Modular kit: bays and floors assembled from modules (window variants recessed with frames and sills, balconies/verandas with grilles, AC units, pipes, shopfront with shutter and awning, blank signboards, parapet, stair room, water tanks), with real bevels and depth near, not painted-on flats.
- Materials: a few shared tileable textures (greyscale/neutral) with per-building and per-part colour overlay, and shader-based grunge and weathering driven by world normal, height above ground, position under sills and a cavity/AO term (rain streaks, base dirt, stains, chipped paint). No photo projection. Window interiors with a cheap interior-mapping or varied curtain/glass shader.
- Baked vertex AO at wall bases, under balconies, awnings and parapets; sun shadows in the preview.
- Three LODs (full geometry; flat facade with the same materials; far box with a matching colour), with triangle counts; geometry merged per building so hundreds can be batched; an instanced or shared-material design with few draw calls. 30 FPS target on an RTX 3060.
- Leave a small registry hook so hand-modelled iconic buildings (keyed by OSM id) can replace a generic one later; don't model them.

Preview: self-contained offline "Building Preview.html" in the project root: orbit camera, type/seed/floors/size controls, LOD selector, sun angle, weathering slider, wireframe, triangle/draw/FPS readout, a "street block" mode with about 60 mixed buildings along a road, and a 1.7 m person marker.

Verify with Playwright and installed Chrome (--force-high-performance-gpu): no console errors; 1600x900 stills to Docs/Features/buildings/previews/ (each type near, street block, far). Look at them and iterate until they don't read as plain boxes. Keep `npx tsc --noEmit` clean for your files. Report files, triangle counts, FPS, still paths and weaknesses honestly.
