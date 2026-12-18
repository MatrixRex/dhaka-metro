# Post-processing and colour

## Chain
`ScenePass` (own MSAA half-float target and float depth) → N8AO → motion blur → glare → bloom, AgX tone map, grade LUT, vignette → SMAA (High only).

## Key files
[post.ts](../../src/post.ts), [scenepass.ts](../../src/scenepass.ts), [agx.ts](../../src/agx.ts), `motionblur.ts`, `glare.ts`, `grade.ts`.

## Levels
| Quality | MSAA | AO | Blur samples | Bloom |
|---|---|---|---|---|
| Low | 2 | none | 8 | 5 |
| Balanced, Auto | 4 | half res | 12 | 7 |
| High | 4 | full | 20 | 8, plus SMAA |

Motion blur setting is Off, Low or High, saved; default Off on Low quality or reduced motion. It only applies when riding, fading in from 6 to 70 km/h. Bloom threshold and strength change from day to night.

## Rules and traps
- `renderer.toneMapping` is `NoToneMapping`; the chain tone maps. `toneMapped: false` does **not** keep colours. Use `displayReferred` (screens, signs) or `agxInverse` (fog and other colours).
- To make something bloom, make it brighter than white: `post.lamp(material, day, night)`.
- Alpha above 1 is reserved: the train writes alpha 2 to stay sharp under motion blur. New opaque materials must not exceed 1. New train materials go through `post.dressTrain`; ones shared with the world are passed as `shared`.
- The composer must not be multisampled; `ScenePass` owns MSAA.
- See-through materials blend in linear light and may need their strength changed.
- Compile shaders through `post.compile()`, so they target the right buffer.
- Glare streaks come from the sun, train lamps, station fittings and registered emitters.

## Tune
Level table and bloom and blur constants in `post.ts`; LUTs in `grade.ts`.

## Verify
Day, dusk and night, with motion blur on, inside and out, each quality level. GPU cost table in [post notes](../Features/post/NOTES.md).

## Limits
No auto exposure. No blur on the free camera. A lamp just off screen may show a faint streak. A harmless X3595 warning from `n8ao` on Windows. See [plan](../Features/post/PLAN.md).
