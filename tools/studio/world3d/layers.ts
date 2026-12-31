// The layers of the World 3D preview: which parts of the baked world are drawn. The choice is kept
// across reloads. Objects are told apart by their names, by userData.layer where the game code sets
// it, and by the draw groups of the viaduct's merged meshes. A hidden object casts no shadow.
import type * as T from 'three'
import { setGroupVisible, type LineChunk } from '../../../src/viaductgen/lod'

export const LAYERS = {
  ground: 'Ground',
  landcover: 'Land cover',
  water: 'Water',
  roads: 'Roads',
  streetlights: 'Street lights',
  traffic: 'Traffic',
  deck: 'Deck / girders',
  piers: 'Piers / portals',
  track: 'Track',
  ohe: 'OHE',
  stations: 'Stations',
  buildings: 'Buildings',
  unique: 'Unique buildings',
  trees: 'Trees',
  footbridges: 'Footbridges',
  walls: 'Walls',
}
export type LayerId = keyof typeof LAYERS
export const LAYER_IDS = Object.keys(LAYERS) as LayerId[]
export const TERRAIN: LayerId[] = ['ground', 'landcover', 'water']

/** The viaduct kit's own group names (src/viaductgen/game.ts). */
const VIADUCT: [LayerId, string][] = [
  ['deck', 'girder'],
  ['piers', 'piers'],
  ['track', 'track'],
  ['ohe', 'ohe'],
]
const NAMED: Record<string, LayerId | 'casters'> = {
  ground: 'ground',
  banks: 'water',
  Roads3D: 'roads',
  'Street lamps': 'streetlights',
  'traffic-debug-signals': 'traffic',
  'Viaduct shade': 'deck',
  Buildings: 'buildings',
  Landmarks: 'unique',
  Trees: 'trees',
  Treeline: 'trees',
  Footbridges: 'footbridges',
  Walls: 'walls',
  Yard: 'track',
  'Shadow casters': 'casters',
}
/** Groups and meshes the game shows and hides itself every frame: they are only ever forced off. */
const SELF_SHOWN = new Set(['stations', 'traffic'])

const KEY = 'world3d.layers'
function load(): LayerId[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((id): id is LayerId => LAYER_IDS.includes(id as LayerId)) : []
  } catch {
    return []
  }
}
const hidden = new Set<LayerId>(load())

/** The user's choice, which the checkboxes show. */
export const isLayerChosen = (id: LayerId) => !hidden.has(id)
/** While set, only these are drawn (the World Map's solo); the choice is left as it is. */
let solo: ReadonlySet<string> | null = null
export const isLayerShown = (id: LayerId) => (solo ? solo.has(id) : isLayerChosen(id))
export function setSoloLayers(ids: readonly string[] | null) {
  solo = ids && new Set(ids)
}

const listeners = new Set<() => void>()
/** Calls back after every change of the choice; returns the function that stops it. */
export function onLayersChanged(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function setShownLayers(shown: (id: LayerId) => boolean) {
  const next = LAYER_IDS.filter((id) => !shown(id))
  hidden.clear()
  for (const id of next) hidden.add(id)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Private mode or a full store: the choice lasts until the page is closed.
  }
  for (const listener of listeners) listener()
}

/** Returns the function that applies the choice to the world; cheap enough to call every frame. */
export function createLayerApplier(parts: {
  holder: T.Object3D
  world: T.Object3D
  fleet: T.Object3D
  viaduct?: T.Object3D
}) {
  const { holder, world, fleet, viaduct } = parts
  /** The viaduct choice each streamed segment was last cut to. */
  const cut = new WeakMap<T.Object3D, string>()

  const set = (object: T.Object3D, id: LayerId) => {
    if (!isLayerShown(id)) object.visible = false
    else if (!SELF_SHOWN.has(id)) object.visible = true
  }

  function applyViaduct(root: T.Object3D) {
    const off = new Set(VIADUCT.filter(([id]) => !isLayerShown(id)).map(([, group]) => group))
    const key = [...off].join()
    for (const segment of root.children) {
      if ((cut.get(segment) ?? '') === key) continue
      const meshes: T.Object3D[] = []
      segment.traverse((o) => o.userData.ranges && meshes.push(o))
      setGroupVisible([{ levels: [{ children: meshes }] } as unknown as LineChunk], off)
      cut.set(segment, key)
    }
  }

  // The flat layers over the ground write no depth (src/city.ts), so with the ground hidden the sky
  // would paint over them: they write it then.
  const flat = (mesh: T.Object3D) => {
    ;((mesh as T.Mesh).material as T.Material).depthWrite = !isLayerShown('ground')
  }

  function apply(object: T.Object3D) {
    if (object === viaduct) return applyViaduct(object)
    // The fleet is shared between mounts and nothing in the game hides it.
    if (object === fleet) {
      object.visible = isLayerShown('traffic')
      return
    }
    const kind = object.userData.layer ?? NAMED[object.name]
    if (object.name === 'banks') flat(object)
    if (kind === 'areas')
      for (const mesh of object.children) {
        set(mesh, mesh.userData.layer as LayerId)
        flat(mesh)
      }
    // The blocks that cast the buildings' shadows.
    else if (kind === 'casters') for (const blocks of object.children) set(blocks, 'buildings')
    else if (kind) set(object, kind as LayerId)
  }

  return () => {
    for (const object of holder.children) if (object !== world) apply(object)
    for (const object of world.children) apply(object)
  }
}
