# Editable metro infrastructure: notes

## Request (user, 2026-12-26)
Make the whole metro infrastructure editable in the World Editor, with 3D following the edits.

- **Line:** points, like the road system, evaluated as a **B-spline**. Cutting the control line adds points that shape the final curve.
- **Spans:** mark the stretch between two points to use a different pillar kind. The spline carries: pillar type, pillar spacing, overhead catenary spacing, catenary type.
- **Stations:** move and rotate as a whole; set entry/exit points; entry/exit type per point (single stair, double stair, lift, "elevator"/escalator, ...); distance of stairs from the main station; station length; bend following the track spline (not all stations are straight); custom approach/exit per station (e.g. Agargaon, Tejgaon).
- **2D:** all of it visible in the map, in its own layers.
- **Bug:** there are 4 pillars under a station; reality has **3** (reference photo: Agargaon, street view looking along the road: left column, middle column beside the service room, right column).
  Photo: `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-8d069965-2b70-4c48-b5cc-f97fde45d3bd.png`

## Delivery order (user)
1. **Plan**, then a **demo editor** the user can check visually, before the real feature is built.

## Constraints
- Demo and previews live in the Studio Workbench (`tools/studio/`), no standalone HTML (AGENTS.md).
- Drawn road centre lines are the truth; metro pillars move to the median.
- No one-off "clean-up" buttons; data conversion is done on the files.
- The working tree has uncommitted road-editing work; don't disturb it.

## Decisions after the demo (user, 2026-12-26)
- Demo "looks good".
- Curve: **cubic**.
- Conversion may lose accuracy (about 0.5 m).
- A cut tightening a nearby bend is fine.
- Viaduct sections: keep only those that differ from the automatic choice.
- Pillar spacing must not "step": the chosen value is used exactly.
- All three support types (pier, portal, heavy) must be selectable.
- Portal frames: each of the two legs' distance adjustable on its own.

## Open
- In the demo's 2D close-ups, what looks like the real viaduct in the imagery sits about 15-20 m west of the surveyed line. Unconfirmed; check before conversion (P2).

## Go-ahead for the real build (user, 2026-12-26)
- Demo approved ("all good"): merge it into the World Map.
- **No station rotate** (the spline sets direction). Applies to PLAN.md sections A, C, E.
- Build order: P1+P2, then P3, P4, P5, P6, P7 (PLAN.md F). P8 (custom approaches, island station) comes after, not part of this run.
- Demo features PLAN.md predates, to carry over: cubic curve; exact pillar/mast spacing (pieces.ts); heavy support; per-leg portal distance (`legsAt`), draggable in 2D and 3D.

## Heavy pillar look (user, 2026-12-26)
A heavy pillar comes with a **haunched girder**: deck deepens into the pier with a curved (parabolic) soffit and rises between piers, pier top flush with it (the kit's transition + bridge pieces). Not a thicker block under flat girders. Reference (Bijoy Sarani):
`C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-a3415893-13c6-4c8c-b4a1-7249a3421bc3.png`

## Pillars are set one by one (user, 2026-12-26; overrides per-span automatic pillar types in PLAN.md)
- Every pillar is a selectable object with its **own type** (pier, portal, heavy, **L**) and its own distances. Nothing picks or swaps a type automatically: no fallback to portal, only warnings.
- Span attributes: spacing only lays the pillar positions (and a default type for new ones); catenary stays on the span.
- Data: a pillar is its own feature (layer `metro-pillars`: id, span, distance along the span, type, distances). Changing a span's spacing re-lays that span's pillars, keeping the types in order.
- Conversion writes one pillar per pillar standing today, with today's type, so nothing changes until the user edits.
- **L pillar:** one column at one side of the deck with a cantilever arm under it; column on either side, its distance from the line centre settable and draggable like a portal leg. Reference:
  `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-8e850db3-2f5d-4ef3-ad46-b1c4bcf69c26.png`

## Commits (user, 2026-12-26)
Make incremental commits (no push). After P3: split into the user's road work, the demo + kit, the line conversion (P1+P2), and P3. Then one commit per finished phase.

## P3 built
- The viaduct is planned from `metro-pillars` and `metro-spans` (`src/metro/plan-input.ts`, baked to `src/metro/pillars.data.ts`). The viaduct sections layer, its M tool, data file and scripts are gone.
- Editing: `src/metro/edit.ts` and `tools/studio/worldmap/metro-edit.ts`, `metro-handles.ts`; check `tools/studio/verify-viaduct3d.mjs`.
- Changing a span's default pillar type affects new pillars only. A re-laid pillar keeps its span even if it lands past the span's end.
- Chainages of pillars follow from the control points (`along` is from the span's start), so P4 moves pillars with the line.

## 2026-12-27
- Solo mode for Edit groups; 2D must show deck width, platforms, catenary masts like the demo.
- Drags must be realtime: only the track (and dragged item) updates live, the rest follows async.
- P8 approved to plan: Uttara North and Agargaon are island-platform stations (tracks split around). Plan first, then show in the demo.

## Special track layouts (2026-12-27)
User: "next we need to make this, a 2-3 split rail ... for now just make the track support these special types." Uttara North is NOT a plain island: split (island) type plus two more single rails, one on each side; how those two run inside the station is not known yet.
- Agargaon 3-track section south of the station, user's red annotation: `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-e4958530-96d0-4b47-95f7-4adff22a3326.png` (clean: `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-78e40b22-9f2c-4a66-b314-b7e042359000.png`). Middle third track between the running lines, crossovers near the station end, two tracks again further south.
- Uttara North, south approach (fan of tracks on a curve): `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-711bfa0a-8466-442c-97d2-80f9321f8b6d.png`
- Uttara North, north exit (4 tracks, crossovers, wide deck): `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-97231b45-0f79-4e75-8a84-6a462eace1d3.png`

## Special tracks built in the demo (2026-12-27)
- Plan: `TRACKS-PLAN.md`. Checks: `npm test`, `node tools/viaduct-preview/crossovercheck.mjs`, `node tools/studio/verify-metro-tracks.mjs`.
- The line data's station `at` is the station's centre, not the stop mark: the satellite roofs of Agargaon and Uttara North are centred on it. The demo uses Agargaon 10394.2 and Uttara North 0 (the plan said 60 m less).
- Uttara North's south fan is joined again by 280 m, on the curve, as the satellite shows; the demo warns about turnouts on a curve there.
- The surveyed line runs about 25 to 35 m east of the real tracks and roof at Uttara North. The line data was not changed.
- Not done: station boxes do not widen for extra tracks; there is no control for a portal's middle legs.

## For later station work (2026-12-27, not to be built now)
- Station width: Uttara North is 35 m; every other station, Agargaon included, is 25 m. Measured from one span to the other (the structure), not the roof edges.

## Uttara North station in the kit (2026-12-27)
Studio, Stations adapter: pick the station "Uttara North". Code: `src/stationgen/uttara.ts`. Reference photos:
- A, station end from above: `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-be7a0db1-a1cc-49d4-9b69-edadd8a676c2.jpg`
- B, road side: `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-758760f8-102d-4021-8fdb-f2b7e91aa017.jpg`
- C, concourse close up: `C:\Users\matra\.t3\userdata\attachments\6ad82928-6048-4d0d-944b-442d693cc6c8-9113d7f3-867e-4f01-810b-8d5d659c6180.jpg`
- Outer tracks are **service lines** (user, 2026-12-27): passengers board on the inner edges only. On each side a wall (tiled base, glazed band) parts the boarding platform from a walkway strip with the roof columns, then a railing, the service track, a ledge and the parapet. Platform photo (Feb 2026, supersedes Dec 2024): a5306690-1e2b-4b49-961b-33c3f9d0bad2.png in the same attachments folder.
- The viaduct girder and the station girder share one outer face (GIRDER_FACE in uttara.ts); change them together. The end bays of the concourse wall have no windows.
- Roof (user, 2026-12-27): no posts along the eaves; round painted columns on every frame line with cantilever arms, lattice over the middle only, lamp gantry over the walkway strip. Smooth paint and ribbed soffit are station shader parts coated/soffit, used by this variant only.
- Assumed, not seen: where the doorways through the platform wall are (z = +-3.81 and +-49.56); outer tracks at +-13.5 m (UTTARA.outer; slider in the panel, 12.2 to 14.5). The demo track preset has +-11.3 m.
- In the game and the World Map since phase 3 (`model: "uttara"` in `mapdata/metro-stations.json`).

## Line height and the Diabari depot (2026-12-27)
User: the line comes down to the ground at the Diabari depot; the map did not load there. Screenshot shows the descent between the viaduct north of Uttara North and the depot entrance.
- Imagery is served over the depot (`EXTRA_AREAS`, `src/worldmap/tiles.ts`). The vector map data there is not there to fetch (frozen); it is drawn by hand.
- Height is per control point (`h`), cubic B-spline; under 7 m a solid ramp, no pillars. Stations stay at 14 m and the game's train stays level (not built).
- The real line's turn into the depot is not in the data: the user draws it (Extend the line).

## Putting the station work into the game (2026-12-27, not done)
User: "studio is about edit time performance. and game is about runtime performance. so both optimization should be different target."
- Do not carry Studio's `copies: true` instancing into the game as it is: about 57 draw calls a station (17 merged) and each set of copies spans the whole station, so culling is lost. It was done for edit time and memory.
- Game: keep merged meshes, bend once at load, split long stations into sections for culling. Use instancing only if measured faster.
- Measure frame time, draw calls, triangles and load time before and after on the user's machine.
- Station detail levels today: the game has LOD0/1/2 for entrances only; the station body is always full detail (surfaces are split into slabs, small things hidden far off). No HLOD. In Studio only Uttara North has LOD0/1/2 for the body. AGENTS.md asks for LODs: the body needs them, and an HLOD per station (one merged far mesh), when this goes into the game.
- Uttara North is in the game and the World Map since phase 3 (below); the body LOD point above no longer holds for it.

## Station LOD and HLOD (later; user, 2026-12-27: "we build the LOD later")
Today: see the levels line above. A station body is about 280-290k triangles at any distance (Uttara North 417k, with 21k and 6k far levels in Studio only).
To build, for every station layout, through the shared LOD system (`src/lod`, AGENTS.md rules):
- LOD0: full detail, as now.
- LOD1: mid distance; drop small parts (bolts, fittings, railing posts, truss webs), simple columns and struts, no bevel. Uttara North's LOD1 is the model.
- HLOD: one very light mesh per station for far away (roof, concourse box, deck, piers), a draw or two.
- No visible jump or flicker at the switch; report triangles and draws per level; measure frame time in the game before and after.
- Entrances already have their own levels; keep them working alongside.

## Drawn tracks, phase 1: measurements (2026-12-28)

Studio on port 5173, long tasks (over 50 ms) from the browser's observer; `verify-map-tracks.mjs` in node.

| Case | Before | After |
|---|---|---|
| Drag step, one drawn track | 50-115 ms | none over 50 ms |
| Drag step, ladder | 51-171 ms | none over 50 ms |
| Drag step, line point with tracks | 211-257 ms | none over 50 ms |

- On release of a track edit: long tasks up to about 220 ms.
- On release of a line point: up to about 1.2 s with tracks, about 1 s with none (station and viaduct re-line, phase 4).
- 30 tracks of 500 m (node): lay 79 ms, build all 856 ms, 27 cells, 54 near meshes, 622,500 near triangles, edit of 9 cells 450 ms (the app spreads this over frames).
- Ladder of 29 (node): lay 45 ms, plan 265 ms, build 993 ms, 45 cells.
- Frame time and draw calls in the game on the user's machine: not measured.
- With no tracks drawn, the planner input and baked files are unchanged (`map:check` passes).

## Background rebuild, phase 4: measurements (2026-12-28)

`verify-map-edit-time.mjs` (own dev server, headless Chrome, d3d11), real drags near Agargaon. Worst main-thread long task of each case; "tracks" are six drawn tracks joined to the line. The browser numbers move by some tens of ms from run to run.

| Case | Before | After | Tasks still over 50 ms |
|---|---|---|---|
| Release a line point | about 1170 ms | 182 ms | 14 |
| Undo | 1136 ms | 81 ms | 5 |
| Redo | 1143 ms | 157 ms | 9 |
| Undo again | 1170 ms | 70 ms | 7 |
| Release a line point, 6 tracks | 1276 ms | 105 ms | 4 |
| Undo, 6 tracks | 1119 ms | 86 ms | 6 |
| Redo, 6 tracks | 1156 ms | 68 ms | 3 |
| Release a track point | 338 ms | 64 ms | 2 |
| Two releases 200 ms apart | 1611 ms | 174 ms | 11 |

- The target (no task over 50 ms) is **not** met. The new geometry is visible after 3 to 9 s (before: 5 to 7 s, 17 s for the double release).
- What is left: the pointer-up commit of a line point (re-sampling the line and `lineEdits`, 120-170 ms); `followLine` and the 2D redraw in one frame (90-135 ms); rebuilding the 2D map's masts (65-155 ms); once, a shader link after the first edit (180 ms); single frames of 50-90 ms.
- A station put in another's place is uploaded to the graphics card about 3 MB a frame (`src/scenery.ts`); its first draw alone was 85-180 ms.
- Found, not fixed: the drawn-track yard can build NaN positions (two cells, tracks joined by a turnout, after a line point near Agargaon moved 8 m). The geometry code of commit 66433c3 gives the same from the same input, so it is older than this phase. `verify-map-edit-time.mjs` reports it as console errors.

## Crossovers and scissors, phase 2: measurements (2026-12-28)

| Segment | LOD triangles before | after | Meshes (draw calls) before and after | Pieces before, after |
|---|---|---|---|---|
| 1, Uttara North to Uttara Center | 345,668 / 173,812 / 50,728 | 345,032 / 173,760 / 50,782 | 16 / 16 / 16 | 27, 29 |
| 11, Farmgate to Karwan Bazar | 397,368 / 196,330 / 54,234 | 394,634 / 195,320 / 54,284 | 18 / 18 / 18 | 27, 29 |

- Draw calls are the mesh counts per level; the renderer's own counter only shows the post pass.
- Edit to view for a scissors between drawn tracks: about 0.2 s (1.8 s in `verify-map-links.mjs`, about 1.6 s of it the script's own waits).
- Before and after shots of both scissors (near, mid, far, low sun) match; the parapet has joints in other places, since the deck under a link is now ordinary spans.
- `crossovercheck.mjs`: the link cases pass. Its 18 failures in the demo layouts are the same without this change.
- Not measured: frame time in the game.

## The real Uttara North, phase 3: measurements (2026-12-28)

`tools/train/benchmark-station.mjs` (own dev server, headless Chrome, d3d11, RTX 3060 laptop, 1600x900, vsync off),
fixed places round the station. Each cell: frame p50 / p95 ms, draws, triangles. High and Auto "bevel on" are
a second run: the first run's High day views were noisy (200 m day 35 ms against 16 ms in the second).

| View | Before (side station) | Uttara, bevel on | Uttara, bevel off |
|---|---|---|---|
| Low platform day | 22 / 32.3, 308, 2.15M | 14.2 / 23, 326, 2.67M | 15 / 26.5, 278, 2.10M |
| Low platform night | 13.2 / 21.5, 285, 1.76M | 11.9 / 15.7, 340, 2.70M | 12.9 / 17, 289, 2.11M |
| Low street 60 m day | 13.2 / 19.7, 334, 1.95M | 12.6 / 16.7, 334, 2.46M | 13.6 / 17.6, 282, 1.93M |
| Low 200 m day | 13.2 / 16.8, 325, 1.46M | 11.3 / 15.1, 283, 1.03M | 12 / 15.6, 283, 1.04M |
| Low 600 m day | 12.5 / 20.8, 216, 0.96M | 10.4 / 15.1, 189, 0.73M | 11.7 / 15, 178, 0.68M |
| Low run day | 28.3 / 40.4, 194, 1.11M | 25.3 / 35.4, 195, 1.27M | 27.9 / 43.3, 195, 1.20M |
| Low run night | 25 / 29.4, 222, 1.10M | 29.3 / 36.6, 231, 1.20M | 24.3 / 29.9, 228, 1.28M |
| Balanced platform day | 28.2 / 44.1, 402, 3.15M | 27.3 / 39.9, 401, 3.74M | 28.3 / 53.6, 383, 3.72M |
| Balanced platform night | 14.8 / 17.4, 441, 3.44M | 14.3 / 16.6, 435, 4.03M | 14.2 / 20.2, 435, 4.03M |
| Balanced street 60 m day | 16.2 / 23.1, 389, 2.99M | 19.2 / 34.1, 390, 3.52M | 13.8 / 17, 387, 3.51M |
| Balanced 200 m day | 17 / 22.6, 402, 2.40M | 17.9 / 24.3, 407, 2.75M | 14 / 16.8, 406, 2.74M |
| Balanced 600 m day | 15.7 / 21.8, 291, 1.37M | 12 / 14.9, 263, 1.19M | 11.7 / 14.4, 263, 1.20M |
| Balanced run day | 30 / 41, 324, 2.38M | 27.7 / 38.7, 330, 2.90M | 27.2 / 36.8, 324, 2.89M |
| Balanced run night | 29.9 / 40.1, 384, 2.62M | 30.3 / 39.4, 386, 3.06M | 28.8 / 32.3, 385, 3.05M |
| High platform day | 35.4 / 48.5, 432, 3.44M | 29.5 / 42.3, 513, 4.90M | 23.7 / 34.8, 505, 4.89M |
| High platform night | 16.6 / 33.8, 600, 4.50M | 17.7 / 22.2, 605, 5.19M | 16.2 / 21.4, 605, 5.18M |
| High street 60 m day | 15.3 / 19, 425, 3.25M | 16.5 / 21.2, 430, 3.92M | 15.6 / 19.6, 547, 4.72M |
| High 200 m day | 14.7 / 17.4, 547, 3.42M | 16 / 19.6, 545, 3.91M | 15.2 / 18.3, 545, 3.92M |
| High 600 m day | 13.4 / 15.5, 353, 1.79M | 13.6 / 16.3, 420, 1.97M | 13 / 15.7, 420, 1.98M |
| High run day | 29.3 / 38, 450, 3.18M | 30.2 / 43.1, 469, 3.61M | 30 / 40.6, 464, 3.59M |
| High run night | 31.2 / 41.7, 505, 3.34M | 38.3 / 52.4, 449, 3.60M | 30.7 / 35.5, 510, 3.63M |
| Auto platform day | 14.4 / 26.6, 402, 3.16M | 22.3 / 31.6, 391, 3.73M | 20 / 34.9, 401, 3.75M |
| Auto platform night | 13.4 / 16.3, 415, 3.19M | 14.3 / 19.7, 409, 3.78M | 13.8 / 16.1, 409, 3.78M |
| Auto street 60 m day | 13.3 / 19.2, 392, 3.01M | 15.7 / 25.7, 380, 3.50M | 15.7 / 21.2, 387, 3.51M |
| Auto 200 m day | 14.7 / 21.8, 402, 2.40M | 14.4 / 18.4, 401, 2.70M | 13.7 / 17.4, 407, 2.79M |
| Auto 600 m day | 11.8 / 16.8, 291, 1.39M | 12 / 17.4, 263, 1.20M | 11.6 / 14.5, 263, 1.20M |
| Auto run day | 26.2 / 35.1, 310, 2.35M | 27.5 / 38.6, 314, 2.87M | 27.2 / 37.4, 315, 2.92M |
| Auto run night | 27.3 / 31.9, 362, 2.58M | 32.1 / 40.3, 359, 2.92M | 28.7 / 36.2, 369, 2.97M |

| Level | Load, JS heap before | bevel on | bevel off |
|---|---|---|---|
| Low | 63 s, 1388 MB | 66 s, 1434 MB | 59 s, 1371 MB |
| Balanced | 64 s, 1278 MB | 80 s, 1455 MB | 60 s, 1351 MB |
| High | 71 s, 1332 MB | 70 s, 1268 MB | 71 s, 1250 MB |
| Auto | 29 s, 1251 MB | 73 s, 1388 MB | 30 s, 1320 MB |

- A warm second load at Auto: station stage 1.3 s before, 2.7 s after; whole load 26.7 s before, 32.6 s after; heap 779 to 1043 MB. Load times vary by several seconds between runs.
- Station alone, per level: LOD0 430,968 triangles in 28 meshes, LOD1 51,104 in 2, LOD2 20,600 in 1
  (before: 264,524 in 29 meshes, with entrance levels of 4,048 and 1,628). Attributes 58 MB against 18 MB.
- Longest build step in node: about 270 ms (side stations 60-100 ms): cutting and bending the large roof and
  platform meshes. In the Studio this runs in the worker; in the game it is part of loading or streaming.
- World Map: 3D view at the station 43 s before, 56 s after (41 s without bevel); rebuild after an entrance edit
  1.6 s before, 3.7 s after.
- `verify-map-edit-time.mjs` near Agargaon: still 9 cases with a task over 50 ms, as before; worst tasks over two
  runs are in the same range (shader link about 190-220 ms).
- Columns against the baked roads: 1 of 63 stands on a carriageway (u -16.2, 91 m before the middle).

## Island stations and Agargaon, phase 5: measurements (2026-12-28)

- Deleted: the Metro Editor demo (`tools/studio/metro-demo/`, adapter `metro-edit`) and `verify-metro-demo.mjs`, `verify-metro-tracks.mjs`; those commands no longer exist.
- Demo things the World Map does not have: deck/single per track point, dragging a station sideways with the line, a warning for haunched bays under 40 m, bay and mast counts per span, portal leg back to automatic.
- Data: `mt1` +170 point moved to +180 (radius 183 to 307 m); `ml3` toe at +155, not +130, which the yard could not lay. 15 piers (pl284-pl289, pl293-pl301) now warn "one column under tracks apart".
- `verify-map-island.mjs` at Agargaon, 1600 x 900, Balanced: 109-265 draw calls and 0.45-1.14M triangles a frame from the deck, street, above and far; 244-256 and 1.53-1.59M looking along the line from over the deck.
- `verify-map-edit-time.mjs`, long tasks, noisy between runs: undo, redo and drawn-track edits are in the range of the previous commit. The release of a line-point edit is about 40-80 ms longer (213-281 ms against 90-163, one outlier of 461): the two running tracks of the whole line are laid again. `offsetCurve` was made about twice as fast to keep it there.
- `crossovercheck.mjs`: 5 failures left, all 0.5-0.7 mm of flangeway at x 165.9, where `ml3` meets `mt1`.

## Islands in the game, phase 6: measurements (2026-12-28)

- Agargaon: 65 km/h on the approach curves (70-220 m before the station mark, southbound; `limitsNorth` for the other direction). The bake adds the `mt1` stop buffer and the `ml3` link.
- `benchmark-station.mjs` with `AT=agargaon`, commit b479970 against this phase, one run each. Frame p95 in ms, High: platform 36.2 to 29.4 (day), 20.7 to 26.3 (night); street 60 m 21.8 to 22.9, 20.5 to 24.5; 200 m 22 to 19.2, 22.2 to 23.3; 600 m 18.1 to 17.9, 20.3 to 17.8; run 40.6 to 38.5, 35.7 to 36.5. Auto: every pose within 1 ms of before or faster.
- Draw calls do not rise in the worst pose; station build time 2469 to 2622 ms (High). JS heap 1218 against 1642 MB on High and 1073 against 1084 on Auto, a single reading each.
- Train meshes: draws and triangles per LOD unchanged.

## Line-point release time (2026-12-28)

- The offset curves of one centre now share its places, headings and the points where their shift is the same (`offsetCurve`), and the speed-limit merge no longer builds its run list again each pass. Output is identical (560 comparisons with the old code on moved and roughened lines).
- Node, medians: the three offset curves 14.5 to 11.9 ms (spread over `trackCurve` and both running tracks), `lineData` 8.2 to 3.7 ms.
- `verify-map-edit-time.mjs`, "line point, no tracks", the release task, three runs before and two after: 214, 197, 242 ms against 194, 146. "Two releases", worst: 294, 339, 241 against 228, 225. Runs are noisy.
- Splicing only the affected stretch is not possible with identical output: the centre curve is sampled evenly over its whole length, so moving one point shifts every sample of the line. That would need the line sampled span by span, which changes the baked line.
