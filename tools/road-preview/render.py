"""Top-down PNGs and checks of the baked road network.

Run from the project root:  node tools/road-preview/dump.mjs && python tools/road-preview/render.py
"""
import json
import math
import os
import time
from collections import defaultdict

import numpy as np
from PIL import Image, ImageDraw

OUT = 'tools/road-preview/out'
scene = json.load(open('.cache/road-preview/scene.json'))


def pairs(flat):
    return np.array(flat, float).reshape(-1, 2)


def offset(points, d):
    """Offset a polyline; positive d is left of the point order, (tz, -tx)."""
    seg = np.diff(points, axis=0)
    seg /= np.maximum(np.linalg.norm(seg, axis=1), 1e-9)[:, None]
    tangent = np.vstack([seg[:1], seg[:-1] + seg[1:], seg[-1:]])
    tangent /= np.maximum(np.linalg.norm(tangent, axis=1), 1e-9)[:, None]
    normal = np.stack([tangent[:, 1], -tangent[:, 0]], axis=1)
    return points + normal * np.asarray(d, float).reshape(-1, 1)


def strip(points, a, b):
    return offset(points, a), offset(points, b)


for e in scene['edges']:
    p = e['p'] = pairs(e['points'])
    f = e['profile']
    m = f['median'] / 2
    e['hl'], e['hr'] = m + f['left'], m + f['right']
    parts = {'road': strip(p, e['hl'], -e['hr'])}
    if m:
        parts['median'] = strip(p, m, -m)
    foot_left, foot_right = np.array(e['footLeft']), np.array(e['footRight'])
    if foot_left.max() > 0:
        parts['footL'] = strip(p, e['hl'] + foot_left, e['hl'])
    if foot_right.max() > 0:
        parts['footR'] = strip(p, -e['hr'], -e['hr'] - foot_right)
    e['parts'] = parts
for j in scene['junctions']:
    j['o'] = pairs(j['outline'])
    j['c'] = [pairs(c) for c in j['corners']]
buildings = [pairs(b) for b in scene['buildings']]
track = np.array(scene['track'])


def quads(strip_):
    a, b = strip_
    return [np.array([a[i], a[i + 1], b[i + 1], b[i]]) for i in range(len(a) - 1)]


def save(picture, path):
    # A viewer or scanner may hold the old file for a moment.
    for attempt in range(10):
        try:
            picture.save(path)
            return
        except OSError:
            if attempt == 9:
                raise
            time.sleep(1)


def render(name, x0, z0, x1, z1, scale, detail=False):
    ss = 2
    w, h = int((x1 - x0) * scale), int((z1 - z0) * scale)
    image = Image.new('RGB', (w * ss, h * ss), (214, 208, 196))
    draw = ImageDraw.Draw(image)
    k = scale * ss

    def px(points):
        return [((x - x0) * k, (z - z0) * k) for x, z in points]

    def seen(points):
        return not (points[:, 0].max() < x0 - 20 or points[:, 0].min() > x1 + 20
                    or points[:, 1].max() < z0 - 20 or points[:, 1].min() > z1 + 20)

    for b in buildings:
        if seen(b):
            draw.polygon(px(b), fill=(186, 176, 164), outline=(160, 150, 140))
    edges = [e for e in scene['edges'] if seen(e['p'])]
    junctions = [j for j in scene['junctions'] if seen(j['o'])]
    # Footpaths below carriageways, major roads on top, as the mesh would show overlaps.
    for e in edges:
        for part in ('footL', 'footR'):
            if part in e['parts']:
                for q in quads(e['parts'][part]):
                    draw.polygon(px(q), fill=(226, 184, 128))
    for j in junctions:
        for c in j['c']:
            draw.polygon(px(c), fill=(214, 160, 110))
    for e in sorted(edges, key=lambda e: -e['rank']):
        colour = (130, 150, 130) if e['rank'] == 4 else (84, 84, 90)
        for q in quads(e['parts']['road']):
            draw.polygon(px(q), fill=colour)
    for j in junctions:
        draw.polygon(px(j['o']), fill=(100, 100, 118))
    for e in edges:
        f = e['profile']
        if 'median' in e['parts']:
            colour = (92, 128, 80) if f['medianType'] == 'metro-rail' else (196, 196, 190)
            for q in quads(e['parts']['median']):
                draw.polygon(px(q), fill=colour)
        if detail:
            if f['paintedKerb']:
                for side in (e['hl'], -e['hr']):
                    draw.line(px(offset(e['p'], side)), fill=(236, 236, 225), width=max(1, int(0.3 * k)))
            if f['marked']:
                m = f['median'] / 2
                for lane in ((m + f['left'] / 2), -(m + f['right'] / 2)) if m else (0,):
                    line = offset(e['p'], lane)
                    for a, b in zip(line[:-1], line[1:]):
                        length = math.hypot(*(b - a))
                        t = 0
                        while t < length:
                            draw.line(px([a + (b - a) * t / length, a + (b - a) * min(length, t + 3) / length]),
                                      fill=(205, 205, 200), width=max(1, int(0.15 * k)))
                            t += 7
    line = track[:, 1:]
    draw.line(px(line), fill=(196, 40, 40), width=max(1, int(0.7 * k)))
    for st in scene['stations']:
        i = int(np.searchsorted(track[:, 0], st['at']))
        x, z = track[min(i, len(track) - 1), 1:]
        if x0 < x < x1 and z0 < z < z1:
            (u, v), = px([(x, z)])
            draw.ellipse([u - 4 * ss, v - 4 * ss, u + 4 * ss, v + 4 * ss], fill=(196, 40, 40))
            draw.text((u + 12 * ss, v), st['name'], fill=(120, 0, 0), font_size=14 * ss)
    bar = 50 if detail else 200
    draw.line([(20 * ss, (h - 20) * ss), (20 * ss + bar * k, (h - 20) * ss)], fill=(0, 0, 0), width=4 * ss)
    draw.text((20 * ss, (h - 46) * ss), f'{bar} m', fill=(0, 0, 0), font_size=18 * ss)
    save(image.resize((w, h), Image.LANCZOS), f'{OUT}/{name}.png')


def images():
    os.makedirs(OUT, exist_ok=True)
    # The same frame as refs/mirpur10-satellite.png (north up, about 325 m square).
    render('mirpur10', -1682, -3032, -1357, -2705, 7.4, True)
    render('mirpur10-wide', -1800, -3200, -1250, -2600, 4, True)
    for i, start in enumerate(range(0, 19000, 3200)):
        part = track[(track[:, 0] >= start) & (track[:, 0] <= start + 3200)][:, 1:]
        lo, hi = part.min(axis=0) - 320, part.max(axis=0) + 320
        span = max(hi - lo)
        render(f'line-{i}-{start // 1000:02d}km', *lo, *hi, min(1.6, 3600 / span))
    part = track[:, 1:]
    lo, hi = part.min(axis=0) - 320, part.max(axis=0) + 320
    render('overview', *lo, *hi, 4000 / max(hi - lo))


# ---- Checks -----------------------------------------------------------------
def self_crossings(ring, closed):
    p = np.vstack([ring, ring[:1]]) if closed else ring
    a, r = p[:-1], np.diff(p, axis=0)
    n = len(a)
    if n < 3:
        return 0
    den = r[:, None, 0] * r[None, :, 1] - r[:, None, 1] * r[None, :, 0]
    d = a[None, :, :] - a[:, None, :]
    with np.errstate(divide='ignore', invalid='ignore'):
        t = (d[..., 0] * r[None, :, 1] - d[..., 1] * r[None, :, 0]) / den
        u = (d[..., 0] * r[:, None, 1] - d[..., 1] * r[:, None, 0]) / den
    hit = (np.abs(den) > 1e-9) & (t > 1e-4) & (t < 1 - 1e-4) & (u > 1e-4) & (u < 1 - 1e-4)
    hit &= np.triu(np.ones((n, n), bool), 2)
    return int(hit.sum())


def near_line(p, line):
    a, v = line[:-1], np.diff(line, axis=0)
    l2 = np.maximum((v * v).sum(axis=1), 1e-9)
    t = np.clip(((p - a) * v).sum(axis=1) / l2, 0, 1)
    return float(np.linalg.norm(a + v * t[:, None] - p, axis=1).min())


CELL = 0.5


def mask(polygons):
    """Pixel centres inside any of the polygons, as a set of packed cell numbers."""
    out = []
    for p in polygons:
        lo = np.floor(p.min(axis=0) / CELL).astype(int)
        hi = np.ceil(p.max(axis=0) / CELL).astype(int)
        if np.any(hi - lo > 1500):
            continue
        xs = (np.arange(lo[0], hi[0]) + 0.5) * CELL + 0.013
        zs = (np.arange(lo[1], hi[1]) + 0.5) * CELL + 0.017
        inside = np.zeros((len(zs), len(xs)), bool)
        for a, b in zip(p, np.roll(p, -1, axis=0)):
            if a[1] == b[1]:
                continue
            rows = (a[1] > zs) != (b[1] > zs)
            cross = a[0] + (b[0] - a[0]) * (zs - a[1]) / (b[1] - a[1])
            inside ^= rows[:, None] & (xs[None, :] < cross[:, None])
        i, k = np.nonzero(inside)
        out.append((i + lo[1] + 100000) * 1000000 + (k + lo[0] + 100000))
    return np.unique(np.concatenate(out)) if out else np.zeros(0, np.int64)


def checks():
    edges, junctions = scene['edges'], scene['junctions']
    result = {}
    result['edges'] = len(edges)
    result['junctions'] = len(junctions)
    result['length km'] = round(sum(np.linalg.norm(np.diff(e['p'], axis=0), axis=1).sum() for e in edges) / 1000, 1)
    result['centreline self-intersections'] = sum(self_crossings(e['p'], False) for e in edges)
    result['edges with a folded kerb line'] = sum(
        1 for e in edges if self_crossings(e['parts']['road'][0], False) + self_crossings(e['parts']['road'][1], False))
    result['junction outlines self-intersecting'] = sum(1 for j in junctions if self_crossings(j['o'], True))
    result['corner outlines self-intersecting'] = sum(1 for j in junctions for c in j['c'] if self_crossings(c, True))
    result['junction outlines not counter-clockwise'] = sum(
        1 for j in junctions
        if np.sum(j['o'][:, 0] * np.roll(j['o'][:, 1], -1) - np.roll(j['o'][:, 0], -1) * j['o'][:, 1]) > 0)
    turns = []
    for e in edges:
        v = np.diff(e['p'], axis=0)
        a = np.unwrap(np.arctan2(v[:, 1], v[:, 0]))
        turns.extend(np.abs(np.degrees(np.diff(a))))
    result['bends over 25 degrees between segments'] = int(sum(t > 25 for t in turns))
    pier = track[:, 1:]
    off = [near_line(p, pier) for e in edges if e['profile']['medianType'] == 'metro-rail' for p in e['p']]
    result['metro median points'] = len(off)
    result['metro median off the piers, 99th percentile m'] = round(float(np.percentile(off, 99)), 2)
    result['metro median off the piers, worst m'] = round(max(off), 2)
    lo, hi = track[:, 0].searchsorted([6700, 7100])
    m10 = defaultdict(float)
    for e in edges:
        f = e['profile']
        if f['medianType'] == 'metro-rail' and near_line(e['p'][len(e['p']) // 2], pier[lo:hi]) < 3:
            key = f"road {f['median'] + f['left'] + f['right']} median {f['median']}"
            m10[key] += float(np.linalg.norm(np.diff(e['p'], axis=0), axis=1).sum())
    result['Mirpur 10 cross-sections, metres of each'] = {k: round(v) for k, v in m10.items()}

    # Ends: joined to another end, on a junction mouth, or dead.
    grid = defaultdict(list)
    for i, e in enumerate(edges):
        for k in (0, -1):
            grid[tuple((e['p'][k] // 30).astype(int))].append(('end', i, k))
    jgrid = defaultdict(list)
    for i, j in enumerate(junctions):
        lo, hi = j['o'].min(axis=0) // 30, j['o'].max(axis=0) // 30
        for x in range(int(lo[0]), int(hi[0]) + 1):
            for z in range(int(lo[1]), int(hi[1]) + 1):
                jgrid[(x, z)].append(i)
    sgrid = defaultdict(set)
    for i, e in enumerate(edges):
        for a, b in zip(e['p'][:-1], e['p'][1:]):
            lo, hi = np.minimum(a, b) // 30, np.maximum(a, b) // 30
            for x in range(int(lo[0]), int(hi[0]) + 1):
                for z in range(int(lo[1]), int(hi[1]) + 1):
                    sgrid[(x, z)].add(i)
    parent = list(range(len(edges) + len(junctions)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    dead = near = gaps = 0
    worst = []
    for i, e in enumerate(edges):
        for k in (0, -1):
            p = e['p'][k]
            key = (p // 30).astype(int)
            linked = False
            for x in range(key[0] - 1, key[0] + 2):
                for z in range(key[1] - 1, key[1] + 2):
                    for _, o, ko in grid.get((x, z), []):
                        if (o, ko) != (i, k) and np.linalg.norm(edges[o]['p'][ko] - p) < 0.3:
                            parent[find(i)] = find(o)
                            linked = True
            for o in jgrid.get(tuple(key), []):
                outline = junctions[o]['o']
                if near_line(p, np.vstack([outline, outline[:1]])) < 0.4:
                    parent[find(i)] = find(len(edges) + o)
                    linked = True
                    q = e['p'][1 if k == 0 else -2]
                    t = (q - p) / np.linalg.norm(q - p)
                    n = np.array([t[1], -t[0]]) * (1 if k == 0 else -1)
                    for side in (e['hl'], -e['hr']):
                        if near_line(p + n * side, np.vstack([outline, outline[:1]])) > 0.5:
                            gaps += 1
            if not linked:
                dead += 1
                others = set()
                for x in range(key[0] - 1, key[0] + 2):
                    for z in range(key[1] - 1, key[1] + 2):
                        others |= sgrid.get((x, z), set())
                for o in others - {i}:
                    d = near_line(p, edges[o]['p']) - max(edges[o]['hl'], edges[o]['hr'])
                    if d < 10:
                        near += 1
                        worst.append([round(float(p[0])), round(float(p[1]))])
                        break
    result['dead ends'] = dead
    result['dead ends within 10 m of another road'] = near
    result['mouth corners off their junction outline'] = gaps
    groups = defaultdict(float)
    for i, e in enumerate(edges):
        groups[find(i)] += np.linalg.norm(np.diff(e['p'], axis=0), axis=1).sum()
    result['connected networks'] = len(groups)
    result['share of length in the largest network %'] = round(100 * max(groups.values()) / sum(groups.values()), 1)

    # Surfaces over one another, at 0.5 m cells. An object is an edge or a junction.
    asphalt, paving = [], []
    for e in edges:
        asphalt.append(mask(quads(e['parts']['road'])))
        paving.append(mask([q for part in ('footL', 'footR') if part in e['parts'] for q in quads(e['parts'][part])]))
    for j in junctions:
        asphalt.append(mask([j['o']]))
        paving.append(mask(j['c']))
    road_cells, road_counts = np.unique(np.concatenate(asphalt), return_counts=True)
    foot_cells, foot_counts = np.unique(np.concatenate(paving), return_counts=True)
    area = CELL * CELL
    result['carriageway area m2'] = int(len(road_cells) * area)
    result['carriageway over carriageway m2'] = int((road_counts > 1).sum() * area)
    result['footpath area m2'] = int(len(foot_cells) * area)
    result['footpath over footpath m2'] = int((foot_counts > 1).sum() * area)
    result['footpath over carriageway m2'] = int(len(np.intersect1d(road_cells, foot_cells)) * area)
    built = mask(buildings)
    result['carriageway under buildings m2'] = int(len(np.intersect1d(road_cells, built)) * area)
    result['footpath under buildings m2'] = int(len(np.intersect1d(foot_cells, built)) * area)

    for key, value in result.items():
        print(f'{key:46s} {value}')
    os.makedirs(OUT, exist_ok=True)
    json.dump({**result, 'dead ends near roads at': worst}, open(f'{OUT}/checks.json', 'w'), indent=1)


if __name__ == '__main__':
    images()
    checks()
