# Treeline

Distant horizon cover baked from the generated trees. In the game as two sides of three rows each.

## Files
- `src/treelineplan.ts`: where the clumps stand along the real line (pure, tested). Skips buildings and water, and keeps 190 m from any part of the track.
- `src/treeline.ts`: draws them in 500 m stretches. `?treeline=0` in the address leaves it out.
- `src/treegen/treeline.ts`: bakes 8 clumps and 2 tall singles into a colour atlas and a normal + depth atlas; card material and instancing (one draw call).
- `tools/treeline-preview/`: `npm run treeline-preview` writes `Treeline Preview.html`; `node tools/treeline-preview/verify.mjs` captures `previews/`.

## Choices
- Camera-facing cards in three rows (260, 400, 600 m), lit at run time from the baked normals with the game's day-night values.
- Rows curve in and out of their distance, so that none reads as a straight line.
- Cards write the baked depth per pixel: crossing cards meet along leaf shapes, not a straight seam. This turns early depth testing off for them.
- Belts across the track were tried in the preview and left out of the game: trees that vanish as the train nears them read wrong. The preview still has the switch.
- Young trees sunk into each clump hide bare trunks.
- Each atlas cell has empty margins top and bottom, or mips bleed trunks into the sky.

## Open
- Frame cost in the game is not measured (overdraw is the risk).
- Nothing is placed ahead or behind; to be decided after seeing the rows beside the real tree billboards.
- The game fogs before tone mapping and the preview after it, so haze needs rechecking in game.
