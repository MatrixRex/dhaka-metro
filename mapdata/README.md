# Map data

The single source of the map: one JSON file per layer, one feature per line, so that a change to
a feature is a change to one line in git. `npm run map:bake` packs these files into
`public/route/corridor.bin.gz`, `public/route/roads.bin.gz`, `src/landmarks.data.ts`,
`src/footbridges.data.ts`, `src/viaduct.sections.data.ts` and `src/walls.data.ts`;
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
| zones.json, footbridges.json | hand-drawn zones (expanded into buildings at bake) and footbridges (baked to src/footbridges.data.ts); empty until drawn |
| walls.json | a boundary wall: `type` (`plastered-concrete`, `brick-railing` or `chainlink-fence`), height `h` 1-5 m, thickness `t` 0.1-0.6 m, `seed`, poster and paint density `overlays` 0-1, open `line` (at least 2 points, at least 1 m, no turn over 135 degrees) and optional `gates` (`at` metres along the line, `width` 0.8-8 m, `kind` `opening`) and `gen` (`true` on a wall made by Fill walls; dropped when it is edited by hand, and only walls that still carry it are replaced by the next fill). Drawn with Line (L) when New is Wall; baked to src/walls.data.ts with how each end joins the walls it touches. Empty until drawn. See Docs/Systems/walls.md |
| viaduct-sections.json | a stretch of the viaduct in chainage metres, `start` to `end`, with the support `type` the planner uses there: `pier`, `portal`, `heavy` or `bridge` (a bridge is not built yet). Seeded from the planner by `node scripts/map/seed-viaduct.mjs`, then edited by hand; baked to src/viaduct.sections.data.ts. A stretch with no section keeps the planner's automatic supports; a support never stands on a road, whatever the type |

## Viaduct sections

`viaduct-sections.json` says what holds the viaduct up along the line. The viaduct runs in 17 stretches between the stations (plus a run-in before the first and a run-out after the last); each section lies inside one stretch, is at least 10 m long, and a `bridge` is 40-120 m. `node scripts/map/seed-viaduct.mjs` made the first file from the planner as it was (67 sections: 40 `pier`, 27 `portal`); after that the file is the source of truth, edited in the World Map (`M`, or the handles of a selected section) and baked into `src/viaduct.sections.data.ts`.

The planner (`planLine6(sections, marks)`) only takes the support **type** from a section. Where a pillar stands never changes, and a support never moves onto a carriageway. What the checks and the planner say about it:

| Message | Where | Meaning |
|---|---|---|
| overlaps v12 | check, error | two sections share chainage; stops the save and the bake |
| a bridge is N m long, not 40-120 m; N m long, under 10 m; touches the station at ...; outside the line | check, error | the section is not allowed |
| 120.0-160.0 m has no section: automatic supports | check, warning | a gap: the planner places the supports itself, as before the sections existed |
| pier wanted, no room for a single pier outside the carriageway: portal kept | planner, warning | the automatic support is a portal because a single pier would stand on a road |
| portal wanted, but it would stand on the carriageway: automatic pier kept | planner, warning | the legs of the type asked for would stand on a road |
| heavy block replaced by a heavy portal frame (no room for the block) | planner, warning | where the median is too narrow a heavy section gets a heavy portal frame; accepted |
| pier wanted, portal stands | planner, warning | the type asked for is not what stands at that support |
| the pier stands on a carriageway at s N, clear span over 28 m | planner, warning | a support or span the road rules do not like |
| bridge not built yet: automatic supports | planner, warning | a bridge section can be painted and saved, but the bridge itself is not built yet |
| no support stands in this section | planner, warning | the section holds no pillar position |

Warnings never stop the save or the bake. The planner's notes are made in the Studio (they are not stored in the file) and show on the map and in Next issue.

## Format

- `{"layer":..., "version":1, "nextId":N, "features":[` on the first line, then one feature per line, then `]}`.
- Ids are a prefix and a number (`b12`, `t7`, `r3`, `n9`; landmarks `lm-<kind>`), never reused: `nextId` is the next free number.
- Coordinates are metres east (x) and south (z) in the corridor frame. Rings are flat `x, z` pairs without a repeated closing point.
- Decimals: buildings, areas, trees, streets, landmarks and viaduct sections to 0.1 m; walls: `h`, `line` and gate `at`, `width` to 0.1 m, `t` and `overlays` to 0.01; road nodes to 0.001 m; landmark `yaw` to 0.001; `s` and `dist` whole numbers.
- The files are canonical text: `formatLayer(parseLayer(text)) === text`. Edit through the editor or run `npm run map:bake` to see what is wrong.
