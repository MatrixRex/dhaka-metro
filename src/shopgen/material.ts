// One material for every part of every shop, so units can be merged: the vertex says what it is and whose lamps light it.
import * as T from 'three'
import { withBevel } from '../bevel/shader'
import type { ShopgenParams } from '../editor/schemas'
import { attachHotCompile, reloadShaderScope } from '../editor/shader-hot'
import { acceptConfigHmr } from '../editor/store'
import { atmosphere } from '../env/atmosphere'
import { night } from '../nightlight'
import type { ShopArt } from './assets'
import type { ShopSurfaces } from './shared'
import type { Lamp } from './layout'
import defaults from './params.json' with { type: 'json' }

import { KIND, LAMPS, MAX_SHOPS } from './kinds.ts'
export { KIND, LAMPS, MAX_SHOPS }
const ROW = LAMPS * 2 + 1

const PARS = /* glsl */ `
uniform sampler2D uIds, uFlags, uSigns, uLamps, uDetail;
uniform float uDetailAmount, uWear;
uniform highp sampler2DArray uSurfColor, uSurfRelief;
uniform sampler2D uGrunge, uCloth;
uniform vec4 uShutter;
uniform vec2 uSlats, uAtlas;
uniform float uWindows, uWeather, uTime, uBaked, uLitFraction;
uniform float uInteriorDark, uLampDay, uLampNight, uLampGlow, uLightbox, uSlatRelief, uBakedEdge, uBounce;
varying vec3 vShopColor, vShopPos, vShopNormal;
varying vec2 vTile, vShop;
varying vec4 vLocal, vData;
flat varying float vSeed;

float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + 1.0), f.x), f.y);
}
// the picture's own axes on the surface, from how the atlas runs across the screen
mat3 sFrame(vec3 eye, vec3 N, vec2 uv) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1p = cross(q1, N), q0p = cross(N, q0);
  vec3 T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float scale = det == 0.0 ? 0.0 : inversesqrt(det);
  return mat3(T * scale, B * scale, N);
}
float sLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// turns the hue about the grey axis and puts the luminance back
vec3 sHue(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  vec3 r = max(c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a)), 0.0);
  return r * (sLum(c) / max(sLum(r), 1e-4));
}
// the shop's own lamps: distance falloff and facing, so what stands in front of them is back-lit
vec3 sLamps(vec3 P, vec3 N, float shine, out vec3 spec) {
  vec3 sum = vec3(0.0);
  spec = vec3(0.0);
  int shop = int(vShop.x + 0.5);
  vec3 V = normalize(cameraPosition - P);
  for (int i = 0; i < ${LAMPS}; i++) {
    vec4 a = texelFetch(uLamps, ivec2(i * 2, shop), 0);
    if (a.w <= 0.0) continue;
    vec4 c = texelFetch(uLamps, ivec2(i * 2 + 1, shop), 0);
    vec3 L = a.xyz - P;
    // a tube is long: measure from the nearest point of it
    L.x -= clamp(L.x, -c.w, c.w);
    float d2 = dot(L, L);
    vec3 l = L * inversesqrt(max(d2, 1e-4));
    float facing = clamp(dot(N, l) * 0.85 + 0.15, 0.0, 1.0);
    float fall = a.w / (0.3 + d2 * 2.6);
    sum += c.rgb * fall * facing;
    if (shine > 0.0) spec += c.rgb * fall * pow(max(dot(reflect(-l, N), V), 0.0), 40.0) * shine;
  }
  return sum;
}
// --- the upper floors' glass (kind 10) ---
// the room behind a showroom's pane, traced from the eye: p metres on the pane, d the ray along, up and into the room
vec3 sRoom(vec2 p, vec2 size, vec3 d, float seed, vec3 accent) {
  float x0 = -0.5, x1 = size.x + 0.5, y0 = -0.14, y1 = size.y + 0.25, deep = 3.8;
  vec3 o = vec3(p, 0.0);
  float tz = deep / d.z;
  float tx = d.x > 1e-4 ? (x1 - p.x) / d.x : d.x < -1e-4 ? (x0 - p.x) / d.x : 1e5;
  float ty = d.y > 1e-4 ? (y1 - p.y) / d.y : d.y < -1e-4 ? (y0 - p.y) / d.y : 1e5;
  float t = min(tz, min(tx, ty));
  vec3 q = o + d * t;
  vec3 wallC = mix(vec3(0.72, 0.72, 0.7), vec3(0.74, 0.66, 0.54), step(0.5, fract(seed * 17.3)));
  float tv = step(0.62, fract(seed * 5.9));
  vec3 col;
  if (t == ty && d.y > 0.0) {
    // ceiling, with long light panels
    vec2 c = vec2(fract(q.x / 1.1 + seed), fract(q.z / 1.3));
    float strip = step(0.36, c.x) * step(c.x, 0.64) * step(0.14, c.y) * step(c.y, 0.9);
    col = mix(vec3(0.42), vec3(2.1), strip);
  } else if (t == ty) {
    // a polished tile floor that catches the lights
    vec2 g = abs(fract(q.xz / 0.6) - 0.5);
    col = vec3(0.5, 0.47, 0.42) * (1.0 - 0.18 * step(0.47, max(g.x, g.y)));
    col += 0.3 * smoothstep(0.3, 0.0, abs(fract(q.x / 1.1 + seed) - 0.5)) * smoothstep(0.2, 1.0, q.z / deep);
    col *= 1.0 - 0.35 * smoothstep(deep - 0.6, deep, q.z);
  } else {
    // back and side walls: lit shelves of boxed phones, or a wall of televisions
    float u = t == tz ? q.x : q.z + 7.0, h = q.y;
    col = wallC;
    if (h > y1 - 0.55) col = accent * 1.3;
    else if (t == tz && tv > 0.5) {
      vec2 c = vec2(u / 1.05, (h - 0.55) / 0.72), f = fract(c);
      if (h > 0.55 && h < 1.99 && f.x > 0.07 && f.x < 0.93 && f.y > 0.1 && f.y < 0.9) {
        float k = sHash(floor(c) + seed * 9.0);
        col = sHue(vec3(0.1, 0.35, 0.75), k * 6.0) * (0.5 + 1.0 * f.y) + 0.35 * step(abs(f.x - f.y), 0.12);
      } else if (h < 0.5) col = vec3(0.14, 0.12, 0.1);
    } else {
      vec2 c = vec2(u / 0.2, h / 0.42), f = fract(c);
      float k = sHash(floor(c) + seed * 13.0);
      if (h > 0.2 && h < y1 - 0.65) {
        if (f.y < 0.1) col = vec3(0.16, 0.14, 0.12);
        else if (f.y < 0.66 && f.x > 0.18 && f.x < 0.82) col = k < 0.3 ? vec3(0.04, 0.05, 0.07) : k < 0.55 ? vec3(0.95) : sHue(vec3(0.6, 0.14, 0.1), k * 14.0);
        else col *= 0.75 + 0.45 * f.y;
      }
      // a brand bay breaks the run
      if (t == tz && abs(q.x - size.x * (0.25 + 0.5 * fract(seed * 3.7))) < 0.42 && h > 0.2) col = h > 1.55 ? accent * 1.5 : h > 0.95 && h < 1.45 ? vec3(0.9) : accent * 0.55;
    }
    col *= 0.7 + 0.45 * smoothstep(y0, y1, h);
  }
  // two rows of display tables, their tops toward the eye looking down, far row first
  for (int i = 1; i >= 0; i--) {
    float near = 0.75 + float(i) * 1.45, far = near + 0.55, top = y0 + 0.82;
    float pitch = 1.25, shift = fract(seed * (7.0 + float(i) * 4.0)) * pitch;
    if (d.y < -1e-4) {
      float tt = (top - p.y) / d.y;
      vec3 h = o + d * tt;
      float u = mod(h.x + shift, pitch);
      if (tt < t && h.z > near && h.z < far && u < 0.9 && h.x > x0 && h.x < x1) {
        vec2 c = vec2(u / 0.18, (h.z - near) / 0.27), f = fract(c);
        bool phone = f.x > 0.22 && f.x < 0.78 && f.y > 0.15 && f.y < 0.82;
        col = phone ? (sHash(floor(c) + seed) < 0.5 ? vec3(0.05, 0.08, 0.14) : vec3(0.25, 0.5, 0.8)) : vec3(0.82, 0.8, 0.76);
        t = tt;
      }
    }
    float tf = near / d.z;
    vec3 h = o + d * tf;
    float u = mod(h.x + shift, pitch);
    if (tf < t && h.y < top && h.y > y0 && u < 0.9 && h.x > x0 && h.x < x1) {
      col = h.y > top - 0.07 ? vec3(0.9) : h.y > top - 0.2 ? accent : u < 0.06 || u > 0.84 || h.y < y0 + 0.12 ? vec3(0.08) : vec3(0.5, 0.49, 0.46);
      t = tf;
    }
  }
  return col;
}
// what an outside pane mirrors, stylised: sky above an uneven line of the buildings across the road
vec3 sMirror(vec3 r, float along) {
  float u = r.x / max(r.z, 0.25) * 2.0 + along * 0.22;
  float line = -0.52 + 0.32 * sNoise(vec2(u * 0.9, 3.0)) + 0.14 * step(0.5, sNoise(vec2(u * 2.7, 9.0))) + r.y * 0.1;
  vec3 sky = mix(vec3(0.55, 0.66, 0.76), vec3(0.2, 0.36, 0.62), clamp((r.y - line) * 1.3, 0.0, 1.0));
  vec2 w = vec2(u * 7.0, (r.y - line) * 16.0);
  vec3 town = mix(vec3(0.13, 0.14, 0.14), vec3(0.34, 0.3, 0.25), sHash(vec2(floor(u * 1.8), 4.0)));
  town *= 1.0 - 0.35 * step(0.5, fract(w.x)) * step(0.5, fract(w.y));
  return mix(town, sky, smoothstep(-0.015, 0.015, r.y - line));
}
`
;

const SURFACE = /* glsl */ `
// 16 or 32 over the kind: a surface like any other by day, lit from within after dark, cool or warm
int kind = int(vData.x + 0.5);
int inner = kind / 16;
kind -= inner * 16;
// flat: the tube hashes turn a last-bit difference between pixels (NVIDIA interpolation) into noise
float seed = vSeed;
// this shop's own age: how much more or less worn and weathered than the rest
vec4 age = texelFetch(uLamps, ivec2(${LAMPS * 2}, int(vShop.x + 0.5)), 0);
float wear = uWear * age.x, weather = uWeather * age.y;
vec3 albedo = vShopColor;
vec3 sGlow = vec3(0.0);
float sRough = 0.85;
vec3 sRelief = vec3(0.5, 0.5, 0.85);
float sSlat = 0.0, sSlatFade = 0.0;
bool sPainted = false;
vec3 sGlass = vec3(0.0), sPane = vec3(0.0);

vec4 art = texture2D(map, vMapUv);
float itemId = floor(texture2D(uIds, vMapUv).r * 255.0 + 0.5);
vec4 board = texture2D(uSigns, vTile);

// shutter: tiled sideways; above its own height a middle band repeats on whole slats
float texel = uShutter.z / 2.0;
float along = vTile.x * texel, up = vTile.y * texel;
vec2 gradX = vec2(dFdx(along), -dFdx(up)) / uAtlas, gradY = vec2(dFdy(along), -dFdy(up)) / uAtlas;
float period = max(1.0, floor(uShutter.w * 0.4 / uSlats.x)) * uSlats.x;
float low = uShutter.w * 0.75 - period;
float wrapped = up > low + period ? low + mod(up - low, period) : up;
float fromTop = clamp(uShutter.w - wrapped, 0.5, uShutter.w - 0.5);
vec3 shutterArt = textureGrad(map, (uShutter.xy + vec2(fract(vTile.x / 2.0) * uShutter.z, fromTop)) / uAtlas, gradX, gradY).rgb;
float slatPos = (fromTop - uSlats.y) / uSlats.x;
float slatWidth = fwidth(up / uSlats.x);

if (kind == 1) {
  albedo = art.rgb * vShopColor;
  diffuseColor.a *= art.a;
  int slot = int(vData.z + 0.5);
  if (slot > 0 && slot < 4 && texelFetch(uFlags, ivec2(int(itemId), 0), 0).r > 0.5) {
    float turn = slot == 1 ? 1.2 : slot == 2 ? 2.5 : slot == 3 ? -1.5 : -0.6;
    albedo = sHue(albedo, turn);
  }
  sRough = 0.6;
} else if (kind == 8) {
  // a shared tiling surface; vTile counts repeats, up the picture being up the wall
  vec2 st = vec2(vTile.x, -vTile.y);
  // 16 added: the same surface on a sheet whose shape is already modelled, so without its relief
  // 32 added: painted, the colour covering the picture but for some of its rust
  int layerAt = int(vData.z + 0.5);
  vec3 at = vec3(st, float(layerAt % 16));
  vec2 gx = dFdx(st), gy = dFdy(st);
  vec3 bareSheet = textureGrad(uSurfColor, at, gx, gy).rgb;
  albedo = bareSheet * vShopColor;
  if (layerAt >= 32) {
    float rusty = smoothstep(0.04, 0.2, bareSheet.r - bareSheet.b);
    vec3 paint = vShopColor * (0.45 + 1.1 * dot(bareSheet, vec3(0.3, 0.55, 0.15)));
    albedo = mix(paint, albedo, rusty * 0.55);
  }
  sRelief = textureGrad(uSurfRelief, at, gx, gy).rgb;
  if ((layerAt / 16) % 2 == 1) sRelief.rg = vec2(0.5);
  sRough = sRelief.b;
} else if (kind == 9) {
  // a picture with a relief map of its own, laid by vTile: red and green the tilt, blue the roughness
  albedo = art.rgb * vShopColor;
  vec3 relief = texture2D(uCloth, vTile).rgb;
  sRelief = relief;
  sRough = relief.b;
} else if (kind == 2 || kind == 7) {
  albedo = art.rgb * vShopColor;
  sRough = kind == 7 ? 0.22 : 0.75;
} else if (kind == 3) {
  albedo = shutterArt * vShopColor * 1.3;
  sSlat = fract(slatPos);
  sSlatFade = 1.0 - smoothstep(0.25, 0.6, slatWidth);
  albedo *= 1.0 - 0.3 * uSlatRelief * sSlatFade * (1.0 - smoothstep(0.0, 0.14, min(sSlat, 1.0 - sSlat)));
  float dirt = sNoise(vec2(vTile.x * 9.0 + seed * 31.0, vTile.y * 1.3));
  float rust = smoothstep(0.72, 0.9, sNoise(vTile * vec2(5.0, 11.0) + seed * 17.0) + 0.25 * (1.0 - smoothstep(0.0, 0.5, vTile.y)));
  albedo *= 1.0 - weather * 0.3 * smoothstep(0.45, 0.85, dirt);
  albedo = mix(albedo, vec3(0.17, 0.08, 0.03), rust * weather * 0.6);
  sRough = 0.55;
} else if (kind == 4 && vData.z > 1.5) {
  // painted straight onto the wall, and left out in years of weather: where the paint is gone the wall behind shows
  sPainted = true;
  vec2 p = vLocal.xy, size = vLocal.zw, q = p / size;
  vec2 at = p + vec2(seed * 7.31, seed * 3.17);
  float old = clamp(weather / 0.35 * (0.55 + 0.6 * vData.y), 0.0, 1.0);
  float big = sNoise(at * 3.2), mid = sNoise(at * 13.0 + 7.1), fine = sNoise(at * 55.0 + 3.3);
  vec2 wobble = (vec2(mid, sNoise(at * 17.0)) - 0.5) * 4.0 / vec2(textureSize(uSigns, 0));
  vec4 paint = textureGrad(uSigns, vTile + wobble, dFdx(vTile) * 1.2, dFdy(vTile) * 1.2);
  // the wall's own plaster, read through the paint: its relief and its blotches
  vec2 st = vShopPos.xy * 0.5;
  float grain = sLum(texture(uSurfColor, vec3(st, 0.0)).rgb);
  sRelief = texture(uSurfRelief, vec3(st, 0.0)).rgb;
  albedo = paint.rgb * clamp(0.3 + grain * 1.35, 0.55, 1.1);
  // sun-bleached and chalky
  float bleach = old * smoothstep(0.2, 0.8, big * 0.6 + q.y * 0.4);
  albedo = mix(albedo, vec3(sLum(albedo)) * vec3(0.55, 0.52, 0.46) + vec3(0.22, 0.2, 0.16), 0.2 + bleach * 0.45);
  // brown damp in patches, and dirty water run down from the ledge
  float damp = smoothstep(0.42, 0.78, sNoise(at * vec2(1.4, 2.6) + 11.0));
  albedo = mix(albedo, albedo * vec3(0.46, 0.38, 0.27), damp * old * 0.8);
  float run = smoothstep(0.5, 0.86, sNoise(vec2(at.x * 17.0, p.y * 1.1))) * (0.25 + 0.75 * q.y);
  albedo *= 1.0 - run * old * 0.55;
  // the same streaks that cross the wall either side of it
  vec3 gn = normalize(vShopNormal);
  vec4 g = texture2D(uGrunge, vec2(dot(vShopPos.xz, normalize(vec2(gn.z, -gn.x))), vShopPos.y) / 2.3 + vec2(vSeed * 7.31, vSeed * 3.17));
  albedo *= 1.0 - weather * 0.9 * (g.a * 2.0 - 1.0);
  // flaked away in patches, worse low down and at the ends, and pitted all over
  float side = 1.0 - smoothstep(0.0, 0.3, min(p.x, size.x - p.x));
  float gone = big * 0.45 + mid * 0.35 + fine * 0.2 + (1.0 - q.y) * 0.07 + side * 0.08;
  float keep = 1.0 - step(0.775 - old * 0.065, gone);
  keep *= 1.0 - step(0.9 - old * 0.05, fine * 0.7 + mid * 0.3);
  // thinned to the plaster's own pale where it has not yet come away
  albedo = mix(albedo, vec3(0.42, 0.38, 0.3) * (0.4 + grain), smoothstep(0.56, 0.74, gone) * old * 0.6);
  diffuseColor.a *= paint.a * keep;
  sRough = 0.92;
  sGlow = albedo * uBounce * (1.0 - uWindows);
} else if (kind == 4) {
  vec2 p = vLocal.xy, size = vLocal.zw, q = p / size;
  // the grunge in metres of the board, each board from its own place in it
  vec2 at = p + vec2(seed * 7.31, seed * 3.17);
  vec4 g = texture2D(uGrunge, at / 1.6);
  vec4 f = texture2D(uGrunge, at / 0.42 + 0.37);
  // how far gone this board is; some age shows even on a new one
  float old = clamp(weather / 0.35 * (0.35 + 0.75 * vData.y), 0.0, 1.0);
  float soil = max(old, wear * 0.6 * step(0.001, weather));
  // brushed by hand: the letters' edges wander, and the paint is read a little soft
  vec2 wobble = (vec2(f.b, texture2D(uGrunge, at / 0.31).b) - 0.5) * 2.2 / vec2(textureSize(uSigns, 0));
  albedo = textureGrad(uSigns, vTile + wobble, dFdx(vTile) * 1.15, dFdy(vTile) * 1.15).rgb;
  // paint laid unevenly, then bleached chalky by the sun, most at the top
  albedo *= 0.86 + 0.28 * g.b;
  float bleach = old * smoothstep(0.25, 0.75, g.r * 0.6 + f.b * 0.4 + q.y * 0.25);
  albedo = mix(albedo, vec3(sLum(albedo)) * vec3(0.55, 0.53, 0.48) + vec3(0.24, 0.22, 0.18), bleach * 0.62);
  // rain runs and settled dust
  float streak = (g.a * 2.0 - 1.0) * (0.35 + 0.65 * q.y);
  albedo *= 1.0 - soil * 0.5 * streak;
  float edge = min(min(p.x, size.x - p.x), min(p.y, size.y - p.y));
  float dust = smoothstep(0.45, 0.85, g.b) * 0.7 + (1.0 - smoothstep(0.0, 0.17, p.y + (f.b - 0.5) * 0.14)) + (1.0 - smoothstep(0.02, 0.09, edge)) * 0.5;
  albedo = mix(albedo, albedo * vec3(0.55, 0.47, 0.36) + vec3(0.025, 0.02, 0.012), clamp(dust, 0.0, 1.0) * soil * 0.75);
  // screws along the top and bottom, each weeping rust
  float pitch = (size.x - 0.12) / max(1.0, floor(size.x / 0.7));
  float col = floor((p.x - 0.06) / pitch + 0.5);
  float dx = abs(p.x - 0.06 - col * pitch + (f.g - 0.5) * 0.012);
  float drop = size.y - 0.045 - p.y;
  float run = 0.05 + 0.3 * sHash(vec2(col, seed * 57.0)) * old;
  float weep = (1.0 - smoothstep(0.004, 0.022, dx)) * step(0.0, drop) * (1.0 - smoothstep(0.0, run, drop));
  float head = 1.0 - smoothstep(0.009, 0.014, length(vec2(dx, min(abs(drop), abs(p.y - 0.045)))));
  float rust = smoothstep(0.74, 0.94, g.g * 0.75 + f.g * 0.25 + (1.0 - smoothstep(0.0, 0.13, edge)) * 0.2) * old;
  rust = max(rust, weep * soil * 0.85);
  // flakes of paint gone down to the sheet, which then browns
  float lost = smoothstep(0.98, 1.05, f.r * 0.55 + g.r * 0.45 + (1.0 - smoothstep(0.0, 0.12, edge)) * 0.2 + old * 0.16) * old;
  lost *= vData.z > 0.5 ? 0.0 : 1.0;
  albedo = mix(albedo, mix(vec3(0.24, 0.22, 0.19), vec3(0.14, 0.07, 0.03), smoothstep(0.4, 0.75, g.g)), lost);
  albedo = mix(albedo, vec3(0.15, 0.06, 0.02) * (0.7 + 0.6 * f.b), rust);
  albedo = mix(albedo, vec3(0.05, 0.045, 0.04), head);
  // the angle-iron frame the sheet is nailed to
  float rim = 1.0 - smoothstep(0.022, 0.028, edge);
  albedo = mix(albedo, mix(vec3(0.085, 0.08, 0.075), vec3(0.13, 0.055, 0.02), smoothstep(0.35, 0.75, f.g) * soil) * (0.75 + 0.5 * f.b), rim);
  sRough = mix(0.5, 0.85, max(max(bleach, lost), rust));
  if (vData.z > 0.5) {
    // tubes behind the diffuser: some dim, some dead, the odd one flickering
    float n = max(2.0, floor(size.x / 0.4));
    float gap = size.x / n;
    float lit = 0.0;
    for (float i = 0.0; i < 10.0; i++) {
      if (i >= n) break;
      float r = sHash(vec2(i, seed * 91.0));
      float bright = r < 0.16 ? 0.04 : r < 0.42 ? 0.4 : 1.0;
      if (sHash(vec2(i + 3.0, seed * 7.0)) > 0.9)
        bright *= 1.0 - step(0.72, sNoise(vec2(uTime * 0.5, seed * 13.0 + i))) * step(0.5, sHash(vec2(floor(uTime * 16.0), i)));
      float dx = (p.x - (i + 0.5) * gap) / (gap * 0.55);
      float ends = smoothstep(0.02, 0.14, q.y) * (1.0 - smoothstep(0.86, 0.98, q.y));
      lit += bright * exp(-dx * dx) * (0.55 + 0.45 * ends);
    }
    vec2 corner = min(p, size - p);
    float dark = 0.3 + 0.7 * smoothstep(0.02, 0.42, length(corner));
    float grime = 1.0 - (0.25 + 0.3 * weather) * smoothstep(0.45, 0.85, sNoise(p * 5.0 + seed * 3.0));
    sGlow = albedo * (0.1 + 0.95 * lit) * dark * grime * uWindows * uLightbox;
  }
} else if (kind == 5) {
  sGlow = vShopColor * uLampGlow * mix(0.35, 1.0, uWindows);
  albedo = vec3(0.6);
} else if (kind == 10) {
  // glass: tint says which (0 flat's window, 1 office, 2 bank, 3 market, 4 showroom), data a pane's width in metres
  int gt = int(vData.z + 0.5);
  vec2 p = vLocal.xy, size = vLocal.zw;
  float cols = vData.y > 0.01 ? max(1.0, floor(size.x / vData.y + 0.5)) : 1.0;
  float rows = gt == 3 ? max(1.0, floor(size.y / 0.82 + 0.5)) : gt == 2 ? max(1.0, floor(size.y / 1.1 + 0.5)) : 1.0;
  vec2 pane = size / vec2(cols, rows);
  vec2 cell = min(floor(p / pane), vec2(cols, rows) - 1.0), q = p / pane - cell;
  float r1 = sHash(cell + seed * 41.0), r2 = sHash(cell.yx + seed * 73.0 + 2.0);
  vec3 Nv = normalize(mat3(viewMatrix) * normalize(vShopNormal));
  vec3 upV = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
  vec3 Tv = normalize(cross(upV, Nv));
  vec3 V = normalize(-vViewPosition);
  vec3 d = vec3(dot(V, Tv), dot(V, upV), max(-dot(V, Nv), 0.08));
  float along = dot(vShopPos.xz, normalize(vec2(vShopNormal.z, -vShopNormal.x)));
  // no two panes sit quite true
  vec3 mirror = sMirror(vec3(d.x + (r1 - 0.5) * 0.09, d.y + (r2 - 0.5) * 0.07, d.z), along);
  float fres = 0.55 + 0.45 * pow(1.0 - min(d.z, 1.0), 2.0);
  float day = 1.0 - uWindows;
  vec3 tone = vShopColor;
  sRough = 0.07;
  if (gt == 4) {
    vec3 room = sRoom(p, size, d, seed, tone);
    vec3 light = fract(seed * 29.0) < 0.5 ? vec3(1.12, 0.98, 0.8) : vec3(0.92, 1.0, 1.08);
    albedo = vec3(0.012);
    sGlow = room * light * mix(0.5, 0.36, uWindows) + mirror * 0.09 * fres * day;
    // a sheen across the pane
    sGlow += day * 0.035 * smoothstep(0.75, 1.0, sin((p.x + p.y * 0.6) * 1.7 + seed * 40.0));
  } else if (gt == 0) {
    // a room in the dark behind, a curtain part drawn
    float side = fract(seed * 13.0), cover = 0.2 + 0.65 * fract(seed * 23.0);
    float x = p.x / size.x;
    bool drawn = side < 0.35 ? x < cover : side < 0.7 ? x > 1.0 - cover : side < 0.85 && abs(x - 0.5) > 0.5 - cover * 0.4;
    float k = fract(seed * 37.0);
    vec3 cloth = k < 0.25 ? vec3(0.45, 0.36, 0.24) : k < 0.45 ? vec3(0.32, 0.07, 0.07) : k < 0.6 ? vec3(0.08, 0.2, 0.22) : k < 0.8 ? vec3(0.55, 0.52, 0.46) : vec3(0.3, 0.14, 0.28);
    cloth *= 0.72 + 0.28 * sin(p.x * 48.0 + sin(p.x * 17.0) * 2.0);
    albedo = drawn ? cloth * 0.55 : vec3(0.012, 0.015, 0.018);
    sGlow = mirror * 0.1 * fres * day;
    float on = step(fract(seed * 7.7), 1.29 * uLitFraction);
    vec3 lamp = fract(seed * 31.0) > 0.7 ? vec3(0.75, 0.9, 1.0) : vec3(1.35, 0.85, 0.4);
    vec3 inside = drawn ? cloth * 1.6 : vec3(0.2 + 0.35 * smoothstep(0.35, 1.0, p.y / size.y)) * (1.0 - 0.6 * step(p.y / size.y, 0.3) * step(0.5, sNoise(vec2(p.x * 3.0, seed * 50.0))));
    sGlow += inside * lamp * on * uWindows * 0.95;
  } else {
    bool market = gt == 3;
    float shade = 0.85 + 0.3 * r1;
    albedo = tone * (market ? 0.45 : gt == 2 ? 0.2 : 0.12) * shade;
    vec3 film = mix(tone / max(sLum(tone), 0.08), vec3(1.0), market ? 0.2 : 0.35);
    sGlow = mirror * min(film, vec3(2.2)) * (market ? 0.34 : gt == 2 ? 0.44 : 0.42) * fres * shade * day;
    if (gt == 1) {
      // blinds let down to different heights
      float down = r2 > 0.55 ? 0.15 + 0.7 * fract(r2 * 9.0) : 0.0;
      if (q.y > 1.0 - down) {
        float slat = 0.8 + 0.2 * step(0.35, fract(p.y / 0.09));
        albedo = mix(albedo, vec3(0.4, 0.39, 0.34) * slat, 0.7);
        sGlow *= 0.6;
      }
    }
    // after dark: whole stretches of an office, the odd trader's unit, most of a bank's hall
    float on = step(sHash(vec2(floor((cell.x + seed * 9.0) / 2.0), seed * 97.0 + cell.y)), (gt == 1 ? 0.42 : gt == 2 ? 0.7 : 0.3) * uLitFraction / 0.35);
    vec2 h = vec2(along + d.x / d.z * 1.4, p.y + d.y / d.z * 1.4);
    float tube = d.y > 0.0 || h.y > size.y - 0.12 ? step(0.55, fract(h.x / 0.9)) : 0.0;
    vec3 inside = gt == 3 ? mix(tone * 1.6, vec3(0.7, 0.75, 0.6), 0.45) * 0.35
      : (gt == 2 ? vec3(0.2, 0.14, 0.065) : vec3(0.1, 0.14, 0.16)) * (0.55 + 0.6 * smoothstep(0.0, 1.0, p.y / size.y)) * (1.0 - 0.45 * step(p.y, 0.55 + 0.35 * sHash(vec2(floor(along / 0.7), seed))));
    // desks and people's backs along the sill, a column here and there
    if (gt != 3) inside *= 1.0 - 0.6 * step(0.8, sNoise(vec2(along * 1.7, seed * 3.0)));
    sGlow += (inside + tube * 0.4) * on * uWindows;
  }
  // the glazing bars between panes
  vec2 edge = min(q, 1.0 - q) * pane;
  vec2 aa = fwidth(p);
  float bar = 0.0;
  if (cols > 1.5) bar = 1.0 - smoothstep(0.018, 0.018 + aa.x, edge.x);
  if (rows > 1.5) bar = max(bar, 1.0 - smoothstep(0.018, 0.018 + aa.y, edge.y));
  vec3 metal = gt == 4 ? vec3(0.5) : gt == 3 ? vec3(0.42, 0.44, 0.45) : vec3(0.09, 0.1, 0.11);
  albedo = mix(albedo, metal, bar);
  sGlow *= 1.0 - bar;
  sRough = mix(sRough, 0.45, bar);
  sGlass = sGlow;
  sPane = albedo;
} else {
  float n = sNoise(vec2(vLocal.x * 3.0 + seed * 13.0, vLocal.y * 3.0));
  float run = smoothstep(0.55, 0.9, sNoise(vec2(vLocal.x * 14.0 + seed * 7.0, vLocal.y * 0.9)));
  albedo *= 1.0 - weather * (0.18 * run + 0.14 * n);
  albedo = mix(albedo, vec3(0.13, 0.1, 0.07), uBakedEdge * weather * (1.0 - smoothstep(0.0, 0.7, vShopPos.y)) * (0.4 + 0.6 * n));
  if (kind == 6) sRough = 0.6;
}

// the atlas's second image: tint masks (red, green) and roughness (blue)
vec4 sDetail = texture2D(uDetail, vMapUv);
if ((kind == 1 || kind == 2 || kind == 7) && sDetail.b > 0.01) sRough = sDetail.b;
int tint = int(vData.z + 0.5);
if ((kind == 1 || kind == 2) && tint >= 4) {
  // a cooler's wrap in another maker's colour: only the masked paint turns
  float turn = tint == 4 ? 2.53 : tint == 5 ? -1.66 : tint == 6 ? -2.2 : 2.09;
  albedo = mix(albedo, sHue(albedo, turn) * 0.75, sDetail.r);
}
if (kind == 2 && tint > 0 && tint < 4) {
  // one crate, recoloured: 1 a red case, 2 dark bottles, 3 both
  if (tint != 2) albedo = mix(albedo, vec3(0.34, 0.03, 0.022) * min(sLum(albedo) / 0.085, 2.2), sDetail.r);
  if (tint > 1) albedo = mix(albedo, vec3(0.075, 0.028, 0.012) * min(sLum(albedo) / 0.09, 2.5), sDetail.g);
}

// grunge laid over hard surfaces in metres, and wear along their edges (the bevel's bake knows where those are)
if (kind == 8 || (kind == 2 && vData.y < 0.3)) {
  vec3 gn = normalize(vShopNormal);
  bool upright = abs(gn.y) < 0.6;
  vec2 gp = upright ? vec2(dot(vShopPos.xz, normalize(vec2(gn.z, -gn.x))), vShopPos.y) : vShopPos.xz;
  vec4 g = texture2D(uGrunge, gp / 2.3 + vec2(seed * 7.31, seed * 3.17));
  int layer = kind == 8 ? tint % 16 : -1;
  float convex = 0.0, concave = 0.0;
  for (int j = 0; j < 4; j++) {
    float ang = vBevelA[j];
    if (abs(ang) < 0.1) continue;
    float t = 1.0 - clamp(vBevelD[j] / 0.035, 0.0, 1.0);
    if (ang > 0.0) convex = max(convex, t);
    else concave = max(concave, t);
  }
  // knocked edges: flakes, from the chip mask at a finer scale, so no edge wears as a stripe
  float flake = texture2D(uGrunge, gp / 0.45 + vec2(seed * 2.71, 0.37)).r;
  float chip = smoothstep(0.98, 1.06, convex * 0.5 + flake * 0.75 + g.r * 0.25) * step(0.001, convex) * wear;
  vec3 bare = layer == 0 ? vec3(0.27, 0.23, 0.18) : layer == 1 ? vec3(0.17, 0.085, 0.06) : layer == 2 ? vec3(0.1, 0.04, 0.015)
    : layer == 3 ? vec3(0.17, 0.095, 0.05) : layer == 4 ? vec3(0.25, 0.17, 0.095) : albedo * 1.3 + 0.02;
  albedo = mix(albedo, bare, chip * 0.85);
  sRough = mix(sRough, 0.9, chip);
  albedo *= 1.0 - concave * wear * (0.25 + 0.4 * g.b);
  // splashback from the street
  float rise = (1.0 - smoothstep(0.05, 0.45 + 0.9 * g.b, vShopPos.y)) * wear;
  albedo = mix(albedo, albedo * vec3(0.5, 0.44, 0.35), rise * (upright ? 0.8 : 0.3));
  if (kind == 8 && upright) albedo *= 1.0 - weather * 0.6 * (g.a * 2.0 - 1.0);
  // less on a painted sheet
  if (layer == 2) albedo = mix(albedo, vec3(0.11, 0.045, 0.014), smoothstep(0.62, 0.82, g.g) * weather * (tint >= 32 ? 0.35 : 1.0));
}

// near the camera only
float sNear = uDetailAmount * (1.0 - smoothstep(18.0, 24.0, length(vViewPosition)));
// exaggerated: true to the height it barely reads from the train
vec2 sTilt = kind == 8 || kind == 9 || sPainted ? clamp((sRelief.rg * 2.0 - 1.0) * 1.8, -0.8, 0.8) * sNear : vec2(0.0);
// the lamps see the relief too (a shop's vertices are already in world space)
vec3 sN = normalize(vShopNormal);
if (kind == 8 || kind == 9) {
  mat3 frame = sFrame(-vViewPosition, normalize(mat3(viewMatrix) * sN), vTile);
  sN = normalize((vec4(frame * vec3(sTilt, sqrt(max(1.0 - dot(sTilt, sTilt), 0.0))), 0.0) * viewMatrix).xyz);
}

// vShop.y: how much the lamps reach this surface; aData.y: how deep in the recess it sits
if (kind != 4 && kind != 5) {
  vec3 shine;
  // glossy texels (crate bottles) catch the lamps, as the jars do
  bool atlased = kind == 1 || kind == 2;
  float gloss = kind == 7 ? 1.4 : atlased ? 1.4 * step(0.01, sDetail.b) * (1.0 - smoothstep(0.2, 0.4, sDetail.b)) : 0.0;
  vec3 lamp = vec3(0.0);
  shine = vec3(0.0);
  // baked: no lamp list; unit 0 has no lamps, any other shop its own warm or cool white, brightest up front
  if (uBaked < 0.5) lamp = sLamps(vShopPos, sN, gloss, shine);
  else if (vShop.x > 0.5) {
    float u = floor(vShop.x + 0.5);
    lamp = mix(vec3(1.0, 0.74, 0.46), vec3(0.78, 0.88, 1.0), step(0.5, fract(u * 0.618))) * (0.5 + 0.3 * fract(u * 0.377)) * (1.0 - 0.35 * vData.y);
  }
  float power = mix(uLampDay, uLampNight, uWindows) * vShop.y;
  sGlow = (albedo * lamp + shine * 0.35) * power;
  albedo *= 1.0 - uInteriorDark * vData.y;
  // sunlight thrown back off the pavement, which the sky light does not carry
  sGlow += albedo * uBounce * (1.0 - uWindows) * (1.0 - vData.y) * (1.0 - 0.6 * max(normalize(vShopNormal).y, 0.0));
}
// baked, the signs that are not lightboxes catch their shop's light too: paint on the wall like the wall, a board less
if (uBaked > 0.5 && kind == 4 && vData.z != 1.0 && vShop.x > 0.5) {
  float u = floor(vShop.x + 0.5);
  vec3 spill = mix(vec3(1.0, 0.74, 0.46), vec3(0.78, 0.88, 1.0), step(0.5, fract(u * 0.618))) * (0.5 + 0.3 * fract(u * 0.377));
  sGlow += albedo * spill * uLampNight * uWindows * (sPainted ? 0.45 : 0.14);
}
if (inner > 0) sGlow += albedo * uWindows * (inner == 1 ? vec3(0.8, 0.84, 0.88) : vec3(2.3, 1.45, 0.55));
// glass keeps its own light: no lamps, recess or pavement bounce
if (kind == 10) {
  albedo = sPane;
  sGlow = sGlass;
}
diffuseColor.rgb *= albedo;
`

const NORMAL = /* glsl */ `#include <normal_fragment_maps>
if (kind == 8 || kind == 9 || sPainted) {
  // a painted sign's own tile is its place in the atlas, so it takes the wall's bearings
  mat3 frame = sFrame(-vViewPosition, normal, sPainted ? vShopPos.xy : vTile);
  normal = normalize(frame * vec3(sTilt, sqrt(max(1.0 - dot(sTilt, sTilt), 0.0))));
}
if (kind == 3) {
  vec3 upV = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
  normal = normalize(normal + upV * (0.5 - sSlat) * 1.8 * uSlatRelief * sSlatFade);
}
if (kind == 6) {
  vec3 rightV = normalize(mat3(viewMatrix) * vec3(1.0, 0.0, 0.0));
  float wave = vLocal.x * 62.8;
  normal = normalize(normal + rightV * sin(wave) * 0.55 * (1.0 - smoothstep(1.0, 2.5, fwidth(wave))));
}`

/** What turns on a spit: `aSpinR` the way out from it, `aSpinS` the same a quarter turn on. Zero everywhere else. */
const SPIN_PARS = `uniform float uTime;
attribute vec3 aSpinR, aSpinS;`
const SPIN_POSITION = `float spinA = uTime * 1.4;
transformed += aSpinR * (cos(spinA) - 1.0) + aSpinS * sin(spinA);`
const SPIN_NORMAL = `if (dot(aSpinR, aSpinR) > 1e-8) {
  vec3 spinAxis = normalize(cross(aSpinR, aSpinS));
  float spinB = uTime * 1.4;
  objectNormal = objectNormal * cos(spinB) + cross(spinAxis, objectNormal) * sin(spinB) + spinAxis * dot(spinAxis, objectNormal) * (1.0 - cos(spinB));
}`

export function compileShop(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
attribute vec3 aColor;
attribute vec2 aTile, aShop;
attribute vec4 aLocal, aData;
varying vec3 vShopColor, vShopPos, vShopNormal;
varying vec2 vTile, vShop;
varying vec4 vLocal, vData;
flat varying float vSeed;
${SPIN_PARS}`,
    )
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${SPIN_NORMAL}`)
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
${SPIN_POSITION}
vShopColor = aColor; vTile = aTile; vShop = aShop; vLocal = aLocal; vData = aData; vShopPos = position; vShopNormal = objectNormal; vSeed = aData.w;`,
    )
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + PARS)
    .replace('#include <map_fragment>', SURFACE)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
    .replace('#include <normal_fragment_maps>', NORMAL)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += sGlow;')
}

export interface ShopMaterials {
  surface: T.MeshStandardMaterial
  depth: T.MeshDepthMaterial
  setSigns(texture: T.Texture): void
  /** the relief map of the `cloth` kind */
  setCloth(texture: T.Texture): void
  /** 0 switches the surfaces' relief off */
  setDetail(v: number): void
  /** chipped edges, grime and splashback on hard surfaces */
  setWear(v: number): void
  /** per shop, its lamps in the merged geometry's own space */
  setLamps(shops: Lamp[][]): void
  /** per shop, multipliers on the edge wear and the weathering; 1 for any shop left out */
  setAges(shops: { wear: number; weather: number }[]): void
  setWeather(v: number): void
  /** daytime light thrown up by the pavement; 0 unless set */
  setBounce(v: number): void
  apply(params: ShopgenParams): void
  dispose(): void
}

/** `baked`: for the game, where any number of shops light up with no lamp texture. */
export function createShopMaterials(art: ShopArt, shared?: ShopSurfaces, baked = false): ShopMaterials {
  const { sheets, atlas } = art.meta
  const s = sheets.shutter
  const blank = new T.DataTexture(new Uint8Array(4), 1, 1)
  blank.needsUpdate = true
  const smoothTexel = new T.DataTexture(new Uint8Array([128, 128, 0, 255]), 1, 1)
  smoothTexel.needsUpdate = true
  // a shop built without the shared surfaces never samples them
  const noLayers = new T.DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  noLayers.needsUpdate = true
  const lamps = new T.DataTexture(new Float32Array(ROW * MAX_SHOPS * 4), ROW, MAX_SHOPS, T.RGBAFormat, T.FloatType)
  // the last texel of a shop's row is its age
  const ages = (list: { wear: number; weather: number }[]) => {
    const data = lamps.image.data as Float32Array
    for (let shop = 0; shop < MAX_SHOPS; shop++) data.set([list[shop]?.wear ?? 1, list[shop]?.weather ?? 1, 0, 0], (shop * ROW + LAMPS * 2) * 4)
    lamps.needsUpdate = true
  }
  ages([])
  const uniforms = {
    uIds: { value: art.ids },
    uDetail: { value: art.detail ?? smoothTexel },
    uDetailAmount: { value: 1 },
    uWear: { value: shared ? 0.6 : 0 },
    uSurfColor: { value: shared?.colour ?? noLayers },
    uSurfRelief: { value: shared?.relief ?? noLayers },
    uGrunge: { value: shared?.grunge ?? (blank as T.Texture) },
    uFlags: { value: art.flags },
    uCloth: { value: smoothTexel as T.Texture },
    uSigns: { value: blank as T.Texture },
    uLamps: { value: lamps },
    uShutter: { value: new T.Vector4(s.x, s.y, s.w, s.h) },
    uSlats: { value: new T.Vector2(s.pitch, s.phase) },
    uAtlas: { value: new T.Vector2(atlas.w, atlas.h) },
    uWindows: night.uWindows,
    uLitFraction: night.uLitFraction,
    uBaked: { value: +baked },
    uTime: atmosphere.uTime,
    uWeather: { value: 0.6 },
    uInteriorDark: { value: defaults.interiorDark },
    uLampDay: { value: defaults.lampDay },
    uLampNight: { value: defaults.lampNight },
    uLampGlow: { value: defaults.lampGlow },
    uLightbox: { value: defaults.lightbox },
    uSlatRelief: { value: defaults.slatRelief },
    uBakedEdge: { value: defaults.bakedEdge },
    uBounce: { value: 0 },
  }
  const surface = new T.MeshStandardMaterial({ map: art.atlas, alphaTest: 0.5, roughness: 0.85, metalness: 0 })
  attachHotCompile('shopgen', surface, 'shopgen', compileShop)
  const hot = surface.onBeforeCompile
  surface.onBeforeCompile = withBevel((shader, renderer) => {
    Object.assign(shader.uniforms, uniforms)
    hot(shader, renderer)
  })
  const depth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: art.atlas, alphaTest: 0.5 })
  // shadows turn with what throws them
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SPIN_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${SPIN_POSITION}`)
  }
  const colour = new T.Color()
  return {
    surface,
    depth,
    setDetail(v) {
      uniforms.uDetailAmount.value = v
    },
    setWear(v) {
      uniforms.uWear.value = v
    },
    setCloth(texture) {
      uniforms.uCloth.value = texture
    },
    setSigns(texture) {
      uniforms.uSigns.value = texture
    },
    setLamps(shops) {
      const data = lamps.image.data as Float32Array
      for (let shop = 0; shop < MAX_SHOPS; shop++) {
        data.fill(0, shop * ROW * 4, (shop * ROW + LAMPS * 2) * 4)
        shops[shop]?.slice(0, LAMPS).forEach((l, i) => {
          colour.set(l.colour)
          // a tube spreads sideways; an upright post light does not
          data.set([l.x, l.y, l.z, l.power, colour.r, colour.g, colour.b, l.kind === 'tube' ? l.len / 2 : 0], (shop * ROW + i * 2) * 4)
        })
      }
      lamps.needsUpdate = true
    },
    setAges: ages,
    setWeather(v) {
      uniforms.uWeather.value = v
    },
    setBounce(v) {
      uniforms.uBounce.value = v
    },
    apply(p) {
      uniforms.uInteriorDark.value = p.interiorDark
      uniforms.uLampDay.value = p.lampDay
      uniforms.uLampNight.value = p.lampNight
      uniforms.uLampGlow.value = p.lampGlow
      uniforms.uLightbox.value = p.lightbox
      uniforms.uSlatRelief.value = p.slatRelief
      uniforms.uBakedEdge.value = p.bakedEdge
    },
    dispose() {
      surface.dispose()
      depth.dispose()
      blank.dispose()
      lamps.dispose()
      smoothTexel.dispose()
      noLayers.dispose()
    },
  }
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('shopgen', m))
  import.meta.hot.accept((mod) => {
    if (mod?.compileShop) reloadShaderScope('shopgen', mod.compileShop)
  })
}
