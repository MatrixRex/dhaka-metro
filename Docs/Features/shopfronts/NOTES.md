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
- 2026-12-27: user: no thin wires, they are not visible from the train (cables, strings, rails, grilles, rafter ropes removed from the target). Next: modular kit, smaller textures, seeded variations, see PLAN-modular.md.

## Texture diet (step 1 of PLAN-modular.md), 2026-12-27
- Target atlas is 1024x732 (was 4096x2936): 128 texels/m at real size for goods (`PPM_GOODS` in pack.mjs), 96 for the back shelves; the sign is finer. No visible loss at 15 m.
- Reuse: one packet picture per strip kind (a quad per packet, jittered; two packets per quad in LOD1); boxes keep front, left, top; water pack is half a front and a quarter top, mirrored; round props keep half a wrap, repeated so print reads right (`HALF` in target.ts matches `from` in pack.mjs).
- `detail.webp` (lossless, same layout): RG normal tilt, B roughness, fades out 18-24 m, also seen by the shop lamps. Height pictures are `art/uv/<name>-height.jpeg` (Flow, painted over the unwrap).
- Test on one crate and the lentil sack: barely visible even close up, in shade and in sun. Waiting on the user before doing more goods.
- Still to do in step 1: tint masks (green/black bottles, blue/red crate).

## Step 1 finished and step 2, 2026-12-27
- User: no normals on small props, normals on larger surfaces, roughness everywhere.
- `detail.webp` is now red = blue-case mask, green = green-bottle mask, blue = roughness. One crate picture (`crate-green`); `tint` on a face recolours it (1 red case, 2 cola bottles, 3 both).
- `public/shops/shared` (scripts/shops/surfaces.py, run by shops:pack; loaded by src/shopgen/shared.ts): 256 px tiles plaster, brick, tin, redwood, timber made seamless from the shop art, normals from `art/uv/surfaces-height.jpeg` (Flow) exaggerated 1.8x in the shader, and `grunge.webp` (chips, rust, dirt, streaks, procedural).
- Shader `KIND.surf`: aData.z = layer, aTile = repeats. Grunge, street splashback and flaked edge wear (bevel bake distances) on surfaces and hard goods; `setWear` (Studio "Edge wear + grime", 0.6).
- The architecture textures were too plain for shops; only their method is reused.

## Steps 3 and 4: the kit and the row, 2026-12-27
- `src/shopgen/kit/`: modules taken out of `target.ts` (preset geometry unchanged at LOD0; LOD1 differs only by a jar fix), a seeded planner and a row builder. Studio adapter `shopfront-kit`.
- Per shop about 4,000 tris LOD0 and 500 LOD1. 8 shops: 32k / 4k, one draw, built in 165-500 ms; 16 shops: 60k / 7.9k.
- The row is one mesh per LOD, so it switches together. The game needs batching by chunk (step 5).
- Awnings: the train looks down about 30 degrees, so the lip stands above the sign by half the awning's reach, and the reach is short. The target preset still hides its Bangla name from 15 m (unchanged, user not asked yet).
- Left out: product, sponsor and list sign layouts; goods outside closed shops; LOD2 and LOD3.

## User feedback on the row, 2026-12-27
- The target shop's awning stays as it is: it is not meant to be read from the train.
- Signs were too clean and sharp and took no weathering. Painted boards (`KIND.sign`) now get wobbled, softer lettering, uneven and bleached paint, streaks, dust, weeping screws, rust, flakes and an angle-iron rim; drawn at 240 px/m at most (was 420).
- Cloth awnings removed. A sign is exactly as wide as the lintel (never past the frame). Braces end inside their rafters (`braceAt`).

## Second round of feedback, 2026-12-27
- Goods stand in groups by kind (`planGoods` in kit/plan.ts): packed from the outer edge in, against the step; the freezer first. A half-shut shop puts out one or two groups.
- The bare bulb hangs under a tin sheet, or on an arm off the wall above the sign or ledge. No clear plastic bags (kit, target and atlas).
- Glass case is two layers: `frame0..1` (panes cut out) in front of `stock0..2`, 5 cm back. Any frame takes any stock. Sources: `art/target/counter-front.jpeg` taken apart, plus Flow's `counter-frame-b`, `counter-stock-1/2`.
- Random sorts are not engine-independent; the planner uses its own shuffle.
- The packet stacks on the counter are gone too (kit, target and atlas).

## Coolers, 2026-12-27
- The chest freezer is replaced by two coolers seen in Bangladeshi shops (`kit/coolers.ts`): a curved-glass ice cream chest and an upright drinks cooler. User chose: modelled in kit code, textured in Google Flow, auto UV.
- No glass is drawn: ice cream lies just under the lid frame; bottles stand 6 cm behind the cut door.
- Colour variants turn only the masked paint (red channel of detail.webp): tint 4/5 chest red/green, 6/7 cooler blue/green.
- At most one of each per open shop. Raw art: `art/target/{cooler,icebox}-*.jpeg`.

## Sponsor boards and game-camera cleanup

- Sign layout `brand` (about 4 boards in 10): six invented brands in `names.ts` (`BRANDS`), goods in
  `public/shops/target/sponsors.webp` (art/target/sponsors.jpeg, Flow, 3x2 on magenta, packed by pack.mjs).
  No black in any random sign palette. Brand boards get no painted inner frame (it crossed the text).
- The game camera is above, so detail under a tin awning is not built: the kit has knee braces only (no rafters or
  beams) and the underside is one flat quad. The target copy keeps its timber.
- A surface whose shape is modelled takes no normal relief: `tint` = layer + 16 (the waved tin sheet).
  The rolling shutter is one flat quad that gets its ribs from the normal map.
- `bar()` in kit/ctx.ts had its faces inside out (every rafter and brace); fixed, ends capped. To find such faces,
  draw the material double-sided and paint `!gl_FrontFacing` red.

## Counters

- Per shop (plan.ts): open in the middle, open at one side, only part of the front, or no counter. `gap` is the way
  in and `counter.runs` the stretches covered.
- The front is built from the frame's own surface and colour (`counterFront`): glass case (rails over a stock
  picture), horizontal boards, or a sunk panel. The kit no longer uses the `planks` and `door` pictures, which had
  bright poster scraps and painted sunlight; the target copy still does.
- Boards are the shared `planks` layer (art/target/planks.jpeg, Flow: five boards in pale paint), one card per panel,
  tinted by `frame.boards` to the frame's colour. Do not make boards out of a wall or frame surface: it read wrong.
- Hanging packets are shaded by how far in they hang and dusted (kit/hanging.ts); at full brightness they read as a layer pasted over the shop.

## Food shops (decisions, 2026-12-28)

- One food shop type, own atlas, three kinds: **biryani house** (only dekchi in front), **snack shop** (porota, singara, peyaju etc. on metal trays on a bench, or on glass shelves), **rice (bhat) hotel** (usually only a cash counter in front).
- **No sweet shops** (they are glass-door stores now). No kitchen tools or stoves in front of any shop.
- The main thing is the **presentation**: glass shelves with different foods. Some have a cash counter, some a grill machine. A cold drinks case or cooler is possible.
- Food pictures are shot from **above at an angle** (upper third), not front on, to match the game camera.
- `art/food/target-biryani.jpeg` and `target-sweets.jpeg` are **rejected** as targets: they mix shop types.
- Modelling in kit code, Flow textures, auto UV.
- Target pictures approved (`art/food/target-{snack,biryani-v2,ricehotel}.jpeg`) with changes: the **blue tarp awning on bamboo poles to the ground** is wanted (not every awning is tin); **biryani dekchi are huge**; **no red stools outside the snack shop**.
- Snack shop copy: `src/shopgen/food.ts`, atlas `public/shops/food/`, adapter `shopfront-food`.

### Snack shop copy (built, awaiting review)
- 2,662 tris LOD0 / 648 LOD1, food atlas 1024x316. Modules in `kit/food.ts` (heap, tray, glassCase, trestle).
- Food heaps: one Flow sheet shot from 35° (`art/food/heaps.jpeg`), projected back onto low mounds along that direction.
- Walls inside, step and case are plain paint (the shared plaster peels too much for them).
- Next after review: biryani dekchi + tarp awning on bamboo (`target-biryani-v3.jpeg`), rice hotel cash counter, grill machine, then the seeded kit.

### Review of the snack shop copy (2026-12-28)
- **Snacks are never stored neatly.** Glass case: pieces lie **directly on the shelves**. Bench: **large rectangular trays**, pieces scattered. Porota and most snacks lie loose, **not stacked**, not in round heaps.
- Biryani picture (`target-biryani-v3`) approved, with: the bin is **plastic**, **no second sign** under the dekchi, a **red cloth covers that table**.

### Shelves, blending and contact shadows (after review)

- Case and tray surfaces come from one Flow sheet (art/food/surfaces.jpeg): tray floor, shelf glass, case foot, aluminium.
- Food is tinted dusty and shaded like the hanging packets; further back is darker.
- No shadow grid (not worth its triangles from above): each shelf and tray is one quad, darker at the back. Pieces have dark bottom verts, slight tint differences, and a darkened outline baked in pack.mjs.

## Biryani house copy (built, awaiting review)

- `src/shopgen/biryani.ts` + `kit/biryani.ts`: two huge dekchi in red cloth, cloth table on bricks (no second sign), plastic bin, blue tarp on three bamboo poles, tiled room, drum, four tables, menu and picture on the wall.
- Textures from Flow: art/food/biryani-surfaces.jpeg, biryani-walls.jpeg. New sign layout `banner`.
- Both food shops share one Studio view, `tools/studio/adapters/food-shop.ts`.
- LOD0 1,622 tris, LOD1 416, one draw.
- Tarp: one Flow picture of the whole awning with its folds (art/food/awning-tarp.jpeg), mapped once, smooth normals. 1,742 tris.
- Studio: every shopfront view is in the `Shopfronts` sidebar group. New shopfront views go there.
- After review: tarp has its own relief map (material kind `cloth`, public/shops/food/tarp-normal.webp from a Flow height picture; normal in red/green, roughness in blue). Table cloth reaches the floor, no legs. Pot cloth hangs straight, no knot. Both cloths are one smooth mesh with the picture mirrored per repeat, so no seams. 1,982 tris.
- Table widened and rounded; pot lids are one smooth 24-sided piece with a rounded rim and no join. 2,828 tris (LOD1 462).

- Tarp support: two bamboos only, each leaning out from the foot of the wall to one outer corner; no wall struts, middle pole or lip rail, and no bamboo above the tarp. Colour and height pictures redrawn for a tarp tied at four corners.

## Rice hotel

- Hand-laid from `art/food/target-ricehotel.jpeg` (`src/shopgen/rice.ts`, `kit/rice.ts`): only the cash counter outside, with a bare checked cloth (user: no cash box or bowl on it); inside, tables with steel jugs, benches, plastic stools, hand basin, calendar, mismatched tile dado, folded grille gates, tin awning.
- Sign: `twotone`, with `|` in the name marking where the second colour starts; a twotone with small print gets no frame.
- Food atlas may now be 2048 tall, so nothing in it is scaled down.
- Flow can hand back the wrong tile: look at every downloaded picture before packing it.

## Grill machine and food kit row

- `kit/grill.ts`: steel cabinet, emissive elements, three spits of three chicken cut-outs, printed board. In the kit it takes the second spot of some snack shops and biryani houses.
- `kit/foodplan.ts` + `kit/foodrow.ts`: seeded shops from the three kinds (they take turns, so every row has all), Studio "Food kit row". Stools only in rice hotels, nothing extra out front.
- `adapters/kit-row.ts` is the shared row view for the grocery and food rows.

## Food kit, second pass (user review)

- Grill: the birds are small 3D models turning on their spits; no board of its own. Turning is in the shop shader (`aSpinR`, `aSpinS`, `Builder.spinning`); anything that rotates a built row must use `turnShops`, not `rotateY`, or the spits' directions are left behind.
- Food shops can be half shut or closed.
- User: signboards stand above tin and concrete awnings (both rows and the food copies); only a tarp is tied under its board. The grocery target copy still follows its photo.
- Shutters are painted in eight colours (surface tint + 32), with some rust showing through.
- Drinks fridges stand out front: the game camera cannot see one at the back.
- Food boards are never plain words: the `food` sign layout (patterns, dish medallions cut from the atlas) or a drinks brand's `brand` board, from the grocery's sign generator. The three hand-laid copies keep their target pictures' boards.

- Coolers (2026-12-28): pictures tinted a little below full (`OUT` / `INSIDE` in `src/shopgen/kit/coolers.ts`); the first, darker pass was rejected as too dark.
- Night light from within: `Look.inner` ('cool' for cooler interiors, 'warm' yellow for the food case's shelves and goods) adds glow by the night factor only, encoded as 16 / 32 over the kind.

## Pharmacy (2026-12-28)
- User: reuse the grocery kit, retexture (Google Flow, auto UV). No green cross box, no posters. Counter wooden or aluminium, mostly opaque, fully closed (read as: solid, the whole width of the opening).
- Targets for review: art/pharmacy/target-alu.jpeg, target-wood.jpeg.
- User: the first targets were too clean; add grime, and stickers and posters on the front face of the counter (replaces "no posters"). v2 targets: target-alu-v2.jpeg, target-wood-v2.jpeg. Flow garbles the small Bangla on posters, so draw poster words with our own canvas text.

- Built: src/shopgen/kit/pharmacyplan.ts + pharmacyrow.ts (grocery shell and front), Studio adapter shopfront-pharmacy-kit, atlas public/shops/pharmacy. Posters are lettered by scripts/shops/posters.mjs before packing. About 360 tris a shop (LOD1 114).

- User review 1: back shelves too even and empty (they are mostly full, uneven boxes, not stacks); side cabinets are good, keep them. No bottles or blister strips on the counter; only a few 3D medicine boxes at the two ends, some on a cardboard carton, middle left empty.

Done: back wall pictures replaced with crammed, uneven cartons (art/pharmacy/shelves-*.jpeg); side cabinets keep the old tidy pictures (cabinet-*.jpeg). Counter holds only 3D medicine boxes (faces from boxes.jpeg) and brown cases, at one or both ends, clear of the cabinets; middle empty. Fridge top uses the same boxes.

Signs (user rule: never text only). Pharmacy signs use the `pharmacy` layout: four designs with vector graphics (cross, syrup bottles, capsules, tablet strip, mortar, heart trace). About 45% are painted straight on the wall (`SignPlan.painted`: washed panel or bare lettering; shader branch tint 2, no frame or board). Shelf crops keep the picture's own scale. Still text only: grocery layouts plain, huge, english, address, cutout, and the hand-laid food shops' fixed boards.

Sign rework after the user's eight photos of Dhaka pharmacy boards: six crowded printed designs (huge name, address and mobile strip, licence line, `মডেল মেডিসিন শপ` plate, capsule heaps, crosses); made-up names and numbers, pharmacy boards 28% taller. Painted wall signs are heavily weathered: paint flaked off to the real wall, damp, run-off, the wall's own streaks and relief.

## Ground-floor types (user, 2026-12-28)
Full shop at street level; raised ground floor reached by stairs; single-storey shop strips with no building above; no shop (usually residential). Game integration waits for the full building kit.

Upper floors (user, 2026-12-28): commercial buildings can have shops on floors 2-4, never open-fronted. Big showrooms (mobile, electronics) are see-through glass; market floors are glass panels you can't see through. Mixed buildings: shopping (banks, showrooms, glass outsides) on the lower floors, offices above, which are plain.

Raised ground floor (user, 2026-12-28): usually half a typical floor above the road; some have a way down to underground parking, some don't.

Setback (user, 2026-12-28): fully residential or fully commercial buildings usually don't stand at the kerb; a boundary wall with a gate separates them from the road. Buildings with shops stand at the street.

Footprints (user, 2026-12-28): buildings don't all stand on the kerb line, some sit a little way back; U-shaped plans also occur.

Gates and passages (user, 2026-12-29): some buildings have a gate in their own ground-floor front; some frontages have a narrow way between the shops leading to inner buildings.
