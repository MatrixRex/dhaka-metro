# Draws labelled box unwraps (TOP above FRONT; LEFT FRONT RIGHT BACK in a row) on magenta, at real
# proportions, for an image model to texture. Writes <name>-template.png and <name>-faces.json.
import json, sys
from PIL import Image, ImageDraw, ImageFont

CW, CH = 3061, 1312  # the model's 21:9 output
COLOURS = {'top': (250, 220, 90), 'left': (90, 170, 250), 'front': (120, 220, 120), 'right': (250, 150, 90), 'back': (190, 190, 190)}


def template(out, name, w, h, d):
    s = 0.96 * min(CW / (2 * w + 2 * d), CH / (h + d))
    ox, oy = (CW - (2 * w + 2 * d) * s) / 2, (CH - (h + d) * s) / 2
    x = [round(ox + v * s) for v in (0, d, d + w, 2 * d + w, 2 * d + 2 * w)]
    y = [round(oy + v * s) for v in (0, d, d + h)]
    faces = {'top': (x[1], y[0], x[2], y[1]), 'left': (x[0], y[1], x[1], y[2]), 'front': (x[1], y[1], x[2], y[2]),
             'right': (x[2], y[1], x[3], y[2]), 'back': (x[3], y[1], x[4], y[2])}
    im = Image.new('RGB', (CW, CH), (255, 0, 255))
    draw = ImageDraw.Draw(im)
    font = ImageFont.truetype('arialbd.ttf', 70)
    for key, r in faces.items():
        draw.rectangle(r, fill=COLOURS[key], outline=(0, 0, 0), width=8)
        draw.text(((r[0] + r[2]) // 2, (r[1] + r[3]) // 2), key.upper(), fill=(0, 0, 0), font=font, anchor='mm')
    im.save(f'{out}/{name}-template.png')
    with open(f'{out}/{name}-faces.json', 'w') as f:
        json.dump(faces, f)


def wrap(out, name, around, length, bands=()):
    """A turned object: SIDE goes once round it (`around` m wide, `length` m from bottom to top), TOP is a disc."""
    s = min(1220 / length, 2050 / around)
    w, h = round(around * s), round(length * s)
    disc = min(CW - w - 150, 860)
    x0 = (CW - w - disc - 70) // 2
    y0 = (CH - h) // 2
    faces = {'side': (x0, y0, x0 + w, y0 + h), 'top': (x0 + w + 70, (CH - disc) // 2, x0 + w + 70 + disc, (CH - disc) // 2 + disc)}
    im = Image.new('RGB', (CW, CH), (255, 0, 255))
    draw = ImageDraw.Draw(im)
    font = ImageFont.truetype('arialbd.ttf', 70)
    draw.rectangle(faces['side'], fill=COLOURS['front'], outline=(0, 0, 0), width=8)
    # zones of the side, as heights from its bottom edge: (from, to, colour, label)
    for lo, hi, colour, label in bands:
        box = (x0, round(y0 + h * (1 - hi)), x0 + w, round(y0 + h * (1 - lo)))
        draw.rectangle(box, fill=colour, outline=(0, 0, 0), width=8)
        draw.text((x0 + w // 4, (box[1] + box[3]) // 2), label, fill=(0, 0, 0), font=font, anchor='mm')
    draw.ellipse(faces['top'], fill=COLOURS['top'], outline=(0, 0, 0), width=8)
    for key, text in ((() if bands else (('side', 'SIDE (wraps all round)'),)) + (('top', 'TOP'),)):
        r = faces[key]
        draw.text(((r[0] + r[2]) // 2, (r[1] + r[3]) // 2), text, fill=(0, 0, 0), font=font, anchor='mm')
    im.save(f'{out}/{name}-template.png')
    with open(f'{out}/{name}-faces.json', 'w') as f:
        json.dump(faces, f)


def grid(out, name, labels, w=920, h=460):
    """Several side wraps of one size on a single sheet, three to a row."""
    rows = (len(labels) + 2) // 3
    gx, gy = 70, 130
    x0, y0 = (CW - 3 * w - 2 * gx) // 2, (CH - rows * h - (rows - 1) * gy) // 2
    faces = {}
    im = Image.new('RGB', (CW, CH), (255, 0, 255))
    draw = ImageDraw.Draw(im)
    font = ImageFont.truetype('arialbd.ttf', 56)
    for i, label in enumerate(labels):
        x, y = x0 + (i % 3) * (w + gx), y0 + (i // 3) * (h + gy)
        faces[str(i)] = (x, y, x + w, y + h)
        draw.rectangle(faces[str(i)], fill=COLOURS['back'], outline=(0, 0, 0), width=8)
        draw.text((x + w // 2, y + h // 2), label, fill=(0, 0, 0), font=font, anchor='mm')
    im.save(f'{out}/{name}-template.png')
    with open(f'{out}/{name}-faces.json', 'w') as f:
        json.dump(faces, f)


if __name__ == '__main__':
    out = sys.argv[1]
    template(out, 'crate-green', 0.327, 0.312, 0.30)
    template(out, 'crate-cola', 0.327, 0.312, 0.30)
    template(out, 'carton', 0.29, 0.28, 0.34)
    template(out, 'waterpack', 0.29, 0.18, 0.24)
    grid(out, 'jars', ['1 ROUND BISCUITS', '2 GREEN CANDY', '3 NUT MIX', '4 CRACKERS', '5 COOKIES', '6 PINK CANDY'])
    wrap(out, 'jug', 0.75, 0.52)
    wrap(out, 'gas', 0.97, 0.50, ((0, 0.11, (214, 60, 45), 'FOOT RING'), (0.11, 0.66, (190, 214, 50), 'BODY'), (0.66, 1, (214, 60, 45), 'SHOULDER AND COLLAR')))
    wrap(out, 'sack-rice', 0.92, 0.48)
    wrap(out, 'sack-lentil', 0.92, 0.48)
    wrap(out, 'sack-tied', 0.80, 0.42)
