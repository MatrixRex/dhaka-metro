# Roads under the metro: the interface for the viaduct
_2026-12-19. Not wired into the game yet._

The viaduct kit (src/viaductgen) draws no roads, kerbs, medians or islands. This is what the road system gives it.

## Conventions
- `s`: chainage along `line6` (src/route.ts), metres from Uttara North.
- `u`: metres square to the route from the **line centre**, positive to the right of increasing chainage. Right is `(-dirZ, dirX)`.
- The line centre is 2.15 m right of the surveyed track, along that normal. The bake, the tests and the stations agree.
- **Difference in src/viaductgen:** `routePath` (path.ts) adds 2.15 to world x instead of going along the normal. On the real route, which mostly heads south, that puts its line centre up to about 4.3 m off. Fix it, or build the path from `lineToWorld(s)`, before merging.
- Heights: the baked roads are flat at street level (`GROUND`, −14 m from rail top). The footpath stands 0.32 m higher, the median kerb 0.3 m.

## API
```ts
import { createRoadSections, lineToWorld } from './roads/section.ts'   // pure, runs in Node

const roads = createRoadSections(network)   // network: loadRoads() / decodeRoads(); about 1 s, once
roads.roadSectionAt(s)   // { width, offset, median, medianOffset } | null   (a table lookup)
roads.footpathAt(s)      // { left, right } paved width outside the two kerbs | null
roads.junctionRanges     // [{ from, to, junctions, left, right, open }]
roads.zonesAt(s)         // { carriageway, median, footpath, open, junction }: intervals of u within ±40 m
roads.groundAt(x, z)     // 'carriageway' | 'median' | 'footpath' | 'open'
```
The kit counts `s` from the start of its own line: if that starts at chainage `from`, pass `roadSectionAt(from + s)`.

`roadSectionAt` has the shape of `RoadSection` in src/viaductgen/types.ts. The kit's `RoadInput` does not allow `null`: pass `(s) => roads.roadSectionAt(s) ?? { width: 0 }`.

What the section holds:
- Carriageways of main, secondary and lane roads, and junction asphalt. **Service roads and footways do not count**; `zonesAt` has them.
- The road under the line is every main carriageway within 30 m, or any road within 12 m. Two main carriageways up to 24 m apart are one section with the gap as median; other roads join only across 4 m.
- One median: the gap nearest the line centre. Any other gap counts as road.
- In a junction the width is the asphalt really there, side road mouths included, cut off at ±40 m. It can read 40–80 m.
- Values are median filtered over 5 m and then held until the road moves 0.25 m, so they can differ from `zonesAt` by that much.
- `junctionRanges`: a junction within ±5.1 m of the line centre. `left`/`right` is the best rank (0 main … 3 service) of a road leaving to that side, or `null`; both set is a crossing. `open` is ground free over the whole range and is usually empty near the line: span over these.

## Pillar footprints
```ts
import { pillarIslands, crossbeams, alongLine } from './roads/islands.ts'

const pillars = [{ s, u, width, length }]           // width across the line, length along it
const islands = pillarIslands(network, roads, pillars)
const parts = splitRoads(network, chunkOf, islands)
buildRoadGeometry(network, lod, { part, islands })  // kerbed islands, in the road mesh
buildPropGeometry(network, lod, { part, islands, beams: crossbeams(pillars), underLine: alongLine(from, to) })
placeDecals(network, { islands })
```
| Footprint stands on | Drawn |
|---|---|
| median | the median swells round it, painted kerb, railing on both sides |
| carriageway | an island with rounded noses, painted kerb, railing all round |
| footpath | a slim concrete surround |
| open ground | a kerbed paved pad |

- Footprints do not change a road's width. Each island has `intrudes`, the metres of carriageway width it takes: report or move those pillars.
- Railings, poles, lamps, saplings and decals keep off the islands.
- `beams`: two or more footprints at one `s` make a crossbeam. No pole, lamp or wire stands or hangs there.
- `underLine`: lamps stand back so the head stays over the footpath (skipped where it is under about 2.95 m), and narrow-footpath poles move back so the arm does not overhang.
- Islands add triangles to the road meshes and prop meshes, no draw calls. About 50 triangles an island plus its railing.

## Widths under the line
The measured 25 m road with its 3 m median is for roads **without** metro piers. Under the line (`METRO`, src/roads/presets.ts) the road is 26 m kerb to kerb with a **4 m median**; carriageways keep their width and the footpaths move out. Roads away from the line are unchanged.

So `roadSectionAt` on a straight stretch now returns `width` about 26, `median` about 4, `offset` and `medianOffset` about 0. A single pier with the kit's 2.7 m shaft and 0.5 m clearance fits with 0.15 m to spare on each side.

- The kit's `ROAD_RULES` need no change. Junction ranges still read `median: 0` or odd widths: span over them.
- Where the pier road runs on into another width without a junction, the edge eases from one to the other (`Profile.end`, src/roads/types.ts; read widths with `widthsAt` / `widthsAlong`, not from the profile alone). Two places: chainage 16846–16860 and 17406–17418. Elsewhere the change is taken up inside a junction.
- Footpaths keep at least 3 m on the pier road even where a mapped building stands there (figures below). The buildings are not moved or cut.

## Open points
- A side street meeting the metro road breaks the median in the bake, so junction ranges are far longer than the real median openings.
- Buildings are not known to this interface. `open` means "not carriageway", not "empty". Footpaths already narrow beside buildings.
- Near chainage 16840–16860 the road leaves the line with a sharp bend to a side junction (in the map data). A road this wide folds over itself there: one small footpath tongue crosses the inner kerb.
- Where the median misses the line centre (table 6 below) it is by under 0.45 m, apart from places where the line leaves the road. Shifting the road for that would bend it for no real gain: move or narrow the pier.

## Checks
```
node --experimental-strip-types --test src/roads/section.test.ts
node tools/road-preview/check-kerbs.mjs       # no kerb bows into a through road, none steps under the line
node tools/road-preview/check-joins.mjs       # paving, kerb blocks and rails join up
node scripts/osm/roads-clashes.mjs            # rewrites the section below
```
The road preview (tools/road-preview-3d) shows centre piers on the widened median and the other footprint cases at Mirpur 10 (views `widened`, `pillar-*`, `mirpur-junction`, `mirpur-kerb`). `road-preview.html?s=<chainage>` shows any other place (views `here`, `here-top`).

## Clashes
<!-- clashes:start -->
_Generated by `node scripts/osm/roads-clashes.mjs` from `public/route/roads.bin.gz`; do not edit by hand. Chainage 0–18917 m._

### Headlines
- Median 3.7 m or wider (room for a single centre pier): **12.54 km** of 18.92 km. The road on the piers has a 4 m median (`METRO.median`, src/roads/presets.ts).
- A 3.7 m pier centred on the line centre stands wholly in the median for **11.52 km** of the 12.62 km with a road outside junctions. Short by up to 0.15 m: 0.57 km; 0.15–0.5 m: 0.17 km; 0.5–2 m: 0.02 km; over 2 m: 0.03 km; no median there: 0.64 km.
- Buildings on the road on the piers, both sides counted: of 25.84 km of kerb, a footprint stands on the footpath beside 1.69 km (over half of it 1.02 km, leaving under 1.5 m 1.02 km) and over the carriageway beside 0.83 km.
- Neither a centre pier nor a portal fits (median < 3.7 m and under 2.5 m of footpath on either side): **3.34 km**, of which **0.17 km** is outside junctions.
- Stations with a road wider than 17.6 m: **16 of 16**.
- Station sides where the 19.6–23.5 m stair band is not all footpath: **32 of 32**.
- Median centre from the line centre, outside junctions (large where the line leaves the road): half within 0.05 m, 95 % within 0.20 m, worst 27.95 m.
- No road under the line: 12276–12530.
- No median in the section (mostly junctions): 5.98 km.
- Junctions under the deck: 168 ranges, 5.87 km; 43 have a main or secondary road leaving to a side.

### 1. Too narrow for either support
Ranges of 3 m and more. "left/right" is the paved width outside that kerb (0 in a side road mouth).

| chainage | near | footpath, m | widest road, m |  |
|---|---|---|---|---|
| 122–148 | Uttara North +195 m | left 0.0, right 0.0 | 80.0 | junction |
| 411–422 | Uttara North +477 m | left 1.0 | 40.0 | junction |
| 598–601 | Uttara Center -428 m | left 0.0 | 53.0 | junction |
| 682–684 | Uttara Center -344 m | left 0.0 | 53.0 | junction |
| 948–995 | Uttara Center | left 0.0, right 0.0 | 80.0 | junction |
| 1215–1226 | Uttara Center +193 m | left 2.4 | 36.5 | junction |
| 1327–1339 | Uttara Center +306 m | right 0.0 | 53.1 | junction |
| 1740–1752 | Uttara Center +719 m | left 0.0 | 53.0 | junction |
| 2373–2386 | Uttara South -191 m | right 0.0 | 53.1 | junction |
| 2502–2524 | Uttara South | left 0.0, right 0.0 | 71.8 | junction |
| 3545–3562 | Uttara South +983 m | right 0.0 | 35.3 | junction |
| 3570–3617 | Uttara South +1023 m | left 0.0, right 0.0 | 80.0 | junction |
| 3664–3676 | Uttara South +1100 m | left 0.0 | 28.0 | junction |
| 3719–3731 | Pallabi -1056 m | left 0.0 | 28.1 | junction |
| 3757–3773 | Pallabi -1016 m | left 0.0 | 53.1 | junction |
| 3824–3837 | Pallabi -951 m | left 0.0 | 28.1 | junction |
| 3869–3884 | Pallabi -905 m | left 0.0 | 28.2 | junction |
| 3912–3927 | Pallabi -862 m | right 0.0 | 53.1 | junction |
| 3982–3998 | Pallabi -791 m | right 0.0 | 53.1 | junction |
| 4017–4033 | Pallabi -756 m | left 0.0, right 0.0 | 80.0 | junction |
| 4189–4196 | Pallabi -589 m | right 0.0 | 53.2 | junction |
| 4246–4263 | Pallabi -527 m | right 0.0 | 29.6 | junction |
| 4371–4390 | Pallabi -401 m | right 0.0 | 44.9 | junction |
| 4482–4499 | Pallabi -291 m | left 0.0 | 53.0 | junction |
| 4505–4515 | Pallabi -271 m | left 2.0 | 47.3 | junction |
| 4602–4607 | Pallabi -177 m | left 0.0 | 53.0 | junction |
| 4625–4649 | Pallabi -144 m | right 0.6 | 42.9 | junction |
| 4659–4663 | Pallabi -120 m | left 0.0 | 53.1 | junction |
| 4707–4722 | Pallabi | left 0.3 | 50.3 | junction |
| 4772–4786 | Pallabi | left 0.8 | 42.4 | junction |
| 4822–4836 | Pallabi | left 1.2, right 0.0 | 53.2 | junction |
| 4886–4902 | Pallabi +113 m | left 0.0 | 53.1 | junction |
| 4942–4946 | Pallabi +163 m | left 0.8 | 49.6 | junction |
| 4952–4956 | Pallabi +173 m | left 1.1 | 27.9 | junction |
| 5011–5034 | Pallabi +241 m | left 2.0, right 0.0 | 53.4 | junction |
| 5092–5096 | Pallabi +313 m | left 0.7 | 47.0 | junction |
| 5102–5106 | Pallabi +323 m | left 1.2 | 27.9 | junction |
| 5219–5234 | Mirpur 11 -348 m | left 0.0, right 0.0 | 54.9 | junction |
| 5287–5301 | Mirpur 11 -281 m | left 0.0 | 53.0 | junction |
| 5347–5363 | Mirpur 11 -220 m | left 0.0 | 53.0 | junction |
| 5414–5417 | Mirpur 11 -159 m | left 0.0 | 53.0 | junction |
| 5437–5459 | Mirpur 11 -127 m | left 0.0, right 0.9 | 53.6 | junction |
| 5466–5485 | Mirpur 11 -99 m | right 1.3 | 29.1 | junction |
| 5495–5512 | Mirpur 11 | left 0.0 | 53.3 | junction |
| 5527–5531 | Mirpur 11 | right 0.0 | 53.1 | junction |
| 5553–5557 | Mirpur 11 | right 0.0 | 53.3 | junction |
| 5566–5588 | Mirpur 11 | left 0.0, right 0.0 | 80.0 | junction |
| 5637–5648 | Mirpur 11 | left 0.0, right 0.0 | 80.0 | junction |
| 5698–5712 | Mirpur 11 +130 m | left 0.0 | 53.2 | junction |
| 5758–5774 | Mirpur 11 +191 m | left 0.0 | 53.2 | junction |
| 5817–5834 | Mirpur 11 +251 m | left 0.0 | 53.2 | junction |
| 5858–5883 | Mirpur 11 +296 m | left 0.0, right 0.0 | 53.2 | junction |
| 5936–5944 | Mirpur 11 +365 m | left 0.0 | 53.2 | junction |
| 5998–6026 | Mirpur 11 +437 m | left 0.0, right 0.0 | 53.6 | junction |
| 6058–6062 | Mirpur 11 +485 m | left 0.0 | 53.0 | junction |
| 6077–6103 | Mirpur 11 +515 m | right 0.0 | 53.0 | junction |
| 6113–6118 | Mirpur 11 +541 m | left 0.0 | 53.3 | junction |
| 6157–6177 | Mirpur 11 +592 m | left 0.0, right 0.0 | 53.3 | junction |
| 6217–6233 | Mirpur 10 -577 m | right 0.0 | 53.2 | junction |
| 6287–6302 | Mirpur 10 -507 m | right 0.0 | 53.2 | junction |
| 6339–6342 | Mirpur 10 -461 m | left 0.0 | 53.2 | junction |
| 6350–6372 | Mirpur 10 -441 m | right 0.0 | 53.2 | junction |
| 6393–6397 | Mirpur 10 -407 m | left 0.0 | 53.2 | junction |
| 6446–6464 | Mirpur 10 -347 m | left 0.0 | 53.2 | junction |
| 6512–6517 | Mirpur 10 -287 m | left 0.0 | 53.2 | junction |
| 6533–6552 | Mirpur 10 -259 m | right 0.0 | 53.1 | junction |
| 6568–6572 | Mirpur 10 -232 m | left 0.0 | 53.1 | junction |
| 6613–6632 | Mirpur 10 -179 m | left 0.0, right 0.0 | 68.8 | junction |
| 6679–6694 | Mirpur 10 -115 m | left 0.0, right 0.0 | 54.1 | junction |
| 6742–6762 | Mirpur 10 | left 0.0, right 0.0 | 53.2 | junction |
| 6802–6807 | Mirpur 10 | left 0.0 | 53.1 | junction |
| 6820–6830 | Mirpur 10 | right 0.0 | 53.2 | junction |
| 6848–6863 | Mirpur 10 | left 0.0, right 0.0 | 53.2 | junction |
| 6997–7018 | Mirpur 10 +206 m | left 0.0, right 0.0 | 80.0 | junction |
| 7052–7054 | Mirpur 10 +251 m | right 0.0 | 42.8 | junction |
| 7138–7144 | Mirpur 10 +339 m | right 0.0 | 53.3 | junction |
| 7152–7162 | Mirpur 10 +355 m | left 1.6 | 30.1 | junction |
| 7188–7202 | Mirpur 10 +393 m | right 0.0 | 53.2 | junction |
| 7259–7342 | Mirpur 10 +499 m | left 1.1, right 0.0 | 53.3 | junction |
| 7422–7431 | Kazipara -457 m | right 0.0 | 31.0 | junction |
| 7474–7497 | Kazipara -398 m | left 1.2, right 1.2 | 32.4 | junction |
| 7546–7549 | Kazipara -336 m | left 2.2 | 28.4 | junction |
| 7556–7560 | Kazipara -325 m | left 1.3 | 27.4 | junction |
| 7625–7641 | Kazipara -250 m | left 0.0, right 0.0 | 36.1 | junction |
| 7681–7707 | Kazipara -189 m | left 0.6, right 1.1 | 28.5 | junction |
| 7745–7749 | Kazipara -136 m | left 2.0 | 28.1 | junction |
| 7756–7761 | Kazipara -125 m | left 1.8 | 26.8 | junction |
| 7784–7802 | Kazipara | right 0.0 | 32.1 | junction |
| 7862–7875 | Kazipara | left 0.9 | 30.2 | junction |
| 7982–7988 | Kazipara +102 m | right 1.4 | 31.8 | junction |
| 8015–8056 | Kazipara +152 m | left 0.0, right 0.6 | 53.5 | junction |
| 8177–8185 | Kazipara +298 m | right 0.9 | 31.1 | junction |
| 8200–8209 | Kazipara +321 m | left 0.9 | 30.4 | junction |
| 8310–8323 | Kazipara +433 m | left 0.0 | 53.2 | junction |
| 8370–8374 | Kazipara +489 m | right 0.0 | 43.5 | junction |
| 8396–8422 | Shewrapara -459 m | left 1.1 | 28.9 | junction |
| 8428–8439 | Shewrapara -434 m | right 1.0 | 31.8 | junction |
| 8499–8510 | Shewrapara -363 m | left 1.4 | 29.1 | junction |
| 8576–8587 | Shewrapara -286 m | left 1.9, right 1.0 | 36.2 | junction |
| 8641–8652 | Shewrapara -221 m | left 1.7 | 30.9 | junction |
| 8724–8742 | Shewrapara -135 m | left 0.0, right 0.9 | 53.3 | junction |
| 8773–8788 | Shewrapara | right 0.0 | 53.2 | junction |
| 8847–8862 | Shewrapara | left 0.0, right 1.4 | 55.7 | junction |
| 8902–8905 | Shewrapara | right 1.6 | 27.0 | junction |
| 8911–8916 | Shewrapara | right 2.0 | 27.7 | junction |
| 8979–8994 | Shewrapara +119 m | left 0.7, right 0.0 | 47.9 | junction |
| 9038–9051 | Shewrapara +177 m | right 0.0 | 53.0 | junction |
| 9088–9102 | Shewrapara +227 m | left 0.6 | 28.7 | junction |
| 9182–9199 | Shewrapara +323 m | left 0.4, right 1.6 | 29.3 | junction |
| 9281–9294 | Shewrapara +420 m | right 2.0 | 28.7 | junction |
| 9362–9369 | Shewrapara +498 m | right 0.9 | 34.0 | junction |
| 9459–9462 | Shewrapara +593 m | right 1.6 | 51.6 | junction |
| 9491–9493 | Shewrapara +624 m | right 0.0 | 53.2 | junction |
| 9700–9707 | Agargaon -631 m | right 0.0 | 33.6 | junction |
| 9776–9779 | Agargaon -557 m | right 1.3 | 43.4 | junction |
| 9877–9895 | Agargaon -448 m | right 0.0 | 53.0 | junction |
| 10005–10014 | Agargaon -325 m | right 0.0 | 31.2 | junction |
| 10054–10067 | Agargaon -274 m | left 0.0 | 28.2 | junction |
| 10156–10171 | Agargaon -171 m | right 0.0 | 53.0 | junction |
| 10285–10308 | Agargaon | right 0.0 | 53.0 | junction |
| 10403–10415 | Agargaon | right 0.0 | 40.6 | junction |
| 10439–10449 | Agargaon +110 m | right 2.0 | 36.9 | junction |
| 10561–10590 | Agargaon +241 m | left 0.0, right 0.0 | 80.0 | junction |
| 10765–10784 | Agargaon +440 m | left 0.0, right 0.0 | 75.9 | junction |
| 11275–11290 | Bijoy Shoroni -423 m | right 0.0 | 74.4 | junction |
| 11894–11928 | Bijoy Shoroni +206 m | left 0.0, right 0.0 | 80.0 | junction |
| 11974–11988 | Bijoy Shoroni +276 m | left 0.0 | 37.5 | junction |
| 12066–12069 | Bijoy Shoroni +362 m | left 1.7 | 27.6 | junction |
| 12075–12081 | Bijoy Shoroni +373 m | left 0.8 | 28.6 | junction |
| 12193–12203 | Bijoy Shoroni +493 m | left 1.8 | 45.8 | junction |
| 12237–12275 | Bijoy Shoroni +551 m | left 0.0 | 50.3 | partly junction |
| 12531–12555 | Farmgate -327 m | left 0.0 | 26.0 |  |
| 12591–12613 | Farmgate -268 m | right 0.0 | 41.3 | partly junction |
| 12623–12626 | Farmgate -246 m | right 0.0 | 47.7 | junction |
| 12833–12838 | Farmgate | left 0.0, right 0.0 | 55.3 | junction |
| 12849–12877 | Farmgate | left 0.0, right 1.7 | 38.3 | junction |
| 13036–13047 | Farmgate +171 m | right 2.3 | 38.3 | junction |
| 13162–13204 | Farmgate +313 m | left 0.0, right 0.3 | 23.1 |  |
| 13221–13270 | Farmgate +375 m | left 0.0, right 1.0 | 60.6 | junction |
| 13282–13329 | Farmgate +435 m | left 0.0, right 1.9 | 56.2 | junction |
| 13339–13341 | Farmgate +470 m | right 1.9 | 44.5 | junction |
| 13392–13394 | Farmgate +523 m | right 1.8 | 51.4 | junction |
| 13559–13564 | Karwan Bazar -459 m | left 1.3 | 28.2 | junction |
| 13570–13573 | Karwan Bazar -449 m | left 1.5 | 27.3 | junction |
| 13594–13601 | Karwan Bazar -423 m | right 1.9 | 32.2 | junction |
| 13607–13611 | Karwan Bazar -412 m | left 1.9 | 28.4 | junction |
| 13726–13757 | Karwan Bazar -279 m | left 0.0, right 1.0 | 53.8 | junction |
| 13784–13791 | Karwan Bazar -233 m | left 0.0 | 53.2 | junction |
| 13828–13853 | Karwan Bazar -180 m | left 0.0, right 1.4 | 53.0 | junction |
| 13898–13913 | Karwan Bazar -115 m | left 0.0 | 53.0 | junction |
| 13968–13983 | Karwan Bazar | left 0.0 | 53.0 | junction |
| 14031–14048 | Karwan Bazar | left 0.0, right 0.0 | 55.0 | junction |
| 14093–14106 | Karwan Bazar | left 0.0 | 28.1 | junction |
| 14201–14274 | Karwan Bazar +217 m | left 0.0, right 0.0 | 80.0 | junction |
| 14341–14355 | Karwan Bazar +327 m | left 0.0 | 28.2 | junction |
| 14524–14526 | Karwan Bazar +504 m | left 2.3 | 32.4 | junction |
| 14699–14721 | Shahbagh -609 m | left 0.0, right 0.0 | 80.0 | junction |
| 14779–14783 | Shahbagh -538 m | right 1.3 | 27.8 | junction |
| 14789–14793 | Shahbagh -528 m | right 0.8 | 46.0 | junction |
| 14861–14873 | Shahbagh -452 m | left 0.5 | 44.7 | junction |
| 14927–14936 | Shahbagh -387 m | left 0.0 | 53.2 | junction |
| 14970–14982 | Shahbagh -343 m | right 0.0 | 28.3 | junction |
| 15055–15060 | Shahbagh -261 m | right 0.0 | 28.7 | junction |
| 15071–15084 | Shahbagh -241 m | left 0.0 | 53.0 | junction |
| 15130–15143 | Shahbagh -182 m | right 0.0 | 28.2 | junction |
| 15215–15249 | Shahbagh | left 0.0, right 0.0 | 55.5 | junction |
| 15291–15313 | Shahbagh | left 0.0 | 28.3 | junction |
| 15346–15358 | Shahbagh | left 0.0 | 28.4 | junction |
| 15412–15434 | Shahbagh +104 m | left 0.0, right 0.0 | 28.6 | junction |
| 15523–15540 | Shahbagh +213 m | left 0.0, right 0.0 | 37.4 | junction |
| 15558–15636 | Shahbagh +278 m | left 0.0, right 0.0 | 80.0 | junction |
| 15717–15744 | Shahbagh +412 m | right 0.0 | 53.1 | junction |
| 15815–15827 | Dhaka University -468 m | right 0.0 | 28.3 | junction |
| 15880–15885 | Dhaka University -406 m | left 0.0 | 35.3 | junction |
| 16013–16026 | Dhaka University -269 m | right 0.0 | 28.4 | junction |
| 16185–16204 | Dhaka University -94 m | right 0.0 | 53.1 | junction |
| 16255–16261 | Dhaka University | right 0.0 | 31.8 | junction |
| 16499–16513 | Dhaka University +217 m | left 0.6, right 0.0 | 40.1 | junction |
| 16549–16576 | Dhaka University +274 m | right 0.0 | 44.4 | junction |
| 16629–16640 | Dhaka University +346 m | left 0.5 | 27.8 | junction |
| 16710–16722 | Dhaka University +427 m | left 0.0 | 28.1 | junction |
| 16805–16819 | Dhaka University +523 m | left 0.0 | 30.4 | junction |
| 16866–16884 | Dhaka University +586 m | right 0.0 | 21.2 |  |
| 16948–16953 | Dhaka University +662 m | left 0.0 | 26.7 | junction |
| 17020–17034 | Bangladesh Secretariat -587 m | left 0.0 | 29.1 | junction |
| 17183–17241 | Bangladesh Secretariat -402 m | left 0.0, right 0.0 | 58.4 | junction |
| 17363–17372 | Bangladesh Secretariat -246 m | right 0.2 | 28.7 | junction |
| 17423–17446 | Bangladesh Secretariat -179 m | left 0.0 | 33.4 |  |
| 17551–17557 | Bangladesh Secretariat | left 0.0 | 53.4 | junction |
| 17616–17626 | Bangladesh Secretariat | right 0.0 | 28.7 | junction |
| 17660–17683 | Bangladesh Secretariat | left 0.0, right 0.0 | 53.2 | junction |
| 17741–17757 | Bangladesh Secretariat +135 m | left 0.0 | 48.3 | junction |
| 17775–17792 | Bangladesh Secretariat +170 m | left 0.1 | 41.4 | junction |
| 17835–17839 | Bangladesh Secretariat +223 m | left 1.4 | 27.1 | junction |
| 17845–17851 | Bangladesh Secretariat +234 m | left 0.8 | 28.0 | junction |
| 17890–17901 | Bangladesh Secretariat +282 m | left 0.1 | 47.3 | junction |
| 17925–17949 | Bangladesh Secretariat +323 m | left 0.0, right 0.0 | 80.0 | junction |
| 17975–17987 | Bangladesh Secretariat +367 m | left 0.0 | 53.2 | junction |
| 18087–18102 | Bangladesh Secretariat +481 m | left 0.0, right 0.0 | 54.9 | junction |
| 18282–18303 | Motijheel -564 m | left 1.4, right 0.0 | 28.7 | junction |
| 18434–18473 | Motijheel -403 m | left 0.0, right 0.0 | 71.7 | junction |
| 18550–18555 | Motijheel -304 m | left 1.8 | 29.3 | junction |
| 18572–18585 | Motijheel -278 m | right 0.0 | 53.4 | junction |
| 18627–18643 | Motijheel -222 m | left 0.0, right 0.0 | 80.0 | junction |
| 18677–18692 | Motijheel -172 m | left 0.0 | 53.1 | junction |
| 18716–18748 | Motijheel -125 m | left 0.0, right 0.0 | 54.1 | junction |
| 18798–18813 | Motijheel | left 0.0, right 0.0 | 80.0 | junction |

### 2. Wider than 17.6 m under stations
"over" counts metres of the station where the section is wider than 17.6 m; "piers" metres where a carriageway reaches the fixed outer piers at ±10 m.

| station | chainage | widest, m | over, m | piers in road, m |
|---|---|---|---|---|
| Uttara North | -152–32 | 55.3 | 185 | 185 |
| Uttara Center | 936–1119 | 80.0 | 184 | 184 |
| Uttara South | 2479–2662 | 71.8 | 184 | 184 |
| Pallabi | 4690–4873 | 53.2 | 184 | 184 |
| Mirpur 11 | 5483–5667 | 80.0 | 185 | 185 |
| Mirpur 10 | 6710–6894 | 53.2 | 185 | 185 |
| Kazipara | 7792–7975 | 32.0 | 184 | 184 |
| Shewrapara | 8776–8959 | 55.7 | 184 | 184 |
| Agargaon | 10243–10426 | 53.0 | 184 | 184 |
| Bijoy Shoroni | 11614–11797 | 48.0 | 184 | 184 |
| Farmgate | 12779–12962 | 55.3 | 184 | 184 |
| Karwan Bazar | 13929–14112 | 55.0 | 184 | 184 |
| Shahbagh | 15227–15411 | 55.5 | 185 | 185 |
| Dhaka University | 16197–16381 | 53.1 | 185 | 185 |
| Bangladesh Secretariat | 17522–17706 | 53.4 | 185 | 185 |
| Motijheel | 18765–18948 | 80.0 | 184 | 184 |

### 3. Footpath missing at the stairs
Metres of the stair zone (21–48 m either way along from the station's middle) where 19.6–23.5 m from the line centre is not fully paved; "in road" is where a carriageway reaches into it. The rest is bare ground or buildings past the back of the footpath.

| station | side | not paved, m | in road, m | of, m |
|---|---|---|---|---|
| Uttara North | left | 56 | 0 | 56 |
| Uttara North | right | 56 | 28 | 56 |
| Uttara Center | left | 54 | 26 | 54 |
| Uttara Center | right | 54 | 0 | 54 |
| Uttara South | left | 54 | 27 | 54 |
| Uttara South | right | 54 | 0 | 54 |
| Pallabi | left | 54 | 0 | 54 |
| Pallabi | right | 52 | 5 | 54 |
| Mirpur 11 | left | 54 | 0 | 54 |
| Mirpur 11 | right | 54 | 6 | 54 |
| Mirpur 10 | left | 54 | 0 | 54 |
| Mirpur 10 | right | 50 | 11 | 54 |
| Kazipara | left | 54 | 0 | 54 |
| Kazipara | right | 54 | 0 | 54 |
| Shewrapara | left | 54 | 0 | 54 |
| Shewrapara | right | 54 | 4 | 54 |
| Agargaon | left | 54 | 0 | 54 |
| Agargaon | right | 54 | 54 | 54 |
| Bijoy Shoroni | left | 54 | 45 | 54 |
| Bijoy Shoroni | right | 54 | 0 | 54 |
| Farmgate | left | 54 | 5 | 54 |
| Farmgate | right | 54 | 31 | 54 |
| Karwan Bazar | left | 53 | 8 | 54 |
| Karwan Bazar | right | 54 | 0 | 54 |
| Shahbagh | left | 54 | 11 | 54 |
| Shahbagh | right | 54 | 0 | 54 |
| Dhaka University | left | 54 | 0 | 54 |
| Dhaka University | right | 54 | 6 | 54 |
| Bangladesh Secretariat | left | 56 | 0 | 56 |
| Bangladesh Secretariat | right | 54 | 3 | 56 |
| Motijheel | left | 54 | 0 | 54 |
| Motijheel | right | 54 | 0 | 54 |

### 4. Over 5 m on the carriageway under the line
Vertices of the road system's own near props above 5 m over a carriageway within 20 m of the line centre (lamp heads, pole arms, wires). What is left with `underLine` is pole cross arm ends clipping a carriageway at a bend of a side road.

|  | vertices | under the deck (±5.1 m) | 20 m stretches |
|---|---|---|---|
| without `underLine` | 18465 | 122 | 533 |
| with `underLine` | 81 | 0 | 3 |

### 5. Pinched carriageway at junctions
Where the road under the line reads under 20 m between stretches of the full road on the piers.
`tools/road-preview/check-kerbs.mjs` is the check for kerbs that bow into a road.

None.

### 6. Where the median cannot hold a pier on the line centre
Ranges of 10 m and more outside junctions, short by over 0.15 m. "centre" is the median's middle from the line centre, + right.

| chainage | near | short by, m | centre, m | median, m |
|---|---|---|---|---|
| 12573–12586 | Farmgate -291 m | 9.04 | -7.95 | 1.5 |
| 14150–14173 | Karwan Bazar +141 m | 0.20 | -0.35 | 4.0 |
| 15940–15954 | Dhaka University -342 m | 0.17 | -0.32 | 4.0 |
| 17376–17385 | Bangladesh Secretariat -233 m | 0.17 | +0.32 | 4.0 |
| 17479–17535 | Bangladesh Secretariat -107 m | 0.26 | +0.41 | 4.0 |
| 17565–17592 | Bangladesh Secretariat | 0.28 | +0.43 | 4.0 |
<!-- clashes:end -->
