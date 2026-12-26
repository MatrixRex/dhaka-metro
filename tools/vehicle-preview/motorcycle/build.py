"""Commuter motorcycle with its rider: three LODs, mesh checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/motorcycle/build.py

Points are (x, y, z) in the game's axes: +X the vehicle's left, y up, +Z forward, metres, with z = 0
in the middle of the footprint. Cards are pairs of faces, one for each side.
"""
import bpy, json, math, sys
from collections import Counter
from pathlib import Path
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
import meshkit
from meshkit import triangulate

S = json.loads((HERE / 'layout.json').read_text(encoding='utf8'))
AW, AH = S['atlas']
FZ, RZ, STEER = (S['axles'][k] for k in ('front', 'rear', 'steer'))
RAD, HALF, HOLE = (S['wheel'][k] for k in ('radius', 'half', 'hole'))
SIDES = (1, -1)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
meshkit.Part.origin = RZ


def uv(tile, a, b):
    x, y, w, h = S['tiles'][tile]
    k = S['inset']
    a, b = min(1, max(0, a)), min(1, max(0, b))
    return (x + k + a * (w - 2 * k)) / AW, 1 - (y + k + b * (h - 2 * k)) / AH


def flat(tile, view=None, axis=2):
    """A tile seen square on: across `axis`, y up."""
    a0, a1, b0, b1 = S['views'][view or tile]
    return lambda p: uv(tile, (p[axis] - a0) / (a1 - a0), (b1 - p[1]) / (b1 - b0))


def swatch(tile):
    return lambda p: uv(tile, .5 + .35 * math.sin(p[0] * 9 + p[2] * 5), .5 + .35 * math.sin(p[1] * 7 + p[2] * 3))


# Edges of the bike sharper than this stay hard: tube ends, the tyre's section.
CREASE = 80


class Part(meshkit.Part):
    """`joint` is where a face's points go unless they are named in `moving`: the rider's hands stay
    with the bar, so that the forearm between an elbow and a hand stretches as the bar turns."""

    def __init__(self, name, joint='Body', closed=True, crease=CREASE):
        super().__init__(name)
        self.joint, self.closed, self.crease, self.joints = joint, closed, math.radians(crease), {}

    def corner(self, p, side, joint):
        key = (*(round(v, 4) for v in p), side, joint)
        if key not in self.points:
            self.points[key] = self.bm.verts.new((p[0], -(p[2] - RZ), p[1]))
            self.joints[self.points[key]] = joint
        return self.points[key]

    def face(self, pts, out, mapping=None, coords=None, side=0, joint=None, moving=()):
        coords = coords or [mapping(p) for p in pts]
        n = Vector()
        for a, b in zip(pts, pts[1:] + pts[:1]):
            n += Vector(a).cross(Vector(b))
        if n.dot(Vector(out)) < 0:
            pts, coords = pts[::-1], coords[::-1]
        joint = joint or self.joint
        for tri in triangulate(pts):
            f = self.bm.faces.new([self.corner(pts[i], side, joint + '_Fork' if tuple(pts[i]) in moving else joint) for i in tri])
            for loop, i in zip(f.loops, tri):
                loop[self.layer].uv = coords[i]

    def card(self, pts, out, mapping):
        self.face(pts, out, mapping, side=1)
        self.face(pts, -Vector(out), mapping, side=2)

    def tube(self, rows, mapping, caps=(True, True), cap=None, **kw):
        """Skins rings of equal size. `mapping` takes a point, or is a tile to wrap: along, then round."""
        n = len(rows[0])
        mid = [sum((Vector(p) for p in r), Vector()) / n for r in rows]
        for r, (a, b) in enumerate(zip(rows, rows[1:])):
            for i in range(n):
                j = (i + 1) % n
                quad = [a[i], a[j], b[j], b[i]]
                out = sum((Vector(p) for p in quad), Vector()) / 4 - (mid[r] + mid[r + 1]) / 2
                if callable(mapping):
                    self.face(quad, out, mapping, **kw)
                else:
                    u0, u1, v0, v1 = r / (len(rows) - 1), (r + 1) / (len(rows) - 1), i / n, (i + 1) / n
                    self.face(quad, out, coords=[uv(mapping, *c) for c in ((u0, v0), (u0, v1), (u1, v1), (u1, v0))], **kw)
        end = cap or (mapping if callable(mapping) else swatch('dark'))
        if caps[0]:
            self.face(rows[0], mid[0] - mid[1], end, **kw)
        if caps[1]:
            self.face(rows[-1], mid[-1] - mid[-2], end, **kw)

    def rod(self, points, radius, mapping, n=3):
        """A bar through some points, a triangle in section, with an edge upwards."""
        pts = [Vector(p) for p in points]
        rows = []
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            side = d.cross(Vector((0, 1, 0)) if abs(d.y) < .85 else Vector((0, 0, 1))).normalized()
            up = side.cross(d)
            rows.append([tuple(p + radius * (math.cos(a) * up + math.sin(a) * side)) for a in (2 * math.pi * k / n for k in range(n))])
        self.tube(rows, mapping)

    def finish(self):
        bm = self.bm
        bm.normal_update()
        where = lambda f: [tuple(round(c, 3) for c in (v.co.x, v.co.z, RZ - v.co.y)) for v in f.verts]
        # Regions of the rider meet in edges of their own, so edges are matched by position.
        key = lambda v: tuple(round(c, 4) for c in v.co)
        edges = Counter((key(l.vert), key(l.link_loop_next.vert)) for f in bm.faces for l in f.loops)
        if self.closed:
            for (a, b), k in edges.items():
                if k != 1 or edges[(b, a)] != 1:
                    raise SystemExit(f'{self.name}: open or flipped edge {a} {b}')
            if bm.calc_volume(signed=True) <= 0:
                raise SystemExit(self.name + ': inside out')
        for f in bm.faces:
            if f.calc_area() < 1e-5:
                raise SystemExit(f'{self.name}: degenerate triangle {where(f)}')
            f.smooth = True
        for e in bm.edges:
            e.smooth = e.is_manifold and e.calc_face_angle() < self.crease
        bm.verts.index_update()
        groups = {}
        for v, joint in self.joints.items():
            groups.setdefault(joint, []).append(v.index)
        me = bpy.data.meshes.new(self.name)
        bm.to_mesh(me)
        obj = bpy.data.objects.new(self.name, me)
        for joint, ids in groups.items():
            obj.vertex_groups.new(name=joint).add(ids, 1, 'REPLACE')
        obj['joint'] = self.joint
        obj.data.materials.append(material)
        return obj


# ---- wheels ----
def wheel(name, lod, z):
    """LOD0: a closed tyre, rounded in section from the rim over both shoulders, and a card with the spokes.
    Below that a tread band between two square discs, which the atlas cuts round at any roll."""
    disc = lambda p: uv('wheel', .5 + (p[2] - z) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))
    n = (24, 10, 6)[lod]
    def at(i, x, r):
        a = math.pi / 2 + 2 * math.pi * i / n
        return x, RAD + r * math.sin(a), z + r * math.cos(a)
    tyre = Part(name, name, closed=lod == 0)
    # The section at LOD0: the rim, then the widest of one wall, both edges of the tread and the other wall.
    wide = HOLE + .6 * (RAD - HOLE)
    section = [(0, HOLE), (HALF, wide), (.6 * HALF, RAD), (-.6 * HALF, RAD), (-HALF, wide)]
    for i in range(n):
        middle = Vector(at(i + .5, 0, 1)) - Vector((0, RAD, z))
        a = i % 2 / 2
        tread = [uv('tread', c, v) for c, v in ((a, 0), (a + .5, 0), (a + .5, 1), (a, 1))]
        if lod == 0:
            for k, (p0, p1) in enumerate(zip(section, section[1:] + section[:1])):
                quad = [at(i, *p0), at(i + 1, *p0), at(i + 1, *p1), at(i, *p1)]
                out = sum((Vector(q) for q in quad), Vector()) / 4 - Vector(at(i + .5, 0, (RAD + HOLE) / 2))
                if k == 2:
                    tyre.face(quad, out, coords=[tread[j] for j in (0, 1, 2, 3)])
                else:
                    tyre.face(quad, out, disc)
        else:
            band = [at(i, HALF, RAD), at(i + 1, HALF, RAD), at(i + 1, -HALF, RAD), at(i, -HALF, RAD)]
            tyre.face(band, middle, coords=tread)
    if lod == 0:
        spokes = Part(name + '_Spokes', name, closed=False)
        # Its corners end inside the tyre.
        spokes.card([(0, RAD + v * HOLE, z + u * HOLE) for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))], (1, 0, 0), disc)
        return [tyre, spokes]
    for s in SIDES:
        tyre.face([(s * HALF, RAD + v * RAD, z + u * RAD) for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))], (s, 0, 0), disc, side=s)
    return [tyre]


# ---- tank, seat and tail in one ----
# Half widths and points at the top edge, the widest line and the bottom, from the tail lamp to the tank's nose.
BODY = [
    [(.055, .824, -.954), (.1, .765, -.9), (.07, .703, -.846)],
    [(.11, .845, -.8), (.145, .775, -.78), (.1, .67, -.76)],
    [(.115, .8, -.5), (.15, .72, -.5), (.105, .6, -.5)],
    [(.105, .757, -.3), (.15, .665, -.3), (.1, .492, -.3)],
    [(.075, .77, -.135), (.142, .665, -.14), (.1, .502, -.14)],
    [(.045, .838, -.025), (.135, .72, -.04), (.1, .582, -.05)],
    [(.08, .872, .07), (.183, .745, .08), (.1, .606, .08)],
    [(.07, .862, .2), (.172, .735, .22), (.09, .6, .21)],
    [(.04, .765, .315), (.075, .7, .362), (.05, .625, .305)],
]


def body(lod):
    b = Part('Body', closed=lod < 2)
    rows = [BODY[i] for i in ((0, 1, 2, 3, 4, 5, 6, 7, 8), (0, 1, 4, 6, 8), (0, 4, 6, 8))[lod]]
    if lod == 1:    # the line from here to the front of the seat runs under the rider
        rows[1] = [(.11, .818, -.8), *rows[1][1:]]
    if lod == 2:
        rows = [[t, (m[0] * .93, (m[1] + 2 * low[1]) / 3, low[2])] for t, m, low in rows]
    side, dark = flat('side'), swatch('dark')
    x0, x1, w0, w1 = S['views']['top']
    top = lambda p: uv('top', (p[2] - x0) / (x1 - x0), (p[0] - w0) / (w1 - w0))
    m = lambda p, s: (s * p[0], p[1], p[2])
    for p, q in zip(rows, rows[1:]):
        b.face([m(p[0], 1), m(q[0], 1), m(q[0], -1), m(p[0], -1)], (0, 1, 0), top)
        if lod < 2:     # nobody sees the underside
            b.face([m(p[-1], 1), m(q[-1], 1), m(q[-1], -1), m(p[-1], -1)], (0, -1, 0), dark)
        for s in SIDES:
            for k in range(len(p) - 1):
                b.face([m(p[k], s), m(q[k], s), m(q[k + 1], s), m(p[k + 1], s)], (s, 0, 0), side)
    hoop = lambda r: [m(p, 1) for p in r] + [m(p, -1) for p in reversed(r)]
    lamp = lambda p: uv('lamp', .5 + p[0] / .21, (.826 - p[1]) / .125)
    b.face(hoop(rows[0]), (0, 0, -1), lamp)
    if lod < 2:
        b.face(hoop(rows[-1]), (0, 0, 1), lambda p: uv('fender', .5 + p[0], .5 + (p[1] - .7)))
    return b


# ---- engine and frame ----
ENGINE = [(-.21, .482), (-.14, .492), (-.05, .572), (.08, .597), (.285, .575), (.2, .235), (.14, .205), (-.18, .205)]


def engine(lod):
    b = Part('Engine', closed=lod < 2)
    pts = [ENGINE, [(-.21, .468), (.02, .552), ENGINE[4], ENGINE[5], ENGINE[7]], [(-.3, .465), (.285, .55), (.2, .22), (-.3, .24)]][lod]
    x, dark = .11, swatch('dark')
    for s, tile in ((1, 'engineLeft'), (-1, 'engineRight')):
        b.face([(s * x, y, z) for z, y in pts], (s, 0, 0), flat(tile, 'engine'))
    c = Vector((0, .4, .04))
    for (z0, y0), (z1, y1) in zip(pts, pts[1:] + pts[:1]):
        if lod == 2 and y0 == y1:
            continue        # nobody sees the underside
        quad = [(x, y0, z0), (x, y1, z1), (-x, y1, z1), (-x, y0, z0)]
        b.face(quad, Vector((0, (y0 + y1) / 2, (z0 + z1) / 2)) - c, dark)
    return b


def box(name, near, far, tile, view):
    """A slab from one x to another, with its picture on the outer face."""
    b = Part(name)
    pts = near[1]
    b.face([(near[0], y, z) for z, y in pts], (near[0], 0, 0), flat(tile, view))
    b.face([(far, y, z) for z, y in pts], (-near[0], 0, 0), swatch('dark'))
    c = [sum(p[k] for p in pts) / len(pts) for k in (0, 1)]
    for (z0, y0), (z1, y1) in zip(pts, pts[1:] + pts[:1]):
        b.face([(near[0], y0, z0), (near[0], y1, z1), (far, y1, z1), (far, y0, z0)],
               (0, (y0 + y1) / 2 - c[1], (z0 + z1) / 2 - c[0]), swatch('dark'))
    return b


def lower(lod):
    """Chain case, exhaust, and the open work: shock absorbers with the swing arm, and the saree guard."""
    parts = []
    if lod == 2:
        return parts
    if lod == 0:
        parts.append(box('Chain', (.098, [(-.735, .385), (-.215, .37), (-.215, .24), (-.7, .24)]), .058, 'chain', 'chain'))
    n = (10, 5)[lod]
    path = [((-.205, .33, -.8), .05), ((-.2, .28, -.43), .055), ((-.142, .24, -.17), .02)]
    if lod:
        path = [(path[0][0], .058), (path[1][0], .064), path[2]]     # a triangle as thick as the tube
    rows = [[(c[0] - r * math.cos(a), c[1] + r * math.sin(a), c[2]) for a in (2 * math.pi * k / n for k in range(n))]
            for c, r in path]
    b = Part('Exhaust')
    b.tube(rows, 'exhaust')
    parts.append(b)
    z0, z1, y0, y1 = S['views']['stays']
    for s in SIDES:
        b = Part(f'Stays_{s}', closed=False)
        b.card([(s * .104, y, z) for z, y in ((-.7, y0), (z1, y0), (z1, .443), (-.52, y1))], (s, 0, 0), flat('stays'))
        parts.append(b)
    z0, z1, y0, y1 = S['views']['guard']
    b = Part('SareeGuard', closed=False)
    b.card([(.2, y0, z0), (.17, y0, z1), (.115, y1, z1), (.155, y1, z0)], (1, 0, 0), flat('guard'))
    parts.append(b)
    if lod == 0:
        x0, x1, y0, y1 = S['views']['crash']
        b = Part('CrashGuard', closed=False)
        b.card([(x, y, .292) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))], (0, 0, 1), flat('crash', axis=0))
        parts.append(b)
        for s in SIDES:
            b = Part(f'Peg_{s}')
            b.rod([(s * .113, .285, -.05), (s * .255, .285, -.05)], .016, swatch('dark'))
            parts.append(b)
    # Rear mudguard with the number plate, down to an edge.
    b = Part('Flap')
    ring = lambda y, z, w: [(w, y, z), (-w, y, z)]
    back = [*ring(.698, -.874, .072), *ring(.44, -1.004, .05)[::-1]]
    front = [*ring(.688, -.836, .072), *back[2:]]
    dark = swatch('dark')
    b.face(back, (0, 0, -1), lambda p: uv('flap', .5 + p[0] / .15, (.7 - p[1]) / .265))
    b.face(front, (0, -.3, 1), dark)
    b.face([back[0], back[1], front[1], front[0]], (0, 1, 0), dark)
    for i, j, out in ((0, 3, 1), (1, 2, -1)):
        b.face([back[i], back[j], front[i]], (out, 0, 0), dark)
    parts.append(b)
    return parts


# ---- all that turns with the bar ----
def front(lod):
    parts = []
    # Cowl with the headlamp and fly screen: the front rows, then where the sides end.
    base_rows = [((.065, .725, .61), (.085, .72, .5)), ((.1, .79, .645), (.155, .8, .425)),
                 ((.105, .885, .61), (.18, .905, .4)), ((.115, .965, .535), (.13, .965, .43)),
                 ((.09, 1.042, .45), None)]
    if lod == 0:
        rows = [base_rows[0], ((.0825, .7575, .6275), (.12, .76, .4625)), *base_rows[1:]]
    elif lod == 1:
        rows = [((.08, .725, .61), (.13, .74, .475)), ((.0925, .805, .61), (.15, .7925, .4375)),
                ((.105, .885, .61), (.17, .895, .4)), base_rows[4]]
    else:
        rows = [base_rows[0], base_rows[2], base_rows[4]]
    b = Part('Cowl', 'Fork')
    face, side = flat('cowlFront', axis=0), flat('cowlSide')
    dials = lambda p: uv('gauges', .5 + p[0] / .37, (1.045 - p[1]) / .33)
    m = lambda p, s: (s * p[0], p[1], p[2])
    for (f0, k0), (f1, k1) in zip(rows, rows[1:]):
        b.face([m(f0, 1), m(f1, 1), m(f1, -1), m(f0, -1)], (0, .2, 1), face)
        k = k1 or f1
        b.face([m(k0, 1), m(k, 1), m(k, -1), m(k0, -1)], (0, 0, -1), dials)
        for s in SIDES:
            b.face([m(f0, s), m(f1, s), *([m(k1, s)] if k1 else []), m(k0, s)], (s, 0, .2), side)
    f, k = rows[0]
    b.face([m(f, 1), m(f, -1), m(k, -1), m(k, 1)], (0, -1, 0), swatch('dark'))
    parts.append(b)

    b = Part('Fender', 'Fork', closed=lod < 2)
    n = (15, 5, 2)[lod]
    a0, a1 = math.radians(46), math.radians(188 if lod == 0 else 165)
    out = (.008, .036, .036)[lod]
    arc = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        at = lambda r, x: (x, RAD + r * math.sin(a), FZ + r * math.cos(a))
        arc.append([at(.326 + out, .056), at(.352 + out, .036), at(.352 + out, -.036), at(.326 + out, -.056)] if lod == 1 else
                   [at(.324 + out, .057), at(.354 + out, 0), at(.324 + out, -.057)])
    around = lambda p: uv('fender', (math.atan2(p[1] - RAD, p[2] - FZ) % (2 * math.pi) - a0) / (a1 - a0), .5 + p[0] / .115)
    if lod < 2:
        b.tube(arc, around)
    else:           # only the top
        for p, q in zip(arc, arc[1:]):
            for i in (0, 1):
                quad = [p[i], p[i + 1], q[i + 1], q[i]]
                b.face(quad, sum((Vector(c) for c in quad), Vector()) / 4 - Vector((0, RAD, FZ)), around)
    parts.append(b)

    for s in SIDES:
        b = Part(f'Leg_{s}', 'Fork')
        lo, hi = Vector((s * .09, .285, .663)), Vector((s * .09, .885, .338))
        length = (hi - lo).length
        along = lambda p: uv('fork', .5 + (p[0] - s * .09) / .05, 1 - (Vector(p) - lo).dot(hi - lo) / length ** 2)
        if lod < 2:
            b.rod([tuple(lo), tuple(hi)], .021, along)
            parts.append(b)
    if lod == 2:
        b = Part('Legs', 'Fork', closed=False)
        for s in SIDES:
            quad = [(s * .075, .29, .7), (s * .075, .29, .645), (s * .075, .9, .305), (s * .075, .9, .36)]
            b.face(quad, (s, 0, 0), lambda p: uv('fork', .5, 1 - (p[1] - .285) / .6), side=s)
        parts.append(b)
        return parts
    b = Part('Bar', 'Fork')
    end = .284 if lod == 0 else .235
    b.rod([(-end, .98, .243), *([(-.085, .912, .338), (.085, .912, .338)] if lod == 0 else [(0, .915, .325)]), (end, .98, .243)], .017, 'bar', n=4)
    parts.append(b)
    for s in SIDES:
        # Mirror: the glass towards the rider, a shell to a point in front.
        b = Part(f'Mirror_{s}', 'Fork')
        glass = [(s * .262, 1.115, .243), (s * .295, 1.172, .243), (s * .39, 1.17, .243), (s * .375, 1.1, .243)]
        tip = (s * .32, 1.135, .29)
        b.face(glass, (0, 0, -1), lambda p: uv('mirror', (abs(p[0]) - .262) / .28, (1.172 - p[1]) / .072))
        for p, q in zip(glass, glass[1:] + glass[:1]):
            c = (Vector(p) + Vector(q)) / 2 - Vector((s * .33, 1.135, .243))
            b.face([p, q, tip], (c.x, c.y, .02), lambda p: uv('mirror', .8, .5 + (p[1] - 1.135) * 4))
        parts.append(b)
        b = Part(f'Stalk_{s}', 'Fork')
        b.rod([(s * .225, .958, .272), (s * .31, 1.135, .258)], .009, swatch('dark'))
        parts.append(b)
    return parts


def blinkers(lod):
    parts = []
    if lod:
        return parts
    for joint, x, y, z, f in (('Fork', .122, .79, .5, 1), ('Body', .078, .728, -.84, -1)):
        for s in SIDES:
            b = Part(f'Blinker_{joint}_{s}', joint)
            inner, outer, ring = (s * x, y, z), (s * (x + .115), y, z), []
            for k in range(3):
                a = 2 * math.pi * k / 3 + math.pi / 6
                ring.append((s * (x + .07), y + .026 * math.sin(a), z + f * .03 * math.cos(a)))
            # The lens faces along the bike, on the outer half; the rest is the black housing.
            on = lambda p: uv('blinker', (abs(p[0]) - x) / .115, .5 - f * (p[2] - z) / .075)
            for p, q in zip(ring, ring[1:] + ring[:1]):
                c = (Vector(p) + Vector(q)) / 2 - Vector((s * (x + .07), y, z))
                for tip in (inner, outer):
                    b.face([p, q, tip], (c.x, c.y, c.z), on)
            parts.append(b)
    return parts


# ---- the rider: one welded skin in regions that each take a colour ----
def rider(lod):
    # Rider surfaces are one continuous character. Keep their vertex normals smooth
    # across panel and material boundaries, including the UV seams. Bike parts retain
    # their own crease values below.
    smooth = 180
    b = Part('Rider', 'Shirt', crease=smooth)
    m = lambda p, s: (s * p[0], p[1], p[2])
    cloth = lambda tile, y0, y1: lambda p: uv(tile, .5 + p[0] * 1.6 + p[2] * .5, (y1 - p[1]) / (y1 - y0))
    shirt, trousers = cloth('shirt', .84, 1.42), cloth('trousers', .33, .97)
    shoe = lambda p: uv('shoe', (p[2] + .19) / .29, (.42 - p[1]) / .12)
    SHIRT, TROUSERS, SKIN, SHOES, HELMET = (dict(joint=j) for j in ('Shirt', 'Trousers', 'Skin', 'Shoes', 'Helmet'))
    mean = lambda q: sum((Vector(p) for p in q), Vector()) / len(q)
    head = (0, 1.555, -.09)

    def helmet(rows, n):
        """Rings (y, z, radius across, radius along); the picture runs round from the back."""
        rings = [[(rx * math.sin(a), y, z - rz * math.cos(a)) for a in (2 * math.pi * k / n for k in range(n))] for y, z, rx, rz in rows]
        low, high = rows[0][0], rows[-1][0]
        for r0, r1 in zip(rings, rings[1:]):
            for i in range(n):
                j = (i + 1) % n
                quad = [r0[i], r0[j], r1[j], r1[i]]
                u = (i / n, (i + 1) / n)
                b.face(quad, mean(quad) - Vector((0, 1.55, -.09)),
                       coords=[uv('helmet', c, (high + .03 - p[1]) / (high + .03 - low)) for c, p in zip((u[0], u[1], u[1], u[0]), quad)], **HELMET)
        b.face(rings[-1], (0, 1, 0), lambda p: uv('helmet', .08 + p[0] * .4, .03 + (p[2] + .1) * .1), **HELMET)
        return rings[0]

    if lod == 2:
        # Trunk with the arms as one block, a wedge for each leg, and the helmet.
        sq = lambda y, z, x, d, lean=0: [(x, y, z - d), (-x, y, z - d), (-x, y - lean, z + d), (x, y - lean, z + d)]
        hip, chest = sq(.888, -.255, .152, .115), sq(1.38, -.14, .175, .085)
        b.tube([hip, chest], shirt, (False, False), **SHIRT)
        b.face(hip, (0, -1, 0), trousers, **TROUSERS)
        ear, crown = sq(1.45, -.1, .1, .118), sq(1.685, -.1, .082, .095)
        b.tube([chest, ear], shirt, (False, False), **SHIRT)
        for i in range(4):
            quad = [ear[i], ear[(i + 1) % 4], crown[(i + 1) % 4], crown[i]]
            c = (-.09, .16, .41, .66)[i]
            b.face(quad, mean(quad) - Vector((0, 1.6, -.09)),
                   coords=[uv('helmet', c + d, (1.715 - p[1]) / .27) for d, p in zip((0, .18, .18, 0), quad)], **HELMET)
        b.face(crown, (0, 1, 0), lambda p: uv('helmet', .08 + p[0] * .4, .04), **HELMET)
        legs = []
        for s in SIDES:
            leg = Part(f'Leg_Rider_{s}', 'Trousers', closed=False, crease=smooth)
            tri = [[(0, .884, -.36), (0, .815, -.31), (s * .18, .85, -.22)],
                   [(s * .23, .83, .19), (s * .245, .71, .13), (s * .33, .76, .15)],
                   [(s * .16, .31, .05), (s * .16, .31, -.14), (s * .235, .31, -.05)]]
            leg.tube(tri, trousers, (False, False))
            arm = Part(f'Arm_Rider_{s}', 'Shirt', closed=False, crease=smooth)
            grip = [(s * .3, 1.01, .22), (s * .3, .95, .22), (s * .37, .98, .22)]
            root = [(s * .182, 1.35, -.13), (s * .18, 1.13, -.12), (s * .24, 1.25, -.08)]
            arm.tube([root, grip], shirt, (False, False), moving=set(grip))
            legs += [leg, arm]
        return [b, *legs]

    # Trunk, seated: rings of four from the seat to the shoulders. The sides of the lowest take the legs.
    R0 = lambda s: [(s * .135, .797, -.375), (s * .125, .786, -.19)]
    R1 = lambda s: [(s * .15, .945, -.365), (s * .14, .935, -.15)]
    R2 = lambda s: [(s * .18, 1.17, -.3), (s * .172, 1.15, -.075)]
    R3 = lambda s: [(s * .172, 1.385, -.225), (s * .165, 1.375, -.065)]
    if lod:
        R2 = lambda s: [(s * .165, 1.13, -.3), (s * .155, 1.11, -.09)]
    front_mid = [(0, .792, -.26), (0, .95, -.17)]
    b.face([R0(1)[0], R0(1)[1], front_mid[0], R0(-1)[1], R0(-1)[0]], (0, -1, 0), trousers, **TROUSERS)
    b.face([R0(1)[0], R0(-1)[0], R1(-1)[0], R1(1)[0]], (0, 0, -1), trousers, **TROUSERS)
    b.face([R1(1)[0], R1(-1)[0], R2(-1)[0], R2(1)[0]], (0, 0, -1), shirt, **SHIRT)
    b.face([R1(1)[1], front_mid[1], R1(-1)[1], R2(-1)[1], R2(1)[1]], (0, 0, 1), shirt, **SHIRT)
    b.face([R2(1)[0], R2(-1)[0], R3(-1)[0], R3(1)[0]], (0, 0, -1), shirt, **SHIRT)
    b.face([R2(1)[1], R2(-1)[1], R3(-1)[1], R3(1)[1]], (0, 0, 1), shirt, **SHIRT)

    def ring(centre, d, r, n, flat_=1.):
        d = Vector(d).normalized()
        u = Vector((1, 0, 0)) - d * d.x
        u.normalize()
        w = d.cross(u)
        return [tuple(Vector(centre) + r * (math.cos(a) * u + flat_ * math.sin(a) * w)) for a in (math.pi / 4 + 2 * math.pi * i / n for i in range(n))]

    def align(root, r):
        """Turns a ring so that its points follow the root's."""
        c0, c1, n = mean(root), mean(r), len(root)
        options = [q[i:] + q[:i] for q in (r, r[::-1]) for i in range(n)]
        return min(options, key=lambda q: sum(((Vector(a) - c0).normalized() - (Vector(c) - c1).normalized()).length for a, c in zip(root, q)))

    for s in SIDES:
        b.face([*R0(s), R1(s)[1], R1(s)[0]], (s, 0, 0), trousers, **TROUSERS)
        b.face([*R1(s), R2(s)[1], R2(s)[0]], (s, 0, 0), shirt, **SHIRT)
        # Arm: shoulder, elbow, then the wrist and the fist, which belong to the bar.
        root = [R2(s)[0], R2(s)[1], R3(s)[1], R3(s)[0]]
        elbow, wrist, fist = (s * .3, 1.1, -.075), (s * .318, 1.012, .15), (s * .326, .975, .262)
        rows = [root]
        # Not across the mean of its neighbours, or the sleeve would pinch at the elbow.
        for c, d, r in ((elbow, (s * .1, -.35, .35), .058), (wrist, (0, -.3, 1), .042), (fist, (0, -.3, 1), .046)):
            next_row = align(rows[-1], ring(c, d, r, 4))
            if lod == 0 and len(rows) in (2, 3):
                rows.append([tuple((Vector(a) + Vector(b)) / 2) for a, b in zip(rows[-1], next_row)])
            rows.append(next_row)
        hand = {*rows[-2], *rows[-1]}
        if lod == 0:
            b.tube(rows[:2], shirt, (False, False), **SHIRT)
            b.tube(rows[1:4], shirt, (False, False), moving=hand, **SHIRT)
            b.tube(rows[3:], swatch('skin'), (False, True), moving=hand, **SKIN)
        else:
            b.tube([rows[0], rows[-1]], shirt, (False, True), moving=hand, **SHIRT)
        # Leg: from the front of the hips, over the seat and past the tank to the peg.
        root = [R0(s)[1], front_mid[0], front_mid[1], R1(s)[1]]
        knee = align(root, ring((s * .3, .775, .14), (s * .2, -.75, .6), .072, 4))
        ankle = align(knee, ring((s * .19, .385, -.085), (0, -1, -.25), .05, 4))
        mid_leg = [tuple((Vector(a) + Vector(b)) / 2) for a, b in zip(knee, ankle)]
        b.tube([root, knee, mid_leg, ankle], trousers, (False, lod > 0), **TROUSERS)
        if lod == 0:
            x = s * .19
            sole = align(ankle, [(x + .04, .306, -.17), (x - .04, .306, -.17), (x - .04, .306, .085), (x + .04, .306, .085)])
            b.tube([ankle, sole], shoe, (False, True), **SHOES)

    shoulders = [R3(1)[0], R3(-1)[0], R3(-1)[1], R3(1)[1]]
    n = 8 if lod == 0 else 4
    b.tube([shoulders, [(.055, 1.47, -.16), (-.055, 1.47, -.16), (-.055, 1.47, -.04), (.055, 1.47, -.04)]], shirt, (False, True), **SHIRT)
    # The helmet is a part of its own, which the neck reaches into.
    neck, b = b, Part('Helmet', 'Helmet', crease=smooth)
    rows = [(1.445, -.065, .09, .125), (1.52, -.06, .126, .16), (1.57, -.072, .128, .153),
            (1.62, -.085, .124, .14), (1.69, -.1, .07, .082)] if lod == 0 else \
        [(1.445, -.065, .11, .15), (1.56, -.065, .147, .17), (1.6, -.07, .145, .16), (1.688, -.1, .08, .09)]
    n = (12, 8)[lod]
    base = helmet(rows, n)
    b.face(base, (0, -1, 0), swatch('dark'), **HELMET)
    return [neck, b]


# ---- material ----
image = bpy.data.images.load(str(ROOT / '.cache' / 'motorcycle' / 'preview.png'))
material = bpy.data.materials.new('Motorcycle atlas')
nodes = material.node_tree.nodes
texture = nodes.new('ShaderNodeTexImage')
texture.image = image
bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
cut = nodes.new('ShaderNodeMath')
cut.operation = 'GREATER_THAN'
cut.inputs[1].default_value = .26
material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
material.node_tree.links.new(texture.outputs['Alpha'], cut.inputs[0])
material.node_tree.links.new(cut.outputs[0], bsdf.inputs['Alpha'])
bsdf.inputs['Roughness'].default_value = .6
material.use_backface_culling = True

# Where each joint is. `_Fork` joints of the rider turn with the bar.
JOINTS = {'Body': (0, 0, 0), 'Wheel_R': (0, RAD, RZ), 'Wheel_F': (0, RAD, FZ), 'Fork': (0, .8, STEER),
          **{k: (0, 1, 0) for k in ('Shoes', 'Trousers', 'Shirt', 'Skin', 'Helmet')},
          **{k: (0, .9, STEER) for k in ('Shirt_Fork', 'Skin_Fork')}}
place = lambda p: (p[0], -(p[2] - RZ), p[1])


def weld_normals(objects):
    """One normal at each place on the rider, across the seams between his regions, limbs and halves
    of the helmet, whose vertices are apart."""
    key = lambda co: tuple(round(c, 4) for c in co)
    total = {}
    for o in objects:
        me = o.data
        for face in me.polygons:
            co = [me.vertices[i].co for i in face.vertices]
            for i, c in enumerate(co):
                angle = (co[i - 1] - c).angle(co[(i + 1) % len(co)] - c, 0)
                total[key(c)] = total.get(key(c), Vector()) + face.normal * angle
    for o in objects:
        me = o.data
        for e in me.edges:
            e.use_edge_sharp = False
        me.normals_split_custom_set([total[key(me.vertices[l.vertex_index].co)].normalized() for l in me.loops])


# Parts that reach into each other on purpose, so that nothing hangs in the air.
JOINED = [{'Stalk', 'Mirror'}, {'Stalk', 'Bar'}, {'Blinker_Fork', 'Cowl'}, {'Blinker_Body', 'Body'}, {'Rider', 'Helmet'}]


def check(objects):
    """No part may cut another, with the wheels rolled and the bar at both locks."""
    hits = Counter()
    for steer in (0, -.5, .5):
        for roll in (0, .26):
            trees = []
            for o in objects:
                names = {g.index: g.name for g in o.vertex_groups}
                pts = []
                about = Matrix.Translation(place((0, 0, STEER)))
                turn = about @ Matrix.Rotation(steer, 4, 'Z') @ about.inverted()
                axle = Matrix.Translation(place(JOINTS.get(o['joint'], (0, 0, 0))))
                spin = axle @ Matrix.Rotation(roll, 4, 'X') @ axle.inverted()
                for v in o.data.vertices:
                    j = names[v.groups[0].group]
                    p = spin @ v.co if j.startswith('Wheel') else v.co
                    pts.append(turn @ p if j == 'Wheel_F' or j.endswith('Fork') else p)
                # A far wheel's discs are squares with clear corners: its tread stands for all of it.
                faces = [p.vertices for p in o.data.polygons if not (o['joint'].startswith('Wheel') and '_LOD0' not in o.name and abs(p.normal.x) > .5)]
                trees.append((o.name.rsplit('_LOD', 1)[0], BVHTree.FromPolygons(pts, faces)))
            for i, (na, a) in enumerate(trees):
                for nb, c in trees[i + 1:]:
                    if na + '_Spokes' == nb:
                        continue        # the card ends in the rim
                    if {na.rsplit('_', 1)[0], nb.rsplit('_', 1)[0]} in JOINED or {na, nb.rsplit('_', 1)[0]} in JOINED or {na.rsplit('_', 1)[0], nb} in JOINED:
                        continue        # one is seated in the other
                    if n := len(a.overlap(c)):
                        if '--draft' in sys.argv:
                            for q in {q for _, q in a.overlap(c)}:
                                f = objects[[t[0] for t in trees].index(nb)].data.polygons[q]
                                print('  AT', nb, [round(v, 3) for v in (f.center.x, f.center.z, RZ - f.center.y)])
                        hits[f'{na} x {nb} steer {steer}'] += n
    for k, n in hits.items():
        print('CUT', k, n)
    return not hits


def export(objects, lod):
    rig = bpy.data.objects.new('Motorcycle_Rig', bpy.data.armatures.new('Motorcycle_Rig'))
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name in [n for n in JOINTS if any(n in o.vertex_groups for o in objects)]:
        bone = rig.data.edit_bones.new(name)
        bone.head = place(JOINTS[name])
        bone.tail = bone.head + Vector((0, 0, .2))
    bpy.ops.object.mode_set(mode='OBJECT')
    copies = []
    for src in objects:
        o = src.copy()
        o.data = src.data.copy()
        scene.collection.objects.link(o)
        copies.append(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in copies:
        o.select_set(True)
    bpy.context.view_layer.objects.active = copies[0]
    bpy.ops.object.join()
    obj = copies[0]
    obj.name = obj.data.name = f'motorcycle_LOD{lod}'
    obj.parent = rig
    obj.modifiers.new('Rig', 'ARMATURE').object = rig
    rig.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(ROOT / 'public' / 'vehicles' / f'motorcycle_LOD{lod}.glb'), export_format='GLB',
                              use_selection=True, export_yup=True, export_animations=False, export_def_bones=False)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.objects.remove(rig, do_unlink=True)


report, clean = {}, True
for lod in (0, 1, 2):
    bike = [body(lod), engine(lod), *lower(lod), *front(lod), *blinkers(lod), *wheel('Wheel_R', lod, RZ), *wheel('Wheel_F', lod, FZ)]
    collection = bpy.data.collections.new(f'motorcycle_LOD{lod}')
    scene.collection.children.link(collection)
    objects = []
    people = rider(lod)     # last, so that a parked bike can be drawn alone
    for part in [*bike, *people]:
        obj = part.finish()
        obj.name = f'{part.name}_LOD{lod}'
        collection.objects.link(obj)
        objects.append(obj)
    weld_normals(objects[len(bike):])
    print(f'LOD{lod}')
    clean &= check(objects)
    tris = [len(o.data.polygons) for o in objects]
    points = [(v.co.x, v.co.z, RZ - v.co.y) for o in objects for v in o.data.vertices]
    report[f'LOD{lod}'] = {'triangles': sum(tris), 'bike': sum(tris[:len(bike)]), 'rider': sum(tris[len(bike):]),
                           'parts': {o.name: n for o, n in zip(objects, tris)},
                           'min': [round(min(p[k] for p in points), 3) for k in range(3)],
                           'max': [round(max(p[k] for p in points), 3) for k in range(3)]}
    export(objects, lod)
    if lod:
        collection.hide_viewport = collection.hide_render = True
print(json.dumps(report, indent=1))
if not clean and '--draft' not in sys.argv:
    raise SystemExit('Parts intersect')
meshkit.save(HERE / 'motorcycle.blend')
