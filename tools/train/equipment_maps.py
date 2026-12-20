"""Relief atlas for the train. All artwork generated in pixel space here."""

from pathlib import Path
from math import cos, sin, pi
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

root = Path(__file__).parent
N = 1024
rng = np.random.default_rng(6405)
paint = Image.new("RGB", (N, N), "#e0dfdc")
height = Image.new("L", (N, N), 142)
ink, relief = ImageDraw.Draw(paint), ImageDraw.Draw(height)


def rect(x, y, w, h, c, l=145, r=0):
    for d, v in [(ink, c), (relief, l)]:
        d.rounded_rectangle((x, y, x + w, y + h), r, v)


def disc(x, y, r, c, l):
    ink.ellipse((x - r, y - r, x + r, y + r), c)
    relief.ellipse((x - r, y - r, x + r, y + r), l)


def screw(x, y):
    disc(x, y, 3, "#666462", 104)
    disc(x, y, 2, "#dcdbda", 176)
    ink.line((x - 1, y + 1, x + 1, y - 1), "#53524e")


def lid(x, y, w, h, c="#e8e7e2"):
    rect(x, y, w, h, "#55575a", 85, 4)
    rect(x + 2, y + 2, w - 4, h - 4, c, 150, 3)
    for a in [x + 7, x + w - 7]:
        for b in [y + 7, y + h - 7]:
            screw(a, b)


# Condenser fan. Draw the blades below the circular safety cage.
lid(4, 4, 504, 504)
for r, c, h in [(229, "#858582", 100), (226, "#cccac5", 170), (218, "#141a1d", 35)]:
    disc(256, 256, r, c, h)
for k in range(9):
    a = k * 2 * pi / 9
    ink.polygon(
        [
            (256 + r * cos(a + t), 256 + r * sin(a + t))
            for r, t in [(26, 0), (148, 0.03), (204, 0.17), (202, 0.52), (100, 0.3), (30, 0.32)]
        ],
        "#555859",
    )
for r in range(42, 217, 10):
    for d, c in [(ink, "#a4a39e"), (relief, 135)]:
        d.ellipse((256 - r, 256 - r, 256 + r, 256 + r), outline=c, width=2)
for a in np.arange(0, 2 * pi, 0.25 * pi):
    for d, c in [(ink, "#bbbbb5"), (relief, 163)]:
        d.line((256, 256, 256 + 222 * cos(a), 256 + 222 * sin(a)), c, 5)
disc(256, 256, 40, "#777977", 132)
disc(256, 256, 35, "#b8b7b4", 169)
for a in np.arange(0, 2 * pi, 0.5 * pi):
    screw(256 + 28 * cos(a), 256 + 28 * sin(a))
# Louver banks and punched stainless sill.
lid(516, 4, 503, 180)
for y in range(17, 157, 30):
    rect(528, y, 479, 25, "#25292b", 46, 2)
    rect(528, y + 18, 479, 7, "#757976", 105)
    rect(528, y + 24, 479, 4, "#f7f5eb", 203)
for x in range(529, 1003, 48):
    rect(x, 171, 37, 6, "#262a29", 83, 3)
for x in [687, 850]:
    rect(x, 6, 6, 162, "#deddd5", 189)
for x in [518, 770]:
    lid(x, 195, 243, 120)
    for y in (207, 301):
        for a in range(x + 33, x + 238, 43):
            screw(a, y)
    rect(x + 89, 245, 60, 13, "#666662", 90, 4)
    rect(x + 93, 249, 52, 9, "#c8c7c3", 169, 4)
# Perforated converter panels, tilted upper intake, electrical cabinets.
lid(517, 325, 502, 181, "#c8c7ca")
for a, b in [(338, 375), (389, 492)]:
    rect(532, a, 471, b - a, "#989895", 135)
    for y in range(a + 4, b - 1, 7):
        for x in range(536 + (y // 7 % 2) * 4, 1002, 8):
            disc(x, y, 3, "#242426", 56)
for x in [3, 260]:
    lid(x, 518, 249, 237, "#d6d7d8")
    for u in [x + 17, x + 215]:
        for y in (548, 690):
            rect(u, y, 16, 34, "#676b6b", 118, 3)
            rect(u + 3, y + 3, 10, 18, "#eeedea", 186, 2)
            screw(u + 8, y + 28)
    rect(x + 42, 553, 44, 24, "#f9bc28", 149)
    ink.polygon([(x + 64, 555), (x + 75, 574), (x + 53, 574)], outline="#211e1b", width=2)
    rect(x + 41, 585, 52, 18, "#42464a", 151)
    for y in range(588, 600, 4):
        ink.line((x + 45, y, x + 87, y), "#bbbec1")
    if x > 10:
        for y in range(555, 703, 9):
            rect(x + 104, y, 91, 6, "#3b4044", 86, 2)
            rect(x + 104, y + 5, 91, 3, "#e8e6df", 162)
# Embossed cast bearing lid, grating, extruded roof, then plain dusty finish.
for r, c, h in [
    (125, "#707270", 116),
    (119, "#c7c5c1", 160),
    (98, "#787878", 109),
    (92, "#b9b8b8", 145),
    (64, "#858383", 131),
    (61, "#cfcfc9", 167),
]:
    disc(128, 896, r, c, h)
for a in np.arange(0, 2 * pi, pi / 3):
    x, y = 128 + 81 * cos(a), 896 + 81 * sin(a)
    disc(x, y, 13, "#636666", 116)
    for d, c in [(ink, "#e7e5df"), (relief, 195)]:
        d.regular_polygon((x, y, 10), 6, fill=c)
for x in range(261, 508, 12):
    rect(x, 774, 8, 243, "#797b79", 90)
for y in range(775, 1018, 26):
    rect(260, y, 249, 3, "#d0cecb", 132)
for x in range(518, 1023, 84):
    rect(x, 518, 10, 236, "#9c9c97", 111)
    rect(x + 10, 518, 8, 236, "#faf9f2", 168)
for y in [528, 742]:
    for x in range(538, 1022, 84):
        screw(x, y)
rect(515, 770, 506, 251, "#f2f1ef")


def noise(w, h):
    return np.array(
        Image.fromarray(rng.normal(size=(h, w)).astype("f")).resize((N, N), Image.Resampling.BILINEAR)
    )


grain = noise(N, N) * 4 + noise(170, 170) * 4
wash = noise(47, 31) * 6 + noise(16, 14) * 6
dirt = np.maximum(0, noise(173, 8) * 7 + wash + grain)
depth = np.array(height, dtype=float)
blur = np.array(height.filter(ImageFilter.GaussianBlur(6)), dtype=float)
ao = np.maximum(0, blur - depth) * 0.54
surface = (
    np.array(paint, dtype=float)
    + (grain + wash * 0.64 - ao)[:, :, None]
    - dirt[:, :, None] * [0.7, 1, 1.42]
)
# Dark particulate deposits, oily edges and road grit on the bogie forgings.
mask = np.zeros((N, N))
mask[773:, 518:] = 1
deposit = np.maximum(0, noise(39, 32) * 17 + noise(197, 191) * 19 + grain * 3 + noise(N, N) * 11)
surface -= mask[:, :, None] * (deposit[:, :, None] * [0.52, 0.66, 0.82] + 16)
dy, dx = np.gradient(
    np.array(height.filter(ImageFilter.GaussianBlur(0.78)), dtype=float) * 0.032
    + grain * 0.009
    + deposit * mask * 0.005
)
norm = np.stack([-dx, dy, np.ones_like(dx)], axis=-1)
norm /= np.linalg.norm(norm, axis=-1, keepdims=True)
for name, values in [("equipment", surface), ("equipment-normal", 127.5 + norm * 127.5)]:
    Image.fromarray(np.clip(values, 0, 255).astype("uint8")).save(root / (name + ".png"))
