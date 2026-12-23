"""The CNG's control nets and atlas mapping, shared by build.py (Blender) and skin.py (Python).

A net is a list of rows, each a half contour from the centreline outwards. The two halves of the
vehicle share the atlas, so every mapping takes |x|.
"""
import json, math
from pathlib import Path

S = json.loads((Path(__file__).parent / 'shell.json').read_text(encoding='utf8'))
FZ, RZ = S['axles']['front'], S['axles']['rear']


def run(points):
    """Distance along a line of points, 0 to 1."""
    d = [0]
    for p, q in zip(points, points[1:]):
        d.append(d[-1] + math.dist(p, q))
    return [v / d[-1] for v in d]


def at(row, k):
    """Point `k` of a row. Fractions lie between two columns."""
    i = min(int(k), len(row) - 2)
    return tuple(a + (b - a) * (k - i) for a, b in zip(row[i], row[i + 1]))


FRONT = S['front']
RING = S['rear']
# The back, from the skirt up over the canopy to the last roof bow.
REAR = [[[x, S['bottom'], z] for x, _, z in RING], S['tail'][3], S['tail'][2], S['tail'][1], S['tail'][0]]
SECTIONS = [[[0, c['c'], c['z']], [c['s'][0], c['s'][1], c['z']], [c['k'][0], c['k'][1], c['z']], [c['e'][0], c['e'][1], c['z']]]
            for c in S['canopy']]
# Column positions across a tile, and row positions down it from the top.
FRONT_U, REAR_U, ROOF_V = run(FRONT[3]), run(REAR[1]), run(SECTIONS[1])
FRONT_V = [1 - v for v in run([at(r, 2) for r in FRONT])]
REAR_V = [1 - v for v in run([r[1] for r in REAR])]


def between(values, k):
    i = min(int(k), len(values) - 2)
    return values[i] + (values[i + 1] - values[i]) * (k - i)


def rail(path):
    """The guard's outer line right round the back, from the left flank to the right one."""
    return [*path, *[(-x, z) for x, z in path[::-1]]]
