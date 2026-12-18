# Foot overbridge generator
_2026-12-18. Generator and preview done; not placed in the game yet. How to use: [GUIDE.md](GUIDE.md)._

- Code: `src/fobgen/` (`buildOverbridge`, `makeOverbridgeMesh`, `placeOverbridge`). Drawn with the building materials.
- Preview: `node tools/fob-preview/build.mjs`, then open `Overbridge Preview.html`. Stills: `node tools/fob-preview/verify.mjs`.
- References: `refs/kazipara-straight.png` (straight, one stair per end), `refs/mirpur-x-roundabout.png` (X on a central tower).
- Straight bridge: takes a road `Profile` (src/roads/types.ts) as it is. A median column is added when the deck is longer than `maxSpan` (24 m) and there is a median.
- Junction bridge: any number of arms (angle, length, stair headings) from a central tower. Each arm ends on a landing over the footpath, and its stairs run along the footpath.
- Canopies use `PART.dustyTin` (added to the building shader): thick dust on top, rain runs down the slopes.
- LODs: near, mid, far; one mesh each.

## Open
- Placement: where each bridge stands, its road widths and arm angles.
- Under the viaduct, check the canopy (about 9.2 m above the street) against the girders.
- Keeping trees, poles and traffic clear of `columns`.
- Banners are blocks of colour standing in for print; no real text.
