# Road splines rework: plan (2026-12-25, approved: "your defaults are good. go with it")

Spec: the last section of [NOTES.md](NOTES.md). Checkpoint: bf7b598. 

## Design
The solver keeps its polyline model. New `src/worldmap/bend.ts` turns points and radii into each road's line (`roadPath`, the only one);
new `roadchain.ts` `chainsOf` replaces `layerToChains`, so everything after it is unchanged.

- Node `{id,x,z,r?,gap?,roundabout?}`: `r` absent = automatic, 0 = sharp; only where exactly two roads meet.
- Road `{id,a,b,type,link?,metro?,oneway?,name?,surface?,internal?,barrier?,median?,fence?,inset?:[fromA,fromB],ends?:{a?,b?},hand?}`; end `{left?,right?,foot?,at?}`.
- Left/right in the road's a->b direction; the point setter swaps them for a road running the other way. Both roads at a point are written together.
- Crossing centre holds no width; each arm's is its road end, shown on the mouth point. Mouth points are not stored (read off the finished roads); `at` only when dragged.
- Bend: `T = r*tan(turn/2)`, two bends on one road scaled to share it; arc steps `max(ceil(turn/10deg), ceil(arc/3 m))`.
- Median: full length, or `inset` from each end node (feeds `breaks`).
- Old road id stays on its first piece. Drafts go to v2, old ones dropped with a message.

## Phases (each passes tsc, npm test, vite build)
1. `bend.ts`, `fit.ts` (`fitLine`: points + radii from a polyline), `bend` default per type in `presets.ts`.
2. New format beside the old, `roadchain.ts`, `scripts/map/convert-roads.mjs --out <dir>`, `roads-compare.mjs`.
3. Switch: convert `mapdata/`, rewrite `roadedit.ts`, adapt callers, delete pts/spans/widths/nose/breaks and the curve/simplify controls.
4. Kerb, mouth and bend handles; Round tool sets the radius.
5. Median range.
6. 3D handles, finer sampling under 17 m radius, verify scripts, docs.

## Conversion estimate (rough trial fit)
0.5 m tolerance: about 2,560 roads become 5,170; 4,670 points; the 39,573 line points go.
Check: road area within 0.5% of 119.6 ha, median length within 1% of 25.3 km, crossings within 1% of 1,170, 99% of lines within tolerance + 0.3 m, none over 2 m.

## Decided (all the defaults)
1. Bend radius automatic by road type (60 m main roads down to 8 m lanes, limited by what fits); `r: 0` sharp.
2. The bend value is a radius in metres.
3. Fit tolerance 0.5 m.
4. Dragging a road's line adds a point there and moves it; Ctrl-click a point removes it.
5. No bend at a crossing of 3+ roads.
6. Footpath is one width for both sides.
7. A median gap in the middle of a road splits the road.

## Added by the user with the OK
- "Convert all current roads into the new system. Destructive loss is ok. My aim is to get a clean copy where I can tweak further. Main target is aligning the road centre line."
  So the conversion keeps every centreline within 0.5 m, plus type, link, metro, name, one-way, surface, internal, barrier,
  road width, footpath, median and fence, node gap and roundabout, hand corners, islands. It DROPS width points, `nose`, `breaks`
  (all become automatic) and `hand` easing tweaks as needed. No effort goes into preserving those; `roads-compare.mjs` checks
  centreline deviation first (99% within 0.8 m, none over 2 m), and only reports area / median length / crossing count.
- **Copy and paste properties** for a point and for a road: Properties buttons "Copy" / "Paste" and Ctrl+Shift+C / Ctrl+Shift+V.
  Point: left, right, foot, bend radius. Road: type, link, surface, one-way, name, median, fence, barrier, internal (not ends or insets).
  Paste applies to every selected point or road, one undo step; pasting the wrong kind does nothing and says so.
- Roundabouts stay a setting on the crossing's centre point; mouth points sit where the arms meet the ring and follow its radius. Check this.

## Detail per phase
**1.** `src/worldmap/bend.ts`: `bendAt(net,nodeId)`, `roadPath(net,road)` (the ONLY road line: `lineOf`, `roadLine`, solver all use it),
`affectedRoads(net,nodeIds)` (two hops), `splitOnBend`. Bend: tangent length `T = r*tan(turn/2)`; on each road `T` scaled by
`min(1, L/(T+Tother))` (`Tother` 0 at a crossing or dead end); a road's line runs from the middle of one bend to the middle of the next.
`src/worldmap/fit.ts`: `fitLine(points,{tol,forced})` -> `{x,z,r?}[]`, tries automatic radius, then a radius, then 0; fit the MAPPED
lines, not the solver's smoothed ones. `bend` in `Preset` (`src/roads/presets.ts`). Tests, added to `package.json` test list.

**2.** `types.ts`: `r`, `RoadEnd`, new road shape as `Road2`; `format.ts`/`validate.ts` accept both (chosen by presence of `pts`).
Ids: scheme unchanged, an old road's id stays on its first piece, new ids take `nextId` in order along the road.
`src/worldmap/roadchain.ts` `chainsOf(nodes,roads)` replaces `layerToChains` for new roads (`scripts/map/roads-solve.mjs` ~54): path,
bend-middle node positions, width/sides/uneven/foot, breaks, noses, traced. Width along a road: both ends set = even change; one end
set = even change to automatic (a `blend` attribute at roads-solve.mjs ~328 and ~506-527); none = automatic.
`scripts/map/convert-roads.mjs --out <dir>`: split at span type changes; `width`/`foot` -> ends; fold-back loops become dead ends;
other loops get at least 2 points; remap `footbridges.road`. `scripts/map/roads-compare.mjs`. Tests (roadchain, new-shape cases).

**3.** Convert `mapdata/`, `npm run map:bake`, `npm run map:check`. `Road` becomes the new shape, old branches go. Rewrite `roadedit.ts`
(`lineOf` calls `roadPath`; `moveNodes`, `splitRoad`/`splitAt`, `drawRoad` inherits the start point's road properties and width,
`dissolve`, `settle`, `mergeNodes`; setters on road fields; `setPoint(net,ref,values,{one})`). Left/right are stored in the road's a->b
direction; a point shows one pair; the setter swaps it for a road running the other way and writes both roads at a shared point.
Adapt `spatial.ts`, `site.ts`, `follow.ts`, `edits.ts` `mendRoads`, `trial.ts`, studio `select-tool, draw-tools, road-tools, properties,
layers, road-live, road-built, split-view`. Bump `DRAFT_KEY` in `store.ts` (old drafts dropped with a message). Kerb/mouth/median/round
handles may be parked so the build passes. Delete `pts, spans, widths, nose, breaks` (old fields), `RoadSpan, RoadWidth, RoadBreak`,
`insertPoint, removePoint, bendRoad, relaid, curveRoad, smoothRoad, movePoint, straightRoad, simplifyRoad, spanAt, mapBreaks,
withBreaks`, `road-settings.ts`, the reach/curve/Smooth/Simplify/Straighten controls. Rewrite the affected tests.

**4.** `kerbedit.ts`, `roadwidth.ts` on `ends`. One kind of dot everywhere. Width handles at points and mouths: drag moves both kerbs,
Shift+drag only the grabbed one (both roads at the point stay the same). Mouth points are NOT stored: read off the finished roads
(`endOf` in `road-noses.ts`); a width drag stores `ends`, dragging the mouth along the road stores `at` (metres from the crossing).
Bend handle in `select-tool.ts` (drag along the road; onto the point = sharp; double-click = automatic). Round tool sets `r`.
Copy/paste properties (above).

**5.** Median: full length, or `inset:[fromA,fromB]` feeding the solver's `breaks`; `medianedit.ts` `medianRange, setMedianEnd,
cutMedian` (split plus insets), `joinMedians`; `median-tool.ts`, `median-ends.ts` callers.

**6.** 3D handles (`road-handles.ts`, `scene-handles.ts`) for points, width, bend; arc steps `max(ceil(turn/10deg), ceil(arc/3 m))`
and solver resample `min(3, r*0.1745)` >= 0.75 m on chains with a bend under 17 m; rewrite `tools/studio/verify-road*.mjs`;
update `mapdata/README.md`, `Docs/Systems/studio-editor.md`, `NOTES.md`.

## Rules
AGENTS.md applies. Editor work stays in the Studio Workbench. No one-time buttons: clean-ups are scripts. Roads are two-way unless
marked. Files stay canonical (`formatLayer(parseLayer(t)) === t`). Every phase ends with `npx tsc --noEmit`, `npm test`,
`npx vite build` passing. Do not commit. Unaffected: corners, roundabouts, `roads.bin` format, traffic bake.
