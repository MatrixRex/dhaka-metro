// Light that is only painted: instanced patches added onto the street, for the pools under the
// street lamps and the beams and tail lamps of the road traffic.
import * as T from 'three'

export const POOL = 0,
  BEAM = 1,
  TAIL = 2

/** A flat quad on the ground: x across from -0.5 to 0.5, z along from 0 to 1. */
function quad() {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 0, 1, -0.5, 0, 1], 3))
  g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  g.setIndex([0, 2, 1, 0, 3, 2])
  return g
}

function material(shape: number, level: { value: number }) {
  return new T.ShaderMaterial({
    fog: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -16,
    // Added to the colour; the alpha is left alone, as above 1 it marks the train.
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.fog), level, shape: { value: shape } },
    vertexShader: `
      attribute vec3 tint;
      varying vec3 vTint;
      varying vec2 vAt;
      #include <fog_pars_vertex>
      void main() {
        vTint = tint;
        vAt = uv;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float level, shape;
      varying vec3 vTint;
      varying vec2 vAt;
      #include <fog_pars_fragment>
      float spot(vec2 p) {
        float r = max(0.0, 1.0 - dot(p, p));
        return r * r;
      }
      void main() {
        vec2 p = vAt * 2.0 - 1.0;
        float light;
        if (shape < 0.5) {
          // Brighter under the lamp, with a long faint skirt.
          light = 0.65 * spot(p) + 0.35 * spot(p * 1.8);
        } else if (shape < 1.5) {
          // Widens away from the vehicle, brightest a few metres out; two lobes for two lamps.
          float wide = mix(0.45, 1.0, smoothstep(0.0, 0.75, vAt.y));
          float across = p.x / wide;
          float lobes = max(0.0, 1.0 - across * across) * (0.8 + 0.2 * smoothstep(0.0, 0.45, abs(across)));
          light = lobes * smoothstep(0.0, 0.16, vAt.y) * (1.0 - smoothstep(0.2, 1.0, vAt.y));
        } else light = spot(p);
        // Fog takes light away; mixing towards its colour would add it instead.
        #ifdef FOG_EXP2
          light *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
        #endif
        gl_FragColor = vec4(vTint * light * level, 1.0);
      }`,
  })
}

/** Up to `capacity` patches of one shape, all scaled by `level`. */
export function createPatches(shape: number, capacity: number, level: { value: number }) {
  const geometry = quad()
  const tint = new T.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
  geometry.setAttribute('tint', tint)
  const mesh = new T.InstancedMesh(geometry, material(shape, level), capacity)
  // Over the roads and the shade under the viaduct.
  mesh.renderOrder = 2
  mesh.matrixAutoUpdate = false
  const matrix = new T.Matrix4()
  /** Lays patch i: centre of its near edge, heading, and size across and along. */
  function lay(i: number, x: number, y: number, z: number, heading: number, wide: number, long: number) {
    const c = Math.cos(heading),
      s = Math.sin(heading)
    matrix.set(c * wide, 0, s * long, x, 0, 1, 0, y, -s * wide, 0, c * long, z, 0, 0, 0, 1)
    mesh.setMatrixAt(i, matrix)
  }
  return { mesh, tint, lay }
}
