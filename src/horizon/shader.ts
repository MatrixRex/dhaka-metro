// Single-draw-call ray-cast horizon pass:
//   - 2D DDA grid Dhaka buildings
//   - Seamless 3D Voronoi volumetric fuzzy tree canopy (zero grid/column seams across cell borders)
//   - True 3D depth-buffer occlusion against real scene geometry (both in front and behind!)
//   - World Map RGBA mask + Dhaka Metro atmosphere & AgX exponential height fog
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
  uniform float uMaskOverlay;
  uniform float uShowRing;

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

  float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i);
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);
    return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
  }

  // Interleaved gradient noise in [0, 1) — breaks up volumetric march steps without visible grid patterns.
  float ign(vec2 frag) {
    return fract(52.9829189 * fract(dot(frag, vec2(0.06711056, 0.00583715))));
  }

  // 4x4 ordered Bayer threshold in [0, 1) — crisp building LOD fade-in without translucent ghosts.
  float bayer4(vec2 frag) {
    vec2 p = mod(floor(frag), 4.0);
    vec2 b0 = mod(p, 2.0);
    vec2 b1 = floor(p * 0.5);
    float q0 = b0.x * 2.0 + mod(b0.x + b0.y, 2.0);
    float q1 = b1.x * 2.0 + mod(b1.x + b1.y, 2.0);
    return (q0 * 4.0 + q1 + 0.5) / 16.0;
  }

  // Organic 3D bough lobes & fine fuzzy leaf-tuft grain in [0, 1].
  float boughLobes(vec3 p, float leafFreq) {
    float n1 = vnoise3(p * (0.28 * leafFreq));
    float n2 = vnoise3(p * (0.68 * leafFreq) + vec3(13.7, 5.1, 9.4));
    return n1 * 0.65 + n2 * 0.35;
  }

  float fineLeafGrain(vec3 p, float leafFreq) {
    float f1 = vnoise3(p * (1.45 * leafFreq) + vec3(4.2, 11.3, 2.7));
    float f2 = vnoise3(p * (3.1 * leafFreq) + vec3(19.1, 3.8, 15.6));
    return f1 * 0.62 + f2 * 0.38;
  }

  // --- World Map mask sampling (+ optional procedural Dhaka fill outside mapped corridor) ---
  vec4 sampleMask(vec2 xz) {
    vec2 uv = (xz - uMaskBounds.xy) * uMaskBounds.zw;
    vec4 m = vec4(0.0);
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      m = textureLod(uMask, uv, 0.0);
    }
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

  // --- Exact Dhaka Metro AgX-matched exponential height fog (mirrors src/agx.ts fog_fragment) ---
  vec3 applyDhakaFog(vec3 color, vec3 rayVec, vec3 ro) {
    float fogDistance = length(rayVec);
    vec3 fogRayDir = rayVec / max(fogDistance, 1e-4);
    float fogFrom = max((ro.y - uFogSky[5].y) / uFogSky[5].z, 0.0);
    float fogTo = max((ro.y + rayVec.y - uFogSky[5].y) / uFogSky[5].z, 0.0);
    float fogMean = abs(fogTo - fogFrom) < 0.01
      ? exp(-fogFrom)
      : (exp(-fogFrom) - exp(-fogTo)) / (fogTo - fogFrom);
    float fogDeep = (uFogDensity * uFogScale) * fogDistance * (0.45 + 0.75 * fogMean)
      / (1.0 + max(ro.y - 15.0, 0.0) / 140.0);
    float fogFactor = 1.0 - exp(-fogDeep * fogDeep);
    fogFactor = max(fogFactor, smoothstep(uMaxDist * 0.65, uMaxDist * 0.99, fogDistance));

    vec3 fogDir = normalize(vec3(fogRayDir.x, max(fogRayDir.y, 0.0), fogRayDir.z));
    vec3 fogTint = skyClear(fogDir, uFogSky[0], uFogSky[1], uFogSky[2], uFogSky[3], uFogSky[4]);
    fogTint = mix(
      mix(fogTint, uFogSky[1], 0.4 - 0.2 * smoothstep(20.0, 150.0, ro.y)),
      fogTint,
      smoothstep(0.15, 0.9, fogFactor)
    );
    if (fogFactor > 0.55) {
      float fogPixel = max(length(fwidth(fogRayDir)), 1e-4);
      vec3 fogBeyond = skyCity(fogTint, fogRayDir, fogPixel, uFogSky[6].z);
      fogTint = mix(fogTint, fogBeyond, smoothstep(0.55, 0.95, fogFactor));
    }
    float fogUnder = clamp(
      dot(color, vec3(0.2126, 0.7152, 0.0722)) / max(dot(fogTint, vec3(0.2126, 0.7152, 0.0722)), 1e-4),
      0.01,
      1.0
    );
    float fogShare = pow(fogFactor, 1.0 - (0.25 + 0.65 * fogFactor) * log(fogUnder));
    return mix(color, fogTint, fogShare);
  }

  // --- Dhaka building palette & procedural facade shading ---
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

  vec3 shadeBuilding(vec3 p, vec3 n, vec3 rd, float bHeight, vec3 bMin, vec3 bMax, vec4 rnd, float cellStep, float horizDist) {
    vec3 albedo = dhakaWallColor(rnd.x) * mix(0.84, 1.16, rnd.y);
    vec3 emissive = vec3(0.0);
    float specBoost = 0.0;

    if (n.y > 0.5) {
      albedo = mix(vec3(0.26, 0.25, 0.23), albedo * 0.75, 0.35);
      vec2 edgeD = min(p.xz - bMin.xz, bMax.xz - p.xz);
      float rim = smoothstep(0.0, 1.2, min(edgeD.x, edgeD.y));
      albedo *= mix(0.68, 1.0, rim);
      float stain = vnoise2(p.xz * 0.18 + rnd.zw * 17.0);
      albedo *= mix(0.82, 1.08, stain);
    } else {
      float uCoord = abs(n.x) > 0.5 ? p.z : p.x;
      float vCoord = p.y;
      float floorH = 3.15;
      float bayW = mix(2.35, 3.15, rnd.z);
      float fl = floor(vCoord / floorH);
      float fy = fract(vCoord / floorH);
      float bx = floor(uCoord / bayW);
      float fx = fract(uCoord / bayW);

      float detailFade = 1.0 - smoothstep(650.0, 2200.0, horizDist);

      float ledge = smoothstep(0.0, 0.14, fy) * smoothstep(1.0, 0.86, fy);
      albedo *= mix(1.0, mix(0.76, 1.0, ledge), detailFade);

      float inBody = step(2.6, vCoord) * step(vCoord, bHeight - 1.1);
      float winMask = inBody * step(0.18, fx) * step(fx, 0.82) * step(0.28, fy) * step(fy, 0.80);

      float grime = smoothstep(0.0, 5.5, vCoord);
      float streak = vnoise2(vec2(uCoord * 0.25, vCoord * 0.04) + rnd.xy * 13.0);
      albedo *= mix(0.64, 1.0, grime) * mix(0.84, 1.08, streak);

      if (winMask > 0.5) {
        float winRnd = hash12(vec2(bx + rnd.x * 91.0, fl + rnd.y * 57.0));
        vec3 reflDir = reflect(rd, n);
        vec3 glassRefl = envSkyCloud(vec3(reflDir.x, max(reflDir.y, 0.02), reflDir.z)).rgb;
        float recessAO = mix(0.45, 1.0, smoothstep(0.80, 0.32, fy));
        float isBalcony = step(0.55, rnd.w) * step(0.45, hash12(vec2(bx * 0.5, rnd.x * 31.0)));
        vec3 interiorCol = mix(vec3(0.024, 0.028, 0.034), vec3(0.015, 0.016, 0.018), isBalcony);
        vec3 darkGlass = mix(interiorCol, glassRefl * 0.16, (1.0 - isBalcony * 0.75) * 0.48) * recessAO;
        albedo = mix(albedo * 0.76, darkGlass, detailFade);
        specBoost = (1.0 - isBalcony * 0.7) * 0.26 * detailFade;

        float litChance = smoothstep(0.58, 0.62, winRnd) * uCityLights * uWindowGlow;
        vec3 lampCol = mix(vec3(1.15, 0.72, 0.32), vec3(0.78, 0.92, 1.15), step(0.84, winRnd));
        emissive = lampCol * litChance * (0.45 + 0.55 * detailFade);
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
      float spec = pow(max(dot(n, halfV), 0.0), 36.0) * sunVis;
      color += uSunRadiance * spec * specBoost;
    }
    return color + emissive;
  }

  // --- Find closest building hit inside one DDA cell ---
  bool findCellBuilding(
    vec2 cellId,
    float cellStep,
    vec4 mask,
    vec3 ro,
    vec3 invRd,
    vec3 rd,
    float tMin,
    float tMax,
    float dither,
    out float hitT,
    out vec3 hitCol
  ) {
    hitT = tMax + 1.0;
    hitCol = vec3(0.0);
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
        vec3 p = ro + rd * tN;
        float horizDist = length(p.xz - ro.xz);
        hitT = tN;
        hitCol = shadeBuilding(p, nHit, rd, h, bMin, bMax, rnd, cellStep, horizDist);
        found = true;
      }
    }

    if (cellStep <= uCellSize * 1.15 && h > 7.0 && rnd.z > 0.28) {
      vec2 roofCenter = 0.5 * (xzMin + xzMax) + (rnd.xy - 0.5) * (xzMax - xzMin) * 0.28;
      vec2 roofHalf = (xzMax - xzMin) * mix(0.16, 0.26, rnd.w);
      float phH = mix(2.2, 3.8, rnd.x);
      vec3 pMin = vec3(roofCenter.x - roofHalf.x, h - 0.2, roofCenter.y - roofHalf.y);
      vec3 pMax = vec3(roofCenter.x + roofHalf.x, h + phH, roofCenter.y + roofHalf.y);
      if (intersectBox(ro, invRd, pMin, pMax, tN, tF, nHit)) {
        if (tN > 0.0 && tN >= tMin && tN < hitT && tN < tMax) {
          vec3 p = ro + rd * tN;
          float horizDist = length(p.xz - ro.xz);
          hitT = tN;
          hitCol = shadeBuilding(p, nHit, rd, h + phH, pMin, pMax, rnd.zwxy, cellStep, horizDist);
          found = true;
        }
      }
    }
    return found;
  }

  // --- Seamless 2x2 Voronoi 3D tree crown field (ZERO column seams AND ZERO half-cut trees!) ---
  // Each tree is tested ONCE at its own trunk center cXZ against the World Map mask and startDist,
  // so every tree is either drawn 100% whole (allowing branches to overhang edges naturally) or skipped completely.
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

        // Whole-tree start distance check at trunk center cXZ.
        float trunkDist = length(cXZ - roXZ);
        if (trunkDist < startT) continue;

        // Whole-tree mask check at trunk center cXZ: full tree if trunk is in green mask (not water), else none!
        vec4 cm = sampleMask(cXZ);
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
          outEllipN = normalize(vec3(dXZ.x / rXZ, dY / rY, dXZ.y / rXZ));
          outEdgeFade = (startT > 0.5 && uFadeWidth > 0.5)
            ? smoothstep(startT, startT + uFadeWidth, trunkDist)
            : 1.0;
        }
      }
    }
    return bestField;
  }

  // --- Seamless ray-phase-locked volumetric canopy march across [tSegStart, tSegEnd] ---
  void marchSeamlessCanopySegment(
    vec3 ro,
    vec3 rd,
    float tSegStart,
    float tSegEnd,
    float jitter01,
    bool isFarTier,
    inout vec3 accumCol,
    inout float trans
  ) {
    if (uTreesEnabled < 0.5 || trans < 0.03 || tSegEnd <= tSegStart) return;

    // Clip segment to the vertical canopy slab [0, maxCanopyY].
    float maxCanopyY = uCanopyHeight * 2.05;
    float t0 = tSegStart;
    float t1 = tSegEnd;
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
    float leafFreq = 1.0 / max(uLeafScale, 0.25);
    float softness = clamp(uCanopySoftness, 0.0, 1.5);
    float edgeBand = mix(0.08, 0.30, clamp(softness / 1.4, 0.0, 1.0));
    float extinction = mix(2.2, 0.95, clamp(softness / 1.5, 0.0, 1.0));
    float lobeAmp = mix(0.28, 0.62, clamp(uCanopyRoughness * 0.75, 0.0, 1.0));
    float sunForward = pow(max(dot(rd, uSunDir), 0.0), 3.5);

    // Ray-aligned global step grid: sample positions NEVER shift across DDA cell borders -> zero seams!
    float stepDt = isFarTier ? 9.0 : 3.6;
    float phase = jitter01 * stepDt;
    float tc = floor((t0 - phase) / stepDt + 1.0) * stepDt + phase;

    vec3 segLight = vec3(0.0);
    float segTrans = 1.0;
    float weightedT = 0.0;
    float weightSum = 0.0;

    for (int s = 0; s < 10; s++) {
      if (tc >= t1 || segTrans < 0.03) break;
      vec3 p = ro + rd * tc;
      float horizDist = length(p.xz - ro.xz);

      vec3 crownRnd, ellipN, cCenter, cInvRad;
      float topH, edgeFade;
      float baseField = evalVoronoiCanopy(p, ro.xz, startT, crownRnd, ellipN, cCenter, cInvRad, topH, edgeFade);

      if (baseField > -0.42) {
        float lobes = boughLobes(p, leafFreq);
        float fine = (isFarTier || horizDist > 450.0) ? 0.55 : fineLeafGrain(p, leafFreq);
        float field = baseField + lobeAmp * (lobes - 0.38) + (0.18 + 0.24 * softness) * (fine - 0.48);

        if (field > 0.0) {
          float fringeMask = smoothstep(0.0, edgeBand, field);
          float density = fringeMask * mix(0.38, 1.45, fine) * edgeFade;

          if (density > 0.01) {
            // Fast analytic volumetric self-shadow against the winning crown (zero extra Voronoi loop!).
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

            float stepAlpha = 1.0 - exp(-density * stepDt * extinction);
            float contrib = segTrans * stepAlpha;
            segLight += sampleCol * contrib;
            segTrans *= (1.0 - stepAlpha);
            weightedT += tc * contrib;
            weightSum += contrib;
          }
        }
      }
      tc += stepDt;
    }

    float segAlpha = 1.0 - segTrans;
    if (segAlpha <= 0.004) return;
    float avgT = weightSum > 1e-4 ? (weightedT / weightSum) : 0.5 * (t0 + t1);
    vec3 straightCol = segLight / max(segAlpha, 1e-4);
    if (uMaskOverlay > 0.005) {
      vec4 hm = sampleMask((ro + rd * avgT).xz);
      straightCol = mix(straightCol, vec3(hm.r * 1.3, hm.g * 0.95, hm.b * 1.1) * 0.7, uMaskOverlay * 0.65);
    }
    vec3 fogged = applyDhakaFog(straightCol, rd * avgT, ro);
    accumCol += fogged * (trans * segAlpha);
    trans *= (1.0 - segAlpha);
  }

  void main() {
    vec3 rd = normalize(vRayDir);
    vec3 ro = cameraPosition + uOrigin;

    float maxCeilingY = 120.0 * uHeightScale;
    if (ro.y > maxCeilingY && rd.y >= 0.0) discard;
    if (rd.y > 0.62 && ro.y > 0.0) discard;

    // --- True 3D depth-buffer occlusion against real 3D scene geometry (track, viaduct, future buildings) ---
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

    if (ro.y > maxCeilingY && rd.y < -1e-4) {
      tMarchStart = max(tMarchStart, (maxCeilingY - ro.y) / rd.y);
    }

    // Front-to-back premultiplied accumulation:
    //   - stops cleanly at tScene so real 3D geometry in front stays untouched
    //   - draws solid buildings/trees in front of real 3D geometry behind them
    //   - blends fuzzy outer leaf fringes smoothly right over real 3D geometry behind them!
    vec3 accumCol = vec3(0.0);
    float trans = 1.0;
    float dither = bayer4(gl_FragCoord.xy);
    float jitter01 = ign(gl_FragCoord.xy);

    vec3 invRd = 1.0 / (rd + vec3(
      abs(rd.x) < 1e-6 ? 1e-6 : 0.0,
      abs(rd.y) < 1e-6 ? 1e-6 : 0.0,
      abs(rd.z) < 1e-6 ? 1e-6 : 0.0
    ));
    int totalSteps = int(clamp(uMaxSteps, 16.0, 160.0));
    int fineSteps = int(float(totalSteps) * 0.62);

    if (tMarchStart < tLimit && (uBuildingsEnabled > 0.5 || uTreesEnabled > 0.5)) {
      // --- Tier 1: Fine 2D DDA grid ---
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
      for (int i = 0; i < 160; i++) {
        if (i >= fineSteps || tCur >= tLimit || trans < 0.03) break;
        float tCellEnd = min(min(tNext.x, tNext.y), tLimit);
        float rayTopY = ro.y + rd.y * (rd.y >= 0.0 ? tCur : tCellEnd);
        if (rayTopY > maxCeilingY && rd.y >= 0.0) break;

        vec2 cellCenter = (cell + 0.5) * stepS;
        vec4 mask = sampleMask(cellCenter);
        // Check a 12 m halo around the cell so trees whose trunks sit inside an adjacent park can overhang cleanly without clipping.
        float segGreen = max(mask.g, max(
          max(sampleMask(cellCenter + vec2(12.0, 0.0)).g, sampleMask(cellCenter - vec2(12.0, 0.0)).g),
          max(sampleMask(cellCenter + vec2(0.0, 12.0)).g, sampleMask(cellCenter - vec2(0.0, 12.0)).g)
        ));

        float bT = tLimit + 1.0;
        vec3 bCol = vec3(0.0);
        bool hasB = false;
        if (mask.r > 0.08) {
          hasB = findCellBuilding(cell, stepS, mask, ro, invRd, rd, tCur, tLimit, dither, bT, bCol);
        }
        if (segGreen > 0.08) {
          float treeEnd = hasB ? min(tCellEnd, bT) : tCellEnd;
          marchSeamlessCanopySegment(ro, rd, tCur, treeEnd, jitter01, false, accumCol, trans);
        }
        if (hasB && trans >= 0.03) {
          if (uMaskOverlay > 0.005) {
            vec4 hm = sampleMask((ro + rd * bT).xz);
            bCol = mix(bCol, vec3(hm.r * 1.3, hm.g * 0.95, hm.b * 1.1) * 0.7, uMaskOverlay * 0.65);
          }
          accumCol += applyDhakaFog(bCol, rd * bT, ro) * trans;
          trans = 0.0;
          break;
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

      // --- Tier 2: Coarse 2x DDA grid ---
      if (tCur < tLimit && trans >= 0.03) {
        float coarseS = uCellSize * 2.0;
        vec2 cStartXZ = ro.xz + rd.xz * tCur;
        vec2 cCell = floor(cStartXZ / coarseS);
        vec2 cInvXZ = vec2(
          abs(rd.x) < 1e-6 ? 1e9 : abs(coarseS / rd.x),
          abs(rd.z) < 1e-6 ? 1e9 : abs(coarseS / rd.z)
        );
        vec2 cNextBound = (cCell + step(0.0, rd.xz)) * coarseS;
        vec2 cTNext = tCur + vec2(
          abs(rd.x) < 1e-6 ? 1e9 : (cNextBound.x - cStartXZ.x) / rd.x,
          abs(rd.z) < 1e-6 ? 1e9 : (cNextBound.y - cStartXZ.y) / rd.z
        );

        for (int i = 0; i < 160; i++) {
          if (i >= totalSteps - fineSteps || tCur >= tLimit || trans < 0.03) break;
          float tCellEnd = min(min(cTNext.x, cTNext.y), tLimit);
          float rayTopY = ro.y + rd.y * (rd.y >= 0.0 ? tCur : tCellEnd);
          if (rayTopY > maxCeilingY && rd.y >= 0.0) break;

          vec2 cellCenter = (cCell + 0.5) * coarseS;
          vec4 mask = sampleMask(cellCenter);
          float segGreen = max(mask.g, max(
            max(sampleMask(cellCenter + vec2(14.0, 0.0)).g, sampleMask(cellCenter - vec2(14.0, 0.0)).g),
            max(sampleMask(cellCenter + vec2(0.0, 14.0)).g, sampleMask(cellCenter - vec2(0.0, 14.0)).g)
          ));

          float bT = tLimit + 1.0;
          vec3 bCol = vec3(0.0);
          bool hasB = false;
          if (mask.r > 0.08) {
            hasB = findCellBuilding(cCell, coarseS, mask, ro, invRd, rd, tCur, tLimit, dither, bT, bCol);
          }
          if (segGreen > 0.08) {
            float treeEnd = hasB ? min(tCellEnd, bT) : tCellEnd;
            marchSeamlessCanopySegment(ro, rd, tCur, treeEnd, jitter01, true, accumCol, trans);
          }
          if (hasB && trans >= 0.03) {
            if (uMaskOverlay > 0.005) {
              vec4 hm = sampleMask((ro + rd * bT).xz);
              bCol = mix(bCol, vec3(hm.r * 1.3, hm.g * 0.95, hm.b * 1.1) * 0.7, uMaskOverlay * 0.65);
            }
            accumCol += applyDhakaFog(bCol, rd * bT, ro) * trans;
            trans = 0.0;
            break;
          }

          if (cTNext.x < cTNext.y) {
            tCur = cTNext.x;
            cTNext.x += cInvXZ.x;
            cCell.x += stepDir.x;
          } else {
            tCur = cTNext.y;
            cTNext.y += cInvXZ.y;
            cCell.y += stepDir.y;
          }
        }
      }
    }

    // --- Ground & water plane (only when ground is strictly in front of real 3D scene geometry!) ---
    bool hitGround = uGroundEnabled > 0.5 && rd.y < -1e-4 && tGround > 0.0 && tGround < uMaxDist && tGround < tScene - 0.05;
    if (hitGround && trans > 0.005) {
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
        float rip = sin(gp.x * 0.45 + uTime * 1.4) * cos(gp.z * 0.38 - uTime * 1.1) * 0.025;
        vec3 wn = normalize(vec3(rip, 1.0, rip * 0.8));
        vec3 rDir = reflect(rd, wn);
        vec3 skyRefl = envSkyCloud(vec3(rDir.x, max(rDir.y, 0.01), rDir.z)).rgb;
        float fresnel = pow(1.0 - max(dot(-rd, wn), 0.0), 4.0);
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

      groundCol = applyDhakaFog(groundCol, rd * tGround, ro);
      float gAlpha = 1.0 - smoothstep(uMaxDist * 0.88, uMaxDist, tGround);
      accumCol += groundCol * (trans * gAlpha);
      trans *= (1.0 - gAlpha);
    }

    float outAlpha = clamp(1.0 - trans, 0.0, 1.0);
    if (outAlpha <= 0.002) discard;
    vec3 outCol = accumCol / outAlpha;
    gl_FragColor = vec4(outCol, outAlpha);
    #include <colorspace_fragment>
  }
`

export const horizonState: HorizonParams = { ...defaultParams }

export class HorizonPass {
  readonly mesh: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>
  readonly material: T.ShaderMaterial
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
      uMaskOverlay: { value: horizonState.maskOverlay },
      uShowRing: { value: 1 },
    }

    this.material = new T.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      // Depth sorting is handled per-ray against uSceneDepth so ray-cast trees & buildings
      // can cleanly appear BOTH in front of AND behind real 3D geometry (including fuzzy leaf edges!).
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })

    const geo = new T.PlaneGeometry(2, 2)
    this.mesh = new T.Mesh(geo, this.material)
    this.mesh.name = 'horizon-raycast'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1001

    this.setMask(mask)
    this.applyParams(horizonState)

    this.unsubLive = registerLiveHandler('horizon', (p) => {
      Object.assign(horizonState, p)
      this.applyParams(horizonState)
    })
  }

  /**
   * Captures the exact depth buffer of opaque real 3D scene geometry (excluding sky & horizon pass)
   * so ray-cast buildings and fuzzy 3D trees sort accurately in front of AND behind 3D meshes.
   */
  captureSceneDepth(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera): void {
    renderer.getDrawingBufferSize(this.drawSize)
    const w = Math.max(1, Math.floor(this.drawSize.x))
    const h = Math.max(1, Math.floor(this.drawSize.y))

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

    // Hide the horizon pass itself and non-depth-writing sky/overlay objects while capturing real 3D depth.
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

  applyParams(p: HorizonParams): void {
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

  /** Syncs camera matrices, scene lighting, and fog density each frame. */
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
    this.depthTarget?.depthTexture?.dispose()
    this.depthTarget?.dispose()
    this.depthTarget = null
    this.depthOnlyMat.dispose()
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}

if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('horizon', m))
}
