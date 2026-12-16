import { createProbes, type Rig } from './probes'
import * as T from 'three'
import { WebGLRenderer } from 'three'

// Sampling the existing panorama directly avoids baking six 2048px faces on
// first use. Recenter the background in the vertex shader for every camera.
function directSky(scene: T.Scene) {
  const panorama = scene.background
  if (!panorama || !('isTexture' in panorama) || panorama.mapping !== T.EquirectangularReflectionMapping)
    return
  const material = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: {
      panorama: { value: panorama },
      rotation: {
        value: new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationY(-scene.backgroundRotation.y)),
      },
    },
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * ray, 1.0);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: `
      #include <common>
      varying vec3 ray;
      uniform mat3 rotation;
      uniform sampler2D panorama;
      void main() {
        gl_FragColor = texture2D(panorama, equirectUv(rotation * normalize(ray)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const sky = new T.Mesh(new T.BoxGeometry(2, 2, 2), material)
  sky.frustumCulled = false
  sky.renderOrder = 1000
  sky.layers.enable(7)
  scene.background = null
  scene.add(sky)
}

// Plain HTTP pages on a LAN generally cannot request a WebGPU adapter.
// The native WebGL renderer shares shader programs across the instanced
// meshes and avoids generating node shaders for every material variation.
export function createLegacy(scene: T.Scene, rig: Rig) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
  renderer.toneMapping = T.AgXToneMapping
  const probes = createProbes(renderer, scene, renderer.shadowMap, rig)
  const uniforms = {
    front: { value: probes.exterior[0].texture },
    middle: { value: probes.exterior[1].texture },
    probe0: { value: new T.Vector3() },
    probe1: { value: new T.Vector3() },
    axis: { value: new T.Vector3(0, 0, 1) },
    onboard: { value: false },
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
      uniform samplerCube front, middle;
      uniform vec3 probe0, probe1, axis;
      uniform bool onboard;
      // The interior maps were baked looking down the car, the exterior ones along world axes.
      vec3 carSpace(vec3 v) {
        return vec3(dot(v, vec3(axis.z, 0.0, -axis.x)), v.y, dot(v, axis));
      }
      vec3 parallax(vec3 ray, vec3 probe) {
        vec3 offset = surfacePosition - probe;
        float along = dot(offset, axis);
        offset += axis * (clamp(along, -13.0, 13.0) - along);
        if (!onboard) return ray + offset * 0.028;
        vec3 corrected = carSpace(ray) + carSpace(offset) * 0.028;
        // Three's file cubemaps flip X relative to WebGL render targets.
        corrected.x *= -1.0;
        return corrected;
      }
      void main() {
        vec3 normalDir = normalize(surfaceNormal);
        vec3 incident = normalize(surfacePosition - cameraPosition);
        vec3 ray = reflect(incident, normalDir);
        float relative = dot(surfacePosition - probe0, axis) + (onboard ? 1.45 : 0.0);
        float weight = onboard ? (relative - 1.0) / 4.0 : (relative - 3.0) / 33.0;
        vec3 east = textureCube(front, parallax(ray, probe0)).rgb;
        vec3 west = textureCube(middle, parallax(ray, probe1)).rgb;
        vec3 env = mix(east, west, clamp(weight, 0.0, 1.0));
        float grazing = pow(max(0.0, 1.0 - abs(dot(normalDir, incident))), 3.0);
        float alpha = onboard ? 0.083 + grazing * 0.17 : 0.666 + grazing * 0.31;
        vec3 color = mix(vec3(0.008, 0.024, 0.043), env * vec3(0.57, 0.78, 1.0), 0.56 + 0.4 * grazing);
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  glass.forceSinglePass = true
  glass.name = 'Laminated reflective safety glass'
  function prepareExterior(p: number) {
    directSky(scene)
    probes.prepareExterior(p)
  }
  function update(p: number, inside: boolean, low: boolean, freeze = false) {
    probes.aim(inside, uniforms.probe0.value, uniforms.probe1.value, uniforms.axis.value)
    uniforms.onboard.value = inside
    const pair = inside ? probes.interior : probes.exterior
    uniforms.front.value = pair[0].texture
    uniforms.middle.value = pair[1].texture
    probes.advance(p, low, freeze)
  }
  return { renderer, glass, update, prepareExterior, loadInterior: probes.loadInterior }
}
