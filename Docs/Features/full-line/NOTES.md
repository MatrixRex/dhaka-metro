# Full MRT Line 6

## User request (2026-12-16)
- Game is too slow, has barely any content, graphics are barebones.
- Cover the full MRT Line 6, with real buildings close to the line, keeping real map accuracy.

## Existing
- TypeScript + Three.js 0.182 (WebGPU, WebGL2 fallback) + Vite. Straight track, 3 stations, procedural city.
- `npm test` 9/9 and tsc pass. No git commits yet (nothing to roll back to).
- Ships as static web build and single standalone HTML.

## Defaults assumed (not yet confirmed by user)
- Map data: OpenStreetMap (free, ODbL attribution), preprocessed offline into static files. No runtime API keys.
- "Slow" = frame rate.
- Passenger line ends at Motijheel (Kamalapur still under construction); 400 m stub.
- Building heights: OSM levels + heuristic. Corridor 300 m either side. Southbound only for now.
- Start/end station selection; keep standalone HTML.

## Progress
- Plan in PLAN.md. Pre-upgrade snapshot: git ref `refs/snapshots/pre-upgrade` (tree, no commit).
- Phase 1: done. Numbers in perf-baseline.json / perf.json, stills in previews/.
  - Frame time improved only slightly; draws unchanged (~328), WebGPU is CPU-bound (~10 ms on the iGPU, budget 6 ms).
  - Default adapter here is the AMD iGPU; the RTX 3060 is used only with --force-high-performance-gpu.
  - perf p95 varies by about 10 ms between identical runs; rerun before trusting small differences.
  - Open: smooth icosahedron canopies look plainer than the old foliage.
- Phase 2: done. `node scripts/osm/fetch.mjs`, then `node scripts/osm/build.mjs --check`. Stills previews/phase2-*.jpg; perf.json now holds Phase 2 numbers.
  - Plan chainages were measured on a mean-radius sphere (0.4% long). Build uses WGS84; --check and route.test scale the plan figures (all within 8 m).
  - Reference driver (src/timetable.ts) also brakes ahead of lower limits.
  - Default route is Full line.
  - Set route stalls about 2 s on WebGPU (0.2 s WebGL); a 60 s drive on the iGPU had 5 frames over 50 ms (worst 61 ms) on WebGPU, none on WebGL.
  - Straight rendering reaches z = -19 km; watch for float jitter until Phase 3 rebases.
  - README still describes three stations (Phase 6).
- Phase 3: done. Stills previews/phase3-*.jpg; perf.json now holds Phase 3 numbers.
  - New: src/consist.ts (train regrouped into 6 cars), src/guideway.ts (viaduct and `bend()`, straight layout coords to route), src/merge.ts.
  - Draws about 315 -> 200 (cab 128). WebGPU CPU p50 8-10 -> 4-6 ms on the iGPU (vsync). WebGL frame p50 driving exterior went 8.6-10.1 -> 10.8 ms: every rewritten instance buffer costs GL time, so cars share one matrix buffer per car set.
  - Deviations from PLAN: parts identical across cars are one InstancedMesh per car set and finish (merging per car alone would not reach the draw target); untextured paints are collapsed into a few finishes, so roughness/metalness differ slightly; sleepers, fasteners and city are merged, not instanced (each new InstancedMesh cost a WebGPU shader build); stations are bent along the track, because a straight platform clips the train at Shahbagh, Uttara South and Secretariat.
  - Set route: 2.4 s -> about 0.4 s. The cause was a WebGPU node-shader build per new InstancedMesh. The rest is geometry merging.
  - The procedural city is only bent and cleared off the line (placeholder until Phase 4); buildings can overlap inside tight curves.
  - To shoot stills at a chainage, temporarily expose `sim` from main.ts in a scratch build and set `sim.position`.
  - Perf runs on this machine vary with background load; compare before and after back to back.

## Status (2026-12-16)
- Phases 1-3 done and verified (tests 14/14, tsc). PAUSED by user until they say so.
- Next: map view, then Phases 4-6 (PLAN.md).
- To check: ~74 m radius curve at 12.45-12.6 km (planner estimated 170+ m) may be a spline/data artefact; map accuracy matters.
