// The sky: env/atmosphere.ts's gradient and clouds, with the sun, moon and stars drawn over
// them, and the environment light taken from the same.
import * as T from 'three'
import { setEnvironment } from './nightlight'
import { ATMOSPHERE_GLSL, atmosphere } from './env/atmosphere'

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
  stars: number
}

export function createSky(renderer: T.WebGLRenderer, scene: T.Scene) {
  const uniforms = {
    ...atmosphere,
    disc: { value: 0 },
    moonlight: { value: 0 },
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
      varying vec3 ray;
      uniform float disc, moonlight, stars, screen;
      ${ATMOSPHERE_GLSL}
      float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      void main() {
        vec3 dir = normalize(ray);
        // The environment light has ground below; on screen what is under the horizon is only
        // seen past the far plane, where it must match the fog.
        vec4 sky = envSkyCloud(screen > 0.5 ? vec3(dir.x, max(dir.y, 0.0), dir.z) : dir);
        float px = max(length(fwidth(dir)), 1e-4);
        vec3 color = sky.rgb;
        if (screen > 0.5) color = skyLand(color, dir, px, vec3(cameraPosition.x + uOrigin.x,
          cameraPosition.y + 14.0, cameraPosition.z + uOrigin.z), uCityLights);
        color = skyCity(color, dir, screen > 0.5 ? px : 0.012, uCityLights);
        if (screen > 0.5) {
          float above = smoothstep(-0.008, 0.006, dir.y);
          float clear = 1.0 - sky.a;
          // The disc and the moon are far brighter than white, so that they glow.
          float facing = max(dot(dir, uSunDir), 0.0);
          color += uSunColor * disc * above * (smoothstep(0.99983, 0.99991, facing) * 9.0 * (1.0 - 0.85 * sky.a)
            + pow(facing, 900.0) * 0.35);

          float moon = max(dot(dir, uMoonDir), 0.0);
          float face = smoothstep(0.99978, 0.99987, moon) * above;
          float maria = 0.84 + 0.16 * hash3(floor((dir - uMoonDir) * 260.0));
          color += moonlight * (face * maria * vec3(0.9, 0.98, 1.15) * (1.0 - 0.8 * sky.a)
            + pow(moon, 500.0) * above * vec3(0.012, 0.018, 0.034));

          vec3 grid = dir * 240.0;
          vec3 cell = floor(grid);
          float spark = step(0.992, hash3(cell)) * smoothstep(0.34, 0.08, length(fract(grid) - 0.5));
          color += stars * spark * (0.12 + 0.7 * hash3(cell + 7.0)) * smoothstep(0.02, 0.3, dir.y)
            * clear * clear * (1.0 - face);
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

  /** The colours and directions come from the atmosphere; only what the dome adds is set here. */
  function set(state: SkyState) {
    uniforms.disc.value = T.MathUtils.smoothstep(state.elevation, -1.5, 0.5)
    uniforms.moonlight.value = T.MathUtils.smoothstep(-state.elevation, -1, 7)
    uniforms.stars.value = state.stars
  }

  return { set, refresh }
}
