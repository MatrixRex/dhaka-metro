// Studio Workbench adapter: procedural Dhaka trees, forest LOD preview, live lod.json editor & texture drop.
import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
// @ts-expect-error -- virtual module served by tools/studio/vite-editor-plugin.ts
import { atlas as initialAtlas, files as initialFiles } from 'virtual:tree-assets'
import { buildConfigFolder } from '../../../src/editor/panel'
import {
  LOD_PX,
  PRESETS,
  Rng,
  SPECIES_IDS,
  SPECIES_LABEL,
  ALPHA_TEST,
  TreeKit,
  boundingRadius,
  loadTreeTextures,
  lodWeights,
  projScale,
  screenPx,
  type AtlasMeta,
  type LodWeights,
  type SpeciesId,
  type TreeAsset,
  type TreeTextureSet,
} from '../../../src/treegen/index'
import type { CameraPreset, MountedAdapter, StudioAdapter, StudioStage } from './types'

interface TreeFiles {
  foliage: string
  barkBroad: string
  barkBroadNormal: string
  barkPalm: string
  barkPalmNormal: string
  barkKathbadam?: string
  barkKathbadamNormal?: string
  foliageKathbadam?: string
}

interface TextureUpdatedEvent {
  slot?: string
  saved?: string | null
  ts?: number
}

interface PromptTemplates {
  template: string
  topview: string
  frond: string
}

type SceneMode = 'single' | 'forest'
type LodOverride = 'auto' | 'near' | 'mid' | 'far'

const DEG = Math.PI / 180
const FOREST_COUNT = 360
const FOREST_SEEDS: Record<SpeciesId, number> = {
  mango: 101,
  krishnachura: 202,
  raintree: 303,
  coconut: 404,
  debdaru: 505,
  kathbadam: 606,
  mehegani: 707,
  bush: 808,
  tallbush: 909,
}

const DROP_SLOTS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'mango', label: 'Mango' },
  { id: 'krishnachura', label: 'Krishna. (flower)' },
  { id: 'krishnachura-green', label: 'Krishna. (green)' },
  { id: 'raintree', label: 'Raintree' },
  { id: 'debdaru', label: 'Debdaru' },
  { id: 'mehegani', label: 'Mehegani' },
  { id: 'bush', label: 'Bush' },
  { id: 'kathbadam', label: 'Kathbadam' },
  { id: 'bark-broadleaf', label: 'Bark broadleaf' },
  { id: 'bark-palm', label: 'Bark palm' },
  { id: 'bark-kathbadam', label: 'Bark kathbadam' },
  { id: 'coconut', label: 'Coconut frond' },
]

const PROMPT_DEFAULTS: Record<SpeciesId, { size: string; leaves: string; extras: string; bark: string }> = {
  mango: {
    size: '70 cm',
    leaves: 'glossy dark green lance-shaped leaves arranged in rosettes at twig tips',
    extras: 'no flowers, no fruit',
    bark: 'grey-brown, slightly rough woody twigs',
  },
  krishnachura: {
    size: '80 cm',
    leaves: 'bipinnate feathery bright green fern-like leaves with tiny oval leaflets',
    extras: 'clusters of vivid scarlet-orange flamboyant flowers on the outer half',
    bark: 'pale grey-brown smooth-to-lightly-textured slender twigs',
  },
  raintree: {
    size: '90 cm',
    leaves: 'wide bipinnate dark green compound leaves with rounded leaflets',
    extras: 'small soft pink powder-puff flowers scattered sparsely',
    bark: 'dark grey-brown woody twigs',
  },
  coconut: {
    size: '3.5 m',
    leaves: 'long arching pinnate palm frond with narrow pointed glossy green leaflets',
    extras: 'no flowers, no fruit',
    bark: 'fibrous yellow-green central rachis',
  },
  debdaru: {
    size: '60 cm',
    leaves: 'narrow lanceolate glossy green leaves with wavy margins growing alternately',
    extras: 'no flowers, no fruit',
    bark: 'dark brownish-grey thin drooping twig',
  },
  mehegani: {
    size: '90 cm',
    leaves: 'pinnate compound leaves of 6-10 glossy dark green leaflets, each leaflet 8-12 cm, ovate-lanceolate with a pointed tip, paired along a central rachis',
    extras: 'no flowers, no fruit',
    bark: 'grey-brown thin woody twigs, lightly fissured',
  },
  bush: {
    size: '45 cm',
    leaves: 'simple ovate leaves 4-7 cm with finely toothed edges and a pointed tip, alternate in two rows along thin arching shoots, mid green with fresh lime-green young leaves at the tips',
    extras: 'no flowers, no fruit',
    bark: 'thin green-brown young shoots turning grey-brown and woody lower down',
  },
  tallbush: {
    size: '45 cm',
    leaves: 'simple ovate leaves 4-7 cm with finely toothed edges and a pointed tip, alternate in two rows along thin arching shoots, mid green with fresh lime-green young leaves at the tips',
    extras: 'no flowers, no fruit',
    bark: 'thin green-brown young shoots turning grey-brown and woody lower down',
  },
  kathbadam: {
    size: '1.3 m',
    leaves: 'large obovate glossy dark green leaves 15-25 cm with pale veins, in star-shaped rosettes of 6-9 at every shoot tip, a few turning yellow or red-orange',
    extras: 'no flowers, no fruit',
    bark: 'grey-brown smooth twigs, forking in a flat fan',
  },
}

const PRESETS_LIST: CameraPreset[] = [
  { label: 'Single Hero', eye: [11, 7.5, 19], target: [0, 5.8, 0], fov: 42 },
  { label: 'Wide Crown', eye: [22, 9, 44], target: [0, 8, 0], fov: 42 },
  { label: 'Crown Close', eye: [6.5, 11, 8.5], target: [0, 8.2, 0], fov: 40 },
  { label: 'Trunk & Bark', eye: [3.2, 2.2, 4.6], target: [0, 2.4, 0], fov: 40 },
  { label: 'Forest Edge', eye: [18, 8.5, 50], target: [0, 6.5, 6], fov: 44 },
  { label: 'Forest High', eye: [32, 34, 62], target: [0, 4.5, 0], fov: 44 },
]

const STYLE_ID = 'data-studio-tree-drop'

function ensureDropStyles(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[${STYLE_ID}]`)) return
  const style = document.createElement('style')
  style.setAttribute(STYLE_ID, '')
  style.textContent = `
.dm-tree-drop {
  margin: 6px 4px 4px;
  padding: 7px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.16);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dm-tree-drop-hdr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dm-tree-drop-title {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: rgba(214, 219, 226, 0.78);
}
.dm-tree-prompt-row {
  display: flex;
  gap: 4px;
}
.dm-tree-prompt-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: #32343b;
  color: #e6e7eb;
  font: 600 10px/1 var(--font-sans, system-ui, sans-serif);
  height: 20px;
  padding: 0 7px;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease;
}
.dm-tree-prompt-btn:hover {
  background: #3e414a;
  border-color: rgba(255, 255, 255, 0.22);
}
.dm-tree-slot-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}
.dm-tree-slot {
  position: relative;
  height: 54px;
  border: 1px dashed rgba(255, 255, 255, 0.18);
  border-radius: 5px;
  overflow: hidden;
  cursor: pointer;
  background-color: #1c1d22;
  background-image:
    linear-gradient(45deg, rgba(255, 255, 255, 0.04) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(255, 255, 255, 0.04) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(255, 255, 255, 0.04) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(255, 255, 255, 0.04) 75%);
  background-size: 12px 12px;
  background-position: 0 0, 0 6px, 6px -6px, -6px 0;
  transition: border-color 120ms ease, box-shadow 120ms ease, opacity 120ms ease;
  user-select: none;
}
.dm-tree-slot:hover {
  border-color: rgba(255, 255, 255, 0.34);
}
.dm-tree-slot.is-over {
  border-style: solid;
  border-color: #2fb386;
  box-shadow: 0 0 0 2px rgba(47, 179, 134, 0.28);
}
.dm-tree-slot.is-busy {
  opacity: 0.65;
  pointer-events: none;
  border-color: #d9a441;
}
.dm-tree-slot.is-ok {
  border-style: solid;
  border-color: rgba(47, 179, 134, 0.65);
}
.dm-tree-slot.is-err {
  border-style: solid;
  border-color: rgba(226, 109, 99, 0.72);
}
.dm-tree-slot-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
.dm-tree-slot-lbl {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 2px 4px;
  font-size: 9.5px;
  font-weight: 600;
  color: #f0f2f5;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.78));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
.dm-tree-slot-tag {
  position: absolute;
  top: 3px;
  right: 3px;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  background: rgba(0, 0, 0, 0.7);
  color: #e6e7eb;
  pointer-events: none;
}
.dm-tree-slot.is-busy .dm-tree-slot-tag {
  color: #f7c966;
}
.dm-tree-slot.is-ok .dm-tree-slot-tag {
  color: #6ee7b7;
}
.dm-tree-slot.is-err .dm-tree-slot-tag {
  color: #fca5a5;
}
.dm-tree-drop-status {
  min-height: 14px;
  font-size: 10px;
  line-height: 1.3;
  color: rgba(214, 219, 226, 0.72);
  word-break: break-word;
  white-space: pre-wrap;
}
.dm-tree-drop-status[data-kind='ok'] {
  color: #7fe3be;
}
.dm-tree-drop-status[data-kind='err'] {
  color: #f4a49d;
}
.dm-tree-drop-hint {
  font-size: 9.5px;
  color: rgba(154, 160, 171, 0.78);
}
`
  document.head.appendChild(style)
}

function getFolderBody(el: HTMLElement): HTMLElement {
  return (el.querySelector('.tp-fldv_c') as HTMLElement | null) ?? el
}

function stripQuery(url: string): string {
  const i = url.indexOf('?')
  return i >= 0 ? url.slice(0, i) : url
}

function withCacheBust(url: string, ts: number): string {
  return `${stripQuery(url)}?t=${ts}`
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

function makeGroundTexture(maxAniso: number): T.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#59643e'
  g.fillRect(0, 0, 512, 512)
  const r = new Rng(4242)
  const blob = (x: number, y: number, rx: number, ry: number, color: string, alpha: number) => {
    g.globalAlpha = alpha
    g.fillStyle = color
    for (let ox = -512; ox <= 512; ox += 512) {
      for (let oy = -512; oy <= 512; oy += 512) {
        g.beginPath()
        g.ellipse(x + ox, y + oy, rx, ry, r.range(0, 6.28), 0, 7)
        g.fill()
      }
    }
  }
  const cols = ['#6c7345', '#4a5634', '#77784f', '#616a40', '#6b5e46', '#525d39']
  for (let i = 0; i < 80; i++) {
    blob(r.range(0, 512), r.range(0, 512), r.range(18, 68), r.range(12, 46), cols[Math.floor(r.next() * cols.length)], r.range(0.12, 0.3))
  }
  for (let i = 0; i < 1100; i++) {
    blob(r.range(0, 512), r.range(0, 512), r.range(1, 4), r.range(1, 3), r.pick(['#3d4a2b', '#89875b', '#55603a', '#736b4c']), r.range(0.2, 0.5))
  }
  g.globalAlpha = 1
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.repeat.set(92, 92)
  tex.anisotropy = Math.min(8, maxAniso)
  tex.needsUpdate = true
  return tex
}

function fadeAttr(geo: T.BufferGeometry, cap: number): T.InstancedBufferAttribute {
  let attr = geo.getAttribute('aFade') as T.InstancedBufferAttribute | undefined
  if (!attr || attr.count < cap) {
    attr = new T.InstancedBufferAttribute(new Float32Array(cap), 1)
    attr.setUsage(T.DynamicDrawUsage)
    geo.setAttribute('aFade', attr)
  }
  return attr
}

function setFade(geo: T.BufferGeometry, index: number, value: number): void {
  const attr = fadeAttr(geo, index + 1)
  attr.setX(index, value)
  attr.needsUpdate = true
}

/**
 * The near LOD (LOD0) of one tree as a binary glTF, for inspection in Blender: leaves and bark as two meshes
 * with plain PBR materials on the game's own textures (atlas, bark colour and normal). The game-only vertex
 * data (wind, AO, age, fade) is left out; vertex colour keeps the baked tint and AO.
 */
async function exportLod0Glb(asset: TreeAsset, kit: TreeKit): Promise<ArrayBuffer> {
  const name = `${asset.species}_seed${asset.seed}_LOD0`
  const clean = (g: T.BufferGeometry) => {
    const c = new T.BufferGeometry()
    for (const k of ['position', 'normal', 'uv', 'color']) c.setAttribute(k, g.getAttribute(k).clone())
    c.setIndex(g.getIndex()!.clone())
    return c
  }
  const bark = kit.barkMaterialFor(asset.species)
  const leavesMat = new T.MeshStandardMaterial({
    name: `${asset.species}_leaves`,
    map: kit.foliageMaterialFor(asset.species).map,
    alphaTest: ALPHA_TEST,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.8,
  })
  const barkMat = new T.MeshStandardMaterial({
    name: `${asset.species}_bark`,
    map: bark.map,
    normalMap: bark.normalMap,
    vertexColors: true,
    roughness: bark.roughness,
  })
  const group = new T.Group()
  group.name = name
  const leaves = new T.Mesh(clean(asset.near.foliage), leavesMat)
  leaves.name = `${name}_leaves`
  const wood = new T.Mesh(clean(asset.near.bark), barkMat)
  wood.name = `${name}_bark`
  group.add(wood, leaves)
  try {
    return (await new GLTFExporter().parseAsync(group, { binary: true })) as ArrayBuffer
  } finally {
    leaves.geometry.dispose()
    wood.geometry.dispose()
    leavesMat.dispose()
    barkMat.dispose()
  }
}

function disposeTreeAsset(asset: TreeAsset | null): void {
  if (!asset) return
  asset.near.foliage.dispose()
  asset.near.bark.dispose()
  asset.mid.foliage.dispose()
  asset.mid.bark.dispose()
}

function disposeTextureSet(set: TreeTextureSet | null): void {
  if (!set) return
  set.foliage.dispose()
  set.barkBroad.dispose()
  set.barkBroadNormal.dispose()
  set.barkPalm.dispose()
  set.barkPalmNormal.dispose()
  set.barkKathbadam?.dispose()
  set.barkKathbadamNormal?.dispose()
  set.foliageKathbadam?.dispose()
}

interface ForestTree {
  x: number
  z: number
  species: SpeciesId
  scale: number
  rot: number
}

interface SpeciesInstances {
  species: SpeciesId
  asset: TreeAsset
  farGeo: T.BufferGeometry
  nearFol: T.InstancedMesh
  nearBark: T.InstancedMesh
  midFol: T.InstancedMesh
  midBark: T.InstancedMesh
  far: T.InstancedMesh
  trees: ForestTree[]
}

function makeForestLayout(): ForestTree[] {
  const r = new Rng(20261216)
  const trees: ForestTree[] = []
  const minDist2 = 3.0 * 3.0
  let attempts = 0
  while (trees.length < FOREST_COUNT && attempts < 60000) {
    attempts++
    const x = r.range(-40, 40)
    const z = r.range(-40, 40)
    const rad = Math.hypot(x, z)
    if (rad > 40 || rad < 4.5) continue
    let ok = true
    for (const t of trees) {
      const dx = t.x - x
      const dz = t.z - z
      if (dx * dx + dz * dz < minDist2) {
        ok = false
        break
      }
    }
    if (!ok) continue
    const p = r.next()
    const species: SpeciesId =
      p < 0.24 ? 'mango' : p < 0.39 ? 'krishnachura' : p < 0.54 ? 'raintree' : p < 0.69 ? 'coconut' : p < 0.84 ? 'debdaru' : 'kathbadam'
    trees.push({ x, z, species, scale: r.range(0.86, 1.14), rot: r.range(0, Math.PI * 2) })
  }
  return trees
}

interface SingleSlot {
  group: T.Group
  asset: TreeAsset | null
  farGeo: T.BufferGeometry | null
  key: string
  folNear: T.InstancedMesh
  barkNear: T.InstancedMesh
  folMid: T.InstancedMesh
  barkMid: T.InstancedMesh
  far: T.InstancedMesh
  ghostFol: T.InstancedMesh
  ghostBark: T.InstancedMesh
}

interface GhostMaterials {
  fol: T.MeshStandardMaterial
  folKathbadam: T.MeshStandardMaterial
  broad: T.MeshStandardMaterial
  palm: T.MeshStandardMaterial
  kathbadam: T.MeshStandardMaterial
}

function createGhostMaterials(kit: TreeKit): GhostMaterials {
  const fol = kit.materials.foliage.clone()
  fol.colorWrite = false
  fol.depthWrite = false
  const folKathbadam = kit.materials.foliageKathbadam.clone()
  folKathbadam.colorWrite = false
  folKathbadam.depthWrite = false
  const broad = kit.materials.barkBroad.clone()
  broad.colorWrite = false
  broad.depthWrite = false
  const palm = kit.materials.barkPalm.clone()
  palm.colorWrite = false
  palm.depthWrite = false
  const kathbadam = kit.materials.barkKathbadam.clone()
  kathbadam.colorWrite = false
  kathbadam.depthWrite = false
  return { fol, folKathbadam, broad, palm, kathbadam }
}

function disposeGhostMaterials(ghosts: GhostMaterials | null): void {
  if (!ghosts) return
  ghosts.fol.dispose()
  ghosts.folKathbadam.dispose()
  ghosts.broad.dispose()
  ghosts.palm.dispose()
  ghosts.kathbadam.dispose()
}

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US')
const onlyLod = (lod: 'near' | 'mid' | 'far'): LodWeights => ({
  near: lod === 'near' ? 0 : null,
  mid: lod === 'mid' ? 0 : null,
  far: lod === 'far' ? 0 : null,
})

function effectiveWeightsShares(w: LodWeights): [number, number, number] {
  // Mirror materials.ts lodFade(): > 0 discards below t (keeps 1-t), < 0 keeps below -t (keeps -t).
  const near = w.near === null ? 0 : w.near >= 0 ? 1 - w.near : -w.near
  const mid = w.mid === null ? 0 : w.mid >= 0 ? 1 - w.mid : -w.mid
  const far = w.far === null ? 0 : w.far >= 0 ? 1 - w.far : -w.far
  return [near, mid, far]
}

export const adapter: StudioAdapter = {
  id: 'tree',
  label: 'Trees',
  group: 'Nature',
  summary: 'Species, forest LODs & texture drop',
  cameraMode: 'orbit',
  hideGround: true,

  async mount(stage: StudioStage, panel): Promise<MountedAdapter> {
    let disposed = false
    const maxAniso = stage.renderer.capabilities.getMaxAnisotropy()
    const baseFiles = initialFiles as TreeFiles
    let currentAtlas: AtlasMeta = initialAtlas as AtlasMeta
    let currentFiles: TreeFiles = { ...baseFiles }

    const root = new T.Group()
    root.name = 'studio-tree-adapter'
    stage.adapterRoot.add(root)

    // Own ground plane since hideGround hides the neutral gray studio plane.
    const groundTex = makeGroundTexture(maxAniso)
    const groundGeo = new T.PlaneGeometry(700, 700)
    const groundMat = new T.MeshStandardMaterial({
      map: groundTex,
      roughness: 1,
      metalness: 0,
      color: 0xffffff,
    })
    const groundMesh = new T.Mesh(groundGeo, groundMat)
    groundMesh.name = 'tree-ground'
    groundMesh.rotation.x = -Math.PI / 2
    groundMesh.receiveShadow = true
    root.add(groundMesh)

    const person = stage.makePerson(1.7)
    person.position.set(2.9, 0, 1.7)
    root.add(person)

    // ?species=kathbadam&seed=2&lod=near opens on that tree (capture scripts use it)
    const query = new URLSearchParams(location.search)
    const qSeed = Number(query.get('seed'))
    const qLod = query.get('lod') as LodOverride | null
    const state = {
      mode: 'single' as SceneMode,
      species: SPECIES_IDS.find((sp) => sp === query.get('species')) ?? ('mango' as SpeciesId),
      seed: query.get('seed') !== null && Number.isFinite(qSeed) ? Math.max(0, Math.floor(qSeed)) : 7,
      lod: qLod && ['auto', 'near', 'mid', 'far'].includes(qLod) ? qLod : ('auto' as LodOverride),
      ageVar: 1.0,
      wind: 0.6,
      aoView: false,
    }

    let texSet: TreeTextureSet = await loadTreeTextures(currentFiles, maxAniso)
    if (disposed) {
      disposeTextureSet(texSet)
      groundGeo.dispose()
      groundMat.dispose()
      groundTex.dispose()
      stage.adapterRoot.remove(root)
      throw new Error('Tree adapter mount cancelled')
    }

    let kit = new TreeKit(stage.renderer, currentAtlas, texSet, {
      translucent: 0.35,
      roughness: 0.78,
      normalStrength: 0.85,
    })
    let ghosts = createGhostMaterials(kit)

    const syncMaterialControls = () => {
      kit.wind.uWindStrength.value = state.wind
      kit.materials.uAgeVar.value = state.ageVar
      kit.materials.uAoView.value = state.aoView ? 1 : 0
    }
    syncMaterialControls()

    let windTime = 2.4
    let lastPx = 0
    let lastSingleWeights: LodWeights = onlyLod('near')
    const lodCounts = { near: 0, mid: 0, far: 0 }
    const forestTrees = makeForestLayout()

    const impostorLights = () => ({ sun: stage.sun, hemi: stage.ambient })

    let single: SingleSlot | null = null
    let forestGroup: T.Group | null = null
    let forestInst: SpeciesInstances[] = []

    const makeEmptyInstanced = (shadow: boolean, depth?: T.Material): T.InstancedMesh => {
      const m = new T.InstancedMesh(new T.BufferGeometry(), undefined, 1)
      m.setMatrixAt(0, new T.Matrix4())
      m.castShadow = shadow
      m.receiveShadow = false
      m.frustumCulled = false
      m.visible = false
      if (depth) m.customDepthMaterial = depth as T.MeshDepthMaterial
      return m
    }

    const createSingleSlot = (): SingleSlot => {
      const grp = new T.Group()
      grp.name = 'tree-single-group'
      root.add(grp)

      const folNear = makeEmptyInstanced(true, kit.materials.foliageDepth)
      const barkNear = makeEmptyInstanced(true)
      const folMid = makeEmptyInstanced(true, kit.materials.foliageDepth)
      const barkMid = makeEmptyInstanced(true)
      barkNear.receiveShadow = true
      barkMid.receiveShadow = true

      const far = makeEmptyInstanced(false)
      const ghostFol = makeEmptyInstanced(true, kit.materials.foliageDepth)
      const ghostBark = makeEmptyInstanced(true)
      ghostFol.material = ghosts.fol

      grp.add(folNear, barkNear, folMid, barkMid, far, ghostFol, ghostBark)

      return {
        group: grp,
        asset: null,
        farGeo: null,
        key: '',
        folNear,
        barkNear,
        folMid,
        barkMid,
        far,
        ghostFol,
        ghostBark,
      }
    }

    const disposeSingleSlot = () => {
      if (!single) return
      const s = single
      root.remove(s.group)
      disposeTreeAsset(s.asset)
      s.farGeo?.dispose()
      // Dispose placeholder empty BufferGeometries if never replaced.
      for (const m of [s.folNear, s.barkNear, s.folMid, s.barkMid, s.far, s.ghostFol, s.ghostBark]) {
        if (m.geometry && m.geometry !== s.asset?.near.foliage && m.geometry !== s.asset?.near.bark && m.geometry !== s.asset?.mid.foliage && m.geometry !== s.asset?.mid.bark && m.geometry !== s.farGeo) {
          m.geometry.dispose()
        }
      }
      single = null
    }

    const disposeForest = () => {
      if (forestGroup) {
        root.remove(forestGroup)
      }
      for (const si of forestInst) {
        disposeTreeAsset(si.asset)
        si.farGeo.dispose()
      }
      forestInst = []
      forestGroup = null
    }

    const rebuildSingleMesh = (force = false) => {
      if (!single) single = createSingleSlot()
      const s = single
      const key = `${state.species}:${state.seed}`
      if (!force && s.key === key && s.asset) return

      const prevAsset = s.asset
      const prevFarGeo = s.farGeo
      const bundle = kit.makeBundle(state.species, state.seed)
      const asset = kit.buildAsset(state.species, state.seed, bundle)
      kit.bakeImpostor(asset, impostorLights())
      const farGeo = asset.far!.geometry.clone()
      asset.far!.geometry = farGeo

      s.asset = asset
      s.farGeo = farGeo
      s.key = key

      const prevEmpty = [s.folNear, s.barkNear, s.folMid, s.barkMid, s.far, s.ghostFol, s.ghostBark]
        .map((m) => m.geometry)
        .filter(
          (g) =>
            g &&
            g !== prevAsset?.near.foliage &&
            g !== prevAsset?.near.bark &&
            g !== prevAsset?.mid.foliage &&
            g !== prevAsset?.mid.bark &&
            g !== prevFarGeo,
        )

      s.folNear.geometry = asset.near.foliage
      s.barkNear.geometry = asset.near.bark
      s.folMid.geometry = asset.mid.foliage
      s.barkMid.geometry = asset.mid.bark
      s.ghostFol.geometry = asset.near.foliage
      s.ghostBark.geometry = asset.near.bark
      s.far.geometry = farGeo

      const barkMat = kit.barkMaterialFor(state.species)
      const barkDepth = kit.barkDepthMaterialFor(state.species)
      const folMat = kit.foliageMaterialFor(state.species)
      const folDepth = kit.foliageDepthMaterialFor(state.species)
      s.folNear.material = folMat
      s.folMid.material = folMat
      s.folNear.customDepthMaterial = folDepth
      s.folMid.customDepthMaterial = folDepth
      s.barkNear.material = barkMat
      s.barkMid.material = barkMat
      s.barkNear.customDepthMaterial = barkDepth
      s.barkMid.customDepthMaterial = barkDepth
      s.far.material = asset.far!.material
      s.ghostFol.material = folMat === kit.materials.foliage ? ghosts.fol : ghosts.folKathbadam
      s.ghostFol.customDepthMaterial = folDepth
      const barkKind = PRESETS[state.species].bark
      s.ghostBark.material = barkKind === 'palm' ? ghosts.palm : barkKind === 'kathbadam' ? ghosts.kathbadam : ghosts.broad
      s.ghostBark.customDepthMaterial = barkDepth

      fadeAttr(asset.near.foliage, 1)
      fadeAttr(asset.near.bark, 1)
      fadeAttr(asset.mid.foliage, 1)
      fadeAttr(asset.mid.bark, 1)
      fadeAttr(farGeo, 1)

      disposeTreeAsset(prevAsset)
      prevFarGeo?.dispose()
      for (const g of new Set(prevEmpty)) g.dispose()

      if (stage.getWireframe() || stage.getSolid()) stage.refreshViewModes()
    }

    const buildForest = () => {
      if (forestGroup) return
      const grp = new T.Group()
      grp.name = 'tree-forest-group'
      root.add(grp)
      forestGroup = grp

      const counts: Record<string, number> = {}
      for (const t of forestTrees) counts[t.species] = (counts[t.species] ?? 0) + 1

      for (const sp of SPECIES_IDS) {
        const bundle = kit.makeBundle(sp, FOREST_SEEDS[sp])
        const asset = kit.buildAsset(sp, FOREST_SEEDS[sp], bundle)
        kit.bakeImpostor(asset, impostorLights())
        const cap = Math.max(1, counts[sp] ?? 0)
        const trees = forestTrees.filter((t) => t.species === sp)

        for (const g of [asset.near.foliage, asset.near.bark, asset.mid.foliage, asset.mid.bark]) {
          fadeAttr(g, cap)
        }
        const farGeo = asset.far!.geometry.clone()
        asset.far!.geometry = farGeo
        fadeAttr(farGeo, cap)

        const mkInst = (
          geo: T.BufferGeometry,
          mat: T.Material,
          castShadow: boolean,
          receiveShadow: boolean,
          depth?: T.Material,
        ) => {
          const m = new T.InstancedMesh(geo, mat, cap)
          m.count = 0
          m.visible = false
          m.frustumCulled = false
          m.castShadow = castShadow
          m.receiveShadow = receiveShadow
          m.matrixAutoUpdate = false
          m.instanceMatrix.setUsage(T.DynamicDrawUsage)
          if (depth) m.customDepthMaterial = depth as T.MeshDepthMaterial
          grp.add(m)
          return m
        }

        const far = mkInst(farGeo, asset.far!.material, false, false)
        const nearFol = mkInst(asset.near.foliage, kit.foliageMaterialFor(sp), true, false, kit.foliageDepthMaterialFor(sp))
        const nearBark = mkInst(asset.near.bark, kit.barkMaterialFor(sp), true, true, kit.barkDepthMaterialFor(sp))
        const midFol = mkInst(asset.mid.foliage, kit.foliageMaterialFor(sp), true, false, kit.foliageDepthMaterialFor(sp))
        const midBark = mkInst(asset.mid.bark, kit.barkMaterialFor(sp), true, true, kit.barkDepthMaterialFor(sp))

        forestInst.push({ species: sp, asset, farGeo, nearFol, nearBark, midFol, midBark, far, trees })
      }

      if (stage.getWireframe() || stage.getSolid()) stage.refreshViewModes()
    }

    const pxScale = () => {
      const h = stage.renderer.domElement.height || 720
      return projScale(stage.camera.fov * DEG, h)
    }

    const refreshSingleLod = () => {
      if (!single?.asset) return
      const s = single
      const a = s.asset!
      let w: LodWeights
      if (state.lod !== 'auto') {
        w = onlyLod(state.lod)
        lastPx = 0
      } else {
        const dist = Math.hypot(
          stage.camera.position.x,
          stage.camera.position.y - a.height * 0.45,
          stage.camera.position.z,
        )
        lastPx = screenPx(boundingRadius(a), dist, pxScale())
        w = lodWeights(lastPx, LOD_PX[a.species])
      }
      lastSingleWeights = w

      setFade(a.near.foliage, 0, w.near ?? 0)
      setFade(a.near.bark, 0, w.near ?? 0)
      setFade(a.mid.foliage, 0, w.mid ?? 0)
      setFade(a.mid.bark, 0, w.mid ?? 0)
      if (s.farGeo) setFade(s.farGeo, 0, w.far ?? 0)

      s.folNear.visible = s.barkNear.visible = w.near !== null
      s.folMid.visible = s.barkMid.visible = w.mid !== null
      s.far.visible = w.far !== null && a.far !== undefined
      s.ghostFol.visible = s.ghostBark.visible = w.near === null && w.mid === null
    }

    const _m4 = new T.Matrix4()
    const _q = new T.Quaternion()
    const _v = new T.Vector3()
    const _sc = new T.Vector3()
    const _up = new T.Vector3(0, 1, 0)

    const refreshForestLod = () => {
      if (!forestGroup || forestInst.length === 0) return
      const camPos = stage.camera.position
      const ps = pxScale()
      lodCounts.near = 0
      lodCounts.mid = 0
      lodCounts.far = 0

      for (const si of forestInst) {
        let nNear = 0
        let nMid = 0
        let nFar = 0
        const h = si.asset.height
        const R = boundingRadius(si.asset)
        const cfg = LOD_PX[si.species]

        for (const t of si.trees) {
          const d = Math.hypot(t.x - camPos.x, h * 0.45 * t.scale - camPos.y, t.z - camPos.z)
          const w = state.lod === 'auto' ? lodWeights(screenPx(R * t.scale, d, ps), cfg) : onlyLod(state.lod)

          _v.set(t.x, 0, t.z)
          _q.setFromAxisAngle(_up, t.rot)
          _sc.setScalar(t.scale)
          _m4.compose(_v, _q, _sc)

          if (w.near !== null) {
            si.nearFol.setMatrixAt(nNear, _m4)
            si.nearBark.setMatrixAt(nNear, _m4)
            setFade(si.asset.near.foliage, nNear, w.near)
            setFade(si.asset.near.bark, nNear, w.near)
            nNear++
          }
          if (w.mid !== null) {
            si.midFol.setMatrixAt(nMid, _m4)
            si.midBark.setMatrixAt(nMid, _m4)
            setFade(si.asset.mid.foliage, nMid, w.mid)
            setFade(si.asset.mid.bark, nMid, w.mid)
            nMid++
          }
          if (w.far !== null) {
            si.far.setMatrixAt(nFar, _m4)
            setFade(si.farGeo, nFar, w.far)
            nFar++
          }
        }

        lodCounts.near += nNear
        lodCounts.mid += nMid
        lodCounts.far += nFar

        const apply = (m: T.InstancedMesh, count: number) => {
          m.count = count
          m.visible = count > 0
          if (count > 0) m.instanceMatrix.needsUpdate = true
        }
        apply(si.nearFol, nNear)
        apply(si.nearBark, nNear)
        apply(si.midFol, nMid)
        apply(si.midBark, nMid)
        apply(si.far, nFar)
      }
    }

    const rebakeImpostors = () => {
      const lights = impostorLights()
      if (single?.asset) {
        kit.bakeImpostor(single.asset, lights)
        const nextGeo = single.asset.far!.geometry.clone()
        single.asset.far!.geometry = nextGeo
        single.farGeo?.dispose()
        single.farGeo = nextGeo
        single.far.geometry = nextGeo
        single.far.material = single.asset.far!.material
        fadeAttr(nextGeo, 1)
      }
      for (const si of forestInst) {
        kit.bakeImpostor(si.asset, lights)
        si.asset.far!.geometry = si.farGeo
        si.far.material = si.asset.far!.material
      }
      if (stage.getWireframe() || stage.getSolid()) stage.refreshViewModes()
    }

    const applyMode = () => {
      if (state.mode === 'single') {
        stage.setShadowRange(24)
        rebuildSingleMesh()
        if (single) single.group.visible = true
        if (forestGroup) forestGroup.visible = false
        person.position.set(state.species === 'coconut' ? 2.4 : 2.9, 0, state.species === 'coconut' ? 1.1 : 1.7)
        refreshSingleLod()
      } else {
        stage.setShadowRange(64)
        if (!forestGroup) buildForest()
        if (single) single.group.visible = false
        if (forestGroup) forestGroup.visible = true
        person.position.set(2.6, 0, 27.6)
        refreshForestLod()
      }
      syncSpeciesDisabled()
    }

    // ------------------------------------------------------------------ Tweakpane controls

    const speciesOptions = Object.fromEntries(
      SPECIES_IDS.map((sp) => [SPECIES_LABEL[sp], sp]),
    ) as Record<string, SpeciesId>

    const modeBinding = panel.addBinding(state, 'mode', {
      label: 'Scene',
      options: {
        'Single tree': 'single',
        'Forest (360)': 'forest',
      },
    })
    modeBinding.on('change', () => {
      if (disposed) return
      void stage.runBusy(
        state.mode === 'forest' ? 'Building 360-tree forest…' : 'Rebuilding tree…',
        () => applyMode(),
      )
    })

    const speciesBinding = panel.addBinding(state, 'species', {
      label: 'Species',
      options: speciesOptions,
    })
    speciesBinding.on('change', () => {
      if (disposed) return
      if (state.mode === 'single') {
        void stage.runBusy('Rebuilding tree…', () => {
          rebuildSingleMesh()
          person.position.set(state.species === 'coconut' ? 2.4 : 2.9, 0, state.species === 'coconut' ? 1.1 : 1.7)
          refreshSingleLod()
        })
      }
    })

    const seedBinding = panel.addBinding(state, 'seed', {
      label: 'Seed',
      min: 0,
      max: 99999,
      step: 1,
    })
    seedBinding.on('change', () => {
      if (disposed) return
      state.seed = Math.max(0, Math.floor(state.seed || 0))
      if (state.mode === 'single') {
        void stage.runBusy('Rebuilding tree…', () => {
          rebuildSingleMesh()
          refreshSingleLod()
        })
      }
    })

    const randomBtn = panel.addButton({ title: 'Random Seed' })
    randomBtn.on('click', () => {
      if (disposed) return
      state.seed = Math.floor(Math.random() * 99999)
      seedBinding.refresh()
      if (state.mode === 'single') {
        void stage.runBusy('Rebuilding tree…', () => {
          rebuildSingleMesh()
          refreshSingleLod()
        })
      }
    })

    const lodBinding = panel.addBinding(state, 'lod', {
      label: 'LOD',
      options: {
        Auto: 'auto',
        LOD0: 'near',
        LOD1: 'mid',
        LOD2: 'far',
      },
    })
    lodBinding.on('change', () => {
      if (disposed) return
      if (state.mode === 'single') refreshSingleLod()
      else refreshForestLod()
    })

    const exportBtn = panel.addButton({ title: 'Export LOD0 (.glb)' })
    exportBtn.on('click', () => {
      if (disposed || !single?.asset) return
      const asset = single.asset
      void stage.runBusy('Exporting GLB…', async () => {
        const bytes = await exportLod0Glb(asset, kit)
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }))
        a.download = `${asset.species}-seed${asset.seed}-LOD0.glb`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 2000)
      })
    })

    panel.addBinding(state, 'ageVar', {
      label: 'Leaf Age',
      min: 0,
      max: 2,
      step: 0.05,
    }).on('change', (ev: { value: number }) => {
      if (!disposed) kit.materials.uAgeVar.value = ev.value
    })

    panel.addBinding(state, 'wind', {
      label: 'Wind',
      min: 0,
      max: 2,
      step: 0.05,
    }).on('change', (ev: { value: number }) => {
      if (!disposed) kit.wind.uWindStrength.value = ev.value
    })

    panel.addBinding(state, 'aoView', {
      label: 'Vertex AO Only',
    }).on('change', (ev: { value: boolean }) => {
      if (!disposed) kit.materials.uAoView.value = ev.value ? 1 : 0
    })

    function syncSpeciesDisabled() {
      const disabled = state.mode === 'forest'
      speciesBinding.disabled = disabled
      seedBinding.disabled = disabled
      randomBtn.disabled = disabled
    }

    // Shared live lodClasses config folder (edits tree LOD thresholds & writes src/lod/classes.json on Save).
    const treeLodFolder = buildConfigFolder(panel, 'lodClasses', {
      expanded: false,
      onStatus: (msg) => setDropStatus(msg, msg.startsWith('Save failed') ? 'err' : 'ok'),
    })

    // ------------------------------------------------------------------ Texture Drop panel

    ensureDropStyles()
    const dropRoot = document.createElement('div')
    dropRoot.className = 'dm-tree-drop'

    const dropHdr = document.createElement('div')
    dropHdr.className = 'dm-tree-drop-hdr'
    const dropTitle = document.createElement('span')
    dropTitle.className = 'dm-tree-drop-title'
    dropTitle.textContent = 'Texture Drop'

    const promptRow = document.createElement('div')
    promptRow.className = 'dm-tree-prompt-row'
    const copyPromptBtn = document.createElement('button')
    copyPromptBtn.type = 'button'
    copyPromptBtn.className = 'dm-tree-prompt-btn'
    copyPromptBtn.textContent = 'Copy Prompt'
    copyPromptBtn.title = 'Copy Gemini branch prompt for the selected species'
    promptRow.appendChild(copyPromptBtn)
    dropHdr.append(dropTitle, promptRow)

    const slotGrid = document.createElement('div')
    slotGrid.className = 'dm-tree-slot-grid'

    const hintEl = document.createElement('div')
    hintEl.className = 'dm-tree-drop-hint'
    hintEl.textContent = 'Drop PNG/WEBP or click a slot to replace & repack atlas.'

    const statusEl = document.createElement('div')
    statusEl.className = 'dm-tree-drop-status'

    const setDropStatus = (msg: string, kind: '' | 'ok' | 'err' = '') => {
      if (disposed) return
      statusEl.textContent = msg
      statusEl.dataset.kind = kind
    }

    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/png,image/webp,image/jpeg,image/*'
    fileInput.hidden = true
    let pendingUploadSlot: string | null = null

    const slotEls = new Map<string, { box: HTMLDivElement; img: HTMLImageElement; tag: HTMLSpanElement }>()
    const initialThumbTs = Date.now()

    const setSlotBadge = (slot: string, mode: 'idle' | 'busy' | 'ok' | 'err', label = '') => {
      const entry = slotEls.get(slot)
      if (!entry) return
      entry.box.classList.remove('is-busy', 'is-ok', 'is-err')
      if (mode === 'busy') entry.box.classList.add('is-busy')
      else if (mode === 'ok') entry.box.classList.add('is-ok')
      else if (mode === 'err') entry.box.classList.add('is-err')
      entry.tag.textContent = label
      entry.tag.hidden = !label
    }

    const refreshThumb = (slot: string, ts = Date.now()) => {
      const entry = slotEls.get(slot)
      if (!entry) return
      entry.img.src = `/__editor/tree-tex/${slot}?t=${ts}`
    }

    const uploadSlotFile = async (slot: string, file: File) => {
      if (disposed) return
      setSlotBadge(slot, 'busy', 'Packing…')
      setDropStatus(`Uploading & repacking ${slot}…`)
      try {
        const res = await fetch(`/__editor/tree-tex/${encodeURIComponent(slot)}`, {
          method: 'POST',
          body: file,
        })
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          step?: string
          log?: string
          saved?: string | null
        }
        if (!res.ok || !json.ok) {
          const detail = json.log ? String(json.log).slice(-240) : `HTTP ${res.status}`
          setSlotBadge(slot, 'err', 'Error')
          setDropStatus(`${slot} failed${json.step ? ` (${json.step})` : ''}: ${detail}`, 'err')
          return
        }
        const ts = Date.now()
        refreshThumb(slot, ts)
        setSlotBadge(slot, 'ok', 'OK')
        setDropStatus(
          `Updated ${slot}${json.saved ? ` (archived ${json.saved})` : ''}. Reloading atlas…`,
          'ok',
        )
        // Prefer the Vite WS event; fall back to local reload if HMR WS is unavailable or delayed.
        if (!import.meta.hot) {
          void reloadTexturesInPlace(ts, slot)
        } else {
          const startedAt = reloadSeq
          fallbackReloadTimer = setTimeout(() => {
            fallbackReloadTimer = null
            if (!disposed && reloadSeq === startedAt) {
              void reloadTexturesInPlace(ts, slot)
            }
          }, 600)
        }
      } catch (err) {
        setSlotBadge(slot, 'err', 'Error')
        setDropStatus(`${slot} upload failed: ${String(err)}`, 'err')
      }
    }

    const onFilePicked = () => {
      const file = fileInput.files?.[0]
      const slot = pendingUploadSlot
      pendingUploadSlot = null
      fileInput.value = ''
      if (file && slot) void uploadSlotFile(slot, file)
    }
    fileInput.addEventListener('change', onFilePicked)

    const preventDropNav = (e: DragEvent) => {
      e.preventDefault()
    }
    dropRoot.addEventListener('dragover', preventDropNav)
    dropRoot.addEventListener('drop', preventDropNav)

    for (const slot of DROP_SLOTS) {
      const box = document.createElement('div')
      box.className = 'dm-tree-slot'
      box.title = `Click or drop image for "${slot.id}"`

      const img = document.createElement('img')
      img.className = 'dm-tree-slot-img'
      img.alt = slot.label
      img.loading = 'lazy'
      img.src = `/__editor/tree-tex/${slot.id}?t=${initialThumbTs}`

      const lbl = document.createElement('span')
      lbl.className = 'dm-tree-slot-lbl'
      lbl.textContent = slot.label

      const tag = document.createElement('span')
      tag.className = 'dm-tree-slot-tag'
      tag.hidden = true

      box.append(img, lbl, tag)
      slotGrid.appendChild(box)
      slotEls.set(slot.id, { box, img, tag })

      box.addEventListener('click', () => {
        if (disposed) return
        pendingUploadSlot = slot.id
        fileInput.click()
      })
      box.addEventListener('dragover', (e) => {
        e.preventDefault()
        box.classList.add('is-over')
      })
      box.addEventListener('dragleave', () => {
        box.classList.remove('is-over')
      })
      box.addEventListener('drop', (e) => {
        e.preventDefault()
        box.classList.remove('is-over')
        const file = e.dataTransfer?.files?.[0]
        if (file) void uploadSlotFile(slot.id, file)
      })
    }

    dropRoot.append(dropHdr, slotGrid, hintEl, statusEl, fileInput)
    getFolderBody(panel.element as HTMLElement).appendChild(dropRoot)

    // Prompt template fetching & copy action
    let prompts: PromptTemplates = { template: '', topview: '', frond: '' }
    fetch('/__editor/tree-prompt')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: PromptTemplates | null) => {
        if (!disposed && j) prompts = j
      })
      .catch(() => {
        if (!disposed) setDropStatus('Prompt endpoint unavailable (start via npm run dev).', 'err')
      })

    const onCopyPrompt = async () => {
      if (disposed) return
      let tpl = prompts.template
      if (!tpl) {
        try {
          const r = await fetch('/__editor/tree-prompt')
          if (r.ok) {
            prompts = (await r.json()) as PromptTemplates
            tpl = prompts.template
          }
        } catch {
          // handled below
        }
      }
      if (!tpl) {
        setDropStatus('Prompt template unavailable.', 'err')
        return
      }
      let base = tpl.replaceAll('\r\n', '\n')
      const a = base.indexOf('COMPOSITION (strict)')
      const b = base.indexOf('BACKGROUND (strict)')
      const view = PRESETS[state.species].card.spray?.view
      const block = view === 'top' ? prompts.topview : view === 'frond' ? prompts.frond : ''
      if (block && a >= 0 && b > a) {
        base = `${base.slice(0, a)}${block.replaceAll('\r\n', '\n')}\n\n${base.slice(b)}`
      }
      const d = PROMPT_DEFAULTS[state.species]
      const out = base
        .replaceAll('{SPECIES}', SPECIES_LABEL[state.species])
        .replaceAll('{SIZE}', d.size)
        .replaceAll('{LEAVES}', d.leaves)
        .replaceAll('{EXTRAS}', d.extras)
        .replaceAll('{BARK}', d.bark)
      const ok = await copyText(out)
      setDropStatus(
        ok ? `Copied ${SPECIES_LABEL[state.species]} prompt.` : 'Clipboard unavailable.',
        ok ? 'ok' : 'err',
      )
    }
    copyPromptBtn.addEventListener('click', onCopyPrompt)

    // ------------------------------------------------------------------ Hot texture reload

    let reloadSeq = 0
    let lastReloadTs = 0
    let fallbackReloadTimer: ReturnType<typeof setTimeout> | null = null

    const reloadTexturesInPlace = async (ts: number, slot?: string) => {
      if (disposed) return
      if (fallbackReloadTimer !== null) {
        clearTimeout(fallbackReloadTimer)
        fallbackReloadTimer = null
      }
      if (ts > 0 && ts === lastReloadTs) return
      lastReloadTs = ts
      const seq = ++reloadSeq

      const nextUrls: TreeFiles = {
        foliage: withCacheBust(currentFiles.foliage, ts),
        barkBroad: withCacheBust(currentFiles.barkBroad, ts),
        barkBroadNormal: withCacheBust(currentFiles.barkBroadNormal, ts),
        barkPalm: withCacheBust(currentFiles.barkPalm, ts),
        barkPalmNormal: withCacheBust(currentFiles.barkPalmNormal, ts),
        barkKathbadam: currentFiles.barkKathbadam && withCacheBust(currentFiles.barkKathbadam, ts),
        barkKathbadamNormal: currentFiles.barkKathbadamNormal && withCacheBust(currentFiles.barkKathbadamNormal, ts),
        foliageKathbadam: currentFiles.foliageKathbadam && withCacheBust(currentFiles.foliageKathbadam, ts),
      }

      try {
        const [nextTexSet, nextAtlasRes] = await Promise.all([
          loadTreeTextures(nextUrls, maxAniso),
          fetch(`/trees/atlas.json?t=${ts}`, { cache: 'no-store' }).catch(() => null),
        ])
        if (disposed || seq !== reloadSeq) {
          disposeTextureSet(nextTexSet)
          return
        }

        let nextAtlas = currentAtlas
        if (nextAtlasRes?.ok) {
          try {
            nextAtlas = (await nextAtlasRes.json()) as AtlasMeta
          } catch {
            // Keep existing atlas if JSON parse fails
          }
        }

        const prevTexSet = texSet
        const prevKit = kit
        const prevGhosts = ghosts

        currentFiles = nextUrls
        currentAtlas = nextAtlas
        texSet = nextTexSet
        kit = new TreeKit(stage.renderer, currentAtlas, texSet, {
          translucent: 0.35,
          roughness: 0.78,
          normalStrength: 0.85,
        })
        ghosts = createGhostMaterials(kit)
        syncMaterialControls()

        disposeSingleSlot()
        disposeForest()

        if (state.mode === 'single') {
          rebuildSingleMesh(true)
          if (single) single.group.visible = true
          refreshSingleLod()
        } else {
          buildForest()
          if (forestGroup) forestGroup.visible = true
          refreshForestLod()
        }

        disposeGhostMaterials(prevGhosts)
        prevKit.dispose()
        disposeTextureSet(prevTexSet)

        if (slot) refreshThumb(slot, ts)
        setDropStatus(`Reloaded tree textures${slot ? ` (${slot})` : ''}.`, 'ok')
      } catch (err) {
        if (!disposed && seq === reloadSeq) {
          setDropStatus(`Texture reload failed: ${String(err)}`, 'err')
        }
      }
    }

    const onTexturesUpdated = (payload: TextureUpdatedEvent) => {
      if (disposed) return
      const ts = typeof payload?.ts === 'number' && Number.isFinite(payload.ts) ? payload.ts : Date.now()
      if (payload?.slot) refreshThumb(payload.slot, ts)
      void reloadTexturesInPlace(ts, payload?.slot)
    }

    if (import.meta.hot) {
      import.meta.hot.on('editor:tree-textures-updated', onTexturesUpdated)
    }

    // Debounced impostor rebake when the studio sun hour changes.
    let lastBakeHour = stage.getHour()
    let hourBakeTimer: ReturnType<typeof setTimeout> | null = null
    const onHourChange = (hour: number) => {
      if (disposed) return
      if (Math.abs(hour - lastBakeHour) < 0.25) return
      if (hourBakeTimer !== null) clearTimeout(hourBakeTimer)
      hourBakeTimer = setTimeout(() => {
        hourBakeTimer = null
        if (disposed) return
        lastBakeHour = stage.getHour()
        rebakeImpostors()
      }, 250)
    }

    // orbit around the single tree's centre (world centre, half its height); the forest keeps the raycast orbit
    stage.setPropOrbit({
      height: () => (!disposed && state.mode === 'single' && single?.asset ? single.asset.height : 0),
    })

    // Initial scene build
    applyMode()

    return {
      presets: PRESETS_LIST,
      onHourChange,
      update(dt: number) {
        if (disposed) return
        windTime += Math.min(0.05, dt)
        kit.update(windTime)
        if (state.mode === 'single') refreshSingleLod()
        else refreshForestLod()
      },
      stats(): string {
        if (state.mode === 'single' && single?.asset) {
          const a = single.asset
          const st = a.stats
          const [sn, sm, sf] = effectiveWeightsShares(lastSingleWeights)
          const tris = Math.round(sn * st.near + sm * st.mid + sf * (st.far || 2))
          const wText = `N:${sn.toFixed(2)} M:${sm.toFixed(2)} F:${sf.toFixed(2)}`
          const pxText = state.lod === 'auto' ? ` (${Math.round(lastPx)}px)` : ''
          return `Single · ${SPECIES_LABEL[a.species]} · ${wText}${pxText} · ${fmtInt(tris)} tris`
        }
        if (state.mode === 'forest') {
          let tris = 0
          for (const si of forestInst) {
            const st = si.asset.stats
            tris += si.nearFol.visible ? si.nearFol.count * st.near : 0
            tris += si.midFol.visible ? si.midFol.count * st.mid : 0
            tris += si.far.visible ? si.far.count * (st.far || 2) : 0
          }
          return `Forest (${forestTrees.length}) · mixed · N:${lodCounts.near} M:${lodCounts.mid} F:${lodCounts.far} · ${fmtInt(tris)} tris`
        }
        return 'Trees · loading…'
      },
      dispose() {
        if (disposed) return
        disposed = true
        if (hourBakeTimer !== null) {
          clearTimeout(hourBakeTimer)
          hourBakeTimer = null
        }
        if (fallbackReloadTimer !== null) {
          clearTimeout(fallbackReloadTimer)
          fallbackReloadTimer = null
        }
        if (import.meta.hot) {
          import.meta.hot.off?.('editor:tree-textures-updated', onTexturesUpdated)
        }
        copyPromptBtn.removeEventListener('click', onCopyPrompt)
        fileInput.removeEventListener('change', onFilePicked)
        dropRoot.removeEventListener('dragover', preventDropNav)
        dropRoot.removeEventListener('drop', preventDropNav)
        dropRoot.remove()
        treeLodFolder.dispose()
        stage.setPropOrbit(null)

        disposeSingleSlot()
        disposeForest()
        disposeGhostMaterials(ghosts)
        kit.dispose()
        disposeTextureSet(texSet)

        groundGeo.dispose()
        groundMat.dispose()
        groundTex.dispose()
        person.traverse((obj) => {
          if (obj instanceof T.Mesh) {
            obj.geometry?.dispose()
            if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose())
            else obj.material?.dispose()
          }
        })
        stage.adapterRoot.remove(root)
      },
    }
  },
}

export default adapter
