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

- `End` runs from the cab partition (z 2.38) to the first door bay. Only cars 1 to 4 use it. The shader collapses it in the cab cars.
- `Body` runs from 2.38 to the gangway at 19.85.
- `Bulk` is one plate closing the 3.72 m ceiling over the cab partition. Only the cab cars use it. The saloon ceiling is above the shell's head-rail box, so `src/train.ts` folds that box's underside and top flat when the shell loads (all of it in trailers, up to z 2.38 in cab cars).

The straps (`EndStraps`, `BodyStraps`) carry per-vertex `_PIVOT` and `_SEED` attributes. The door-leaf decals and the stainless saloon face of the leaves are split into `Fixed`, `SlideA` and `SlideB`. Vertex colour alpha holds a roughness multiplier, stored ×0.5. `src/saloon.ts` merges each finish into one InstancedMesh per LOD across the six cars, giving 9 draws for each level shown. The Panel finish casts shadows at LOD0 and LOD1 (the shell's single-sided skin does not block low sun above the windows). `src/saloon-shader.ts` adds:

- two LED line lights along the ceiling troughs, with line-normalised specular and capped specular anti-aliasing;
- the strap pendulums;
- the sliding door decals.

Per-car triangles:

| Level | Switch | Body + straps | End + straps |
| --- | --- | ---: | ---: |
| LOD0 | the car the camera is in (< 0.5 m) | 46,400 + 22,080 | 4,600 + 2,208 |
| LOD1 | < 60 m | 11,632 + 7,040 | 1,700 + 704 |
| LOD2 | < 300 m, no straps | 2,644 | 630 |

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


