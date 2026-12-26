# CNG auto-rickshaw

One low-poly model with a 512 x 256 atlas and a surface map of the same size per skin. It works like the [local bus](../bus/README.md), and borrows its sheet views, paint matching and mesh checks.

|File|What it is|
|---|---|
|`shell.json`|Dimensions in metres, contours and the atlas layout|
|`layout.py`|Turns the contours into nets, for both scripts below|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `cng.blend`|
|`skins.json`|One entry per skin: landmarks and paint steps in sheet pixels|
|`skin.py`|Bakes a skin's atlas and surface map from its reference sheet|

## Add a skin

Put the sheet in a folder outside the repository, named `<skin id>-sheet.jpg`. **Never commit a sheet.** Add an entry to `skins.json`, then bake it. Python needs NumPy and Pillow.

```powershell
python tools/vehicle-preview/cng/skin.py <skin id> --sheets E:\path\to\sheets
```

This writes `public/vehicles/cng-<skin id>.webp` and `-surface.webp`, and lists the skin in `src/vehiclegen/cng-skins.json`. All skins share one texture array for each.

- The two sides are one tile, and the front, back and canopy are half tiles, all mirrored. The front and back tiles take their corners from the side view.
- `before` steps run ahead of the paint matching: `gate`, `bars`, `glass` and `window` replace the drawing's white background with a dark cabin, `tone` takes off broad light, and `shade`, `plain` and `clone` cover leftovers. The sheet itself has no lettering.
- The gate mesh is drawn coarser and softer than on the sheet, so that it does not shimmer, and thin and greyish over a near-black cabin, so that the gates do not look painted over from afar. Keep it that way.
- `text` is painted on the canvas flap above the rear window by [the lettering tool](../lettering/README.md). `width` is a share of the flap's half width, `down` the top and bottom as shares of its height. The rear tile is mirrored, so the flap has two tiles of its own, `textLeft` and `textRight`, at a higher resolution. LOD2 keeps the flap in the rear tile, which holds the average tone of the text there.
- A skin with a `base` takes that skin's entries and changes some. `repaint` gives the green paint another colour, `sticker` prints a made-up advert under `text` (no brand or company name), and `decal` puts a small sticker low on the canvas.
- `lamps` go into the atlas alpha: 255 is unlit, 128 fully lit.

## Surface map

The channels are the bus's: red gloss, green cabin light, blue turn signals, alpha painted metal (128 to 255). It is lossless, and full size, because at half of it the gate wires and the light between them would merge.

- Only what is green is painted metal, which may rust, dent and be repainted. Canvas, black plastic, seams and lenses are not.
- `turns` are the turn signal lenses: the amber lens on the front and side views, and the pale middle of the rear lamp. A lens that signals stops being a tail lamp.
- `grille` is where bright pixels are chrome. Elsewhere they are light on the canvas, which stays matte.
- The cabin light is one small bulb over the bench (`cabin_light`). Its strength, tint and the share of CNGs that use it are under `cngInterior` in `src/vehiclegen/params.json` (Studio → Vehicles → Vehicle Surface & Lights). Rust, dents, dust and fading come from the shader, for each vehicle.

## Change the shell

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/cng/build.py
node tools/vehicle-preview/build.mjs --reuse-atlases
node --experimental-strip-types --test src/vehiclegen/cng.test.ts
```

Bake the skins again first if you move a contour or a tile. The build stops on open edges, flipped or flat triangles, and parts that cut each other with the wheels rolled or the front steered by up to 0.55 rad.

`Wheel_F` rolls and steers. `Fork` holds the fender, the fork legs and the steering column, which only steer. Both turn about an upright axis through the front hub. LOD2 joins the wheel and fender into one part that steers without rolling.
