# Private car (sedan)

One low-poly compact sedan in three LODs, with one 512 x 256 atlas and one body colour per car. The game picks the colour from the vehicle's seed.

|File|What it is|
|---|---|
|`shell.json`|Dimensions in metres, contours and the atlas layout|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `sedan.blend`|
|`marks.json`|Where lamps, glass, grilles and shut lines are on the reference sheet, in sheet pixels|
|`skin.py`|Bakes the atlas and the surface map|
|`../meshkit.py`|Closed parts, collision checks and GLB export, shared with the bus|

|Level|Triangles|Of the level above|
|---|---|---|
|LOD0|554||
|LOD1|250|45%|
|LOD2|118|47%|

Each level is one draw call. The mirrors go at LOD2, and its wheels are blocks under the body.

## Colours

`src/vehiclegen/sedan-paint.json` lists the colours with a weight each: a weight of 20 is twice as common as one of 10. It also holds the lightness spread between cars, the share that drives with the cabin light on, and the shine of the lacquer. Edit it in Studio → Vehicles → Sedan → Sedan Colours. **Body colour** there picks one colour to look at, or leaves it to the seed. To add a colour, add a line to the file.

## How the paint is stored

The atlas is black wherever there is paint. The alpha of the surface map says how much paint shows there, with its shade: 1 on a clean panel, less in a shut line, 0 on glass. The shader adds them up:

`colour = atlas + body colour x paint mask`

A sum of two layers stays right when texels are averaged, so no edge gets a white or dark halo at any mip level or on any colour. For this the surface map must be as large as the atlas. Do not bake a visible colour under the mask. `.cache/sedan/preview.png` shows the result as a white car, and `sedan.blend` uses it.

The surface map has the same channels as the bus: red gloss, green cabin light, blue turn signals and alpha paint, in its upper half (128 to 255). Rust, chips, repaint, dents and dust are added per car by the shader, on top of the colour. A model opts into all this with `paint` in `src/vehiclegen/projected.ts`, which sets `PAINT` in the shader.

## Bake the atlas

Put the sheet in a folder outside the repository, named `sedan-sheet.jpg`. **Never commit a sheet.** Python needs NumPy and Pillow. You can set `SEDAN_SHEETS` instead of passing `--sheets`.

```powershell
python tools/vehicle-preview/sedan/skin.py --sheets E:\path\to\sheets
```

- The side view decides the shape. The front and rear are projected onto the points in `shell.json`.
- From the drawn paint only thin detail is kept: shut lines, handles and creases, by comparing each pixel with the paint around it. The studio's light, shadows and reflections go.
- Lamps, the lower grille and the fog lamps are taken from the sheet. Glass, seats, visors, the upper grille and plates are painted. The rim is the average of its eight spokes, so no baked light rolls with it.
- `patch` in `marks.json` clears an area: badges, boot scripts, scuffs. The car carries no brand marks and no lettering, and its plates are blank.

## Change the shell

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/sedan/build.py
node tools/vehicle-preview/build.mjs --reuse-atlases
node --experimental-strip-types --test src/vehiclegen/sedan.test.ts
```

Bake the atlas first, as the Blender step reads `.cache/sedan/preview.png`. The step stops on open edges, flipped or flat triangles, and parts that cut each other with the wheels rolled or steered. Neighbouring panels should turn less than 35 degrees, or the edge between them goes hard. The GLB origin is on the ground under the rear axle, +Z forward, +X on the car's left.
