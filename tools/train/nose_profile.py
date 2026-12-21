"""Shared shell and driving room geometry, in game metres."""

from math import cos, pi, sin

WINDSCREENS = ((-1, -0.372, 1.88), (1, 0.948, 0.72))
GLASS_INSET = 0.079
REVEAL = 0.046
EXIT_EDGES = (0.579, 1.323)


def front(x, y):
    # Tangent lead-in to the glazing plane, with the lower valance upright.
    t = max(0, y - 1.69)
    return (x, y, 0.026 + 0.16 * (t * t / 0.64 if t < 0.32 else t - 0.16))


def quarter_arc(lod):
    n = [12, 6, 5][lod]
    return [i * pi / (2 * n) for i in range(n + 1)]


def pane_path(s, center, w, angles, d, expand=0):
    # Only the outer bottom corners have the large swept radius.
    out = []
    for k, (i, j) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        r = max(0.012, (0.204 if i == s and j < 0 else 0.022) - d)
        for t in angles:
            a = k * pi / 2 + t
            out.append(
                (
                    center + i * (w / 2 - r - d) + (r + expand) * cos(a),
                    2.614 + j * (0.573 - r - d) + (r + expand) * sin(a),
                )
            )
    return out
