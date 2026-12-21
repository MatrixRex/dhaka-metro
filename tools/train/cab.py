"""MRT Line 6 driving room. Run only in a fresh Blender background process."""

from collections import defaultdict
from contextlib import contextmanager
from math import pi, sin, cos, radians, atan
from pathlib import Path
from tempfile import gettempdir
import json
import sys
import bpy
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
from mathutils.geometry import tessellate_polygon

root = Path(__file__).parent
sys.path.insert(0, str(root))
from contact import check
from nose_profile import EXIT_EDGES, GLASS_INSET, REVEAL, WINDSCREENS, front, pane_path, quarter_arc

if not bpy.app.background:
    raise RuntimeError("Use Blender --background --factory-startup")
bpy.ops.wm.read_factory_settings(use_empty=True)
maps = Path(gettempdir()) / "mrt6-cab-maps"
rects = json.loads((maps / "rects.json").read_text())
grey, dark, shell, tyre, slate = "41464b", "2b2f35", "e1e0d9", "1b1e22", "3a424c"
steel, bright, red = "b5b9be", "e2e2de", "c72424"
paint, rubber, metal, coat = "Enamel", "Grip", "Metal", "Plate"
collection = bpy.data.collections.new("MRT 6 | Driving room")
bpy.context.scene.collection.children.link(collection)


def surface(name):
    mat = bpy.data.materials.new("Cab" + name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = 0.83 if name == metal else 0.32 if name == coat else 0.0
    bsdf.inputs["Roughness"].default_value = 0.46

    def bitmap(key, index, data=False):
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(maps / (key + ".png")), check_existing=True)
        if data:
            tex.image.colorspace_settings.name = "Non-Color"
        tex.location = (-900, 320 - index * 360)
        return tex.outputs[0]

    if name in ("Print", "Dial"):
        src = bitmap("legends", 0)
    else:
        vc = nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Color"
        vc.location = (-650, 600)
        src = vc.outputs[0]
        if name not in ("LCD", "Light"):
            mix = nodes.new("ShaderNodeMixRGB")
            mix.blend_type = "MULTIPLY"
            mix.location = (-300, 320)
            mix.inputs[0].default_value = 1
            link(src, mix.inputs[1])
            link(bitmap(name, 0), mix.inputs[2])
            src = mix.outputs[0]
            link(bitmap(name + "-rough", 1, True), bsdf.inputs["Roughness"])
            normal = nodes.new("ShaderNodeNormalMap")
            normal.location = (-570, -390)
            link(bitmap(name + "-normal", 2, True), normal.inputs[1])
            link(normal.outputs[0], bsdf.inputs["Normal"])
    link(src, bsdf.inputs["Base Color"])
    if name in ("Dial", "Light"):
        link(src, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 0.65 if name == "Light" else 0.2
    return mat


# Local frames have +Z towards the observer, +Y up, as in the game.
frame = Matrix.Identity(4)
parts = defaultdict(list)
assembly = "Driving"
pivots = {}
repeats = {paint: 0.36, coat: 0.3, rubber: 0.19, metal: 0.38, "Vinyl": 0.84, "Cloth": 0.27}


@contextmanager
def local(x, y, z, rx=0, ry=0, rz=0, moving=None):
    global frame, assembly
    old = frame, assembly
    frame = frame @ Matrix.Translation((x, y, z))
    if moving:
        assembly = moving
        pivots[moving] = raised(frame.translation)
    for a, axis in [(ry, "Y"), (rx, "X"), (rz, "Z")]:
        if a:
            frame = frame @ Matrix.Rotation(radians(a), 4, axis)
    yield
    frame, assembly = old


# The driving position stands this far above its first layout, so the glare shield shows
# through the windscreen at the height it has in photos. Floor-standing parts stretch.
LIFT = 0.2
lifting = False


def raised(p):
    if lifting:
        p = p.copy()
        p.y += LIFT * min(1, max(0, (p.y - 1.15) / 0.3))
    return p


def face(points, c, mat=paint, uv=None):
    pts = [Vector(p) for p in points]
    if uv is None:
        # Project caps in their local plane. Side walls of sweeps are unrolled below.
        normal = (pts[1] - pts[0]).cross(pts[2] - pts[0])
        a = max(range(3), key=lambda i: abs(normal[i]))
        u, v = (a + 1) % 3, (a + 2) % 3
        r = repeats.get(mat, 1)
        uv = [(p[u] / r, p[v] / r) for p in pts]
    parts[assembly, mat].append(([raised(frame @ p) for p in pts], c, uv))


def ring(x, y, w, h, r):
    if not r:
        return [
            (x + w / 2, y + h / 2),
            (x - w / 2, y + h / 2),
            (x - w / 2, y - h / 2),
            (x + w / 2, y - h / 2),
        ]
    r = min(r, w * 0.499, h * 0.499)
    return [
        (x + i * (w / 2 - r) + r * cos(t), y + j * (h / 2 - r) + r * sin(t))
        for k, (i, j) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)])
        for t in [(k + n / 9) * pi / 2 for n in range(10)]
    ]


def circle(x, y, r):
    return [(x + r * cos(i * pi / 18), y + r * sin(i * pi / 18)) for i in range(36)]


def join(a, b, color, mat, loop=True):
    length = 0
    for i in range(len(a) if loop else len(a) - 1):
        k = (i + 1) % len(a)
        p, q, r, s = [Vector(v) for v in (a[i], a[k], b[k], b[i])]
        nxt = length + (q - p).length
        rep = repeats.get(mat, 1)
        uv = [
            (u / rep, v / rep)
            for u, v in [(length, 0), (nxt, 0), (nxt, (r - q).length), (length, (s - p).length)]
        ]
        face([p, q, r, s], color, mat, uv)
        length = nxt


def sweep(sections, color, mat=paint, caps=True):
    rings = [[(x, y, z) for x, y in loop] for z, loop in sections]
    for a, b in zip(rings, rings[1:]):
        join(a, b, color, mat)
    if caps:
        face(rings[0][::-1], color, mat)
        face(rings[-1], color, mat)


def block(x, y, z, w, h, d, c=dark, mat=paint, r=0, b=0):
    sections = [(-d / 2, 0), (d / 2, 0)]
    if b:
        sections = [(-d / 2, b), (-d / 2 + b, 0), (d / 2 - b, 0), (d / 2, b)]
    sweep(
        [(z + t, ring(x, y, w - 2 * k, h - 2 * k, max(0.0003, r - k) if r else 0)) for t, k in sections],
        c,
        mat,
    )


def turn(x, y, z, profile, c, mat=paint):
    sweep([(z + t, circle(x, y, r)) for t, r in profile], c, mat)


def stud(x, y, z, r, h, c=steel, mat=metal):
    turn(x, y, z, [(0, r), (h, r)], c, mat)


def pipe(path, r, c=steel, mat=metal, n=36):
    pts = [Vector(p) for p in path]
    dirs = [(q - p).normalized() for p, q in zip(pts, pts[1:])]
    u = dirs[0].orthogonal().normalized()
    prev = None
    for i, p in enumerate(pts):
        a, b = dirs[max(0, i - 1)], dirs[min(i, len(dirs) - 1)]
        axis = (a + b).normalized()
        v = axis.cross(u).normalized()
        u = v.cross(axis)
        section = [p + r * (u * cos(t) + v * sin(t)) for t in (j * 2 * pi / n for j in range(n))]
        if prev:
            join(prev, section, c, mat)
        else:
            face(section[::-1], c, mat)
        prev = section
    face(prev, c, mat)


def plate(outline, holes, z, color, mat=paint):
    loops = [[Vector((x, y, z)) for x, y in path] for path in [outline] + [p[::-1] for p in holes]]
    vertices = sum(loops, [])
    for tri in tessellate_polygon(loops):
        face([vertices[i] for i in tri], color, mat)


def rim(x, y, z, w, h, r, width, depth, c=dark, mat=rubber):
    outer = ring(x, y, w, h, r)
    inner = ring(x, y, w - 2 * width, h - 2 * width, max(r - width, 0.001) if r else 0)

    def loop(points, d):
        return [(a, b, z + d) for a, b in points]

    join(loop(outer, 0), loop(outer, depth), c, mat)
    join(loop(outer, depth), loop(inner, depth), c, mat)
    join(loop(inner, depth), loop(inner, 0), c, mat)


def print_on(key, x, y, z, w, h=None, lit=False, disk=False):
    live = type(key) is tuple
    u, v, a, b = key if live else rects[key]
    h = h or w * b / a
    W, H = (1536, 448) if live else (2048, 2048)
    points = circle(0, 0, 0.5) if disk else ring(0, 0, 1, 1, 0)
    if disk:
        join(
            [(x + i * w * 1.06, y + j * h * 1.06, z - 0.004) for i, j in points],
            [(x + i * w, y + j * h, z) for i, j in points],
            dark,
            rubber,
        )
    face(
        [(x + i * w, y + j * h, z) for i, j in points],
        "ffffff",
        "LCD" if live else "Dial" if lit else "Print",
        [((u + a * (i + 0.5)) / W, 1 - (v + b * (0.5 - j)) / H) for i, j in points],
    )


def lamp(i, x, y, z, r):
    print_on((i * 64 + 2, 386, 60, 60), x, y, z, r * 2, r * 2, disk=True)


def bolt(x, y, z):
    stud(x, y, z - 0.002, 0.0052, 0.004)
    block(x, y, z + 0.002, 0.007, 0.0014, 0.001, tyre)


# Sample the shell's parabolic lead-in every 20 mm. The vertical and inclined runs are straight.
exit_levels = [1.113] + [1.69 + i * 0.02 for i in range(17)] + [3.197]


# Pressed liner. The glazing already includes a 46 mm inner reveal.
def lining():
    block(0, 1.111, 1.23, 2.848, 0.032, 2.274, "737985", "Vinyl")
    block(0, 3.297, 1.398, 2.844, 0.092, 1.982, shell)
    block(-0.392, 1.617, 0.143, 1.940, 1.02, 0.094, "9a9da0")
    block(-0.393, 2.105, 0.254, 1.934, 0.061, 0.247, tyre, rubber)
    with local(0, 2.614, 0.21, rx=9.09):
        block(0.541, 0, 0, 0.078, 1.148, 0.082, "33383a", rubber, 0.018, 0.009)
        block(0.541, 0, 0.045, 0.043, 1.122, 0.016, grey, paint, 0.009)
        for s in [-1, 1]:
            # The outboard corner post leaves the full emergency leaf clear.
            grip = -1.29 if s < 0 else 1.345
            if s < 0:
                block(-1.311, 0, 0, 0.138, 1.15, 0.087, shell, paint, 0.022, 0.009)
                block(-1.254, 0, 0.043, 0.025, 1.132, 0.02, tyre, rubber, 0.008)
            for y in [-0.47, 0.47]:
                bolt(-1.305 if s < 0 else grip, y, 0.044 if s < 0 else 0.045)
            for y in [-0.33, 0.05]:
                if s < 0:
                    stud(grip, y, 0.035, 0.022, 0.058)
                else:
                    # Cant the brackets towards the aisle for 42 mm knuckle clearance.
                    stud(grip, y, 0.039, 0.019, 0.016)
                    pipe([(grip, y, 0.046), (1.306, y, 0.112)], 0.012, steel)
            x, z = (grip, 0.095) if s < 0 else (1.306, 0.112)
            pipe([(x, -0.35, z), (x, 0.07, z)], 0.014, bright)
    block(0, 3.232, 0.362, 2.733, 0.14, 0.18, shell, paint, 0.022, 0.013)
    for s in [-1, 1]:
        # Return at the nose corner sweeps back to the jamb beside the desk.
        # A raked return runs into the pillar without crossing the glazing or rubber.
        with local(0, 0, 0, rx=-90):
            loops = []
            if s > 0:
                # The corner return itself forms the post for the grab rail.
                stations = [(h, front(0, h)[2] + 0.088) for h in exit_levels + [3.274]]
            else:
                stations = [(1.113, 0.155), (2.09, 0.155), (3.274, 0.345)]
            for height, depth in stations:
                contour = [
                    (1.321, depth - 0.046),
                    (1.379, depth - 0.046),
                    (1.414, 0.499),
                    (1.371, 0.504),
                ]
                if s > 0:
                    contour.append((1.362, depth + 0.019))
                contour.append((1.321, depth + 0.019))
                loops.append((height, [(x * s, -z) for x, z in (contour[::-1] if s > 0 else contour)]))
            sweep(loops, shell)
        with local(1.407 * s, 0, 1.318, ry=-s * 90):
            # Side frame uses local x = sign * (z - 1.318).
            for q, w in [(-0.627, 0.512), (0.704, 0.665)]:
                block(s * q, 2.193, -0.008, w, 2.18, 0.087, shell)
            block(0, 3.233, -0.007, 0.852, 0.111, 0.091, shell)
            for j in [-1, 1]:
                block(0.38 * j, 2.15, 0.035, 0.045, 2.066, 0.027, steel, metal, 0, 0.004)
                block(0.35 * j, 2.15, 0.019, 0.024, 2.055, 0.023, tyre, rubber)
            plate(ring(0, 2.157, 0.695, 2.091, 0), [ring(0, 2.647, 0.4, 0.89, 0.05)], 0.006, steel, metal)
            rim(0, 2.647, -0.004, 0.448, 0.938, 0.075, 0.045, 0.025, tyre)
            rim(0, 2.647, 0.018, 0.448, 0.938, 0.075, 0.011, 0.011, bright, metal)
            block(0, 1.166, 0.005, 0.75, 0.074, 0.073, steel, metal)
            block(0, 1.339, 0.008, 0.63, 0.224, 0.011, "989a9c", metal)
            for j in range(8):
                block(0, 1.265 + j * 0.021, 0.014, 0.522, 0.005, 0.003, grey, metal)
            block(s * 0.244, 1.959, 0.018, 0.104, 0.153, 0.032, grey, metal, 0.014)
            stud(s * 0.244, 1.975, 0.032, 0.031, 0.042, bright)
            block(s * 0.175, 1.975, 0.078, 0.183, 0.031, 0.029, bright, metal, 0.012, 0.004)
            block(0, 2.081, 0.006, 0.261, 0.064, 0.0016, grey)
            print_on("CAB ACCESS", 0, 2.081, 0.007, 0.253)
            for v in [1.65, 2.42]:
                stud(s * 0.465, v, 0.034, 0.04, 0.05)
            pipe([(s * 0.465, 1.631, 0.082), (s * 0.465, 2.439, 0.082)], 0.017, bright)
            for j in [-1, 1]:
                block(j * 0.749, 1.171, 0.039, 0.686, 0.103, 0.024, steel, metal)
            with local(s * -0.665, 2.604, 0.043):
                block(0, 0, 0, 0.349, 0.465, 0.031, "52585b", metal, 0.009)
                block(0, 0, 0.017, 0.325, 0.441, 0.006, steel, metal)
                print_on("notice", 0, 0, 0.021, 0.302)
        # Shallow overhead locker, linear lamp and return grille.
        with local(s * 1.09, 3.222, 1.375, rx=90):
            block(0, 0, 0, 0.64, 1.883, 0.177, shell, paint, 0.05, 0.045)
            block(0, 0, 0.088, 0.183, 1.588, 0.025, steel, metal, 0.026)
            block(0, 0, 0.103, 0.129, 1.533, 0.014, "fff4dc", "Light", 0.024)
            block(-s * 0.257, 0, 0.087, 0.202, 0.985, 0.014, grey)
            for j in range(21):
                block(-s * 0.257, (j - 10) * 0.044, 0.096, 0.192, 0.028, 0.012, shell)
    for x, w in [(-0.35, 1.765), (0.946, 0.575)]:
        with local(x, 3.19, 0.42):
            block(0, 0, 0, w, 0.1, 0.107, grey, paint, 0.013, 0.008)
            pipe([(-w * 0.49, -0.042, 0.046), (w * 0.49, -0.042, 0.046)], 0.036, "636462", "Cloth")
            block(0, -0.081, 0.062, w * 0.966, 0.027, 0.027, tyre, rubber)
            block(0, -0.109, 0.062, 0.066, 0.054, 0.008, grey, rubber, 0.01)


def rear():
    with local(0, 0, 2.343, ry=180):
        block(0, 2.189, 0, 2.862, 2.193, 0.069, shell)
        for side in [-1, 1]:
            with local(-0.618, 2.128, side * 0.035, ry=0 if side == 1 else 180):
                block(0, 0, 0, 0.86, 2.043, 0.025, steel, metal, 0.029)
                block(0, 0, 0.013, 0.793, 1.994, 0.014, tyre, rubber, 0.015)
                block(0, 0, 0.019, 0.773, 1.977, 0.017, "c7ccce", metal, 0.01)
                block(0, 0.36, 0.03, 0.596, 0.872, 0.013, "29363d", paint, 0.072)
                rim(0, 0.36, 0.028, 0.643, 0.913, 0.093, 0.039, 0.023, tyre)
                print_on("restricted", 0, -0.266, 0.029, 0.41)
                block(0, -0.816, 0.028, 0.706, 0.211, 0.011, "a1a7a8", metal)
                for y in [-0.032, 0.271]:
                    stud(side * 0.342, y, 0.027, 0.025, 0.052)
                pipe([(side * 0.342, -0.046, 0.074), (side * 0.342, 0.285, 0.074)], 0.014, bright)
        for i, (x, w) in enumerate([(-1.217, 0.328), (0.189, 0.718), (0.93, 0.737)]):
            block(x, 2.168, 0.083, w, 2.097, 0.12, "909596", metal, 0, 0.011)
            for y, h in [(1.572, 0.765), (2.383, 0.826), (3.016, 0.398)]:
                block(x, y, 0.145, w - 0.027, h, 0.027, shell, paint, 0.014, 0.005)
                stud(x + w * 0.5 - 0.067, y, 0.156, 0.017, 0.009)
                block(x + w * 0.5 - 0.067, y, 0.165, 0.018, 0.004, 0.002, tyre)
            if i:
                for j in range(15):
                    block(x, 1.313 + j * 0.021, 0.16, w * 0.65, 0.01, 0.008, grey)
                block(x, 2.443, 0.162, 0.527, 0.465, 0.028, grey, paint, 0.021)
                print_on("PANEL A" if i == 1 else "PANEL B", x, 2.626, 0.177, 0.208)
                for k in range(3):
                    for j in range(7):
                        a, b = x + (j - 3) * 0.069, 2.293 + k * 0.112
                        block(a, b, 0.18, 0.058, 0.085, 0.019, "c8cac3", paint, 0, 0.003)
                        block(a, b, 0.195, 0.041, 0.039, 0.025, red if j == 0 else tyre)
                        block(a, b + 0.029, 0.19, 0.035, 0.007, 0.004, "259956")
                print_on("TRAIN CONTROL" if i == 1 else "AUXILIARY", x, 2.112, 0.16, 0.275)
        with local(1.167, 1.378, 0.255):
            block(0, 0.096, -0.096, 0.187, 0.522, 0.052, grey, metal)
            with local(0, 0, 0, rx=-90):
                turn(
                    0,
                    0,
                    -0.224,
                    [
                        (0, 0.072),
                        (0.018, 0.085),
                        (0.396, 0.085),
                        (0.425, 0.076),
                        (0.447, 0.052),
                        (0.451, 0.025),
                    ],
                    red,
                )
                for z in [-0.215, 0.122]:
                    stud(0, 0, z, 0.089, 0.032, tyre, rubber)
                stud(0, 0, 0.221, 0.027, 0.058)
            block(0, 0.274, 0, 0.172, 0.071, 0.04, tyre, paint, 0.011)
            block(-0.028, 0.314, 0, 0.125, 0.021, 0.027, red, paint, 0.009)
            pipe(
                [(0.023, 0.263, 0), (0.094, 0.253, 0), (0.106, 0.223, 0), (0.107, -0.092, 0)],
                0.012,
                tyre,
                rubber,
            )
            u, v, w, h = rects["fire"]
            for j in range(12):
                xy = [(j, 1), (j, 0), (j + 1, 0), (j + 1, 1)]
                face(
                    [
                        (
                            (0.084 if i in (0, 12) else 0.0854) * sin((i - 6) * 0.1),
                            -0.114 + 0.192 * k,
                            (0.084 if i in (0, 12) else 0.0854) * cos((i - 6) * 0.1),
                        )
                        for i, k in xy
                    ],
                    bright,
                    "Print",
                    [((u + w * i / 12) / 2048, 1 - (v + h * (1 - k)) / 2048) for i, k in xy],
                )


def seat():
    with local(-0.365, 0, 1.645):
        with local(0, 1.137, 0, rx=-90):
            block(0, 0, 0, 0.521, 0.494, 0.049, grey, metal, 0.029, 0.007)
            for i in [-1, 1]:
                for j in [-1, 1]:
                    stud(0.212 * i, 0.196 * j, 0.018, 0.018, 0.019)
            stud(0, 0, 0.016, 0.115, 0.369, bright)
            turn(0, 0, 0.055, [(i * 0.023, 0.139 if i % 2 else 0.116) for i in range(13)], tyre, rubber)
            for i in [-1, 1]:
                block(i * 0.135, 0, 0.354, 0.069, 0.481, 0.066, grey, metal, 0, 0.006)
            block(0, 0, 0.397, 0.486, 0.477, 0.07, tyre, rubber, 0.058, 0.012)
            # Shaped bucket with bolsters rising to either side of the woven insert.
            block(0, 0, 0.465, 0.533, 0.501, 0.112, "232e38", "Cloth", 0.093, 0.029)
            block(0, 0.012, 0.512, 0.395, 0.453, 0.052, "425366", "Cloth", 0.072, 0.018)
            for s in [-1, 1]:
                block(0.218 * s, 0, 0.518, 0.1, 0.422, 0.076, "2c3746", "Cloth", 0.049, 0.021)
        with local(0, 2.016, 0.282, rx=6):
            block(0, 0, 0, 0.497, 0.831, 0.13, tyre, rubber, 0.112, 0.032)
            block(0, 0, -0.063, 0.465, 0.791, 0.105, "303c4b", "Cloth", 0.105, 0.032)
            block(0, -0.03, -0.105, 0.337, 0.665, 0.058, "465769", "Cloth", 0.077, 0.022)
            for s in [-1, 1]:
                block(0.191 * s, -0.028, -0.093, 0.119, 0.702, 0.159, "293643", "Cloth", 0.057, 0.035)
                pipe([(s * 0.098, 0.376, 0), (s * 0.098, 0.512, 0)], 0.012)
            block(0, 0.511, -0.032, 0.359, 0.199, 0.146, "283442", "Cloth", 0.077, 0.035)
        for s in [-1, 1]:
            with local(0.286 * s, 1.715, 0.229, ry=s * 90):
                stud(0, 0, -0.089, 0.061, 0.112, grey)
                block(0, 0.073, 0, 0.081, 0.265, 0.049, grey, metal, 0.034, 0.008)
                stud(0, 0, 0.021, 0.044, 0.015, tyre, rubber)
                block(0.155 * s, 0.218, 0, 0.405, 0.069, 0.084, tyre, rubber, 0.033, 0.014)
        with local(0, 1.24, -0.841, rx=-64):
            block(0, 0, 0, 0.603, 0.391, 0.083, grey, metal, 0, 0.008)
            for j in range(11):
                block(0, (j - 5) * 0.029, 0.042, 0.512, 0.012, 0.008, tyre, rubber)


def legend(label, x, y):
    print_on(label, x, y, 0.0012, 0.078, 0.021)


def bezel(x, y, r):
    turn(x, y, -0.003, [(0, r), (0.009, r), (0.012, r - 0.003)], steel, metal)


def pilot(x, y, i, label):
    bezel(x, y, 0.017)
    lamp(i, x, y, 0.0118, 0.0135)
    legend(label, x, y - 0.031)


def door_button(x, y, i, label):
    block(x, y, 0.004, 0.08, 0.058, 0.012, "d0a12a" if i == 0 else "2c8a57", paint, 0.008, 0.002)
    block(x, y, 0.014, 0.062, 0.044, 0.016, tyre, rubber, 0.005, 0.002)
    print_on((i * 64 + 8, 392, 48, 48), x, y, 0.0226, 0.052, 0.035)
    for side in [-1, 1]:
        block(x + side * 0.043, y, 0.013, 0.007, 0.064, 0.03, slate, coat, 0.002)
    legend(label, x, y - 0.046)


def toggle(x, y, label):
    bezel(x, y, 0.022)
    stud(x, y, 0.008, 0.018, 0.01, tyre, rubber)
    block(x, y + 0.006, 0.03, 0.011, 0.016, 0.042, bright, metal, 0.004, 0.002)
    legend(label, x, y - 0.037)


def rotary(x, y, label):
    bezel(x, y, 0.024)
    stud(x, y, 0.008, 0.019, 0.017, tyre, rubber)
    block(x, y, 0.031, 0.011, 0.038, 0.014, tyre, rubber, 0.004, 0.002)
    block(x, y + 0.011, 0.0383, 0.003, 0.012, 0.0014, bright)
    legend(label, x, y - 0.037)


def button(x, y, label, colour):
    bezel(x, y, 0.022)
    turn(x, y, 0.008, [(0, 0.016), (0.012, 0.016), (0.016, 0.012)], colour, paint)
    legend(label, x, y - 0.037)


def handset():
    # Open cradle, two saddles and a single curved, tapered receiver shell.
    block(0, 0, 0.009, 0.113, 0.318, 0.024, tyre, rubber, 0.025, 0.006)
    for s in [-1, 1]:
        block(0, s * 0.112, 0.023, 0.126, 0.085, 0.031, grey, paint, 0.018, 0.005)
        for i in [-1, 1]:
            block(i * 0.055, s * 0.112, 0.043, 0.018, 0.079, 0.054, tyre, rubber, 0.008, 0.005)
    with local(0, 0, 0, rx=-90):
        stations = [
            (-0.152, 0.043, 0.028, 0.069),
            (-0.147, 0.065, 0.04, 0.069),
            (-0.129, 0.076, 0.044, 0.073),
            (-0.101, 0.07, 0.043, 0.084),
            (-0.077, 0.052, 0.039, 0.096),
            (-0.05, 0.043, 0.034, 0.104),
            (0, 0.041, 0.032, 0.11),
            (0.05, 0.045, 0.034, 0.104),
            (0.077, 0.055, 0.038, 0.096),
            (0.103, 0.073, 0.046, 0.084),
            (0.129, 0.082, 0.046, 0.074),
            (0.146, 0.068, 0.04, 0.07),
            (0.154, 0.041, 0.028, 0.069),
        ]
        sweep([(z, ring(0, -y, w, h, 0.013)) for z, w, h, y in stations], "252a30", rubber)
        for s in [-1, 1]:
            pipe([(s * w * 0.49, -y, z) for z, w, h, y in stations], 0.0017, "45494a", paint, 8)
    # PTT rocker on the thumb side, relief speaker slots on the back.
    block(-0.022, 0, 0.11, 0.011, 0.074, 0.019, grey, paint, 0.005, 0.002)
    for i in range(5):
        block(0, 0.115 + 0.005 * i, 0.105 - 0.0023 * i, 0.034, 0.0026, 0.005, tyre)
    for s in [-1, 1]:
        with local(0, s * 0.117, 0.072, rx=-s * 15):
            turn(
                0,
                0,
                0,
                [(-0.044, 0.032), (-0.04, 0.039), (-0.031, 0.043), (-0.013, 0.04), (0.008, 0.032)],
                dark,
            )
            stud(0, 0, -0.04, 0.044, 0.008, tyre, rubber)
    with local(0, -0.141, 0.067, rx=90):
        turn(0, 0, 0, [(0, 0.013), (0.02, 0.011), (0.044, 0.007)], tyre, rubber)
        for j in range(4):
            stud(0, 0, 0.019 + j * 0.006, 0.011 - j * 0.0007, 0.003, grey, rubber)
    # Coiled cord hangs below the cradle and returns to a jack on the same face.
    p0, p1, p2 = Vector((0, -0.215, 0.058)), Vector((0.07, -0.385, 0.05)), Vector((0.135, -0.215, 0.028))
    path = [(0, -0.181, 0.067), tuple(p0)]
    for i in range(1, 361):
        t = i / 360
        p = p0 * (1 - t) ** 2 + p1 * 2 * t * (1 - t) + p2 * t * t
        d = ((p1 - p0) * (1 - t) + (p2 - p1) * t).normalized()
        u = d.orthogonal().normalized() if abs(d.z) > 0.9 else d.cross(Vector((0, 0, 1))).normalized()
        w = d.cross(u)
        turns = t * 26 * 2 * pi
        path.append(tuple(p + 0.009 * min(1, 9 * t, 9 * (1 - t)) * (u * cos(turns) + w * sin(turns))))
    path.append((0.135, -0.2, 0.014))
    pipe(path, 0.0036, tyre, rubber, 8)
    stud(0.135, -0.2, -0.002, 0.02, 0.012, steel)
    stud(0.135, -0.2, 0.008, 0.011, 0.016, tyre, rubber)


# The 510px artwork spans 277mm. Its neutral mark is 8px below centre.
mark_scale = 0.215 / 510
# The grip stands above the plate, so it sits this far towards the driver to read as on its mark.
sight = 0.034
# Its travel is also longer than the plate's, by the grip height over the lip.
ratio = 0.84
lip = 0.32
master_angles = []


def gate():
    # An open casting. The top plate, rolled inner lip, bore and well share rings.
    outer = ring(0, 0, 0.242, 0.354, 0.029)
    crown = ring(0, 0, 0.224, 0.336, 0.02)
    throat = ring(0, 0, 0.053, 0.312, 0.010)
    edge = ring(0, 0, 0.063, 0.322, 0.015)
    sweep([(-0.004, outer), (0.048, outer), (0.057, crown)], tyre, rubber, False)
    plate(crown, [edge], 0.057, slate, coat)

    def loop(points, z):
        return [(x, y, z) for x, y in points]

    join(loop(edge, 0.057), loop(edge, 0.061), steel, metal)
    join(loop(edge, 0.061), loop(throat, 0.063), bright, metal)
    join(loop(throat, 0.063), loop(throat, 0.012), "131518", rubber)
    face(loop(throat, 0.012), "07090b", rubber)
    rim(0, 0, 0.052, 0.232, 0.345, 0.026, 0.009, 0.009, steel, metal)
    print_on("notches", 0.069, 8 * mark_scale, 0.058, 0.056, 0.215)
    for i in range(-8, 5):
        offset = mark_scale * i * (29 if i < 0 else 52)
        block(-0.054, -offset, 0.057, 0.028, 0.003, 0.003, grey, metal)
        # From spindle to top lip. Keep the whole angled stem inside the straight part of the slot.
        angle = atan((offset * ratio + sight) / lip)
        assert abs(offset * ratio + sight) + 0.014 / cos(angle) < 0.152
        master_angles.append(angle)


def deck():
    with local(-0.364, 1.803, 0.879, rx=-77):
        block(0, 0, -0.071, 1.634, 0.49, 0.132, dark, paint, 0.054, 0.012)
        block(0, 0, -0.009, 1.618, 0.479, 0.013, "292b30", paint, 0.041)
        for x, w in [(-0.539, 0.498), (0.057, 0.67), (0.592, 0.367)]:
            block(x, 0, -0.004, w, 0.433, 0.008, slate, coat, 0.012, 0.002)
            for i in [-1, 1]:
                for j in [-1, 1]:
                    bolt(x + i * (w * 0.5 - 0.019), j * 0.197, 0.001)
        for k, (i, label) in enumerate([(2, "INTERLOCK"), (3, "BRAKE"), (4, "ATP"), (5, "EB")]):
            pilot(-0.2 + 0.088 * k, 0.155, i, label)
        rim(-0.14, 0.04, -0.001, 0.222, 0.084, 0.012, 0.003, 0.003, steel, metal)
        door_button(-0.195, 0.042, 0, "DOOR OPEN")
        door_button(-0.085, 0.042, 1, "DOOR CLOSE")
        rotary(0.025, 0.042, "WIPER")
        button(0.105, 0.042, "WASH", "33567a")
        rotary(0.185, 0.042, "HEADLIGHT")
        toggle(0.265, 0.042, "CAB LIGHT")
        button(-0.2, -0.09, "RESET", "2f6fb0")
        toggle(-0.11, -0.09, "PA")
        button(-0.02, -0.09, "BELL", "d0a12a")
        button(0.07, -0.09, "CALL", "2c8a57")
        button(0.165, -0.09, "TEST", "c9ccc6")
        button(0.26, -0.09, "RADIO", "33567a")
        # Palm horn, alone on the right-hand plate and far from the emergency stop.
        turn(0.5, -0.06, -0.003, [(0, 0.058), (0.012, 0.058), (0.016, 0.052)], "e0b32c", paint)
        turn(0.5, -0.06, 0.012, [(0, 0.028), (0.014, 0.028), (0.018, 0.047), (0.034, 0.045), (0.043, 0.03)], tyre, rubber)
        print_on("HORN", 0.5, -0.138, 0.001, 0.09, 0.026)
        microphone()
        stud(0.316, 0.123, -0.004, 0.058, 0.013, "fcc12e", paint)
        stud(0.316, 0.123, 0.007, 0.026, 0.045, tyre, rubber)
        turn(0.316, 0.123, 0.046, [(0, 0.032), (0.009, 0.045), (0.031, 0.045), (0.038, 0.039)], red)
        print_on("EMERGENCY", 0.205, 0.128, 0.001, 0.094, 0.022)
        # Controller spindle in a slotted, radiused top casting.
        with local(-0.553, 0.034, 0):
            gate()
            # Rotation is applied around the local horizontal axle at runtime.
            with local(0, 0, 0.063 - lip, moving="Master"):
                block(0, 0, lip - 0.012, 0.03, 0.027, 0.1, steel, metal, 0, 0.004)
                # Rubber dust collar seated below the lip, travelling with the shaft.
                block(0, 0, lip - 0.034, 0.044, 0.05, 0.03, tyre, rubber, 0.01, 0.004)
                block(0, 0, lip + 0.034, 0.072, 0.056, 0.036, tyre, rubber, 0.018, 0.005)
                with local(0, 0, lip + 0.062, ry=90):
                    turn(
                        0,
                        0,
                        -0.098,
                        [
                            (0, 0.022),
                            (0.005, 0.029),
                            (0.018, 0.031),
                            (0.05, 0.028),
                            (0.146, 0.028),
                            (0.178, 0.031),
                            (0.191, 0.029),
                            (0.196, 0.022),
                        ],
                        "232326",
                        rubber,
                    )
                    for z in [-0.101, 0.096]:
                        stud(0, 0, z, 0.02, 0.005, bright)
                # Dead-man bar held up against the grip by the driver's fingers.
                block(0, -0.033, lip + 0.042, 0.12, 0.011, 0.014, steel, metal, 0.004)
                for a in [-0.052, 0.052]:
                    block(a, -0.022, lip + 0.046, 0.012, 0.024, 0.011, steel, metal)
        turn(
            -0.364,
            -0.071,
            -0.002,
            [(0, 0.037), (0.016, 0.037), (0.02, 0.034), (0.02, 0.028), (0.013, 0.028)],
            steel,
            metal,
        )
        stud(-0.364, -0.071, 0.009, 0.0275, 0.006, tyre, rubber)
        print_on("REV    N    FWD", -0.364, -0.128, 0.001, 0.12, 0.02)
        with local(-0.364, -0.071, 0.026, moving="Reverser"):
            stud(0, 0, -0.016, 0.022, 0.02, steel)
            turn(0, 0, 0.002, [(0, 0.017), (0.006, 0.017)], red)
            block(0, 0, 0.02, 0.014, 0.02, 0.028, steel, metal, 0.003)
            # Flat key bow with a moulded grip and a pointer towards the legend.
            block(0, 0, 0.044, 0.024, 0.078, 0.024, tyre, rubber, 0.01, 0.004)
            block(0, 0.047, 0.044, 0.012, 0.02, 0.012, bright, metal, 0.004)


def telephone():
    """Cab telephone on the angled panel: handset and coiled cord, display and keypad."""
    with local(-0.13, 0.022, 0.017):
        handset()
    print_on("CAB PHONE", 0.11, 0.166, 0.0152, 0.17, 0.034)
    block(0.11, 0.098, 0.018, 0.166, 0.074, 0.012, tyre, rubber, 0.008)
    print_on((1152, 385, 146, 62), 0.11, 0.098, 0.0245, 0.14, 0.06)
    keys = ["1", "2", "3", "CALL", "4", "5", "6", "CLR", "7", "8", "9", "▲", "*", "0", "#", "▼"]
    block(0.11, -0.022, 0.016, 0.196, 0.152, 0.008, tyre, rubber, 0.008)
    for n, key in enumerate(keys):
        a, b = 0.11 + (n % 4 - 1.5) * 0.045, 0.031 - 0.036 * (n // 4)
        block(a, b, 0.024, 0.038, 0.03, 0.012, "9ea29d", paint, 0.003)
        print_on("key " + key, a, b, 0.0305, 0.033, 0.027)
    for i in range(6):
        block(0.11, -0.128 - i * 0.012, 0.015, 0.13, 0.005, 0.004, tyre)


def microphone():
    """Deck-local: gooseneck announcement microphone with its talk key, beside the horn."""
    stud(0.69, -0.02, -0.004, 0.036, 0.018, tyre, rubber)
    pipe(
        [(0.69, -0.02, 0.008), (0.69, -0.02, 0.06), (0.688, -0.028, 0.1), (0.681, -0.048, 0.132),
         (0.672, -0.075, 0.15), (0.668, -0.092, 0.154)],
        0.0065,
        steel,
        metal,
        16,
    )
    with local(0.668, -0.092, 0.154, rx=80):
        turn(0, 0, -0.008, [(0, 0.008), (0.01, 0.018), (0.052, 0.019), (0.062, 0.012)], tyre, rubber)
        turn(0, 0, 0.006, [(0, 0.0195), (0.006, 0.0195)], bright, metal)
    button(0.69, -0.092, "MIC", "c72424")


def emergency_door():
    """A single pressed steel leaf referenced to the shell's fore-and-aft section."""
    left, right = EXIT_EDGES
    mid = (left + right) / 2
    skin = 0.110
    levels = exit_levels
    bottom, top = levels[0], levels[-1]

    def point(x, y, depth=skin):
        return (x, y, front(x, y)[2] + depth)

    def outline(expand):
        return pane_path(*WINDSCREENS[1], quarter_arc(0), GLASS_INSET, expand)

    # Unroll the profile for continuous brushed grain from threshold to header.
    lengths = {bottom: 0.0}
    for a, b in zip(levels, levels[1:]):
        lengths[b] = lengths[a] + (Vector(point(0, b)) - Vector(point(0, a))).length

    def sheet(path):
        uv = []
        for x, y in path:
            distance = lengths.get(y)
            if distance is None:
                distance = lengths[top] - (Vector(point(x, top)) - Vector(point(x, y))).length
            uv.append((x / repeats[metal], distance / repeats[metal]))
        face([point(x, y) for x, y in path], steel, metal, uv)

    def band(a, b):
        return [(left + 0.014, a), (right - 0.014, a), (right - 0.014, b), (left + 0.014, b)]

    for a, b in zip(levels, levels[1:-1]):
        sheet(band(a, b))
    # All of the window is on the constant-rake section. Cut it there so no
    # tessellation diagonal can bridge the curved section or split a corner.
    aperture = outline(0.039)
    loops = [[Vector((x, y, 0)) for x, y in path] for path in [band(levels[-2], top), aperture[::-1]]]
    flat = sum(loops, [])
    for tri in tessellate_polygon(loops):
        sheet([flat[i][:2] for i in tri])

    # Each ring uses exactly the pane samples, including the one large corner.
    # The last ring coincides with the rear edge of the exterior rubber return.
    last = [point(x, y) for x, y in aperture]
    for expansion, depth, colour, finish in [
        (0.039, skin + 0.009, tyre, rubber),
        (0.036, skin + 0.013, dark, rubber),
        (0.013, skin + 0.013, tyre, rubber),
        (0.011, skin + 0.016, steel, metal),
        (0.005, skin + 0.016, bright, metal),
        (0.000, skin + 0.011, steel, metal),
        (0.000, REVEAL, tyre, rubber),
    ]:
        row = [point(x, y, depth) for x, y in outline(expansion)]
        join(last, row, colour, finish)
        last = row

    # Roll both stiles back against the jamb seals. Use the exact same stations
    # as the leaf, so the seal also follows the transition to the inclined glass.
    for sign, edge in [(-1, left), (1, right)]:
        last = None
        for offset, depth, colour, finish in [
            (-0.014, skin, steel, metal), (-0.010, skin - 0.004, steel, metal),
            (-0.010, skin - 0.012, steel, metal), (-0.005, skin - 0.012, tyre, rubber),
            (0.000, skin + 0.003, tyre, rubber), (0.012, skin + 0.003, tyre, rubber),
            (0.012, 0.050, tyre, rubber),
        ]:
            row = [point(edge + sign * offset, y, depth) for y in levels[::-sign]]
            if last:
                join(last, row, colour, finish, False)
            last = row

    # The side-door kick plate and lever, seated on the lower skin and the
    # local tangent respectively. Outboard spindle clears the telephone hood.
    z = point(mid, bottom)[2]
    block(mid, 1.166, z, 0.744, 0.074, 0.073, steel, metal)
    block(mid, 1.339, z + 0.002, 0.63, 0.224, 0.011, "989a9c", metal)
    for j in range(8):
        block(mid, 1.265 + j * 0.021, z + 0.008, 0.522, 0.005, 0.003, grey, metal)
    with local(*point(mid, 2.076), rx=9.09):
        block(0.279, -0.049, 0.012, 0.094, 0.132, 0.032, grey, metal, 0.014)
        stud(0.279, 0, 0.026, 0.031, 0.042, bright)
        with local(0.279, 0, 0, rz=-5):
            block(-0.069, 0, 0.072, 0.183, 0.031, 0.029, bright, metal, 0.012, 0.004)
        block(0.02, -0.022, 0, 0.224, 0.051, 0.002, grey)
        print_on("EMERGENCY EXIT", 0.02, -0.022, 0.0016, 0.218)


def desk():
    block(-0.373, 1.54, 0.337, 1.766, 0.849, 0.333, "85888c", paint, 0.031, 0.012)
    for x, w in [(-1.039, 0.391), (0.285, 0.493)]:
        block(x, 1.412, 0.749, w, 0.6, 0.584, "a6a9a9", paint, 0.041, 0.016)
        block(x, 1.393, 1.035, w - 0.042, 0.534, 0.037, grey, paint, 0.021)
        block(x, 1.393, 1.052, w - 0.061, 0.519, 0.015, "b5b6b3", paint, 0.012)
        for j in range(9):
            block(x, 1.278 + j * 0.019, 1.06, w - 0.149, 0.008, 0.005, grey)
    # Close the return beside the left quadrant with a moulded shelf and document pocket.
    block(-1.276, 1.727, 0.662, 0.223, 0.149, 0.609, dark, paint, 0.026, 0.011)
    block(-1.292, 1.807, 0.666, 0.146, 0.043, 0.524, tyre, rubber, 0.016, 0.007)
    block(-1.292, 1.829, 0.666, 0.072, 0.014, 0.443, "0d1114", rubber)
    # Full-width padded edge; the knee space in front of it stays clear.
    block(-0.364, 1.688, 1.098, 1.602, 0.109, 0.082, tyre, rubber, 0.037, 0.019)
    with local(-0.365, 1.99, 0.549, rx=-28):
        block(0, 0, -0.115, 1.644, 0.39, 0.233, dark, paint, 0.047, 0.015)
        block(0, 0, -0.004, 1.61, 0.388, 0.018, "303237", paint, 0.029)
        for i in range(3):
            x = (i - 1) * 0.417
            block(x, 0, 0.004, 0.407, 0.333, 0.019, tyre, rubber, 0.014, 0.003)
            rim(x, 0, 0.012, 0.399, 0.324, 0.012, 0.014, 0.036, slate, coat)
            # Sloped lip from the recessed glass out to the bezel face.
            loops = [
                [(a, b, z) for a, b in ring(x, 0, w, h, r)]
                for w, h, r, z in [(0.35, 0.263, 0.002, 0.0135), (0.373, 0.298, 0.008, 0.048)]
            ]
            join(loops[1], loops[0], slate, coat)
            print_on((512 * i + 1, 1, 510, 382), x, 0, 0.015, 0.349, 0.262)
            print_on(["CCTV", "TCMS", "ATP"][i], x, -0.155, 0.049, 0.074, 0.012)
            for s in [-1, 1]:
                for j in [-1, 1]:
                    bolt(x + 0.189 * s, 0.153 * j, 0.048)
            lamp(4, x + 0.17, 0.154, 0.049, 0.004)
        for i in [-1, 1]:
            for k in range(15):
                block(0.702 * i, (k - 7) * 0.014, 0.005, 0.096, 0.006, 0.006, tyre)
        block(0, 0.19, -0.035, 1.644, 0.02, 0.15, tyre, rubber, 0.009, 0.003)
    block(-0.365, 2.118, 0.314, 1.654, 0.045, 0.365, dark, paint, 0.021, 0.008)
    # Angled instrument return. The front right emergency exit is kept clear above the sill.
    global lifting
    lifting = False
    with local(0.611, 1.98, 0.673, ry=-36):
        block(0, -0.492, -0.155, 0.489, 0.797, 0.278, "898e91", paint, 0.038, 0.012)
        with local(0, 0, 0, rx=-24):
            block(0, 0, -0.093, 0.52, 0.428, 0.214, dark, paint, 0.032, 0.011)
            block(0, 0.208, -0.06, 0.524, 0.024, 0.19, tyre, rubber, 0.01, 0.004)
            telephone()
    lifting = True
    deck()


lining()
emergency_door()
rear()
# Back of the glare shield, closing the gap under the raised desk as seen from outside.
block(-0.36, 2.215, 0.2, 1.75, 0.25, 0.09, tyre, rubber, 0.012)
lifting = True
seat()
desk()
lifting = False


# Deterministic short-ray occlusion for every finish, across material boundaries.
def xyz(p):
    return (p.x, -p.z, p.y)


def build():
    objects = []
    materials = {}
    for (part, mat), faces in parts.items():
        name = f"{part}_{mat}_LOD0"
        mesh = bpy.data.meshes.new(name)
        verts = {}
        indices = []
        for pts, c, uv in faces:
            indices.append([verts.setdefault(tuple(round(a, 6) for a in xyz(p)), len(verts)) for p in pts])
        mesh.from_pydata(list(verts), [], indices)
        if mesh.validate():
            raise ValueError("Degenerate surface in " + name)
        if mat not in materials:
            materials[mat] = surface(mat)
        mesh.materials.append(materials[mat])
        layer = mesh.uv_layers.new()
        colors = mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
        for poly, (_, c, uv) in zip(mesh.polygons, faces):
            rgb = tuple(int(c[i : i + 2], 16) / 255 for i in (0, 2, 4))
            for k, coord in zip(poly.loop_indices, uv):
                layer.data[k].uv = coord
                colors.data[k].color_srgb = (*rgb, 1)
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=radians(35))
        mesh.update()
        ob = bpy.data.objects.new(name, mesh)
        collection.objects.link(ob)
        objects.append(ob)
    check(objects, 0)
    points, polys = [], []
    for ob in objects:
        offset = len(points)
        points.extend(v.co.copy() for v in ob.data.vertices)
        polys.extend(tuple(i + offset for i in t.vertices) for t in ob.data.loop_triangles)
    tree = BVHTree.FromPolygons(points, polys, all_triangles=True)
    rays = [(cos(i * 2.4), sin(i * 2.4), 0.28 + (i % 6) * 0.28) for i in range(16)]
    for idx, ob in enumerate(objects):
        mesh = ob.data
        part, mat, _ = ob.name.split("_")
        attr = mesh.attributes.new("_TRAIN", "FLOAT_VECTOR", "POINT")
        for v in mesh.vertices:
            n = v.normal
            occlusion = 0
            if mat in repeats and n.length > 0.1:
                u = n.orthogonal().normalized()
                w = n.cross(u)
                origin = v.co + n * 0.001
                for x, y, z in rays:
                    d = tree.ray_cast(origin, (x * u + y * w + z * n).normalized(), 0.2)[3]
                    if d is not None:
                        occlusion += (1 - d / 0.2) / len(rays)
            attr.data[v.index].vector = (idx, 1 - 0.64 * occlusion, ((idx + 1) * 0.618034) % 1)
        colors = mesh.color_attributes["Color"]
        for loop in mesh.loops:
            k = loop.index
            ao = attr.data[loop.vertex_index].vector[1]
            colors.data[k].color = tuple(t * ao for t in colors.data[k].color[:3]) + (1,)
        if part == "Master":
            ob["notchAngles"] = master_angles
        if part in pivots:
            ob.location = xyz(pivots[part])
            mesh.transform(Matrix.Translation(-ob.location))
        print(ob.name, len(mesh.loop_triangles))
    print("Cab total", sum(len(o.data.loop_triangles) for o in objects), "triangles", len(objects), "draws")
    bpy.ops.export_scene.gltf(
        filepath=str(root.parent.parent / "public/train/cab.glb"),
        export_format="GLB",
        export_vertex_color="ACTIVE",
        export_attributes=True,
        export_extras=True,
        export_yup=True,
        export_normals=True,
        export_image_format="AUTO",
    )


build()
