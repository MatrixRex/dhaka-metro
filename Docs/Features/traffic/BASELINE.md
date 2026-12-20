# Traffic overhaul: performance baseline (before)

Measured 2026-12-20 on a frozen snapshot of branch `roads`, `?roads=new`, Vite dev server (not a production build).

## Setup

- GPU: NVIDIA GeForce GTX 1080 Ti (ANGLE D3D11, WebGL 2)
- Browser: Chrome 159, headed, driven by Playwright, fresh profile
- Viewport: 1920x1080, device pixel ratio 1
- Quality: Auto (render scale shown per sample)
- Camera: `__dev.teleportChainage(c)` (free camera, 16 m high, 30 m behind the chainage), `__dev.setHour(h)` with the clock frozen
- Each sample: 30 s settle, `metroPerf(true)`, 12 s of recording (about 900 frames), `metroPerf()`
- Vehicle LOD counts: `world.lodDebugStats()` read once at the end of each sample, debug tint off

## Results

Draws and triangles are per frame, for the whole scene (not traffic alone). Times are in ms.

| Chainage | Hour | Draws p50 / max | Triangles p50 / max | CPU p50 / p95 | Frame p50 / p95 / max | Scale | Vehicles near / mid / far |
|---|---|---|---|---|---|---|---|
| 6900 | 15.5 | 289 / 334 | 2,757,773 / 3,075,294 | 5.4 / 8.7 | 13.3 / 13.6 / 14.2 | 1.00 | 0 / 4 / 51 |
| 12930 | 15.5 | 318 / 388 | 2,681,464 / 3,207,554 | 7.3 / 9.1 | 13.3 / 13.7 / 14.9 | 1.00 | 0 / 8 / 53 |
| 15380 | 15.5 | 369 / 436 | 3,041,002 / 3,625,547 | 8.4 / 14.5 | 13.4 / 15.3 / 52.8 | 1.00 | 0 / 8 / 33 |
| 6900 | 22 | 300 / 352 | 2,946,226 / 3,311,935 | 7.3 / 12.7 | 13.3 / 13.7 / 19.2 | 0.99 | 0 / 4 / 61 |
| 12930 | 22 | 317 / 388 | 2,484,526 / 2,997,790 | 7.7 / 14.7 | 13.4 / 15.3 / 20.7 | 0.99 | 0 / 4 / 66 |
| 15380 | 22 | 369 / 441 | 3,029,102 / 3,661,579 | 8.0 / 9.9 | 13.3 / 13.6 / 14.6 | 0.99 | 2 / 6 / 29 |

No page errors. Shader programs 103-104, lights 10 in every sample.

## Caveats

- **Timings are noisy.** Other agents were using the CPU on this machine. Compare CPU times only roughly; one run per sample.
- **Frame time is vsync-capped** at about 13.3 ms (75 Hz), so it only shows regressions that miss a refresh. Use CPU time, draws and triangles to compare.
- Vehicle counts are a single snapshot of moving traffic and will differ between runs.
- The camera is above the track; at some points station roofs hide much of the road (seen in the 6900 night and 15380 day screenshots), so these views are not a close-up stress test of traffic.
- The autopilot train keeps running during sampling, as in normal play.
- To compare after the overhaul, repeat with the same GPU, viewport, quality and refresh rate.

## Reproducing from a snapshot

With `node_modules` as a junction, Vite needs `resolve.preserveSymlinks: true`, otherwise the fonts are served as HTML and startup fails at "Loading station lettering".
