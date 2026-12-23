# Bangla lettering for vehicle textures

Paints a line of hand-painted Bangla on a texture. The letters share one damage mask with the paint under them, so scratches and chips go through both. Dirt lies on top, and edges are softened to the atlas resolution.

```powershell
python tools/vehicle-preview/lettering/letter.py paint.png out.png --text "ধন্যবাদ" --colour 122,24,22 `
  --style sign --quad 10,8,210,14,208,60,12,58 --outline 240,230,200,0.05 --shadow 30,30,30,0.03,0.04 --wear 0.4 --seed 3 --texel 4
```

```python
sys.path.append('tools/vehicle-preview/lettering')
from letter import letter
picture = letter(picture, quad, 'ধন্যবাদ', (122, 24, 22), style='sign', wear=.4, seed=3, texel=4)
```

- `quad`: four corners in pixels, clockwise from the top left as the text is read. It may lean or narrow. The text keeps its shape within `stretch`.
- `outline` is a colour and a width in ems; `shadow` is a colour and its offset right and down in ems.
- `wear` runs from 0, fresh, to 1, nearly gone. `texel` is the number of picture pixels per final atlas pixel: draw large, then reduce.
- `clean` is the undamaged paint's colour. Where the picture is far from it, such as rust, the letters have gone too.

Needs NumPy, Pillow, `npm ci` and installed Chrome. Chrome does the shaping (HarfBuzz), because Pillow on its own breaks conjuncts.

## Rules

- Only the texts in `ALLOWED` can be painted. No company names, phone numbers, routes or plates. Use them sparingly.
- To add a text, add it to `ALLOWED`, run `letter.py --proof <folder outside the repository>` and read every letter and conjunct at full size.
- Never mirror a tile that has text. Give both sides of a vehicle the tile the right way round, or, across a mirrored panel, give one half a tile of its own ([bus](../bus/README.md#lettering), [CNG](../cng/README.md)).
- Only the pickup, the bus and the CNG carry text.
- Judge the result on the model from about 10 m. If it does not read there, make it bigger or leave it out.

## Fonts

|Style|Font|Licence|
|---|---|---|
|`sign`|Baloo Da 2, weight 800, `@fontsource/baloo-da-2`|SIL Open Font License 1.1|
|`plain`|Noto Sans Bengali, weight 900, `@fontsource/noto-sans-bengali`|SIL Open Font License 1.1|

Both come from npm. No font file is in the repository, and the game loads neither for this.
