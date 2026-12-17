# Master prompt: tree branch texture (Gemini image)

Fill the five `{...}` slots and paste into Gemini image generation, 1:1, highest resolution.

```text
Photorealistic texture-atlas cut-out of ONE single tree branch: {SPECIES}.

SUBJECT
One real branch of {SPECIES}, about {SIZE} long in real life, botanically accurate:
- leaves: {LEAVES}
- flowers or fruit: {EXTRAS}
- bark: {BARK}

COMPOSITION (strict)
- Square 1:1 image, highest resolution.
- Exactly one main stem. It runs OUT OF THE FRAME through the BOTTOM EDGE at the exact horizontal CENTRE (50% of width), sliced off by the image border.
- The main stem runs straight up, vertical, to about two thirds of the height. No lean, no S-curve.
- Side twigs fork left and right in a balanced, roughly symmetric fan.
- The whole branch fills about 90% of the frame. Nothing is cropped at the left, right or top; only the stem crosses the bottom edge.
- Leaves spread flat, facing the camera, like a pressed herbarium specimen with a little natural overlap. Small gaps between leaf clusters stay open so the background shows through.

CAMERA AND LIGHT
- Straight-on orthographic view, no perspective, everything in sharp focus, no depth of field.
- Perfectly flat, even, shadowless light, like an albedo map scan: no cast shadows, no rim light, no glare, no dark interior, no vignetting.
- Natural true-to-life colour, medium brightness, not oversaturated.

BACKGROUND (strict)
- Transparent background: output a PNG with a real alpha channel, fully transparent everywhere outside the branch.
- Crisp clean edges with no white halo, no fringe, no glow, no shadow, no floor.

Do NOT include: a whole tree or trunk, a pot, hands, sky, ground, text, labels, watermark, border, frame, a second branch, loose floating leaves.
```

## Top view (trees with flat leaf fans: krishnachura, rain tree)

These cards lie almost flat in the crown, so the picture must be seen from above. The editor swaps the block below in place of
the COMPOSITION and CAMERA AND LIGHT sections.

```topview
COMPOSITION (strict)
- Square 1:1 image, highest resolution.
- TOP VIEW: one horizontal branch seen from directly above, looking straight down on it. It is NOT a side view, a sapling or a small tree.
- Gravity acts away from the camera, so nothing hangs toward the bottom of the image. Leaves and flower clusters radiate outward from the twigs in every direction, lying open and facing up at the camera.
- One thin main stem enters through the BOTTOM EDGE at the exact horizontal CENTRE (50% of width), runs straight up, and is mostly hidden under the foliage. No thick trunk and no long bare stem: foliage starts within the lowest fifth of the frame.
- The outline is a broad, roughly balanced fan that fills about 90% of the frame. Nothing is cropped at the left, right or top.
- Flowers, if any, lie on top of the leaves, mostly in the outer half, with green leaves visible between the clusters.
- Small gaps between leaf clusters stay open so the background shows through.

CAMERA AND LIGHT
- Orthographic, straight down, no perspective, everything in sharp focus, no depth of field.
- Flat albedo like a material scan: completely even diffuse light. No sunlit side, no darker lower or inner leaves, no cast or contact shadows, no highlights, no gradient across the branch.
- Natural true-to-life colour, medium brightness, not oversaturated. All green leaves share the same overall brightness.
```

## Hanging sprig (trees with long drooping twigs: debdaru)

One narrow twig with leaves down both sides. The crown hangs it downwards, so it is drawn growing upwards.
The editor swaps the block below in place of the COMPOSITION and CAMERA AND LIGHT sections.

```frond
COMPOSITION (strict)
- Square 1:1 image, highest resolution.
- ONE single long thin twig, NOT a whole branch: no side twigs, no forks, no flowers or fruit.
- The twig enters through the BOTTOM EDGE at the exact horizontal CENTRE (50% of width) and runs straight up to near the top.
- About 25 long leaves grow alternately from both sides of the twig, each angled 30 to 50 degrees from the twig and pointing toward its tip, like a feather.
- The whole sprig is tall and narrow: about twice as tall as it is wide, centred, with empty space left and right. Nothing is cropped.
- Every leaf is clearly separated at its tip, with small gaps between leaves.

CAMERA AND LIGHT
- Straight-on orthographic view, no perspective, everything in sharp focus, no depth of field.
- Flat albedo like a material scan: completely even diffuse light, no cast shadows, no highlights, no gradient.
- Natural true-to-life colour, medium brightness, not oversaturated.
```

## Slots

| Slot | What to write | Example |
|---|---|---|
| `{SPECIES}` | Local name and Latin name, plus the season if it matters | `Mango (Mangifera indica)` |
| `{SIZE}` | Real length of the branch | `70 cm` |
| `{LEAVES}` | Shape, size, arrangement, colour | `long lance-shaped leathery leaves 20-30 cm, drooping whorls at twig tips, dark green, a few copper young ones` |
| `{EXTRAS}` | Flowers or fruit, how many and where, or `none` | `none` |
| `{BARK}` | Colour and texture | `brown-grey, lightly fissured` |

## Cut out the background

    python key.py gemini-output.jpg branch-<species>.png 1024

It removes the magenta or blue, cleans the colour spill and puts the stem at the bottom centre.

## Tips

- Change only the slots. The composition, light and background lines are what keep the card usable.
- For a plain-leaf partner card, set `{EXTRAS}` to `none`. It will not match the flowered card twig for twig;
  to get a match, give Gemini the flowered image and ask it to remove the flowers and change nothing else (untested).
- Tiny compound leaflets can pick up a slight brown cast from magenta.
- Blue gives darker, teal leaves, so keep it for the flower colours that need it.

## Tested (Gemini CLI image tool, 1024 px JPG)

- Mango and krishnachura on magenta: good (`*-gemini.jpg`, `*-card.png`). The `prompt-*.txt` files hold
  exactly what was sent; these two used an earlier stem sentence, and the stem stopped just short of the bottom edge.
- Krishnachura on blue with the current stem sentence: the stem reached the edge.

## Transparent images from the Gemini app

The app returns real transparency, but the soft edge pixels are often whitish (a white fringe). Run the same script, which detects transparency, repaints the edge pixels with the nearest solid colour and places the stem at the bottom centre:

    python key.py gemini-app.png output-card.png

