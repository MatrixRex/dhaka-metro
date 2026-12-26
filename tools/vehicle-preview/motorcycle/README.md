# Motorcycle and rider

One low-poly Dhaka commuter motorcycle with its rider in three LODs, with one 512 x 256 atlas. The game picks the body colour, shirt, trousers, helmet and skin from the vehicle's seed.

|File|What it is|
|---|---|
|`layout.json`|Atlas tiles, the area in metres that each drawing covers, axles and wheel size|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `motorcycle.blend`|
|`marks.json`|Where the parts are on the reference sheet, in sheet pixels|
|`skin.py`|Bakes the atlas and the surface map|
|`../meshkit.py`|Mesh checks and GLB export, shared with the other builders|

|Level|Bike|Rider|Triangles|Of the level above|
|---|---|---|---|---|
|LOD0|956|284|1240||
|LOD1|298|164|462|37%|
|LOD2|92|64|156|34%|

Each level is one draw call. The mirrors go at LOD2.

## Colours

`src/vehiclegen/motorcycle-paint.json` lists the bike's colours and the rider's `shirts`, `trousers`, `helmets` and `skin`, with a weight each: a weight of 20 is twice as common as one of 10. Every list is picked on its own. Edit them in Studio → Vehicles → Motorcycle. **Body colour** there picks one colour to look at, or leaves it to the seed. To add a colour, add a line to the file.

The atlas is black where there is paint or cloth. The alpha of the surface map says how much colour shows there, with its shade, and the shader adds `colour x mask`. So edges stay clean at every mip level, and the surface map must be as large as the atlas.

The helmet uses a 64 x 96 atlas tile with mirrored left and right UVs. Its shell remains the live `helmets` colour, while the visor frame and reflection, chin vent, rubber lower seal, crown vents and side pivot are fixed texture details. The helmet has 116 / 60 triangles in LOD0 / LOD1, with the existing coarse rider proxy in LOD2.

The rider's faces belong to bones named after what is worn (`Shirt`, `Trousers`, `Helmet`, `Skin`, and `_Fork` for the parts that turn with the bar). `tools/vehicle-preview/build.mjs` turns those into regions, and the shader gives each region its colour. Cloth and skin get dust, but no rust, chips or dents.

## Cutouts

The wheels, crash bar, stays and number plate guard are flat cards. The atlas alpha cuts out their holes, and the shadow uses the same holes. Alpha also marks the lamps. The edge of a hole passes through the same values, and so does the edge of a tile beside one when seen from afar. So lamps only count inside the limits in `openwork` in `src/vehiclegen/projected.ts`. Move those if a lamp moves, and keep holes out of them. Beyond LOD0 the wheel sides are squares that the atlas cuts round.

## Bake the atlas

Put the sheet in a folder outside the repository, named `motorcycle-sheet.jpg`. **Never commit a sheet.** Python needs NumPy and Pillow. You can set `MOTORCYCLE_SHEETS` instead of passing `--sheets`.

```powershell
python tools/vehicle-preview/motorcycle/skin.py --sheets E:\path\to\sheets
```

The bike carries no brand marks and no lettering, and its plates are blank. `.cache/motorcycle/preview.png` shows the result with sample colours, and `motorcycle.blend` uses it.

## Change the mesh

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/motorcycle/build.py
node tools/vehicle-preview/build.mjs --only=motorcycle
node --experimental-strip-types --test src/vehiclegen/motorcycle.test.ts
```

Bake the atlas first, as the Blender step reads `.cache/motorcycle/preview.png`. The step stops on open edges in closed parts, flat triangles, and parts that cut each other with the wheels rolled or the bar turned 0.5 rad either way. Add `-- --draft` to list the cuts and save anyway. The GLB origin is on the ground under the rear axle, +Z forward, +X on the bike's left. Triangle counts are fixed in the test.
