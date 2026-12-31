/**
 * Where the Soundscape's sounds come from: a ball at each place, in its mixer group's colour, which
 * swells and whitens with its channels' level. Hovering one names it; a channel picked on the mixing
 * desk makes its balls stand out.
 */
import * as T from 'three'
import { BOGIES } from '../../../src/consist'
import { CHANNEL_COLOURS, DESK, type ChannelId } from '../../../src/sound/channels'
import { gainToDb, MIN_DB, type Mixer } from '../../../src/sound/mixer'
import type { Zone } from '../../../src/sound/station-reverb'

export type GizmoKind = 'train' | 'station' | 'city' | 'azan'

const NAMES = new Map<string, string>(DESK.flatMap((group) => group.channels.map(([id, name]) => [id, name.replace('-', '')] as const)))
const GROUP = new Map<string, string>(DESK.flatMap((group) => group.channels.map(([id]) => [id, group.id] as const)))

type Ball = T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
/** One place: a ball for each source heard from it, side by side as the camera sees them. */
type Marker = { kind: GizmoKind; channels: ChannelId[]; label: string; at: T.Vector3; balls: Ball[]; there: boolean }

export function createGizmos(root: T.Object3D, canvas: HTMLCanvasElement, camera: T.Camera, desk: Mixer, files: (channel: ChannelId) => string[]) {
  const ball = new T.SphereGeometry(0.28, 12, 8)
  const markers: Marker[] = []
  const balls = new Map<T.Object3D, { marker: Marker; channel: ChannelId }>()
  const colours = new Map(Object.entries(CHANNEL_COLOURS).map(([id, colour]) => [id, new T.Color(colour)]))
  const white = new T.Color(0xffffff)
  const shown: Record<GizmoKind, boolean> = { train: true, station: true, city: true, azan: true }
  let selected: string | null = null
  /** The reverb's box, and fainter round it where it has faded out. */
  const zones: { zone: Zone; boxes: T.LineSegments<T.EdgesGeometry, T.LineBasicMaterial>[] }[] = []
  const cube = new T.BoxGeometry(1, 1, 1)
  const edges = new T.EdgesGeometry(cube)
  cube.dispose()

  function marker(kind: GizmoKind, parent: T.Object3D, x: number, y: number, z: number, label: string, channels: ChannelId[]) {
    const made: Marker = { kind, channels, label, at: new T.Vector3(x, y, z), balls: [], there: true }
    for (let i = 0; i < channels.length; i++) {
      // Seen through walls and floors: most of them are inside something.
      const mesh: Ball = new T.Mesh(ball, new T.MeshBasicMaterial({ fog: false, transparent: true, depthTest: false }))
      mesh.renderOrder = 10
      parent.add(mesh)
      made.balls.push(mesh)
    }
    markers.push(made)
    return made
  }

  /** A car's sources, in its own frame: x forward from its middle, y up from the deck. */
  const cars: T.Group[] = []
  function addCar(index: number, length: number) {
    const car = new T.Group()
    root.add(car)
    cars.push(car)
    for (const bogie of BOGIES)
      marker('train', car, length / 2 - bogie, 0.5, 0, 'Bogie: motors, wheels and brakes', ['motors', 'growl', 'surge', 'screech', 'rumble', 'rolling', 'joints', 'bogies'])
    for (const x of [-5, 5]) marker('train', car, x, 3.6, 0, 'Air con', ['aircon'])
    marker('train', car, 0, 3.6, 0, 'Roof fan and machines', ['fans', 'hum'])
    marker('train', car, 0, 1.3, 0, 'Car body', ['rattle', 'thump'])
    for (const x of [-7.5, -2.5, 2.5, 7.5]) for (const side of [-1.6, 1.6]) marker('train', car, x, 1.8, side, 'Train door', ['doors'])
    if (index === 1 || index === 4) marker('train', car, 0, 4.4, 0, 'Pantograph', ['pantograph'])
    if (index === 0) {
      marker('train', car, length / 2, 2.4, 0, 'Wind', ['wind'])
      for (const side of [-2.2, 2.2]) marker('train', car, length / 2 - 2, 2.4, side, 'Masts going by', ['whoosh'])
    }
  }

  const vehicles = Array.from({ length: 10 }, () => marker('city', root, 0, 0, 0, 'Vehicle', ['car', 'horns']))

  const tip = document.createElement('div')
  tip.className = 'mx-tip'
  tip.hidden = true
  canvas.parentElement!.append(tip)
  const ray = new T.Raycaster()
  const pointer = new T.Vector2()
  function hover(event: PointerEvent) {
    tip.hidden = true
    if (event.buttons) return
    const box = canvas.getBoundingClientRect()
    pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2)
    ray.setFromCamera(pointer, camera)
    const hit = ray.intersectObjects([...balls.keys()].filter((mesh) => mesh.visible), false)[0]
    if (!hit) return
    const found = balls.get(hit.object)!
    const playing = files(found.channel)
    tip.textContent = `${NAMES.get(found.channel)} (${found.marker.label})${playing.length ? `: ${playing.join(', ')}` : ''}`
    tip.style.left = `${event.clientX - box.left + 12}px`
    tip.style.top = `${event.clientY - box.top + 12}px`
    tip.hidden = false
  }
  const leave = () => (tip.hidden = true)
  canvas.addEventListener('pointermove', hover)
  canvas.addEventListener('pointerleave', leave)

  const at = new T.Vector3()
  const right = new T.Vector3()
  const up = new T.Vector3()
  const turn = new T.Quaternion()
  return {
    shown,
    addCar,
    /** Metres round a zone over which it fades. */
    zoneFade: 0,
    addZone(zone: Zone) {
      const boxes = [0.9, 0.25].map((opacity) => {
        const lines = new T.LineSegments(edges, new T.LineBasicMaterial({ color: 0xc873d6, fog: false, transparent: true, opacity }))
        lines.position.set(zone.x, (zone.bottom + zone.top) / 2, zone.z)
        lines.rotation.y = Math.atan2(-zone.dirZ, zone.dirX)
        root.add(lines)
        return lines
      })
      zones.push({ zone, boxes })
    },
    add: (kind: GizmoKind, x: number, y: number, z: number, label: string, channels: ChannelId[]) => void marker(kind, root, x, y, z, label, channels),
    select(id: string | null) {
      selected = id
    },
    /** `trains` are the car meshes to follow, `heard` the vehicles that can be heard now. */
    update(trains: T.Object3D[], heard: readonly { x: number; z: number; kind: ChannelId }[]) {
      for (const { zone, boxes } of zones)
        boxes.forEach((lines, i) => {
          const by = i * 2 * this.zoneFade
          lines.visible = shown.station
          lines.scale.set(2 * zone.halfLength + by, zone.top - zone.bottom + by, 2 * zone.halfWidth + by)
        })
      cars.forEach((car, i) => {
        car.position.copy(trains[i].position)
        car.quaternion.copy(trains[i].quaternion)
        car.updateMatrixWorld()
      })
      vehicles.forEach((m, i) => {
        const vehicle = heard[i]
        m.there = !!vehicle
        if (!vehicle) return
        m.at.set(vehicle.x, 4.5, vehicle.z)
        m.channels = vehicle.kind === 'rickshaw' ? ['rickshaw'] : [vehicle.kind, 'horns']
      })
      for (const m of markers) {
        // With something soloed, only what can be heard stays.
        const live = m.channels.filter((id) => !desk.solo.size || desk.solo.has(id) || desk.solo.has(GROUP.get(id)!))
        const here = shown[m.kind] && m.there
        for (const mesh of m.balls) {
          mesh.visible = false
          balls.delete(mesh)
        }
        if (!here || !live.length) continue
        const parent = m.balls[0].parent!
        parent.localToWorld(at.copy(m.at))
        // Never too small to see from far off.
        const far = Math.max(1, at.distanceTo(camera.position) / 60)
        // The camera's right and up, in the frame the balls live in.
        parent.getWorldQuaternion(turn).invert()
        right.set(1, 0, 0).applyQuaternion(camera.quaternion).applyQuaternion(turn)
        up.set(0, 1, 0).applyQuaternion(camera.quaternion).applyQuaternion(turn)
        const across = Math.ceil(Math.sqrt(live.length))
        const down = Math.ceil(live.length / across)
        live.forEach((id, i) => {
          const mesh = m.balls[i]
          const level = desk.level(id)
          const loud = 1 - gainToDb(Math.max(level.left, level.right)) / MIN_DB
          const picked = selected === id
          mesh.visible = true
          balls.set(mesh, { marker: m, channel: id })
          mesh.position
            .copy(m.at)
            .addScaledVector(right, ((i % across) - (across - 1) / 2) * 0.75 * far)
            .addScaledVector(up, ((down - 1) / 2 - Math.floor(i / across)) * 0.75 * far)
          // Size shows the level; the colour stays the source's own, so that it can be told apart.
          mesh.scale.setScalar(far * (0.6 + 1.2 * loud) * (picked ? 2 : 1))
          mesh.material.color.copy(colours.get(id)!).lerp(white, picked ? 0.25 : 0)
          mesh.material.opacity = selected !== null && !picked ? 0.15 : 0.45 + 0.5 * loud
        })
      }
    },
    dispose() {
      canvas.removeEventListener('pointermove', hover)
      canvas.removeEventListener('pointerleave', leave)
      tip.remove()
      ball.dispose()
      edges.dispose()
      for (const lines of zones.flatMap((z) => z.boxes)) {
        lines.material.dispose()
        lines.removeFromParent()
      }
      for (const mesh of markers.flatMap((m) => m.balls)) {
        mesh.material.dispose()
        mesh.removeFromParent()
      }
    },
  }
}
