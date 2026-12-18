// Glass shader preview under the game's own sun, sky values, fog and tone mapping.
//   npx vite --port 5203, then /tools/glass-preview/index.html
import * as T from 'three'
import { agxInverse } from '../../src/agx'
import { createDayNight } from '../../src/daynight'
import { atmosphere, ATMOSPHERE_GLSL, setAtmosphere } from '../../src/env/atmosphere'
import { createGlassMaterial } from '../../src/glass/material'

const canvas = document.getElementById('view') as HTMLCanvasElement
const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
renderer.setSize(innerWidth, innerHeight, false)
renderer.toneMapping = T.AgXToneMapping
const scene = new T.Scene()
const fog = (scene.fog = new T.FogExp2(0xffffff, 0.0022))
const camera = new T.PerspectiveCamera(45, innerWidth / innerHeight, 0.3, 4000)
const sun = new T.DirectionalLight(),
  ambient = new T.HemisphereLight()
scene.add(sun, ambient)

const sky = new T.Mesh(
  new T.SphereGeometry(2000, 32, 16),
  new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: atmosphere,
    vertexShader: 'varying vec3 ray; void main() { ray = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `${ATMOSPHERE_GLSL}
      varying vec3 ray;
      void main() {
        gl_FragColor = vec4(envSky(normalize(ray)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }),
)
scene.add(sky)

const ground = new T.Mesh(new T.PlaneGeometry(3000, 3000), new T.MeshStandardMaterial({ color: 0x77726a }))
ground.rotation.x = -Math.PI / 2
scene.add(ground)

const stone = new T.MeshStandardMaterial({ color: 0xd8d0bf })
function block(material: T.Material, w: number, h: number, d: number, x: number, z: number, yaw = 0) {
  const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material)
  mesh.position.set(x, h / 2, z)
  mesh.rotation.y = yaw
  scene.add(mesh)
  const cap = new T.Mesh(new T.BoxGeometry(w + 0.6, 0.7, d + 0.6), stone)
  cap.position.set(x, h + 0.35, z)
  cap.rotation.y = yaw
  scene.add(cap)
}
// An office tower with rooms, a mirror-coated one, a plain dark one and a round drum.
block(createGlassMaterial({ color: 0x4f7d8c, interior: {} }), 24, 36, 18, -18, 0, 0.35)
block(createGlassMaterial({ color: 0x8a6f4c, reflectivity: 0.35, tint: 0.8, pane: [1.2, 3.6], dirt: 0.2 }), 18, 48, 16, 16, -10, -0.45)
block(createGlassMaterial({ color: 0x2f576b, pane: [3, 4], dirt: 0.8, interior: { room: [6, 4], depth: 7 } }), 26, 14, 12, 14, 18, -0.15)
const drum = new T.Mesh(new T.CylinderGeometry(9, 9, 16, 36), createGlassMaterial({ color: 0x4a7b92, interior: {} }))
drum.position.set(-10, 8, 26)
scene.add(drum)
const pool = new T.Mesh(new T.BoxGeometry(12, 0.3, 7), createGlassMaterial({ color: 0x3d7f96, waviness: 0.6 }))
pool.position.set(3, 0.15, 36)
scene.add(pool)

const day = createDayNight(12, 0)
function set({ hour, eye, at }: { hour: number; eye: number[]; at: number[] }) {
  day.set(hour, 0)
  const s = day.state
  sun.color.copy(s.sunColour)
  sun.intensity = s.sunPower
  sun.position.copy(s.light)
  ambient.color.copy(s.sky)
  ambient.groundColor.copy(s.ground)
  ambient.intensity = s.ambient
  renderer.toneMappingExposure = s.exposure
  setAtmosphere(s, s.exposure)
  agxInverse(s.fog, s.exposure, fog.color)
  fog.density = 0.0022 * s.density
  camera.position.fromArray(eye)
  camera.lookAt(at[0], at[1], at[2])
  renderer.render(scene, camera)
}
set({ hour: 12, eye: [20, 12, 90], at: [0, 16, 0] })
Object.assign(window, { glass: { set, ready: true } })
