// The sky: the photographed panorama by day, a drawn one from dusk to dawn, and the
// environment light taken from whichever is showing.
import * as T from 'three'
import { setEnvironment } from './nightlight'
import { AGX_GLSL } from './agx'

// Where the sun sits in the panorama, as an azimuth of atan2(z, x).
const BAKED_AZIMUTH = (0.6 - 0.5) * 2 * Math.PI

export type SkyState = {
  elevation: number
  sun: T.Vector3
  moon: T.Vector3
  sunColour: T.Color
  zenith: T.Color
  horizon: T.Color
  ground: T.Color
  fog: T.Color
  glow: number
  panorama: number
  stars: number
}

export function createSky(renderer: T.WebGLRenderer, scene: T.Scene) {
  // Sampling the panorama directly avoids baking six 2048px faces on first use.
  const panorama = scene.background as T.Texture
  const uniforms = {
    panorama: { value: panorama },
    rotation: { value: new T.Vector2(1, 0) },
    sunDir: { value: new T.Vector3(0, 1, 0) },
    moonDir: { value: new T.Vector3(0, -1, 0) },
    sunColor: { value: new T.Color() },
    zenith: { value: new T.Color() },
    horizon: { value: new T.Color() },
    ground: { value: new T.Color() },
    haze: { value: new T.Color() },
    glow: { value: 0 },
    disc: { value: 0 },
    moonlight: { value: 0 },
    panoWeight: { value: 1 },
    stars: { value: 0 },
    /** 1 for the sky on screen, 0 while the environment light is taken from it. */
    screen: { value: 1 },
  }
  const material = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        // Recentred on every camera.
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * ray, 1.0);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: `
      #include <common>
      varying vec3 ray;
      uniform sampler2D panorama;
      uniform vec2 rotation;
      uniform vec3 sunDir, moonDir, sunColor, zenith, horizon, ground, haze;
      uniform float glow, disc, moonlight, panoWeight, stars, screen;
      ${AGX_GLSL}
      uniform float toneMappingExposure;
      float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      void main() {
        vec3 dir = normalize(ray);
        vec3 turned = vec3(rotation.x * dir.x - rotation.y * dir.z, dir.y, rotation.y * dir.x + rotation.x * dir.z);
        vec3 photo = texture2D(panorama, equirectUv(turned)).rgb;
        // By day the photograph is all there is to show, and tone mapping it is the whole job.
        if (panoWeight >= 1.0 && glow <= 0.0) {
          gl_FragColor = vec4(photo, 1.0);
          #include <colorspace_fragment>
          return;
        }
        // Otherwise it is mixed as it looks on screen, and turned back into light at the end.
        if (screen > 0.5) photo = agxForward(photo * toneMappingExposure);
        // The photograph was taken with the sun high; warm it as the sun gets low.
        photo *= mix(vec3(1.0), vec3(1.1, 0.93, 0.76), glow * (0.45 + 0.55 * (1.0 - smoothstep(0.0, 0.5, dir.y))));

        if (panoWeight >= 1.0) {
          gl_FragColor = vec4(screen > 0.5 ? agxInverse(photo) / toneMappingExposure : photo, 1.0);
          #include <colorspace_fragment>
          return;
        }

        // The drawn sky is given in the colours it should show, so it is not tone mapped.
        float up = max(dir.y, 0.0);
        float towards = dot(normalize(dir.xz + 1e-5), normalize(sunDir.xz + 1e-5)) * 0.5 + 0.5;
        // At dawn and dusk the warm band hugs the side the sun is on.
        vec3 low = mix(horizon, mix(horizon, zenith, 0.55), glow * (1.0 - towards * towards));
        vec3 color = mix(low, zenith, pow(up, 0.5));
        float facing = max(dot(dir, sunDir), 0.0);
        color += sunColor * glow * (pow(facing, 6.0) * 0.22 + pow(facing, 64.0) * 0.35) * (1.0 - smoothstep(0.0, 0.5, up));
        color += sunColor * disc * (smoothstep(0.99983, 0.99991, facing) * 1.6 + pow(facing, 900.0) * 0.3);

        float moon = max(dot(dir, moonDir), 0.0);
        float face = smoothstep(0.99978, 0.99987, moon);
        float maria = 0.84 + 0.16 * hash3(floor((dir - moonDir) * 260.0));
        color += moonlight * (face * maria * vec3(0.82, 0.86, 0.92) + pow(moon, 500.0) * vec3(0.06, 0.08, 0.12));

        vec3 grid = dir * 240.0;
        vec3 cell = floor(grid);
        float pick = hash3(cell);
        float spark = step(0.992, pick) * smoothstep(0.34, 0.08, length(fract(grid) - 0.5));
        color += stars * spark * (0.35 + 1.3 * hash3(cell + 7.0)) * smoothstep(0.02, 0.3, dir.y) * (1.0 - face);

        // The fog is what the far city fades into, so the horizon must meet it.
        color = mix(color, haze, 1.0 - smoothstep(0.0, 0.09, dir.y));
        color = mix(color, ground, smoothstep(0.0, -0.12, dir.y));

        color = mix(color, photo, panoWeight);
        if (screen > 0.5) {
          color = agxInverse(color) / toneMappingExposure;
          // The disc and the moon are far brighter than white, so that they glow.
          color += sunColor * disc * smoothstep(0.99983, 0.99991, facing) * 8.0 * (1.0 - panoWeight);
          color += moonlight * face * vec3(0.5, 0.55, 0.65) * (1.0 - panoWeight);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  })
  const box = new T.BoxGeometry(2, 2, 2)
  const sky = new T.Mesh(box, material)
  sky.frustumCulled = false
  sky.renderOrder = 1000
  sky.layers.enable(7)
  scene.background = null
  scene.add(sky)

  // The environment is the sky alone, filtered for rough surfaces. Its texture is never
  // replaced, so no material is ever rebuilt.
  const around = new T.Scene()
  const copy = new T.Mesh(box, material)
  copy.frustumCulled = false
  around.add(copy)
  const cube = new T.CubeCamera(0.1, 10, new T.WebGLCubeRenderTarget(128, { type: T.HalfFloatType }))
  const pmrem = new T.PMREMGenerator(renderer)
  let environment: T.WebGLRenderTarget | undefined

  function refresh() {
    uniforms.screen.value = 0
    cube.update(renderer, around)
    uniforms.screen.value = 1
    environment = pmrem.fromCubemap(cube.renderTarget.texture, environment)
    setEnvironment(environment.texture)
    renderer.setRenderTarget(null)
  }

  function set(state: SkyState) {
    const u = uniforms
    const turn = BAKED_AZIMUTH - Math.atan2(state.sun.z, state.sun.x)
    u.rotation.value.set(Math.cos(turn), Math.sin(turn))
    u.sunDir.value.copy(state.sun)
    u.moonDir.value.copy(state.moon)
    u.sunColor.value.copy(state.sunColour)
    u.zenith.value.copy(state.zenith)
    u.horizon.value.copy(state.horizon)
    u.ground.value.copy(state.ground).multiplyScalar(Math.min(1, state.fog.g * 1.6))
    u.haze.value.copy(state.fog)
    u.glow.value = state.glow
    // The panorama has its own sun; the drawn one takes over as it fades.
    u.disc.value = (1 - state.panorama) * T.MathUtils.smoothstep(state.elevation, -1.5, 0.5)
    u.moonlight.value = T.MathUtils.smoothstep(-state.elevation, -1, 7)
    u.panoWeight.value = state.panorama
    u.stars.value = state.stars
  }

  return { set, refresh }
}
