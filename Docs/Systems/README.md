# How the game works

Notes on each system, for the user and for future agents. Written against the committed code, December 2026. When code and these notes disagree, the code is right: fix the note.

| System | File |
|---|---|
| Frame loop, world, streaming, floating origin | [game-loop-and-streaming.md](game-loop-and-streaming.md) |
| Train, controls, scoring, autopilot, cameras | [train-and-driving.md](train-and-driving.md) |
| City buildings and landmarks | [buildings.md](buildings.md) |
| Trees | [trees.md](trees.md) |
| Boundary walls (map layer, generator, overlays) | [walls.md](walls.md) |
| Road vehicles and traffic | [vehicles-and-traffic.md](vehicles-and-traffic.md) |
| Sun, sky, day and night, reflections | [sky-and-day-night.md](sky-and-day-night.md) |
| Sun shadows | [shadows.md](shadows.md) |
| Real lights, street lamps, painted light | [lights-and-street-lamps.md](lights-and-street-lamps.md) |
| Post-processing and colour rules | [post-processing.md](post-processing.md) |
| Stations, viaduct, scenery | [stations-and-scenery.md](stations-and-scenery.md) |
| Quality settings, builds, testing | [quality-build-and-testing.md](quality-build-and-testing.md) |

History and reasons are in the notes under [Docs/Features](../Features). Some of those describe earlier states (WebGPU, "not committed", no headlights); these files describe what the code does now.

## Rules that apply everywhere

- Renderer is Three.js r182 on WebGL 2 only.
- Surveyed coordinates are metres: x east, z south. Scenery lives under `worldRoot`, whose origin follows the train.
- Do not add, remove or hide a light during play, or change its `castShadow`. Set intensity to 0.
- Nothing in the scene is tone mapped by its material. Exact colours go through `displayReferred` or `agxInverse`.
- Several shader chunks are patched or pasted (`shadows.ts`, `spotless.ts`, `nightlight.ts`, `post.ts`). Recheck them after upgrading three.

## Not covered

Kits that have a preview but are not placed in the game (roads and viaduct kits, [foot overbridges](../Features/overbridge/NOTES.md)) are left out.
