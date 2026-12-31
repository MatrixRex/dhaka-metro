"""Builds the game's announcement clips (public/audio/announce/) from the sources: mono, one loudness,
trimmed, and brought toward one speaking pace, that of a real train's announcements.

    python tools/audio/announcements.py
"""
import pathlib, subprocess
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'Docs/Features/audio/source/announcements'
OUT = ROOT / 'public/audio/announce'
RATE = 44100
# A line should last this long for each syllable, and a little more for its end, s.
PER_SYLLABLE, ENDING = 0.2, 0.3
# How far a clip may be stretched or squeezed before it sounds processed (the atempo factor).
SLOWEST, FASTEST = 0.72, 1.15
SYLLABLES = {
    'bn/destination': 7, 'en/destination': 6, 'bn/next-station': 5, 'en/next-station': 5,
    'bn/doors': 4, 'bn/right': 6, 'bn/left': 6, 'en/doors': 4, 'en/left': 3, 'en/right': 3,
    'bn/mind-gap': 14, 'en/mind-gap': 4, 'bn/stand-clear': 15, 'en/stand-clear': 7,
    'bn/thank-you': 18, 'en/thank-you': 10,
    'bn/uttara-north': 5, 'en/uttara-north': 4, 'bn/uttara-south': 5, 'en/uttara-south': 4,
    'bn/mirpur-11': 5, 'en/mirpur-11': 5, 'bn/mirpur-10': 3, 'en/mirpur-10': 3,
    'bn/dhaka-university': 7, 'en/dhaka-university': 7,
    'bn/bangladesh-secretariat': 7, 'en/bangladesh-secretariat': 8,
    'shared/uttara-center': 5, 'shared/pallabi': 3, 'shared/kazipara': 4, 'shared/shewrapara': 4,
    'shared/agargaon': 3, 'shared/bijoy-shoroni': 5, 'shared/farmgate': 2, 'shared/karwan-bazar': 4,
    'shared/shahbagh': 2, 'shared/motijheel': 3,
}

# Source number and name -> the name the game asks for.
CLIPS = {
    'bn/01': 'bn/destination', 'en/02': 'en/destination',
    'bn/03': 'bn/next-station', 'en/04': 'en/next-station',
    'bn/05-bn-doors-common': 'bn/doors', 'bn/05-bn-doors-open-right': 'bn/right', 'bn/06': 'bn/left',
    'en/07': 'en/doors', 'en/08': 'en/left', 'en/09': 'en/right',
    'bn/10': 'bn/mind-gap', 'en/11': 'en/mind-gap',
    'bn/12': 'bn/stand-clear', 'en/13': 'en/stand-clear',
    'bn/36': 'bn/thank-you', 'en/35': 'en/thank-you',
    'bn/38': 'bn/uttara-north', 'en/14': 'en/uttara-north',
    'shared/15': 'shared/uttara-center',
    'bn/37': 'bn/uttara-south', 'en/16': 'en/uttara-south',
    'shared/17': 'shared/pallabi',
    'bn/30': 'bn/mirpur-11', 'en/18': 'en/mirpur-11',
    'bn/31': 'bn/mirpur-10', 'en/19': 'en/mirpur-10',
    'shared/20': 'shared/kazipara', 'shared/21': 'shared/shewrapara', 'shared/22': 'shared/agargaon',
    'shared/23': 'shared/bijoy-shoroni', 'shared/24': 'shared/farmgate', 'shared/32': 'shared/karwan-bazar',
    'shared/26': 'shared/shahbagh',
    'bn/33': 'bn/dhaka-university', 'en/27': 'en/dhaka-university',
    'bn/34': 'bn/bangladesh-secretariat', 'en/39': 'en/bangladesh-secretariat',
    'shared/29': 'shared/motijheel',
}

def decode(args, data=None):
    out = subprocess.run(['ffmpeg', '-v', 'error', *args, '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         input=data, capture_output=True, check=True).stdout
    return np.frombuffer(out, '<f4').copy()


def trim(sound):
    """Cuts the silence before and after the words."""
    step = RATE // 100
    size = np.array([np.sqrt(np.mean(sound[i:i + step] ** 2)) for i in range(0, len(sound) - step, step)])
    on = np.where(size > size.max() * 0.05)[0]
    sound = sound[max(0, on[0] - 3) * step:(on[-1] + 8) * step].copy()
    fade = RATE // 100
    sound[:fade] *= np.linspace(0, 1, fade)
    sound[-4 * fade:] *= np.linspace(1, 0, 4 * fade)
    return sound


for key, name in CLIPS.items():
    folder, prefix = key.split('/')
    found = [f for f in (SOURCE / folder).glob('*.flac') if f.stem == prefix or f.stem.startswith(prefix + '-')]
    assert len(found) == 1, (key, found)
    sound = trim(decode(['-i', str(found[0])]))
    wanted = PER_SYLLABLE * SYLLABLES[name] + ENDING
    tempo = float(np.clip(len(sound) / RATE / wanted, SLOWEST, FASTEST))
    sound = decode(['-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-af', f'atempo={tempo:.3f}'],
                   sound.astype('<f4').tobytes())
    print(f'{name:28s} tempo {tempo:.2f}  {len(sound) / RATE:.2f} s')
    loud = sound[np.abs(sound) > 0.01]  # the pauses do not count
    sound *= min(10 ** (-18 / 20) / np.sqrt(np.mean(loud ** 2)), 0.89 / np.abs(sound).max())
    (OUT / name).parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-',
                    '-c:a', 'libvorbis', '-q:a', '4', str(OUT / f'{name}.ogg')], input=sound.astype('<f4').tobytes(), check=True)
print(len(CLIPS), 'clips')
