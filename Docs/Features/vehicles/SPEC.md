# Dhaka road traffic | generator targets

Use millimetres, overall body width without mirrors, height from road, WB between axle centres. F is front overhang to axle. Wheel is inflated outside diameter × section width, then rim in inches. Centre single front wheels on trikes. Right-hand drive, left-hand traffic, bus passenger doors on left. Keep the axle locations from this table when generated views disagree.

|Preset|L × W × H|WB|F|Wheel|Plan silhouette and construction|
|---|---|---:|---:|---:|---|
|city-bus|10500 × 2500 × 3180|5330|2000|950 × 270 R22.5|Flat nose, twin rear tyres, long rear overhang, shallow crowned roof with ribs and two vents, split sliding windows|
|sedan|4360 × 1695 × 1460|2600|895|610 × 175 R15|Four doors, separate boot, short antenna, visible glass front and rear|
|microbus|4695 × 1695 × 1980|2570|1050|693 × 195 R15|Cab over front wheels, long ribbed roof, sliding door and track, single rear hatch|
|cng|2635 × 1300 × 1700|2000|320|457 × 100 R10|One front, two rear, curved nose, gated mesh sides, black vinyl canopy, rear engine slots|
|cycle-rickshaw|2500 × 1120 × 1830|1610|360|710 × 44, 28 in nominal bicycle|One front, two rear, elevated passenger bench, scalloped folding hood, painted rear board|
|cycle-van|2790 × 1210 × 1110|1790|360|710 × 44, 28 in nominal bicycle|Same pedal front, flat plank platform over two rear wheels, no cabin, deck at 770|
|truck|5880 × 2100 × 2650|3240|1190|840 × 220 R17.5|Small tipper: two axles, rear duals, cab-over, open ribbed steel body, tall headboard with a lip over the cab (cab roof 2300)|
|motorcycle|2020 × 785 × 1080|1285|355|601 × 80 R17 front, 618 × 100 R17 rear|Commuter single, long two-up seat, small cowl, exposed engine, right exhaust|
|pickup|3800 × 1500 × 1850|2100|800|530 × 145 R12|Mini pickup (Tata Ace type). Forward cab with a raked nose, gap, open flat bed with slatted sides, open headboard 50 above the cab with the spare tyre on it, single rear tyres|

## Palette, lettering and wear

Hex values are sRGB. Each row lists variable segments. Keep rubber #202124, smoked opaque glass #18232B, bright metal #B2B5B3 and lamps outside paint masks. Use separate font-rendered decals, never bake pseudo-script into albedo. Names below are invented. Destinations and service descriptions are generic. Blank plates in references are intentional.

|Preset|Change per instance|Possible decals and location|Condition|
|---|---|---|---|
|city-bus|Cream #E9DFC1 over teal #087D79 with vermilion #D64529 diagonal, or sky #5094BF over navy #193B67 with yellow #F4BC26 sweep. Vary skirt, stripe and body independently, pale roof|মেঘডানা ৭১ / MEGHDANA 71 on flank, মিরপুর ১০ • ফার্মগেট on header, STOP rear|Range from long side scrapes to crushed corners, rippled skins, mismatched brush repaints and rusty seams. Keep glazing intact by default|
|sedan|Whole shell and bumpers pearl #ECEBE4, silver #AAB0B4, charcoal #45484C or black #191B20|Usually none. Optional ঢাকা মেট্রো on plate, PRIVATE small rear glass|Mostly clean, occasional bumper scuff or dusty sill|
|microbus|White #F0F0E9, silver #BBC1C4 or dark #303740 body, matching or #35383A bumpers, optional #757F8D belt|Usually blank, optional সংরক্ষিত / RESERVED on windscreen card|Mostly undamaged, dusty rear hatch, light wear at sliding rail|
|cng|Green #06834B or #007344 shell and gates, #151919 canopy, fine #F2D784 piping|ভাড়ায় চালিত on side, CNG on rear|Rubbed nose, chipped fender edges, faded hood and rusty gate|
|cycle-rickshaw|Frame #B12526 or #146856, hood #C6223E or #1465A1, #FFD349 and #39AD83 floral inserts|চাঁদপাখি ২৭ / CHANDPAKHI 27 on rear board border|Worn grips and seat, polished rails, patched fabric, chipped painted tin|
|cycle-van|Weathered grey-brown planks; dark green, dark red, black or rusty frame; lists in `rickshaw-colours.json`|Blank|Heavy abrasion, exposed pale wood, rusty fasteners and dusty spokes|
|truck|Worn yellow cab and bumper, bare rusty steel body with green marks on the tailgate and yellow ones on the lower rail|None, plain green plates|Scrapes and chips on the cab, scratches, dents and rust on the steel|
|motorcycle|Tank and side cowls #A92324, #244C89 or #202328, optional #CBCED1 flash|Usually none, occasional ঢাকা মেট্রো plate and small 125 on side|Light road film, scratched exhaust guard, dulled seat|
|pickup|Whole skins: `blue`, dark blue cab and lighter bed with a yellow side strip, and `yellow`, cream roof and a blue side stripe|ভাড়ায় চালিত on the side strip, আল্লাহ হাফেজ or ধন্যবাদ on the tailgate|Rust on edges and hinges, scraped nose, worn bed floor|

## Lamps

Positions below are approximate centre height / absolute lateral offset from centreline in mm. Mirror pairs. Use neutral clear front lenses, amber indicators at outside edges, red rear stop/tail with clear reverse inserts on four-wheel vehicles. Keep emission independent.

|Preset|Front|Rear|
|---|---|---|
|city-bus|Low pairs 790/940, upper clearance markers 2950/1090|Vertical stacks 980/1070, upper markers 2930/1080|
|sedan|Swept corners 660/655|Wraparound 785/655, centre stop behind glass 1080/0|
|microbus|Tall corners 790/670|Hatch pillars 1000/760, centre stop 1810/0|
|cng|Single 670/0, indicators 850/420|Small upright pairs 660/510|
|cycle-rickshaw|Optional dynamo light 800/0|Reflectors 650/445, no standard brake lamp|
|cycle-van|Usually absent|Reflectors 700/500, often absent|
|truck|Corner lamps 830/850 with the turn signal wrapping round the side, small side marker ahead of the door|Under the tailgate: red 900/730, amber 900/910|
|motorcycle|Cowl 915/0, indicators 880/175|Under seat 815/0, indicators 770/165|
|pickup|Swept corners 760/520|Under the tailgate 500/500|

## Evidence and limits

Published [compact sedan dimensions](https://en.wikipedia.org/wiki/Toyota_Corolla_(E160)), [H200 van dimensions](https://en.wikipedia.org/wiki/Toyota_HiAce) and [pickup wheelbase](https://en.wikipedia.org/wiki/Toyota_Hilux) anchor representative sizes. [Bangladesh auto-rickshaw description](https://en.wikipedia.org/wiki/Auto_rickshaw#Bangladesh) describes green CNGs. [Rickshaw art](https://en.wikipedia.org/wiki/Rickshaw_art) documents decorated hoods, side panels and the rectangular painted metal board between the rear wheels. The project direction specifies grayscale recolouring and separate lettering. Bus/truck versus car/van damage contrast comes from the brief.

Treat all other dimensions, wheel choices, overhangs, exact lamp placement, colour swatches, lettering examples and wear distribution as modelling estimates for plausible variants. No measured Mirpur fleet sample. Generated orthographic studies are visual guides, not survey drawings.

## Asset index and import notes

Each refs/<preset>.png contains side, roof, front and rear views in reading order. Scale each view separately. The pickup front shows the wheel on the wrong side. Place the driver on the vehicle right. Use the reference silhouettes for modelling and the grayscale sheets below for material work. Reflections, steering positions and small fittings can disagree across generated views.

|Sheet in elements/|Layout from upper left, rows in reading order|
|---|---|
|wheels.png|2 × 2 cells of 627 px. Heavy steel, sedan alloy, CNG, pedal cycle. Fit each to its own hub centre.|
|wheels-light.png|Two 887 px cells. Motorcycle disc wheel, van or pickup steel wheel.|
|lamps-trim.png|Headlamps above tail lamps and indicators, then slat and mesh grilles, steel and plastic bumpers. Tint individual lenses.|
|doors-glass.png|Sedan doors and van slider, bus door and windows and windscreen, service panels. Keep glass opaque.|
|cycle-materials.png|Four 768 × 512 regions. Wood, painted metal, canvas and boat painting. Inset UVs a few pixels at boundaries.|

Cutouts are grayscale PNG with straight alpha. The cycle materials are opaque grayscale. Preserve alpha coverage when mipmapping thin spokes. Trim sheets have uneven gutters, so add padding when repacking. These are shared elements for assembling vehicle skins.

All masks are 512 × 512 linear data. White increases the effect. Use repeat sampling. The [2 × 2 check](repeat-2x2.png) shows dirt, road dust and rain streaks across row one, rust, scratches and paint chips across row two, then dent depth, repaint patches and the matching OpenGL tangent normal (+Y). White dent depth goes inward. Vary UV offsets per vehicle and use sparse panel selection for dents and repaint patches to hide the repeated shapes. Keep rain upright. The rounded dents represent shallow impacts. Use geometry for major crushed corners.
