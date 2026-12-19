// Treeline Preview: the baked distant treeline seen from deck height, with each anti-flatness fix
// on its own switch. Lit by the game's own day-night table.
import * as T from 'three'
import { atlas, files } from 'virtual:tree-assets'
import { TreeKit, loadTreeTextures, Rng } from '../../src/treegen/index'
import { bakeTreeline, treelineMaterial, treelineMesh, treelineUniforms, type TreelineCard } from '../../src/treegen/treeline'
import { MODELS } from '../../src/treeplan'
import { createDayNight } from '../../src/daynight'

const $ = <E extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as E

const FIXES = {
  rows: 'Three depth rows',
  relight: 'Sunlit and shaded sides',
  variety: 'Varied shapes, sizes and gaps',
  emergent: 'Tall trees poking above',
  base: 'Dark base and ground haze',
  rim: 'Back-light on leaf edges',
  haze: 'Bluer rows further out',
  wander: 'Rows curve in and out',
  cut: 'Leaf-shaped overlaps (no seams)',
  across: 'Treelines ahead and behind',
} as const
type Fix = keyof typeof FIXES
const on = Object.fromEntries(Object.keys(FIXES).map((k) => [k, true])) as Record<Fix, boolean>

const settings = { hour: 9, speed: 20, near: 260, mid: 400, far: 600, fade: 230, size: 1, eye: 16, context: true }
/** The layout repeats after this many metres, so the ride never ends. */
const PERIOD = 1120

const renderer = new T.WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.toneMapping = T.AgXToneMapping
const scene = new T.Scene()
const fog = (scene.fog = new T.FogExp2(0xd1deeb, 0.0022))
const camera = new T.PerspectiveCamera(46, 1, 0.3, 1000)
const sun = new T.DirectionalLight()
const hemi = new T.HemisphereLight()
scene.add(sun, hemi)

// ---- sky: its horizon is the fog colour, as in the game
const skyUniforms = { uHorizon: { value: new T.Color() }, uZenith: { value: new T.Color() } }
const sky = new T.Mesh(
  new T.SphereGeometry(900, 24, 12),
  new T.ShaderMaterial({
    uniforms: skyUniforms,
    side: T.BackSide,
    depthWrite: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uHorizon, uZenith; varying vec3 vDir;
      void main(){ gl_FragColor = vec4(mix(uHorizon, uZenith, smoothstep(0.0, 0.5, normalize(vDir).y)), 1.0);
      #include <colorspace_fragment>
      }`,
  }),
)
sky.renderOrder = -1
scene.add(sky)

const ground = new T.Mesh(new T.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), new T.MeshLambertMaterial({ color: 0x77705f }))
ground.position.y = -0.05
scene.add(ground)

// ---- the viaduct edge and some low buildings, to judge scale
const context = new T.Group()
{
  const concrete = new T.MeshLambertMaterial({ color: 0xaaa69c })
  for (const [w, h, x, y] of [[9, 1.6, 1.5, settings.eye - 4.2], [0.3, 1.1, -3, settings.eye - 2.9], [0.3, 1.1, 6, settings.eye - 2.9]]) {
    const beam = new T.Mesh(new T.BoxGeometry(w, h, 2400), concrete)
    beam.position.set(x, y, 0)
    context.add(beam)
  }
  const r = new Rng(5)
  const paints = [0xb9a48c, 0x9c8f86, 0xc4bcae, 0xa56f55, 0x8d9aa0].map((color) => new T.MeshLambertMaterial({ color }))
  const unit = new T.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const plots: [number, number, number, number, number, number][] = []
  for (let z = 0; z < PERIOD; z += 26)
    for (const side of [-1, 1])
      for (let x = 40; x < 200; x += 30) {
        if (r.next() < 0.6) continue
        plots.push([side * (x + r.next() * 8), z + r.next() * 8, 10 + r.next() * 10, 4 + r.next() ** 3 * 14, 10 + r.next() * 10, Math.floor(r.next() * 5)])
      }
  const m = new T.Matrix4()
  paints.forEach((paint, p) => {
    const mine = plots.filter((q) => q[5] === p)
    const mesh = new T.InstancedMesh(unit, paint, mine.length * 3)
    mine.forEach(([x, z, w, h, d], i) => {
      for (let k = -1; k <= 1; k++) mesh.setMatrixAt(i * 3 + k + 1, m.makeScale(w, h, d).setPosition(x, 0, z + k * PERIOD))
    })
    context.add(mesh)
  })
}
scene.add(context)

async function main() {
  const textures = await loadTreeTextures(files, renderer.capabilities.getMaxAnisotropy())
  const kit = new TreeKit(renderer, atlas, textures)
  const assets = MODELS.map(({ species, seed }) => kit.buildAsset(species, seed))
  const started = performance.now()
  const line = bakeTreeline(renderer, kit, assets)
  const bakeMs = performance.now() - started
  const uniforms = treelineUniforms()
  const material = treelineMaterial(line, uniforms)
  const clumps = line.cells.flatMap((c, i) => (c.emergent ? [] : [i]))
  const tall = line.cells.flatMap((c, i) => (c.emergent ? [i] : []))

  // real trees at middle distance, to compare colour with the cards
  const real = new T.Group()
  {
    const r = new Rng(9)
    const spots = Array.from({ length: 70 }, () => ({
      model: Math.floor(r.next() * assets.length),
      x: (r.next() < 0.5 ? -1 : 1) * (25 + r.next() * 150),
      z: r.next() * PERIOD,
      scale: 0.55 + r.next() * 0.25,
    }))
    const m = new T.Matrix4()
    assets.forEach((asset, model) => {
      const mine = spots.filter((s) => s.model === model)
      if (!mine.length) return
      for (const [geometry, mat] of [[asset.mid.foliage, kit.materials.foliage], [asset.mid.bark, kit.barkMaterialFor(asset.species)]] as const) {
        const mesh = new T.InstancedMesh(geometry, mat, mine.length * 3)
        mine.forEach((s, i) => {
          for (let k = -1; k <= 1; k++) mesh.setMatrixAt(i * 3 + k + 1, m.makeScale(s.scale, s.scale, s.scale).setPosition(s.x, 0, s.z + k * PERIOD))
        })
        mesh.frustumCulled = false
        real.add(mesh)
      }
    })
    kit.materials.foliage.alphaToCoverage = true
  }
  context.add(real)

  let mesh: T.InstancedMesh | undefined
  let count = 0
  /** How far a row strays from its distance at z: two slow waves that fit the repeat. */
  const wander = (row: number, side: number, z: number) => {
    const t = (z / PERIOD) * Math.PI * 2
    const phase = row * 2.4 + side * 1.3
    return [45, 55, 40][row] * (0.7 * Math.sin(t * [3, 2, 2][row] + phase) + 0.3 * Math.sin(t * [7, 5, 4][row] + phase * 2.7))
  }
  function layout() {
    const cards: TreelineCard[] = []
    const distances = [settings.near, settings.mid, settings.far]
    for (let row = 0; row < 3; row++) {
      // with rows off, the same number of cards share one line
      const d = on.rows ? distances[row] : settings.mid
      const rowIndex = on.rows ? row : 1
      for (const side of [-1, 1]) {
        const r = new Rng(100 + row * 10 + side)
        const step = 28
        for (let i = 0; i < PERIOD / step; i++) {
          const cell = clumps[Math.floor(r.next() * clumps.length)]
          const gap = r.next(), jx = r.next(), jz = r.next(), size = r.next(), mirror = r.next(), tint = r.next()
          const wave = Math.sin((i / (PERIOD / step)) * Math.PI * 2 * (3 + row) + row * 2 + side)
          const tree = r.next(), which = Math.floor(r.next() * tall.length), at = r.next()
          const along = i * step + (on.variety ? (jz - 0.5) * 16 : 0) + row * 9
          const base = {
            x: side * (d + (on.variety ? (jx - 0.5) * 60 : 0) + (on.wander ? wander(row, side, along) : 0)),
            z: along,
            row: rowIndex,
          }
          for (let k = -1; k <= 1; k++) {
            const z = base.z + k * PERIOD
            if (!on.variety || gap > 0.1)
              cards.push({
                ...base,
                z,
                cell: on.variety ? cell : clumps[0],
                scale: settings.size * (on.variety ? 0.8 + size * 0.3 + wave * 0.22 : 1),
                mirror: on.variety && mirror < 0.5 ? -1 : 1,
                tint: on.variety ? tint - 0.5 : 0,
              })
            if (on.emergent && tree < 0.16)
              cards.push({
                ...base,
                x: base.x + side * 6,
                z: z + (at - 0.5) * step,
                cell: tall[which],
                scale: settings.size * (1 + at * 0.35),
                mirror: mirror < 0.5 ? 1 : -1,
                tint: tint - 0.5,
              })
          }
        }
      }
    }
    if (on.across) {
      // belts over the track, six to a repeat: the near ones dissolve before the train gets there
      const belts = 6, step = 28, half = 650
      for (let b = 0; b < belts; b++) {
        const r = new Rng(700 + b)
        for (let x = -half; x <= half; x += step) {
          const cell = clumps[Math.floor(r.next() * clumps.length)]
          const gap = r.next(), jx = r.next(), jz = r.next(), size = r.next(), mirror = r.next(), tint = r.next()
          const tree = r.next(), which = Math.floor(r.next() * tall.length), at = r.next()
          const bend = on.wander ? 40 * Math.sin(x / 130 + b * 2.1) + 18 * Math.sin(x / 57 + b * 4.3) : 0
          const along = ((b + 0.5) * PERIOD) / belts + bend + (on.variety ? (jz - 0.5) * 36 : 0)
          for (let k = -1; k <= 1; k++) {
            const card = {
              x: x + (on.variety ? (jx - 0.5) * 16 : 0),
              z: along + k * PERIOD,
              row: 1,
              near: settings.fade,
            }
            if (!on.variety || gap > 0.22)
              cards.push({
                ...card,
                cell: on.variety ? cell : clumps[0],
                scale: settings.size * (on.variety ? 0.75 + size * 0.45 : 1),
                mirror: on.variety && mirror < 0.5 ? -1 : 1,
                tint: on.variety ? tint - 0.5 : 0,
              })
            if (on.emergent && tree < 0.12)
              cards.push({ ...card, z: card.z + 5, cell: tall[which], scale: settings.size * (1 + at * 0.35), mirror: mirror < 0.5 ? 1 : -1, tint: tint - 0.5 })
          }
        }
      }
    }
    mesh?.geometry.dispose()
    if (mesh) scene.remove(mesh)
    mesh = treelineMesh(line, material, cards)
    count = cards.length
    scene.add(mesh)
  }

  const day = createDayNight(settings.hour, 0)
  function light() {
    day.set(settings.hour)
    const s = day.state
    sun.color.copy(s.sunColour)
    sun.intensity = s.sunPower
    sun.position.copy(s.light)
    hemi.color.copy(s.sky)
    hemi.groundColor.copy(s.ground)
    hemi.intensity = s.ambient
    fog.color.copy(s.fog)
    fog.density = 0.0022 * s.density
    renderer.toneMappingExposure = s.exposure
    skyUniforms.uHorizon.value.copy(s.fog)
    skyUniforms.uZenith.value.copy(s.zenith)
    uniforms.uSunDir.value.copy(s.light)
    uniforms.uSun.value.copy(s.sunColour).multiplyScalar(s.sunPower)
    uniforms.uSky.value.copy(s.sky).multiplyScalar(s.ambient)
    uniforms.uGroundLight.value.copy(s.ground).multiplyScalar(s.ambient)
  }
  function switches() {
    uniforms.uRelight.value = +on.relight
    uniforms.uBase.value = +on.base
    uniforms.uRim.value = +on.rim
    uniforms.uCut.value = +on.cut
    uniforms.uRowHaze.value = on.haze ? 0.1 : 0
    context.visible = settings.context
  }

  // ---- panel
  const list = $<HTMLDivElement>('fixes')
  for (const [key, label] of Object.entries(FIXES)) {
    const row = document.createElement('label')
    row.innerHTML = `<input type="checkbox" id="fix-${key}" checked> ${label}`
    list.append(row)
    $(`fix-${key}`).addEventListener('change', (e) => {
      on[key as Fix] = (e.target as HTMLInputElement).checked
      switches()
      layout()
    })
  }
  function setAll(value: boolean) {
    for (const key of Object.keys(FIXES) as Fix[]) {
      on[key] = value
      $(`fix-${key}`).checked = value
    }
    switches()
    layout()
  }
  $('all').addEventListener('click', () => setAll(true))
  $('none').addEventListener('click', () => setAll(false))
  for (const key of ['hour', 'speed', 'near', 'mid', 'far', 'fade', 'size'] as const) {
    const input = $(key)
    const show = () => ($<HTMLElement>(`${key}-v`).textContent = key === 'hour' ? `${Math.floor(settings.hour)}:${String(Math.round((settings.hour % 1) * 60)).padStart(2, '0')}` : String(settings[key]))
    input.value = String(settings[key])
    show()
    input.addEventListener('input', () => {
      settings[key] = +input.value
      show()
      light()
      if (key === 'near' || key === 'mid' || key === 'far' || key === 'fade' || key === 'size') layout()
    })
  }
  $('context').addEventListener('change', (e) => {
    settings.context = (e.target as HTMLInputElement).checked
    switches()
  })

  // ---- look around by dragging, zoom by wheel
  let yaw = 1.0, pitch = -0.04, travel = 0
  const canvas = renderer.domElement
  canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId))
  canvas.addEventListener('pointermove', (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return
    yaw += e.movementX * 0.003
    pitch = T.MathUtils.clamp(pitch + e.movementY * 0.002, -0.6, 0.4)
  })
  canvas.addEventListener('wheel', (e) => {
    camera.fov = T.MathUtils.clamp(camera.fov + e.deltaY * 0.02, 12, 70)
    camera.updateProjectionMatrix()
  })
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight, false)
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
  }
  addEventListener('resize', resize)
  resize()
  light()
  switches()
  layout()

  function draw() {
    camera.position.set(-1, settings.eye, travel % PERIOD)
    // the ride heads towards +z; yaw turns towards the left-hand window
    camera.rotation.set(pitch, Math.PI + yaw, 0, 'YXZ')
    sky.position.copy(camera.position)
    renderer.render(scene, camera)
  }
  let last = performance.now(), frames = 0, since = last
  renderer.setAnimationLoop((now) => {
    travel += (settings.speed * Math.min(100, now - last)) / 1000
    last = now
    draw()
    if (++frames && now - since > 500) {
      $<HTMLElement>('stats').textContent = `${Math.round((frames * 1000) / (now - since))} fps · ${count} cards in 1 draw call · baked in ${bakeMs.toFixed(0)} ms`
      frames = 0
      since = now
    }
  })

  Object.assign(window, {
    treeline: {
      ready: true,
      set(next: Partial<typeof settings> & { fixes?: boolean; only?: Fix[]; yaw?: number; pitch?: number; travel?: number; fov?: number }) {
        const { fixes, only, yaw: y, pitch: p, travel: t, fov, ...rest } = next
        if (p !== undefined) pitch = p
        Object.assign(settings, rest)
        if (y !== undefined) yaw = y
        if (t !== undefined) travel = t
        if (fov !== undefined) { camera.fov = fov; camera.updateProjectionMatrix() }
        light()
        if (only) for (const k of Object.keys(FIXES) as Fix[]) on[k] = only.includes(k)
        if (fixes !== undefined) setAll(fixes)
        else { switches(); layout() }
        draw()
        return { bakeMs, cards: count }
      },
    },
  })
}
main()
