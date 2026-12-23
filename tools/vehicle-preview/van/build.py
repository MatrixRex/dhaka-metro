"""Cycle van: three LODs with its puller, mesh checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/van/build.py

The bicycle, wheels and puller are the cycle rickshaw's, from ../pedal/mesh.py, which also explains the axes.
"""
import sys
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / 'pedal'))
import mesh
mesh.load(HERE, 'cycle-van')
from mesh import FZ, HEAD, RAD, RZ, S, TRACK, Part, flat, frame, front, rider, run, swatch, uv, wheel

DECK, LEGS, SADDLE = S['deck'], S['legs'], S['saddle']
HALF, FRONT, REAR, LOW, TOP = (DECK[k] for k in ('half', 'front', 'rear', 'bottom', 'top'))


def deck():
    """One solid slab. The planks and the gaps between them are painted."""
    b = Part('Deck', group='Body')
    back = lambda p: (FRONT - p[2]) / (FRONT - REAR)
    down = lambda p: (TOP - p[1]) / (TOP - LOW)
    across = lambda p: .5 + p[0] / (2 * HALF)
    ring = [(HALF, FRONT), (HALF, REAR), (-HALF, REAR), (-HALF, FRONT)]
    b.face([(x, TOP, z) for x, z in ring], (0, 1, 0), lambda p: uv('deck', back(p), across(p)))
    b.face([(x, LOW, z) for x, z in ring], (0, -1, 0), lambda p: uv('under', back(p), across(p)))
    for (x0, z0), (x1, z1) in zip(ring, ring[1:] + ring[:1]):
        tile, a = ('side', back) if x0 == x1 else ('end', across)
        b.face([(x0, LOW, z0), (x1, LOW, z1), (x1, TOP, z1), (x0, TOP, z0)], (x0 + x1, 0, z0 + z1 - FRONT - REAR),
               lambda p: uv(tile, a(p), down(p)))
    return b


def rope():
    """A low mound over the coil painted on the deck, cut out along its outline."""
    b = Part('Rope', closed=False, crease=80, group='Body')
    z0, z1, x0, x1 = S['projections']['rope']
    place = lambda u, v, y: (x0 + (x1 - x0) * v, y, z1 - (z1 - z0) * u)
    look = lambda p: uv('rope', (z1 - p[2]) / (z1 - z0), (p[0] - x0) / (x1 - x0))
    rim = [place(u, v, TOP + .004) for u, v in ((.0, .6), (.24, .06), (.6, .0), (1, .2), (.9, .85), (.35, 1))]
    crown = [place(u, v, TOP + h) for u, v, h in ((.22, .62, .03), (.33, .22, .035), (.58, .2, .04), (.8, .34, .03), (.72, .72, .04), (.4, .8, .035))]
    for i in range(6):
        j = (i + 1) % 6
        b.face([rim[i], rim[j], crown[j], crown[i]], (0, 1, 0), look)
    b.face(crown, (0, 1, 0), look)
    return b


def struts(b, s):
    """The angle iron that carries the deck."""
    iron, x, z = swatch('iron'), LEGS['x'], LEGS['z']
    if not s:
        b.rod([(-x - .03, LEGS['bar'], z), (x + .03, LEGS['bar'], z)], .036, iron, 4, caps=True)
        return
    b.rod([(s * x, LOW, z), (s * x, .33, z)], .036, iron, 4, caps='end')
    b.rod([(s * x, .4, z - .02), (s * x, .372, RZ)], .02, iron)
    for end in (.13, -.13):
        b.rod([(s * x, LOW + .004, RZ + end), (s * x, RAD, RZ)], .02, iron)


def saddle(b, lod):
    z0, z1 = SADDLE['z']
    w = SADDLE['half']
    top = lambda p: uv('saddle', .5 + p[0] / (2 * w), (z1 - p[2]) / (z1 - z0))
    if lod == 2:
        b.face([(-w, .95, z0), (w, .95, z0), (.06, .95, .22), (-.06, .95, .22)], (0, 1, 0), top, side=4)
        return None
    # Outline as (x, z), and how far round it is.
    side = [(.07, z0), (w, z0 + .08), (.038, z1)] if lod == 0 else [(.1, z0), (.038, z1)]
    ring = side + [(-x, z) for x, z in side[::-1]]
    part = Part('Saddle', closed=True, crease=75, group='Frame')
    mid = (z0 + z1) / 2 - .03
    upper = [(x * .86, .962 - .012 * (z > mid), mid + (z - mid) * .92) for x, z in ring]
    lower = [(x, .892 + .02 * (z > mid), z) for x, z in ring]
    n = len(ring)
    for i in range(n):
        j = (i + 1) % n
        quad = [upper[i], upper[j], lower[j], lower[i]]
        c = sum((Vector(p) for p in quad), Vector()) / 4
        part.face(quad, (c.x, 0, c.z - mid), coords=[uv('saddleSide', a, v) for a, v in ((i / n, 0), ((i + 1) / n, 0), ((i + 1) / n, 1), (i / n, 1))])
    # The cover is gathered in towards the rim, as the picture shows it from above.
    part.face(upper, (0, 1, 0), lambda p: top((p[0] / .86, 0, mid + (p[2] - mid) / .92)))
    part.face(lower, (0, -1, 0), swatch('rubber'))
    return part


def build(lod):
    parts = [deck()]
    if lod < 2:
        parts.append(rope())
    parts += frame(lod, struts, saddle, fenders=False)
    if lod:
        a0, a1, b0, b1 = S['projections']['underframe']
        legs = Part('Legs', closed=False, group='Frame')
        legs.card([(a0, b0, LEGS['z']), (a1, b0, LEGS['z']), (a1, LOW, LEGS['z']), (a0, LOW, LEGS['z'])], (0, 0, 1), flat('underframe', 0))
        parts.append(legs)
    return [*parts, front(lod), wheel('Wheel_L', lod, TRACK, RZ, 'Wheel_R'), wheel('Wheel_R', lod, -TRACK, RZ, 'Wheel_R'),
            wheel('Wheel_F', lod, 0, FZ, 'Wheel_F'), rider(lod)]        # the puller comes last


run(build, {'Body': (0, 0, 0), 'Wheel_R': (0, RAD, RZ), 'Wheel_F': (0, RAD, FZ), 'Fork': (0, .8, HEAD),
            'Rider': (0, .96, .145), 'Rider_Hands': (0, 1.045, .585)})
