"""Generate the original MRT markings and linear brushed steel maps with Pillow."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).parent
# Windows text shaping is needed for the Bengali station names.
from subprocess import run
from io import BytesIO


def bengali(text):
    script = (
        """
Add-Type -AssemblyName System.Drawing
$img = New-Object Drawing.Bitmap 2048,220
$g = [Drawing.Graphics]::FromImage($img)
$g.TextRenderingHint = 'AntiAliasGridFit'
$font = New-Object Drawing.Font 'Nirmala UI',82,([Drawing.FontStyle]::Bold)
$format = New-Object Drawing.StringFormat
$format.Alignment = 'Center'
$g.DrawString('"""
        + text
        + """',$font,[Drawing.Brushes]::Orange,1024,10,$format)
$img.Save([Console]::OpenStandardOutput(),[Drawing.Imaging.ImageFormat]::Png)
"""
    )
    return Image.open(
        BytesIO(
            run(["powershell", "-NoProfile", "-Command", script], capture_output=True, check=True).stdout
        )
    )


atlas = Image.new("RGBA", (2048, 1536))
d = ImageDraw.Draw(atlas)


def lettering(x, y, text, size, ink="white"):
    d.text((x, y), text, fill=ink, font=ImageFont.truetype("arialbd.ttf", size), anchor="mm")


# The red arch, swept rail and three windscreen lights are drawn from the side badge.
def curve(*p):
    from math import comb

    k = len(p) - 1
    return [
        tuple(
            round(sum(comb(k, i) * (t**i) * (1 - t) ** (k - i) * v for i, v in enumerate(axis)))
            for axis in zip(*p)
        )
        for t in [j / 96 for j in range(97)]
    ]


ink = "#0b413a"
scarlet = "#be1235"
d.polygon(curve((68, 236), (157, -61), (528, 45), (495, 414)) + [(110, 414)], "white")
d.polygon(
    curve((80, 236), (181, -45), (519, 83), (481, 386))
    + [(426, 386)]
    + curve((426, 386), (445, 105), (207, 59), (132, 235)),
    scarlet,
)
d.polygon(
    curve((20, 363), (23, 241), (80, 201), (106, 199))
    + [(354, 209), (399, 291), (153, 410)]
    + curve((153, 410), (72, 424), (25, 410), (20, 363)),
    "white",
)
d.polygon(
    curve((40, 327), (60, 216), (98, 212), (149, 216))
    + [(102, 327)]
    + curve((102, 327), (77, 336), (43, 334), (40, 327)),
    ink,
)
d.polygon([(127, 307), (161, 225), (331, 227), (345, 237), (203, 242)], ink)
for j in range(5):
    x = 212 + 24 * j
    d.polygon([(x, 246), (x + 18, 245), (x + 15, 271 - j * 3), (x - 5, 278 - j * 3)], ink)
for i in range(3):
    d.polygon(
        curve((31 + i * 8, 336 + 24 * i), (104, 389 + 19 * i), (240, 269 + 32 * i), (406, 273 + 9 * i))
        + curve((406, 273 + 9 * i), (255, 275 + 36 * i), (99, 421 + 21 * i), (32 + i * 8, 354 + 23 * i)),
        ink,
    )
d.polygon([(198, 396), (239, 370), (481, 370), (480, 395)], ink)
d.polygon(
    [
        (250, 358),
        (376, 295),
        (352, 330),
        (419, 299),
        (388, 358),
        (362, 358),
        (380, 331),
        (321, 358),
        (304, 358),
        (322, 334),
        (277, 358),
    ],
    scarlet,
)
lettering(768, 256, "014", 244)
for i in range(6):
    lettering(1280 + (i % 2) * 512, 84 + 168 * (i // 2), str(1000 * (i + 1) + 14), 138, "#263235")
for i, name in enumerate(["Motijheel", "Uttara North"]):
    x = i * 1024
    d.rectangle((x, 512, x + 1023, 1023), "#090e12")
    atlas.alpha_composite(bengali(["মতিঝিল", "উত্তরা উত্তর"][i]).crop((512, 0, 1536, 220)), (x, 553))
    lettering(x + 512, 860, name, 93 if not i else 85, "#ffb539")
    for j in range(2, 1024, 7):
        d.line((x + j, 512, x + j, 1023), "#221710", 1)
    for j in range(514, 1024, 8):
        d.line((x, j, x + 1023, j), "#362010", 2)

# Passenger instruction and the two pedestrian silhouettes, shaped with Windows Uniscribe.
d.rectangle((0, 1030, 512, 1166), "#fffef7", "#df4928", 5)
d.rectangle((12, 1041, 130, 1156), "white", "#121b23", 4)
for x, sgn in [(51, 1), (92, -1)]:
    d.ellipse((x - 9, 1050, x + 9, 1068), "#111820")
    d.line([(x, 1071), (x, 1108)], "#111820", 14)
    for j in (-1, 1):
        d.line([(x, 1105), (x + j * 15, 1144)], "#111820", 8)
    d.line([(x + sgn * 16, 1100), (x, 1075), (x - sgn * 16, 1104)], "#111820", 6)
label = bengali("আগে নামতে দিন, পরে উঠুন")
label = label.crop(label.getbbox()).resize((343, 47), Image.Resampling.LANCZOS)
atlas.paste("#161d20", (149, 1043, 492, 1090), label.getchannel("A"))
d.line((138, 1099, 500, 1099), "#333333", 2)
for i, text in enumerate(["Let Passengers Get off the Train", "Before Boarding"]):
    d.text((147, 1102 + i * 24), text, font=ImageFont.truetype("arialbd.ttf", 22), fill="#161d20")
d.rectangle((530, 1030, 1042, 1250), "#141314")
lettering(786, 1134, "6405", 170, "#ffae34")
for x in range(531, 1042, 6):
    d.line((x, 1032, x, 1249), "#37200e", 1)
for y in range(1032, 1249, 6):
    d.line((531, y, 1041, y), "#37200e", 1)
# Emergency release instruction plate and perforated battery box covers.
d.rectangle((1060, 1040, 1210, 1320), "#b42027", "white", 6)
d.rectangle((1072, 1055, 1123, 1305), "white")
for y in range(1068, 1301, 42):
    d.line((1133, y, 1195, y), "white", 5)
    d.line((1133, y + 11, 1180, y + 11), "white", 3)
    d.polygon([(1080, y + 18), (1096, y - 5), (1113, y + 18)], "#c12c32")
d.rectangle((1230, 1040, 2047, 1520), "#777a7a")
for y in range(1050, 1518, 14):
    for x in range(1238 + (y // 14 % 2) * 7, 2042, 14):
        d.ellipse((x - 5, y - 6, x + 5, y + 5), "#151c1e")
atlas.save(root / "markings.png")

# One 1.125 m repeat along the car. Lower half of the map covers the 3 m wall,
# upper half is the smoother drawn steel of the doors, frames and roof.
import numpy as np

rng = np.random.default_rng(6)
H, W = 3072, 640
z, y = np.meshgrid(np.arange(W) * 1.125 / W, 0.8 + (1 - (np.arange(H) + 0.5) / H) * 6)


def noise(w, h):
    return np.asarray(
        Image.fromarray(rng.normal(size=(h, w)).astype("f")).resize((W, H), Image.Resampling.BILINEAR)
    )


body = y < 3.8
brush = noise(28, H) * 5 + noise(4, H) * 3 + noise(W, H) * 2
roll = noise(16, 5) * 6 + noise(36, 6) * 2.5
lower = np.clip((1.93 - y) * 85, 0, 1)
wave = np.sin(z * np.pi * 24 / 1.125 + 0.34 * np.cos(11 * y) + 0.17 * noise(6, 21))
corr = wave * lower
bands = roll + brush + corr * 9
# Shallow spot welds dimple the rolled sheet along the waist and cant rails.
height = 0.000036 * brush + 0.00016 * roll + 0.00065 * corr
for line in [0.962, 1.012, 1.904, 3.271, 3.33, 3.452, 3.494, 3.545]:
    r = np.hypot((z + 0.0375) % 0.075 - 0.0375, y - line) / 0.008
    bands += 20 * np.exp(-(((r - 1) * 4) ** 2)) - 60 * np.exp(-(r**2) * 2)
    height -= 0.0026 * np.exp(-(r**2) * 1.6)
for line in [0.93, 1.934, 1.969, 3.504, 3.56]:
    bands -= 81 * np.exp(-(((y - line) / 0.0028) ** 2))
    height -= 0.0018 * np.exp(-(((y - line) / 0.0036) ** 2))
# Encode micro-slope in tangent space so the glints move with the observer.
dy, du = np.gradient(height, 6 / H, 1.125 / W)
norm = np.stack([-du, dy, np.ones_like(du)], axis=-1)
norm /= np.linalg.norm(norm, axis=-1, keepdims=True)
Image.fromarray(np.clip(norm * 127.5 + 127.5, 0, 255).astype("uint8")).save(root / "rolled.png")
# Brake residue rises from the bogies. Gutter runs and boot scuffs break the
# uniformity of the brushed finish without painting over the vinyl graphics.
fall = np.maximum(0, noise(95, 6) + noise(310, 12) * 0.4)
damp = fall * (3 + 11 * np.exp(-(((y - 3.24) / 0.45) ** 2))) + np.maximum(0, noise(21, 9)) * 5
dust = np.clip((1.64 - y) / 0.78, 0, 1) ** 2 * (24 + noise(14, 13) * 6)
scuff = np.exp(-(((y - 4.27) / 0.16) ** 2)) * np.maximum(0, noise(9, 170) + noise(42, 80)) * 19
grime = damp + dust + scuff
rgb = (236 + bands)[:, :, None] - grime[:, :, None] * [0.77, 0.94, 1.21]
Image.fromarray(np.clip(rgb, 0, 255).astype("uint8")).save(root / "brushed.png")
rough = np.where(body, 72, 55) + brush * 0.95 + roll * 1.2 + grime * 1.17
Image.fromarray(np.clip(rough, 0, 255).astype("uint8")).convert("RGB").save(root / "roughness.png")
