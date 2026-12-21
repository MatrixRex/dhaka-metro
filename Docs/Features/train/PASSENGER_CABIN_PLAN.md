# MRT Line 6 passenger saloon: overhaul plan

Scope: the passenger saloon of all six cars. The exterior (744a6de) and the driving cab (30f6fa3) stay as they are. The only shared boundary is the saloon face of the cab partition at z = 2.38 m, which belongs to `cab.glb` and is not changed.

References: the 17 saloon photos in `refs/interior/` (indexed in `refs/INDEX.md`). The best ones are 414977996 (ceiling and rails), 461203236 (whole car), 414960419 (bench and end screen), 414957157 (window bay), 561893724 and PXL_090418756 (straps and castings), 463145321 and PXL_085939789 (door bay and header), and 414953599 (gangway door).

## 1. Real details and what the current saloon has

| Detail | Real car (photos) | Current `src/saloon.ts` | New saloon |
|---|---|---|---|
| Benches | Glossy **lime green** moulded FRP (`#97D747`), 7 seats between doors, 3 at car ends, contoured seat dishes and ribbed backs, cantilevered from the wall with open floor below | Blue box-ish buckets, 6 and 4 per bay, priority seats green | One moulded bench per bay, swept profile with real dishes and ribs. 7 + 3 seats. Lime FRP gloss. Dark under-seat heater cover |
| End screens | White laminate quarter-round screen with thin black edge, 3 button-head bolts | Flat ivory box with teal stripe | Quarter-round screen with edge trim and bolts |
| Seat-end handrails | Polished stainless tube Ø32 from wall flange, curving over and down to a floor-side bracket | Straight rods in a box shape | Swept bent tube with wall flange, socket and bottom bracket |
| Overhead rails | Two longitudinal Ø30 rails on folded sheet hangers; cross-bars and T-castings at the aisle stanchions | One rail per side, rod hangers | Two rails, folded-plate hangers, cross-bars with bead-blasted T-castings |
| Stanchions | Ø38 stainless poles on the aisle centre line at each door, floor collar | None in the aisle | One per door bay, with floor collar and T-casting at the cross-bar |
| Hand straps | Grey PVC strap wrapped round the rail, 2-screw clamp, off-white ring Ø105 | Triangular handles, rigid | Strap, clamp and ring, about 100 per car, **swinging** (section 4) |
| Ceiling | Flat off-white centre panel, louvred AC supply grilles, continuous LED troughs both sides, black slotted return grilles outboard, perforated speaker squares | Box strips, yellow-white lit boxes | Real recessed troughs, louvre slats (LOD0), slot grilles, speaker plates |
| Lighting | Cool white LED (~5000 K), bright and even, low shadows | Warm fill only | Emissive diffusers + analytic line-light spill and highlights (section 5) |
| Advert cove | Sloped cream panel above windows, screwed silver trim rail | Route sign planes on boxes | Sloped cove panels with the route strip only (no adverts), screwed trim rail |
| Windows | Satin anodised frame, rounded lower corners, mid transom, top latch, warning sticker | Rely on shell holes; dark brown inner wall | Cream liner with real window reveals, transom, latch |
| Wall liners | Warm off-white satin FRP (`#E6E3D8`), aluminium door posts, silver trim rail | Shell's dark inner plate shows | Full liner panels around windows and doors |
| Door bays | Aluminium posts with A1/B3 ID blocks, white cantilevered header with two 16:9 LCDs, red emergency-open decal and hatch, vertical jamb grab bars, intercom pillar, sill plate | Dark posts, one route sign plane | All of these. LCDs show the live next station |
| Door leaf decals | Mind the gap / stay clear strip, do not lean, keep hands away, black glazing rubber, black centre nosing, finger pulls | None | Thin decals that slide with the platform-side leaves |
| Signage | Green Priority Seats, No eating / No smoking, Emergency exit (green), Emergency call (red) | None | All, as printed decals in an atlas |
| Floor | Light grey speckled vinyl, welded seam, dark edge trim | Gradient canvas texture | Procedural vinyl with flecks, seam and scuffs, edge trim strips |
| Gangway | Stainless sliding door with large window, warning sign, threshold plate | Open frame | Closed single-leaf stainless door in an alloy frame 0.10 m inside the body end: rounded window with gasket and chrome ring, D pull, gangway warning sticker, exit sign. A sealed vestibule (pleated rubber lining, ribbed bridge plate, side guards, ceiling light) spans the 0.80 m between body ends; door to door is about 1.0 m |

The saloon carries no adverts at all (review, 2026-12-21): only safety stickers, door IDs, the route strip and the LCDs, which show station information only.

## 2. Build

- `tools/train/saloon_maps.py` (Python, NumPy, Pillow, Nirmala UI through GDI+ like the cab): tiled surface samples (panel, metal, vinyl, diffuser) with roughness and tangent normal maps, plus a 2048² print atlas (adverts, stickers, signs, route strip, perforation patterns) with roughness and a normal map that embosses sticker edges.
- `tools/train/saloon.py` (Blender 5.2 background): builds the saloon in car-local metres at three levels, auto-UVs in metres (atlas rectangles for prints), smooth-by-angle 35°, deterministic short-ray AO baked into vertex colour, contact check, and exports `public/train/saloon.glb`.
- Meshes are named `<Module>_<Finish>_LOD<n>`. The modules are:
  - `End`: z 0.40 to 2.38, the gangway end that cab cars replace with the cab;
  - `Body`: 2.38 to 19.60, shared by all six cars (round 11 moved the body ends from 0.15/19.85 to 0.40/19.60, keeping the 20 m pitch);
  - `EndStraps` and `BodyStraps`, which carry `_PIVOT` and `_SEED` attributes for the swing shader;
  - `Fixed`, `SlideA` and `SlideB`, the door-leaf decals.

  At runtime the End is merged into the Body batch and collapsed in cars 0 and 5.

## 3. Materials and shaders

| Finish | Use | Maps |
|---|---|---|
| `SaloonPanel` | Liner, ceiling, FRP benches, screens, header boxes, rubber, plastics | orange-peel base, roughness, normal; per-vertex tint and AO |
| `SaloonMetal` | Stainless tubes, aluminium frames, castings | brushed base, roughness, normal; sky/probe reflection |
| `SaloonFloor` | Vinyl floor | speckle base, roughness, normal |
| `SaloonPrint` | Adverts, signs, decals, route strip, grilles | atlas base, roughness, normal |
| `SaloonLight` | LED diffusers | diffuser map; display-referred like the other lit strips, so it reads white at any exposure |
| `SaloonLCD` | Door header screens | runtime canvas, next station from the train's chainage |
| `SaloonStrap` | Straps and rings | panel maps + swing vertex shader |

All lit finishes get one shared saloon lighting patch (`src/saloon-shader.ts`): two line lights along the LED troughs (diffuse with cosine emitter lobe and 1/d falloff, plus a representative-point highlight normalised for a line, so it scales with 1/roughness. Specular anti-aliasing is capped so thin poles keep a sharp highlight), a soft bounce term, and darkening under the benches. It runs in car space, so the light moves with the car through curves.

## 4. Fake physics for the straps

`src/saloon.ts` keeps one damped two-axis pendulum per car. It reads only what the train already gets every frame: chainage from `place()` and the car matrices. From those it derives speed, acceleration (filtered), and lateral acceleration from yaw rate × speed. Track shake comes from `rideFeel()` (the same joint thumps and rough track the camera uses). Lateral swing is a free pendulum around the rail (about 0.9 Hz, light damping). Longitudinal swing is stiffer (strap bending; higher frequency, more damping). Each strap adds a small seed-based variation in length and phase. The shader rotates each strap about its pivot on the rail. Rails, poles and handrails stay rigid. The Studio gets a "Ride test" that feeds acceleration from the notch.

## 5. Lighting in every condition

- Diffusers are display-referred lit strips, like the other train lamps, so they stay white by day, dusk and night.
- Spill: the line lights add a cool 5000 K term on top of the existing scene light and warm cabin fill. It is scaled down by day, where the open sky already lights the cabin, and up at night and under station roofs (`night.uLamps`). The cabin fill (`interior: 'always'`) keeps its existing role.
- Line 6 is elevated and has no tunnels. "Tunnel" is checked as the darkest cases: night and the covered stations.
- Tunables live in `src/reflections/params.json` (Saloon folder): LED spill, day level, highlight, strap swing and damping, LOD distances.
- The interior reflection maps (`public/materials/interiors*.webp`) get their passenger row re-baked with `tools/train/saloon-probes.mjs`. The driver row is kept pixel for pixel.

## 6. Budget and LOD

The saloon is registered per car with the shared `LodController` (class `medium`, per-item distances from the params file), and switches independently of the exterior.

| Level | When | Contents | Target per car |
|---|---|---|---|
| LOD0 | camera inside the car (< 0.5 m to its bounds) | everything above | ≤ 90k triangles (built: 46.4k Body + 22.1k straps) |
| LOD1 | 0.5–60 m (next car through the gangway, orbit view through windows) | same silhouettes and colours, low-tessellation tubes and rings, baked louvres and bolts | ≤ 15k (built: 11.6k + 7.0k straps, over budget) |
| LOD2 | 60–300 m | lit liner, benches as blocks, light strips | ≤ 2k (built: 2.6k) |
| none | > 300 m | | 0 |

Draws: one InstancedMesh per finish and level across the six cars, which is 9 per level shown (Floor, Light, LCD, Metal, Panel, Print, Strap, Leaves, LeafMetal). The saloon receives the sun's shadows, and its Panel finish (the double-sided lining, benches, end screens, header boxes) casts at LOD0 and LOD1 (section 6c). Only the car the player is in pays for LOD0, which in the passenger view is about 90k + 15k (next car) + 2–3 × 15k + LOD2 for the rest.

## 6b. Review fixes (2026-12-21)

- **Noise on every surface.** Three causes, each found by toggling it alone in the Studio: the post chain's N8AO (a long radius inside a 2.8 m car, its sparse samples denoised into cloudy blotches; Low quality, which has no AO, was clean), the broad smudge in the tiled panel roughness map (magnified by the trough highlights), and the baked vertex AO interpolated over long plate triangles. Fixes: `src/post.ts` uses a 0.28 m contact radius, falloff 0.25 and intensity 1.6 when the camera is inside the train; the panel maps keep only the fine orange peel; the bake writes occlusion only on vertices whose triangles are all shorter than 0.25 m, at strength 0.45; painted saloon surfaces look the sky map up at roughness ≥ 0.92, as the car blocks most of the sky. Corners, rails and fittings keep their contact shadow.
- **No adverts.** Cove banners, leaf adverts, end-screen brand stickers and the header-screen advert page are gone.
- **Door tops.** The ceiling rose from 3.28 to 3.48 m (cove 3.25, strap rail 3.36, rings 2.90) so the door header box (3.215–3.44) sits above the 3.2125 m leaf head. The shell's head-rail box underside (y 3.29) is folded flat at load in `src/train.ts` (trailers: all of it; cab cars: up to the 2.38 m partition), and a `Bulk` plate closes the ceiling over the cab partition in cab cars only.
- **Door bay after the reference photo.** Cream header box 2.38 m wide holding the cyan next-station LCD (route dots along its foot) and the smaller previous/next split LCD, the orange emergency-opening panel and a recessed blank panel at its right end; silver jamb pillars with a raised screwed rib on the door-side edge, rubber seals in the gaps to the leaves and under the head, chamfered ID boxes at the head of both pillars (the photo has the right one lower) and short stainless pull handles hung from a bracket plate beside each pillar (after the second door photo; see tools/train/README.md, Door bay jamb); black glazing rubber and a black centre nosing on the leaves, finger pulls, hand-trap stickers on the panes, the caution strip on the left leaf and do-not-lean on the right; red emergency-call label, speaker grille and button panel right of the door (left of it at the two priority-bay doors, where the teal priority sign hangs beside the handle); straps on the rail in front of the header. Limits: the exterior leaf is 2.12 m tall and the roof caps the header at 0.225 m against about 0.45 m in the photo, so the LCDs are smaller than the real ones; the fold-up priority seat is represented by the bench end; the lower leaf grime comes from the exterior door texture.

## 6c. Second review (2026-12-21)

- **Header after the photo.** Ceiling 3.72 m (cove from 3.40), just under the roof skin (3.75 at the cantrail); `src/train.ts` now folds the head-rail box's top as well as its underside. The cream header box is 0.45 m deep (3.215-3.665), 2.38 m long; the strap rail runs along its top front edge at 3.60 with rings at 3.00. Positions measured as fractions of the photo's header: next-station LCD 0.565 x 0.30 m centred 0.24 m left of the door centre (cyan page, pale-orange route strip with dots and names), split LCD 0.475 x 0.25 m at +0.50 (previous/next boxes and a Line 6 route page, no adverts), orange emergency instructions at +0.855 and the recessed blank panel at +1.05.
- **Leaves.** The saloon side of each leaf is its own brushed stainless skin (`Fixed/SlideA/SlideB_Metal`, finish `LeafMetal`, sliding with the leaves), so the exterior leaf texture and its grime stay outside. Its opening covers the window reveal and leaves a 10 mm dark-grey gasket at the pane; the old 47 mm black ring is gone. The window size is the exterior opening's (visible pane 0.43 x 1.04 m) and was not changed.
- **Fittings.** Bench-end J rail with its wall arm and flange on both sides of each door (the earlier straight tall pole left of the door is gone: the second door photo shows the rail there), fold-up priority seats in the short end bays (door-side pan down, the other stowed), larger intercom with a speaker grille in a dark surround and a red call button in a bezel; end-screen edges are satin aluminium instead of a black rim; window reveals run out to the shell glass (1.459) so no dark shell edge shows between frame and pane.
- **Shadows and leaks.** Audited in the Studio at 8, 11, 15 and 17.2 h from four poses and in the game at day, dusk, night and in a station. One real leak: low sun lit the coves and ceiling on the sun side. Root cause: the shell skin is single-sided, so three's shadow pass draws only its back faces and the sunlit wall casts nothing between the window head and the roof (the head-rail box used to hide this). Fix: the saloon's double-sided Panel lining casts at LOD0/LOD1 through a depth material running the saloon vertex step (`saloonDepth()`), which also gives the benches, end screens and header boxes proper shadows in the window light. Metal and straps do not cast: tubes thinner than a shadow texel self-shadow into beads. No leaks at the cab partition (bulkhead) or gangway ends; the poles' beaded look in small montages is sub-pixel aliasing, smooth at full size.

## 7. Verification

`npx tsc --noEmit`, `npm test`, `npm run build`, `node tools/train/check.mjs`, `node tools/train/benchmark.mjs local --cab` (compare FPS), and screenshots from `tools/train/saloon-shots.mjs` in the Studio Train adapter and the game passenger view at day, dusk, night and in a station.
