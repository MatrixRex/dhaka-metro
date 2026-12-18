# Sun shadows: notes

## Status
2026-12-18. Merged into the main checkout with stages 0-2 and checked from stills. `npm test` (25), `npm run build` and `tests/browser.mjs` pass; no shader or GL errors. Timings after the merge are in `perf-merged-*.json`.

## Where it lives
- `src/shadows.ts`: levels, shader patches, cascade fitting and caching, sun aim.
- `src/shadowproxy.ts`: building blocks, cast/receive flags for streamed scenery, depth shader warm-up, shade under the viaduct.
- `src/world.ts`: only wires the two in.

## How it behaves
- `getSunShadow()` takes the finest cascade holding the point and blends to the next over the outer 14% of its map. All shadows fade out at the last split (view depth).
- The last light carries that distance in `shadow.intensity`. Cascade lookups pass intensity 1.
- Blocks are drawn only in the shadow passes (their group is hidden while the colour pass collects objects). Faces turned to the sun are culled there, so they cannot cause acne on the visible walls and roofs.
- Blocks stand 0.3 m inside the footprint, use the outer ring only (courtyards are lit) and are chunked in 100 m cells.
- Under `worldRoot`, every Lambert or Standard mesh receives; every instanced one, and the landmarks, also cast.
- Maps are created and cleared as soon as they are sized; the reflection probes draw before the first shadow pass.

## Cost (stills viewpoints, Balanced, not timed)
| View | Draws before/after | Triangles before/after |
|---|---|---|
| Karwan Bazar platform | 188 / 335 | 653k / 1142k |
| Between stations, tracking view | 205 / 259 | 739k / 1037k |

Programs at load went from 44 to 62, mostly small depth variants compiled up front. During play one more appears (the sky background, as before). Lights: 4 at every level.

## Merged with the new vehicles and trees
- Instanced casters are written nearest first, and each cascade draws only those within its reach (`src/casters.ts`, `userData.reach` set in `shadows.ts`). Trees and vehicles use this; far tree billboards do not cast.
- Trees set their own cast and receive flags (`userData.ownShadows`), so the streamed-scenery rule leaves them alone.
- Where a cascade's texels are over 4 cm, each train car casts as one box instead of its many parts.
- Building proxy cells are 600 m, to save draws. Proxies are as tall as the generated roofs.
- The vehicle contact patch fades to about a third by day under vehicles that cast (LOD 0 and 1). LOD 2 keeps the full patch.
- The tree billboard bake already had its own shadow bias (`kits.ts`); nothing changed.

## Day contrast
`src/daynight.ts`: `DAY_FILL = 0.68` (sky fill), `DAY_SUN = 1.2`, `INDOOR = 0.8` (lost fill handed back inside the train). They ease in from sun elevation 0 to 14 degrees, so night is unchanged. Set both of the first two to 1 to switch it off.

## Still to do
- Nothing from the integration. The new buildings receive only; the proxies cast.

## Weak points
- Edge crawl was judged from stills and a few frames at speed, not watched live.
- Cached cascades lag moving things: on Balanced, beyond 50 m they update at a quarter of the frame rate; on Low, beyond 20 m at half.
- Blocks follow the train, so a free camera flown far away sees none.
- A quality change compiles new shaders (a one-off hitch).

## Previews
`previews/` (gitignored): `fill-compare-15.5.jpg`, `-17.8`, `-22` compare the day contrast tune (both sides have cascades); `after-15.5-train-*.jpg` show the box casters from afar.
