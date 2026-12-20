// Dump the actual Three rig in its rest pose for the editable Blender scene.
// The GLB is exported before these inspection-only parts are added.
import * as T from 'three'
import { pantograph } from '../../src/collector.ts'
import { gangways } from '../../src/gangways.ts'

const rig = pantograph()
const links = rig.group.getObjectByName('Collector links')
const rods = []
const m = new T.Matrix4(),
  color = new T.Color()
for (let i = 0; i < links.count; i++) {
  links.getMatrixAt(i, m)
  links.getColorAt(i, color)
  const end = (y) => new T.Vector3(0, y, 0).applyMatrix4(m).toArray()
  rods.push([end(-0.5), end(0.5), new T.Vector3().setFromMatrixColumn(m, 0).length(), color.getHexString()])
}
const bars = []
rig.carbon.updateMatrix()
for (let i = 0; i < rig.carbon.count; i++) {
  rig.carbon.getMatrixAt(i, m)
  const center = new T.Vector3().setFromMatrixPosition(m).applyMatrix4(rig.carbon.matrix)
  const { width, height, depth } = rig.carbon.geometry.parameters
  bars.push([...center.toArray(), width, height, depth, rig.carbon.material.color.getHexString()])
}
const solid = []
for (const name of ['Collector joints', 'Collector brackets']) {
  const mesh = rig.group.getObjectByName(name)
  const { position } = mesh.geometry.attributes
  const index = mesh.geometry.index?.array
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m)
    mesh.getColorAt(i, color)
    for (let j = 0; j < (index?.length ?? position.count); j += 3) {
      const corners = [0, 1, 2].map((k) =>
        new T.Vector3().fromBufferAttribute(position, index ? index[j + k] : j + k).applyMatrix4(m).toArray(),
      )
      solid.push([corners, color.getHexString()])
    }
  }
}
const bellows = gangways([new T.Group(), new T.Group()])
const { position: p, color: c } = bellows.mesh.geometry.attributes
const indices = bellows.mesh.geometry.index.array
const faces = []
for (let j = 0; j < indices.length; j += 6) {
  const ids = [0, 1, 2, 5].map((i) => indices[j + i])
  const pts = ids.map((i) => new T.Vector3().fromBufferAttribute(p, i).toArray())
  faces.push([pts, color.fromBufferAttribute(c, ids[0]).getHexString()])
}
process.stdout.write(JSON.stringify({ rods, bars, faces, solid }))
