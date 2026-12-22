// DEBUG placeholders for the traffic police: a glowing ball on a short post at the kerb of
// every police-junction arm near the train, coloured by the signal. One draw call. To be
// replaced by police models.
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GROUND } from '../placement.ts'
import type { Control, Signal, TrafficGraph } from './types.ts'

const CAPACITY = 128
const COLOURS: Record<Signal, T.Color> = {
  go: new T.Color(0x20ff50),
  creep: new T.Color(0xffb000),
  stop: new T.Color(0xff2020),
}

/** The vertex colour keeps the post dark under the instance's signal colour. */
function tinted(geometry: T.BufferGeometry, value: number) {
  const colours = new Float32Array(geometry.attributes.position.count * 3).fill(value)
  geometry.setAttribute('color', new T.BufferAttribute(colours, 3))
  return geometry
}

export function createSignalLights(parent: T.Object3D, graph: TrafficGraph, control: Control) {
  const post = tinted(new T.CylinderGeometry(0.05, 0.05, 2.2, 6).translate(0, 1.1, 0), 0.03)
  const ball = tinted(new T.SphereGeometry(0.22, 10, 8).translate(0, 2.4, 0), 1)
  const mesh = new T.InstancedMesh(
    mergeGeometries([post, ball]),
    new T.MeshBasicMaterial({ vertexColors: true }),
    CAPACITY,
  )
  mesh.name = 'traffic-debug-signals'
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.userData.ownShadows = mesh.userData.noSpot = true
  mesh.setColorAt(0, COLOURS.stop)
  parent.add(mesh)

  const placed: { junction: number; arm: number }[] = []
  const matrix = new T.Matrix4()
  let atX = Infinity,
    atZ = Infinity,
    reach = 0

  function place(x: number, z: number, radius: number) {
    atX = x
    atZ = z
    reach = radius
    placed.length = 0
    const near = graph.junctions
      .filter((j) => j.control === 'police' && Math.hypot(j.x - x, j.z - z) < radius)
      .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))
    for (const j of near)
      for (const arm of j.arms) {
        if (arm.in < 0 || placed.length >= CAPACITY) continue
        // Traffic arrives heading back along the bearing; its kerb is to its left.
        const b = T.MathUtils.degToRad(arm.bearing),
          out = arm.width / 2 + 0.6
        matrix.makeTranslation(arm.x + Math.cos(b) * out, GROUND, arm.z + Math.sin(b) * out)
        mesh.setMatrixAt(placed.length, matrix)
        placed.push({ junction: j.id, arm: arm.index })
      }
    mesh.count = placed.length
    mesh.instanceMatrix.needsUpdate = true
  }

  return {
    update(t: number, x: number, z: number, radius: number) {
      if (radius !== reach || Math.hypot(x - atX, z - atZ) > 20) place(x, z, radius)
      placed.forEach((p, i) => mesh.setColorAt(i, COLOURS[control.signal(p.junction, p.arm, t)]))
      mesh.instanceColor!.needsUpdate = true
    },
    dispose() {
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
      mesh.dispose()
    },
  }
}
