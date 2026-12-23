"""What the cycle rickshaw and the cycle van share: the mesh tools, wheels, bicycle and puller (Blender 5.2).

A vehicle's build.py calls load() with its folder, then imports the rest.

Points are (x, y, z) in the game's axes: +X the vehicle's left, y up, +Z forward, metres, with z = 0
in the middle of the footprint. Cards are pairs of faces, one for each side. The bicycle's numbers
are the rickshaw's, and D moves them to another front axle.
"""
import bpy, bmesh, functools, json, math, sys
from pathlib import Path
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).parents[3]
sys.path.append(str(Path(__file__).parents[1]))
from meshkit import save  # noqa: E402


def load(here, name):
    """Reads the vehicle's layout.json and starts an empty scene."""
    global HERE, NAME, CACHE, S, AW, AH, FZ, RZ, HEAD, RAD, WIDE, TRACK, AXLE, D, BAR, STAY, scene
    HERE, NAME, CACHE = Path(here), name, ROOT / '.cache' / Path(here).name
    S = json.loads((HERE / 'layout.json').read_text(encoding='utf8'))
    AW, AH = S['atlas']
    FZ, RZ, HEAD = (S['axles'][k] for k in ('front', 'rear', 'head'))
    RAD, WIDE, TRACK, AXLE = (S['wheel'][k] for k in ('radius', 'width', 'track', 'axle'))
    D, BAR = FZ - .89, S.get('bar', 0.)     # BAR raises the handlebar
    STAY = S.get('stay', .82)               # how high the seat stays reach
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    atlas_material()


def uv(tile, a, b):
    x, y, w, h = S['tiles'][tile]
    k = S['inset']
    a, b = min(1, max(0, a)), min(1, max(0, b))
    return (x + k + a * (w - 2 * k)) / AW, 1 - (y + k + b * (h - 2 * k)) / AH


def flat(tile, axis=2):
    """A tile seen square on: across `axis`, y up."""
    a0, a1, b0, b1 = S['projections']['back' if tile == 'liningBack' else tile]
    return lambda p: uv(tile, (p[axis] - a0) / (a1 - a0), (b1 - p[1]) / (b1 - b0))


def swatch(tile):
    return lambda p: uv(tile, .5 + .3 * math.sin(p[0] * 9 + p[2] * 5), .5 + .3 * math.sin(p[1] * 7))


def triangulate(pts):
    """The best-shaped triangles for a polygon, none of them flat."""
    pts = [Vector(p) for p in pts]
    n = len(pts)
    normal = Vector()
    for a, b in zip(pts, pts[1:] + pts[:1]):
        normal += a.cross(b)
    normal.normalize()

    @functools.cache
    def cost(i, j, k):
        a, b, c = pts[i], pts[j], pts[k]
        area = (b - a).cross(c - a).dot(normal)
        longest = max((b - a).length_squared, (c - b).length_squared, (a - c).length_squared)
        return longest / area if area > 1e-3 * longest and area > 1e-5 else math.inf

    @functools.cache
    def best(i, k):
        if k - i < 2:
            return 0, ()
        return min(((best(i, j)[0] + best(j, k)[0] + cost(i, j, k), best(i, j)[1] + best(j, k)[1] + ((i, j, k),))
                    for j in range(i + 1, k)), key=lambda r: r[0])
    total, tris = best(0, n - 1)
    if total == math.inf:
        raise SystemExit(f'No triangulation for {[tuple(round(c, 3) for c in p) for p in pts]}')
    return tris


def to_blender(p):
    return p[0], -(p[2] - RZ), p[1]         # the GLB origin is on the ground under the rear axle


class Part:
    def __init__(self, name, joint='Body', closed=True, crease=35, group=None, shift=0.):
        self.name, self.joint, self.closed, self.crease = name, joint, closed, math.radians(crease)
        self.group = group or name          # parts of one group may run into each other
        self.bm = bmesh.new()
        self.layer = self.bm.loops.layers.uv.new('UVMap')
        self.points, self.moving = {}, {}
        self.shift = shift                  # forwards

    def vert(self, p, side=0, joint=None):
        key = (*(round(v, 4) for v in p), side)
        if key not in self.points:
            self.points[key] = self.bm.verts.new(to_blender((p[0], p[1], p[2] + self.shift)))
        if joint:
            self.moving[self.points[key]] = joint
        return self.points[key]

    def face(self, pts, out, mapping=None, coords=None, side=0):
        """`out` is a direction the face must look towards; the winding follows from it."""
        coords = coords or [mapping(p) for p in pts]
        n = Vector()
        for a, b in zip(pts, pts[1:] + pts[:1]):
            n += Vector(a).cross(Vector(b))
        if n.dot(Vector(out)) < 0:
            pts, coords = pts[::-1], coords[::-1]
        for tri in triangulate(pts):
            f = self.bm.faces.new([self.vert(pts[i], side) for i in tri])
            for loop, i in zip(f.loops, tri):
                loop[self.layer].uv = coords[i]

    def card(self, pts, out, mapping=None, coords=None, back=None):
        """Both sides of a card. `back` maps the far side, when it differs."""
        self.face(pts, out, mapping, coords, 1)
        self.face(pts, -Vector(out), back or mapping, None if back else coords, 2)

    def tube(self, rows, mapping, caps=True):
        """Skins rings of equal size, in order."""
        n = len(rows[0])
        mid = [sum((Vector(p) for p in r), Vector()) / n for r in rows]
        for r, (a, b) in enumerate(zip(rows, rows[1:])):
            m = mapping[r] if isinstance(mapping, list) else mapping
            for i in range(n):
                j = (i + 1) % n
                quad = [a[i], a[j], b[j], b[i]]
                self.face(quad, sum((Vector(p) for p in quad), Vector()) / 4 - (mid[r] + mid[r + 1]) / 2, m)
        if caps:
            last = mapping[-1] if isinstance(mapping, list) else mapping
            first = mapping[0] if isinstance(mapping, list) else mapping
            if caps != 'end':
                self.face(rows[0], mid[0] - mid[1], first)
            self.face(rows[-1], mid[-1] - mid[-2], last)

    def rod(self, points, radius, mapping, n=3, caps=False):
        """A bar through some points, a triangle in section, with an edge upwards."""
        pts = [Vector(p) for p in points]
        rows = []
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            side = d.cross(Vector((0, 1, 0)) if abs(d.y) < .9 else Vector((0, 0, 1))).normalized()
            up = side.cross(d)
            rows.append([tuple(p + radius * (math.cos(a) * up + math.sin(a) * side))
                         for a in (2 * math.pi * k / n for k in range(n))])
        self.tube(rows, mapping, caps)

    def finish(self):
        bm = self.bm
        bm.normal_update()
        where = lambda f: [tuple(round(c, 3) for c in (v.co.x, v.co.z, RZ - v.co.y)) for v in f.verts]
        bad = [e for e in bm.edges if not e.is_contiguous and not e.is_boundary]
        if self.closed:
            bad += [e for e in bm.edges if not e.is_manifold]
        if bad:
            raise SystemExit(f'{self.name}: {len(bad)} open or flipped edges, first {where(bad[0])}')
        thin = [f for f in bm.faces if f.calc_area() < 1e-5]
        if thin:
            raise SystemExit(f'{self.name}: degenerate triangle {where(thin[0])}')
        if self.closed and bm.calc_volume(signed=True) <= 0:
            raise SystemExit(self.name + ': inside out')
        for f in bm.faces:
            f.smooth = True
        for e in bm.edges:
            e.smooth = e.is_manifold and e.calc_face_angle() < self.crease
        bm.verts.index_update()
        moving = {}
        for v, joint in self.moving.items():
            moving.setdefault(joint, []).append(v.index)
        me = bpy.data.meshes.new(self.name)
        bm.to_mesh(me)
        obj = bpy.data.objects.new(self.name, me)
        rest = set(range(len(me.vertices))) - {i for ids in moving.values() for i in ids}
        for joint, ids in ((self.joint, sorted(rest)), *moving.items()):
            if ids:
                obj.vertex_groups.new(name=joint).add(ids, 1, 'REPLACE')
        obj['joint'], obj['group'], obj['closed'] = self.joint, self.group, self.closed
        obj.data.materials.append(material)
        return obj


TREAD_PAD = 8                               # texels of the pattern carried on at both ends, as in paint.py


def tread(a, b):
    """Clear of the tile's edges, so that no mip level mixes its neighbours in where the pattern repeats."""
    x, y, w, h = S['tiles']['tread']
    return (x + TREAD_PAD + a * (w - 2 * TREAD_PAD)) / AW, 1 - (y + 1.5 + b * (h - 3)) / AH


# ---- wheels ----
def wheel(name, lod, x, z, joint):
    """A tread band with an alpha disc on each side. LOD2: a disc and a strip for the end-on view."""
    b = Part(name, joint, closed=False, crease=60)
    disc = lambda p: uv('wheel', .5 + (p[2] - z) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))
    if lod == 2:
        b.card([(x, RAD + s * RAD, z + c * RAD) for c, s in ((-1, -1), (1, -1), (1, 1), (-1, 1))], (1, 0, 0), disc)
        w, r = WIDE / 2, RAD * .985
        b.card([(x - w, RAD - r, z), (x + w, RAD - r, z), (x + w, RAD + r, z), (x - w, RAD + r, z)], (0, 0, 1),
               lambda p: uv('wheel', .57 + (p[0] - x) * .2, .5 - (p[1] - RAD) / (2 * RAD)))     # tyre at both ends, mostly holes between
        return b
    n = 14 if lod == 0 else 8
    turn = math.pi / 2
    at = lambda i, s: (x + s * WIDE / 2, RAD + RAD * math.sin(turn + 2 * math.pi * i / n), z + RAD * math.cos(turn + 2 * math.pi * i / n))
    # The discs are squares cut round by the atlas, so the outline is a circle at any angle of roll.
    for s in (1, -1):
        b.face([(x + s * WIDE / 2, RAD + v * RAD, z + u * RAD) for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))], (s, 0, 0), disc, side=s)
    for i in range(n):
        quad = [at(i, 1), at(i + 1, 1), at(i + 1, -1), at(i, -1)]
        # A stretch of 32 cm repeats seven times round, or eight at LOD1, so that the blocks keep their size.
        a0, a1 = (i % 2 / 2, i % 2 / 2 + .5) if lod == 0 else (0, 1)
        b.face(quad, (0, quad[0][1] + quad[1][1] - 2 * RAD, quad[0][2] + quad[1][2] - 2 * z),
               coords=[tread(c, v) for c, v in ((a0, 0), (a1, 0), (a1, 1), (a0, 1))])
    return b


# ---- bicycle, axle and fenders ----
def fender(b, x, z, radius, a0, a1, n, half, near=True):
    """A strip round the wheel. Close up it is ridged, so that it shows from the side too."""
    def at(i, s, drop=0.):
        t = math.radians(a0 + (a1 - a0) * i / n)
        return x + s * half, RAD + (radius - drop) * math.sin(t), z + (radius - drop) * math.cos(t)
    for i in range(n):
        strips = [(1, .03, 0, 0), (0, 0, -1, .03)] if near else [(1, .012, -1, .012)]
        for s0, d0, s1, d1 in strips:
            quad = [at(i, s0, d0), at(i + 1, s0, d0), at(i + 1, s1, d1), at(i, s1, d1)]
            out = Vector((0, quad[0][1] + quad[1][1] - 2 * RAD, quad[0][2] + quad[1][2] - 2 * z))
            v0, v1 = .5 - s0 / 2, .5 - s1 / 2
            b.face(quad, out, coords=[uv('fender', a, v) for a, v in ((i / n, v0), ((i + 1) / n, v0), ((i + 1) / n, v1), (i / n, v1))], side=1)
        if near:
            quad = [at(i, 1, .03), at(i + 1, 1, .03), at(i + 1, -1, .03), at(i, -1, .03)]
            b.face(quad, -out, coords=[uv('rust', .2 + .6 * a, .2 + .6 * v) for a, v in ((0, 0), (1, 0), (1, 1), (0, 1))], side=2)


def frame(lod, struts, saddle, fenders=True):
    """The bicycle without its front end. `struts(part, s)` adds what carries the body: with s 1 and -1 for
    the two sides and 0 for the middle. `saddle(part, lod)` adds the saddle, or returns it as a part."""
    paint, rust, steel = swatch('paint'), swatch('rust'), swatch('steel')
    b = Part('Frame', closed=False, crease=20, group='Frame')
    hub, bb = (0, RAD, RZ), (0, .317, .173 + D)
    if lod == 0:
        b.rod([(0, .845, D), (0, .83, .595 + D)], .02, paint)
        b.rod([(0, .775, .02 + D), (0, .765, .61 + D)], .017, paint)
        b.rod([bb, (0, .725, .635 + D)], .021, paint)
        b.rod([bb, (0, .905, -.005 + D)], .021, paint)
        b.rod([hub, bb], .024, rust)
        b.rod([(0, .87, .582 + D), (0, .68, .656 + D)], .027, paint, caps=True)
        b.rod([(-AXLE, RAD, RZ), (AXLE, RAD, RZ)], .022, rust, caps=True)
        for s in (1, -1):
            b.rod([(s * .02, STAY, -.02 + D), (s * .07, .335, -.13 + D)], .014, rust)
            struts(b, s)
        struts(b, 0)
        a0, a1, b0, b1 = S['projections']['chain']
        b.card([(.05, y, z) for z, y in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))], (1, 0, 0), flat('chain'))
    else:
        a0, a1, b0, b1 = S['projections']['frame']
        b.card([(0, b0, a0), (0, b0, a1), (0, b1, a1), (0, b1, a0)], (1, 0, 0), flat('frame'))
        if lod == 1:
            b.face([(-.02, .85, -.02 + D), (.02, .85, -.02 + D), (.02, .83, .6 + D), (-.02, .83, .6 + D)], (0, 1, 0), paint, side=3)
            b.card([(-AXLE, RAD - .025, RZ), (AXLE, RAD - .025, RZ), (AXLE, RAD + .025, RZ), (-AXLE, RAD + .025, RZ)], (0, 0, 1), rust)
    if fenders and lod < 2:
        for s in (1, -1):
            fender(b, s * TRACK, RZ, .402, 25, 153, 5 if lod == 0 else 3, .055, lod == 0)
    parts = [b]
    seat = saddle(b, lod)
    if seat:
        parts.append(seat)
    return parts


def front(lod):
    """All that steers but the wheel."""
    paint, steel = swatch('paint'), swatch('steel')
    f = Part('Fork', 'Fork', closed=False, crease=20, group='Fork')
    if lod == 0:
        for s in (1, -1):
            f.rod([(s * .035, .7, .652 + D), (s * .05, .47, .735 + D), (s * .05, RAD, FZ)], .014, paint)
            f.rod([(0, 1.02 + BAR, .555 + D), (s * .15, 1.04 + BAR, .545 + D), (s * .25, 1.0 + BAR, .42 + D)], .014, steel)
            f.rod([(s * .235, 1.006 + BAR, .44 + D), (s * .262, .995 + BAR, .39 + D)], .02, swatch('rubber'), caps=True)
        f.rod([(0, .85, .59 + D), (0, 1.03 + BAR, .54 + D)], .018, steel)
        if S.get('lamp', True):
            f.rod([(0, .915, .575 + D), (0, .915, .7 + D)], .042, steel, 4, caps='end')
        fender(f, 0, FZ, .398, 88, 208, 4, .04)
    else:
        a0, a1, b0, b1 = S['projections']['fork']
        f.card([(0, b0, a0), (0, b0, a1), (0, b1, a1), (0, b1, a0)], (1, 0, 0), flat('fork'))
        w = .25
        if lod == 1:
            for s in (1, -1):
                f.face([(s * w, 1.0 + BAR, .4 + D), (s * w, 1.015 + BAR, .445 + D), (0, 1.045 + BAR, .57 + D), (0, 1.045 + BAR, .525 + D)], (0, 1, 0), steel, side=3)
                f.face([(s * w, .985 + BAR, .43 + D), (s * w, 1.015 + BAR, .43 + D), (0, 1.045 + BAR, .555 + D), (0, 1.01 + BAR, .555 + D)], (0, 0, 1), steel, side=4)
        else:
            f.face([(-w, 1.02 + BAR, .4 + D), (w, 1.02 + BAR, .4 + D), (w, 1.05 + BAR, .46 + D), (-w, 1.05 + BAR, .46 + D)], (0, 1, .1), steel, side=3)
            f.face([(-w, 1.0 + BAR, .45 + D), (w, 1.0 + BAR, .45 + D), (w, 1.05 + BAR, .45 + D), (-w, 1.05 + BAR, .45 + D)], (0, 0, 1), steel, side=4)
    return f


# ---- the puller: one welded skin ----
def rider(lod):
    b = Part('Rider', 'Rider', crease=100, shift=D)      # modelled where the rickshaw has him
    shirt, skin, hair = (swatch(n) for n in ('shirt', 'skin', 'hair'))
    check = lambda p: uv('lungi', .1 + (p[2] + .15) * 1.3, .05 + (1.15 - p[1]) * 1.6)
    m = lambda p, s: (s * p[0], p[1], p[2])
    grip = lambda s: (s * .245, 1.03 + BAR, .425)
    # Hair above the face, and a sleeve above the arm, for the LODs without an edge between them.
    face = lambda p: uv('face', .5 + p[0] * 3, (1.76 - p[1]) / .3)
    if lod == 2:
        # Two blocks: trunk with head, and the thighs and shins as one wedge.
        hip = [(-.15, .96, -.1), (.15, .96, -.1), (.15, .96, .1), (-.15, .96, .1)]
        chest = [(-.19, 1.4, .06), (.19, 1.4, .06), (.17, 1.4, .24), (-.17, 1.4, .24)]
        neck = [(-.06, 1.49, .17), (.06, 1.49, .17), (.06, 1.49, .3), (-.06, 1.49, .3)]
        top = [(-.07, 1.75, .165), (.07, 1.75, .165), (.07, 1.74, .32), (-.07, 1.74, .32)]
        foot = [(-.13, .3, .1), (.13, .3, .1), (.13, .3, .24), (-.13, .3, .24)]
        b.tube([foot, hip, chest, neck, top], [check, shirt, shirt, face])
        return b

    def ring(centre, along, r, n, twist=0.):
        d = Vector(along).normalized()
        u = Vector((1, 0, 0)) - d * d.x
        u.normalize()
        w = d.cross(u)
        return [tuple(Vector(centre) + r * (math.cos(a) * u + math.sin(a) * w)) for a in
                (twist + 2 * math.pi * i / n for i in range(n))]

    def align(root, r):
        """Turns a ring so that its points follow the root's."""
        c0 = sum((Vector(p) for p in root), Vector()) / len(root)
        c1 = sum((Vector(p) for p in r), Vector()) / len(r)
        n = len(root)
        options = [q[i:] + q[:i] for q in (r, r[::-1]) for i in range(n)]
        return min(options, key=lambda q: sum(((Vector(a) - c0).normalized() - (Vector(c) - c1).normalized()).length for a, c in zip(root, q)))

    def limb(root, stations, mapping):
        rows = [root]
        for i, (c, r) in enumerate(stations):
            before = stations[i - 1][0] if i else sum((Vector(p) for p in root), Vector()) / len(root)
            after = stations[min(i + 1, len(stations) - 1)][0]
            d = (Vector(c) - Vector(before)).normalized() + ((Vector(after) - Vector(c)).normalized() if after != c else Vector())
            rows.append(align(rows[-1], ring(c, d, r, len(root), math.pi / 4)))
        b.tube(rows, mapping, 'end')
        return rows

    R0 = lambda s: [(s * .13, .957, -.11), (s * .125, .957, .06)]
    R1 = lambda s: [(s * .13, 1.12, -.06), (s * .135, 1.12, .11)]
    F0, F1 = (0, .957, .075), (0, 1.12, .125)
    R2 = lambda s: [(s * .165, 1.27, .0), (s * .155, 1.27, .19)]
    R3 = lambda s: [(s * .15, 1.43, .08), (s * .14, 1.42, .23)]
    b.face([R0(1)[0], R0(1)[1], F0, R0(-1)[1], R0(-1)[0]], (0, -1, 0), check)
    b.face([R0(1)[0], R0(-1)[0], R1(-1)[0], R1(1)[0]], (0, 0, -1), check)
    if lod:
        R2 = R1         # the trunk in one piece, with the arms from all of its side
    else:
        b.face([R1(1)[0], R1(-1)[0], R2(-1)[0], R2(1)[0]], (0, 0, -1), shirt)
        b.face([R1(1)[1], F1, R1(-1)[1], R2(-1)[1], R2(1)[1]], (0, 0, 1), shirt)
    b.face([R2(1)[0], R2(-1)[0], R3(-1)[0], R3(1)[0]], (0, 0, -1), shirt)
    b.face([R2(1)[1], *([F1] if lod else []), R2(-1)[1], R3(-1)[1], R3(1)[1]], (0, 0, 1), shirt)
    for s in (1, -1):
        b.face([*R0(s), R1(s)[1], R1(s)[0]], (s, 0, 0), check)
        if lod == 0:
            b.face([*R1(s), R2(s)[1], R2(s)[0]], (s, 0, 0), shirt)
        # Arms from the side of the chest; the hands stay with the bar.
        root = [R2(s)[0], R2(s)[1], R3(s)[1], R3(s)[0]]
        if lod == 0:
            rows = limb(root, [((s * .265, 1.16, .2), .05), (grip(s), .042)], [shirt, skin])
        else:
            rows = limb(root, [(grip(s), .05)], [lambda p: uv('sleeve', .5 + p[1] - 1.2, min(1, max(0, (p[2] - .15) / .28)))])
        hand = rows[-1]
        for p in hand:
            b.vert(p, joint='Rider_Hands')
        # Legs from the front of the hips: the left pedal is down, the right one up.
        root = [R0(s)[1], F0, F1, R1(s)[1]]
        if s > 0:
            path = [((.115, .665, .25), .07), ((.11, .25, .2), .043), ((.112, .165, .31), .03)]
        else:
            path = [((-.115, .82, .4), .07), ((-.11, .56, .08), .043), ((-.112, .5, .2), .03)]
        if lod:
            path = path[:2]
        limb(root, path, [check, skin, hair][:len(path)])
    # Neck and head, one stack of rings from the shoulders.
    square = lambda y, z, x, d, tilt=0.: [(x, y, z - d), (-x, y, z - d), (-x, y + tilt, z + d), (x, y + tilt, z + d)]
    shoulders = [R3(1)[0], R3(-1)[0], R3(-1)[1], R3(1)[1]]
    neck, chin = square(1.5, .215, .045, .04), square(1.55, .24, .066, .07, -.015)
    brow, crown = square(1.68, .25, .076, .095, -.005), square(1.75, .24, .05, .06)
    if lod == 0:
        b.tube([shoulders, neck], shirt, False)
        b.tube([neck, chin], skin, False)
    else:
        chin = square(1.54, .235, .062, .07, -.015)
        b.tube([shoulders, chin], shirt, False)
    middle = Vector((0, 1.6, .245))
    if lod:
        brow = square(1.75, .245, .062, .08)
    for i in range(4):
        j = (i + 1) % 4
        quad = [chin[i], chin[j], brow[j], brow[i]]
        b.face(quad, sum((Vector(p) for p in quad), Vector()) / 4 - middle, hair if i == 0 else face if lod else skin)
    if lod:
        b.face(brow, (0, 1, 0), hair)
    else:
        b.tube([brow, crown], hair, 'end')
    return b


# ---- material ----
def atlas_material():
    """The baked atlas, cut out by its alpha."""
    global image, material
    image = bpy.data.images.load(str(CACHE / 'atlas.png'))
    material = bpy.data.materials.new(NAME + ' atlas')
    nodes = material.node_tree.nodes
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = image
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    cut = nodes.new('ShaderNodeMath')
    cut.operation = 'GREATER_THAN'
    cut.inputs[1].default_value = .55
    material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
    material.node_tree.links.new(texture.outputs['Alpha'], cut.inputs[0])
    material.node_tree.links.new(cut.outputs[0], bsdf.inputs['Alpha'])
    bsdf.inputs['Roughness'].default_value = .7
    material.use_backface_culling = True


def check(objects, joints):
    """Parts that move must clear the rest, rolled and at full lock. The saddle carries the puller,
    the grips are in his hands, and the axle ends in the wheels."""
    allowed = {('Rider', 'Frame'), ('Rider', 'Fork'), ('Frame', 'Wheel_L'), ('Frame', 'Wheel_R'), ('Fork', 'Wheel_F'),
               ('Body', 'Frame'), ('Frame', 'Fork')}
    hits = 0
    for steer in (0, -.5, .5):
        for roll in (0, .22):
            trees = []
            for o in objects:
                m, j = Matrix(), o['joint']
                if j.startswith('Wheel'):
                    c = Matrix.Translation(to_blender(joints[j]))
                    m = c @ Matrix.Rotation(roll, 4, 'X') @ c.inverted()
                if j in ('Fork', 'Wheel_F'):
                    c = Matrix.Translation(to_blender((0, 0, HEAD)))
                    m = c @ Matrix.Rotation(steer, 4, 'Z') @ c.inverted() @ m
                trees.append((o['group'], BVHTree.FromPolygons(
                    [m @ v.co for v in o.data.vertices],
                    # A wheel's discs are squares with clear corners: its tread stands for all of it.
                    [p.vertices for p in o.data.polygons if not (j.startswith('Wheel') and abs(p.normal.x) > .5)])))
            for i, (na, a) in enumerate(trees):
                for nb, c in trees[i + 1:]:
                    if na == nb or (na, nb) in allowed or (nb, na) in allowed:
                        continue
                    n = len(a.overlap(c))
                    if n:
                        print(f'CUT {na} x {nb} steer {steer} roll {roll}: {n}')
                        hits += n
    if hits:
        raise SystemExit('Parts intersect')


def export(objects, joints, lod):
    rig = bpy.data.objects.new('Rig', bpy.data.armatures.new('Rig'))
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name in [n for n in joints if any(n in o.vertex_groups for o in objects)]:
        bone = rig.data.edit_bones.new(name)
        bone.head = to_blender(joints[name])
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
    obj.name = obj.data.name = f'{NAME}_LOD{lod}'
    obj.parent = rig
    obj.modifiers.new('Rig', 'ARMATURE').object = rig
    rig.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(ROOT / 'public' / 'vehicles' / f'{NAME}_LOD{lod}.glb'), export_format='GLB',
                              use_selection=True, export_yup=True, export_animations=False, export_def_bones=False)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.objects.remove(rig, do_unlink=True)


def run(build, joints):
    """Builds, checks and exports the LODs. `build(lod)` returns the parts, the puller last."""
    report, uvs = {}, {}
    for lod in (0, 1, 2):
        collection = bpy.data.collections.new(f'{NAME}_LOD{lod}')
        scene.collection.children.link(collection)
        objects = []
        for part in build(lod):
            obj = part.finish()
            obj.name = f'{part.name}_LOD{lod}'
            collection.objects.link(obj)
            objects.append(obj)
        if lod == 0:
            check(objects, joints)
        tris = {o.name.rsplit('_LOD', 1)[0]: len(o.data.polygons) for o in objects}
        points = [(v.co.x, v.co.z, RZ - v.co.y) for o in objects for v in o.data.vertices]
        report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris,
                               'min': [round(min(p[k] for p in points), 3) for k in range(3)],
                               'max': [round(max(p[k] for p in points), 3) for k in range(3)]}
        uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
        export(objects, joints, lod)
        collection.hide_viewport = collection.hide_render = lod > 0
    print(json.dumps(report, indent=1))
    (CACHE / 'report.json').write_text(json.dumps(report, indent=1))
    (CACHE / 'uvs.json').write_text(json.dumps(uvs))
    save(HERE / f'{NAME}.blend')
