"""CNG auto-rickshaw: three LODs, rig, checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/cng/build.py -- [skin]
"""
import bpy, json, math, sys
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(HERE), str(HERE.parent)]
from meshkit import Part, check, export, save
from layout import (S, FZ, RZ, FRONT, FRONT_U, FRONT_V, REAR, REAR_U, REAR_V, RING, ROOF_V, SECTIONS, at, between, rail, run)

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SKIN = args[0] if args else json.loads((ROOT / 'src/vehiclegen/cng-skins.json').read_text())[0]
AW, AH = S['atlas']
RAD = S['wheel']['radius']
WIDE = S['wheel']['width']
OUTER = S['wheel']['rearOuter']
BOTTOM, BELT = S['bottom'], S['belt']
INNER = S['arch']['inner']
QUARTER = S['flank']['z']       # where the canopy comes down to the belt
FLANK = S['flank']['x']
TAIL_FLOOR = S['arch']['rear'][-1][1]    # the underside behind the rear wheels
SOFT = math.radians(75)     # body and fender are shaded round; only the arches' lips stay sharp
HAIR = .003                     # attached parts stop this far off the body, so that nothing cuts

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# ---- atlas mapping, from a point (x, y, z) in the game's axes ----
def uv(tile, a, b):
    x, y, w, h = S['tiles'][tile]
    k = S['inset']
    a, b = min(1, max(0, a)), min(1, max(0, b))
    return (x + k + a * (w - 2 * k)) / AW, 1 - (y + k + b * (h - 2 * k)) / AH


def side(p):
    (z0, z1), (y0, y1) = S['side']['z'], S['side']['y']
    return uv('side', (z0 - p[2]) / (z0 - z1), (y1 - p[1]) / (y1 - y0))


def steer_side(p):
    (z0, z1), (y0, y1) = S['steer']['z'], S['steer']['y']
    return uv('steer', (z1 - (p[2] - FZ)) / (z1 - z0), (y1 - p[1]) / (y1 - y0))


def dark(deep):
    return lambda p: uv('dark', .5, deep)


under = dark(.34)


def wheel_face(z0):
    return lambda p: uv('wheel', .5 - (p[2] - z0) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))


def mirror(p):
    return (-p[0], p[1], p[2])


def flip(s):
    return (lambda p: tuple(p)) if s > 0 else mirror


# ---- body ----
def shell(lod):
    b = Part(f'Body_LOD{lod}')
    b.crease = SOFT
    step = lod == 0             # the canopy's hem stands proud of the body
    across = [[0, 1, 2, 3, 4], [0, 2.4, 4], [0, 2.4, 4]][lod]
    rows = [[0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5], [0, 2, 3, 5]][lod]
    round_ = [[0, 1, 2, 3], [0, 1.5, 3], [0, 1.5, 3]][lod]
    bows = [[0, 1, 2, 3], [0, 1, 3], [0]][lod]
    drops = [[0, 1, 2, 3], [0, 2, 3], [0, 2]][lod]

    def strip(low, high, cols_low, cols_high, out, coords):
        """A band between two half contours, on both sides of the centreline."""
        for s in (1, -1):
            f = flip(s)
            for i in range(len(cols_low) - 1):
                pts = [low[i], low[i + 1], high[i + 1], high[i]]
                keep = [j for j, p in enumerate(pts) if p not in pts[:j]]
                uvs = [coords(0, cols_low[i]), coords(0, cols_low[i + 1]), coords(1, cols_high[i + 1]), coords(1, cols_high[i])]
                b.face([f(pts[j]) for j in keep], f(out), coords=[uvs[j] for j in keep])

    # Nose, windscreen and the green header above it.
    contour = lambda r, cols: [at(FRONT[r], k) for k in cols]
    front_uv = lambda *rs: lambda i, k: uv('front', between(FRONT_U, k), FRONT_V[rs[i]])
    for r0, r1 in zip(rows, rows[1:]):
        strip(contour(r0, across), contour(r1, across), across, across, (.2, -.3, 1) if r0 < 2 else (.2, .1, 1), front_uv(r0, r1))
    rim = [at(SECTIONS[0], k) for k in round_]
    header = [0, *across[2:]] if lod == 0 else across
    top = contour(6, header)
    if step:
        low = contour(5, across)
        for s in (1, -1):
            f, m = flip(s), front_uv(5, 6)
            b.face([f(p) for p in (low[0], low[1], low[2], top[1], top[0])], (0, .3, 1),
                   coords=[m(0, 0), m(0, 1), m(0, 2), m(1, 2), m(1, 0)])
            b.face([f(p) for p in (low[2], low[3], top[2], top[1])], (s * .3, .3, 1),
                   coords=[m(0, 2), m(0, 3), m(1, 3), m(1, 2)])
            b.face([f(p) for p in (low[3], low[4], top[2])], (s, .3, 1), coords=[m(0, 3), m(0, 4), m(1, 3)])
        strip(top, rim, [0, 1, 2, 3], [0, 1, 2, 3], (0, 0, 1),
              lambda i, k: uv('roof', 0, between(ROOF_V, k)))
    else:
        low = contour(5, across)
        for s in (1, -1):
            f, m = flip(s), front_uv(5, 6)
            tops = [low[-1] if k == 3 else p for p, k in zip(rim, round_)]
            tip = {0: 0, 1.5: 2.5, 3: 4}
            # From the windscreen's top edge to the canopy's front bow.
            b.face([f(p) for p in low] + [f(p) for p in tops[-2::-1]], (0, .5, 1),
                   coords=[m(0, k) for k in across] + [m(1, tip[k]) for k in round_[-2::-1]])
        rim = tops
    sections = [rim] + [[at(SECTIONS[i], k) for k in round_] for i in bows[1:]]
    tail = [[at(S['tail'][i], k) for k in round_] for i in drops]

    # Canopy over the cabin, then down the back.
    roof_u = lambda z: (S['roof']['z'][0] - z) / (S['roof']['z'][0] - S['roof']['z'][1])
    chain = [*sections, tail[0]]
    for p, q in zip(chain, chain[1:]):
        strip(p, q, round_, round_, (.2, 1, 0),
              lambda i, k, p=p, q=q: uv('roof', roof_u((p, q)[i][0][2]), between(ROOF_V, k)))
    rear_uv = lambda *rs: lambda i, k: uv('rear', between(REAR_U, k), REAR_V[rs[i]])
    # The flap above the rear window carries the lettering, between tail rows 1 and 2 and out to
    # column 1. A tile for each half, as the mirrored rear tile would turn one round.
    text = lambda s, k, down: uv('textLeft', 1 - k, down) if s > 0 else uv('textRight', k, down)
    for i in range(len(tail) - 1):
        m, first = rear_uv(4 - drops[i], 4 - drops[i + 1]), 0
        if lod == 0 and i == 1:
            first = 1
            for s in (1, -1):
                pts = [(tail[1][0], 0, 0), (tail[1][1], 1, 0), (tail[2][1], 1, 1), (tail[2][0], 0, 1)]
                b.face([flip(s)(p) for p, _, _ in pts], (0, .3, -1), coords=[text(s, k, d) for _, k, d in pts])
        if lod == 1:
            # Both rows of the flap are one here, so the lettering is cut out of the middle.
            first = 1
            mix = lambda p, q, t: tuple(a + (c - a) * t for a, c in zip(p, q))
            t, w = (REAR_V[4] - REAR_V[3]) / (REAR_V[4] - REAR_V[2]), REAR_U[1] / between(REAR_U, round_[1])
            top, low, end = [mix(p[0], p[1], w) for p in tail[:2]] + [round_[1]]
            for s in (1, -1):
                put = lambda pts, coords: b.face([flip(s)(p) for p in pts], (0, .3, -1), coords=coords)
                if i == 0:
                    inner, outer = mix(tail[0][0], tail[1][0], t), mix(top, low, t)
                    at_v = lambda k: uv('rear', between(REAR_U, k), REAR_V[3])
                    put([inner, outer, low, tail[1][0]], [text(s, 0, 0), text(s, 1, 0), text(s, 1, 1), text(s, 0, 1)])
                    put([tail[0][0], tail[0][1], tail[1][1], low, outer, inner],
                        [m(0, 0), m(0, end), m(1, end), m(1, 1), at_v(1), at_v(0)])
                else:
                    put([tail[1][0], low, tail[1][1], tail[2][1], tail[2][0]], [m(0, 0), m(0, 1), m(0, end), m(1, end), m(1, 0)])
        strip(tail[i][first:], tail[i + 1][first:], round_[first:], round_[first:], (.1, .3, -1), m)

    # ---- sides ----
    edge = [p[-1] for p in sections[1:]]         # the canopy's edge above the gates
    hem = (FLANK, BELT, QUARTER)
    ring = [at(REAR[1], k) for k in round_]
    pillar = [at(FRONT[r], 4) for r in rows]
    foot = lambda p, y: (p[0], y, p[2])
    lip = lambda points: [(FLANK, y, z) for z, y in points]
    A = S['arch']
    front_lip = lip(A['front'] if lod == 0 else [A['front'][0], A['front'][-1]])
    front_lip[0] = (FLANK - .013, *front_lip[0][1:])
    rear_lip = lip([A['rear'][0], A['rear'][-1]] if lod else A['rear'])
    rear_lip[-1] = foot(ring[-1], TAIL_FLOOR)
    belt_front = pillar[rows.index(3)]
    for s in (1, -1):
        f = flip(s)
        out = (s, 0, 0)
        if lod == 2:
            # One panel from the sill to the canopy's edge.
            b.face([f(p) for p in [*pillar, *edge, *[t[-1] for t in tail], foot(ring[-1], BOTTOM)]], out, side)
            continue
        low = [p for p in pillar if p[1] < BELT] + [belt_front]
        b.face([f(p) for p in [*front_lip[::-1], *low, hem, ring[-1], *rear_lip[::-1]]], out, side)
        high = [p for p in pillar if p[1] > BELT]
        b.face([f(p) for p in [belt_front, *high, *edge, hem]], out, side)
        b.face([f(p) for p in [hem, edge[-1], *[t[-1] for t in tail]]], out, side)
        if lod == 0:     # where the canopy's front bow leaves the windscreen pillar
            b.face([f(p) for p in (pillar[-1], edge[0], sections[0][-1])], (0, -1, 0), dark(.3))

    # ---- back below the belt ----
    nose = [at(FRONT[0], k) for k in across]
    m = lambda p, k: uv('rear', between(REAR_U, k), REAR_V[0] + (REAR_V[1] - REAR_V[0]) * (p[1] - BOTTOM) / (BELT - BOTTOM))
    if lod == 2:
        base = [foot(p, BOTTOM) for p in ring]
        strip(tail[-1], base, round_, round_, (.1, 0, -1), rear_uv(2, 0))
        b.face([*[mirror(p) for p in nose[:0:-1]], *nose, *base[::-1], *[mirror(p) for p in base[1:]]], (0, -1, 0), under)
        return b
    for s in (1, -1):
        f = flip(s)
        for i in range(len(round_) - 1):
            quad = [(ring[i], round_[i]), (ring[i + 1], round_[i + 1]), (foot(ring[i + 1], TAIL_FLOOR), round_[i + 1]), (foot(ring[i], TAIL_FLOOR), round_[i])]
            b.face([f(p) for p, _ in quad], (s * .5 * i, 0, -1), coords=[m(p, k) for p, k in quad])

    # ---- wheel wells and underside ----
    around = [*[mirror(p) for p in nose[:0:-1]], *nose]
    down = (0, -1, 0)
    lips = [*front_lip, *rear_lip]
    inner = lambda p: (INNER, *p[1:])
    for s in (1, -1):
        f = flip(s)
        deep = lambda p: uv('dark', .5, .15 + .7 * (FLANK - abs(p[0])) / (FLANK - INNER))
        for p, q in zip(lips, lips[1:]):
            out = (0, -1, (p[2] + q[2]) / 2 - RZ and (RZ - (p[2] + q[2]) / 2) * 3)
            b.face([f(p), f(q), f(inner(q)), f(inner(p))], out, deep)
        b.face([f(inner(p)) for p in lips], (s, 0, 0), dark(.7))
    sill = [(FLANK - .013, BOTTOM, front_lip[0][2]), (INNER, BOTTOM, front_lip[0][2])]
    b.face([*around, *sill, *[mirror(p) for p in sill[::-1]]], down, under)
    end = inner(rear_lip[-1])
    b.face([sill[1], end, mirror(end), mirror(sill[1])], down, under)
    tail_floor = [end, *[foot(p, TAIL_FLOOR) for p in ring[::-1]]]
    b.face([*tail_floor, *[mirror(p) for p in tail_floor[-2::-1]]], down, under)
    return b


# ---- wheels, front fork and fender ----
def wheel(name, lod, x0, x1, z0):
    """Closed cylinder between two planes, with its hub painted on both faces."""
    b = Part(f'{name}_LOD{lod}')
    n = [10, 7][lod]
    turn = n % 2 * math.pi / n      # a corner on the ground, not a flat
    ring = lambda x: [(x, RAD + RAD * math.cos(turn + 2 * math.pi * i / n), z0 + RAD * math.sin(turn + 2 * math.pi * i / n))
                      for i in range(n)]
    A, B = ring(x0), ring(x1)
    lay = n // 2 if n % 2 == 0 else n
    for i in range(n):
        j = (i + 1) % n
        u0, u1 = (i % lay) / lay, (i % lay + 1) / lay
        b.face([A[i], A[j], B[j], B[i]], (0, A[i][1] + A[j][1] - 2 * RAD, A[i][2] + A[j][2] - 2 * z0),
               coords=[uv('tread', u0, 0), uv('tread', u1, 0), uv('tread', u1, 1), uv('tread', u0, 1)])
    s = 1 if x0 > x1 else -1
    b.face(A, (s, 0, 0), wheel_face(z0))
    b.face(B, (-s, 0, 0), wheel_face(z0))
    return b


def fender(lod):
    b = Part(f'Fender_LOD{lod}')
    b.crease = SOFT
    F = S['fender']
    arc = F['arc'] if lod == 0 else [F['arc'][0], (77, .13), (123, .132), F['arc'][5]]
    # Fewer segments sag inwards, so they stand further out to keep clear of the tyre.
    grow = [0, .006][lod]
    rings = []
    for deg, half in arc:
        c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        point = lambda x, r: (x, RAD + r * s, FZ + r * c)
        inner, outer = F['inner'] + grow, F['outer'] + grow
        rings.append([point(-half, inner), point(-.62 * half, outer), point(.62 * half, outer), point(half, inner)])
    down = run([(r[1][1], r[1][2]) for r in rings])
    for i, (p, q) in enumerate(zip(rings, rings[1:])):
        mid = Vector((0, sum(v[1] for v in p + q) / 8 - RAD, sum(v[2] for v in p + q) / 8 - FZ))
        b.face([p[0], q[0], q[1], p[1]], (-1, 0, 0), steer_side)
        b.face([p[3], q[3], q[2], p[2]], (1, 0, 0), steer_side)
        b.face([p[1], p[2], q[2], q[1]], mid, coords=[uv('fenderTop', down[i], 0), uv('fenderTop', down[i], 1),
                                                      uv('fenderTop', down[i + 1], 1), uv('fenderTop', down[i + 1], 0)])
        b.face([p[0], p[3], q[3], q[0]], -mid, dark(.6))
    b.face(rings[0], (0, -.6, 1), dark(.4))
    b.face(rings[-1], (0, -1, -.2), dark(.4))
    return b


def fork(s):
    """One leg from the hub up into the fender."""
    b = Part(f"Fork_{'L' if s > 0 else 'R'}_LOD0")
    x0, x1 = s * (WIDE / 2 + .008), s * (WIDE / 2 + .034)
    low, high = .19, RAD + .225
    foot = lambda y, dz: [(x0, y, FZ - .024 + dz), (x0, y, FZ + .024 + dz), (x1, y, FZ + dz)]
    A, B = foot(low, 0), foot(high, -.03)
    m = lambda p: uv('fork', (p[2] - FZ + .06) / .09, (high - p[1]) / (high - low))
    centre = Vector((s * (WIDE / 2 + .017), 0, FZ - .015))
    for i in range(3):
        j = (i + 1) % 3
        pts = [A[i], A[j], B[j], B[i]]
        mid = Vector([sum(p[k] for p in pts) / 4 for k in range(3)])
        b.face(pts, Vector((mid.x - centre.x, 0, mid.z - centre.z)), m)
    b.face(A, (0, -1, 0), m)
    b.face(B, (0, 1, 0), m)
    return b


def column():
    """The steering column in the gap between the fender and the nose."""
    low, high, z = .506, .546, .874
    profile = [(low, z), (high, z + .018), (high, z - .018)]
    return prism('Column_LOD0', profile, .02, -.02, dark(.2), lambda i: dark(.2))


def prism(name, profile, x0, x1, mapping, tread):
    """Closed slab between two planes, for the far wheels."""
    b = Part(name)
    cy, cz = (sum(p[i] for p in profile) / len(profile) for i in (0, 1))
    A, B = ([(x, y, z) for y, z in profile] for x in (x0, x1))
    for i in range(len(profile)):
        j = (i + 1) % len(profile)
        b.face([A[i], A[j], B[j], B[i]], (0, A[i][1] + A[j][1] - 2 * cy, A[i][2] + A[j][2] - 2 * cz), tread(i))
    s = 1 if x0 > x1 else -1
    b.face(A, (s, 0, 0), mapping)
    b.face(B, (-s, 0, 0), mapping)
    return b


# ---- rear guard and mirrors ----
def guard(lod, name, y0, y1, v0, v1):
    """A closed three-sided rail round the back wheels: flat outside, one edge inside."""
    b = Part(name)
    path = S['guard']['path']
    # Further off, it runs straight from the flanks to square back corners.
    path = rail(path if lod == 0 else [path[0], (.63, path[3][1] + .005)])
    along = run(path)
    deep = .026
    rings = []
    for i, (x, z) in enumerate(path):
        if i in (0, len(path) - 1):
            inward = (0, -deep)         # the end lies flat against the flank
        else:
            a, c = (Vector(path[i]) - Vector(path[i - 1])).normalized(), (Vector(path[i + 1]) - Vector(path[i])).normalized()
            n = Vector((a.y + c.y, -a.x - c.x)).normalized()
            if n.dot(Vector((-x, -.95 - z))) < 0:
                n = -n
            inward = n * (deep / max(.5, abs(n.dot(Vector((a.y, -a.x))))))
        rings.append([(x, y0, z), (x, y1, z), (x + inward[0], (y0 + y1) / 2, z + inward[1])])
    for i, (p, q) in enumerate(zip(rings, rings[1:])):
        mid = Vector([sum(v[k] for v in p + q) / 6 for k in range(3)])
        fold = lambda t: abs(1 - 2 * t)     # the two sides share the strip
        for a, c in ((0, 1), (1, 2), (2, 0)):
            pts = [p[a], p[c], q[c], q[a]]
            out = Vector([sum(v[k] for v in pts) / 4 for k in range(3)]) - mid
            level = lambda v: v0 + (v1 - v0) * (y1 - v[1]) / (y1 - y0)
            shade = level if a == 0 else (lambda v: v0 if v[1] > (y0 + y1) / 2 else v1)
            b.face(pts, out, coords=[uv('guard', fold(along[i]), shade(p[a])), uv('guard', fold(along[i]), shade(p[c])),
                                     uv('guard', fold(along[i + 1]), shade(q[c])), uv('guard', fold(along[i + 1]), shade(q[a]))])
    for r, s in ((rings[0], -1), (rings[-1], 1)):
        b.face(r, (s, 0, 0), lambda p: uv('guard', 1, v0))
    return b


def bar(name, points, away, deep=.024):
    """A closed three-sided tube through some points, one side facing `away`."""
    b = Part(name)
    pts = [Vector(p) for p in points]
    away = Vector(away).normalized()
    rings = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side_ = d.cross(away).normalized()
        rings.append([tuple(p + away * deep / 2), tuple(p - away * deep / 2 + side_ * deep / 2),
                      tuple(p - away * deep / 2 - side_ * deep / 2)])
    green = lambda u, v: uv('guard', u, v)
    for i, (p, q) in enumerate(zip(rings, rings[1:])):
        mid = Vector([sum(v[k] for v in p + q) / 6 for k in range(3)])
        for a, c in ((0, 1), (1, 2), (2, 0)):
            face = [p[a], p[c], q[c], q[a]]
            out = Vector([sum(v[k] for v in face) / 4 for k in range(3)]) - mid
            b.face(face, out, coords=[green(.1, .05), green(.1, .15), green(.3, .15), green(.3, .05)])
    for ring, end in ((rings[0], pts[0] - pts[1]), (rings[-1], pts[-1] - pts[-2])):
        b.face(ring, end, coords=[green(.1, .05), green(.1, .15), green(.3, .1)])
    return b


def side_mirror(lod, s):
    """A flat head narrowing to the windscreen pillar."""
    b = Part(f"Mirror_{'L' if s > 0 else 'R'}_LOD{lod}")
    P = lambda x, y, z: (s * x, y, z)
    low, high = at(FRONT[4], 4), at(FRONT[5], 4)
    t = .62
    root = P(low[0] + (high[0] - low[0]) * t + HAIR + .002, low[1] + (high[1] - low[1]) * t, .485)
    if lod:
        head = [P(.52, 1.47, .475), P(.63, 1.46, .465), P(.615, 1.32, .47)]
    else:
        head = [P(.525, 1.475, .46), P(.635, 1.465, .452), P(.635, 1.33, .458), P(.535, 1.325, .466)]
    m = lambda p: uv('mirror', (.64 - abs(p[0])) / .14, (1.48 - p[1]) / .17)
    if lod:
        centre = Vector([sum(p[k] for p in head + [root]) / 4 for k in range(3)])
        for i in range(3):
            tri = [head[i], head[(i + 1) % 3], root]
            b.face(tri, Vector([sum(p[k] for p in tri) / 3 for k in range(3)]) - centre, m)
        flat = Vector(head[1]) - Vector(head[0])
        n = flat.cross(Vector(head[2]) - Vector(head[0]))
        b.face(head, n if n.dot(Vector(head[0]) - Vector(root)) > 0 else -n, m)
        return b
    fore = [(p[0], p[1], p[2] + .035) for p in head]
    cx, cy = sum(p[0] for p in head) / 4, sum(p[1] for p in head) / 4
    b.face(head, (0, 0, -1), m)
    # The front and the root: every outline edge runs to the nose of the shell, the inner one to the pillar.
    b.face(fore, (0, 0, 1), m)
    for i in range(3):
        pts = [head[i], head[i + 1], fore[i + 1], fore[i]]
        b.face(pts, (sum(p[0] for p in pts) / 4 - cx, sum(p[1] for p in pts) / 4 - cy, 0), m)
    loop = [head[3], head[0], fore[0], fore[3]]
    hub = Vector([sum(p[k] for p in loop + [root]) / 5 for k in range(3)])
    for i in range(4):
        tri = [loop[i], loop[(i + 1) % 4], root]
        b.face(tri, Vector([sum(p[k] for p in tri) / 3 for k in range(3)]) - hub, m)
    return b


# ---- material and assembly ----
image = bpy.data.images.load(str(ROOT / 'public' / 'vehicles' / f'cng-{SKIN}.webp'))
material = bpy.data.materials.new('CNG atlas')
nodes = material.node_tree.nodes
texture = nodes.new('ShaderNodeTexImage')
texture.image = image
bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = .65
material.use_backface_culling = True
Part.origin, Part.material = RZ, material
# The wheel, its fender and the fork steer about one upright axis through the front hub.
BONES = {'Wheel_F': (0, RZ - FZ, RAD), 'Fork': (0, RZ - FZ, RAD), 'Wheel_R': (0, 0, RAD)}
POSES = [{'Wheel_F': (steer, roll), 'Fork': (steer, 0), 'Wheel_R': (0, roll)}
         for steer in (0, -.3, .3, -.55, .55) for roll in (0, .16, .32, .45, .6)]


def build(lod):
    parts = [(shell(lod), 'Body')]
    if lod < 2:
        half = WIDE / 2
        parts += [(wheel('Wheel_F', lod, half, -half, FZ), 'Wheel_F'),
                  (wheel('Wheel_RL', lod, OUTER, OUTER - WIDE, RZ), 'Wheel_R'),
                  (wheel('Wheel_RR', lod, -OUTER, WIDE - OUTER, RZ), 'Wheel_R'), (fender(lod), 'Fork')]
        parts += [(side_mirror(lod, s), 'Body') for s in (1, -1)]
    else:
        # Wheel and fender in one, turning but not rolling, and the lower half of the rear wheels.
        profile = [(0, FZ - .1), (0, FZ + .12), (.39, FZ + .255), (.53, FZ), (.29, FZ - .295)]
        shades = [dark(.1), dark(.3), None, None, dark(.3)]
        top = lambda p: uv('fenderTop', .5 - (p[2] - FZ) / .6, .5 + p[0] / .16)
        parts.append((prism('Wheel_F_LOD2', profile, .075, -.075, steer_side, lambda i: shades[i] or top), 'Fork'))
        y = BOTTOM - HAIR
        low = [(y, RZ - .226), (0, RZ - .1), (0, RZ + .1), (y, RZ + .226)]
        for s in (1, -1):
            parts.append((prism(f"Wheel_R{'L' if s > 0 else 'R'}_LOD2", low, s * OUTER, s * (OUTER - WIDE), wheel_face(RZ),
                                lambda i: dark(.1)), 'Body'))
    y0, y1 = S['guard']['y']
    if lod == 0:
        parts += [*[(fork(s), 'Fork') for s in (1, -1)], (column(), 'Fork')]
        parts += [(guard(0, 'Guard_low_LOD0', y0 - .017, y0 + .017, .8, 1), 'Body'),
                  (guard(0, 'Guard_high_LOD0', y1 - .017, y1 + .017, 0, .2), 'Body')]
        path = S['guard']['path']
        low, high = y0 + .017 + HAIR, y1 - .017 - HAIR     # posts stand between the rails
        for s, n in ((1, 'L'), (-1, 'R')):
            x, z = path[-1]
            parts.append((bar(f'Post_back_{n}_LOD0', [(s * (x - .03), low, z + .012), (s * (x - .03), high, z + .012)], (s, 0, 0), .02), 'Body'))
            x, z = path[1]
            parts.append((bar(f'Post_side_{n}_LOD0', [(s * (x - .012), low, z - .28), (s * (x - .012), high, z - .28)], (s, 0, 0), .02), 'Body'))
    else:
        parts.append((guard(lod, f'Guard_LOD{lod}', y0 - .017, y1 + .017, 0, 1), 'Body'))
    collection = bpy.data.collections.new(f'cng_LOD{lod}')
    scene.collection.children.link(collection)
    objects = []
    for part, joint in parts:
        obj = part.finish(joint)
        collection.objects.link(obj)
        objects.append(obj)
    check(objects, BONES, POSES)
    return objects


report, uvs = {}, {}
for lod in (0, 1, 2):
    objects = build(lod)
    tris = {o.name: len(o.data.polygons) for o in objects}
    points = [(v.co.x, v.co.z, RZ - v.co.y) for o in objects for v in o.data.vertices]
    span = [[round(min(p[k] for p in points), 3), round(max(p[k] for p in points), 3)] for k in range(3)]
    report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris, 'x y z': span}
    uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
    export(objects, BONES, f'cng_LOD{lod}', ROOT / 'public' / 'vehicles' / f'cng_LOD{lod}.glb', 'CNG_Rig')
    if lod:
        # Shown one at a time; all three share the origin.
        bpy.data.collections[f'cng_LOD{lod}'].hide_viewport = True
        bpy.data.collections[f'cng_LOD{lod}'].hide_render = True
print(json.dumps(report))
out = ROOT / '.cache' / 'cng'
out.mkdir(parents=True, exist_ok=True)
(out / 'report.json').write_text(json.dumps(report, indent=1))
(out / 'uvs.json').write_text(json.dumps(uvs))
save(HERE / 'cng.blend')
