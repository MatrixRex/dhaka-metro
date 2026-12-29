"""Builds the door sounds and the departure thump in public/audio/train.

The beeps and chimes are clean tones at the pitches and times heard in a recording made inside
a train. The doors' sliding and air are generated takes. The thump is cut from the recording.
The sources are in Docs/Features/audio/source/doors.

    python tools/audio/doors.py
"""
import subprocess
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfiltfilt

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'Docs/Features/audio/source/doors'
OUT = ROOT / 'public/audio/train'
SR = 44100

# The same as the door timing in src/sim.ts, s.
OPEN_WAIT, OPEN_TIME, CLOSE_WAIT, CLOSE_TIME = 1.3, 3.7, 0.9, 1.5


def read(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(float)


def write(name, x):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-',
                    '-c:a', 'libvorbis', '-q:a', '5', str(OUT / f'{name}.ogg')],
                   input=x.astype(np.float32).tobytes(), check=True)


recording = read(SOURCE / 'recording.flac')
opening = read(SOURCE / 'codex-open.flac')
closing = read(SOURCE / 'codex-close.flac')


def at(seconds):
    return int(seconds * SR)


def fade(x, start=0.01, end=0.01):
    x = x.copy()
    x[:at(start)] *= np.linspace(0, 1, at(start))
    x[-at(end):] *= np.linspace(1, 0, at(end))
    return x


def mix(length, *parts):
    out = np.zeros(at(length))
    for start, x in parts:
        i = at(start)
        out[i:i + len(x)] += x[:len(out) - i]
    return out


def tone(seconds, pitches, level, decay=None):
    """One beep or chime note: sines at (Hz, strength), with soft ends and, for a bell, a decay."""
    t = np.arange(at(seconds)) / SR
    out = sum(strength * np.sin(2 * np.pi * f * t) for f, strength in pitches)
    out *= level / sum(strength for _, strength in pitches)
    if decay:
        out *= np.exp(-t / decay)
    return fade(out, 0.012, min(0.09, seconds / 3))


def stretch(x, seconds):
    """The same sound made to last this long, without changing its pitch."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-',
                          '-af', f'atempo={len(x) / SR / seconds:.4f}', '-f', 'f32le', '-'],
                         input=x.astype(np.float32).tobytes(), capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(float)


# Two beeps.
beep = tone(0.38, [(2990, 0.8), (3485, 1), (3985, 0.7)], 0.16)
beeps = [(0, beep), (0.75, beep)]

# The warble: the same two-second round, twice.
crong = [(1025, 1), (761, 0.6)]
round_ = [(0, tone(0.42, [(1927, 1)], 0.2)), (0.36, tone(0.38, crong, 0.3)),
          (0.68, tone(0.38, [(1927, 1)], 0.2)), (1.0, tone(0.8, crong, 0.3, decay=1.2))]
warble = [(OPEN_WAIT + again + start, note) for again in (0, 2.0) for start, note in round_]

# Four bell notes once the doors are fully open.
melody = [(OPEN_WAIT + OPEN_TIME + start, tone(seconds, [(f, 1)], 0.28, decay))
          for start, f, seconds, decay in [(0, 1976, 1.0, 0.3), (0.6, 1567, 0.75, 0.3),
                                           (0.95, 2092, 1.1, 0.35), (1.65, 1759, 1.1, 0.5)]]

# The seals let go with a suck of air just before the doors move, then they slide.
scale = 0.6 / np.abs(opening).max()
air = fade(opening[at(0.05):at(0.6)], 0.02, 0.12) * scale
slide = fade(opening[at(1.1):at(4.9)], 0.15, 0.4) * scale
# The beeps come from the platform's doors and the rest from the train's, so they are apart.
write('platform-open', mix(1.3, *beeps))
write('door-open', mix(OPEN_WAIT + OPEN_TIME + 2.75, *warble, *melody,
                       (OPEN_WAIT - 0.25, air), (OPEN_WAIT, slide)))

# Four short beeps, then the slide, timed so that the leaves meet as the doors shut, and the
# seals pulling tight.
thump_at = np.abs(closing).argmax()
meet = thump_at - at(0.04)
scale = 0.7 / np.abs(closing).max()
run = fade(stretch(closing[:meet], CLOSE_TIME), 0.1, 0.01) * 2 * scale
shut = closing[meet:] * scale * np.interp(np.arange(len(closing) - meet), [0, at(0.03)], [2, 1])
short = tone(0.11, [(808, 1), (2050, 0.6)], 0.22)
write('platform-close', mix(CLOSE_WAIT, *[(0.2 * i, short) for i in range(4)]))
write('door-close', mix(
    CLOSE_WAIT + CLOSE_TIME + len(shut) / SR,
    (CLOSE_WAIT, run),
    (CLOSE_WAIT + len(run) / SR, fade(shut, 0.005, 0.1)),
))

# A low two-part "tuum", heard as the train pulls away.
seg = recording[at(52.6):at(54.5)]
thump = sosfiltfilt(butter(4, [255, 360], 'bandpass', fs=SR, output='sos'), seg)
thump *= np.interp(np.arange(len(seg)) / SR + 52.6, [52.6, 53.0, 53.1, 53.9, 54.15, 54.5], [0, 0, 1, 1, 0, 0])
write('departure-thump', thump * 0.8 / np.abs(thump).max())
