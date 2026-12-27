# Modular shops: plan (user said go; steps 1-4 done 2026-12-27; step 5 waits for the user's look)

Goal: many different grocery shops from one kit, with far less texture. Other trades later, each a new shop type with its own atlas.

## Where we are (2026-12-27)
- Two builders: the seeded generator (`layout.ts` + `build.ts`) and the hand-laid target copy (`target.ts`). The copy looks right; the generator can vary.
- Target atlas 4096x2936 (12 Mpx, about 64 MB on the GPU with mips), about 370 px/m.
- Target shop 8,800 tris LOD0 (jars are the largest part), 1,200 LOD1, one draw.

## Camera (from the game)
- Rail 14 m above the street (`placement.ts` GROUND). Chase view: 14.6 m orbit x zoom 0.74 to 2.3, elevation -0.04 to 1.12 rad, vertical fov 46 (62 at speed). Driver view about 2.8 m above rail.
- Closest a shop gets: about 15 m. Typical 20 to 40 m. Always from well above, so the awning hides the upper part of the opening.
- Render is capped at 3.1 Mpx (`world.ts` resize), about 1,300 px high: about 100 px/m at 15 m, 60 px/m at 25 m.
- **Texel density: 128 px/m** for goods (64 for flat back layers).

## Textures
Shared by all shop types:
- Tiling surfaces: plaster, brick, tin, wooden pole, planks. Start from the architecture layers (`public/materials/architecture/`: plaster, brick, metal); add wood.
- One RGBA image holding four grunge masks, one per channel: paint chips, rust, dirt, streaks.

One atlas per shop type (grocery: aim 1024x1024, 2048 if it does not hold up):
- Only unique goods. No texel stored twice.
- One bag per packet kind; a strip is several quads (each can tilt a little).
- One drinks crate with a tint mask: green or dark bottles, blue or red case.
- Water pack: mirrored in x and y (a quarter).
- Jugs, gas cylinder, sacks: half a wrap, mirrored once. Where there is print, flip the UVs on the mirrored half so it reads correctly (user).
- Jar walls, lids by colour. Fewer back-shelf strips. Signs from `signs.ts`, not painted.

## Normal and roughness (LOD0 only)
- A second image with the same layout as each colour image: RG normal, B roughness, A tint mask. LOD1 and beyond read only the mask (flat normal, one roughness per material).
- Tiling surfaces: the architecture set has normal maps; roughness from the same packing.
- Goods: the image model paints no true normal maps. Roughness by material region (plastic, glass, paper, rust, burlap) plus the grunge masks; normals from a height picture painted over the colour art. Test on a sack and a crate first.
- Fade the normal strength out towards 22 m so the switch to LOD1 is quiet.

## Shader
One shop material: tiling layer + tint + grunge masks, on top of the per-type atlas.
- Reuse from `architecture/material.ts`: texture array, per-seed tint, grime rising from the street, rain streaks. Its sizes suit whole facades, so shop-scale masks come from the grunge map.
- Edge wear: `bakeBevel` already runs on shop meshes and gives distance to each hard edge and convex/concave. Use it for chipped paint on convex edges and dirt in concave ones. Smooth round props have no hard edges, so their rim wear comes from height along the profile.
- Tint: reuse the generator's ids/tint mechanism.

## Modules
Each fills a given box from a seed: shell (wall, frame, awning, sign), back shelves, counter (jar run, packets), hanging (strips, bags), front (freezer, crates + water pack, cartons + sack, open sacks, jugs, gas).
`layout.ts` picks modules into slots; `build.ts` draws them. The target copy stays as a preset to compare against.

## Variation (from the shop seed)
Width 2 to 4 m, wall paint, weathering age, awning kind, sign colour and name, which front goods and how many, jitter and turn, stacks of 1 to 3, jar kinds and gaps, strip kinds and lengths, open / half / closed.
Rules: counter middle open, heavy goods close to the front, nothing lined up evenly.

## LODs and budgets
More than two levels is fine (user). Starting ladder, to be tuned with a performance test on a street of shops:

| Level | Distance | Tris | What changes |
|---|---|---|---|
| 0 | up to 22 m | 5,000 | full |
| 1 | 22 to 40 m | 2,500 | fewer sides on round things, plain boxes, merged strips |
| 2 | 40 to 80 m | 800 | shell, counter, big front goods; small goods as cards |
| 3 | beyond 80 m | under 100 | shell, sign, one painted front |

- Switching: `src/lod/controller.ts` already takes any number of levels, with hysteresis and cross-fade. Keep positions and colours the same between levels so the fade is quiet.
- Every module builds all levels from the same seed, so a shop stays the same shop.
- One draw per batch of shops.

## Order, with a look after each
1. Texture diet on the current shop (dedupe, mirror, tint masks, 128 px/m), with normal and roughness for LOD0. Judge from train distance.
2. Shared tiling surfaces + grunge + edge wear shader.
3. Modules out of `target.ts`; the preset must look unchanged.
4. Slots and seeds; a row of 8 in the Studio; performance test.
5. Wire into the buildings.
