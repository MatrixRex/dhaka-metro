# Viaduct kit (MRT Line 6 elevated line)

Procedural code kit for the elevated line: girders, piers, track and OHE. Geometry is made in code, with UVs in metres. It uses the station kit's geometry context (`src/stationgen/geom.ts`) but has its own material (`src/viaductgen/materials.ts`), which takes generated textures as an input (`src/viaductgen/textures.ts`). The kit draws no road, median, kerb, footpath or street dressing: the road system in `src/roads` owns the road, and the kit only fits its supports to the road's cross-section. The kit is for inspection only. It is not wired into the game.

## Build and check

- Build the preview: `node tools/viaduct-preview/build.mjs`. This writes `Viaduct Preview.html` in the repo root. The file opens from file:// with no network. The generated textures in `public/materials/viaduct/` are inlined as data URLs (about 0.9 MiB without them, roughly 12 to 14 MiB with all 13 maps). A layer that is not generated yet gets a placeholder made in code, and the build lists it.
- Type check: `npx tsc -p tools/viaduct-preview/tsconfig.json --noEmit`.
- Road check: `node tools/viaduct-preview/roadcheck.mjs`. This sweeps 3,900 roads (width 0 to 60 m, offset ±25 m, median 0 to 12 m, median offset) plus one road that changes along the line, under every piece type. It asserts that no pier, leg or station stair stands in the carriageway, every bearing sits on its support's top, and portal legs, haunches and crossbeams stay well formed. It also builds the geometry over 11 roads and checks that every vertex is finite. It exits 1 on any failure.
- Render stills: `node tools/viaduct-preview/verify.mjs`. Output goes to `Docs/Features/viaduct/previews/`.
  - The default run renders the composed views, `*-vs-ref.png` side-by-sides with the photos in `refs/`, modules, checks, roads and textures, and `report.json`.
  - Flags: `--modules` (one still per module), `--checks` (close-ups of joints, masts, frames and station joins), `--roads` (`road-<width>-<view>.png` over 7, 14, 17 + median, 30, 30 + median, 50, 50 + median, 14 off-centre and 24 off-centre with an offset median), `--textures` (`tex-*.png` close-ups of the girder web, a long girder run, the pier shaft and flare, the portal haunch, the deck, parapet, rail, mast, the girder end and the transition), `--night`, `--island` (island station), `--route` (real line 6 path), `--crossover` (see Crossover below), `--steel` (close-ups of the OHE steelwork, see OHE steelwork below), `--lod` (see Levels of detail and chunks below).
- Preview controls: module or composed line, side/island/no station, designed/straight/route path, a road panel (width, centre offset, median, median offset, a width that swings along the line, all rebuilt live), a support summary and the warnings, orbit or walk/fly, hour slider, group toggles (including a thin road outline of the kerbs and median edges), train, preset views that match the photos, a level-of-detail panel (auto / near / mid / far, both switching distances, a chunk colour view) and HUD lines with the chunks in view per level, their triangles and the geometry memory. The ground is a plain neutral plane, and the station is built without its own ground.
- Script API: `window.viaductPreview` (`setModule`, `setView`, `setHour`, `show`, `setRoad`, `setWeather`, `textures`, `stats`, `setLod`, `lodChunks`, ...).

## Textures

Seven tiling layers, each with a 1024 px webp albedo and a normal map derived from it (no normal for the mask), in `public/materials/viaduct/<layer>-{color,normal}.webp`:

| Layer | Tile | Used for |
|---|---|---|
| girder | 3 m | precast segmental girder concrete, warm grey-beige, steel formwork |
| pier | 3 m | cast-in-place piers and frames, greyer and weathered |
| parapet | 2 m | parapets and the girder's outer edge face, smooth and pale |
| deck | 2.5 m | deck top, track plinths, troughs and mast plinths: grime, rust and oil stains |
| galv | 1 m | galvanised OHE masts, brackets and the worn rail head; tinted dark, the blackened registration steel |
| rail | 0.5 m | rusty rail web and foot |
| streaks | 6 m | greyscale mask (white is clean) of rain streaks and grime, used only as an overlay |

- Pipeline: the prompts are in `Docs/Features/viaduct/textures/prompts/`. Run `./run.sh <layer>` or `./gen-missing.sh` from that folder. This is the roads recipe: a non-interactive agy `--print` call on `gemini-4-neon-medium`, with the reference photos as colour and grain input and no permission skipping. The image is copied out of agy's brain folder into `raw/`. Then run `node tools/viaduct-textures/process.mjs [layers]`. It delights the albedo, pulls its mean towards the layer's target colour, and blends the edges so that the tile wraps. It derives the normal map from the albedo's fine detail at the real pixel size. It writes the maps, `contact-sheet.png` (each tile 3×3, lit 3×3, normal) and `stats.json` (seam ratios before and after, means). Then rebuild the preview.
- Material (`createViaductMaterials(textures)`): one MeshStandardMaterial for the whole line. The per-vertex part id picks the layer, roughness, metalness, normal strength and weathering. Against repeats, each map is sampled twice with offsets chosen by a slow noise, then blended (Quilez technique 3). A world-space tone variation at about 8 m and 30 m is added. Dhaka weathering is laid on in world space: the streak mask on vertical faces (two scales, projected on the two vertical planes, so it stays vertical on piers, webs and curves), soot under soffits, and dust on top faces. `weather` and `macro` are uniforms. Segment joints and form lines stay in geometry. Part `steel` (9) is the dark registration steel: the galv layer, less metallic and rougher. A part id plus `VDETAIL` (16) marks a small fitting, drawn like its part; the mid and far levels leave it out (see Levels of detail and chunks).
- Loading in the game: `await loadViaductTextures()` reads `materials/viaduct/...` relative to the page, `createViaductTextures(images)` takes any images, and `placeholderViaductTextures()` makes all layers in code. `materials.setTextures(t)` swaps them in later. The station kit's materials are unchanged.
- **Status: not generated.** The first agy call (girder) failed with `ResourceExhausted (HTTP 429): You have exhausted your capacity on this model. Your quota will reset after 4h13m17s.` (`textures/raw/girder.log`). No image came from any other source. Until the quota resets and the pipeline is run, every layer is a placeholder made in code (grain and mottling in colours read off the photos), so the current stills show the material and weathering, not the final textures. The processor and the loader were tested end to end on stand-in images in a scratch folder, and nothing from that test was kept.

## API

```ts
import { buildLine } from '../src/viaductgen';
import { composedPath } from '../src/viaductgen/path';

const path = composedPath([{ length: 200 }, { length: 150, radius: 320 }]);
const materials = createViaductMaterials(await loadViaductTextures());
const line = buildLine([
  { type: 'common', spans: 3, pier: 'street' },
  { type: 'transition', dir: 'deepen' },
  { type: 'bridge', spans: [80], road: { width: 0 } },          // per-piece road override (a roundabout)
  { type: 'transition', dir: 'shallow' },
  { type: 'split', dir: 'split' },
  { type: 'portal', spans: 2, legs: 3, stacked: true },
  { type: 'split', dir: 'merge' },
  { type: 'common', spans: 2, support: 'portal' },               // per-piece support override
  { type: 'station', kind: 'side', length: 183 },
], path, materials, { road: (s) => ({ width: 17, offset: 0, median: 6 }) });
scene.add(line.group);
// every frame, before rendering: line.lod.update(camera)   (picks each chunk's level)
// line.stations: slots (s, position, heading, fit) where the caller places buildStation(stationSpec(...)),
//   after spec.columns = fit.columns and entrance.x = fit.entranceX.left / right.
// line.supports: every support with its road and plan; line.warnings: what could not be fitted.
// line.stats: triangles, perGroup, perPiece (near level), chunks, levels (triangles, meshes, bytes each), bytes.
// buildLine(..., { lod: { chunk: 90, near: 60, far: 250, hysteresis: 0.1 } }); lod: false = one level, one chunk.
// line.setGroupVisible('ohe', false) hides a group in every chunk; line.dispose() frees every level.
```

- Paths: `straightPath`, `composedPath(runs, grade)` (positive radius turns right), and `routePath(route, from, grade)`, which samples the game's line 6 route.
- Pieces are laid end to end along the path by `layoutLine`. Each piece gives its supports, girder runs, bearings and masts. Supports come from the bearings: pier top = lowest bearing soffit - 0.45.
- Options for every piece: `ohe: 'cantilever' | 'portal' | 'none'`, `oheSide`, `road` (a RoadSection for this piece's supports) and `support: 'auto' | 'pier' | 'portal'`.
- Output: chunks along the line (`line.chunks`), each with one group per level and in it one mesh per shadow class (casting / not casting). The scene groups `girder`, `piers`, `track` and `ohe` are draw-group ranges inside those meshes, so hiding one costs no extra draw call while all are shown.

### Road input and how supports fit it (`src/viaductgen/road.ts`)

`LineOptions.road` is a `RoadSection` or a function from chainage to `RoadSection`. A piece's own `road` overrides it at that piece's supports. All distances are in metres across the line, positive to the right of travel, on the same axis as the track offsets:

```ts
interface RoadSection {
  width: number          // kerb to kerb, median included; 0 = no road (supports stand anywhere)
  offset?: number        // road centre from the line centre
  median?: number        // central median or island a support may stand on (0 = none)
  medianOffset?: number  // median centre from the road centre
}
```

The carriageways are the road minus the median, widened by a 0.5 m clearance (`ROAD_RULES`). No footprint may touch them. The road system draws everything on the ground. For each support, `planSupport` decides:
- **Single pier** (common and transition supports): used where the shaft fits outside the carriageway within 3 m of the middle of its bearings. That can be on the median, beside a narrow road, or beside an off-centre road. An off-centre shaft gets a head that reaches over to the bearings and a taller flare that leans into it.
- **Portal frame** where no pier fits, and always for split girders: the outer legs go nearest their usual place (2.9 m outside the girders) without touching the carriageway. They may move outwards, or inwards as long as the beam still covers the bearings, so the frame is asymmetric on an off-centre road. A middle leg goes on the median when `legs: 3` asks for one and the median has room. A bay whose clear span passes 28 m gets another leg wherever the road leaves room. Crossbeam depth is max(2.3, clear span / 8.5), capped so that 5.0 m headroom stays above the ground. The haunch is capped by the narrowest bay and by the depth. The drain pipe stands outside the right leg and is counted in its footprint.
- **Heavy pier** (bridge-like unit) where the free ground holds a 4.6 m block under the whole girder. Otherwise a **heavy portal** (1.3 m legs, 2.8 m beam, the same leg rules).
- `support: 'portal'` forces a frame. `support: 'pier'` asks for a pier, and becomes a frame with a warning where none fits.
- Warnings (`line.warnings`, shown in the preview) cover: a span over 28 m with no room for a leg, a crossbeam that needs more depth than the headroom allows, an override that was not honoured, and station outer piers that stand in the road.
- Stations (`line.stations[i].fit` from `stationFit`): the inner column row (default one, at x' = 0) moves up to 1.5 m to clear the carriageway. If that fails they are dropped, and one row is put on the median if none is left. The street stairs move out past the kerbs (default 19.6 m). This needed a small, backwards-compatible change in `src/stationgen`: optional `StationSpec.columns` and `Entrance.x`, read by `structure.ts` and `entrance.ts`. Both default to the old values. The outer piers are the facade's pilasters and cannot move, so a road wider than about 17.6 m (side station) or 19.2 m (island) under a station only gets a warning.

## Modules

Triangles are for the single-module preview with the default road (17 m, 6 m median). The numbers in brackets are from before the detailed OHE steelwork (the OHE group alone is in the last column).

| Piece | What it builds | Triangles | of which OHE |
|---|---|---|---|
| common, street pier | 30 m U-box spans, fluted pier with a flared head, cantilever OHE | 30.6k (19.6k) | 15.0k (4.0k) |
| common, plain pier | as above, with a plain tapered pier | 28.8k (17.8k) | 15.0k (4.0k) |
| common, portal OHE | as above, with rounded portal masts | 34.7k (20.1k) | 19.1k (4.5k) |
| transition | depth 2.2 to 5.2 m over 45 m (flat, then quadratic), both directions | 21.8k (10.7k) | 14.3k (3.2k) |
| bridge | variable-depth (parabolic) span, heavy pier or heavy portal, drain pipe | 31.5k (16.7k) one span; 63.7k (34.8k) unit with both transitions | 19.2k / 37.7k (4.4k / 8.8k) |
| split / merge | wide box that tapers the track gap from 4.3 to 7.09 m over 90 m, per-track cantilevers | 52.3k (27.1k) each | 33.1k (7.8k) |
| portal 2-leg / 3-leg | portal frame with haunches and split single-track girders | 27.7k / 28.1k (16.1k / 16.5k) | 15.1k (3.5k) |
| portal stacked | 3-leg frame; one girder 1.4 m deeper, the other on plinth blocks | 28.1k (16.5k) | 15.1k (3.5k) |
| station joins | line pieces around a stationgen station (side or island) | 17.8k / 76.7k (11.9k / 45.8k) | 7.9k / 40.9k (2.0k / 9.9k) |
| crossover scissors / right / left | see Crossover | 68.2k / 64.2k / 64.2k (33.3k / 29.8k / 29.8k) | 45.2k / 44.4k / 44.4k (10.4k / 10.1k / 10.1k) |

Each module was 4 meshes before the levels of detail (now one chunk, one or two meshes per level). Road width changes the support triangles only a little.

Composed line (770 m with a side station, 39 masts): 342k triangles (was 205k; before the levels of detail, in 4 meshes). Of these, girder 43.1k, track 103.1k, OHE 181.4k (was 44.7k; wires and their fittings 11.3k, was 5.5k), piers 13.9k. Whole-scene frames in verify use 7 to 107 draw calls (unchanged) and up to 0.72 M triangles (was 0.54 M), station included (built without its ground).

## OHE steelwork (`src/viaductgen/ohe.ts`, `fittings.ts`)

The number and spacing of masts, gantries, booms, drop tubes, registrations and wires are as before; each piece of steel now carries the detail of `refs/switch-crossover-tejgaon.png` (upper half, enlarged), `transition-trackside-ohe.png` and `bridge-curved-roundabout.png`:

- **Tubes**: pole and boom 0.26 m (was 0.20), gantry 0.30 m (was 0.24), drop tubes 0.12 m (was 0.076), cross tube at their foot 0.10 m, read off the photos against the car width.
- **Joints**: a bolted flange pair (8 bolts, weld fillets) where each bend starts on the pole and where it ends on the boom or beam, on cantilevers, portals and gantries. Boom end plate.
- **Foot**: grout plinth, base plate with four gussets, four anchor bolts with washers and nuts, weld collar, and an earthing strap over the plinth's back edge to an earth boss on the deck.
- **Shaft**: blue band, white number plate facing the tracks, a grey cable conduit on the back face with straps, a junction box (on one pole of each mast) and a gland into the pole under the bend; about one mast in three also has the red conduit running up the front face and bending into the pole (Tejgaon).
- **Hangers** (messenger): a pipe clamp with bolted ears and a lug, clevis and pin, a ribbed insulator (5 sheds, alternately large and small, metal end fittings), a dark hanger rod and a messenger suspension clamp with keeper and U-bolts.
- **Registration, booms** (cantilever, portal, split; roundabout and trackside photos): a dark arm at 5.74 m from a root lug and a long dark polymer insulator on the pole, running past the track and turning up into its own hanger from the boom; a brace with an insulator from the pole at 5.3 m; an open U loop under the arm, the steady arm and its stay. The far track of a cantilever has no pole near it: its arm and brace start on a galvanised hanger bar from the boom. A small bent (Γ) bracket sits on top of each boom.
- **Registration, gantries** (Tejgaon): a cantilever frame per running line from the gantry pole, 0.13 m behind the drop tubes. Two tubes (6.92 and 6.68 m) start in long dark insulators and end in big slanted rounded loops; a bottom tube at 6.2 m; a lower brace (with insulator) and a parallel upper brace from 5.75 m on the pole; V struts with clamps; ties to the beam and clamps on the drop tubes. The steady arm hangs from a closed rounded-rectangle loop frame on rods from the cross tube. Crossover registrations get a smaller frame from the outer drop tube, 0.13 m in front. The steady arm, its hinge and the contact wire are where they were.
- **Gantries**: each drop tube has a saddle under the beam (collar, plate, gussets in both planes, bolts) and a T-joint on the cross tube at its foot. Where both crossover routes are registered at one gantry and would meet in the middle, they stand off towards the running lines instead.
- **Wires**: a clip at both ends of every dropper, and a termination (dead-end clamp, turnbuckle, clevis) on each wire where a run is anchored (station ends, line ends, crossover wires at their masts).
- **Finish**: galvanised (galv texture) masts and clamps; blackened steel (`V.steelDark`, same texture, own part) for the hanger rods, registration frames, steady arms, clamps and brackets; brown porcelain insulators on the vertical hangers, dark grey polymer ones (`V.insulatorDark`) at the cantilever roots and braces.
- **Bend seam**: the pole flange sits 0.08 m below the start of the bend (gantries too), the shaft and the bend are separate pipes meeting at it, and the weld fillets are sized to the tube polygon (r / cos(π/sides)), so nothing pokes out of the bend any more. The ragged pale edge left in late-sun close-ups is shadow-map aliasing (gone at noon); the preview now narrows the sun's shadow frustum to ±60 m when the camera is within 15 m of its target (`tools/viaduct-preview/main.ts`), which shrinks it to a small step.

Cost: each fitting is a template built once per level and copied with a matrix into the OHE buffer (no extra mesh or draw call). Triangles per mast are about 4.4k for a cantilever (3.3k before the registration rework, 1.0k originally), 5.3k for a portal (4.3k), 5.4k for a split mast (4.4k), about 7.9k for a crossover gantry (5.7k to 7.5k). Composed line: OHE 224.2k (was 181.4k), total 384.3k (was 341.5k). About 35 % of them (bolts, nuts, pins, cheeks, keepers, the small sheds, straps, gussets, fillets, dropper clips) are marked with VDETAIL and left out beyond the near level (see Levels of detail and chunks; the earlier shader vertex collapse was removed and is not used).

Clearance: nothing new stands within 1.75 m of a running line below 4.3 m, and over the pantograph (±0.85 m, up to 0.27 m above the contact wire) only the steady arm, the parts above it and the registration clamp are found, on every module type, curved and straight, both crossover kinds (scratch check built with the kit's own mast code). The loop frames' lowest point is 0.32 m above the contact wire; the lowest other steel over a pantograph is 0.377 m above it. Wire clips: only the crossover messenger, which passes through the main messenger's hanger insulator at the gantries next to the crossover ends (scissors, left and right); that hanger is unchanged, so this was there before.

Stills (`verify.mjs --steel`): `steel-cantilever` (with `-vs-ref` beside the roundabout photo), `steel-registration`, `steel-base`, `steel-pole`, `steel-portal` (beside the trackside photo), `steel-gantry` and `steel-gantry-drop` (beside Tejgaon crops), `steel-gantry-cross`, `steel-split`, `steel-wire-end`.

Still different from the photos: Tejgaon also has cross-span wires, section insulators and several cross tubes per gantry; these are extra elements, left out on purpose. The insulator colours are a guess. Number plates carry bars, not figures.

## Levels of detail and chunks (`src/viaductgen/lod.ts`)

The line is cut into chunks of about 90 m along the chainage, and each chunk is built at three levels. Every chunk has its own bounds, so the renderer culls what is out of view, and `line.lod.update(camera)` shows one level per chunk.

- **Chunks** (`chunkBounds`): short pieces are gathered until a chunk reaches about 70 m, long pieces are cut into equal parts of about 90 m, and a crossover (and a station, which the line does not draw) gets chunks of its own. Composed line: 8 chunks with geometry.
- **How the cut is made**: every vertex carries a chainage, the "anchor" (`VCtx.anchor`): a mast's or a support's own chainage, so a whole mast or pier stays in one chunk; the middle of each swept strip for girders, plinths, rails, troughs and crossover rails; each box, plate and signal of a crossover at its own place. Sweeps along the path get a ring at every chunk bound (`VCtx.breaks`, in `sweep`), and the contact wire and messenger are cut there too (`span` in ohe.ts). So every level ends on the same ring at a chunk join: no gap and no overlap, the UVs (metres along the line) run on, and a wire is split exactly at the join. Station joins, the crossover and its point settings, curves, the surveyed route and every road width build as before (roadcheck and crossovercheck pass, and now check all three levels).
- **Levels** come from the same builders (`VCtx.lod`), not from decimation:
  - near (up to 60 m): full detail, as before.
  - mid (60 to 250 m): no VDETAIL parts (bolts, nuts, pins, clips, gussets, weld fillets, straps, the small insulator sheds); tubes and pipes with 60 % of the sides and no caps on tubes under 8 cm; girder corner and fillet with fewer points; pier corners, flare and portal haunches with fewer segments; rails without the foot; baseplates as their top faces only. Wires and droppers stay.
  - far (beyond 250 m): girders without the segment joint strips (the segments keep their tones) and without the expansion-joint seal; piers and frames without flutes, grooves or drain brackets; rails as a bar the height of the rail (its rusty sides and the bright running surface; a flat head strip alone lost the rail colour at an angle); no baseplates (the plinth top is 14 % darker for them); no stretcher bars or drive rods; masts as plinths, plain poles, booms and gantry beams (no registrations, dress or flanges); no wires or droppers.
- **Selection** (`LineLod`): distance from the camera to the chunk's nearest point (boxes of about 15 m along the chunk, so a long or curved chunk is not measured from its centre), with a dead band of 10 % around each distance (57 / 63 m and 237.5 / 262.5 m) against flicker. `settings` holds `near`, `far`, `hysteresis` and `force` (one level for every chunk); `counts(camera)` gives the chunks in view per level and their triangles; `setDebug(true)` colours the chunks by level.
- **Shadows**: wires never cast shadows (their thin shadows broke into grey dashes on the parapets; gone in `lod-frame-deck.png`); at the far level only girders and piers cast.
- **Memory**: vertices are packed (position and UV float32, normal int16, colour half float, part id uint8; no `aLit`, which the line's material never read): 33 bytes a vertex instead of 52, and most chunk meshes use 16-bit indices. All three levels together take 36.6 MB for the composed line (near 22.6, mid 10.5, far 3.5) against 34.0 MB for the single level before.
- **Draw calls**: one or two meshes per chunk and level (16 per level for the composed line). Frames of the line alone use 17 to 19 draw calls (7 before, when four whole-line meshes were always drawn).
- **Build time**: three levels take about twice as long: 2.2 s for the composed line on the designed path (1.1 s before), 3.1 s on the surveyed route (1.4 s).

Composed line with the side station, main pass at 1600 × 900 ("line": station and train hidden):

| Camera | Before: line calls / triangles | After, auto: line calls / triangles (chunks near / mid / far) | After, near forced everywhere | Whole frame, before → after |
|---|---|---|---|---|
| deck level | 7 / 385k | 17 / 104k (1 / 2 / 4) | 17 / 322k | 595k → 314k |
| beside the piers, 6.5 m above the street | 7 / 385k | 17 / 104k (1 / 2 / 4) | 17 / 322k | 595k → 314k |
| aerial far | 7 / 385k | 19 / 58k (0 / 0 / 8) | 19 / 386k | 758k → 268k |

Level totals for the whole line: near 385k, mid 187k, far 57k triangles. The station (stationgen, out of scope) has no chunks or levels: 166k triangles in 17 meshes, drawn whole wherever it is in view; the train adds about 80 draw calls.

Popping (`verify.mjs --lod`): the same camera with the level forced either side of each switching distance, side by side, with the mean pixel difference (0 to 255 per channel) and the share of pixels that change by more than 24: `lod-mast-60m-street-near-vs-mid` 0.08 / 0.04 %, `lod-deck-60m-near-vs-mid` 0.96 / 1.1 % (the camera stands on a chunk forced to mid, the worst case), `lod-pier-60m-near-vs-mid` 0.07 / 0.04 %, `lod-bridge-250m-mid-vs-far` 0.15 / 0.27 %, `lod-run-250m-mid-vs-far` 0.17 / 0.20 % (telephoto views, 28 to 40°). What visibly changes at 250 m is the wires (dropped, as asked; a pixel or less wide there at a normal field of view) and the masts' registrations. `lod-*-chunks.png` and `lod-frame-*-chunks.png` show the chunks coloured by level.

## Crossover (`src/viaductgen/crossover.ts`)

Switch crossover from `refs/switch-crossover-tejgaon.png` (scissors at Tejgaon). Spec: `{ type: 'crossover', kind?: 'scissors' | 'right' | 'left', spans?: 3, points?: Partial<Record<SwitchId, 'normal' | 'reverse'>> }`. Default 3 spans of 30 m (90 m).

- **Geometry**: 1:9 turnouts (crossing angle 6°20'25"), lead curve R 190 m, track centres 4.3. Each crossover route is curve, straight, mirrored curve: toe to toe 59.7 m, frog 23.4 m from the toe. `right` goes from track 0 to track 1 (switches `t0s`, `t1e`), `left` from track 1 to track 0 (`t1s`, `t0e`), scissors has both plus the central diamond (8 crossings in all: 6 acute, 2 obtuse).
- **Rails** are graphs u(x) in a plan frame, mapped to the path, so they follow curves of the path. Every rail is one continuous sweep cut only at crossings. At each crossing the halves on the other rail's field side become the cast nose (acute) or knuckle (obtuse) polygon; the others stop at the flangeway (45 mm) and continue as a flared wing rail. Within 0.16 m of another head the rail becomes a cast block without a foot, so nothing overlaps or z-fights. Switch blades are tapered sweeps (planed tip 14 mm lower) that move by the open gap (115 mm) times (1 - τ²) along the blade, set by `points`. Check rails opposite every frog of a main rail (4). In a scissors at 4.3 m centres the turnout frogs fall on the diamond's acute crossings, so the 12 check rails on the crossover rails would cut through the diamond and are left out (`plan.skippedChecks`).
- **Furniture**: 3 stretcher bars per switch, drive rod and point machine on a pad, 1.5 m bearers with 0.25 m drainage gaps (gaps forced at the rods), baseplates every 0.75 m, signals on the walkway 9 m before each facing switch (aspect follows the points), a 40 speed board, yellow/black marker boards 4.5 m before the toes, a cabinet by the parapet.
- **Structure**: one continuous girder run over the interior supports (no joint, bearings only at the ends). Supports follow the road input like any piece. OHE defaults to `portal`: galvanised gantries (7.3 m beam, rounded corners) with drop tubes and registration arms over every main and crossover route, extra contact and messenger wires over the crossover routes, raised 0.22 m at the toes and anchored at the next masts.
- **Fit warnings** (`line.warnings`): a crossover on a curve tighter than 1000 m, a neighbour with a different track gap (split, portal, island station), or a piece too short for the turnouts (shorter than 72 m builds plain track; shorter than lead + 12 m warns).
- **API**: `crossoverLayout(spec, L)` (switches, routes, warnings), `crossoverPlan(spec, L)` (rails, crossings, check rails, machines), `routeThrough(layout, track, dir)` (which route a train takes with the current points, and whether it trails through a switch set against it), `crossoverTrainPath(path, piece, track, dir)` → `{ route, exit, conflict, length, at(t) }` for running a train through by chainage. `line.crossovers` lists each placed piece with its plan.
- **Preview**: modules `crossover-scissors`, `-right`, `-left`; in the composed line a scissors follows the station (after the merge for an island). The "Crossover points" panel switches each point, has presets (all normal, right, left, all reverse) and runs the game train through at 9 m/s; the bogies follow the route. Views `tejgaon` (from the platform end, low, along the tracks) and `crossoverTop`.
- **Checks**: `node tools/viaduct-preview/crossovercheck.mjs` builds every kind with all 24 point settings and checks, every 1 cm, that no two rail heads overlap, that every allowed route has a supported tread and a clear flangeway (2 to 38 mm), and that a too-short piece and lines with crossovers build with finite vertices. `node tools/viaduct-preview/verify.mjs --crossover` renders `tejgaon-vs-ref.png`, `crossover-top`, each crossing from above (`crossover-x<x>-u<u>.png`), the diamond, a switch straight and diverging (top and side), a train at three points of the right route, and right and left from above (`report-crossover.json`).
- **Cost**: scissors piece 68.2k triangles (33.3k before the detailed OHE steelwork); a line with one right crossover 64.2k. Frames in verify use 49 to 98 draw calls; the tejgaon view is 97 calls, 0.68 M triangles with the station (was 0.54 M).
- **Differences from the photo**: Tejgaon has more tracks to the left (a third line and sidings) and a station platform with a fence that the side station end here does not have; the real OHE has more steelwork (see OHE steelwork), cross-span wires and section insulators; the real bearers are bigger cast blocks with wet, dark troughs; textures are still placeholders. Turnout ratio and radius are a guess from the photo (1:9 is typical for metro crossovers at about 40 km/h).

## Dimensions and sources

Game values are fixed by `src/guideway.ts` and the station kit. "Photo" means an estimate from `refs/`.

| Item | Value | Source |
|---|---|---|
| Track centres | x 0 and 4.3 (centre 2.15) | game |
| Island track gap | 7.09 | stationgen |
| Rail top / deck top | 0 / -0.54 | game / station kit |
| Ground | -14 | game |
| Rail profile | same as the stationgen rail | stationgen |
| Contact / messenger wire | 5.262 / 5.8715 | station roof.ts |
| Parapet | outer 5.085, inner 4.755, top +1.0 | width from the game; height from photos (the game uses 0.55) |
| Common span / depth | 30 m / 2.2 m | photo guess |
| Precast segment | 3.0 m, with 5 cm span joints | photo guess |
| Bridge depth | 5.2 at pier, 2.4 at mid span, 80 m span | photo guess |
| Single-track girder | edge 2.85, depth 2.0 | photo guess |
| Portal frame | legs 0.95 wide, beam 2.3 deep, haunch R 2.4, 2.2 thick | photo guess |
| Street pier | shaft 2.6 × 2.0, head width ≥ 5.5 | photo guess |
| Bearings | 0.45 high | guess |
| OHE masts | 2.3 m from the track centre, max 32 m apart (16 m on split), stagger ±0.2 | photo guess |
| OHE tubes | pole and boom 0.26, gantry 0.30, drop tube 0.12, cross tube 0.10 | photo guess |

## Known gaps

- **Textures**: placeholders until agy's quota resets. See Textures above. After generating, check the contact sheet for seams and repeats, and the `tex-*` stills for stretching on the flutes, haunches, caps and curves. Then compare tone against the `*-vs-ref` stills and tune `target` in the processor or the tints in `kit.ts`.
- Very wide roads with no median: a frame over a 50 m road needs a 6 m crossbeam, and headroom caps it at 5.8 m. The heavy portal under the bridge-like unit's 5.2 m deep girder has only 2.8 m of depth to work with. Both are flagged, but a real bridge would use a steel or post-tensioned long-span crosshead, which the kit does not have.
- Haunches can dip up to about 0.9 m below the crossbeam soffit over the first metre of the carriageway next to a leg (headroom is checked at the soffit).
- Station outer piers cannot move, so a road wider than the station only gets a warning.

- No murals on the piers, and no signs or cables on the parapet.
- The heavy pier looks shorter than in the photo, because the rail level and the ground are fixed by the game.
- Shadow maps show stair steps on the deep girder webs.
- The water and river views match the photos only roughly, in framing and lighting.
- The stacked portal interpretation, and most depths, spans and mast spacings, are guesses (see the table above).
- At station ends, the track plinth strip meets the station slab with a small visible step. Tracks, parapets and wires line up.
- Not used in the game yet. `src/guideway.ts` still draws the line.
