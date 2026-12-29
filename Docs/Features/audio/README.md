# Audio

Generated 2026-12-28 with the sound tool in Codex (`codex_apps/sound.generate_audio`).
Clips carry a SynthID watermark. Nothing here is wired into the game yet.

Game files are in `public/audio/` (OGG Vorbis), lossless copies in `source/` (FLAC).

## Crowd loops (`public/audio/crowd/`)

27 s each. The last 3 s of the 30 s generation is crossfaded into the first 3 s.

| File | Crowd | Loudness |
|---|---|---|
| `crowd-low.ogg` | about 10 people, off-peak | -28 LUFS |
| `crowd-mid.ogg` | about 60 people, daytime | -23 LUFS |
| `crowd-heavy.ogg` | several hundred, rush hour | -18 LUFS |

Prompt: crowd only, inside an elevated metro station in Dhaka with soft hall reverb
(voices, footsteps, clothing and bags). No trains, traffic, bells, beeps, gates,
announcements, music or clear words. Steady from start to end.

## Street loops (`public/audio/street/`)

27 s, same crossfade. A Dhaka street from beside the road: `street-low` (-28 LUFS),
`street-mid` (-23 LUFS) and `street-heavy` (-18 LUFS, rush-hour jam with horns and hawkers).

## Environment loops (`public/audio/environment/`)

27 s. `wind` (-30 LUFS), `birds` (-30 LUFS, crows, mynas, sparrows, kite) and
`night` (-32 LUFS, crickets and frogs).

## Train (`public/audio/train/`)

`motor-*` and `rumble-*` are 6 s loops at 22, 35 and 50 km/h, made by `tools/audio/train-loops.py`
from a phone video of Dhaka Metro (https://www.youtube.com/watch?v=pbb-Nx7X5uI): the recording's
low rumble spectrum plus its motor tones, none of its audio.
Each motor loop is four motors at slightly different pitches, each drifting and shaking on its own. All speeds are equally loud. `main-*`
is the first motor layer, made heavier: the motor tones with an octave under them and a low growl.
`surge`
(4:44, the "TOUU") and `screech` (4:26) are loops made the same way, and `startup` is one clip
(`tools/audio/train-layers.py`). `aircon`, `door-open` and `door-close` are generated. The horn comes
from the synth in `src/audio.ts`.

The power level drives the panel as in the game (arrow keys or the slider), and the speed follows.

- From power: one motor layer per level, stacking (1, 2 and 3 are the motor loops at 1, 1.5 and 2
  times their pitch, 4 is the "TOUU"). Braking stacks the same way with a heavy growl under it.
  At power 0 while moving (cruise) the first layer and a little of the
  second keep running; standing, the first keeps a quiet hum. Layers blend over about 2 seconds.
- From speed: the motors' pitch (gliding up from a low hum at standstill), the `rumble` loops, and rolling noise, rattle and wind made in
  `sound-train.ts`. Also from speed: the generated `bogie` and `rattle` loops, a low rise and fall, and the pantograph
  scraping the wire.
  The wind past the train is `wind-air` with random pieces of `wind-buffet` over it, more of them at
  speed. Each overhead-wire mast (every 28 m) whooshes (`whoosh-1..4`, generated) as it passes, heard
  only within 7 m of the mast and never across the train.
  The rumble loops grow as the camera nears the deck or piers, and the pantograph is heard only
  within 18 m of it.
- Rail joints every 25 m: a thud and clack as each of the 24 wheelsets crosses, louder with speed,
  and louder for the wheels near the camera.
- Inside the car, each sound is its outside level times its `inside.*` value in `mix.json`, and two
  low-pass cutoffs muffle the train's own sounds and the outside world.
- Emergency brake: the screech, for as long as it is on.
- Always: `aircon` and the machinery hum (100, 200 and 400 Hz over fan noise), and each roof fan from right beside it.

The metal sounds were generated with Codex's sound tool (originals in `source/`):
`rattle` (loose fittings) and `bogie` (bogie frame, couplers and steel body), loops at -22 LUFS whose
blows are also replayed singly, faster with speed; `joint-1` to `joint-4`, a heavy thud with a
sharper clack over it. `wind-air` and `wind-buffet` are GPT Astra's (originals `source/wind-*.flac`).

## Where it is heard from

The panel stands the game's train on a plain viaduct and mixes by the camera (`sound-space.ts`):
wheels and motors louder near a bogie, air conditioning louder above the roof, a fan's noise only
beside it, the viaduct's rumble from below. Inside the car there is no wind, and the motors and the
world outside are muffled.

Mix them in the Studio's Sound Mix panel (its random mix plays cross-faded pieces from random
places in each loop); its levels are in `src/sound/mix.json`.

## Announcements

The game speaks each group of announcements in Bangla and then in English, through a small speaker effect
(`src/sound/announcer.ts`; its tone and
reverb are `speaker.wav`, matched to a real train's announcements by `tools/audio/speaker.py`): clear from the cab and saloon views, faint and muffled from outside.
`src/sound/lines.ts` holds what is said and when:

| Moment | Said together |
|---|---|
| Just after leaving a station | the train is bound for the last station; the next station |
| 350 m before a stop | the station's name; the doors will open on the left (every platform is a side platform); mind the gap; at the last station, thank you at the end |
| Doors fully open, before they close | stand clear (not at the last station) |

`python tools/audio/announcements.py` builds `public/audio/announce/` from the clips in
`source/announcements/` (`bn`, `en`, and `shared` station names used by both). Level: `announce` in
`src/sound/mix.json`. Try any line from Sound Mix, under **Announcements**.

## Doors and departure

Built by `tools/audio/doors.py` from `Docs/Features/audio/source/doors/`: clean tones at the
pitches and times of a recording inside a train, generated takes of the doors' slide and air, and
the thump cut from the recording. The game plays them from `src/sound/clips.ts`.

| Clip | What is heard | When |
| --- | --- | --- |
| `train/platform-open.ogg` | two beeps, from the platform's doors | the doors are asked to open |
| `train/door-open.ogg` | air let out, the slide with a warble, then four notes | with it |
| `train/platform-close.ogg` | four short beeps, from the platform's doors | the doors are asked to close |
| `train/door-close.ogg` | the slide, the thump and the seals pulling tight | with it |
| `train/departure-thump.ogg` | a low two-part "tuum" | inside the train only, once each time it pulls away from a stand, at the thump speed (`mix.json`, 22 km/h) |

The doors beep for 1.3 s and slide open in 3.7 s; closing is 0.9 s and 1.5 s. A stop lasts 9 s once
they are open, so that the warning to stand clear fits after the four notes. These times are in
`src/sim.ts`, and `doors.py` builds the clips to them.

Inside the train the platform beeps are faint and dull while the doors are shut, and clear once they
are open. In the Studio, open doors also let the station, street and environment into the car
(`inside.doorsOpen`).

