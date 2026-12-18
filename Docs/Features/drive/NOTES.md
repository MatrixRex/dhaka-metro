# Dhaka Metro driving simulator

_Last updated: 2026-12-16_

## Goal
A playable browser vertical slice of MRT Line 6. Drive south from Uttara North via Uttara Center to Uttara South. Fictional operating details are OK where reference data is unavailable.

## Look and feel
- Cinematic warm daylight skyline, concrete elevated viaducts, lush trees, distinctive white / silver, green and red Dhaka rolling stock. Initial view is an exterior tracking shot of the front and long platform-side flank with a clear city vista. Original game HUD, charcoal glass, mint green and white typography.
- Driving uses a combined power and brake controller, reverser, door interlocks and accurate stopping. Include cab view.

## Budgets and specs
Three.js WebGPU with WebGL 2 fallback, TypeScript, Vite, adaptive resolution targeting 60 fps. World units metres. Y up, train front at local (0,0,0) on rail top, nose points to -Z, trailing cars at +Z. Right side is +X. Linear route distance increases along -Z.

## Integration
Project in dhaka-metro. Source under src. Delegate train model, physics and public reference lookup separately. Lead owns environment, route, UI, cameras and testing.

## Decisions log
- 2026-12-15 Use instancing and procedural assets to keep the initial download small. Request high-performance graphics, since Windows reports hybrid RTX 3060 Laptop and AMD graphics.

## Status
- [x] Concept
- [x] Models and scenery
- [x] Controls and interface
- [x] Tested in game

## Revision
- WebGPU first via Three WebGPURenderer, with automatic WebGL2 fallback. Chrome high-performance adapter probe chose AMD GCN 5 by default and NVIDIA Ampere with --force-high-performance-gpu. Website cannot supply the browser flag.
- Stations 0 / 1100 / 2700 m. -X doors open. See refs/SOURCES.md. Sim begins mid-run, entering Uttara Center section. User gets A / D power and brake, W / S reverser, H horn, T doors, Space emergency, C camera. 5s dwell, ±6m stop.
- CC0 sky texture from https://polyhaven.com/a/kloofendal_48d_partly_cloudy and concrete from https://polyhaven.com/a/concrete_wall_007
- Static hosting takes priority. Removed launcher. HTTPS or localhost required for WebGPU. Use relative paths for all generated assets. Validate production output on a nested URL with both default and high-performance Chrome sessions.
- Web-only PC focus. Desktop build deferred. Auto adjusts scene resolution with native UI. Two modes, Practice with B5 trim and Timetable with manual braking and score split 40 accuracy, 35 schedule, 25 comfort. T toggles doors. B selects B5. C cycles exterior, driver, roof, passenger.
- Physical PBR surfaces per public/licenses/textures.txt. Replace painted skyline glass with actual cutouts and TSL local cube probes. Saloon and cab geometry delegated separately.

- 2026-12-16 Two 192px local cubemap probes refresh in stages. Probe cameras use layer 7 to omit small fittings outside. The cab and saloon reuse the maps for local interior captures. Disable the train for exterior capture and hide the glass for interior capture to prevent recursive feedback.
- Standalone HTML embeds all local content. Hosted folder and ZIP use assets relative to index.html. Browser verification includes camera changes, manual timetable, Practice and restart with WebGPU on AMD. Nine simulation tests pass. Prototype limitations include approximate geography, sectional service, static platform figures and probe latency. Future work can improve startup compilation and station performance.
- The visible sky uses a separate 512px lighting texture. WebGL 2 skips environment lighting precomputation and retains the local reflection probes. Chrome on the AMD laptop took about 32s to cold start WebGL 2. The primary WebGPU path is recommended.
- 2026-12-16 LAN startup fix. The original HTTP page crashed before initialization because Three r182 evaluated self.GPUShaderStage.VERTEX in an insecure context. The Vite transform now activates the existing constant fallback. Native WebGLRenderer handles plain HTTP and explicit WebGL 2, with equivalent probe-based glazing. WebGPU remains first on secure origins. Tested the live LAN URL in host Chrome, first frame in 2.2–2.6 s. The separate WebGL renderer replaces the previous 32 s fallback.
- Progress counts actual image loads, city and rail batches and graphics milestones. Recovery controls appear on startup errors or after eight seconds without a new stage. tests/loading.mjs covers a failed texture request, Retry and an insecure HTTP load. tests/startup.mjs accepts the live game URL or defaults to the offline file. Offline WebGPU test passed again.
- 2026-12-16 Camera stalls. The earlier shared pair of probes rendered all 12 faces synchronously every time the player crossed the windows. Replaced this with two interior cubemaps baked offline from the train geometry by npm run bake (public/materials/interiors.webp, 57,884 bytes). Rerun after edits to the train, lighting or probe offsets. Reflections of doors and instruments are static. A runtime interior bake added about 5 seconds to WebGPU startup and was removed.
- Both backends share src/probes.ts. The exterior keeps two dynamic maps current across all views by rendering one face every 2 or 4 frames once the train moves 8 or 14 m. A single camera reuses render lists across all faces. Load the interior atlas, initialize outdoor maps and draw all four views behind the progress screen to warm first-use resources. Controls bind after preparation.
- Validation on AMD integrated graphics, Chrome 1366×768. tests/camera.mjs measured the peak rAF gap during the first idle exterior-to-cab change at 336 to 9 ms on HTTP WebGL 2 and 14,648 to 16 ms on offline WebGPU. Peak over the moving switch samples was 28 ms and 63 ms respectively in the final run. These are host frame gaps, not remote input-to-display latency. WebGL instrumentation counted 12 faces on startup, zero across 12 idle camera changes and at most one per frame over 20 moving changes. Simulation, offline browser, HTTP retry and live startup checks passed. Web ZIP and standalone HTML rebuilt.
- 2026-12-18 WebGPU path removed. The game renders with Three.js WebGL 2 only (src/renderer.ts, formerly legacy.ts; glazing.ts, the Vite transform, `?renderer=webgl` and public/lighting.jpg are gone). This supersedes the WebGPU entries above. See Docs/Features/daynight/PLAN.md.
