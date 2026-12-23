# Cycle rickshaw

One low-poly rickshaw with its puller, in colours picked by each vehicle's seed. One 512 x 256 atlas, one mask, three LODs, one draw call per LOD.

|File|What it is|
|---|---|
|`layout.json`|Dimensions in metres, contours and the atlas layout|
|`atlas.py`|Bakes the atlas, the region mask and the cut-out list. Some tiles come from the reference sheet, the rest are drawn|
|`../pedal/`|What it shares with the cycle van: the bicycle, wheels and puller (`mesh.py`), and the tiles and tools of the atlas (`paint.py`). Rebuild both vehicles after a change|
|`build.py`|Builds and checks the three LODs, writes the GLBs and `cycle-rickshaw.blend`|
|`src/vehiclegen/rickshaw-colours.json`|The colour lists. Edit them live in Studio → Vehicles → Rickshaw & Van Colours|
|`src/vehiclegen/regions.ts`|Picks the colours, and holds the shader chunk and the mip levels of the cut-outs|

## Rebuild

The reference sheet is `rickshaw-sheet.jpg` in a folder outside the repository. **Never commit it.** Python needs NumPy and Pillow.

```powershell
python tools/vehicle-preview/rickshaw/atlas.py --sheets E:\path\to\folder
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/rickshaw/build.py
node tools/vehicle-preview/build.mjs --only=cycle-rickshaw
node --experimental-strip-types --test src/vehiclegen/rickshaw.test.ts src/vehiclegen/pedals.test.ts
```

Bake first: Blender reads the atlas from `.cache/rickshaw`. The Blender step stops on open or flipped edges, flat triangles, and parts that cut each other with the wheels rolled or steered.

## Colours

- Six regions change: the seat, the top of the hood, its sides (with the flap at the back), its back, and the puller's shirt and lungi. In the atlas they are neutral folds round mid grey (sRGB 186), which leaves a list colour as it is.
- The mask is red for the seat, green for the top, blue for the sides, yellow for the back, magenta for the shirt, white for the lungi and cyan for the painted body. Black is fixed paint. Keep regions that touch apart with trim: a mixture of two colours would decode as a third.
- The body has its own mask colour but one design. Variants could become more atlases, picked by seed as the bus skins are.
- A list holds up to 12 colours. One listed twice is twice as common. If the two hood tones come out closer than `minContrast` (OKLab), the sides take the next colour.

## Gloss and wear

- `atlas.py` also writes `cycle-rickshaw-projected-surface.webp`, half the size and lossless, with the same UVs. Red is gloss (0 matte, 1 mirror) from `GLOSS`, varied by the folds and grime in the picture. The upper half of alpha marks painted metal, which may rust, chip and dent: the body, fenders and frame. Green and blue are empty, as a rickshaw has no cabin light or signals.
- The shader wears that metal as it does the bus, with finer patterns (`regionScale` in `regions.ts`). The hood and seat wear in their own way (`regionWear`): sun takes out colour and shine, and cracks show the pale backing. Every mask changes colour and gloss together, after the random colour is in.
- `bleach` and `scuffs` in `rickshaw-colours.json` set how strong that is. Studio: Vehicles → Rickshaw & Van Colours → Cloth Wear. **Show roughness** shows the gloss with the wear on it.

## Tyres

The tread is painted, matte, and has no triangles of its own. A block and its groove are 8 texels long, so the third mip level is one even tone, and the pattern fades with distance instead of shimmering. It repeats seven times round the wheel at LOD0 and eight at LOD1. The tile carries the pattern on for 8 texels past both ends, so no seam shows.

## Pedalling

- The puller's legs are part of his one welded skin. The rings of vertices round knee, ankle and toes each turn about their own joint in the vertex shader, and the skin folds between them. Hips stay on the saddle.
- `src/vehiclegen/pedals.json` has every measure (its fields are explained in `pedals.ts`). `mesh.py` models the legs, pedals and cranks from it, and the shader moves them by it, so rebuild both vehicles after a change.
- The crank turns 0.7 times for each turn of a wheel, once every 3.19 m: 51 to 77 turns a minute at the rickshaw's 2.7 to 4.1 m/s, 41 to 64 at the van's 2.2 to 3.4 m/s.
- The knee bends between 66 and 129 degrees, never straight. The Blender step checks legs, pedals and cranks against each other and everything else at 24 crank angles, steering straight and at both limits.
- LOD0 has cranks and pedals. LOD1 moves the legs only, and LOD2 stands still. The chainring is painted and has no spokes that would show it does not turn.
- In Studio, **Wheel travel** or **Auto roll** moves the legs.

## Cut-outs

Spokes, frills, ribs, the opening at the back and the far bicycle frame are cut out by the atlas alpha at one half. Alpha 26 in the file means clear, because a canvas forgets the colour of clear texels. Tiles start and end on multiples of eight texels, so the first mip levels never mix two tiles.

## Mesh

- +Z forward, +X the vehicle's left, GLB origin on the ground under the rear axle.
- The front wheel, fork, fender and handlebar turn about `axles.head`, 25 cm behind the front axle, where the head tube is. The puller's hands go with the bar.
- The puller's triangles come last. `levels[n].rider` in `cycle-rickshaw-mesh.json` is his first index, so a parked rickshaw could be drawn without him with `setDrawRange`.
