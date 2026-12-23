# CNG auto-rickshaw

One low-poly model with a 512 x 256 atlas per skin. It works like the [local bus](../bus/README.md), and borrows its sheet views, paint matching and mesh checks.

|File|What it is|
|---|---|
|`shell.json`|Dimensions in metres, contours and the atlas layout|
|`layout.py`|Turns the contours into nets, for both scripts below|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `cng.blend`|
|`skins.json`|One entry per skin: landmarks and paint steps in sheet pixels|
|`skin.py`|Bakes a skin's atlas from its reference sheet|

## Add a skin

Put the sheet in a folder outside the repository, named `<skin id>-sheet.jpg`. **Never commit a sheet.** Add an entry to `skins.json`, then bake it. Python needs NumPy and Pillow.

```powershell
python tools/vehicle-preview/cng/skin.py <skin id> --sheets E:\path\to\sheets
```

This writes `public/vehicles/cng-<skin id>.webp` and lists the skin in `src/vehiclegen/cng-skins.json`. All skins share one texture array.

- The two sides are one tile, and the front, back and canopy are half tiles, all mirrored. The front and back tiles take their corners from the side view.
- `before` steps run ahead of the paint matching: `gate`, `bars`, `glass` and `window` replace the drawing's white background with a dark cabin, `tone` takes off broad light, and `shade`, `plain` and `clone` cover leftovers. Nothing carries lettering.
- The gate mesh is drawn coarser and softer than on the sheet, so that it does not shimmer. Keep it that way.
- `lamps` go into the atlas alpha: 255 is unlit, 128 fully lit. The amber indicators (front view x 219-258, y 260-273) and the pale middle of the rear lamps (y 873-887) are not turn signals yet.

## Change the shell

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/cng/build.py
node tools/vehicle-preview/build.mjs --reuse-atlases
node --experimental-strip-types --test src/vehiclegen/cng.test.ts
```

Bake the skins again first if you move a contour or a tile. The build stops on open edges, flipped or flat triangles, and parts that cut each other with the wheels rolled or the front steered by up to 0.55 rad.

`Wheel_F` rolls and steers. `Fork` holds the fender, the fork legs and the steering column, which only steer. Both turn about an upright axis through the front hub. LOD2 joins the wheel and fender into one part that steers without rolling.
