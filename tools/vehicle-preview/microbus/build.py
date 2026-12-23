"""Microbus: three LODs, rig, checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/microbus/build.py
"""
import bpy, json, math, sys
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
from meshkit import Part, check, export
S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
AW, AH = S['atlas']
FZ, RZ = S['axles']['front'], S['axles']['rear']
RAD, WIDE, OUTER = (S['wheel'][k] for k in ('radius', 'width', 'outer'))
SKIRT = S['skirt']

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# ---- texture coordinates ----
def uv(tile, a, b):
    x, y, w, h = S['tiles'][tile]
    k = S['inset']
    a, b = min(1, max(0, a)), min(1, max(0, b))
    return (x + k + a * (w - 2 * k)) / AW, 1 - (y + k + b * (h - 2 * k)) / AH


def side(p):
    (z0, z1), (h0, h1) = S['side']['z'], S['side']['h']
    return uv('side', (p[2] - z0) / (z1 - z0), (h1 - p[1]) / (h1 - h0))


def end(tile):
    """Half of the nose or tail: across by arc length round the corner, down by contour row.
    A row may lie between two contours."""
    rows = S[tile]
    run = lambda pts: [sum(math.dist(p, q) for p, q in zip(pts[:i], pts[1:i + 1])) for i in range(len(pts))]
    across, up = run(rows[1]), run([r[0] for r in rows])

    def f(row, col):
        i = min(int(row), len(up) - 2)
        return uv(tile, across[col] / across[-1], 1 - (up[i] + (up[i + 1] - up[i]) * (row - i)) / up[-1])
    return f


def barred(p):
    """The bumper with the bull bar painted on, for the far level."""
    h0, h1 = S['front'][0][0][1], S['front'][2][0][1]
    return uv('barred', abs(p[0]) / .8475, (h1 - p[1]) / (h1 - h0))


roof = lambda p: uv('roof', (1.46 - p[2]) / 3.55, abs(p[0]) / .735)


def screen(p):
    """Half the windscreen: across as a share of the half width there, down the slope."""
    top, base = S['roof'][0], S['front'][4]
    b = max(0, min(1, (top[0][1] - p[1]) / (top[0][1] - base[0][1])))
    # The lower edge falls towards the pillars, but all of it is the edge of the glass.
    if p[2] > 1.9:
        b = 1
    if p[2] < 1.47:
        b = 0
    return uv('windscreen', abs(p[0]) / (top[2][0] + (base[2][0] - top[2][0]) * b), b)


def mirrored(p):
    return (-p[0], p[1], p[2])


def shell(lod):
    b = Part(f'Body_LOD{lod}')
    T = lambda pts: [tuple(p) for p in pts]
    cols = {0: [0, 1, 2, 3], 1: [0, 2, 3], 2: [0, 2, 3]}[lod]
    F, R = [T(r) for r in S['front']], [T(r) for r in S['rear']]
    nose_rows = {0: [0, 1, 2, 3, 4], 1: [0, 1, 2, 4], 2: [0, 2, 4]}[lod]
    tail_rows = {0: [0, 1, 2, 3], 1: [0, 1, 2, 3], 2: [0, 2, 3]}[lod]
    crown = [T(r) for r in S['roof']]
    waist, belt = T(S['waist']), T(S['belt'])
    if lod:
        crown = [crown[i] for i in ((0, 1, 3, 4) if lod == 1 else (0, 1, 4))]
        belt = belt[:1] if lod == 2 else [belt[0], belt[2]]
        k = 1 if lod == 2 else 2
        crown[k] = [(0, 1.98, crown[k][0][2]), *crown[k][1:]]     # the top of the dome
    if lod == 2:
        # No bumper of its own: the lowest contour takes its reach, so that the shape does not shrink.
        F[0] = [(x, h, z + .062) for x, h, z in F[0]]
        R[0] = [(x, h, z - .0475) for x, h, z in R[0]]

    def both(pts, mapping=None, coords=None, out=None):
        c = [sum(p[k] for p in pts) / len(pts) for k in range(3)]
        out = out or (c[0], c[1] - .9, c[2] * .4)
        b.face(pts, out, mapping, coords)
        b.face([mirrored(p) for p in pts], (-out[0], out[1], out[2]), mapping, coords)

    # ---- nose and tail ----
    for tile, rows, levels, ahead in (('front', F, nose_rows, 1), ('rear', R, tail_rows, -1)):
        f = end(tile)
        for lo, hi in zip(levels, levels[1:]):
            for c, d in zip(cols, cols[1:]):
                spot = [(lo, c), (lo, d), (hi, d), (hi, c)]
                pts, coords = [rows[r][k] for r, k in spot], [f(r, k) for r, k in spot]
                if lod == 2 and tile == 'front' and lo == 0:
                    coords = [barred(p) for p in pts]
                if lod < 2 and tile == 'rear' and lo == 1 and d == 3:     # the flank's waist ends here
                    pts.insert(2, waist[-1])
                    coords.insert(2, f(1 + (waist[-1][1] - .5) / .75, 3))
                both(pts, coords=coords, out=(pts[0][0] + .1, 0, ahead))

    # ---- flanks: skirt to waist, round the wheel arches, then waist to belt ----
    def at(z, h):
        """The flank under the waist leans in a little towards the ground."""
        return (.8475 - .0325 * max(0, (.5 - h) / .23) ** 1.5, h, z)

    def arch(z):
        r = S['arch']['radius']
        if lod == 0:
            a0 = math.asin((SKIRT - RAD) / r)
            n = 7
            spots = [(r * math.cos(a), RAD + r * math.sin(a)) for a in (a0 + (math.pi - 2 * a0) * i / n for i in range(n + 1))]
        elif lod == 1:
            spots = [(.4, SKIRT), (.345, .55), (.15, .74), (-.15, .74), (-.345, .55), (-.4, SKIRT)]
        else:
            spots = [(.32, SKIRT), (.15, 0), (-.15, 0), (-.32, SKIRT)]     # the wheel itself, as a block
        return [(z + d, h) for d, h in spots]
    cuts = [arch(FZ), arch(RZ)]
    foot = [[at(z, h) for z, h in (c if lod < 2 else (c[0], c[-1]))] for c in cuts]
    front_edge = [F[r][3] for r in nose_rows if r <= 2]
    rear_edge = [R[r][3] for r in tail_rows if r <= 1]
    low = front_edge[::-1][1:] + foot[0] + foot[1] + rear_edge
    rail = [F[2][3], *waist]
    top = [F[4][3], *belt, R[2][3]]
    if lod == 0:    # in two parts, or slivers run the length of the vehicle
        m = at(0, SKIRT)
        i = low.index(foot[0][-1]) + 1
        both(low[:i] + [m] + rail[:3][::-1], side, out=(1, 0, 0))
        both([m] + low[i:] + rail[2:][::-1], side, out=(1, 0, 0))
        both([rail[0], rail[1], top[1], top[0], F[3][3]], side, out=(1, 0, 0))
        for i in range(1, 4):
            both([rail[i], rail[i + 1], top[i + 1], top[i]], side, out=(1, 0, 0))
    else:
        tail = [waist[-1]] if lod == 1 else []
        both([F[2][3], *low, *tail, *top[::-1]], side, out=(1, 0, 0))

    # ---- windows, windscreen and pillars ----
    eaves = [r[3] for r in crown]
    if lod < 2:
        stops = [r for r in eaves[1:-1]]
        if lod == 0:
            both([top[0], top[1], eaves[1], eaves[0]], side, out=(1, .2, 0))
            for i in range(1, 4):
                both([top[i], top[i + 1], eaves[i + 1], eaves[i]], side, out=(1, .2, 0))
        else:
            both([*top, R[3][3], *stops[::-1], eaves[0]], side, out=(1, .2, 0))
    else:
        both([*top, *eaves[::-1]], side, out=(1, .2, 0))
    for c, d in zip(cols[:-1], cols[1:-1]):
        both([F[4][c], F[4][d], crown[0][d], crown[0][c]], screen, out=(0, 1, 1))
    # The pillar is plain paint, taken from the front of the roof.
    both([F[4][2], F[4][3], eaves[0], crown[0][2]], coords=[uv('roof', u, v) for u, v in ((.12, .3), (.12, .5), (.02, .5), (.02, .3))], out=(1, 1, 1))

    # ---- roof ----
    for p, q in zip(crown, crown[1:]):
        for c, d in zip(cols, cols[1:]):
            quad = [p[c], p[d], q[d], q[c]]
            both(quad, roof, out=(c * .2, 1, 0))
    last = crown[-1]
    for c, d in zip(cols, cols[1:]):
        pts = [R[3][c], R[3][d], last[d], last[c]]
        pts = [p for i, p in enumerate(pts) if p not in pts[:i]]
        both(pts, roof, out=(c * .2, .7, -1))

    # ---- wheel wells and the underside ----
    under = lambda p: uv('under', (p[2] + 2.35) / 4.7, (p[0] + .85) / 1.7)
    dark = lambda deep: uv('dark', .5, deep)
    down = (0, -1, 0)
    loop = lambda row: [row[c] for c in cols[::-1]] + [mirrored(row[c]) for c in cols[1:]]
    nose, tail = loop(F[0]), loop(R[0])
    if lod == 0:
        inner = [[(w, h, z) for z, h in c] for c, w in zip(cuts, (S['arch']['innerFront'], S['arch']['innerRear']))]
        for z, f, g in zip((FZ, RZ), foot, inner):
            for i in range(len(f) - 1):
                y, d = (f[i][1] + f[i + 1][1]) / 2, (f[i][2] + f[i + 1][2]) / 2
                both([f[i], f[i + 1], g[i + 1], g[i]], coords=[dark(.1), dark(.1), dark(.8), dark(.8)], out=(0, RAD - y, z - d))
            both(g, lambda p: dark(.9), out=(1, 0, 0))
        (f, g), (fi, gi) = foot, inner
        m = at(0, SKIRT)
        b.face([*nose, mirrored(f[0]), mirrored(fi[0]), fi[0], f[0]], down, under)
        half = [fi[0], fi[-1], f[-1], m, g[0], gi[0], gi[-1]]
        b.face([*half, *[mirrored(p) for p in half[::-1]]], down, under)
        b.face([*tail, mirrored(g[-1]), mirrored(gi[-1]), gi[-1], g[-1]], down, under)
        return b
    pair = lambda p: [p, mirrored(p)]
    f, g = foot
    b.face([*nose, *pair(f[0])[::-1]], down, under)
    b.face([*pair(f[-1]), *pair(g[0])[::-1]], down, under)
    b.face([*tail, *pair(g[-1])[::-1]], down, under)
    for c, z, f, tile in zip(cuts, (FZ, RZ), foot, ('wheelFront', 'wheelRear')):
        if lod == 1:    # one dark tunnel from arch to arch
            for p, q in zip(f, f[1:]):
                out = (0, RAD - (p[1] + q[1]) / 2, z - (p[2] + q[2]) / 2)
                b.face([p, q, mirrored(q), mirrored(p)], out, coords=[dark(.5)] * 4)
        else:
            pts = [f[0], *[(f[0][0], h, d) for d, h in c[1:-1]], f[-1]]
            for p, q in zip(pts, pts[1:]):
                out = (0, (p[1] + q[1]) / 2 - .4, (p[2] + q[2]) / 2 - z)
                b.face([p, q, mirrored(q), mirrored(p)], out, coords=[dark(.2)] * 4)
            both(pts, disc(tile, z), out=(1, 0, 0))
    return b


def disc(tile, z0):
    return lambda p: uv(tile, .5 + (p[2] - z0) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))


def wheel(name, lod, s, front):
    """Closed cylinder. At LOD1 the rear pair is one roller through the dark tunnel."""
    b = Part(f'{name}_LOD{lod}')
    n = 12 if lod == 0 else 7
    z0 = FZ if front else RZ
    face = disc('wheelFront' if front else 'wheelRear', z0)
    roller = s == 0
    x0, x1 = (OUTER, -OUTER) if roller else (s * OUTER, s * (OUTER - WIDE))
    turn = n % 2 * math.pi / n      # a corner on the ground, not a flat
    rim = lambda x: [(x, RAD + RAD * math.cos(turn + 2 * math.pi * i / n), z0 + RAD * math.sin(turn + 2 * math.pi * i / n)) for i in range(n)]
    A, B = rim(x0), rim(x1)
    for i in range(n):
        j = (i + 1) % n
        u = [(i % 2) / 2, (i % 2 + 1) / 2]
        out = (0, A[i][1] + A[j][1] - 2 * RAD, A[i][2] + A[j][2] - 2 * z0)
        b.face([A[i], A[j], B[j], B[i]], out, coords=[uv('tread', u[0], 0), uv('tread', u[1], 0), uv('tread', u[1], 1), uv('tread', u[0], 1)])
    b.face(A, (1 if roller else s, 0, 0), face)
    b.face(B, (-1 if roller else -s, 0, 0), face if roller else lambda p: uv('dark', .5, .5))
    return b


def side_mirror(lod, s):
    """A chrome shell with the glass behind, on a foot that runs to a hair off the door."""
    b = Part(f"Mirror_{'L' if s > 0 else 'R'}_LOD{lod}")
    at = lambda x, h, z: (s * x, h, z)
    face = lambda u, v: uv('mirror', u, v)
    glass = [face(.05, .95), face(.45, .95), face(.45, .05), face(.05, .05)]
    # Glass outline, inner bottom first, and the smaller front of the shell.
    back = [at(.875, 1.3, 1.64), at(1.05, 1.315, 1.62), at(1.045, 1.475, 1.62), at(.885, 1.475, 1.64)]
    nose = [at(.89, 1.33, 1.76), at(1.01, 1.34, 1.73), at(1.0, 1.45, 1.73), at(.9, 1.45, 1.76)]
    if lod:
        tip = at(.95, 1.385, 1.77)
        b.face(back, (0, 0, -1), coords=glass)
        for i in range(4):
            tri = [back[i], back[(i + 1) % 4], tip]
            out = Vector([sum(p[k] for p in tri) / 3 for k in range(3)]) - Vector(at(.96, 1.39, 1.66))
            b.face(tri, out, coords=[face(.6, .3), face(.9, .3), face(.75, .55)])
        return b
    foot = at(.832, 1.3, 1.72)
    b.face(back, (0, 0, -1), coords=glass)
    b.face(nose, (0, 0, 1), coords=[face(.62, .6), face(.9, .6), face(.9, .2), face(.62, .2)])
    outs = [(0, -1, 0), (s, 0, 0), (0, 1, 0)]
    for i in range(3):
        b.face([back[i], back[i + 1], nose[i + 1], nose[i]], outs[i],
               coords=[face(.75, .95)] * 4 if i == 0 else [face(.6, .6), face(.9, .6), face(.9, .1), face(.6, .1)])
    c = Vector(at(.872, 1.36, 1.7))
    ring = [back[0], back[3], nose[3], nose[0]]
    for i in range(4):
        tri = [ring[i], ring[(i + 1) % 4], foot]
        out = Vector([sum(p[k] for p in tri) / 3 for k in range(3)]) - c
        b.face(tri, out, coords=[face(.75, .95)] * 3)
    return b


class Card(Part):
    """A sheet that is cut out by the atlas alpha. It has a front and a back, and no edges."""
    def finish(self, joint):
        bad = [f for f in self.bm.faces if f.calc_area() < 2e-4]
        if bad:
            raise SystemExit(self.name + ': degenerate triangle')
        self.bm.normal_update()
        for f in self.bm.faces:
            f.smooth = True
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        obj = bpy.data.objects.new(self.name, me)
        obj['joint'] = joint
        obj.data.materials.append(self.material)
        return obj


def bull_bar(lod):
    b = Card(f'Bar_LOD{lod}')
    h0, h1 = S['bar']['h']
    at = S['bar']['at']
    run = [sum(math.dist(p, q) for p, q in zip(at[:i], at[1:i + 1])) for i in range(len(at))]
    pts = [(-x, z, r / run[-1]) for (x, z), r in zip(at[:0:-1], run[:0:-1])] + [(x, z, r / run[-1]) for (x, z), r in zip(at, run)]
    if lod:
        pts = [pts[i] for i in (0, 2, 3, 4, 6)]
    for back in (0, 1):
        b.points = {}      # the two sides share no point, or their normals would cancel
        for (xa, za, ua), (xb, zb, ub) in zip(pts, pts[1:]):
            # A hair apart, as two faces between the same points cannot be told apart.
            d = -.002 * back
            quad = [(xa, h0, za + d), (xb, h0, zb + d), (xb, h1, zb + d), (xa, h1, za + d)]
            b.face(quad, (0, 0, -1 if back else 1), coords=[uv('bar', ua, 1), uv('bar', ub, 1), uv('bar', ub, 0), uv('bar', ua, 0)])
    return b


# ---- material and assembly ----
# The atlas holds no paint, only what goes over it, so Blender shows a white van (see skin.py).
image = bpy.data.images.load(str(ROOT / '.cache' / 'microbus' / 'preview.png'))
material = bpy.data.materials.new('Microbus atlas')
nodes = material.node_tree.nodes
texture = nodes.new('ShaderNodeTexImage')
texture.image = image
bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = .4
material.use_backface_culling = True
Part.origin, Part.material = RZ, material
KINGPIN = OUTER - WIDE / 2
bones = {'Wheel_FL': Vector((KINGPIN, RZ - FZ, RAD)), 'Wheel_FR': Vector((-KINGPIN, RZ - FZ, RAD)), 'Wheel_R': Vector((0, 0, RAD))}
poses = [{'Wheel_FL': (steer, roll), 'Wheel_FR': (steer, roll), 'Wheel_R': (0, roll)}
         for steer in (0, -.6, .6) for roll in (0, .13, .26)]


def build(lod):
    parts = [(shell(lod), 'Body')]
    if lod < 2:
        parts += [(wheel('Wheel_FL', lod, 1, True), 'Wheel_FL'), (wheel('Wheel_FR', lod, -1, True), 'Wheel_FR')]
        parts += [(side_mirror(lod, s), 'Body') for s in (1, -1)] + [(bull_bar(lod), 'Body')]
    if lod == 0:
        parts += [(wheel('Wheel_RL', 0, 1, False), 'Wheel_R'), (wheel('Wheel_RR', 0, -1, False), 'Wheel_R')]
    if lod == 1:
        parts += [(wheel('Wheel_R', 1, 0, False), 'Wheel_R')]
    collection = bpy.data.collections.new(f'microbus_LOD{lod}')
    scene.collection.children.link(collection)
    objects = []
    for part, joint in parts:
        obj = part.finish(joint)
        collection.objects.link(obj)
        objects.append(obj)
    check(objects, bones, poses)
    return objects


report, uvs = {}, {}
for lod in (0, 1, 2):
    objects = build(lod)
    tris = {o.name: len(o.data.polygons) for o in objects}
    span = lambda ps: [[round(f(p[k] for p in ps), 3) for f in (min, max)] for k in range(3)]
    points = lambda os: [(v.co.x, v.co.z, RZ - v.co.y) for o in os for v in o.data.vertices]
    report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris, 'body': span(points(objects[:1])), 'all': span(points(objects))}
    uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
    export(objects, bones, f'microbus_LOD{lod}', ROOT / 'public' / 'vehicles' / f'microbus_LOD{lod}.glb', 'Microbus_Rig')
    if lod:
        # Shown one at a time; all three share the origin.
        bpy.data.collections[f'microbus_LOD{lod}'].hide_viewport = True
        bpy.data.collections[f'microbus_LOD{lod}'].hide_render = True
print(json.dumps(report, indent=1))
out = ROOT / '.cache' / 'microbus'
(out / 'report.json').write_text(json.dumps(report, indent=1))
(out / 'uvs.json').write_text(json.dumps(uvs))
image.pack()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'microbus.blend'), compress=True)
