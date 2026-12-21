"""Find coplanar overlapping triangles (z-fighting) between the exterior shell and the saloon.

Blender 5.2, background:
  blender --background --factory-startup --python tools/train/coplanar.py -- [--lod 0] [--open]
Imports public/train/mrt6.glb (trailer, leaves) and public/train/saloon.glb (body, end, leaves),
then reports every pair of triangles that lie within GAP of one plane and overlap by more than
1 mm^2, and would fight: the saloon's materials are double-sided and the shell's single-sided
(src/train.ts), so a pair fights when both face the same way or either is a saloon face.
Graphics, prints and glazing are skipped (printed artwork sits on purpose a fraction of a
millimetre proud of its backing). With --open the leaves are moved to their open position
(0.751 m) first. --region x0,x1,y0,y1,z0,z1 (game metres, |x|) limits the count to one box.
Set DUMP=<text> to print the triangles of matching pairs. Exits 1 on any fight.
"""

import os
import sys
from collections import defaultdict

import bpy
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
LOD = int(argv[argv.index("--lod") + 1]) if "--lod" in argv else 0
OPEN = "--open" in argv
REGION = [float(v) for v in argv[argv.index("--region") + 1].split(",")] if "--region" in argv else None
GAP = 0.0015  # closer than this, in one plane, z-fights at the saloon's viewing distances
DUMP = os.environ.get("DUMP")
DUMP_N = int(os.environ.get("DUMP_N", "6"))
SKIP = ("Graphics", "Print", "Glazing", "Strap", "Number", "LED", "Destination", "Rotor", "Pedestal", "Chassis", "Cab_")

bpy.ops.wm.read_factory_settings(use_empty=True)
groups = []
for path, tag in (("public/train/mrt6.glb", "ext"), ("public/train/saloon.glb", "sal")):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for o in set(bpy.data.objects) - before:
        if o.type != "MESH" or not o.name.endswith(f"_LOD{LOD}") or any(k in o.name for k in SKIP):
            continue
        groups.append((f"{tag}:{o.name}", o))

tris, owner, names = [], [], []
for gi, (name, o) in enumerate(sorted(groups, key=lambda g: g[0])):
    names.append(name)
    m = o.data
    m.calc_loop_triangles()
    co = np.array([o.matrix_world @ v.co for v in m.vertices])
    idx = np.array([t.vertices[:] for t in m.loop_triangles], dtype=int).reshape(-1, 3)
    t = co[idx]
    if OPEN:
        # Game -z is Blender +y; SlideA leaves open towards -z, SlideB towards +z.
        t[:, :, 1] += {"SlideA": 0.751, "SlideB": -0.751}.get(name.split(":")[1].split("_")[0], 0)
    tris.append(t)
    owner.append(np.full(len(t), gi))
T = np.concatenate(tris)
O = np.concatenate(owner)
n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
area = np.linalg.norm(n, axis=1) / 2
keep = area > 1e-8
T, O, n = T[keep], O[keep], n[keep]
n /= np.linalg.norm(n, axis=1)[:, None]
major = np.argmax(np.abs(n), axis=1)
facing = np.sign(n[np.arange(len(n)), major])
cn = n * facing[:, None]  # canonical normal: largest component positive
d = np.einsum("ij,ij->i", cn, T[:, 0])
lo, hi = T.min(axis=1), T.max(axis=1)

buckets = defaultdict(list)
nq = np.round(cn * 50).astype(int)
dq = np.floor(d / 0.004).astype(int)
for i in range(len(T)):
    buckets[(nq[i, 0], nq[i, 1], nq[i, 2], dq[i])].append(i)


def clip(poly, a, b):
    """The part of poly left of a->b (2D)."""
    out = []
    for k in range(len(poly)):
        p, q = poly[k], poly[(k + 1) % len(poly)]
        sp = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
        sq = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])
        if sp >= 0:
            out.append(p)
        if (sp >= 0) != (sq >= 0):
            t = sp / (sp - sq)
            out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return out


def shoelace(P):
    return sum(P[k][0] * P[(k + 1) % len(P)][1] - P[(k + 1) % len(P)][0] * P[k][1] for k in range(len(P))) / 2


def overlap(i, j):
    axes = [k for k in range(3) if k != major[i]]
    A = [tuple(v[axes]) for v in T[i]]
    B = [tuple(v[axes]) for v in T[j]]
    A = A if shoelace(A) > 0 else A[::-1]
    B = B if shoelace(B) > 0 else B[::-1]
    poly = A
    for k in range(3):
        poly = clip(poly, B[k], B[(k + 1) % 3])
        if len(poly) < 3:
            return 0.0
    return abs(shoelace(poly)) / abs(cn[i, major[i]])


def game(c):
    return float(c[0]), float(c[2]), -float(c[1])


fights = defaultdict(lambda: [0, 0.0, {}])
culled = 0
for key, members in buckets.items():
    pairs = [(members[a], members[b]) for a in range(len(members)) for b in range(a + 1, len(members))]
    pairs += [(i, j) for i in members for j in buckets.get(key[:3] + (key[3] + 1,), [])]
    for i, j in pairs:
        if abs(d[i] - d[j]) > GAP or np.dot(cn[i], cn[j]) < 0.9998:
            continue
        if np.any(lo[i] > hi[j] + 1e-6) or np.any(lo[j] > hi[i] + 1e-6):
            continue
        a = overlap(i, j)
        if a < 1e-6:
            continue
        ni, nj = names[O[i]], names[O[j]]
        if facing[i] != facing[j] and ni.startswith("ext") and nj.startswith("ext"):
            culled += 1
            continue
        x, y, z = game((T[i].mean(axis=0) + T[j].mean(axis=0)) / 2)
        if REGION and not (REGION[0] <= abs(x) <= REGION[1] and REGION[2] <= y <= REGION[3] and REGION[4] <= z <= REGION[5]):
            continue
        kind = "same" if facing[i] == facing[j] else "opposed"
        rec = fights[(kind,) + tuple(sorted((ni, nj)))]
        rec[0] += 1
        rec[1] += a
        g = (round(x, 2), round(y, 1), round(z * 2) / 2)
        rec[2][g] = rec[2].get(g, 0) + a
        if DUMP and DUMP in f"{kind} {ni} {nj}" and rec[0] <= DUMP_N:
            r = lambda t: [tuple(round(c, 4) for c in game(v)) for v in t]
            print("DUMP", kind, ni, r(T[i]), "|", nj, r(T[j]), f"{a * 1e4:.2f} cm2")

state = "open" if OPEN else "closed"
total = sum(r[0] for r in fights.values())
print(f"COPLANAR lod {LOD} {state}{' region ' + str(REGION) if REGION else ''}: fighting pairs {total}, "
      f"area {sum(r[1] for r in fights.values()) * 1e4:.1f} cm2 (opposed shell-only pairs, culled: {culled})")
for (kind, p, q), (k, a, where) in sorted(fights.items(), key=lambda kv: -kv[1][1]):
    spots = sorted(where.items(), key=lambda kv: -kv[1])[:4]
    print(f"  {kind:7s} {k:5d} {a * 1e4:9.2f} cm2  {p} x {q}  at game (x, y, z) {[s for s, _ in spots]}")
sys.exit(1 if total else 0)
