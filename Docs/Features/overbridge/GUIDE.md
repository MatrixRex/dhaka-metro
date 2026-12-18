# Foot overbridge generator: how to use it
For agents placing or changing overbridges. Status and open items are in [NOTES.md](NOTES.md).

## Build one

```ts
import { buildOverbridge, makeOverbridgeMesh, placeOverbridge } from './fobgen/index.ts'

// Straight, across a road. A road `Profile` (src/roads/types.ts) can be passed as `road`.
const built = buildOverbridge({
  seed: 7,
  road: { left: 11.75, right: 11.75, median: 1.5, footLeft: 4, footRight: 4 },
})
const bridge = makeOverbridgeMesh(built, 'near', materials)
placeOverbridge(bridge, x, z, tx, tz) // a point on the road centreline and its unit tangent
scene.add(bridge)
```

Only a total width known: `road: crossingFromWidth(width, median, footpath)`.

An X over a roundabout (or a T, Y or any number of arms):

```ts
const inner = 11   // half the road width: the footpaths start here
const foot = 4
const half = Math.PI / 4 // half the angle between the two diagonals
const angles = [half, Math.PI - half, Math.PI + half, -half]
const built = buildOverbridge({
  seed: 8,
  footpath: foot,
  arms: angles.map((angle) => ({
    angle,
    // far enough for the corner landing to stand on both footpaths
    length: (inner + Math.max(foot / 2, 1.7)) / Math.min(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))),
    // run the stair along a footpath, away from the junction (here the one along x)
    stairs: [Math.cos(angle) > 0 ? 0 : Math.PI],
  })),
})
const bridge = makeOverbridgeMesh(built, 'near', materials)
bridge.position.set(x, 0, z) // the centre of the roundabout
bridge.rotation.y = -heading // if the roads are not along x and z
```

## Options

| Field | Default | Meaning |
|---|---|---|
| `seed` | required | paint scheme, planters, banners, posters |
| `deckWidth` | 2.8 | walkway width |
| `clearance` | 5.5 | free height under the girders |
| `roof`, `banners`, `planters` | true | |
| `colours` | by seed | `{ steel, trim, roof }` as sRGB hex |
| `stairsLeft`, `stairsRight` | `back`, `forward` | straight only: `forward`, `back`, `both`, `ahead`, `none` |
| `maxSpan` | 24 | straight only: a longer deck gets a median column, if the median is 0.6 m or more |
| `footpath` | none | junction only: narrows the stairs to fit |
| `island` | hub radius + 2 | junction only: kerbed island radius, 0 for none |
| `arms[].stairs` | straight on | junction only: headings the stairs run down, in radians |

## Conventions
- Metres, y up. Angles turn from +x toward +z, which is the opposite way to three's `rotation.y`.
- Straight: x across the road, z along it, x = 0 mid-median. "Left" is -x, as in `src/roads`.
- A stair takes about 13 m of footpath. The generator does not check that the space is free.
- On a junction the roads are not known to the generator: choose arm lengths and stair headings so that landings and stairs are on footpaths.

## What you get back
`lods` (`near`, `mid`, `far`), `deckY`, `height`, `bays`, `spans`, and `columns` (`{ x, z, size }` in the bridge's own frame). Use `columns` to keep trees, poles and traffic clear.

## Materials
- Use the building materials: the ones from `src/kits.ts` in the game, or `createBuildingMaterials` plus `loadBuildingMaps` elsewhere.
- `makeOverbridgeMesh` draws every LOD with `materials.wall`. Do not use `materials.far`: it paints window grids.
- Roofs use `PART.dustyTin` (corrugated layer, dust by `aExtra.x`: 1 on the crown, 0 at an edge). The weathering setting scales the dust.
- One mesh per bridge per LOD, so one draw call each. Triangles: about 19k / 6k / 0.7k straight, 49k / 16k / 3k for an X.

## Changing the generator (`src/fobgen/index.ts`)
- A straight bridge is one deck run with a `terminal` at each end; a junction is a hub `platform` and `tower`, then per arm a deck run and a `corner` landing.
- A run is `deck`, `sides` (`lattice`), `canopy`, `dressing`, each along local x. `part` builds a piece in its own frame and transforms it.
- Bent members use `strip` (mitred joints); separate boxes leave wedge gaps. Pass `smooth` when the path follows a curve.
- Round things are smooth shaded (`MeshBuilder.cyl`, `polyWorld` with a normal per point). Flat faces keep sharp edges.

## Check your change
```
node tools/fob-preview/build.mjs    # writes Overbridge Preview.html (open from file://)
node tools/fob-preview/verify.mjs   # stills in Docs/Features/overbridge/previews (needs Chrome)
npx tsc --noEmit -p .
```
Look at the stills. Camera positions are named in `view()` in `tools/fob-preview/main.ts`.
