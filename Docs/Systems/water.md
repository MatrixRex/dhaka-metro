# Water

Rivers, lakes and ponds: `createWaterMaterial()` in `src/water/material.ts`, used by
`src/city.ts`. A patched `MeshLambertMaterial`, so shadows, hemisphere light and fog come from
three.js. It writes no depth and is drawn at render order 3, like the other flat layers.

## Inputs
- `atmosphere` uniforms (`src/env/atmosphere.ts`): `envSky(dir)` is what is reflected;
  sun and moon directions, sun colour, daylight, `uTime`, `uOrigin`.
- The shared noise map (`src/env/noise.ts`). No image textures.
- The shore map (`src/water/shore.ts`): distance to the nearest shore, baked at load from the
  water polygons (4 m cells, about 7 MB and 0.1 s for the whole map).
- `receiveShadow` on the mesh (set in `src/city.ts`).

## Options
| Option | Default | Meaning |
|---|---|---|
| `color` | `#4d5640` | colour of the silty water (also `material.color`) |
| `wind` | `1` | 0 mirror, 2 choppy; at run time `material.userData.wind.value` |
| `shore` | none | from `buildShore()`; without it the water is open and level |
| `sunk` | `1.5` | metres the surface seems to lie below the ground |

## How it looks the way it does
- The mesh is level with the ground, but the eye's ray is followed `sunk` metres further
  down. Where it meets the shore first, the bank is drawn: wet mud, earth, then weeds.
- Shallows are lighter and browner, with a line of scum at the water's edge.
- The reflected ray is followed out to the shore, so banks and growth darken the water
  along far edges.
- A strip of earth, 7 m wide, fades from each shore into the ground (one mesh, built from
  the same edges; drawn at render order 4).
- Three ripple layers (noise tiles of 19, 67 and 263 m) drift with the wind, crests drawn out
  across it. Each fades as its waves reach pixel size and adds to the roughness instead.
- Broad patches (hundreds of metres) alternate slicks and ruffled water; silt colour drifts.
- Sun and moon glints are a GGX lobe, so they stretch towards the viewer at low angles.

## Tune (in `material.ts`)
| What | Where |
|---|---|
| Ripple strength per layer | `steep` |
| Fade distances (metres per pixel) | `keep` |
| Glossiness | `rough` |
| Patch contrast | `ruffle` |
| Glint brightness and cap | `0.55, 6.0` (sun), `0.6, 5.0` (moon) |

In the game: `node tools/water-preview/game.mjs` (dev server on 5173).

Preview: `npx vite --port 5202`, open `/tools/water-preview/`; stills with
`node tools/water-preview/verify.mjs` (saved to `Docs/Features/water/shots/`).

## Limits
- Reflects the sky only: no buildings, piers, banks or city lamps.
- Depth and banks are drawn, not built: nothing can stand on the bank or cast a shadow from it.
  The waterline still follows the straight edges of the map polygon.
- Reflected growth along banks is made up; it does not match the trees that are placed.
- Flat geometry; waves exist only in the shading. Wind direction is fixed.
- If `envSky` gains a sun disc, the reflection will add it on top of the glint.
