"""Steady motor and rumble loops at three speeds, rebuilt from a recording of a departing train.

No audio from the recording ends up in the loops: the rumble is noise given the recording's
spectrum, and the motor is sine waves at the strengths measured in it.

    python tools/audio/train-loops.py depart.wav screech.wav public/audio/train

Both inputs are mono 48 kHz from https://www.youtube.com/watch?v=pbb-Nx7X5uI: `depart.wav` is 15 s
from 7:39, `screech.wav` 2.2 s from 4:25.9 (the hard-braking screech).
"""
import os
import subprocess
import sys
import tempfile

import numpy as np
from scipy.io import wavfile
from scipy.ndimage import gaussian_filter1d, median_filter
from scipy.signal import istft, stft

source, screech, out = sys.argv[1:4]
HZ_PER_KMH = 4.4
SECONDS, FADE = 6, 1
# Speed in km/h, and the second of the recording where the motor is at that pitch.
# Only the middle of the run: the ends carry the loudness of a train nearing and leaving the camera.
SPEEDS = {22: 2.0, 35: 5.0, 50: 9.5}

rng = np.random.default_rng(7)
rate, x = wavfile.read(source)
x = x.astype(float) / 32768
N, hop = 4096, 512
f, t, z = stft(x, rate, nperseg=N, noverlap=N - hop)
mag = np.abs(z)
body = median_filter(median_filter(mag, size=(1, 61)), size=(9, 1))

# Several motors run at once, each a little off the others in pitch. (pitch, loudness)
MOTORS = ((1.0, 1.0), (0.944, 0.75), (1.067, 0.65), (0.531, 0.6))
own = np.random.default_rng(11)


def drift(n, per_second):
    """Random movement about zero, unit size, about `per_second` changes a second, joining up over n samples."""
    steps = SECONDS * 200
    walk = gaussian_filter1d(own.standard_normal(steps), 200 / per_second / 3, mode='wrap')
    return np.interp(np.arange(n), np.arange(steps) * n / steps, walk / walk.std(), period=n)


def motors(strengths, f0):
    """The motors together. Each tone wanders in pitch and each motor shakes unevenly on its own, so
    they grind against each other without a regular beat."""
    n = SECONDS * rate
    total = np.zeros(n)
    for pitch, loud in MOTORS:
        sway = drift(n, 2.5)
        voice = np.zeros(n)
        for h, strength in enumerate(strengths, 1):
            cycles = round(h * f0 * pitch * SECONDS)
            voice += strength * np.sin(2 * np.pi * cycles * np.arange(n) / n + 0.6 * h ** 0.5 * sway
                                       + 0.5 * drift(n, 5) + own.random() * 6.28)
        total += loud * voice * np.clip(1 + 0.3 * drift(n, 14), 0.25, None)
    return total


loops = {}
for speed, moment in SPEEDS.items():
    near = np.abs(t - moment) < 0.8
    f0 = speed * HZ_PER_KMH
    shape = np.median(body[:, near], axis=1)
    frames = int((SECONDS + FADE) * rate / hop) + 2
    _, noise = istft(np.repeat(shape[:, None], frames, 1) * np.exp(2j * np.pi * rng.random((len(f), frames))),
                     rate, nperseg=N, noverlap=N - hop)
    n, k = SECONDS * rate, FADE * rate
    noise = noise[: n + k]
    ramp = np.linspace(0, np.pi / 2, k)
    rumble = noise[:n].copy()
    rumble[:k] = noise[:k] * np.sin(ramp) + noise[n:] * np.cos(ramp)

    strengths = []
    for h in range(1, 9):
        j = int(round(h * f0 / f[1]))
        strengths.append(np.maximum(mag[j - 2:j + 3][:, near].max(0) - 1.6 * body[j, near], 0).mean() * 2)
    motor = motors(strengths, f0)

    level = np.sqrt(np.mean(x[int((moment - 0.8) * rate if moment > 0.8 else 0):int((moment + 0.8) * rate)] ** 2))
    # Keep the engine's weight and drop the hiss above it, which is wind and station noise.
    lows = np.fft.rfft(rumble)
    rumble = np.fft.irfft(lows / np.sqrt(1 + (np.fft.rfftfreq(n, 1 / rate) / 550) ** 6), n)
    rumble *= level * np.sqrt(0.6 / np.mean(rumble ** 2))
    motor *= level * np.sqrt(0.25 / np.mean(motor ** 2))
    loops[f'rumble-{speed}'], loops[f'motor-{speed}'] = rumble, motor

# Every speed as loud as the middle one: how loud the train is must not depend on the speed.
for part in ('motor', 'rumble'):
    wanted = np.sqrt(np.mean(loops[f'{part}-35'] ** 2))
    for speed in SPEEDS:
        loops[f'{part}-{speed}'] *= wanted / np.sqrt(np.mean(loops[f'{part}-{speed}'] ** 2))

# The screech: a loop with the average spectrum of its loudest moments, so it has no echo tail and
# goes on for as long as the brake does. A little uneven, as a squeal is.
_, y = wavfile.read(screech)
g, _, w = stft(y.astype(float) / 32768, rate, nperseg=2048, noverlap=1536)
loud = np.abs(w)[g > 3500].sum(0)
tone = np.abs(w)[:, loud > 0.5 * loud.max()].mean(1) * np.clip((g - 3200) / 600, 0, 1)
m = 3 * rate
hz = np.fft.rfftfreq(m, 1 / rate)
hiss = np.fft.irfft(np.interp(hz, g, tone) * np.exp(2j * np.pi * rng.random(len(hz))), m)
uneven = gaussian_filter1d(rng.standard_normal(300), 4, mode='wrap')
hiss *= 1 + 0.3 * np.interp(np.arange(m), np.arange(300) * m / 300, uneven / uneven.std(), period=m)
loops['screech'] = hiss * np.sqrt(np.mean(loops['motor-35'] ** 2) / np.mean(hiss ** 2)) * 0.9

# The "TOUU" of hard power (4:44), held for as long as the power is on: one soft tone at 345 Hz with
# a weak octave and a breath of noise around it, through a hollow resonance. One voice only, since two
# close pitches beat against each other. Built from its spectrum, so the 4 s loop has no seam.
m = 4 * rate
hz = np.fft.rfftfreq(m, 1 / rate)
spectrum = np.zeros(len(hz), complex)
for h, a in ((1, 1.0), (2, 0.25), (3, 0.09)):
    spectrum[int(345 * 4 * h)] = a * np.exp(2j * np.pi * rng.random()) * m / 2
    breath = np.exp(-0.5 * ((hz - 345 * h) / 9) ** 2) * np.exp(2j * np.pi * rng.random(len(hz)))
    spectrum += breath * a * 0.4 * (m / 2) / np.sqrt(np.sum(np.abs(breath) ** 2))
spectrum *= (1 + 1.5 * np.exp(-0.5 * ((hz - 405) / 80) ** 2)) / np.sqrt(1 + (hz / 900) ** 8)
surge = np.fft.irfft(spectrum, m)
loops['surge'] = surge * np.sqrt(np.mean(loops['motor-35'] ** 2) / np.mean(surge ** 2)) * 1.5

# One gain for all, so their levels against each other stay as recorded.
gain = 0.9 / max(np.abs(y).max() for y in loops.values())

# The growl under the first motor layer, with a mixer channel of its own: an octave under the motor
# tones and a low growl that throbs with that octave, driven together with the tones a little so small
# speakers still get its harmonics. What is kept is the driven sum less the plain motor loop, so the
# two played together are the driven sum again. FIRST is MOTOR_WITH_GROWL in sound-train.ts.
# Made after the gain is set, so the other loops stay as they are.
FIRST = 1.064


def unit(y):
    return y / np.sqrt(np.mean(y ** 2))


wanted = 1.5 * np.sqrt(np.mean(loops['motor-35'] ** 2))
for speed in SPEEDS:
    n = SECONDS * rate
    f0 = speed * HZ_PER_KMH
    octave = 2 * np.pi * round(f0 * SECONDS / 2) * np.arange(n) / n
    deep = np.sin(octave + 0.8 * drift(n, 3)) + 0.6 * np.sin(2 * octave + drift(n, 3)) + 0.35 * np.sin(3 * octave + drift(n, 4))
    hz = np.fft.rfftfreq(n, 1 / rate)
    band = (hz / 45) ** 4 / (1 + (hz / 45) ** 4) / (1 + (hz / 220) ** 6)
    # The rumble: low noise that shakes unevenly, many times a second.
    growl = np.fft.irfft(band * np.exp(2j * np.pi * rng.random(len(hz))), n) * np.clip(1 + 0.6 * drift(n, 18), 0.1, None)
    main = unit(unit(loops[f'motor-{speed}']) + 0.6 * unit(deep) + 0.8 * unit(growl))
    loops[f'growl-{speed}'] = unit(np.tanh(main / 1.8)) * wanted - FIRST * loops[f'motor-{speed}']
    assert np.abs(loops[f'growl-{speed}']).max() * gain < 1
os.makedirs(out, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    for name, y in loops.items():
        wav = os.path.join(tmp, name + '.wav')
        wavfile.write(wav, rate, (y * gain * 32767).astype(np.int16))
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav, '-c:a', 'libvorbis', '-q:a', '5',
                        os.path.join(out, name + '.ogg')], check=True)
        print(f'{name:10} rms {20 * np.log10(np.sqrt(np.mean((y * gain) ** 2))):.1f} dB')
