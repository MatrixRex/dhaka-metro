"""Assemble welded islands and test their actual triangle contacts in Blender."""

from mathutils.bvhtree import BVHTree
from collections import defaultdict


def check(objects, lod, travel=0):
    islands = []
    for obj in objects:
        if obj.name.startswith("Rotor"):
            continue  # Spins free of its guard on an axle that is not modelled.
        mesh = obj.data
        kind = obj.name.split("_")[0]
        shift = {"SlideA": travel, "SlideB": -travel}.get(kind, 0)
        points = [(v.co.x, v.co.y + shift, v.co.z) for v in mesh.vertices]
        parents = list(range(len(points)))

        def root(i):
            while parents[i] != i:
                parents[i] = parents[parents[i]]
                i = parents[i]
            return i

        for e in mesh.edges:
            a, b = e.vertices
            parents[root(a)] = root(b)
        charts = defaultdict(list)
        for tri in mesh.loop_triangles:
            charts[root(tri.vertices[0])].append(tuple(tri.vertices))
        for tris in charts.values():
            vs = {v: i for i, v in enumerate(set(v for tri in tris for v in tri))}
            pts = [points[v] for v in vs]
            limits = [(min(c), max(c)) for c in zip(*pts)]
            # Graphics are screen-printed with a small depth bias, not separate hardware.
            name = obj.name.split("_")[0]
            tree = BVHTree.FromPolygons(
                pts, [tuple(vs[v] for v in t) for t in tris], all_triangles=True, epsilon=0.000005
            )
            islands.append((name, limits, tree, len(tris), pts))
    links = [set() for _ in islands]
    active = []
    for i in sorted(range(len(islands)), key=lambda k: islands[k][1][1][0]):
        name, bounds, tree, _, pts = islands[i]
        active = [j for j in active if islands[j][1][1][1] + 0.0032 >= bounds[1][0]]
        for j in active:
            other, box, bvh, _, vs = islands[j]
            if {name, other} == {"Cab", "Trailer"}:
                continue
            if any(a > d + 0.0032 or b < c - 0.0032 for (a, b), (c, d) in zip(box, bounds)):
                continue
            # BVH overlap excludes coplanar triangles and matching edge loops.
            small, large = (pts, bvh) if len(pts) < len(vs) else (vs, tree)
            bias = 0.0032 if len(small) == 4 else 0.00002
            # A tiled sheet is printed artwork too, however many quads it has.
            for sheet, backing in ((pts, bvh), (vs, tree)):
                if len(sheet) > 4 and any(max(c) - min(c) < 1e-6 for c in zip(*sheet)):
                    small, large, bias = sheet, backing, 0.0032
            if tree.overlap(bvh) or any(large.find_nearest(v, bias)[0] is not None for v in small):
                links[i].add(j)
                links[j].add(i)
        active.append(i)
    failures = 0
    for shell in ("Cab", "Trailer"):
        selected = {
            i
            for i, (part, *_) in enumerate(islands)
            if part not in (("Trailer", "Pedestal") if shell == "Cab" else ("Cab",))
        }
        sizes = []
        while selected:
            todo = [max(selected, key=lambda i: islands[i][3])]
            seed = todo[0]
            count = 0
            while todo:
                i = todo.pop()
                if i in selected:
                    selected.remove(i)
                    count += 1
                    todo.extend(links[i] & selected)
            if sizes and failures < 35:
                name, bounds, _, n, _ = islands[seed]
                print("DISCONNECTED", shell, name, count, n, [(round(a, 4), round(b, 4)) for a, b in bounds])
            failures += int(bool(sizes))
            sizes.append(count)
        print("Contact", lod, shell, travel, "islands", sum(sizes), "components", len(sizes))
    if failures:
        raise RuntimeError("Detached train geometry")
