# Sun shadows

Goal: sharp shadows near the camera, shadows out to the street and the far city, on all six cars. Visuals first, optimise later, but keep it scalable.

## Before
One 1024 map covering 31 m either side of car 1, unfiltered below High. Nothing further out had shadows, cars 2-6 had none, texels were 6 cm, and the city, roads and ground never received shadows at all.

## Design (accepted by the user)
- Own cascades, not three's CSM addon: the addon overwrites the `onBeforeCompile` patches and the chunk patch in `src/nightlight.ts`.
- The sun or moon is directional light 0. Further directional lights at zero intensity own the other maps, so three draws them and supplies matrices and biases. The light count only changes with quality.
- Shader chunks are patched once; each patch throws if it does not match. A scene with one shadow-casting light compiles as before.
- Each cascade is fitted to a sphere round its slice of the view, snapped to whole texels in surveyed coordinates, and pulled back far enough for tall casters.
- Slow cascades are cached and redrawn on a stagger, and at once after a rebase, a sun re-aim, a quality change or new geometry.
- Buildings cast through simple blocks extruded from the mapped footprints, separate from the visible meshes.
- PCF on every level.

| Level | Maps | Cascades end at (m) | Redraw every (frames) |
|---|---|---|---|
| Low | 2 x 1024 | 20, 90 | 1, 2 |
| Balanced, Auto | 2048, 1536, 1024 | 12, 50, 180 | 1, 1, 4 |
| High | 3 x 2048 | 12, 60, 300 | 1, 1, 2 |

Out of scope: ambient occlusion, new headlights or station lights, Auto-mode tuning.
