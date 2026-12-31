"""The city soundscape's long recordings, from 30 s mono takes.

    python tools/audio/city.py <takes folder>

The folder holds <name>/take.wav. Names like junction-1, street-2, people-1 and quiet-1 become
public/audio/city/beds/<name>.ogg, any number of each; truck, bus, car, bike and cng become the
seamless loops public/audio/city/engines/<name>.ogg. All of a sort are made equally loud. The takes
are kept as FLAC in Docs/Features/audio/source/city/, and public/audio/city/index.json is rewritten to
list every recording there, which is how the player knows what exists. With no folder, only the list
is rewritten. Needs ffmpeg, numpy and scipy.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

repo = Path(__file__).resolve().parents[2]
out = repo / 'public/audio/city'
keep = repo / 'Docs/Features/audio/source/city'
BEDS = re.compile(r'(junction|street|people|quiet)-\d+')
ENGINES = ['truck', 'bus', 'car', 'bike', 'cng']
# Integrated loudness, LUFS.
BED_LOUDNESS = -24
ENGINE_LOUDNESS = -23
ENGINE_SECONDS = 14
# Moments that jump out of a bed, turned down: (from, to, dB), in seconds of the finished file.
SOFTEN = {
    'street-2': [(0.2, 0.75, -16)],  # a shout
    'people-1': [(9.45, 10.0, -16)],  # a bicycle bell
}


def ffmpeg(*args, samples=None):
    data = None if samples is None else samples.astype(np.float32).tobytes()
    return subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-y', *args], input=data, capture_output=True, check=True).stderr.decode()


def loudness(x, sr):
    log = ffmpeg('-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-af', 'ebur128', '-f', 'null', '-', samples=x)
    return float(re.findall(r'I:\s*(-?[\d.]+) LUFS', log)[-1])


def level(x, sr, target):
    x = x * 10 ** ((target - loudness(x, sr)) / 20)
    # The few peaks over 0.7 are rounded off, so that nothing clips.
    over = np.abs(x) > 0.7
    x[over] = np.sign(x[over]) * (0.7 + 0.25 * np.tanh((np.abs(x[over]) - 0.7) / 0.25))
    return x


def soften(x, sr, spans, ramp=0.08):
    t = np.arange(len(x)) / sr
    for start, end, db in spans:
        amount = np.clip(np.minimum(t - (start - ramp), (end + ramp) - t) / ramp, 0, 1)
        x = x * 10 ** (db * amount / 20)
    return x


def seamless(x, sr, fade):
    """The tail crossfaded into the head at equal power, so that the loop has no seam."""
    n = int(fade * sr)
    t = np.linspace(0, np.pi / 2, n)
    loop = x[:-n].copy()
    loop[:n] = x[:n] * np.sin(t) + x[-n:] * np.cos(t)
    return loop


def trimmed(x, sr):
    """Without the first and last moments, or a slow start: takes often fade in or out."""
    block = sr // 2
    loud = np.array([np.sqrt(np.mean(x[i:i + block] ** 2)) for i in range(0, len(x) - block + 1, block)])
    there = np.flatnonzero(loud > np.median(loud) * 10 ** (-8 / 20))
    return x[max(there[0] * block, sr // 4):min((there[-1] + 1) * block, len(x) - sr // 4)]


def save(x, sr, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg('-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-c:a', 'libvorbis', '-q:a', '4', str(path), samples=x)


if len(sys.argv) > 1:
    takes = Path(sys.argv[1])
    for take in sorted(takes.glob('*/take.wav')):
        name = take.parent.name
        if not BEDS.fullmatch(name) and name not in ENGINES:
            continue
        sr, x = wavfile.read(take)
        x = x.astype(np.float64) / (32768 if x.dtype == np.int16 else 1)
        if x.ndim > 1:
            x = x.mean(axis=1)
        sort = 'engines' if name in ENGINES else 'beds'
        (keep / sort).mkdir(parents=True, exist_ok=True)
        ffmpeg('-i', str(take), '-ac', '1', str(keep / sort / f'{name}.flac'))
        x = trimmed(x, sr)
        if sort == 'engines':
            x = level(seamless(x[sr:sr * (ENGINE_SECONDS + 2)], sr, 1), sr, ENGINE_LOUDNESS)
        else:
            x = soften(level(x, sr, BED_LOUDNESS), sr, SOFTEN.get(name, []))
        save(x, sr, out / sort / f'{name}.ogg')
        print(f'{sort}/{name}: {len(x) / sr:.1f} s, {loudness(x, sr):.1f} LUFS, peak {np.abs(x).max():.2f}')

files = sorted(path.relative_to(out).as_posix() for path in out.rglob('*.ogg'))
(out / 'index.json').write_text(json.dumps(files, indent=1) + '\n', newline='\n')
print(len(files), 'recordings listed')
