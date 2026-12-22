# Traffic Avoidance Plan (No Vehicle Collisions, Stay On Road)

> History: this describes the first engine, deleted on 2026-12-22. For the current one see [vehicles and traffic](../../Systems/vehicles-and-traffic.md).

## Why vehicles currently overlap or leave the road

### Vehicle-into-vehicle overlaps
1. **1D `(s, u)` checks vs. 2D rotated footprint:** `room()`, `blockedSide()`, `clear()`, and `stripClear()` in `src/traffic/sim.ts` test axis-aligned boxes in each link's local frame, while `place()` rotates the mesh (heading jitter up to `±0.07 rad`, trailing rear-axle turn, slewed curves). On bends and diagonal moves the real oriented box (OBB) is wider than `(hl, hw)`.
2. **Junction box ghosting bypasses:** `boxRoom()` in `src/traffic/sim.ts` skips stopped vehicles after `blocked > v.patience` and lets the lower-`id` vehicle pass straight through a conflicting vehicle after `patience`. It also only checks a narrow strip straight ahead (`f > 0 && f <= 20`), ignoring rear-corner swing during turns and vehicles overhanging from adjacent arms.
3. **Swept gaps & cap drops:** `blockedSide()` checks only the sideways move at constant `s` instead of the swept diagonal `(s, u0) -> (s + ds, u1)`. `gather()` caps neighbours at `MAXN = 96` (silently dropping extra vehicles in dense jams) and does not check cross-link overlaps near wide mouths or merges.
4. **No post-move 2D safety check:** After `place()` computes the true world `(x, z, heading)`, nothing verifies that two OBBs do not intersect.

### Going outside the road
1. **Single-point boundary clamp:** `limits()` clamps `v.u` only at `v.s`, ignoring vehicle length `[s - hl, s + hl]`. On curves and easing road widths (`widthsAt`), front/rear corners swing onto footpaths or medians.
2. **Nominal move-path bending:** `keepOnRoad()` in `src/traffic/graph.ts` bends each junction `Move.path` once using a fixed `CLEAR = 1.1 m` and nominal `uIn -> uOut`, not the actual vehicle width (`hw`) or the `uOut` chosen by `exitOffset()`. Large vehicles (buses, trucks) cut corners across medians and kerbs.
3. **Slew cutting corners:** `place()` slews toward `(x + tz*u, z - tx*u)` at `v.speed * 1.5 * dt`; around sharp bends the vehicle lags behind the curve and cuts across the inside kerb/median.
4. **Forced straddling on narrow roads:** When `lo > hi`, `limits()` collapses both to `(lo + hi) / 2`, letting wide vehicles clip both edges instead of holding them out.
5. **Unchecked exit blend:** `cross()` -> `place()` rigidly blends link-end offsets (`pb - p[0]`, `pc - p[n]`) without checking the drivable ground polygon (`groundOf`) or pier islands.

---

## Phased Plan

### Phase 1 — Hard road bounds (zero off-road corners)
- **Full-length link limits:** In `limits(link, s, hw, parking, hl)`, sample `inner` and `outer` at `s - hl`, `s`, and `s + hl`, take `max(lo)` / `min(hi)`, and add a curve-sagitta inset (`~hl² / (2 * R)`) from the segment turn angle so front/rear corners stay inside asphalt.
- **No forced straddling:** Enforce `canEnter(L, hw)` on **all** links (not just `shared`) when `outer - inner < hw * 2 + 0.2`. Keep buses/trucks out of narrow side links via `moveWeight` and `freeSpot`.
- **Width-aware junction paths & ground query:** Expose a fast read-only `isOnDrivable(x, z, radius)` query on `TrafficGraph` (reusing `groundOf` + pier islands in `src/traffic/graph.ts`). Clamp `uIn` / `uOut` per vehicle width and replace rigid endpoint offset blending in `place()` with a tangent-matched curve so vehicles never cut across medians or kerbs.
- **Bounded slew:** Clamp the perpendicular distance from the rendered `(x, z)` back to the legal road band after slewing, instead of allowing unbounded lag across bends.

### Phase 2 — Real 2D OBB avoidance & spatial grid (zero overlaps)
- **Shared uniform spatial grid:** Add a zero-allocation flat-array 2D hash grid (`12 m` cells) rebuilt once per `step()` with every alive vehicle's world OBB `(x, z, heading, hl, hw)` and fixed pier islands.
- **2D SAT + swept check helper:** Add `obbOverlap(a, b, pad)` (4-axis Separating Axis Theorem) and `sweptClear(v, nextX, nextZ, nextHeading)` querying only the grid cells the vehicle touches.
- **Unify link, pull-out, and junction checks:**
  - Keep fast `(s, u)` planning (`seek()`) for Dhaka weaving, then validate the proposed world step `(dx, dz, dHeading)` against the spatial grid before committing it.
  - Remove the `MAXN = 96` silent drop (sort/prioritize nearest vehicles or expand dynamically).
  - Delete the ghosting bypasses in `boxRoom()` (`blocked > v.patience` skip and `v.id < o.id` skip).
  - Check turning rear/front corner clearance in `cross()`, plus vehicles overhanging from adjacent arms.

### Phase 3 — Junction anti-gridlock & invariant guard
- **Exit-first reservation:** Never commit a vehicle into a junction unless its exit path has actual 2D clearance past the mouth (prevents gridlocking the centre box).
- **Conflict-point occupancy (built 2026-12-21, see status below):** Replace whole-move boolean `held` with per-conflict-zone occupancy so non-overlapping moves flow smoothly while crossing paths genuinely yield.
- **Step backtracking guard:** When a proposed step hits a 2D OBB or leaves `isOnDrivable()`, run 4 binary-search iterations on `alpha ∈ [0, 1]` to stop right before contact and set `v.braking = true`. Only runs when a conflict is detected (~0 ms overhead in free flow).
- **Deadlock recovery without ghosting:** If two vehicles mutually wait past a long timeout (e.g. `patience * 6`), yield priority via a single deterministic tie-break (the vehicle with clear reverse/escape margin pauses; otherwise despawn only if far from camera and occluded).
- **Verification & Studio debug overlay:**
  - Promote `overlaps()` and add an `offRoad()` corner check into a shared test invariant helper in `src/traffic/sim.test.ts` covering curves, crossroads, roundabouts, narrow shared lanes, stands, and peak jams.
  - Add an optional Studio overlay toggle in `tools/studio/world3d/traffic-overlay.ts` drawing vehicle OBBs and road-edge contacts in red.

---

## Performance target
Current `src/traffic/sim.test.ts` baseline: `0.220 ms/step` at `pool = 300` (`0.445 ms/step` at `pool = 500`).
Target after Phases 1–3: stay under `1.0 ms/step` at `pool = 300` by keeping the spatial grid flat/allocation-free and running SAT backtracking only on candidate collisions.

## Open decisions before implementing
1. **Extreme deadlock fallback:** In heavy Dhaka jams, should mutually locked vehicles stay stopped until police clear the box (and only despawn if far/unseen), or keep the current in-view stuck despawn timeout (`STUCK_LIMIT = 60 s`)?
2. **Narrow side roads:** Should buses and trucks be strictly blocked from any road narrower than `W + 0.4 m` even if a map mark or route passes through it?

## Status: conflict-point give-way (2026-12-21)
Problem: after Phase 1-2, the strict whole-move lock in `tryCommit()` (block while any conflicting vehicle is under 80% of its path) made opposing green streams at Mirpur 10 take turns one vehicle at a time (about 0.2 vehicles/s per arm on green).

Built in `src/traffic/sim.ts`:
- The whole-move lock is gone. Vehicles commit on green and give way inside the box at the conflict points themselves (`giveWay()`), so streams interleave and drivers wait mid-box. Intersections should look chaotic, not orderly.
- Participants are vehicles inside the box plus those committed at the stop line (`gatherParts()`). Each samples its remaining path every 1 m on a grid fixed to the path (`sampleAhead()`).
- Right of way is the commit order, which keeps waits acyclic. Exceptions: a vehicle already in the conflict point goes, and a vehicle that cannot stop goes when the other can. Conflict width depends on the crossing angle. Same-exit merges and same-arm vehicles bound for the same exit fall in behind.
- `pathRoom()` probes along the vehicle's own curved path in the box, instead of `boxRoom()`'s straight line down the heading, which caught vehicles waiting beside a turn.

Mirpur 10 at 09:00, 10 minutes, headless: 345 crossings (was 220), 20-38 departures per long green (was 10-24), no green phase without departures, 0 overlaps, longest crossing 39 s. `sim.test.ts`: 21/21 pass, 0.596 ms/step at pool 300.
