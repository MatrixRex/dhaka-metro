"""The start-up from 7:00 of the video, rebuilt with motor groups joining one by one.

Run in a folder holding, all mono 48 kHz from https://www.youtube.com/watch?v=pbb-Nx7X5uI:
`outer-original.wav` (18 s from 6:58). Writes
`startup-v2.wav` (the panel's `startup.ogg`).
The rumble is noise with the recording's spectrum; the tones are synthesized.
"""
import numpy as np
from scipy.io import wavfile
from scipy.signal import stft, istft, butter, sosfilt
from scipy.ndimage import median_filter, gaussian_filter1d
rate = 48000
rng = np.random.default_rng(11)
def load(n):
    r, x = wavfile.read(n); x = x.astype(float)/32768; return x.mean(axis=1) if x.ndim > 1 else x
def body_noise(x):
    """The recording's noise colour over time, as fresh noise, with a gentle echo cut."""
    N, hop = 2048, 512
    f, t, z = stft(x, rate, nperseg=N, noverlap=N-hop)
    b = median_filter(median_filter(np.abs(z), size=(1, 61)), size=(9, 1))
    s = gaussian_filter1d(b**2, 6, axis=1); d = int(0.05*rate/hop)
    e = np.zeros_like(s); e[:, d:] = s[:, :-d]*10**(-6*0.05/1.2)
    g = gaussian_filter1d(gaussian_filter1d(np.sqrt(np.clip(1-e/(s+1e-12), 0.12, 1)), 4, axis=1), 3, axis=0)
    _, y = istft(b*g*np.exp(2j*np.pi*rng.random(z.shape)), rate, nperseg=N, noverlap=N-hop)
    return y[:len(x)]
def wander(n, per_second, sigma=1.5):
    k = int(n/rate*per_second)+2
    v = gaussian_filter1d(rng.standard_normal(k), sigma); v /= v.std()+1e-9
    return np.interp(np.arange(n), np.arange(k)*rate/per_second, v)
def band(freq, width):
    """Noise around a moving pitch."""
    n = len(freq)
    lo = sosfilt(butter(4, width, fs=rate, output='sos'), rng.standard_normal(n))
    lq = sosfilt(butter(4, width, fs=rate, output='sos'), rng.standard_normal(n))
    ph = 2*np.pi*np.cumsum(freq)/rate
    y = lo*np.cos(ph) - lq*np.sin(ph)
    return y/(np.sqrt(np.mean(y**2))+1e-12)*0.707
def save(name, y, level=0.125):
    y = y*min(level/np.sqrt(np.mean(y**2)), 0.95/np.abs(y).max())
    wavfile.write(name, rate, (y*32767).astype(np.int16))

from scipy.signal import lfilter
def peak(y, hz, q, db):
    A = 10**(db/40); w = 2*np.pi*hz/rate; al = np.sin(w)/(2*q)
    return lfilter([1+al*A, -2*np.cos(w), 1-al*A], [1+al/A, -2*np.cos(w), 1-al/A], y)
def lowpass(y, hz, order=4): return sosfilt(butter(order, hz, fs=rate, output='sos'), y)
def rise(v): v = np.clip(v, 0, 1); return v*v*(3-2*v)
phase = lambda f: 2*np.pi*np.cumsum(f)/rate
rms = lambda y: np.sqrt(np.mean(y**2))

# ---- Start-up: each motor group is three slightly different motors, with gear whine, car pulses and thuds. ----
x = load('outer-original.wav'); n = len(x); T = np.arange(n)/rate
bed = body_noise(x); ref = rms(bed)
def voice(points, start_offset=0.0, soft=0.6):
    at = np.array([p[0]-418 for p in points]) + start_offset; hz = np.array([p[1] for p in points])
    f = np.interp(T, at, hz)
    env = rise((T-at[0])/soft)*rise((at[-1]-T)/1.5)
    return f, env
groups = [
    ([(418,112),(422,115),(425,170),(428,240),(432,300),(436,330)], 0.3),           # deep start
    ([(418,285),(423,285),(425.5,300)], 0.8),
    ([(422.3,310),(424,400),(426,490),(428,560),(431,620),(434,640)], 0.6),
    ([(423.8,290),(425,320),(427,370),(429,430),(431,470),(434,500)], 1.0),
    ([(424.8,690),(427,760),(429,830),(431,880)], 0.3),
    ([(428.8,290),(431,315),(433,335),(436,355)], 0.7),
]
tone = np.zeros(n)
for points, loud in groups:
    for detune, offset, w in ((1.0, 0.0, 1.0),):   # one voice a group: close pitches beat
        f, env = voice(points, offset)
        f = f*detune*(1 + 0.0015*wander(n, 18))
        p = phase(f) + rng.random()*6.28
        v = np.sin(p) + 0.3*np.sin(2*p+1) + 0.12*np.sin(3*p+2) + 0.5*band(f, 16)
        whine = 0.17*np.sin(phase(f*2.8)+rng.random()*6.28)*rise((f-200)/150)        # gear mesh
        tone += loud*w*env*(v + whine)*(1 + 0.05*wander(n, 9))
tone = sosfilt(butter(2, 90, btype='highpass', fs=rate, output='sos'), lowpass(tone, 2200, 2))
tone *= ref*0.8/rms(tone[int(6*rate):int(12*rate)])
# Wheel noise that grows with speed, pulsing as each car goes past, and bogie thuds.
build = rise((T-4)/7)
roll = sosfilt(butter(2, [300, 3500], btype='bandpass', fs=rate, output='sos'), rng.standard_normal(n))
roll *= ref*0.35*build/rms(roll)
thud = np.zeros(n); gap = 1.9; at = 4.5
while at < n/rate - 0.5:
    for second in (0, 0.14):
        i = int((at+second)*rate); k = int(0.12*rate)
        thud[i:i+k] += lowpass(rng.standard_normal(k), 140, 2)*np.exp(-np.arange(k)/(0.03*rate))
    at += gap; gap = max(1.2, gap*0.9)
thud *= ref*3*build/(np.abs(thud).max()/rms(lowpass(bed, 200)) * ref + 1e-9) if False else ref*2.2/np.abs(thud).max()
# Less low noise: the recording's rumble and the thuds are turned down and cut off at the bottom.
def thin(v, cut): return sosfilt(butter(2, cut, btype='highpass', fs=rate, output='sos'), v)
low = lowpass(bed, 220, 2)
bed = thin(bed - 0.75*low, 100)
y = bed + tone + roll + thin(thud*build, 70)*0.35
save('startup-v2.wav', y*np.clip(np.minimum(T/0.3, (T[-1]-T)/1.0), 0, 1))
