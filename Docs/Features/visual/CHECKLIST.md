# Visual and game-feel checklist

Draft 2, 2026-12-16. Art and tech rules are in [DIRECTION.md](DIRECTION.md). Based on the build at commit `ebd98d0`. Baseline sheets are in [baseline/](baseline/): [Uttara South](baseline/uttara-south.jpg), [Mirpur 10](baseline/mirpur10.jpg), [Farmgate](baseline/farmgate.jpg), [Dhaka University](baseline/dhaka-university.jpg).

## How an item gets ticked
1. Shoot the same fixed viewpoints before and after.
2. Put them side by side with a reference photo.
3. The "Done when" line is true, at street level and from the cab, not only from far away.
4. Frame time stays inside the budget.
5. **You** approve it. A test passing does not tick a visual item.

Status: `[ ]` not started, `[~]` in progress or needs another round, `[x]` approved.
Priority: **P1** biggest visible gain, **P2** important, **P3** polish.

## 0. Before any art work
- [ ] P1 Fixed shot list with exact camera poses (about 12: cab, exterior, platform, street, landmark), captured by one command. Done when two runs of the same build give matching images.
- [ ] P1 Reference per area (street, facade, station, vehicle, tree); building front and side views generated with Codex. Done when each section below has at least three.
- [~] P1 Art direction: realistic (decided). Done when one "hero shot" of one 300 m block is approved as the target look.
- [x] P1 Target: 30 FPS (33 ms) on dedicated graphics (RTX 3060 here).
- [ ] P1 Renderer moved to WebGL 2 only; WebGPU path and duplicate shaders removed. Done when the game looks and runs at least as well as before.
- [ ] P1 Self-contained downloadable build that uses the dedicated GPU.
- [ ] P1 **Vertical slice first:** bring the Mirpur 10 block to final quality, then roll it out to 19 km.

## 0b. Shared systems (build once, before the art rounds)
- [ ] P1 Layered material shader: seamless base + dirt/stain/wear driven by cavity and world normal.
- [ ] P1 CC0 and Gemini texture set, packed and GPU-compressed, with a licence list.
- [ ] P1 LOD rules by distance from the train (bevelled high-poly near, impostors far).
- [ ] P1 Tree generator: species presets, leaf cards, wind shader, three LODs.
- [ ] P1 Vehicle recolour shader: greyscale atlas + colour-segment map.
- [ ] P1 Text decals with weathering.
- [ ] P2 Projected contact-shadow quads.
- [ ] P2 Traffic simulator that bakes a looping run (lanes, avoidance, signals, jams).

## 1. Lighting and rendering
- [ ] P1 Sun shadows on buildings, trees, vehicles, viaduct and ground, not only around the train. Done when the viaduct casts its shadow on the road.
- [ ] P1 Shadows stay stable and sharp near the camera (cascades), with no swimming or popping.
- [ ] P1 Ambient occlusion: under the viaduct, at wall bases, under eaves and vehicles, inside stations. Done when nothing looks like it floats.
- [ ] P1 Reflections blend between local probes (street, station, cab, saloon). Done when driving into a station shows no jump.
- [ ] P2 Exposure and colour grade: warm Dhaka daylight, real contrast. Done when whites do not wash out and shadows are not grey.
- [ ] P2 Atmosphere: distance haze that matches the sky, no hard horizon line, no flat band where the world ends.
- [ ] P2 Sky with sun direction matching the shadows.
- [ ] P3 Bloom on lamps and headlights only.
- [ ] P3 Time of day and weather (evening, night, monsoon).

## 2. Ground and roads
- [ ] P1 No bare beige plain. Ground has textures by land use: soil, grass, paving, plots.
- [ ] P1 Road surfaces with texture, lane markings, centre lines, zebra crossings and stop lines.
- [ ] P1 Kerbs, footpaths and median dividers (with Dhaka's painted yellow and black kerbs).
- [ ] P1 Junctions joined cleanly, with no overlaps, gaps or z-fighting.
- [ ] P2 Flyovers and bridges raised, not painted flat on the ground.
- [ ] P2 Street furniture: poles, overhead wires, streetlights, signs, railings, bus stops.
- [ ] P2 Water with ripples, reflection and a shaped bank.
- [ ] P1 Investigate: street level near 13.1 km (Farmgate) shows large blank slabs filling the view. Likely a bug.

## 3. Buildings
- [ ] P1 Real textures with grain, stains and variation (plaster, brick, concrete, glass).
- [ ] P1 Depth on facades: recessed windows, sills, balconies, grilles and AC units as geometry near the line.
- [ ] P1 Ground floors: shopfronts, shutters, awnings, signboards in Bangla and English with invented names.
- [ ] P1 No bare stretches: fill footprints missing from the map data (second open dataset), then infill.
- [ ] P2 Roofs: parapets, water tanks, stair rooms, dishes, laundry, roof plants.
- [ ] P2 Less repetition. Done when no two neighbours on screen look identical.
- [ ] P2 Glass that reflects the sky and city.
- [ ] P2 Far buildings match the near ones in colour, with no visible swap.
- [ ] P2 Landmarks checked against photos, one by one (6 now).

## 4. Trees and greenery
- [ ] P1 Crowns made of leaf cards with soft, ragged outlines. Done when no tree reads as a faceted ball at 10 m.
- [ ] P1 Trunks and branches with bark texture and natural shapes.
- [ ] P2 Several shapes and sizes per species (mango, krishnachura, rain tree, coconut).
- [ ] P2 Trees shade the ground.
- [ ] P2 Smooth near-to-far transition.
- [ ] P3 Grass, shrubs, planters; light wind movement.

## 5. Vehicles and people
- [ ] P1 Real shapes: wheels, windows, lights, mirrors, for bus, car, CNG, cycle rickshaw, truck.
- [ ] P1 Textures: Dhaka bus paint and lettering, rickshaw art, CNG green.
- [ ] P1 Contact shadow under every vehicle.
- [ ] P2 Believable traffic: lanes, one-way streets, queues, stopping at junctions, no overlap.
- [ ] P2 Turning wheels, brake lights.
- [ ] P1 Platform people with human shapes and clothes; boarding and leaving at the doors.
- [ ] P2 Pedestrians on footpaths.

## 6. Viaduct, track and stations
- [ ] P2 Viaduct concrete with joints, drainage stains and segment lines; pier detail.
- [ ] P2 Track: ballast or slab detail, rail shine, signals, speed boards, distance markers.
- [ ] P1 Station exteriors: roof shape, stairs, lifts, concourse, street entrances.
- [ ] P1 Platform interiors: textured floor and walls, screen doors, signs, clocks, ads, benches.
- [ ] P2 Station lighting with shadow and AO.

## 7. Train and cab
- [ ] P2 Exterior wear, panel lines, roof equipment, underframe detail.
- [ ] P2 Cab materials: distinct plastic, metal and glass; soft shadows.
- [ ] P2 Working instruments, lamps and lever animation.
- [ ] P3 Windscreen dirt, reflections, rain and wipers.

## 8. Game feel
- [ ] P1 Motion blur at speed (off switch in Settings).
- [ ] P1 Camera motion: sway on curves, pitch on braking and accelerating, rail-joint shake.
- [ ] P1 Sense of speed: close trackside objects, slight field-of-view change, wind and rail sound rising.
- [ ] P1 **In-world braking indicator:** markers or a projected stop bar on the track showing where B5 must start and where you will stop.
- [ ] P1 **Perfect stop bonus:** tiers (Perfect, Great, Good), sound, on-screen flourish, streak multiplier.
- [ ] P2 Smoothness rating shown live (jerk), with passengers reacting.
- [ ] P2 Station arrival sequence: announcement, doors, crowd, departure chime.
- [ ] P2 Progression: stars per leg, best times, unlockable runs.
- [ ] P3 Events: signals, speed restrictions, weather.

## 9. UI
- [ ] P1 One visual identity: type, colour, icon set, spacing, motion.
- [ ] P1 Less clutter while driving: group or hide the nine top buttons; do not repeat cab instruments in the HUD.
- [ ] P1 Driving HUD: speed, limit, distance to stop and braking cue readable at a glance.
- [ ] P1 Title screen, route select and pause menu that look like a game.
- [ ] P1 Score and results screen with animation.
- [ ] P2 Short interactive tutorial.
- [ ] P2 Map styled to match.
- [ ] P3 Gamepad support.

## 10. Stability (check every round)
- [ ] P1 No pop-in within 300 m, no flicker, no shadow acne.
- [ ] P1 Frame time within budget on the target machine, with auto trains on.
- [ ] P2 Shadow-map console warning fixed.
- [ ] P2 Load time at most 6 s.

## Suggested round order
1. Section 0, then the vertical slice: one block with sections 1 to 5 at final quality.
2. Lighting across the line (it changes how every later asset looks).
3. Ground and roads.
4. Buildings.
5. Trees, vehicles, people.
6. Stations and train.
7. Game feel, then UI. These can run beside the art rounds, as they touch other files.
