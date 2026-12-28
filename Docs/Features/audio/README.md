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

Mix them in the Studio's Sound Mix panel (its random mix plays cross-faded pieces from random
places in each loop); its levels are in `src/sound/mix.json`.
