# Sun shadows

## What it does
Cascaded shadows from the sun (or moon). Buildings cast through simple blocks.

## Key files
- [shadows.ts](../../src/shadows.ts): levels, shader patches, cascade fitting, sun aim.
- [shadowproxy.ts](../../src/shadowproxy.ts): footprint blocks, cast/receive flags, depth shader warm-up, shade under the viaduct.
- [casters.ts](../../src/casters.ts): trims instanced casters by cascade reach and picks coarse casters.

## Levels

| Quality | Map sizes | Splits (m) | Redraw every (frames) |
|---|---|---|---|
| Low | 1024, 1024 | 20, 90 | 1, 2 |
| Balanced, Auto | 2048, 1536, 1024 | 12, 50, 180 | 1, 1, 4 |
| High | 2048 ×3 | 12, 60, 300 | 1, 1, 2 |

## Rules and traps
- The sun is directional light 0. Helper lights for extra cascades have intensity 0 and sit on layer 7. Keep that order.
- `patchChunk` rewrites three's shadow chunks and throws if the text no longer matches.
- `PCFShadowMap`, `autoUpdate` off; maps are redrawn on a schedule. Call `invalidate` when casters move or appear.
- Texel snapping is in surveyed coordinates, so the floating origin does not cause crawl. The sun is re-aimed after 0.2° of change; elevation is floored at 8°.
- Under `worldRoot`, Lambert and Standard meshes receive automatically; instanced ones and landmarks also cast. Set `userData.ownShadows` to opt out.
- Building blocks are inset 0.3 m, outer ring only, cells of 600 m, drawn only in the shadow pass (`noSpot`).
- Where texels exceed 4 cm each train car casts as a box.

## Tune
`LEVELS`, blend and softness in `shadows.ts`; block constants in `shadowproxy.ts`.

## Verify
Stills and live driving at 15:30 and 17.8 h; watch for crawl and acne. `node tests/perf.mjs`.

## Limits
Far cascades lag moving things. Blocks follow the train, so a distant free camera sees none. Courtyards are lit. A quality change compiles shaders once. See [shadow notes](../Features/shadows/NOTES.md).
