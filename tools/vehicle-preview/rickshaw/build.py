"""Cycle rickshaw: three LODs with its puller, mesh checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/rickshaw/build.py

Points are (x, y, z) in the game's axes: +X the vehicle's left, y up, +Z forward, metres, with z = 0
in the middle of the footprint. Cards are pairs of faces, one for each side.
"""
import bpy, bmesh, functools, json, math
from pathlib import Path
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
S = json.loads((HERE / 'layout.json').read_text(encoding='utf8'))
AW, AH = S['atlas']
FZ, RZ, HEAD = (S['axles'][k] for k in ('front', 'rear', 'head'))
RAD, WIDE, TRACK = (S['wheel'][k] for k in ('radius', 'width', 'track'))
B, H = S['body'], S['hood']

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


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
    def __init__(self, name, joint='Body', closed=True, crease=35, group=None):
        self.name, self.joint, self.closed, self.crease = name, joint, closed, math.radians(crease)
        self.group = group or name          # parts of one group may run into each other
        self.bm = bmesh.new()
        self.layer = self.bm.loops.layers.uv.new('UVMap')
        self.points, self.moving = {}, {}

    def vert(self, p, side=0, joint=None):
        key = (*(round(v, 4) for v in p), side)
        if key not in self.points:
            self.points[key] = self.bm.verts.new(to_blender(p))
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
        a = i % 2
        b.face(quad, (0, quad[0][1] + quad[1][1] - 2 * RAD, quad[0][2] + quad[1][2] - 2 * z),
               coords=[uv('tread', c, v) for c, v in ((a / 2, 0), (a / 2 + .5, 0), (a / 2 + .5, 1), (a / 2, 1))])
    return b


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


def frame(lod):
    paint, rust, steel = swatch('paint'), swatch('rust'), swatch('steel')
    b = Part('Frame', closed=False, crease=20, group='Frame')
    hub, bb = (0, RAD, RZ), (0, .317, .173)
    if lod == 0:
        b.rod([(0, .845, 0), (0, .83, .595)], .02, paint)
        b.rod([(0, .775, .02), (0, .765, .61)], .017, paint)
        b.rod([bb, (0, .725, .635)], .021, paint)
        b.rod([bb, (0, .905, -.005)], .021, paint)
        b.rod([hub, bb], .024, rust)
        b.rod([(0, .87, .582), (0, .68, .656)], .027, paint, caps=True)
        b.rod([(-.56, RAD, RZ), (.56, RAD, RZ)], .022, rust, caps=True)
        for s in (1, -1):
            b.rod([(s * .02, .82, -.02), (s * .07, .335, -.13)], .014, rust)
            b.rod([(s * .3, RAD, RZ), (s * .3, .592, RZ + .06)], .024, rust)
        b.rod([(0, .34, -.27), (0, .485, -.27)], .022, rust)
        b.card([(.05, y, z) for z, y in ((-.94, .12), (.38, .12), (.38, .5), (-.94, .5))], (1, 0, 0), flat('chain'))
    else:
        a0, a1, b0, b1 = S['projections']['frame']
        b.card([(0, b0, a0), (0, b0, a1), (0, b1, a1), (0, b1, a0)], (1, 0, 0), flat('frame'))
        if lod == 1:
            b.face([(-.02, .85, -.02), (.02, .85, -.02), (.02, .83, .6), (-.02, .83, .6)], (0, 1, 0), paint, side=3)
            b.card([(-.56, RAD - .025, RZ), (.56, RAD - .025, RZ), (.56, RAD + .025, RZ), (-.56, RAD + .025, RZ)], (0, 0, 1), rust)
    if lod < 2:
        for s in (1, -1):
            fender(b, s * TRACK, RZ, .402, 25, 153, 5 if lod == 0 else 3, .055, lod == 0)
    parts = [b]
    rubber = swatch('rubber')
    if lod == 1:
        b.face([(-.095, .95, -.13), (.095, .95, -.13), (.025, .958, .14), (-.025, .958, .14)], (0, 1, 0), rubber, side=4)
    if lod == 0:
        saddle = Part('Saddle', group='Frame')
        rows = [[(-.095, y, -.13), (.095, y, -.13), (.025, y + .008, .14), (-.025, y + .008, .14)] for y in (.905, .95)]
        saddle.tube(rows, rubber)
        parts.append(saddle)

    f = Part('Fork', 'Fork', closed=False, crease=20, group='Fork')
    if lod == 0:
        for s in (1, -1):
            f.rod([(s * .035, .7, .652), (s * .05, .47, .735), (s * .05, RAD, .89)], .014, paint)
            f.rod([(0, 1.02, .555), (s * .15, 1.04, .545), (s * .25, 1.0, .42)], .014, steel)
            f.rod([(s * .235, 1.006, .44), (s * .262, .995, .39)], .02, swatch('rubber'), caps=True)
        f.rod([(0, .85, .59), (0, 1.03, .54)], .018, steel)
        f.rod([(0, .915, .575), (0, .915, .7)], .042, steel, 4, caps='end')
        fender(f, 0, FZ, .398, 88, 208, 4, .04)
    else:
        a0, a1, b0, b1 = S['projections']['fork']
        f.card([(0, b0, a0), (0, b0, a1), (0, b1, a1), (0, b1, a0)], (1, 0, 0), flat('fork'))
        w = .25
        if lod == 1:
            for s in (1, -1):
                f.face([(s * w, 1.0, .4), (s * w, 1.015, .445), (0, 1.045, .57), (0, 1.045, .525)], (0, 1, 0), steel, side=3)
                f.face([(s * w, .985, .43), (s * w, 1.015, .43), (0, 1.045, .555), (0, 1.01, .555)], (0, 0, 1), steel, side=4)
        else:
            f.face([(-w, 1.02, .4), (w, 1.02, .4), (w, 1.05, .46), (-w, 1.05, .46)], (0, 1, .1), steel, side=3)
            f.face([(-w, 1.0, .45), (w, 1.0, .45), (w, 1.05, .45), (-w, 1.05, .45)], (0, 0, 1), steel, side=4)
    parts.append(f)
    return parts


# ---- the puller: one welded skin ----
def rider(lod):
    b = Part('Rider', 'Rider', crease=100)
    shirt, skin, hair = (swatch(n) for n in ('shirt', 'skin', 'hair'))
    check = lambda p: uv('lungi', .1 + (p[2] + .15) * 1.3, .05 + (1.15 - p[1]) * 1.6)
    m = lambda p, s: (s * p[0], p[1], p[2])
    grip = lambda s: (s * .245, 1.03, .425)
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
image = bpy.data.images.load(str(ROOT / '.cache' / 'rickshaw' / 'atlas.png'))
material = bpy.data.materials.new('Rickshaw atlas')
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

JOINTS = {'Body': (0, 0, 0), 'Wheel_R': (0, RAD, RZ), 'Wheel_F': (0, RAD, FZ), 'Fork': (0, .8, HEAD),
          'Rider': (0, .96, 0), 'Rider_Hands': (0, 1, .44)}


def build(lod):
    parts = [body(lod), *hood(lod), *frame(lod),
             wheel('Wheel_L', lod, TRACK, RZ, 'Wheel_R'), wheel('Wheel_R', lod, -TRACK, RZ, 'Wheel_R'),
             wheel('Wheel_F', lod, 0, FZ, 'Wheel_F'), rider(lod)]        # the puller comes last
    collection = bpy.data.collections.new(f'cycle-rickshaw_LOD{lod}')
    scene.collection.children.link(collection)
    objects = []
    for part in parts:
        obj = part.finish()
        obj.name = f'{part.name}_LOD{lod}'
        collection.objects.link(obj)
        objects.append(obj)
    if lod == 0:
        check(objects)
    return objects


def check(objects):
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
                    c = Matrix.Translation(to_blender(JOINTS[j]))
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


def export(objects, lod):
    rig = bpy.data.objects.new('Rickshaw_Rig', bpy.data.armatures.new('Rickshaw_Rig'))
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name in [n for n in JOINTS if any(n in o.vertex_groups for o in objects)]:
        bone = rig.data.edit_bones.new(name)
        bone.head = to_blender(JOINTS[name])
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
    obj.name = obj.data.name = f'cycle-rickshaw_LOD{lod}'
    obj.parent = rig
    obj.modifiers.new('Rig', 'ARMATURE').object = rig
    rig.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(ROOT / 'public' / 'vehicles' / f'cycle-rickshaw_LOD{lod}.glb'), export_format='GLB',
                              use_selection=True, export_yup=True, export_animations=False, export_def_bones=False)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.objects.remove(rig, do_unlink=True)


report, uvs = {}, {}
for lod in (0, 1, 2):
    objects = build(lod)
    tris = {o.name.rsplit('_LOD', 1)[0]: len(o.data.polygons) for o in objects}
    points = [(v.co.x, v.co.z, RZ - v.co.y) for o in objects for v in o.data.vertices]
    report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris,
                           'min': [round(min(p[k] for p in points), 3) for k in range(3)],
                           'max': [round(max(p[k] for p in points), 3) for k in range(3)]}
    uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
    export(objects, lod)
    if lod:
        bpy.data.collections[f'cycle-rickshaw_LOD{lod}'].hide_viewport = True
        bpy.data.collections[f'cycle-rickshaw_LOD{lod}'].hide_render = True
print(json.dumps(report, indent=1))
out = ROOT / '.cache' / 'rickshaw'
(out / 'report.json').write_text(json.dumps(report, indent=1))
(out / 'uvs.json').write_text(json.dumps(uvs))
image.pack()
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'cycle-rickshaw.blend'), compress=True)
