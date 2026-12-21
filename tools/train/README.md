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


