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

`motor-*`, `growl-*` and `rumble-*` are 6 s loops at 22, 35 and 50 km/h, made by `tools/audio/train-loops.py`
from a phone video of Dhaka Metro (https://www.youtube.com/watch?v=pbb-Nx7X5uI): the recording's
low rumble spectrum plus its motor tones, none of its audio.
Each motor loop is four motors at slightly different pitches, each drifting and shaking on its own. All speeds are equally loud. `growl-*`
makes the first motor layer heavier, on its own mixer channel (Motor growl): an octave under the motor
tones and a low growl. It plays with that layer, at its pitch.
`surge`
(4:44, the "TOUU") and `screech` (4:26) are loops made the same way, and `startup` is one clip
(`tools/audio/train-layers.py`). `aircon`, `door-open` and `door-close` are generated. The horn comes
from the synth in `src/audio.ts`.

The power level drives the panel as in the game (arrow keys or the slider), and the speed follows.

- From power: one motor layer per level, stacking (1, 2 and 3 are the motor loops at 1, 1.5 and 2
  times their pitch, 4 is the "TOUU"). Braking stacks the same way with a heavy growl under it.
  At power 0 while moving (cruise) the first layer and a little of the
  second keep running; standing, the first keeps a quiet hum. Layers blend over about 2 seconds.
- From speed: the motors' pitch (gliding up from a low hum at standstill), the `rumble` loops, the `wheels` loop (steel wheels on rail, a
  generated take cut by `tools/audio/wheels.py`), and rattle and wind made in `sound-train.ts`. Also from speed: the generated `bogie` and `rattle` loops, a low rise and fall, and the pantograph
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


## City soundscape

Street sound that has a place in the world, so that it moves past the train and turns with the
camera. Try it in the Studio's **Soundscape** panel: a 2.4 km loop with a station, roads and two
junctions, a building site, a lake, empty land and built-up streets, heard from a train that stops at
the station. **It is not wired into the game yet.**

It is three things mixed, so that it does not repeat:

- **Layers**: long pre-mixed takes, played as overlapping pieces 8-16 s long with a 3 s crossfade,
  each from a random take, place and speed, two such runs to a layer from two directions. `street`,
  `people` and `quiet` surround the listener, as loud as the area calls for; `junction` sits at each
  junction; a crowd stands on each platform; birds and wind join the quiet layer.
- **Vehicles** (`src/sound/traffic.ts`): at most 10 heard, of 14 driving the roads round the
  listener. Trucks, buses, cars, bikes, CNGs and rickshaws come from out of earshot, keep left, slow
  and queue at junctions' lights, and have an engine loop, tyre noise and a Doppler shift. Horns
  come only from the motor vehicles, more often in a queue; rickshaws have only their tyre noise.
- **Scattered one-offs** (`src/sound/soundscape.ts`): crows, birds and dogs, and construction at the
  building sites only, in bursts with long pauses.

`src/sound/horns.ts` makes each horn as it is needed (a single, double, triple or long
blast on the vehicle's own notes), or cuts a recording to a random length and speed.
`src/sound/ambience.ts` plays it all, and loads a kind of recording when it is first needed.
`soundscape.ts`, `traffic.ts` and the horn patterns have no Web Audio and are unit tested.

### Mixing desk

Everything, in the game and the Studio, reaches the speakers through one normaliser (`src/sound/master.ts`, `normaliser` in `mix.json`): a 40 Hz low cut and a limiter holding peaks under -1 dBFS, plus a gentle leveller that is off unless switched on; the mixer panel switches the normaliser and the leveller.

The Soundscape page has a mixer docked under the view. Every sound on it goes through a channel
(`src/sound/channels.ts`) of `src/sound/mixer.ts`, a desk with no DOM that the game can use too:
channel faders in dB and mutes, group faders and mutes, a master fader, and the output's **stereo
width** (0 is mono; the default is 0.35, since the full width puts near sounds almost wholly in one
ear) and **balance**. Solo is for the session only. The rest is `mixer` in `src/sound/mix.json`,
saved with Ctrl+S. It is a trim on top of the levels in the Inspector, which still apply.

- The **Files** tab lists every sound the page can play, by channel, the recordings and the ones made in code, each with a button that plays it by itself (past distance, faders, mute and solo, but through the normaliser). Those sounding in the mix now are green, and each strip names its own; the strip's **♪** button jumps to its files.
- Strips light up while their channel makes a sound; **playing only** hides the rest.
- Double-click a fader for 0 dB; Shift-drag for fine steps.
- Balls in the view mark where sounds come from, in their group's colour, and swell with their level.
  Click a channel's name to pick its balls out.
- The train announces its stops here, through the `announce` channel.
- **Inside the train** (mixer tab, `interior` in `mix.json`): a volume, muffle and open-door lift for each group, on top of the other inside settings; neutral until changed. **Station reverb** (tab, `stationReverb`): train, door and station groups echo when the listener is in a station's box (drawn with the "station" gizmo; `src/sound/station-reverb.ts`). The game applies both to the groups it plays. **preview inside** hears it all as from a seat.

### Recordings

Under `public/audio/city/`, listed in `index.json`; a missing one is left out without complaint.

| Files | What |
| --- | --- |
| `beds/<junction, street, people, quiet>-<n>.ogg` | 30 s takes, any number of each, all -24 LUFS |
| `engines/<truck, bus, car, bike, cng>.ogg` | 14 s seamless loops, -23 LUFS |
| `<car, bus, bike, crow, bird, build, dog>-<n>.ogg` | one-offs |

`python tools/audio/city.py <takes folder>` makes the beds and engines from `<name>/take.wav`, keeps
the takes as FLAC in `source/city/`, and rewrites `index.json`. With no folder it only rewrites the
list, after files are added or removed.

### Putting it in the game

```ts
const ambience = createAmbience(ctx, output, {
  junctions, // { x, z, size }: size 0..1, how busy
  stations,  // { x, z, dirX, dirZ, length, y? }: middle of each, track direction, platform height
  roads,     // { pts: [x, z, x, z, ...], traffic }: middle lines; traffic 0..1
  sites,     // { x, z }: buildings under construction
  water,     // flat rings [x, z, x, z, ...]
  open,      // flat rings of empty land
})
// every frame; it does its work about twenty times a second
ambience.update({ x, y, z, fx, fz, inside, doors }, getConfig('soundMix').ambience)
ambience.dispose()
```

World metres; `fx, fz` is where the listener faces. All lists must be in the same coordinates as the
listener, and are read once, when it is made.

For a listener **inside the train** the game should pass `inside: true` and `doors` (0 shut to 1
open), and nothing else: the player muffles the city itself, so do not add the Sound Mix page's
`inside.outsideMuffle` and `inside.street`, which leave almost nothing. The levels are in
`ambience` in `src/sound/mix.json`:

| Setting | Value | What it does |
| --- | --- | --- |
| `insideLevel`, `insideMuffle` | 0.35, 1200 Hz | the layers, creatures and light vehicles |
| `insideLoud`, `insideLoudMuffle` | 0.55, 2500 Hz | horns, trucks and buses, which come through better |

As the doors open (`inside.doorsOpen`) the city comes back towards its outside level. At the test
page's busy junction, with the train standing, the city alone is 10 dB quieter from the seat than
with these set to let everything through.

The train's own sounds in the panel are the Sound Mix panel's (`tools/studio/adapters/soundscape-train.ts`);
the game has its own and takes nothing from there.

### What it costs

Measured with `node tools/audio/bench-ambience.mjs <dev server>` (headless Chrome, this Windows PC):

| | |
| --- | --- |
| Scheduler, one update (20 a second), city of 120 junctions, 201 roads and 160 areas | 0.12 ms on average, 4 ms at worst |
| Audio thread at worst: 14 layer chains, 10 vehicles, 5 horns at once, inside for half | 6.3% of real time |
| The panel's train sounds, for comparison | 3.8% |
| Decoded, everything loaded (mono) | 94 MB: beds 54, engines 13, the rest 27 |

Listener and panner positions must be set, not eased: with `setTargetAtTime` on them an earlier
version took six times as long. Moving a vehicle in 20 steps a second leaves clicks at -59 dB of full
scale. Phones and Firefox are not measured.

## Calls to prayer (azan)

The five daily calls sound from mosques beside the line, **in the game** and on the Soundscape page.

- **Times** (`src/sound/azan.ts`) come from the game's own sun, the way Bangladesh computes them: Fajr
  and Isha with the sun 18° down, Dhuhr just after noon, Asr Hanafi, Maghrib at sunset. That is about
  04:20, 12:05, 16:32, 18:21 and 19:40. A call comes when the clock runs past its time; setting the
  clock skips it and stops what was being said, and a frozen clock calls nothing. Pausing the game
  pauses the calls.
- **Mosques** (`src/sound/mosques.json`, from `node --experimental-strip-types tools/audio/mosques.mjs`):
  78 real ones from OpenStreetMap within 600 m of the line, at least 250 m apart, with Baitul Mukarram
  calling from its two minarets. Each starts up to 20 s after the first, with its own one of two
  voices; at Fajr all use the Fajr recording. A mosque still calling takes the next call after it
  (at 1× Maghrib to Isha is only 80 s). Few are mapped around Uttara, so it is nearly silent there.
- **Sound** (`src/sound/azan-player.ts`): the four nearest, quieter and duller with distance, with a
  little echo, never more than the desk's stereo width to a side, muffled inside the train. Levels are
  `azan` in `src/sound/mix.json`; the desk's Azan strips trim them in the game too.
- **Recordings** (`public/audio/azan/`, built by `python tools/audio/azan.py`): credits in its
  `CREDITS.md`. The Fajr one is CC BY 3.0, so its credit must stay (also shown in Settings, About).

To hear it in the game, start the clock just before a time (Settings, Time of day, 16:30, or
`?hour=16.5`) near the middle or south of the line. In the Studio's Soundscape panel use **Play azan
now** or **Play Fajr azan now**.

