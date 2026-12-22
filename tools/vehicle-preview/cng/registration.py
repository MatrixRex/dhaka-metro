"""Orthographic calibration, reference-to-mesh registration and visibility buffers."""
from pathlib import Path
import json
import cv2 as cv
import numpy as np
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
cv.setNumThreads(4)
REF = ROOT/'Docs/Features/traffic/refs/cng-autorickshaw'
OUT = ROOT/'Docs/Features/vehicles/previews/cng/align'
WORK = ROOT/'.cache/cng-projection'
OUT.mkdir(parents=True, exist_ok=True)
DATA = np.load(WORK/'mesh.npz')
XYZ = DATA['xyz']
UV = DATA['uv'] * [1024, -1024] + [-.5, 1023.5]
U, V = UV.mean(1).T
SHELL = (V < 715) | (U < 510)
HOOD = (V > 935) & (U > 510) & (U < 735)
DIR = dict(front=(0, -1, 0), back=(0, 1, 0), side=(1, 0, 0), top=(0, 0, 1))


def camera(p, view):
    """One isotropic orthographic camera per view. Depth increases toward camera."""
    x, y, z = np.moveaxis(p, -1, 0)
    if view == 'side':
        return np.stack((588+247*y, 440-247*z, x), -1)
    if view == 'top':
        return np.stack((184+247*x, 588+247*y, z), -1)
    sign = 1 if view == 'front' else -1
    return np.stack((189+250*sign*x, 440-250*z, -sign*y), -1)


def raster(tri, shape):
    """Covered camera/atlas pixel centres and barycentric interpolation weights."""
    a, b, c = tri
    lo = np.maximum(np.ceil(tri.min(0)), 0).astype(int)
    hi = np.minimum(np.floor(tri.max(0)), np.array(shape[:2])[::-1]-1).astype(int)
    if (hi < lo).any():
        return
    mat = np.stack((a-c, b-c), 1)
    if abs(np.linalg.det(mat)) < 1e-8:
        return
    y, x = np.mgrid[lo[1]:hi[1]+1, lo[0]:hi[0]+1]
    ab = (np.stack((x, y), -1)-c) @ np.linalg.inv(mat).T
    w = np.dstack((ab, 1-ab.sum(-1)))
    ok = w.min(-1) >= -1e-6
    return y[ok], x[ok], w[ok]


def zbuffer(view, shape, scale=2):
    depth = np.full((shape[0]*scale, shape[1]*scale), -100., np.float32)
    body = depth.copy()
    for i, tri in enumerate(camera(XYZ, view)):
        pixels = raster(tri[:, :2]*scale, depth.shape)
        if pixels is None:
            continue
        y, x, w = pixels
        z = w @ tri[:, 2]
        depth[y, x] = np.maximum(depth[y, x], z)
        if SHELL[i]:
            body[y, x] = np.maximum(body[y, x], z)
    return depth, body


# Independently traced paint/canvas perimeter. Where wheels, bars or mirrors
# occlude the skin, interpolate its return. Each tuple is (source, approximate
# mesh anchor). Snap only the mesh anchor to the rendered orthographic outline.
def outline(view):
    if view == 'side':
        pairs = [
            (83, 213, 83, 214), (95, 191, 96, 195), (110, 163, 107, 162),
            (151, 90, 155, 90), (174, 50, 177, 56), (185, 34, 189, 34),
            (199, 23, 202, 22), (209, 21, 220, 15), (276, 19, 280, 15),
            (347, 12, 347, 15), (413, 16, 413, 15), (479, 15, 478, 15),
            (510, 21, 513, 19), (565, 26, 567, 34), (601, 51, 597, 56),
            (621, 87, 619, 90), (626, 161, 626, 162), (632, 211, 632, 214),
            (635, 288, 645, 289), (638, 357, 648, 362), (629, 371, 647, 374),
            (609, 371, 635, 374), (600, 348, 625, 350), (582, 332, 599, 332),
            (565, 326, 574, 323), (549, 326, 550, 323), (529, 329, 530, 326),
            (510, 342, 507, 342), (496, 373, 491, 374), (447, 373, 447, 374),
            (396, 374, 396, 374), (252, 378, 252, 374), (197, 376, 198, 374),
            (164, 372, 166, 374), (142, 366, 137, 362), (128, 351, 129, 347),
            (117, 320, 117, 321), (110, 284, 105, 289), (89, 275, 87, 263),
            (83, 246, 85, 246)]
        def convert(x, y):
            return (588+247*np.interp(x, [15, 72, 550, 660], [-2.32, -2, 0, .315]),
                    440-.988*(440-y))
        return [(x, y, *convert(s, h)) for x, y, s, h in pairs]
    # Symmetric half-outline. Offset, vertical pixel, mesh offset, mesh height.
    if view == 'front':
        half = [(0,12,0,15),(78,14,78,15),(105,18,111,22),(122,26,125,34),
                (135,39,131,47),(142,58,135,56),(146,98,139,90),
                (149,162,143,162),(149,216,144,214),(148,294,144,289),
                (146,354,142,362),(137,373,140,374),(96,378,96,374),(0,378,0,374)]
        cx = 188
    elif view == 'back':
        half = [(0,15,0,15),(77,17,78,15),(108,21,111,22),(124,28,125,34),
                (138,42,132,48),(146,62,135,56),(149,88,139,90),
                (155,219,144,214),(153,300,144,289),(153,353,144,362),(151,361,144,368),(149,364,144,371),
                (145,369,144,374),(137,370,132,374),(90,371,90,374),(0,371,0,374)]
        cx = 189
    else:
        half = [(0,86,0,83),(68,90,69,86),(96,100,106,95),(113,118,128,113),
                (124,150,140,142),(131,202,144,197),(140,300,144,300),
                (146,470,144,470),(146,581,145,600),(144,607,143,630),
                (137,619,139,642),(119,626,128,648),(0,627,0,648)]
        half = [(x, y, q*.988, 588+247*np.interp(s,[72,550,660],[-2,0,.315]))
                for x,y,q,s in half]
        cx = 184
    return [(cx+sign*x, y, (184 if view=='top' else 189)+sign*q, h)
            for sign, part in [(1,half),(-1,half[-2:0:-1])] for x,y,q,h in part]


def landmarks(view):
    # Interior anchors are independent of the contour. Use axle, gate, light,
    # windscreen, roof hem and vent positions to prevent radial stretching.
    if view == 'side':
        points = [(197, y, 197, y) for y in (60, 161, 193, 263, 350)]
        points += [(x, y, x, y) for x in (235, 314, 354, 439, 472) for y in (60, 190, 282, 342)]
        points += [(472, 220, 472, 220), (550, 216, 550, 216), (612, 212, 620, 214),
                   (550, 295, 550, 292), (121, 192, 121, 191), (161, 193, 161, 191),
                   (165, 244, 165, 246), (130, 250, 130, 250), (122, 205, 122, 200)]
        return [(x,y,588+247*np.interp(s,[72,550,660],[-2,0,.315]),440-.988*(440-h))
                for x,y,s,h in points]
    if view == 'top':
        return [(184+q, y, 184+q*.988, 588+247*(s-550)/239)
                for q in (-100,0,100) for y,s in [(198,197),(212,213),(342,341),(478,478),(556,549)]]
    if view == 'front':
        return [(188+q,y,189+q,h) for q in (-104,-81,0,81,104)
                for y,h in [(45,45),(161,162),(191,191),(231,231),(274,274),(344,344)]]
    return [(189+q,y,189+q*.954,h) for q in (-117,-68,0,68,117)
            for y,h in [(88,90),(143,144),(219,214),(271,269),(325,325)]]


def remap(src, xy, mode=cv.INTER_LINEAR):
    return cv.remap(src, xy.astype('f'), None, mode, borderMode=cv.BORDER_REPLICATE)


def register(view, body, shape):
    # Interpolate a smooth displacement field from paired contour lengths
    # and internal landmarks. Rendered edges are sampled at twice resolution.
    pairs = np.array(outline(view))
    mask = np.zeros(shape[:2], np.uint8)
    cv.fillPoly(mask, [np.rint(pairs[:, :2]).astype('i')], 255)
    contours, _ = cv.findContours((body > -99).astype('uint8'), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE)
    line = max(contours, key=cv.contourArea)[:, 0, :].astype(float)/2
    if cv.contourArea(line.astype('f'), oriented=True) < 0:
        line = line[::-1]
    anchors = cKDTree(line).query(pairs[:, 2:])[1]
    controls = list(landmarks(view))
    for i, end in enumerate(anchors):
        start = anchors[i-1]
        segment = line[np.arange(start, end + (len(line) if end < start else 0) + 1) % len(line)]
        if len(segment) == 1:
            continue
        assert len(segment) < .25*len(line), (view, i, start, end)
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(segment, axis=0), axis=1))]
        for j in range(0, len(segment)-1, 7):
            t = arc[j]/arc[-1]
            controls.append([*(pairs[i-1, :2]*(1-t)+pairs[i, :2]*t), *segment[j]])
    ctrl = np.array(controls)
    dest, src = ctrl[:, 2:], ctrl[:, :2]
    warp = RBFInterpolator(dest, src-dest, smoothing=.55)
    yy, xx = np.mgrid[:shape[0]+4:4, :shape[1]+4:4]
    coarse = warp(np.c_[xx.ravel(), yy.ravel()]).reshape(*yy.shape, 2)
    grid = np.indices(shape[:2])[::-1].transpose(1, 2, 0).astype('f')
    mapping = grid+remap(coarse, grid/4, cv.INTER_CUBIC)
    return mapping, mask, remap(mask, mapping) >= 128, body[::2, ::2] > -99, ctrl


def boundary(a):
    a = a.astype(np.uint8)
    return (a != cv.erode(a, np.ones((3,3), np.uint8)))


def diagnostics(view, photo, mapping, mask, registered, mesh, ctrl):
    def panel(img, region):
        im = img.copy()
        im[boundary(region)] = (255, 101, 30)
        im[boundary(mesh)] = (0, 237, 255)
        im[boundary(region) & boundary(mesh)] = (241, 255, 90)
        return im
    raw = panel(photo, mask)
    corrected = remap(photo, mapping)
    corrected[~registered] = (218, 221, 222)
    fitted = panel(corrected, registered)
    both = np.hstack([raw, fitted])
    canvas = cv.copyMakeBorder(both, 33, 33, 0, 0, cv.BORDER_CONSTANT, value=(21, 26, 30))
    for x, title in [(10, view.upper()+'   /   Original'), (10+photo.shape[1], 'Registered to LOD0')]:
        cv.putText(canvas, title, (x,22), cv.FONT_HERSHEY_SIMPLEX, .53, (230,235,235), 1, cv.LINE_AA)
    cv.putText(canvas, 'Shell only     Orange = photo trace     Cyan = mesh     Yellow = agreement',
               (10,canvas.shape[0]-11), cv.FONT_HERSHEY_SIMPLEX, .46, (235,235,235), 1, cv.LINE_AA)
    cv.imwrite(str(OUT/(view+'.png')), canvas[:, :, ::-1])
    def error(region):
        a, b = boundary(region), boundary(mesh)
        d = np.r_[distance_transform_edt(~a)[b], distance_transform_edt(~b)[a]]
        return dict(zip(('median','p95','maximum'), np.percentile(d,[50,95,100]).round(3).tolist()))
    residual = remap(mapping, ctrl[:,None,2:])[:,0]-ctrl[:,:2]
    return {'raw_px': error(mask), 'registered_px':error(registered),
            'control_point_rms_px':float(np.sqrt((residual**2).sum(1).mean()).round(3))}


def wheel_proof():
    # Register rotating parts separately, without extrapolating the body warp
    # into the air under the car. Centre and radius come from the tyre outline.
    photo = cv.imread(str(REF/'cng-side.png'))
    corrected = np.full_like(photo, 219)
    grid = np.indices(photo.shape[:2])[::-1].transpose(1, 2, 0)
    for part, x, y, r in [(1,72,381,51.5),(2,550,385,53)]:
        points = camera(XYZ[DATA['part']==part].reshape(-1,3),'side')[:,:2]
        center = (points.max(0)+points.min(0))/2
        radius = (points.max(0)-points.min(0))[1]/2
        mask = np.linalg.norm(grid-center,axis=-1) <= radius
        corrected[mask] = remap(photo,(grid-center)*r/radius+[x,y])[mask]
        hull = cv.convexHull(np.rint(points).astype('i'))
        cv.polylines(corrected,[hull],True,(255,208,0),1,cv.LINE_AA)
        cv.drawMarker(corrected,tuple(np.rint(center).astype(int)),(255,208,0),cv.MARKER_CROSS,12)
        cv.circle(photo,(x,y),round(r),(0,96,255),1,cv.LINE_AA)
    cv.putText(corrected,'Wheel centres  /  494 px at 247 px/m    Diameter  /  457 mm',
               (33,255),cv.FONT_HERSHEY_SIMPLEX,.52,(48,50,54),1,cv.LINE_AA)
    cv.imwrite(str(OUT/'axles.png'), np.vstack([photo[243:], corrected[232:]]))


def calibrate():
    wheel_proof()
    stats = {}
    for view in DIR:
        photo = cv.imread(str(REF/f'cng-{view}.png'))[:,:,::-1].copy()
        depth, body = zbuffer(view, photo.shape)
        full = photo.copy()
        full[boundary(depth[::2, ::2]>-99)] = (0, 197, 255)
        cv.imwrite(str(OUT/(view+'-raw-full.png')),full[:,:,::-1])
        params = register(view, body, photo.shape)
        stats[view] = diagnostics(view, photo, *params)
        print(view, stats[view], flush=True)
        np.savez(WORK/(view+'.npz'), depth=depth, body=body, mapping=params[0], photo=photo)
    (OUT/'errors.json').write_text(json.dumps(stats, indent=2)+'\n')


if __name__ == '__main__':
    calibrate()
