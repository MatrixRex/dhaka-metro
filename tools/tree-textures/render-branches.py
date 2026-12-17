# Models real 3D twigs with individual leaves and renders each one to a transparent branch card.
#   blender -b --factory-startup -P tools/tree-textures/render-branches.py -- [species ...]
# Output: Docs/Features/trees/textures-baked/branch-<species>.png  (stem at bottom centre, growing up).
import bpy, math, os, random, sys
import numpy as np
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
RAW = os.path.join(ROOT, 'Docs', 'Features', 'trees', 'textures-raw')
OUT = os.path.join(ROOT, 'Docs', 'Features', 'trees', 'textures-baked')
os.makedirs(OUT, exist_ok=True)

# the card plane is x (across) / y (along the branch, stem at y=0); z is depth toward the camera
UP = Vector((0, 0, 1))


# ------------------------------------------------------------------ leaf image: unwarped from the photo
MANGO_LEAVES = [  # spine: petiole, middle, tip in source pixels (y down); half width
    ((338, 668), (284, 850), (262, 1100), 66),
    ((345, 196), (252, 320), (208, 536), 56),
    ((552, 505), (505, 660), (512, 850), 40),
]


def unwarp_mango():
    img = bpy.data.images.load(os.path.join(RAW, 'leaf-mango.png'))
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1]
    LW, LH = 128, 512
    strip = np.zeros((LH, LW * len(MANGO_LEAVES), 4), np.float32)
    t = np.linspace(0, 1, LH)[::-1]  # row 0 = tip
    wid = np.maximum(np.sin(np.pi * np.clip(t, 0, 1) ** 0.82).clip(0) ** 0.8, 0.03)
    for k, (a, m, b, hw) in enumerate(MANGO_LEAVES):
        a, m, b = np.array(a, float), np.array(m, float), np.array(b, float)
        c = 2 * m - (a + b) / 2
        u = 1 - t
        p = (u * u)[:, None] * a + (2 * u * t)[:, None] * c + (t * t)[:, None] * b
        d = (2 * u)[:, None] * (c - a) + (2 * t)[:, None] * (b - c)
        d /= np.linalg.norm(d, axis=1)[:, None]
        n = np.stack([-d[:, 1], d[:, 0]], 1)
        s = (np.arange(LW) - LW / 2 + 0.5) / (LW / 2 - 1)
        ratio = s[None, :] / wid[:, None]
        off = ratio * (hw * wid * 0.86)[:, None]
        qx = np.clip(np.rint(p[:, 0:1] + n[:, 0:1] * off), 0, w - 1).astype(int)
        qy = np.clip(np.rint(p[:, 1:2] + n[:, 1:2] * off), 0, h - 1).astype(int)
        col = px[qy, qx].copy()
        col[..., 3] = (np.abs(ratio) <= 1).astype(np.float32)
        # pale midrib
        rib = (np.abs(s)[None, :] < (0.055 * (1 - t) + 0.012)[:, None]) & (col[..., 3] > 0)
        col[rib, :3] = col[rib, :3] * 0.35 + np.array([0.42, 0.50, 0.20]) * 0.65
        strip[:, k * LW:(k + 1) * LW] = col
    out = bpy.data.images.new('leaves', strip.shape[1], LH, alpha=True)
    out.pixels = strip[::-1].ravel()
    out.pack()
    return out


# ------------------------------------------------------------------ materials (flat colour x AO, no lights)
def material(name, rgb=None, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    N, L = nt.nodes.new, nt.links.new
    out = N('ShaderNodeOutputMaterial')
    tint = N('ShaderNodeAttribute')
    tint.attribute_name = 'tint'
    mul = N('ShaderNodeVectorMath')
    mul.operation = 'MULTIPLY'
    alpha = None
    if image:
        tex = N('ShaderNodeTexImage')
        tex.image = image
        L(tex.outputs['Color'], mul.inputs[0])
        alpha = tex.outputs['Alpha']
    else:
        mul.inputs[0].default_value = rgb
    L(tint.outputs['Vector'], mul.inputs[1])
    ao = N('ShaderNodeAmbientOcclusion')
    ao.inputs['Distance'].default_value = 0.22
    shade = N('ShaderNodeMapRange')
    shade.inputs['To Min'].default_value = 0.38
    shade.inputs['To Max'].default_value = 1.12
    L(ao.outputs['AO'], shade.inputs['Value'])
    mul2 = N('ShaderNodeVectorMath')
    mul2.operation = 'SCALE'
    L(mul.outputs[0], mul2.inputs[0])
    L(shade.outputs['Result'], mul2.inputs['Scale'])
    em = N('ShaderNodeEmission')
    L(mul2.outputs[0], em.inputs['Color'])
    if alpha:
        tr = N('ShaderNodeBsdfTransparent')
        mix = N('ShaderNodeMixShader')
        cut = N('ShaderNodeMath')
        cut.operation = 'GREATER_THAN'
        cut.inputs[1].default_value = 0.5
        L(alpha, cut.inputs[0])
        L(cut.outputs[0], mix.inputs[0])
        L(tr.outputs[0], mix.inputs[1])
        L(em.outputs[0], mix.inputs[2])
        L(mix.outputs[0], out.inputs['Surface'])
    else:
        L(em.outputs[0], out.inputs['Surface'])
    return m


class Builder:
    """Collects all geometry of one material into a single mesh."""

    def __init__(self, mat):
        self.mat, self.v, self.f, self.uv, self.tint = mat, [], [], [], []

    def grid(self, rows, tint):
        """rows: list of rows of (position, (u, v))"""
        base = len(self.v)
        n = len(rows[0])
        for ri, row in enumerate(rows):
            for p, uv in row:
                self.v.append(p)
                self.uv.append(uv)
                self.tint.append(tint[ri] if isinstance(tint, list) else tint)
        for r in range(len(rows) - 1):
            for c in range(n - 1):
                a = base + r * n + c
                self.f.append((a, a + 1, a + n + 1, a + n))

    def build(self):
        me = bpy.data.meshes.new(self.mat.name)
        me.from_pydata(self.v, [], self.f)
        uvl = me.uv_layers.new()
        col = me.attributes.new('tint', 'FLOAT_VECTOR', 'POINT')
        for i, t in enumerate(self.tint):
            col.data[i].vector = t
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = self.uv[me.loops[li].vertex_index]
        me.materials.append(self.mat)
        bpy.context.scene.collection.objects.link(bpy.data.objects.new(self.mat.name, me))


# ------------------------------------------------------------------ geometry
def side_of(d):
    s = d.cross(UP)
    return s.normalized() if s.length > 1e-4 else Vector((1, 0, 0))


def tube(b, pts, r0, r1, tint=(1, 1, 1), sides=5):
    rows = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        s = side_of(d)
        t = s.cross(d)
        r = r0 + (r1 - r0) * i / max(1, len(pts) - 1)
        rows.append([(p + (s * math.cos(a) + t * math.sin(a)) * r, (0, 0)) for a in (k * math.tau / sides for k in range(sides + 1))])
    b.grid(rows, tint)


def path(R, start, direction, length, steps, wander, droop=0.0, flatten=0.0):
    pts = [start.copy()]
    d = direction.normalized()
    for i in range(steps):
        d += Vector((R.uniform(-wander, wander), R.uniform(-wander, wander), R.uniform(-wander, wander) * 0.6))
        d.y -= droop / steps
        d.z *= 1 - flatten
        d.normalize()
        pts.append(pts[-1] + d * (length / steps))
    return pts


def point_on(pts, t):
    f = t * (len(pts) - 1)
    i = min(int(f), len(pts) - 2)
    return pts[i].lerp(pts[i + 1], f - i), (pts[i + 1] - pts[i]).normalized()


def leaf(b, R, pos, direction, length, width, tint, variant):
    """a folded, bent mango leaf: 3 x 6 grid"""
    d = direction.normalized()
    s = side_of(d)
    s = Matrix.Rotation(R.uniform(-0.9, 0.9), 3, d) @ s  # roll, so some show edge-on
    n = s.cross(d).normalized()
    if n.z < 0:
        n.negate()
    sag = R.uniform(0.05, 0.3)
    fold = R.uniform(0.12, 0.3)
    n_var = len(MANGO_LEAVES)
    rows = []
    for i in range(7):
        t = i / 6
        c = pos + d * (length * t) - n * (sag * length * t * t)
        row = []
        for j, x in enumerate((-1, 0, 1)):
            p = c + s * (x * width / 2) + n * (abs(x) * fold * width * math.sin(math.pi * min(1, t * 0.9 + 0.05)))
            u = (variant + 0.5 + 0.5 * x * 0.99) / n_var
            row.append((p, (u, t)))
        rows.append(row)
    b.grid(rows, tint)


def leaflet(b, pos, direction, normal, length, width, tint, shade=True):
    d = direction.normalized()
    s = d.cross(normal).normalized()
    rows, tints = [], []
    # darker at the base, lighter and slightly warmer at the tip: gives each leaflet some body
    for (t, w), k in zip(((0.0, 0.12), (0.22, 0.85), (0.55, 1.0), (0.85, 0.75), (1.0, 0.18)), (0.7, 0.9, 1.0, 1.1, 1.2)):
        c = pos + d * (length * t)
        rows.append([(c - s * (w * width / 2), (0, 0)), (c, (0, 0)), (c + s * (w * width / 2), (0, 0))])
        tints.append((tint[0] * k * (1 + 0.05 * (k - 1) * 4), tint[1] * k, tint[2] * k * (1 - 0.03 * (k - 1) * 4)))
    b.grid(rows, tints if shade else tint)


def flower(b, R, pos, normal, size):
    """five petals fanned around a centre, slightly cupped; one cream banner petal"""
    n = normal.normalized()
    ref = Vector((0, 1, 0)) if abs(n.y) < 0.9 else Vector((1, 0, 0))
    base_a = R.uniform(0, math.tau)
    hue = R.uniform(0.0, 1.0)
    for i in range(5):
        a = base_a + i * math.tau / 5 + R.uniform(-0.12, 0.12)
        radial = Matrix.Rotation(a, 3, n) @ (ref - n * ref.dot(n)).normalized()
        d = (radial * math.cos(0.4) + n * math.sin(0.4)).normalized()
        banner = i == 0
        if banner:
            col = (0.95, 0.42 + 0.2 * hue, 0.16)
        else:
            k = R.uniform(0.85, 1.15)
            col = (0.82 * k, (0.035 + 0.04 * hue) * k, 0.02 * k)
        leaflet(b, pos, d, n.cross(d).cross(d).normalized() if False else n, size * R.uniform(0.85, 1.1), size * 0.7, col)


# ------------------------------------------------------------------ species
def tone(R, base=1.0, var=0.16, warm=0.0):
    k = base * (1 + R.uniform(-var, var))
    y = R.uniform(-0.12, 0.14) + warm
    return (k * (1 + y), k, k * (1 - y))


def branch_skeleton(R, wood, main_len, side_len, n_sides, wood_r):
    """stem, alternating side branches and twigs; returns twig polylines"""
    main = path(R, Vector((0, 0, 0)), Vector((0, 1, 0)), main_len, 8, 0.1)
    tube(wood, main, wood_r, wood_r * 0.3)
    twigs = [main[4:]]
    for i in range(n_sides):
        t = 0.16 + 0.76 * i / (n_sides - 1)
        p, d = point_on(main, t)
        sgn = -1 if i % 2 else 1
        ang = sgn * R.uniform(0.7, 1.15)
        sd = Matrix.Rotation(ang, 3, UP) @ d
        sd.z = R.uniform(-0.22, 0.28)
        ln = side_len * (1.0 - 0.45 * t) * R.uniform(0.8, 1.15)
        br = path(R, p, sd, ln, 6, 0.16, droop=-0.15)
        tube(wood, br, wood_r * 0.5, wood_r * 0.16)
        twigs.append(br)
        for j in range(3):
            tt = 0.25 + 0.27 * j
            q, qd = point_on(br, tt)
            td = Matrix.Rotation((-1 if j % 2 else 1) * R.uniform(0.6, 1.2), 3, UP) @ qd
            td.z = R.uniform(-0.3, 0.35)
            tw = path(R, q, td, ln * R.uniform(0.26, 0.42), 4, 0.22)
            tube(wood, tw, wood_r * 0.2, wood_r * 0.09, sides=4)
            twigs.append(tw)
    return twigs


def mango(R):
    wood = Builder(material('wood', rgb=(0.075, 0.05, 0.022)))
    young = Builder(material('leaf', image=unwarp_mango()))
    twigs = branch_skeleton(R, wood, 1.55, 0.82, 9, 0.022)
    for tw in twigs:
        end = tw[-1]
        d_end = (tw[-1] - tw[-2]).normalized()
        flush = R.random() < 0.1  # a new, lighter flush of leaves
        # whorl at the tip: long leaves radiating forward and outward
        count = R.randint(8, 11)
        for i in range(count):
            a = i * 2.39996 + R.uniform(-0.3, 0.3)
            s = side_of(d_end)
            radial = Matrix.Rotation(a, 3, d_end) @ s
            spread = R.uniform(0.55, 1.25)
            ld = d_end * math.cos(spread) + radial * math.sin(spread)
            ld.z *= 0.55
            ln = R.uniform(0.2, 0.3)
            col = tone(R, 1.75, 0.12, 0.12) if flush else tone(R, 1.0, 0.22)
            leaf(young, R, end - d_end * R.uniform(0, 0.07), ld, ln, ln * R.uniform(0.23, 0.29), col, R.randrange(3))
        # a few older leaves down the twig
        for i in range(R.randint(1, 3)):
            q, qd = point_on(tw, R.uniform(0.3, 0.85))
            sgn = -1 if i % 2 else 1
            ld = Matrix.Rotation(sgn * R.uniform(0.6, 1.1), 3, UP) @ qd
            ld.z = R.uniform(-0.35, 0.3)
            ln = R.uniform(0.19, 0.27)
            leaf(young, R, q, ld, ln, ln * 0.26, tone(R, 0.8, 0.18), R.randrange(3))
    wood.build()
    young.build()


def compound(R, green, leaflets_b, wood, o):
    """bipinnate leaves (krishnachura, rain tree) on every twig"""
    twigs = branch_skeleton(R, wood, o['main'], o['side'], 8, 0.02)
    for tw in twigs:
        for k in range(o['per_twig']):
            last = k == 0
            q, qd = point_on(tw, 1.0 if last else R.uniform(0.3, 0.92))
            ld = qd if last else Matrix.Rotation((-1 if k % 2 else 1) * R.uniform(0.6, 1.25), 3, UP) @ qd
            ld = Vector((ld.x, ld.y, R.uniform(-0.25, 0.3)))
            rach = path(R, q, ld, o['leaf'] * R.uniform(0.75, 1.15), 5, 0.1, droop=-0.1)
            tube(leaflets_b, rach, 0.0035, 0.0015, (green[0] * 1.5, green[1] * 1.3, green[2]), sides=3)
            roll = R.uniform(-0.7, 0.7)
            col = tone(R, 1.0, 0.24)
            col = (green[0] * col[0], green[1] * col[1], green[2] * col[2])
            for i in range(o['pinnae']):
                t = 0.14 + 0.86 * i / (o['pinnae'] - 1)
                p, pd = point_on(rach, t)
                # young growth toward the tip is paler and yellower, the base is older and darker
                yk = 0.86 + 0.4 * t
                ycol = (col[0] * yk * (1 + 0.25 * t), col[1] * yk, col[2] * yk * (1 - 0.15 * t))
                normal = Matrix.Rotation(roll, 3, pd) @ UP
                for sgn in (-1, 1):
                    pa = Matrix.Rotation(sgn * (1.05 - 0.35 * t), 3, normal) @ pd
                    pl = o['leaf'] * o['pinna'] * (1 - 0.45 * t)
                    for j in range(o['leaflets']):
                        v = (j + 0.6) / o['leaflets']
                        at = p + pa * (pl * v)
                        for s2 in (-1, 1):
                            fd = Matrix.Rotation(s2 * 1.2, 3, normal) @ pa
                            tc = (ycol[0] * R.uniform(0.8, 1.2), ycol[1] * R.uniform(0.8, 1.2), ycol[2] * R.uniform(0.85, 1.15))
                            leaflet(leaflets_b, at, fd, normal, o['len'] * (1 - 0.25 * v), o['wid'], tc)
    if o.get('flowers'):
        for tw in twigs:
            if R.random() > o['flowers']:
                continue
            q, qd = point_on(tw, R.uniform(0.7, 1.0))
            for _ in range(R.randint(5, 9)):
                c = q + Vector((R.uniform(-1, 1), R.uniform(-1, 1), 0)) * 0.1 + Vector((0, 0, R.uniform(0.03, 0.12)))
                nrm = Vector((R.uniform(-0.45, 0.45), R.uniform(-0.2, 0.5), 1.0))
                flower(leaflets_b, R, c, nrm, o['fsize'])


def lance(b, R, pos, direction, normal, length, width, tint):
    """a long pointed leaf with a wavy margin and a slight sideways curve (debdaru)"""
    d = direction.normalized()
    s = d.cross(normal).normalized()
    bend = R.uniform(-0.18, 0.18) * length
    ph = R.uniform(0, 6.28)
    prof = ((0.0, 0.05), (0.1, 0.5), (0.28, 0.85), (0.48, 1.0), (0.68, 0.82), (0.86, 0.45), (1.0, 0.0))
    rows, tints = [], []
    for t, w in prof:
        c = pos + d * (length * t) + s * (bend * t * t)
        wave = math.sin(t * 13 + ph) * 0.045 * width
        k = 0.62 + 0.62 * t
        tn = (tint[0] * k * (1 + 0.5 * max(0, t - 0.6)), tint[1] * k, tint[2] * k)
        rows.append([(c - s * (w * width / 2) + normal * wave, (0, 0)), (c, (0, 0)), (c + s * (w * width / 2) - normal * wave, (0, 0))])
        tints.append(tn)
    b.grid(rows, tints)


def debdaru(R):
    wood = Builder(material('wood', rgb=(0.06, 0.045, 0.03)))
    lf = Builder(material('lance', rgb=(1, 1, 1)))
    twigs = branch_skeleton(R, wood, 1.5, 0.75, 8, 0.02)
    for tw in twigs:
        n = len(tw) - 1
        count = max(6, int(14 * (len(tw) / 8)) + 4)
        for i in range(count):
            t = 0.12 + 0.88 * i / max(1, count - 1)
            q, qd = point_on(tw, t)
            sgn = -1 if i % 2 else 1
            ang = sgn * R.uniform(0.35, 0.95)
            ld = Matrix.Rotation(ang, 3, UP) @ qd
            ld = Vector((ld.x, ld.y, R.uniform(-0.3, 0.3)))
            nrm = Vector((R.uniform(-0.25, 0.25), R.uniform(-0.25, 0.25), 1.0)).normalized()
            young = t > 0.8 and R.random() < 0.55
            base = (0.2, 0.4, 0.06) if young else (0.045, 0.16, 0.04)
            k = 1 + R.uniform(-0.25, 0.3)
            ln = R.uniform(0.2, 0.3) * (1.1 - 0.35 * (1 - t))
            lance(lf, R, q, ld, nrm, ln, ln * R.uniform(0.17, 0.23), (base[0] * k, base[1] * k, base[2] * k))
        # terminal leaf
        e = tw[-1]
        de = (tw[-1] - tw[-2]).normalized()
        lance(lf, R, e, Vector((de.x, de.y, 0.1)), Vector((0, 0, 1)), 0.26, 0.05, (0.2, 0.4, 0.06))
    wood.build()
    lf.build()


def fine(R, o, rgb, wood_rgb):
    wood = Builder(material('wood', rgb=wood_rgb))
    lf = Builder(material('leaflet', rgb=(1, 1, 1)))
    compound(R, rgb, lf, wood, o)
    wood.build()
    lf.build()


SPECIES = {
    'mango': (7, mango),
    'krishnachura': (11, lambda R: fine(R, dict(main=1.5, side=0.8, per_twig=3, leaf=0.34, pinnae=9, pinna=0.3, leaflets=8, len=0.026, wid=0.0105, flowers=0.95, fsize=0.085),
                                        (0.105, 0.25, 0.018), (0.09, 0.062, 0.03))),
    'debdaru': (31, debdaru),
    # the same twigs and leaves as krishnachura, without flowers: fills the inside of the crown
    'krishnachura-green': (11, lambda R: fine(R, dict(main=1.5, side=0.8, per_twig=3, leaf=0.34, pinnae=9, pinna=0.3, leaflets=8, len=0.026, wid=0.0105, flowers=0.0, fsize=0.062),
                                              (0.105, 0.25, 0.018), (0.09, 0.062, 0.03))),
    'raintree': (23, lambda R: fine(R, dict(main=1.5, side=0.8, per_twig=3, leaf=0.3, pinnae=5, pinna=0.4, leaflets=5, len=0.052, wid=0.027),
                                    (0.05, 0.15, 0.016), (0.07, 0.052, 0.03))),
}


def render(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    seed, fn = SPECIES[name]
    fn(random.Random(seed))
    sc = bpy.context.scene
    lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
    for o in sc.objects:
        for v in o.data.vertices:
            for i in range(3):
                lo[i], hi[i] = min(lo[i], v.co[i]), max(hi[i], v.co[i])
    size = max(hi.y - 0.0, 2 * max(-lo.x, hi.x)) * 1.01
    cam = bpy.data.cameras.new('c')
    cam.type = 'ORTHO'
    cam.ortho_scale = size
    cam.clip_end = 50
    co = bpy.data.objects.new('c', cam)
    co.location = (0, size / 2 - 0.004, 10)  # stem sits on the bottom edge, centred
    sc.collection.objects.link(co)
    sc.camera = co
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 24
    sc.cycles.use_denoising = False
    sc.cycles.transparent_max_bounces = 64
    sc.render.resolution_x = sc.render.resolution_y = 1024
    sc.render.film_transparent = True
    sc.view_settings.view_transform = 'Standard'
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.filepath = os.path.join(OUT, f'branch-{name}.png')
    bpy.ops.render.render(write_still=True)
    print('rendered', name, 'size', round(size, 2))


# painted by hand, so a plain run does not overwrite them (name them explicitly to re-render)
HAND_MADE = {'krishnachura', 'krishnachura-green'}
for name in (sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv and sys.argv[sys.argv.index('--') + 1:] else [n for n in SPECIES if n not in HAND_MADE]):
    render(name)
