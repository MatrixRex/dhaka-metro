# Kathbadam (tropical almond, *Terminalia catappa*)

The sixth generated species. References: [../refs/kathbadam-sheet.png](../refs/kathbadam-sheet.png) (tree, leaf,
bark) and the user's pad card [../refs/kathbadam-pad-card.png](../refs/kathbadam-pad-card.png). The card layout
follows the user's own kathbadam builder (an HTML three.js page: `rebuildTree`, `createArchedCardGeometry`,
`bakeCardNormalsAndAO`).

![side](shots/kathbadam-seed5-near-side.png) ![top](shots/kathbadam-seed5-near-top.png)

![card and tree](shots/kathbadam-card-vs-tree.png)

## What it is made of

- **Skeleton** ([skeleton.ts](../../../../src/treegen/skeleton.ts)): a generic, preset-driven `whorl` option on a
  spawn. With it, `count` is the number of whorls spread evenly over `tStart..tEnd`, each with `per` children
  evenly round the parent; each child records its whorl in `Branch.tier`. Each whorl is turned about half a gap
  from the one below, **back and forth** (not always the same way): turned the same way every time, the tiers,
  longer below, lined up into spiral arms seen from above. Spawns without `whorl` take the old code path and
  random draws (only kathbadam uses `whorl`).
- **Preset** `kathbadam` ([species.ts](../../../../src/treegen/species.ts)): a 7 m, slightly leaning trunk; 3-4
  whorls of 5 near-straight limbs from 46% of the trunk to its top, so the lowest tier is at 35-40% of the tree's
  height (about 3 m of 8 m); limbs rise 5 degrees low down to 16 at the top, 5 m long low and 0.7 x that at the
  top; one short side fork per limb. The crown is about 12 m wide and 8 m tall (1.4-1.6 x as wide as tall) before
  the placement scale. Seeds `[5, 4]` give 3 and 4 tiers.
- **Pad cards** (`card.pads`, built by `padClumps` / `addPadCard` in [build.ts](../../../../src/treegen/build.ts),
  used only by species that set `pads`), after the user's builder:
  - **Card types** from the card sheet (`pads.sheet`, [kathbadam-cards.json](../../../../src/treegen/kathbadam-cards.json)):
    the full card, its left and right wings and its dome top, cut along gaps between the leaves. Each type keeps
    the leaf size (its width is its share of the full card's). Limb cards pick full 40% / left 20% / right 20% /
    top 20%, tip cards full or top, standing cards the top, cap cards top or full. Half the cards are mirrored,
    each is a little warmer or cooler (+-5%) and its size varies +-12%.
  - 5 large arched cards per limb from the end of a bare inner stretch (30% of the limb low down, 16% on the top
    tier) out to the tip, with a little jitter along the limb; mostly alternating sides of the limb by 30-44
    degrees (one in five not), the last one at the tip facing on and turned up a little. Full card 3.2 m wide
    (x 0.9-1.14, tip x 0.78-0.87); sides sag by an 18 degree arch, the far end curls up (0.14), a slight hump
    along it. Random pitch and roll of +-0.3 rad and a 0.5 m height step give each tier some thickness.
  - **Dome normals per tier**: every vertex normal is 85% a flattened ellipsoid round its tier (centred 0.35 m
    over the whorl, 1.15 x the tier's reach wide, 1.54 m high low down to 1.19 m high at the top), 15% the card's
    own face.
  - **Vertex AO**: each card is darkened toward the trunk and on the lower tiers
    (`0.45 + 0.4 x along-limb + 0.25 x tier`, at strength 0.65). The generic voxel AO is skipped for pad foliage.
  - 3 **standing cards** per limb (at 38%, 62% and 86%, leaning 0.6 rad out, turned +-0.8 rad, flat across), so
    the tiers have height from the side; their drawn stem is cut by the shader's stem cut. 6 **cap cards** round
    the trunk top (x 1.1, turned up 0.3 rad) make the top tier a low dome.
  - Mid LOD: the same cards on a 3 x 2 grid instead of 4 x 3 (standing cards 2 x 2), and no side forks.
- **Leaf texture and material**: its own 2048 x 2560 texture `public/trees/foliage-kathbadam.webp` (loaded with
  the same coverage-keeping alpha mips as the shared atlas) and its own foliage material, `foliageKathbadam` in
  [materials.ts](../../../../src/treegen/materials.ts). Pick it with `kit.foliageMaterialFor(species)` /
  `foliageDepthMaterialFor(species)`, as the game ([trees.ts](../../../../src/trees.ts)), the treeline, the
  impostor bake and the Studio do. The shared foliage material compiles to the same shader as before. The
  kathbadam variant differs in three ways:
  - no young / old leaf shift (it turned the leaves yellow-green);
  - a cooler back-light colour (0.95 / 1.12 / 0.82 instead of 1.28 / 1.22 / 0.7);
  - no noise in the alpha test. An edge-on card fade was tried, then removed from every tree at the user's
    request (2026-12-23), because it thinned the tiers from the side. Some thin slivers show at limb tips.
  The kathbadam cell in the shared atlas is no longer used.
- **Colour**: `card.tint` 0.74 / 0.88 / 1.0. Blue is held up against the warm sun, the sky and the tone curve.
  Sampled green leaf pixels at 11:30 come out at hue 86-89 degrees and saturation 0.51-0.57, against the
  card's 89.5 and 0.53. Before, they were hue 81 and saturation 0.64-0.74, which read yellow-green.
- **Crown size**: the skeleton's crown and height are refitted from the pad cards' corners (`fitPadCrown`), so the
  placement fit rules see the real foliage extent.
- **Bark**: its own material (`barkKathbadam`).
- **Placement** ([treeplan.ts](../../../../src/treeplan.ts)): base scale **0.85** (was 0.75; the tree is shorter
  and wider now), so about 6.8 m tall and 10.5 m wide in the world before the per-tree 0.85-1.15. A fifth of
  the street trees and 11% of the park scatter. The fit rules are untouched (`npm test` passes) and shrink or
  replace it where it does not fit. Also in the distant treeline mix.
- **LOD**: near/mid switch sizes in [src/lod/classes.json](../../../../src/lod/classes.json) (1100 px / 40 px);
  billboard impostor baked from mid like every species.
- **Studio** ([tree adapter](../../../../tools/studio/adapters/tree.ts)): URL params
  `?adapter=tree&species=kathbadam&seed=5&lod=near`, an **Export LOD0 (.glb)** button (the leaves carry the
  kathbadam texture). The texture slot for kathbadam runs `kathbadam-sources.py` instead of `process.mjs`.

## Textures

| File | Made by |
|---|---|
| `refs/kathbadam-pad-card.png` | **User-supplied, Gemini-generated** branch pad (2000 x 1500 RGBA, background already removed) |
| `public/trees/foliage-kathbadam.webp`, `src/treegen/kathbadam-cards.json` | `python tools/tree-textures/kathbadam-sources.py`. The card is cleaned: every pixel under 200 alpha takes the colour of the nearest solid leaf pixel (the background removal left a light grey fringe), and the three orange leaves are moved 75% of the way to olive green. It is then cut into wings and top along seams through the gaps between the leaves (a least-cost path through low alpha, so no leaf is sliced). The rows (full card) / (left, right) / (top) are packed into 2048 x 2560 at full resolution (wings x 0.98, top x 0.69), the colour is bled under the transparent pixels, and the result is saved as webp (quality 92, lossless alpha, 0.85 MB), with the pixel rectangles and stem positions in the JSON |
| `textures-raw/bark-kathbadam.png` | same script: 1024 px seamless procedural bark (periodic FFT noise), grey-brown sampled from the sheet, shallow vertical fissures, lichen, lenticels |
| `public/trees/bark-kathbadam*.webp` | `node tools/tree-textures/process.mjs` (bark only; kathbadam is no longer one of its atlas cells) |

## Triangles (per tree)

| Model | LOD0 near | LOD1 mid | LOD2 billboard |
|---|---|---|---|
| kathbadam v1 (seed 5, 3 tiers) | 4,374 (leaves 3,024 / bark 1,350, 126 cards) | 1,769 (1,332 / 437), 40% | 2 |
| kathbadam v2 (seed 4, 4 tiers) | 5,714 (leaves 3,984 / bark 1,730, 166 cards) | 2,309 (1,752 / 557), 40% | 2 |
| mango (seeds 1, 4) | 3,650 / 3,944 | 2,228 / 2,408 | 2 |
| krishnachura (seeds 3, 6) | 6,294 / 6,686 | 3,554 / 3,742 | 2 |

Round 2 was 3,582 / 4,682 near and 1,181 / 1,541 mid; round 1 4,828 / 6,616 and 2,677 / 3,703.

## Tuning knobs (`PRESETS.kathbadam`)

- Tiers: `spawns[0].count` (whorls), `whorl.per` (limbs), `tStart/tEnd`, `lenAbs` x `lengthTaper` (reach low / high),
  `elevation` (rise of the limbs), `trunk.length`.
- Pads (`card.pads`): `perLimb`, `innerBare` (low, high), `width`, `side`, `arch`, `curl`, `lift` and `pitchVar`
  (layer thickness), `crest` (standing cards), `cap`, `gridNear` / `gridMid` (triangles), `dome` (blend, lift,
  height), `ao`, `kinds` (card-type weights), `sizeVar`, `hueVar`.
- Colour: `card.tint`, `card.tintVar`. Edge-on fade: the `kath` branch in `materials.ts`.

## Verify

- Shots (Studio tree adapter): [shots/](shots/), made by [capture.mjs](capture.mjs)
  (`node Docs/Features/trees/kathbadam/capture.mjs --lods near,mid,far --glb` with the dev server running; `BASE=`
  for another port, `--hour 17.5 --tag lowsun` for the low sun, `--orbit 24` for frames on a slow orbit).
  - `kathbadam-seed{5,4}-{near,mid,far}-{side,side34,top,street,under}.png` at 11:30 (`under`: standing under
    the lowest tier, looking up).
  - `kathbadam-seed{5,4}-{near,far}-lowsun-*.png` at 17:30.
  - `kathbadam-card-vs-tree.png`: the user's card over our side, three-quarter, street and under views.
  - `kathbadam-seed4-near-orbit-flicker-map.png`: red = pixels that flip and flip back between frames of a slow
    orbit; only leaf edges and the shadow edge. Share of such pixels per frame: 1.1% (seed 5) and 1.4% (seed 4);
    mango seed 1 on the same orbit: 2.2%.
- GLBs of LOD0: [kathbadam-v1.glb](kathbadam-v1.glb), [kathbadam-v2.glb](kathbadam-v2.glb) (two meshes,
  `*_LOD0_leaves` with the 2048 x 2560 kathbadam texture, alpha-clipped, and `*_LOD0_bark`; vertex colour = tint
  and AO, normals = the dome normals). Checked by importing in Blender 5.2.

## Limits

- The leaf texture is as big as the shared atlas: about 27 MB more GPU memory with mips. Half the size (1024 x
  1280) would still beat the old 512 cell by far if memory gets tight.
- From the side the tiers read as layers of overlapping pads with sky between them, not solid slabs; cards seen
  nearly edge-on show as a few thin slivers at the tips (there is no edge-on fade).
- Seen straight down the crown is round and broken up, with a faint ring of card edges near the trunk but no
  spiral arms.
- The billboard, like every species, cross-fades between its baked views, which looks see-through in a straight
  side view up close. It is solid at three-quarter views and at the distances where it is used.
- In the GLBs the standing cards still show their drawn stem (the game's leaf shader cuts it).
