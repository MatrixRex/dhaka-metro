"""Surface samples and printed artwork for the MRT Line 6 passenger saloon.

Writes PNGs and rects.json to <temp>/mrt6-saloon-maps for tools/train/saloon.py.
Every brand on the adverts is invented. No photo pixels are used.
"""

from pathlib import Path
from tempfile import gettempdir
from subprocess import run
from math import sin, cos, pi
import json
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = Path(gettempdir()) / "mrt6-saloon-maps"
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(616)


def noise(n, size):
    a = Image.fromarray(rng.standard_normal((n, n)).astype("f"))
    return np.asarray(a.resize((size, size), Image.Resampling.BICUBIC))


def save(a, name):
    a = np.clip(a, 0, 255).astype("uint8")
    if a.ndim == 2 and "-" not in name:
        a = np.repeat(a[:, :, None], 3, axis=2)  # base maps as RGB, which Blender writes as WebP
    Image.fromarray(a).save(out / (name + ".png"))


def normals(h, k):
    n = np.stack(
        [(np.roll(h, 1, axis=1) - np.roll(h, -1, axis=1)) * k, (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * k]
        + [np.ones_like(h)],
        axis=2,
    )
    return 128 + 127 * n / np.linalg.norm(n, axis=2)[:, :, None]


# ---------------------------------------------------------------- tiled surfaces
size = 512
yy, xx = np.indices((size, size))
# Painted FRP and liners: fine orange peel only. Any broad smudge in these tiled maps,
# in the gloss above all (the trough highlights magnify it), prints a cloudy blotch over
# every wall and ceiling. Tinted per vertex.
peel = noise(170, size) + 0.5 * noise(340, size)
save(246 + 2 * peel, "panel")
save(118 + 5 * peel, "panel-rough")
# Only the broad peel reaches the normal map: texel-sized bumps sparkle on the glossy seats.
soft = (peel + np.roll(peel, 1, 0) + np.roll(peel, -1, 0) + np.roll(peel, 1, 1) + np.roll(peel, -1, 1)) / 5
save(normals(soft, 0.025), "panel-normal")

# Brushed stainless and satin aluminium: grain along U (along the tube or the frame).
scratch = Image.fromarray(rng.standard_normal((size, size // 16)).astype("f")).resize((size, size), Image.Resampling.BILINEAR)
brushed = np.asarray(scratch).T.copy() * 0.8 + 0.35 * rng.standard_normal((size, size))
brushed = (brushed + np.roll(brushed, 1, axis=1) + np.roll(brushed, -1, axis=1)) / 3
smear = noise(5, size)
# Only a faint broad smear: the door leaves and jambs read as clean brushed steel.
save(236 + 7 * brushed + 1.5 * smear, "metal")
save(70 + 12 * brushed + 4 * smear, "metal-rough")
save(normals(brushed, 0.025), "metal-normal")

# Vinyl floor, 2 m repeat on 1024 px: light grey with dark and white flecks, scuffs.
fs = 1024
fl = np.asarray(Image.fromarray(rng.standard_normal((fs, fs)).astype("f")))
chips = np.asarray(Image.fromarray(rng.standard_normal((fs // 2, fs // 2)).astype("f")).resize((fs, fs), Image.Resampling.NEAREST))
cloud = np.asarray(Image.fromarray(rng.standard_normal((9, 9)).astype("f")).resize((fs, fs), Image.Resampling.BICUBIC))
marks = Image.new("L", (fs, fs))
d = ImageDraw.Draw(marks)
for _ in range(140):
    u, v = rng.integers(0, fs, 2)
    a = rng.uniform(0, pi)
    length = rng.integers(20, 120)
    d.line((u, v, u + cos(a) * length, v + sin(a) * length * 0.3), int(rng.integers(10, 60)), 3)
scuff = np.asarray(marks.filter(ImageFilter.GaussianBlur(2))).astype(float)
tone = 222 + 3 * fl + 6 * cloud - 0.35 * scuff
tone -= 70 * (chips > 2.0)
tone += 22 * (chips < -2.1)
save(tone, "floor")
save(168 + 8 * fl - 0.6 * scuff + 5 * cloud, "floor-rough")
save(normals(fl * 0.4 + 2.5 * (chips > 2.0), 0.03), "floor-normal")

# LED diffuser: bright opal centre, darker edge, faint LED pitch.
dw, dh = 256, 64
v = np.linspace(-1, 1, dh)[:, None]
u = np.arange(dw)[None, :]
diff = 0.82 + 0.18 * np.cos(v * pi / 2) ** 2 + 0.015 * np.cos(u * 2 * pi / 16)
save(np.repeat((255 * np.clip(diff, 0, 1))[:, :, None], 3, axis=2), "light")

# ---------------------------------------------------------------- printed atlas


def font(px, bold=True):
    return ImageFont.truetype("arialbd.ttf" if bold else "arial.ttf", px)


def text(d, x, y, label, px, ink="white", anchor="mm", bold=True, width=None):
    f = font(px, bold)
    if width and f.getlength(label) > width:
        f = font(int(px * width / f.getlength(label)), bold)
    d.text((x, y), label, fill=ink, font=f, anchor=anchor)


# All Bangla strings are shaped in one GDI+ call (Nirmala UI), then pasted as masks.
BN = {}


def bn(label):
    BN.setdefault(label, None)
    return label


strings = [
    "অগ্রাধিকার আসন",
    "পানাহার নিষেধ", "ধূমপান নিষেধ", "জরুরি কল বোতাম", "জরুরি বহির্গমন", "চলাচলের পথে দাঁড়াবেন না",
    "সাবধান! ট্রেন ও প্ল্যাটফর্মের মাঝে ফাঁক", "দরজায় হেলান দিবেন না", "দরজা থেকে হাত দূরে রাখুন",
    "জরুরি দরজা খোলার নির্দেশিকা", "ঢাকনা খুলুন", "হাতল নিচে টানুন", "দরজা দুই দিকে টানুন",
    "লাইন ৬", "শারীরিক প্রতিবন্ধী, বয়স্ক ও অন্তঃসত্ত্বা যাত্রী", "বন্ধ হওয়া দরজা থেকে দূরে থাকুন",
    "উত্তরা উত্তর", "উত্তরা মধ্য", "উত্তরা দক্ষিণ", "পল্লবী", "মিরপুর ১১", "মিরপুর ১০", "কাজীপাড়া",
    "শেওড়াপাড়া", "আগারগাঁও", "বিজয় সরণি", "ফার্মগেট", "কারওয়ান বাজার", "শাহবাগ", "ঢাকা বিশ্ববিদ্যালয়",
    "বাংলাদেশ সচিবালয়", "মতিঝিল", "বিশেষ চাহিদা সম্পন্ন এবং প্রবীণ ব্যক্তিগণ",
]
src = out / "bn.json"
src.write_text(json.dumps(strings, ensure_ascii=False), encoding="utf-8")
script = f"""
Add-Type -AssemblyName System.Drawing
$list = Get-Content -Raw -Encoding UTF8 '{src}' | ConvertFrom-Json
$f = New-Object Drawing.Font 'Nirmala UI',96,([Drawing.FontStyle]::Bold)
for ($k = 0; $k -lt $list.Count; $k++) {{
  $i = New-Object Drawing.Bitmap 4400,260
  $g = [Drawing.Graphics]::FromImage($i)
  $g.TextRenderingHint = 'AntiAliasGridFit'
  $g.DrawString($list[$k], $f, [Drawing.Brushes]::Black, 0, 0)
  $i.Save('{out}\\bn' + $k + '.png', [Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $i.Dispose()
}}
"""
run(["powershell", "-NoProfile", "-Command", script], check=True)
for k, s in enumerate(strings):
    m = Image.open(out / f"bn{k}.png").getchannel("A")
    BN[s] = m.crop(m.getbbox())


def bangla(im, x, y, label, height=None, width=None, ink="white", anchor="mm"):
    mask = BN[label]
    w, h = mask.size
    scale = (height / h) if height else (width / w)
    if width and w * scale > width:
        scale = width / w
    mask = mask.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.Resampling.LANCZOS)
    w, h = mask.size
    ox = x - w // 2 if anchor[0] == "m" else x if anchor[0] == "l" else x - w
    im.paste(ink, (ox, y - h // 2, ox + w, y - h // 2 + h), mask)


atlas = Image.new("RGB", (2048, 2048), "#e9e6dc")
relief = Image.new("L", (2048, 2048), 0)
rects = {}


pending = []


def tile(name, im, radius=0, raised=True):
    pending.append((name, im, radius, raised))


def pack():
    # Tallest first on shelves, so the many small stickers fill the rows.
    cx = cy = row = 0
    for name, im, radius, raised in sorted(pending, key=lambda t: -t[1].size[1]):
        w, h = im.size
        if cx + w > atlas.width:
            cy += row + 6
            cx = row = 0
        assert cy + h <= atlas.height, name
        atlas.paste(im, (cx, cy))
        if raised:
            r = Image.new("L", (w, h), 0)
            ImageDraw.Draw(r).rounded_rectangle((1, 1, w - 2, h - 2), radius, 255)
            relief.paste(r, (cx, cy))
        rects[name] = (cx + 2, cy + 2, w - 4, h - 4)
        cx += w + 6
        row = max(row, h)


def rounded(w, h, fill, r, outline=None, width=0, back=(233, 230, 220)):
    im = Image.new("RGB", (w, h), back)
    ImageDraw.Draw(im).rounded_rectangle((0, 0, w - 1, h - 1), r, fill, outline, width)
    return im


def person(d, x, y, s, ink, kind="stand"):
    """Plain pictogram figure, head at (x, y), s = height in px."""
    r = s * 0.09
    d.ellipse((x - r, y - r, x + r, y + r), ink)
    body = s * 0.34
    lw = max(2, int(s * 0.075))
    if kind == "cane":
        d.line((x, y + r, x - s * 0.06, y + r + body), ink, lw)
        d.line((x - s * 0.06, y + r + body, x - s * 0.15, y + s * 0.95), ink, lw)
        d.line((x - s * 0.06, y + r + body, x + s * 0.06, y + s * 0.95), ink, lw)
        d.line((x, y + r + s * 0.1, x + s * 0.2, y + r + s * 0.3), ink, lw)
        d.line((x + s * 0.2, y + r + s * 0.3, x + s * 0.26, y + s * 0.95), ink, max(2, lw // 2))
        return
    if kind == "pregnant":
        d.line((x, y + r, x, y + r + body), ink, lw)
        d.ellipse((x - s * 0.02, y + r + s * 0.12, x + s * 0.16, y + r + s * 0.32), ink)
    else:
        d.line((x, y + r, x, y + r + body), ink, lw)
    d.line((x, y + r + body, x - s * 0.1, y + s * 0.95), ink, lw)
    d.line((x, y + r + body, x + s * 0.1, y + s * 0.95), ink, lw)
    d.line((x, y + r + s * 0.1, x - s * 0.16, y + r + s * 0.36), ink, lw)
    d.line((x, y + r + s * 0.1, x + s * 0.16, y + r + s * 0.36), ink, lw)
    if kind == "child":
        d.line((x + s * 0.16, y + r + s * 0.36, x + s * 0.3, y + r + s * 0.3), ink, lw)
        cr = r * 0.7
        d.ellipse((x + s * 0.35 - cr, y + s * 0.3 - cr, x + s * 0.35 + cr, y + s * 0.3 + cr), ink)
        d.line((x + s * 0.35, y + s * 0.36, x + s * 0.35, y + s * 0.62), ink, lw)
        d.line((x + s * 0.35, y + s * 0.62, x + s * 0.3, y + s * 0.95), ink, lw)
        d.line((x + s * 0.35, y + s * 0.62, x + s * 0.42, y + s * 0.95), ink, lw)


cream, green, red, ink = "#f2f0e8", "#0d5c43", "#b8252a", "#1d2226"

# No adverts: the saloon carries only safety, route and door information.

# Priority seats, after the door photo: teal panel, five pictograms on white, the Bangla and
# English line with an arrow towards the seats (0.33 m x 0.24 m). One tile per arrow side.
teal = "#0f7668"
for name, arrow in (("priority", -1), ("priorityR", 1)):
    im = Image.new("RGB", (512, 372), teal)
    d = ImageDraw.Draw(im)
    bangla(im, 256, 24, "অগ্রাধিকার আসন", height=22)
    text(d, 256, 50, "Priority Seats", 15, bold=False)
    d.rounded_rectangle((16, 68, 496, 262), 14, "#f4f5f2")
    for k, kind in enumerate(["stand", "cane", "cane", "pregnant", "child"]):
        person(d, 74 + k * 88, 98, 140, teal, kind)
    ax = 34 if arrow < 0 else 478
    d.polygon([(ax + 18 * arrow, 296), (ax, 279), (ax, 290), (ax - 18 * arrow, 290), (ax - 18 * arrow, 302), (ax, 302), (ax, 313)], "white")
    bangla(im, 256 - arrow * 22, 296, "বিশেষ চাহিদা সম্পন্ন এবং প্রবীণ ব্যক্তিগণ", height=30, width=400)
    text(d, 256, 342, "Persons with Special Needs & Elderly People", 21, width=470)
    tile(name, im, 10)

# No eating / no smoking stacked (0.075 m x 0.19 m).
im = Image.new("RGB", (160, 400), "#ffffff")
d = ImageDraw.Draw(im)
d.rectangle((3, 3, 156, 396), outline=red, width=5)
for k, (label, latin) in enumerate([("পানাহার নিষেধ", "No Eating or Drinking"), ("ধূমপান নিষেধ", "No Smoking")]):
    y0 = 20 + k * 190
    d.ellipse((35, y0, 125, y0 + 90), outline=red, width=9)
    if k:
        d.rectangle((55, y0 + 42, 105, y0 + 52), "#333")
        d.line((108, y0 + 40, 110, y0 + 28), "#999", 3)
    else:
        d.rectangle((70, y0 + 25, 90, y0 + 70), "#333")
        d.ellipse((62, y0 + 18, 98, y0 + 32), "#333")
    d.line((48, y0 + 14, 112, y0 + 76), red, 9)
    bangla(im, 80, y0 + 116, label, width=130, ink="#222")
    text(d, 80, y0 + 146, latin, 12, "#222", width=140, bold=False)
tile("noeat", im, 2)

# Emergency call button decal (0.12 m x 0.14 m).
im = Image.new("RGB", (256, 300), red)
d = ImageDraw.Draw(im)
bangla(im, 128, 46, "জরুরি কল বোতাম", width=220)
text(d, 128, 92, "Emergency Call Button", 20)
d.rounded_rectangle((60, 120, 196, 270), 14, "#ffffff")
d.ellipse((92, 150, 164, 222), red)
text(d, 128, 248, "PUSH", 22, red)
tile("call", im, 12)

# Emergency door opening instructions (0.13 m x 0.18 m).
im = Image.new("RGB", (300, 420), "#b72622")
d = ImageDraw.Draw(im)
bangla(im, 150, 22, "জরুরি দরজা খোলার নির্দেশিকা", width=270)
text(d, 150, 50, "Emergency Door Open Instructions", 15)
for k, (b, e) in enumerate([("ঢাকনা খুলুন", "Open the cover"), ("হাতল নিচে টানুন", "Pull the handle down"), ("দরজা দুই দিকে টানুন", "Pull doors apart")]):
    y0 = 72 + k * 114
    d.rectangle((14, y0, 96, y0 + 96), "#ffffff")
    if k == 0:
        d.rectangle((28, y0 + 16, 82, y0 + 80), outline="#b72622", width=4)
        d.line((28, y0 + 16, 82, y0 + 80), "#b72622", 3)
    elif k == 1:
        d.rectangle((44, y0 + 14, 60, y0 + 60), "#b72622")
        d.polygon([(34, y0 + 60), (70, y0 + 60), (52, y0 + 86)], "#b72622")
    else:
        d.rectangle((24, y0 + 18, 50, y0 + 80), "#999")
        d.rectangle((60, y0 + 18, 86, y0 + 80), "#999")
        d.polygon([(20, y0 + 48), (32, y0 + 38), (32, y0 + 58)], "#b72622")
        d.polygon([(90, y0 + 48), (78, y0 + 38), (78, y0 + 58)], "#b72622")
    bangla(im, 198, y0 + 34, b, width=180)
    text(d, 198, y0 + 70, e, 15, "white", width=185)
tile("emopen", im, 4)

# Caution strip across the top of the left leaf (0.58 m x 0.085 m): mind the gap, then
# stay clear of closing doors, each with its pictogram, as on the real leaves.
im = Image.new("RGB", (952, 140), "#ffffff")
d = ImageDraw.Draw(im)
d.rectangle((3, 3, 948, 136), outline="#c62828", width=5)
d.rectangle((14, 16, 104, 124), outline="#c62828", width=4)
person(d, 44, 26, 84, "#222")
bangla(im, 290, 44, "সাবধান! ট্রেন ও প্ল্যাটফর্মের মাঝে ফাঁক", width=360, ink="#c62828")
text(d, 290, 98, "CAUTION! Mind the Gap Between Train and Platform", 15, "#c62828", width=360)
d.line((478, 14, 478, 126), "#c62828", 3)
bangla(im, 690, 44, "বন্ধ হওয়া দরজা থেকে দূরে থাকুন", width=330, ink="#222")
text(d, 690, 98, "Stay Clear of Closing Doors", 18, "#222", width=330)
d.ellipse((866, 26, 938, 98), outline="#c62828", width=5)
d.rectangle((890, 40, 900, 86), "#555")
d.rectangle((904, 40, 914, 86), "#555")
d.line((874, 34, 930, 90), "#c62828", 5)
tile("gap", im, 2)

# Do not lean on doors (0.26 m x 0.06 m).
im = Image.new("RGB", (420, 96), "#ffffff")
d = ImageDraw.Draw(im)
d.rectangle((3, 3, 416, 92), outline="#c62828", width=5)
bangla(im, 160, 32, "দরজায় হেলান দিবেন না", width=250, ink="#222")
text(d, 160, 70, "Do Not Lean on Doors", 20, "#222")
d.rectangle((330, 12, 404, 84), outline="#c62828", width=4)
person(d, 362, 20, 56, "#222")
d.line((334, 16, 400, 80), "#c62828", 5)
tile("lean", im, 2)

# Keep hands away (0.07 m x 0.10 m).
im = Image.new("RGB", (150, 220), "#ffffff")
d = ImageDraw.Draw(im)
d.rectangle((3, 3, 146, 216), outline="#e64a19", width=6)
d.rectangle((22, 20, 128, 126), "#555")
d.polygon([(40, 110), (110, 60), (120, 74), (50, 124)], "#ffccbc")
d.polygon([(30, 40), (60, 60), (36, 70)], "#e64a19")
bangla(im, 75, 158, "দরজা থেকে হাত দূরে রাখুন", width=128, ink="#222")
text(d, 75, 192, "Keep Hands Away", 15, "#222", width=130)
tile("hands", im, 2)

# Emergency exit (0.22 m x 0.10 m).
im = Image.new("RGB", (420, 200), "#ffffff")
d = ImageDraw.Draw(im)
d.rectangle((3, 3, 416, 196), outline="#1b5e20", width=6)
bangla(im, 120, 70, "জরুরি বহির্গমন", width=200, ink="#1b5e20")
text(d, 120, 130, "Emergency Exit", 26, "#1b5e20")
d.rectangle((250, 20, 404, 180), "#1b8a3a")
d.rectangle((270, 40, 320, 160), "#ffffff")
person(d, 350, 50, 110, "#ffffff")
tile("exit", im, 2)

# Gangway warning (0.20 m x 0.17 m).
im = Image.new("RGB", (300, 256), "#ffffff")
d = ImageDraw.Draw(im)
d.rectangle((4, 4, 295, 251), outline="#c62828", width=8)
bangla(im, 150, 70, "চলাচলের পথে দাঁড়াবেন না", width=250, ink="#c62828")
text(d, 150, 150, "Do Not stay", 34, "#c62828")
text(d, 150, 196, "on the Gangway", 34, "#c62828")
tile("gangway", im, 4)

# Line 6 route strip (1.30 m x 0.163 m) for the end walls.
stations = [
    ("উত্তরা উত্তর", "Uttara North"), ("উত্তরা মধ্য", "Uttara Center"), ("উত্তরা দক্ষিণ", "Uttara South"),
    ("পল্লবী", "Pallabi"), ("মিরপুর ১১", "Mirpur 11"), ("মিরপুর ১০", "Mirpur 10"), ("কাজীপাড়া", "Kazipara"),
    ("শেওড়াপাড়া", "Shewrapara"), ("আগারগাঁও", "Agargaon"), ("বিজয় সরণি", "Bijoy Shoroni"),
    ("ফার্মগেট", "Farmgate"), ("কারওয়ান বাজার", "Karwan Bazar"), ("শাহবাগ", "Shahbagh"),
    ("ঢাকা বিশ্ববিদ্যালয়", "Dhaka University"), ("বাংলাদেশ সচিবালয়", "Bangladesh Secretariat"), ("মতিঝিল", "Motijheel"),
]
im = Image.new("RGB", (1536, 196), "#f4f6eb")
d = ImageDraw.Draw(im)
d.rectangle((0, 0, 170, 196), "#036847")
bangla(im, 85, 50, "লাইন ৬", height=40)
text(d, 85, 130, "6", 100)
d.rectangle((210, 92, 1510, 104), "#06865d")
for k, (b, e) in enumerate(stations):
    x = 222 + k * 82.5
    d.ellipse((x - 13, 85, x + 13, 111), "#cc2033" if k in (0, 15) else "#095f46")
    d.ellipse((x - 6, 92, x + 6, 104), "#ffffff")
    bangla(im, int(x), 58 if k % 2 else 30, b, height=21, width=150, ink="#0c322e")
    text(d, x, 140 if k % 2 else 164, e, 17, "#0c322e", width=150)
tile("route", im, 0)

# Door ID blocks, black on grey (A1-A4 on -X, B1-B4 on +X).
for side in "AB":
    for k in range(1, 5):
        im = Image.new("RGB", (96, 120), "#9aa0a4")
        d = ImageDraw.Draw(im)
        d.rounded_rectangle((12, 16, 84, 104), 10, "#1a1c1e")
        text(d, 48, 60, f"{side}{k}", 40)
        tile(f"id{side}{k}", im, 6)

# Ceiling speaker (perforated square, 0.18 m).
im = Image.new("RGB", (256, 256), "#dde1e3")
d = ImageDraw.Draw(im)
d.rectangle((6, 6, 249, 249), outline="#b9bec1", width=4)
for i in range(20):
    for j in range(20):
        x, y = 22 + i * 11, 22 + j * 11
        d.ellipse((x - 3, y - 3, x + 3, y + 3), "#3b4144")
tile("speaker", im, 0)

# Black return-air slots, one metre long (1024 x 48 px for 1.0 m x 0.045 m).
im = Image.new("RGB", (1016, 48), "#2b2f33")
d = ImageDraw.Draw(im)
for i in range(0, 1016, 16):
    d.rectangle((i + 4, 8, i + 12, 40), "#0d0f10")
tile("slots", im, 0)

# AC supply louvre, for LOD1 and LOD2 (0.55 m x 0.42 m).
im = Image.new("RGB", (512, 384), "#9aa0a3")
d = ImageDraw.Draw(im)
d.rectangle((0, 0, 511, 383), outline="#c9ced1", width=14)
for i in range(13):
    y = 30 + i * 25
    d.rectangle((24, y, 488, y + 12), "#4b5154")
    d.rectangle((24, y + 12, 488, y + 16), "#c5cacd")
tile("louvre", im, 0, raised=False)

# Plain fills for tinted print geometry.
for name, c in [("white", "#f4f4f1"), ("black", "#151719"), ("hatch", "#e6e5de")]:
    tile(name, Image.new("RGB", (32, 32), c), 0, raised=False)

pack()
atlas.save(out / "print.png")
h = np.asarray(relief.filter(ImageFilter.GaussianBlur(1.2))).astype(float) / 255
# Vinyl stickers: glossy face, satin edge; louvre slots read as recesses.
rough = 96 + 30 * (1 - h)
save(rough, "print-rough")
save(normals(h * 2.2, 0.9), "print-normal")
(out / "rects.json").write_text(json.dumps({"size": atlas.size, "rects": rects}))
print("saloon maps ->", out, len(rects), "prints")
