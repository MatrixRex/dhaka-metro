"""Build the MRT Line 6 exterior in Blender 5.2 (background, factory startup).
Coordinates below are game metres (x right, y up, z towards the tail).
"""

import bpy
import sys
from math import sin, cos, pi, radians
from mathutils import Vector
from mathutils.geometry import tessellate_polygon
from collections import defaultdict
from pathlib import Path

root = Path(__file__).parent
sys.path.insert(0, str(root))
from contact import check
from nose_profile import EXIT_EDGES, GLASS_INSET, REVEAL, WINDSCREENS, front, pane_path, quarter_arc

if not bpy.app.background:
    raise RuntimeError("Use a fresh background process")
bpy.ops.wm.read_factory_settings(use_empty=True)
collection = bpy.data.collections.new("MRT 6 | R3 • rolling stock")
bpy.context.scene.collection.children.link(collection)
green, white, red = "006b52", "f9faf7", "c0001a"
steel, trim, iron, black = "bab9bb", "afb3b4", "474a4e", "11151b"
rubber = "232b30"
materials = {}


def material(name, metal, rough, texture=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes = m.node_tree.nodes
    links = m.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = rough
    color = nodes.new("ShaderNodeVertexColor")
    color.layer_name = "Color"
    color.location = (-650, 300)
    source = color.outputs[0]
    if texture:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(root / texture), check_existing=True)
        tex.location = (-620, -30)
        source = tex.outputs[0]
        if name in ("Stainless", "Plant"):
            mul = nodes.new("ShaderNodeMixRGB")
            mul.blend_type = "MULTIPLY"
            mul.inputs[0].default_value = 1
            mul.location = (-300, 250)
            links.new(color.outputs[0], mul.inputs[1])
            links.new(source, mul.inputs[2])
            source = mul.outputs[0]
            if name == "Stainless":
                grain = nodes.new("ShaderNodeTexImage")
                grain.location = (-610, -400)
                grain.image = bpy.data.images.load(str(root / "roughness.png"))
                grain.image.colorspace_settings.name = "Non-Color"
                links.new(grain.outputs[0], shader.inputs["Roughness"])
            roll = nodes.new("ShaderNodeTexImage")
            roll.location = (-940, -720)
            roll.image = bpy.data.images.load(
                str(root / ("rolled.png" if name == "Stainless" else "equipment-normal.png"))
            )
            roll.image.colorspace_settings.name = "Non-Color"
            bump = nodes.new("ShaderNodeNormalMap")
            bump.location = (-300, -590)
            links.new(roll.outputs[0], bump.inputs[1])
            links.new(bump.outputs[0], shader.inputs["Normal"])
        else:
            links.new(tex.outputs[1], shader.inputs["Alpha"])
    if name == "Glazing":
        shader.inputs["Alpha"].default_value = 0.29
    links.new(source, shader.inputs["Base Color"])
    materials[name] = m


material("Stainless", 0.79, 0.34, "brushed.png")
material("Enamel", 0.035, 0.30)
material("Plant", 0.23, 0.52, "equipment.png")
material("RunningGear", 0.32, 0.61)
material("Glazing", 0.15, 0.12)
material("Graphics", 0.06, 0.43, "markings.png")
material("Number", 0.06, 0.43, "markings.png")
material("LED", 0, 0.6, "markings.png")
material("Rubber", 0, 0.92)
material("Lamp", 0, 0.22)
material("Destination", 0, 0.6, "markings.png")


def xyz(p):
    return (p[0], -p[2], p[1])


def face(points, c, normal=None, mat=None, uv=None):
    pts = [Vector(p) for p in points]
    if not uv:
        pts = [p for i, p in enumerate(pts) if (p - pts[i - 1]).length > 1e-6]
    if len(pts) < 3:
        return
    n = (pts[1] - pts[0]).cross(pts[2] - pts[0])
    if n.length < 1e-10:
        return
    axis = max(range(3), key=lambda i: abs(n[i]))
    if not uv and (mat or finish) == "Plant" and part == "Chassis" and pts[0].y < 1:
        # Project each bogie onto a separate four metre patch without crossing atlas edges.
        center = 3.25 if pts[0].z < 10 else 16.75
        uv = [
            (0.743 + 0.112 * (p.z - center), 0.018 + p.y * 0.218)
            if axis == 0
            else (0.743 + 0.112 * (p.z - center), 0.125 + p.x * 0.078)
            if axis == 1
            else (0.743 + p.x * 0.145, 0.018 + p.y * 0.218)
            for p in pts
        ]
    if not uv and (mat or finish) == "Plant":
        # A clean region of the relief atlas. Both axes share one metric scale.
        a, b = [(2, 1), (0, 2), (0, 1)][axis]
        lo = [min(p[i] for p in pts) for i in (a, b)]
        hi = [max(p[i] for p in pts) for i in (a, b)]
        if hi[0] - lo[0] < hi[1] - lo[1]:
            a, b, lo, hi = b, a, lo[::-1], hi[::-1]
        k = min(0.19, 0.46 / max(hi[0] - lo[0], 1e-6), 0.23 / max(hi[1] - lo[1], 1e-6))
        uv = [
            (0.75 + (p[a] - (lo[0] + hi[0]) / 2) * k, 0.126 + (p[b] - (lo[1] + hi[1]) / 2) * k) for p in pts
        ]
    if not uv:
        uv = [[(p.z, p.y), (p.z, p.x), (p.x, p.y)][axis] for p in pts]
    flank = (mat or finish) == "Enamel" and axis == 0 and all(abs(p.x) > 1.4 for p in pts)
    if not flank and (mat or finish) == "Enamel":
        uv = [(0.02, 0.9)] * len(pts)
    if (mat or finish) == "Stainless" or flank:
        wall = part in ["Cab", "Trailer"] and axis == 0 and all(abs(abs(p.x) - 1.475) < 1e-6 for p in pts)
        uv = [(u / 1.125, (v - 0.8 + (0 if wall else 3)) / 6) for u, v in uv]
    if normal and n.dot(Vector(normal)) < 0:
        pts.reverse()
        uv = uv[::-1]
    batches[part, mat or finish].append(([xyz(p) for p in pts], c, uv))


def strip(a, b, c, normal=None, mat=None, loop=False):
    for i in range(0 if loop else 1, len(a)):
        face([a[i - 1], a[i], b[i], b[i - 1]], c, normal, mat)


def box(x, y, z, w, h, l, c, mat=None):
    # Radiused cast housings; short edges keep their manufactured square profile.
    if part != "Chassis" and lod == 0 and min(w, h, l) > 0.115 and (mat or finish) == "RunningGear":
        r = min(0.047, w * 0.18, h * 0.18)
        profile = rounded(x, y, w, h, r)
        a, b = [[(u, v, z + d * l / 2) for u, v in profile] for d in [-1, 1]]
        strip(a, b, c, mat=mat, loop=True)
        face(a[::-1], c, mat=mat)
        face(b, c, mat=mat)
        return
    p = [
        (x + i * w / 2, y + j * h / 2, z + k * l / 2)
        for k in (-1, 1)
        for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    ]
    for ids in [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
        face([p[i] for i in ids], c, None, mat)


def rod(a, b, r, c, n=None, mat=None, caps=True):
    axis = (Vector(b) - Vector(a)).normalized()
    u = axis.orthogonal().normalized() * r
    v = axis.cross(u)
    n = n or [36, 18, 18][lod]
    rings = [
        [Vector(p) + u * cos(i * 2 * pi / n) + v * sin(i * 2 * pi / n) for i in range(n)] for p in (a, b)
    ]
    strip(*rings, c, mat=mat, loop=True)
    if caps:
        face(rings[0][::-1], c, mat=mat)
        face(rings[1], c, mat=mat)


def rounded(x, y, w, h, r):
    if not r:
        return [(x + i * w / 2, y + j * h / 2) for i, j in [(1, 1), (-1, 1), (-1, -1), (1, -1)]]
    n = [9, 5, 5][lod]
    return [
        (x + i * (w / 2 - r) + r * cos(a), y + j * (h / 2 - r) + r * sin(a))
        for k, (i, j) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)])
        for a in [(k + t / n) * pi / 2 for t in range(n + 1)]
    ]


def plate(outline, holes, project, normal, c, mat=None):
    loops = [[Vector((x, y, 0)) for x, y in path] for path in [outline] + [p[::-1] for p in holes]]
    flat = sum(loops, [])
    for tri in tessellate_polygon(loops):
        face([project(*flat[i][:2]) for i in tri], c, normal, mat)


def decal(project, x, y, w, h, rect, normal, mat="Graphics"):
    u, v, a, b = rect
    coords = [(0, 0), (1, 0), (1, 1), (0, 1)]
    face(
        [project(x + (i - 0.5) * w, y + (j - 0.5) * h) for i, j in coords],
        "ffffff",
        normal,
        mat,
        [
            (
                (u + ((1 - i) if normal[2] < 0 or normal[0] > 0 else i) * a) / 2048,
                1 - (v + (1 - j) * b) / 1536,
            )
            for i, j in coords
        ],
    )


# The side is rolled from the cantrail over the roof, then cut for the apertures.
W, SEAM, SILL, WAIST, RAIL, TOP = 1.475, 0.874, 0.905, 3.297, 3.48, 3.805
# Car bodies end 0.40 m short of the 20 m pitch at each coupled end, so the bellows spans
# 0.80 m between body ends (src/gangways.ts GAP, tools/train/saloon.py BODY_END). The end door,
# its glass and the vestibule-side panel are in saloon.glb.
BODY_END = 0.40
centres = (3.25, 7.75, 12.25, 16.75)
# Side windows. An open leaf (0.382 m off the door centre, 0.745 m wide, sliding 0.751 m in
# src/train.ts setDoors) reaches 1.5055 m from the door centre; the saloon's window frame
# (tools/train/saloon.py) stands 0.025 m proud of the opening. Every window stops 1.565 m from
# a door centre, so the open leaf ends behind 3.5 cm of solid wall. The three windows between
# doors stay equal; the end windows keep their outer edge. Keep in step with saloon.py WINDOWS.
WINDOWS = [(1.204, 0.962), (5.5, 1.37), (10.0, 1.37), (14.5, 1.37), (18.796, 0.962)]
badge = (6, 15, 500, 460)
ahead = (0, 0, -1)
gear = "RunningGear"


def side(sign, depth):
    return lambda z, y: (sign * depth, y, z)


def recess(s, rings):
    # CCW in the z,y plane faces -X. Each successive ring moves into the opening.
    for (a, x, c, mat), (b, u, *_) in zip(rings, rings[1:]):
        A = [side(s, x)(*p) for p in a]
        B = [side(s, u)(*p) for p in b]
        if s > 0:
            A, B = B, A
        strip(A, B, c, mat=mat, loop=True)


def window(s, z, y, w, h, r, depth, leaf=False):
    norm = (s, 0, 0)

    def loop(d):
        return rounded(z, y, w - 2 * d, h - 2 * d, r - d)

    outer = loop(0)
    line = 0.034 if leaf else 0.029
    pane = loop(line)
    if lod == 2:
        plate(outer, [], side(s, depth), norm, "29383d", "Enamel")
        return outer
    rings = [(outer, depth, trim, None)]
    if lod == 0:
        rings.extend([(loop(0.014), depth + 0.005, "f7f8fa", None)])
    rings.extend(
        [
            (loop(line - 0.008), depth - 0.004, rubber, gear),
            (pane, depth - 0.016, iron, gear),
            (pane, depth - (0.023 if leaf else 0.061), steel, None),
        ]
    )
    recess(s, rings)
    plate(pane, [], side(s, depth - 0.016), norm, "263b42", "Glazing")
    return outer


def crown(x):
    return 0.057 * (1 - (x / 1.183) ** 2)


def chord(s, h, z, amount=1):
    # Eight stations across the shallow crown meet the two rolled shoulders.
    return [(x, h + amount * crown(x / s), z) for x in (s * 1.183 * i / 4 for i in range(-4, 5))]


def roof(s, a, z):
    return (s * (1.183 + 0.292 * cos(a)), RAIL + (TOP - RAIL) * sin(a), z)


def arc():
    return quarter_arc(lod)


def sides(cab):
    global finish
    finish = "Stainless"
    start, end = (SEAM if cab else BODY_END), 20 - BODY_END
    mid = (start + end) / 2
    for s in [-1, 1]:
        norm = (s, 0, 0)

        def at(x):
            return side(s, x)

        holes = []
        for z, w in WINDOWS:
            if cab and z < 2:
                continue
            holes.append(window(s, z, 2.547, w, 1.075, 0.138, W))
        for z in centres:
            outer = rounded(z, 2.153, 1.568, 2.215, 0.042)
            inner = rounded(z, 2.151, 1.464, 2.102, 0.1)
            holes.append(outer)
            rings = [(outer, W, "c8cccd", None)]
            if not lod:
                rings.extend(
                    [
                        (rounded(z, 2.153, 1.552, 2.199, 0.038), 1.481, "fafafa", None),
                        (rounded(z, 2.151, 1.49, 2.128, 0.09), 1.482, trim, None),
                    ]
                )
            rings += [(inner, 1.466, iron, gear), (inner, 1.451, rubber, gear)]
            recess(s, rings)
            box(1.443 * s, 1.095, z, 0.123, 0.028, 1.525, trim)
            box(1.442 * s, 3.212, z, 0.076, 0.019, 1.522, rubber, gear)
        if cab:
            z = 1.318
            frame = rounded(z, 2.153, 0.85, 2.21, 0.035)
            inside = rounded(z, 2.153, 0.726, 2.088, 0.01)
            holes.append(frame)
            recess(
                s, [(frame, W, "ffffff", None), (inside, 1.483, iron, None), (inside, 1.427, black, gear)]
            )
            glass = window(s, z, 2.647, 0.421, 0.911, 0.061, 1.434, True)
            plate(inside, [glass], at(1.434), norm, "c3c1bb")
            if lod < 2:
                plate(inside, [glass], at(1.411), (-s, 0, 0), trim)
                for d in [-1, 1]:
                    q = z + d * 0.345
                    box(s * 1.428, 2.157, q, 0.039, 2.117, 0.034, rubber, gear)
                    if lod == 0:
                        rod((s * 1.507, 1.235, q), (s * 1.507, 2.556, q), 0.013, "fafafa")
                        for h in (1.247, 2.54):
                            box(s * 1.464, h, q, 0.107, 0.028, 0.029, steel)
                box(s * 1.458, 1.927, z + 0.26, 0.066, 0.064, 0.083, iron)
                box(s * 1.492, 1.93, z + 0.213, 0.028, 0.028, 0.145, "ffffff")
                box(s * 1.435, 1.2, z, 0.018, 0.113, 0.283, iron, gear)
                if not lod:
                    for j in range(4):
                        box(s * 1.445, 1.164 + j * 0.024, z, 0.009, 0.008, 0.26, trim)
                decal(at(W + 0.001), 2.113, 2.72, 0.355, 0.321, badge, norm)
        outline = [(start, SILL), (end, SILL), (end, WAIST), (start, WAIST)]
        if cab:
            outline.append((start, 1.247))
        plate(outline, holes, at(W), norm, steel)
        if lod < 2:
            plate(outline, holes, at(1.414), (-s, 0, 0), "dfdfd9", gear)
            decal(at(W + 0.001), 18.712, 1.143, 0.395, 0.123, (1024, 0, 512, 168), norm, "Number")
            for z in [10]:
                box(s * 1.472, 3.39, z, 0.026, 0.149, 0.925, trim)
                box(s * 1.485, 3.39, z, 0.009, 0.123, 0.901, black, gear)
                decal(at(1.490), z, 3.387, 0.88, 0.109, (0, 512, 1024, 512), norm, "LED")
                if lod == 0:
                    rod(
                        (s * 1.466, 3.371, z + s * 0.721),
                        (s * 1.506, 3.371, z + s * 0.721),
                        0.073,
                        steel,
                    )
                    rod(
                        (s * 1.504, 3.371, z + s * 0.721),
                        (s * 1.519, 3.371, z + s * 0.721),
                        0.043,
                        iron,
                        18,
                    )
                    box(s * 1.475, 1.503, z - s * 0.68, 0.027, 0.211, 0.144, trim)
                    box(s * 1.489, 1.503, z - s * 0.68, 0.017, 0.044, 0.062, iron, gear)
                    decal(at(1.476), z - s * 0.68, 1.758, 0.133, 0.258, (1060, 1040, 150, 280), norm)
            if not lod:
                for z in [start + 0.012, end - 0.012, *[c + d * 0.824 for c in centres for d in [-1, 1]]]:
                    box(s * 1.474, 2.104, z, 0.006, 2.393, 0.005, trim)
                for h in [3.517, 3.553]:
                    box(s * 1.471, h, mid, 0.022, 0.013, end - start, "f3f2f1")
        face(
            [at(W)(z, y) for z, y in [(start, WAIST), (end, WAIST), (end, RAIL), (start, RAIL)]],
            green,
            norm,
            "Enamel",
        )

    def ring(z):
        return (
            [roof(-1, a, z) for a in arc()[:-1]] + chord(1, TOP, z) + [roof(1, a, z) for a in arc()[-2::-1]]
        )

    # Shared crown samples with a repeating ribbed roof pressing.
    A, B = ring(start), ring(end)
    panels = [10, 4, 1][lod]
    for i in range(len(A) - 1):
        if abs(A[i][0]) <= 1.183 and abs(A[i + 1][0]) <= 1.183:
            for j in range(panels):
                a = start + (end - start) * j / panels
                b = start + (end - start) * (j + 1) / panels
                skin(
                    [(*A[k][:2], v) for k, v in [(i, a), (i + 1, a), (i + 1, b), (i, b)]],
                    (0, 1, 0),
                    "roof",
                    "d3d3cf",
                )
        else:
            for j in range(panels):
                a = start + (end - start) * j / panels
                b = start + (end - start) * (j + 1) / panels
                face(
                    [(*A[k][:2], v) for k, v in [(i, a), (i + 1, a), (i + 1, b), (i, b)]], steel, (0, 1, 0)
                )
    for z, d in [(start, -1), (end, 1)]:
        if cab and d < 0:
            continue
        edge = ring(z) + [
            (W, WAIST, z),
            (W, SILL, z),
            (0.655, SILL, z),
            (0.655, 3.126, z),
            (-0.655, 3.126, z),
            (-0.655, SILL, z),
            (-W, SILL, z),
            (-W, WAIST, z),
        ]
        face(edge, trim, (0, 0, d))
        if lod < 2:
            face([(x, y, t - d * 0.025) for x, y, t in edge], iron, (0, 0, -d), gear)
    # Floor pan and continuous interior head rail.
    box(0, 1.00, mid, 2.944, 0.208, end - start + 0.014, trim)
    box(0, 3.411, mid, 2.869, 0.246, end - start, iron, gear)
    box(0, 0.883, mid, 2.64, 0.143, end - start, iron, gear)
    # Semi-permanent drawbar halves meeting at the 20 m pitch line across the body gap.
    box(0, 0.737, 20 - BODY_END / 2 - 0.025, 0.29, 0.28, BODY_END + 0.05, iron, gear)
    if not cab:
        box(0, 0.737, BODY_END / 2 + 0.025, 0.29, 0.28, BODY_END + 0.05, iron, gear)


def door_seal(s, center, d):
    # Section in (distance from the meeting line, depth): two soft bulbs with a groove.
    n = [6, 3][lod]
    outline = [(0.0, 1.42)]
    for c, r in [(0.0079, 0.0075), (0.022, 0.007)]:
        outline += [(c - r * cos(i * pi / n), 1.452 + 1.45 * r * sin(i * pi / n)) for i in range(n + 1)]
    outline.append((0.029, 1.42))
    low, high = [
        [(s * x, y, center + d * t) for t, x in outline] for y in (1.0895, 3.2125)
    ]
    middle = Vector((s * 1.44, 0, center + d * 0.0147))
    for i in range(len(outline)):
        j = (i + 1) % len(outline)
        quad = [low[i], low[j], high[j], high[i]]
        away = sum(map(Vector, quad), Vector()) / 4 - middle
        away.y = 0
        groove = 0.0145 < outline[i][0] < 0.0155
        face(quad, "131415" if groove else "2d3033", away, "Rubber")
    face(low, "17191a", (0, -1, 0), "Rubber")
    face(high, "17191a", (0, 1, 0), "Rubber")


def doors():
    global part, finish
    finish = "Stainless"
    for s in [-1, 1]:
        norm = (s, 0, 0)
        for d in [-1, 1]:
            part = ("SlideA" if d < 0 else "SlideB") if s < 0 else "Fixed"
            for center in centres:
                z = center + 0.382 * d
                panel = rounded(z, 2.151, 0.745, 2.123, 0)
                skin = rounded(center + d * 0.43725, 2.151, 0.6345, 2.123, 0)
                pane = window(s, z, 2.538, 0.503, 1.108, 0.142, 1.449, True)
                plate(skin, [pane], side(s, 1.449), norm, "9e9998")
                if lod < 2:
                    plate(panel, [pane], side(s, 1.426), (-s, 0, 0), steel)
                    recess(s, [(panel, 1.426, iron, gear), (panel, 1.449, iron, gear)])
                    door_seal(s, center, d)
                    if not lod:
                        decal(side(s, 1.450), z, 3.144, 0.241, 0.067, (0, 1030, 512, 136), norm)
                        pull = center + d * 0.076
                        recess(
                            s,
                            [
                                (rounded(pull, 1.269, 0.05, 0.122, 0.024), 1.447, steel, None),
                                (rounded(pull, 1.269, 0.042, 0.114, 0.02), 1.457, trim, None),
                                (rounded(pull, 1.269, 0.028, 0.094, 0.013), 1.454, iron, None),
                            ],
                        )
                        plate(
                            rounded(pull, 1.269, 0.028, 0.094, 0.013), [], side(s, 1.454), norm, iron, gear
                        )
                # Make the red vinyl a contiguous face strip. An overlaid stripe
                # loses the depth test at the distant camera thresholds.
                for a, b, c, mat in [(0, 0.028, black, gear), (0.028, 0.120, red, "Enamel")]:
                    if lod < 2 and c == black:
                        continue
                    face(
                        [
                            side(s, 1.449)(center + d * t, y)
                            for t, y in [(a, 1.0895), (b, 1.0895), (b, 3.2125), (a, 3.2125)]
                        ],
                        c,
                        norm,
                        mat if lod < 2 else ("Stainless" if c == black else "Enamel"),
                    )


def offset(d):
    return lambda x, y: (x, y, front(x, y)[2] - d)


def nose():
    global finish
    finish = "Enamel"
    radius = 0.135
    half = W - radius
    lintel = 3.219
    angles = arc()
    xs = sorted(
        set(
            [s * x for s in (-1, 1) for x in [0, 0.34, 0.52, 0.72, 0.871, 0.952, 1.066, 1.194, 1.273, half]]
        )
    )

    def brow(x):
        return 1.696 + 0.184 * (x / half) ** 2 + 0.045 * (x / half) ** 8

    def toe(x):
        return SILL + 0.048 * max(0, (abs(x) - 0.871) / (half - 0.871)) ** 0.65

    # Rounded socket above the coupling pocket.
    hem = [(x, SILL) for x in xs if x < -0.34]
    hem += [(-0.34, SILL)] + [(-0.288 - 0.052 * cos(a), 0.974 + 0.052 * sin(a)) for a in angles]
    hem += [(0.288 + 0.052 * cos(a), 0.974 + 0.052 * sin(a)) for a in reversed(angles)] + [(0.34, SILL)]
    hem += [(x, SILL) for x in xs if x > 0.34]
    for s in (-1, 1):
        wing = [x for x in xs if x * s >= 0.871]
        strip([front(x, SILL) for x in wing], [front(x, toe(x)) for x in wing], red, ahead)
    low = (
        [(x, toe(x)) for x, y in hem if x < -0.34]
        + [(x, y) for x, y in hem if abs(x) <= 0.34]
        + [(x, toe(x)) for x, y in hem if x > 0.34]
    )
    plate(low + [(half, 1.69), (-half, 1.69)], [], front, ahead, white)
    # Increasing the subdivision at the base of the windscreen keeps the reflections continuous.
    plate([(-half, 1.69), (half, 1.69)] + [(x, brow(x)) for x in xs[::-1]], [], front, ahead, white)
    strip([front(x, brow(x)) for x in xs], [front(x, 2.01) for x in xs], green, ahead)
    strip([front(x, y) for x, y in hem], [(x, y, 0.994) for x, y in hem], rubber, (0, -1, 0), gear)
    panes = []
    for s, center, w in WINDSCREENS:

        def path(d):
            return pane_path(s, center, w, angles, d)

        outer = path(0)
        panes.append(outer)
        # Ceramic frit and inset rubber lip. The glazing shares the bottom of the reveal.
        rings = [
            (outer, 0, "353a3c"),
            (path(0.018), 0.006, "121719"),
            (path(0.066), 0.004, black),
            (path(GLASS_INSET), -0.014, rubber),
        ]
        for (p, a, c), (q, b, _) in zip(rings, rings[1:]):
            strip([offset(a)(*u) for u in p], [offset(b)(*u) for u in q], c, ahead, gear, True)
        inner = path(GLASS_INSET)
        plate(inner, [], offset(-0.014), ahead, "172a31", "Glazing")
        if lod < 2:
            plate(outer, [inner], offset(-REVEAL), (0, 0, 1), black, gear)
            # The emergency door's reveal faces into the opening, right through to its cabin trim.
            reveal = inner[::-1] if s > 0 else inner
            strip(
                [offset(-0.014)(*u) for u in reveal],
                [offset(-REVEAL)(*u) for u in reveal],
                black,
                mat=gear,
                loop=True,
            )
    surround = [(x, 2.01) for x in xs] + [(i * half / 4, lintel) for i in range(4, -5, -1)]
    plate(surround, panes, front, ahead, green)
    if lod < 2:
        plate(surround, panes, offset(-REVEAL), (0, 0, 1), iron, gear)
    # Fillet from the face into the roof. Each row has a central chord, two
    # elliptical corners, then a straight run back to the first body station.
    from math import asin

    z0 = front(0, lintel)[2]

    def rise(t):
        return lintel + (TOP - lintel) * sin(t)

    # The cap must use exactly the roof ring's samples above the eave.
    # Extra cap-only samples would leave tiny slivers along the curved seam.
    cuts = [t for t in angles if rise(t) < RAIL]
    cuts += [asin(min(1, (roof(1, a, 0)[1] - lintel) / (TOP - lintel))) for a in angles]

    def cap(t):
        h = rise(t)
        b = asin(max(0, min(1, (h - RAIL) / (TOP - RAIL))))
        width = roof(1, b, 0)[0]
        z = z0 + 0.16 * (h - lintel) + (0.766 - z0 - 0.16 * (TOP - lintel)) * (1 - cos(t))
        return width, h, z

    def corner(s, a, t):
        w, h, z = cap(t)
        return (s * (w - radius * cos(t) * (1 - sin(a))), h, z + 0.183 * (1 - cos(a)) * cos(t))

    def cap_ring(t):
        w, h, z = corner(1, 0, t)
        return chord(w / 1.183, h, z, sin(t) ** 2)

    for t, u in zip(cuts, cuts[1:]):
        strip(cap_ring(t), cap_ring(u), green, (0, 1, -1))
        for s in [-1, 1]:
            strip([corner(s, a, t) for a in angles], [corner(s, a, u) for a in angles], green, (s, 1, -1))
            p = corner(s, pi / 2, t)
            q = corner(s, pi / 2, u)
            if p[1] >= RAIL - 1e-6:
                face([p, q, (*q[:2], SEAM), (*p[:2], SEAM)], green, (s, 1, 0))
    strip(cap_ring(pi / 2), chord(1, TOP, SEAM), green, (0, 1, 0))
    for s in (-1, 1):

        def roll(a):
            f = 1 - cos(a)

            def pt(y):
                return (s * (half + radius * sin(a)), y, front(0, y)[2] + 0.183 * f)

            return [
                pt(y)
                for y in (
                    SILL,
                    toe(half) + 0.034 * f,
                    1.69,
                    brow(half) + 0.08 * sin(a) + 0.432 * f**2,
                    2.01 + 0.56 * f**2,
                    lintel,
                )
            ]

        for a, b in zip(angles, angles[1:]):
            A, B = roll(a), roll(b)
            for i, c in enumerate([red, white, white, green, green]):
                face([A[i], B[i], B[i + 1], A[i + 1]], c, (s, 0, -1))
        edge = [(z, y) for x, y, z in roll(pi / 2)]
        # Side splash and the green sweep curl in opposite directions.
        z0s, h0 = edge[-3]
        shoulder = [
            (
                z0s + (SEAM - z0s) * (1 - cos(a)) * 0.794 + (SEAM - z0s) * 0.206 * sin(a),
                h0 + (WAIST - h0) * (1 - (1 - sin(a)) ** 1.47),
            )
            for a in angles
        ]
        swing = [
            (0.209 + (SEAM - 0.209) * t, 0.987 + 0.26 * t * t * (3 - 2 * t))
            for t in [j / len(angles) for j in range(len(angles) + 1)]
        ]
        at = side(s, W)
        plate([edge[0], (SEAM, SILL)] + swing[::-1], [], at, (s, 0, 0), red)
        plate(swing + shoulder[::-1] + [edge[2]], [], at, (s, 0, 0), white)
        lip = [(z, y) for x, y, z in [corner(s, pi / 2, t) for t in reversed(cuts)] if y < RAIL + 1e-6]
        plate(shoulder + [(SEAM, RAIL)] + lip + [edge[-2]], [], at, (s, 0, 0), green)
        if lod < 2:
            plate(rounded(0.649, 3.053, 0.195, 0.141, 0.039), [], side(s, 1.481), (s, 0, 0), trim, gear)
            box(s * 1.479, 3.053, 0.649, 0.017, 0.115, 0.167, white)
            box(s * 1.472, 2.196, SEAM, 0.016, 2.582, 0.009, trim, gear)
    plough()
    lights()


def plough():
    # Formed stainless snow guard, tapered in both elevations with a rolled bottom return.
    global finish
    finish = "Enamel"
    levels = [
        (0.247, 0.994),
        (0.251, 1.035),
        (0.26, 1.065),
        (0.274, 1.096),
        (0.292, 1.124),
        (0.316, 1.148),
        (0.343, 1.167),
        (0.365, 1.183),
        (0.866, 1.458),
    ]

    def section(s, h, w):
        z = 0.185 - 0.21 * (h - 0.231)
        radius = 0.154 * (h - 0.21) / 0.636
        edge = 0.818 + 0.055 * (h - 0.231)
        return (
            [(0 if h <= 0.365 else s * edge, h, z), (s * edge, h, z)]
            + [(s * (w - radius + radius * sin(a)), h, z + radius * (1 - cos(a))) for a in arc()]
            + [(s * w, h, z + 0.052 + 0.391 * ((h - 0.247) / 0.619) ** 0.52)]
        )

    for s in (-1, 1):
        for (h, w), (y, u) in zip(levels, levels[1:]):
            A = section(s, h, w)
            B = section(s, y, u)
            strip(A[1:], B[1:], red, (s, 0, -1))
            if y <= 0.365:
                face([A[0], A[1], B[1], B[0]], red, ahead)
            else:
                face([A[1], B[1], (*B[1][:2], B[-1][2]), (*A[1][:2], A[-1][2])], red, (-s, 0, 0))
            face([A[-1], B[-1], (B[1][0], y, B[-1][2]), (A[1][0], h, A[-1][2])], "880c23", (s, 0, 1))
        for h, w, d in [(0.247, 0.994, -1), (0.866, 1.458, 1)]:
            path = section(s, h, w)[1:]
            face(path + [(*path[0][:2], path[-1][2])], red, (0, d, 0))
        box(s * 1.115, 0.876, 0.341, 0.552, 0.138, 0.439, "630e1b", gear)
        box(s * 0.528, 0.706, 0.388, 0.153, 0.429, 0.32, trim, gear)
        if lod == 0:
            box(s * 0.527, 0.746, 0.219, 0.074, 0.225, 0.035, iron, gear)
            for j in range(6):
                box(s * 0.527, 0.677 + 0.027 * j, 0.199, 0.061, 0.012, 0.016, rubber, gear)
            rod((s * 0.528, 0.519, 0.264), (s * 0.183, 0.558, 0.124), 0.045, trim)
            rod((s * 0.528, 0.527, 0.293), (s * 0.528, 0.713, 0.293), 0.05, iron)
    # A thin folded return closes the sill without a block behind the guard.
    box(0, 0.354, 0.246, 1.65, 0.022, 0.197, red)
    box(0, 0.297, 0.219, 1.696, 0.101, 0.057, red)
    box(0, 0.819, 0.726, 1.686, 0.228, 0.665, iron, gear)
    box(0, 0.694, 0.644, 0.327, 0.299, 1.075, iron, gear)
    box(0, 0.698, 0.117, 0.407, 0.294, 0.174, "77736e", gear)
    rod((0, 0.704, 0.071), (0, 0.704, 0.022), 0.144, "4f4b49", mat=gear)
    rod((0, 0.704, 0.029), (0, 0.704, 0.011), 0.112, "353332", mat=gear)
    rod((0.046, 0.712, 0.021), (0.046, 0.712, 0.004), 0.054, black, mat=gear)
    if not lod:
        for d in (-1, 1):
            for y in (0.601, 0.81):
                rod((d * 0.122, y, 0.054), (d * 0.12, y, 0.021), 0.021, "aaa69f", 12, gear)
            rod((d * 0.183, 0.639, 0.142), (d * 0.273, 0.708, 0.193), 0.019, trim, 18, gear)
            rod((d * 0.273, 0.708, 0.193), (d * 0.293, 0.868, 0.473), 0.022, iron, 18, gear)
            for x in (0.461, 0.581):
                rod((d * x, 0.578, 0.284), (d * x, 0.825, 0.239), 0.023, iron, 18, gear)
    if not lod:
        for s in [-1, 1]:
            for y in [0.609, 0.778]:
                rod((s * 0.16, y, 0.044), (s * 0.16, y, 0), 0.029, trim, 18)
            rod((s * 0.084, 0.682, 0.139), (s * 0.084, 0.896, 0.334), 0.026, iron)
        box(0, 0.497, 0.11, 0.139, 0.177, 0.127, trim, gear)
        rod((0, 0.481, 0.055), (0, 0.481, 0.034), 0.041, black)


def lights():
    for s in [-1, 1]:
        for x, y in [(1.133, 1.558), (0.856, 1.449)]:
            x *= s
            rod((x, y, 0.041), (x, y, 0.017), 0.111, "d6d8d6")
            rod((x, y, 0.019), (x, y, 0.012), 0.089, "a2a3a1")
            rod(
                (x, y, 0.014),
                (x, y, 0.007),
                0.071 if abs(x) > 1 else 0.052,
                "fff8f2",
                mat="Lamp" if abs(x) > 1 else "Enamel",
            )
            if not lod:
                for j in range(6):
                    u = x + 0.085 * cos(j * pi / 3)
                    v = y + 0.085 * sin(j * pi / 3)
                    rod((u, v, 0.021), (u, v, 0.008), 0.008, iron, 8)
                if abs(x) < 1:
                    for j in range(3):
                        u = x + 0.033 * sin(j * 2 * pi / 3)
                        v = y + 0.033 * cos(j * 2 * pi / 3)
                        rod((u, v, 0.012), (u, v, 0.005), 0.018, "f8f2dc", 18)
    if lod == 2:
        return
    decal(offset(0.002), 0, 1.845, 0.321, 0.275, badge, ahead)
    decal(offset(-0.011), -1.072, 2.998, 0.298, 0.235, (512, 0, 512, 512), ahead)
    decal(offset(-0.011), 0.271, 2.936, 0.294, 0.178, (530, 1030, 512, 220), ahead, "LED")
    # A raked, flush destination cassette follows the forehead tangent.
    board = lambda x, y: (x, y, 0.215 + 0.435 * (y - 3.24))
    panel = rounded(0, 3.41, 0.842, 0.302, 0.018)
    strip(
        [board(*p) for p in panel],
        [(x, y, z + 0.119) for x, y, z in map(lambda p: board(*p), panel)],
        black,
        mat=gear,
        loop=True,
    )
    plate(panel, [], board, ahead, black, gear)
    decal(
        lambda x, y: (x, y, board(x, y)[2] - 0.002),
        0,
        3.41,
        0.763,
        0.265,
        (0, 512, 1024, 512),
        ahead,
        "Destination",
    )
    for x in EXIT_EDGES:
        for a, b in zip([1.071, 1.69, 1.85, 2.01], [1.69, 1.85, 2.01, 3.197]):
            rod(front(x, a), front(x, b), 0.0055, black, 8)
    for y in [1.071, 3.197]:
        rod(front(EXIT_EDGES[0], y), front(EXIT_EDGES[1], y), 0.005, black, 8)
    # Rest positions taken from a front photo of car 6405: pivot, arm joint, blade ends.
    # The two main blades lie almost flat across the lower glass, the door's stands up its outer edge.
    for pivot, joint, *ends in [
        ((-1.04, 1.969), (-0.66, 2.258), (-0.30, 2.357), (-0.82, 2.218)),
        ((-0.50, 1.969), (-0.11, 2.264), (0.14, 2.33), (-0.32, 2.208)),
        ((1.021, 1.969), (1.243, 2.62), (1.243, 2.90), (1.243, 2.18)),
    ]:
        rod(offset(-0.016)(*pivot), offset(0.04)(*pivot), 0.027, black, 36)  # pivot boss
        rod(offset(0.04)(*pivot), offset(0.056)(*pivot), 0.015, iron, 24)  # spindle cap
        rod(offset(0.043)(*pivot), offset(0.05)(*joint), 0.0065, black, 16)  # single slim arm
        rod(offset(0.036)(*joint), offset(0.062)(*joint), 0.011, iron, 24)  # blade joint
        rod(offset(0.05)(*ends[0]), offset(0.05)(*ends[1]), 0.0055, black, 12)  # carrier
        rod(offset(0.028)(*ends[0]), offset(0.028)(*ends[1]), 0.004, black, 8)  # rubber
        for q in [ends[0], joint, ends[1]]:
            rod(offset(0.026)(*q), offset(0.052)(*q), 0.0035, black, 8)
    for x in [-0.585, 0.585]:
        box(x, 3.839, 1.278, 0.113, 0.119, 0.497, iron, gear)
        rod((x, 3.93, 1.254), (x, 3.93, 1.021), 0.076, trim, mat=gear)
        rod((x, 3.93, 1.036), (x, 3.93, 1.002), 0.062, "f0f0eb")
    box(0, 3.839, 1.444, 1.243, 0.079, 0.044, iron, gear)


def casting(s, outline, x0, x1, c):
    # Rolled steel bogie web, with fillets along its shoulder and bottom flange.
    path = []
    for i, corner in enumerate(outline):
        p = Vector(corner)
        a, b = [p + (Vector(outline[k]) - p) * 0.24 for k in (i - 1, (i + 1) % len(outline))]
        n = max(1, round((a - p).angle(p - b) * 18 / pi + 0.49)) if not lod else 3
        for j in range(n + 1):
            t = j / n
            path.append(a * (1 - t) ** 2 + 2 * p * t * (1 - t) + b * t * t)
    A, B = [[side(s, x)(*p) for p in path] for x in (x0, x1)]
    face(B, c, (s, 0, 0))
    face(A, c, (-s, 0, 0))
    if s > 0:
        A, B = B, A
    strip(A, B, c, loop=True)


plant = "Plant"
slots = dict(
    fan=(5, 5, 501, 501),
    vents=(517, 5, 501, 178),
    hatch=(519, 196, 492, 117),
    cooling=(518, 326, 500, 179),
    panel=(4, 519, 247, 235),
    service=(261, 519, 247, 235),
    lid=(2, 770, 252, 252),
    walk=(261, 776, 246, 239),
    roof=(519, 520, 501, 230),
)


def uvrect(tile, u, v):
    x, y, w, h = slots[tile]
    return ((x + w * u) / 1024, 1 - (y + h * (1 - v)) / 1024)


def skin(points, normal, tile, color="ffffff"):
    # Corners run bottom left, bottom right, top right, top left.
    a, b, c, d = map(Vector, points)
    nu = nv = 1
    wide = (b - a).length / max((d - a).length, 1e-6) / (slots[tile][2] / slots[tile][3])
    if tile in ("panel", "service") and wide > 1.3:
        left, right = 0.42 / wide, 0.25 / wide
        for p, q, u0, u1 in [(0, left, 0, 0.42), (left, 1 - right, 0.42, 0.75), (1 - right, 1, 0.75, 1)]:
            face(
                [a.lerp(b, p), a.lerp(b, q), d.lerp(c, q), d.lerp(c, p)],
                color,
                normal,
                plant,
                [uvrect(tile, u, v) for u, v in [(u0, 0), (u1, 0), (u1, 1), (u0, 1)]],
            )
        return
    if tile != "roof":  # Its ribs run along the long axis and may stretch.
        ratio = (b - a).length / max((d - a).length, 1e-6) / (slots[tile][2] / slots[tile][3])
        if ratio > 1:
            nu = max(1, round(ratio))
        else:
            nv = max(1, round(1 / ratio))

    def at(u, v):
        return a.lerp(b, u).lerp(d.lerp(c, u), v)

    for i in range(nu):
        for j in range(nv):
            face(
                [at((i + u) / nu, (j + v) / nv) for u, v in [(0, 0), (1, 0), (1, 1), (0, 1)]],
                color,
                normal,
                plant,
                [uvrect(tile, u, v) for u, v in [(0, 0), (1, 0), (1, 1), (0, 1)]],
            )


def hose(path, r, c=black, n=None):
    # Continuous tube. Both ends terminate inside the couplings.
    n = n or [12, 8, 6][lod]
    pts = list(map(Vector, path))
    for _ in range([2, 1, 0][lod]):
        # Corner cutting keeps both hose fittings stationary.
        pts = [pts[0]] + [a.lerp(b, t) for a, b in zip(pts, pts[1:]) for t in (0.25, 0.75)] + [pts[-1]]
    # Straight runs need no intermediate rings.
    thin = pts[:1]
    for p, q in zip(pts[1:], pts[2:]):
        if (p - thin[-1]).angle(q - p, 0) > radians(7):
            thin.append(p)
    pts = thin + pts[-1:]
    last = None
    for j, p in enumerate(pts):
        along = (pts[min(len(pts) - 1, j + 1)] - pts[max(0, j - 1)]).normalized()
        if j == 0:
            u = along.orthogonal().normalized()
        v = along.cross(u).normalized()
        u = v.cross(along)
        ring = [p + r * (u * cos(k * 2 * pi / n) + v * sin(k * 2 * pi / n)) for k in range(n)]
        if last:
            strip(last, ring, c, loop=True)
        last = ring


def turned(origin, axis, profile, n, cap=False, tile=None):
    # A radial section, with no internal discs between steps.
    t = Vector(axis)
    u = Vector((0, 1, 0)) if t.y == 0 else Vector((1, 0, 0))
    v = t.cross(u)
    normal = [(cos(i * 2 * pi / n), sin(i * 2 * pi / n)) for i in range(n)]
    last = None
    for a, r, c in profile:
        ring = [Vector(origin) + t * a + r * (x * u + y * v) for x, y in normal]
        if last:
            if c in ("fafaf9", "b5b4b1", "dad9cf") and lod < 2:
                # Cylindrical UVs keep the clean contact band off the dust atlas.
                for i in range(n):
                    j = (i + 1) % n
                    face(
                        [last[i], last[j], ring[j], ring[i]],
                        c,
                        mat="Stainless",
                        uv=[
                            (i * 0.073, 2.21),
                            ((i + 1) * 0.073, 2.21),
                            ((i + 1) * 0.073, 2.32),
                            (i * 0.073, 2.32),
                        ],
                    )
            else:
                strip(last, ring, c, loop=True)
        last = ring
    if cap:
        uv = [uvrect(tile, 0.5 + 0.5 * x, 0.5 + 0.5 * y) for x, y in normal] if tile else None
        face(last, c, t, plant if tile else None, uv)


def truck(center):
    # Two transoms, traction motors and gear cases behind the outboard cast webs.
    paint = "c3c1be"
    steelgrey = "a29d98"
    charcoal = "403e3d"
    for d in (-1, 1):
        z = center + d * 1.023
        box(0, 0.656, center + d * 0.428, 2.064, 0.331, 0.272, "696662")
        rod((-1.14, 0.414, z), (1.14, 0.414, z), 0.107, iron, 18, caps=False)
        if lod < 2:
            rod(
                (-0.53, 0.471, center + d * 0.395),
                (0.53, 0.471, center + d * 0.395),
                0.226,
                "746f69",
                36 if not lod else 18,
            )
            for x in [-0.53, 0.53]:
                box(x, 0.485, center + d * 0.737, 0.203, 0.319, 0.8, "696765")
        for s in (-1, 1):
            # Wheel flange, machined tread, recessed web and bearing carrier.
            wheel = [
                (0.646, 0.114, iron),
                (0.646, 0.434, iron),
                (0.682, 0.434, "75706c"),
                (0.693, 0.414, "bab8b8"),
                (0.793, 0.414, "fafaf9"),
                (0.8, 0.4, "bab9b4"),
                (0.8, 0.344, "9f9c98"),
                (0.771, 0.315, "8a8580"),
                (0.758, 0.195, "807974"),
                (0.824, 0.176, "66635f"),
                (0.824, 0.102, "615f5e"),
            ]
            if lod:
                wheel = [
                    (0.65, 0.104, iron),
                    (0.65, 0.414, iron),
                    (0.8, 0.414, "b5b4b1"),
                    (0.8, 0.104, "666464"),
                ]
            turned((0, 0.414, z), (s, 0, 0), wheel, 36 if not lod else 18)
            if lod == 2:
                continue
            hub = [
                (0.96, 0.09, iron),
                (0.98, 0.153, "77746e"),
                (1.191, 0.153, steelgrey),
                (1.219, 0.125, paint),
                (1.257, 0.125, steelgrey),
                (1.265, 0.119, "e2dfd9"),
            ]
            if lod:
                hub = [(0.96, 0.15, iron), (1.253, 0.15, paint)]
            turned((0, 0.414, z), (s, 0, 0), hub, 36 if not lod else 18, True, "lid")
            box(s * 1.078, 0.583, z, 0.25, 0.237, 0.253, steelgrey)
            box(s * 0.84, 0.582, z + d * 0.441, 0.214, 0.517, 0.166, "787471")
            if lod:
                continue
            # Forked brake yoke and shoe immediately behind the flange.
            casting(
                s,
                [
                    (z + d * u, h)
                    for u, h in [
                        (0.117, 0.82),
                        (0.459, 0.824),
                        (0.589, 0.698),
                        (0.578, 0.471),
                        (0.459, 0.464),
                        (0.434, 0.654),
                        (0.113, 0.671),
                    ]
                ][::-d],
                0.879,
                1.058,
                paint,
            )
            box(s * 0.876, 0.41, z + d * 0.423, 0.154, 0.226, 0.086, charcoal)
            for u, y in [(0.504, 0.512), (0.469, 0.736)]:
                t = z + d * u
                rod((s * 1.039, y, t), (s * 1.09, y, t), 0.032, "78746f", 8)
            # Rebound link and primary spring seats on the trailing side of each axlebox.
            casting(
                s,
                [
                    (z + d * u, h)
                    for u, h in [
                        (-0.05, 0.331),
                        (-0.464, 0.366),
                        (-0.498, 0.487),
                        (-0.317, 0.505),
                        (-0.092, 0.461),
                    ]
                ][::-d],
                1.023,
                1.179,
                steelgrey,
            )
            p = [(0.403, 0.111, iron), (0.445, 0.111, paint)]
            for i in range(4):
                h = 0.445 + i * 0.053
                p += [
                    (h + 0.011, 0.086, charcoal),
                    (h + 0.029, 0.109, "86817d"),
                    (h + 0.045, 0.109, "9b9691"),
                ]
            p.append((0.692, 0.1, charcoal))
            turned((s * 1.096, 0, z - d * 0.249), (0, 1, 0), p, 18)
            # Damper eyes and polished piston rod.
            a = z + d * 0.201
            for y in [0.421, 0.803]:
                rod((1.081 * s, y, a), (1.291 * s, y, a), 0.05, steelgrey, 18)
                rod((s * 1.28, y, a), (s * 1.312, y, a), 0.03, "b5aea4", 6)
                box(s * 1.112, y, z + d * 0.132, 0.144, 0.093, 0.204, paint)
            turned(
                (1.232 * s, 0, a),
                (0, 1, 0),
                [
                    (0.415, 0.034, iron),
                    (0.568, 0.034, "dad9cf"),
                    (0.571, 0.059, iron),
                    (0.599, 0.059, "77736e"),
                    (0.615, 0.05, paint),
                    (0.809, 0.05, "a5a09c"),
                ],
                18,
            )
            hose(
                [
                    (1.24 * s, 0.49, z),
                    (1.292 * s, 0.51, z - 0.069 * d),
                    (1.306 * s, 0.573, z - 0.178 * d),
                    (1.302 * s, 0.711, z - 0.244 * d),
                    (1.278 * s, 0.785, z - 0.286 * d),
                    (1.16 * s, 0.853, z - 0.328 * d),
                ],
                0.012,
            )
            hose(
                [
                    (0.984 * s, 0.494, z + 0.505 * d),
                    (1.048 * s, 0.296, z + 0.487 * d),
                    (1.118 * s, 0.26, z + 0.357 * d),
                    (1.179 * s, 0.261, z + 0.229 * d),
                    (1.249 * s, 0.31, z + 0.122 * d),
                    (1.217 * s, 0.387, z + 0.048 * d),
                ],
                0.016,
                "393637",
            )
    for s in [-1, 1]:
        if lod == 2:
            box(s * 1.027, 0.61, center, 0.31, 0.403, 2.342, "a4a29f")
            continue
        half = [
            (0, 0.389),
            (0.346, 0.404),
            (0.771, 0.582),
            (1.186, 0.621),
            (1.236, 0.841),
            (0.783, 0.836),
            (0.401, 0.75),
            (0, 0.707),
        ]
        outline = [(center + u, v) for u, v in half] + [(center - u, v) for u, v in half[-2:0:-1]]
        casting(s, outline, 0.936, 1.205, "c4c1bb")
        if lod:
            continue
        # Air bag, bolster plates, web bosses, lower lip and the levelling valve.
        turned(
            (s * 0.934, 0, center),
            (0, 1, 0),
            [
                (0.678, 0.26, iron),
                (0.72, 0.302, "949491"),
                (0.75, 0.282, rubber),
                (0.771, 0.304, "434346"),
                (0.79, 0.28, rubber),
                (0.816, 0.306, "47484a"),
                (0.858, 0.3, iron),
            ],
            36,
        )
        for d in [-1, 1]:
            turned(
                (0, 0.574, center + d * 0.218),
                (s, 0, 0),
                [
                    (1.19, 0.101, iron),
                    (1.229, 0.095, steelgrey),
                    (1.251, 0.075, "676564"),
                    (1.263, 0.069, "ada9a4"),
                ],
                36,
                True,
            )
        hose(
            [
                (1.202 * s, y, center + z)
                for z, y in [
                    (-0.752, 0.607),
                    (-0.35, 0.431),
                    (-0.295, 0.412),
                    (0, 0.405),
                    (0.295, 0.412),
                    (0.35, 0.431),
                    (0.752, 0.607),
                ]
            ],
            0.018,
            "c1bfb8",
        )
        box(1.214 * s, 0.675, center - 0.462, 0.117, 0.159, 0.096, steelgrey)
        rod((s * 1.255, 0.69, center - 0.46), (s * 1.255, 0.348, center - 0.413), 0.019, "b7b4a7", 18)
        box(1.238 * s, 0.361, center - 0.413, 0.092, 0.071, 0.088, paint)
        for a, b in [(0.361, -0.413), (0.674, -0.462)]:
            rod((s * 1.239, a, center + b), (s * 1.305, a, center + b), 0.021, "666361", 6)
        hose(
            [
                (s * 1.137, 0.805, center - 0.797),
                (s * 1.249, 0.751, center - 0.739),
                (s * 1.273, 0.701, center - 0.63),
                (s * 1.248, 0.681, center - 0.455),
            ],
            0.011,
            "575251",
        )
        hose(
            [
                (1.13 * s, 0.839, center + 0.46),
                (1.263 * s, 0.769, center + 0.45),
                (1.299 * s, 0.46, center + 0.346),
                (1.29 * s, 0.325, center + 0.404),
                (1.252 * s, 0.301, center + 0.536),
                (1.101 * s, 0.415, center + 0.64),
            ],
            0.014,
        )


def hvac(z):
    # Split condenser bank and service lid. Chamfered ends taper in both axes.
    box(0, 3.879, z, 1.746, 0.089, 4.506, "4f4c47")
    a = 0.982
    b = 0.684

    def section(d, h, w):
        return [
            (x, y, z + d)
            for x, y in [
                (-a * w, 3.895),
                (-a * w, 3.963),
                (-b * w, h),
                (b * w, h),
                (a * w, 3.963),
                (a * w, 3.895),
            ]
        ]

    for sign in (-1, 1):
        inner = section(0, 4.265, 1)
        for length, h, w in [(1.947, 4.265, 1), (2.181, 4.173, 0.951), (2.328, 4.041, 0.91)]:
            outer = section(sign * length, h, w)
            for j, normal in enumerate(
                [(-1, 0, 0), (-1, 1, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0), (0, -1, 0)]
            ):
                p, q, r, t = inner[j], outer[j], outer[(j + 1) % 6], inner[(j + 1) % 6]
                if length == 1.947 and j in (1, 3):
                    if j == 3:
                        p, q, r, t = t, r, q, p
                    skin([p, q, r, t], normal, "vents" if sign > 0 else "hatch", "fffdf6")
                elif length == 1.947 and j == 2:
                    face([p, t, r, q], "e4e0d6", normal, plant)
                else:
                    face([p, q, r, t], "eeeae1", normal, plant)
            inner = outer
        face(inner, "e3dfd7", (0, 0, sign), plant)
        if lod < 2:
            for s in (-1, 1):
                for d in (0.07, 1.925):
                    box(s * 0.89, 3.866, z + sign * d, 0.281, 0.171, 0.082, "b5b5b1")
                box(s * 0.977, 3.928, z + sign * 0.976, 0.041, 0.083, 1.944, "d6d2c8")
    # Raised fan tray and paired filter hatches with inset fasteners.
    for d, w, l, h, tile in [
        (0.505, 0.905, 0.916, 0.075, "fan"),
        (1.47, 0.905, 0.916, 0.075, "fan"),
        (-0.544, 1.248, 0.686, 0.041, "hatch"),
        (-1.368, 1.248, 0.836, 0.041, "hatch"),
    ]:
        if lod == 2 and tile == "hatch":
            continue

        def ring(y, x):
            return [
                (i * (w * 0.5 + x), y, z + d + j * (l * 0.5 + x))
                for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
            ]

        lower, upper = ring(4.256, 0.017), ring(4.265 + h, 0)
        strip(upper, lower, "c3c2b9", loop=True)
        if tile == "fan" and lod < 2:
            face(upper, "c9c8c1", (0, 1, 0), plant)
            fan_guard(4.265 + h, z + d)
        else:
            skin(upper, (0, 1, 0), "panel" if tile == "hatch" else tile)


def fan_guard(y, z):
    n = [24, 16][lod]

    def circle(r, v):
        return [(r * cos(i * 2 * pi / n), v, z + r * sin(i * 2 * pi / n)) for i in range(n)]

    def band(a, b, c, mat=gear):
        for i in range(n):
            j = (i + 1) % n
            face([a[i], a[j], b[j], b[i]], c, mat=mat)

    # The dark well, then a raised rim. Winding keeps every side facing out.
    face(circle(0.4, y + 0.002)[::-1], "121416", mat=gear)
    band(circle(0.4, y + 0.04), circle(0.4, y), "3a3d3f")
    band(circle(0.425, y + 0.04), circle(0.4, y + 0.04), "b9b8b1")
    band(circle(0.425, y), circle(0.425, y + 0.04), "b9b8b1")
    for r in [0.11, 0.19, 0.27, 0.35] if lod == 0 else [0.19, 0.35]:
        band(circle(r + 0.005, y + 0.039), circle(r - 0.005, y + 0.039), "a9aaa6")
    for k in range(8):
        a = k * pi / 4
        rod(
            (0.03 * cos(a), y + 0.039, z + 0.03 * sin(a)),
            (0.412 * cos(a), y + 0.039, z + 0.412 * sin(a)),
            0.005,
            "a9aaa6",
            4,
            caps=False,
        )
    rod((0, y + 0.033, z), (0, y + 0.047, z), 0.052, "b4b4ae", 18)


def rotor():
    # Modelled on its own axis. The game places four on each car.
    hub = [18, 12][lod]
    rod((0, 0, 0), (0, 0.026, 0), 0.085, "6d7072", hub, gear)
    for k in range(7):
        a = k * 2 * pi / 7

        def at(r, t, v):
            return (r * cos(a + t), v, r * sin(a + t))

        inner = [at(0.075, 0, 0.022), at(0.075, 0.36, 0.004)]
        middle = [at(0.23, 0.1, 0.022), at(0.23, 0.6, 0.004)]
        outer = [at(0.375, 0.28, 0.022), at(0.37, 0.72, 0.004)]
        for p, q in [(inner, middle), (middle, outer)]:
            face([p[0], p[1], q[1], q[0]], "8a8e91", (0, 1, 0), gear)


def cabinet(i, z, w, h, x):
    # Separate hangers carry each bay off the floor. Air can pass between units.
    low = 0.787 - h
    vent = i in (2, 3, 4)
    body = "797978" if vent else "a2a29f"
    box(0, low + h / 2, z, 2 * x - 0.118, h, w, body)
    for s in (-1, 1):
        if lod == 2:
            box(s * 0.991, 0.801, z, 0.174, 0.106, w * 0.73, iron)
            skin(
                [
                    (s * (x - 0.058), v, z + d * (w / 2 - 0.022))
                    for d, v in [(-1, low + 0.045), (1, low + 0.045), (1, 0.732), (-1, 0.732)]
                ],
                (s, 0, 0),
                "cooling" if vent else ("service" if i % 2 else "panel"),
                "c1c0be" if vent else "f6f6f5",
            )
            continue
        for d in (-1, 1):
            p = z + d * (w / 2 - 0.064)
            box(s * (x - 0.104), 0.798, p, 0.186, 0.136, 0.086, "807e79")
            if not lod:
                box(s * (x - 0.12), 0.819, p, 0.292, 0.039, 0.162, "c2bfb9")
                box(s * (x - 0.076), low + 0.018, p, 0.202, 0.054, 0.096, "656461")
        # A raised, bevelled service door with a sealed flange.
        path = [(x - 0.068, low + 0.014), (x + 0.009, low + 0.083), (x + 0.009, 0.725), (x - 0.068, 0.773)]
        A, B = [[(s * u, v, z + d * (w / 2 - 0.022)) for u, v in path] for d in [-1, 1]]
        face(A, iron, ahead)
        face(B, iron, (0, 0, 1))
        for k in [0, 2]:
            face([A[k], B[k], B[k + 1], A[k + 1]], body, (s, k - 1, 0))
        skin(
            [A[1], B[1], B[2], A[2]],
            (s, 0, 0),
            "cooling" if vent else ("service" if i % 2 else "panel"),
            "c1c0be" if vent else "f6f6f5",
        )
        if not lod:
            for d in [-1, 1]:
                box(s * (x + 0.009), low + 0.165, z + d * (w / 2 - 0.061), 0.034, 0.072, 0.032, "73716e")
            if not vent:
                box(s * (x + 0.009), 0.682, z + w * 0.188, 0.021, 0.039, 0.073, "e7b935")


def equipment():
    global finish
    finish = plant
    for center in (3.25, 16.75):
        truck(center)
    finish = gear
    for i, args in enumerate(
        [
            (5.628, 0.92, 0.426, 1.218),
            (6.44, 0.487, 0.493, 1.15),
            (7.62, 1.318, 0.53, 1.251),
            (9.39, 1.42, 0.547, 1.263),
            (11.09, 1.408, 0.547, 1.263),
            (12.686, 0.597, 0.455, 1.156),
            (13.889, 1.431, 0.357, 1.223),
            (14.879, 0.382, 0.397, 1.04),
        ]
    ):
        cabinet(i, *args)
    for z in [6.512, 13.488]:
        hvac(z)
    if lod == 2:
        return
    for s in (-1, 1):
        # Longitudinal trunking with insulated feeds, parallel train pipes and clamps.
        box(s * 1.28, 0.813, 10, 0.087, 0.081, 10.42, "676661")
        for j, col in enumerate(["625c58", "393837", "97795b"]):
            x = s * (1.302 - j * 0.047)
            rod((x, 0.772, 4.726), (x, 0.772, 15.274), 0.02, col, 18)
            if lod:
                continue
            hose(
                [
                    (x, 0.775, 11.87),
                    (x, 0.719, 11.953),
                    (x, 0.473 + j * 0.071, 12.012),
                    (x, 0.432 + j * 0.071, 12.1),
                    (x, 0.432 + j * 0.071, 12.277),
                    (s * 1.093, 0.46 + j * 0.071, 12.449),
                ],
                0.019,
                col,
            )
            y = 0.432 + j * 0.071
            rod((x, y, 12.13), (x, y, 12.19), 0.027, ["ac9e8e", "c4a458", "9c5540"][j], 18)
        # Roof tread plates and conduit risers follow the crown.
        for j in range(10):
            a, b = (1.15, 1.267)
            q = 1.043 + j * 1.792
            box(s * 1.205, 3.805, q + 0.892, 0.15, 0.044, 1.768, "b9b6af")
            skin(
                [(s * x, 3.828, q + d) for x, d in [(a, 0.017), (b, 0.017), (b, 1.763), (a, 1.763)]],
                (0, 1, 0),
                "walk",
            )
        if lod:
            continue
        for x in [0.784, 0.847]:
            hose(
                [
                    (s * x, 3.82, 1.25),
                    (s * x, 3.864, 1.38),
                    (s * x, 3.864, 4.072),
                    (s * (x - 0.133), 3.941, 4.371),
                ],
                0.019,
                "68665e",
            )
            for z in [1.45, 2.61, 3.91]:
                box(s * x, 3.841, z, 0.061, 0.081, 0.049, "a09e98")
        for z in [0.987, 19.013]:
            box(s * 1.133, 0.681, z, 0.325, 0.334, 0.355, "686661")
            box(s * 1.298, 0.677, z, 0.031, 0.277, 0.294, "95918c")
            for u in [-1, 1]:
                rod(
                    (s * 1.297, 0.727, z + 0.081 * u),
                    (s * 1.333, 0.727, z + 0.081 * u),
                    0.034,
                    rubber if u < 0 else "92262c",
                    18,
                )
            rod((s * 1.003, 0.71, z), (s * 0.732, 0.904, z), 0.038, rubber, 18)
        for z in [1.207, 1.554, 18.446, 18.793]:
            box(s * 1.19, 0.591, z, 0.034, 0.614, 0.032, trim)
            box(s * 1.139, 0.793, z, 0.189, 0.07, 0.077, iron)
            if z in (1.207, 18.446):
                box(s * 1.188, 0.295, z + 0.173, 0.076, 0.027, 0.388, trim)


def base():
    for s in (-1, 1):
        box(s * 0.512, 3.873, 10, 0.232, 0.087, 2.19, "8c8a82")
        for d in (-1, 1):
            z = 10 + d * 0.856
            profile = [(3.888, 0.092, iron), (3.924, 0.097, "bab7ad")]
            if not lod:
                for j in range(4):
                    y = 3.924 + 0.032 * j
                    profile.extend(
                        [
                            (y + 0.003, 0.056, "563e32"),
                            (y + 0.011, 0.103, "8a5b44"),
                            (y + 0.026, 0.056, "ad8061"),
                        ]
                    )
            profile += [(4.055, 0.062, "654a38"), (4.071, 0.089, iron)]
            turned((s * 0.512, 0, z), (0, 1, 0), profile, 36 if not lod else 18, True)
        box(s * 0.512, 4.047, 10, 0.081, 0.067, 2.091, "737370")
        if not lod:
            box(s * 0.512, 4.089, 10.934, 0.175, 0.155, 0.217, "878580")
            rod((s * 0.244, 4.09, 9.102), (s * 0.244, 4.09, 9.828), 0.068, "494949", 36)
            rod((s * 0.244, 4.09, 9.628), (s * 0.244, 4.09, 10.656), 0.03, "aba8a3", 18)
            for a, b, r in [(9.096, 9.13, 0.086), (9.44, 9.466, 0.077), (9.8, 9.842, 0.086)]:
                rod((s * 0.244, 4.09, a), (s * 0.244, 4.09, b), r, "77756f", 18)
            for t in [9.209, 9.756]:
                rod((s * 0.244, 4.09, t - 0.022), (s * 0.244, 4.09, t + 0.022), 0.079, "2f3031", 18)
                for u in [0.17, 0.318]:
                    rod((s * u, 4.095, t), (s * u, 4.122, t), 0.014, "b8b5ad", 6)
            box(s * 0.244, 4.09, 10.645, 0.082, 0.07, 0.07, "55565a")
            rod((s * 0.19, 4.09, 10.656), (s * 0.298, 4.09, 10.656), 0.022, "b8b5ad", 12)
            for t in [9.106, 9.45, 9.9, 10.35, 10.934]:
                rod((s * 0.512, 4.075, t), (s * 0.512, 4.094, t), 0.019, "aaa79f", 6)
            for t in [9.209, 9.756, 10.564]:
                box(s * 0.344, 4.076, t, 0.356, 0.061, 0.07, "726f6c")
    for z in [9.106, 10.934]:
        box(0, 4.066, z, 1.113, 0.087, 0.099, "777673")
    if not lod:
        hose(
            [
                (0.465, 4.091, 10.92),
                (0.715, 4.074, 11.02),
                (0.819, 3.979, 11.085),
                (0.799, 3.947, 11.22),
                (0.627, 3.919, 11.328),
            ],
            0.032,
            "6f4832",
        )


def cavity(mesh):
    # Short deterministic hemisphere rays, baked once per welded vertex. Cap
    # attenuation so castings in the shadow of the floor retain their midtones.
    from mathutils.bvhtree import BVHTree

    tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], [tuple(p.vertices) for p in mesh.polygons])
    result = []
    rays = [(cos(i * 2.4), sin(i * 2.4), 0.32 + (i % 5) * 0.27) for i in range(12)]
    for vert in mesh.vertices:
        n = vert.normal
        u = n.orthogonal().normalized()
        v = n.cross(u)
        origin = vert.co + n * 0.002
        shade = 0
        for x, y, z in rays:
            dist = tree.ray_cast(origin, (u * x + v * y + n * z).normalized(), 0.338)[3]
            if dist is not None:
                shade += 1 - dist / 0.338
        result.append(1 - 0.58 * shade / len(rays))
    return result


def emit(part, finish, groups, normals=None):
    faces = [f for batch in groups.values() for f in batch]
    slots = [i for i, fs in enumerate(groups.values()) for _ in fs]
    name = f"{part}_{finish}_LOD{lod}"
    mesh = bpy.data.meshes.new(name)
    vertices = {}
    indices = []
    for pts, c, uv in faces:
        indices.append([vertices.setdefault(tuple(round(v, 6) for v in p), len(vertices)) for p in pts])
    mesh.from_pydata(list(vertices), [], indices)
    for m in groups:
        mesh.materials.append(materials[m])
    layer = mesh.uv_layers.new()
    colors = mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
    for poly, (pts, c, uv) in zip(mesh.polygons, faces):
        poly.material_index = slots[poly.index]
        rgb = [int(c[i : i + 2], 16) / 255 for i in (0, 2, 4)]
        for k, u in zip(poly.loop_indices, uv):
            layer.data[k].uv = u
            colors.data[k].color_srgb = (*rgb, 1)
    # Bake local recess shadows and keep part/seed available as glTF custom attributes.
    if part in ("Chassis", "Pedestal"):
        mesh.update()
        ao = cavity(mesh)
    metadata = mesh.attributes.new("_TRAIN", "FLOAT_VECTOR", "POINT")
    pid = ["Cab", "Trailer", "Fixed", "SlideA", "SlideB", "Chassis", "Pedestal", "Rotor"].index(part)
    for v in mesh.vertices:
        x, z, y = v.co
        occlusion = 1.0
        if part == "Rotor":
            pass
        elif y < 0.99:
            occlusion = 0.83 if abs(x) < 1.08 else 0.98
        elif 3.72 < y < 3.92:
            occlusion = 0.77 if min(abs(-z - h) for h in (6.512, 13.488)) < 2.41 else 0.95
        elif abs(x) > 1.4:
            if y > 3.266:
                occlusion = 0.88
            if 1.435 < abs(x) < 1.47 and part in ("Cab", "Trailer"):
                occlusion = 0.69
            if part in ("Fixed", "SlideA", "SlideB") and y > 3.11:
                occlusion = 0.79
        if part in ("Chassis", "Pedestal"):
            occlusion *= ao[v.index]
        metadata.data[v.index].vector = (pid, occlusion, ((pid + 1) * 0.618034) % 1)
    # Apply the same occlusion to the vertex tint for viewers without a custom shader.
    for loop in mesh.loops:
        ao = metadata.data[loop.vertex_index].vector[1]
        if ao < 1:
            col = colors.data[loop.index]
            col.color = tuple(v * ao for v in col.color[:3]) + (1.0,)
    if mesh.validate():
        raise ValueError(f"Bad topology in {name}")
    mesh.update()
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=radians(35))
    # Blender computes corner-angle weighted split normals on each 35-degree fan.
    # Store them explicitly before the exporter separates the material primitives.
    if normals is None:
        normals = [n.vector.copy() for n in mesh.corner_normals]
        # Large flat stampings dominate the very narrow rolled lip of a reveal.
        # Keep their fans planar so a bevel can't throw a triangular reflection
        # across the entire door. The 35-degree split still protects hard edges.
        flats = set()
        for poly in mesh.polygons:
            if abs(poly.normal.x) > 0.999999 and poly.material_index == 0 and poly.area > 0.0005:
                flats.update(poly.vertices)
        for loop in mesh.loops:
            n = normals[loop.index]
            if (
                loop.vertex_index in flats
                and abs(n.x) > cos(radians(35))
                and part not in ("Chassis", "Pedestal")
            ):
                x, z, y = mesh.vertices[loop.vertex_index].co
                if abs(x) > 1.4 and y < RAIL + 0.0001:
                    normals[loop.index] = Vector((1 if n.x > 0 else -1, 0, 0))
    mesh.normals_split_custom_set(normals)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


levels = []
source_batches = []
for lod in range(3):
    batches = defaultdict(list)
    part = "Cab"
    sides(True)
    nose()
    part = "Trailer"
    sides(False)
    doors()
    part = "Chassis"
    equipment()
    part = "Pedestal"
    base()
    if lod < 2:
        part = "Rotor"
        rotor()
    source_batches.append(batches)
    modules = defaultdict(dict)
    for (p, m), fs in batches.items():
        modules[p, "Shell" if p in ("Trailer", "Cab") else m][m] = fs
    levels.append([emit(p, m, fs) for (p, m), fs in modules.items()])

    check(levels[-1], lod)
    check(levels[-1], lod, 0.751)
    print("LOD", lod, [(o.name, len(o.data.loop_triangles)) for o in levels[-1]])
# Blender 5.2 can emit white COLOR_0 on later slots of a multi-material
# object. Split only for export, carrying the welded source's loop normals.
export_objects = []
for lod, objects in enumerate(levels):
    for obj in objects:
        if "_Shell_" not in obj.name:
            obj.select_set(True)
            continue
        p = obj.name.split("_")[0]
        normals = [n.vector.copy() for n in obj.data.corner_normals]
        index = 0
        for m in obj.data.materials:
            fs = source_batches[lod][p, m.name]
            count = sum(len(points) for points, _, _ in fs)
            copy = emit(p, m.name, {m.name: fs}, normals[index : index + count])
            index += count
            copy.select_set(True)
            export_objects.append(copy)
        assert index == len(normals)
bpy.ops.export_scene.gltf(
    use_selection=True,
    filepath=str(root.parent.parent / "public/train/mrt6.glb"),
    export_format="GLB",
    export_vertex_color="ACTIVE",
    export_attributes=True,
    export_yup=True,
    export_normals=True,
)
for temp in export_objects:
    bpy.data.meshes.remove(temp.data, do_unlink=True)
# Arrange an editable leading pair in the source file. All game meshes have local origins.
for lod, objects in enumerate(levels):
    for obj in objects:
        if lod:
            obj.hide_set(True)
            obj.hide_render = True
        if obj.name.startswith("Rotor"):
            fans = [z + d for z in (6.512, 13.488) for d in (0.505, 1.47)]
            obj.location = (0, -fans[0], 4.344)
            for z in fans[1:]:
                copy = obj.copy()
                collection.objects.link(copy)
                copy.location = (0, -z, 4.344)
        elif obj.name.startswith(("Trailer", "Pedestal")):
            obj.location.y = -20
        elif not lod and not obj.name.startswith("Cab"):
            copy = obj.copy()
            collection.objects.link(copy)
            copy.location.y = -20
# Inspection pose only. In the browser the moving linkage is solved in collector.ts.
lod = 0
batches = defaultdict(list)
part = "Pedestal"
finish = "RunningGear"
from subprocess import check_output
import json

pose = json.loads(check_output(["node", "--experimental-strip-types", str(root / "inspection.mjs")]))
for link in pose["rods"]:
    rod(*link)
for bar in pose["bars"]:
    box(*bar)
preview = emit(part, finish, {finish: batches[part, finish]})
check(levels[0] + [preview], 0)
preview.name = "Collector | inspection pose"
preview.location.y = -20
batches = defaultdict(list)
for corners, c in pose["solid"]:
    face(corners, c)
preview_extra = emit("Pedestal", finish, {finish: batches[part, finish]})
preview_extra.name = "Collector fittings | inspection pose"
preview_extra.location.y = -20
batches = defaultdict(list)
for corners, c in pose["faces"]:
    face(corners, c)
bellows = emit(part, finish, {finish: batches[part, finish]})
bellows.name = "Bellows | inspection pose"
for area in bpy.context.screen.areas:
    if area.type == "VIEW_3D":
        view = area.spaces.active
        view.region_3d.view_location = (0, -2.1, 2.08)
        view.region_3d.view_distance = 8.9
        view.region_3d.view_rotation = Vector((5, -8, -1.45)).to_track_quat("-Z", "Y")
        view.shading.color_type = "VERTEX"
        view.overlay.show_overlays = False
if "--glb-only" not in sys.argv:
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(root / "MRT6.blend"), compress=True)
