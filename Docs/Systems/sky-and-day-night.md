# Sun, sky, day and night

## What it does
A clock moves the sun over Dhaka (latitude 23.78°, declination 10°: rise about 05:42, set about 18:18). Light, fog, sky, lit windows and lamps follow it. At 1× an hour is 4 minutes and a day is 96.

## Key files
- [sun.ts](../../src/sun.ts): sun position. [daynight.ts](../../src/daynight.ts): clock and keyframes.
- [sky.ts](../../src/sky.ts): the sky dome (sun disc, moon and stars over `envSky`) and the environment light.
- [env/atmosphere.ts](../../src/env/atmosphere.ts): sky colours and clouds; `envSky(dir)` for anything that reflects the sky; the rounded-billow map for cumulus (`uCloudMap`), made in code. [env/noise.ts](../../src/env/noise.ts): the tiling noise the clouds are made of.
- [agx.ts](../../src/agx.ts): `skyClear` (the gradient), `skyCity` (far skyline and treeline), `skyLand` (ground past the far plane) and the fog, patched into three's fog chunks.
- [nightlight.ts](../../src/nightlight.ts): shared `night` uniforms (lamps, windows, lit fraction, interior and station fill).
- [probes.ts](../../src/probes.ts): reflection cubemaps.

## Data flow
`day.advance(dt)` → `day.state.light` → `world.applyLight` → sun and hemisphere, exposure, sky and fog (`setAtmosphere`), bloom and grade (`post.setLight`), probes, vehicle and tree light, halos, painted surfaces, shadow aim.

## Rules
- Keyframes are by sun elevation (−14, −8, −4, 0, 4, 12, 30 degrees). Below −4° the light is the moon.
- `DAY_FILL` 0.68, `DAY_SUN` 1.2, `INDOOR` 0.8 give day contrast. Set the first two to 1 to remove it.
- Night glow is shader terms (`nightlight.ts`), not lights. Only reflective materials take the sky environment (`reflect()`), for cost.
- Lit-window share follows an occupancy table by hour.
- The far skyline is fixed to the compass, at most 2 degrees high, with lamps after dusk. The ground pattern beyond the far plane is anchored to the world. A fully fogged surface draws the same as the dome, so there is no seam: keep the two calls alike.
- Fog thins as the camera rises (`fogThickness`).
- Nothing on the dome turns with the sun but the sun. Clouds drift with `uTime` only; stars are fixed.
- The sky is fully procedural. `public/sky.webp` is no longer loaded.
- A material that uses `ATMOSPHERE_GLSL` needs only `Object.assign(shader.uniforms, atmosphere)`.
- Fog takes the clear sky's colour in the direction looked (warm towards a low sun, bluer in the middle distance), is thicker near the ground, and is full by 98% of the camera's far plane. A `ShaderMaterial` gets it with `fog: true`, a copy of `UniformsLib.fog` and the `fog_*` includes. `fog.color` is only the horizon colour away from the sun.
- Exterior reflections: two 192 px cubemaps, one face per refresh, probe layer 7 only, refreshed again when light changes. Interior reflections are baked into `public/materials/interiors*.webp` by `npm run bake` (`scripts/bake.mjs`).

## Tune
Cloud cover: `atmosphere.uCloudCover` (0 clear, 1 overcast, default 0.42). Cloud and twilight colours: top of `env/atmosphere.ts`; fog height and ground: `agx.ts`. Keyframe rows (`fog`, `horizon` and `zenith` are the sky's colours) and contrast constants in `daynight.ts`. Start hour and speed: Settings, or `?hour=21.5&timespeed=0` (not saved).

## Verify
`npm test` (sun). Freeze the clock and check 06, 12, 15.5, 17.8, 19 and 22 h, inside and out. Program and light counts must not change during play (`metroPerf()` in the console).

## Limits
Clouds cast no shadows. The environment light's clouds move only when the clock does. The bloom pass estimates fog without the height term. Glass towers look chequered at night. See [day-night notes](../Features/daynight/NOTES.md) (its keyframe table predates the contrast tune and the later headlights and lamps).
