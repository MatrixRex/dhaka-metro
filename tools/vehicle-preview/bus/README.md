# Local bus

One low-poly shell for every Dhaka local bus, with one 512 x 512 atlas and one 256 x 256 surface map per skin. The game picks a skin from the vehicle's seed.

|File|What it is|
|---|---|
|`shell.json`|Dimensions in metres, contours and the atlas layout|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `city-bus.blend`|
|`skins.json`|One entry per skin: landmarks and paint steps in sheet pixels|
|`skin.py`|Bakes a skin's atlas and surface map from its reference sheet|
|`common.png`|Wheels, wells, underside and steps, shared by all skins|

## Add a skin

1. Put the reference sheet in a folder outside the repository, named `<skin id>-sheet.jpg` (or `.png`). **Never commit a sheet.**
2. Add an entry to `skins.json`. A sheet with the same layout as an earlier one starts from `"like": "lime-green"` and lists only what differs.
3. Bake it. Python needs NumPy and Pillow.

```powershell
python tools/vehicle-preview/bus/skin.py <skin id> --sheets E:\path\to\sheets
```

You can set `BUS_SHEETS` instead of passing `--sheets`. The command writes `public/vehicles/city-bus-<skin id>.webp` and `-surface.webp`, and adds the skin to `src/vehiclegen/bus-skins.json`. The game and the Studio need no code change. All skins share two texture arrays, one for colour and one for the surface maps, so they add no draw calls.

`--scale 2x1 --out <file>` bakes a larger atlas for comparison without touching the shipped one. All shipped skins must be the same size.

## Config

- `views` holds the landmarks of the side, top, front and rear drawings. `keep` marks spans that must not stretch, such as a hatch. The flank can come from either side view: with `tail` to the right of `nose` it is mirrored, which white-green uses because its other side carries lettering.
- `paint` removes lettering, badges and leftovers by filling them with the surrounding paint. The steps are `fill`, `patch`, `clone`, `line`, `strip`, `plate`, `cloth`, `interior` and `windscreen`. The sheet's own lettering, numbers and logos never stay.
  - `clone` copies a clean piece of the same panel over a mark, with its scratches. `from` is how far away that piece lies, as `[dx, dy]`. Give two, `[[dx, dy], [dx, dy]]`, for the left and the right end when a line in the paint has to stay continuous.
  - `plate` is green unless it has a `colour`.
- `paints` names the skin's main paints with their colour on the side view. See "Matching paint" below.
- `lamps` are rectangles, or a centre and a radius (`[[x, y], r, 1]`), with a brightness. They go into the atlas alpha: 255 is unlit, 128 fully lit. Headlamps are at the nose, rear lamps at the tail.
- `bays` and `door` are the window colours, curtains and doorway.
- `turns` are the turn signal lenses, as polygons. They go into the surface map. Cream-red has painted amber lenses at the front, the rear and beside the front wheel. Lime-green has none, so it uses the empty corner lens beside the headlamps and the top half of the rear lens. Yellow-blue has no amber lens at the rear, so its clear one blinks.
- `text` is the phrase below the rear window, painted by [the lettering tool](../lettering/README.md): `width` and `y` (bottom and top) are in metres. See "Lettering" below.
- `gloss` sets the gloss of an area by hand, as `[polygon, 0..1]`.
- `like` never inherits `paint`, `lamps`, `turns`, `gloss`, `paints`, `protect` or `within`.
- `wheels` belongs to one skin only, now `cream-red`. Baking it also rewrites `common.png`, so bake the other skins again afterwards.

## Matching paint

The drawings light each view differently, so the bake shifts every named paint on the front, rear, roof and cab to its colour on the side. It works in OKLab and follows the paint's local average, so broad light goes while rust, scratches and panel lines stay. The bake prints each paint's median colour per tile before and after, with its CIEDE2000 distance from the side. Aim for less than 3 on whole tiles. The corner rows also hold the grime and shading there, so they stay higher.

A view can add:

- `paints`: a starting colour where that view is far from the side, or `null` where the paint is absent.
- `within`: the areas a paint can be in. Use it when one paint in shade looks like another, or rust looks like red.
- `protect`: areas to leave alone, such as painted decoration, bare metal and window rubber. Lamps, tyres, glass, cloth and the plate are left alone already.

A `paint` step can use a paint's name as its `colour`. Areas are polygons, two opposite corners, or a centre and a radius (`[[x, y], r]`).

## Lettering

The rear tile is half a panel and shown mirrored, which would turn text round. So the text is painted on the whole back and then cut in two: its right half stays in the `rear` tile, and its left half has the `text` tile. Both also hold the paint, lamps and surface of that strip, so nothing overlaps and the wear crosses the text. `text` in `shell.json` is where the strip lies, in metres, and the contour column it ends at. It costs 12, 8 and 8 triangles at LOD0, LOD1 and LOD2.

|Skin|Text|
|---|---|
|`cream-red`, `lime-green`, `white-green`|নিরাপদ দূরত্ব বজায় রাখুন|
|`maroon-green`, `yellow-blue`|আল্লাহ হাফেজ|

## Surface map

The map has the same UVs as the atlas. It is not a colour, so nothing converts it, and it is saved lossless because lossy WebP would mix its channels.

|Channel|Holds|Comes from|
|---|---|---|
|Red|Gloss: 0 matte, 1 mirror|The material values in `GLOSS` (`skin.py`) for glass, lenses, frames and tyres. Paint is read off the matched picture: clean paint shines, faded or dusty paint less, rust and scratches hardly at all. The skirt and the roof are duller.|
|Green|Cabin light through the glass|The `interior`, `cloth` and `windscreen` steps, `bays` and `door`: brightest at the top, with seats and bars dark|
|Blue|Turn signal lenses|`turns`|
|Alpha|Painted metal, which may rust and dent, in the upper half (128 to 255)|All bodywork except dark rubber and openings. Glass, lenses, plate, tyres and the doorway are out.|

How strong all this looks is set in `src/vehiclegen/params.json` (Studio → Vehicles → Vehicle Surface & Lights), without baking again.

Rust, chips, repaint, dents and dust are not baked. The shader adds them for each bus from its `seed`, `damage` and `weather`, on top of what the picture already shows, and changes colour and gloss with the same masks. Keep the baked wear moderate: every bus with the skin has it.

## Change the shell

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/bus/build.py
node tools/vehicle-preview/build.mjs --reuse-atlases
node --experimental-strip-types --test src/vehiclegen/bus.test.ts
```

The Blender step stops on open edges, flipped or flat triangles, and parts that cut each other with the wheels rolled or steered. If you move a tile in `shell.json`, bake every skin again first. The GLB origin is on the ground under the rear axle, +Z forward, +X on the bus's left (the door side).
