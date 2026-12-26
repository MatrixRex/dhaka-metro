"""Closed low-poly parts, collision checks and rigid GLB export, shared by the vehicle builders."""
import bpy, bmesh, functools, math
from pathlib import Path
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

CREASE = math.radians(35)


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
    """One closed mesh. Set `origin` (the z of the rear axle) and `material` before use."""
    origin = 0
    round_above = None      # a height from which every edge is shaded round
    crease = None           # the sharpest bend shaded round, when not CREASE
    material = None

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.layer = self.bm.loops.layers.uv.new('UVMap')
        self.points = {}

    def vert(self, p):
        key = tuple(round(v, 4) for v in p)
        if key not in self.points:
            # The game is y up and +Z forward; the GLB origin is under the rear axle.
            self.points[key] = self.bm.verts.new((p[0], -(p[2] - self.origin), p[1]))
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
                             str([tuple(round(c, 3) for c in (v.co.x, v.co.z, self.origin - v.co.y)) for v in bad[0].verts]))
        thin = [f for f in bm.faces if f.calc_area() < 2e-5]
        if thin:
            raise SystemExit(self.name + ': degenerate triangle ' +
                             str([[tuple(round(c, 3) for c in (v.co.x, v.co.z, self.origin - v.co.y)) for v in f.verts] for f in thin]))
        if bm.calc_volume(signed=True) <= 0:
            raise SystemExit(self.name + ': inside out')
        for f in bm.faces:
            f.smooth = True
        for e in bm.edges:
            high = self.round_above is not None and min(v.co.z for v in e.verts) >= self.round_above
            e.smooth = high or e.calc_face_angle() < (self.crease or CREASE)
        me = bpy.data.meshes.new(self.name)
        bm.to_mesh(me)
        obj = bpy.data.objects.new(self.name, me)
        obj['joint'] = joint
        obj.data.materials.append(self.material)
        return obj


def check(objects, bones, poses):
    """No part may cut another. `poses` lists {joint: (steer, roll)}; `bones` gives each joint's
    centre in Blender's axes. Joints a pose leaves out stand still."""
    def tree(obj, m):
        return BVHTree.FromPolygons([m @ v.co for v in obj.data.vertices], [p.vertices for p in obj.data.polygons])
    hits = 0
    for pose in poses:
        trees = []
        for o in objects:
            m = Matrix()
            if o['joint'] in pose:
                steer, roll = pose[o['joint']]
                c = Matrix.Translation(bones[o['joint']])
                m = c @ Matrix.Rotation(steer, 4, 'Z') @ Matrix.Rotation(roll, 4, 'X') @ c.inverted()
            trees.append((o.name, tree(o, m)))
        for i, (na, a) in enumerate(trees):
            for nb, c in trees[i + 1:]:
                n = len(a.overlap(c))
                if n:
                    print(f'CUT {na} x {nb} {pose}: {n}')
                    hits += n
    if hits:
        raise SystemExit('Parts intersect')


def export(objects, bones, name, path, rig_name):
    """Writes the parts as one skinned primitive with rigid weights."""
    scene = bpy.context.scene
    rig = bpy.data.objects.new(rig_name, bpy.data.armatures.new(rig_name))
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for joint in ['Body', *sorted({o['joint'] for o in objects} - {'Body'})]:
        bone = rig.data.edit_bones.new(joint)
        bone.head = bones.get(joint, (0, 0, 0))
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
    obj.name = obj.data.name = name
    obj.parent = rig
    obj.modifiers.new('Rig', 'ARMATURE').object = rig
    rig.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB',
                              use_selection=True, export_yup=True, export_animations=False, export_def_bones=False)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.objects.remove(rig, do_unlink=True)


def save(path):
    """Writes the .blend with its pictures packed. The repository is public, so no folder of this
    computer may end up in the file. A path is a fixed-size field that keeps what stood behind a
    shorter new one, so each is filled up first."""
    for image in bpy.data.images:
        if image.source != 'FILE':
            continue
        data = image.packed_file.data if image.packed_file else Path(bpy.path.abspath(image.filepath_raw)).read_bytes()
        if image.packed_file:
            image.unpack(method='REMOVE')
        image.filepath_raw = '/' * 1000
        image.filepath_raw = '//preview.png'
        image.pack(data=data, data_len=len(data))
    for screen in bpy.data.screens:
        for space in (s for area in screen.areas for s in area.spaces):
            if space.type == 'FILE_BROWSER' and space.params:
                space.params.directory = b'/' * 1000
                space.params.directory = b'//'
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
