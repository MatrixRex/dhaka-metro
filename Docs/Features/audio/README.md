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

## Announcements (`public/audio/announce/`)

Calm female PA voice, cut from one generation and raised 20 dB.

- `next-station-is.ogg`: "Next station is"
- `station-uttara-north.ogg`: "Uttora Uttor" (উত্তরা উত্তর, Bangla pronunciation)
- `doors-open-left.ogg`: "Doors will open from left"
- `door-chime.ogg`: 3 s door chime (not level-matched to the voice)
