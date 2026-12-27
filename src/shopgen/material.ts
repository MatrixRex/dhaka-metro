// One material for every part of every shop, so units can be merged: the vertex says what it is and whose lamps light it.
import * as T from 'three'
import { withBevel } from '../bevel/shader'
import type { ShopgenParams } from '../editor/schemas'
import { attachHotCompile, reloadShaderScope } from '../editor/shader-hot'
import { acceptConfigHmr } from '../editor/store'
import { atmosphere } from '../env/atmosphere'
import { night } from '../nightlight'
import type { ShopArt } from './assets'
import type { Lamp } from './layout'
import defaults from './params.json' with { type: 'json' }

/** What a vertex is (aData.x). */
export const KIND = { paint: 0, sprite: 1, art: 2, shutter: 3, sign: 4, lamp: 5, tin: 6, jar: 7 } as const
export const LAMPS = 4
export const MAX_SHOPS = 16

const PARS = /* glsl */ `
uniform sampler2D uIds, uFlags, uSigns, uLamps;
uniform vec4 uShutter;
uniform vec2 uSlats, uAtlas;
uniform float uWindows, uWeather, uTime;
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
`

const SURFACE = /* glsl */ `
int kind = int(vData.x + 0.5);
// flat: the tube hashes turn a last-bit difference between pixels (NVIDIA interpolation) into noise
float seed = vSeed;
vec3 albedo = vShopColor;
vec3 sGlow = vec3(0.0);
float sRough = 0.85;
float sSlat = 0.0, sSlatFade = 0.0;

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
  if (slot > 0 && texelFetch(uFlags, ivec2(int(itemId), 0), 0).r > 0.5) {
    float turn = slot == 1 ? 1.2 : slot == 2 ? 2.5 : slot == 3 ? -1.5 : -0.6;
    albedo = sHue(albedo, turn);
  }
  sRough = 0.6;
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
  albedo *= 1.0 - uWeather * 0.3 * smoothstep(0.45, 0.85, dirt);
  albedo = mix(albedo, vec3(0.17, 0.08, 0.03), rust * uWeather * 0.6);
  sRough = 0.55;
} else if (kind == 4) {
  vec2 p = vLocal.xy, size = vLocal.zw, q = p / size;
  albedo = board.rgb;
  float fade = uWeather * vData.y;
  albedo = mix(albedo, vec3(sLum(albedo) * 0.6 + 0.3), fade * 0.6 * (0.55 + 0.45 * q.y));
  float streak = smoothstep(0.55, 0.9, sNoise(vec2(p.x * 22.0 + seed * 40.0, p.y * 1.7))) * (0.35 + 0.65 * q.y);
  albedo *= 1.0 - uWeather * 0.35 * streak;
  float edge = min(min(p.x, size.x - p.x), min(p.y, size.y - p.y));
  float rust = smoothstep(0.62, 0.8, sNoise(p * 14.0 + seed * 23.0) * 0.7 + sNoise(p * 47.0) * 0.3 + max(0.0, 0.09 - edge) * 3.5);
  albedo = mix(albedo, vec3(0.16, 0.07, 0.03), rust * uWeather * (1.0 - smoothstep(0.03, 0.1, edge)));
  float peel = smoothstep(0.8, 0.85, sNoise(p * vec2(6.0, 9.0) + seed * 71.0) * 0.75 + sNoise(p * 31.0) * 0.25);
  albedo = mix(albedo, vec3(0.45, 0.43, 0.39), peel * uWeather * 0.55 * fade);
  sRough = 0.5;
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
    float grime = 1.0 - (0.25 + 0.3 * uWeather) * smoothstep(0.45, 0.85, sNoise(p * 5.0 + seed * 3.0));
    sGlow = albedo * (0.1 + 0.95 * lit) * dark * grime * uWindows * uLightbox;
  }
} else if (kind == 5) {
  sGlow = vShopColor * uLampGlow * mix(0.35, 1.0, uWindows);
  albedo = vec3(0.6);
} else {
  float n = sNoise(vec2(vLocal.x * 3.0 + seed * 13.0, vLocal.y * 3.0));
  float run = smoothstep(0.55, 0.9, sNoise(vec2(vLocal.x * 14.0 + seed * 7.0, vLocal.y * 0.9)));
  albedo *= 1.0 - uWeather * (0.18 * run + 0.14 * n);
  albedo = mix(albedo, vec3(0.13, 0.1, 0.07), uBakedEdge * uWeather * (1.0 - smoothstep(0.0, 0.7, vShopPos.y)) * (0.4 + 0.6 * n));
  if (kind == 6) sRough = 0.6;
}

// vShop.y: how much the lamps reach this surface; aData.y: how deep in the recess it sits
if (kind != 4 && kind != 5) {
  vec3 shine;
  vec3 lamp = sLamps(vShopPos, normalize(vShopNormal), kind == 7 ? 1.4 : 0.0, shine);
  float power = mix(uLampDay, uLampNight, uWindows) * vShop.y;
  sGlow = (albedo * lamp + shine * 0.35) * power;
  albedo *= 1.0 - uInteriorDark * vData.y;
  // sunlight thrown back off the pavement, which the sky light does not carry
  sGlow += albedo * uBounce * (1.0 - uWindows) * (1.0 - vData.y) * (1.0 - 0.6 * max(normalize(vShopNormal).y, 0.0));
}
diffuseColor.rgb *= albedo;
`

const NORMAL = /* glsl */ `#include <normal_fragment_maps>
if (kind == 3) {
  vec3 upV = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
  normal = normalize(normal + upV * (0.5 - sSlat) * 1.8 * uSlatRelief * sSlatFade);
}
if (kind == 6) {
  vec3 rightV = normalize(mat3(viewMatrix) * vec3(1.0, 0.0, 0.0));
  float wave = vLocal.x * 62.8;
  normal = normalize(normal + rightV * sin(wave) * 0.55 * (1.0 - smoothstep(1.0, 2.5, fwidth(wave))));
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
flat varying float vSeed;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
vShopColor = aColor; vTile = aTile; vShop = aShop; vLocal = aLocal; vData = aData; vShopPos = position; vShopNormal = normal; vSeed = aData.w;`,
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
  /** per shop, its lamps in the merged geometry's own space */
  setLamps(shops: Lamp[][]): void
  setWeather(v: number): void
  /** daytime light thrown up by the pavement; 0 unless set */
  setBounce(v: number): void
  apply(params: ShopgenParams): void
  dispose(): void
}

export function createShopMaterials(art: ShopArt): ShopMaterials {
  const { sheets, atlas } = art.meta
  const s = sheets.shutter
  const blank = new T.DataTexture(new Uint8Array(4), 1, 1)
  blank.needsUpdate = true
  const lamps = new T.DataTexture(new Float32Array(LAMPS * 2 * MAX_SHOPS * 4), LAMPS * 2, MAX_SHOPS, T.RGBAFormat, T.FloatType)
  lamps.needsUpdate = true
  const uniforms = {
    uIds: { value: art.ids },
    uFlags: { value: art.flags },
    uSigns: { value: blank as T.Texture },
    uLamps: { value: lamps },
    uShutter: { value: new T.Vector4(s.x, s.y, s.w, s.h) },
    uSlats: { value: new T.Vector2(s.pitch, s.phase) },
    uAtlas: { value: new T.Vector2(atlas.w, atlas.h) },
    uWindows: night.uWindows,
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
  const colour = new T.Color()
  return {
    surface,
    depth,
    setSigns(texture) {
      uniforms.uSigns.value = texture
    },
    setLamps(shops) {
      const data = lamps.image.data as Float32Array
      data.fill(0)
      shops.slice(0, MAX_SHOPS).forEach((list, shop) => {
        list.slice(0, LAMPS).forEach((l, i) => {
          colour.set(l.colour)
          // a tube spreads sideways; an upright post light does not
          data.set([l.x, l.y, l.z, l.power, colour.r, colour.g, colour.b, l.kind === 'tube' ? l.len / 2 : 0], (shop * LAMPS + i) * 8)
        })
      })
      lamps.needsUpdate = true
    },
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
    },
  }
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('shopgen', m))
  import.meta.hot.accept((mod) => {
    if (mod?.compileShop) reloadShaderScope('shopgen', mod.compileShop)
  })
}
