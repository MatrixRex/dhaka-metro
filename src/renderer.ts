import { createProbes, type Rig } from './probes'
import { TRAIN_ENV_GLSL, trainEnvUniforms } from './reflections/shared'
import * as T from 'three'
import { WebGLRenderer } from 'three'

// The native WebGL renderer shares shader programs across the instanced meshes.
export function createRenderer(scene: T.Scene, rig: Rig) {
  // The scene is antialiased in its own buffer (post.ts), so the canvas needs no samples.
  const renderer = new WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' })
  const probes = createProbes(renderer, scene, renderer.shadowMap, rig)
  const uniforms = {
    ...trainEnvUniforms,
    front: { value: probes.interior[0].texture },
    middle: { value: probes.interior[1].texture },
    probe0: { value: new T.Vector3() },
    probe1: { value: new T.Vector3() },
    axis: { value: new T.Vector3(0, 0, 1) },
    onboard: { value: false },
    frontNight: { value: probes.interiorNight[0].texture as T.CubeTexture },
    middleNight: { value: probes.interiorNight[1].texture as T.CubeTexture },
    night: { value: 0 },
    cabin: { value: 0 },
  }
  const glass = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `
      varying vec3 surfacePosition, surfaceNormal;
      void main() {
        mat4 model = modelMatrix;
        #ifdef USE_INSTANCING
          model = modelMatrix * instanceMatrix;
        #endif
        vec4 world = model * vec4(position, 1.0);
        surfacePosition = world.xyz;
        surfaceNormal = mat3(model) * normal;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      varying vec3 surfacePosition, surfaceNormal;
      uniform samplerCube front, middle, frontNight, middleNight;
      uniform float night, cabin, uReflGlassReflectivity;
      uniform vec3 probe0, probe1, axis;
      uniform bool onboard;
      ${TRAIN_ENV_GLSL}
      // The interior maps were baked looking down the car.
      vec3 carSpace(vec3 v) {
        return vec3(dot(v, vec3(axis.z, 0.0, -axis.x)), v.y, dot(v, axis));
      }
      vec3 interiorParallax(vec3 ray, vec3 probe) {
        vec3 offset = surfacePosition - probe;
        float along = dot(offset, axis);
        offset += axis * (clamp(along, -13.0, 13.0) - along);
        vec3 corrected = carSpace(ray) + carSpace(offset) * 0.028;
        // Three's file cubemaps flip X relative to WebGL render targets.
        corrected.x *= -1.0;
        return corrected;
      }
      void main() {
        vec3 normalDir = normalize(surfaceNormal);
        vec3 incident = normalize(surfacePosition - cameraPosition);
        vec3 ray = reflect(incident, normalDir);
        vec3 env;
        if (onboard) {
          float relative = dot(surfacePosition - probe0, axis) + 1.45;
          float weight = clamp((relative - 1.0) / 4.0, 0.0, 1.0);
          vec3 east = textureCube(front, interiorParallax(ray, probe0)).rgb;
          vec3 west = textureCube(middle, interiorParallax(ray, probe1)).rgb;
          env = mix(east, west, weight);
          if (night > 0.0) {
            vec3 lamplit = mix(
              textureCube(frontNight, interiorParallax(ray, probe0)).rgb,
              textureCube(middleNight, interiorParallax(ray, probe1)).rgb,
              weight);
            env = mix(env, lamplit, night);
          }
          // The forward laminated pane has an anti-reflective inner surface. Suppress
          // the baked rear breaker panel image, especially against the night sky.
          if (relative < 0.35) env *= mix(0.34, 0.025, night);
        } else if (uReflEnabled > 0.5) {
          env = sampleTrainEnv(surfacePosition, ray, 0.0) * uReflGlassReflectivity;
        } else {
          env = vec3(0.0);
        }
        float grazing = pow(max(0.0, 1.0 - abs(dot(normalDir, incident))), 3.0);
        // After dark a lit cabin mirrors itself in the glass, and shows through it from outside.
        float alpha = onboard ? mix(0.083, 0.3, night) + grazing * 0.17 : mix(0.62, 0.34, cabin) + grazing * 0.34;
        vec3 color = mix(vec3(0.008, 0.024, 0.043), env * vec3(0.66, 0.84, 1.0), 0.58 + 0.4 * grazing);
        // The strengths were set for glass blended on screen. Blended in linear light, the
        // same figures turn a faint reflection over a dark view into a milky pane.
        float dim = 1.0 - smoothstep(0.02, 0.35, dot(color, vec3(0.2126, 0.7152, 0.0722)));
        alpha = mix(alpha, pow(alpha, 1.5), dim);
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  glass.forceSinglePass = true
  glass.name = 'Laminated reflective safety glass'
  /** How lit the cabins are, from 0 by day to 1 at night. */
  function setNight(level: number) {
    uniforms.night.value = uniforms.cabin.value = level
  }
  function update(p: number, inside: boolean, low: boolean, freeze = false) {
    uniforms.onboard.value = inside
    // Always advance exterior dynamic cubemap when visible outside (and sync parallax uniforms).
    probes.advance(p, low, freeze || inside)
    probes.aim(inside, uniforms.probe0.value, uniforms.probe1.value, uniforms.axis.value)
    if (inside) {
      uniforms.front.value = probes.interior[0].texture
      uniforms.middle.value = probes.interior[1].texture
      uniforms.frontNight.value = probes.interiorNight[0].texture
      uniforms.middleNight.value = probes.interiorNight[1].texture
    }
  }
  const { prepareExterior, loadInterior, invalidate, setQuality, dispose } = probes
  return { renderer, glass, update, setNight, prepareExterior, loadInterior, invalidate, setQuality, dispose }
}
