# Architectural glass

`createGlassMaterial()` in `src/glass/material.ts`. A patched `MeshStandardMaterial`: opaque,
so there is nothing to sort. It needs no UVs and no textures of its own. First user: the
landmarks' glazing (`src/landmarks.ts`).

## Inputs

- Position and normal of the geometry (facet normals are found in the shader), vertex
  colours as the tint when `vertexColors` is set.
- `src/env/atmosphere.ts`: the reflection is `envSky()`, so it follows the drawn sky.
- `src/env/noise.ts`: panes' ripple, dirt, rain streaks, the trees in the reflection.
- `src/nightlight.ts`: `night.uWindows` and `night.uLitFraction` for lit rooms.
- The usual lights, shadows and fog of a standard material.

Below the horizon the reflection is made up: two rows of building silhouettes, trees and
street, coloured from the sky's ground and horizon colours, with a few lights at night.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `color`, `vertexColors` | `0x6f8f9c`, `false` | tint of the glass |
| `reflectivity` | 0.14 | reflection head on; grazing angles go to 1 |
| `tint` | 0.5 | how far the tint colours the reflection |
| `roughness` | 0.18 | sharpness of the sun's glint |
| `pane` | `[1.5, 3.2]` | pane size in metres, `null` for none |
| `mullion`, `mullionColor` | 0.07, `0x8a9092` | frame width in metres and its colour |
| `waviness` | 1 | tilt and bow of each pane; 0 is flat |
| `dirt` | 0.3 | film and streaks |
| `interior` | `false` | `{ room: [width, height], depth }` in metres; rooms default to two panes wide |

## Tuning

`material.userData.uniforms` holds the per-material values and can be changed live.
Room brightness is in `glassRoom()` (`day`, `power`), the reflected city in `glassOutside()`.

Preview: `npx vite --port 5203`, then `/tools/glass-preview/index.html`.
Stills: `node tools/glass-preview/verify.mjs` (preview) and `game.mjs` (landmarks in game),
both into `Docs/Features/glass/shots/`.

## Limits

- The reflection holds no real neighbours, only sky and the made-up city.
- Pane lines are measured from the mesh's own origin (from the ground for the landmarks),
  not from wall edges, so a wall can end on a part pane. Lines break at the facet edges of
  curved walls.
- Flat or nearly flat faces (pools, skylights) get no panes and no rooms. Thin upright
  edges of such slabs still do.
- Not transparent: nothing real is seen through it.
- Meant for walls of buildings. The train's and `buildinggen`'s windows are separate.
