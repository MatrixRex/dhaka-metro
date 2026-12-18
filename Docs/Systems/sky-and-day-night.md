# Sun, sky, day and night

## What it does
A clock moves the sun over Dhaka (latitude 23.78°, declination 10°: rise about 05:42, set about 18:18). Light, fog, sky, lit windows and lamps follow it. A day is 24 minutes at 1×.

## Key files
- [sun.ts](../../src/sun.ts): sun position. [daynight.ts](../../src/daynight.ts): clock and keyframes.
- [sky.ts](../../src/sky.ts): photographed panorama by day, drawn sky from dusk to dawn, environment light.
- [nightlight.ts](../../src/nightlight.ts): shared `night` uniforms (lamps, windows, lit fraction, interior and station fill).
- [probes.ts](../../src/probes.ts): reflection cubemaps.

## Data flow
`day.advance(dt)` → `day.state.light` → `world.applyLight` → sun and hemisphere, fog and exposure (`post.setLight`), sky, probes, vehicle and tree light, halos, painted surfaces, shadow aim.

## Rules
- Keyframes are by sun elevation (−14, −8, −4, 0, 4, 12, 30 degrees). Below −4° the light is the moon.
- `DAY_FILL` 0.68, `DAY_SUN` 1.2, `INDOOR` 0.8 give day contrast. Set the first two to 1 to remove it.
- Night glow is shader terms (`nightlight.ts`), not lights. Only reflective materials take the sky environment (`reflect()`), for cost.
- Lit-window share follows an occupancy table by hour.
- Exterior reflections: two 192 px cubemaps, one face per refresh, probe layer 7 only, refreshed again when light changes. Interior reflections are baked into `public/materials/interiors*.webp` by `npm run bake` (`scripts/bake.mjs`).

## Tune
Keyframe rows and contrast constants in `daynight.ts`. Start hour and speed: Settings, or `?hour=21.5&timespeed=0` (not saved).

## Verify
`npm test` (sun). Freeze the clock and check 06, 12, 15.5, 17.8, 19 and 22 h, inside and out. Program and light counts must not change during play (`metroPerf()` in the console).

## Limits
The panorama turns with the sun. Glass towers look chequered at night. Seam line visible in some headings. See [day-night notes](../Features/daynight/NOTES.md) (its keyframe table predates the contrast tune and the later headlights and lamps).
