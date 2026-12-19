// Water Preview: the game's water material in a small lake, lit by the game's day-night table,
// with its cascaded shadows. Run `npx vite --port 5202` and open /tools/water-preview/.
import * as T from 'three'
import { createWaterMaterial } from '../../src/water/material'
import { buildShore } from '../../src/water/shore'
import { ATMOSPHERE_GLSL, atmosphere, setAtmosphere } from '../../src/env/atmosphere'
import { createDayNight } from '../../src/daynight'
import { createShadows } from '../../src/shadows'

const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
renderer.toneMapping = T.AgXToneMapping
renderer.setSize(innerWidth, innerHeight)
document.body.append(renderer.domElement)
const scene = new T.Scene()
const fog = (scene.fog = new T.FogExp2(0xd1deeb, 0.0022))
const camera = new T.PerspectiveCamera(46, innerWidth / innerHeight, 0.3, 2000)
const sun = new T.DirectionalLight()
const hemi = new T.HemisphereLight()
scene.add(sun, sun.target, hemi)
const shadows = createShadows(renderer, scene, sun)

const sky = new T.Mesh(
  new T.SphereGeometry(1500, 48, 24),
  new T.ShaderMaterial({
    uniforms: { ...atmosphere },
    side: T.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `${ATMOSPHERE_GLSL} varying vec3 vDir;
      void main(){ gl_FragColor = vec4(envSky(normalize(vDir)), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  }),
)
sky.renderOrder = -2
scene.add(sky)

const flat = (color: number) => new T.MeshLambertMaterial({ color, depthWrite: false })
function sheet(geometry: T.BufferGeometry, material: T.Material, order: number) {
  const mesh = new T.Mesh(geometry, material)
  mesh.renderOrder = order
  mesh.receiveShadow = true
  scene.add(mesh)
  return mesh
}
sheet(new T.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), flat(0x8a887a), 1)
// A lake with an uneven shore, 500 by 700 m.
const shore = new T.Shape()
for (let i = 0; i < 48; i++) {
  const a = (i / 48) * Math.PI * 2,
    r = 1 + 0.12 * Math.sin(a * 5) + 0.07 * Math.sin(a * 11 + 1)
  shore[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 250 * r, Math.sin(a) * 350 * r)
}
const ring = new Float32Array(shore.getPoints().flatMap((p) => [p.x, -p.y]))
const banks = buildShore([[ring]])!
const water = createWaterMaterial({ shore: banks })
sheet(
  banks.bank(7),
  new T.MeshLambertMaterial({
    vertexColors: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.SrcAlphaFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
  }),
  3.5,
)
sheet(new T.ShapeGeometry(shore).rotateX(-Math.PI / 2), water, 3)

// Things for scale and to cast shadows: piers in the water, buildings round the shore.
const concrete = new T.MeshLambertMaterial({ color: 0xaaa69c })
function box(w: number, h: number, d: number, x: number, y: number, z: number, material = concrete) {
  const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material)
  mesh.position.set(x, y, z)
  mesh.renderOrder = 4
  mesh.castShadow = mesh.receiveShadow = true
  scene.add(mesh)
}
for (let z = -60; z <= 60; z += 30) box(2, 12, 2, 14, 6, z)
box(9, 1.5, 150, 14, 12.5, 0)
const paints = [0xb9a48c, 0x9c8f86, 0xc4bcae, 0xa56f55, 0x8d9aa0].map((color) => new T.MeshLambertMaterial({ color }))
let seed = 7
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
for (let i = 0; i < 300; i++) {
  const a = random() * Math.PI * 2,
    r = 1.22 + random() * 0.6,
    h = 6 + random() ** 2 * 26
  box(10 + random() * 14, h, 10 + random() * 14, Math.cos(a) * 250 * r, h / 2, Math.sin(a) * 350 * r, paints[i % 5])
}

const day = createDayNight(15.5, 0)
const origin = new T.Vector3()
type Shot = {
  hour?: number
  eye?: number
  at?: [number, number]
  /** Where to look: a heading in radians, or towards the sun or moon. */
  yaw?: number | 'sun' | 'moon'
  pitch?: number
  fov?: number
  time?: number
  wind?: number
  /** Moves the render origin, keeping the world where it is. */
  origin?: [number, number]
}
let shot: Required<Shot>
const base: Required<Shot> = {
  hour: 15.5, eye: 14, at: [0, 280], yaw: 0, pitch: -0.08, fov: 55, time: 20, wind: 1, origin: [0, 0],
}
function set(next: Shot) {
  shot = { ...base, ...next }
  day.set(shot.hour)
  const s = day.state
  sun.color.copy(s.sunColour)
  sun.intensity = s.sunPower
  hemi.color.copy(s.sky)
  hemi.groundColor.copy(s.ground)
  hemi.intensity = s.ambient
  fog.color.copy(s.fog)
  fog.density = 0.0022 * s.density
  renderer.toneMappingExposure = s.exposure
  setAtmosphere(s, s.exposure)
  water.userData.wind.value = shot.wind
  atmosphere.uTime.value = shot.time
  origin.set(shot.origin[0], 0, shot.origin[1])
  atmosphere.uOrigin.value.copy(origin)
  // Everything but the sky moves against the origin, as the game's world does.
  scene.position.copy(origin).negate()
  camera.position.set(shot.at[0], shot.eye, shot.at[1]).sub(origin)
  const dir = shot.yaw === 'sun' ? s.sun : shot.yaw === 'moon' ? s.moon : null
  camera.fov = shot.fov
  camera.updateProjectionMatrix()
  camera.rotation.set(shot.pitch, dir ? Math.atan2(-dir.x, -dir.z) : (shot.yaw as number), 0, 'YXZ')
  sky.position.copy(camera.position).add(origin)
  shadows.aim(s.light)
  draw()
}
function draw() {
  scene.updateMatrixWorld()
  camera.updateMatrixWorld()
  shadows.update(camera, origin, true)
  renderer.render(scene, camera)
}
set({})
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  draw()
})
if (!new URLSearchParams(location.search).has('still'))
  renderer.setAnimationLoop(() => {
    atmosphere.uTime.value += 1 / 60
    draw()
  })
Object.assign(window, { waterPreview: { ready: true, set } })
