import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { bevelGeometry } from './train-bevel'

// Road grime, chipped paint and cast grain, sampled from position so no part needs UVs.
// `instanced` adds the instance transform, for parts posed within their own car.
export function wear<M extends T.MeshStandardMaterial>(material: M, instanced = true): M {
  const previous = material.onBeforeCompile
  const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey')
  const key = own ? material.customProgramCacheKey() : previous.toString()
  material.customProgramCacheKey = () => key + '|wear' + +instanced
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer)
    shader.vertexShader =
      'varying vec3 vWear;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      {
        vec4 wp = vec4(transformed, 1.0);
        #if defined(USE_INSTANCING) && ${+instanced} == 1
          wp = instanceMatrix * wp;
        #endif
        vWear = wp.xyz;
      }`,
      )
    shader.fragmentShader = `varying vec3 vWear;
      float wearNoise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        #define H(o) fract(sin(dot(i + o, vec3(12.9898, 78.233, 37.719))) * 43758.5453)
        return mix(mix(mix(H(vec3(0,0,0)), H(vec3(1,0,0)), f.x), mix(H(vec3(0,1,0)), H(vec3(1,1,0)), f.x), f.y),
                   mix(mix(H(vec3(0,0,1)), H(vec3(1,0,1)), f.x), mix(H(vec3(0,1,1)), H(vec3(1,1,1)), f.x), f.y), f.z);
        #undef H
      }
    ${shader.fragmentShader}`
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      float wearNear = 1.0 - smoothstep(0.004, 0.022, length(fwidth(vWear)));
      float mid = wearNoise(vWear * 23.0), fine = mix(0.5, wearNoise(vWear * 140.0), wearNear);
      float grime = smoothstep(0.42, 0.78, wearNoise(vWear * vec3(7.0, 3.0, 7.0)) * 0.65 + mid * 0.35);
      float chip = smoothstep(0.76, 0.86, wearNoise(vWear * 61.0)) * wearNear;
      diffuseColor.rgb *= 0.8 + 0.27 * mid + 0.13 * fine;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.048, 0.028), grime * 0.6);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45, 0.43, 0.4), chip * 0.2);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + 0.3 * grime - 0.24 * chip + 0.35 * (fine - 0.5), 0.14, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
      {
        float h = (wearNoise(vWear * 190.0) * 0.6 + wearNoise(vWear * 55.0)) * 0.0018 * wearNear;
        vec3 dp1 = dFdx(-vViewPosition), dp2 = dFdy(-vViewPosition);
        vec3 r1 = cross(dp2, normal), r2 = cross(normal, dp1);
        float det = dot(dp1, r1);
        normal = normalize(abs(det) * normal - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
      }`,
      )
  }
  return material
}

/** A rigid lower boom, forked upper bow and parallel control linkage. The
 * moving knuckle is the forward intersection of the two link circles. */
export function pantograph() {
  const group = new T.Group()
  const material = wear(new T.MeshStandardMaterial({ metalness: 0.45, roughness: 0.46 }))
  const links = [24, 16, 10].map((n) => new T.CylinderGeometry(1, 1, 1, n))
  const rounds = [12, 8, 6].map((n) => new T.SphereGeometry(1, n, n >> 1))
  const blocks = [2, 1, 1].map((n) => new RoundedBoxGeometry(1, 1, 1, n, 0.16))
  const instanced = (name: string, geometry: T.BufferGeometry, count: number) => {
    const mesh = new T.InstancedMesh(geometry, material, count)
    mesh.name = name
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  const tubes = instanced('Collector links', links[0], 256)
  const balls = instanced('Collector joints', rounds[0], 96)
  const plates = instanced('Collector brackets', blocks[0], 32)
  const carbon = new T.InstancedMesh(
    // The only collector part with the fake bevel: the links and blocks are scaled per axis.
    bevelGeometry(new T.BoxGeometry(1.54, 0.034, 0.056), 'Carbon contact pair'),
    wear(new T.MeshStandardMaterial({ color: 0x2b2724, roughness: 0.66 })),
    2,
  )
  carbon.name = 'Carbon contact pair'
  const m = new T.Matrix4()
  for (const i of [0, 1]) carbon.setMatrixAt(i, m.makeTranslation(0, 0, i ? 0.109 : -0.109))
  group.add(carbon, tubes, balls, plates)
  const up = new T.Vector3(0, 1, 0),
    dir = new T.Vector3(),
    q = new T.Quaternion(),
    tint = new T.Color()
  const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
  let count = 0,
    joints = 0,
    brackets = 0,
    level = 0,
    lastY = 0,
    lastX = 0,
    wireX = 0
  const dark = 0x49464a,
    alloy = 0xaba9a1,
    paint = 0x737471
  function tube(a: T.Vector3, b: T.Vector3, r: number, c = paint) {
    dir.subVectors(b, a)
    const length = dir.length()
    q.setFromUnitVectors(up, dir.normalize())
    m.compose(dir.lerpVectors(a, b, 0.5), q, v(r, length + r * 0.32, r))
    tubes.setMatrixAt(count, m)
    tubes.setColorAt(count++, tint.setHex(c))
  }
  function ball(p: T.Vector3, r: number, c = paint) {
    m.compose(p, q.identity(), v(r, r, r))
    balls.setMatrixAt(joints, m)
    balls.setColorAt(joints++, tint.setHex(c))
  }
  // A flat cast or pressed part running from a to b. Its width stays across the car.
  function plate(a: T.Vector3, b: T.Vector3, width: number, thick: number, c = paint) {
    dir.subVectors(b, a)
    const length = dir.length()
    q.setFromUnitVectors(up, dir.normalize())
    m.compose(dir.lerpVectors(a, b, 0.5), q, v(width, length + Math.min(width, thick) * 0.5, thick))
    plates.setMatrixAt(brackets, m)
    plates.setColorAt(brackets++, tint.setHex(c))
  }
  // Welded collar or clamp band round a tube.
  function collar(a: T.Vector3, b: T.Vector3, t: number, r: number, c = dark) {
    const half = 0.014 / a.distanceTo(b)
    tube(a.clone().lerp(b, t - half), a.clone().lerp(b, t + half), r, c)
  }
  // Bolted bearing cap on the outer end of a cross shaft.
  function cap(x: number, y: number, z: number, side: number, r: number) {
    tube(v(x, y, z), v(x + side * 0.012, y, z), r * 0.78, alloy)
    ball(v(x + side * 0.012, y, z), r * 0.26, dark)
    if (level) return
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3
      const by = y + Math.sin(a) * r * 0.55,
        bz = z + Math.cos(a) * r * 0.55
      tube(v(x, by, bz), v(x + side * 0.022, by, bz), r * 0.11, dark)
    }
  }
  function pose(height: number, stagger: number) {
    const shift = stagger - T.MathUtils.clamp(stagger, -0.72, 0.72)
    if (height === lastY && shift === lastX) return
    wireX = stagger
    lastY = height
    lastX = shift
    count = joints = brackets = 0
    const y = height - 0.148,
      z = 10.19,
      by = 4.099,
      bz = 10.934
    const dz = z - bz,
      dy = y - by,
      d = Math.hypot(dz, dy)
    const along = (2.09 ** 2 - 1.43 ** 2 + d * d) / (2 * d)
    const across = Math.sqrt(Math.max(0, 2.09 ** 2 - along ** 2))
    const ez = bz + (dz * along - dy * across) / d,
      ey = by + (dy * along + dz * across) / d
    const base = v(0, by, bz),
      elbow = v(0, ey, ez)
    tube(base, elbow, 0.073, paint)
    tube(v(-0.539, by, bz), v(0.539, by, bz), 0.073, dark)
    tube(v(-0.323, ey, ez), v(0.323, ey, ez), 0.061, dark)
    tube(v(shift - 0.502, y, z), v(shift + 0.502, y, z), 0.044, paint)
    for (const side of [-1, 1]) {
      const x = side * 0.262,
        u = shift + side * 0.365
      tube(v(x, ey, ez), v(u, y, z), 0.032, alloy)
      const rail = z + side * 0.109
      tube(v(shift - 0.785, height - 0.056, rail), v(shift + 0.785, height - 0.056, rail), 0.026, alloy)
      tube(v(u, y, z - 0.127), v(u, y, z + 0.127), 0.03, dark)
      for (const sign of [-1, 1]) {
        const a = shift + sign * 0.753
        tube(v(shift + sign * 0.365, y, rail), v(shift + sign * 0.365, height - 0.05, rail), 0.025, paint)
        tube(
          v(a, height - 0.059, rail),
          v(a + sign * 0.132, height - 0.088, rail * 0.5 + z * 0.5),
          0.019,
          alloy,
        )
        tube(
          v(a + sign * 0.132, height - 0.088, rail * 0.5 + z * 0.5),
          v(a + sign * 0.225, height - 0.219, z),
          0.018,
          alloy,
        )
        ball(v(a + sign * 0.132, height - 0.088, rail * 0.5 + z * 0.5), 0.02, alloy)
        ball(v(shift + sign * 0.785, height - 0.056, rail), 0.028, alloy)
        // Strip carriers and the spring seats under them.
        plate(v(shift + sign * 0.365, height - 0.062, rail), v(shift + sign * 0.365, height - 0.036, rail), 0.07, 0.05)
        collar(v(shift + sign * 0.365, y, rail), v(shift + sign * 0.365, height - 0.05, rail), 0.34, 0.038)
      }
      ball(v(u, y, z), 0.05, dark)
      if (level === 2) continue
      cap(x * 1.39, ey, ez, side, 0.07)
      cap(side * 0.546, by, bz, side, 0.11)
      // Bearing blocks seated on the cross member, and the spring cranks.
      plate(v(side * 0.475, 4.05, bz), v(side * 0.475, by + 0.035, bz), 0.075, 0.17)
      plate(v(side * 0.244, by, bz), v(side * 0.244, 4.09, 10.656), 0.04, 0.085, dark)
      ball(v(side * 0.244, 4.09, 10.656), 0.043, alloy)
      tube(v(side * 0.21, by, bz), v(side * 0.278, by, bz), 0.098, paint)
      plate(v(u, y, z), v(u, y + 0.062, z), 0.03, 0.055, dark)
      ball(v(x, ey + 0.108, ez + 0.077), 0.033, dark)
      ball(v(u, y + 0.05, z), 0.022, alloy)
      collar(v(x, ey, ez), v(u, y, z), 0.1, 0.046)
      collar(v(x, ey, ez), v(u, y, z), 0.9, 0.044)
      tube(v(x * 0.8, ey, ez), v(x * 1.23, ey, ez), 0.096, paint)
      tube(v(x * 1.19, ey, ez), v(x * 1.39, ey, ez), 0.05, alloy)
      tube(v(side * 0.41, by, bz), v(side * 0.546, by, bz), 0.112, paint)
      tube(v(u - 0.052, y, z), v(u + 0.052, y, z), 0.063, dark)
      tube(v(x, ey, ez), v(x, ey + 0.108, ez + 0.077), 0.031, paint)
      tube(v(x, ey + 0.108, ez + 0.077), v(u, y + 0.05, z), 0.014, dark)
      if (!level) {
        tube(v(x, ey, ez), v(0, by, bz).lerp(elbow, 0.76), 0.025, paint)
        tube(v(side * 0.241, 4.089, 10.575), v(side * 0.229, by + 0.123, bz - 0.34), 0.046, alloy)
        tube(v(side * 0.229, by + 0.123, bz - 0.34), v(0, by + 0.036, bz - 0.318), 0.033, dark)
      }
    }
    if (level !== 2) {
      // Boss and gussets where the boom meets the elbow shaft.
      tube(v(-0.1, ey, ez), v(0.1, ey, ez), 0.092, paint)
      plate(elbow, elbow.clone().lerp(base, 0.17), 0.16, 0.085)
      plate(base, base.clone().lerp(elbow, 0.14), 0.2, 0.1)
      collar(base, elbow, 0.2, 0.088)
      collar(base, elbow, 0.78, 0.085)
      ball(v(0.412, 4.111, 10.64), 0.038, dark)
      ball(v(0.269, ey + 0.108, ez + 0.077), 0.026, paint)
      ball(v(-0.269, ey + 0.108, ez + 0.077), 0.026, paint)
      tube(v(0.263, ey + 0.108, ez + 0.077), v(0.412, 4.111, 10.64), 0.019, alloy)
      tube(v(0.412, 4.111, 10.64), v(0.429, by, bz), 0.038, paint)
      tube(v(-0.269, ey + 0.108, ez + 0.077), v(0.269, ey + 0.108, ez + 0.077), 0.022, paint)
      if (!level) {
        // Flexible copper shunt crossing the hinge and following the upper arm.
        const cable = [
          v(0.46, by, bz),
          v(0.12, by + 0.076, bz - 0.19),
          v(0.109, ey + 0.064, ez + 0.227),
          v(0.112, ey + 0.095, ez - 0.084),
          v(0.194, ey + 0.168, ez - 0.102),
          v(0.292, ey + 0.154, ez + 0.07),
          v(shift + 0.369, y + 0.014, z),
        ]
        for (let i = 1; i < cable.length; i++) {
          tube(cable[i - 1], cable[i], 0.016, 0x955f43)
          ball(cable[i], 0.0172, 0x955f43)
        }
        ball(cable[0], 0.03, alloy)
        ball(cable[cable.length - 1], 0.024, alloy)
      }
    }
    carbon.position.set(shift, height - 0.017, z)
    tubes.count = count
    balls.count = joints
    plates.count = brackets
    for (const mesh of [tubes, balls, plates]) {
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor!.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }
  pose(5.25, 0)
  return {
    group,
    pose,
    carbon,
    select(lod: number) {
      if (lod === level) return
      level = lod
      tubes.geometry = links[level]
      balls.geometry = rounds[level]
      plates.geometry = blocks[level]
      const h = lastY
      lastY = 0
      pose(h, wireX)
    },
    dispose() {
      for (const mesh of [tubes, balls, plates, carbon]) mesh.dispose()
      for (const g of [...links, ...rounds, ...blocks]) g.dispose()
      carbon.geometry.dispose()
      carbon.material.dispose()
      material.dispose()
    },
  }
}
