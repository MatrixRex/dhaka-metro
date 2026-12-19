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
