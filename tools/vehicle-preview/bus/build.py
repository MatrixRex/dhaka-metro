"""Shared local-bus shell: three LODs, rig, checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/bus/build.py -- [skin]
"""
import bpy, bmesh, functools, json, math, sys
from pathlib import Path
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
skins = json.loads((HERE / 'skins.json').read_text(encoding='utf8'))
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SKIN = args[0] if args else next(iter(skins))
AW, AH = S['atlas']
HW = S['front'][0][-1][0]
SKIRT, SILL, CANT = S['skirt'], S['sill'], S['cant']
FZ, RZ = S['axles']['front'], S['axles']['rear']
RAD = S['wheel']['radius']
INNER = S['arch']['inner']
DOOR0, DOOR1 = S['door']['z']
DY0, DY1 = S['door']['y']
CAB0, CAB1 = S['cab']
SHOULDER, SPAN = S['roof']['shoulder'], S['roof']['span']
R1 = -4.66                      # where the roof turns up into the rear lip
CZ = S['cowl'][1][2]            # rear face of the cowl
TAIL = S['flank'][0]
CREASE = math.radians(35)
WIND = -1                       # winding of the mirror arm on the left side

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def uv(tile, a, b):
    x, y, w, h = S['tiles'][tile]
    k = S['inset']
    a, b = min(1, max(0, a)), min(1, max(0, b))
    return (x + k + a * (w - 2 * k)) / AW, 1 - (y + k + b * (h - 2 * k)) / AH


# Every mapping takes a point (x, y, z) in the game's axes.
def flank(p):
    z0, z1 = S['flank']
    return uv('flank', (p[2] - z0) / (z1 - z0), (SILL - p[1]) / (SILL - SKIRT))


def roof(z, s):
    z0, z1 = S['roof']['z']
    return uv('roof', (z0 - z) / (z0 - z1), s / SPAN)


def on_roof(p):
    x = abs(p[0])
    if x <= SHOULDER:
        return roof(p[2], x)
    edge = S['front'][2][-1][0]
    return roof(p[2], SHOULDER + (x - SHOULDER) / (edge - SHOULDER) * (SPAN - SHOULDER))


def bays(start, first=0):
    """Window tile of two bays. `start` is the z where a run of bays begins, at a post."""
    def f(p):
        d = abs(p[2] - start) / S['bay'] + first
        return uv('bays', d / 2, (CANT - p[1]) / (CANT - SILL))
    return f


def cab(p):
    return uv('cab', (p[2] - CAB0) / (CAB1 - CAB0), (CANT - p[1]) / (CANT - SILL))


def over_door(p):
    # The light above the driver's window, reused above the passenger door.
    return uv('cab', .03 + .67 * (DOOR1 - p[2]) / (DOOR1 - DOOR0), .36 * (CANT - p[1]) / (CANT - DY1))


def door_back(p, bottom=DY0, top=DY1):
    return uv('doorBack', (DOOR1 - p[2]) / (DOOR1 - DOOR0), (top - p[1]) / (top - bottom))


def end(tile):
    """Half of the front or back panel, mirrored on the centreline: across by arc length
    round the corner, down by contour row. Gives the uv of contour column `col`."""
    arc = [0]
    for p, q in zip(S[tile][0], S[tile][0][1:]):
        arc.append(arc[-1] + math.dist((p[0], p[2]), (q[0], q[2])))
    heights = end_heights(tile)
    return lambda row, col: uv(tile, arc[abs(col)] / arc[-1], 1 - heights[row])


def end_heights(tile):
    """Row positions in the tile by the length of the panel, bottom 0 to top 1."""
    rows = [Vector(r[0]) for r in S[tile]]
    rows.append(Vector((0, *S['cowl'][0][1:])) if tile == 'front' else Vector((0, S['lip'], -5.2)))
    d = [0]
    for a, b in zip(rows, rows[1:]):
        d.append(d[-1] + (b - a).length)
    return [v / d[-1] for v in d]


def triangulate(pts):
    """The best-shaped triangles for a polygon. Points in the middle of a straight edge are
    kept, because a neighbouring panel uses them, but never make a flat triangle."""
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
        return longest / area if area > 1e-4 * longest and area > 4e-5 else math.inf

    # All triangles face the same way as the polygon, so together they cover it exactly once.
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


class Part:
    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.layer = self.bm.loops.layers.uv.new('UVMap')
        self.points = {}

    def vert(self, p):
        key = tuple(round(v, 4) for v in p)
        if key not in self.points:
            # The game is y up and +Z forward; the GLB origin is under the rear axle.
            self.points[key] = self.bm.verts.new((p[0], -(p[2] - RZ), p[1]))
        return self.points[key]

    def face(self, pts, out, mapping=None, coords=None):
        """`out` is a direction the face must look towards; the winding follows from it."""
        coords = coords or [mapping(p) for p in pts]
        n = Vector()
        for a, b in zip(pts, pts[1:] + pts[:1]):
            n += Vector(a).cross(Vector(b))
        if out is not None and n.dot(Vector(out)) < 0:
            pts, coords = pts[::-1], coords[::-1]
        for tri in triangulate(pts):
            f = self.bm.faces.new([self.vert(pts[i]) for i in tri])
            for loop, i in zip(f.loops, tri):
                loop[self.layer].uv = coords[i]

    def finish(self, joint):
        bm = self.bm
        bm.normal_update()
        bad = [e for e in bm.edges if not e.is_manifold or not e.is_contiguous]
        if bad:
            raise SystemExit(f'{self.name}: {len(bad)} open or flipped edges, first ' +
                             str([tuple(round(c, 3) for c in (v.co.x, v.co.z, RZ - v.co.y)) for v in bad[0].verts]))
        thin = [f for f in bm.faces if f.calc_area() < 2e-5]
        if thin:
            raise SystemExit(self.name + ': degenerate triangle ' +
                             str([[tuple(round(c, 3) for c in (v.co.x, v.co.z, RZ - v.co.y)) for v in f.verts] for f in thin]))
        if bm.calc_volume(signed=True) <= 0:
            raise SystemExit(self.name + ': inside out')
        for f in bm.faces:
            f.smooth = True
        for e in bm.edges:
            e.smooth = e.calc_face_angle() < CREASE
        me = bpy.data.meshes.new(self.name)
        bm.to_mesh(me)
        obj = bpy.data.objects.new(self.name, me)
        obj['joint'] = joint
        obj.data.materials.append(material)
        return obj


def mirror(p):
    return (-p[0], p[1], p[2])


def shell(lod):
    b = Part(f'Body_LOD{lod}')
    # ---- contours, from the centre outwards: LOD0 keeps five columns a side, LOD1 and LOD2 fewer ----
    pick = {0: [0, 1, 2, 3, 4], 1: [0, 2, 4], 2: [0, 2, 4]}[lod]
    back = pick if lod < 2 else [0, 4]
    front = [[tuple(r[i]) for i in pick] for r in S['front']]
    rear = [[tuple(r[i]) for i in back] for r in S['rear']]
    cw = S['front'][2][1][0]
    if lod == 1:
        front[2][1] = tuple(S['front'][2][1])       # the cowl keeps its width

    def ring(row, k):
        """Contour point; k = 0 is the centre, + is the vehicle's left."""
        return row[k] if k >= 0 else mirror(row[-k])

    def whole(row):
        return [ring(row, k) for k in range(1 - len(row), len(row))]

    def panel(tile, rows, cols, out):
        f = end(tile)
        n = len(cols)
        if tile == 'rear' and lod:
            # One tall row; the side walls still need the corner's point at the sill.
            for k in range(1 - n, n - 1):
                a, c = k, k + 1
                pts = [(a, 0), (c, 0), *([(c, 1)] if c == n - 1 else []), (c, 2), (a, 2), *([(a, 1)] if a == 1 - n else [])]
                b.face([ring(rows[r], j) for j, r in pts], out, coords=[f(r, cols[abs(j)]) for j, r in pts])
            return
        for r in range(2):
            for k in range(1 - n, n - 1):
                a, c = k, k + 1
                b.face([ring(rows[r], a), ring(rows[r], c), ring(rows[r + 1], c), ring(rows[r + 1], a)], out,
                       coords=[f(r, cols[abs(a)]), f(r, cols[abs(c)]), f(r + 1, cols[abs(c)]), f(r + 1, cols[abs(a)])])
    panel('front', front, pick, (0, 0, 1))
    panel('rear', rear, back, (0, 0, -1))
    F0, F1, F2 = (r[-1] for r in front)
    B0, B1, B2 = (r[-1] for r in rear)
    rear_uv = end('rear')

    # ---- wheel arches ----
    half, top = S['arch']['half'], S['arch']['top']

    def arch(z):
        if lod == 0:
            n = 5
            return [(z - half * math.cos(math.pi * i / n), SKIRT + (top - SKIRT) * math.sin(math.pi * i / n))
                    for i in range(n + 1)]
        return [(z - half, SKIRT), (z - .32, top + .01), (z + .32, top + .01), (z + half, SKIRT)]
    arches = [arch(RZ), arch(FZ)]
    # LOD2 has no arches: the lower half of each wheel is a block under the painted flank.
    stub = [[(z - .4, SKIRT), (z - .2, 0), (z + .2, 0), (z + .4, SKIRT)] for z in (RZ, FZ)]
    cuts = stub if lod == 2 else arches

    # ---- flanks ----
    bay = S['bay']
    right = [B1[2], -4.97 + 2 * bay, -4.97 + 4 * bay, CAB0, F1[2]]
    left = [B1[2], -4.97 + 2 * bay, -4.97 + 4 * bay, DOOR0, DOOR1, CAB0, F1[2]]
    at = lambda s, y, z: (s * HW, y, z)
    for s, belt in ((-1, right), (1, left)):
        low = [at(s, B0[1], B0[2])]
        for c in cuts:
            ends = [c[0], c[-1]] if lod == 2 else c
            low += [at(s, y, z) for z, y in ends]
        low.append(at(s, F0[1], F0[2]))
        sill = [at(s, SILL, z) for z in belt]
        if s < 0:
            b.face(low + sill[::-1], (s, 0, 0), flank)
        elif lod < 2:
            hole = [at(s, SILL, DOOR0), at(s, DY0, DOOR0), at(s, DY0, DOOR1), at(s, SILL, DOOR1)]
            b.face(low + [p for p in sill[::-1] if p[2] > DOOR1] + hole[::-1] +
                   [p for p in sill[::-1] if p[2] < DOOR0], (s, 0, 0), flank)
        else:
            d0, d1 = at(s, SKIRT, DOOR0), at(s, SKIRT, DOOR1)
            b.face([p for p in low if p[2] < DOOR0] + [d0] + [p for p in sill[::-1] if p[2] <= DOOR0], (s, 0, 0), flank)
            b.face([d1] + [p for p in low if p[2] > DOOR1] + [p for p in sill[::-1] if p[2] >= DOOR1], (s, 0, 0), flank)
            b.face([d0, d1, at(s, SILL, DOOR1), at(s, SILL, DOOR0)], (s, 0, 0),
                   lambda p: door_back(p, SKIRT, DY1))

    # ---- window bands: the wall leans in from the sill to the cant rail ----
    def wall(s, y, z):
        t = (y - SILL) / (CANT - SILL)
        return (s * (HW + (F2[0] - HW) * t), y, z)
    lean = lambda z, base, tip: tip if z == base else z
    right_top = [B2[2], *right[1:-1], F2[2]]
    left_top = [B2[2], *left[1:-1], F2[2]]
    for i in range(4):
        z0, z1 = right[i], right[i + 1]
        m = cab if i == 3 else bays(-4.97 + 2 * bay * i)
        b.face([wall(-1, SILL, z0), wall(-1, SILL, z1), wall(-1, CANT, right_top[i + 1]), wall(-1, CANT, right_top[i])],
               (-1, .1, 0), m)
    for i in range(6):
        z0, z1 = left[i], left[i + 1]
        quad = [wall(1, SILL, z0), wall(1, SILL, z1), wall(1, CANT, left_top[i + 1]), wall(1, CANT, left_top[i])]
        m = [bays(-4.97 + 2 * bay), bays(-4.97 + 4 * bay), bays(DOOR0), None, bays(CAB0, 1), cab][i]
        if i == 3:
            if lod == 2:
                b.face(quad, (1, .1, 0), lambda p: door_back(p, SKIRT, CANT))
            else:
                b.face([wall(1, DY1, z0), wall(1, DY1, z1), *quad[2:]], (1, .1, 0), over_door)
        else:
            if lod < 2 and i == 2:
                quad.insert(2, wall(1, DY1, DOOR0))
            if lod < 2 and i == 4:
                quad.append(wall(1, DY1, DOOR1))
            b.face(quad, (1, .1, 0), m)

    # ---- door recess: floor, riser, tread, back, ceiling, and two side walls ----
    if lod < 2:
        deep = HW - S['door']['depth']
        step = [] if lod else [(HW - .17, DY0), (HW - .17, .73), (deep, .73)]
        if lod:
            step = [(deep, DY0)]
        profile = [(HW, DY0), *step, (deep, DY1), (wall(1, DY1, 0)[0], DY1)]
        for (x0, y0), (x1, y1) in zip(profile, profile[1:]):
            pts = [(x0, y0, DOOR0), (x1, y1, DOOR0), (x1, y1, DOOR1), (x0, y0, DOOR1)]
            if x0 == x1 == deep:
                b.face(pts, (1, 0, 0), door_back)
            elif y0 == y1 == DY1:
                b.face(pts, (0, -1, 0), lambda p: uv('dark', .5, .3 + .5 * (HW - p[0]) / .35))
            elif y0 == y1:
                b.face(pts, (0, 1, 0), lambda p, x0=x0, x1=x1: uv('steps', (DOOR1 - p[2]) / .8, .5 * (p[0] - x1) / (x0 - x1)))
            else:
                b.face(pts, (1, 0, 0), lambda p, y0=y0, y1=y1: uv('steps', (DOOR1 - p[2]) / .8, .5 + .5 * (y1 - p[1]) / (y1 - y0)))
        for z, out in ((DOOR0, 1), (DOOR1, -1)):
            b.face([(x, y, z) for x, y in profile] + [(HW, SILL, z)], (0, 0, out),
                   lambda p: uv('doorSide', (HW - p[0]) / .35, (DY1 - p[1]) / (DY1 - DY0)))

    # ---- roof ----
    sh = lambda z, s: (s * SHOULDER, 3.12, z)
    crown = lambda z: (0, 3.18, z)
    wide = next(p for p in front[2] if p[0] >= cw - .001)     # the cowl's lower front corner
    mid0 = front[2][0]
    foot = lambda s: (s * cw, 3.165, CZ)
    lip = lambda s: (s * .92, S['lip'] - .03, -5.17)
    lip0 = (0, S['lip'], -5.2)
    up = (0, 1, 0)
    for s, belt, tops in ((-1, right, right_top), (1, left, left_top)):
        cant = [wall(s, CANT, z) for z in tops]
        corner = [p if s > 0 else mirror(p) for p in front[2]][::-1]    # from the flank to the centre
        if lod == 2:
            # No shoulder, cowl or lip step: each half runs from the cant rail to the crown.
            b.face(cant + corner[1:] + [crown(3.95), crown(R1), rear[2][0]], up, on_roof)
            continue
        P = (s * .94, 3.11, 4.26)
        if lod == 0:
            b.face(cant + [P, sh(CZ, s), sh(R1, s)], (s, 1, 0), on_roof)
            for a, c in zip(corner[:-1], corner[1:-1]):
                b.face([P, a, c], (0, 1, .3), on_roof)
            b.face([P, corner[-2], foot(s), sh(CZ, s)], up, on_roof)
            b.face([sh(R1, s), sh(CZ, s), foot(s), crown(CZ), crown(R1)], up, on_roof)
            b.face([sh(R1, s), crown(R1), lip0, lip(s)], up, on_roof)
            T = [p if s > 0 else mirror(p) for p in rear[2]]
            b.face([cant[0], sh(R1, s), lip(s), T[3]], (s, .3, -.3), on_roof)
        else:
            b.face(cant + [sh(CZ, s), sh(R1, s)], (s, 1, 0), on_roof)
            b.face([sh(CZ, s), *corner[:-1], foot(s)], up, on_roof)
            b.face([sh(R1, s), sh(CZ, s), foot(s), crown(CZ), lip0, lip(s)], up, on_roof)
            T = [p if s > 0 else mirror(p) for p in rear[2]]
            b.face([cant[0], sh(R1, s), lip(s), T[1]], (s, .3, -.3), on_roof)
    if lod == 2:
        return finish_floor(b, lod, front, rear, cuts, at)
    # Rear lip face, in the back view's tile.
    T, cols = rear[2][:-1], back[:-1]
    for s in (1, -1):
        side = [p if s > 0 else mirror(p) for p in [lip(1), *T[::-1]]] + [lip0]
        b.face(side, (0, 0, -1), coords=[rear_uv(3, 2)] + [rear_uv(2, c) for c in cols[::-1]] + [rear_uv(3, 0)])
    # Cowl, raised out of the roof.
    (mx, my, mz), (tx, ty, tz) = S['cowl']
    f = end('front')
    lift = lambda p: roof(4.0 + abs(p[0]) * .6, .7 + (p[1] - 3.16) * .8)
    flat = lambda p: roof(p[2], abs(p[0]))
    for s in (1, -1):
        flip = (lambda p: p) if s > 0 else mirror
        mid, top_, mid_c, top_c = flip((mx, my, mz)), flip((tx, ty, tz)), (0, my, mz), (0, ty, tz)
        w = flip(wide)
        if lod == 0:
            b.face([mid0, w, mid, mid_c], (0, .5, 1), coords=[f(2, 0), f(2, 1), f(3, 1), f(3, 0)])
            b.face([mid_c, mid, top_, top_c], up, flat)
            side = [w, mid, top_, foot(s)]
        else:
            b.face([mid0, w, top_, top_c], up, flat)
            side = [w, top_, foot(s)]
        b.face([top_c, top_, foot(s), crown(CZ)], (0, 0, -1), lift)
        b.face(side, (s, 0, 0), lambda p: roof(min(4.6, p[2]), .7 + (p[1] - 3.036) * .8))
    return finish_floor(b, lod, front, rear, cuts, at)


def finish_floor(b, lod, front, rear, cuts, at):
    """Wheel wells and the underside, which keeps the shell closed for its shadow."""
    under = lambda p: uv('under', (p[2] + 5.25) / 10.5, (p[0] + 1.25) / 2.5)
    down = (0, -1, 0)
    # The centre column is only a texture edge above, but the floor has to share its points.
    loop = lambda row: row[::-1] + [mirror(p) for p in row[1:]]      # vehicle's left to right
    back, nose = loop(rear[0]), loop(front[0])
    dark = lambda deep: uv('dark', .5, deep)
    if lod == 0:
        zs = [c[i][0] for c in cuts for i in (0, -1)]
        for s in (1, -1):
            for c in cuts:
                for (z0, y0), (z1, y1) in zip(c, c[1:]):
                    mid = Vector((0, SKIRT + .2 - (y0 + y1) / 2, (cuts[0] is c and RZ or FZ) - (z0 + z1) / 2))
                    b.face([at(s, y0, z0), at(s, y1, z1), (s * INNER, y1, z1), (s * INNER, y0, z0)], mid,
                           lambda p: dark((HW - abs(p[0])) / (HW - INNER) * .8))
                b.face([(s * INNER, y, z) for z, y in c], (s, 0, 0), lambda p: dark(.9))
        b.face([*back, at(-1, SKIRT, zs[0]), (-INNER, SKIRT, zs[0]), (INNER, SKIRT, zs[0]), at(1, SKIRT, zs[0])], down, under)
        side = lambda s: [(s * INNER, SKIRT, zs[0]), (s * INNER, SKIRT, zs[1]), at(s, SKIRT, zs[1]),
                          at(s, SKIRT, zs[2]), (s * INNER, SKIRT, zs[2]), (s * INNER, SKIRT, zs[3]), at(s, SKIRT, zs[3])]
        b.face([*side(1), *nose, *side(-1)[::-1]], down, under)
        return b
    a0, a1 = cuts
    door = [] if lod < 2 else [at(1, SKIRT, DOOR0), at(1, SKIRT, DOOR1)]
    b.face([*back, at(-1, SKIRT, a0[0][0]), at(1, SKIRT, a0[0][0])], down, under)
    b.face([at(1, SKIRT, a0[-1][0]), *door, at(1, SKIRT, a1[0][0]), at(-1, SKIRT, a1[0][0]), at(-1, SKIRT, a0[-1][0])], down, under)
    b.face([*nose, at(-1, SKIRT, a1[-1][0]), at(1, SKIRT, a1[-1][0])], down, under)
    for c, z in ((a0, RZ), (a1, FZ)):
        for (z0, y0), (z1, y1) in zip(c, c[1:]):
            pts = [at(1, y0, z0), at(1, y1, z1), at(-1, y1, z1), at(-1, y0, z0)]
            if lod == 1:    # one dark tunnel from arch to arch
                out = Vector((0, SKIRT + .2 - (y0 + y1) / 2, z - (z0 + z1) / 2))
                b.face(pts, out, coords=[dark(.35), dark(.35), dark(.35), dark(.35)])
            else:           # the wheels' lower half, treads all the way across
                b.face(pts, Vector((0, (y0 + y1) / 2 - .3, (z0 + z1) / 2 - z)), coords=[dark(.2)] * 4)
        if lod == 2:
            tile = 'wheelRear' if z == RZ else 'wheelFront'
            for s in (1, -1):
                b.face([at(s, y, zz) for zz, y in c], (s, 0, 0), wheel_uv(tile, z))
    return b


def wheel_uv(tile, z0):
    return lambda p: uv(tile, .5 + (p[2] - z0) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))


def wheel(name, lod, s, front):
    """Closed cylinder. The front hub stands proud; the rear pair is dished, its tyre gap painted.
    From LOD1 the rear wheels are one axle-wide roller through the dark tunnel."""
    b = Part(f'{name}_LOD{lod}')
    n = 12 if lod == 0 else 7
    z0 = FZ if front else RZ
    outer = S['wheel']['outer']
    width = S['wheel']['frontWidth' if front else 'rearWidth']
    roller = s == 0
    x0, x1 = (outer, -outer) if roller else (s * outer, s * (outer - width))
    turn = n % 2 * math.pi / n      # a corner on the ground, not a flat
    rim = lambda x, r=RAD: [(x, RAD + r * math.cos(turn + 2 * math.pi * i / n), z0 + r * math.sin(turn + 2 * math.pi * i / n))
                            for i in range(n)]
    A, B = rim(x0), rim(x1)
    disc = wheel_uv('wheelFront' if front else 'wheelRear', z0)
    lay = n // 2
    for i in range(n):
        j = (i + 1) % n
        u0, u1 = (i % lay) / lay, (i % lay + 1) / lay
        out = (0, A[i][1] + A[j][1] - 2 * RAD, A[i][2] + A[j][2] - 2 * z0)
        v1 = .5 if front else 1
        b.face([A[i], A[j], B[j], B[i]], out, coords=[uv('tread', u0, 0), uv('tread', u1, 0), uv('tread', u1, v1), uv('tread', u0, v1)])
    if lod == 0:
        if front:
            hub = (x0 + s * .035, RAD, z0)
            for i in range(n):
                b.face([A[i], A[(i + 1) % n], hub], (s, 0, 0), disc)
        else:
            R, hub = rim(x0, .27), (x0 - s * .13, RAD, z0)
            for i in range(n):
                j = (i + 1) % n
                b.face([A[i], A[j], R[j], R[i]], (s, 0, 0), disc)
                b.face([R[i], R[j], hub], (s, 0, 0), disc)
    else:
        b.face(A, (1 if roller else s, 0, 0), disc)
    b.face(B, (-1 if roller else -s, 0, 0), disc if roller else lambda p: uv('dark', .5, .5))
    return b


def side_mirror(lod, s):
    """A head whose top runs back as the arm to the windscreen pillar."""
    b = Part(f"Mirror_{'L' if s > 0 else 'R'}_LOD{lod}")
    at = lambda x, y, z: (s * x, y, z)

    def pillar(up, along):
        """A point a hair off the windscreen pillar: `up` it, and `along` round to the flank."""
        rows = [[Vector(p) for p in S['front'][r][-2:]] for r in (1, 2)]
        low, high = (r[0].lerp(r[1], along) for r in rows)
        return at(*(low.lerp(high, up) + Vector((.86, .1, .5)) * .006))
    if lod == 0:
        lo = [at(1.2, 2.3, 4.94), at(1.38, 2.3, 4.94), at(1.38, 2.3, 5.03), at(1.2, 2.3, 5.03)]
        hi = [at(1.2, 2.72, 4.92), at(1.38, 2.72, 4.92), at(1.38, 2.72, 5.01), at(1.2, 2.72, 5.01)]
        root = [pillar(.8, .75), pillar(.86, .75), pillar(.86, .35), pillar(.8, .35)]
        outs = [(0, 0, -1), (s, 0, 0), (0, 0, 1), (-s, 0, 0)]
        b.face(lo, (0, -1, 0), lambda p: uv('mirror', .5, .9))
        for i in range(4):
            j = (i + 1) % 4
            glass = i == 0
            b.face([lo[i], lo[j], hi[j], hi[i]], outs[i],
                   coords=[uv('mirror', a, v) for a, v in ((.05, .95), (.45, .95), (.45, .05), (.05, .05))] if glass
                   else [uv('mirror', a, v) for a, v in ((.55, .95), (.95, .95), (.95, .05), (.55, .05))])
        arm = lambda p: uv('mirror', .75, .3)
        # The arm carries on from the head's walls, so it winds the same way round.
        for i in range(4):
            j = (i + 1) % 4
            b.face([hi[i], hi[j], root[j], root[i]][::WIND * s], None, arm)
        b.face(root[::WIND * s], None, arm)
    else:
        a = [at(1.2, 2.72, 4.97), at(1.38, 2.72, 4.97), at(1.3, 2.3, 4.97)]
        root = pillar(.85, 1)
        c = Vector([sum(p[k] for p in a + [root]) / 4 for k in range(3)])
        for i in range(3):
            tri = [a[i], a[(i + 1) % 3], root]
            b.face(tri, Vector([sum(p[k] for p in tri) / 3 for k in range(3)]) - c, lambda p: uv('mirror', .75, .3))
        b.face(a, (0, 0, 1), lambda p: uv('mirror', .75, .5))
    return b


# ---- material and assembly ----
image = bpy.data.images.load(str(ROOT / 'public' / 'vehicles' / f'city-bus-{SKIN}.webp'))
material = bpy.data.materials.new('Bus atlas')
nodes = material.node_tree.nodes
texture = nodes.new('ShaderNodeTexImage')
texture.image = image
bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = .65
material.use_backface_culling = True


def build(lod):
    parts = [(shell(lod), 'Body')]
    if lod == 0:
        parts += [(wheel('Wheel_FL', 0, 1, True), 'Wheel_FL'), (wheel('Wheel_FR', 0, -1, True), 'Wheel_FR'),
                  (wheel('Wheel_RL', 0, 1, False), 'Wheel_R'), (wheel('Wheel_RR', 0, -1, False), 'Wheel_R')]
    if lod == 1:
        parts += [(wheel('Wheel_FL', 1, 1, True), 'Wheel_FL'), (wheel('Wheel_FR', 1, -1, True), 'Wheel_FR'),
                  (wheel('Wheel_R', 1, 0, False), 'Wheel_R')]
    if lod < 2:
        parts += [(side_mirror(lod, s), 'Body') for s in (1, -1)]
    collection = bpy.data.collections.new(f'city-bus_LOD{lod}')
    scene.collection.children.link(collection)
    objects = []
    for part, joint in parts:
        obj = part.finish(joint)
        collection.objects.link(obj)
        objects.append(obj)
    check(objects, lod)
    return objects


def check(objects, lod):
    """No part may cut another, with the wheels rolled and the front pair at full lock."""
    def tree(obj, m=Matrix()):
        return BVHTree.FromPolygons([m @ v.co for v in obj.data.vertices], [p.vertices for p in obj.data.polygons])
    # Blender -Y is forward; the origin is under the rear axle.
    hits = 0
    for steer in (0, -.6, .6):
        for roll in (0, .13, .26):
            trees = []
            for o in objects:
                m = Matrix()
                j = o['joint']
                if j != 'Body':
                    y = 0 if j == 'Wheel_R' else -(FZ - RZ)
                    x = 0 if j == 'Wheel_R' else (1 if j == 'Wheel_FL' else -1) * (S['wheel']['outer'] - S['wheel']['frontWidth'] / 2)
                    c = Matrix.Translation((x, y, RAD))
                    m = c @ Matrix.Rotation(0 if j == 'Wheel_R' else steer, 4, 'Z') @ Matrix.Rotation(roll, 4, 'X') @ c.inverted()
                trees.append((o.name, tree(o, m)))
            for i, (na, a) in enumerate(trees):
                for nb, c in trees[i + 1:]:
                    n = len(a.overlap(c))
                    if n:
                        print(f'CUT {na} x {nb} steer {steer} roll {roll}: {n}')
                        hits += n
    if hits:
        raise SystemExit('Parts intersect')


def export(objects, lod):
    rig = bpy.data.objects.new('Bus_Rig', bpy.data.armatures.new('Bus_Rig'))
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name in ['Body', *sorted({o['joint'] for o in objects} - {'Body'})]:
        bone = rig.data.edit_bones.new(name)
        y = -(FZ - RZ) if name.startswith('Wheel_F') else 0
        x = {'Wheel_FL': 1, 'Wheel_FR': -1}.get(name, 0) * (S['wheel']['outer'] - S['wheel']['frontWidth'] / 2)
        bone.head = (x, y, RAD if name != 'Body' else 0)
        bone.tail = bone.head + Vector((0, 0, .2))
    bpy.ops.object.mode_set(mode='OBJECT')
    copies = []
    for src in objects:
        o = src.copy()
        o.data = src.data.copy()
        scene.collection.objects.link(o)
        g = o.vertex_groups.new(name=src['joint'])
        g.add(range(len(o.data.vertices)), 1, 'REPLACE')
        copies.append(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in copies:
        o.select_set(True)
    bpy.context.view_layer.objects.active = copies[0]
    if len(copies) > 1:
        bpy.ops.object.join()
    obj = copies[0]
    obj.name = obj.data.name = f'city-bus_LOD{lod}'
    obj.parent = rig
    obj.modifiers.new('Rig', 'ARMATURE').object = rig
    rig.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(ROOT / 'public' / 'vehicles' / f'city-bus_LOD{lod}.glb'), export_format='GLB',
                              use_selection=True, export_yup=True, export_animations=False, export_def_bones=False)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.objects.remove(rig, do_unlink=True)


report, uvs = {}, {}
for lod in (0, 1, 2):
    objects = build(lod)
    tris = {o.name: len(o.data.polygons) for o in objects}
    points = [(v.co.x, v.co.z, RZ - v.co.y) for o in objects for v in o.data.vertices]
    body = [(v.co.x, v.co.z, RZ - v.co.y) for v in objects[0].data.vertices]
    span = lambda ps: [round(max(p[k] for p in ps) - min(p[k] for p in ps), 3) for k in range(3)]
    report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris, 'body W H L': span(body), 'all W H L': span(points)}
    uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
    export(objects, lod)
    if lod:
        # Shown one at a time; all three share the origin.
        bpy.data.collections[f'city-bus_LOD{lod}'].hide_viewport = True
        bpy.data.collections[f'city-bus_LOD{lod}'].hide_render = True
print(json.dumps(report, indent=1))
out = ROOT / '.cache' / 'bus'
out.mkdir(parents=True, exist_ok=True)
(out / 'report.json').write_text(json.dumps(report, indent=1))
(out / 'uvs.json').write_text(json.dumps(uvs))
image.pack()
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'city-bus.blend'))
