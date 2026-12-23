# Trees

## What it does
Twelve generated trees (six species, two each: mango, krishnachura, rain tree, debdaru, coconut, kathbadam) on mapped and scattered points, drawn as near, mid or billboard.

## Key files
- [treeplan.ts](../../src/treeplan.ts): which species, variant and size goes where; fit rules. Pure, tested.
- [trees.ts](../../src/trees.ts): culling, LOD cross-fade, instancing.
- [treegen/](../../src/treegen): generator and materials. `models.worker.ts` builds geometry off the main thread.
- [kits.ts](../../src/kits.ts) `loadTrees`: textures, billboard bake, light.

## Data flow
Corridor tree points → (in `?roads=new` mode, `groundAt` skips carriageways/medians and lifts footpath trees by `0.32 m`) → `treeplan` → per-frame `present` picks visible instances and level → fixed-capacity instance buffers (near 40, mid 220, far 1500).

## Rules and traps
- Trees within 60 m are drawn even out of view, for their shadows.
- Instances are written nearest first so each shadow cascade can stop early (`casters.ts`).
- Crowns keep clear of piers (1.6 m from deck centre), the deck underside and stations, and shrink near walls (down to 0.6).
- Scales are smaller than the generator's: mango 0.8, krishnachura 0.65, rain tree 0.7, debdaru 0.85, coconut 0.95, kathbadam 0.85.
- New species go last in `SPECIES` (and `TREE_SPECIES`), so model and map species indices stay put.
- Kathbadam's tiered crown comes from the spawn `whorl` option, and its leaves from `card.pads`: large arched cards of the user's pad picture laid along every tier limb, with per-tier dome normals and trunk-side darkening. Its leaves have their own 2048 x 2560 texture (`foliage-kathbadam.webp`: the full card and three sub-crops, see `kathbadam-cards.json`) and their own foliage material (`kit.foliageMaterialFor(species)`; it skips the young/old leaf shift, has a cooler back-light and no noise in the leaf cut-out). It has its own bark material. See [kathbadam notes](../Features/trees/kathbadam/NOTES.md).
- Billboards are baked once under fixed light and tinted by one `uLight` uniform as the clock runs.
- Trees set their own shadow flags (`ownShadows`, `noSpot`). Far billboards do not cast.
- Low quality has no near level.
- No tree fades its leaf cards as they turn edge-on. It was tried and removed at the user's request (2026-12-23): it thinned the crowns from the side.

## Tune
Species mix and scale in `treeplan.ts`; caps and LOD distances in `trees.ts`.

## Verify
`npm test` (placement), the Studio tree adapter (`npm run studio`, `?adapter=tree&species=kathbadam&seed=5`; Export LOD0 .glb), `npm run tree-preview`, `npm run tree-editor`. Textures: `tools/tree-textures` (needs Python Pillow; branch cards are rendered with Blender, except kathbadam's, prepared from the user's picture by `kathbadam-sources.py`, which writes its own texture and card sheet, not an atlas cell).

## Limits
Placement does not fully check buildings, so crowns can clip walls. See [integration notes](../Features/integration/NOTES.md).
