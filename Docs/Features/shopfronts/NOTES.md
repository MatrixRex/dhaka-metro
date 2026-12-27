# Shopfronts

Status: plan proposed 2026-12-26, awaiting user answers. No code yet.

## Goal
A shopfront generator matching Dhaka main-road shops. References: `references/ref-01..23.png` (Street View, supplied by the user).

## What the references show
- Shop divisions ignore the upper floors. One tenant may span several bays (showrooms 8-20 m), small shops are about 2-4 m.
- Bottom to top: steps/plinth, painted piers, opening, awning, one or two tiers of boards, often more boards on the first floor.
- Openings: rolling shutter (down or part), collapsible gate, open shop full of goods, food counter, glazed aluminium, brand showroom, garage, stair entrance, tin shanty.
- Signs carry most of the look: crowded, different sizes and heights, Bangla and English, projecting verticals, AC units between them.

## Current code (scout)
- `src/buildinggen/facade.ts` per-family ground floors; `parts.ts` `addShopBay` :296, `addSign` :335, `addAwning` :367. Boards are blank.
- Shared materials only, part id per vertex (`materials.ts`). Far LOD is a box.
- Studio adapters registered in `tools/studio/main.ts` `ADAPTERS`.

## Proposed design
- `src/shopgen/`: pure seeded frontage planner (tested) + unit builders into the existing `MeshBuilder`.
- Studio adapter "Shopfront" under Assets.
- Signs from one shared canvas atlas, sampled by the shared shader (no extra draw per sign).
- Phases: 1 layout and shells, 2 signs, 3 goods and clutter, 4 replace ground floors in buildinggen.

## Decided by the user (2026-12-26)
- Sign generator: mostly shader, layered materials for realism; usually one colour + text. Made-up names. First-floor signs later, reusing it.
- Shops matter most. Closed: shutter atlas, tinted in shader.
- Open: Codex extracts shopfronts from the real references into atlases; split into layers (inner shelves flat, outer glass/hanging goods), item IDs for random tints.
- Only shops inside buildings. Footpath/road stalls (tea stalls etc.) later.

## Proposed, not yet confirmed
- Layers at real depth (back shelves, side walls, counter, hanging goods, glass/shutter) for parallax.
- Items generated as separate sprites on a key colour; the packing script assigns IDs.
- First test: one open grocery shop + one shutter + one sign in the Studio before batch generation.

## Test 1: open grocery shop (started 2026-12-26)
User approved. Scope: one open grocery unit, one shutter, one signboard, in a Studio "Shopfront" adapter. No buildinggen/game changes yet.

Unit: 3.0 m wide (2-4 m adjustable), opening 2.6 m, depth 1.6 m, sidewalk plinth step 0.25 m.

Raw art, `art/raw/` (made by Codex, prompts in `art/prompts/`; key colour pure magenta #FF00FF):
| file | size | real size | key | content |
|---|---|---|---|---|
| grocery-back.png | 1536x1024 | 3.9 x 2.6 m, crop to width | no | back wall shelves |
| grocery-side.png | 1024x1536 | 1.73 x 2.6 m, crop to depth | no | side wall shelves |
| grocery-counter.png | 1536x1024 | trimmed width = unit width | yes | front counter with jars |
| grocery-hanging.png | 1536x1024 | top of opening | yes | separate hanging strips/bunches |
| grocery-items.png | 1536x1024 | props on floor/front | yes | separate props |
| shutter.png | 1024x1024 | 2 x 2 m tile-able sideways | no | neutral grey rolling shutter |

Packing: script keys magenta, connected components = item IDs, writes colour atlas + ID map to `public/shops/`, plus a numbered debug sheet. "can tint" is a per-ID flag in a JSON edited by hand after looking at the sheet.

Test 1 result (2026-12-26): works, shown to user, awaiting verdict. Studio: Assets > Shopfronts. One draw per LOD, 122 tris per open unit. Changes from the table above: counter spans the opening and is bottom-cropped to 1.3 m.
To fix before the game: atlas.png is 17 MB (shrink / WebP); front props and hanging strips are flat cards; one art set only so shops repeat; signs all same size and height; one unrelated-looking `npm test` failure in src/roads/section.test.ts.

## Round 2: user feedback (2026-12-27)
- No interiors (no side walls / modelled room). Realism comes from LAYERING.
- Front props are 3D, mostly cylinders and boxes, with different textures.
- Shelves must differ from shop to shop. Jars are not all one size or neatly side by side. Jars sit at the two sides of the counter, middle open for serving.
- Not all shops have glass-front counters.
- Sacks, crates etc are not lined up: heavy/big items close to the front, huddled, overlapping, stacked; lighter items further back/up.
- Lighting is uneven: interior lit more than the front, emulate several lamps.
- Lightboxes: dark corners, some tubes dimmer or dead. Needs a proper shader.

### Layers, front to back
1. pavement/plinth: heavy props (sacks, drums, crates, freezer, gas cylinder), huddled at the sides
2. opening plane: hanging strips at uneven heights/depths
3. counter (variants: glass display, plain painted wood, none) with jars in two side clusters, mixed sizes, gaps, slight rotation, some behind others
4. mid layer: stacked cartons, sacks
5. back: shelf rows composed per shop from a row atlas (random rows, offsets, gaps, tint), dark wall behind the gaps

### Lighting
- Per-shop lamps (up to 4: position, strength, colour; tubes cool, bulbs warm) in a data texture indexed by a vertex shop id, so one draw still covers many shops. Falloff + normal facing, so front props are partly backlit and darker than the inside. Night: spill onto plinth. Visible tube/bulb.
- Lightbox signs: N tubes behind a diffuser, each full / dim / dead by seed, rare flicker, dark corners, grime. Painted and flex signs are unlit. Vary sign height, size, second tier.

### New raw art
| file | size | content |
|---|---|---|
| shelf-rows-a.png, shelf-rows-b.png | 1536x1024 | 5 separate full-width shelf rows each, magenta between |
| jar-contents.png | 1536x1024 | 3x2 cells, magenta gutters, each cell filled edge to edge with one snack, wraps a cylinder |
| box-faces.png | 1536x1024 | 3x2 cells, magenta gutters: soft-drink crate side, carton, chest freezer front, painted wood counter front, tin drum wrap, burlap sack weave |
grocery-side.png is no longer used.

Round 2 built and shown (2026-12-27): ~1.4k tris/unit, atlas.webp 977 KB, 10 sign layouts. Awaiting verdict. Known weak: front props/counter near black at night (needs a spill light), interior dim by day, sacks look like baskets with flat polygon tops, street too clean vs refs, small sign text unreadable at distance.

- 2026-12-27: removed the lightbox dark specks (user saw them as rendering artifacts over the board; only the bottom quarter reproduced here). No 1px noise-threshold dirt on signs.

- 2026-12-27: lightbox speckle / "overlapping face" bug: per-shop seed was an interpolated varying, hashed for tube brightness; on NVIDIA last-bit differences gave per-pixel noise. Fixed with `flat varying float vSeed`. Rule: anything fed to a hash must be flat. Visual checks on this laptop need --force_high_performance_gpu (headless defaults to the AMD iGPU) and an oblique camera. The earlier "specks" removal was a wrong diagnosis (deliberate grime; can be restored).

- 2026-12-27: user: shop units must keep their full depth even without interiors. Outer volume now UNIT.shellDepth = 5 m (read off the user sketch). Furnished recess still 0.85 m (was 1.6 m in round 1); whether to deepen it is open.

## Plan 3 (proposed 2026-12-27, not approved)
User: recess stays 0.85 m. Round 2 feels artificial and does not match the references.
Match one photo first (candidate: ref-02, the red-board shop under the tin awning), then generalise:
0 reference overlay/side-by-side in the adapter; 1 blockout (awning, stacked boards, arch/piers, footpath, upper-floor stub); 2 daylight and colour (dark under awning, strong bleached brights); 3 front layer that hides the frame (garlands, strips, posters, stand, fridge, bottle packs); 4 interior as 2-3 cards of extracted art, replaces procedural shelf grid; 5 wires, posters, grime; 6 turn into generator. User approves each step. Keep: sign system, atlas pipeline, shaders, lamps.

## Target shop (approved 2026-12-27): art/target/target.jpeg (Flow, Nano Banana 3)
Copy this one shop, with its wear and grime; ignore the footpath. Layers (user):
- bg: back shelves. Flat layered images, barely visible from the game camera. No 3D.
- mid: front desk/counter and hanging items. 3D.
- front: more hanging items, fridge, boxes, containers, sacks. 3D (boxes, cylinders, cards).
Also needed: tin awning, red signboard, pillar, frame, worn walls. Real brands in the target must become made-up ones.
Art: Flow (0 credits) with the target as reference; flat even light (engine lights it); cutouts on #FF00FF.

## Target shop copy built (2026-12-27)
Studio: Assets > "Shopfront: target copy" (`?adapter=shopfront-target`). Code `src/shopgen/target.ts`, atlas `public/shops/target/` (npm run shops:pack). Layout is written in target.jpeg pixels plus depth.
- TARGET-SPEC corrections: eye height over the ground is 1.62 m, not 1.76 (image centre py 829.5, x 1106); awning is wall 3.15 m, lip 3.03 m, out 1.14 m; the sign is 9.7:1 while sign.jpeg is 4:1, so the board is recomposed in the packer.
- The shop is turned -72 deg so the 13:00 sun falls on its front; `targetBounce` in params.json adds pavement bounce (target only).
- Screenshots: previews/target-*.png. Awaiting verdict.

- 2026-12-27: box textures from Flow work: draw a labelled unwrap template at real proportions (art/uv/*-template.png + faces json), give it as the first reference with the prop picture and target; the layout comes back on the template, faces are cut by the json rects in pack.mjs. Freezer done.
- 2026-12-27: crates (cola below, green above), cartons and water pack now use Flow unwraps (scripts/shops/uv-template.py makes the templates). Water pack is a box with chamfered top edges (user sketch).
- 2026-12-27: round props (src/shopgen/round.ts: 20 L jug, LPG cylinder, open sack, tied sack) are closed all round and use Flow wrap unwraps (a side strip plus a top disc; uv-template.py `wrap`). Counter jars and the old tank are full turns with capped ends too (their picture still mirrors round the back). User rule: no open holes in cylindrical props.
- 2026-12-27: user rules: sacks, bottles, cylinders (and jars) are fully smooth shaded. Bevels go on all sides alike and are soft, not hard edged: the water pack bevels its four top edges and four corners, with face-weighted normals.
- 2026-12-27: counter jars are round.ts jar() with six painted wall wraps (art/uv/jars*, contents with a natural heap line, clear plastic above painted dark with glints). No tinting of bands in code (it read as two sections). Lids are plain painted geometry. LOD1 jars are still the old cards. User had the weighing scale and snack rack removed from the counter. Gas cylinder repainted from the user photo (yellow-green body, red shoulder, collar, foot).
