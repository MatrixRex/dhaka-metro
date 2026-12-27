# Target shop build spec

Copy `art/target/target.jpeg` as one hand-laid shop. Look at it first. Wear and grime stay. No footpath.

## Art (all in art/target/, made-up brands, flat lit)
- back-shelves.jpeg  : bg, back wall shelves (opaque, crop as needed)
- counter-front.jpeg : counter face (glass case left ~0-46%, planks ~52-84%, side door ~85-99%; the post in it is the pillar)
- sign.jpeg          : the whole signboard face (4:1)
- strips.jpeg        : 9 hanging packet strips on #FF00FF
- counter-items.jpeg : 6 jars, scale, sweet rack, 2 candy bags, puffed rice stack on #FF00FF
- front-goods.jpeg   : freezer, 2 crates, water pack, 20 L jug, 2 open sacks, carton, tied sack on #FF00FF
- surfaces.jpeg      : 2x2: plaster | brick / rusty tin | red painted wood

## Layers (user's words)
- bg: back shelves. Layered flat images, barely seen from the game camera. No 3D.
- mid: front desk/counter and hanging items. 3D.
- front: more hanging items, fridge, boxes, containers, sacks. 3D (boxes, cylinders/lathes, cards).

## Measurements
Pixels of target.jpeg scaled to 2212x1659 wide. ~370 px = 1 m at the sign plane (z=0).
world x = (px - 1100)/370; world y = (1480 - py)/370. Ground y=0 at the freezer's feet. +z towards the street.
Reference camera: eye (0, 1.76, 5.5), level, vertical fov 44.3, aspect 4:3. Tune to overlay well.
Things in front of z=0 appear larger than in the plane: correct their size and place for perspective.

- Unit: facade from px 70 to 2050 (brick pier 70-230, plaster 230-390 and 1805-2050). Height ~4.0 m, brick band above the awning. Depth 5 m (plain shell).
- Step/plinth under counter: top py 1360.
- Opening: px 390-1800, top py 590. Red painted frame posts 385-415 and 1778-1805. Centre pillar 1080-1128 (full opening height, in front of counter).
- Tin awning: corrugated, px 35-2135 wide, wall end ~3.35 m high, front edge ~3.1 m, projects ~0.9 m; wooden rafters and diagonal struts under it (px 320, 680, 1100, 1500, 1850); two hanging ropes (px 670, 1545); bare bulb at px 1105 just under it.
- Sign: px 327-1872, py 421-580, slightly proud of the wall.
- Counter: front z about -0.2, top py 1078, px 435-1770, on the step.
- Back shelves: z -0.85, px 440-1390; right of it (1400-1700) is a dark doorway/void.
- On the counter: 5 jars px 450-738 (py 968-1078); scale 760-900; sweet rack 915-1040 (py 905-1078); about 8 jars 1140-1425 (py 990-1078) plus one raised jar; puffed rice 1425-1485. Jars are turned shapes with the jar art, not flat cards, at slightly different depths.
- Hanging, inside (mid): strips across px 495-1690 from py 620, ends uneven 700-840, about 24, two groups split by the pillar, staggered in depth.
- Hanging, outside frame (front): left cluster px 278-497 (py 695-1035, 4 strips), right cluster 1705-1942 (py 690-1045, 5 strips); 2 candy bags at the pillar (1025-1170, py 705-870); clear bags left (465-575, py 775-950).
- Front goods (stand on ground/step, z +0.15..+0.8): 2 cartons stacked px 213-332 (py 1295-1497) with tied sack on top; freezer px 335-745 (py 1127-1485, depth 0.65, front z ~+0.55, lid on top); two crates stacked px 712-850 (py 1260-1520) with water pack on them (py 1180-1283); two open rice sacks px 848-1072 (py 1200-1350, behind the jugs); water jugs: 3 in front px 838-1132 (py 1328-1525) and 3 behind, lathes, translucent look optional.
- A few wire bundles at the upper left and right.
