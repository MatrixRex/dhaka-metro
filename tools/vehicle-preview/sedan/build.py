"""Private car (sedan): three LODs, rig, checks and GLB export (Blender 5.2).

blender --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/sedan/build.py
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
    """Half of the nose or tail: across by arc length round the corner, down by contour row."""
    rows = S[tile]
    run = lambda pts: [sum(math.dist(p, q) for p, q in zip(pts[:i], pts[1:i + 1])) for i in range(len(pts))]
    across, up = run(rows[1]), run([r[0] for r in rows])
    return lambda row, col: uv(tile, across[col] / across[-1], 1 - up[row] / up[-1])


# Top views: along the car by z, across by distance from the centreline.
bonnet = lambda p: uv('bonnet', (1.91 - p[2]) / .98, abs(p[0]) / .77)
boot = lambda p: uv('boot', (-1.5 - p[2]) / .6, abs(p[0]) / .75)
roof = lambda p: uv('roof', (.42 - p[2]) / 1.52, abs(p[0]) / .57)


def pane(tile, base, top):
    """Half a windscreen: across as a share of the half width there, down the slope."""
    def f(p):
        b = max(0, min(1, (top[0][1] - p[1]) / (top[0][1] - base[0][1])))
        half = top[1][0] + (base[-1][0] - top[1][0]) * b
        return uv(tile, abs(p[0]) / half, b)
    return f


def mirrored(p):
    return (-p[0], p[1], p[2])


def shell(lod):
    b = Part(f'Body_LOD{lod}')
    T = lambda pts: [tuple(p) for p in pts]
    cols = {0: [0, 1, 2, 3], 1: [0, 2, 3], 2: [0, 3]}[lod]
    levels = {0: [0, 1, 2, 3], 1: [0, 2, 3], 2: [0, 2, 3]}[lod]
    ends = {}
    for tile in ('front', 'rear'):
        rows = [T(r) for r in S[tile]]
        if lod:    # one flat bumper that still reaches the full length
            rows[2] = [(x, h, S[tile][1][i][2]) for i, (x, h, z) in enumerate(rows[2])]
        ends[tile] = rows
    F, R = ends['front'], ends['rear']
    waist, belt = T(S['waist']), T(S['belt'])
    if lod:
        waist = [waist[1], waist[3]] if lod == 1 else [waist[2]]
        belt = [belt[1], belt[3], belt[4]] if lod == 1 else [belt[1], belt[4]]
    crown = [T(r) for r in S['roof']]
    if lod:
        crown = [crown[i] for i in (0, 1, 3)]

    def both(pts, mapping=None, coords=None, out=None, pair=True):
        pts = [p for i, p in enumerate(pts) if p not in pts[:i]] if coords is None else pts
        c = [sum(p[k] for p in pts) / len(pts) for k in range(3)]
        out = out or (c[0], c[1] - .65, c[2] * .5)
        b.face(pts, out, mapping, coords)
        b.face([mirrored(p) for p in pts], (-out[0], out[1], out[2]), mapping, coords)

    # ---- nose and tail ----
    for tile, rows in ends.items():
        f = end(tile)
        for lo, hi in zip(levels, levels[1:]):
            for c, d in zip(cols, cols[1:]):
                spot = [(lo, c), (lo, d), (hi, d), (hi, c)]
                both([rows[r][k] for r, k in spot], coords=[f(r, k) for r, k in spot])
    edge = lambda rows: [rows[r][3] for r in levels[:levels.index(2) + 1]]     # up to the waist

    # ---- flanks: skirt to waist, round the wheel arches, then waist to belt ----
    rail = [F[2][3], *waist, R[2][3]]

    def at(z, h):
        """A point of the flank under the waist, which leans in a little towards the ground."""
        for p, q in zip(rail, rail[1:]):
            if p[2] >= z >= q[2]:
                x = p[0] + (q[0] - p[0]) * (p[2] - z) / (p[2] - q[2])
        return (x * (1 - .055 * max(0, (.62 - h) / .43) ** 1.6), h, z)

    def arch(z):
        r = S['arch']['radius']
        if lod == 0:
            a0 = math.asin((SKIRT - RAD) / r)
            n = 7
            spots = [(r * math.cos(a), RAD + r * math.sin(a)) for a in (a0 + (math.pi - 2 * a0) * i / n for i in range(n + 1))]
        elif lod == 1:
            spots = [(.35, SKIRT), (.3, .47), (.14, .65), (-.14, .65), (-.3, .47), (-.35, SKIRT)]
        else:
            spots = [(.29, SKIRT), (.13, 0), (-.13, 0), (-.29, SKIRT)]     # the wheel itself, as a block
        return [(z + d, h) for d, h in spots]
    cuts = [arch(FZ), arch(RZ)]
    foot = [[at(z, h) for z, h in (c if lod < 2 else (c[0], c[-1]))] for c in cuts]
    low = edge(F)[::-1][1:] + foot[0] + foot[1] + edge(R)[:-1]
    if lod == 0:    # in three parts, or slivers run the length of the car
        m = at(0, SKIRT)
        i, w = low.index(foot[0][-1]) + 1, rail.index(waist[2]) + 1
        both(low[:i] + [m] + rail[:w][::-1], side, out=(1, 0, 0))
        both([m] + low[i:] + rail[w - 1:][::-1], side, out=(1, 0, 0))
    else:
        both(low + rail[::-1], side, out=(1, 0, 0))
    top = [F[3][3], *belt, R[3][3]]
    if lod == 0:
        for i in range(len(rail) - 1):
            both([rail[i], rail[i + 1], top[i + 1], top[i]], side)
    else:
        both(rail + top[::-1], side)

    # ---- bonnet, boot lid and glass ----
    cowl, deck = T(S['cowl']), T(S['deck'])
    front, back = F[3], R[3]
    screens = (('windscreen', cowl, crown[0]), ('rearglass', deck, crown[-1]))
    if lod == 0:
        mid = T(S['bonnet']) + [belt[0]]
        rear = cowl + [belt[1]]
        for i in range(3):
            both([front[i], front[i + 1], mid[i + 1], mid[i]], bonnet)
            both([mid[i], mid[i + 1], rear[i + 1], rear[i]], bonnet)
            both([[*deck, belt[4]][i], [*deck, belt[4]][i + 1], back[i + 1], back[i]], boot)
    else:
        cowl, deck = [cowl[0], cowl[2]], [deck[0], deck[2]]
        if lod == 1:
            both([front[0], front[2], cowl[1], cowl[0]], bonnet)
            both([front[2], front[3], belt[0], cowl[1]], bonnet)
            both([deck[0], deck[1], back[2], back[0]], boot)
            both([deck[1], belt[2], back[3], back[2]], boot)
        else:
            both([front[0], front[3], belt[0], cowl[1], cowl[0]], bonnet)
            both([deck[0], deck[1], belt[1], back[3], back[0]], boot)
    for tile, base, head in screens:
        base = cowl if tile == 'windscreen' else deck
        both([head[0], head[1], *base[::-1]], pane(tile, base, head), out=(0, 1, .5 if tile == 'windscreen' else -.5))

    # ---- cabin ----
    for p, q in zip(crown, crown[1:]):
        for i in range(2):
            both([p[i], p[i + 1], q[i + 1], q[i]], roof, out=(i * .5, 1, 0))
    both([crown[0][1], crown[0][2], cowl[-1]], side, out=(.6, .6, .4))
    both([crown[-1][1], crown[-1][2], deck[-1]], side, out=(.6, .6, -.4))
    eaves = [r[2] for r in crown]
    first, last = belt.index(tuple(S['belt'][1])), -1
    if lod < 2:
        both([cowl[-1], *belt[first:last], *eaves[::-1]], side, out=(1, .4, 0))
        both([belt[last - 1], belt[last], deck[-1], eaves[-1]], side, out=(1, .4, 0))
    else:
        both([cowl[-1], *belt, deck[-1], *eaves[::-1]], side, out=(1, .4, 0))

    # ---- wheel wells and the underside ----
    under = lambda p: uv('under', (p[2] + 2.18) / 4.36, (p[0] + .85) / 1.7)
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
    else:
        pair = lambda p: [p, mirrored(p)]
        f, g = foot
        b.face([*nose, *pair(f[0])[::-1]], down, under)
        b.face([*pair(f[-1]), *pair(g[0])[::-1]], down, under)
        b.face([*tail, *pair(g[-1])[::-1]], down, under)
        for c, z, f in zip(cuts, (FZ, RZ), foot):
            if lod == 1:    # one dark tunnel from arch to arch
                for p, q in zip(f, f[1:]):
                    out = (0, RAD - (p[1] + q[1]) / 2, z - (p[2] + q[2]) / 2)
                    b.face([p, q, mirrored(q), mirrored(p)], out, coords=[dark(.5)] * 4)
            else:
                pts = [f[0], *[(f[0][0], h, d) for d, h in c[1:-1]], f[-1]]
                for p, q in zip(pts, pts[1:]):
                    out = (0, (p[1] + q[1]) / 2 - .3, (p[2] + q[2]) / 2 - z)
                    b.face([p, q, mirrored(q), mirrored(p)], out, coords=[dark(.2)] * 4)
                both(pts, disc(z), out=(1, 0, 0))
    return b


def disc(z0):
    return lambda p: uv('wheel', .5 + (p[2] - z0) / (2 * RAD), .5 - (p[1] - RAD) / (2 * RAD))


def wheel(name, lod, s, front):
    """Closed cylinder. At LOD1 the rear pair is one roller through the dark tunnel."""
    b = Part(f'{name}_LOD{lod}')
    n = 12 if lod == 0 else 7
    z0 = FZ if front else RZ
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
    b.face(A, (1 if roller else s, 0, 0), disc(z0))
    b.face(B, (-1 if roller else -s, 0, 0), disc(z0) if roller else lambda p: uv('dark', .5, .5))
    return b


def side_mirror(lod, s):
    """A painted shell with the glass behind, on a foot that runs to a hair off the door."""
    b = Part(f"Mirror_{'L' if s > 0 else 'R'}_LOD{lod}")
    at = lambda x, h, z: (s * x, h, z)
    face = lambda u, v: uv('mirror', u, v)
    # Glass outline, inner bottom first, and the smaller front of the shell.
    back = [at(.84, .955, .74), at(1.0, .965, .72), at(.995, 1.075, .72), at(.855, 1.075, .74)]
    nose = [at(.85, .975, .83), at(.965, .985, .8), at(.955, 1.055, .8), at(.865, 1.055, .83)]
    # The foot is the inner bottom of the shell drawn in to the door.
    foot = at(.785, .952, .8)
    if lod:
        tip = at(.91, 1.01, .835)
        b.face(back, (0, 0, -1), coords=[face(.05, .95), face(.45, .95), face(.45, .05), face(.05, .05)])
        for i in range(4):
            j = (i + 1) % 4
            tri = [back[i], back[j], tip]
            out = Vector([sum(p[k] for p in tri) / 3 for k in range(3)]) - Vector(at(.92, 1.015, .76))
            b.face(tri, out, coords=[face(.6, .3), face(.9, .3), face(.75, .5)])
        return b
    b.face(back, (0, 0, -1), coords=[face(.05, .95), face(.45, .95), face(.45, .05), face(.05, .05)])
    b.face(nose, (0, 0, 1), coords=[face(.6, .6), face(.9, .6), face(.9, .2), face(.6, .2)])
    outs = [(0, -1, 0), (s, 0, 0), (0, 1, 0)]
    for i in range(3):
        b.face([back[i], back[i + 1], nose[i + 1], nose[i]], outs[i],
               coords=[face(.6, .95)] * 4 if i == 0 else [face(.6, .6), face(.9, .6), face(.9, .2), face(.6, .2)])
    c = Vector(at(.84, .99, .79))
    ring = [back[0], back[3], nose[3], nose[0]]
    for i in range(4):
        tri = [ring[i], ring[(i + 1) % 4], foot]
        out = Vector([sum(p[k] for p in tri) / 3 for k in range(3)]) - c
        b.face(tri, out, coords=[face(.6, .95)] * 3)
    return b


# ---- material and assembly ----
# The atlas holds no paint, only what goes over it, so Blender shows a white car (see skin.py).
image = bpy.data.images.load(str(ROOT / '.cache' / 'sedan' / 'preview.png'))
material = bpy.data.materials.new('Sedan atlas')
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
        parts += [(side_mirror(lod, s), 'Body') for s in (1, -1)]
    if lod == 0:
        parts += [(wheel('Wheel_RL', 0, 1, False), 'Wheel_R'), (wheel('Wheel_RR', 0, -1, False), 'Wheel_R')]
    if lod == 1:
        parts += [(wheel('Wheel_R', 1, 0, False), 'Wheel_R')]
    collection = bpy.data.collections.new(f'sedan_LOD{lod}')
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
    points = [(v.co.x, v.co.z, RZ - v.co.y) for v in objects[0].data.vertices]
    span = [round(max(p[k] for p in points) - min(p[k] for p in points), 3) for k in range(3)]
    report[f'LOD{lod}'] = {'triangles': sum(tris.values()), 'parts': tris, 'body W H L': span}
    uvs[lod] = [[[round(c, 5) for c in o.data.uv_layers[0].data[i].uv] for i in p.loop_indices] for o in objects for p in o.data.polygons]
    export(objects, bones, f'sedan_LOD{lod}', ROOT / 'public' / 'vehicles' / f'sedan_LOD{lod}.glb', 'Sedan_Rig')
    if lod:
        # Shown one at a time; all three share the origin.
        bpy.data.collections[f'sedan_LOD{lod}'].hide_viewport = True
        bpy.data.collections[f'sedan_LOD{lod}'].hide_render = True
print(json.dumps(report, indent=1))
out = ROOT / '.cache' / 'sedan'
(out / 'report.json').write_text(json.dumps(report, indent=1))
(out / 'uvs.json').write_text(json.dumps(uvs))
# The repository is public: no folder of this computer may end up in the file.
data = Path(bpy.path.abspath(image.filepath_raw)).read_bytes()
image.filepath_raw = '//preview.png'
image.pack(data=data, data_len=len(data))
for screen in bpy.data.screens:
    for space in (s for area in screen.areas for s in area.spaces):
        if space.type == 'FILE_BROWSER' and space.params:
            # The first write clears the rest of the fixed-size field.
            space.params.directory = b'/' * 400
            space.params.directory = b'//'
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'sedan.blend'), compress=True)
