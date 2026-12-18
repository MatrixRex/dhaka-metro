# Dhaka Metro · MRT Line 6

A PC browser driving game. Open **Dhaka Metro.html** in Chrome or Edge to play locally. It embeds the same code, fonts, sky and PBR maps as the static web build.

## Driving

You enter the southbound service in motion, 500 m beyond Uttara North. The two passenger stops are Uttara Center and Uttara South. Both require a full stop within six metres of the marker. Open the doors, wait for boarding, then close them. If you overshoot, stop, select reverse, move back slowly and stop again. Restore forward before departure.

**Practice** gives a countdown to B5. Press B when prompted and keep the controller at B5. Practice trims the brake effort near the marker. **Timetable** removes the brake guidance and trim. You have 54 seconds to reach Center and 112 seconds from door closure to reach South. Score up to 100 points per stop, with 40 for the marker, 35 for timing and 25 for comfort. There is a three-second timing allowance. Overspeed, B6/B7, emergency braking and missing the stop all cost points.

| Key | Action |
|---|---|
| A / D | Move the combined controller toward power / braking |
| F / B / Space | Coast / service brake B5 / emergency |
| W / S | Step the reverser toward forward / reverse while stationary |
| T / H | Toggle doors / hold horn |
| 1 / 2 / 3 / 4 | Exterior / driver / roof / passenger |
| C | Cycle cameras |
| Mouse drag | Orbit outside or look around inside |
| Mouse wheel | Exterior zoom |
| M | Map of the line |
| O | Automatic trains, both directions |
| V | Free camera for inspection (WASD, Q/E, Shift, wheel) |
| F2 | Toggle interface |
| Esc / ? | Pause / controls |

The sun follows Dhaka's sky in late April or August, rising about 05:42 and setting about 18:18. A day takes 24 minutes while you drive. Settings has the start hour (15:30 by default) and the speed: freeze, 1×, 4× or 15×. Restarting a run returns to the start hour. The address can override both without saving: `?hour=21.5&timespeed=0` (speed 0 to 600).

## Static deployment

Upload the **contents of dist** to the root or a subdirectory of an HTTPS static host. The supplied **Dhaka Metro Web.zip** contains these files with index.html at the archive root, also suitable for itch.io HTML5 uploads. The game uses relative paths and has no backend. The standalone HTML can also be hosted by itself.

The game renders with Three.js WebGL 2 and requests high performance, including on a local Wi-Fi HTTP link. Check Settings to see the available adapter details. Windows and the browser choose the adapter. Auto adjusts rendering resolution, fog range and probe cadence. Choose Low, Balanced or High for manual control.

## Development

Use Node 22.13+ and npm. Run `npm ci`, `npm run dev`, `npm test` and `npm run build`. The build writes dist and Dhaka Metro.html. The browser smoke test `node tests/browser.mjs` needs locally installed Chrome and writes preview stills to Docs/Features/drive/previews. Run `node tests/camera.mjs` to measure frame gaps around camera changes in the offline build. Pass a hosted URL as its first argument to measure the web build. After changing train geometry, interior materials or probe positions (day and night interior atlases), run `npm run bake` with Chrome installed before rebuilding. The longer practice playthrough is `node tests/drive-check.mjs`.

How each system works: [Docs/Systems](Docs/Systems/README.md).

## Scope and credits

The city is built in the browser on mapped OpenStreetMap footprints, roads and trees, with generated buildings, trees and road vehicles; facades, heights and species are inventions, not surveys. The track is an approximation. The train, cab and station architecture are original geometry informed by public references. Timings, braking assistance, controls, 80 km/h speed limit and scoring are game design choices. Platform figures are static. Two exterior cubemaps refresh one face at a time as the train moves, so fast movement can reveal lag. The cab and passenger reflections come from two cubemaps baked from the actual train model. Reflected doors and instruments retain their baked state while the visible models animate. See Docs/Features/drive/refs/SOURCES.md for source links and public/licenses for distributed asset licenses.

