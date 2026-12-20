import * as T from 'three'
import { createTrain } from '../../../src/train'
import { createSaloon } from '../../../src/saloon'
import { createCab } from '../../../src/cab'
import { frameAt } from '../../../src/stationbend'
import { returnFrame } from '../../../src/return-track'
import { buildConfigFolder } from '../../../src/editor/panel'
import { Sim } from '../../../src/sim'
import { reflect } from '../../../src/nightlight'
import type { StudioAdapter } from './types'

export const adapter: StudioAdapter = {
  id: 'train',
  label: 'Train',
  group: 'Assets',
  summary: 'MRT Line 6 exterior',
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
    cab.update(new Sim())
    train.cars[0].add(cab.group)
    const rear = cab.group.clone()
    rear.rotation.y = Math.PI
    rear.position.z = 120
    train.cars[5].add(rear)
    stage.adapterRoot.add(train.group)
    const state = { curve: false, reverse: false, doors: 0, height: 5.25, stagger: 0.2, lod: -1 }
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
    panel
      .addBinding(state, 'doors', { label: 'Platform doors', min: 0, max: 1 })
      .on('change', () => train.setDoors(state.doors))
    panel.addBinding(state, 'height', { label: 'Wire height (m)', min: 4.85, max: 5.65 }).on('change', pose)
    panel.addBinding(state, 'stagger', { label: 'Stagger (m)', min: -0.45, max: 0.45 }).on('change', pose)
    panel
      .addBinding(state, 'lod', { label: 'Detail', options: { Automatic: -1, LOD0: 0, LOD1: 1, LOD2: 2 } })
      .on('change', () => {
        train.controller.forceLod = state.lod < 0 ? null : (state.lod as 0 | 1 | 2)
      })
    const surfaces = buildConfigFolder(panel, 'reflections', { expanded: false })
    return {
      presets: [
        { label: 'Approach', eye: [-5, 2.6, -6], target: [0, 2.12, 2.1], fov: 42 },
        { label: 'Cab face', eye: [0, 2.12, -6], target: [0, 2, 0], fov: 40 },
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
        train.updateLod(stage.camera)
      },
      dispose() {
        surfaces.dispose()
        train.dispose()
      },
    }
  },
}
