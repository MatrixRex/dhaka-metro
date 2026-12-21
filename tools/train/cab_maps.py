"""Generate physical surface samples and the printed artwork for the driver's cab."""

from pathlib import Path
from tempfile import gettempdir
from io import BytesIO
from subprocess import run
from math import sin, cos, pi
import json
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = Path(gettempdir()) / "mrt6-cab-maps"
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(614)
size = 512
y, x = np.indices((size, size))


def noise(n):
    a = Image.fromarray(rng.standard_normal((n, n)).astype("f"))
    return np.asarray(a.resize((size, size), Image.Resampling.BICUBIC))


def save(a, name):
    Image.fromarray(np.clip(a, 0, 255).astype("uint8")).save(out / (name + ".png"))


for key, rough in [("Enamel", 153), ("Plate", 104), ("Grip", 204), ("Metal", 76), ("Vinyl", 163), ("Cloth", 214)]:
    grain = noise(512)
    smudge = noise(9) + 0.55 * noise(47)
    h = grain + noise(245) * 0.65
    tone = 240 + h * 4 + smudge * 2
    gloss = rough + h * 6 + smudge * 6
    if key in ("Enamel", "Plate"):
        gloss = rough + h * 3 + smudge * 2
        tone = 245 + h * 3 + smudge
        h *= 0.62
    if key == "Metal":
        h = 0.2 * grain + 0.6 * grain.mean(axis=1)[:, None] * 20
        tone = 235 + 8 * h + 3 * smudge
        gloss = rough + 14 * h + smudge * 8
    elif key == "Grip":
        wear = np.clip(noise(6) * 0.47 - 0.18, 0, 1)
        h *= 1.7 - wear
        tone = 226 + 7 * h + 14 * wear
        gloss -= 49 * wear
    elif key == "Vinyl":
        chips = noise(215)
        marks = Image.new("L", (size, size))
        d = ImageDraw.Draw(marks)
        for _ in range(46):
            u, v = rng.integers(50, size - 50, 2)
            d.line(
                (u, v, u + rng.integers(-40, 40), v + rng.integers(-40, 40)), int(rng.integers(20, 90)), 2
            )
        scuff = np.asarray(marks.filter(ImageFilter.GaussianBlur(1))).astype(float)
        tone = 212 + grain * 7 + np.sign(chips) * (abs(chips) > 1.14) * 38 + smudge * 5 - scuff
        gloss -= scuff
    elif key == "Cloth":
        twill = np.sin((x + y) * pi / 4) * np.cos(y * pi / 2)
        h = 5 * twill + grain
        tone = 210 + 40 * twill + 11 * grain + 16 * (np.sin(x * pi / 32) > 0.85)
    save(tone, key)
    save(gloss, key + "-rough")
    normal = np.stack(
        [(np.roll(h, 1, axis=i) - np.roll(h, -1, axis=i)) * k for i, k in [(1, 0.032), (0, -0.032)]]
        + [np.ones_like(h)],
        axis=2,
    )
    save(128 + 127 * normal / np.linalg.norm(normal, axis=2)[:, :, None], key + "-normal")


def font(size):
    return ImageFont.truetype("arialbd.ttf", size)


def text(d, x, y, label, size, ink="white", anchor="mm"):
    d.text((x, y), label, fill=ink, font=font(size), anchor=anchor)


def bangla(im, x, y, width, label, ink):
    # GDI+ shapes conjuncts with Nirmala UI even on Pillow builds without RAQM.
    command = f"""
Add-Type -AssemblyName System.Drawing
$i=New-Object Drawing.Bitmap 4096,240
$g=[Drawing.Graphics]::FromImage($i)
$g.TextRenderingHint='AntiAliasGridFit'
$f=New-Object Drawing.Font 'Nirmala UI',86,([Drawing.FontStyle]::Bold)
$g.DrawString('{label}',$f,[Drawing.Brushes]::Black,0,0)
$i.Save([Console]::OpenStandardOutput(),[Drawing.Imaging.ImageFormat]::Png)
"""
    mask = Image.open(
        BytesIO(
            run(["powershell", "-NoProfile", "-Command", command], capture_output=True, check=True).stdout
        )
    ).getchannel("A")
    mask = mask.crop(mask.getbbox())
    mask = mask.resize((width, round(mask.height * width / mask.width)), Image.Resampling.LANCZOS)
    im.paste(
        ink,
        (x - width // 2, y - mask.height // 2, x - width // 2 + width, y - mask.height // 2 + mask.height),
        mask,
    )


atlas = Image.new("RGB", (2048, 2048), "#25272a")
rects = {}
cx = cy = row = 0


def tile(name, im):
    global cx, cy, row
    w, h = im.size
    if cx + w > atlas.width:
        cy += row + 8
        cx = row = 0
    assert cy + h <= atlas.height, name
    atlas.paste(im, (cx, cy))
    rects[name] = (cx + 1, cy + 1, w - 2, h - 2)
    cx += w + 8
    row = max(row, h)


green = "#075c48"
red = "#b22332"
paper = "#f5f3ea"
ink = "#252d35"
im = Image.new("RGB", (512, 704), paper)
d = ImageDraw.Draw(im)
d.rectangle((12, 12, 500, 692), outline=green, width=4)
d.rectangle((12, 12, 500, 123), green)
bangla(im, 256, 51, 298, "ঢাকা মেট্রোরেল", "white")
text(d, 256, 102, "MRT LINE 6     /     DMTCL", 22)
text(d, 256, 169, "PRE-DEPARTURE CHECKS", 32, ink)
for i, (a, b) in enumerate(
    [
        ("Driving position", "Seat adjusted and sight line clear"),
        ("Train status", "Check the TCMS and ATP indications"),
        ("Brake controller", "Confirm service brake response"),
        ("Platform", "Confirm the door side and clearance"),
        ("Departure", "Verify door interlock before traction"),
    ]
):
    v = 218 + 85 * i
    d.line((36, v - 16, 476, v - 16), "#808e92", 2)
    text(d, 40, v + 6, str(i + 1).zfill(2), 23, green, "lm")
    text(d, 96, v + 6, a, 25, ink, "lm")
    text(d, 96, v + 36, b, 20, ink, "lm")
text(d, 256, 661, "OPERATIONS     •     MC  014", 19, green)
tile("notice", im)

im = Image.new("RGB", (512, 164), green)
d = ImageDraw.Draw(im)
bangla(im, 256, 53, 345, "শুধু চালকের জন্য", "white")
text(d, 256, 124, "DRIVER ONLY", 46)
tile("restricted", im)
im = Image.new("RGB", (256, 512), paper)
d = ImageDraw.Draw(im)
for i, t in enumerate(
    ["ABC", "DRY POWDER", "01   PULL PIN", "02   AIM LOW", "03   SQUEEZE", "04   SWEEP", "2 kg"]
):
    text(d, 128, 52 + i * 66, t, 26 if i in (1, 2, 3, 4, 5) else 52, red if i < 2 else ink)
tile("fire", im)
im = Image.new("RGB", (172, 512), "#222328")
d = ImageDraw.Draw(im)
for i in range(-8, 5):
    pos = 264 + i * (29 if i < 0 else 52)
    color = "#ffdc99" if i < 0 else "#b3ffe6" if i else "white"
    text(d, 105, pos, "EB" if i == -8 else ("B" if i < 0 else "P" if i else "") + str(abs(i)), 28, color)
    d.line((4, pos, 52, pos), color, 5)
tile("notches", im)
im = Image.new("RGB", (320, 128), "#284536")
d = ImageDraw.Draw(im)
text(d, 160, 43, "LINE  6", 48, "#cffe9b")
text(d, 160, 95, "CH  01    •    OCC", 32, "#cffe9b")
tile("radio", im)
labels = [
    "DOOR OPEN",
    "DOOR CLOSE",
    "INTERLOCK",
    "BRAKE",
    "ATP",
    "EMERGENCY",
    "GENERAL FAULT",
    "BELL",
    "HORN",
    "RESET",
    "WIPER",
    "WASH",
    "HEADLIGHT",
    "CAB LIGHT",
    "RADIO",
    "PA",
    "CCTV",
    "TCMS",
    "REV    N    FWD",
    "AUXILIARY",
    "TRAIN CONTROL",
    "CAB  01",
    "PANEL A",
    "PANEL B",
    "DMTCL    •    MC 014",
    "HVAC",
    "BATTERY",
    "TRACTION",
    "SPARE",
    "DOORS",
    "LIGHTS",
    "AIR",
    "POWER",
    "ALARM",
    "EB",
    "COAST",
    "CAB ACCESS",
    "MRT  6",
    "CALL",
    "TEST",
    "HANDSET",
    "EMERGENCY EXIT",
    "CAB PHONE",
    "MIC",
]
for label in labels:
    im = Image.new("RGB", (304, 68), "#15171a")
    d = ImageDraw.Draw(im)
    text(d, 152, 34, label, min(52, int(292 / font(40).getlength(label) * 40)), "#ffffff")
    tile(label, im)
for key in ["1", "2", "3", "CALL", "4", "5", "6", "CLR", "7", "8", "9", "▲", "*", "0", "#", "▼"]:
    im = Image.new("RGB", (96, 80), "#c9ccc6")
    d = ImageDraw.Draw(im)
    text(d, 48, 40, key, 52 if len(key) == 1 else 34, "#14171a")
    tile("key " + key, im)
atlas.save(out / "legends.png")
(out / "rects.json").write_text(json.dumps(rects))
