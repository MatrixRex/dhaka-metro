# Day night cycle

## Decisions (user, 2026-12-18)
- Running clock, about 96 real minutes per day (4 per hour). Settings: start hour, speed, freeze.
- Night scope: sky, sun, moon, fog and reflections, plus lit building windows, station lamps, cab and saloon lights, train headlights, vehicle head/tail lights. Glow, very few real light sources.
- Not in this pass: street lamp light pools, shop signs, headlight beams.
- Remove the WebGPU path first; build the cycle on WebGL 2 only.

## Status
- 2026-12-18 Stage 1 done, uncommitted. WebGL 2 only (`src/renderer.ts`). Tests, build, browser.mjs and loading.mjs pass. The four stills are pixel-identical to the stage0 WebGL stills (previews/). Same draws and triangles. Frame times match within run-to-run noise (2–4 ms on the iGPU).
- 2026-12-18 Stage 2 done, uncommitted. Tests (22), build, browser.mjs and loading.mjs pass; programs and light count stay the same over a full cycle at `timespeed=60`. p95 is under 33 ms; against a fresh stage 1-equivalent build (HEAD `?renderer=webgl`) it is within about 10%, except night cab uncapped on the iGPU (+12%). Single frames of 55-110 ms happen on the iGPU with or without the cycle (once 234 ms, not reproduced).

## Stage 2 decisions (differences from PLAN.md)
- Sky environment only on surfaces that mirror the sky (train steel and roof, glass towers, water, landmark metal and glass) through `reflect()` in `src/nightlight.ts`, intensity 0.35. `scene.environment` on every Standard material cost +2 ms p50 and +5 ms p95 on the iGPU.
- Hemisphere x0.75 applies only to those reflective materials (shader chunk), so everything else matches stage 1 at 15:30 (mean pixel level about 2% brighter; the sun now comes from the west).
- Cab light is 0.3 of the saloon's. Glass towers' windows glow at 0.3 of the others'.
- No station lamp halo meshes (optional in the plan).

## Keyframes by sun elevation (`src/daynight.ts`)
| e | sun/moon | hemi sky/ground, int | fog, density | exposure | zenith/horizon | windows | lamps | cabin |
|---|---|---|---|---|---|---|---|---|
| >=30 | ffe2bc 3.0 | e0efff/b8b2a9 2.33 | d1deeb 1.0 | 1.00 | 4f7fc0/d9dde0 | 0 | 0 | 0 |
| 12 | ffc07c 3.3 | d2e0fa/b0a08e 2.05 | ddd8d2 1.0 | 1.00 | 4f7fc0/d9dde0 | 0 | 0 | 0.1 |
| 4 | ff9c52 2.9 | b6c4e0/9a8676 1.5 | d8bfa3 1.05 | 1.08 | 4a6fa8/eab48a | 0.25 | 0.3 | 0.35 |
| 0 | ff8a4c 0.9 | 8e9cc4/6a5c54 1.25 | b49a90 1.1 | 1.18 | 3a5590/e0906a | 0.5 | 0.6 | 0.6 |
| -4 | 0 | 6776a6/403a37 0.95 | 6a6f86 1.15 | 1.32 | 223a70/9a7f86 | 0.85 | 0.9 | 0.85 |
| -8 | 9fb4ff 0.26 | 42547e/2e2826 0.75 | 343a4c 1.2 | 1.48 | 0f1a38/4a4550 | 1 | 1 | 1 |
| <=-14 | 9fb4ff 0.45 | 364770/2a2422 0.7 | 26252f 1.2 | 1.60 | 070b1a/3a333c | 1 | 1 | 1 |

Panorama weight 1 above 18 degrees, 0.25 at 4, 0 at 0; warmed as the sun gets low. Stars from -6 to -14 degrees.

## Weak points
- Glass towers at night read as a checkerboard of single panes; lit floors would look more like offices.
- Cab wall: blocky sun patches at low sun, and a sawtooth moonlight pattern around 02:00 (thin train walls against the 6 cm shadow texels).
- Night between stations is very dark ahead of the cab (no headlight beam, as decided).
- The panorama turns with the sun's azimuth, about 1 degree a second around noon at 1x.
- Vehicle lamps are tiny at viaduct distance.
- Shadow crawl was only checked from stills, not watched in motion.

## Stills
`previews/hours/<station|between|mirpur>-<hour>-<view>.jpg`, contact sheets `previews/sheet-*.jpg`, perf `previews/stage2.json` and `stage2-night.json`.
