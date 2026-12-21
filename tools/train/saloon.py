"""MRT Line 6 passenger saloon. Run only in a fresh Blender 5.2 background process:

  blender --background --factory-startup --python-exit-code 1 --python tools/train/saloon.py

Needs the maps from tools/train/saloon_maps.py. Coordinates are game metres in the car's own
frame: x right, y up, z towards the tail, 0..20 per car. Writes public/train/saloon.glb.
Mesh names are <Layout>_<Finish>_LOD<n>. Layouts: End (gangway end, 0.40-2.38), Body (2.38-19.60),
EndStraps, BodyStraps (swinging), Fixed, SlideA, SlideB (decals on the +X and platform-side leaves).
"""

from collections import defaultdict
from math import pi, sin, cos, atan2, hypot, radians
from pathlib import Path
from tempfile import gettempdir
import json
import random
import sys
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import tessellate_polygon

root = Path(__file__).parent
sys.path.insert(0, str(root))
from contact import check

if not bpy.app.background:
    raise RuntimeError("Use Blender --background --factory-startup")
bpy.ops.wm.read_factory_settings(use_empty=True)
maps = Path(gettempdir()) / "mrt6-saloon-maps"
info = json.loads((maps / "rects.json").read_text())
ATLAS, RECTS = info["size"], info["rects"]
collection = bpy.data.collections.new("MRT 6 | Passenger saloon")
bpy.context.scene.collection.children.link(collection)

PANEL, METAL, FLOOR, PRINT, LIGHT, LCD, STRAP = "Panel", "Metal", "Floor", "Print", "Light", "LCD", "Strap"
GLASS = "Glass"  # end door window; src/saloon.ts draws it with its own clear material
# Metres per texture repeat.
REPEAT = {PANEL: 0.6, METAL: 0.3, FLOOR: 2.0, STRAP: 0.3}
# Roughness multipliers on the finish's map, stored in vertex colour alpha (x 0.5).
GLOSS, SATIN, MATTE, RUBBER = 0.32, 0.95, 1.25, 1.8
POLISHED, ANODISED, BLASTED = 0.75, 1.55, 1.9

# Shell interior, from tools/train/build.py.
F = 1.111  # floor top
WALL = 1.405  # liner face
# The ceiling rises through the shell's interior head rail box (3.288-3.534) to just under
# the roof skin (3.75 at the cantrail): src/train.ts folds that box away behind the saloon,
# so the deep door header can sit above the 3.2125 m door head as in the real car.
CEIL = 3.72  # ceiling underside
COVE = 3.40  # where the liner meets the sloped cove
COVE_X = 1.06  # cove meets ceiling
DOORS = (3.25, 7.75, 12.25, 16.75)
DOOR_HALF = 0.732
# The saloon frame stands JAMB inside the shell's door opening on each side and HEAD_TRIM below
# its head, so the shell opening's 0.1 m rounded corners stay hidden behind square trim when the
# doors are open. POCKET: end of the closed pocket each leaf parks in (an open leaf reaches
# 1.5055 m from the door centre; the window frames start at 1.54 m).
JAMB, HEAD_TRIM, POCKET = 0.045, 0.06, 1.535
# Coupled ends (tools/train/build.py BODY_END, src/gangways.ts GAP): the body ends 0.40 m off
# the 20 m pitch line; the end wall and its manual sliding door stand END_DOOR further in. The
# door opening is END_HALF either side of the centre line and END_TOP high; the shell's gangway
# opening in the body end is OPEN_X wide either side and OPEN_TOP high.
BODY_END, END_DOOR, END_HALF, END_TOP = 0.40, 0.10, 0.43, 3.10
OPEN_X, OPEN_TOP = 0.655, 3.126
# Window in the leaf: centre x away from the handle, y0, y1, width, corner radius.
END_WIN = (0.03, 2.08, 3.02, 0.56, 0.09)
# Door-side rib on the jamb pillar's face: 30 mm wide, 14 mm proud.
RIB, RIB_U = 0.030, 0.014
POCKET_IN, POCKET_OUT = 1.418, 1.468  # pocket linings: outboard of the shell's inner plate (1.414), 7 mm clear of the leaf (1.4245), and just inside the skin
# Same as tools/train/build.py WINDOWS: each window stops 1.565 m from a door centre, so the
# fully open leaf (and its skin, gasket and seam) ends behind solid wall.
WINDOWS = [(1.204, 0.962), (5.5, 1.37), (10.0, 1.37), (14.5, 1.37), (18.796, 0.962)]
WIN_Y, WIN_H, WIN_R, WIN_LINE = 2.547, 1.075, 0.138, 0.029
# The saloon reveal runs 3 mm inside the shell's own inner reveal (inset WIN_LINE, x 1.414 to
# 1.459), never in its plane: the saloon is double-sided, so sharing it z-fought along every sill.
WIN_IN = WIN_LINE + 0.003
RAIL_X, RAIL_Y, RAIL_R = 0.98, 3.60, 0.015  # strap rails run along the header's top front edge
RING_Y = 3.00  # strap ring centre, level with the header foot as in the photo
HEAD_Y, HEAD_U, HEAD_TOP, HEAD_HALF = 3.215, 0.22, 3.665, 1.19  # door header box, 0.45 m deep
LCD_SPLIT = 0.5  # u where the right-hand screen starts in the LCD canvas (512 of 1024 px)
LIGHT_X = (0.78, 0.90)

liner, ceiling, cove_c, header_c = "e6e3d8", "dcdfe0", "e9e7df", "ecebe6"
lime, white, trim, heater = "97d747", "e8e9ea", "252729", "7d8487"
stainless, alloy, casting = "cfd3d6", "c3c7ca", "aeb2b5"
floor_c, edge, strap_c, ring_c = "d6d8d9", "6b7175", "8c9094", "e0e2df"
housing, rubber, bezel, pillar = "d6dadc", "232527", "141618", "e8e5dc"

parts = defaultdict(list)
# Smoothing groups for tube, lathe and ring walls: faces with the same nonzero SMOOTH id shade
# smooth across each other whatever their facet angle (the 35 degree auto-sharp otherwise
# flattens an 8-sided tube). One id per band, so profile steps and mitres keep the 35 degree rule.
SMOOTH = 0
_smooth_ids = iter(range(1, 1 << 30))
layout = "Trailer"
lod = 0
pivot = None  # strap pivot for the faces being added
pivots = defaultdict(list)


def surface(name):
    mat = bpy.data.materials.new("Saloon" + name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = 0.9 if name == METAL else 0.0
    bsdf.inputs["Roughness"].default_value = 0.5
    key = {STRAP: "panel", LIGHT: "light"}.get(name, name.lower())

    def bitmap(file, index, data=False):
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(maps / (file + ".png")), check_existing=True)
        if data:
            tex.image.colorspace_settings.name = "Non-Color"
        tex.location = (-900, 320 - index * 360)
        return tex.outputs[0]

    vc = nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Color"
    vc.location = (-650, 600)
    if name in (LCD, GLASS):
        link(vc.outputs[0], bsdf.inputs["Base Color"])
        return mat
    if name == LIGHT:
        src = bitmap(key, 0)
        link(src, bsdf.inputs["Base Color"])
        link(src, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 2.0
        return mat
    # glTF multiplies COLOR_0 (tint x baked occlusion) into this map itself.
    link(bitmap(key, 0), bsdf.inputs["Base Color"])
    link(bitmap(key + "-rough", 1, True), bsdf.inputs["Roughness"])
    normal = nodes.new("ShaderNodeNormalMap")
    normal.location = (-570, -390)
    link(bitmap(key + "-normal", 2, True), normal.inputs[1])
    link(normal.outputs[0], bsdf.inputs["Normal"])
    return mat


# ------------------------------------------------------------------ primitives


def face(points, c, mat=PANEL, uv=None, normal=None, away=None, rough=SATIN):
    pts = [Vector(p) for p in points]
    n = Vector((0, 0, 0))
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        n += Vector(((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y)))
    if n.length < 1e-12:
        return
    want = None
    if normal is not None:
        want = Vector(normal)
    elif away is not None:
        want = sum(pts, Vector()) / len(pts) - Vector(away)
    flip = want is not None and n.dot(want) < 0
    if flip:
        pts = pts[::-1]
        if uv:
            uv = uv[::-1]
        n = -n
    if uv is None:
        a = max(range(3), key=lambda i: abs(n[i]))
        u, v = (a + 1) % 3, (a + 2) % 3
        r = REPEAT.get(mat, 1)
        uv = [(p[u] / r, p[v] / r) for p in pts]
    parts[layout, mat, lod].append((pts, c, uv, rough, pivot, SMOOTH))


def join(a, b, c, mat, center=None, loop=True, rough=SATIN, along=None):
    """Quads between two point rings. `center` (point or callable) orients them outwards."""
    rep = REPEAT.get(mat, 1)
    length = 0
    count = len(a) if loop else len(a) - 1
    for i in range(count):
        k = (i + 1) % len(a)
        p, q, r, s = [Vector(v) for v in (a[i], a[k], b[k], b[i])]
        nxt = length + (q - p).length
        v0, v1 = (along or (0, (s - p).length))
        uv = [(length / rep, v0 / rep), (nxt / rep, v0 / rep), (nxt / rep, v1 / rep), (length / rep, v1 / rep)]
        ctr = center(i) if callable(center) else center
        face([p, q, r, s], c, mat, uv, away=ctr, rough=rough)
        length = nxt


def plate(outline, holes, to3d, normal, c, mat=PANEL, rough=SATIN):
    """Flat polygon with holes, given in 2D and mapped into 3D."""
    loops = [[Vector((u, v, 0)) for u, v in outline]] + [[Vector((u, v, 0)) for u, v in h] for h in holes]
    flat = [p for l in loops for p in l]
    for tri in tessellate_polygon(loops):
        face([to3d(*flat[i].xy) for i in tri], c, mat, normal=normal, rough=rough)


def rounded(cx, cy, w, h, r, n=None):
    n = n or (6 if lod == 0 else 3)
    r = min(r, w * 0.499, h * 0.499)
    pts = []
    for k, (i, j) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        for t in range(n + 1):
            a = (k + t / n) * pi / 2
            pts.append((cx + i * (w / 2 - r) + r * cos(a), cy + j * (h / 2 - r) + r * sin(a)))
    return pts


def box(x0, x1, y0, y1, z0, z1, c, mat=PANEL, rough=SATIN, skip=()):
    x0, x1 = sorted((x0, x1))
    y0, y1 = sorted((y0, y1))
    z0, z1 = sorted((z0, z1))
    sides = {
        "-x": ([(x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0)], (-1, 0, 0)),
        "+x": ([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], (1, 0, 0)),
        "-y": ([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], (0, -1, 0)),
        "+y": ([(x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0)], (0, 1, 0)),
        "-z": ([(x0, y0, z0), (x0, y1, z0), (x1, y1, z0), (x1, y0, z0)], (0, 0, -1)),
        "+z": ([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], (0, 0, 1)),
    }
    for key, (pts, n) in sides.items():
        if key not in skip:
            face(pts, c, mat, normal=n, rough=rough)


def extrude(poly, to3d, t0, t1, c, mat=PANEL, rough=SATIN, caps=True):
    """Prism of a 2D polygon (u, v) between depths t0 and t1; to3d(u, v, t)."""
    a = [to3d(u, v, t0) for u, v in poly]
    b = [to3d(u, v, t1) for u, v in poly]
    cu = sum(p[0] for p in poly) / len(poly)
    cv = sum(p[1] for p in poly) / len(poly)
    # Outward from the polygon's own axis, at each edge's depth.
    def centre(i):
        k = (i + 1) % len(poly)
        u = (poly[i][0] + poly[k][0]) / 2
        v = (poly[i][1] + poly[k][1]) / 2
        du, dv = poly[k][0] - poly[i][0], poly[k][1] - poly[i][1]
        return to3d(u + dv * 10, v - du * 10, (t0 + t1) / 2)

    # Winding decides which side is out; use the signed area.
    area = sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))
    sgn = 1 if area > 0 else -1

    def outward(i):
        k = (i + 1) % len(poly)
        u = (poly[i][0] + poly[k][0]) / 2
        v = (poly[i][1] + poly[k][1]) / 2
        du, dv = poly[k][0] - poly[i][0], poly[k][1] - poly[i][1]
        # Inside point: step to the left of a CCW edge.
        return to3d(u - sgn * dv * 0.001, v + sgn * du * 0.001, (t0 + t1) / 2)

    join(a, b, c, mat, center=outward, rough=rough)
    if caps:
        loops = [[Vector((u, v, 0)) for u, v in poly]]
        n0 = Vector(to3d(cu, cv, t0)) - Vector(to3d(cu, cv, t1))
        for tri in tessellate_polygon(loops):
            face([a[i] for i in tri], c, mat, normal=n0, rough=rough)
            face([b[i] for i in tri], c, mat, normal=-n0, rough=rough)


def frame_of(direction):
    d = Vector(direction).normalized()
    u = d.orthogonal().normalized()
    return d, u, d.cross(u)


def pipe(path, r, c=stainless, mat=METAL, n=None, rough=POLISHED, caps=True):
    """Tube along a polyline, mitred at the joints, UV along its length."""
    n = n or (16 if lod == 0 else 8)
    pts = [Vector(p) for p in path]
    dirs = [(q - p).normalized() for p, q in zip(pts, pts[1:])]
    _, u, _ = frame_of(dirs[0])
    rings = []
    for i, p in enumerate(pts):
        a, b = dirs[max(0, i - 1)], dirs[min(i, len(dirs) - 1)]
        axis = (a + b).normalized()
        v = axis.cross(u).normalized()
        u = v.cross(axis).normalized()
        scale = 1 / max(0.3, a.dot(axis))
        rings.append([p + r * (u * cos(t) * (1 if i in (0, len(pts) - 1) else 1) + v * sin(t)) for t in (j * 2 * pi / n for j in range(n))])
        # Mitre: stretch the section in the bend plane.
        if 0 < i < len(pts) - 1 and scale > 1.0001:
            bend = (b - a)
            if bend.length > 1e-6:
                bend = bend - axis * bend.dot(axis)
                bend.normalize()
                rings[-1] = [p + (q - p) + bend * (q - p).dot(bend) * (scale - 1) for q in rings[-1]]
    global SMOOTH
    s = 0
    for i in range(len(rings) - 1):
        SMOOTH = next(_smooth_ids)
        seg = (pts[i + 1] - pts[i]).length
        join(rings[i], rings[i + 1], c, mat, center=lambda k, i=i: (pts[i] + pts[i + 1]) / 2, rough=rough, along=(s, s + seg))
        s += seg
    SMOOTH = 0
    if caps:
        face(rings[0], c, mat, normal=-dirs[0], rough=rough)
        face(rings[-1], c, mat, normal=dirs[-1], rough=rough)


def bend(points, radius, steps=None):
    """Rounds the corners of a polyline with arcs."""
    steps = steps or (8 if lod == 0 else 3)
    pts = [Vector(p) for p in points]
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        a, b, c = pts[i - 1], pts[i], pts[i + 1]
        d0, d1 = (b - a).normalized(), (c - b).normalized()
        angle = d0.angle(d1)
        if angle < 1e-3:
            out.append(b)
            continue
        t = min(radius * (sin(angle / 2) / cos(angle / 2)), (b - a).length * 0.49, (c - b).length * 0.49)
        p0, p1 = b - d0 * t, b + d1 * t
        for k in range(steps + 1):
            s = k / steps
            # Quadratic Bezier through the corner, close to a circular arc.
            out.append(p0 * (1 - s) ** 2 + b * 2 * s * (1 - s) + p1 * s * s)
    out.append(pts[-1])
    return out


def turned(center, axis, profile, c, mat=METAL, rough=POLISHED, n=None):
    """Lathe: profile of (offset along axis, radius)."""
    n = n or (16 if lod == 0 else 8)
    d, u, v = frame_of(axis)
    o = Vector(center)
    global SMOOTH
    rings = [[o + d * t + r * (u * cos(k * 2 * pi / n) + v * sin(k * 2 * pi / n)) for k in range(n)] for t, r in profile]
    for i in range(len(rings) - 1):
        SMOOTH = next(_smooth_ids)
        mid = o + d * (profile[i][0] + profile[i + 1][0]) / 2
        join(rings[i], rings[i + 1], c, mat, center=mid, rough=rough)
    SMOOTH = 0
    face(rings[0], c, mat, normal=-d, rough=rough)
    face(rings[-1], c, mat, normal=d, rough=rough)


def bar(a, b, w, t, c, mat=PANEL, rough=SATIN, side=(0, 0, 1)):
    """Flat strip from a to b, `w` wide along `side`, `t` thick."""
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    s = Vector(side)
    s = (s - d * s.dot(d)).normalized()
    n = d.cross(s)
    corners = [s * w / 2 + n * t / 2, -s * w / 2 + n * t / 2, -s * w / 2 - n * t / 2, s * w / 2 - n * t / 2]
    A = [a + k for k in corners]
    B = [b + k for k in corners]
    mid = (a + b) / 2
    join(A, B, c, mat, center=mid, rough=rough)
    face(A, c, mat, normal=-d, rough=rough)
    face(B, c, mat, normal=d, rough=rough)


def printed(name, center, right, up, w, h, lift=0.002, crop=None):
    """Sticker or print from the atlas: a quad `w` x `h`, its normal right x up."""
    x, y, rw, rh = RECTS[name]
    if crop:
        x, y, rw, rh = x + crop[0] * rw, y + crop[1] * rh, crop[2] * rw, crop[3] * rh
    W, H = ATLAS
    c, r, u = Vector(center), Vector(right).normalized(), Vector(up).normalized()
    n = r.cross(u)
    c = c + n * lift
    pts = [c - r * w / 2 - u * h / 2, c + r * w / 2 - u * h / 2, c + r * w / 2 + u * h / 2, c - r * w / 2 + u * h / 2]
    uv = [(x / W, 1 - (y + rh) / H), ((x + rw) / W, 1 - (y + rh) / H), ((x + rw) / W, 1 - y / H), (x / W, 1 - y / H)]
    face(pts, "ffffff", PRINT, uv, normal=n, rough=SATIN)


# ------------------------------------------------------------------ saloon parts


def X(s, u):
    """x of a point `u` metres in from side s's liner."""
    return s * (WALL - u)


def windows_of(start, end):
    return [(z, w) for z, w in WINDOWS if start < z - w / 2 and z + w / 2 < end]


def wall(s, start, end):
    norm = (-s, 0, 0)
    to3d = lambda z, y: (s * WALL, y, z)
    edges = [start]
    for c in DOORS:
        if start < c < end:
            edges += [c - DOOR_HALF, c + DOOR_HALF]
    edges.append(end)
    for z0, z1 in zip(edges[::2], edges[1::2]):
        if z1 - z0 < 0.02:
            continue
        holes = []
        for z, w in windows_of(z0, z1):
            holes.append(rounded(z, WIN_Y, w - 2 * WIN_IN, WIN_H - 2 * WIN_IN, WIN_R - WIN_IN)[::-1])
        plate([(z0, F), (z1, F), (z1, COVE), (z0, COVE)], holes, to3d, norm, liner, rough=SATIN)
        for z, w in windows_of(z0, z1):
            window(s, z, w)
    # Skirting: a dark cove strip where liner meets floor.
    for z0, z1 in zip(edges[::2], edges[1::2]):
        if z1 - z0 > 0.02:
            box(X(s, 0), X(s, 0.03), F, F + 0.07, z0, z1, edge, rough=MATTE, skip=("+x" if s > 0 else "-x",))


def window(s, z, w):
    hole = rounded(z, WIN_Y, w - 2 * WIN_IN, WIN_H - 2 * WIN_IN, WIN_R - WIN_IN)
    frame = rounded(z, WIN_Y, w + 0.05, WIN_H + 0.05, WIN_R + 0.025)
    # Reveal all the way out to the shell's glass (1.459), so no dark shell edge shows
    # between frame and pane, then a satin anodised frame on the liner.
    a = [(s * WALL, y, zz) for zz, y in hole]
    b = [(s * 1.4575, y, zz) for zz, y in hole]
    join(a, b, alloy, METAL, center=(s * 1.41, WIN_Y, z), rough=ANODISED)
    plate(frame, [hole[::-1]], lambda zz, y: (s * (WALL - 0.008), y, zz), (-s, 0, 0), alloy, METAL, rough=ANODISED)
    a = [(s * WALL, y, zz) for zz, y in frame]
    b = [(s * (WALL - 0.008), y, zz) for zz, y in frame]
    join(a, b, alloy, METAL, center=(s * 1.4, WIN_Y, z), rough=ANODISED)
    if lod < 2:
        # Mid transom and the top latch of the hopper sash.
        y = WIN_Y + 0.07
        half = (w - 2 * WIN_IN) / 2
        box(s * 1.418, s * 1.445, y - 0.016, y + 0.016, z - half - 0.002, z + half + 0.002, alloy, METAL, rough=ANODISED)
        if lod == 0:
            top = WIN_Y + WIN_H / 2 - WIN_IN
            box(s * 1.40, s * 1.425, top - 0.04, top + 0.002, z - 0.06, z + 0.06, "b0b4b7", METAL, rough=POLISHED)
            box(s * 1.39, s * 1.40, top - 0.032, top - 0.012, z - 0.03, z + 0.03, "8d9296", METAL, rough=POLISHED)


def cove(s, z0, z1, ad=None):
    """Sloped advert panel from the liner top to the ceiling, with the screwed trim rail."""
    a0, a1 = (X(s, 0), COVE), (X(s, WALL - COVE_X), CEIL)
    du, dv = (WALL - COVE_X), CEIL - COVE
    n = Vector((-s * dv, -du, 0)).normalized()
    segs = max(1, round((z1 - z0) / (0.5 if lod < 2 else 4)))
    for k in range(segs):
        za, zb = z0 + (z1 - z0) * k / segs, z0 + (z1 - z0) * (k + 1) / segs
        pts = [(a0[0], a0[1], za), (a0[0], a0[1], zb), (a1[0], a1[1], zb), (a1[0], a1[1], za)]
        face(pts, cove_c, PANEL, normal=n, rough=SATIN)
    box(X(s, 0), X(s, 0.028), COVE - 0.03, COVE + 0.004, z0, z1, alloy, METAL, rough=ANODISED)
    if lod == 0:
        k = z0 + 0.15
        while k < z1 - 0.1:
            turned((X(s, 0.028), COVE - 0.013, k), (-s, 0, 0), [(0, 0.005), (0.002, 0.004)], "8d9296", METAL, n=6)
            k += 0.45
    if ad:
        name, z, w = ad
        mid = Vector(((a0[0] + a1[0]) / 2, (a0[1] + a1[1]) / 2, z))
        up = Vector((a1[0] - a0[0], a1[1] - a0[1], 0)).normalized()
        right = Vector((0, 0, s))
        printed(name, mid, right, up, w, 0.163, lift=0.003)


def ceiling_strip(start, end):
    # Centre panel, light housings with diffusers, black return slots, coving joins.
    face([(-COVE_X, CEIL, start), (COVE_X, CEIL, start), (COVE_X, CEIL, end), (-COVE_X, CEIL, end)], ceiling, normal=(0, -1, 0), rough=SATIN)
    for s in (-1, 1):
        x0, x1 = LIGHT_X
        y = CEIL - 0.0505
        a, b = s * (x0 + 0.012), s * (x1 - 0.012)
        segs = max(1, round((end - start) / (0.5 if lod == 0 else 2)))
        for k in range(segs):
            z0 = start + (end - start) * k / segs
            z1 = start + (end - start) * (k + 1) / segs
            box(s * x0, s * x1, CEIL - 0.05, CEIL, z0, z1, housing, rough=SATIN, skip=("+y",) + (("-z",) if k else ()) + (("+z",) if k < segs - 1 else ()))
            face(
                [(a, y, z0), (b, y, z0), (b, y, z1), (a, y, z1)],
                "ffffff",
                LIGHT,
                uv=[(0, z0 / 0.25), (1, z0 / 0.25), (1, z1 / 0.25), (0, z1 / 0.25)],
                normal=(0, -1, 0),
            )
        if lod < 2:
            z = start
            while z < end - 0.05:
                z1 = min(end, z + 1.0)
                printed("slots", ((s * 1.005), CEIL, (z + z1) / 2), (0, 0, 1), (-1, 0, 0), z1 - z, 0.045, lift=0.0015, crop=(0, 0, (z1 - z) / 1.0, 1))
                z = z1


def louvre(z):
    w, d = 0.56, 0.9
    if lod == 0:
        box(-w / 2, w / 2, CEIL - 0.022, CEIL, z - d / 2, z + d / 2, "b9bec1", METAL, rough=ANODISED, skip=("+y",))
        y = CEIL - 0.023
        face([(-w / 2 + 0.03, y, z - d / 2 + 0.03), (w / 2 - 0.03, y, z - d / 2 + 0.03), (w / 2 - 0.03, y, z + d / 2 - 0.03), (-w / 2 + 0.03, y, z + d / 2 - 0.03)], "2a2e31", rough=MATTE, normal=(0, -1, 0))
        for k in range(11):
            x = -w / 2 + 0.05 + k * (w - 0.1) / 10
            bar((x, y - 0.001, z - d / 2 + 0.03), (x, y - 0.001, z + d / 2 - 0.03), 0.04, 0.003, "a7adb0", METAL, rough=ANODISED, side=(0.3, -1, 0))
    else:
        printed("louvre", (0, CEIL, z), (1, 0, 0), (0, 0, 1), w, d, lift=0.003)


def speaker(x, z):
    printed("speaker", (x, CEIL, z), (1, 0, 0), (0, 0, 1), 0.18, 0.18, lift=0.0025)


def floor(start, end):
    if lod == 0:
        xs = [-WALL + i * (2 * WALL) / 14 for i in range(15)]
        nz = max(1, round((end - start) / 0.4))
        zs = [start + (end - start) * k / nz for k in range(nz + 1)]
        for i in range(14):
            for k in range(nz):
                face([(xs[i], F, zs[k]), (xs[i + 1], F, zs[k]), (xs[i + 1], F, zs[k + 1]), (xs[i], F, zs[k + 1])], floor_c, FLOOR, normal=(0, 1, 0), rough=SATIN)
    else:
        face([(-WALL, F, start), (WALL, F, start), (WALL, F, end), (-WALL, F, end)], floor_c, FLOOR, normal=(0, 1, 0), rough=SATIN)


# Bench cross-section (u in from the liner, height): moulded FRP shell, about 12 mm thick.
TOP = [(0.0, 2.0), (0.035, 2.005), (0.05, 1.985), (0.06, 1.86), (0.075, 1.72), (0.092, 1.615), (0.115, 1.565),
       (0.17, 1.552), (0.30, 1.547), (0.40, 1.552), (0.445, 1.548), (0.468, 1.532), (0.47, 1.512)]
UNDER = [(0.455, 1.502), (0.43, 1.506), (0.30, 1.512), (0.16, 1.515), (0.10, 1.53), (0.072, 1.6), (0.058, 1.72),
         (0.045, 1.86), (0.036, 1.97), (0.0, 1.975)]


def bench(s, z0, z1, seats):
    pitch = (z1 - z0) / seats
    prof = TOP + UNDER if lod == 0 else [TOP[i] for i in (0, 2, 4, 6, 7, 9, 11, 12)] + [UNDER[i] for i in (0, 3, 5, 7, 9)]
    steps = 8 if lod == 0 else 1

    def dish(t, u, v):
        # Each seat dishes down on the pan and the back curves into a soft rib at the joints.
        q = (t - z0) / pitch
        f = q - int(q) if q < seats else 1.0
        bowl = sin(pi * f) ** 2
        du = dv = 0
        if lod == 0:
            if 0.12 < u < 0.43 and v < 1.6:
                dv = -0.016 * bowl * sin(pi * min(1, (u - 0.12) / 0.31))
            if u < 0.095 and v > 1.6:
                du = 0.012 * bowl * sin(pi * min(1, (v - 1.6) / 0.4))
        return u + du, v + dv

    zs = [z0 + (z1 - z0) * k / (seats * steps) for k in range(seats * steps + 1)]
    sgn = 1 if sum(prof[i][0] * prof[i - 1][1] - prof[i - 1][0] * prof[i][1] for i in range(len(prof))) < 0 else -1
    rings = [[(X(s, dish(z, u, v)[0]), dish(z, u, v)[1], z) for u, v in prof] for z in zs]
    for i in range(len(rings) - 1):
        mid = (zs[i] + zs[i + 1]) / 2

        def centre(k, mid=mid):
            # A point just inside the profile, to the left of a counter-clockwise edge.
            q = (k + 1) % len(prof)
            u, v = (prof[k][0] + prof[q][0]) / 2, (prof[k][1] + prof[q][1]) / 2
            du, dv = prof[q][0] - prof[k][0], prof[q][1] - prof[k][1]
            return (X(s, u - sgn * dv * 0.0005), v + sgn * du * 0.0005, mid)

        join(rings[i], rings[i + 1], lime, PANEL, center=centre, rough=GLOSS)
    loops = [[Vector((u, v, 0)) for u, v in prof]]
    for tri in tessellate_polygon(loops):
        face([rings[0][i] for i in tri], lime, PANEL, normal=(0, 0, -1), rough=GLOSS)
        face([rings[-1][i] for i in tri], lime, PANEL, normal=(0, 0, 1), rough=GLOSS)
    # Heater cover below, set back so the floor shows under the seat.
    box(X(s, 0), X(s, 0.17), F + 0.06, 1.522, z0 + 0.03, z1 - 0.03, heater, rough=MATTE, skip=("+x" if s > 0 else "-x",))
    if lod == 0:
        for k in range(int((z1 - z0) / 0.06)):
            z = z0 + 0.06 + k * 0.06
            if z < z1 - 0.08:
                box(X(s, 0.17), X(s, 0.172), F + 0.18, F + 0.32, z - 0.012, z + 0.012, "3d4245", rough=MATTE)


def screen(s, z, d):
    """End screen at a bench end: white laminate quarter-round, black edge, bolts. d = +1 faces +z."""
    n = 10 if lod == 0 else 4
    def outline(inset):
        r = 0.40 - inset
        pts = [(0.0, 1.235 + inset), (0.50 - inset, 1.235 + inset), (0.50 - inset, 1.62)]
        pts += [(0.10 + r * cos(a), 1.62 + r * sin(a) * (0.40 - inset * 0.5) / max(r, 1e-3)) for a in (k * (pi / 2) / n for k in range(1, n))]
        pts += [(0.10, 2.02 - inset), (0.0, 2.02 - inset)]
        return pts
    to3d = lambda u, v, t: (X(s, u), v, z + d * t)
    # Satin aluminium edge band, not a black rim that reads as an outline.
    extrude(outline(0), to3d, 0.0, 0.02, "a9adb0", METAL, rough=ANODISED)
    if lod < 2:
        extrude(outline(0.005), to3d, -0.002, 0.022, white, rough=GLOSS)
        if lod == 0:
            for u, v in [(0.44, 1.30), (0.44, 1.56), (0.12, 1.95)]:
                turned(to3d(u, v, 0.022), (0, 0, d), [(0, 0.008), (0.003, 0.007), (0.004, 0.004)], "c4c8cb", METAL, n=8)
    return to3d


def handrail(s, z, d):
    """Polished tube from the liner flange, over and down round the end screen into a bracket."""
    path = [(X(s, 0.0), 2.95, z), (X(s, 0.30), 2.95, z), (X(s, 0.47), 2.70, z), (X(s, 0.47), 1.40, z), (X(s, 0.36), 1.27, z)]
    pts = bend(path, 0.16)
    pipe(pts, 0.016, caps=False)
    turned((X(s, 0), 2.95, z), (-s, 0, 0), [(0, 0.028), (0.006, 0.028), (0.009, 0.022), (0.03, 0.019), (0.035, 0.0165)], stainless, n=16 if lod == 0 else 8)
    # Bracket into the bench underside.
    box(X(s, 0.30), X(s, 0.38), 1.25, 1.515, z - 0.02, z + 0.02, casting, METAL, rough=BLASTED)


def tipup(s, z0, z1, door_end):
    """Fold-up priority seats in the short end bay (the white flip seat right of the door in
    the photo): laminate backs on the liner, hinge housings, the door-side pan let down."""
    w = 0.46
    for k, zc in enumerate((z0 + (z1 - z0) * 0.25, z0 + (z1 - z0) * 0.75)):
        down = abs(zc - door_end) < (z1 - z0) / 2
        box(X(s, 0), X(s, 0.035), 1.74, 2.22, zc - w / 2, zc + w / 2, white, rough=GLOSS, skip=("+x" if s > 0 else "-x",))
        box(X(s, 0), X(s, 0.075), 1.50, 1.585, zc - w / 2 + 0.02, zc + w / 2 - 0.02, "b9bec1", METAL, rough=ANODISED, skip=("+x" if s > 0 else "-x",))
        if down:
            box(X(s, 0.075), X(s, 0.47), 1.538, 1.578, zc - w / 2 + 0.01, zc + w / 2 - 0.01, "dfe1e2", rough=GLOSS)
            box(X(s, 0.44), X(s, 0.47), 1.505, 1.538, zc - w / 2 + 0.01, zc + w / 2 - 0.01, "c9ccce", rough=GLOSS)
        else:
            box(X(s, 0.035), X(s, 0.075), 1.585, 1.975, zc - w / 2 + 0.01, zc + w / 2 - 0.01, "dfe1e2", rough=GLOSS)


def door_pocket(s, c, d):
    """Closed pocket the leaf on side d parks in: linings on the liner's back and inside the
    shell skin, top and bottom caps and an end cap past the leaf's travel, all facing in, so
    an open or moving leaf never shows the inside of the wall or a culled back face."""
    za, zb = c + d * (DOOR_HALF - JAMB), c + d * POCKET
    y0, y1 = F, 3.222
    xi, xo = s * POCKET_IN, s * POCKET_OUT
    tint = "3b3f43"
    face([(xi, y0, za), (xi, y0, zb), (xi, y1, zb), (xi, y1, za)], tint, PANEL, normal=(s, 0, 0), rough=MATTE)
    # The outer lining starts behind the shell's door reveal (0.76 m out at x 1.468), not at the
    # jamb: in the doorway its back would face anyone outside.
    zr = c + d * (DOOR_HALF + 0.03)
    face([(xo, y0, zr), (xo, y0, zb), (xo, y1, zb), (xo, y1, zr)], tint, PANEL, normal=(-s, 0, 0), rough=MATTE)
    face([(xi, y0, zb), (xo, y0, zb), (xo, y1, zb), (xi, y1, zb)], tint, PANEL, normal=(0, 0, -d), rough=MATTE)
    # Square off the shell opening's r 0.1 corners from inside: past the square saloon frame the
    # arcs showed against open sky. The fills sit at the reveal's inner edge (x 1.451), on the
    # shell's own corner points, so from outside they stay behind the skin and reveal.
    n = 9 if lod == 0 else 5
    xf = s * 1.4505
    for yc, j in ((3.102, 1), (1.200, -1)):
        corner = (c + d * 0.732, yc + j * 0.1)
        arc = [(c + d * (0.632 + 0.1 * cos(t * pi / 2 / n)), yc + j * 0.1 * sin(t * pi / 2 / n)) for t in range(n + 1)]
        if j > 0:  # up to the pocket's top cap (behind the head rubber), which holds it
            outline = [(c + d * 0.732, 3.222)] + arc + [(c + d * 0.632, 3.222)]
        else:
            outline = [corner] + arc
        plate(outline, [], lambda zz, y: (xf, y, zz), (-s, 0, 0), tint, PANEL, rough=MATTE)
    face([(xi, y1, za), (xo, y1, za), (xo, y1, zb), (xi, y1, zb)], tint, PANEL, normal=(0, -1, 0), rough=MATTE)
    face([(xi, y0, za), (xo, y0, za), (xo, y0, zb), (xi, y0, zb)], tint, PANEL, normal=(0, 1, 0), rough=MATTE)


def door_bay(s, c, number, start, end):
    """Door bay after the reference photos (Docs/Features/train/refs): silver jamb pillars with
    a raised rib, rubber seals to the leaves, hung pull handles and chamfered ID boxes, the deep header box over the door head with two LCDs, the
    emergency instructions and a blank access panel, and the intercom right of the door."""
    side = "A" if s < 0 else "B"
    right = Vector((0, 0, s))  # to the right of someone facing this wall from the aisle
    for d in (-1, 1):
        z0, z1 = sorted((c + d * (DOOR_HALF - JAMB), c + d * (DOOR_HALF + 0.055)))
        zc = (z0 + z1) / 2
        box(X(s, 0), X(s, 0.065), F, HEAD_Y, z0, z1, alloy, METAL, rough=ANODISED, skip=("+x" if s > 0 else "-x",))
        door_pocket(s, c, d)
        if lod == 2:
            continue
        # Raised rib on the door-side edge of the pillar's flat face (two stepped layers in the
        # photo), countersunk screws down it.
        ra, rb = c + d * (DOOR_HALF - JAMB), c + d * (DOOR_HALF - JAMB + RIB)
        wall_side = "+x" if s > 0 else "-x"
        box(X(s, 0.065), X(s, 0.065 + RIB_U), F, HEAD_Y, ra, rb, "d6dadd", METAL, rough=ANODISED, skip=(wall_side, "-y", "+y"))
        rz = (ra + rb) / 2
        if lod == 0:
            for k in range(4):
                turned((X(s, 0.065 + RIB_U - 0.0005), F + 0.27 + k * 0.52, rz), (-s, 0, 0), [(0, 0.0034), (0.0017, 0.002)], "c9cdd0", METAL, n=6)
        # Rubber seal in the gap between the pillar and the leaf, full leaf height: a dark strip
        # on the pillar's door-side face from just proud of the leaf to half the pillar's depth,
        # its front corner chamfered.
        g = DOOR_HALF - JAMB
        seal = [(g + 0.003, -0.016), (g - 0.016, -0.016), (g - 0.016, 0.026), (g - 0.010, 0.034), (g + 0.003, 0.034)]
        extrude(seal, lambda a, u, y: (X(s, u), y, c + d * a), F + 0.004, HEAD_Y - HEAD_TRIM + 0.002, rubber, rough=RUBBER)
        if lod == 2:
            continue
        # Door-ID box at the head of each pillar, under the header, on the wall side of the rib:
        # a boxy housing with a chamfered front holding the label, screws on the chamfer.
        top = HEAD_Y
        za, zb = sorted((rb + d * 0.002, c + d * (DOOR_HALF + 0.055 + 0.035)))
        poly = [(-0.01, top - 0.13), (0.045, top - 0.13), (0.11, top - 0.05), (0.11, top + 0.004), (-0.01, top + 0.004)]
        extrude(poly, lambda u, v, t: (X(s, u), v, t), za, zb, "a7adb1", METAL, rough=ANODISED)
        slope = Vector((-s * 0.065, 0.08, 0)).normalized()
        mid = Vector((X(s, 0.0775), top - 0.09, (za + zb) / 2))
        printed(f"id{side}{number}", mid, right, slope, 0.05, 0.062, lift=0.0015)
        if lod == 0:
            nrm = right.cross(slope)
            for k in (-1, 1):
                p = mid + slope * 0.042 + right * k * (zb - za) * 0.36
                turned(p - nrm * 0.0005, nrm, [(0, 0.0032), (0.0016, 0.0019)], "c9cdd0", METAL, n=6)
        # Pull handle beside the door, as in the photo: a slim stainless bar 10 cm off the wall,
        # hanging past the pillar's wall-side edge, its top bent over into a standoff on a flat
        # bracket plate screwed to the pillar face, its bottom end rounded.
        e = DOOR_HALF + 0.055
        zb_ = c + d * (e + 0.04)
        ub, r = 0.105, 0.0115
        ht, hb = 2.58, 2.05  # 0.53 m bar; its end clears the bench end screen's top (2.02)
        box(X(s, 0.065), X(s, 0.072), ht - 0.03, ht + 0.03, c + d * (e - 0.05), c + d * (e - 0.004), "c4c9cd", METAL, rough=POLISHED, skip=(wall_side,))
        # Standoff block on the plate; the bar's bent top ends inside it.
        box(X(s, 0.0685), X(s, ub + r + 0.003), ht - 0.016, ht + 0.016, c + d * (e - 0.036), c + d * (e + 0.002), "c4c9cd", METAL, rough=POLISHED)
        path = [(X(s, ub), hb, zb_), (X(s, ub), ht, zb_), (X(s, ub), ht, c + d * (e - 0.014))]
        pipe(bend(path, 0.03, steps=4 if lod == 0 else 2), r, "e4e7ea", n=12 if lod == 0 else 6, caps=False)
        if lod == 0:
            for k in (0.04, 0.026):
                turned((X(s, 0.0715), ht + 0.023, c + d * (e - k)), (-s, 0, 0), [(0, 0.0034), (0.0017, 0.002)], "d2d5d8", METAL, n=6)
        turned((X(s, ub), hb, zb_), (0, -1, 0), [(0, r), (r * 0.5, r * 0.87), (r * 0.87, r * 0.5), (r, 0.0015)], "e4e7ea", n=12 if lod == 0 else 6)
    # Head trim: the frame's top, square, below the shell opening's rounded corners.
    h = DOOR_HALF - JAMB
    box(X(s, 0), X(s, 0.065), HEAD_Y - HEAD_TRIM, HEAD_Y, c - h, c + h, alloy, METAL, rough=ANODISED)
    # Rubber seal along the head, between the trim and the leaves' top edge.
    box(X(s, -0.013), X(s, 0.010), HEAD_Y - HEAD_TRIM - 0.012, HEAD_Y - HEAD_TRIM + 0.005, c - h + 0.008, c + h - 0.008, rubber, rough=RUBBER)
    # Sill plate where the floor meets the leaves.
    box(X(s, -0.03), X(s, 0.07), F, F + 0.006, c - DOOR_HALF, c + DOOR_HALF, "b8bcbf", METAL, rough=BLASTED)
    # Header box on the door head, wider than the doors; its top meets the cove.
    # The front stops where it meets the cove slope (HEAD_CUT, 3.604): run on to HEAD_TOP behind
    # the slope, the section folded over itself and its end caps z-fought.
    cut = COVE + HEAD_U / (WALL - COVE_X) * (CEIL - COVE)
    sec = [(0, HEAD_Y), (HEAD_U, HEAD_Y), (HEAD_U, cut), (0, COVE)]
    hz0, hz1 = max(start, c - HEAD_HALF), min(end, c + HEAD_HALF)
    extrude(sec, lambda u, v, t: (X(s, u), v, t), hz0, hz1, header_c, rough=SATIN)
    du, dv = WALL - COVE_X - HEAD_U, CEIL - cut
    n = Vector((-s * dv, -du, 0)).normalized()
    face([(X(s, HEAD_U), cut, hz0), (X(s, HEAD_U), cut, hz1), (X(s, WALL - COVE_X), CEIL, hz1), (X(s, WALL - COVE_X), CEIL, hz0)], cove_c, normal=n, rough=SATIN)
    face_x = X(s, HEAD_U)
    nrm = Vector((-s, 0, 0))
    mid_y = (HEAD_Y + HEAD_TOP) / 2

    def at(r):
        return c + s * r

    def fits(r, w):
        return hz0 + 0.01 <= min(at(r - w / 2), at(r + w / 2)) and max(at(r - w / 2), at(r + w / 2)) <= hz1 - 0.01

    # Placed as fractions of the photo's header: the big next-station screen left of centre,
    # the split screen right of it, then the orange emergency instructions and a blank panel.
    for k, (r, cy, w, h, sw, sh) in enumerate([(-0.24, 3.416, 0.595, 0.33, 0.565, 0.30), (0.50, 3.405, 0.50, 0.285, 0.475, 0.2525)]):
        if not fits(r, w):
            continue
        ctr = Vector((face_x, cy, at(r)))
        corners = lambda w, h, l: [ctr + nrm * l + right * w * i + Vector((0, h, 0)) * j for i, j in ((-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5))]
        face(corners(w, h, 0.0015), bezel, PANEL, normal=nrm, rough=GLOSS)
        u0, u1 = (0.0, LCD_SPLIT) if k == 0 else (LCD_SPLIT, 1.0)
        face(corners(sw, sh, 0.003), "ffffff", LCD, uv=[(u0, 0), (u1, 0), (u1, 1), (u0, 1)], normal=nrm)
    if lod < 2:
        if fits(0.855, 0.19):
            printed("emopen", (face_x, 3.40, at(0.855)), right, (0, 1, 0), 0.19, 0.30, lift=0.0015)
        if fits(1.05, 0.17):
            # Recessed blank access panel: a raised rim round a plain face, a small lock.
            cy = 3.41
            for dz, dy, w, h in [(0, 0.156, 0.16, 0.008), (0, -0.156, 0.16, 0.008), (-0.076, 0, 0.008, 0.32), (0.076, 0, 0.008, 0.32)]:
                zc = at(1.05 + dz)
                box(face_x, face_x - s * 0.005, cy + dy - h / 2, cy + dy + h / 2, zc - w / 2, zc + w / 2, "d7d5cd", rough=SATIN)
            face([(face_x - s * 0.0008, cy + y, at(1.05) + right.z * zz) for zz, y in ((-0.072, -0.152), (0.072, -0.152), (0.072, 0.152), (-0.072, 0.152))], "f2f1ec", normal=nrm, rough=SATIN)
            if lod == 0:
                printed("black", (face_x, cy - 0.10, at(1.095)), right, (0, 1, 0), 0.010, 0.02, lift=0.0018)
    # Exit sign on the header end cap nearer the car centre.
    if lod == 0 and number in (2, 3):
        zc = hz1 if number == 2 else hz0
        printed("exit", (X(s, 0.10), mid_y, zc), ((1 if number == 2 else -1), 0, 0), (0, 1, 0), 0.17, 0.077, lift=0.0015)
    # Emergency call label and intercom panel on the wall right of the door, past the pull
    # handle that hangs off the pillar; left of it where the priority sign takes that wall.
    zc = at(1.0)
    if not 3 < zc < 17:
        zc = at(-1.0)
    if lod < 2 and min(start, end) + 0.1 < zc < max(start, end) - 0.1:
        box(X(s, 0), X(s, 0.05), 2.30, 2.75, zc - 0.085, zc + 0.085, pillar, rough=SATIN, skip=("+x" if s > 0 else "-x",))
        printed("call", (X(s, 0), 2.84, zc), right, (0, 1, 0), 0.11, 0.155, lift=0.0015)
        # Speaker grille in a dark surround, then the call button in a square bezel.
        box(X(s, 0.05), X(s, 0.054), 2.585, 2.675, zc - 0.045, zc + 0.045, "55595d", rough=MATTE)
        printed("speaker", (X(s, 0.054), 2.63, zc), right, (0, 1, 0), 0.078, 0.078, lift=0.0012)
        box(X(s, 0.05), X(s, 0.058), 2.445, 2.505, zc - 0.03, zc + 0.03, "b9bec1", METAL, rough=ANODISED)
        box(X(s, 0.058), X(s, 0.066), 2.457, 2.493, zc - 0.018, zc + 0.018, "b3201f", rough=GLOSS)


def inked(points, tint, normal, tile="white"):
    """Plain print geometry: every corner samples one fill tile, tinted per vertex."""
    x, y, rw, rh = RECTS[tile]
    W, H = ATLAS
    u, v = (x + rw / 2) / W, 1 - (y + rh / 2) / H
    face(points, tint, PRINT, [(u, v)] * len(points), normal=normal, rough=RUBBER)


def door_decals(s, c, slide):
    """Inner face of both leaves, after the photo: black gasket round each window, finger
    pulls by the seam, the caution strip on the left leaf, do-not-lean on the right, and a
    keep-hands-away sticker on each pane by the jamb. Platform side leaves slide."""
    global layout
    old = layout
    x = s * 1.4245
    right = Vector((0, 0, s))
    nrm = (-s, 0, 0)
    for d in (-1, 1):
        if slide:
            layout = "SlideA" if d < 0 else "SlideB"
        z = c + d * 0.382
        left = d * s < 0
        lift = 0.0005
        # Saloon face of the leaf: clean brushed stainless, grain upright, over the shell's
        # weathered exterior leaf. Its opening covers the window reveal (the pane sits 0.034
        # inside the 0.503 x 1.108 m, r 0.142 opening), leaving a 10 mm grey gasket at the glass.
        n = 8 if lod == 0 else 4
        hole = rounded(z, 2.538, 0.451, 1.056, 0.116, n=n)
        za, zb = sorted((c + d * 0.027, c + d * (DOOR_HALF + 0.02)))
        plate([(za, 1.095), (zb, 1.095), (zb, 3.207), (za, 3.207)], [hole[::-1]], lambda zz, y: (s * 1.4252, y, zz), nrm, stainless, METAL, rough=SATIN)
        inner = rounded(z, 2.538, 0.431, 1.036, 0.106, n=n)
        for i in range(len(hole)):
            k = (i + 1) % len(hole)
            inked([(x, hole[i][1], hole[i][0]), (x, hole[k][1], hole[k][0]), (x, inner[k][1], inner[k][0]), (x, inner[i][1], inner[i][0])], "3d4145", nrm, "black")
        # Black rubber nosing down the meeting edge, half on each leaf.
        e0, e1 = c + d * 0.0005, c + d * 0.027
        inked([(x, 1.095, e0), (x, 1.095, e1), (x, 3.207, e1), (x, 3.207, e0)], "16181a", nrm, "black")
        if left:
            printed("gap", (x, 3.15, z), right, (0, 1, 0), 0.58, 0.085, lift)
        else:
            printed("lean", (x, 3.15, z + s * 0.02), right, (0, 1, 0), 0.24, 0.085, lift)
        # Keep hands away, on the glass by the jamb.
        printed("hands", (s * 1.4315, 2.48, z + d * 0.15), right, (0, 1, 0), 0.085, 0.13, lift)
        if lod == 0:
            # Recessed finger pull by the seam, at the window's lower third.
            pz = c + d * 0.075
            inked([(x - s * 0.0002, y, zz) for zz, y in rounded(pz, 2.07, 0.03, 0.085, 0.014, n=4)], "9da2a5", nrm)
            inked([(x - s * 0.0004, y, zz) for zz, y in rounded(pz, 2.07, 0.018, 0.07, 0.008, n=4)], "202325", nrm, "black")
    layout = old


def rails(start, end, near, far):
    """Two longitudinal rails on folded hangers, cross-bars and stanchions at each door."""
    z0, z1 = start + (0.3 if near else 0), end - (0.3 if far else 0)
    doors = [c for c in DOORS if start < c < end]
    for s in (-1, 1):
        x = s * RAIL_X
        pipe([(x, RAIL_Y, z0), (x, RAIL_Y, z1)], RAIL_R)
        hangers = [z0 + 0.04] + [z for z in [start + 1.0 + k * 1.6 for k in range(13)] if z0 + 0.3 < z < z1 - 0.3 and all(abs(z - c) > 0.15 for c in doors)] + [z1 - 0.04]
        for z in hangers:
            top = (s * 0.95, CEIL, z)
            low = (s * (RAIL_X - 0.004), RAIL_Y + RAIL_R - 0.002, z)
            bar(top, low, 0.045, 0.006, housing, PANEL, rough=SATIN)
            if lod < 2:
                box(s * 0.925, s * 0.975, CEIL - 0.006, CEIL, z - 0.035, z + 0.035, housing, rough=SATIN, skip=("+y",))
                pipe([(x, RAIL_Y, z - 0.024), (x, RAIL_Y, z + 0.024)], RAIL_R + 0.004, casting, rough=BLASTED)
        yield s, hangers
    for c in doors:
        pipe([(-RAIL_X, RAIL_Y, c), (RAIL_X, RAIL_Y, c)], RAIL_R, caps=False)
        pipe([(0, F, c), (0, RAIL_Y, c)], 0.019)
        if lod < 2:
            # Bead-blasted T and cross castings, and the floor collar.
            box(-0.045, 0.045, RAIL_Y - 0.07, RAIL_Y + 0.025, c - 0.028, c + 0.028, casting, METAL, rough=BLASTED)
            for s in (-1, 1):
                box(s * (RAIL_X - 0.03), s * (RAIL_X + 0.03), RAIL_Y - 0.025, RAIL_Y + 0.025, c - 0.028, c + 0.028, casting, METAL, rough=BLASTED)
            turned((0, F, c), (0, 1, 0), [(0, 0.045), (0.008, 0.045), (0.014, 0.035), (0.045, 0.024), (0.06, 0.02)], stainless)
            if lod == 0:
                for s in (-1, 1):
                    turned((s * 0.045, RAIL_Y - 0.04, c), (s, 0, 0), [(0, 0.008), (0.003, 0.006)], "8d9296", METAL, n=8)
                    turned((s * RAIL_X, RAIL_Y + 0.025, c), (0, 1, 0), [(0, 0.008), (0.003, 0.006)], "8d9296", METAL, n=8)


def strap(s, z):
    global pivot
    x = s * RAIL_X
    pivot = (x, RAIL_Y, z, random.random())
    pivots[layout].append(pivot)
    box(x - 0.021, x + 0.021, RAIL_Y - 0.024, RAIL_Y + 0.022, z - 0.018, z + 0.018, strap_c, STRAP, rough=MATTE)
    R, r, cy = 0.05, 0.009, RING_Y
    box(x - 0.003, x + 0.003, cy + R - 0.005, RAIL_Y - 0.02, z - 0.015, z + 0.015, strap_c, STRAP, rough=MATTE)
    if lod == 0:
        box(x - 0.008, x + 0.008, RAIL_Y - 0.12, RAIL_Y - 0.06, z - 0.019, z + 0.019, "9aa0a4", STRAP, rough=SATIN)
        for y in (RAIL_Y - 0.105, RAIL_Y - 0.075):
            box(x - 0.0095, x + 0.0095, y - 0.004, y + 0.004, z - 0.004, z + 0.004, "6f7579", STRAP, rough=SATIN)
    # Ring: 24 x 8 at LOD0 (was 18 x 6, whose 60 degree facets were auto-sharpened into a twisted
    # hexagon), 10 x 6 at LOD1 (was 8 x 4). One smoothing group, so it shades round.
    global SMOOTH
    n, m = (24, 8) if lod == 0 else (10, 6)
    rings = []
    group = next(_smooth_ids)
    for i in range(n):
        a = i * 2 * pi / n
        cz, cyy = z + R * sin(a), cy + R * cos(a)
        rings.append([(x + r * sin(b), cyy + r * cos(b) * cos(a), cz + r * cos(b) * sin(a)) for b in (j * 2 * pi / m for j in range(m))])
    for i in range(n):
        a = i * 2 * pi / n
        b = (i + 0.5) * 2 * pi / n
        SMOOTH = group
        join(rings[i], rings[(i + 1) % n], ring_c, STRAP, center=(x, cy + R * cos(b), z + R * sin(b)), rough=SATIN)
        SMOOTH = 0
    pivot = None


def straps(start, end, hangers):
    doors = [c for c in DOORS if start < c < end]
    for s in (-1, 1):
        z = start + 0.55
        while z < end - 0.5:
            clear = all(abs(z - h) > 0.08 for h in hangers[s]) and all(abs(z - c) > 0.07 for c in doors)
            if clear:
                strap(s, z)
            z += 0.36


def gangway_end(zb, d):
    """Coupled end after the end-door photos: the cream end wall with a silver frame round a
    manual sliding door, shown closed; its brushed stainless leaf with a tall rounded window
    (dark gasket, bright inner ring, glass, the do-not-stay sticker) and a D pull with end
    brackets on its leading edge, both faces; a stainless panel facing the gangway and a dark
    lining from it back to the body end's opening. zb is the body end, d points into the car."""
    zw = zb + d * END_DOOR  # end wall and leaf mid-plane
    zv = zw - d * 0.012  # gangway-side panel
    hx, top = END_HALF, END_TOP
    right = (d, 0, 0)  # for someone in the car facing the door
    at = lambda z: (lambda x, y: (x, y, z))
    poly = [(-WALL, F), (-hx, F), (-hx, top), (hx, top), (hx, F), (WALL, F), (WALL, COVE), (COVE_X, CEIL), (-COVE_X, CEIL), (-WALL, COVE)]
    plate(poly, [], at(zw), (0, 0, d), liner)
    steel = "bfc3c6"
    plate([(-OPEN_X, F), (-hx, F), (-hx, top), (hx, top), (hx, F), (OPEN_X, F), (OPEN_X, OPEN_TOP), (-OPEN_X, OPEN_TOP)], [], at(zv), (0, 0, -d), steel, METAL, rough=SATIN)
    # Lining from the gangway panel back to the body end, continuing the bellows' inner lining.
    lining = "3c4044"
    z0, z1 = sorted((zb, zv))
    for s in (-1, 1):
        face([(s * OPEN_X, F, z0), (s * OPEN_X, F, z1), (s * OPEN_X, OPEN_TOP, z1), (s * OPEN_X, OPEN_TOP, z0)], lining, normal=(-s, 0, 0), rough=MATTE)
    face([(-OPEN_X, OPEN_TOP, z0), (OPEN_X, OPEN_TOP, z0), (OPEN_X, OPEN_TOP, z1), (-OPEN_X, OPEN_TOP, z1)], lining, normal=(0, -1, 0), rough=MATTE)
    # Frame: jambs and head, proud of the wall into the car, set just behind the gangway panel.
    fa, fb = zv + d * 0.002, zw + d * 0.03
    for s in (-1, 1):
        box(s * hx, s * (hx + 0.07), F, top + 0.07, fa, fb, alloy, METAL, rough=ANODISED)
    box(-hx - 0.07, hx + 0.07, top, top + 0.07, fa, fb, alloy, METAL, rough=ANODISED)
    box(-hx, hx, F, F + 0.008, zv, zw + d * 0.04, "b8bcbf", METAL, rough=BLASTED)
    # The leaf: two faces round the window, its edges and the window reveal.
    lx, y0, y1, t = hx - 0.004, F + 0.004, top - 0.004, 0.015  # its foot runs in the sill
    cx, wy0, wy1, ww, wr = END_WIN
    wx, wy, wh = -d * cx, (wy0 + wy1) / 2, wy1 - wy0
    n = 8 if lod == 0 else 4
    win = rounded(wx, wy, ww, wh, wr, n)
    leaf = [(-lx, y0), (lx, y0), (lx, y1), (-lx, y1)]
    for k in (-1, 1):
        zf = zw + k * d * t
        plate(leaf, [win], at(zf), (0, 0, k * d), "c3c7ca", METAL, rough=SATIN)
        if lod < 2:
            # Dark gasket round the glass, the bright ring inside it.
            plate(rounded(wx, wy, ww + 0.07, wh + 0.07, wr + 0.035, n), [rounded(wx, wy, ww + 0.02, wh + 0.02, wr + 0.01, n)], at(zf + k * d * 0.001), (0, 0, k * d), "1b1d1f", rough=RUBBER)
            plate(rounded(wx, wy, ww + 0.02, wh + 0.02, wr + 0.01, n), [win], at(zf + k * d * 0.002), (0, 0, k * d), "d9dcde", METAL, rough=POLISHED)
    za, zc = zw - d * t, zw + d * t
    for s in (-1, 1):
        face([(s * lx, y0, za), (s * lx, y0, zc), (s * lx, y1, zc), (s * lx, y1, za)], "b9bdc0", METAL, normal=(s, 0, 0), rough=SATIN)
    for y, ny in ((y0, -1), (y1, 1)):
        face([(-lx, y, za), (lx, y, za), (lx, y, zc), (-lx, y, zc)], "b9bdc0", METAL, normal=(0, ny, 0), rough=SATIN)
    for i in range(len(win)):
        (ax, ay), (bx, by) = win[i], win[(i + 1) % len(win)]
        mx, my = (ax + bx) / 2 - wx, (ay + by) / 2 - wy
        face([(ax, ay, za), (bx, by, za), (bx, by, zc), (ax, ay, zc)], "8d9194", METAL, normal=(-mx, -my, 0), rough=SATIN)
    plate(win, [], at(zw), (0, 0, d), "ffffff", GLASS)
    if lod < 2:
        # Do-not-stay sticker on the glass, upper part, towards the hinge side.
        printed("gangway", (wx - d * 0.05, 2.86, zw), right, (0, 1, 0), 0.20, 0.17, lift=0.001)
        # D pull on the leading edge, both faces, with square end brackets.
        hxp = d * (lx - 0.065)
        for k in (-1, 1):
            zf = zw + k * d * t
            out = k * d
            path = [(hxp, 1.96, zf - out * 0.004), (hxp, 1.96, zf + out * 0.045), (hxp, 2.42, zf + out * 0.045), (hxp, 2.42, zf - out * 0.004)]
            pipe(bend(path, 0.022, steps=4 if lod == 0 else 2), 0.011, "d8dbdd", n=12 if lod == 0 else 6, caps=False)
            for y in (1.96, 2.42):
                box(hxp - 0.016, hxp + 0.016, y - 0.026, y + 0.026, zf, zf + out * 0.014, "c9ccce", METAL, rough=POLISHED)
        printed("exit", (0.0, 3.36, zw), right, (0, 1, 0), 0.22, 0.10, lift=0.0015)
        printed("noeat", (d * 0.80, 2.45, zw), right, (0, 1, 0), 0.075, 0.19, lift=0.0015)


def build_layout(name, start, end, near, far):
    """One saloon module from `start` to `end`. `near`/`far`: a gangway end wall there."""
    global layout
    layout = name
    floor(start, end)
    ceiling_strip(start, end)
    for s in (-1, 1):
        wall(s, start, end)
        # Coves along the car; door headers take their place over the doors.
        edges = [start]
        for c in DOORS:
            if start < c < end:
                edges += [c - HEAD_HALF, c + HEAD_HALF]
        edges.append(end)
        for i, (z0, z1) in enumerate(zip(edges[::2], edges[1::2])):
            if z1 - z0 < 0.05:
                continue
            ws = windows_of(z0, z1)
            ad = None
            if ws:
                z, w = ws[0]
                ad = None if w > 1.5 else ("route", z, 1.30)
            if lod == 2 and ad and ad[0] == "route":
                ad = None
            cove(s, z0, z1, ad)
        for k, c in enumerate(DOORS):
            if start < c < end:
                door_bay(s, c, k + 1, start, end)
        # Benches: 7 seats between doors, 3 at each gangway end.
        bays = [(DOORS[i] + DOOR_HALF + 0.125, DOORS[i + 1] - DOOR_HALF - 0.125, 7) for i in range(3)]
        bays += [(0.80, 1.94, 3), (18.06, 19.20, 3)]
        for z0, z1, seats in bays:
            if not (start <= z0 and z1 <= end):
                continue
            if seats == 3:
                tipup(s, z0, z1, z1 if z1 < 10 else z0)
            elif lod == 2:
                box(X(s, 0), X(s, 0.47), 1.5, 1.555, z0, z1, lime, rough=GLOSS)
                box(X(s, 0), X(s, 0.09), 1.555, 2.0, z0, z1, lime, rough=GLOSS)
                box(X(s, 0), X(s, 0.17), F + 0.06, 1.5, z0 + 0.03, z1 - 0.03, heater, rough=MATTE)
            else:
                bench(s, z0, z1, seats)
            for d, ze in ((-1, z0), (1, z1)):
                near_door = any(abs(ze - c) < 1.4 for c in DOORS)
                screen(s, ze + d * 0.0, d)
                if lod < 2 and near_door:
                    # The bench-end rail on both sides of a door: the door photo shows its
                    # wall arm and flange left of the pillar too (no tall pole there).
                    handrail(s, ze + d * 0.045, d)
            if seats == 3 and lod < 2:
                # Teal priority sign at eye height right beside the door's pull handle, as in the
                # door photo, its arrow pointing back along the wall to the seats; the no-eating
                # sticker past it, short of the window.
                near = z1 < 3
                toward = -1 if near else 1  # seats lie this way along z
                zc = (DOORS[0] if near else DOORS[-1]) + toward * 1.045  # 5 cm clear of the handle
                tile = "priority" if toward * s < 0 else "priorityR"
                printed(tile, (X(s, 0), 2.64, zc), (0, 0, s), (0, 1, 0), 0.33, 0.24, lift=0.0015)
                printed("noeat", (X(s, 0), 2.62, zc + toward * 0.26), (0, 0, s), (0, 1, 0), 0.06, 0.15, lift=0.0015)
    # Ceiling fittings.
    for z, w in windows_of(start, end):
        louvre(z)
    if lod < 2:
        for c in DOORS:
            if start < c < end:
                for s in (-1, 1):
                    speaker(s * 0.55, c)
    # Ends.
    if near:
        gangway_end(start, 1)
    if far:
        gangway_end(end, -1)
    if lod == 2:
        return
    hangers = {}
    for s, hs in rails(start, end, near, far):
        hangers[s] = hs
    layout = name + "Straps"
    straps(start, end, hangers)
    layout = name


def bulkhead():
    """Cab cars only (the runtime collapses it in trailers): closes the raised ceiling above
    the cab partition, down to the head rail the cab keeps (3.288)."""
    global layout
    layout = "Bulk"
    poly = [(-WALL, 3.283), (WALL, 3.283), (WALL, COVE), (COVE_X, CEIL), (-COVE_X, CEIL), (-WALL, COVE)]
    plate(poly, [], lambda x, y: (x, y, SPLIT), (0, 0, 1), liner)


def door_layer():
    global layout
    if lod == 2:
        return
    for c in DOORS:
        door_decals(-1, c, True)


def fixed_door_decals():
    for c in DOORS:
        door_decals(1, c, False)


# Trailer cars use End + Body; the cab cars, whose partition stands at 2.38, use Body alone.
SPLIT = 2.38
for lod in (0, 1, 2):
    random.seed(66)
    build_layout("End", BODY_END, SPLIT, True, False)
    random.seed(67)
    build_layout("Body", SPLIT, 20 - BODY_END, False, True)
    bulkhead()
    if lod < 2:
        layout = "Fixed"
        fixed_door_decals()
    door_layer()


# ------------------------------------------------------------------ meshes, AO, export


def xyz(p):
    return (p[0], -p[2], p[1])


def smooth_tubes(mesh, faces):
    """Clears the auto-sharp flag on edges inside one smoothing group (tube walls)."""
    sharp = mesh.attributes.get("sharp_edge")
    if sharp is None or len(mesh.polygons) != len(faces):
        return
    edge_of = {e.key: e.index for e in mesh.edges}
    users = defaultdict(list)
    for poly, f in zip(mesh.polygons, faces):
        for key in poly.edge_keys:
            users[edge_of[key]].append(f[5])
    for e, flags in users.items():
        if len(flags) == 2 and flags[0] and flags[0] == flags[1]:
            sharp.data[e].value = False


def build():
    objects = []
    materials = {}
    for (part, mat, level), faces in parts.items():
        name = f"{part}_{mat}_LOD{level}"
        mesh = bpy.data.meshes.new(name)
        verts = {}
        indices = []
        vpivot = {}
        for pts, c, uv, rough, piv, _ in faces:
            idx = []
            for p in pts:
                key = tuple(round(a, 6) for a in xyz(p))
                if piv is not None:
                    key = key + (round(piv[2], 4),)
                i = verts.setdefault(key, len(verts))
                if piv is not None:
                    vpivot[i] = piv
                idx.append(i)
            indices.append(idx)
        mesh.from_pydata([k[:3] for k in verts], [], indices)
        if mesh.validate():
            print("cleaned", name)
        if mat not in materials:
            materials[mat] = surface(mat)
        mesh.materials.append(materials[mat])
        layer = mesh.uv_layers.new()
        colors = mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
        for poly, (_, c, uv, rough, _, _) in zip(mesh.polygons, faces):
            rgb = tuple(int(c[i : i + 2], 16) / 255 for i in (0, 2, 4))
            for k, coord in zip(poly.loop_indices, uv):
                layer.data[k].uv = coord
                colors.data[k].color_srgb = (*rgb, min(1.0, rough / 2))
        if vpivot:
            attr = mesh.attributes.new("_PIVOT", "FLOAT_VECTOR", "POINT")
            for i, piv in vpivot.items():
                attr.data[i].vector = piv[:3]
            seed = mesh.attributes.new("_SEED", "FLOAT", "POINT")
            for i, piv in vpivot.items():
                seed.data[i].value = piv[3]
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=radians(35))
        smooth_tubes(mesh, faces)
        mesh.update()
        ob = bpy.data.objects.new(name, mesh)
        collection.objects.link(ob)
        objects.append(ob)
    for obj in objects:
        obj.data.calc_loop_triangles()
    # Connectivity, per car layout and level, as one welded saloon. Prints and lit or
    # screen faces are checked apart: each must lie on a surface within 3.2 mm.
    for level in (0, 1, 2):
        for lay in ("End", "Body"):
            group = [o for o in objects if o.name.endswith(f"LOD{level}") and o.name.split("_")[0] in (lay, lay + "Straps") + (("Bulk",) if lay == "Body" else ())]
            solid = [o for o in group if o.name.split("_")[1] not in (PRINT, LCD, LIGHT)]
            names = [o.name for o in solid]
            for o in solid:
                o.name = "Trailer_" + o.name
            try:
                check(solid, level)
            finally:
                for o, n in zip(solid, names):
                    o.name = n
            points, polys = [], []
            for ob in solid:
                off = len(points)
                points.extend(v.co.copy() for v in ob.data.vertices)
                polys.extend(tuple(i + off for i in t.vertices) for t in ob.data.loop_triangles)
            tree = BVHTree.FromPolygons(points, polys, all_triangles=True)
            loose = 0
            for ob in group:
                if ob.name.split("_")[1] not in (PRINT, LCD, LIGHT):
                    continue
                for poly in ob.data.polygons:
                    c = poly.center
                    if tree.find_nearest(c, 0.0032)[0] is None:
                        loose += 1
                        if loose < 10:
                            print("LOOSE PRINT", ob.name, tuple(round(x, 3) for x in c))
            print("Prints", lay, level, "loose", loose)
            if loose:
                raise RuntimeError("Print off its surface")
    # Short-ray occlusion per car layout and level, baked into vertex colour.
    for obj in objects:
        obj.data.calc_loop_triangles()
    keys = {(o.name.split("_")[0].replace("Straps", ""), o.name[-1]) for o in objects}
    for lay, level in keys:
        group = [o for o in objects if o.name.endswith("LOD" + level) and o.name.split("_")[0].replace("Straps", "") == lay]
        points, polys = [], []
        for ob in group:
            off = len(points)
            points.extend(v.co.copy() for v in ob.data.vertices)
            polys.extend(tuple(i + off for i in t.vertices) for t in ob.data.loop_triangles)
        tree = BVHTree.FromPolygons(points, polys, all_triangles=True)
        rays = [(cos(i * 2.4), sin(i * 2.4), 0.25 + (i % 6) * 0.3) for i in range(14)]
        slide = lay.startswith("Slide")
        for idx, ob in enumerate(group):
            mesh = ob.data
            mat = ob.name.split("_")[1]
            # Vertex occlusion only where the triangles are small. Across the long triangles of
            # the liner, ceiling and floor plates it smears into blotches; there the game's
            # screen-space occlusion supplies the contact shadow instead.
            span = [0.0] * len(mesh.vertices)
            for t in mesh.loop_triangles:
                a, b, cc = (mesh.vertices[i].co for i in t.vertices)
                e = max((a - b).length, (b - cc).length, (cc - a).length)
                for i in t.vertices:
                    span[i] = max(span[i], e)
            attr = mesh.attributes.new("_SALOON", "FLOAT_VECTOR", "POINT")
            for v in mesh.vertices:
                n = v.normal
                occ = 0
                if not slide and mat not in (LIGHT, LCD, GLASS) and n.length > 0.1 and span[v.index] < 0.25:
                    u = n.orthogonal().normalized()
                    w = n.cross(u)
                    origin = v.co + n * 0.002
                    for x, y, z in rays:
                        dist = tree.ray_cast(origin, (x * u + y * w + z * n).normalized(), 0.3)[3]
                        if dist is not None:
                            occ += (1 - dist / 0.3) / len(rays)
                attr.data[v.index].vector = (idx, 1 - 0.45 * occ, ((idx + 1) * 0.618034) % 1)
            colors = mesh.color_attributes["Color"]
            for loop in mesh.loops:
                k = loop.index
                ao = attr.data[loop.vertex_index].vector[1]
                cc = colors.data[k].color
                colors.data[k].color = (cc[0] * ao, cc[1] * ao, cc[2] * ao, cc[3])
            # Occlusion lives in the colour; the runtime needs no per-vertex part data.
            mesh.attributes.remove(mesh.attributes["_SALOON"])
    report = defaultdict(lambda: [0, 0])
    for ob in objects:
        ob.data.calc_loop_triangles()
        lay, mat, level = ob.name.split("_")
        report[lay, level][0] += len(ob.data.loop_triangles)
        report[lay, level][1] += 1
        print(ob.name, len(ob.data.loop_triangles))
    for (lay, level), (t, d) in sorted(report.items()):
        print("TOTAL", lay, level, t, "triangles", d, "draws")
    for lay, ps in pivots.items():
        print("STRAPS", lay, len(ps))
    bpy.ops.export_scene.gltf(
        filepath=str(root.parent.parent / "public/train/saloon.glb"),
        export_format="GLB",
        export_vertex_color="ACTIVE",
        export_attributes=True,
        export_extras=True,
        export_yup=True,
        export_normals=True,
        export_image_format="WEBP",
        export_image_quality=88,
    )


build()
