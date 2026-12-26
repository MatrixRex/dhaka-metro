# Cycle van

The flatbed version of the cycle rickshaw, with the same bicycle, wheels and puller. One 512 x 256 atlas, one mask, three LODs (1170, 214 and 90 triangles), one draw call per LOD.

|File|What it is|
|---|---|
|`layout.json`|Dimensions in metres and the atlas layout|
|`atlas.py`|Bakes the atlas, the region mask, the surface map and the cut-out list|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `cycle-van.blend`|
|`../pedal/`|What it shares with the rickshaw: `mesh.py` and `paint.py`|
|`src/vehiclegen/rickshaw-colours.json`|The colour lists of both. Edit them live in Studio → Vehicles → Rickshaw & Van Colours|

The rickshaw's [README](../rickshaw/README.md) explains the atlas, the cut-outs, the gloss, the tyres and the pedalling. Only the differences are here.

## Rebuild

The reference sheet is `cycle-van-sheet.jpg` in a folder outside the repository. **Never commit it.**

```powershell
python tools/vehicle-preview/van/atlas.py --sheets E:\path\to\folder
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/van/build.py
node tools/vehicle-preview/build.mjs --only=cycle-van
node --experimental-strip-types --test src/vehiclegen/van.test.ts src/vehiclegen/pedals.test.ts
```

## Colours and wear

- The mask is red for the saddle, green for the boards, blue for the frame, magenta for the shirt and white for the lungi. Saddle and clothes use the rickshaw's lists. Rust spots on the frame are outside the mask, so they stay rust under any colour.
- Boards have no paint to lose. `silver` turns old ones grey and dull, `stains` leaves dark spots and pale scrapes (`BOARDS` in `regions.ts`). The frame rusts and chips like the bus.

## Mesh

- The deck is one solid slab. Planks, gaps and edge beams are painted from the sheet, with the daylight between the planks painted dark.
- The coil of rope is painted on the deck, with a low cut-out mound over it at LOD0 and LOD1.
- The rear wheels stand outside the deck, as in the top view of the sheet. The front view has them under it, but then they would cut through the beams.
- `bar`, `stay` and `lamp` in `layout.json` are where the bicycle differs from the rickshaw's: a handlebar 1.5 cm higher, longer seat stays, no lamp.
