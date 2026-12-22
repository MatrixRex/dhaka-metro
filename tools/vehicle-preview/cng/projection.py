"""Bake the calibrated orthographic cameras onto the triangulated UV surface.
Run with system Python (NumPy, OpenCV, SciPy) via build.py in Blender 5.2.
"""
import os
os.environ['OPENBLAS_NUM_THREADS'] = '1'
import sys
import json
import cv2 as cv
import numpy as np
from scipy.ndimage import distance_transform_edt
from registration import (XYZ, UV, SHELL, HOOD, DIR, HERE, WORK, OUT, camera,
                          calibrate, raster, remap)

BASE = np.array([6., 131., 75.])
CLOTH = np.array([30., 35., 36.])
SIZE = 1024


def sat(x):
    return np.clip(x, 0., 1.)


def ramp(a, b, v):
    t = sat((v-a)/(b-a))
    return t*t*(3-2*t)


def mix(a, b, w):
    return a+(np.asarray(b)-a)*w[..., None]


def unit(a):
    return a/np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-10)


def normal_field():
    # Angle weighting makes the projection independent of diagonal choices.
    # Keep projection normals continuous through the 35-degree shading splits.
    v = XYZ[SHELL]
    p, ids = np.unique(v.reshape(-1, 3), axis=0, return_inverse=True)
    ids = ids.reshape(-1, 3)
    n = np.zeros_like(p)
    for k in range(3):
        a = unit(v[:, (k+1)%3]-v[:, k])
        b = unit(v[:, (k+2)%3]-v[:, k])
        angle = np.arccos(np.clip((a*b).sum(1), -1, 1))
        np.add.at(n, ids[:, k], unit(np.cross(a,b))*angle[:, None])
    field = np.zeros_like(XYZ)
    field[SHELL] = unit(n)[ids]
    return field


def surface():
    xyz = np.zeros((SIZE, SIZE, 3), 'f')
    normals = np.zeros_like(xyz)
    which = np.zeros((SIZE, SIZE), np.uint8)
    field = normal_field()
    for i in np.where(SHELL | HOOD)[0]:
        hit = raster(UV[i], xyz.shape)
        if hit is None:
            continue
        y, x, bary = hit
        assert not (which[y,x] & (bary.min(1) > .001)).any(), f'UV overlap on {i}'
        xyz[y,x] = bary @ XYZ[i]
        normals[y,x] = bary @ field[i]
        which[y,x] = 1 if SHELL[i] else 2
    return xyz, unit(normals), which


def sample(a, xy):
    # OpenCV remap dimensions are signed shorts, so process flat texel batches.
    return np.concatenate([remap(a, p[:,None])[:,0] for p in np.array_split(xy, 35) if len(p)])


def blurred(im, sigma):
    return cv.GaussianBlur(im, (0,0), sigma)


def remove_lighting(photo):
    """Separate detail from broad studio shadows within each pigment."""
    r,g,b = np.moveaxis(photo, -1, 0)
    y = .25*r+.63*g+.12*b
    green = ramp(7,28,g-r)*ramp(3,14,g-b)
    fabric = ramp(19,6,abs(g-r))*ramp(159,102,y)
    # Divide by a broad, mask-normalized blur. Exterior whites and dark
    # window apertures may not contribute to the estimate of illumination.
    layers = []
    for mask in (green, fabric):
        mean = blurred(y*mask,16)/np.maximum(blurred(mask,16),.002)
        fine = (y+16)/(np.maximum(mean,18)+16)-1
        layers.append(np.clip(fine,-.75,.6))
    return np.dstack([photo,green,fabric,*layers]).astype('f')


def cameras(p,n):
    """Project in world space and reject surfaces behind the camera Z buffer."""
    result = {}
    for name, direction in DIR.items():
        view = np.load(WORK/(name+'.npz'))
        photo = view['photo'].astype('f')
        local = p.copy()
        cos = n @ np.array(direction,'f')
        if name == 'side':
            # The opposite gate has the same pattern. Reflect its camera too.
            local[:,0] = abs(local[:,0])
            cos = abs(cos)
        projected = camera(local,name)
        xy, z = projected[:,:2], projected[:,2]
        front = sample(view['depth'],2*xy)
        body = sample(view['body'],2*xy)
        # Half-pixel slope tolerance for the supersampled depth map.
        tolerance = .0025+.002/np.maximum(.12,cos)
        visible = (z >= front-tolerance) & (z >= body-tolerance)
        source = sample(view['mapping'],xy)
        values = sample(remove_lighting(photo),source)
        weight = np.maximum(0,cos)**2.2 * visible
        result[name] = dict(rgb=values[:,:3], green=values[:,3], fabric=values[:,4],
                            paint=values[:,5], cloth=values[:,6], w=weight,
                            source=source, facing=cos)
    return result


def color_match(views):
    # Estimate channel gains on actual co-visible paint. Only low-frequency
    # pigment is matched. Metallic trim and lamp colours retain their hue.
    stats = {}
    for name, v in views.items():
        overlap = np.zeros_like(v['w'])
        for other in views.values():
            if other is not v:
                overlap += other['green']*other['w']
        weight = v['green']*v['w']*sat(overlap*5)
        mean = np.average(v['rgb'], axis=0, weights=weight+1e-10)
        corrected = (v['rgb']+4)*(BASE+4)/(mean+4)-4
        v['matched'] = corrected
        stats[name] = {'overlap_texels':int((weight>.01).sum()),
                       'source_mean':mean.round(2).tolist(), 'target':BASE.tolist()}
    (OUT/'paint-match.json').write_text(json.dumps(stats,indent=2)+'\n')


def frequency_blend(views, name, confidence):
    weighted, total = 0., 0.
    for v in views.values():
        w = v['w']*v[confidence]
        weighted += v[name]*w
        total += w
    # Inpaint occluded and grazing observations in the unrolled UV domain.
    valid = total > .024
    combined = weighted/(total+.0001)
    return combined, valid


def fill(field, valid, rows, cols):
    mask = np.zeros((SIZE,SIZE),np.uint8)
    values = np.zeros_like(mask,dtype='f')
    mask[rows,cols] = valid
    values[rows,cols] = field
    dist, nearest = distance_transform_edt(~mask.astype(bool),return_indices=True)
    propagated = values[tuple(nearest)]
    filled = blurred(propagated,2.2)*np.exp(-dist/10)
    return np.where(valid,field,filled[rows,cols])


def box(x,y,w,h,r):
    # Signed distance to a rounded feature centred at the local origin.
    a, b = abs(x)-w+r, abs(y)-h+r
    return np.hypot(np.maximum(a,0),np.maximum(b,0))+np.minimum(np.maximum(a,b),0)-r


def layer(rgb, detail, mask, v, threshold=.34):
    # A detail seen facing the camera remains crisp. Fade its confidence
    # smoothly at grazes and where another surface blocks this view.
    return mix(rgb, detail, mask*ramp(.002,threshold,v['w']))


def shade(p,n,rows,cols):
    views = cameras(p,n)
    color_match(views)
    paint = fill(*frequency_blend(views,'paint','green'),rows,cols)
    cloth = fill(*frequency_blend(views,'cloth','fabric'),rows,cols)
    x, length, z = p.T
    q = x*250
    a = abs(q)
    h = 440-z*250
    s = np.interp(length,[-2.32,-2,0,.315],[15,72,550,660])
    front, side, back = [views[k] for k in ('front','side','back')]
    # Continuous surface pigment, including areas with no source coverage.
    grain = np.sin(2.1*q+1.1*h+.8*s)*np.cos(.93*q+1.3*h-.61*s)
    pigment = BASE*(1+np.clip(.36*paint,-.17,.12)[:,None])
    low = sum((v['matched']-BASE)*np.minimum(v['w']*v['green'],1)[:,None]
              for v in views.values())
    # Reject duplicate features in the reflected studio lights and rear
    # bumper. The livery under the detailed regions is a single pigment.
    strength = .045+.51*ramp(188,217,s)*ramp(620,581,s)*ramp(334,298,h)
    rgb = BASE+(pigment-BASE)*strength[:,None]+np.clip(low,-30,30)*.019
    sx, sy = side['source'].T
    # Preserve pressed door details, hinge wear and panel recesses from the
    # side photo, removing the baked shadow and all white seen through glass.
    r,g,b = side['rgb'].T
    gate = (ramp(206,211,sx)*ramp(310,306,sx)+ramp(352,358,sx)*ramp(473,467,sx))
    gate *= ramp(62,70,sy)*ramp(195,190,sy)
    slot = ramp(310,314,sx)*ramp(349,344,sx)*ramp(60,66,sy)*ramp(286,279,sy)
    # Use the photographed lattice as a matte with a black backdrop. Hide
    # the anomalous second crossing pattern behind the rear gate.
    lattice_uv = side['source'].copy()
    lattice_uv[:,0] = 216+np.where(s>353,(s-356)*.76,(s-209)*.87)
    lattice_uv[:,1] = 80+(h-66)*.81
    dark = ramp(204,63,sample(np.load(WORK/'side.npz')['photo'].astype('f'),lattice_uv)[:,1])
    mesh = mix(np.array([4.,8.,8.]), [25,85,53], dark)
    bars = np.maximum(ramp(1.65,.42,abs(np.mod(s-314+3,6)-3)),
                      ramp(2.7,1.4,abs(np.mod(h-100+29,58)-29)))
    mesh = mix(mesh, mix(np.array([6.,9.,9.]),[25,68,48],bars),slot)
    interior = sat(gate+slot)
    raw = side['rgb']
    detail = BASE*(1+np.clip(side['paint']*.76,-.74,.21)[:,None])
    seams = ramp(74,38,g)*ramp(40,22,g-r)
    detail = mix(detail,raw*.8,seams)
    detail = mix(detail,mesh,interior)
    cap_seal = ramp(60,63,h)*ramp(73,68,h)*ramp(202,210,s)*ramp(479,466,s)
    detail = mix(detail, [9,70,41],cap_seal)
    # Do not project the mirror back, guard bars or the wheel into the shell.
    approved = ramp(186,196,sx)*ramp(632,617,sx)*ramp(370,358,sy)
    approved *= 1-ramp(465,482,sx)*ramp(324,335,sy)
    approved *= 1-ramp(217,200,sx)*ramp(126,113,sy)
    approved *= ramp(58,63,h)
    approved *= 1-ramp(465,493,sx)*ramp(323,337,sy)
    approved *= 1-ramp(472,497,sx)*ramp(289,304,sy)*ramp(631,614,sx)
    rgb = layer(rgb,detail,approved,side)
    # Wheel opening is centred on the measured axle in 3-D. The two source
    # overhangs disagree, so remap the pressed bead radially around the axle.
    radius = np.hypot(length,z-.2285)
    rim = ramp(.246,.259,radius)*ramp(.343,.32,radius)*ramp(.22,.295,z)*ramp(115,141,a)
    bead = np.exp(-((radius-.307)/.008)**2)-.66*np.exp(-((radius-.318)/.006)**2)
    rgb = mix(rgb,BASE*(1+.23*bead[:,None]+.04*paint[:,None]),rim)
    rgb = mix(rgb,BASE*.45,ramp(.266,.244,radius)*ramp(.23,.29,z)*ramp(115,141,a))
    # A single world-space hem defines the fabric edge in all four cameras.
    # The turn into the rear curtain has an 18-pixel sewn corner radius.
    brow = 25+39*ramp(172,208,s)
    brow -= 4*np.sin((s-205)/255*np.pi)**2*ramp(175,220,s)
    rear = 220-6*sat((s-472)/151)
    hem = np.maximum(brow-h, np.minimum(s-473,rear-h))
    fillet = (s>444)&(s<473)&(h>brow)&(h<brow+29)
    hem = np.where(fillet, np.hypot(s-444,h-brow-29)-29, hem)
    vinyl = CLOTH*(1+np.clip(.8*cloth,-.36,.48)[:,None])
    vinyl += 3.6*np.exp(-((h-hem*.1-35)/2.8)**2)[:,None]*ramp(485,575,s)[:,None]
    vinyl += np.exp(-((hem-4)/1.2)**2)[:,None]*13
    # Repeat the stitched welting along the same continuous hem used by
    # the gate frame and the rear fabric, independent of island boundaries.
    thread = np.sin((s+.98*h+.68*q)*1.02)
    vinyl += (ramp(.08,.5,thread)*np.exp(-((hem-6)/.62)**2))[:,None]*7
    vinyl -= np.exp(-((hem-1.8)/1.6)**2)[:,None]*9
    # The photo's stitched edge and rivets are positioned by hem distance.
    rivet = np.hypot(np.mod(s+26,52)-26,hem-4.5)
    vinyl += (ramp(2,.55,rivet)*ramp(461,483,s))[:,None]*65
    rgb = mix(rgb,vinyl,ramp(-.8,.8,hem))
    # Belt line and windscreen wrap use shared 3-D coordinates so the side
    # and front cameras cannot reproduce two different window edges.
    belt = np.exp(-((h-191.5)/1.55)**2)*ramp(201,192,s)
    rgb = mix(rgb,[14,47,34],belt*.85)
    fx, fy = front['source'].T
    window = box(q, h-103, 119+.095*(h-65),58,19)
    window = np.maximum(window,s-186)
    black = np.array([13.,20.,24.])+(159-h[:,None])*.075
    wind = mix(black, [36,40,41],ramp(-6,-3,window))
    wind += 12*np.exp(-((window+3.2)/1.05)**2)[:,None]
    rgb = mix(rgb,wind,ramp(1,-.5,window))
    wiper = ramp(3.5,1.5,abs(fx+fy-356))*ramp(185,190,fx)*ramp(272,268,fx)
    rgb = layer(rgb,[6,8,8],wiper,front)
    # Brightwork and lamps use their source chroma. Their masks terminate
    # at the actual feature borders, never at a UV edge.
    dx = abs(fx-188)
    indicator = box(dx-99,fy-177,21,8,3)
    plate = box(fx-188,fy-187,28,15,3)
    trim = np.minimum(indicator,plate)
    rgb = layer(rgb,front['rgb']*1.06,ramp(2,-1,trim),front,.17)
    # The nose grille continues around the return. Align the wire rows
    # before crossfading the two visible cameras.
    bar = sat((a-37)/90)
    lower = 275-25*bar
    upper = 200-4*bar
    edge = np.maximum((s-165),np.maximum(upper-h,h-lower))
    core = np.maximum(a-np.interp(h,[205,260,275,305,332],[30,43,41,34,27]),205-h)
    grille = np.minimum(edge,core)
    grille = np.maximum(grille,s-165)
    grille = np.maximum(grille,h-332+.028*a*a*ramp(290,307,h))
    front_rgb = front['rgb']*1.04
    # Where both cameras see the feature, transfer the side registration
    # into the front's normalized height and restrict it to visible trim.
    side_uv = side['source'].copy()
    side_uv[:,0] = np.clip(s,95,168)
    side_uv[:,1] = 202+(h-upper)/(lower-upper)*48-(s-118)*.07
    side_rgb = sample(np.load(WORK/'side.npz')['photo'].astype('f'),side_uv)
    wf = front['w'] * ramp(134,115,dx)
    ws = side['w'] * ramp(84,117,a)
    metal = (front_rgb*wf[:,None]+side_rgb*ws[:,None])/(wf+ws+1e-5)[:,None]
    metal = mix([26,29,29],metal,ramp(.002,.08,wf+ws))
    # A photographed wire reads twice if two projections disagree by one
    # pixel. Reconstruct just the common bend using the measured rail rows.
    join = ramp(92,105,a)*ramp(167,161,s)*ramp(260,253,h)
    wire = (h-upper)/(lower-upper)*5
    distance = abs(wire-np.rint(wire))
    wire_profile = np.exp(-(distance/.096)**2)
    crossing = np.exp(-((s-130)/1.08)**2)+np.exp(-((s-161)/1.15)**2)
    wrap = np.array([41.,44.,45.])+np.maximum(wire_profile,crossing)[:,None]*151
    wrap = wrap+.12*(np.minimum(metal,93)-46)
    metal = mix(metal,wrap,join)
    metal = mix(metal,[16,20,20],ramp(270,287,h))
    rgb = mix(rgb,metal,ramp(2,-1,grille))
    bx, by = back['source'].T
    tail = np.minimum(box(bx-189,by-276,87,55,4),box(abs(bx-189)-114,by-275,16,31,6))
    rear_detail = mix(back['rgb']*1.09, BASE*(1+back['paint'][:,None]*.8),back['green'])
    for line in (244,262,290,308):
        vent = box(abs(bx-189)-38.5,by-line,27.5,6.4,5)
        rear_detail = mix(rear_detail, [18.,34.,27.], ramp(1.7,-1,vent)*.87)
    rgb = layer(rgb,rear_detail,ramp(3,-2,tail),back,.26)
    aperture = box(bx-189,by-141,75,42,24)
    rear_glass = mix([7,11,12],[39,45,44],ramp(2.1,.7,abs(np.mod(bx-188+11,22)-11)))
    rear_glass = mix(rear_glass,back['rgb']*.72,ramp(-10,-7,aperture))
    rgb = layer(rgb,rear_glass,ramp(2,-1,aperture),back)
    return rgb+grain[:,None]*.83

def bake():
    xyz, normals, which = surface()
    image = np.zeros((SIZE,SIZE,3), 'f')
    mask = which != 0
    rows, cols = np.where(which==1)
    image[rows,cols] = shade(xyz[rows,cols], normals[rows,cols], rows, cols)
    # Dedicated top projection on the small front mudguard, removing the
    # specular hotspot and the black shadow under the front grille.
    p = xyz[which==2]
    hood_xy = camera(p,'top')[:,:2]
    hood_xy[:,0] = 184+p[:,0]*155
    hood_xy[:,1] = 35+(p[:,1]+2.28)*76
    hood = sample(remove_lighting(np.load(WORK/'top.npz')['photo'].astype('f')),hood_xy)
    image[which==2] = BASE*(1+np.clip(hood[:,5:6]*.36,-.11,.12))
    # Project the unobscured front wheel sidewall onto each rotating hub.
    yy, xx = np.indices((SIZE,SIZE))
    delta = np.stack((xx+.5-646.5, yy+.5-834.5),-1)
    radius = np.linalg.norm(delta,axis=2)
    hub = radius < 85.5
    src = delta[hub]/83.3*51.5
    src[:,1] = np.where(src[:,1]<-36,-src[:,1],src[:,1])
    wheel = sample(np.load(WORK/'side.npz')['photo'].astype('f'),src+[72,381])
    image[hub] = mix(wheel,[29,29,28],ramp(75,85,radius[hub]))
    mask |= hub
    for i, base in enumerate(([15,19,19], [6,109,61], [37,42,43], [4,52,30], [28,28,27])):
        x = xx-809-(i%3)*85
        y = yy-787-(i//3)*119
        use = (abs(x)<=25)&(abs(y)<=33)
        image[use] = np.array(base)*(1+.035*np.sin(x[use]*.26)+.025*np.cos(y[use]*.43))[:,None]
        mask |= use
    # Dilate each island out to the nearest Voronoi bisector. Gutters are
    # at least 16 px wide. Leave only the interior of unused space neutral.
    dist, near = distance_transform_edt(~mask,return_indices=True)
    pixels = image[tuple(near)]
    pixels[dist > 18] = (18,26,24)
    cv.imwrite(str(HERE/'cng.png'), np.clip(pixels[:,:,::-1],0,255).astype('uint8'))


if __name__ == '__main__':
    if '--reuse' not in sys.argv:
        calibrate()
    bake()
