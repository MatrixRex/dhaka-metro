// What is being edited on the World Map: everything, or one group of layers. In a group only its
// features can be picked and only its tools are offered, on the map and in the live 3D view.
// Pure data and helpers; the bar and the state are in ../adapters/worldmap.ts.
import type { LayerName } from '../../../src/worldmap/types.ts'

export type GroupId = 'all' | 'roads' | 'structures' | 'metro' | 'buildings' | 'land'
export type EditGroup = {
  id: GroupId
  label: string
  title: string
  layers: readonly LayerName[]
  tools: readonly string[]
  /** Solo: the map drawings (layers.ts ids) and the 3D layers (world3d/layers.ts) that stay. */
  shows: readonly string[]
  scene: readonly string[]
}

/** In the order of the bar. A tool of two groups belongs first of all to the one that comes first. "All" lists nothing: it has everything. */
export const EDIT_GROUPS: readonly EditGroup[] = [
  { id: 'all', label: 'All', title: 'Everything on the map', layers: [], tools: [], shows: [], scene: [] },
  { id: 'roads', label: 'Roads', title: 'Only roads, crossings, corners and traffic islands', layers: ['roads', 'roadNodes', 'corners', 'islands'], tools: ['road', 'split', 'median', 'corner', 'round', 'island'], shows: ['roadFill', 'roadEdges', 'roads', 'roadLines', 'corners', 'islands'], scene: ['roads', 'streetlights'] },
  { id: 'structures', label: 'Structures', title: 'Only footbridges', layers: ['footbridges'], tools: ['footbridge'], shows: ['footbridges'], scene: ['footbridges'] },
  { id: 'metro', label: 'Metro', title: 'Only the metro: the line, drawn tracks, stations, spans and pillars', layers: ['metroPoints', 'metroStations', 'metroSpans', 'metroPillars', 'metroTracks', 'metroLinks'], tools: ['track', 'crossover', 'scissors'], shows: ['metroDeck', 'metroTracks', 'metroStations', 'metroEntrances', 'metroPillars', 'metroMasts', 'metroCurve', 'metroControl'], scene: ['deck', 'piers', 'track', 'ohe', 'stations'] },
  { id: 'buildings', label: 'Buildings & walls', title: 'Only buildings, building zones and walls', layers: ['buildings', 'zones', 'walls'], tools: ['polygon', 'rectangle', 'line'], shows: ['buildings', 'zones', 'zoneLots', 'walls', 'landmarks'], scene: ['buildings', 'unique', 'walls'] },
  { id: 'land', label: 'Land & trees', title: 'Only land cover, water and trees', layers: ['areas', 'trees'], tools: ['polygon', 'rectangle', 'point', 'line'], shows: ['green', 'water', 'scatter', 'trees'], scene: ['landcover', 'water', 'trees'] },
]

export const groupOf = (id: GroupId): EditGroup => EDIT_GROUPS.find((g) => g.id === id)!
/** A saved group; everything when it is none. */
export const asGroup = (saved: unknown): GroupId => EDIT_GROUPS.find((g) => g.id === saved)?.id ?? 'all'

export const inGroup = (id: GroupId, layer: LayerName) => id === 'all' || groupOf(id).layers.includes(layer)
/** Whether a map drawing stays: with solo on, in a group, only the group's own do. */
export const soloShows = (id: GroupId, solo: boolean, drawing: string) => !solo || id === 'all' || groupOf(id).shows.includes(drawing)
/** Select is in every group. */
export const hasTool = (id: GroupId, tool: string) => id === 'all' || tool === 'select' || groupOf(id).tools.includes(tool)
/** Whether the group draws this type: it has the layer and the tool, which is named after the shape. */
export const hasType = (id: GroupId, type: { layer: LayerName; shape: string }) => inGroup(id, type.layer) && hasTool(id, type.shape)

/** The group to work in with a tool: this one when it has the tool, else the first that does. */
export const groupForTool = (tool: string, now: GroupId): GroupId => (hasTool(now, tool) ? now : (EDIT_GROUPS.find((g) => g.tools.includes(tool))?.id ?? 'all'))

/** The next group of the bar, or the one before, round and round. */
export function nextGroup(now: GroupId, back = false): GroupId {
  const n = EDIT_GROUPS.length
  return EDIT_GROUPS[(EDIT_GROUPS.findIndex((g) => g.id === now) + (back ? n - 1 : 1)) % n].id
}

/** Why features of these layers cannot be changed in this group, naming where they can; '' when they can. */
export function elsewhere(now: GroupId, layers: Iterable<LayerName>): string {
  const out = [...layers].filter((l) => !inGroup(now, l))
  const names = EDIT_GROUPS.filter((g) => out.some((l) => g.layers.includes(l))).map((g) => g.label)
  return out.length ? `That is edited under ${names.join(' and ') || 'All'}: choose it in the Edit bar.` : ''
}
