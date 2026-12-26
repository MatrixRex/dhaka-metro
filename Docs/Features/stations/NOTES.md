# Stations: modular Dhaka Metro (MRT Line 6) station kit

Status: **in the game** at all 16 stations (`src/stations.ts`, side layout; the concourse, ground and
approaches are left out there). Agargaon uses the side layout until the game's tracks can split. The kit is
procedural three.js code in `src/stationgen/`. The offline viewer is `Station Preview.html`, built from
`tools/station-preview/`. In-game stills are in `previews/game/`.

```
node tools/station-preview/build.mjs           # writes "Station Preview.html" (≈0.85 MiB, opens from file://)
node tools/station-preview/verify.mjs          # stills of every view, both layouts -> previews/, report.json
node tools/station-preview/verify.mjs --night --island aerial platform   # a subset, 20:30
node tools/station-preview/verify.mjs --detail  # motion checks: clocks at two times, escalator frames 0.2 s apart
node tools/station-preview/verify.mjs --shells  # only the roof type 2 set ({layout}-shells-{view}.png); the default run includes it
node tools/station-preview/verify.mjs --vents   # roof vent close-ups, both roof types (vent-{shells,vault}-*.png, report-vents.json)
npx tsc --noEmit -p tools/station-preview/tsconfig.json
```

Preview controls: station list (all 16 Line 6 stations, Bangla and English, from `src/sim.ts`), island or
side-platform layout, one or two lifts on each side of the road (default one), roof type (vault with ridge
cap, the default, or green/red shells), roof edge (by layout, red, green), ten preset views (the tenth, "Road
side, oblique", is framed like roof-type2-vaults-streetview.png) (including a square-on side elevation from 120 m at street height and the
stair foot from the road, matching the Farmgate and Agargaon street views), Orbit or Walk/fly
(drag to look, WASD, Q/E, Shift, keys 1–3 put you on ground, concourse or platform level), toggles for
each scene group, the train and the people, and time of day (the game's `createDayNight`). The station
clocks start at the chosen hour and run on in real time; the escalators run. Press H to hide the panels.
The HUD shows draw calls, triangles and the station clock.

**People** (toggle "People, 1.7 m"): plain 1.7 m figures on the platforms (one under a clock and one under
an LED board) and on the footpaths, as a scale check. They are made in the viewer (`main.ts`, one
instanced mesh, one draw call) and are **not** part of the kit's output.

## How it is put together

```ts
import { stationSpec, createSignAtlas, createStationMaterials, buildStation } from './stationgen'
const spec = stationSpec('island', names)        // or 'side'; (kind, names, dims = dimsFor(kind), liftsPerSide = 1)
const atlas = createSignAtlas(names)              // 2048² canvas: name band, roundel, signs, LED boards, posters
const mats = createStationMaterials(atlas.texture)
const station = buildStation(spec, mats, atlas)   // { group, parts, stats, update, dispose }
scene.add(station.group)                          // group sits at x = 2.15, the centre between the game's tracks
mats.setNight(dayNight.state.lamps)
station.update(secondsSinceMidnight)              // every frame: clock hands and escalator steps
```

`update(seconds)` (= `mats.setTime`) sets two shared uniforms: the three hand angles (second hand ticks,
minute and hour hands sweep) and the escalator chain offset within one step pitch (0.5 m/s, 0.4 m pitch).
Every clock and escalator of every station built with the same materials follows them; nothing is updated
per object and there are no extra draw calls. The time is computed in JavaScript doubles, so it can run on
past 86400.

A `StationSpec` (`types.ts`) is the layout description: dimensions, track x, platform bodies and edges,
circulation sets (stairs and escalators, position, rising direction, stair side, widths, escalator count),
platform lifts, street entrances (side, z, direction, lifts, exit letter), the running direction of each
escalator, the roof type (`roofType`: `'vault'`, the default, or `'shells'`), the roof edge colour
(`roofEdge`: `'red'`, or `'green'` with red corner pieces; vault only), whether a glazed
band closes the platform level (`platformGlazing`), and which track the train uses. `dims.joints` lists the
frame lines with expansion joints (double piers). `layout.ts` makes the two standard layouts. Any of it can be edited before `buildStation` to
compose another station: move the entrances, change the circulation sets, add a lift, change lengths.

Every module writes into one `Ctx` (`geom.ts`): a matrix stack, primitives (box, quad, poly, prism, tube,
pipe, card, disc) with automatic metre UVs, and buffers keyed by scene group and material. `finish()`
merges each group into **one mesh per material** (surface, glass, sign, glow, move). Whole station: 17–18 meshes.

Moving parts (`Ctx.moving`): geometry authored in its own frame and written to the **move** material with
two extra attributes (`aMoveA`: kind and parameters; `aMoveB`: frame origin and yaw). Its vertex shader
places it: escalator steps slide along the chain path, clock hands turn about the face's normal. The move
meshes do not cast shadows (the shadow pass would see the stored frame-local positions) and are not
frustum culled. They exist in the `platform` group (clock hands) and the `circulation` group (steps).

Materials (`materials.ts`) follow `src/buildinggen`: a 16-layer 256² `DataArrayTexture` of albedo and
normal made in code (`textures.ts`: concrete, brick, granite, tactile, guidance strip, corrugated sheet,
brushed steel, ceramic tile, baffle ceiling, pavers, asphalt, paint, louvre, grass, plaster, wear masks),
selected per vertex by a part id. A table gives each part its texture scale, roughness, metalness and
normal strength. Outdoor concrete, brick, roofing and paving get rain streaks and stains in the shader.
Lamps glow, and lit interiors get a fill term that rises at night (`setNight`). Signs and LED boards are
cards on the canvas atlas (`signs.ts`).

**LED departure boards, exactly how they work.** Not a shader. Each board is a black box with two
textured quads (one per side), cut from the sign atlas: `ledNorth` and `ledSouth`, 1024×160 px each,
drawn once with canvas 2D (grey "Destination/Time" header, amber Bangla and English terminus name with a
glow, a fixed time, 11:20 or 11:24, and a 4 px dot-matrix grid on top). The quads use the `glow`
material (unlit `MeshBasicMaterial`, brightened at night by `setNight`), and all glow quads of a scene
group are merged, so **every LED board in a station is drawn in one draw call** (`platform:glow`, which
holds nothing else). All boards in a station share one image (the station's 2048² atlas). The atlas is made
per station because it also carries the station's name band, but the two LED images in it are the same for
every station (they show only the termini). Every platform edge in both layouts gets four boards
(z = −46, −14, 18, 50): 8 boards on the island, 8 on a side station (one truss per platform). The text does
not change at run time.

### Modules

| File | Parts |
|---|---|
| `structure.ts` | Fluted outer piers (the facade pilasters, one per frame line, two at each expansion joint: `pierLines`, `baySpan`), running full height to the platform parapet; one row of inner columns (`INNER_COLUMNS`) with heads, transverse and longitudinal beams (no secondary beams: the bays are 7.6–7.75 m), concourse slab, platform deck with the stair and lift wells cut out. `pier()` is reusable. |
| `facade.ts` | Long facades after the Farmgate side elevation, tiers in `TIER`: concrete beam, brick sill and a many-mullioned window row with a transom, concrete band, brick sill, two window strips (the upper one louvred in some bays, irregularly), brick band, concrete band at the deck, brick parapet with coping. A few bays solid brick (a fixed hash, the same every build). Glazed doors where footbridges arrive (the middle band and the sill are cut round them). Tiled concourse dado, plaster band and pilasters. End walls: two tiers of brick in a concrete grid on the same bands, white name band (Bangla, MRT emblem, English) proud of the pilasters, walls beside the track openings. |
| `roof.ts` | Roof type `'vault'` (roof-type1-interior-day/night.png): shallow sage-green vault on both sides, grey corrugated underside, fascia and gutters (red, or green with 5 m red corner pieces, `spec.roofEdge`). Ridge vent (`RIDGE`): the sheet is cut open along the ridge (|x| < `SPINE` = 2.7) the whole length, a low white kerb (0.1 m) closes the cut edges, and an opaque grey cap (top 0.72, underside 0.6 over the slot edge, 0.25 m wider than the slot each side, running 0.6 m past the roof ends) stands over it on short posts, four a bay each side; between kerb and cap edge an open air gap (about 0.4 m) runs along both sides; plates close the slot at the gables. The cap's underside is `PART.skylight` (daylight comes in through the gaps: bright from below by day, dark at night) with purlins along and tubes across. Steel (`ARCH`, `archGeom`): white tubular arches hung 1.2 m under the sheet on short struts to grey purlins, one on every pier line (two at the expansion joints) and one at every mid-bay. On a pier line the arch is one swept tube (`Ctx.pipe`) from pier to pier: the column rises straight, bends (quadratic, tangent to the arch) into the arch, and a second curved tube leaves the column outwards to an eave tube; mid-bay arches start on the edge beam at the bend. V braces from the columns to the edge beam at mid-bay (Farmgate). A ridge truss sits on the arch crowns under the ridge cap; an arched lattice truss under the gable at each open end; OHLE droppers, contact and messenger wire. Side layout: the window ribbon (`GLAZING`, below). `lightingTruss()`: a 0.9 m triangular Warren truss with downlights, hung on rod pairs from every arch. Dispatches `'shells'` to `roofShells.ts`; the overhead line (`overheadLine`) is shared. |
| `roofShells.ts` | Roof type `'shells'` (roof-type2-vaults-streetview.png, roof-type2-interior-diagrid.png): a tall elliptic barrel vault (eave 3.4 open sides / 4.9 over the window ribbon, base crown 12.0), one corrugated shell on every frame line, green and red alternating (the ends green). Each shell springs from a coloured box shoe on the pier at both eaves, narrow there and widening in a V to the full bay at 42 % of the rise; above that the shells meet edge to edge, each cambered along the line (scalloped top). Between the shells, over every bay and side, a wide pointed glazed arch (5-row triangulated facets and bars) on a grey eave beam; thick rims along the glass edges; white downpipes; the red leaves end at |x| = 7.5 m (`SHELLS.leafTip`), so the crown is green all along; four crown vents (`VENT`, `ventCentres`, `roofVent`; roof-type2-bijoy-sarani-satellite-annotated.png, roof-type2-crown-openings-*.png): diamonds in plan centred on the crown over frames k = 3, 9, 15, 21 (red shells), ±7 m across and ±1 bay along the station, straight edges in plan. The diamond is really cut out of the top sheet and its underside (the sheet is built in pieces on the arch rows: the crown rows are placed by plan distance with rows exactly at the leaf tip, the vent corner and where a vent edge crosses from one shell to the next, so the cut runs through mesh vertices and the pieces share their samples with no slits); the cut-out piece, with the same scalloped curvature, is lifted 0.5 m along the vault normal as an opaque off-white corrugated panel (`C.ventPanel`), with a white edge band; a green kerb 0.1 m high closes the cut, and posts at the corners and every other row carry the panel; the gap between (about 0.3 m) is open. Panel underside `PART.skylight` (bright by day, dark at night). The diagrid runs on under the opening; the earlier lens-shaped roof lights are gone. All shell undersides are now offset along the vault normal (as the rims) rather than straight down; at the ends a green gable band and a glazed tympanum above the overhead line (from 6.6). Inside: a cream diagrid (two rib families, a third of a bay apart, passing through every glass apex) and thick paired legs under the shell edges down onto the shoe posts. Side layout: the eave is 4.9 (was 4.4) so that the window ribbon has open air above it. Hangers and droppers end on the diagrid (`shellHangTop`). Side-platform lifts are 0.8 m lower under the eave. |
| `platform.ts` | Trackway (bed, plinths, rails, baseplates, drain), platform bodies, granite floor, coping, tactile strip, half-height platform screen doors aligned to the six-car train's doors (fixed panels with posters, control posts, glazed leaves), granite benches on white blocks, two-faced hanging clocks with working hands, LED departure boards on a hanger frame under the lighting truss, roundels, hanging direction signs, bins, lighting trusses, toilet block and red-door rooms at the ends, women-only car sign. Clocks hang from the truss (side) or a rafter (island centre line); signs hang from the nearest rafter (`roof.ts`: `rafterLines`, `nearestRafter`, `hangTop`). |
| `vertical.ts` | `stairRun` (flights and landings to any height), `escalator` (running up or down: moving steps, see below), `liftShaft` (any stops, granite cladding, stainless doors), `circulationSet` (escalators plus stair through a deck well, glass balustrades), well rectangles. |
| `concourse.ts` | Architecture only: clad columns, linear baffle ceiling with LED strips and sloped plaster soffits. The game camera never enters the concourse, so its fittings (fans, fare gates, ticket offices, vending machines, info boards, screens, hanging signs, plant rooms, fire cabinets, tactile paths) were removed. Floor in `structure.ts`, wall linings and windows in `facade.ts`. |
| `entrance.ts` | Street entrances: stair on the footpath along the station, coming down towards the middle. At the foot a covered apron with a collapsible lattice gate and the green station sign with the exit letter (A–D); a green arched corrugated canopy, low over the foot, rising in a hump and then straight up the flight on slanted white posts with lattice struts; solid light-grey panels along the lower sides. Covered landing at concourse level (brick parapet, white posts, flat green roof); short footbridge with a brick parapet band and a flat green roof to the facade doors; brick lift tower just beyond the landing. |
| `ground.ts` | Road under and around the station: carriageways, median and pier strips with planting and black/white kerbs, lane markings, footpaths with pavers and guidance line, railings, zebra crossings. Approach viaducts: split box girders on portal frames (island) or the standard deck on hammerhead piers (side). |
| `kit.ts` | Palette of styles (colour + part id). |
| `index.ts` | `buildStation`, groups, exports. |

Scene groups (preview toggles): `roof`, `platform`, `circulation`, `concourse`, `facade`, `structure`,
`entrances`, `ground`.

### Escalators

Each escalator's steps are one strip of identical blocks (0.4 m pitch, 0.4 m tread, riser at the back,
yellow edge) in the move material; the vertex shader (`materials.ts`, `MOVE_PARS`) slides every block
along the chain path by `uEscShift` (and the running direction). The path, in the escalator's frame: from
under the lower comb plate (z = 0.4), flat for 0.8 m past the comb, the bottom bend at z = 1.6, 30° up
through the rise, flat for 0.8 m past the top bend, then under the top comb plate. The path is rounded up
to a whole number of pitches, and each step only wraps to the start once its whole tread is under the top
plate, so the loop is invisible. Tread tops stay 1 cm below the comb plates' top and inside the skirts, so
nothing pokes through. The comb plates were shortened to 0.8 m to show the flat steps (yellow comb edge).
The rubber handrails are static (plain black, motion would not show without a texture). On the island,
each set has one up and one down; on side platforms each platform has one up set and one down set
(`Circulation.running`).

### Hanging heights (platform floor = 0)

From int002, int017 and int019 with people as the scale: clock centre 3.4 m, LED board centre 3.2 m,
hanging wayfinding sign centre 3.1 m. The rods and frames run up to the lighting truss's bottom chord
(6.05 m above rail) or to the rafter above, with no intersections (checked in the stills).

## Dimensions and sources

Coordinates: station-local x across the line (0 between the tracks, the group is placed at game x = 2.15),
y up with rail top 0 (game convention), z along the line, z = −chainage.

| Item | Value | Source |
|---|---|---|
| Rail top | 0 | game |
| Ground | −14 | game scenery `base` |
| Platform floor | +1.09 | game (`scenery.ts` platform box) |
| Platform edge from track centre | 1.59 m | game |
| Track spacing (side layout) | 4.3 m, tracks at ±2.15 | game |
| Roof length | island 186 m, side 183 m (`dimsFor(kind)`) | satellite measurement aligned to the station axis, ±1 m: Agargaon roof 186 × 28 m, Shewrapara 183 × 25.4 m |
| Roof eave half-width | island 14 m, side 12.7 m | satellite measurement (28 m and 25.4 m overall) |
| Box (facade face) half-width | island 11 m; side 10.2 m (narrowed with the roof) | photos (ext018, ext027, aer009), estimated; side scaled to the 25.4 m roof |
| Frame spacing | length / 24 (7.75 m island, 7.63 m side); expansion joints with double piers on frame lines 6 and 18 (6 + 12 + 6 bays) | Farmgate side elevation (farmgate-streetview-side.png): 24 equal bays of ≈7.5 m, double columns after bays 6 and 18 |
| Facade tiers (y, rail = 0) | beam −9.3/−7.6, brick sill to −6.85, windows to −5.45, band to −4.8, sill to −4.45, strips −4.45/−3.65 and −3.6/−2.8, brick to −1.75, deck band to −0.55, parapet to 1.05 (side) or 2.6 (island) | Farmgate side elevation, squeezed into the game's levels (below) |
| Platform window ribbon (side, both roof types) | brick parapet to 2.3 (1.2 m over the platform floor), windows 2.3 to 3.9 (head 2.8 m over the floor): small panes to a transom at 2.62, tall panes, 0.22 m white head (roof-edge colour on its outer face); open air above to the roof, the columns passing through | roof-type1-interior-night.png (the head sits below the hanging signs, judged against the fence and signs), Farmgate side elevation (small panes under a transom) |
| Vault arches | centre line 1.2 m under the sheet top, r 0.22 (mid-bay 0.2); column straight to ≈6.9 (side) / 7.0 (island), bend reaching the arch 2.2 m inside the column line | roof-type1-interior-day/night.png, estimated |
| Street entrances | landings centred at ±(length/2 − 6.5 bays) = ±42.6 m (island), ±41.9 m (side), in the bay inside each expansion joint; stair runs along the footpath down towards the middle; stair centre 19.6 m from the line; exits A (west, −z), B (west, +z), C (east, +z), D (east, −z) | Farmgate side elevation (landings ≈40–46 m from the centre); the letters are made up |
| Street lifts | one tower per road side by default (on the −z entrance), beyond the landing; option 2 | Farmgate side elevation shows one tower on that side, just outside a landing |
| Roof edge | side: red all round; island: green with 5 m red pieces at the corners | Farmgate side view (red); Agargaon street views (mostly green, red at the corners) |
| Agargaon approach girder centres | ≈14 m apart (tracks ±7.09) | satellite measurement, matches the model |
| Concourse floor | −7.2 (6.8 m above road) | photos, estimated; guess |
| Concourse ceiling | −2.9 / baffles at −2.3 | int024, int060–073; guess |
| Platform deck top / underside | −0.54 / −1.6 | game deck (`guideway`), extended |
| Eave / crest | +8.6 / +11.0 | aer006, aer012, platform-5; guess |
| Public platform | 126 m (±63) | six-car train is 120 m |
| Island platform (Agargaon) | 11 m wide, tracks at ±7.09 | photos of the split approach (ext024, ext025); width a guess |
| Side platforms | 6.06 m wide each (track side 3.74 to 9.8); sets at x = ±7.4, lifts at ±8.6 | guess, fitted to the narrower box |
| Stairs | 0.155 m risers, 0.30 m goings, ≤28 risers a flight, 1.6 m landings | common practice; guess |
| Escalators | 30°, 1.65 m wide | common practice |
| PSD height | ≈1.55 m | platform-5, platform-10 |
| Clock / LED board / hanging sign centres | 3.4 / 3.2 / 3.1 m above the platform floor | int002, int017, int019, people for scale |
| Train | the game's `createTrain` six-car set, front at z = −60 | `src/train.ts`, `src/consist.ts` |

Photo notes behind the look: Farmgate side elevation and plan (`farmgate-streetview-side.png`,
`farmgate-satellite.png`): 24 bays, expansion joints, facade tiers, glazed platform band, roof posts with V
braces, red roof edge, entrance landings and stairs, one lift tower; Agargaon street views
(`agargaon-streetview-entrance.png`, `agargaon-streetview-south-end.png`): stair foot canopy and hump, grey
side panels, lattice gate, green name sign, footbridge, green roof edge with red corners;
green vault and red fascia (aer006, aer009, aer012; the glazed spine read from them was replaced by the solid ridge cap of roof-type1-aerial.png);
fair-faced concrete frame, terracotta brick, light brick stripe, louvres and two window rows
(ext018, ext019, ext027); fluted outer piers (ext029); end wall and name band (ext028 and
`agargaon-metro-station-exterior-view.jpg`); beam grid under the concourse (ext021); split approach
girders on portal frames at Agargaon (ext024, ext025); entrance canopies, footbridges, lift towers
(ext004, ext027, ext034, int081, aer009); platform roof, tree columns, PSDs, benches, clocks, LED boards,
roundels, end rooms (platform-5, -10, -21, int006, int014, int030); concourse tiles and baffles
(int024, int025, int043, int060–073). The diagrid roof in
int092–int100 belongs to another station and was not used.

## Guesses (no photo, or the photos do not settle it)

- All heights of the concourse level and the roof (the frame spacing is now measured: 24 bays).
- Island platform width and how far the tracks spread at Agargaon.
- The other road side's entrances mirror the Farmgate side (no photo of it); the exit letters.
- Lift positions: one tower per road side by default (parameter), on the −z entrance on both sides; one
  platform lift per platform.
- Which bays are solid brick or louvred (irregular in the photo; a fixed hash in the kit).
- Circulation at z = ±27, escalators plus stair; side layout has one escalator and one stair per set,
  rising towards the middle.
- Toilets at the north end of the platform, staff rooms at the south end.
- Approach viaduct shapes, pier and portal frame sizes, and the road cross-section.
- Side-station box width and platform width (only the roof was measured).
- Poster and LED board contents (made up; no real brands).

## Known gaps and weak points

- **Farmgate is taller than the kit.** Its side elevation shows three window tiers (concourse window row,
  then two strips under a brick/louvre band) and about 25 m from the street to the roof edge, against the
  kit's 22.6 m. The concourse and platform levels are fixed by the game, so the kit keeps them and squeezes
  the tiers into the 5.6 m between concourse floor and deck: a concourse window row and the two-strip upper
  tier (which looks into the ceiling void), with the brick parapet doubling as Farmgate's upper brick band.
  This may be a Farmgate-specific difference (its concourse looks higher: its stairs run ≈22–25 m, the kit's
  15 m plus a 3.2 m apron for a 6.8 m rise at 0.155/0.30 steps). If other stations show it too, the
  game's levels would have to change. Compare `previews/side-elevation-vs-farmgate.png`.
- Agargaon keeps open platform sides (its platform photos); only the side layout has the window ribbon.
- **Window ribbon and vault interior (Dec 2026, roof-type1-interior-day/night.png, roof-type1-end-outside.png).**
  The glazing that reached from the parapet to the roof is now a low ribbon on a 1.2 m parapet (`PARAPET.glazed`
  2.3, `GLAZING`), open above; the vault's tree columns and rafters became columns that bend into arches
  hung on struts, with mid-bay arches, outward branches, purlins, a ridge light and a deeper lamp truss.
  Compare `previews/roof1-interior-day-vs-reference.png`, `roof1-interior-night-vs-reference.png`,
  `roof1-end-vs-reference.png`, close-ups `side-window.png`, `side-window-shells.png`, `side-window-out.png`,
  `side-day-night.png` (ridge light dark at night). Still different: the real arches are a little
  denser and their struts more numerous; the real sheet and steel read greyer at night (the kit's
  station fill lights them almost white); the lamp truss in the photos is flatter (a planar
  girder); the ribbon height is read off one night photo and Farmgate, not measured.
- **Roof vents (Dec 2026).** The real vents are opaque panels cut out of the roof and lifted a little,
  leaving a gap for hot air; from inside they only look white because of the daylight exposure. Shells:
  four diamonds measured from roof-type2-bijoy-sarani-satellite-annotated.png (0.185 m/px, 24 bays of
  ≈7.6 m): centred on the crown over frames 3, 9, 15, 21, ±1 bay along, ±7 m across in plan; the red
  leaves end at 7.5 m from the centre line. Vault: the ridge is an open slot under a raised cap on posts
  (no solid upstands). Compare `previews/vent-shells-top-vs-satellite.png` (same scale),
  `vent-shells-aerial-vs-reference.png`, `vent-shells-inside-vs-reference.png`,
  `vent-vault-outside-vs-reference.png`, `vent-vault-inside-vs-reference.png` and the close-ups
  `vent-{shells,vault}-*.png` (`verify.mjs --vents`). Still different: on the satellite the shell roof
  reads wider (≈26 m against the kit's 22 m, probably skew in the image) and the diamonds look a little
  rotated; in roof-type2-crown-openings-aerial.png the panels read as rounder humps; the gaps are
  read off nothing (0.3 m shells, 0.4 m vault), kerb and post sizes are guesses; the panel's shadow
  edge shows shadow-map steps on the sheet from close up (renderer, not geometry); from far below the
  vent outline shows its 0.9 m row facets.

- **Roof type 2 ('shells') guesses.** Only two photos (one street view, one interior; neither says which
  station). Vault height and profile, eave heights, apex height, shell camber, the end closure (no photo of an end: green band plus a glazed tympanum) and the diagrid density
  are read off the photos or made up. Compare `previews/side-shells-roadside-vs-reference.png` and
  `previews/island-shells-platform-vs-interior-reference.png`. Still different from the photo: the real
  station's facade is a storey lower against its roof, so from the street the roof takes a larger share of
  the view; the glazed triangles read lighter than the photo's dark reflecting glass (the diagrid behind
  shows through); the shells' edge trims are thinner; no ridge element along the whole top, only the
  crown vents.
- **Roof type 1 adjusted (roof-type1-aerial.png, roof-type1-roofless-frames.png).** The open glazed spine
  became a solid grey ridge cap (the aerial shows no skylight; since Dec 2026 raised on posts over an
  open slot, see Roof vents), the sheet a duller sage, a ridge truss and
  gable trusses were added. The side layout keeps the red edge by default (Farmgate's side view); the aerial
  station's green edge is `roofEdge: 'green'`. Before: `previews/roof1-before-{island,side}-aerial.png`;
  after and reference: `previews/roof1-aerial-vs-reference.png`.

- **Island layout not in the game.** For a drop-in, the station's own trackway and approaches must match the game's
  guideway. At Agargaon the game's guideway does not split the tracks (they stay 4.3 m apart), so the
  island layout needs the guideway to diverge either side of the station; the side layout fits the game's
  tracks as they are. The game's night fill (`uStationBox`) already matches a station centred like this.
- Night: the game's 20:30 light is used as is. The concourse lights the inside, but the windows do not
  read as lit from outside, and there are no real light sources (no point lights, no light cones).
- The train's glass is a plain transparent material (the game uses probe reflections, `probes.glass`);
  the steel is the game's texture, inlined.
- Ground and roads are left as they were (the game has its own): a flat green plane beyond the
  footpaths, no trees, buildings or traffic. The side layout's narrower box now puts its outer piers
  partly on the road's planting strip edge (x = 9.4–10.6 against a strip from 10.0).
- Simplified: escalator handrails do not move, lifts have no cars, PSD leaves do not open. Signs are
  drawn, not modelled letters. The concourse has no fittings at all (by design).
- No LODs. Station only (no ground) is about 170k (island) to 179k (side) triangles in 17–18 meshes with
  the vault roof, 184k / 194k with the shells; with the ground 281k / 291k (vault), 296k / 305k (shells).
- Tone: the platform roof underside
  is a flat grey rather than the silver corrugated sheet. Brick panels have no rain staining variety
  between bays.

## Numbers (1600×900, Chrome, D3D11; report.json)

Dec 2026 (roof vents): station meshes unchanged (17 island / 18 side with the vault, 18 with the shells).
Roof group vault 41.4k island / 46.5k side (was 39.6k / 44.7k: slot kerbs, posts, gable plates), shells
58.8k island / 63.9k side (was 55.9k / 61.0k: the cut sheet in pieces with matching samples, finer crown
rows, panels, kerbs, edge bands, posts; the lenses removed). Whole station 283k / 293k (vault), 300k /
309k (shells), ground included.

Dec 2026 (window ribbon, vault interior, crown lenses): station meshes unchanged (17 island / 18 side);
roof group vault 39.6k island / 44.7k side (was 28.4k / 33.7k: arches with struts, mid-bay arches, outward
branches, ridge light), shells 54.8k island / 59.9k side (was 49.1k island); platform +0.8k (deeper lamp
truss); facade +0.6k (taller glazed-side parapet). Preview scene 76–103 draw calls (unchanged). The older
figures below predate this.

Whole preview scene, including the train, the people and the shadow pass: 76–103 draw calls,
0.44–0.50 M triangles a frame depending on the view. The station itself is one mesh per scene group and
material (17 island / 18 side with the vault, 18 with the shells): island 271k triangles (ground 112k,
platform 37k, structure 30k, roof 29k, entrances 26k, facade 22k, circulation 9k, concourse 6k); side layout
280k (platform 40k, roof 34k with the glazed band, structure 29k, entrances 26k, facade 20k, circulation
12k). Roof group by type: vault 29k island / 34k side (was 36k / 41k with the glazed spine and its bars),
shells 40.5k island / 45.4k side, both two meshes (surface, glass); the island vault no longer has glass in
the roof group (one draw call fewer). The 24-bay facade, the doubled piers and the new
entrance parts (gates, panels, landing roofs) added about 30k over the 15-bay version.

## Files

- `src/stationgen/*` — the kit
- `tools/station-preview/` — `main.ts`, `preview.html`, `build.mjs`, `verify.mjs`, `tsconfig.json`
- `Station Preview.html` — built viewer
- `Docs/Features/stations/previews/` — stills `{island,side}-{view}.png` (views include `elevation` and
  `entranceFoot`), comparisons `side-elevation-vs-farmgate.png` and `entrance-vs-agargaon.png`, checks
  `side-entrance-above.png`, `side-landing-lift.png`, `side-footbridge-door-inside.png`,
  `side-glazing-lift.png`, `island-roof-edge-corner.png`, night set `*-night.png`, roof type 2
  `{island,side}-shells-{aerial,roadside,elevation,street,end,under,platform,platformEnd}.png` (night:
  `*-shells-{aerial,roadside,platform}-night.png`, `report-shells-night.json`), comparisons
  `side-shells-roadside-vs-reference.png`, `island-shells-platform-vs-interior-reference.png`,
  `roof1-aerial-vs-reference.png`, `roof1-before-{island,side}-aerial.png`, roof vents (`--vents`)
  `vent-shells-{top,top-close,outside,outside-low,corner,inside,inside-up,inside-edge,inside-night}.png`,
  `vent-vault-{top,outside,end,inside,inside-gap,inside-night}.png`, `vent-shells-top-vs-satellite.png`,
  `vent-{shells-aerial,shells-inside,vault-outside,vault-inside}-vs-reference.png`, `report-vents.json`,
  motion checks (`--detail`) `island-clock-1008.png`, `island-clock-1442.png`, `island-clock-1442-back.png`,
  `island-escalator-{a,b}.png`, `island-escalator-top-{a,b}.png`, `island-people-clock.png`,
  `side-clock-1442.png`, `side-people-led.png`; `report.json`, `report-night.json`, `report-detail.json`
- `Docs/Features/stations/refs/` — reference photos and contact sheets
