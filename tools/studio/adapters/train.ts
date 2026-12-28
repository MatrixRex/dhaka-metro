import * as T from 'three'
import { createTrain } from '../../../src/train'
import { createSaloon } from '../../../src/saloon'
import { createCab, driver } from '../../../src/cab'
import { frameAt } from '../../../src/stationbend'
import { returnFrame } from '../../../src/return-track'
import { buildConfigFolder } from '../../../src/editor/panel'
import { Sim } from '../../../src/sim'
import { reflect } from '../../../src/nightlight'
import { trainBevelUniforms } from '../../../src/train-bevel'
import type { StudioAdapter } from './types'

export const adapter: StudioAdapter = {
  id: 'train',
  label: 'Train',
  group: 'Assets',
  summary: 'MRT Line 6 exterior, driving cab and passenger saloon',
  async mount(stage, panel) {
    const glass = new T.MeshStandardMaterial({
      color: 0x284147,
      roughness: 0.13,
      metalness: 0.23,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: T.DoubleSide,
    })
    reflect(glass)
    const train = await stage.runBusy('Fitting the six cars…', () =>
      createTrain(glass, glass, createSaloon()),
    )
    const cab = createCab()
    const sim = new Sim()
    cab.update(sim)
    train.cars[0].add(cab.group)
    const rear = cab.group.clone()
    rear.rotation.y = Math.PI
    rear.position.z = 120
    train.cars[5].add(rear)
    stage.adapterRoot.add(train.group)
    const state = { curve: false, reverse: false, doors: 0, side: -1 as -1 | 1, height: 5.25, stagger: 0.2, lod: -1 }
    const wire = new T.Mesh(
      new T.CylinderGeometry(0.012, 0.012, 120, 18),
      new T.MeshStandardMaterial({ color: 0x834e38 }),
    )
    wire.rotation.x = Math.PI / 2
    stage.adapterRoot.add(wire)
    function pose() {
      wire.position.set(state.stagger, state.height + 0.012, 60)
      train.setWire((s, inv, z) => new T.Vector3(state.stagger, state.height, z))
      wire.visible = !state.curve
      if (!state.curve) {
        train.place((s) => ({ x: 0, z: -s }), 0, { x: 0, z: 0 })
        return
      }
      // Largest change of yaw between adjacent bogie chords on Line 6.
      // Centre the first gangway at z=20 for repeatable inspection.
      const at = state.reverse ? 6258 : 17243.25
      const path = state.reverse ? returnFrame : frameAt
      const f = path(at - 20)
      const a = path(at - 20.1),
        b = path(at - 19.9)
      const tx = b.x - a.x,
        tz = b.z - a.z
      const length = Math.hypot(tx, tz)
      train.place(
        (s) => {
          const q = path(s)
          const dx = q.x - f.x,
            dz = q.z - f.z
          return { x: (tx * dz - tz * dx) / length, z: 20 - (tx * dx + tz * dz) / length }
        },
        at,
        { x: 0, z: 0 },
      )
    }
    pose()
    panel.addBinding(state, 'reverse', { label: 'Return track bend' }).on('change', pose)
    panel.addBinding(state, 'curve', { label: 'Sharpest curve' }).on('change', pose)
    function doors() {
      sim.doors = state.doors
      train.setDoors(state.doors, state.side)
    }
    panel.addBinding(state, 'doors', { label: 'Platform doors', min: 0, max: 1 }).on('change', doors)
    // The side changes only while the doors are shut, so shut them to turn them.
    panel.addBinding(state, 'side', { label: 'Platform side', options: { Left: -1, Right: 1 } }).on('change', () => {
      train.setDoors(0, state.side)
      doors()
    })
    const controls = panel.addFolder({ title: 'Driving cab' })
    controls.addBinding(sim, 'speed', { label: 'Speed (km/h)', min: 0, max: 100, step: 1 })
    controls.addBinding(sim, 'notch', { label: 'Notch', min: -8, max: 4, step: 1 })
    controls.addBinding(sim, 'reverser', {
      label: 'Reverser',
      options: { Reverse: -1, Neutral: 0, Forward: 1 },
    })
    panel.addBinding(state, 'height', { label: 'Wire height (m)', min: 4.85, max: 5.65 }).on('change', pose)
    panel.addBinding(state, 'stagger', { label: 'Stagger (m)', min: -0.45, max: 0.45 }).on('change', pose)
    panel
      .addBinding(state, 'lod', { label: 'Detail', options: { Automatic: -1, LOD0: 0, LOD1: 1, LOD2: 2 } })
      .on('change', () => {
        train.controller.forceLod = state.lod < 0 ? null : (state.lod as 0 | 1 | 2)
        if (train.saloon) train.saloon.controller.forceLod = train.controller.forceLod
      })
    // The Studio train stands still: the ride test feeds the strap pendulums from the cab
    // controls instead (notch to acceleration, speed to track shake).
    const ride = { on: false, lateral: 0 }
    const saloonFolder = panel.addFolder({ title: 'Saloon ride test', expanded: false })
    saloonFolder.addBinding(ride, 'on', { label: 'Drive straps' })
    saloonFolder.addBinding(ride, 'lateral', { label: 'Curve (m/s²)', min: -1.2, max: 1.2, step: 0.05 })
    const surfaces = buildConfigFolder(panel, 'reflections', { expanded: false })
    // Rolled edges on exterior, cab and saloon (src/train-bevel.ts). Train Width is the train's
    // band; the other sliders are shared with every bevelled master.
    const bevel = buildConfigFolder(panel, 'bevel', { expanded: false })
    const bevelView = { band: false }
    bevel.folder.addBinding(bevelView, 'band', { label: 'Show bevel band' }).on('change', () => {
      trainBevelUniforms.uBevelDebug.value = bevelView.band ? 1 : 0
    })
    return {
      presets: [
        { label: 'Approach', eye: [-5, 2.6, -6], target: [0, 2.12, 2.1], fov: 42 },
        { label: 'Driver', eye: [...driver.eye], target: [...driver.target], fov: driver.fov },
        { label: 'Door cameras', eye: [-0.782, 2.52, 1.115], target: [-0.782, 2.226, 0.562], fov: 30 },
        { label: 'Master', eye: [-0.572, 2.414, 1.209], target: [-0.917, 2.09, 0.883], fov: 43 },
        { label: 'Handset', eye: [-0.1, 2.24, 1.285], target: [0.173, 1.83, 0.943], fov: 49 },
        { label: 'Desk', eye: [0.91, 2.753, 1.873], target: [-0.16, 2.27, 0.614], fov: 48 },
        { label: 'Switches', eye: [-0.406, 2.536, 1.314], target: [-0.395, 2.062, 0.878], fov: 56 },
        { label: 'Crew door', eye: [0.27, 2.348, 1.309], target: [-1.39, 2.214, 1.23], fov: 69 },
        { label: 'Partition', eye: [0.32, 2.28, 0.426], target: [0.12, 2.183, 2.31], fov: 71 },
        { label: 'Seat', eye: [0.964, 2.54, 0.904], target: [-0.365, 2.114, 1.672], fov: 66 },
        { label: 'Cab face', eye: [0, 2.12, -6], target: [0, 2, 0], fov: 40 },
        { label: 'Saloon', eye: [0, 2.54, 4.35], target: [0.25, 2.27, 8], fov: 73 },
        { label: 'Saloon bench', eye: [-0.55, 2.2, 8.6], target: [1.2, 1.7, 10.6], fov: 62 },
        { label: 'Saloon door', eye: [1.1, 2.6, 8.1], target: [-1.43, 2.45, 7.75], fov: 64 },
        { label: 'Saloon straps', eye: [0.2, 2.75, 9.0], target: [0.8, 2.85, 11], fov: 55 },
        { label: 'Saloon ceiling', eye: [0, 1.9, 9], target: [0, 3.3, 12.5], fov: 70 },
        { label: 'Saloon gangway', eye: [0.3, 2.3, 16.5], target: [0, 2.1, 20], fov: 66 },
        { label: 'End door', eye: [0.15, 2.62, 21.35], target: [0, 2.45, 19.2], fov: 58 },
        { label: 'Gangway vestibule', eye: [0.05, 2.6, 20.25], target: [0, 2.35, 19.0], fov: 74 },
        { label: 'Saloon window', eye: [-4.2, 2.4, 9.2], target: [0, 2.3, 10.4], fov: 46 },
        { label: 'Platform', eye: [-4.7, 2.3, 2.9], target: [0, 2.28, 3.4], fov: 46 },
        { label: 'Bogie', eye: [-4, 0.65, 1.3], target: [0, 0.65, 3], fov: 36 },
        { label: 'Collector', eye: [-4.2, 5.6, 27.3], target: [0, 4.3, 30], fov: 39 },
        { label: 'Roof', eye: [-6, 10, -5], target: [0, 3.6, 12], fov: 41 },
        { label: 'Bellows', eye: [-3.7, 2.48, 19.47], target: [-1.3, 2.17, 20], fov: 62 },
        { label: 'AC unit', eye: [-4.91, 6.97, 3.35], target: [0, 4.03, 6.636], fov: 29 },
        { label: 'Tail', eye: [5, 2.3, 126], target: [0, 2.1, 118], fov: 42 },
        { label: 'Whole set', eye: [-74, 16, 4], target: [0, 2, 51], fov: 49 },
      ],
      update() {
        if (train.saloon) {
          const t = train.saloon.test
          t.on = ride.on
          t.speed = sim.speed
          t.lateral = ride.lateral
          t.accel = sim.notch > 0 ? 0.25 * sim.notch : sim.notch === -8 ? -1.3 : 0.15 * sim.notch
          // tools/train/saloon-shots.mjs holds a fixed acceleration for its swing stills.
          const hold = (window as { __saloonHold?: { accel: number; lateral: number } | null }).__saloonHold
          if (hold) Object.assign(t, { on: true, speed: 50 }, hold)
        }
        cab.update(sim, stage.camera.aspect)
        train.updateLod(stage.camera)
        cab.video(stage.renderer, stage.scene, stage.camera, train.cars)
      },
      dispose() {
        controls.dispose()
        saloonFolder.dispose()
        surfaces.dispose()
        bevel.dispose()
        trainBevelUniforms.uBevelDebug.value = 0
        train.dispose()
      },
    }
  },
}
