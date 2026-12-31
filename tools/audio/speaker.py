"""Makes public/audio/announce/speaker.wav: the impulse response that turns a clean clip into the
train's loudspeaker. Its tone is the difference between announcements recorded on a real Dhaka
metro train and our own clean clips; a short reverb like the car's is added after it.

    python tools/audio/speaker.py <recording of the real announcements>
"""
import pathlib, subprocess, sys
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'public/audio/announce'
RATE = 44100
# Seconds in the recording (youtube.com/shorts/LMXq4ho2jMs): speech, and pauses with only the train.
SPEECH = [(0.12, 1.85), (2.95, 5.75), (6.75, 10.9), (12.2, 15.9), (16.85, 17.7), (18.9, 20.85), (22.15, 23.6), (24.75, 27.25)]
NOISE = [(10.95, 12.2), (15.95, 16.85), (18.35, 18.85)]
TAPS, FFT = 1024, 4096


def read(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, '<f4').astype(float)


def spectrum(sound):
    frames = [sound[i:i + FFT] * np.hanning(FFT) for i in range(0, len(sound) - FFT, FFT // 2)]
    power = np.array([np.abs(np.fft.rfft(f)) ** 2 for f in frames])
    loud = power.sum(1)
    return power[loud > loud.max() * 0.03].mean(0)  # the pauses do not count


real = read(sys.argv[1])
cut = lambda spans: np.concatenate([real[int(a * RATE):int(b * RATE)] for a, b in spans])
noise_frames = cut(NOISE)
noise = np.mean([np.abs(np.fft.rfft(noise_frames[i:i + FFT] * np.hanning(FFT))) ** 2
                 for i in range(0, len(noise_frames) - FFT, FFT // 2)], 0)
heard = np.maximum(spectrum(cut(SPEECH)) - noise, 1e-9)
clean = spectrum(np.concatenate([read(f) for f in sorted(OUT.glob('*/*.ogg'))]))

hz = np.fft.rfftfreq(FFT, 1 / RATE)
bands = 100 * 2 ** (np.arange(0, 22) / 3)  # third octaves, 100 Hz to 12.8 kHz
level = lambda p: np.array([10 * np.log10(p[(hz >= f / 2 ** (1 / 6)) & (hz < f * 2 ** (1 / 6))].mean() + 1e-12) for f in bands])
gain = level(heard) - level(clean)
gain -= np.average(gain[(bands > 300) & (bands < 4000)])
gain = np.clip(gain, -14, 12)
# Below the speaker's reach the recording is train rumble, and above 5.3 kHz there is no voice.
gain[bands < 230] = np.minimum(gain[bands < 230], -18)
gain[bands > 5400] = -36
print(' '.join(f'{f:.0f}:{g:+.0f}' for f, g in zip(bands, gain)))

# A minimum-phase filter with that response.
amplitude = 10 ** (np.interp(np.log(np.maximum(hz, 20)), np.log(bands), gain) / 20)
cepstrum = np.fft.irfft(np.log(amplitude))
cepstrum[1:FFT // 2] *= 2
cepstrum[FFT // 2 + 1:] = 0
speaker = np.fft.irfft(np.exp(np.fft.rfft(cepstrum)))[:TAPS]
speaker[-256:] *= np.linspace(1, 0, 256)

# The car: a smooth tail that falls 60 dB in 0.6 s, through the same speaker, 9 dB under the voice.
t = np.arange(int(0.6 * RATE)) / RATE
tail = np.random.default_rng(7).standard_normal(len(t)) * 10 ** (-3 * t / 0.6) * np.clip((t - 0.008) / 0.012, 0, 1)
tail *= 10 ** (-9 / 20) / np.sqrt(np.sum(tail ** 2))
room = np.concatenate([[1.0], np.zeros(len(t) - 1)]) + tail
response = np.convolve(speaker, room)
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'pcm_f32le',
                str(OUT / 'speaker.wav')], input=response.astype('<f4').tobytes(), check=True)
