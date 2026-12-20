# Quality settings, builds and testing

## Quality
Auto, Low, Balanced, High. Saved as `dhaka-metro.quality`; other keys are `.route`, `.time`, `.blur`.

| | Auto | Low | Balanced | High |
|---|---|---|---|---|
| Render scale | adapts, 0.56 up | 0.67 | 0.85 | 1 |

Pixel ratio is capped (1.25 Low, else 1.65) and at 3.1 MP. Low also halves traffic and drops near buildings and near trees. Shadows, lights and post have their own tables in their notes. Real lights can only go up at the next load.

## Build
- Node 22.13+. `npm ci`, `npm run dev`, `npm test`, `npm run build` (type check, Vite, then `package-web.mjs`).
- Output: `dist/` for static hosting and `Dhaka Metro.html`, one file that runs from `file://`.
- Assets must load through `assetUrl()` with relative paths. `package-web.mjs` inlines the sky, `route/corridor.bin.gz`, `route/roads.bin.gz`, and recursively walks `dist/materials`, `vehicles`, `trees`, `buildings` (including `materials/road/` and `materials/road/props/`).
- `npm run bake` after changing train geometry, interior materials or probe positions.
- `vite.config.ts`: relative base, ES2022.

## Testing

| Command | Checks | Notes |
|---|---|---|
| `npm test` | sim, route, corridor, auto, sun, placement, scenery | pure logic, no browser |
| `node tests/browser.mjs` | boots in Chrome, views | overwrites `Docs/Features/drive/previews` |
| `node tests/camera.mjs [url]` | frame gaps on camera change | |
| `node tests/drive-check.mjs` | long practice playthrough | |
| `node tests/loading.mjs`, `startup.mjs`, `render.mjs` | load failure and retry, startup, render | |
| `node tests/perf.mjs [out.json] [stills]` | frame times, draws, triangles | needs a build; `PERF_HOUR`, `PERF_DIST`, `PERF_FROM`; default output `Docs/Features/full-line/perf.json` |

In the game, `?perf` shows frame, CPU, draw and triangle figures; `metroPerf()` also reports shader program and light counts, which must stay steady during play.

## Traps
- Perf varies with machine load; compare before and after back to back.
- A parked game redraws nothing, so force redraws when timing.
- Previews under `Docs/Features/*/previews` are gitignored.

## Limits
Integrated GPU and video memory have not been measured with the current content. Load time is allowed to be slow: the user treats this as a game, not a web page.
