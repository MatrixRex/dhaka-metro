# Road editing in the World Map

Goal: correct roads by hand over the satellite image in 2D, see the finished road at once, then (later) the same in 3D. Roads come first because footbridges, buildings, trees and viaduct supports depend on them.

## Decisions (agreed with the user, 2026-12-23)

- 2D lays the foundation against satellite imagery; 3D fine-tunes. 2D is built first. Both will edit one store.
- Edits show without a bake. **Bake only publishes to the game.** No auto-bake. Traffic stays on the baked roads.
- Order: 2D road tools + live solve, live 3D beside the map, road handles in 3D, then footbridges, trees, buildings, walls.

## Design

- Data: `mapdata/roads.json` + `road-nodes.json`. A span may carry `width` (kerb to kerb, median included) and `foot` (footpath each side), set by hand; without them the type and the buildings decide as before.
- Points are about 4 m apart, so moving one point alone makes a spike: dragging is **soft** (neighbours along the road follow with a falloff). Alt moves only the one point.
- A real junction is often several nodes within a few metres, joined by very short roads: dragging a node moves the whole cluster. Alt moves only the one node.
- Drawn roads that cross existing ones get junction nodes at the crossings (the solver joins roads only at shared nodes).
- Median gap: the stored `sep` is centre distance; the solver uses `median = clamp(sep - preset.side)`. The UI shows the median.
- Live solve: the real solver (`scripts/map/roads-solve.mjs`) in a worker over the whole network, with cross-sections cached between rounds and between solves, so the result is exactly what Bake makes. Rejected: solving only near the edit (exact inside 150 m in tests, 0.2-0.5 s, but needs seams stitched).
- Mock-up approved by the user (2026-12-23): 2D / Split / 3D switch, inspector docked on the **right** as in the Studio today, soft drag with an adjustable reach, dashed line where the road was, yellow dots for crossings.

## 2D tools: spec

Pure geometry in `src/worldmap/roadedit.ts` (no DOM, tested in `roadedit.test.ts`); every function returns `Edit[]`-shaped changes for one undo step and keeps `spans[].from` and `sep` (one entry per point, both ends included) in step with the points.

- **Select (V)**: click a road or crossing. Drag a road anywhere: soft bend, reach from the Properties slider (default 45 m, 10-90, kept in localStorage), fading to nothing at its two end nodes. Drag a crossing point: only that point moves, attached roads follow softly (moving the whole cluster was dropped at the user's request). Alt = only that point / node. Ctrl-click a point removes it. Delete removes roads, then nodes nothing uses. A crossing point merges into the one beside it.
- Roads are left out of box-select, copy, paste, duplicate and convert. They have a lock like the other layers. Near its line a road is picked before land cover and zones.
- While dragging: the road as it will be, plus a dashed line where it was, and the distance moved.
- **Draw road (D)**: click points, Enter or double-click finishes, Backspace, Esc. Ends snap to a crossing, else to a road (which is split there). Any crossing of an existing road gets a node, both roads split. Type from the "New" settings (default residential).
- **Split (X)**: click a road to cut it into two at a new node, so that each part can have its own type and width.
- **Properties**: type, width (0 = automatic), footpath (-1 = automatic), median (0 = none), one-way, name, length read-only, reach, "Simplify points" button. Edits apply to every span of every selected road.

## Live solve: built (2026-12-23)

- `scripts/map/roads-solve.mjs` takes a cache (`createSolveCache`). Output is byte-identical to the previous bake. Whole network: 15 s before, about 4.7 s with an empty cache, about 1.4-1.8 s after an edit. No Node-only calls left in it, so it runs in a browser worker.
- Span fields `width`, `foot`, `median` win over the type, the overrides in `presets.ts`, `sep` and the building squeeze. `median` is its own field because the solver uses one median for a whole paired road. It is not used on the metro's road.
- Where a hand-set width begins or ends on a road that runs on, the widths ease over (`handEase`).
- With automatic width a road keeps one carriageway width from crossing to crossing (as before), so a type change on a split part alone may not widen it.
- `tools/studio/worldmap/road-live.ts` + `road-solve.worker.ts` run it after an edit. Building edits re-solve too, later, because walls narrow the footpaths.
- A road that was bent or drawn carries `hand: true`: the solver then stays within 0.5 m of its line (2 m otherwise, for the rough original data). Moving a crossing does not set it.
- A crossing (for the median setting) is at most the nodes within 25 m of the one picked.
- The viaduct planner's checks run in a worker too (`viaduct-plan.worker.ts`): on the main thread they froze the map for half a second after an edit.

## Slow dragging and crossings that do not match the ground (2026-12-23)

- World Map pauses the hidden 3D render while it is mounted (`stage.setRenderPaused`), and the zone preview no longer builds the site when there are no zones. Headless, dragging a road point: 136 → 26 ms a frame on average; idle 8 ms.
- The spikes and small crossed triangles in crossings are in `mapdata/roads.json` since the import: 125 roads under 40 m turn back on themselves by more than 120°, and 166 pairs of nodes are joined more than once by such short roads. Dry run (nothing saved) on the 45 plain ones (one span, no `sep`): straightening them changes 9 of 1170 junction outlines; also dropping the twins changes 18.
- Crossing kerbs are computed from arms, widths and corner radii, so centreline edits only approximate the real kerb. Agargaon (user's red marks) is out by several metres at the corners, and its triangular island and the median nose are missing.

## Corners and islands (approved by the user, 2026-12-23)

The user's words: smooth corners by default; a corner tool, "drag two points and just set radius", more precise than drawing by hand; islands are just like medians. Tracing kerbs freehand was dropped.

**Data** (types.ts, format.ts, validate.ts: done). Two new layers, `corners` (`mapdata/corners.json`, ids `c1`...) and `islands` (`mapdata/islands.json`, ids `i1`...):
- `Corner {id, ax, az, adir, bx, bz, bdir, r}`: the kerb from a on one road's kerb round to b on another's. `adir`/`bdir` are the headings of the kerb at each end, both pointing INTO the curve, stored when the end is placed, so the shape depends on nothing else.
- `RoadIsland {id, r, ring}`: a raised kerbed island; its points are rounded by r.
- `src/worldmap/corner.ts` has the shapes: `cornerLine(corner)`, `largestRadius(corner)`, `roundRing(ring, r)`. The solver and the Studio preview both use it. Never write a second version.

**Solver** (`scripts/map/roads-solve.mjs`): `solveRoads(nodes, roads, corridor, cache, { corners, islands })`, the last argument optional, both `LayerFile`s. A corner replaces the kerb of the crossing between the two arms its ends lie on; crossing nodes and slip roads inside it become part of the crossing. Automatic corners stay curved when one corner fails (before: all went straight). The result has `ignored: string[]`, ids of corners that found no crossing.

**Binary** (`roads.bin`): after the junctions, `header.islands` rings (absent = 0) in the same `line()` form. Rings are already rounded. Decoded as `RoadNetwork.islands: RoadIsland[]` with `RoadIsland = { ring: Float32Array }`. Includes the medians that go on into a crossing. Old files decode to `[]`.

**3D**: an island is drawn as a kerbed, raised island (like those round the pillars), any simple ring (not only convex); `groundAt` gives `median` on it; no decals, puddles or props on it; the traffic steers round it.

**Studio**: Corner tool (C) and Island tool (I), handles for both ends and the radius, shown live. Spec in the brief of 2026-12-23: see `docs` in `Docs/Systems/studio-editor.md` once built.

### Solver: built (2026-12-23)

- Automatic corners at wide crossings: straight kerbs and an arc of 1.5 x the road type's radius (`EASY`). Before, one long curve ran from mouth to mouth and cut across the real corner. If a corner's kerb crosses another, only that corner falls back: to the old wide curve, then to a straight line. This changes 458 of 1170 crossings in the next bake; the 27 biggest changes were looked at.
- Medians run on into the crossing with a round nose, as islands, while the kerbs beside them stay straight, 2 m short of the turn (189 of them).
- A corner by hand goes exactly through both ends. An end may stand up to 12 m beside the road's own kerb; the kerb eases over. An end further out moves the road's mouth out with it.
- Fixed: where a slip road and a main road joined the same two crossings, the longer (the slip road) stayed and the main road went.
- Traffic: 28 of 12487 paths through crossings still touch a median nose. Left alone; the live steering keeps off islands separately.
- The game changes only after Save and Bake.

## Merging close points (asked for by the user, 2026-12-23)

- Cause of the kerb step at Agargaon: pieces drawn into the crossing were plain residential/secondary beside paired roads with a median. Merging points alone would not have fixed it; the piece has to take the road's settings.
- `settle` in `roadedit.ts` runs after a draw, a drag and a delete: welds crossings within 3 m; after a draw or delete it joins stubs under 40 m to the longer road. Not after Split, and never a piece with values set by hand.
- Tidy crossings does the joining for pieces drawn earlier.
- Solver: a road drawn by hand eases into the one it joins, as a hand-set width does.
- Best pattern for a crossing: one centre point, one arm per road, then corners (C).

## Internal roads (2026-12-23)

- Asked for: a road that is built but has no traffic, with its own look. The user's case is a road inside a shopping complex; its shape will not always be road-like.
- A flag on the road (`internal`), not a mark in `src/traffic/map.json`: it stays with the road when that moves. The marks editor's Closed roads still works for public roads.
- Look: asphalt like any road (the user's decision; concrete by default made a hard cut at the asphalt). The surface is a separate choice on every road, asphalt or concrete. Concrete is also a ground type like grass (kind `paved`, one-layer variant of the terrain material with the roads' concrete texture). The ground turned or at full contrast looked like fur and sand, so it is only shifted and its grain is faded (`concreteGrain`, `concreteNormal` in the terrain parameters). No blend between asphalt and concrete yet. No barrier unless ticked: the user's places have gates of their own (their correction, 2026-12-23). Irregular yards: areas of concrete ground, no new shape type for now.

## Median and width (2026-12-23)

- The user's decision: a road's width does not depend on its median. An automatic width is worked out as if no median were set by hand; the median then takes its room from the carriageways (`withMedian` in `roads-solve.mjs`), at least 2.5 m left on each side.
- Roads that carry on into one another are joined from their mapped lines, not their smoothed ones: smoothing again at every join moved a road up to 2 m each time (6 m on the Agargaon link road once its connectors were deleted). Along a joined road the parts with and without a median are sized apart, and ease into one another; a part under 40 m takes after its neighbour (`steady`).

## Curves and the internal type (2026-12-23)

- A drag makes a smooth curve by default: shifting the old points kept every bump of earlier drags (the user's L-shaped road). Shifting stays as an option for traced roads.
- Internal is an entry in the type list, not a checkbox (the user's wish). In the data it stays a flag beside the type, which still gives the size.

## Rounding, and medians at T junctions (2026-12-23)

- Round tool (`O`): `src/worldmap/round.ts` (pure) and `round-tool.ts`. An arc by a cubic between the two tangents; at a node of two roads the node moves to the middle of the arc.
- The user's decision: a median is closed at every T unless it is given a gap by hand; a crossing stays open. Lanes on both sides count as two T's; open only where main roads (rank 0 or 1) come in from both sides. 253 close, 12 crossings with a median on both sides stay open.
- A closed median is a `strip`: the first `header.strips.length` rings of the islands in `roads.bin`, left side then right side, so that its middle line and width can be read back. The mesh draws it with the cross-section of the medians it joins, their noses go, and railings, boards and planting run on through it (`src/roads/strips.ts`).
- Traffic: a move whose path crosses a strip is left out (`barred` in `graph.ts`). Of 3708 links 53 more are outside the part of the graph where every place can be reached from every other.
- An opening by hand moves the junction's mouths out when it is wider than the crossing.
- A road that runs out and back over itself (New Colony Road, r2313, from the import) pinched to a point at its turn; the solver takes it as a dead end (`foldOf`).

## Joints, dissolving points, footpath corners (2026-12-23)

- Smooth joint (`smoothJoint` in `round.ts`): a cubic over the drag reach to either side of a node, for the straightest pair of roads there. A click of the Round tool does it where the roads turn less than 40 degrees.
- Dissolve (`dissolve` in `roadedit.ts`): the two roads at a node become one; each part keeps its type and measures. Two one-way roads that meet head on stay apart.
- Reset medians is a button and not an edit of the files, since the Studio tab may hold unsaved changes.
- A footpath keeps its full width up to a side road and turns in with a small radius (the user's red line). Side roads are cut back behind the main road's footpath, and a corner with one end close to it gets a straight kerb and an arc instead of one long curve.

## Fewer points in crossings (2026-12-23)

- The import left 687 pairs of road points under 3 m apart and about 750 roads under 15 m inside crossings; the solver folds them together, so they only got in the way of editing.
- Tidy crossings now makes them one (`mergeCrossings`): links up to 12 m, shortest first, only when each road that leads there stays within 2 m of its own line. Tried on the data in memory: 2402 to 2074 points, 3205 to 2616 roads, 2 pairs under 3 m left, 0.8% of the road surface changed. It is a button, not an edit of the files, since the Studio may hold unsaved changes. Longer links and larger shifts gave little and moved more.
- Solver: an outline that crosses itself loses the small loop (`unlooped`) instead of all its corners, and no convex hull was needed any more in either case (4 before).
- Corner tool: kerbs side by side (under about 20 degrees apart) get a rounded end (`capOf` in `corner.ts`); before, the tool drew an S and no radius. Kerb headings now point to the nearer end of the road, which tells the tool which way to close.

## Same values, different width (2026-12-23)

- Imported roads that were two one-way lines carry `sep`, which makes their automatic width two carriageways and a median (tertiary 14 m or more against 8 m drawn). Properties now shows it as *two carriageways*, with an *as built* line, and *Make like (first)* copies the shape of one road to others.
- Drawn roads still start with one carriageway: the type alone does not say.
- Merging: of two roads on top of one another the one with two carriageways stays.
- Toolbox groups are Roads, Structures, Land and buildings (`GROUPS` in `toolbox.ts`).

## Plain roads, no one-time buttons, roundabouts (2026-12-24)

Replaces what is said above about `sep`, *two carriageways*, *Tidy crossings* and *Reset medians*.

- The user's rule: every road is two-way unless it says otherwise, whatever is in its middle: a line, a fence or a median. Nothing hidden decides a width. `sep` is gone from the data and the code.
- The map files were converted once: 338 roads got the width and median they were built with (rounded), 347 lost a false one-way flag left by the import's pairing. Roads r3240 and r3343, drawn thin between divided ones, got their neighbours' shape. The finished roads stayed the same: 119.55 ha against 119.60, 25.3 km of medians against 25.2.
- Clean-ups of the map are done once on the files by whoever finds the need, not given to the user as buttons.
- About 70 roads keep a genuine one-way flag. Nothing uses it yet: not the solver, not traffic.
- A fence is a third kind of median (`MedianKind`), 0.3 m wide, so it runs on past side roads and keeps traffic from crossing without rules of its own.
- During a drag the road in hand is not rebuilt when a result arrives, the others are (`src/worldmap/hold.ts`).
- Roundabouts are a setting on the crossing's point and not a tool. A crossing with one replaces the fixed Mirpur 10 and Farmgate entries of `presets.ts` where they overlap.

## Live 3D beside the map (2026-12-24)

- The user's decisions: no auto-bake; Bake only publishes to the game and the traffic, which need not follow edits. 2D lays the foundation on the satellite picture, 3D fine-tunes.
- The World Map hosts the 3D world itself instead of switching to the World 3D adapter: the same `scenery()`, from the map in memory. World 3D stays for the baked world and the traffic tools.
- Everything heavy about roads is worked out in a worker; the page only swaps meshes. A chunk is built again when something in or within 24 m of it changed.
- No traffic in the live view. Buildings, land, trees, zones, landmarks and streets are as when it was built and have an **Update 3D** button; following those live is a later step.
- Loading: the first picture went from 27 s (World 3D) to 14-15 s and everything from 38 s to about 20 s. What helped: shaders built before the world is shown (`stage.prepare`) and, for roads, while the rest is being built (`LiveData.warm`); road sections, plan and islands in the worker; positions along the line remembered in `routePath`; junction arms skipped by their box.
- Found by it: every straight footbridge stood turned by 90 degrees in the game. `placeOverbridge` wants the road's tangent and was given the bridge's own direction (`src/footbridges.ts`). The browser check now measures it.
- `tsconfig.json` now covers `tools/studio` as well; before, `tsc` said nothing about errors there.
- Next, in the agreed order: footbridges, trees and areas, buildings and viaduct sections; then walls.

## Road handles in 3D (2026-12-24)

- Select first, then drag: roads are everywhere under the camera, so a drag that starts on a road that is not selected must still orbit. Only the selected road's line (9 px) and ends (12 px) take the pointer.
- No second editing code: 3D hands the select tool a place on the ground. Moves are counted from the handle, not from where the pointer met the ground, so nothing jumps on the first move.
- Dragging an end keeps the road selected, so that one can go on with it; clicking the end selects the crossing.
- The outline has the finished road's width (measured on it, or the values set by hand) and stays until the finished road is there: otherwise the road seems to jump back for the 3-5 s of the solve.
- Solver: a road on the metro piers was evened out by up to 5 m even when bent by hand. It now stays within 0.5 m of its line like any other hand-bent road. This changed nothing in the map as it was.
- Fixed with it: during a drag on the map, the outline in 3D stood still after the first move (`store.previewRev`).

## Footbridges in 3D (2026-12-24)

- Same pattern as roads: select first, then drag, and the select tool does the edit. The shared part of the handles is now `scene-handles.ts`; trees, buildings and sections can be further editors of it.
- The model itself moves during the drag, not only an outline. Sliding moves it as it is; a new shape takes 25-30 ms to build (a junction 76 ms), so it is built at most every 120 ms.
- A bridge stays on the road's middle and square to it within 15 m, and takes the road's widths. What was tuned by hand (turn, landing distances) is kept.
- The map got the same moves; before, a straight bridge could only be moved freely there.
- Measured while sliding: 40 ms a frame, against 20 ms for roads.
- Open: placing a new bridge directly in 3D (now with `B` on the map).

## Trees and areas in 3D (2026-12-24)

- Land cover, water and trees now follow every edit and every drag; only buildings, zones, landmarks and streets still need **Update 3D**.
- The live world and the bake share one set of rules (`src/worldmap/land.ts`), tested against each other on the real map.
- A tree's species, size and turn come from a hash of its place, so a dragged tree turned into another one at every step. A moved tree now gets them written down (`look`, new in `trees.json` and in the packed tree number). Trees that were never moved bake exactly as before.
- The inside of an area does not take the pointer, only its corners and outline: a park fills the view, and a drag on it must still turn the camera.
- In 3D a layer counts as shown even when the map hides it: trees are off on the map by default.
- Measured while dragging: about 24 ms a frame for a tree or a corner of land; water has single frames of about 100 ms when its shore is made again.
- Open: placing new things directly in 3D; the distant treeline does not follow water.

## Buildings in 3D (2026-12-24)

- Buildings and building zones follow every edit. **Update 3D** is left for landmarks and the old streets, which are not edited in the World Map.
- The city is merged into blocks of about 160 buildings. A changed building is blanked out of its block (its triangles become points) and stands by itself, so a drag rebuilds one building, not a block. With more than 40 changed in a block, the block is built again behind them (`src/buildings.ts`, `refresh`).
- The old copy stays until the new one is built, so nothing blinks. A plain move shifts the finished model; it is built again when let go, as its front may face another street.
- It gets the detail its place has in the game (close, middle, or a box). Full detail everywhere looked better but was not what the train sees.
- Details, colours and in part the family came from a hash of the first corner, so a moved building turned into another. `look` in `buildings.json` now keeps them, written by whatever changes the first corner (`withRings`). Packed as one more ring of one point, which older readers skip. Buildings never moved bake byte for byte as before.
- Floors are dragged in whole storeys, since that is what is built.
- Shadows and picking use the same simple blocks (`src/shadowproxy.ts`), made again per block. Lamps, tree crowns beside walls and the roads follow after letting go.
- Measured: 16-19 ms a frame while dragging; 400 buildings changed at once settle in about 2 s.
- Open: the entrances of a station are chosen when the world is built; no turning of a building as a whole; placing new things directly in 3D.

## Viaduct sections in 3D (2026-12-24)

- Same pattern as roads: a click on the viaduct (deck, girder or pillar) selects the section there, then a round handle at either end moves that boundary. The editor is `viaduct-handles.ts`; the rules are the map's (`moveBoundary`, `snapChainage`).
- Pillar positions do not depend on the sections, only the type does. So `remark` (`src/viaductgen/plan.ts`) plans only the segments a change touches, from the spans they already have, and `GameViaduct.remark` swaps the pillars inside the meshes of the ~120 m chunks that changed (`replaceGroup` in `lod.ts`); deck and track stay. The result is the same as a full plan and build, tested. About 25 ms a frame while dragging, 60 ms at worst.
- `split-view.ts` hands the world the sections on every preview and edit (`markViaduct`); from then on they win over the sections that come back with the roads. Any other caller has to do the same.
- Known: after a road edit that leaves the pillars as they are, the planner's note in the 3D hint can be the old one until a section there changes; the checks in Properties are right.
- The pillars change type during the drag. The hint line says why a type could not be honoured (the planner's notes).
- Only the ends are dragged, so that a drag on the viaduct still turns the camera. New sections are still marked on the map (`M`).
- Roads and pillar islands follow a few seconds after letting go, without a bake.
- Check: `node tools/studio/verify-viaduct3d.mjs`.

## Walls in 3D (2026-12-24)

- The wall system was built on `feat/traffic-sim-a` and merged into `tree-work`. *Wall around selection* moved from `O` to `W`: `O` is the Round tool here.
- Same pattern as buildings: click the wall, drag it, its points, its height, its gates (`wall-handles.ts`, `wall-edit.ts`).
- Walls are merged into 128 m chunks that take up to half a second to build. So dragged walls are taken out and drawn by themselves; their chunks are built again behind them, and once more on letting go.
- An end that several walls share moves for all of them, since the fill cuts a long wall into pieces of 80 m. `Alt` moves one alone.
- A gate is stored as metres along its wall, so reshaping a wall used to push its gates about, onto corners or off the end, which stopped the bake. They now keep their place in the world.
- A generated wall that is edited becomes the user's own (`gen` goes) and a later Fill leaves it alone, also in 3D.
- The walls had been filled against the roads as they were before they were tidied. Filled again: 4,443 walls to 4,514; the 53 warnings about walls on roads are gone.
- Check: `node tools/studio/verify-wall3d.mjs`.
- Open: gate leaves; drawing a wall directly in 3D.
- The agreed order is done.

## Following roads, bridge arms and editing by layer (2026-12-24)

- The user's decisions: the middle of an X-bridge stays where it was put and its arms go with the roads; arms and stairs turn freely, to line them up with the footpath; edit by layer, with the tools that belong to it.
- What follows is worked out from the road data before and after an edit, not stored as a link. So there is nothing to set up or to break, and it is part of the same undo step.
- Each road by a point asks it to keep its distance; at a corner both do, and the point is where they agree best. On the real map 177 walls followed test edits, within about 2 cm; three were squeezed between roads and got a warning.
- A wall that would fold back on itself loses that point: a fold is an error that stops a bake.
- "Crosses a road" no longer looks at the old frozen streets, which do not move with the roads.
- A drag costs 3 ms a frame (median) with walls and bridges going along.
- The groups: Roads; Structures; Buildings & walls; Land & trees; All. In 3D a click goes through things of other groups, so a road under a bridge can be picked.
- The scale text and the north mark of the map were never visible (pixels taken for metres): fixed.
- Open: a roundabout's larger radius does not push walls; Round for buildings and areas only under All.

## Roads that stopped rebuilding, and roundabouts shown at once (2026-12-24)

- The user's roads stopped rebuilding. A draft from before the road data was converted removed r332 and its end n388; on loading, the road was skipped (it had changed on disk) and only its end went. The save let it through, since r332 itself had not changed, and the live solver refused the whole map for one bad road.
- Now: such an end is put back on loading; a save looks at the roads of a point that is gone; the live solver leaves out what has an error and builds the rest; the map says what is going on. Bake is as strict as before.
- A roundabout is drawn from its measures at once, in the finished colours, and the finished roads are cut out there until they have it. It is see-through, so that it can be lined up with the satellite picture.

## Smooth by default, and straight roads (2026-12-24)

- The user's decision: roads and footpaths join smoothly by default, without a button.
- Cause of the hard step at n399: two eases overlapped and the solver dropped one. Eases by hand now make room for the piers' and share what is between them (`layHand`), and a short automatic stretch between two widths set by hand is passed over (`sized` marks a width by hand; `hand` is also a line by hand). On the map 3 hard steps went, and one pinch at -190, 830; everything else came out the same.
- Cause of the wavy footpaths: each building beside the road pinched the footpath at 1 in 4, 85 waves on the main roads. The user's decision: buildings never narrow a footpath, it keeps its width. (Narrowing gently over a long stretch was tried first and turned down.) A building may stand on it: 614 touch a main road's footpath (453 before), 3659 a lane's 1 m one (699 before); in 3D they just cover it. A road close beside still narrows it.
- 71 generated walls stand on the wider footpaths (207 m); Fill walls moves them (8 m left).
- A straight road stays straight when its end is dragged; before, every drag bent it softly over the drag reach.

## Faster roads, sliders in motion, and nothing built twice (2026-12-24)

- The user's wishes: faster 2D roads; no 3D work while 3D is hidden; width, median and footpath seen while the slider moves, crossings blended in later; built once, and after a reload only what changed.
- The solver gives the same bytes as before, checked on seven kinds of edit: 5.1 to 2.9 s for the whole map, 2.9 to about 0.5 s for a small edit. The checks on loading went from 1.9 to 0.7 s.
- A slider in motion does not ask the solver: `retouch` puts the new measures on the finished edges of the road and leaves the crossings alone. 2 ms a step in 2D. The same picture stands between letting go and the solver's answer, so nothing jumps back.
- 3D gets one trial at a time and builds only the chunk that changed. The outline there moves at once.
- Save was never the cause of the wait on reload: it stores what was drawn, not what is built, and that stays so (one source, small files, no built data in git). What is built is kept in the browser instead, with a sign of what it was made from and of the code that made it.
- Reload in Split view: roads ready after 8.1, now 3.8 s; 3D shown after 13.9, now 8.8 s; all of it after 22, now 12 s. The first load after a change of code is as slow as before.
- `pillarIslands` looked through every median of the city for each pillar; a box round each median halves that, with the same islands.
- Open: stations (about 1 s) are built on every load.
- Check: `node tools/studio/verify-road-tune.mjs`.

## Width points and kerbs that are dragged (2026-12-24)

- The user's case: Manik Mia Avenue widens on its north side before the roundabout, and a left-turn lane parts from it behind a long island. First tried: sliders "wider to the north / south" on a road. Dropped the same day at the user's wish: the width belongs to points, the same at two points is constant, different ones change evenly.
- The points are on a road, not the crossing points shared by several roads: at a crossing every road has its own width. Each has a left and a right side, since the kerb in the picture moves on one side only.
- The user builds the junctions; the tools are made here. The junction built as an example was taken out again.
- `Road.widths`: `at`, `left`, `right`. Everything that changes the points of a road keeps them right (`roadedit.ts`): inserting, removing, splitting (the width at the cut), joining, turning round.
- The solver follows the kerbs point by point where a road has width points (`flows`), and cuts the finished road into pieces that change evenly (`end` and `even` on the profile). Where it turns a road round to join it, left and right change places. Roads without width points come out as the same bytes as before, for the whole city.
- A drag is a trial like a slider (`trial.ts`): the finished road is shown with the new kerbs at once, crossings are blended after letting go. Walls follow, only on the side that moved.
- Shown width points are where the road comes out of its crossings; the solver moves those mouths when the width changes, so an end handle may sit a few metres further on after letting go.
- Escape in the middle of a drag gives up only the drag, the selection stays.
- A lane drawn beside the avenue for its whole length gave slivers of overlapping footpath: so the avenue itself is wider up to where the island starts, and the lane starts there.
- Found on the way: a road without a median that eased to one with another number of lanes stopped the 3D mesh of its chunk (`crossSection` counted the lanes anew at each row). Mended.
- The barriers that keep cars from going right round are left out, by the user's choice: they would need the traffic changed too.
- Open: one-way is stored and shown, but traffic drives such roads both ways. 55 roads have the mark, some left from the import; they need a look before it counts.
- Check: `node tools/studio/verify-road-kerb.mjs`.

## Points hold the width, and end points (2026-12-25)

- The user's decision: the width belongs to the points of a road's line, a crossing has none (it takes those of its roads), and each road has an end point where it meets a crossing.
- An end point does two things with one handle: the width there, and where the median ends (`Road.nose`, metres from the crossing's node). It moves with the crossing.
- Cause of the footpath that broke at the Khamar Bari roundabout: the crossing used the automatic width at the very spot where the road eases from its set 22 m. Crossings are now worked out after the roads and take the finished widths. 3 of 21 such steps in the city went; the other 18 are older and have another cause.
- An end point on a short last road was lost when the crossing took in that whole road (a corner by hand does that). It is handed on to the road that carries on from there, with the line between.
- Whether there is a median is asked of the finished road, not of the mapped width at the mouth: a road that has a median only near its crossing lost its end point.
- The first click on a road takes the road, also right on a point of its line. Otherwise Delete took a point where the road was meant.
- The dot of a width point gives way to the road's own end, so that a dead end can still be dragged.
- The saved map without end points gives the same bytes with the last two solver changes.
- Open: median and footpath widths are still per road, not per point.
- Check: `node tools/studio/verify-road-points.mjs`.

## Median ends, cuts and joins (2026-12-25)

- The user's case (r3352, a short part without a median between two with one): the medians tapered to a 1.2 m neck that ran into the gap and ended in two open lines. Cause: a median beside none was eased like a change of width, and the 2D map drew no noses.
- Now a median keeps its width to the cut and ends round; only the kerbs ease, on the bare side. 2D draws the same ends as the mesh (`src/roads/median-ends.ts`).
- Cuts are `Road.breaks`, laid by the solver over the finished cross-section, so the kerbs never move. Joining needs no data of its own: take a break out, `gap: 0`, or give the road between a median.
- Without breaks the solver's output changed only at joints of median and no median. One strip through a crossing is gone with it: two arms there have no median at their mouths, only the old 1.2 m stub.
- Open: a cut drag stays on one road; no per-point median width.
- Check: `node tools/studio/verify-road-median.mjs`.

## Road splines rework (asked for by the user, 2026-12-25)

Checkpoint before it: commit bf7b598. Where this differs from anything above, this wins.

**The user's words / decisions**
- One kind of point. Today's crossing point (ring) and "end point" plus the white line points become the same thing.
- A road has two points, start and end, and is **always straight**. No curve handles (the user took that choice back). A **point has a bend radius**, like a corner radius, which rounds the joint between the roads there; it is how all bends are made.
- **Points** hold width, kerb, footpath. **Road (spline)** holds surface, one-way, names, median.
- Median: the full length of the road, or a set range adjusted with the median tool.
- Roads that meet end to start share one point and its properties.
- Dragging width at a point changes both kerbs; **Shift + drag changes only the grabbed kerb** (both roads at the point stay the same).
- Crossings are split automatically where the crossing starts and ends: a T gets a new point on each of its three arms at the mouth (user's picture: red marks).
- A road drawn from an existing road's point inherits that road's properties.
- Afterwards the map data is remade for the new system (converted from the current files, hand edits kept).

**Defaults taken by me (not asked)**
- Road type stays on the road (spline), with surface and name.
- Mouth points are placed automatically and follow the widths until moved by hand.

## Road splines: built (2026-12-25)

- All six phases of `SPLINE-PLAN.md`. The map is converted and baked. Point, width and bend handles work in 2D and in the live 3D with the same logic (`select-tool.ts`, `road-handles.ts`).
- **No longer holds** from the sections above: width points (`Road.widths`, `flows`), end points and `Road.nose`, `Road.breaks` (the median is now `median` and `inset` on the road), curved roads, `straight`, Smooth, Straighten, drag reach and the smooth joint, the old crossing rings. Also the handle files and checks written for them; `verify-road-{edit,kerb,points,median,smooth,tune}.mjs` now check the new model.
- Tight bends (radius under 17 m) are sampled by 8 degrees of turn, never under 0.75 m, and their edge lines are simplified less (`roadchain.ts`, `roads-solve.mjs`). 8 and not 10 because crossings and simplifying still move points. 15 of 142 measured bends still have a step of 11 degrees or more, 2 over 15 (n5082, n2978). `roads.bin.gz` grew from 704 to 766 KB.
- Generated walls were filled again against the new roads; there are no hand-made walls. Three of them cross themselves (w9147, w9295, w9685).
- `scripts/map/import.mjs` and `legacy-road-graph.mjs` are deleted: the map is frozen.
- Open: at crossing n708 one landing of the four does not follow a moved road when the arms are short (under 10 m); `verify-follow3d.mjs` allows that one.

## The 2D roads follow every drag (2026-12-25)

- The user's wish: the 2D map's finished roads follow while they are edited, not only after the solve.
- `src/worldmap/provisional.ts` draws a stand-in for every road that is not where or as wide as the network shown has it (`stale` in `road-live.ts`), from the same draw on each frame, through the same drawing code as the finished roads. It stays until the network with the edit arrives. Undo and redo use it too.
- Crossings at the ends of such roads are the finished ones, moved along with their point and stretched at a mouth. Arm angles, corner curves, new or vanished crossings, buildings and piers wait for the solver. 3D is as before (`trial.ts`).

## Dead-end caps (approved by the user, 2026-12-26)

- A point with one road has `cap` on its node: absent = square (kerb across, footpath round behind), `round` (half circle on the road's end, as wide as the carriageway), `open` (cut off, as before). Ignored where 2+ roads meet.
- The solver cuts such a road 1 m short and writes the cap as a junction of one arm, the last `header.caps` junctions of `roads.bin` (`Junction.cap`). Traffic, pillar planning, bollards and footbridge placing leave caps out.
- Separate footways get no cap. The stand-in while dragging moves and turns the cap with its road; a new or newly set end waits for the solver.
