# Map data

The single source of the map: one JSON file per layer, one feature per line, so that a change to
a feature is a change to one line in git. `npm run map:bake` writes the metro track (`src/route/line6.data.ts`, `scripts/map/bake-line.mjs`), then packs these files into
`public/route/corridor.bin.gz`, `public/route/roads.bin.gz`, `src/landmarks.data.ts`,
`src/footbridges.data.ts`, `src/metro/pillars.data.ts` and `src/walls.data.ts`;
`npm run map:check` says whether those are up to date. Nothing in `src/` imports these files.

Derived from OpenStreetMap contributors, ODbL; frozen, never updated from the source (see public/licenses/openstreetmap.txt).

## Layers

| File | One feature |
|---|---|
| buildings.json | footprint rings (outer clockwise, holes counter-clockwise), height `h`, `style` 0-6, `tint` 0-9; optional `family`, and `look` for its details, set when it is moved (otherwise its first corner decides) |
| areas.json | green or water polygon |
| trees.json | a point, `park` true inside a park; optional `species`, and `look` (0-511) for its size, turn and model, set when it is moved |
| streets.json | a frozen corridor road piece: `rank`, `width`, `line`. Read only |
| road-nodes.json | a road point, `x`, `z`; where exactly two roads meet optional `r`, the bend radius in metres (absent: by road type; 0: sharp). At a crossing optional `gap` (opening in the median of the road through it; 0 none) and `roundabout` (`r`, `ring`, `foot`) |
| roads.json | one straight road from node `a` to node `b`: `type`; optional `link`, `metro`, `oneway`, `name`, `surface`, `internal`, `barrier`, `median`, `fence`, `inset` (`[fromA, fromB]`: metres without a median from each end), `ends` (`a`, `b`: optional `left`, `right` metres from the middle line to the kerbs as the road runs from a to b, `foot`, and `at`, metres from a crossing's node to where the road begins) and `hand` |
| landmarks.json | a hand-built landmark site |
| metro-points.json | a control point of the metro line (the viaduct centre, a cubic B-spline), `x`, `z` to 0.01 m; optional `h`, the rail's height above the ground there, 0.7-20 m (absent: 14). The southbound track is 2.15 m left of it |
| metro-spans.json | the line from point `a` to point `b` in the direction of travel; the spans form one open chain. Optional (absent: automatic): `pier` (type new pillars get), `pierStyle` `plain`, `spacing` (18-56 m, lays the pillars out), `ohe` (`portal`, `none`), `oheSpacing`, `limit` (km/h; absent: from the curvature) |
| metro-stations.json | a station on the line: names, centre `x`, `z` (the line gives its direction, no rotation is stored), `length`, `kind`, `roof`, `edge`, `lifts`, approaches `north` / `south`, `entrances` (empty: the station kit's own) |
| metro-pillars.json | one pillar of the viaduct (station piers aside): `span`, `along` (metres of the centre line from the span's point `a`), `type` `pier`, `portal`, `heavy` or `L`; `x` (pier, block) and `width` (block), `left` / `right` / `mid` (frame legs), `side` / `dist` (L), metres from the centre line. The planner and the game build exactly these; baked to src/metro/pillars.data.ts |
| metro-tracks.json | a hand-drawn track beside the metro line (depot, sidings): `line`, control points of a cubic B-spline [x0,z0,x1,z1,...] to 0.01 m, at least 2; optional `h`, per point, the rail's height above the ground, `null` where it follows its neighbours (none at all: 0.7, on the ground); optional `start` / `end`, `{to, dir}`, where that end leaves another track (`to`: 0 southbound, 1 northbound, or a track id). Drawn with the Track tool in the Metro group; baked to src/metro/yard.data.ts |
| metro-links.json | a crossover or scissors between two tracks side by side: `kind`, `from`, `to` (0 southbound, 1 northbound, or a track id), `x`, `z` of the toe on `from` to 0.01 m, `dir` (the way it runs along `from`) and optional `length`, toe to toe, 20-300 m (absent: a standard 1:9, 59.7 m between the running tracks). Added with the Crossover and Scissors tools in the Metro group |
| zones.json, footbridges.json | hand-drawn zones (expanded into buildings at bake) and footbridges (baked to src/footbridges.data.ts); empty until drawn |
| walls.json | a boundary wall: `type` (`plastered-concrete`, `brick-railing` or `chainlink-fence`), height `h` 1-5 m, thickness `t` 0.1-0.6 m, `seed`, poster and paint density `overlays` 0-1, open `line` (at least 2 points, at least 1 m, no turn over 135 degrees) and optional `gates` (`at` metres along the line, `width` 0.8-8 m, `kind` `opening`) and `gen` (`true` on a wall made by Fill walls; dropped when it is edited by hand, and only walls that still carry it are replaced by the next fill). Drawn with Line (L) when New is Wall; baked to src/walls.data.ts with how each end joins the walls it touches. Empty until drawn. See Docs/Systems/walls.md |

## Viaduct pillars and spans

`metro-pillars.json` and `metro-spans.json` say what holds the viaduct up, edited in the World Map and baked into `src/metro/pillars.data.ts`. The planner (`planLine6(sections, metroPlanData)`) builds each pillar where it is, of its type, with its distances; a `heavy` pillar has the haunched girder, and catenary comes from the span. Nothing is moved or swapped, and nothing stops the save or the bake except the errors of `src/metro/check.ts`. The planner's notes (a leg on a carriageway, clear span or headroom, girder over 56 m, a pillar inside a station or within 1 m of another) are made in the Studio and show on the map and in Next issue.

## Format

- `{"layer":..., "version":1, "nextId":N, "features":[` on the first line, then one feature per line, then `]}`.
- Ids are a prefix and a number (`b12`, `t7`, `r3`, `n9`; landmarks `lm-<kind>`), never reused: `nextId` is the next free number.
- Coordinates are metres east (x) and south (z) in the corridor frame. Rings are flat `x, z` pairs without a repeated closing point.
- Decimals: buildings, areas, trees, streets and landmarks to 0.1 m; walls: `h`, `line` and gate `at`, `width` to 0.1 m, `t` and `overlays` to 0.01; road nodes to 0.001 m; landmark `yaw` to 0.001; `s` and `dist` whole numbers.
- The files are canonical text: `formatLayer(parseLayer(text)) === text`. Edit through the editor or run `npm run map:bake` to see what is wrong.
