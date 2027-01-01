// Single-draw-call ray-cast horizon pass:
//   - Single-loop 2D DDA grid Dhaka buildings (shading deferred outside loop for instant D3D11/ANGLE compile!)
//   - 5 Dhaka architectural styles (full glass curtain towers, ribbon offices, brick, balcony apartments, low-rise)
//   - Seamless 2x2 Voronoi volumetric fuzzy tree canopy (whole-tree mask check, zero seams)
//   - True 3D scene depth-buffer culling + optional lower Render Scale + depth-guarded Vogel DOF blur
import * as T from 'three'
import { fogSky } from '../agx'
import { registerLiveHandler } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import { ATMOSPHERE_GLSL, atmosphere } from '../env/atmosphere'
import defaultParams from './params.json' with { type: 'json' }
import type { HorizonMaskResult, HorizonParams } from './types'

const VERTEX_SHADER = /* glsl */ `
  uniform mat4 uInvProj;
  uniform mat3 uCamRot;
  varying vec3 vRayDir;
  void main() {
    vec4 viewPos = uInvProj * vec4(position.xy, 1.0, 1.0);
    vRayDir = uCamRot * (viewPos.xyz / viewPos.w);
    gl_Position = vec4(position.xy, 0.999998, 1.0);
  }
`

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vRayDir;

  ${ATMOSPHERE_GLSL}

  uniform sampler2D uMask;
  uniform vec4 uMaskBounds; // (minX, minZ, invSpanX, invSpanZ)
  uniform sampler2D uSceneDepth;
  uniform float uHasSceneDepth;
  uniform vec2 uViewportSize;
  uniform float uCamNear;
  uniform float uCamFar;
  uniform vec3 uCamForward;
  uniform float uOutputPremult;
  uniform float uPixelAngle;

  uniform vec3 uFogSky[7];
  uniform float uFogDensity;
  uniform vec3 uSunRadiance;
  uniform vec3 uSkyAmbient;
  uniform vec3 uGroundAmbient;

  uniform float uStartDist;
  uniform float uBuildingOffset;
  uniform float uTreeOffset;
  uniform float uFadeWidth;
  uniform float uMaxDist;
  uniform float uCellSize;
  uniform float uMaxSteps;
  uniform float uBuildingsEnabled;
  uniform float uTreesEnabled;
  uniform float uOuterFill;
  uniform float uHeightScale;
  uniform float uBuildingDensity;
  uniform float uWindowGlow;
  uniform float uCanopyHeight;
  uniform float uCanopyRoughness;
  uniform float uCanopySoftness;
  uniform float uLeafScale;
  uniform float uCanopyDensity;
  uniform float uShadowStrength;
  uniform float uFogScale;
  uniform float uGroundEnabled;
  uniform float uGroundY;
  uniform float uMaskOverlay;
  uniform float uShowRing;
  uniform float uFastMode;

  // --- Fast deterministic hashes & noise ---
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 hash32(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yzz) * p3.zyx);
  }

  vec4 hash42(vec2 p) {
    vec4 p4 = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
    p4 += dot(p4, p4.wzxy + 33.33);
    return fract((p4.xxyz + p4.yzzw) * p4.zywx);
  }

  float vnoise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  // Fast texture-backed 3D organic leaf-cloud noise using the already-bound uEnvNoise texture!
  // Zero heavy ALU hash trees -> compiles 50x faster on Windows D3D11/ANGLE and runs much faster at runtime.
  float texNoise3(vec3 p) {
    float z0 = floor(p.y);
    float zf = fract(p.y);
    vec2 uv0 = p.xz + z0 * vec2(0.37, 0.71);
    vec2 uv1 = uv0 + vec2(0.37, 0.71);
    float a = textureLod(uEnvNoise, uv0, 0.0).r;
    float b = textureLod(uEnvNoise, uv1, 0.0).r;
    return mix(a, b, zf * zf * (3.0 - 2.0 * zf));
  }

  float boughLobes(vec3 p, float leafFreq) {
    float n1 = texNoise3(p * (0.045 * leafFreq));
    float n2 = texNoise3(p * (0.11 * leafFreq) + vec3(0.41, 0.17, 0.29));
    return n1 * 0.65 + n2 * 0.35;
  }

  float fineLeafGrain(vec3 p, float leafFreq) {
    return texNoise3(p * (0.28 * leafFreq) + vec3(0.13, 0.53, 0.71));
  }

  float ign(vec2 frag) {
    return fract(52.9829189 * fract(dot(frag, vec2(0.06711056, 0.00583715))));
  }

  float bayer4(vec2 frag) {
    vec2 p = mod(floor(frag), 4.0);
    vec2 b0 = mod(p, 2.0);
    vec2 b1 = floor(p * 0.5);
    float q0 = b0.x * 2.0 + mod(b0.x + b0.y, 2.0);
    float q1 = b1.x * 2.0 + mod(b1.x + b1.y, 2.0);
    return (q0 * 4.0 + q1 + 0.5) / 16.0;
  }

  // --- World Map mask sampling (+ optional procedural Dhaka fill outside mapped corridor) ---
  vec4 sampleMaskTex(vec2 xz) {
    vec2 uv = (xz - uMaskBounds.xy) * uMaskBounds.zw;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
    return textureLod(uMask, uv, 0.0);
  }

  vec4 sampleMask(vec2 xz) {
    vec4 m = sampleMaskTex(xz);
    if (uOuterFill > 0.001 && m.a < 0.99) {
      float outW = (1.0 - m.a) * uOuterFill;
      float urban = vnoise2(xz * 0.00055 + vec2(4.2, 9.1));
      float district = vnoise2(xz * 0.0019 + vec2(11.7, 2.3));
      float river = vnoise2(xz * 0.00035 + vec2(27.1, 14.5));
      float isWater = smoothstep(0.78, 0.84, river);
      float isGreen = smoothstep(0.35, 0.72, 1.0 - urban) * (1.0 - isWater);
      float isBuild = smoothstep(0.32, 0.68, urban) * (1.0 - isWater);
      float bH = isBuild * mix(0.14, 0.42, district * district);
      m.r = max(m.r, bH * outW);
      m.g = max(m.g, isGreen * 0.88 * outW);
      m.b = max(m.b, isWater * outW);
    }
    return m;
  }

  // --- Analytical ray vs AABB ---
  bool intersectBox(vec3 ro, vec3 invRd, vec3 bMin, vec3 bMax, out float tNear, out float tFar, out vec3 nHit) {
    vec3 t0 = (bMin - ro) * invRd;
    vec3 t1 = (bMax - ro) * invRd;
    vec3 tSmall = min(t0, t1);
    vec3 tBig = max(t0, t1);
    tNear = max(max(tSmall.x, tSmall.y), tSmall.z);
    tFar = min(min(tBig.x, tBig.y), tBig.z);
    if (tFar < max(tNear, 0.0)) return false;
    vec3 s = step(tSmall.yzx, tSmall.xyz) * step(tSmall.zxy, tSmall.xyz);
    nHit = -sign(invRd) * s;
    return true;
  }

  // --- Exact Dhaka Metro AgX-matched exponential height fog (D3D11 NaN-safe, zero fwidth inside loops!) ---
  vec3 computeFogBaseTint(vec3 fogRayDir, vec3 ro) {
    vec3 fogDir = normalize(vec3(fogRayDir.x, max(fogRayDir.y, 0.0), fogRayDir.z));
    return skyClear(fogDir, uFogSky[0], uFogSky[1], uFogSky[2], uFogSky[3], uFogSky[4]);
  }

  vec3 applyDhakaFogWithTint(vec3 color, float fogDistance, float rayY, vec3 ro, vec3 fogBaseTint, vec3 fogBeyond, bool useBeyond) {
    float fogFrom = max((ro.y - uFogSky[5].y) / uFogSky[5].z, 0.0);
    float fogTo = max((ro.y + rayY - uFogSky[5].y) / uFogSky[5].z, 0.0);
    float fogMean = abs(fogTo - fogFrom) < 0.01
      ? exp(-fogFrom)
      : (exp(-fogFrom) - exp(-fogTo)) / (fogTo - fogFrom);
    float fogDeep = (uFogDensity * uFogScale) * fogDistance * (0.45 + 0.75 * fogMean)
      / (1.0 + max(ro.y - 15.0, 0.0) / 140.0);
    float fogFactor = 1.0 - exp(-fogDeep * fogDeep);
    fogFactor = max(fogFactor, smoothstep(uMaxDist * 0.65, uMaxDist * 0.99, fogDistance));
    if (fogFactor <= 1e-4) return color;

    vec3 fogTint = mix(
      mix(fogBaseTint, uFogSky[1], 0.4 - 0.2 * smoothstep(20.0, 150.0, ro.y)),
      fogBaseTint,
      smoothstep(0.15, 0.9, fogFactor)
    );
    if (useBeyond && fogFactor > 0.55) {
      fogTint = mix(fogTint, fogBeyond, smoothstep(0.55, 0.95, fogFactor));
    }
    float fogUnder = clamp(
      dot(color, vec3(0.2126, 0.7152, 0.0722)) / max(dot(fogTint, vec3(0.2126, 0.7152, 0.0722)), 1e-4),
      0.01,
      1.0
    );
    float fogShare = pow(max(fogFactor, 1e-4), 1.0 - (0.25 + 0.65 * fogFactor) * log(fogUnder));
    return mix(color, fogTint, clamp(fogShare, 0.0, 1.0));
  }

  vec3 applyDhakaFog(vec3 color, vec3 rayVec, vec3 ro, float fogPixel) {
    float fogDistance = length(rayVec);
    vec3 fogRayDir = rayVec / max(fogDistance, 1e-4);
    vec3 fogBaseTint = computeFogBaseTint(fogRayDir, ro);
    vec3 fogBeyond = skyCity(fogBaseTint, fogRayDir, fogPixel, uFogSky[6].z);
    return applyDhakaFogWithTint(color, fogDistance, rayVec.y, ro, fogBaseTint, fogBeyond, true);
  }

  // --- Dhaka building palette & deferred facade shading (called ONCE outside DDA loop!) ---
  vec3 dhakaWallColor(float seed) {
    vec3 c0 = vec3(0.42, 0.36, 0.28);
    vec3 c1 = vec3(0.32, 0.29, 0.27);
    vec3 c2 = vec3(0.36, 0.19, 0.14);
    vec3 c3 = vec3(0.44, 0.35, 0.22);
    vec3 c4 = vec3(0.26, 0.32, 0.33);
    if (seed < 0.25) return mix(c0, c1, seed * 4.0);
    if (seed < 0.50) return mix(c1, c2, (seed - 0.25) * 4.0);
    if (seed < 0.75) return mix(c2, c3, (seed - 0.50) * 4.0);
    return mix(c3, c4, (seed - 0.75) * 4.0);
  }

  // Exact analytical 1D box-filter of a periodic pulse [a, b] on [0, 1] over pixel filter width fw.
  float filteredPulse(float x, float a, float b, float fw) {
    float w = max(fw, 1e-4);
    float span = b - a;
    float x0 = x - 0.5 * w;
    float x1 = x + 0.5 * w;
    float i0 = floor(x0) * span + clamp(fract(x0) - a, 0.0, span);
    float i1 = floor(x1) * span + clamp(fract(x1) - a, 0.0, span);
    return clamp((i1 - i0) / w, 0.0, 1.0);
  }

  vec3 shadeBuilding(vec3 p, vec3 n, vec3 rd, float bHeight, vec3 bMin, vec3 bMax, vec4 rnd, float cellStep, float hitDist) {
    float glassChance = bHeight >= 28.0 ? 0.34 : (bHeight >= 18.0 ? 0.20 : 0.04);
    bool isGlassTower = rnd.w < glassChance;
    bool isRibbonOffice = !isGlassTower && rnd.w < glassChance + 0.20 && bHeight >= 12.0;
    bool isBrick = !isGlassTower && !isRibbonOffice && rnd.x > 0.30 && rnd.x < 0.56;
    bool isBalconyTower = !isGlassTower && !isRibbonOffice && !isBrick && rnd.y > 0.45;

    vec3 albedo = dhakaWallColor(rnd.x) * mix(0.84, 1.16, rnd.y);
    if (isBrick) albedo = mix(vec3(0.35, 0.16, 0.11), vec3(0.42, 0.22, 0.15), rnd.y);
    else if (isRibbonOffice) albedo = mix(vec3(0.44, 0.43, 0.40), vec3(0.32, 0.34, 0.36), rnd.z);
    else if (isGlassTower) albedo = mix(vec3(0.14, 0.16, 0.19), vec3(0.24, 0.25, 0.26), rnd.z);

    vec3 emissive = vec3(0.0);
    float specBoost = 0.0;

    float facing = max(abs(dot(n, -rd)), 0.18);
    float pxWorld = hitDist * uPixelAngle;
    float pxSurf = pxWorld / facing;

    if (n.y > 0.5) {
      albedo = isGlassTower
        ? mix(vec3(0.18, 0.20, 0.22), vec3(0.24, 0.25, 0.27), rnd.y)
        : mix(vec3(0.26, 0.25, 0.23), albedo * 0.75, 0.35);
      if (bHeight < 10.5 && rnd.z > 0.55) {
        albedo = mix(vec3(0.22, 0.28, 0.32), vec3(0.32, 0.21, 0.16), rnd.x);
      }
      vec2 edgeD = min(p.xz - bMin.xz, bMax.xz - p.xz);
      float rim = smoothstep(0.0, max(1.2, pxWorld * 1.6), min(edgeD.x, edgeD.y));
      albedo *= mix(0.72, 1.0, rim);
      float stainFade = 1.0 - smoothstep(1.5, 6.0, pxWorld);
      float stain = vnoise2(p.xz * 0.18 + rnd.zw * 17.0);
      albedo *= mix(1.0, mix(0.84, 1.08, stain), stainFade);
    } else if (isGlassTower) {
      float uCoord = abs(n.x) > 0.5 ? p.z : p.x;
      float vCoord = p.y;
      float floorH = 3.45;
      float paneW = mix(1.65, 2.35, rnd.z);
      float uCell = uCoord / paneW;
      float vCell = vCoord / floorH;
      float fl = floor(vCell);
      float bx = floor(uCell);

      float fwU = (pxSurf * 1.25) / paneW;
      float fwV = (pxWorld * 1.25) / floorH;
      float cellBlur = smoothstep(0.28, 1.15, max(fwU, fwV));

      float paneU = filteredPulse(uCell, 0.06, 0.94, fwU);
      float paneV = filteredPulse(vCell, 0.22, 0.95, fwV);
      float inBody = smoothstep(3.2 - pxWorld, 3.2 + pxWorld, vCoord)
        * (1.0 - smoothstep(bHeight - 0.8 - pxWorld, bHeight - 0.8 + pxWorld, vCoord));
      float glassCov = inBody * paneU * paneV;

      vec3 tint0 = vec3(0.055, 0.105, 0.135);
      vec3 tint1 = vec3(0.045, 0.068, 0.115);
      vec3 tint2 = vec3(0.095, 0.088, 0.072);
      vec3 glassTint = rnd.x < 0.45 ? mix(tint0, tint1, rnd.x / 0.45) : mix(tint1, tint2, (rnd.x - 0.45) / 0.55);

      float paneRnd = hash12(vec2(bx + rnd.x * 73.0, fl + rnd.y * 41.0));
      float paneVar = mix(mix(0.82, 1.18, paneRnd), 1.0, cellBlur);

      vec3 reflDir = reflect(rd, n);
      vec3 skyRefl = envSkyCloud(vec3(reflDir.x, max(reflDir.y, 0.02), reflDir.z)).rgb;
      float f1 = 1.0 - clamp(dot(-rd, n), 0.0, 1.0);
      float fresnel = f1 * f1 * f1;
      float reflStrength = mix(0.38, 0.82, fresnel);
      vec3 glassCol = mix(glassTint * paneVar, skyRefl * mix(vec3(0.72, 0.84, 0.92), vec3(0.95, 0.90, 0.84), step(0.68, rnd.x)), reflStrength);

      vec3 frameCol = mix(vec3(0.11, 0.13, 0.15), vec3(0.24, 0.26, 0.28), rnd.y);
      albedo = mix(frameCol, glassCol, glassCov);
      specBoost = glassCov * mix(0.55, 0.22, cellBlur);

      float floorLit = step(0.42, hash12(vec2(fl + rnd.x * 37.0, rnd.y * 91.0)));
      float officeLit = mix(floorLit * mix(0.55, 1.0, paneRnd), 0.42, cellBlur) * uCityLights * uWindowGlow;
      vec3 officeCol = mix(vec3(0.82, 0.94, 1.12), vec3(1.12, 0.86, 0.54), step(0.65, hash12(vec2(fl, rnd.z * 53.0))));
      emissive = officeCol * officeLit * glassCov * 0.92;
    } else {
      float uCoord = abs(n.x) > 0.5 ? p.z : p.x;
      float vCoord = p.y;
      float floorH = isRibbonOffice ? 3.35 : 3.15;
      float bayW = isRibbonOffice ? 4.2 : mix(2.35, 3.15, rnd.z);
      float uCell = uCoord / bayW;
      float vCell = vCoord / floorH;
      float fl = floor(vCell);
      float fy = fract(vCell);
      float bx = floor(uCell);

      float fwU = (pxSurf * 1.25) / bayW;
      float fwV = (pxWorld * 1.25) / floorH;

      float slabCov = filteredPulse(vCell, 0.0, isRibbonOffice ? 0.22 : 0.14, fwV);
      albedo *= mix(1.0, isRibbonOffice ? 0.86 : 0.78, slabCov);

      float winU = isRibbonOffice
        ? filteredPulse(uCell, 0.04, 0.96, fwU)
        : filteredPulse(uCell, 0.18, 0.82, fwU);
      float winV = isRibbonOffice
        ? filteredPulse(vCell, 0.30, 0.84, fwV)
        : filteredPulse(vCell, 0.28, 0.80, fwV);
      float inBody = smoothstep(2.6 - pxWorld, 2.6 + pxWorld, vCoord)
        * (1.0 - smoothstep(bHeight - 1.1 - pxWorld, bHeight - 1.1 + pxWorld, vCoord));
      float winCov = inBody * winU * winV;

      if (isBalconyTower) {
        float shaft = filteredPulse(uCell * 0.5, 0.10, 0.42, fwU * 0.5) * inBody;
        albedo *= mix(1.0, 0.72, shaft);
      }

      float grime = smoothstep(0.0, 5.5, vCoord);
      float streakFade = 1.0 - smoothstep(1.2, 4.5, pxSurf);
      float streak = vnoise2(vec2(uCoord * 0.25, vCoord * 0.04) + rnd.xy * 13.0);
      albedo *= mix(0.64, 1.0, grime) * mix(1.0, mix(0.84, 1.08, streak), streakFade);

      if (winCov > 0.002) {
        float cellBlur = smoothstep(0.30, 1.15, max(fwU, fwV));
        float winRnd = hash12(vec2(bx + rnd.x * 91.0, fl + rnd.y * 57.0));
        vec3 reflDir = reflect(rd, n);
        vec3 glassRefl = envSkyCloud(vec3(reflDir.x, max(reflDir.y, 0.02), reflDir.z)).rgb;

        float recessAO = mix(mix(0.48, 1.0, smoothstep(0.80, 0.32, fy)), 0.74, cellBlur);
        float isBalconyRaw = isRibbonOffice ? 0.0 : (step(0.50, rnd.w) * step(0.45, hash12(vec2(bx * 0.5, rnd.x * 31.0))));
        float isBalcony = mix(isBalconyRaw, isRibbonOffice ? 0.0 : step(0.50, rnd.w) * 0.55, cellBlur);
        vec3 interiorCol = isRibbonOffice
          ? vec3(0.032, 0.048, 0.068)
          : mix(vec3(0.024, 0.028, 0.034), vec3(0.015, 0.016, 0.018), isBalcony);
        float reflAmt = isRibbonOffice ? 0.32 : 0.16;
        vec3 darkGlass = mix(interiorCol, glassRefl * reflAmt, (1.0 - isBalcony * 0.75) * 0.52) * recessAO;

        albedo = mix(albedo, darkGlass, winCov);
        specBoost = winCov * (1.0 - isBalcony * 0.7) * (isRibbonOffice ? 0.36 : 0.24) * (1.0 - cellBlur);

        float litDiscrete = smoothstep(0.58, 0.62, winRnd);
        float litAvg = 0.40;
        float litFrac = mix(litDiscrete, litAvg, cellBlur) * uCityLights * uWindowGlow;
        vec3 lampDiscrete = mix(vec3(1.15, 0.72, 0.32), vec3(0.78, 0.92, 1.15), step(isRibbonOffice ? 0.52 : 0.84, winRnd));
        vec3 lampAvg = isRibbonOffice ? vec3(0.92, 0.88, 0.82) : vec3(1.06, 0.77, 0.50);
        emissive = mix(lampDiscrete, lampAvg, cellBlur) * litFrac * winCov;
      }
    }

    float sunVis = 1.0;
    if (uShadowStrength > 0.01 && uSunDir.y > 0.04) {
      vec2 sunStepXZ = normalize(uSunDir.xz + vec2(1e-5)) * cellStep;
      vec4 nb = sampleMask(p.xz + sunStepXZ);
      float nbH = nb.r * 64.0 * uHeightScale;
      float raySunY = p.y + cellStep * (uSunDir.y / max(length(uSunDir.xz), 0.1));
      if (nbH > raySunY) {
        sunVis = 1.0 - uShadowStrength * smoothstep(0.0, 5.0, nbH - raySunY);
      }
    }

    float ndl = max(dot(n, uSunDir), 0.0) * sunVis;
    float hemi = n.y * 0.5 + 0.5;
    vec3 ambientCol = mix(uGroundAmbient, uSkyAmbient, hemi);
    float baseAO = mix(0.62, 1.0, smoothstep(0.0, 8.0, p.y));

    vec3 color = albedo * (ambientCol * baseAO + uSunRadiance * ndl);
    if (specBoost > 0.0) {
      vec3 halfV = normalize(uSunDir - rd);
      float ndh = max(dot(n, halfV), 0.0);
      if (ndh > 1e-4) {
        float spec = pow(ndh, isGlassTower ? 54.0 : 36.0) * sunVis;
        color += uSunRadiance * spec * specBoost;
      }
    }
    return color + emissive;
  }

  // --- Lightweight geometry-only building hit test inside DDA loop (shading runs ONCE after loop!) ---
  bool hitCellBuildingGeom(
    vec2 cellId,
    float cellStep,
    vec4 mask,
    vec3 ro,
    vec3 invRd,
    float tMin,
    float tMax,
    float dither,
    out float hitT,
    out vec3 hitN,
    out float hitH,
    out vec3 hitMin,
    out vec3 hitMax,
    out vec4 hitRnd
  ) {
    hitT = tMax + 1.0;
    hitN = vec3(0.0, 1.0, 0.0);
    hitH = 0.0;
    hitMin = vec3(0.0);
    hitMax = vec3(0.0);
    hitRnd = vec4(0.0);
    if (uBuildingsEnabled < 0.5 || mask.r < 0.08 || mask.b > 0.45) return false;

    vec2 cellCenter = (cellId + 0.5) * cellStep;
    float cellDist = length(cellCenter - ro.xz);
    float startB = max(0.0, uStartDist + uBuildingOffset);
    if (cellDist < startB) return false;
    if (startB > 0.5 && uFadeWidth > 0.5) {
      float fade = smoothstep(startB, startB + uFadeWidth, cellDist);
      if (fade < dither) return false;
    }

    vec4 rnd = hash42(cellId + vec2(17.3, 41.9));
    if (rnd.w > mix(uBuildingDensity, 1.0, smoothstep(0.25, 0.75, mask.r))) return false;

    float baseH = mask.r * 64.0 * uHeightScale;
    float h = clamp(baseH * mix(0.84, 1.18, rnd.y), 3.5, 115.0);

    vec2 cellMin = cellId * cellStep;
    vec2 inset = vec2(mix(0.06, 0.24, rnd.x), mix(0.06, 0.24, rnd.z)) * cellStep;
    vec2 jitter = (rnd.zw - 0.5) * min(inset.x, inset.y) * 0.9;
    vec2 xzMin = cellMin + inset + jitter;
    vec2 xzMax = cellMin + vec2(cellStep) - inset + jitter;

    vec3 bMin = vec3(xzMin.x, -1.0, xzMin.y);
    vec3 bMax = vec3(xzMax.x, h, xzMax.y);

    bool found = false;
    float tN, tF;
    vec3 nHit;
    if (intersectBox(ro, invRd, bMin, bMax, tN, tF, nHit)) {
      if (tN > 0.0 && tN >= tMin && tN < hitT && tN < tMax) {
        hitT = tN;
        hitN = nHit;
        hitH = h;
        hitMin = bMin;
        hitMax = bMax;
        hitRnd = rnd;
        found = true;
      }
    }

    if (h > 7.0 && rnd.z > 0.28) {
      vec2 roofCenter = 0.5 * (xzMin + xzMax) + (rnd.xy - 0.5) * (xzMax - xzMin) * 0.28;
      vec2 roofHalf = (xzMax - xzMin) * mix(0.16, 0.26, rnd.w);
      float phH = mix(2.2, 3.8, rnd.x);
      vec3 pMin = vec3(roofCenter.x - roofHalf.x, h - 0.2, roofCenter.y - roofHalf.y);
      vec3 pMax = vec3(roofCenter.x + roofHalf.x, h + phH, roofCenter.y + roofHalf.y);
      if (intersectBox(ro, invRd, pMin, pMax, tN, tF, nHit)) {
        if (tN > 0.0 && tN >= tMin && tN < hitT && tN < tMax) {
          hitT = tN;
          hitN = nHit;
          hitH = h + phH;
          hitMin = pMin;
          hitMax = pMax;
          hitRnd = rnd.zwxy;
          found = true;
        }
      }
    }
    return found;
  }

  // --- Seamless 2x2 Voronoi 3D tree crown field (whole-tree mask check, zero seams!) ---
  const float TREE_PITCH = 14.0;

  float evalVoronoiCanopy(
    vec3 p,
    vec2 roXZ,
    float startT,
    out vec3 outRnd,
    out vec3 outEllipN,
    out vec3 outCenter,
    out vec3 outInvRad,
    out float outTopH,
    out float outEdgeFade
  ) {
    vec2 baseCell = floor(p.xz / TREE_PITCH - 0.5);
    float bestField = -10.0;
    outRnd = vec3(0.5);
    outEllipN = vec3(0.0, 1.0, 0.0);
    outCenter = p;
    outInvRad = vec3(0.125);
    outTopH = uCanopyHeight;
    outEdgeFade = 1.0;

    for (int dz = 0; dz <= 1; dz++) {
      for (int dx = 0; dx <= 1; dx++) {
        vec2 cid = baseCell + vec2(float(dx), float(dz));
        vec3 rnd = hash32(cid * 1.73 + vec2(31.7, 17.3));
        vec2 cXZ = (cid + 0.5 + (rnd.yz - 0.5) * 0.56) * TREE_PITCH;

        float trunkDist = length(cXZ - roXZ);
        if (trunkDist < startT) continue;

        vec4 cm = sampleMaskTex(cXZ);
        if (uOuterFill > 0.001 && cm.a < 0.99) {
          cm = sampleMask(cXZ);
        }
        if (cm.g < 0.24 || cm.b > 0.45) continue;

        float denseThresh = uCanopyDensity * smoothstep(0.18, 0.58, cm.g);
        if (rnd.x > denseThresh) continue;

        float emergent = rnd.z > 0.90 ? 1.36 : 1.0;
        float topH = uCanopyHeight * mix(0.66, 1.28, rnd.x) * mix(0.76, 1.15, cm.g) * emergent;
        float rXZ = mix(6.4, 9.6, rnd.y);
        float rY = topH * mix(0.46, 0.58, rnd.z);
        float cY = max(rY * 0.62, topH - rY);

        vec2 dXZ = (p.xz - cXZ) / rXZ;
        float dY = (p.y - cY) / rY;
        if (dY < 0.0) dY *= 1.32;
        float e = 0.68 - (dot(dXZ, dXZ) + dY * dY);
        if (e > bestField) {
          bestField = e;
          outRnd = rnd;
          outTopH = topH;
          outCenter = vec3(cXZ.x, cY, cXZ.y);
          outInvRad = vec3(1.0 / rXZ, 1.0 / rY, 1.0 / rXZ);
          vec3 gN = vec3(dXZ.x / rXZ, dY / rY, dXZ.y / rXZ);
          outEllipN = dot(gN, gN) > 1e-8 ? normalize(gN) : vec3(0.0, 1.0, 0.0);
          outEdgeFade = (startT > 0.5 && uFadeWidth > 0.5)
            ? smoothstep(startT, startT + uFadeWidth, trunkDist)
            : 1.0;
        }
      }
    }
    return bestField;
  }

  // --- Single flat-loop canopy slab march (decoupled from building DDA -> instant D3D11 shader compile!) ---
  void marchCanopySlab(
    vec3 ro,
    vec3 rd,
    float tStart,
    float tEnd,
    float jitter01,
    float fogPixel,
    inout vec3 accumCol,
    inout float trans
  ) {
    if (uTreesEnabled < 0.5 || trans < 0.03 || tEnd <= tStart) return;

    float maxCanopyY = uCanopyHeight * 2.05;
    float t0 = tStart;
    float t1 = tEnd;
    if (abs(rd.y) > 1e-5) {
      float ty0 = (0.0 - ro.y) / rd.y;
      float ty1 = (maxCanopyY - ro.y) / rd.y;
      t0 = max(t0, min(ty0, ty1));
      t1 = min(t1, max(ty0, ty1));
    } else if (ro.y < 0.0 || ro.y > maxCanopyY) {
      return;
    }
    if (t1 <= t0) return;

    float startT = max(0.0, uStartDist + uTreeOffset);
    float horizLen = max(length(rd.xz), 1e-4);
    t0 = max(t0, max(0.0, startT - TREE_PITCH) / horizLen);
    if (t1 <= t0) return;

    float leafFreq = 1.0 / max(uLeafScale, 0.25);
    float softness = clamp(uCanopySoftness, 0.0, 1.5);
    float edgeBand = mix(0.08, 0.30, clamp(softness / 1.4, 0.0, 1.0));
    float extinction = mix(2.2, 0.95, clamp(softness / 1.5, 0.0, 1.0));
    float lobeAmp = mix(0.28, 0.62, clamp(uCanopyRoughness * 0.75, 0.0, 1.0));
    float rds = max(dot(rd, uSunDir), 0.0);
    float sunForward = rds > 1e-4 ? pow(rds, 3.5) : 0.0;
    // Compute sky fog tint ONCE outside the 56-step canopy loop (zero skyClear/skyCity/fwidth in loop!).
    vec3 roFog = vec3(ro.x, ro.y + uGroundY, ro.z);
    vec3 fogBaseTint = computeFogBaseTint(rd, roFog);
    vec3 fogBeyond = skyCity(fogBaseTint, rd, fogPixel, uFogSky[6].z);

    float tc = t0 + jitter01 * (uFastMode > 0.5 ? 5.5 : 3.6);
    int maxCanopySteps = uFastMode > 0.5 ? 20 : 56;
    for (int s = 0; s < 56; s++) {
      if (s >= maxCanopySteps || tc >= t1 || trans < 0.03) break;
      vec3 p = ro + rd * tc;
      float horizDist = length(p.xz - ro.xz);
      // Adaptive step: crisp near/mid forest on PC, wider step ramp on fast iGPU preset.
      float stepDt = uFastMode > 0.5
        ? mix(5.5, 22.0, smoothstep(180.0, 950.0, horizDist))
        : mix(3.6, 14.0, smoothstep(220.0, 1400.0, horizDist));

      // Fast empty-space skip: single-tap texture read in fast mode, 4-tap halo on desktop.
      vec4 probe = sampleMaskTex(p.xz);
      if (uOuterFill > 0.001 && probe.a < 0.99) {
        probe = sampleMask(p.xz);
      }
      if (probe.g < 0.04) {
        if (uFastMode > 0.5) {
          tc += max(stepDt, 18.0);
          continue;
        }
        float halo = max(
          max(sampleMaskTex(p.xz + vec2(10.0, 0.0)).g, sampleMaskTex(p.xz - vec2(10.0, 0.0)).g),
          max(sampleMaskTex(p.xz + vec2(0.0, 10.0)).g, sampleMaskTex(p.xz - vec2(0.0, 10.0)).g)
        );
        if (halo < 0.14) {
          tc += max(stepDt, 14.0);
          continue;
        }
      }

      vec3 crownRnd, ellipN, cCenter, cInvRad;
      float topH, edgeFade;
      float baseField = evalVoronoiCanopy(p, ro.xz, startT, crownRnd, ellipN, cCenter, cInvRad, topH, edgeFade);

      if (baseField > -0.42) {
        float lobes = boughLobes(p, leafFreq);
        float fine = (horizDist > (uFastMode > 0.5 ? 200.0 : 450.0)) ? 0.55 : fineLeafGrain(p, leafFreq);
        float field = baseField + lobeAmp * (lobes - 0.38) + (0.18 + 0.24 * softness) * (fine - 0.48);

        if (field > 0.0) {
          float fringeMask = smoothstep(0.0, edgeBand, field);
          float density = fringeMask * mix(0.38, 1.45, fine) * edgeFade;

          if (density > 0.01) {
            vec3 pSun = p + uSunDir * 2.0;
            vec3 qSun = (pSun - cCenter) * cInvRad;
            if (qSun.y < 0.0) qSun.y *= 1.32;
            float sunField = max(0.0, 0.68 - dot(qSun, qSun) + lobeAmp * (lobes - 0.38) * 0.5);
            float sunLight = exp(-sunField * mix(1.6, 3.2, uShadowStrength));

            vec3 deepGreen = vec3(0.034, 0.076, 0.022);
            vec3 warmGreen = vec3(0.104, 0.158, 0.034);
            vec3 oliveGreen = vec3(0.066, 0.108, 0.036);
            vec3 crownTint = mix(deepGreen, warmGreen, crownRnd.x);
            crownTint = mix(crownTint, oliveGreen, crownRnd.y * 0.55);

            float hNorm = clamp(p.y / max(topH, 1.0), 0.0, 1.0);
            float softWrap = clamp((dot(ellipN, uSunDir) + 0.48) / 1.48, 0.0, 1.0);
            float vertAO = mix(0.24, 1.18, smoothstep(0.05, 0.90, hNorm));
            float clumpAO = mix(0.54, 1.28, lobes) * mix(0.72, 1.26, fine) * vertAO;
            float rimGlow = (0.25 + 0.75 * (1.0 - fringeMask)) * sunForward * (0.35 + 0.65 * sunLight);

            vec3 leafAlbedo = crownTint * mix(0.72, 1.32, fine * 0.65 + lobes * 0.35);
            if (crownRnd.z > 0.955) {
              float blossom = smoothstep(0.56, 0.78, fine * 0.5 + lobes * 0.5) * smoothstep(0.42, 0.86, hNorm);
              leafAlbedo = mix(leafAlbedo, vec3(0.30, 0.072, 0.026), blossom * 0.80);
            }

            float hemi = clamp(ellipN.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 amb = mix(uGroundAmbient * 0.52, uSkyAmbient * 0.82, hemi);
            vec3 direct = uSunRadiance * (sunLight * mix(0.40, 1.18, softWrap) + rimGlow * 0.52);
            vec3 sampleCol = leafAlbedo * clumpAO * (amb + direct * vec3(1.05, 1.02, 0.88));
            if (uMaskOverlay > 0.005) {
              sampleCol = mix(sampleCol, vec3(probe.r * 1.3, probe.g * 0.95, probe.b * 1.1) * 0.7, uMaskOverlay * 0.65);
            }

            vec3 fogged = applyDhakaFogWithTint(sampleCol, tc, rd.y * tc, ro, fogBaseTint, fogBeyond, true);
            float stepAlpha = 1.0 - exp(-density * stepDt * extinction);
            accumCol += fogged * (trans * stepAlpha);
            trans *= (1.0 - stepAlpha);
          }
        }
      }
      tc += stepDt;
    }
  }

  void main() {
    vec3 rd = normalize(vRayDir);
    vec3 ro = cameraPosition + uOrigin;
    // Shift ray origin into ground-relative height (uGroundY = -14 in game, 0 in Studio)
    // so ground, water, building bases, canopies, and AO all sit at true ground level.
    ro.y -= uGroundY;
    vec3 roWorld = vec3(ro.x, ro.y + uGroundY, ro.z);
    // Compute screen derivative ONCE outside all loops (fixes D3D11 warning X3595!).
    float fogPixel = max(length(fwidth(rd)), 1e-4);

    float maxCeilingY = 120.0 * uHeightScale;
    if (ro.y > maxCeilingY && rd.y >= 0.0) {
      if (uOutputPremult > 0.5) { gl_FragColor = vec4(0.0); return; }
      discard;
    }
    if (rd.y > 0.62 && ro.y > 0.0) {
      if (uOutputPremult > 0.5) { gl_FragColor = vec4(0.0); return; }
      discard;
    }

    // --- True 3D depth-buffer occlusion against real 3D scene geometry ---
    float tScene = uMaxDist + 10.0;
    if (uHasSceneDepth > 0.5) {
      vec2 screenUV = gl_FragCoord.xy / max(uViewportSize, vec2(1.0));
      float depthSample = textureLod(uSceneDepth, screenUV, 0.0).r;
      if (depthSample < 0.99999) {
        float linearZ = (uCamNear * uCamFar) / max(uCamFar - depthSample * (uCamFar - uCamNear), 1e-5);
        float cosView = max(dot(rd, uCamForward), 1e-4);
        tScene = linearZ / cosView;
      }
    }

    float tGround = rd.y < -1e-4 ? (-ro.y / rd.y) : uMaxDist;
    float tLimit = min(min(uMaxDist, max(0.0, tGround)), tScene);

    float minLayerStart = min(
      uBuildingsEnabled > 0.5 ? max(0.0, uStartDist + uBuildingOffset) : uMaxDist,
      uTreesEnabled > 0.5 ? max(0.0, uStartDist + uTreeOffset) : uMaxDist
    );
    float horizLen = max(length(rd.xz), 1e-4);
    float tMarchStart = max(0.0, (minLayerStart - uCellSize * 1.5) / horizLen);

    bool canHitGround = uGroundEnabled > 0.5 && rd.y < -1e-4 && tGround > 0.0 && tGround < uMaxDist && tGround < tScene - 1.5;
    if (tMarchStart >= tLimit && !canHitGround) {
      if (uOutputPremult > 0.5) { gl_FragColor = vec4(0.0); return; }
      discard;
    }

    if (ro.y > maxCeilingY && rd.y < -1e-4) {
      tMarchStart = max(tMarchStart, (maxCeilingY - ro.y) / rd.y);
    }

    vec3 accumCol = vec3(0.0);
    float trans = 1.0;
    float dither = bayer4(gl_FragCoord.xy);
    float jitter01 = ign(gl_FragCoord.xy);

    vec3 invRd = 1.0 / (rd + vec3(
      abs(rd.x) < 1e-6 ? 1e-6 : 0.0,
      abs(rd.y) < 1e-6 ? 1e-6 : 0.0,
      abs(rd.z) < 1e-6 ? 1e-6 : 0.0
    ));
    int totalSteps = int(clamp(uFastMode > 0.5 ? min(uMaxSteps, 44.0) : uMaxSteps, 16.0, 140.0));

    // Deferred building hit record — shaded ONCE after the DDA loop for fast D3D11 compilation!
    bool hitBldg = false;
    float bHitT = tLimit + 1.0;
    vec3 bHitN = vec3(0.0, 1.0, 0.0);
    float bHitH = 0.0;
    vec3 bHitMin = vec3(0.0);
    vec3 bHitMax = vec3(0.0);
    vec4 bHitRnd = vec4(0.0);

    // --- Loop 1: Flat 2D DDA building intersection ONLY (tiny loop, compiles instantly on D3D11!) ---
    if (tMarchStart < tLimit && uBuildingsEnabled > 0.5) {
      float stepS = uCellSize;
      vec2 startXZ = ro.xz + rd.xz * tMarchStart;
      vec2 cell = floor(startXZ / stepS);
      vec2 stepDir = sign(rd.xz);
      vec2 invDirXZ = vec2(
        abs(rd.x) < 1e-6 ? 1e9 : abs(stepS / rd.x),
        abs(rd.z) < 1e-6 ? 1e9 : abs(stepS / rd.z)
      );
      vec2 nextBound = (cell + step(0.0, rd.xz)) * stepS;
      vec2 tNext = tMarchStart + vec2(
        abs(rd.x) < 1e-6 ? 1e9 : (nextBound.x - startXZ.x) / rd.x,
        abs(rd.z) < 1e-6 ? 1e9 : (nextBound.y - startXZ.y) / rd.z
      );

      float tCur = tMarchStart;
      for (int i = 0; i < 140; i++) {
        if (i >= totalSteps || tCur >= tLimit) break;
        float tCellEnd = min(min(tNext.x, tNext.y), tLimit);
        float rayTopY = ro.y + rd.y * (rd.y >= 0.0 ? tCur : tCellEnd);
        if (rayTopY > maxCeilingY && rd.y >= 0.0) break;

        vec2 cellCenter = (cell + 0.5) * stepS;
        vec4 mask = sampleMask(cellCenter);
        if (mask.r > 0.08) {
          float bT;
          vec3 bN, bMin, bMax;
          float bH;
          vec4 bRnd;
          if (hitCellBuildingGeom(cell, stepS, mask, ro, invRd, tCur, tLimit, dither, bT, bN, bH, bMin, bMax, bRnd)) {
            hitBldg = true;
            bHitT = bT;
            bHitN = bN;
            bHitH = bH;
            bHitMin = bMin;
            bHitMax = bMax;
            bHitRnd = bRnd;
            break;
          }
        }

        if (tNext.x < tNext.y) {
          tCur = tNext.x;
          tNext.x += invDirXZ.x;
          cell.x += stepDir.x;
        } else {
          tCur = tNext.y;
          tNext.y += invDirXZ.y;
          cell.y += stepDir.y;
        }
      }
    }

    // --- Loop 2: Flat volumetric fuzzy tree canopy march in front of any winning building ---
    float treeStopT = hitBldg ? min(tLimit, bHitT) : tLimit;
    marchCanopySlab(ro, rd, tMarchStart, treeStopT, jitter01, fogPixel, accumCol, trans);

    // Shade the winning building ONCE outside the DDA loop!
    if (hitBldg && trans >= 0.03) {
      vec3 hitP = ro + rd * bHitT;
      vec3 bCol = shadeBuilding(hitP, bHitN, rd, bHitH, bHitMin, bHitMax, bHitRnd, uCellSize, bHitT);
      if (uMaskOverlay > 0.005) {
        vec4 hm = sampleMask(hitP.xz);
        bCol = mix(bCol, vec3(hm.r * 1.3, hm.g * 0.95, hm.b * 1.1) * 0.7, uMaskOverlay * 0.65);
      }
      accumCol += applyDhakaFog(bCol, rd * bHitT, roWorld, fogPixel) * trans;
      trans = 0.0;
    }

    // --- Ground & water plane (only when ground is strictly in front of real 3D scene geometry!) ---
    if (canHitGround && trans > 0.005) {
      vec3 gp = ro + rd * tGround;
      vec4 gm = sampleMask(gp.xz);
      float gNoise = vnoise2(gp.xz * 0.045) * 0.65 + vnoise2(gp.xz * 0.18) * 0.35;
      float ndlG = max(uSunDir.y, 0.0);
      vec3 lightG = uSkyAmbient * 0.72 + uGroundAmbient * 0.28 + uSunRadiance * ndlG;

      float waterMix = smoothstep(0.32, 0.62, gm.b);
      vec3 earthCol = mix(vec3(0.145, 0.135, 0.118), vec3(0.195, 0.182, 0.155), gNoise);
      vec3 parkCol = mix(vec3(0.056, 0.090, 0.038), vec3(0.095, 0.132, 0.048), gNoise);
      vec3 urbanPad = mix(vec3(0.135, 0.132, 0.128), vec3(0.175, 0.168, 0.158), gNoise);
      vec3 landCol = mix(earthCol, parkCol, smoothstep(0.15, 0.7, gm.g));
      landCol = mix(landCol, urbanPad, smoothstep(0.1, 0.45, gm.r) * 0.65);
      landCol *= lightG;

      vec3 groundCol = landCol;
      if (waterMix > 0.005) {
        float wFade = 1.0 - smoothstep(250.0, 1400.0, tGround);
        vec2 wp = gp.xz;
        float w1 = sin(dot(wp, vec2(0.31, 0.17)) + uTime * 1.35);
        float w2 = sin(dot(wp, vec2(-0.23, 0.41)) - uTime * 1.15);
        float w3 = sin(dot(wp, vec2(0.57, -0.34)) + uTime * 1.85) * 0.55;
        float wnNoise = (vnoise2(wp * 0.22 + vec2(uTime * 0.25, -uTime * 0.18)) - 0.5) * 1.4;
        vec2 slope = (vec2(w1 * 0.31 - w2 * 0.23 + w3 * 0.57, w1 * 0.17 + w2 * 0.41 - w3 * 0.34) + wnNoise) * (0.016 * wFade);
        vec3 wn = normalize(vec3(slope.x, 1.0, slope.y));
        vec3 rDir = reflect(rd, wn);
        vec3 skyRefl = envSkyCloud(vec3(rDir.x, max(rDir.y, 0.01), rDir.z)).rgb;
        float wf1 = 1.0 - clamp(dot(-rd, wn), 0.0, 1.0);
        float fresnel = wf1 * wf1 * wf1 * wf1;
        vec3 waterBody = vec3(0.032, 0.055, 0.062) * lightG;
        vec3 waterCol = mix(waterBody, skyRefl * 0.92, clamp(0.18 + 0.78 * fresnel, 0.0, 1.0));
        groundCol = mix(landCol, waterCol, waterMix);
      }

      if (uMaskOverlay > 0.005) {
        vec3 maskTint = vec3(gm.r * 1.35, gm.g * 0.95, gm.b * 1.15);
        groundCol = mix(groundCol, maskTint * 0.65, uMaskOverlay);
      }

      if (uShowRing > 0.5 && uStartDist > 1.0) {
        float hd = length(gp.xz - ro.xz);
        float ringW = max(1.5, uStartDist * 0.008);
        float ring = 1.0 - smoothstep(0.0, ringW, abs(hd - uStartDist));
        groundCol = mix(groundCol, vec3(0.85, 0.95, 1.0), ring * 0.42);
      }

      groundCol = applyDhakaFog(groundCol, rd * tGround, roWorld, fogPixel);
      float gAlpha = 1.0 - smoothstep(uMaxDist * 0.88, uMaxDist, tGround);
      accumCol += groundCol * (trans * gAlpha);
      trans *= (1.0 - gAlpha);
    }

    float outAlpha = clamp(1.0 - trans, 0.0, 1.0);
    // NaN/Inf guard so HalfFloat bloom can never spread a bad pixel into a black frame!
    vec3 safeAccum = clamp(accumCol, vec3(0.0), vec3(64.0));
    if (any(isnan(safeAccum)) || any(isinf(safeAccum))) safeAccum = vec3(0.0);

    if (uOutputPremult > 0.5) {
      gl_FragColor = outAlpha <= 0.002 ? vec4(0.0) : vec4(safeAccum, outAlpha);
      return;
    }
    if (outAlpha <= 0.002) discard;
    vec3 outCol = safeAccum / outAlpha;
    gl_FragColor = vec4(outCol, outAlpha);
    #include <colorspace_fragment>
  }
`

// Depth-aware bilateral upsample + distance-ramped Vogel bokeh DOF blur composite shader.
const COMPOSITE_VERTEX_SHADER = /* glsl */ `
  uniform mat4 uInvProj;
  uniform mat3 uCamRot;
  varying vec2 vUv;
  varying vec3 vRayDir;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    vec4 viewPos = uInvProj * vec4(position.xy, 1.0, 1.0);
    vRayDir = uCamRot * (viewPos.xyz / viewPos.w);
    gl_Position = vec4(position.xy, 0.999998, 1.0);
  }
`

const COMPOSITE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec3 vRayDir;

  uniform sampler2D uHorizonTex;
  uniform sampler2D uSceneDepth;
  uniform float uHasSceneDepth;
  uniform vec2 uLowResSize;
  uniform vec2 uFullResSize;
  uniform float uCamNear;
  uniform float uCamFar;
  uniform float uCamY;
  uniform float uMaxDist;
  uniform float uDofBlur;
  uniform float uDofStart;
  uniform float uDofRange;

  float ign(vec2 frag) {
    return fract(52.9829189 * fract(dot(frag, vec2(0.06711056, 0.00583715))));
  }

  float linearDepth(float d) {
    if (d >= 0.99999) return uCamFar * 2.0;
    return (uCamNear * uCamFar) / max(uCamFar - d * (uCamFar - uCamNear), 1e-5);
  }

  void main() {
    float zFull = uHasSceneDepth > 0.5 ? linearDepth(textureLod(uSceneDepth, vUv, 0.0).r) : (uCamFar * 2.0);
    float invDepthScale = 1.0 / max(zFull * 0.12, 2.0);

    vec3 rd = normalize(vRayDir);
    float approxDist = rd.y < -0.004 ? clamp(-max(uCamY, 2.0) / rd.y, 0.0, uMaxDist) : uMaxDist;
    float dofRamp = uDofStart <= 0.5 ? 1.0 : smoothstep(uDofStart, uDofStart + max(uDofRange, 1.0), approxDist);
    float blurPx = uDofBlur * dofRamp;

    if (uHasSceneDepth > 0.5 && zFull < uMaxDist * 0.04 && approxDist > 120.0) {
      // Near foreground geometry strictly occludes the distant horizon raycast: skip 12-tap bokeh.
      discard;
    }

    vec4 premult;
    if (blurPx > 0.15 && uLowResSize.x / max(uFullResSize.x, 1.0) > 0.4) {
      vec2 fullTexel = 1.0 / max(uFullResSize, vec2(1.0));
      float baseAngle = ign(gl_FragCoord.xy) * 6.2831853;
      const float GOLDEN_ANGLE = 2.3999632;

      vec4 sum = vec4(0.0);
      float wSum = 0.0;
      for (int i = 0; i < 12; i++) {
        float fi = float(i);
        float r = sqrt((fi + 0.5) / 12.0) * blurPx;
        float ang = baseAngle + fi * GOLDEN_ANGLE;
        vec2 tapUv = clamp(vUv + vec2(cos(ang), sin(ang)) * r * fullTexel, fullTexel * 0.5, 1.0 - fullTexel * 0.5);
        float w = 1.0;
        if (uHasSceneDepth > 0.5) {
          float zTap = linearDepth(textureLod(uSceneDepth, tapUv, 0.0).r);
          w = exp(-abs(zFull - zTap) * invDepthScale);
        }
        sum += textureLod(uHorizonTex, tapUv, 0.0) * w;
        wSum += w;
      }
      premult = wSum > 1e-4 ? (sum / wSum) : textureLod(uHorizonTex, vUv, 0.0);
    } else if (uHasSceneDepth < 0.5) {
      premult = textureLod(uHorizonTex, vUv, 0.0);
    } else {
      vec2 texel = 1.0 / max(uLowResSize, vec2(1.0));
      vec2 lowCoord = vUv * uLowResSize - 0.5;
      vec2 f = fract(lowCoord);
      vec2 baseUv = (floor(lowCoord) + 0.5) * texel;

      vec2 uv00 = clamp(baseUv, texel * 0.5, 1.0 - texel * 0.5);
      vec2 uv10 = clamp(baseUv + vec2(texel.x, 0.0), texel * 0.5, 1.0 - texel * 0.5);
      vec2 uv01 = clamp(baseUv + vec2(0.0, texel.y), texel * 0.5, 1.0 - texel * 0.5);
      vec2 uv11 = clamp(baseUv + texel, texel * 0.5, 1.0 - texel * 0.5);

      float bw00 = (1.0 - f.x) * (1.0 - f.y);
      float bw10 = f.x * (1.0 - f.y);
      float bw01 = (1.0 - f.x) * f.y;
      float bw11 = f.x * f.y;

      float z00 = linearDepth(textureLod(uSceneDepth, uv00, 0.0).r);
      float z10 = linearDepth(textureLod(uSceneDepth, uv10, 0.0).r);
      float z01 = linearDepth(textureLod(uSceneDepth, uv01, 0.0).r);
      float z11 = linearDepth(textureLod(uSceneDepth, uv11, 0.0).r);

      float w00 = bw00 * exp(-abs(zFull - z00) * invDepthScale);
      float w10 = bw10 * exp(-abs(zFull - z10) * invDepthScale);
      float w01 = bw01 * exp(-abs(zFull - z01) * invDepthScale);
      float w11 = bw11 * exp(-abs(zFull - z11) * invDepthScale);

      float wSum = w00 + w10 + w01 + w11;
      if (wSum > 1e-4) {
        premult = (
          textureLod(uHorizonTex, uv00, 0.0) * w00 +
          textureLod(uHorizonTex, uv10, 0.0) * w10 +
          textureLod(uHorizonTex, uv01, 0.0) * w01 +
          textureLod(uHorizonTex, uv11, 0.0) * w11
        ) / wSum;
      } else {
        premult = textureLod(uHorizonTex, vUv, 0.0);
      }
    }

    float a = clamp(premult.a, 0.0, 1.0);
    if (a <= 0.002) discard;
    vec3 outCol = clamp(premult.rgb / a, vec3(0.0), vec3(64.0));
    if (any(isnan(outCol)) || any(isinf(outCol))) discard;
    gl_FragColor = vec4(outCol, a);
    #include <colorspace_fragment>
  }
`

export const horizonState: HorizonParams = { ...defaultParams }

export class HorizonPass {
  readonly mesh: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>
  readonly material: T.ShaderMaterial
  private compositeMaterial: T.ShaderMaterial
  private raycastScene = new T.Scene()
  private raycastCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private raycastQuad: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>
  private compositeScene = new T.Scene()
  private compositeQuad: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>
  private horizonTarget: T.WebGLRenderTarget | null = null
  private renderScale = horizonState.renderScale
  private dofBlur = horizonState.dofBlur
  private groundY = 0
  private lastFullW = 1
  private lastFullH = 1
  private lastRayW = 1
  private lastRayH = 1
  private invProj = new T.Matrix4()
  private camRot = new T.Matrix3()
  private camFwd = new T.Vector3(0, 0, -1)
  private drawSize = new T.Vector2(1, 1)
  private depthTarget: T.WebGLRenderTarget | null = null
  private depthOnlyMat = new T.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    side: T.DoubleSide,
  })
  private unsubLive: (() => void) | null = null

  constructor(mask: HorizonMaskResult) {
    const uniforms: Record<string, T.IUniform> = {
      ...atmosphere,
      uInvProj: { value: this.invProj },
      uCamRot: { value: this.camRot },
      uMask: { value: mask.texture },
      uMaskBounds: { value: new T.Vector4() },
      uSceneDepth: { value: null },
      uHasSceneDepth: { value: 0 },
      uViewportSize: { value: new T.Vector2(1, 1) },
      uCamNear: { value: 0.3 },
      uCamFar: { value: 1000 },
      uCamForward: { value: this.camFwd },
      uOutputPremult: { value: 0 },
      uPixelAngle: { value: 0.0014 },
      uFogSky: { value: fogSky },
      uFogDensity: { value: 0.0022 },
      uSunRadiance: { value: new T.Color(1, 0.92, 0.8) },
      uSkyAmbient: { value: new T.Color(0.5, 0.62, 0.78) },
      uGroundAmbient: { value: new T.Color(0.28, 0.25, 0.22) },

      uStartDist: { value: horizonState.startDist },
      uBuildingOffset: { value: horizonState.buildingOffset },
      uTreeOffset: { value: horizonState.treeOffset },
      uFadeWidth: { value: horizonState.fadeWidth },
      uMaxDist: { value: horizonState.maxDist },
      uCellSize: { value: horizonState.cellSize },
      uMaxSteps: { value: horizonState.maxSteps },
      uBuildingsEnabled: { value: +horizonState.buildingsEnabled },
      uTreesEnabled: { value: +horizonState.treesEnabled },
      uOuterFill: { value: horizonState.outerFill },
      uHeightScale: { value: horizonState.heightScale },
      uBuildingDensity: { value: horizonState.buildingDensity },
      uWindowGlow: { value: horizonState.windowGlow },
      uCanopyHeight: { value: horizonState.canopyHeight },
      uCanopyRoughness: { value: horizonState.canopyRoughness },
      uCanopySoftness: { value: horizonState.canopySoftness },
      uLeafScale: { value: horizonState.leafScale },
      uCanopyDensity: { value: horizonState.canopyDensity },
      uShadowStrength: { value: horizonState.shadowStrength },
      uFogScale: { value: horizonState.fogScale },
      uGroundEnabled: { value: +horizonState.groundEnabled },
      uGroundY: { value: 0 },
      uMaskOverlay: { value: horizonState.maskOverlay },
      uShowRing: { value: 1 },
      uFastMode: { value: 0 },
    }

    this.material = new T.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })

    this.compositeMaterial = new T.ShaderMaterial({
      uniforms: {
        uInvProj: { value: this.invProj },
        uCamRot: { value: this.camRot },
        uHorizonTex: { value: null },
        uSceneDepth: { value: null },
        uHasSceneDepth: { value: 0 },
        uLowResSize: { value: new T.Vector2(1, 1) },
        uFullResSize: { value: new T.Vector2(1, 1) },
        uCamNear: { value: 0.3 },
        uCamFar: { value: 1000 },
        uCamY: { value: 15 },
        uMaxDist: { value: horizonState.maxDist },
        uDofBlur: { value: horizonState.dofBlur },
        uDofStart: { value: horizonState.dofStart },
        uDofRange: { value: horizonState.dofRange },
      },
      vertexShader: COMPOSITE_VERTEX_SHADER,
      fragmentShader: COMPOSITE_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })

    const geo = new T.PlaneGeometry(2, 2)
    this.mesh = new T.Mesh(geo, this.material)
    this.mesh.name = 'horizon-raycast'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1001

    this.raycastQuad = new T.Mesh(geo, this.material)
    this.raycastQuad.frustumCulled = false
    this.raycastScene.add(this.raycastQuad)

    this.compositeQuad = new T.Mesh(geo, this.compositeMaterial)
    this.compositeQuad.frustumCulled = false
    this.compositeScene.add(this.compositeQuad)

    this.setMask(mask)
    this.applyParams(horizonState)

    this.unsubLive = registerLiveHandler('horizon', (p) => {
      Object.assign(horizonState, p)
      this.applyParams(horizonState)
    })
  }

  /**
   * Renders directly into an existing linear HDR target, reusing that pass's scene depth texture
   * (no extra full-scene depth render). Used by the game's EffectComposer pipeline.
   */
  renderWithDepth(
    renderer: T.WebGLRenderer,
    target: T.WebGLRenderTarget,
    camera: T.PerspectiveCamera,
    sun: T.DirectionalLight,
    ambient: T.HemisphereLight,
    fogDensity: number,
    sceneDepthTex: T.Texture | null,
    renderScaleOverride?: number,
  ): void {
    const w = Math.max(1, target.width)
    const h = Math.max(1, target.height)
    this.lastFullW = w
    this.lastFullH = h

    this.syncFrame(camera, sun, ambient, fogDensity)
    const u = this.material.uniforms
    u.uSceneDepth.value = sceneDepthTex
    u.uHasSceneDepth.value = sceneDepthTex ? 1 : 0

    const scale = Math.max(0.25, Math.min(1, renderScaleOverride ?? this.renderScale))
    u.uFastMode.value = scale <= 0.4 ? 1 : 0
    const fovRad = T.MathUtils.degToRad(camera.fov)
    const tanHalfFov = Math.tan(fovRad * 0.5)
    const needsOffscreen = scale < 0.995 || this.dofBlur > 0.01

    const prevTarget = renderer.getRenderTarget()
    const prevAutoClear = renderer.autoClear
    const prevClearColor = renderer.getClearColor(new T.Color())
    const prevClearAlpha = renderer.getClearAlpha()

    this.raycastCamera.position.copy(camera.position)
    this.raycastCamera.updateMatrixWorld()

    if (!needsOffscreen) {
      this.lastRayW = w
      this.lastRayH = h
      u.uOutputPremult.value = 0
      u.uPixelAngle.value = (2 * tanHalfFov) / Math.max(1, h)
      this.material.blending = T.NormalBlending
      ;(u.uViewportSize.value as T.Vector2).set(w, h)
      renderer.autoClear = false
      renderer.setRenderTarget(target)
      renderer.render(this.raycastScene, this.raycastCamera)
      renderer.setRenderTarget(prevTarget)
      renderer.autoClear = prevAutoClear
      return
    }

    const rw = Math.max(1, Math.round(w * scale))
    const rh = Math.max(1, Math.round(h * scale))
    this.lastRayW = rw
    this.lastRayH = rh
    u.uPixelAngle.value = (2 * tanHalfFov) / Math.max(1, rh)

    if (!this.horizonTarget || this.horizonTarget.width !== rw || this.horizonTarget.height !== rh) {
      this.horizonTarget?.dispose()
      this.horizonTarget = new T.WebGLRenderTarget(rw, rh, {
        type: T.HalfFloatType,
        format: T.RGBAFormat,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
        samples: 0,
      })
    }

    u.uOutputPremult.value = 1
    this.material.blending = T.NoBlending
    ;(u.uViewportSize.value as T.Vector2).set(rw, rh)

    renderer.autoClear = true
    renderer.setRenderTarget(this.horizonTarget)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, false, false)
    renderer.render(this.raycastScene, this.raycastCamera)

    const cu = this.compositeMaterial.uniforms
    cu.uHorizonTex.value = this.horizonTarget.texture
    cu.uSceneDepth.value = sceneDepthTex
    cu.uHasSceneDepth.value = sceneDepthTex ? 1 : 0
    ;(cu.uLowResSize.value as T.Vector2).set(rw, rh)
    ;(cu.uFullResSize.value as T.Vector2).set(w, h)
    cu.uCamNear.value = camera.near
    cu.uCamFar.value = camera.far
    cu.uCamY.value = camera.position.y + atmosphere.uOrigin.value.y - this.groundY

    renderer.autoClear = false
    renderer.setRenderTarget(target)
    renderer.render(this.compositeScene, this.raycastCamera)

    renderer.setClearColor(prevClearColor, prevClearAlpha)
    renderer.setRenderTarget(prevTarget)
    renderer.autoClear = prevAutoClear
  }

  getRenderInfo(): { fullW: number; fullH: number; rayW: number; rayH: number; scale: number } {
    return {
      fullW: this.lastFullW,
      fullH: this.lastFullH,
      rayW: this.lastRayW,
      rayH: this.lastRayH,
      scale: this.renderScale,
    }
  }

  prepareFrame(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.PerspectiveCamera,
    sun: T.DirectionalLight,
    ambient: T.HemisphereLight,
    fogDensity: number,
  ): void {
    this.captureSceneDepth(renderer, scene, camera)
    this.syncFrame(camera, sun, ambient, fogDensity)

    const scale = Math.max(0.25, Math.min(1, this.renderScale))
    const w = this.lastFullW
    const h = this.lastFullH
    const fovRad = T.MathUtils.degToRad(camera.fov)
    const tanHalfFov = Math.tan(fovRad * 0.5)
    const needsOffscreen = scale < 0.995 || this.dofBlur > 0.01

    if (!needsOffscreen) {
      this.lastRayW = w
      this.lastRayH = h
      this.material.uniforms.uOutputPremult.value = 0
      this.material.uniforms.uPixelAngle.value = (2 * tanHalfFov) / Math.max(1, h)
      this.material.blending = T.NormalBlending
      ;(this.material.uniforms.uViewportSize.value as T.Vector2).set(w, h)
      this.mesh.material = this.material
      return
    }

    const rw = Math.max(1, Math.round(w * scale))
    const rh = Math.max(1, Math.round(h * scale))
    this.lastRayW = rw
    this.lastRayH = rh
    this.material.uniforms.uPixelAngle.value = (2 * tanHalfFov) / Math.max(1, rh)

    if (!this.horizonTarget || this.horizonTarget.width !== rw || this.horizonTarget.height !== rh) {
      this.horizonTarget?.dispose()
      this.horizonTarget = new T.WebGLRenderTarget(rw, rh, {
        type: T.HalfFloatType,
        format: T.RGBAFormat,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
        samples: 0,
      })
    }

    this.material.uniforms.uOutputPremult.value = 1
    this.material.blending = T.NoBlending
    ;(this.material.uniforms.uViewportSize.value as T.Vector2).set(rw, rh)
    this.raycastCamera.position.copy(camera.position)
    this.raycastCamera.updateMatrixWorld()

    const prevTarget = renderer.getRenderTarget()
    const prevAutoClear = renderer.autoClear
    const prevClearColor = renderer.getClearColor(new T.Color())
    const prevClearAlpha = renderer.getClearAlpha()

    renderer.autoClear = true
    renderer.setRenderTarget(this.horizonTarget)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, false, false)
    renderer.render(this.raycastScene, this.raycastCamera)

    renderer.setClearColor(prevClearColor, prevClearAlpha)
    renderer.setRenderTarget(prevTarget)
    renderer.autoClear = prevAutoClear

    const cu = this.compositeMaterial.uniforms
    cu.uHorizonTex.value = this.horizonTarget.texture
    cu.uSceneDepth.value = this.depthTarget?.depthTexture ?? null
    cu.uHasSceneDepth.value = this.depthTarget ? 1 : 0
    ;(cu.uLowResSize.value as T.Vector2).set(rw, rh)
    ;(cu.uFullResSize.value as T.Vector2).set(w, h)
    cu.uCamNear.value = camera.near
    cu.uCamFar.value = camera.far
    cu.uCamY.value = camera.position.y + atmosphere.uOrigin.value.y - this.groundY
    this.mesh.material = this.compositeMaterial
  }

  captureSceneDepth(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera): void {
    renderer.getDrawingBufferSize(this.drawSize)
    const w = Math.max(1, Math.floor(this.drawSize.x))
    const h = Math.max(1, Math.floor(this.drawSize.y))
    this.lastFullW = w
    this.lastFullH = h

    if (!this.depthTarget || this.depthTarget.width !== w || this.depthTarget.height !== h) {
      this.depthTarget?.depthTexture?.dispose()
      this.depthTarget?.dispose()
      const depthTex = new T.DepthTexture(w, h, T.FloatType)
      depthTex.minFilter = T.NearestFilter
      depthTex.magFilter = T.NearestFilter
      this.depthTarget = new T.WebGLRenderTarget(w, h, {
        depthTexture: depthTex,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 0,
      })
    }

    const hidden: T.Object3D[] = []
    scene.traverse((obj) => {
      if (!obj.visible) return
      if (obj === this.mesh || obj.renderOrder >= 1000) {
        obj.visible = false
        hidden.push(obj)
      }
    })

    const prevTarget = renderer.getRenderTarget()
    const prevOverride = scene.overrideMaterial
    const prevShadowAuto = renderer.shadowMap.autoUpdate
    const prevAutoClear = renderer.autoClear

    renderer.shadowMap.autoUpdate = false
    renderer.autoClear = true
    scene.overrideMaterial = this.depthOnlyMat
    renderer.setRenderTarget(this.depthTarget)
    renderer.clear(false, true, false)
    renderer.render(scene, camera)

    renderer.setRenderTarget(prevTarget)
    scene.overrideMaterial = prevOverride
    renderer.shadowMap.autoUpdate = prevShadowAuto
    renderer.autoClear = prevAutoClear
    for (const obj of hidden) obj.visible = true

    const u = this.material.uniforms
    u.uSceneDepth.value = this.depthTarget.depthTexture
    u.uHasSceneDepth.value = 1
    ;(u.uViewportSize.value as T.Vector2).set(w, h)
  }

  setMask(mask: HorizonMaskResult): void {
    const u = this.material.uniforms
    u.uMask.value = mask.texture
    const { minX, maxX, minZ, maxZ } = mask.bounds
    ;(u.uMaskBounds.value as T.Vector4).set(minX, minZ, 1 / Math.max(1, maxX - minX), 1 / Math.max(1, maxZ - minZ))
  }

  setShowRing(on: boolean): void {
    this.material.uniforms.uShowRing.value = on ? 1 : 0
  }

  /** World Y elevation of the ground plane (-14 in the game, 0 in Studio). */
  setGroundY(y: number): void {
    this.groundY = y
    this.material.uniforms.uGroundY.value = y
  }

  applyParams(p: HorizonParams): void {
    this.renderScale = p.renderScale
    this.dofBlur = p.dofBlur
    const cu = this.compositeMaterial.uniforms
    cu.uMaxDist.value = p.maxDist
    cu.uDofBlur.value = p.dofBlur
    cu.uDofStart.value = p.dofStart
    cu.uDofRange.value = p.dofRange
    const u = this.material.uniforms
    u.uStartDist.value = p.startDist
    u.uBuildingOffset.value = p.buildingOffset
    u.uTreeOffset.value = p.treeOffset
    u.uFadeWidth.value = p.fadeWidth
    u.uMaxDist.value = p.maxDist
    u.uCellSize.value = p.cellSize
    u.uMaxSteps.value = p.maxSteps
    u.uBuildingsEnabled.value = p.buildingsEnabled ? 1 : 0
    u.uTreesEnabled.value = p.treesEnabled ? 1 : 0
    u.uOuterFill.value = p.outerFill
    u.uHeightScale.value = p.heightScale
    u.uBuildingDensity.value = p.buildingDensity
    u.uWindowGlow.value = p.windowGlow
    u.uCanopyHeight.value = p.canopyHeight
    u.uCanopyRoughness.value = p.canopyRoughness
    u.uCanopySoftness.value = p.canopySoftness
    u.uLeafScale.value = p.leafScale
    u.uCanopyDensity.value = p.canopyDensity
    u.uShadowStrength.value = p.shadowStrength
    u.uFogScale.value = p.fogScale
    u.uGroundEnabled.value = p.groundEnabled ? 1 : 0
    u.uMaskOverlay.value = p.maskOverlay
  }

  /** Overrides the raymarch handoff distance and fade band per quality tier. */
  setDistance(startDist: number, fadeWidth: number): void {
    this.material.uniforms.uStartDist.value = startDist
    this.material.uniforms.uFadeWidth.value = fadeWidth
  }

  syncFrame(
    camera: T.PerspectiveCamera,
    sun: T.DirectionalLight,
    ambient: T.HemisphereLight,
    fogDensity: number,
  ): void {
    camera.updateMatrixWorld()
    this.invProj.copy(camera.projectionMatrixInverse)
    this.camRot.setFromMatrix4(camera.matrixWorld)
    this.camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize()

    const u = this.material.uniforms
    u.uCamNear.value = camera.near
    u.uCamFar.value = camera.far
    u.uFogDensity.value = fogDensity
    ;(u.uSunRadiance.value as T.Color).copy(sun.color).multiplyScalar(sun.intensity * 0.52)
    ;(u.uSkyAmbient.value as T.Color).copy(ambient.color).multiplyScalar(ambient.intensity * 0.45)
    ;(u.uGroundAmbient.value as T.Color).copy(ambient.groundColor).multiplyScalar(ambient.intensity * 0.45)
  }

  dispose(): void {
    this.unsubLive?.()
    this.unsubLive = null
    this.horizonTarget?.dispose()
    this.horizonTarget = null
    this.depthTarget?.depthTexture?.dispose()
    this.depthTarget?.dispose()
    this.depthTarget = null
    this.depthOnlyMat.dispose()
    this.mesh.geometry.dispose()
    this.material.dispose()
    this.compositeMaterial.dispose()
  }
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('horizon', m))
}
