// From the project root: node tools/road-preview-3d/export-props.mjs
// Writes every roadside prop (src/roads/props-models.ts), LOD0 (near) and LOD1 (mid), side by side
// in a row along +X, to tools/road-preview-3d/props.glb for a look in Blender. Blender has no texture
// arrays, so each texture layer (src/roads/props-layers.ts) is its own double-sided material with
// the PNGs from tools/road-textures/process-props.mjs embedded (colour, normal; the print atlas).
// UVs as in the game; COLOR_0 is the vertex colour times the layer's gain (clamped to 1), so that
// texture x COLOR_0 is what the game shows. Foliage is mapped from three sides in the game; here
// it has per-face UVs, which show seams. Node runs the TypeScript directly (type stripping).
import * as T from 'three'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { PropMesh } from '../../src/roads/props-kit.ts'
import { DETAIL_MEAN, LAYER, PROP_LAYERS } from '../../src/roads/props-layers.ts'
import {
  GUARD,
  POLE,
  RAILING,
  advertBoard,
  bollard,
  cable,
  cableCoil,
  drainGrate,
  guardBay,
  lampPost,
  railingBay,
  sapling,
  shrub,
  utilityPole,
  wire,
} from '../../src/roads/props-models.ts'

const OUT = 'tools/road-preview-3d/props.glb'
const TEXTURES = 'tools/road-preview-3d/props-textures'

/** name, mesh, in the prop's own frame (+X toward the road, so the row runs along Z there). */
const items = []
const add = (name, mesh) => items.push({ name, mesh })

// Messy poles 0 (street light), 1 (transformer), 2, 5 (two cans); clean poles 12 (old bill), 13 (transformer).
for (const v of [0, 1, 2, 5, POLE.messy, POLE.messy + 1]) {
  const name = `utility-pole-${v < POLE.messy ? 'messy' : 'clean'}-${v}`
  add(`${name}_LOD0`, utilityPole('near', v))
  add(`${name}_LOD1`, utilityPole('mid', v))
}
add('lamp-post_LOD0', lampPost('near'))
add('lamp-post_LOD1', lampPost('mid'))
for (const v of [0, 3]) add(`advert-board-${v}_LOD0`, advertBoard('near', v))
add('advert-board_LOD1', advertBoard('mid', 0))
for (const lod of ['near', 'mid']) {
  const m = new PropMesh()
  for (let k = 0; k < 3; k++)
    railingBay(m, new T.Vector3(0, 0, k * RAILING.bay), new T.Vector3(0, 0, (k + 1) * RAILING.bay), lod, k === 2)
  add(`metro-railing-3-bays_${lod === 'near' ? 'LOD0' : 'LOD1'}`, m)
}
for (const lod of ['near', 'mid']) {
  const m = new PropMesh()
  for (let k = 0; k < 3; k++)
    guardBay(m, new T.Vector3(0, 0, k * GUARD.bay), new T.Vector3(0, 0, (k + 1) * GUARD.bay), lod, k === 1 ? undefined : k, k === 2)
  add(`guard-rail-3-bays_${lod === 'near' ? 'LOD0' : 'LOD1'}`, m)
}
add('drain-grate_LOD0', drainGrate())
add('bollard_LOD0', bollard())
for (const size of [0, 1, 2]) add(`sapling-size${size}_LOD0`, sapling(size, size / 2))
for (const size of [0, 1, 2]) add(`shrub-size${size}_LOD0`, shrub(size, size / 2))
for (const [name, va, vb] of [
  ['messy', 2, 7],
  ['clean', POLE.messy, POLE.messy + 2],
]) {
  // Two poles 32 m apart with their wires, as placed along a footpath (as src/roads/props.ts does,
  // without its random sags): the messy poles' extra cables only between two messy poles.
  const both = va < POLE.messy && vb < POLE.messy
  const m = new PropMesh()
  m.append(utilityPole('near', va).done(), new T.Matrix4())
  m.append(utilityPole('near', vb).done(), new T.Matrix4().makeTranslation(0, 0, 32))
  const wires = new PropMesh()
  POLE.wires.forEach((w, j) => {
    if (w.messy && !both) return
    const from = new T.Vector3(w.x, w.y, 0),
      to = new T.Vector3(w.x, w.y, 32)
    const sag = Math.min(w.sag * (32 / 35) * (j % 4 === 1 ? 1.5 : 0.9), w.y - 3.2)
    const segments = Math.round(Math.min(12, Math.max(6, 5 + sag * 2.2)))
    if (j < POLE.power) wire(wires, from, to, sag, w.r, segments)
    else if (w.r < 0.03) cable(wires, from, to, sag, w.r, segments)
    else for (let n = 0; n < 3; n++) cable(wires, from.clone().setY(w.y + (n - 1) * w.r * 0.9), to.clone().setY(w.y + (n - 1) * w.r * 0.9), sag * (1 + (n - 1) * 0.04), w.r * 0.55, segments)
    if (both && j === 12) {
      const t = 0.4
      cableCoil(wires, new T.Vector3(w.x, w.y - 4 * sag * t * (1 - t) - w.r, 32 * t), new T.Vector3(0.5, 0, 0.87), new T.Vector3(0, -1, 0), 0.25, 2, 0.012, 5)
    }
  })
  console.log(`span ${name}: ${wires.triangles} wire triangles`)
  m.append(wires.done(), new T.Matrix4())
  add(`pole-span-32m-${name}_LOD0`, m)
}

// ------------------------------------------------------------------ GLB
const chunks = []
let byteLength = 0
const views = [],
  accessors = [],
  meshes = [],
  nodes = []
function view(array, target) {
  const bytes = Buffer.isBuffer(array) ? array : Buffer.from(array.buffer, array.byteOffset, array.byteLength)
  const pad = (4 - (bytes.length % 4)) % 4
  chunks.push(bytes, Buffer.alloc(pad))
  views.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length, ...(target ? { target } : {}) })
  byteLength += bytes.length + pad
  return views.length - 1
}

// ------------------------------------------------------------------ materials, one a layer
const images = [],
  textures = [],
  materials = []
const REPEAT = 0,
  CLAMP = 1
const samplers = [
  { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 },
  { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 },
]
function texture(file, sampler) {
  const path = `${TEXTURES}/${file}`
  if (!existsSync(path)) return undefined
  images.push({ name: file.replace('.png', ''), mimeType: 'image/png', bufferView: view(readFileSync(path)) })
  textures.push({ source: images.length - 1, sampler })
  return textures.length - 1
}
const ROUGH = [0.75, 0.45, 0.6, 0.92, 0.8, 0.7, 0.85, 0.65, 0.72]
const missingTextures = []
for (const [i, l] of PROP_LAYERS.entries()) {
  const m = { name: 'prop-' + l.name, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: ROUGH[i] } }
  if (i === LAYER.print) {
    const t = texture('prints.png', CLAMP)
    if (t !== undefined) m.pbrMetallicRoughness.baseColorTexture = { index: t }
    else missingTextures.push('prints.png')
  } else if (i !== LAYER.plain) {
    const c = texture(`${l.name}-color.png`, REPEAT),
      n = texture(`${l.name}-normal.png`, REPEAT)
    if (c !== undefined) m.pbrMetallicRoughness.baseColorTexture = { index: c }
    else missingTextures.push(`${l.name}-color.png`)
    if (n !== undefined) m.normalTexture = { index: n }
  } else {
    // The plain layer is flat DETAIL_MEAN in the game: the same as a factor here.
    m.pbrMetallicRoughness.baseColorFactor = [DETAIL_MEAN, DETAIL_MEAN, DETAIL_MEAN, 1]
  }
  materials.push(m)
}
/** Gain the game applies to a layer's texture: detail layers are stored round DETAIL_MEAN. */
const gain = (layer) => (layer === LAYER.print ? 1 : 1 / DETAIL_MEAN)
function accessor(array, type, componentType, target, minmax = false) {
  const size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type]
  const a = { bufferView: view(array, target), componentType, count: array.length / size, type }
  if (minmax) {
    a.min = [Infinity, Infinity, Infinity]
    a.max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < array.length; i += 3)
      for (let k = 0; k < 3; k++) {
        a.min[k] = Math.min(a.min[k], array[i + k])
        a.max[k] = Math.max(a.max[k], array[i + k])
      }
  }
  accessors.push(a)
  return accessors.length - 1
}

// Side by side along +X; runs and the wire span lie along Z.
let x = 0
const report = []
for (const { name, mesh } of items) {
  const g = mesh.done()
  const box = new T.Box3().setFromArray(g.position)
  const width = box.max.x - box.min.x
  const ARRAY = 34962,
    INDEX = 34963
  const colour = Float32Array.from(g.color, (c, i) => Math.min(1, c * gain(g.layer[Math.floor(i / 3)])))
  const attributes = {
    POSITION: accessor(g.position, 'VEC3', 5126, ARRAY, true),
    NORMAL: accessor(g.normal, 'VEC3', 5126, ARRAY),
    TEXCOORD_0: accessor(g.uv, 'VEC2', 5126, ARRAY),
    COLOR_0: accessor(colour, 'VEC3', 5126, ARRAY),
  }
  // One primitive a layer, sharing the vertices.
  const byLayer = new Map()
  for (let t = 0; t < g.index.length; t += 3) {
    const layer = g.layer[g.index[t]]
    if (!byLayer.has(layer)) byLayer.set(layer, [])
    byLayer.get(layer).push(g.index[t], g.index[t + 1], g.index[t + 2])
  }
  const primitives = [...byLayer].sort((a, b) => a[0] - b[0]).map(([layer, list]) => ({
    attributes,
    indices: accessor(new Uint32Array(list), 'SCALAR', 5125, INDEX),
    material: layer,
  }))
  meshes.push({ name, primitives })
  x += -box.min.x
  nodes.push({ name, mesh: meshes.length - 1, translation: [x, 0, 0] })
  report.push(`${name.padEnd(34)} ${String(g.index.length / 3).padStart(6)} triangles  x ${x.toFixed(2)}  ${[...byLayer.keys()].map((l) => PROP_LAYERS[l].name).join(', ')}`)
  x += box.max.x + 1.2 + Math.max(0, 0.6 - width)
}

const json = {
  asset: { version: '2.0', generator: 'Dhaka Metro road props' },
  scene: 0,
  scenes: [{ name: 'Road props', nodes: nodes.map((_, i) => i) }],
  nodes,
  meshes,
  materials,
  ...(textures.length ? { textures, images, samplers } : {}),
  accessors,
  bufferViews: views,
  buffers: [{ byteLength }],
}
const bin = Buffer.concat(chunks)
let text = Buffer.from(JSON.stringify(json))
text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)])
const header = Buffer.alloc(12)
header.writeUInt32LE(0x46546c67, 0)
header.writeUInt32LE(2, 4)
header.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8)
const chunkHead = (length, type) => {
  const b = Buffer.alloc(8)
  b.writeUInt32LE(length, 0)
  b.writeUInt32LE(type, 4)
  return b
}
writeFileSync(OUT, Buffer.concat([header, chunkHead(text.length, 0x4e4f534a), text, chunkHead(bin.length, 0x004e4942), bin]))
console.log(report.join('\n'))
console.log(OUT, (12 + 16 + text.length + bin.length) / 1024 | 0, 'KiB,', items.length, 'props,', images.length, 'images')
if (missingTextures.length) console.warn('no PNG yet (run tools/road-textures/process-props.mjs): ' + missingTextures.join(', '))
