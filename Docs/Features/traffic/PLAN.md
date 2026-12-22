# Dhaka traffic: plan

Status (2026-12-22): stages 0-5 built and committed. `sim.ts` is now the rewritten engine (free steering, weight-based giving way, junction overseer, pier strips); the first engine is deleted. Extra junction flow rules (taking turns, not entering a full exit) were proposed and left out for now by the user. Baseline in BASELINE.md. Open: triangle count up (about +0.8M at Farmgate), one carriageway can sit empty after a police hold, traffic marks not yet authored, police models, polish. Figures under "What we have" are from earlier notes.

## Goal
Traffic that reads as Dhaka from the cab: no lane discipline, weaving, police at junctions, long jams trailing back. Convincing at a glance, cheap.

## Decisions (user)
- Every visible drivable road gets traffic (rank 0-3; rank 4 is footway). Bigger roads get more. Vehicles sometimes enter and leave narrow lanes.
- All junctions are police-controlled. Temporary debug lights stand in until police models exist.
- Buses stop to pick up passengers at big roundabouts and follow manually marked routes. Only some roads carry buses.
- Rickshaws and CNGs wait in stands near most roundabouts and crossings. Cars park at random places.
- Each roundabout/crossing is editable in the Studio: priority direction, bus stop sides, rickshaw/CNG stands.

## What we have
- `RoadEdge` gives centreline, carriageway widths, median and rank. Left-hand traffic is consistent.
- Missing: junction graph (arms, turns, stop lines), roundabout flag (dropped by the bake).
- `src/traffic.ts` uses 3.2 m lanes, has no junction logic and is not reproducible.
- Keep its renderer: `Fleet` (`src/vehiclegen/index.ts`), 9 vehicle types.
- Vehicle LOD range is 232 m today; LOD2 is 1.0-2.6k triangles.
- Budget: worst view is at 298/300 draws, 2.25M/2.5M triangles.

## Traffic map (Studio-authored data)
`src/traffic/map.json`, saved from the Studio. Keyed by world position (x, z), not edge or junction ids, so a road re-bake keeps the marks. Unmarked places use automatic defaults.

| Item | Marked as | Default |
|---|---|---|
| Junction priority | one or two arms: held less often and for less time | wider road favoured |
| Bus stop | arm + side of a junction, or a point on a road | none |
| Rickshaw/CNG stand | arm + side of a junction | on most junctions, seeded |
| Bus route | chain of road segments (pick start and end, path fills in) | until any route exists, rank 0 roads |

Random kerbside parking is automatic (seeded, rank 1-3), not marked.

## Design
Pure modules in `src/traffic/` (no three.js):
- `graph.ts`: two directed links per edge (rank 0-3); distance `s` plus free sideways `u`; narrow undivided roads shared by both directions.
- `control.ts`: police phases (irregular, sloppy after stop, priority-weighted), demand by rank and hour, queue length, all as functions of time. No saved jam state; spillback up to 3 links.
- `sim.ts`: follow the vehicle ahead, pick sideways gaps, motorbikes filter forward, staggered start, nosing in at minor junctions, bus stop dwell, parked and waiting vehicles as obstacles, pull in/out of stands and lanes. An overseer clears junctions that stay stuck.

## Far traffic
No separate crowd tier for now. Use `Fleet` LODs, raise the vehicle pool and range, and measure. Instance count adds no draws but does add triangles and CPU. Add a very simple far mesh only if long jams do not fit the budget.

## Stages
0. Baseline `window.metroPerf()` at s 6900, 12930, 15380, day and night.
1. `graph.ts` + tests.
2. Studio traffic map editor (now the 2D marks editor of World 3D, `tools/studio/world3d/traffic-editor.ts`): top-down roads, click a junction or road to mark, save `map.json`. The user can start marking here.
3. `control.ts` + tests.
4. `sim.ts` + tests; live preview in the Studio with queue overlay (now World 3D's Traffic folder, on the game's own traffic).
5. Game integration (`src/traffic/index.ts`, pier islands from `src/roads/game.ts`); keep `src/traffic.ts` for `?roads=old`.
6. Performance pass: pool size, range, far mesh if needed.
7. Traffic police models replace debug lights (3D generation questions first).
8. Polish: brake lights, horns, a few wrong-way rickshaws.

Checks each stage: `npx tsc --noEmit`, `npm test`, `npx vite build`, no `tweakpane` in `dist`.
