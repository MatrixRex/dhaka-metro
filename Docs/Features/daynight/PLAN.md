# Day night cycle plan (Opus, 2026-12-18). Decisions in NOTES.md.

## Stage 1: WebGL 2 only, no change to the picture
Make today's `?renderer=webgl` path the only path.

Baseline first, on clean HEAD before any edit: `npm run build`, then `node tests/perf.mjs "<abs>/Docs/Features/daynight/previews/stage0.json" "<abs>/Docs/Features/daynight/previews/stage0"`.

- `src/world.ts`: import from `three`; delete forceWebGL / navigator.gpu / WebGPURenderer init and renderer choice; `createRenderer(scene, rig)` only, `api='WebGL 2'`, GPU name from `WEBGL_debug_renderer_info`. Shadow map 1024 (also in `setQuality`), normalBias 0.038, bias -0.00072, hemisphere intensity 2.33. Delete the `if (gl)` environment-null block. Remove `glazing(...)`; keep only `legacy.update(p, inside, true, reduced)`.
- `src/glazing.ts`: delete. `src/legacy.ts`: `git mv` to `src/renderer.ts`, `createLegacy` -> `createRenderer`.
- `src/probes.ts`: `T.WebGLRenderer` only; keep `cube.coordinateSystem = renderer.coordinateSystem`.
- `src/flycam.ts`: import from `three`. `src/perf.ts`: drop isWebGPU flag, always `counts.calls`.
- `vite.config.ts`: delete the `three-insecure-context` plugin; `optimizeDeps.exclude: ['three']`.
- `index.html`: delete the `#fallback` "Use WebGL 2" link and its navigator.gpu line.
- `tests/perf.mjs`: drop `webgl` mode and `webgl-` prefix. `tests/render.mjs`: drop `?renderer=webgl`.
- `scripts/interiors.js`: fix comment only; keep `T.WebGPUCoordinateSystem` (core constant, fixes baked face orientation).
- `src/scenery.ts`: stop loading `lighting.jpg` (was nulled on WebGL); remove it from `package-web.mjs` and delete `public/lighting.jpg` (leave tools/vehicle-preview's copy).
- README: replace WebGPU / LAN fallback / `?renderer=webgl` text ("renders with Three.js WebGL 2..."). Dated entry in Docs/Features/drive/NOTES.md; mark rule 11 in Docs/Features/full-line/PLAN.md superseded.

Verify: `npm test`, `npm run build`, `node tests/browser.mjs` (no errors, no remote requests), `node tests/loading.mjs`; no WebGPURenderer / three/tsl in dist; re-run perf with `stage1` prefix, stills match stage0 webgl stills apart from traffic, p50/p95 equal or better.

## Stage 2: the cycle
New: `src/sun.ts` (pure maths), `src/daynight.ts` (clock, keyframes, update), `src/nightlight.ts` (shared uniforms + shader patch), `src/sky.ts` (sky material + environment).

5. sun.ts: latitude 23.78°, declination +10° (sunrise ~05:42, sunset ~18:18, noon 76°). H=(hour-12)*15°. East/north/up = (-cosδ sinH, sinδ cosφ - cosδ cosH sinφ, sinδ sinφ + cosδ cosH cosφ). World x=E, y=U, z=-N. Moon always full: H+180°, -δ. Export sunDir, moonDir, elevationDeg. `src/sun.test.ts` in npm test (rise/set ±10 min, noon 76.2°, continuous across 24:00).
6. Clock: {hour, speed, frozen}; speed 1 = 60 game s per real s. Default 15:30. Advance in world.draw, dt clamped 0.25 (stops when paused). URL `?hour=21.5`, `?timespeed=0`.
7. Keyframes by sun elevation e, smoothstep between rows, sRGB hex via Color.set:

| e | dir light | hemi sky/ground, int | fog, density x | exposure | zenith/horizon | panorama | windows | lamps | cabin |
|---|---|---|---|---|---|---|---|---|---|
| >=30 | ffe2bc 3.0 | e0efff/b8b2a9 2.33 | d1deeb 1.0 | 1.00 | panorama | 1 | 0 | 0 | 0 |
| 12 | ffd2a0 2.7 | d8e6fa/b0a596 2.15 | d6dce0 1.0 | 1.00 | 4f7fc0/d9dde0 | 1 (fades 18→4) | 0 | 0 | 0.1 |
| 4 | ffaa66 2.0 | b6c4e0/9a8676 1.6 | d8bfa3 1.05 | 1.08 | 4a6fa8/eab48a | 0.25 | 0.25 | 0.3 | 0.35 |
| 0 | ff8a4c 0.9 | 8e9cc4/6a5c54 1.15 | b49a90 1.1 | 1.18 | 3a5590/e0906a | 0 | 0.5 | 0.6 | 0.6 |
| -4 | 0 (sun→moon swap) | 5d6d98/3a3634 0.8 | 6a6f86 1.15 | 1.32 | 223a70/9a7f86 | 0 | 0.85 | 0.9 | 0.85 |
| -8 | 9fb4ff 0.18 | 34436a/221f1e 0.55 | 343a4c 1.2 | 1.48 | 0f1a38/4a4550 | 0 | 1 | 1 | 1 |
| <=-14 | 9fb4ff 0.30 | 25314f/1a1816 0.45 | 1d212c 1.2 | 1.60 | 060a18/2e2a30 | 0 | 1 | 1 | 1 |

Stars fade in below -6°, 0.5 at -14°. Lit-window fraction follows the clock: 17:30–19:00 0.35→0.6, 23:00–01:00 0.6→0.3, 01:00–05:00 0.2. With environment (step 13): environmentIntensity 0.58 and hemisphere intensity x0.75; tune until 15:30 matches stage 1.
8. Shadows (world.ts): sunFrom variable. Re-quantise direction only when true direction moves >0.2°; recompute across/along then. Clamp shadow elevation >=8°. Scale normalBias/bias by min(2.5, sin38/sin e). Keep world-axis texel snapping. Check far=160 covers casters at 8°.
9. sky.ts: move directSky out of renderer.ts. Uniforms: rotation (panorama baked sun at u≈0.60, ~50° elevation, onto true sun azimuth), sunDir, moonDir, zenith, horizon (= fog colour), sunColor, panoWeight, stars. Gradient + sun glow + sun disc + moon disc/halo + hashed stars, mix toward panorama; below horizon = hemi ground. Keep on layer 7.
10. scenery.ts haze hard-codes 0xd1deeb: return the material and copy fog.color each frame.
11. nightlight.ts: shared uniforms uLamps, uWindows, uLitFraction, uInteriorFill(vec3), uStationFill(vec3), uStationBox[2](mat4). `patch(material,{interior:'none'|'attribute'|'always',station,windows,lamps})`: chain existing onBeforeCompile; stable customProgramCacheKey from flags; vNightPos = world position (instance aware) after worldpos_vertex; after lights_fragment_end add `indirectDiffuse += BRDF_Lambert(diffuseColor)*fill`; emissive after emissivemap_fragment. Station fill zero outside box (half x 10.5, y -1..10.5, z 72), smooth ends, floors brighter. Cabin fill = uInteriorFill*(1-ambient level) so day cabin unchanged.
12. All patches applied before world.prepare() compileAsync.
- scenery.ts station meshes (solid, platform, concrete, trackBed, banner materials from mat()) with station. World writes the two nearest station boxes each frame (from bend(2.15, 60-at), minus rig.origin).
- merge.ts Part optional `interior` → vertex attribute only when present; consist.ts pieces() sets 1 when ancestor has userData.interior and adds to signature; set userData.interior on saloon group (saloon.ts ~179) and liner meshes (shell.ts ~88). createTrain: after articulate patch all Lambert/Standard {interior:'attribute',station:true}. Cab materials (added after articulate) 'always'.
- city.ts facadeTexture paints a 128x192 glow canvas of windows with deterministic loops, never rand()/pick() (day facades must not change); emissiveMap, emissive white. Soup gets per-vertex glowSeed (wall soups hash(first)). Shader: cell=floor(vEmissiveMapUv*vec2(4,6)), lit=hash(cell,seed)<uLitFraction, warm/cool/fluorescent tint, *uWindows*1.4. Re-patch `distant` clones (clone drops onBeforeCompile). Far blocks: `farSolid` clone of solid with procedural 3.2x3.1 m world window grid where |normal.y|<0.1.
- traffic.ts: Geo writes `lamp` attribute (1 HEAD, 2 TAIL); patch with lamps: head fff2c8x5, tail ff2a1cx3, x uLamps.
- train.ts headlight halo sprites scale up opacity/size at night (day values unchanged, rear clones too). Station bulbs already unlit; optionally one instanced additive halo mesh per station.
- Unlit MeshBasic train emblem and number plate: set .color to ambient level each frame.
13. Environment: second scene with sky mesh sharing material, CubeCamera 128 px HalfFloat, one PMREMGenerator. Before prepare(): envRT = pmrem.fromCubemap(cube.texture), scene.environment = envRT.texture, never swap the texture object; later pmrem.fromCubemap(cube.texture, envRT). Refresh every 2 s when |e|<15°, else 10 s, immediately on manual hour change.
14. probes.ts add invalidate() (new face cycle when stationary), same trigger. scripts/interiors.js bake(night): bg 0x06080c, no sun, hemisphere fff1dc/8a8378 2.0; bake.mjs writes public/materials/interiors-night.webp; loadInterior loads both; glass uniforms night and exteriorAlpha: onboard mix day/night cubes, alpha 0.083→~0.3 at night; outside 0.666→~0.35. Run `npm run bake`.
15. main.ts settings: TIME OF DAY block (current time, start hour 00:00–23:30, Freeze/1x/4x/15x), localStorage `dhaka-metro.time` like ROUTE_KEY; world.setTime; restart returns to start hour.
16. NOTES.md: decisions + keyframe table; README controls.

## Constraints
No recompiles or light-count changes during play: exactly the two lights, only uniform/intensity/colour/exposure/fog changes (setQuality shadow toggle may recompile, as today). Don't touch tool previews or generators (not wired into the game). Don't commit; don't touch untracked debug files. 30 FPS.

## Verification (stage 2)
npm test, build, browser.mjs, loading.mjs. Add `?hour&timespeed=0` to tests/render.mjs / perf.mjs. Stills (exterior, cab, passenger, roof; at Uttara Center and between stations) at 5.5, 6.5, 12, 15.5, 17.75, 18.3, 19, 22, 2; also Mirpur 10 (PERF_FROM) vs Docs/Features/visual/baseline/mirpur10.jpg. Save to Docs/Features/daynight/previews/. Expose programs.length and light count in metroPerf(); at timespeed=60 for 30 s from 16:00 both unchanged, no frame >50 ms. Shadow crawl check in free camera (also curve and northbound train). Perf at 15:30 and 22:00: p95 <=33 ms and within 10% of stage 1.

## Risks
Panorama sun elevation (~50°) disagrees with real sun; slow cloud turning at 15x; environment map adds per-pixel cost (fallback 64 px cube); no headlight beam so check night drivability; when generators get wired in they need the same work (impostors bake light; vehiclegen/shader.ts hard-codes fog colour).
