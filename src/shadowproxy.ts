// What casts and receives the sun's shadows beyond what each model asks for itself:
// simple caster-only blocks standing in for the buildings, the shadow flags of streamed
// scenery, and a painted shade under the viaduct for where the shadow maps have ended.
import * as T from 'three'
import { GROUND } from './city'
import { BUILDING, type Corridor, type Feature } from './corridor'
import { line6 } from './route'
import { specBasics } from './buildingspec.ts'
import { DECK_HALF, deckHalfAt } from './placement.ts'
import { resolveDims } from './buildinggen/facade'
import { ROAD } from './corridor'
import { useBuildingKit } from './buildingkit/game/flag.ts'
import { kitBuilding, roofOf } from './buildingkit/game/map.ts'

/** Buildings this far past the end of the shadows can still throw one into view. */
const REACH = 220
/** How far the blocks stand inside the mapped walls. */
const INSET = 0.3
const CELL = 600

/** Adds one building's walls and roof, pulled in from the mapped outline. */
function block(feature: Feature, ox: number, oz: number, position: number[], index: number[], kit: ReturnType<typeof kitBuilding>) {
  // A kit building may stand back inside its mapped outline: its block must not stand in front of it.
  const ring = kit ? Float32Array.from(kit.plan.footprint.flatMap((p) => [p.x + ox, p.z + oz])) : feature.rings[0],
    n = ring.length / 2
  if (n < 3) return
  const points = Array.from({ length: n }, (_, i) => new T.Vector2(ring[i * 2] - ox, ring[i * 2 + 1] - oz))
  // Make the outline run one way round, so that the faces point outwards.
  if (!T.ShapeUtils.isClockWise(points)) points.reverse()
  const inner = points.map((p, i) => {
    const before = points[(i + n - 1) % n],
      after = points[(i + 1) % n]
    // Inward normals of the two edges that meet here.
    const a = new T.Vector2(p.y - before.y, before.x - p.x).normalize(),
      b = new T.Vector2(after.y - p.y, p.x - after.x).normalize()
    const reach = INSET / Math.max(0.5, 1 + a.dot(b))
    return a.add(b).multiplyScalar(reach).add(p)
  })
  // The roof of the building that stands here, which is rounded to whole storeys.
  const roofY = kit ? roofOf(kit.plan) : resolveDims({ ...specBasics(feature), footprint: [] }).roofY
  const top = GROUND + roofY + 0.5,
    bottom = GROUND - 0.5,
    base = position.length / 3
  for (const p of inner) position.push(p.x, bottom, p.y, p.x, top, p.y)
  for (let i = 0; i < n; i++) {
    const a = base + i * 2,
      b = base + ((i + 1) % n) * 2
    index.push(a, b, a + 1, a + 1, b, b + 1)
  }
  for (const [i, j, k] of T.ShapeUtils.triangulateShape(inner.slice(), [])) {
    const a = inner[i],
      up = (inner[j].y - a.y) * (inner[k].x - a.x) - (inner[j].x - a.x) * (inner[k].y - a.y) > 0
    index.push(base + i * 2 + 1, base + (up ? j : k) * 2 + 1, base + (up ? k : j) * 2 + 1)
  }
}

/** The blocks of one chunk, a mesh per patch of ground so that each cascade draws few. */
function blocks(corridor: Corridor, j: number, material: T.Material) {
  const useKit = useBuildingKit()
  const roads = corridor.features(j).flatMap((f) => (f.kind === ROAD ? [f.rings[0]] : []))
  const group = new T.Group()
  const [ox, oz] = corridor.origin(j)
  group.position.set(ox, 0, oz)
  const cells = new Map<string, { position: number[]; index: number[] }>()
  for (const f of corridor.features(j)) {
    if (f.kind !== BUILDING) continue
    const key = Math.floor((f.rings[0][0] - ox) / CELL) + ',' + Math.floor((f.rings[0][1] - oz) / CELL)
    let cell = cells.get(key)
    if (!cell) cells.set(key, (cell = { position: [], index: [] }))
    block(f, ox, oz, cell.position, cell.index, useKit ? kitBuilding(f, ox, oz, corridor.middle(j), roads) : null)
  }
  for (const { position, index } of cells.values()) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
    geometry.setIndex(index)
    geometry.computeBoundingSphere()
    const mesh = new T.Mesh(geometry, material)
    mesh.castShadow = true
    mesh.matrixAutoUpdate = false
    group.add(mesh)
  }
  return group
}

/** A soft dark band on the street below the viaduct, faded in where real shadows fade out. */
function viaductShade(from: { value: number }) {
  const position: number[] = [],
    across: number[] = [],
    index: number[] = []
  const offsets = [-7.5, -4.5, 4.5, 7.5]
  const STEP = 20
  for (let s = -300, i = 0; s <= line6.length + 300; s += STEP, i++) {
    const f = line6.frame(s)
    const wider = deckHalfAt(s) - DECK_HALF
    offsets.forEach((at, k) => {
      // The middle of the deck lies 2.15 m right of the surveyed track.
      const u = at + Math.sign(at) * wider
      position.push(f.x - f.dirZ * (2.15 + u), GROUND + 0.03, f.z + f.dirX * (2.15 + u))
      across.push(k === 0 || k === 3 ? 0 : 1)
    })
    if (i)
      for (let k = 0; k < 3; k++) {
        const a = (i - 1) * 4 + k
        index.push(a, a + 1, a + 4, a + 4, a + 1, a + 5)
      }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('across', new T.Float32BufferAttribute(across, 1))
  geometry.setIndex(index)
  const material = new T.ShaderMaterial({
    fog: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.fog), from },
    vertexShader: `
      attribute float across;
      varying float vAcross;
      #include <fog_pars_vertex>
      void main() {
        vAcross = across;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    // Black under the fog's own blend darkens the street by the same share at any distance.
    fragmentShader: `
      uniform float from;
      varying float vAcross;
      #include <fog_pars_fragment>
      void main() {
        float amount = 0.3 * vAcross * smoothstep(0.82 * from, from, 1.0 / gl_FragCoord.w);
        gl_FragColor = vec4(0.0, 0.0, 0.0, amount);
        #include <fog_fragment>
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Viaduct shade'
  mesh.frustumCulled = false
  return mesh
}

/**
 * three.js shares one depth material between all plain casters, and builds its shader for
 * whatever instancing, face side and texture map it happens to meet first. Drawing each
 * kind once, in turn, keeps a new one from being compiled during play.
 */
function warmup() {
  const group = new T.Group()
  const point = new T.BufferGeometry()
  point.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(9), 3))
  const map = new T.DataTexture(new Uint8Array(4), 1, 1)
  map.needsUpdate = true
  const kinds = [null, map].flatMap((map) =>
    [T.FrontSide, T.BackSide, T.DoubleSide].map((side) => new T.MeshBasicMaterial({ side, map })),
  )
  const add = (mesh: T.Mesh) => {
    mesh.castShadow = true
    mesh.frustumCulled = false
    group.add(mesh)
  }
  const plain = (material: T.Material) => add(new T.Mesh(point, material))
  plain(kinds[0])
  for (const material of kinds)
    for (const coloured of [false, true]) {
      const many = new T.InstancedMesh(point, material, 1)
      if (coloured) many.setColorAt(0, new T.Color())
      add(many)
      plain(material)
    }
  return group
}

export function createShadowScene(renderer: T.WebGLRenderer, scene: T.Scene, world: T.Object3D, corridor: Corridor) {
  const root = new T.Group()
  root.name = 'Shadow casters'
  root.userData.noSpot = true
  // Seen only by the shadow passes: hidden while the colour pass gathers what to draw.
  root.visible = false
  world.add(root)
  // The shaders are keyed by the light count, so warm them again when it changes.
  const warm = warmup()
  let warmed = 0
  const shadows = renderer.shadowMap,
    draw = shadows.render
  shadows.render = function (...args: Parameters<typeof draw>) {
    const lights = args[0].length
    // The reflection probes call this too, with the shadow passes switched off.
    const cold = shadows.autoUpdate && lights > 0 && lights !== warmed
    if (cold) {
      root.add(warm)
      warm.updateMatrixWorld(true)
      warmed = lights
    }
    root.visible = true
    try {
      draw.apply(shadows, args)
    } finally {
      root.visible = false
      root.remove(warm)
    }
  }
  const material = new T.MeshBasicMaterial()
  const built = new Map<number, T.Group>()
  const from = { value: 180 }
  let shade = viaductShade(from)
  world.add(shade)

  const seen = new WeakSet<T.Object3D>([root])
  /** Lets scenery that has just appeared receive shadows, and instances and landmarks cast. */
  function flag(object: T.Object3D, cast: boolean) {
    if (object.userData.ownShadows) return
    cast ||= object.name === 'Landmarks'
    const mesh = object as T.Mesh
    const type = (mesh.material as T.Material | undefined)?.type
    if (type === 'MeshLambertMaterial' || type === 'MeshStandardMaterial') {
      mesh.receiveShadow = true
      if (cast || (mesh as T.InstancedMesh).isInstancedMesh) mesh.castShadow = true
    }
    for (const child of object.children) flag(child, cast)
  }

  /** Keeps the blocks around the train. True when what casts has changed. */
  function update(at: number, range: number, all = false) {
    from.value = range
    let changed = false
    for (const child of world.children) {
      if (seen.has(child)) continue
      seen.add(child)
      flag(child, false)
      changed = true
    }
    // The ground plane lies outside the world group.
    for (const child of scene.children) {
      if (seen.has(child)) continue
      seen.add(child)
      if ((child as T.Mesh).isMesh) flag(child, false)
    }
    const near = (j: number, slack: number) => Math.abs(corridor.middle(j) - at) <= range + REACH + slack
    for (const [j, group] of built) {
      if (near(j, 150)) continue
      root.remove(group)
      for (const mesh of group.children) (mesh as T.Mesh).geometry.dispose()
      built.delete(j)
      changed = true
    }
    for (;;) {
      // Nearest first, one a frame unless everything is wanted at once.
      let best = -1
      for (let j = 0; j < corridor.count; j++)
        if (!built.has(j) && near(j, 0) && (best < 0 || Math.abs(corridor.middle(j) - at) < Math.abs(corridor.middle(best) - at)))
          best = j
      if (best < 0) break
      const group = blocks(corridor, best, material)
      built.set(best, group)
      root.add(group)
      changed = true
      if (!all) break
    }
    return changed
  }

  /** The buildings of these chunks have changed (the Studio's live view). */
  function refresh(chunks: Iterable<number>) {
    for (const j of chunks) {
      const old = built.get(j)
      if (!old) continue
      root.remove(old)
      for (const mesh of old.children) (mesh as T.Mesh).geometry.dispose()
      const group = blocks(corridor, j, material)
      built.set(j, group)
      root.add(group)
      group.updateMatrixWorld(true)
    }
  }

  /** For a world that is thrown away: the warm-up meshes are never in its tree, so nothing else frees them. */
  function dispose() {
    const maps = new Set<T.Texture>()
    warm.traverse((o) => {
      const mesh = o as T.Mesh
      if (!mesh.isMesh) return
      mesh.geometry.dispose()
      const material = mesh.material as T.MeshBasicMaterial
      if (material.map) maps.add(material.map)
      material.dispose()
      if ((mesh as T.InstancedMesh).isInstancedMesh) (mesh as T.InstancedMesh).dispose()
    })
    for (const map of maps) map.dispose()
  }

  /** The line was edited while the world stands (the Studio). */
  function reline() {
    world.remove(shade)
    shade.geometry.dispose()
    ;(shade.material as T.Material).dispose()
    world.add((shade = viaductShade(from)))
  }

  return { update, refresh, reline, dispose }
}
