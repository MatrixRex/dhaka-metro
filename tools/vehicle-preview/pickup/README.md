# Mini pickup

One low-poly shell (Tata Ace type) with one 512 x 256 atlas per skin. The game picks a skin from the vehicle's seed, and all skins share a texture array and a draw call.

|File|What it is|
|---|---|
|`shell.json`|Dimensions in metres, contours and the atlas layout|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `pickup.blend`. Shared mesh code is in `../meshkit.py`|
|`skins.json`|One entry per skin: landmarks, paint steps, recolour rules and lettering|
|`skin.py`|Bakes a skin's atlas. Paint matching comes from [the bus](../bus/README.md), text from [the lettering tool](../lettering/README.md)|

## Bake or add a skin

Keep the reference sheet outside the repository, as `pickup-sheet.jpg`. **Never commit it.**

```powershell
python tools/vehicle-preview/pickup/skin.py blue --sheets E:\path\to\sheets
python tools/vehicle-preview/pickup/skin.py yellow --sheets E:\path\to\sheets
```

This writes `public/vehicles/pickup-<skin>.webp` and lists the skin in `src/vehiclegen/pickup-skins.json`. No code change is needed. The matched drawings are kept in `.cache/pickup`, so the next bake is faster.

A colour variation needs no sheet of its own. `"like": "blue"` takes everything from that skin, then:

- `colours` names the new paints, in sRGB.
- `recolour` has rules per atlas tile. `from` (`blue`, `yellow` or `all`) and `to` turn one paint into another and keep shading, rust and scratches. `to` alone lays on fresh paint, for example over a lamp. `area` is in metres on the vehicle: two corners, a polygon, a list of those, or `{"disc": [x, y, radius]}`. `lamp` lights the area at night. Every rule reads the original paint, and later rules paint over earlier ones.
- `rail: false` cuts the slatted rail away, in shadows too.
- `lettering` sets the text on `sideText` and `tailText`. A tile that is left out has none.

## Alpha

- Below 0.9 m (`openAbove` in `src/vehiclegen/projected.ts`), alpha is the lamp mask, as on the bus: 255 is unlit, 128 fully lit.
- Above it, alpha cuts the openings in the rail and the headboard. The shader drops alpha under .26. Gaps are 26 and bars 107, the same distance from that limit, so bars keep their width in the mipmaps.
- Every wall has an inside and an outside face, so no material is double-sided.

## Amber areas, for a turn signal mask

- `blue`: the outer top corner of each headlamp, and the outer part of each tail lamp.
- `yellow`: the round ambers on the nose at x 0.52, y 0.9 m, and the outer part of each tail lamp.

They do not light up yet.

## Change the shell

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/pickup/build.py
node tools/vehicle-preview/build.mjs --reuse-atlases
node --experimental-strip-types --test src/vehiclegen/pickup.test.ts
```

The Blender step stops on open or flipped edges, flat triangles, and parts that cut each other with the wheels rolled or steered. If you move a tile in `shell.json`, bake every skin again first. The GLB origin is on the ground under the rear axle, +Z forward, +X on the pickup's left.
