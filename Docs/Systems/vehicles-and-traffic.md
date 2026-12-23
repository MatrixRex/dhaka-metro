# Road vehicles and traffic

## What it does
Nine vehicle types drive on the mapped roads around the train, keeping left, queuing and continuing onto joined roads.

## Key files
- [traffic/](../../src/traffic): traffic on the new roads. `index.ts` (game glue), `graph.ts`, `route.ts`, `control.ts`, `sim.ts`, `lights.ts`; `types.ts` is the contract. See the [traffic plan](../Features/traffic/PLAN.md).
- [traffic.ts](../../src/traffic.ts): the old lane followers, for `?roads=old` and `?roads=mirpur`.
- [vehiclegen/](../../src/vehiclegen): models, materials, `Fleet` instancing.
- [kits.ts](../../src/kits.ts): loads materials, prebuilds geometry, drives the light uniforms.
- [beams.ts](../../src/beams.ts): painted head and tail light patches.

## Data flow
By default (`?roads=new`), `src/traffic/index.ts` builds a junction graph from the road network, `map.json`, `params.json` and the pier islands (`GameRoads.islands`), then runs the police control and the simulation around the train. `update(chainage)` steps the simulation; `present(view)` hands visible vehicles to `Fleet`, nearest first. Traffic time starts at the game clock's hour and advances in real seconds; setting the time restarts the vehicles, and a clock more than an hour ahead moves traffic time up without restarting them.

In `?roads=old` and `?roads=mirpur`, `src/traffic.ts` links the corridor roads (param <= 1, width >= 8 m) and runs the same `update` / `present` pair.

Debug signal lights (`lights.ts`, one draw call) stand at police-junction arms near the train until police models exist.

Debugging: the Studio's [World 3D](studio-editor.md#world-3d) runs this same instance (`trafficDebug` from `scenery()`), with sim controls, overlays, a vehicle inspector and the 2D marks editor.

## Numbers
New traffic: `src/traffic/params.json` (pool 300, 150 on Low; mix, police, behaviour). Range `vehicles.range` 300 m in `src/lod/classes.json` (old modes use it too). LOD by on-screen pixels (`detailPx` 300 and 90). Old modes: one vehicle per 15 m of road, lane 3.2 m, type mix in the `TRAITS` table.

## Rules and traps
- Left-hand traffic.
- A junction circulates only when marked as a roundabout. Stands and kerb parking are along the kerb, mostly rickshaws; the front of a stand leaves first.
- New traffic: only roads the train can see carry vehicles (`src/traffic/sight.ts`: rays from the line over a height grid of the mapped buildings, and under the deck). Junction short links are exempt. New kinds of occluder belong there.
- New traffic: stands and kerb parking have fixed bays that moving traffic keeps out of, parked or not (`layBays` in `sim.ts`); whoever is stuck behind a parked vehicle sends it off (`moveOn`). `closed` in `map.json` drops roads from the graph. The Studio's World 3D shows the bays, and its 2D marks editor the closed roads and roads the train never sees.
- New traffic: the rear axle does not slip. It trails the centre of the vehicle, which follows the path (`placePose` in `src/traffic/sim.ts`), and a vehicle turns and shifts across the road only while rolling (`SWERVE`). Junction paths are bent off medians, footpaths and islands (`keepOnRoad` in `src/traffic/graph.ts`).
- New traffic: rows of metro piers split a carriageway into strips. A vehicle picks a strip it fits and lines up before the first pier; vehicles merge one at a time (`strip`, `wayPast`, `zipRoom` in `sim.ts`). Inside a crossing, `threadPiers` searches for the best line between the piers, a few searches per step at most, and no vehicle may reach more than 0.3 m into an island (`KERB_CLIMB`; the concrete starts at 0.5 m). Measure with the whole body, not the centre. Always judge traffic with piers: the game and the Studio pass them to `buildTrafficGraph`, tests only where they say so (`mirpur10-piers.test.json` holds the real ones round Mirpur 10; make it again if the piers move).
- New traffic: vehicles on a road can wait for each other in a ring. `heldPi` stores who holds whom, and `ringT` adds up the time in a ring until the vehicle moves (don't reset it when the turn changes hands, or nobody ever gives way). Then the lightest with room behind it backs off, at most twice per road (`backsOutOfRing`). At the first pier it also steers out of the other's line and gives it the turn (`zipGo`). Check a reverse with the 2D guard, not `clearOnLink`, which counts a vehicle right beside it as in the way.
- New traffic: there are about 7,800 pier islands. Look them up by cell (`islandGrid` in `graph.ts`); a scan of the whole list froze the game for up to a second.
- New traffic: when a junction stays stuck, the overseer turns every arm red, clears the vehicles inside, then hands it back. If it has already failed once there, it removes one vehicle at a time, only where the camera cannot see it (`Focus.hidden`).
- New traffic: results must not depend on frame rate. Compare speeds and distances per second, not per step, and test at 60 steps a second as well as 30.
- The default `cng` is a Blender model with skins, like the bus (`tools/vehicle-preview/cng/README.md`). Add `?cng=classic` to use the procedural version, or select **CNG variant** in Studio → Vehicles. Both use the same simulation type, dimensions and collision footprint. The game passes the selection to both the model worker and the material loader.
- `microbus` is a Blender model with one atlas and a body colour per van, picked by seed from the weighted list in `src/vehiclegen/microbus-paint.json` (`BodyPaint` in `paint.ts`, `PAINT` in `shader.ts`). Its bull bar is cut out by the atlas alpha, in shadows too; `bars` in `projected.ts` keeps the bar from glowing as a lamp. See `tools/vehicle-preview/microbus/README.md`.
- `city-bus` is a Blender model too, with several skins chosen by seed (`skinIndex` in `vehiclegen/projected.ts`). Its lamps are masked by the atlas alpha. Add skins with `tools/vehicle-preview/bus/README.md`.
- Bus and CNG skins have a second texture, the surface map: gloss, cabin light, turn signal and paint masks (`skins` in `projected.ts`). Vehicles without one keep the old constant gloss. The cabin light comes on with `night.uLamps`, stays off on parked vehicles and on the share of vehicles set in `params.json`, and must stay under the bloom threshold. The CNG has its own dim, warm light that few drivers use (`cngInterior`).
- `sedan` is a Blender model with one atlas and a body colour per car, picked by seed from the weighted list in `src/vehiclegen/sedan-paint.json` (`paint.ts`). The atlas is black where there is paint, and the shader adds `body colour x paint mask`, so edges stay clean at every mip level. Its surface map is as large as the atlas for this. `paint` in `projected.ts` switches it on for a model. See `tools/vehicle-preview/sedan/README.md`.
- Vehicles with a surface map also wear one by one: rust, chips, repaint, dents and dust from `seed`, `damage` and `weather`, on painted metal only. The pattern is laid out in metres round the body (`around` in `shader.ts`), so it crosses tile seams and differs left and right. Change colour and gloss with the same mask. Amounts are under `wear` in `params.json`. In the shader, `SURFACE` means a surface map and `SKINS` an array of atlases. Other Blender models still get dust only.
- `truck` is a Blender tipper with a surface map too (`tools/vehicle-preview/truck/README.md`). `paint` in the shader, from that map's alpha, is 1 on the cab and 0.7 on bare steel; both wear. `interior` in `projected.ts` gives a model a cabin light of its own. Heavy corner crush needs half a length of 2.9 m: the bus and the truck.
- `cycle-rickshaw` is a Blender model with one atlas and per-vehicle colours (`regions.ts`, lists in `rickshaw-colours.json`). It is cut out by alpha, so its material uses alpha to coverage and its shadow pass reads the same alpha. It has a surface map with gloss and painted metal only (`surface` in `projected.ts`), and its hood and seat also bleach and crack with age (`regionWear`). See `tools/vehicle-preview/rickshaw/README.md`.
- `cycle-van` works the same way and shares the colour file. `regions` in `projected.ts` says which list each mask colour stands for on a type. In the shader, `BOARDS` marks the van, whose wood turns grey, stains and scrapes with age. Both models come from `tools/vehicle-preview/pedal`; rebuild both after a change there. See `tools/vehicle-preview/van/README.md`.
- The riders of these two pedal. The vertex shader turns the crank by 0.7 of the wheels' angle, from `motion.x` (the distance travelled), and solves each leg from it, so there is no skeleton and no work per rider on the CPU. `seed` gives each a different starting angle. `pedals` in `projected.ts` adds the define `PEDALS`, `surface.y` says which part a vertex belongs to (`PEDAL` in `types.ts`), and `src/vehiclegen/pedals.json` has the measures, for the shader and for Blender. Like rolling and steering, the motion is not in the shadow pass: the shadow keeps the modelled pose.
- `motorcycle` is a Blender model with the rider in the same mesh and draw call. The bike takes a body colour by seed (`paint` in `projected.ts`: the atlas is black where there is paint, and the shader adds `body colour x paint mask`). The rider's faces carry a region (`REGION` in `types.ts`, stored above the joint in the packed vertex), and each region takes its own colour by seed. The colours travel in `stripe` and `trim`, which full-colour models leave unused (`RiderColours` in `motorcycle.ts`).
- The motorcycle's wheels, crash bar and stays are cards cut out by the atlas alpha, in the shadow as well (`openwork` in `projected.ts`). Alpha also holds the lamps, and the edges of holes look the same, so lamps only count inside the limits given there. Its fork, bar and hands turn about the head tube (`steerZ`, `JOINT.fork`), not about the front axle: `pivot.w` is 1 plus the distance between the two.
- `pickup` has skins like the bus, and its atlas alpha also cuts the openings between slats. `cabinShare` in `projected.ts` replaces the share of lit cabins from `params.json` for one type. On models with openings, `CROSSWALLS` in `shader.ts` lays the wear flat on walls across the middle of the body, where the way round the body would smear it. Add skins with `tools/vehicle-preview/pickup/README.md`.
- The pickup, the bus and the CNG carry generic Bangla phrases, painted into their atlases by `tools/vehicle-preview/lettering`. Mirrored tiles would turn text round, so the lettered parts have tiles of their own.
- The repository is public. `save` in `tools/vehicle-preview/meshkit.py` keeps folders and user names out of the `.blend` files; build scripts must use it.
- Turn signals are an option for every Blender model (`turn` on `InstanceData`: left, right or hazard). Traffic never sets it. `packSignals` in `types.ts` puts them into `motion.y` with the brake light, because all 16 vertex attributes are in use. +X is the vehicle's left. For a model without skins, add a `turn` entry to its `lamps`.
- Studio → Vehicles can roll and steer the wheels: **Auto roll** (km/h) and **Auto steer** (±0.5 rad, the sharpest in traffic), or the travel and steer sliders. They write the same `travel` and `steer` as the traffic. Use **Wireframe** under Stage; it follows the wheels through `userData.wireMaterial`.
- Wheels spin in the vehicle shader using each vertex's `pivot` and distance travelled in metres in `motion.x`. On the CNG the front wheel, fork and fender steer together about the front hub (joints `front` and `fork`), and only the wheel rolls. `steerZ` in `vehiclegen/projected.ts` moves a model's steering axis behind the front axle.
- Old modes: vehicles appear, vanish or change type only out of sight (over 150 m or outside the frustum). A jump of more than 100 m refills at once.
- Off-screen vehicles closer than 45 m are still drawn, for shadows.
- The fleet is `noSpot`, and vehicle materials use `spotless(m, true)`: no spot lights on vehicles.
- No real lights: lamps glow with `night.uLamps` and beams are painted.

## Tune
`src/vehiclegen/params.json` (gloss, cabin light, turn signals; live in Studio → Vehicles and the in-game panel), `src/vehiclegen/sedan-paint.json`, `microbus-paint.json`, `motorcycle-paint.json` (also the rider) and `rickshaw-colours.json` (also the van), all in the same places, `src/traffic/params.json`, `src/traffic/map.json` and `src/lod/classes.json`; old modes: constants and `TRAITS` in `traffic.ts`; models in `vehiclegen`.

## Verify
`node tools/vehicle-preview/build.mjs` then `check.mjs`. In game, watch a junction and a long road.

## Limits
New traffic: long queues at police junctions are normal. Vehicles crossing under the line (J199, J287, J456) sometimes stop with a wheel on a pier's kerb until they find a line or the overseer frees them. A vehicle may rarely hop 1-2 m, and two trucks can stay nose to nose at J199's narrow side road while the camera watches.

Old modes have no junction logic, so their vehicles pass through each other. No one-way data, so every carriageway runs both ways. Riders are static. See [vehicles notes](../Features/vehicles/NOTES.md) and [integration notes](../Features/integration/NOTES.md).
