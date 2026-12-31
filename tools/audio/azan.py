"""The calls to prayer, from real recordings.

    python tools/audio/azan.py

Docs/Features/audio/source/azan/ holds the recordings (public/audio/azan/CREDITS.md says whose).
Each becomes public/audio/azan/<name>.ogg: mono, at a loudspeaker's sample rate, equally loud, with
a gentle fade at each end. The call itself is never cut, looped, reordered, stretched or retuned;
only what comes before and after it in the Fajr recording is left off. The lengths are written to
src/sound/azan-clips.json. Needs ffmpeg and numpy.
"""
import json
import re
import subprocess
from pathlib import Path

import numpy as np

repo = Path(__file__).resolve().parents[2]
source = repo / 'Docs/Features/audio/source/azan'
out = repo / 'public/audio/azan'
RATE = 22050
# Integrated loudness, LUFS.
LOUDNESS = -18
FADE_OUT = 0.8
# name, recording, seconds to keep (the whole of it if None), fade in. The first moments of
# `beautiful` hold a faint click before the voice; the Fajr recording starts with throat clearing and
# goes on after the call into a supplication, which is not part of it.
CLIPS = [
    ('azeez', 'azeez.mp3', None, 0.5),
    ('beautiful', 'beautiful.ogg', None, 0.7),
    ('fajr', 'malmo-fajr.opus', (4.6, 236.8), 0.3),
]


def ffmpeg(*args, samples=None):
    data = None if samples is None else samples.astype(np.float32).tobytes()
    return subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-y', *args], input=data, capture_output=True, check=True)


def loudness(x):
    log = ffmpeg('-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-af', 'ebur128', '-f', 'null', '-', samples=x).stderr.decode()
    return float(re.findall(r'I:\s*(-?[\d.]+) LUFS', log)[-1])


out.mkdir(parents=True, exist_ok=True)
lengths = {}
for name, file, keep, fade_in in CLIPS:
    raw = ffmpeg('-i', str(source / file), '-vn', '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-').stdout
    x = np.frombuffer(raw, np.float32).astype(np.float64)
    if keep:
        x = x[int(keep[0] * RATE):int(keep[1] * RATE)]
    x = x * 10 ** ((LOUDNESS - loudness(x)) / 20)
    # The few peaks over 0.7 are rounded off, so that nothing clips.
    over = np.abs(x) > 0.7
    x[over] = np.sign(x[over]) * (0.7 + 0.25 * np.tanh((np.abs(x[over]) - 0.7) / 0.25))
    for seconds, ramp in ((fade_in, x), (FADE_OUT, x[::-1])):
        n = int(seconds * RATE)
        ramp[:n] *= np.sin(np.linspace(0, np.pi / 2, n)) ** 2
    ffmpeg('-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libvorbis', '-q:a', '3', str(out / f'{name}.ogg'), samples=x)
    lengths[name] = round(len(x) / RATE, 2)
    print(f'{name}: {lengths[name]} s, {loudness(x):.1f} LUFS, peak {np.abs(x).max():.2f}, {over.sum()} samples rounded off')
(repo / 'src/sound/azan-clips.json').write_text(json.dumps(lengths) + '\n', newline='\n')
