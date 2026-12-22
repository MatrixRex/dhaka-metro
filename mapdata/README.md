# Map data

The single source of the map: one JSON file per layer, one feature per line, so that a change to
a feature is a change to one line in git. `npm run map:bake` packs these files into
`public/route/corridor.bin.gz`, `public/route/roads.bin.gz`, `src/landmarks.data.ts`,
`src/footbridges.data.ts` and `src/viaduct.sections.data.ts`;
`npm run map:check` says whether those are up to date. Nothing in `src/` imports these files.

Derived from OpenStreetMap contributors, ODbL; frozen, never updated from the source (see public/licenses/openstreetmap.txt).

## Layers

| File | One feature |
|---|---|
| buildings.json | footprint rings (outer clockwise, holes counter-clockwise), height `h`, `style` 0-6, `tint` 0-9 |
| areas.json | green or water polygon |
| trees.json | a point, `park` true inside a park |
| streets.json | a frozen corridor road piece: `rank`, `width`, `line`. Read only |
| road-nodes.json | a road junction or end, `x`, `z` |
| roads.json | a centreline from node `a` to node `b` with interior points `pts`, `spans` of road type and `sep` (gap to the paired carriageway) |
| landmarks.json | a hand-built landmark site |
| zones.json, footbridges.json | hand-drawn zones (expanded into buildings at bake) and footbridges (baked to src/footbridges.data.ts); empty until drawn |
| viaduct-sections.json | a stretch of the viaduct in chainage metres, `start` to `end`, with the support `type` the planner uses there: `pier`, `portal`, `heavy` or `bridge` (a bridge is not built yet). Seeded from the planner by `node scripts/map/seed-viaduct.mjs`, then edited by hand; baked to src/viaduct.sections.data.ts. A stretch with no section keeps the planner's automatic supports; a support never stands on a road, whatever the type |

## Format

- `{"layer":..., "version":1, "nextId":N, "features":[` on the first line, then one feature per line, then `]}`.
- Ids are a prefix and a number (`b12`, `t7`, `r3`, `n9`; landmarks `lm-<kind>`), never reused: `nextId` is the next free number.
- Coordinates are metres east (x) and south (z) in the corridor frame. Rings are flat `x, z` pairs without a repeated closing point.
- Decimals: buildings, areas, trees, streets, landmarks and viaduct sections to 0.1 m; road nodes, road points and `sep` to 0.001 m; landmark `yaw` to 0.001; `s` and `dist` whole numbers.
- The files are canonical text: `formatLayer(parseLayer(text)) === text`. Edit through the editor or run `npm run map:bake` to see what is wrong.
