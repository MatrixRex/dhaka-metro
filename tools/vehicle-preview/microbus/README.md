# Microbus

One low-poly Dhaka microbus (a high-roof van with a bull bar) in three LODs, with one 512 x 256 atlas and one body colour per van. The game picks the colour from the vehicle's seed.

|File|What it is|
|---|---|
|`shell.json`|Dimensions in metres, contours and the atlas layout|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `microbus.blend`|
|`marks.json`|Where lamps, glass, grille and shut lines are on the reference sheet, in sheet pixels|
|`skin.py`|Bakes the atlas and the surface map|
|`../meshkit.py`|Closed parts, collision checks and GLB export, shared with the other builders|

|Level|Triangles|Of the level above|
|---|---|---|
|LOD0|576||
|LOD1|272|47%|
|LOD2|118|43%|

Each level is one draw call. At LOD2 the mirrors go and the bull bar is painted on the nose.

## Colours

`src/vehiclegen/microbus-paint.json` lists the colours with a weight each: a weight of 20 is twice as common as one of 10. It also holds the lightness spread between vans, the share that drives with the cabin light on, and the shine of the lacquer. Edit it in Studio → Vehicles → Microbus. **Body colour** there picks one colour to look at, or leaves it to the seed. To add a colour, add a line to the file.

The atlas is black wherever there is paint, and the alpha of the surface map says how much paint shows there, with its shade. The shader adds `body colour x paint mask` to the atlas, so no edge gets a halo at any mip level. For this the surface map must be as large as the atlas. The other channels are the bus's: red gloss, green cabin light, blue turn signals. `paint` in `src/vehiclegen/projected.ts` switches this on.

## Bull bar

The bar is a bent strip whose alpha cuts out the openings; anything below .26 is discarded, in shadows too. Alpha also marks lamps, so the bar's soft edges would glow. `bars` in `projected.ts` prevents it: there are no lamps lower than `under`, nor nearer to the middle than `within`. Change these if you move the lamps or the bar.

## Bake the atlas

Put the sheet in a folder outside the repository, named `microbus-sheet.jpg`. **Never commit a sheet.** Python needs NumPy and Pillow. You can set `MICROBUS_SHEETS` instead of passing `--sheets`.

```powershell
python tools/vehicle-preview/microbus/skin.py --sheets E:\path\to\sheets
```

The van carries no brand marks and no lettering, and its plates are blank.

## Change the shell

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/microbus/build.py
node tools/vehicle-preview/build.mjs --only=microbus
node --experimental-strip-types --test src/vehiclegen/microbus.test.ts
```

Bake the atlas first. The Blender step stops on open edges, flipped or flat triangles, and parts that cut each other with the wheels rolled or steered. The GLB origin is on the ground under the rear axle, +Z forward, +X on the van's left.
