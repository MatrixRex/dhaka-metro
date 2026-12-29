/**
 * Soundscape: a looped test line with a station, roads and junctions, a building site, a lake and empty
 * land, to hear the city pass by (src/sound/ambience.ts) from a train that stops at the station and
 * has its own sounds (soundscape-train.ts). Boxes are the vehicles heard now; markers flash where a
 * one-off sounds. Only the levels are saved (soundMix); the rest is for this session.
 */
import * as T from 'three'
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { buildConfigFolder } from '../../../src/editor/panel'
import { registerLiveHandler } from '../../../src/editor/live'
import { getConfig } from '../../../src/editor/store'
import { DOOR_TIMING } from '../../../src/sim'
import { createAmbience } from '../../../src/sound/ambience'
import type { CityDescription, Firing, Source } from '../../../src/sound/soundscape'
import type { VehicleKind } from '../../../src/sound/traffic'
import { createDrive } from './sound-train'
import { createTrainSound } from './soundscape-train'
import type { CameraPreset, StudioAdapter } from './types'

/** Half the loop's size each way, and its corners' radius: about 2.4 km round. */
const HALF_X = 400
const HALF_Z = 250
const CORNER = 120
/** Height of the deck's top. */
const DECK = 13

const rect = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1]
const CITY: CityDescription = {
  junctions: [
    { x: 160, z: -HALF_Z, size: 1 },
    { x: HALF_X, z: -30, size: 0.4 },
  ],
  stations: [{ x: -80, z: -HALF_Z, dirX: 1, dirZ: 0, length: 140, y: DECK + 1 }],
  roads: [
    { pts: [-420, -HALF_Z, HALF_X, -HALF_Z], traffic: 0.8 },
    { pts: [160, -390, 160, 420], traffic: 1 },
    { pts: [HALF_X, -340, HALF_X, 330], traffic: 0.6 },
    { pts: [160, -30, 520, -30], traffic: 0.35 },
    { pts: [-30, HALF_Z, HALF_X, HALF_Z], traffic: 0.6 },
  ],
  sites: [{ x: 60, z: -192 }],
  water: [rect(-600, -170, -HALF_X - 14, 140)],
  open: [rect(-370, 180, -60, 380)],
}
/** Each vehicle's box: length, height, width and colour. */
const BOXES: Record<VehicleKind, [number, number, number, number]> = {
  truck: [8, 3.2, 2.5, 0x3b6fd4],
  bus: [11, 3, 2.6, 0xd63a2f],
  car: [4.2, 1.5, 1.8, 0xf2f2f2],
  bike: [2, 1.3, 0.8, 0x151515],
  cng: [2.8, 1.8, 1.4, 0x2fbf4a],
  rickshaw: [2.4, 1.6, 1.1, 0xff58b0],
}
const MARKS: Record<Source['kind'], number> = { crow: 0x222226, bird: 0x58c470, build: 0x9b7ad8, dog: 0x9a6b42 }
/** Sources of the layers that stay put: the junctions' traffic and the platforms' crowd. */
const LAYER_MARK = 0x35b7d6

type Point = { x: number; z: number; dirX: number; dirZ: number }
/** The loop: straights and quarter turns, clockwise seen from above (+x east, +z south). */
const PIECES = [0, 1, 2, 3].flatMap((side) => {
  const half = side % 2 ? HALF_Z : HALF_X
  return [{ side, length: 2 * (half - CORNER), turn: false }, { side, length: (Math.PI / 2) * CORNER, turn: true }]
})
const LOOP = PIECES.reduce((sum, p) => sum + p.length, 0)

function track(s: number): Point {
  s = ((s % LOOP) + LOOP) % LOOP
  let i = 0
  while (s > PIECES[i].length) s -= PIECES[i++].length
  const { side, turn } = PIECES[i]
  const a = (side * Math.PI) / 2
  const dx = Math.cos(a)
  const dz = Math.sin(a)
  // Each side in its own frame: `out` is to the loop's outside, `along` the way of travel.
  const out = side % 2 ? HALF_X : HALF_Z
  const straight = (side % 2 ? HALF_Z : HALF_X) - CORNER
  const at = (along: number, away: number, turned: number): Point => ({
    x: dx * along + dz * away,
    z: dz * along - dx * away,
    dirX: Math.cos(a + turned),
    dirZ: Math.sin(a + turned),
  })
  if (!turn) return at(s - straight, out, 0)
  const angle = s / CORNER
  return at(straight + CORNER * Math.sin(angle), out - CORNER * (1 - Math.cos(angle)), angle)
}

/** A rectangle swept right round the loop: `left` to `right` of the centre line, `bottom` to `top`. */
function sweep(left: number, right: number, bottom: number, top: number) {
  const points: Point[] = []
  let s = 0
  for (const piece of PIECES) {
    const n = piece.turn ? 18 : 1
    for (let k = 0; k < n; k++) points.push(track(s + (piece.length * k) / n + 0.001))
    s += piece.length
  }
  const profile = [[left, bottom], [left, top], [right, top], [right, bottom]]
  const vertices: number[] = []
  const vertex = (p: Point, [side, y]: number[]) => vertices.push(p.x - p.dirZ * side, y, p.z + p.dirX * side)
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    profile.forEach((a, k) => {
      const b = profile[(k + 1) % profile.length]
      vertex(p, a), vertex(q, b), vertex(q, a), vertex(p, a), vertex(p, b), vertex(q, b)
    })
  })
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  return toCreasedNormals(geometry, T.MathUtils.degToRad(35))
}

/** Cars behind the front one, and where the one listened from inside is. */
const CARS = 6
const CAR = 20
const INSIDE = 24
/** Distance round the loop at which the train's front stops at the station, and where it starts from. */
const STOP_AT = CITY.stations[0].x + CITY.stations[0].length / 2 - 10 + HALF_X - CORNER
const START = { station: STOP_AT - 120, junction: CITY.junctions[0].x + INSIDE + HALF_X - CORNER }
/** Where the Sound Mix panel's viaduct deck is, which its listening rules are written for. */
const SPACE_DECK = 11

/** Where to stand, and what to look at from there. */
const SPOTS = {
  station: { eye: [-110, DECK + 2.6, -HALF_Z + 4.5], target: [-60, DECK + 1.5, -HALF_Z + 1] },
  junction: { eye: [130, 3, -HALF_Z + 40], target: [162, 6, -HALF_Z] },
  site: { eye: [35, 3, -165], target: [60, 8, -192] },
  lake: { eye: [-HALF_X - 45, 3, 45], target: [-HALF_X, 10, 0] },
  empty: { eye: [-240, 3, HALF_Z + 45], target: [-200, 10, HALF_Z] },
} satisfies Record<string, { eye: [number, number, number]; target: [number, number, number] }>
type Spot = keyof typeof SPOTS
type Mode = 'follow' | 'inside' | 'trackside' | 'free'

const PRESETS: CameraPreset[] = [
  { label: 'Overview', eye: [0, 620, 520], target: [0, 0, 30], fov: 55 },
  { label: 'Station', eye: [-10, 45, -170], target: [-80, DECK, -HALF_Z], fov: 55 },
  { label: 'Big junction', eye: [230, 60, -160], target: [160, 0, -HALF_Z], fov: 55 },
  { label: 'Building site', eye: [20, 40, -130], target: [60, 6, -192], fov: 50 },
  { label: 'Lake', eye: [-310, 60, 90], target: [-440, 0, 0], fov: 55 },
  { label: 'Empty land', eye: [-150, 60, 370], target: [-240, 0, 250], fov: 55 },
]

export const adapter: StudioAdapter = {
  id: 'soundscape',
  label: 'Soundscape',
  group: 'World & Infra',
  summary: 'City and train sound placed in the world, along a test loop',
  hideGround: false,
  async mount(stage, panel) {
    const root = new T.Group()
    stage.adapterRoot.add(root)
    // No fog, so that the whole loop can be seen from above.
    const materials = new Map<number, T.MeshStandardMaterial>()
    const paint = (color: number) => {
      let material = materials.get(color)
      if (!material) materials.set(color, (material = new T.MeshStandardMaterial({ color, roughness: 0.9, fog: false })))
      return material
    }
    function add(geometry: T.BufferGeometry, color: number, x = 0, y = 0, z = 0, parent: T.Object3D = root) {
      const mesh = new T.Mesh(geometry, paint(color))
      mesh.position.set(x, y, z)
      mesh.castShadow = mesh.receiveShadow = true
      parent.add(mesh)
      return mesh
    }
    const box = (color: number, w: number, h: number, d: number, x: number, y: number, z: number, parent?: T.Object3D) =>
      add(new T.BoxGeometry(w, h, d), color, x, y, z, parent)

    function label(text: string, x: number, y: number, z: number) {
      const canvas = document.createElement('canvas')
      canvas.width = 512
      canvas.height = 96
      const pen = canvas.getContext('2d')!
      pen.fillStyle = 'rgba(0,0,0,0.65)'
      pen.fillRect(0, 0, 512, 96)
      pen.fillStyle = '#fff'
      pen.font = '600 52px sans-serif'
      pen.textAlign = 'center'
      pen.textBaseline = 'middle'
      pen.fillText(text, 256, 50)
      const map = new T.CanvasTexture(canvas)
      map.colorSpace = T.SRGBColorSpace
      const sprite = new T.Sprite(new T.SpriteMaterial({ map, fog: false, depthTest: false, sizeAttenuation: false }))
      sprite.position.set(x, y, z)
      sprite.scale.set(0.16, 0.03, 1)
      root.add(sprite)
    }

    // The ground, coloured by area, each layer a little above the one under it.
    const patch = (color: number, ring: number[], y: number) =>
      add(new T.BoxGeometry(ring[2] - ring[0], 0.1, ring[5] - ring[1]), color, (ring[0] + ring[2]) / 2, y - 0.05, (ring[1] + ring[5]) / 2)
    patch(0x8b8780, rect(-640, -380, 540, 420), 0.05)
    for (const ring of CITY.water) patch(0x2f6f9e, Array.from(ring), 0.15)
    for (const ring of CITY.open) patch(0x8a9a4c, Array.from(ring), 0.15)
    for (const [i, { pts, traffic }] of CITY.roads.entries()) {
      const [x0, z0, x1, z1] = pts
      const half = 6 + 2 * traffic
      patch(0x3a3a3d, rect(Math.min(x0, x1) - (x0 === x1 ? half : 0), Math.min(z0, z1) - (z0 === z1 ? half : 0), Math.max(x0, x1) + (x0 === x1 ? half : 0), Math.max(z0, z1) + (z0 === z1 ? half : 0)), 0.22 + i * 0.02)
    }
    for (const { x, z, size } of CITY.junctions) {
      add(new T.TorusGeometry(14 + 8 * size, 0.8, 6, 48).rotateX(Math.PI / 2), size > 0.7 ? 0xd84a3a : 0xe0a030, x, 0.9, z)
      label(size > 0.7 ? 'Busy junction' : 'Junction', x, 40, z)
    }
    // The building under construction: bare columns and floors, and a crane beside it.
    for (const { x, z } of CITY.sites) {
      for (const dx of [-7, 0, 7]) for (const dz of [-7, 7]) box(0xb0aca2, 0.7, dx > 0 ? 9 : 13, 0.7, x + dx, dx > 0 ? 4.5 : 6.5, z + dz)
      for (const [y, w] of [[4, 15], [8, 15], [12, 8]]) box(0x8d8a83, w, 0.4, 15, x - (15 - w) / 2, y, z)
      box(0xf0b21c, 1.2, 26, 1.2, x + 11, 13, z - 9)
      box(0xf0b21c, 22, 0.8, 0.8, x + 4, 26, z - 9)
      box(0x333333, 0.15, 9, 0.15, x - 3, 21.5, z - 9)
      label('Building site', x, 34, z)
    }
    label('Station', CITY.stations[0].x, DECK + 26, -HALF_Z)
    label('Lake', -470, 25, -10)
    label('Empty land', -220, 25, 300)
    label('Built-up city', 40, 45, -40)

    // Plain building blocks everywhere that is city.
    const lots: [number, number, number, number][] = []
    const nearTrack = Array.from({ length: 480 }, (_, i) => track((i / 480) * LOOP))
    const within = (ring: ArrayLike<number>, x: number, z: number, by: number) =>
      x > ring[0] - by && x < ring[2] + by && z > ring[1] - by && z < ring[5] + by
    for (let x = -560; x <= 520; x += 34)
      for (let z = -360; z <= 400; z += 34) {
        const seed = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1
        if ([...CITY.water, ...CITY.open].some((ring) => within(ring, x, z, 14))) continue
        // Clear of the roads and the building site.
        if (CITY.roads.some(({ pts: [x0, z0, x1, z1] }) => x > Math.min(x0, x1) - 20 && x < Math.max(x0, x1) + 20 && z > Math.min(z0, z1) - 20 && z < Math.max(z0, z1) + 20)) continue
        if (CITY.sites.some((site) => Math.abs(x - site.x) < 30 && Math.abs(z - site.z) < 30)) continue
        if (nearTrack.some((p) => Math.hypot(p.x - x, p.z - z) < 30)) continue
        lots.push([x, z, 6 + seed * seed * 22, seed])
      }
    const blocks = new T.InstancedMesh(new T.BoxGeometry(22, 1, 22), new T.MeshStandardMaterial({ roughness: 0.9, fog: false }), lots.length)
    const object = new T.Object3D()
    const tint = new T.Color()
    lots.forEach(([x, z, height, seed], i) => {
      object.position.set(x, height / 2, z)
      object.scale.set(1, height, 1)
      object.updateMatrix()
      blocks.setMatrixAt(i, object.matrix)
      blocks.setColorAt(i, tint.setHSL(0.04 + seed * 0.1, 0.25, 0.45 + seed * 0.25))
    })
    blocks.castShadow = blocks.receiveShadow = true
    root.add(blocks)

    // The viaduct: deck, rails, piers.
    add(sweep(-4.5, 4.5, DECK - 1.4, DECK), 0x9a968d)
    add(mergeGeometries([sweep(-0.8, -0.7, DECK - 0.02, DECK + 0.16), sweep(0.7, 0.8, DECK - 0.02, DECK + 0.16)]), 0x54504c)
    for (let s = 0; s < LOOP; s += 30) {
      const p = track(s)
      box(0x87837b, 2, DECK - 1.2, 2, p.x, (DECK - 1.2) / 2, p.z)
    }
    const { x: stationX, z: stationZ, length } = CITY.stations[0]
    for (const side of [-1, 1]) {
      box(0xb9b4a8, length, 1.1, 3.6, stationX, DECK + 0.4, stationZ + side * 4)
      for (let x = -length / 2 + 6; x <= length / 2; x += 25.6) box(0x555a5e, 0.4, 4.4, 0.4, stationX + x, DECK + 3.1, stationZ + side * 5.4)
      box(0x2f7d6b, length, 0.3, 4.4, stationX, DECK + 5.4, stationZ + side * 4.2)
    }

    // The train: six boxes. Seen from outside only, so that from inside it is no wall.
    const cars = Array.from({ length: CARS }, () => {
      const car = new T.Group()
      box(0xdfe3e6, CAR - 0.6, 2.7, 2.9, 0, 2, 0, car)
      for (const side of [-1, 1]) add(new T.PlaneGeometry(CAR - 0.6, 0.5).rotateY(side < 0 ? Math.PI : 0), 0x1f7a5a, 0, 1.8, side * 1.47, car)
      root.add(car)
      return car
    })

    const ctx = new AudioContext()
    void ctx.suspend()
    // city, train -> limiter -> meter -> speakers
    const meter = ctx.createAnalyser()
    // Loud moments are rounded off rather than clipped, as in the Sound Mix panel.
    const limiter = ctx.createWaveShaper()
    limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = (i / 2048 - 1) * 2
      return Math.abs(x) <= 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((Math.abs(x) - 0.7) / 0.28))
    })
    const half = ctx.createGain()
    half.gain.value = 0.5
    half.connect(limiter).connect(meter).connect(ctx.destination)
    const cityOut = ctx.createGain()
    cityOut.connect(half)
    // The train is placed at its nearest point; how loud it is there is sound-space's to say.
    const trainPlace = ctx.createPanner()
    trainPlace.panningModel = 'equalpower'
    trainPlace.rolloffFactor = 0
    trainPlace.connect(half)
    const trainOut = ctx.createGain()
    trainOut.connect(trainPlace)

    const markers = new Map<Source, number>()
    const flashed: number[] = []
    const ambience = createAmbience(ctx, cityOut, CITY, {
      onFire({ source, seconds }: Firing) {
        const i = markers.get(source)
        if (i !== undefined) flashed[i] = ctx.currentTime + seconds
      },
    })
    const trainSound = await stage.runBusy('Loading the train\'s sounds…', () => createTrainSound(ctx, trainOut))

    const sources = ambience.sourcesIn(-640, -450, 600, 480)
    const dots = new T.InstancedMesh(new T.OctahedronGeometry(1.2), new T.MeshBasicMaterial({ fog: false }), sources.length)
    dots.frustumCulled = false
    root.add(dots)
    function dot(i: number, lit: boolean) {
      const { x, y, z, kind } = sources[i]
      object.position.set(x, y + 0.5, z)
      object.rotation.set(0, 0, 0)
      object.scale.setScalar(lit ? 4 : 1)
      object.updateMatrix()
      dots.setMatrixAt(i, object.matrix)
      dots.setColorAt(i, tint.set(lit ? 0xffffff : MARKS[kind]))
    }
    sources.forEach((source, i) => {
      markers.set(source, i)
      flashed[i] = 0
      dot(i, false)
    })
    const lit = new Set<number>()
    // Where the layers that stay put come from.
    const along = CITY.stations[0].length / 4
    for (const [x, y, z] of [...CITY.junctions.map((j) => [j.x, 3, j.z]), [stationX - along, DECK + 2.5, stationZ], [stationX + along, DECK + 2.5, stationZ]])
      add(new T.SphereGeometry(1.2, 16, 10), LAYER_MARK, x, y, z)

    const boxes = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ roughness: 0.6, fog: false }), 10)
    boxes.frustumCulled = false
    boxes.castShadow = true
    boxes.count = 0
    root.add(boxes)
    function moveVehicles() {
      const heard = ambience.vehicles()
      boxes.count = heard.length
      heard.forEach((v, i) => {
        const [length, height, width, colour] = BOXES[v.kind]
        const heading = Math.hypot(v.vx, v.vz) > 0.05 ? Math.atan2(-v.vz, v.vx) : null
        object.position.set(v.x, height / 2 + 0.3, v.z)
        // Standing, it keeps the way the road goes.
        const [x0, z0, x1, z1] = CITY.roads[v.road].pts
        object.rotation.set(0, heading ?? Math.atan2(z0 - z1, x1 - x0), 0)
        object.scale.set(length, height, width)
        object.updateMatrix()
        boxes.setMatrixAt(i, object.matrix)
        boxes.setColorAt(i, tint.set(colour))
      })
      boxes.instanceMatrix.needsUpdate = true
      if (boxes.instanceColor) boxes.instanceColor.needsUpdate = true
    }

    const legend = document.createElement('div')
    legend.style.cssText = 'position:absolute;left:12px;bottom:52px;z-index:5;padding:8px 10px;border-radius:6px;background:rgba(0,0,0,0.7);color:#fff;font:12px/1.6 sans-serif;pointer-events:none'
    const swatch = (colour: number, text: string, round = false) =>
      `<div><span style="display:inline-block;width:10px;height:10px;margin-right:6px;border:1px solid #888;border-radius:${round ? 5 : 0}px;background:#${colour.toString(16).padStart(6, '0')}"></span>${text}</div>`
    legend.innerHTML = [
      '<b>Vehicles heard</b>',
      ...Object.entries(BOXES).map(([kind, box]) => swatch(box[3], kind === 'cng' ? 'CNG' : kind)),
      '<b>One-offs (flash white)</b>',
      ...Object.entries(MARKS).map(([kind, colour]) => swatch(colour, kind === 'build' ? 'construction' : kind, true)),
      swatch(LAYER_MARK, 'junction traffic, platform crowd', true),
    ].join('')
    stage.renderer.domElement.parentElement!.append(legend)

    const state = {
      speed: 40, run: true, stops: true, mode: 'follow' as Mode, spot: 'junction' as Spot,
      city: true, train: true, markers: true, busyness: 0, voices: '0', ms: 0,
    }
    let travelled = START.station
    const physics = createDrive()
    physics.reset(state.speed)
    const drive = { speed: state.speed, notch: 0, stopped: -1, gone: false, standing: false, doorsAt: -Infinity, opening: false }

    /** Moves the train on: cruising, braking into the station, standing with the doors open, and away. */
    function run(dt: number) {
      if (!state.run) {
        drive.speed = drive.notch = 0
        physics.reset(0)
        return
      }
      const ahead = (STOP_AT - travelled + LOOP) % LOOP
      const v = drive.speed / 3.6
      if (drive.stopped >= 0) {
        const before = drive.stopped
        drive.stopped += dt
        const at = (t: number) => before < t && drive.stopped >= t
        if (at(1) || at(9)) {
          drive.opening = before < 1
          drive.doorsAt = ctx.currentTime
          trainSound.doors(drive.opening)
        }
        drive.notch = 0
        if (drive.stopped >= 13) {
          drive.stopped = -1
          drive.gone = drive.standing = true
        }
      } else {
        if (ahead > 200 && ahead < LOOP / 2) drive.gone = false
        const braking = state.stops && !drive.gone && (ahead < (v * v) / 1.4 + v + 2 || ahead > LOOP - 30)
        if (braking) {
          if (ahead > LOOP / 2) drive.notch = -6
          else if (v < 2 && ahead > 4) drive.notch = 1
          else drive.notch = -Math.min(7, Math.max(1, Math.round((v * v) / (2 * Math.max(ahead - 1, 0.5)) / 0.15)))
          if (!drive.speed && (ahead < 5 || ahead > LOOP / 2)) drive.stopped = 0
        } else drive.notch = drive.speed < state.speed - 4 ? (drive.speed < 15 ? 2 : 4) : drive.speed < state.speed - 1 ? 1 : drive.speed > state.speed + 4 ? -3 : 0
      }
      drive.speed = physics.step(dt, drive.notch)
      travelled = (travelled + (drive.speed / 3.6) * dt) % LOOP
    }
    /** How far the doors are open, 0 to 1. */
    function doorsOpen() {
      if (drive.doorsAt === -Infinity) return 0
      const since = ctx.currentTime - drive.doorsAt
      const moved = (wait: number, time: number) => Math.min(1, Math.max(0, (since - wait) / time))
      return drive.opening ? moved(DOOR_TIMING.openWait, DOOR_TIMING.openTime) : 1 - moved(DOOR_TIMING.closeWait, DOOR_TIMING.closeTime)
    }

    /** The car listened from: its place and heading at the last frame. */
    const car = { x: 0, z: 0, heading: 0 }
    function carAt() {
      const p = track(travelled - (state.mode === 'inside' ? INSIDE : 0))
      return { x: p.x, z: p.z, heading: Math.atan2(-p.dirZ, p.dirX) }
    }
    function moveTrain() {
      cars.forEach((mesh, i) => {
        const p = track(travelled - CAR / 2 - i * CAR)
        mesh.position.set(p.x, DECK, p.z)
        mesh.rotation.y = Math.atan2(-p.dirZ, p.dirX)
        mesh.visible = state.mode !== 'inside'
      })
    }
    /** Puts the camera where the listening mode starts from. */
    function view() {
      Object.assign(car, carAt())
      const p = track(travelled - (state.mode === 'inside' ? INSIDE : 0))
      // The side of the train away from the loop's middle is to its left.
      if (state.mode === 'follow') stage.setPose([p.x + p.dirZ * 16 - p.dirX * 14, DECK + 6, p.z - p.dirX * 16 - p.dirZ * 14], [p.x, DECK + 2, p.z], 60)
      else if (state.mode === 'inside') stage.setPose([p.x, DECK + 2.6, p.z], [p.x + p.dirX * 10, DECK + 2.5, p.z + p.dirZ * 10], 70)
      else if (state.mode === 'trackside') stage.setPose(SPOTS[state.spot].eye, SPOTS[state.spot].target, 65)
      seen.copy(stage.camera.position)
    }
    /** Where the camera was left, to tell when something else (a camera preset) has moved it. */
    const seen = new T.Vector3()
    /** Carries the camera along with the car, turning with it. */
    function ride() {
      const now = carAt()
      const turn = now.heading - car.heading
      const up = new T.Vector3(0, 1, 0)
      for (const point of [stage.camera.position, stage.controls.target]) {
        point.x -= car.x
        point.z -= car.z
        point.applyAxisAngle(up, turn)
        point.x += now.x
        point.z += now.z
      }
      stage.camera.rotation.y += turn
      Object.assign(car, now)
    }

    const local = new T.Vector3()
    /** The listener as the train hears it: how far back along it, how far to the side, how high. */
    function beside(x: number, y: number, z: number) {
      let best = Infinity
      for (let back = -20; back <= CARS * CAR + 20; back += 2) {
        const p = track(travelled - back)
        const d = Math.hypot(x - p.x, z - p.z)
        if (d >= best) continue
        best = d
        const side = (z - p.z) * p.dirX - (x - p.x) * p.dirZ
        const offset = (x - p.x) * p.dirX + (z - p.z) * p.dirZ
        local.set(side, y - DECK + SPACE_DECK, back - offset)
      }
      return track(travelled - Math.min(CARS * CAR, Math.max(0, local.z)))
    }

    const forward = new T.Vector3()
    function hear() {
      const mix = getConfig('soundMix')
      stage.camera.getWorldDirection(forward)
      const [x, y, z] = state.mode === 'trackside' ? SPOTS[state.spot].eye : stage.camera.position.toArray()
      if (ctx.state !== 'running') return
      const near = beside(x, y, z)
      const open = doorsOpen()
      cityOut.gain.setTargetAtTime(state.city ? 1 : 0, ctx.currentTime, 0.1)
      trainOut.gain.setTargetAtTime(state.train ? 1 : 0, ctx.currentTime, 0.1)
      const heard = trainSound.update({ train: true, speed: drive.speed, notch: drive.notch, inside: false, oldNoise: false }, local, open)
      // Inside, the train is all round; outside, it is heard from where it is.
      const at = heard.inside ? [x, y, z] : [near.x, DECK + 1.5, near.z]
      if (trainPlace.positionX) [trainPlace.positionX, trainPlace.positionY, trainPlace.positionZ].forEach((param, i) => {
        if (param.value !== Math.fround(at[i])) param.setValueAtTime(at[i], ctx.currentTime)
      })
      ambience.update({ x, y, z, fx: forward.x, fz: forward.z, inside: heard.inside, doors: open }, mix.ambience)
      if (!drive.speed) drive.standing = true
      else if (drive.standing && drive.notch > 0 && drive.speed >= mix.thumpSpeed) {
        drive.standing = false
        if (heard.inside) trainSound.thump()
      }
    }

    function place(at: number) {
      travelled = at
      drive.stopped = -1
      drive.gone = false
      drive.speed = at === START.station ? state.speed : 0
      physics.reset(drive.speed)
      moveTrain()
      if (state.mode === 'follow' || state.mode === 'inside') view()
    }

    const play = panel.addFolder({ title: 'Play' })
    play.addButton({ title: 'Start / pause' }).on('click', () => {
      void (ctx.state === 'running' ? ctx.suspend() : ctx.resume())
    })
    play.addBinding(state, 'city', { label: 'city sounds' })
    play.addBinding(state, 'train', { label: 'train sounds' })
    play.addBinding(state, 'speed', { label: 'speed km/h', min: 0, max: 100, step: 1 })
    play.addBinding(state, 'run', { label: 'train runs' })
    play.addBinding(state, 'stops', { label: 'stops at station' })
    play.addButton({ title: 'Train before the station' }).on('click', () => place(START.station))
    play.addButton({ title: 'Train at the busy junction' }).on('click', () => place(START.junction))
    play.addBinding(state, 'mode', {
      label: 'listen from',
      options: { 'train (outside, follow)': 'follow', 'inside train': 'inside', 'trackside (fixed)': 'trackside', 'free camera': 'free' },
    }).on('change', view)
    play.addBinding(state, 'spot', { label: 'trackside at', options: { station: 'station', junction: 'junction', 'building site': 'site', lake: 'lake', 'empty land': 'empty' } }).on('change', () => {
      state.mode = 'trackside'
      panel.refresh()
      view()
    })
    play.addBinding(state, 'markers').on('change', () => (dots.visible = state.markers))
    play.addBinding(state, 'busyness', { readonly: true, format: (v: number) => v.toFixed(2) })
    play.addBinding(state, 'voices', { readonly: true })
    play.addBinding(state, 'ms', { label: 'update ms', readonly: true, format: (v: number) => v.toFixed(3) })

    const config = buildConfigFolder(panel, 'soundMix')
    const levels = config.folder.children.find((child: object) => 'title' in child && child.title === 'Ambience')
    if (levels && 'expanded' in levels) levels.expanded = true
    const unregister = registerLiveHandler('soundMix', hear)

    moveTrain()
    view()

    const samples = new Float32Array(meter.fftSize)
    return {
      presets: PRESETS,
      // A pose saved from an earlier visit would not be beside the train.
      pose: { ...stage.getPose(), mode: 'orbit' },
      update(dt) {
        // Paused, the train stands too, so that it starts where it was put.
        if (ctx.state === 'running') run(Math.min(dt, 0.1))
        moveTrain()
        if ((state.mode === 'follow' || state.mode === 'inside') && stage.camera.position.distanceTo(seen) > 80) {
          state.mode = 'free'
          panel.refresh()
        }
        if (state.mode === 'follow' || state.mode === 'inside') ride()
        seen.copy(stage.camera.position)
        hear()
        moveVehicles()
        for (const i of lit) {
          if (flashed[i] > ctx.currentTime) continue
          lit.delete(i)
          dot(i, false)
          dots.instanceMatrix.needsUpdate = dots.instanceColor!.needsUpdate = true
        }
        flashed.forEach((until, i) => {
          if (until <= ctx.currentTime || lit.has(i)) return
          lit.add(i)
          dot(i, true)
          dots.instanceMatrix.needsUpdate = dots.instanceColor!.needsUpdate = true
        })
      },
      stats() {
        if (ctx.state !== 'running') return 'paused: press Start / pause'
        const heard = ambience.stats()
        state.busyness = heard.busyness
        state.voices = `${heard.voices}/6`
        state.ms = heard.ms
        meter.getFloatTimeDomainData(samples)
        const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0)
        const db = peak > 0 ? (20 * Math.log10(peak)).toFixed(0) : '-∞'
        return `${drive.speed.toFixed(0)} km/h notch ${drive.notch} · busyness ${heard.busyness.toFixed(2)} · vehicles ${heard.vehicles} · horns ${heard.horns} (${heard.honked}) · layers ${heard.layers} · files ${heard.files}, ${(heard.bytes / 2 ** 20).toFixed(0)} MB · update ${heard.ms.toFixed(2)} ms · peak ${db} dB${peak >= 1 ? ' CLIPPING' : ''}`
      },
      dispose() {
        legend.remove()
        ambience.dispose()
        unregister()
        config.dispose()
        void ctx.close()
      },
    }
  },
}
