"""The wheels rolling on the rail: one seamless loop, public/audio/train/wheels.ogg.

The source is a generated take, kept in Docs/Features/audio/source. Its first seconds have a low
drone that sounds like a motor, so the loop is cut from after them.

    python tools/audio/wheels.py
"""
import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'Docs/Features/audio/source/wheel-rolling.flac'
OUT = ROOT / 'public/audio/train/wheels.ogg'
SR = 48000
START, FADE = 3.6, 1.0
# RMS of the loop, dB. How loud it is heard is set in sound-train.ts and src/audio.ts.
LEVEL = -24

raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(START), '-i', str(SOURCE), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, np.float32).astype(float)
# The end is cross-faded into the start, at equal power.
k = int(FADE * SR)
ramp = np.linspace(0, np.pi / 2, k)
loop = x[:-k].copy()
loop[:k] = x[:k] * np.sin(ramp) + x[-k:] * np.cos(ramp)
loop *= 10 ** (LEVEL / 20) / np.sqrt(np.mean(loop ** 2))
assert np.abs(loop).max() < 1
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-',
                '-c:a', 'libvorbis', '-q:a', '5', str(OUT)], input=loop.astype(np.float32).tobytes(), check=True)
print(f'{len(loop) / SR:.1f} s, peak {20 * np.log10(np.abs(loop).max()):.1f} dB')
