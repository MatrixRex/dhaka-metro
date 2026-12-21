# MRT Line 6 exterior

## Driving cab

The cab uses a separate GLB and the same axes and metre scale as the shell. Run the following from the repository root with the dependencies below. The surface and artwork step writes intermediate files to the system temporary directory. The Blender step tests contact, bakes vertex occlusion and writes the model. It must run in a fresh background process.

```powershell
python tools/train/cab_maps.py
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/train/cab.py
```

With Vite running and ImageMagick on PATH, set `STUDIO` to its origin if different from `http://localhost:5173`. Refresh only the driver rows in the two reflection maps, then capture the game and Studio. The capture script also saves an LCD inspection frame as `mrt6-cab-display.png` in the temporary directory for Blender. The game supplies this texture dynamically.

```powershell
node tools/train/cab-probes.mjs
node tools/train/cab-shots.mjs
node tools/train/benchmark.mjs local --cab
```

In the Train adapter, select Driver, Desk, Door cameras, Master, Handset, Switches, Crew door, Partition or Seat with the straight train. The Driving cab folder controls speed, notch and reverser. Platform doors moves the leaves seen by the cameras and drives the cab indicators. The Train reflections panel also exposes LCD and night task lighting controls. The cab has 73,740 triangles and 14 draws. The master nodes carry an array of 13 spindle angles from EB to P4, derived from the printed scale in the Blender build. See [cab inspection notes](../../Docs/Features/train/previews/cab/README.md) for the reference comparison, limits and measurements.

## Passenger saloon

The saloon uses a separate GLB, `public/train/saloon.glb`, with the shell's axes and metre scale. [The plan](../../Docs/Features/train/PASSENGER_CABIN_PLAN.md) lists what it includes and how it was built. `saloon_maps.py` draws the tiled surfaces and the print atlas (door stickers, the Line 6 route strip, door IDs and safety signs; no adverts) into the system temporary directory. It needs Python, NumPy and Pillow. It shapes the Bangla text with Windows GDI+ and Nirmala UI, through PowerShell. The Blender step builds three LODs, checks contact, bakes vertex occlusion and writes the GLB. Run it in a fresh background process.

```powershell
python tools/train/saloon_maps.py
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/train/saloon.py
```

The model has two module types:

- `End` runs from the gangway end door (body end at z 0.40) to z 2.38, where the cab cars' partition stands. Only cars 1 to 4 use it. The shader collapses it in the cab cars.
- `Body` runs from 2.38 to the body end at 19.60, including the far end door and vestibule panel.
- `Bulk` is one plate closing the 3.72 m ceiling over the cab partition. Only the cab cars use it. The saloon ceiling is above the shell's head-rail box, so `src/train.ts` folds that box's underside and top flat when the shell loads (all of it in trailers, up to z 2.38 in cab cars).

The straps (`EndStraps`, `BodyStraps`) carry per-vertex `_PIVOT` and `_SEED` attributes. The door-leaf decals and the stainless saloon face of the leaves are split into `Fixed`, `SlideA` and `SlideB`. Vertex colour alpha holds a roughness multiplier, stored ×0.5. `src/saloon.ts` merges each finish into one InstancedMesh per LOD across the six cars, giving 9 draws for each level shown. The Panel finish casts shadows at LOD0 and LOD1 (the shell's single-sided skin does not block low sun above the windows). `src/saloon-shader.ts` adds:

- two LED line lights along the ceiling troughs, with line-normalised specular and capped specular anti-aliasing;
- the strap pendulums;
- the sliding door decals.

Per-car triangles:

| Level | Switch | Body + straps | End + straps |
| --- | --- | ---: | ---: |
| LOD0 | the car the camera is in (< 0.5 m) | 57,028 + 35,520 | 6,038 + 3,552 |
| LOD1 | < 60 m | 14,568 + 11,520 | 2,254 + 1,152 |
| LOD2 | < 300 m, no straps | 3,266 | 756 |

Beyond 300 m nothing is drawn. The `Saloon` folder of the reflections parameters (`src/reflections/params.json`) holds:

- LED level, day factor, gloss and bounce;
- LCD brightness;
- strap swing, damping and shake;
- LOD distances.

The straps are damped pendulums. They lean against the car's acceleration, which is filtered from the car-centre positions, and `rideFeel` track shake excites them. Handrails stay rigid.

In the Train adapter, the Saloon, Saloon bench, Saloon door, Saloon straps, Saloon ceiling, Saloon gangway and Saloon window cameras frame the interior. Forced LOD also applies to the saloon. In the Saloon ride test folder, Drive straps feeds the cab notch into the pendulums: notch to acceleration, plus a curve slider. With Vite running, refresh only the passenger rows of the two interior probe atlases, which keeps the driver's row pixel-exact. Then capture the Studio and game views to `Docs/Features/train/previews/saloon/`:

```powershell
node tools/train/saloon-probes.mjs
node tools/train/saloon-shots.mjs        # or: studio | game
```

## Rounded edges (bevel sub shader)

Hard edges on all three parts are rounded by the fake-bevel sub shader ([bevel-shader.md](../../Docs/Systems/bevel-shader.md)), not by bevel geometry. `src/train-bevel.ts` does both steps the same way everywhere: `bevelGeometry()` bakes the edge attributes once per source geometry (cached, LOD0/LOD1 only, after every other geometry edit such as the head-rail fold), and `chainBevel()` appends the bevel after a material's existing compile chain (night patch, task light, LCD, CabPlate). Each part has its own hot-reload scope: `train-bevel`, `cab-bevel`, `saloon-bevel`. The band width is `trainWidth` in `src/bevel/params.json` (1 cm); strength, profile and pixel fade are shared with the buildings. The exterior only shows the bevel close up: it fades by view-space depth from `trainFadeStart` (2 m) to `trainFadeEnd` (8 m), and beyond that the shader skips the bevel loop. The cab and saloon (`trainInteriorBevelUniforms`) have no distance fade, since they are always seen close; only the pixel-width fade applies. The Train adapter has a Bevel folder with these sliders and Show bevel band.

| Part | Bevelled finishes | Skipped |
| --- | --- | --- |
| Exterior | Stainless, Enamel, Plant, RunningGear, Rubber; the collector's carbon strips | Glazing, Lamp, LED, Destination, Graphics and Number decals; collector links, joints and brackets (non-uniformly scaled instances) |
| Driving cab | CabCloth, CabEnamel, CabGrip, CabMetal, CabPlate, CabVinyl | CabLCD, CabLight, CabPrint labels |
| Saloon | Panel, Metal, Strap, LeafMetal | Floor, Print, Leaves stickers, Light, LCD |

Back faces are left alone (`gl_FrontFacing`), so the double-sided cab and saloon linings do not get an inverted roll. Car 5 is a pure rotation, so its convex and concave edges read the same as car 0's (checked with the band view).

Bake cost (whole train, each source geometry once; memory is vertex and index buffers):

| Part | LOD | Triangles | Vertices before | Vertices after | Memory before | Memory after | Bake |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Exterior | 0 | 93,699 | 105,366 | 220,108 | 5.9 MB | 16.2 MB | 422 ms |
| Exterior | 1 | 24,207 | 29,911 | 47,644 | 1.7 MB | 3.5 MB | 75 ms |
| Driving cab | 0 | 73,050 | 87,229 | 213,913 | 4.7 MB | 15.1 MB | 472 ms |
| Saloon | 0 | 74,112 | 122,205 | 191,094 | 6.3 MB | 13.3 MB | 649 ms |
| Saloon | 1 | 21,168 | 38,193 | 61,600 | 2.0 MB | 4.2 MB | 107 ms |
| Total | | 286,260 | 382,952 | 734,431 | 20.6 MB | 52.4 MB | 1.7 s |

Triangle and draw counts do not change. The bake runs on the main thread while the train modules load (about 1.7 s on the development machine); moving it to a worker or to build time is still open.

To compare, run `node tools/train/bevel-shots.mjs` with Vite on 5173. It writes off, on and band views plus GPU timing to `Docs/Features/train/previews/bevel/`. It also shoots the exterior door straight on from 1, 4, 8, 15 and 30 m (`dist-*`, montage `distance-series.jpg`). Off narrows the train band to 0.1 mm; add `BASELINE=1` to time a load with `?nobevel` (no bake, no chain).

## Smooth tubes and rings

`saloon.py` shades everything smooth and then auto-sharpens edges over 35 degrees. Tube, lathe and strap-ring walls are tagged with a smoothing group (`SMOOTH`), and `smooth_tubes()` clears the sharp flag on edges inside one group, so an 8-sided tube shades round instead of faceted. Profile steps and pipe mitres sit between groups and keep the 35 degree rule. The strap ring is 24 x 8 segments at LOD0 (was 18 x 6, which shaded as a twisted hexagon) and 10 x 6 at LOD1 (was 8 x 4). The train bevel bakes with `smoothNormals`, so edges whose normals are continuous get no bevel band. `node tools/train/ring-shots.mjs <label>` captures ring, pole and seat close-ups to `Docs/Features/train/previews/rings/`.

## Side windows and door travel

The open leaves must end behind solid wall. A leaf sits 0.382 m off its door centre and is 0.745 m wide, so its outer edge is 0.7545 m out; `setDoors` in `src/train.ts` slides it 0.751 m, which takes the edge (and the saloon-side skin, gasket and seam, 0.752 m + 0.751 m) to 1.5055 m from the door centre. The saloon's window frame stands 0.025 m proud of the opening. Every side window therefore stops 1.565 m from a door centre, which leaves 3.5 cm of wall past the open leaf. `WINDOWS` in `tools/train/build.py` and `tools/train/saloon.py` hold the same list and must stay in step:

| Window | Centre (m) | Width before | Width after |
| --- | ---: | ---: | ---: |
| End (both ends; not in cab cars at the cab end) | 1.256 -> 1.204, 18.744 -> 18.796 | 1.066 m | 0.962 m (outer edge kept) |
| Between doors (three per side) | 5.5, 10.0, 14.5 | 1.862 m | 1.370 m |

Height (1.075 m), corner radius (0.138 m) and the door leaves' own windows are unchanged. Before this, the open leaf covered 0.187 m of each window between doors and 0.045 m of each end window. `node tools/train/door-shots.mjs` captures the doors open and closed, inside and out, both sides, car 5 and night, to `Docs/Features/train/previews/doors/`.

## Door frame and pockets

The shell's door opening (`build.py`) is 1.464 m wide with r 0.1 m corners; its rubber reveal sits at x 1.451 to 1.466, 4.5 to 6 cm outboard of the saloon liner (`WALL` 1.405). In `saloon.py`:

- **Jamb and head.** The jamb pillars stand `JAMB` (4.5 cm) inside the shell opening, so the saloon opening is +/-0.687 m, and a `HEAD_TRIM` (6 cm) alloy bar under `HEAD_Y` puts the head at 3.155 m. The shell's rounded corners stay behind the square saloon frame from the doorway and from beside the jamb.
- **Corner fills.** `door_pocket()` squares the shell opening's four r 0.1 corners from inside with flat inward-facing fills at x 1.4505, on the shell's own corner points (9 segments at LOD0, 5 below, matching `build.py`). From outside they sit behind the skin and reveal. The top ones run up to the pocket's top cap, which holds them.
- **Pockets.** Each leaf parks in a closed box: an inner lining at x 1.418 (outboard of the shell's inner plate at 1.414 and never coplanar with the liner; the saloon leaf's rearmost part is at 1.4245), an outer lining at x 1.468 (just inside the skin; it starts 0.762 m out, behind the shell reveal, so its back never faces the doorway), top and bottom caps at y 3.222 and the floor, and an end cap 1.535 m from the door centre, past the leaf's 1.5055 m travel and inside the 1.54 m window frame. All faces point into the pocket, so an open or moving leaf never shows a culled back face or the inside of the wall. They are built at every LOD.

`node tools/train/pocket-shots.mjs <label> [filter]` captures the doorway inside and out (open, half and closed), along the car side, from the platform, car 5, night and the +X side to `Docs/Features/train/previews/pockets/`. With `BACKFACE=1` every material is drawn double-sided with back faces in magenta.

## Door bay jamb

After the door-side photo (Docs/Features/train/refs), on every pillar of every door, both sides:

- **Rib.** The pillar's flat face (u 0 to 0.065) carries a raised rib, `RIB` (30 mm) wide and `RIB_U` (14 mm) proud, along its door-side edge from the floor to the header, with four countersunk screws down it at LOD0. The rib is built at every LOD.
- **Rubber.** A dark rubber seal runs the leaf height in the gap between the pillar and the leaf. It sits on the pillar's door-side face, 16 mm wide, from just proud of the leaf (x 1.421; the leaf is at 1.4245) to half the pillar's depth, with a chamfered front corner. A second seal runs under the head trim. The centre seam keeps its inked black nosing on the leaves. Both seals are built at every LOD.
- **ID box.** A boxy housing sits under the header on the wall side of the rib (2 mm clear of it), from the rib to 3.5 cm past the pillar. Its chamfered front carries the door ID label at LOD0 and LOD1, with two screws at LOD0.
- **Pull handle.** A slim stainless bar (r 11.5 mm) hangs 10 cm off the wall, 4 cm past the pillar's wall-side edge, from 2.58 m to a rounded end at 2.05 m (0.53 m). Its top bends over into a standoff on a flat bracket plate screwed to the pillar face. The bar is shown at LOD0 and LOD1. It ends above the bench end screen (top 2.02 m), so it cannot run the full height, though the photo shows it continuing below the frame. It replaces the old pull rail on standoffs down the pillar face and the tall pole left of the door. Both sides of a door now get the bench-end rail with its wall arm and flange, which is the horizontal rail at the photo's upper left.
- **Intercom.** The intercom moved from 0.875 m to 1.0 m from the door centre, clear of the handle. At the two priority-bay doors (door 1 side A, door 4 side B), it moves to the other side of the door.
- **Priority sign.** The sign is now teal (`saloon_maps.py`), 0.33 by 0.24 m. It carries the Bangla and English title, five pictograms on white, and an arrow pointing back to the seats. That arrow line holds the Bangla `বিশেষ চাহিদা সম্পন্ন এবং প্রবীণ ব্যক্তিগণ` and "Persons with Special Needs & Elderly People". There are two tiles, `priority` (left arrow) and `priorityR`. The sign hangs at 2.64 m, 5 cm clear of the handle, with the no-eating sticker past it, short of the window.

`node tools/train/doorbay-shots.mjs <label> [filter]` captures close portrait views at the photo's angle (wall left and right, both sides, the priority door, car 5), the door head, the seal from the door side, and aisle views by day and night to `Docs/Features/train/previews/doorbay/`. Side-by-side comparisons with the photo are in `compare/`.

## Windows and z-fighting

Every saloon material is double-sided (`saloon.glb`); the shell's are drawn front-side only (`src/train.ts`). A saloon face therefore fights any surface in its plane, whichever way either faces.

- **Window reveal.** The shell's inner window reveal runs from the glass (x 1.459) to 1.414 on the pane outline, inset `WIN_LINE` (0.029 m). The saloon reveal used the same outline from the liner (1.405) to 1.4575, so the two shared a plane round every side and end window and z-fought along the sills and corners. `WIN_IN` (`WIN_LINE` + 3 mm) now sets the saloon's liner holes, reveal, frame plate and the transom and latch positions, so the saloon reveal stands 3 mm inside the shell's and covers it.
- **Door header.** The header box's section ran its front up to `HEAD_TOP` behind the cove slope and folded over itself, so its triangulated end caps overlapped. The front now stops where it meets the slope (3.604 m) and the cove face over the header starts there; the visible shape is unchanged.
- **Door leaves.** The saloon face of each leaf is a single double-sided plate; it needs no separate back.

`tools/train/coplanar.py` (Blender, background, `-- --lod 0|1 [--open] [--region x0,x1,y0,y1,z0,z1]`) imports both GLBs and lists every pair of triangles within 1.5 mm of one plane that overlap by more than 1 mm^2 and would fight, by part and place; `DUMP=<text>` prints the triangles. What it still lists are mostly faces pressed against another part (the back of a box on the liner, a bottom on the floor, the end screens' two layers, the bench back's wall edge behind its lip), which no camera sees, plus the shell's own door rubber and gangway-end overlaps and the cab cars' partition, which never draws with the gangway end. `node tools/train/window-shots.mjs <label> [filter]` captures the windows at grazing angles (sill, corners, door-adjacent, end, door leaf, both sides, car 5, night, from outside) to `Docs/Features/train/previews/windows/`, each drawn with the near plane at 0.3 m and 0.08 m; `<label>-zf-<name>.png` marks the pixels that change, which is where surfaces fight (swinging straps also change between frames).

## Exterior and consist

Open the Train adapter in Studio at `/tools/studio/index.html?adapter=train`. The Stage clock controls daylight. The Train folder controls the platform doors, contact height, stagger and forced LOD. Enable Sharpest curve and use the Bellows camera for the surveyed bend. Return track bend selects the opposite track while Sharpest curve is on. The straight test wire hides on either bend. Studio uses sky reflections. The game adds moving reflection probes, cabin reflections and station lighting.

## Rebuild

Use PowerShell from the repository root. The texture step needs Python, NumPy, Pillow and the Windows Arial and Nirmala UI fonts. Skip it when the supplied maps are unchanged. Run the Blender script only in a fresh background process because it initializes an empty file.

```powershell
python tools/train/textures.py
python tools/train/equipment_maps.py
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/train/build.py
```

To refresh the exterior GLB alone, append `-- --glb-only` to the Blender command. The revised parked wipers were exported this way, leaving the existing inspection file untouched.

The Blender build requires Node with TypeScript stripping and the project dependencies for the inspection rig. The script writes a modular GLB under `public/train`, then arranges an editable leading pair and a static collector and bellows from the runtime geometry in `MRT6.blend`. Use Material Preview to inspect the atlas. LOD1 and LOD2 are hidden in the source file. Rebuild from the script to export, since the inspection layout includes linked copies that would duplicate parts in the game.

The editable cab and trailer shells are multi-material meshes. The top of the moulded cap uses the same ring samples as the roof shoulder. The punched side and windscreen outlines also define the first rings of their reveals. Blender calculates split normals at 35 degrees and preserves flat stampings across narrow lips. The exporter copies these normals onto temporary single-finish meshes to preserve vertex colour on all slots in Blender 5.2. The steel UV repeat is 1.125 m along the car, with separate 3 m strips for sheet and trim. The texture generator draws the artwork and derives tangent-space normals from a procedural rolled surface.

The GLB names encode module, finish and LOD. The `Rotor` module is one roof fan on its own axis, placed four times per car by `src/train.ts`, so it can be spun. Paint shares the steel normal and roughness maps, and the collector weathering is a shader in `src/collector.ts`. The end module rotates for the rear. Door modules keep their orientation on all six cars. The consist articulates on two bogie centres per car. The five gangways use one skinned mesh with a bone attached to each rigid car. The return train follows distances measured on its own track. The inverse distance table maps its wire queries back into survey chainage. Runtime links and carbon strips use the contact spans from the viaduct and the station wire underside. The current survey is level at rail height. The independent height control exercises the linkage without changing the line.

## Gangway and end doors

After the gangway door photo and the end-of-saloon photo (no adverts copied):

- **Spacing.** The 20 m car pitch is unchanged (`src/consist.ts` LENGTH, `stationgen/platform.ts` CAR, `sim.ts` TRAIN_LENGTH), so platform doors and the sim are untouched. Each car body now stops `BODY_END` = 0.40 m short of the pitch line at its coupled ends (`build.py`, `saloon.py`, `src/gangways.ts` GAP = 0.8, `check.mjs`). Before, the bodies ended at 0.15 and 19.85, a 0.30 m bellows with the end walls about 0.36 m apart and no door. Now the bellows spans 0.80 m between body ends, and door to door is about 1.00 m. The drawbar halves in `build.py` reach across the gap and meet at the pitch line. Cab cars keep the cab and partition at the cab end.
- **End door.** `saloon.py` `gangway_end()` puts the door wall `END_DOOR` = 0.10 m inside the body end. It holds a stainless single-leaf door (0.86 m opening, `END_HALF` 0.43, head 3.10 m) in an alloy frame matching the side jambs, its foot running in a sill. The leaf has a tall rounded window (`END_WIN`) with a dark gasket and an inner chrome ring on both faces, a vertical D pull with square brackets near its leading edge, the red Bangla and English "do not stay on the gangway" sticker on the glass, an exit sign over the door and a no-eating sticker beside it. The glass is the new `Glass` finish (`src/saloon.ts`: transparent, depthWrite off, no shadows). The door is static and closed.
- **Vestibule.** `src/gangways.ts` adds two skinned meshes on the bellows skeleton: the lining (pleated dark rubber, a closed rounded-rectangle tunnel over the door opening, the bridge plate in two ribbed halves each hinged to one car, and stainless side guards) and a ceiling light. Both show at bellows LOD0/LOD1 only, and neither casts nor receives shadows. The outer bellows got wider and kept its pleats (12 folds at LOD0, 8 at LOD1).
- **Checks.** `check.mjs` on the two sharpest curves (6.85 and 6.93 degrees): minGap 0.630, maxGap about 0.975, maxMiss 0.
- **Shots.** `node tools/train/gangway-shots.mjs <label> [filter]` captures the saloon end, the door close-up and its handle, the vestibule in five directions, outside from the side, oblique, below and above, the sharpest curve, night views, car 4 to car 5 and the cab car's far end to `Docs/Features/train/previews/gangway/`. With `BACKFACE=1` it paints back faces magenta (a `bf` label prefix). The `control-inside-bellows` shot proves the hook works. On the 13 other shots, magenta appeared only as 16 px on the bogie axle boxes from below.

## Verification

Each build runs `contact.py` on the assembled cab and trailer at every level with the doors closed and open. It finds connected mesh islands, then tests nearby triangles for intersection or coincident boundaries. Normal contact tolerance is 0.02 mm. Single quads including screen-printed markings allow 3.2 mm of depth offset. It also checks the LOD0 collector at the 5.25 m inspection height. This measures connectivity. The separate route sweep tests gangway clearance and carbon contact.

With Studio running, run `node tools/train/check.mjs http://localhost:5173` using the actual Studio port. This uses local Chrome through Playwright. It checks the exported cap and skirt colours, steel maps, normals, model door centres, leaf movement, LOD selection, both directions of the route, station stops and both collectors at several heights. The route sweep uses the default line plan. The game passes its active viaduct plan, which can have different mast placements.

Run the following with Studio on localhost port 5173 and ImageMagick on PATH. See the [inspection notes](../../Docs/Features/train/previews/pass3/README.md).

```powershell
$env:PASS3='1'
node tools/train/compare.mjs final
node tools/train/gamecheck.mjs
node tools/train/pairs.mjs
node tools/train/benchmark.mjs local
```

Six-car colour-pass mesh totals include gangways and collectors, excluding interiors, halo sprites, shadows and post-processing.

| Model | Triangles | Mesh draws |
| --- | ---: | ---: |
| LOD0 | 472,734 | 55 |
| LOD1 | 120,738 | 51 |
| LOD2 | 36,806 | 29 |

These counts assume every car uses the same level. Different levels can be visible simultaneously on the same train.

The seven exterior reference photos guided the shape and livery. Set 014 and service 6405 follow the night view. Side fleet numbers are illustrative. The HVAC internals, coupler, underframe equipment, bogie details and collector linkage dimensions were inferred from the available views. No photo pixels are used in the texture maps.


