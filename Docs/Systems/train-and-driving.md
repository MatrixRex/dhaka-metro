# Train and driving

## What it does
Six 20 m cars driven with one power/brake controller, a reverser and doors, scored per stop. Keys are listed in the [root README](../../README.md).

## Key files
- [sim.ts](../../src/sim.ts): physics and rules. No three.js, tested alone.
- [service.ts](../../src/service.ts): stop scoring. [timetable.ts](../../src/timetable.ts): reference driver and leg targets.
- [auto.ts](../../src/auto.ts): autopilot and the northbound train.
- [train.ts](../../src/train.ts), `consist.ts`, `shell.ts`, `cab.ts`, `saloon.ts`: original geometry. `consist.ts` regroups it into cars sharing instanced parts.
- [audio.ts](../../src/audio.ts): synthesised sound. [mapview.ts](../../src/mapview.ts): minimap and line map. [flycam.ts](../../src/flycam.ts): free camera.

## Data flow
Keys and buttons call `Sim` methods → `sim.step(dt)` → `service.step` reads the sim → `world.draw` places the train from `sim.position` → HUD refreshes about every 65 ms.

## Rules
- Constants in `sim.ts`: doors 2.2 s, dwell 5 s, stop tolerance 6 m, train length 120 m, brake step 0.15, jerk 0.8.
- A speed limit holds until the tail clears it. Reverse is limited to 15.
- Train local frame: front at (0,0,0) on rail top, nose to -Z, cars toward +Z, right side +X.
- The running tracks are 4.3 m apart and spread to 14.18 m through an island station; `return-track.ts` gives each track its own frame and distance, and chainage stays that of the surveyed line. The northbound train runs reversed and stops 120 m short of the southbound mark.
- At an island the doors, the cab platform camera and the exterior view use the other side (`platformSide` in `stationsite.ts`); the side only changes while the doors are shut. Each direction has its own speed limits (`limitsNorth` in the route data).
- Manual input switches the autopilot off. Under manual control the sim pauses while the free camera is open.
- Views: 0 exterior, 1 cab (fov 64), 2 roof, 3 passenger (fov 73).
- Speed feel (`src/ridefeel.ts`): shake and rail-joint thumps from position and speed, matching the joint knock in `audio.ts`; the exterior view also widens its lens (46 to 62) with speed. Off under reduced motion.

## Tune
Constants at the top of `sim.ts`; scoring in `service.ts`; speed limits come with the route data.

## Verify
`npm test` (sim, route, auto), `node tests/drive-check.mjs` (long practice run). After changing train geometry or interior materials, `npm run bake` ([sky-and-day-night.md](sky-and-day-night.md)).

## Limits
Game timings, braking aid and scoring are design choices. Platform figures are static. See [drive notes](../Features/drive/NOTES.md) and [sources](../Features/drive/refs/SOURCES.md).
