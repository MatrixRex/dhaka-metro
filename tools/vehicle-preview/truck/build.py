"""The tipper truck: three LODs, rig, checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/truck/build.py -- [skin]
"""
import bpy, json, math, sys
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
import meshkit  # noqa: E402
from meshkit import Part  # noqa: E402

S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SKIN = args[0] if args else next(iter(json.loads((HERE / 'skins.json').read_text(encoding='utf8'))))
AW, AH = S['atlas']
FZ, RZ = S['axles']['front'], S['axles']['rear']
RAD = S['wheel']['radius']
CAB, ARCH, BUMP, BODY = S['cab'], S['arch'], S['bumper'], S['body']
W = BODY['half']
IN = W - BODY['wall']
ROWS, PLAN = S['nose']['rows'], S['nose']['plan']
UP, DOWN, FRONT, BACK = (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def uv(tile, a, b):
    x, y, w, h = S['tiles'][tile]
    k = S['inset']
    a, b = min(1, max(0, a)), min(1, max(0, b))
    return (x + k + a * (w - 2 * k)) / AW, 1 - (y + k + b * (h - 2 * k)) / AH


def span(v, a, b):
    return (v - a) / (b - a)


# ---- every mapping takes a point (x, y, z) in the game's axes ----
side = lambda p: uv('side', span(p[2], BODY['tail'], BODY['front']), span(p[1], BODY['rail'], BODY['bottom']))
inner = lambda p: uv('inner', span(p[2], BODY['tail'], BODY['head']), span(p[1], BODY['rail'], BODY['floor']))
gate_in = lambda p: uv('inner', .5 + p[0] / 4, span(p[1], BODY['rail'], BODY['floor']))
wing = lambda p: uv('wing', span(p[2], BODY['slope'][0], BODY['lip']), span(p[1], BODY['top'], BODY['rail']))
floor = lambda p: uv('floor', span(p[2], BODY['tail'], BODY['head']), abs(p[0]) / IN)
rear = lambda p: uv('rear', abs(p[0]) / W, span(p[1], BODY['gateTop'], S['beam']['y'][0]))
head = lambda p: uv('head', abs(p[0]) / IN, span(p[1], BODY['top'], BODY['floor']))
head_front = lambda p: uv('headFront', abs(p[0]) / W, span(p[1], BODY['top'], BODY['bottom']))
canopy = lambda p: uv('canopy', abs(p[0]) / W, span(p[2], BODY['lip'], BODY['slope'][1]))
rail_z = lambda p: uv('railTop', span(p[2], BODY['tail'], BODY['slope'][0]), .5)
rail_y = lambda p: uv('railTop', span(p[1], .6, 2.7), .5)
steel = lambda p: uv('steel', .5 + p[0] / 2.2, .5)
cab_side = lambda p: uv('cabSide', span(p[2], CAB['back'], 2.87), span(p[1], CAB['crown'], CAB['foot']))
cab_back = lambda p: uv('cabBack', abs(p[0]), span(p[1], CAB['crown'], CAB['backFoot']))
roof = lambda p: uv('roof', span(p[2], CAB['back'], 2.25), abs(p[0]) / .8)
under = lambda p: uv('under', span(p[2], -2.94, 2.94), .5 + p[0] / 2.2)
black = lambda p: uv('dark', .5, .4)


def box_uv(tile, key):
    """A block's sides show its tile by length and height, its ends and top the tile's edges."""
    (z0, z1), (y0, y1) = S[key]['z'], S[key]['y']
    return lambda p: uv(tile, span(p[2], z0, z1), span(p[1], y1, y0))


def wheel_uv(tile, z0):
    return lambda p: uv(tile, .5 + (p[2] - z0) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))


def flip(p, s):
    return (p[0] * s, p[1], p[2])


def nose(r, c):
    y, depth, half, curve = ROWS[r]
    x, back = PLAN[c]
    return (x * half, y, depth - back * curve)


def lengths(points):
    d = [0]
    for a, b in zip(points, points[1:]):
        d.append(d[-1] + math.dist(a, b))
    return [v / d[-1] for v in d]


DOWN_NOSE = lengths([nose(r, 0) for r in range(6)])
# The front's tile ends at the third column. The corner beyond it is in the side's tile.
front_uv = lambda r, c: uv('front', PLAN[c][0] / PLAN[2][0], 1 - DOWN_NOSE[r])
ALONG_BUMPER = lengths(BUMP['plan'])
bumper_uv = lambda k, y: uv('bumper', ALONG_BUMPER[k], span(y, *BUMP['y'][::-1]))


def arch(lod):
    """Wheel opening from the back of the cab to the step, as (z, height)."""
    h, y0, y1 = ARCH['half'], CAB['foot'], ARCH['top']
    back, foot = CAB['back'], CAB['backFoot']
    if lod:
        return [(back, foot), (FZ - .26, y1 - .01), (FZ + .26, y1 - .01), (FZ + h, y0)]
    a0 = math.acos((FZ - back) / h)
    pts = [(back, foot)]
    for i in range(1, 6):
        a = a0 + (math.pi - a0) * i / 5
        pts.append((FZ - h * math.cos(a), y0 + (y1 - y0) * math.sin(a) ** .8 if i < 5 else y0))
    return pts


def cab(lod):
    b = Part(f'Cab_LOD{lod}')
    rows = [[0, 1, 2, 3, 4, 5], [0, 3, 4], [0, 3, 4]][lod]
    cols = [[0, 1, 2, 3], [0, 2, 3], [0, 3]][lod]
    z, foot_y, step = CAB['back'], CAB['foot'], CAB['stepFront']
    i = ARCH['inner']
    half = ROWS[0][2]
    dark = lambda p: uv('dark', .5, .1 + .8 * span(abs(p[0]), half, i))
    cut = arch(lod)
    foot = [(half, y, zz) for zz, y in cut]
    deep = [(i, y, zz) for zz, y in cut]
    waist, cant, crown = (.975, CAB['waist'], z), (.885, 2.15, z), (0, CAB['crown'], z)
    shoulder, crown1 = (.79, 2.25, z), (0, CAB['crown'], CAB['crownFront'])
    corner = (half, foot_y, step)
    for s in (1, -1):
        q = lambda *pts: [flip(p, s) for p in pts]
        out = (s, 0, 0)
        for r0, r1 in zip(rows, rows[1:]):
            for c0, c1 in zip(cols, cols[1:]):
                quad = [(r0, c0), (r0, c1), (r1, c1), (r1, c0)]
                pts = [nose(*k) for k in quad]
                b.face(q(*pts), FRONT, coords=[cab_side(p) for p in pts] if c0 == 2 else [front_uv(r, min(c, 2)) for r, c in quad])
        edge = [nose(r, 3) for r in rows if r < 4]
        top = nose(4, 3)
        # ---- side, back and roof ----
        if lod < 2:
            b.face(q(*foot, corner, *edge, waist), out, cab_side)
            b.face(q(waist, edge[-1], top, cant), (s, .1, 0), cab_side)
        else:
            # The bumper is a band of the cab here.
            chin = (1.02, BUMP['y'][0], 2.72)
            b.face(q(foot[0], (half, foot_y + .02, FZ - .36), (half, foot_y + .02, FZ + .36), chin, *edge, top, cant), out,
                   coords=[cab_side(p) for p in (foot[0], (half, foot_y + .02, FZ - .36), (half, foot_y + .02, FZ + .36), chin, edge[0])]
                   # The side's front edge takes the windscreen pillar, which has no column of its own here.
                   + [cab_side(nose(3, 2)), cab_side(nose(4, 2)), cab_side(cant)])
            b.face(q((0, BUMP['y'][0], 2.94), chin, edge[0], nose(0, 0)), FRONT,
                   coords=[bumper_uv(0, .41), bumper_uv(2, .41), bumper_uv(2, .68), bumper_uv(0, .68)])
        back = [*([deep[0]] if lod == 0 else []), foot[0], *([waist] if lod < 2 else []), cant]
        if lod == 0:
            b.face(q(cant, top, nose(5, 3), shoulder), (s, 1, 0), cab_side)
            b.face(q(crown1, *[nose(5, c) for c in cols]), (0, 1, .3), roof)
            b.face(q(crown, crown1, nose(5, 3), shoulder), UP, roof)
            back.append(shoulder)
        else:
            b.face(q(crown1, *[nose(4, c) for c in cols]), (0, 1, .5), roof)
            b.face(q(crown, crown1, top, cant), UP, roof)
        b.face(q((0, foot[0][1], z), *back, crown), BACK, cab_back)
        # ---- under the chin, where the bumper hides it, and the wheel wells ----
        if lod < 2:
            b.face(q(*[nose(0, c) for c in cols], (0, ROWS[0][0], nose(0, 3)[2])), DOWN, under)
            b.face(q((0, ROWS[0][0], nose(0, 3)[2]), nose(0, 3), corner, (0, foot_y, step)), FRONT, black)
        if lod == 0:
            for k in range(len(cut) - 1):
                pts = q(foot[k], foot[k + 1], deep[k + 1], deep[k])
                mid = sum((Vector(p) for p in pts), Vector()) / 4
                b.face(pts, Vector((0, .42 - mid.y, FZ - mid.z)), dark)
            # The inner wall of the well runs straight from the back of the cab to the step.
            b.face(q(*deep), out, dark)
            b.face(q((0, foot[0][1], z), deep[0], deep[-1], (0, foot_y, deep[-1][2])), DOWN, under)
            b.face(q((0, foot_y, deep[-1][2]), deep[-1], foot[-1], corner, (0, foot_y, step)), DOWN, under)
    across = lambda p: [p, flip(p, -1)]
    strip = lambda lo, hi, out, m: b.face(across(lo) + across(hi)[::-1], out, m)
    if lod == 1:        # one dark tunnel from arch to arch
        for k, (p, r) in enumerate(zip(foot, foot[1:])):
            middle = [(0, *p[1:])] if k == 0 else []        # the two halves of the cab's back meet here
            b.face([flip(p, -1), *middle, p, r, flip(r, -1)], (0, .42 - (p[1] + r[1]) / 2, FZ - (p[2] + r[2]) / 2), lambda _: uv('dark', .5, .55))
        # A wall down the middle, or the daylight beyond would show above the wheels.
        for s in (1, -1):
            b.face([(s * .002, y, zz) for zz, y in cut], (s, 0, 0), lambda _: uv('dark', .5, .8))
        b.open = True
        b.face([foot[-1], corner, (0, foot_y, step), flip(corner, -1), flip(foot[-1], -1)], DOWN, under)
    if lod == 2:        # the lower half of both wheels, as one block
        ring = [(half, foot_y + .02, FZ - .36), (half, 0, FZ - .2), (half, 0, FZ + .2), (half, foot_y + .02, FZ + .36)]
        for s in (1, -1):
            b.face([flip(p, s) for p in ring], (s, 0, 0), wheel_uv('wheelFront', FZ))
        for p, r, out in zip(ring, ring[1:], (BACK, DOWN, FRONT)):
            strip(p, r, out, black)
        b.open = True       # the underside, which no camera sees
    return b


def bumper(lod):
    b = Part(f'Bumper_LOD{lod}')
    pick = [0, 1, 2, 3] if lod == 0 else [0, 1, 3]
    y0, y1 = BUMP['y']
    plan = [BUMP['plan'][k] for k in pick]
    if lod:
        plan[1] = (.9, 2.94)
    for s in (1, -1):
        lo, hi = [[(s * x, y, z) for x, z in plan] for y in (y0, y1)]
        for k in range(len(plan) - 1):
            b.face([lo[k], lo[k + 1], hi[k + 1], hi[k]], (s * .5, 0, 1) if k else FRONT,
                   coords=[bumper_uv(pick[k], y0), bumper_uv(pick[k + 1], y0), bumper_uv(pick[k + 1], y1), bumper_uv(pick[k], y1)])
    zb = plan[-1][1]
    ring = lambda y: [(x, y, z) for x, z in plan] + [(-x, y, z) for x, z in plan[:0:-1]]
    b.face(ring(y1), UP, lambda p: bumper_uv(1, y1 - .02))
    x = plan[-1][0]
    if lod == 0:
        b.face(ring(y0), DOWN, black)
        b.face([(x, y0, zb), (-x, y0, zb), (-x, y1, zb), (x, y1, zb)], BACK, black)
    b.open = lod > 0
    return b


def tipper(lod):
    """The open body. Side walls, tailgate and headboard have an outside, an inside and an edge
    between them. LOD2 walls have no thickness: both faces share their points, and backface
    culling shows the one that looks at the camera."""
    b = Part(f'Tipper_LOD{lod}')
    thin = lod == 2
    T, H1 = BODY['tail'], BODY['front']
    TI, H0 = (T, H1) if thin else (BODY['gate'], BODY['head'])
    I = W if thin else IN
    Y0, YF, YG, YR, YT = (BODY[k] for k in ('bottom', 'floor', 'gateTop', 'rail', 'top'))
    Z0, Z1 = BODY['slope']
    LR, LT, L = BODY['lipRoot'], BODY['lipTip'], BODY['lip']
    for s in (1, -1):
        q = lambda *pts: [flip(p, s) for p in pts]
        out, into = (s, 0, 0), (-s, 0, 0)
        w, n = (lambda y, z: (W, y, z)), (lambda y, z: (I, y, z))
        # ---- outside ----
        b.face(q(w(Y0, T), w(Y0, H1), w(YR, H1), w(YR, Z0), w(YR, T), w(YG, T)), out, side)
        b.face(q(w(YR, Z0), w(YR, H1), w(LR, H1), w(LT, L), w(YT, L), *([w(YT, H1)] if thin else []), w(YT, Z1)), out, wing)
        b.face(q((0, Y0, H1), w(Y0, H1), w(YR, H1), w(LR, H1), (0, LR, H1)), FRONT, head_front)
        b.face(q((0, LR, H1), w(LR, H1), w(LT, L), (0, LT, L)), DOWN, head_front)
        b.face(q((0, LT, L), w(LT, L), w(YT, L), (0, YT, L)), FRONT, head_front)
        if thin:
            b.face(q((0, Y0, T), w(Y0, T), w(YG, T), (0, YG, T)), BACK, rear)
            b.face(q((0, YF, T), w(YF, T), w(YG, T), (0, YG, T)), FRONT, gate_in)
            # The inside is a second skin that meets the outside only at the rims, so it has no seam at the rail.
            # A fan, so that no triangle has the same points as one on the outside.
            fan = [w(YT, H1), w(YT, Z1), w(YR, Z0), w(YR, T), w(YG, T), w(YF, T)]
            for p, r in zip(fan, fan[1:]):
                b.face(q(w(YF, H1), p, r), into, inner)
            b.face(q((0, YF, H1), w(YF, H1), w(YT, H1), (0, YT, H1)), BACK, head)
            b.face(q((0, YT, H1), w(YT, H1), w(YT, L), (0, YT, L)), UP, canopy)
        else:
            # ---- edges ----
            b.face(q(n(YR, T), w(YR, T), w(YR, Z0), n(YR, Z0)), UP, rail_z)
            b.face(q(n(YR, Z0), w(YR, Z0), w(YT, Z1), n(YT, Z1)), (0, 1, -1), rail_y)
            b.face(q((0, YT, H0), n(YT, H0), n(YT, Z1), w(YT, Z1), w(YT, L), (0, YT, L)), UP, canopy)
            # ---- inside ----
            b.face(q(n(YF, TI), n(YF, H0), n(YR, H0), n(YR, Z0), n(YR, T), n(YG, T), n(YG, TI)), into, inner)
            b.face(q(n(YR, Z0), n(YR, H0), n(YT, H0), n(YT, Z1)), into, wing)
            b.face(q((0, YF, H0), n(YF, H0), n(YR, H0), n(YT, H0), (0, YT, H0)), BACK, head)
            b.face(q((0, YF, TI), n(YF, TI), n(YG, TI), (0, YG, TI)), FRONT, gate_in)
            # ---- tailgate ----
            b.face(q((0, YG, T), n(YG, T), n(YG, TI), (0, YG, TI)), UP, steel)
            b.face(q((0, Y0, T), w(Y0, T), w(YG, T), n(YG, T), (0, YG, T)), BACK, rear)
            b.face(q(n(YG, T), w(YG, T), w(YR, T), n(YR, T)), BACK, rail_y)
        b.face(q((0, YF, TI), n(YF, TI), n(YF, H0), (0, YF, H0)), UP, floor)
    b.open = thin
    if not thin:
        b.face([(W, Y0, T), (0, Y0, T), (-W, Y0, T), (-W, Y0, H1), (0, Y0, H1), (W, Y0, H1)], DOWN, under)
    return b


def block(name, lo, hi, mapping, ends=None, skip=()):
    """`skip` lists hidden sides as (axis, -1 or 1)."""
    b = Part(name)
    b.open = bool(skip)
    for axis in range(3):
        i, j = [k for k in range(3) if k != axis]
        for sign, v in ((-1, lo), (1, hi)):
            if (axis, sign) in skip:
                continue
            pts = []
            for a, c in ((lo, lo), (hi, lo), (hi, hi), (lo, hi)):
                p = [0, 0, 0]
                p[axis], p[i], p[j] = v[axis], a[i], c[j]
                pts.append(tuple(p))
            out = [0, 0, 0]
            out[axis] = sign
            b.face(pts, out, (ends or {}).get((axis, sign), mapping))
    return b


def block_of(name, key, tile, lod, ends=None, skip=()):
    x = S[key]['x'] if 'x' in S[key] else (-S[key]['half'], S[key]['half'])
    (y0, y1), (z0, z1) = S[key]['y'], S[key]['z']
    return block(f'{name}_LOD{lod}', (x[0], y0, z0), (x[1], y1, z1), box_uv(tile, key), ends, skip)


def tank(lod):
    """Rounded along its length at LOD0. Its inner side shows under the chassis from across the road."""
    if lod:
        return block_of('Tank', 'tank', 'tank', lod)
    b = Part('Tank_LOD0')
    (x0, x1), (y0, y1), (z0, z1) = (S['tank'][k] for k in 'xyz')
    m, c = box_uv('tank', 'tank'), .08
    ring = [(x0, y0 + c), (x0, y1 - c), (x0 + c, y1), (x1 - c, y1), (x1, y1 - c), (x1, y0 + c), (x1 - c, y0), (x0 + c, y0)]
    mid = ((x0 + x1) / 2, (y0 + y1) / 2)
    for p, r in zip(ring, ring[1:] + ring[:1]):
        b.face([(*p, z0), (*r, z0), (*r, z1), (*p, z1)], ((p[0] + r[0]) / 2 - mid[0], (p[1] + r[1]) / 2 - mid[1], 0), m)
    for z, out in ((z0, BACK), (z1, FRONT)):
        b.face([(*p, z) for p in ring], out, m)
    return b


def beam(lod):
    """Under the tailgate: the mud plates with the rear lamps in their cages, and the plate."""
    B = S['beam']
    b = Part(f'Beam_LOD{lod}')
    (z0, z1), (y0, y1), h = B['z'], B['y'], B['half']
    for s in (1, -1):
        b.face([(0, y0, z0), (s * h, y0, z0), (s * h, y1, z0), (0, y1, z0)], BACK, rear)
        b.face([(s * h, y0, z0), (s * h, y0, z1), (s * h, y1, z1), (s * h, y1, z0)], (s, 0, 0), steel)
    b.face([(-h, y0, z1), (h, y0, z1), (h, y1, z1), (-h, y1, z1)], FRONT, black)
    if lod == 0:
        b.face([(-h, y0, z0), (0, y0, z0), (h, y0, z0), (h, y0, z1), (-h, y0, z1)], DOWN, black)
    b.open = True       # its top lies under the body
    return b


def wheel(name, lod, s, front):
    """Closed cylinder. The front hub stands proud; the rear pair is dished, its tyre gap painted."""
    b = Part(f'{name}_LOD{lod}')
    n = [12, 7, 5][lod]
    z0 = FZ if front else RZ
    width = S['wheel']['width' if front else 'rearWidth']
    x0 = S['wheel']['outer'] * s
    x1 = x0 - s * width
    turn = n % 2 * math.pi / n      # a corner on the ground
    rim = lambda x, r=RAD: [(x, RAD + r * math.cos(turn + 2 * math.pi * i / n), z0 + r * math.sin(turn + 2 * math.pi * i / n)) for i in range(n)]
    A, B = rim(x0), rim(x1)
    disc = wheel_uv('wheelFront' if front else 'wheelRear', z0)
    lay = n // 2
    for i in range(n):
        j = (i + 1) % n
        u0, u1 = (i % lay) / lay, (i % lay + 1) / lay
        v1 = .5 if front else 1
        b.face([A[i], A[j], B[j], B[i]], (0, A[i][1] + A[j][1] - 2 * RAD, A[i][2] + A[j][2] - 2 * z0),
               coords=[uv('tread', u0, 0), uv('tread', u1, 0), uv('tread', u1, v1), uv('tread', u0, v1)])
    if lod == 0:
        R = A if front else rim(x0, .235)
        hub = (x0 + s * (.03 if front else -.12), RAD, z0)
        for i in range(n):
            j = (i + 1) % n
            if not front:
                b.face([A[i], A[j], R[j], R[i]], (s, 0, 0), disc)
            b.face([R[i], R[j], hub], (s, 0, 0), disc)
    else:
        b.face(A, (s, 0, 0), disc)
    b.face(B, (-s, 0, 0), black)
    return b


def side_mirror(lod, s):
    """A head that narrows to its arm on the windscreen pillar."""
    b = Part(f"Mirror_{'L' if s > 0 else 'R'}_LOD{lod}")
    out = [(1.2, 1.48, 2.42), (1.2, 1.48, 2.48), (1.2, 1.84, 2.46), (1.2, 1.84, 2.4)]
    mid = [(1.05, 1.48, 2.42), (1.05, 1.48, 2.48), (1.05, 1.84, 2.46), (1.05, 1.84, 2.4)]
    grey = lambda p: uv('mirror', .75, .5)
    glass = lambda p: uv('mirror', .5 * span(abs(p[0]), 1.05, 1.2), span(p[1], 1.84, 1.48))
    f = lambda ps: [flip(p, s) for p in ps]
    if lod == 1:
        a = f([(1.05, 1.48, 2.43), (1.2, 1.5, 2.43), (1.14, 1.84, 2.43)])
        root = flip((.957, 1.7, 2.28), s)
        c = (sum((Vector(p) for p in a), Vector()) + Vector(root)) / 4
        for tri in (a, [a[0], a[1], root], [a[1], a[2], root], [a[2], a[0], root]):
            b.face(tri, sum((Vector(p) for p in tri), Vector()) / 3 - c, grey)
        return b
    root = [(.965, 1.64, 2.25), (.965, 1.64, 2.29), (.956, 1.71, 2.28), (.956, 1.71, 2.24)]
    rings = [f(out), f(mid), f(root)]
    b.face(rings[0], (s, 0, 0), grey)
    b.face(rings[-1], (-s, 0, 0), grey)
    for k, (p, r) in enumerate(zip(rings, rings[1:])):
        for i, o in enumerate((DOWN, FRONT, UP, BACK)):
            j = (i + 1) % 4
            b.face([p[i], p[j], r[j], r[i]], o, glass if i == 3 and k == 0 else grey)
    return b


# ---- material and assembly ----
path = ROOT / 'public' / 'vehicles' / f'truck-{SKIN}.webp'
image = bpy.data.images.load(str(path)) if path.exists() else bpy.data.images.new('Truck atlas', AW, AH)
if not path.exists():
    image.pack()
material = bpy.data.materials.new('Truck atlas')
nodes = material.node_tree.nodes
texture = nodes.new('ShaderNodeTexImage')
texture.image = image
bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = .65
material.use_backface_culling = True
Part.origin, Part.material = RZ, material

mid = S['wheel']['outer'] - S['wheel']['width'] / 2
BONES = {'Wheel_FL': (mid, -(FZ - RZ), RAD), 'Wheel_FR': (-mid, -(FZ - RZ), RAD), 'Wheel_R': (0, 0, RAD)}


def finish(part, joint):
    """Closed parts go through meshkit's checks. A part that lies against another leaves out the
    side nobody can see, so for it only flipped edges and flat triangles are errors."""
    if not getattr(part, 'open', False):
        return part.finish(joint)
    bm = part.bm
    bm.normal_update()
    if any(len(e.link_faces) > 2 or (len(e.link_faces) == 2 and not e.is_contiguous) for e in bm.edges):
        raise SystemExit(part.name + ': flipped edges')
    if any(f.calc_area() < 2e-5 for f in bm.faces):
        raise SystemExit(part.name + ': degenerate triangle')
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        e.smooth = len(e.link_faces) == 2 and e.calc_face_angle() < meshkit.CREASE
    me = bpy.data.meshes.new(part.name)
    bm.to_mesh(me)
    obj = bpy.data.objects.new(part.name, me)
    obj['joint'] = joint
    me.materials.append(material)
    return obj


def build(lod):
    parts = [(cab(lod), 'Body'), (tipper(lod), 'Body'), (block_of('Chassis', 'chassis', 'chassis', lod, {(1, -1): black}, [(1, 1), (2, 1), *([(1, -1)] if lod == 2 else [])]), 'Body')]
    if lod < 2:
        parts += [(bumper(lod), 'Body'), (beam(lod), 'Body'), (tank(lod), 'Body'),
                  (block_of('Exhaust', 'exhaust', 'exhaust', lod, skip=[(2, 1), *([(1, 1), (1, -1)] if lod else [])]), 'Body')]
        parts += [(wheel('Wheel_FL', lod, 1, True), 'Wheel_FL'), (wheel('Wheel_FR', lod, -1, True), 'Wheel_FR'),
                  (wheel('Wheel_RL', lod, 1, False), 'Wheel_R'), (wheel('Wheel_RR', lod, -1, False), 'Wheel_R')]
        parts += [(side_mirror(lod, s), 'Body') for s in (1, -1)]
    else:
        parts += [(wheel('Wheel_RL', lod, 1, False), 'Body'), (wheel('Wheel_RR', lod, -1, False), 'Body')]
    if lod == 0:
        parts += [(block_of('Battery', 'battery', 'battery', lod), 'Body')]
        G, E = S['guard'], S['ear']
        for s in (1, -1):
            (x0, x1), (e0, e1) = sorted(s * x for x in G['x']), sorted(s * x for x in E['x'])
            tag = 'L' if s > 0 else 'R'
            parts += [(block(f'Guard_{tag}', (x0, G['y'][0], G['z'][0]), (x1, G['y'][1], G['z'][1]), steel, skip=[(1, 1)]), 'Body'),
                      (block(f'Ear_{tag}', (e0, E['y'][0], E['z'][0]), (e1, E['y'][1], E['z'][1]), steel, skip=[(1, -1)]), 'Body')]
    collection = bpy.data.collections.new(f'truck_LOD{lod}')
    scene.collection.children.link(collection)
    objects = []
    for part, joint in parts:
        obj = finish(part, joint)
        collection.objects.link(obj)
        objects.append(obj)
    poses = [{'Wheel_FL': (t, r), 'Wheel_FR': (t, r), 'Wheel_R': (0, r)} for t in (0, -.6, .6) for r in (0, .14, .28)]
    meshkit.check(objects, BONES, poses)
    return objects


report, uvs = {}, {}
for lod in (0, 1, 2):
    objects = build(lod)
    points = [(v.co.x, v.co.z, RZ - v.co.y) for o in objects for v in o.data.vertices]
    tris = {o.name: len(o.data.polygons) for o in objects}
    report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris,
                           'min': [round(min(p[k] for p in points), 3) for k in range(3)], 'max': [round(max(p[k] for p in points), 3) for k in range(3)]}
    uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
    meshkit.export(objects, BONES, f'truck_LOD{lod}', ROOT / 'public' / 'vehicles' / f'truck_LOD{lod}.glb', 'Truck_Rig')
    if lod:
        bpy.data.collections[f'truck_LOD{lod}'].hide_viewport = True
        bpy.data.collections[f'truck_LOD{lod}'].hide_render = True
print(json.dumps(report))
out = ROOT / '.cache' / 'truck'
out.mkdir(parents=True, exist_ok=True)
(out / 'report.json').write_text(json.dumps(report, indent=1))
(out / 'uvs.json').write_text(json.dumps(uvs))
if path.exists():
    image.pack()
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'truck.blend'))
