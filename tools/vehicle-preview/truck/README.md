# Tipper truck

One low-poly shell (small Eicher type dump truck, yellow cab, rusty steel body) with one 512 x 256 atlas and one 256 x 128 surface map per skin. There is one skin, `yellow`.

|File|What it is|
|---|---|
|`shell.json`|Dimensions in metres, contours and the atlas layout|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `truck.blend`. Shared mesh code is in `../meshkit.py`|
|`skins.json`|One entry per skin: landmarks and paint steps in sheet pixels|
|`skin.py`|Bakes a skin's atlas and surface map. The picture tools and the paint matching come from [the bus](../bus/README.md)|

## Bake or add a skin

Keep the reference sheet outside the repository, as `truck-sheet.jpg`. **Never commit it.**

```powershell
python tools/vehicle-preview/truck/skin.py yellow --sheets E:\path\to\sheets
```

You can set `TRUCK_SHEETS` instead. The command writes `public/vehicles/truck-<skin>.webp` and `-surface.webp`, and lists the skin in `src/vehiclegen/truck-skins.json`. No code change is needed. The matched drawings are kept in `.cache/truck`, so the next bake is faster.

- The cab and the outside of the body come from the left side view, the fuel tank from the right one. The front, rear and roof use one half, mirrored.
- The inner walls and the exhaust have no usable drawing. The walls are made from the floor's steel, the exhaust is plain.
- The truck carries no text or logos, and both plates are plain green.

## Surface map

Same channels as [the bus](../bus/README.md#surface-map), with one difference in alpha:

|Alpha in the file|`paint` in the shader|Means|
|---:|---:|---|
|255|1|Cab and bumper paint|
|217|0.7|Bare steel of the body. It wears too, at 70%|
|128|0|Neither: glass, lenses, tyres, rubber, chassis|

To vary the cab's colour later, tint only where `paint` is above 0.85.

## Lettering

None now. The side and rear tiles are mirrored, so text needs a tile of its own. The free corner of the atlas, about 126 x 56 pixels at the lower right, is meant for that.

## Change the shell

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/truck/build.py
node tools/vehicle-preview/build.mjs --reuse-atlases
node --experimental-strip-types --test src/vehiclegen/truck.test.ts
```

The Blender step stops on open edges, flipped or flat triangles, and parts that cut each other with the wheels rolled or steered. If you move a tile in `shell.json`, bake the skin again first. Parts marked `open` leave out faces that nothing can see.

- The body is open at every LOD. Its walls have thickness at LOD0 and LOD1. At LOD2 they are two faces back to back.
- The GLB origin is on the ground under the rear axle, +Z forward, +X on the truck's left.
- The truck is just long enough for the heavy corner crush (`step(2.9,bounds.y)` in `shader.ts`, on half the length). Keep it above 5.8 m, or lower that limit.
