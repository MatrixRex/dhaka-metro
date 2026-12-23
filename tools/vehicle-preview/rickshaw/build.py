"""Cycle rickshaw: three LODs with its puller, mesh checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/rickshaw/build.py

The bicycle, wheels and puller are in ../pedal/mesh.py, which also explains the axes.
"""
import math, sys
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / 'pedal'))
import mesh
mesh.load(HERE, 'cycle-rickshaw')
from mesh import FZ, HEAD, RAD, RZ, S, TRACK, Part, flat, frame, front, rider, run, swatch, uv, wheel

B, H = S['body'], S['hood']


# ---- hood ----
def section(v):
    """Interpolates the hood's sections; v runs 0 at the back to 1 at the front."""
    rows = H['sections']
    k = min(int(v * (len(rows) - 1)), len(rows) - 2)
    f = v * (len(rows) - 1) - k
    a, b = rows[k], rows[k + 1]
    mix = lambda p, q: p + (q - p) * f
    return mix(a['z'][0], b['z'][0]), mix(a['z'][1], b['z'][1]), mix(a['top'], b['top']), mix(a['wide'], b['wide'])


def arch(deg, v, inset=0., lift=0.):
    zb, zt, top, wide = section(v)
    top += lift
    a = math.radians(deg)
    low = H['bottom']
    h = math.sin(a) ** .95
    x = math.copysign(abs(math.cos(a)) ** .8, math.cos(a)) if abs(math.cos(a)) > 1e-6 else 0.
    return (x * (H['half'] * wide - inset), low + (top - low - inset) * h, zb + (zt - zb) * h)


def hood(lod):
    fine = {0: [0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5, 180], 1: [0, 45, 72, 108, 135, 180], 2: [0, 45, 75, 105, 135, 180]}[lod]
    spans = {0: [0, 1 / 3, 2 / 3, 1], 1: [0, 2 / 3, 1], 2: [0, 1]}[lod]
    parts = []
    centre = Vector((0, 1.25, -.7))
    # One straight span would lose the crown between the ends.
    lift = {0: 0., 1: .02, 2: .05}[lod]
    shell = Part('Hood', closed=False, crease=35 if lod == 0 else 62, group='Hood')
    for v0, v1 in zip(spans, spans[1:]):
        for a0, a1 in zip(fine, fine[1:]):
            quad = [(a0, v0), (a1, v0), (a1, v1), (a0, v1)]
            if a0 >= 45 and a1 <= 135:
                co = [uv('hoodTop', (a - 45) / 90, 1 - v) for a, v in quad]
            else:
                co = [uv('hoodSide', v, 1 - (a if a1 <= 45 else 180 - a) / 45) for a, v in quad]
            pts = [arch(a, v, 0., lift) for a, v in quad]
            shell.face(pts, sum((Vector(p) for p in pts), Vector()) / 4 - centre, coords=co)
    parts.append(shell)

    lining = Part('Hood_Lining', closed=False, crease=62, group='Hood')
    gap = H['inset']
    for a0, a1 in zip(fine, fine[1:]):
        quad = [(a0, .02), (a1, .02), (a1, .98), (a0, .98)]
        pts = [arch(a, v, gap, lift) for a, v in quad]
        lining.face(pts, centre - sum((Vector(p) for p in pts), Vector()) / 4, coords=[uv('lining', v, abs(a - 90) / 90) for a, v in quad])
    parts.append(lining)

    if lod < 2:
        frill = Part('Hood_Fringe', closed=False, crease=80, group='Hood')
        for i, (a0, a1) in enumerate(zip(fine, fine[1:])):
            drop = lambda a: tuple(Vector(arch(a, 1, H['fringe'])) + Vector((0, 0, .012)))
            quad = [arch(a0, 1), arch(a1, 1), drop(a1), drop(a0)]
            s = i % 2 * .5
            frill.face(quad, (0, 0, 1), coords=[uv('fringe', a, b) for a, b in ((s, 0), (s + .5, 0), (s + .5, 1), (s, 1))])
        parts.append(frill)

    # The back: tied to the arch above, hanging free below.
    drapes = Part('Hood_Back', closed=False, group='Hood')
    rim = {0: [22.5, 45, 67.5, 90, 112.5, 135, 157.5], 1: [45, 72, 108, 135], 2: [45, 75, 105, 135]}[lod]
    top = []
    for a in rim:
        x, y, z = arch(a, 0, -.006, lift)
        top.append((x, y, min(z - .004, -1.0) if a in (22.5, 157.5) else z - .004))
    side = [(-.372, 1.2, -1.01), (-.355, .905, -.972)]
    low = [side[1]] if lod == 2 else side
    pts = top + low + [(-x, y, z) for x, y, z in low[::-1]]
    drapes.face(pts, (0, 0, -1), lambda p: flat('back', 0)((-p[0], p[1])), side=1)
    drapes.face(pts, (0, 0, 1), flat('liningBack', 0), side=2)
    parts.append(drapes)

    ribs = Part('Hood_Ribs', closed=False, group='Hood')
    a0, a1, b0, b1 = S['projections']['ribs']
    for s in (1, -1):
        quad = [(s * .384, b0, a0), (s * .384, b0, a1), (s * .399, b1, a1), (s * .399, b1, a0)]
        if lod < 2:
            ribs.card(quad, (s, 0, 0), flat('ribs'))
        else:
            ribs.face(quad, (s, 0, 0), flat('ribs'))
    parts.append(ribs)
    return parts


# ---- body ----
def body(lod):
    b = Part('Body')
    X, I = B['half'], B['inner']
    pick = lambda rows, keep: [rows[i] for i in keep]
    edge = pick(B['edge'], {0: [0, 1, 2, 3, 4], 1: [0, 2, 4], 2: [0, 4]}[lod])
    seat = pick(B['seat'], {0: [0, 1, 2, 3], 1: [0, 2, 3], 2: [0, 2, 3]}[lod])
    drum = pick(B['drum'], {0: [0, 1, 2], 1: [0, 2], 2: [2]}[lod])
    under = pick(B['under'], {0: [0, 1, 2], 1: [2], 2: [2]}[lod])
    floor = pick(B['floor'], {0: [0, 1, 2, 3], 1: [0, 1, 3], 2: []}[lod])
    P = lambda s, zy, x=X: (s * x, zy[1], zy[0])

    # Arc lengths of the whole path, so that every LOD maps a point alike.
    def along(path):
        length = [0]
        for p, q in zip(path, path[1:]):
            length.append(length[-1] + math.dist(p, q))
        return {tuple(p): d / length[-1] for p, d in zip(path, length)}
    drum_v = along([B['seat'][2], B['seat'][3], *B['drum']])
    under_v = along([B['drum'][2], *B['under']])

    def across(p, q, out, tile, v0, v1, x=X, extra=()):
        pts = [P(-1, p, x), *[(-e, p[1], p[0]) for e in extra], *[(e, p[1], p[0]) for e in extra], P(1, p, x), P(1, q, x), P(-1, q, x)]
        sign = -1 if out[2] < -.1 or out[1] < -.5 else 1
        b.face(pts, out, lambda r: uv(tile, .5 + sign * r[0] / (2 * X), v0 if (r[2], r[1]) == tuple(p) or [r[2], r[1]] == list(p) else v1))
    side = flat('side')
    for s in (1, -1):
        b.face([P(s, p) for p in [*edge, seat[0], seat[-1], *drum, *under]], (s, 0, 0), side)
        b.face([P(s, p) for p in seat], (s, 0, 0), lambda r: uv('seat', .5 + (r[2] + .9) * 1.1, .36 * (1.045 - r[1]) / .19))
        if lod < 2:
            for p, q in zip(edge, edge[1:]):
                b.face([P(s, p), P(s, q), P(s, q, I), P(s, p, I)], (0, 1, .5), lambda r: side((0, r[1] + .006, r[2])))
            b.face([P(s, p, I) for p in [*edge, *floor]], (-s, 0, 0), side)
    step = (I,) if lod < 2 else ()
    if lod < 2:
        path = [edge[-1], *floor, edge[0]]
        tiles = [('seat', .74, 1), ('riser', 0, 1), *([('floor', 0, .35), ('floor', .35, .96)] if lod == 0 else [('floor', 0, .96)]), ('floor', .96, 1)]
        for (p, q), (tile, v0, v1) in zip(zip(path, path[1:]), tiles):
            across(p, q, (0, 1, -.09) if q == edge[0] else (0, .6, 1), tile, v0, v1, I)     # the lip's back looks up
    else:
        # One slope from the cushion to the lip.
        across(edge[1], edge[0], (0, 1, 1), 'floor', 0, 1)
    across(edge[-1], seat[0], (0, 1, 0), 'seat', .74, .36, extra=step)
    for p, q in zip(seat, seat[1:-1]):
        across(p, q, (0, .3, 1), 'seat', .36 if p == seat[0] else .04, .04 if p == seat[0] and lod == 0 else 0)
    rear = [seat[-2], seat[-1], *drum]
    for p, q in zip(rear, rear[1:]):
        across(p, q, (0, -.05, -1), 'drum', drum_v[tuple(p)], drum_v[tuple(q)])
    low = [drum[-1], *under]
    for p, q in zip(low, low[1:]):
        across(p, q, (0, -1, -.2), 'under', under_v[tuple(p)], under_v[tuple(q)])
    # The front of the footboard.
    pts = [P(-1, edge[0]), *[(x, edge[0][1], edge[0][0]) for x in ((-I, I) if lod < 2 else ())], P(1, edge[0]), P(1, under[-1]), P(-1, under[-1])]
    b.face(pts, (0, 0, 1), lambda r: uv('lip', .5 + r[0] / (2 * X), 0 if r[1] > .5 else 1))
    return b


# ---- what carries the body, and the saddle ----
def struts(b, s):
    if s:
        b.rod([(s * .3, RAD, RZ), (s * .3, .592, RZ + .06)], .024, swatch('rust'))
    else:
        b.rod([(0, .34, -.27), (0, .485, -.27)], .022, swatch('rust'))


def saddle(b, lod):
    rubber = swatch('rubber')
    if lod == 1:
        b.face([(-.095, .95, -.13), (.095, .95, -.13), (.025, .958, .14), (-.025, .958, .14)], (0, 1, 0), rubber, side=4)
    if lod == 0:
        part = Part('Saddle', group='Frame')
        rows = [[(-.095, y, -.13), (.095, y, -.13), (.025, y + .008, .14), (-.025, y + .008, .14)] for y in (.905, .95)]
        part.tube(rows, rubber)
        return part


def build(lod):
    return [body(lod), *hood(lod), *frame(lod, struts, saddle), front(lod),
            wheel('Wheel_L', lod, TRACK, RZ, 'Wheel_R'), wheel('Wheel_R', lod, -TRACK, RZ, 'Wheel_R'),
            wheel('Wheel_F', lod, 0, FZ, 'Wheel_F'), rider(lod)]        # the puller comes last


run(build, {'Body': (0, 0, 0), 'Wheel_R': (0, RAD, RZ), 'Wheel_F': (0, RAD, FZ), 'Fork': (0, .8, HEAD),
            'Rider': (0, .96, 0), 'Rider_Hands': (0, 1, .44)})
