"""Blender 5.2 --background --factory-startup --python tools/vehicle-preview/cng/build.py [-- render]"""
from pathlib import Path
from math import pi, sin, cos, radians
import sys
import bpy
import bmesh
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import subprocess
import shutil
import numpy as np

OUT = ROOT / 'public/vehicles'
DOC = ROOT / 'Docs/Features/vehicles'
REFS = ROOT / 'Docs/Features/traffic/refs/cng-autorickshaw'
SHOTS = DOC / 'previews/cng'
ATLAS = HERE / 'cng.png'
WORK = ROOT / '.cache/cng-projection'
WORK.mkdir(parents=True, exist_ok=True)
assert bpy.app.background and bpy.app.version[:2] == (5, 2)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
bpy.context.preferences.filepaths.save_version = 0
mat = bpy.data.materials.new('CNG • Dhaka green')
mat.use_backface_culling = True
texture = mat.node_tree.nodes.new('ShaderNodeTexImage')
texture.location = (-390, 280)
bsdf = mat.node_tree.nodes.get('Principled BSDF')
mat.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = .62
bsdf.inputs['Specular IOR Level'].default_value = .24

# Design coordinates are millimetre-scaled side camera samples (lateral,
# longitudinal, down). Fit each overhang independently of the mandated WB.
def pos(q, s, h):
    length = (s-550)*2/478
    if s < 72:
        length = -2 + (s-72)*.32/57
    if s > 550:
        length = (s-550)*.315/110
    return Vector((q*.004, length, (440-h)*.004))


def uv(name, u, v):
    """Automatic cylindrical unwrap split on the two symmetry meridians.
    Both halves include the complete front and back returns. The cap occupies
    the last row with the mudguard, shared radial wheel UVs and trim strips.
    Layout is fixed across LODs and independent of the source cameras.
    """
    if name == 'hub':
        x, y = 553 + u*1.7, 741 + v*1.7
    else:
        index = ['dark', 'trim', 'mirror', 'shadow', 'rubber'].index(name)
        x, y = 785 + (index % 3)*85 + u*3, 755 + (index//3)*119 + v*4
    return x/1024, 1-y/1024


def unwrap(name, points):
    half = int(sum(p[0] for p in points) < 0)
    cap = max(p[2] for p in points) <= 56
    for q, s, h in points:
        if name == 'skin':
            t = 550 + pos(q, s, h).y*239
            if cap:
                # Add slant height across the nearly vertical canopy brow.
                gain = min(1, max(0, (308-t)/95))*min(1, (h-15)/41)
                x, y = 14+(t-176+37*(1-gain))*1.07, 871+q*.99
            else:
                weight = min(1, max(0, (340-t)/140)) - min(1, max(0, (t-410)/160))
                x = 16 + (t+.9*(abs(q)-144)*weight+48)*1.175
                y = 14 + (h-56)*1.055 + half*355
        elif name == 'hood':
            x, y = 517+(s-15)*1.3, 975+q
        else:
            yield uv(name, 8+6*sin(.11*s+.04*q), 8+6*cos(.07*h+.025*q))
            continue
        assert 9 <= x <= 1015 and 9 <= y <= 1015, (name, x, y)
        yield x/1024, 1-y/1024


class Part:
    def __init__(self, name, pivot=(0, 0, 0)):
        self.name, self.pivot = name, Vector(pivot)
        self.indices, self.faces, self.tex = {}, [], []

    def face(self, chart, points, direction=None, coords=None):
        vertices = [pos(*p) for p in points] if coords is None else points
        values = list(unwrap(chart, points)) if coords is None else coords
        # The first three vertices of an arch or floor can be collinear.
        # Use the area-weighted normal of the complete outline.
        normal = sum((vertices[i-1].cross(v) for i, v in enumerate(vertices)), Vector())
        if direction is not None and normal.dot(Vector(direction)) < 0:
            vertices, values = vertices[::-1], values[::-1]
        self.faces.append([self.indices.setdefault(tuple(v), len(self.indices)) for v in vertices])
        self.tex.append(values)

    def finish(self, collection, level):
        name = self.name + '_LOD' + str(level)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([Vector(v)-self.pivot for v in self.indices], [], self.faces)
        layer = mesh.uv_layers.new(name='ProjectionAtlas')
        for poly, coords in zip(mesh.polygons, self.tex):
            for loop, coord in zip(poly.loop_indices, coords):
                layer.data[loop].uv = coord
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.normal_update()
        for edge in bm.edges:
            assert not edge.is_manifold or edge.is_contiguous, f'Winding conflict in {name}'
        for face in bm.faces:
            face.smooth = True
        for edge in bm.edges:
            edge.smooth = edge.calc_face_angle(pi) < radians(35)
        bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method='BEAUTY')
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        assert not mesh.validate(), name
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        obj.location = self.pivot
        collection.objects.link(obj)
        return obj


# Horizontal stations trace the nose, windscreen rake, canopy crown and tail.
# h, foremost s, cowl tangent s, half-width, rearmost s, rear fillet, nose inset
STATIONS = [
    (374, 166, 198, 140, 647, 10, 5),
    (362, 137, 197, 142, 648, 11, 2),
    (332, 121, 197, 143, 648, 12, 1),
    (289, 105, 197, 144, 645, 15, 0),
    (263, 87, 197, 144, 640, 17, 0),
    (214, 83, 197, 144, 632, 24, 0),
    (195, 96, 197, 144, 629, 24, 0),
    (162, 107, 197, 143, 626, 25, 0),
    (90, 155, 199, 139, 619, 29, 0),
    (56, 177, 203, 135, 597, 30, 2),
    (34, 189, 205, 125, 567, 31, 9),
    (22, 202, 220, 111, 540, 33, 10),
    (15, 220, 246, 78, 478, 35, 12),
]


def shell(body, lod):
    rows = ([*range(len(STATIONS))], [0, 3, 4, 6, 7, 9, 12], [0, 5, 7, 9, 12])[lod]
    # Samples of a rounded plan section.
    samples = ([(0, 0), (.48, .025), (.74, .105), (.888, .26), (.977, .52), (1, 1)],
               [(0, 0), (.73, .09), (.95, .38), (1, 1)],
               [(0, 0), (.84, .16), (1, 1)])[lod]
    for sign in (-1, 1):
        def ring(i):
            h, nose, seam, w, back, fillet, inset = STATIONS[i]
            pts = [(sign*(w-inset)*x, nose+(seam-nose)*t, h) for x, t in samples]
            # A planar tangent to the wheel opening keeps the narrow strip
            # between the tyre and the rear radius from folding inwards.
            if i <= 3:
                w = 144
            pts.append((sign*w, back-fillet, h))
            # The aft overhang is compressed in the reference camera.
            # Measure the radius in metres so the two existing chords turn
            # through 30/30/30 degrees, below the 35-degree normal split.
            radius = (pos(0, back, h).y-pos(0, back-fillet, h).y)/.004
            if lod == 0:
                pts.append((sign*(w-.366*radius), back-.366*fillet, h))
            pts.extend([(sign*(w-radius), back, h), (0, back, h)])
            return pts

        for i, j in zip(rows, rows[1:]):
            low, high = ring(i), ring(j)
            for k in range(len(low)-1):
                f = [low[k], low[k+1], high[k+1], high[k]]
                # Lower side is rebuilt around the rear tyre below.
                if k == len(samples)-1 and i < 3 and lod != 2:
                    continue
                if sign < 0:
                    f.reverse()
                body.face('skin', f)
        for i, chart, normal in [(0, 'dark', (0, 0, -1)), (12, 'skin', (0, 0, 1))]:
            pts = ring(i)
            if i == 0 and lod < 2:
                # Inset the floor between the two rear wheel housings.
                pts[len(samples):len(samples)] = [(sign*145, 491.684, 374), (sign*99, 491.684, 374),
                                                  (sign*99, 635, 374), (sign*144, 635, 374)]
            body.face(chart, pts, normal)
        if lod == 2:
            continue

        a, b = ring(3)[len(samples)-1:len(samples)+1]
        lo, end = ring(0)[len(samples)-1:len(samples)+1]
        # Arch coordinates are measured in metres to keep the opening round
        # despite the compressed rear overhang of the side photograph.
        count = 9 if lod == 0 else 6
        curve = []
        for k in range(count+1):
            t = .12 + (pi-.24)*k/count
            d = -.244*cos(t)
            curve.append((sign*145, 550+d/(2/478 if d < 0 else .315/110),
                          382.875-61*sin(t)))
        # The rearmost return sits on the curved tail.
        curve[0] = (sign*145, 491.684, 374)
        curve[-1] = (sign*144, 635, 374)
        curve[-2] = (sign*144, min(629, curve[-2][1]), curve[-2][2])
        normal = (sign, 0, 0)
        left = [a] + [ring(i)[len(samples)-1] for i in rows if 0 < i < 3][::-1] + [lo]
        body.face('skin', left + [curve[0]], normal)
        # Fan from the two upper corners, meeting over the highest arch point.
        mid = count//2
        for k in range(count):
            body.face('skin', [a if k < mid else b, curve[k], curve[k+1]], normal)
        body.face('skin', [a, curve[mid], b], normal)
        right = [b] + [ring(i)[len(samples)] for i in rows if 0 < i < 3][::-1] + [end]
        body.face('skin', right + [curve[-1]], normal)
        inside = [(sign*99, s, h) for _, s, h in curve]
        for k in range(count):
            body.face('shadow', [curve[k], curve[k+1], inside[k+1], inside[k]],
                      (0, cos(pi*(k+.5)/count), -sin(pi*(k+.5)/count)))
        body.face('dark', inside, normal)


def wheel(name, q, s, lod):
    part = Part(name, pos(q, s, 382.875))
    n = (24, 12, 8)[lod]
    rings = []
    for x, radius in [(-.05, .2285), (.05, .2285)]:
        rings.append([part.pivot + Vector((x, radius*cos(2*pi*i/n), radius*sin(2*pi*i/n)))
                      for i in range(n)])
    for ring, sign in ((rings[0], -1), (rings[-1], 1)):
        part.face('hub', ring, (sign, 0, 0), [
            uv('hub', 55+sign*49*cos(2*pi*i/n), 55-49*sin(2*pi*i/n)) for i in range(n)])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            part.face('rubber', [a[i-1], a[i], b[i], b[i-1]],
                      coords=[uv('rubber', j, v) for j, v in [(1, 2), (15, 2), (15, 14), (1, 14)]])
    return part


def tube(part, path, radius, chart='trim', sides=3):
    path = [pos(*p) for p in path]
    rings = []
    for i, p in enumerate(path):
        d = (path[min(i+1, len(path)-1)]-path[max(i-1, 0)]).normalized()
        if i == 0:
            v = d.orthogonal().normalized()
        u = d.cross(v).normalized()
        v = u.cross(d).normalized()
        rings.append([p+radius*(cos(2*pi*j/sides)*v + sin(2*pi*j/sides)*u)
                      for j in range(sides)])
    for a, b in zip(rings, rings[1:]):
        for i in range(sides):
            part.face(chart, [a[i-1], a[i], b[i], b[i-1]], coords=[uv(chart, j, v) for j, v in [(1, 2), (15, 2), (15, 14), (1, 14)]])


def fittings(body, lod):
    # The mudguard wraps over the tyre. A small fork carries the hub all
    # the way into the nose, including at the coarsest level.
    profile = [(22, 329), (36, 315), (55, 304), (72, 301),
               (91, 304), (110, 314), (123, 335), (139, 365)]
    if lod:
        profile = [profile[i] for i in [0, 3, 5, 7]]
        profile[0] = (15, 335)
    else:
        for (s, h), (t, j) in zip(profile, profile[1:]):
            body.face('shadow', [(-32, s, h+16), (32, s, h+16),
                                 (32, t, j+16), (-32, t, j+16)], (0, 0, -1))
    if lod < 2:
        tube(body, [(-128, 550, 382.875), (128, 550, 382.875)], .061, 'dark')
    else:
        tube(body, [(0, 72, 383), (0, 111, 257)], .045, 'dark')
    for sign in [-1, 1]:
        if lod == 0:
            body.face('trim', [(0, 22, 329), (sign*29, 22, 338),
                               (sign*32, 22, 345), (0, 22, 345)], (0, -1, 0))
            body.face('dark', [(sign*105, 637, 361), (sign*147, 637, 361),
                               (sign*147, 642, 405), (sign*105, 642, 405)], (0, 1, 0))
        for (s, h), (t, j) in zip(profile, profile[1:]):
            body.face('hood', [(0, s, h), (sign*29, s, h+9),
                               (sign*29, t, j+9), (0, t, j)], (sign*.3, 0, 1))
            if not lod:
                body.face('trim', [(sign*29, s, h+9), (sign*32, s, h+16),
                                   (sign*32, t, j+16), (sign*29, t, j+9)], (sign, 0, 0))
        if lod < 2:
            tube(body, [(sign*14, 72, 389), (sign*15, 106, 258)], .023, 'dark')
        if lod == 0:
            tube(body, [(sign*29, 40, 322), (sign*31, 29, 337), (sign*17, 18, 337),
                        (0, 17.398, 337)], .0135, sides=4)
            tube(body, [(sign*22, 53, 320), (sign*22, 30, 298),
                        (sign*15, 30, 285), (0, 30, 281)], .009)
        if lod < 2:
            stem = [(sign*128, 194, 119), (sign*153, 190, 110), (sign*155, 192, 84)]
            tube(body, stem[::2] if lod else stem, .009, 'dark', 3)
            # Chamfered vinyl mirror shell with recessed dark face.
            outline = [(-12, -14), (-7, -18), (10, -17), (14, -10),
                       (13, 12), (8, 17), (-10, 16), (-14, 9)]
            outline = outline[::2] if lod else [outline[i] for i in [0, 1, 2, 3, 5, 6]]
            faces = [[(sign*(155+x*r), s+.24*x, 85+h*r) for x, h in outline]
                     for s, r in [(184, .75), (197, 1)]]
            for i, f in enumerate(faces):
                body.face('mirror' if i == 0 else 'dark', f, (0, i*2-1, 0))
            for i in range(len(outline)):
                body.face('dark', [faces[0][i-1], faces[0][i], faces[1][i], faces[1][i-1]],
                          (sign*outline[i][0], 0, -outline[i][1]))
    if lod == 2:
        return
    for h in ([337, 353] if not lod else [350]):
        half = [(141, 474, h), (159, 481, h), (159, 635, h), (150, 655.11, h)]
        tube(body, half+[(-q, s, z) for q, s, z in half[::-1]], .014, sides=4)
    if not lod:
        for sign in [-1, 1]:
            tube(body, [(sign*137, 615, 317), (sign*158, 615, 324),
                        (sign*158, 615, 355)], .012)


def build(level):
    group = bpy.data.collections.new('Dhaka CNG • LOD'+str(level))
    scene.collection.children.link(group)
    body = Part('CNG')
    shell(body, level)
    fittings(body, level)
    parts = [body, wheel('Wheel_F', 0, 72, level), wheel('Wheel_L', 130, 550, level),
             wheel('Wheel_R', -130, 550, level)]
    objects = [p.finish(group, level) for p in parts]
    print('Triangle counts:', [(o.name, len(o.data.polygons)) for o in objects], flush=True)
    return group, objects


def export(objects, level):
    # Preserve independent mesh objects in the source file. The runtime copy
    # uses one rigid joint per part so the glTF has a single primitive.
    bpy.ops.object.select_all(action='DESELECT')
    rig = bpy.data.objects.new('CNG_Rig', bpy.data.armatures.new('CNG_Rig'))
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for src in objects:
        bone = rig.data.edit_bones.new(src.name.split('_LOD')[0])
        bone.head = src.location
        bone.tail = src.location + Vector((0, 0, .13))
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    for src in objects:
        obj = src.copy()
        obj.data = src.data.copy()
        scene.collection.objects.link(obj)
        obj.select_set(True)
        vg = obj.vertex_groups.new(name=src.name.split('_LOD')[0])
        vg.add(range(len(obj.data.vertices)), 1, 'REPLACE')
        if src == objects[0]:
            bpy.context.view_layer.objects.active = obj
    bpy.ops.object.join()
    obj = bpy.context.object
    obj.name = obj.data.name = f'DhakaCNG_LOD{level}'
    obj.parent = rig
    obj.modifiers.new('Rigid wheels', 'ARMATURE').object = rig
    rig.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(OUT / f'cng_LOD{level}.glb'),
                              export_format='GLB', use_selection=True, export_yup=True,
                              export_animations=False, export_def_bones=False)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.objects.remove(rig, do_unlink=True)


def render_checks():
    SHOTS.mkdir(exist_ok=True, parents=True)
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 6
    scene.cycles.max_bounces = 2
    scene.cycles.use_denoising = True
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'Standard'
    scene.world = bpy.data.worlds.new('Studio')
    scene.world.color = (.83, .85, .88)
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -.002))
    ground = bpy.context.object
    grey = bpy.data.materials.new('Pavement')
    grey.diffuse_color = (.52, .54, .56, 1)
    ground.data.materials.append(grey)
    bpy.ops.object.light_add(type='AREA', location=(3, -3, 5))
    light = bpy.context.object
    light.data.energy = 240
    light.data.shape = 'DISK'
    light.data.size = 4
    target = Vector((0, -1, .83))
    light.rotation_euler = (target-light.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.light_add(type='AREA', location=(-2, 3, 4))
    fill = bpy.context.object
    fill.data.energy = 225
    fill.data.size = 5
    fill.rotation_euler = (target-fill.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.camera_add()
    cam = scene.camera = bpy.context.object
    cam.data.type = 'ORTHO'
    for name, eye, width, w, h in [
        ('three-quarter', (5, -7, 1.55), 3.45, 1000, 750),
        ('front', (0, -7, 0), 2.03, 620, 620),
        ('side', (7, 0, 0), 3.04, 912, 620),
        ('back', (0, 7, 0), 2.03, 620, 620),
        ('top', (0, 0, 7), 3.02, 912, 590),
        ('rear-quarter', (-5, 6, 1.2), 3.4, 920, 660),
        ('front-left', (-7, -4, .85), 3.35, 1120, 800),
        ('rear-right', (7, 4, .85), 3.35, 1120, 800),
    ]:
        if 'quick' in sys.argv and name not in ('three-quarter','rear-quarter','front-left'):
            continue
        cam.location = target + Vector(eye)
        cam.rotation_euler = (-Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
        if name == 'top':
            cam.rotation_euler = (0, 0, pi/2)
        cam.data.ortho_scale = width
        scene.render.resolution_x, scene.render.resolution_y = w, h
        scene.render.filepath = str(SHOTS / (name+'.png'))
        bpy.ops.render.render(write_still=True)
        # True 2x camera crops, using the same lighting, lens and pose.
        crops = {
            'front-left': [('nose-door', .47,.79,.24,.82)],
            'rear-right': [('rear-fender', .54,.90,.09,.53)],
            'rear-quarter': [('canopy', .22,.82,.34,.94)],
            'three-quarter': [('front-hem', .22,.84,.65,.94)],
        }
        for label, xmin, xmax, ymin, ymax in crops.get(name, []):
            (SHOTS/'seams').mkdir(exist_ok=True)
            scene.render.resolution_percentage = 200
            scene.render.use_border = scene.render.use_crop_to_border = True
            scene.render.border_min_x, scene.render.border_max_x = xmin, xmax
            scene.render.border_min_y, scene.render.border_max_y = ymin, ymax
            scene.render.filepath = str(SHOTS/'seams'/(label+'.png'))
            bpy.ops.render.render(write_still=True)
            scene.render.resolution_percentage = 100
            scene.render.use_border = scene.render.use_crop_to_border = False


def bake(objects):
    # Bake against the same triangulation and UVs that the glTF exporter sees.
    vertices, loops, groups = [], [], []
    for part, obj in enumerate(objects):
        mesh = obj.data
        for face in mesh.polygons:
            vertices.append([tuple(mesh.vertices[i].co+obj.location) for i in face.vertices])
            loops.append([tuple(mesh.uv_layers.active.data[i].uv) for i in face.loop_indices])
            groups.append(part)
    np.savez(WORK / 'mesh.npz', xyz=vertices, uv=loops, part=groups)
    # Blender ships NumPy. Use the system Python for OpenCV and SciPy.
    if 'align' in sys.argv:
        return
    if 'reuse-bake' not in sys.argv:
        subprocess.run([shutil.which('python'), '-B', str(HERE/'projection.py')], check=True)
    texture.image = bpy.data.images.load(str(ATLAS))
    texture.image.pack()


for level in range(3):
    group, objects = build(level)
    if level == 0:
        bake(objects)
    if 'align' in sys.argv:
        break
    export(objects, level)
    group.hide_render = group.hide_viewport = bool(level)
if 'align' in sys.argv:
    bpy.ops.wm.quit_blender()
    sys.exit(0)
bpy.data.orphans_purge(do_recursive=True)
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.shading.type = 'SOLID'
            space.shading.color_type = 'TEXTURE'
            space.shading.show_backface_culling = True
            space.overlay.show_overlays = False
            space.region_3d.view_location = (0, -1, .83)
            space.region_3d.view_distance = 4.6
            space.region_3d.view_rotation = Vector((-5, 7, -1.7)).to_track_quat('-Z', 'Y')
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'cng-registered.blend'))
if 'render' in sys.argv:
    render_checks()
