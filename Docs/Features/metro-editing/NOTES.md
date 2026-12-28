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
- Studio only: the game, map data and the other stations are unchanged.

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
- Uttara North (`src/stationgen/uttara.ts`) is not used by the game, demo editor or World Map yet.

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
