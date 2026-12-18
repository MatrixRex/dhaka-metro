# Lighting and shadows: requirements

From the user, 2026-12-18. Priority: **get the visuals right first**; optimise afterwards.

## Lights
- Real headlights on the trains, and real lights at stations.
- Fake (glow) lights for road traffic and street lamps.
- How many real lights to run is open. Auto quality should pick per machine.

## Shadows
- The sun light always casts shadows. Resolution and softness scale with the machine.
- Train light shadows and station light shadows can be switched on or off per machine.
- Buildings cast shadows through simpler proxy meshes.
- Planned shadow distances (90 / 180 / 300 m, Low / Balanced / High) are accepted for now; check by eye later.

## Ambient occlusion
- Wanted. Research what is available; GTAO preferred.
- Decided 2026-12-18 after the research: use N8AO. Add it after the building integration.

## Post-processing
- Wanted: motion blur, bloom, tone mapping and similar. Research first (2026-12-18).
- Motion blur: racing-game style. Train and cab stay sharp, the surroundings blur, stronger with speed.
- Bloom: on any bright surface, not only lamps.
- Glare and streaks on the sun, headlights and lamps: wanted; faked (sprites) is fine.
- Auto exposure: wanted for indoor/outdoor areas, skipped for now.

## Light plan decisions (accepted 2026-12-18)
- Headlight shadows on High only. Station lights off by day. Station shadows from Balanced up.
- Street lamps: warm white on main roads, orange sodium on side roads, none on the metro track.
- Lamp posts every 35 m on main roads and 45 m on secondary roads, one kerb.
- Real lights per level: headlights 1 / 2 / 2, station lights 0 / 4 / 6 (Low / Balanced / High). Count fixed at load.
- Build after the buildings and post-processing are merged. Full plan: T3 thread "Plan train, station, street lights" (2026-12-18).

## Load time
- This is a game, not a web page: a bit of loading is acceptable. Do not trade visuals to meet the old 6 s target.

## Later
- Auto mode tuning (light counts, light shadows, sun shadow resolution and softness).

## Not yet decided
- The research suggested a fixed number of extra shadow lights per quality level for the cascades.
