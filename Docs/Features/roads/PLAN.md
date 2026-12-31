# Roads: plan
_2026-12-18. Draft; no code yet._

## Problems
- No footpaths or medians.
- Broken surfaces: one strip per OSM way, also cut every 200 m, nothing joining the ends; UVs restart at every piece; junctions are overlapping strips.
- Poor textures.

Not in scope: one-way traffic, flyovers (splines store height so they can be added later).

## References and measurements
- The user supplies street views and satellite views; we measure. Kept in `Docs/Features/roads/refs/`.
- Satellite: straight down, scale bar visible, place named.
- Street view: along the road both ways, plus close views of surface, kerb, median and footpath.
- Measured: carriageway, lane, footpath and median widths, kerb height and paint, spacing of poles and railings. Scale comes from the scale bar, checked against OSM distances.
- Widths go in one data file, per road and chainage range, with defaults per road type.

## Mirpur 10 (from `refs/NOTES.md`)
- Measured on a road without metro piers: 25 m including a 3 m median.
- Under the line: **26 m including a 4 m median**, so that a single centre pier (3.7 m with clearance) stands in it. Carriageways and footpaths are unchanged; the road grows outward. Footpath 5 m each side (to confirm): 36 m overall.
- Medians: metro railing type (under the line), concrete wall type.
- Edges: black and white kerb, two-step kerb with drain intakes, yellow guard rail.
- Side roads: the footpath and kerb turn the corner; no median or markings.
- Surface: patched asphalt, sandy dust, litter in the gutter, WASA manholes, slotted drain covers.

## Network (offline bake)
- Fetch roads into a separate cache and bake to a separate file, so buildings do not change.
- Join ways into splines, cluster nodes into junctions, pair parallel carriageways into one road with a median. Under the metro the median is centred on the piers.
- Cross-section: footpath, kerb, carriageway, median, carriageway, kerb, footpath. Footpaths narrow beside buildings.
- Junctions: cut arms back and fill with one polygon with rounded corners. Hand overrides for Mirpur 10, Farmgate, Shahbagh and other large ones.

## Meshes and modules
- Extrude surfaces, kerbs and median walls along splines, built in a worker.
- Instanced modules: median railing and planting, lamp posts, utility poles, bollards, drain covers, bus bays.

### Utility poles (`src/roads/props-models.ts`, placed in `src/roads/props.ts`)
Round spun-concrete shaft, 10.5 m, tapering from 0.274 m at the foot to 0.18 m at the top: 36 sides at LOD0 (10 degrees), 18 at LOD1, smooth shaded; grime pieces share their rings, the white band is a colour edge on duplicated rings. Everything attaches by angle (0 faces the road): prints curve round it in 10 degree columns (20 at LOD1) with u by arc length and height from the print's aspect, so nothing stretches; clamp rings (16 sides, rounded, edges sunk in the shaft) carry the cables at their middles; straps and meter box are boxes standing out radially, sunk 1 cm in.
After `refs/pole-messy-wires-coils.jpg` and `refs/pole-posters-cable-bundles.png`. Seven in ten poles are messy, the rest cleaner, by a seeded hash per pole; each then takes one of `POLE.messy` (12) or `POLE.clean` (4) layouts, the same layout for LOD0 and LOD1 (32 cached models).
- Messy: 12-17 bills and wide posters curved round the shaft in layers (each 4 mm out from what it overlaps, slight lean, faded by vertex colour), one or two strip banners, stickers, a bundle up -X into a junction box, one or two up a Z face, a meter box, 4-7 coils of spare cable (2-3 turns each, closed round sweeps) hung from the clamp rings, sometimes a transformer (one or two cans) or a street light. Clean: a sticker or three, sometimes one old bill, one bundle. Both: grime by vertex colour up a shaft cut into stacked pieces (dark foot, hand height, blotches; streaks on messy poles), dirty white band.
- Wires: `POLE.wires` lists every attachment, each on a clamp ring (power on the arms' insulators). Shared ones are on every pole; `messy` ones only on messy poles, and a span uses them only between two messy poles, so every wire ends on a clamp at both poles. Telecom cables are round (three-sided sweeps), thick ones bundles of three; sags vary, about one in six droops 1.7 times more, none hangs below 3.2 m. Some spans carry a coil of spare cable. Wires are LOD0 only; the crossbeam/under-line check covers the widest attachment offsets.
- LOD1 keeps the silhouette and colour: shaft in pieces with the same grime and band, arms, transformer, light, posters as a sleeve of whole bills in rows of three right round (nine 40 degree columns, 1 cm off), the three biggest coils as single loops, junction box and the long bundle.
- Prints (bills, posters, strips, stickers; torn, with old paper showing) are cells along the foot of the print atlas, drawn by `tools/road-textures/process-props.mjs`. Triangles: messy LOD0 about 2,800-3,300, LOD1 about 410-465; clean LOD0 about 975-1,000, LOD1 about 190-195; a 32 m span about 1,260 between messy poles, 410 otherwise.

## Textures
- Gemini, through `agy`, using the street views as references.
- Set: asphalt (worn and patched variants), footpath pavers, kerb and median paint, concrete, soil.
- Per material: albedo, normal, height/cavity. Seamless, flat lit, no baked shadows.
- Test one material first: check tiling and that normal and height line up with the albedo. If the normal does not, derive it from the height with a script.
- No roughness maps. Roughness is computed in the shader from the material, cavity and wear. (The current asphalt does have one, from Poly Haven; it goes.)

## Weathering (one shared road shader)
Low resolution; believable from the train is enough.

| Effect | Driven by |
|---|---|
| Dust and dirt | kerb distance, cavity |
| Wheel tracks (darker, smoother) | position across the lane |
| Grunge, stains, tonal patches | world-space noise |
| Repair patches, cracks, potholes | decal atlas; random, more at junctions and bus stops |
| Leaf litter | decal atlas; near trees, along kerbs |
| Debris and rubbish | decals and a few instanced pieces; along kerbs and medians |
| Lane markings | shader, worn by the same masks |

Bake supplies per-vertex kerb distance, lane position and junction/tree weights. Placement is seeded, so it is the same every run. Potholes are painted (normal and cavity), not cut into the mesh.

## LOD
| Distance | Contents |
|---|---|
| Near, to about 150 m | raised kerbs and footpaths, all modules, decals |
| Mid, to about 600 m | flat surfaces, low median, large poles |
| Far | main roads and medians, plain colour variation |

## Budget
Last measurement: 298 of 300 draw calls, 2.25M of 2.5M triangles (median frame, worst view). Roads merge into one or two meshes per chunk with few instanced types. Measure at every step; draws may need saving elsewhere.

## Steps
1. Top-down preview of the whole network (`tools/road-preview`); check joins and junctions.
2. Texture test with one asphalt set and the weathering shader in the preview.
3. Finished block at Mirpur 10, 6.70 to 7.00 km, with performance measured.
4. Whole line.
5. Move traffic, tree placement and the map view to the new network; remove the old roads.
