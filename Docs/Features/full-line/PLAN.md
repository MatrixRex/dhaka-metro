# Full-line plan (from planner, 2026-12-16)

Line numbers refer to the pre-change code. Every phase leaves the game playable and visibly better.

**User, 2026-12-16: Phase 5 approved, done by DeepSeek via OpenCode in a worktree. Do not start Phase 6 until the user says so.**

## Verification (every phase)
`npm test`, `npx tsc --noEmit`, `npm run build`, `node tests/browser.mjs`, `node tests/camera.mjs`, `node tests/perf.mjs` (compare with `perf.json`), `node tests/drive-check.mjs`. Look at the preview stills.

## Constraints
- ~~Every renderer feature works on WebGPU (TSL) and native WebGL (`legacy.ts`). Prefer stock materials; custom shaders change both `glazing.ts` and `legacy.ts`.~~ Superseded 2026-12-18: WebGL 2 only (`src/renderer.ts`), see Docs/Features/daynight/PLAN.md.
- After train geometry, lighting or probe offset changes: `npm run bake`. Unplaced cars default to the straight layout.
- Sim stays free of DOM and Three (node --experimental-strip-types tests). Generated route module is plain TS, no JSON import.
- Probe layer 7: only LOD1 city meshes and stations.
- No personal data in Overpass requests. Never commit `.cache/`.
- All asset paths relative (sub-path hosting, file:// standalone).

## Performance budget
60 FPS on a mid laptop dGPU; 45-60 on Vega/Iris Xe at 0.67-0.85 scale. CPU <= 6 ms; main pass <= 350 draws, 1.5 M tris; shadow <= 120 draws; probe face <= 60; streaming <= 3 ms. First frame <= 6 s warm; standalone HTML <= 10 MB; corridor data <= 1.5 MB gz.

## Phase 1: measure and quick wins (same content)
1. `src/perf.ts`: `createPerf(renderer, isWebGPU)` with `begin()`/`end()`. `renderer.info.autoReset=false`, `info.reset()` in begin (the game uses its own rAF, so WebGPU counts never reset otherwise). Read `info.render.drawCalls` (WebGPU) or `.calls` (WebGL) and triangles; frame-time ring, p50/p95; `window.metroPerf()`. Call from `world.draw`, probe renders included. Add to `world.stats()`; `?perf` overlay at 2 Hz.
2. `tests/perf.mjs` modelled on `tests/render.mjs`: idle exterior; Practice at P4 10 s in exterior, cab (2), passenger (4); modes default, `?renderer=webgl`, `--force-high-performance-gpu`. Print p50, p95, draws, triangles, render scale; write `Docs/Features/full-line/perf.json`. **Run it for a baseline BEFORE any other change** and keep the baseline.
3. Remove `backdrop-filter` from `.glass` (style.css:86), raise alpha of `--ink`. Keep `dialog::backdrop`.
4. `refresh()` in main.ts: cache element refs and the `[data-notch]` list; set className only on change; update `#arc` only when rounded speed changes.
5. Trees (scenery.ts:242-250, foliage() :106): replace 3 alpha-tested planes with one instanced low-poly canopy (`IcosahedronGeometry(1,1)`, seeded jitter, Lambert). Delete foliage canvas.
6. Probes (probes.ts:70-75): thresholds 20 m normal / 40 m low, cadence 3 / 6 frames; when `low` (WebGL, render scale < 0.8) freeze exterior probes after `prepareExterior`.
7. Shadows (world.ts:45-53): 1024 px on Low/Balanced; no castShadow for station fittings (`Batch.finish`); Low caps Auto pixel ratio at 1.25.
8. Sky: `public/sky.jpg` -> 2048x1024 `public/sky.webp`; update scenery.ts:501, package-web.mjs files list, legacy.ts if needed. Facade noise loop scenery.ts:93 14,000 -> 3,000.

## Phase 2: real route, 16 stations, gameplay (rendering still straight)
9. `scripts/osm/fetch.mjs`: endpoints `OVERPASS_URL`, overpass-api.de/api/interpreter, maps.mail.ru/osm/tools/overpass/api/interpreter (mirror worked when others gave 502/504). UA `dhaka-metro-bake/1.0`, sequential, 5 s apart, backoff. Query `relation(15060935);(._;>;);out body;` plus extension ways 671984898, 1184216723, 1184216724. Cache `.cache/osm/`; gitignore `.cache/`.
10. `scripts/osm/build.mjs` (offline, deterministic): WGS84 -> ENU, origin ~23.78195, 90.38343; x=east, y=up, z=south. Chain ways, centripetal Catmull-Rom, resample 5 m. Chainage 0 at Uttara North; extend 400 m past both ends. Project stops; `en`=name:en, `bn`=name, `side:-1`. Speed limit sqrt(R*1.0) floored to 5 km/h, clamp 35-80, merge segments < 150 m. Emit committed `src/route/line6.data.ts` `{origin, step:5, start:-400, xz:<base64 Float32 pairs>, stations, limits:[from,to,kmh][]}`. `--check` prints chainages (+-30 m): Uttara North 0, Uttara Center 1092, Uttara South 2643, Pallabi 4865, Mirpur 11 5663, Mirpur 10 6896, Kazipara 7982, Shewrapara 8970, Agargaon 10443, Bijoy Shoroni 11821, Farmgate 12990, Karwan Bazar 14144, Shahbagh 15448, Dhaka University 16423, Secretariat 17750, Motijheel 18993.
11. `src/route.ts`: `class Route` with `length`, `stations`, `frame(s,out?) -> {x,z,dirX,dirZ,heading}` (yaw = atan2(-dirX,-dirZ), right = (-dirZ,dirX)), `limitAt(s)`, `nextLimit(s)`; export `line6`. `src/route.test.ts` (continuity, heading at 0 ~ south, chainages); add to `test` script.
12. sim.ts: `stations = line6.stations` (keep `at`); `constructor(from=0, to=last)`: start at from station, speed 0, doors closed, forward, next=from+1; route end = stations[to].at+250 per instance; completion uses `to`; `limit`: reverse 15 else min of limitAt over [position-120, position]; `reset()` keeps from/to.
13. `src/timetable.ts`: `legTargets(from,to)` by headless Sim with reference driver (P4 to limit-3, coast, B5 when brakingDistance >= distance), target = ceil(t*1.1+2). service.ts: drop constant targets; `new Service(targets, from)`, leg = from+1.
14. main.ts: Route dialog (button in `#modes`) with From/To selects and presets "Uttara 3 stops" 0-2, "Mirpur" 3-8, "Central" 8-15, "Full line"; persist to localStorage. reset() builds Sim, Service, `world.rebuild(from)`. HUD next-limit line and station strip. Run complete: score / (100 x legs), scrollable results. Fix hard-coded 54 s / 112 s text.
15. scenery.ts: lazy chunk Map built within [p-600, p+900] at <= 3 ms/frame, dispose outside +300 m; lazy stations, banner text from stations[i].bn/.en. world.ts:60 load Bangla font with all names.
16. Update tests (sim.test uses Sim(0,2) and new chainages; browser.mjs expects speed '0' not '42'; drive-check, startup).

## Phase 3: curved track, floating origin, articulated train
17. world.ts `worldRoot` + origin, rebase past 1 km; chunk geometry relative to chunk origin (WebGPU float32 jitter at 10 km).
18. train.ts per-car articulation: `cars[6]`, `sliding[6][2]`; merge per (car, material) with vertex colors (~40 draws); head on car 0, rear on 5; `place(frameAt, s, origin)`, bogies at s-(20i+2.76) and s-(20i+17.24); matrix = T(mid) R(yaw) T(0,0,-(20i+10)), matrixAutoUpdate=false. Same per-car grouping in shell.ts:50-96 and saloon.ts:198-249; cab / rearCab on cars 0 / 5. Then `npm run bake`.
19. Cameras in car 0 local frame then applyMatrix4; sun/shadow follow frame(s), snap to texel grid.
20. Glazing: uniforms probe0, probe1, axis instead of localZ (glazing.ts and legacy.ts); probe cameras mapped through car 0 minus origin.
21. `src/guideway.ts` replaces track(): extruded deck/parapet/rail ribbons per chunk, instanced sleepers, fasteners, piers 30 m, masts 48 m; stations built in local coords at frame(at-60).

## Map view (user request; do after Phase 3, before Phase 4)
- `src/mapview.ts`: 2D canvas, drawn from `line6` route data. North-up.
  - Small always-on minimap (near the station panel, hidden with F2): track around the train, stations, train arrow with heading.
  - Full-screen map (M key and a nav button): whole line, all 16 stations with English names, current position, run start/end, next stop; wheel zoom and drag pan; Esc/M closes. Pauses the game like other dialogs.
  - Redraw at most ~10 Hz; cache the static line layer. No external map tiles (offline, standalone HTML).
- After Phase 4: draw water, parks and main roads from the corridor data under the line; add the OSM attribution on the map.

## Phase 4: real corridor
22. fetch.mjs per ~2 km segment bbox padded 400 m: building ways/rels, highways (trunk..service, footway), natural=water, leisure park|garden, landuse ways, natural=tree; `out geom;`.
23. build.mjs: clip 300 m either side; drop footprints within 9 m of centreline and train_station/roof within 80 m of a station; Douglas-Peucker 0.3 m; height = `height`, else levels*3.2+0.8, else zone x type x area table seeded by OSM id; 200 m chainage chunks, Int16 decimetres; `public/route/corridor.bin.gz`.
24. `src/corridor.ts` loadCorridor(): `globalThis.metroFiles?.[url] ?? url`, DecompressionStream, lazy per chunk, loading progress.
25. `src/city.ts` buildChunk(c,lod): facade UVs in floor/bay units, one Standard material per style (no normal map beyond 150 m), shop band, roofs with parapets/tanks/stair huts (Lambert, vertex colors), mitred road ribbons, triangulated areas, water roughness 0.15, trees. LOD1 = one merged vertex-coloured prism mesh.
26. `src/stream.ts`: LOD0 [s-300,s+700], LOD1 [s-600,s+1500], hysteresis, <= 3 ms/frame queue, dispose; preload at start; FogExp2 ~0.0022, far ~1000, haze matches sky.

## Phase 5: look and life
27. AgX tone mapping (both renderers), retune sun/hemisphere, re-bake; PCF shadows on High only.
28. Facade styles by building kind (residential plaster + balconies/grilles/AC; glass commercial; red brick/concrete government and university; blank signboards, no real brands).
29. `src/landmarks.ts`: ~6 hand-made buildings keyed by OSM id (e.g. Jatiya Sangsad area views, Farmgate, TSC, National Museum, Bangladesh Bank; pick from what is actually beside the line).
30. Traffic: <= 300 instanced buses, cars, CNGs, rickshaws on main roads in LOD0.

- **Proper trees (promised to the user):** replace the Phase 1 blob canopies with real-looking ones: visible trunk and branches, leaf-textured clumps, a few Dhaka species (mango, krishnachura with red flowers, rain tree, coconut/palm), instanced, with a cheap far LOD. Near view only gets the detailed version; check frame time with perf.mjs against the old 3-plane overdraw.

## Phase 6: packaging and attribution
31. package-web.mjs data(): `.gz` -> application/octet-stream; add corridor to files.
32. `public/licenses/openstreetmap.txt` (ODbL), "Map data (c) OpenStreetMap contributors" in Settings and loading screen, README update.
