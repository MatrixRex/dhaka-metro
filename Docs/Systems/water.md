# Water

Rivers, lakes and ponds: `createWaterMaterial()` in `src/water/material.ts`, used by
`src/city.ts`. A patched `MeshLambertMaterial`, so shadows, hemisphere light and fog come from
three.js. It writes no depth and is drawn at render order 3, like the other flat layers.

## Inputs
- `atmosphere` uniforms (`src/env/atmosphere.ts`): `envSky(dir)` is what is reflected;
  sun and moon directions, sun colour, daylight, `uTime`, `uOrigin`.
- The shared noise map (`src/env/noise.ts`). No other textures.
- `receiveShadow` on the mesh (set in `src/city.ts`).

## Options
| Option | Default | Meaning |
|---|---|---|
| `color` | `#4d5640` | colour of the silty water (also `material.color`) |
| `wind` | `1` | 0 mirror, 2 choppy; at run time `material.userData.wind.value` |

## How it looks the way it does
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

Preview: `npx vite --port 5202`, open `/tools/water-preview/`; stills with
`node tools/water-preview/verify.mjs` (saved to `Docs/Features/water/shots/`).

## Limits
- Reflects the sky only: no buildings, piers, banks or city lamps.
- No depth or shore effects: the edge is the map polygon, hard.
- Flat geometry; waves exist only in the shading. Wind direction is fixed.
- If `envSky` gains a sun disc, the reflection will add it on top of the glint.
