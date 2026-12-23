"""The mini pickup: three LODs, rig, checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/pickup/build.py -- [skin]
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
BED, HEAD, CAB, ARCH, CH = S['bed'], S['headboard'], S['cab'], S['arch'], S['chassis']
W = .75
IN = W - BED['wall']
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
bed_side = lambda p: uv('bedSide', span(p[2], BED['tail'], BED['head'][1]), span(p[1], BED['rail'], BED['bottom']))
inner = lambda p: uv('inner', span(p[2], BED['tail'], BED['head'][0]), span(p[1], BED['rail'], BED['floor']))
inner_end = lambda p: uv('inner', .5 + p[0] / 2.6, span(p[1], BED['rail'], BED['floor']))
floor = lambda p: uv('floor', span(p[2], BED['tail'], BED['head'][0]), abs(p[0]) / IN)
rear = lambda p: uv('rear', abs(p[0]) / W, span(p[1], BED['solid'], BED['beam']))
head = lambda p: uv('headboard', abs(p[0]) / W, span(p[1], HEAD['top'], BED['floor']))
cab_side = lambda p: uv('cabSide', span(p[2], *CAB['tile']['z']), span(p[1], *CAB['tile']['y'][::-1]))
cab_back = lambda p: uv('cabBack', abs(p[0]) / W, span(p[1], 1.85, .33))
roof = lambda p: uv('roof', span(p[2], CAB['back'], 1.15), abs(p[0]) / .6)
chassis = lambda p: uv('chassis', span(p[2], -1.9, .66), span(p[1], BED['bottom'], CH['bottom']))
under = lambda p: uv('under', span(p[2], -1.9, 1.9), .5 + p[0] / 1.5)
# Steel edges: `bar` on the board and tailgate, `post` on the headboard and beam. The rail has its
# own, because a skin may cut the whole rail away.
bar_z = lambda p: uv('bar', span(p[2], BED['tail'], BED['head'][1]), .5)
bar_x = lambda p: uv('bar', .5 + p[0] / 1.5, .5)
post_x = lambda p: uv('post', .5 + p[0] / 1.5, .5)
post_y = lambda p: uv('post', span(p[1], .3, 1.95), .5)
rail_z = lambda p: uv('railTop', span(p[2], BED['tail'], BED['head'][1]), .5)
rail_y = lambda p: uv('railTop', span(p[1], BED['solid'], 2), .5)
rack = lambda p: uv('rack', span(p[2], .5, 1.1), .5)


def side_text(s):
    """The strip with the lettering, read from left to right on either side of the vehicle."""
    # From outside, forward is to the left on the vehicle's left side (+X) and to the right on its right.
    z0, z1 = BED['tail'], BED['head'][1]
    return lambda p: uv('sideText', span(p[2], z1, z0) if s > 0 else span(p[2], z0, z1), span(p[1], *S['strip'][::-1]))


def tail_text(p):
    return uv('tailText', span(p[0], W, -W), span(p[1], *S['strip'][::-1]))      # +X is on the left seen from behind


def flip(p, s):
    return (p[0] * s, p[1], p[2])


def arch(lod):
    n = 5 if lod == 0 else 3
    h, y0, y1 = ARCH['half'], .33, ARCH['top']
    if lod == 0:
        return [(FZ - h * math.cos(math.pi * i / n), y0 + (y1 - y0) * math.sin(math.pi * i / n) ** .8) for i in range(n + 1)]
    return [(FZ - h, y0), (FZ - .19, y1 - .02), (FZ + .19, y1 - .02), (FZ + h, y0)]


def cab(lod):
    b = Part(f'Cab_LOD{lod}')
    rows = [0, 1, 2, 3, 4, 5] if lod == 0 else [0, 1, 3, 4]
    cols = [[0, 1, 2, 3], [0, 2, 3], [0, 3]][lod]
    rows_all, plan = S['nose']['rows'], S['nose']['plan']
    z = CAB['back']
    i = ARCH['inner']

    def at(r, c):
        y, depth, half, curve = rows_all[r]
        x, back = plan[c]
        return (x * half, y, depth - back * curve)

    # The front tile covers the nose as far as the third column. The corner beyond it is in the side's tile.
    down = [0]
    for r in range(1, 6):
        down.append(down[-1] + math.dist(at(r, 0), at(r - 1, 0)))
    front_uv = lambda r, c: uv('front', plan[c][0] / plan[2][0], 1 - down[r] / down[-1])
    dark = lambda p: uv('dark', .5, .1 + .8 * span(abs(p[0]), W, i))
    cut = arch(lod) if lod < 2 else [(FZ - .235, .33), (FZ + .235, .33)]
    foot = [(.74 + .01 * min(1, (y - .33) / .29), y, zz) for zz, y in cut]
    deep = [(i, y, zz) for zz, y in cut]
    bottom, waist, cant, crown = (.74, .33, z), (.745, 1.14, z), (.665, 1.72, z), (0, 1.85, z)
    shoulder = (.6, CAB['shoulder'], z)
    for s in (1, -1):
        q = lambda *pts: [flip(p, s) for p in pts]
        for r0, r1 in zip(rows, rows[1:]):
            # From LOD1 the windscreen goes from the centre to the pillar in one piece.
            ends = [cols if lod == 0 or r < 3 else [0, 3] for r in (r0, r1)]
            if ends[0] != ends[1]:
                pts = [(r0, c) for c in ends[0]] + [(r1, 3), (r1, 0)]
                b.face(q(*[at(*k) for k in pts]), FRONT, coords=[front_uv(r, min(c, 2)) for r, c in pts])
                continue
            for c0, c1 in zip(ends[0], ends[0][1:]):
                quad = [(r0, c0), (r0, c1), (r1, c1), (r1, c0)]
                pts = [at(*k) for k in quad]
                corner = c0 == 2
                b.face(q(*pts), FRONT, coords=[cab_side(p) for p in pts] if corner else [front_uv(r, min(c, 2)) for r, c in quad])

        # ---- side, back and roof ----
        edge = [at(r, 3) for r in rows if r < 4]
        if lod < 2:
            b.face(q(bottom, *foot, *edge, waist), (s, 0, 0), cab_side)
            b.face(q(waist, edge[-1], at(4, 3), cant), (s, .1, 0), cab_side)
            back = [bottom, waist, cant]
        else:
            b.face(q(bottom, *foot, *edge, at(4, 3), cant), (s, 0, 0), cab_side)
            back = [bottom, cant]
        if lod == 0:
            b.face(q(cant, at(4, 3), at(5, 3), shoulder), (s, 1, 0), cab_side)
            b.face(q(crown, *[at(5, c) for c in cols], shoulder), UP, roof)
            back.append(shoulder)
        else:
            # The forehead is in the front's tile, so the roof's own tile starts where it ends.
            b.face(q(crown, at(4, 0), at(4, 3), cant), UP, roof)
        b.face(q((0, .33, z), *back, crown), BACK, cab_back)

        # ---- wheel wells ----
        if lod == 0:
            for k in range(len(cut) - 1):
                pts = q(foot[k], foot[k + 1], deep[k + 1], deep[k])
                mid = sum((Vector(p) for p in pts), Vector()) / 4
                b.face(pts, Vector((0, .33 - mid.y, FZ - mid.z)), dark)
            b.face(q(*deep), (s, 0, 0), dark)
            b.face(q((0, .33, z), bottom, foot[0], deep[0], deep[-1], foot[-1], *[at(0, c) for c in cols[::-1]]), DOWN, under)
        elif lod == 2:
            b.face(q(foot[0], (.74, 0, FZ - .13), (.74, 0, FZ + .13), foot[1]), (s, 0, 0), wheel_uv(FZ))
    if lod:
        # One dark tunnel from arch to arch, or at LOD2 the lower half of both wheels as one block.
        across = lambda p, *mid: [p, *mid, flip(p, -1)]
        strip = lambda lo, hi, out, m: b.face(lo + hi[::-1], out, m)
        ring = foot if lod == 1 else [foot[0], (.74, 0, FZ - .13), (.74, 0, FZ + .13), foot[1]]
        for p, r in zip(ring, ring[1:]):
            out = Vector((0, (p[1] + r[1]) / 2 - .33, (p[2] + r[2]) / 2 - FZ)) * (-1 if lod == 1 else 1)
            strip(across(p), across(r), out, lambda _: uv('dark', .5, .55))
        nose = [at(0, c) for c in cols]
        strip(across(bottom, (0, .33, z)), across(foot[0]), DOWN, under)
        strip(across(foot[-1]), [*nose[::-1], *[flip(p, -1) for p in nose[1:]]], DOWN, under)
    return b


def wheel_uv(z0):
    return lambda p: uv('wheel', .5 + (p[2] - z0) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))


def bed(lod):
    """The open bed with its slatted rails and the headboard. Each wall is one face outside and one
    inside, and the atlas alpha cuts the openings. LOD2 walls have no thickness: both faces share
    their points, and backface culling shows the one that looks at the camera."""
    b = Part(f'Bed_LOD{lod}')
    thin = lod == 2
    T, H1 = BED['tail'], BED['head'][1]
    TI = BED['tailgate'] if lod == 0 else T
    H0 = H1 if thin else BED['head'][0]
    I = W if thin else IN
    Y0, YF, YS, YR, YB, ZB = (BED[k] for k in ('bottom', 'floor', 'solid', 'rail', 'beam', 'beamFront'))
    v0, v1 = S['strip']
    top, half = HEAD['top'], HEAD['half']
    chw, chb, chf = CH['half'], CH['bottom'], CH['front']
    dark = lambda p: uv('dark', .5, .4)
    tip0, tip1 = (half, top, H0), (half, top, H1)
    stub = (RZ - .235, RZ + .235)
    for s in (1, -1):
        q = lambda *pts: [flip(p, s) for p in pts]
        out = (s, 0, 0)
        wall = lambda y, z: (W, y, z)
        # ---- outside. The strip with the lettering has its own tile. ----
        if thin:
            b.face(q(wall(YB, T), wall(Y0, stub[0]), wall(Y0, stub[1]), wall(Y0, H1), wall(YR, H1), wall(YR, T), wall(YS, T)), out, bed_side)
            b.face(q(wall(Y0, stub[0]), wall(0, RZ - .13), wall(0, RZ + .13), wall(Y0, stub[1])), out, wheel_uv(RZ))
        else:
            foot = [wall(Y0, T), wall(Y0, ZB)] if lod == 0 else [wall(YB, T), wall(Y0, ZB)]
            b.face(q(*foot, wall(Y0, H1), wall(v0, H1), wall(v0, T)), out, bed_side)
            b.face(q(wall(v0, T), wall(v0, H1), wall(v1, H1), wall(v1, T)), out, side_text(s))
            b.face(q(wall(v1, T), wall(v1, H1), wall(YR, H1), wall(YR, H0), wall(YR, T), wall(YS, T)), out, bed_side)
            b.face(q(wall(YR, H0), wall(YR, H1), tip1, tip0), out, post_y)
            b.face(q((IN, YR, T), (W, YR, T), (W, YR, H0), (IN, YR, H0)), UP, rail_z)
            b.face(q((0, top, H0), tip0, tip1, (0, top, H1)), UP, post_x)
        # ---- inside ----
        if lod == 0:
            b.face(q((IN, YF, TI), (IN, YF, H0), (IN, YR, H0), (IN, YR, T), (IN, YS, T), (IN, YS, TI)), (-s, 0, 0), inner)
            b.face(q((0, YS, T), (IN, YS, T), (IN, YS, TI), (0, YS, TI)), UP, bar_x)
        else:
            b.face(q((I, YF, T), (I, YF, H0), (I, YR, H0), (I, YR, T), (I, YS, T)), (-s, 0, 0), inner)
        b.face(q((0, YF, TI), (I, YF, TI), (I, YF, H0), (0, YF, H0)), UP, floor)
        b.face(q((0, YF, TI), (I, YF, TI), (I, YS, TI), (0, YS, TI)), FRONT, inner_end)
        # ---- headboard ----
        side = [(I, YR, H0)] + ([] if thin else [(W, YR, H0)])
        b.face(q((0, YF, H0), (I, YF, H0), *side, tip0, (0, top, H0)), BACK, head)
        foot = {0: [(0, Y0, H1), (chw, Y0, H1)], 1: [(0, chb, H1)], 2: [(0, Y0, H1)]}[lod]
        edge = [wall(Y0, H1), *([] if thin else [wall(v0, H1), wall(v1, H1)]), wall(YR, H1), tip1, (0, top, H1)]
        if thin:
            for a, c in zip(edge, edge[1:]):    # a fan, so that no triangle has the same points as one on the back
                b.face(q(foot[0], a, c), FRONT, head)
        else:
            b.face(q(*foot, *edge), FRONT, head)
        # ---- tail ----
        if thin:
            b.face(q((0, YB, T), wall(YB, T), wall(YS, T), (0, YS, T)), BACK, rear)
        else:
            b.face(q((0, YB, T), wall(YB, T), *([wall(Y0, T)] if lod == 0 else []), wall(v0, T), (0, v0, T)), BACK, rear)
            b.face(q((0, v1, T), wall(v1, T), wall(YS, T), (IN, YS, T), (0, YS, T)), BACK, rear)
            b.face(q((IN, YS, T), wall(YS, T), wall(YR, T), (IN, YR, T)), BACK, rail_y)
        # ---- below: the beam with the rear lamps, and the chassis ----
        if lod == 0:
            b.face(q(wall(YB, T), wall(YB, ZB), wall(Y0, ZB), wall(Y0, T)), out, bed_side)
            b.face(q(wall(YB, ZB), wall(Y0, ZB), (chw, Y0, ZB), (chw, chb, ZB), (chw, YB, ZB)), FRONT, dark)
            b.face(q((0, YB, T), wall(YB, T), wall(YB, ZB), (chw, YB, ZB), (0, YB, ZB)), DOWN, under)
            b.face(q((0, YB, ZB), (chw, YB, ZB), (chw, chb, ZB), (0, chb, ZB)), FRONT, dark)
            b.face(q((chw, Y0, ZB), wall(Y0, ZB), wall(Y0, H1), (chw, Y0, H1)), DOWN, under)
            b.face(q((chw, chb, ZB), (chw, chb, chf), (chw, Y0, chf), (chw, Y0, H1), (chw, Y0, ZB)), out, chassis)
            b.face(q((0, chb, ZB), (chw, chb, ZB), (chw, chb, chf), (0, chb, chf)), DOWN, under)
            b.face(q((0, chb, chf), (chw, chb, chf), (chw, Y0, chf), (0, Y0, chf)), FRONT, dark)
            b.face(q((0, Y0, H1), (chw, Y0, H1), (chw, Y0, chf), (0, Y0, chf)), UP, dark)
        elif lod == 1:
            # A shallow keel stands in for the chassis.
            b.face(q((0, YB, T), wall(YB, T), wall(Y0, ZB), (0, chb, ZB)), DOWN, under)
            b.face(q((0, chb, ZB), wall(Y0, ZB), wall(Y0, H1), (0, chb, H1)), DOWN, chassis)
    if not thin:
        b.face([(W, v0, T), (0, v0, T), (-W, v0, T), (-W, v1, T), (0, v1, T), (W, v1, T)], BACK, tail_text)
    else:
        across = lambda y, z, *mid: [(W, y, z), *mid, (-W, y, z)]
        strip = lambda lo, hi, out, m: b.face(lo + hi[::-1], out, m)
        strip(across(YB, T, (0, YB, T)), across(Y0, stub[0]), DOWN, under)
        strip(across(Y0, stub[1]), across(Y0, H1, (0, Y0, H1)), DOWN, under)
        strip(across(Y0, stub[0]), across(0, RZ - .13), BACK, dark)
        strip(across(0, RZ - .13), across(0, RZ + .13), DOWN, dark)
        strip(across(0, RZ + .13), across(Y0, stub[1]), FRONT, dark)
    return b


def ledges():
    """What shows through the slats at the foot of a cut-out: the top of the solid board."""
    b = Part('Ledges')
    H0, H1 = BED['head']
    for s in (1, -1):
        b.face([flip(p, s) for p in ((IN, BED['solid'], BED['tail']), (W, BED['solid'], BED['tail']), (W, BED['solid'], H1), (IN, BED['solid'], H1))], UP, bar_z)
    return b


def disc(n, y0, z0, r=RAD, flat=False):
    """A rim of n corners, standing on a corner."""
    turn = n % 2 * math.pi / n
    return [(r * math.cos(turn + 2 * math.pi * i / n), r * math.sin(turn + 2 * math.pi * i / n)) for i in range(n)]


def wheel(name, lod, s, front):
    b = Part(f'{name}_LOD{lod}')
    n = 12 if lod == 0 else 7
    z0 = FZ if front else RZ
    x0 = s * S['wheel']['outer']
    x1 = x0 - s * S['wheel']['width']
    ring = [(RAD + c, z0 + k) for c, k in disc(n, RAD, z0)]
    A, B = [(x0, y, z) for y, z in ring], [(x1, y, z) for y, z in ring]
    face = wheel_uv(z0)
    for i in range(n):
        j = (i + 1) % n
        u0 = i / n * 2 % 1
        b.face([A[i], A[j], B[j], B[i]], (0, ring[i][0] + ring[j][0] - 2 * RAD, ring[i][1] + ring[j][1] - 2 * z0),
               coords=[uv('tread', u, v) for u, v in ((u0, 0), (min(1, u0 + 2 / n), 0), (min(1, u0 + 2 / n), 1), (u0, 1))])
    if lod == 0:
        hub = (x0 - s * .03, RAD, z0)
        for i in range(n):
            b.face([A[i], A[(i + 1) % n], hub], (s, 0, 0), face)
    else:
        b.face(A, (s, 0, 0), face)
    b.face(B, (-s, 0, 0), lambda p: uv('dark', .5, .6))
    return b


def spare(lod):
    """Lies flat on the rack."""
    b = Part(f'Spare_LOD{lod}')
    n = [10, 6, 4][lod]
    zc, y0 = S['spare']['z'], S['spare']['bottom']
    y1 = y0 + S['spare']['width']
    r = RAD if lod < 2 else RAD * 1.12
    ring = disc(n, 0, 0, r) if lod < 2 else [(r * math.cos(a), r * math.sin(a)) for a in (math.pi / 4 + math.pi / 2 * i for i in range(4))]
    A, B = [(x, y1, zc + z) for x, z in ring], [(x, y0, zc + z) for x, z in ring]
    face = lambda p: uv('wheel', .5 + p[0] / (2 * r), .5 + (p[2] - zc) / (2 * r))
    for i in range(n):
        j = (i + 1) % n
        u0 = i / n * 2 % 1
        b.face([A[i], A[j], B[j], B[i]], (ring[i][0] + ring[j][0], 0, ring[i][1] + ring[j][1]),
               coords=[uv('tread', u, v) for u, v in ((u0, 0), (min(1, u0 + 2 / n), 0), (min(1, u0 + 2 / n), 1), (u0, 1))])
    if lod == 0:
        for i in range(n):
            b.face([A[i], A[(i + 1) % n], (0, y1 - .03, zc)], UP, face)
    else:
        b.face(A, UP, face)
    b.face(B, DOWN, lambda p: uv('dark', .5, .5))
    return b


def block(name, lo, hi, mapping):
    b = Part(name)
    for axis in range(3):
        i, j = [k for k in range(3) if k != axis]
        for side, v in ((-1, lo), (1, hi)):
            pts = []
            for a, c in ((lo, lo), (hi, lo), (hi, hi), (lo, hi)):
                p = [0, 0, 0]
                p[axis], p[i], p[j] = v[axis], a[i], c[j]
                pts.append(tuple(p))
            out = [0, 0, 0]
            out[axis] = side
            b.face(pts, out, mapping)
    return b


def side_mirror(lod, s):
    """A head that narrows to its arm on the windscreen pillar."""
    b = Part(f"Mirror_{'L' if s > 0 else 'R'}_LOD{lod}")
    out = [(.9, 1.13, 1.46), (.9, 1.13, 1.51), (.89, 1.36, 1.49), (.89, 1.36, 1.44)]
    mid = [(.775, 1.13, 1.47), (.775, 1.13, 1.52), (.765, 1.36, 1.5), (.765, 1.36, 1.45)]
    grey = lambda p: uv('mirror', .75, .5)
    glass = lambda p: uv('mirror', .5 * span(p[0], .765, .9), span(p[1], 1.36, 1.13))
    if lod == 1:
        a, root = [(.77, 1.13, 1.47), (.9, 1.2, 1.48), (.83, 1.36, 1.47)], (.75, 1.2, 1.43)
        f = [flip(p, s) for p in a]
        c = (Vector(f[0]) + Vector(f[1]) + Vector(f[2]) + Vector(flip(root, s))) / 4
        for tri in ([f[0], f[1], f[2]], [f[0], f[1], flip(root, s)], [f[1], f[2], flip(root, s)], [f[2], f[0], flip(root, s)]):
            b.face(tri, sum((Vector(p) for p in tri), Vector()) / 3 - c, grey)
        return b
    root = [(.752, 1.16, 1.43), (.752, 1.16, 1.46), (.744, 1.2, 1.45), (.744, 1.2, 1.42)]
    rings = [out, mid, root]
    f = lambda ps: [flip(p, s) for p in ps]
    outs = [DOWN, FRONT, UP, BACK]
    b.face(f(out), (s, 0, 0), grey)
    b.face(f(rings[-1]), (-s, 0, 0), grey)
    for k, (p, q) in enumerate(zip(rings, rings[1:])):
        for i in range(4):
            j = (i + 1) % 4
            m = grey
            if i == 3 and k == 0:
                m = lambda p: glass((abs(p[0]), p[1], p[2]))
            b.face(f([p[i], p[j], q[j], q[i]]), outs[i], m)
    return b


# ---- material and assembly ----
image = bpy.data.images.load(str(ROOT / 'public' / 'vehicles' / f'pickup-{SKIN}.webp'))
material = bpy.data.materials.new('Pickup atlas')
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


def open_part(part):
    """For the ledges, which sit inside a closed part and have no thickness."""
    me = bpy.data.meshes.new(part.name)
    part.bm.normal_update()
    part.bm.to_mesh(me)
    obj = bpy.data.objects.new(part.name, me)
    obj['joint'] = 'Body'
    me.materials.append(material)
    return obj


def build(lod):
    parts = [(cab(lod), 'Body'), (bed(lod), 'Body')]
    if lod < 2:
        parts += [(wheel('Wheel_FL', lod, 1, True), 'Wheel_FL'), (wheel('Wheel_FR', lod, -1, True), 'Wheel_FR'),
                  (wheel('Wheel_RL', lod, 1, False), 'Wheel_R'), (wheel('Wheel_RR', lod, -1, False), 'Wheel_R')]
        parts += [(side_mirror(lod, s), 'Body') for s in (1, -1)]
    parts.append((spare(lod), 'Body'))
    H1, z = BED['head'][1], S['spare']['z']
    if lod == 0:
        # Two arms from the headboard carry the spare tyre.
        parts += [(block(f'Arm_{i}', (x - .02, 1.875, H1 + .001), (x + .02, S['spare']['bottom'] - .001, 1.09), rack), 'Body')
                  for i, x in enumerate((.17, -.17))]
    collection = bpy.data.collections.new(f'pickup_LOD{lod}')
    scene.collection.children.link(collection)
    objects = []
    for part, joint in parts:
        obj = part.finish(joint)
        collection.objects.link(obj)
        objects.append(obj)
    poses = [{'Wheel_FL': (t, r), 'Wheel_FR': (t, r), 'Wheel_R': (0, r)} for t in (0, -.6, .6) for r in (0, .14, .28)]
    meshkit.check(objects, BONES, poses)
    if lod < 2:
        obj = open_part(ledges())
        collection.objects.link(obj)
        objects.append(obj)
    return objects


report, uvs = {}, {}
for lod in (0, 1, 2):
    objects = build(lod)
    points = [(v.co.x, v.co.z, RZ - v.co.y) for o in objects for v in o.data.vertices]
    tris = {o.name: len(o.data.polygons) for o in objects}
    report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris,
                           'min': [round(min(p[k] for p in points), 3) for k in range(3)], 'max': [round(max(p[k] for p in points), 3) for k in range(3)]}
    uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
    meshkit.export(objects, BONES, f'pickup_LOD{lod}', ROOT / 'public' / 'vehicles' / f'pickup_LOD{lod}.glb', 'Pickup_Rig')
    if lod:
        bpy.data.collections[f'pickup_LOD{lod}'].hide_viewport = True
        bpy.data.collections[f'pickup_LOD{lod}'].hide_render = True
print(json.dumps(report, indent=1))
out = ROOT / '.cache' / 'pickup'
out.mkdir(parents=True, exist_ok=True)
(out / 'report.json').write_text(json.dumps(report, indent=1))
(out / 'uvs.json').write_text(json.dumps(uvs))
image.pack()
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'pickup.blend'))
