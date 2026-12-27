# Special track layouts in the Metro Editor demo: plan

GOAL: user lays any number of hand-set extra tracks and crossovers beside the two running lines; deck, supports, wires follow; presets for Agargaon (3 tracks) and Uttara North (4 tracks) on their real sites; drags redraw only tracks/deck edges, live, in 2D and 3D; extra tracks are scenery (no trains). Nothing is chosen or moved automatically; problems are warnings only.

## A. Pure model
1. New `src/metro/turnout.ts` (no imports): move the Lead maths of `crossoverLead` (`src/viaductgen/crossover.ts`) as `lead(D, ratio, R)`; add `leadAt(ld, x)` closed-form offset (arc, straight, arc); crossover.ts keeps `crossoverLead` as a wrapper with its defaults.
2. New `src/metro/tracks.ts` + `tracks.test.ts`. `at` = metres from station centre, + with travel.
   - `TrackRef = 0|1|string` (0 left, 1 right running line, or extra id)
   - `TrackEnd = {kind:'join',to,at} | {kind:'station'} | {kind:'buffer',at} | {kind:'line'}`
   - `TrackPoint = {at,u,carry:'deck'|'single'}` (carry holds to next point, first also covers before it)
   - `ExtraTrack {id, points (rising at), start, end}`; `Link {id, from, to, at}` (toe on `from`, far toe derived; scissors = two links)
   - `placeTracks({spreads,centre,half,length,tracks,links}) -> TrackLayout {tracks:{id,s0,s1,u(s)}[] including running lines from halfAt, switches, zones, warnings}`
   - Between points: quintic ease from spread.ts. A join is a 1:9 lead measured from its parent (u = uParent(s) ± leadAt), then eased into the first point.
   - A zone covers a turnout toe to lead end +12 m each side, merged, clear of the station.
   - `leastRadius(du,L) = L^2/(5.77*du)`.
   - Warnings: centres < 3.6 m outside zones; join separation < 2.4 (not built); parent not parallel along lead (slope > 0.01); turnout on curve < 1000 m; point inside station; lead passes first point.
3. `girdersOf(layout,a,b,spreads)`: track groups per bay. Neighbouring tracks share a girder when: an extra beside them is 'deck' in the bay; a turnout joins them there; both are running lines and the bay is not wholly in the apart range; or separate girders would collide (gap < 0.1). Edges = outermost track ±2.935, or ±2.85 for a lone track. A buffer-ended track keeps its deck to the end of its bay.

## B. Kit (additive; with no layout the output must be identical: same triangle counts and crossoverPlan results)
4. crossover.ts: extract `railPlan({rails,switches,x0,x1,centreOf})` from `crossoverPlan`; switches name main/branch routes instead of hard-coded main0/main1; machine positions use main track's u at toe. Split the rails/blades/machines/bearers part of `crossover()` into `drawRailPlan(ctx,map,plan,{joints})`; girder joints become extra forcedGaps.
5. New `src/viaductgen/trackwork.ts`: `trackwork(ctx,path,pieces,layout,plans)` replaces trackway for the whole line only when a layout is given. Rails are true perpendicular offsets (x - a sin h, u + a cos h), sampled once per track; plain rail and zones read the same graph so end rings are shared. Zones use drawRailPlan; elsewhere plinths/rails/baseplates from track.ts extracted into a shared helper. Cable troughs only outside each girder's outermost tracks. bufferStop(), plain box at LOD2.
6. types.ts: `DeckPiece {type:'deck', length, girders: TrackRef[][]}` in PieceSpec; extend the switches tsc lists (incl. pieceLabel in index.ts).
7. layout.ts `layoutLine(specs,start=0,tracks?)`: for 'deck', T(s) is the running offset; each group one run with c=(l+r)/2, e=(r-l)/2, b=e-2.485, w=e-1.485; lone track uses singleBox; bearings at most 6 m apart across a wide box; a girder outside the station box gets its own pier 1.2 m before the station face; girder.ts: skip the joint seal where the previous bay's groups differ.
8. Catenary: extend mastReach (layout.ts) and mast (ohe.ts) for 'deck': group with extra tracks gets portalMast from outermost-2.3 to outermost+2.3 with one boomRegistration per track; lone track a pole on its outer side; plain pair keeps the span's style; skip a registration within 0.9 m of another; trackWires for extra tracks and links after crossoverWires: small lifts, raised ends at joins, anchored at station and buffer.
9. index.ts buildLine: `LineOptions.tracks?: TrackLayout`; compute rail plans once before the LOD loop, append layout.warnings. Do not touch game.ts.

## C. Demo
10. model.ts: replace SURVEY with PLACES (name, from, to, station centre chainage): Shahbagh as now; Agargaon 10054–10974 centre 10334.2; Uttara North -398–690 centre -60 (verify against the data). DemoModel gains place, tracks, links; NAMES per place (also scene3d.ts, plan2d.ts, panel title); APART.max 400, APPROACH.max 250; pure ops add/remove/set track, point, end, link; drags round to 0.5 m along, 0.1 m across; frameApproaches also frames pillars under any wide or separate girder; setting PillarSet.legMid also stores current left and right; layerTexts writes tracks and links on the station; existing PRESETS unchanged (tests use them).
11. LAYOUTS presets (photo estimates):
    - Agargaon: island, north {length 90, apart 60}, south {length 160, apart 350}; track M joins line 0 at 100, points (190,u0,deck),(215,u0,single), buffer at 435; link from line 1 to M at 115.
    - Uttara North: kind 'side' (the running pair stays close on one middle deck); south side two tracks from the station, points (95,±11.3,single),(215,±6.45,deck), each joins its running line at 625; north side two tracks from line's end to the station at ±11.3, single then deck from -260 to -145 then single, a link from each to its running line at -258, scissors between the running lines at -250.
    - Check numbers against the satellite layer and correct them.
12. pieces.ts: where an extra track or link touches the bay emit 'deck' with girdersOf; else spreadPiece as now.
13. edit.ts: derive adds layout; cache sampled curve by points array (a track drag must not refit the line); replace deckAt with `edgesAt(m,s): [l,r][]`; hits track-point, track-end, link, track; dragging a track's line adds a point, Ctrl-click removes a point, Del removes the selected track/link; extra tracks hit before the control line.
14. plan2d.ts, scene3d.ts: draw every track and girder edge, switch toes marked, "Extra tracks" layer; track drag ghost shows only tracks and deck edges, rebuild on release; 3D click within 1.2 m of an extra track selects it.
15. metro-edit.ts: "Place and layout" list (switching saves a draft per place then location.reload()); buttons add track, add crossover, scissors; track panel with ends, joins-to, points (along, offset, girder), least radius, warnings; replace the shared "Single girders m" slider with a "Tracks apart m" slider per side (keep the North end / South end rejoin-or-apart choice); __metroDemo hooks. Make the deck edges in 2D clearly visible over satellite imagery.

## Verify
`npx tsc --noEmit`; `npm test` (add tracks.test.ts, spread.test.ts, spread-pieces.test.ts to package.json; known unrelated failures are road timing limits in `src/roads/*.test.ts`); `npx vite build`; `node tools/viaduct-preview/crossovercheck.mjs` (existing cases unchanged; add both presets' zones to overlap/tread/flangeway checks at three LODs) and `roadcheck.mjs`; `node tools/studio/verify-metro-demo.mjs` (update its draft key); new `tools/studio/verify-metro-tracks.mjs` (load both layouts, drag a point in 2D and 3D, tracks move before release, undo; screenshots from above at the photos' framing, street, deck level, far, low sun). Shots as `Docs/Features/metro-editing/shots/tracks-*.png` (folder stays untracked), compared critically with the user's photos: gaps, floating rails, z-fighting, wires through masts, unsupported decks. Report triangles and draw calls.

Commit after stages A, B and C (no push).
