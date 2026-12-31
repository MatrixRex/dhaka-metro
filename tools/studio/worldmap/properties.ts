// The properties of what is selected, as a Tweakpane folder rebuilt when the selection changes.
// An edit is one undoable step on every selected feature of the layer; with several features selected
// only fields they all have are shown, and a field they differ in says "mixed". With nothing selected the folder edits the defaults of the
// "New" feature type instead.
import { PILLAR_FROM, RAIL_HEIGHT } from '../../../src/metro/height.ts'
import { heightOf, isEnd } from '../../../src/metro/line-edit.ts'
import { fillHeights } from '../../../src/metro/yard.ts'
import { flipLink, linkTrack } from '../../../src/metro/link-edit.ts'
import { linkName } from './link-tool'
import { BANK_UNDER, planDecks, structureWarnings } from '../../../src/viaductgen/yard-bays.ts'
import type { FolderApi } from 'tweakpane'
import { builtAt } from '../../../src/worldmap/kerb.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { AREA_KINDS, CORNER_RADIUS_RANGE, ISLAND_ROUND_RANGE, BEND_RADIUS_RANGE, ROAD_FOOT_RANGE, ROAD_SIDE_RANGE, ROAD_WIDTH_RANGE, ROUNDABOUT_RANGE, STAIRS, METRO_LIMITS, METRO_PIERS, LINK_LIMITS, PILLAR_TYPES, WALL_LIMITS, WALL_TYPES } from '../../../src/worldmap/types.ts'
import type { Corner, JunctionArm, LayerName, MetroEntrance, MetroLink, MetroPillar, MetroPoint, MetroSpan, MetroStation, MetroTrack, Road, Wall, RoadNode } from '../../../src/worldmap/types.ts'
import { addGate } from '../../../src/worldmap/wall-edit.ts'
import { largestRadius } from '../../../src/worldmap/corner.ts'
import { clockwise, convexHull, rowFromPolygon } from '../../../src/worldmap/convert.ts'
import type { RowMode } from '../../../src/worldmap/convert.ts'
import { treeOnLine, makeSite } from '../../../src/worldmap/site.ts'
import { ringsOf } from '../../../src/worldmap/spatial.ts'
import { clusterOf, gapOf, setGap, kindOf, likeRoad, middleOfRoad, setMiddle, MIDDLES, placeAt, chain, lengthOf, lineOf, setBarrier, setBend, setCap, setFoot, setKind, setMedian, setMouth, setName, setOneway, setRoundabout, setSurface, setWidth } from '../../../src/worldmap/roadedit.ts'
import type { EndCap, PointValues } from '../../../src/worldmap/roadedit.ts'
import { writePoint } from '../../../src/worldmap/roadprops.ts'
import { SPACING, type PillarPart } from '../../../src/metro/edit.ts'
import { lineBend, splitsOf, TYPE_NAME, createMetroActions, metroData, pillarText, yardOf } from './metro-edit'
import { DEFAULT_SPLIT } from '../../../src/metro/running.ts'
import { minRadius } from '../../../src/metro/spread.ts'
import { stationArc } from '../../../src/metro/station-edit.ts'
import { geometryOf } from '../../../src/metro/edit.ts'
import { planJoints } from '../../../src/worldmap/walls.ts'
import { planWall } from '../../../src/wallgen/plan.ts'
import wallParams from '../../../src/wallgen/params.json'
import { WALL_TYPE_DEFS, type WallSpec, type WallTypeParams } from '../../../src/wallgen/types.ts'
import { FAMILY_OPTIONS, ROAD_TYPE_OPTIONS, SPECIES_OPTIONS, TYPES, WALL_TYPE_OPTIONS, parseStyles } from './factory'
import type { FeatureType } from './factory'
import type { Factory } from './factory'
import { EDITABLE } from './clipboard'
import type { JunctionIndex, RoadIndex } from './footbridge-geom'
import type { Previews } from './previews'
import type { SelectTool } from './select-tool'
import type { Edit, MapStore } from './store'
import type { Target } from '../../../src/worldmap/spatial.ts'

type Feature = { id: string } & Record<string, any>
type Field = {
  key: string
  /** Short name used in the undo label: "Set h of b12". */
  name: string
  params: Record<string, unknown>
  /** Tooltip. */
  hint?: string
  read(f: Feature): unknown
  write(f: Feature, v: any): Feature
}

/** A field as shown. */
type Binding = ReturnType<FolderApi['addBinding']>
type Row = { field: Field; binding: Binding; mixed: boolean; /** Shows NaN now. */ blank: boolean }

/** What a field shows when the selected features, or the parts of one road, do not agree. A number shows NaN as this. */
const MIXED = 'mixed'
const isBlank = (v: unknown) => typeof v === 'number' && Number.isNaN(v)
/** A field's list of choices, as the panel library takes it when it changes. */
const choices = (list: Record<string, unknown>, mixed: boolean) => [...(mixed ? [{ text: MIXED, value: MIXED as unknown }] : []), ...Object.entries(list).map(([text, value]) => ({ text, value }))]
const decimals = (step: unknown) => (String(step).split('.')[1] ?? '').length

/** The types of entrance as they are chosen: a stair with lifts is a stair in the data. */
const ENTRANCE_NAME = { stair: 'Stair', 'stair-lift': 'Stair + lift', 'double-stair': 'Double stair', lift: 'Lift only', escalator: 'Escalator' }
type EntranceKind = keyof typeof ENTRANCE_NAME
const entranceKind = (e: MetroEntrance): EntranceKind => (e.type === 'stair' && e.lifts ? 'stair-lift' : e.type)

const options = (list: readonly string[]) => Object.fromEntries(list.map((v) => [v, v]))
const plain = (key: string, params: Record<string, unknown>, name = key): Field => ({
  key,
  name,
  params: { label: key, ...params },
  read: (f) => f[key],
  write: (f, v) => ({ ...f, [key]: v }),
})
/** A field where `auto` removes the property. */
const optional = (key: string, list: Record<string, string>): Field => ({
  key,
  name: key,
  params: { label: key, options: list },
  read: (f) => f[key] ?? 'auto',
  write: (f, v) => {
    const { [key]: _drop, ...rest } = f
    return (v === 'auto' ? rest : { ...rest, [key]: v }) as Feature
  },
})
const idNumber = (id: string) => Number(/(\d+)$/.exec(id)?.[1]) || 0

const AUTO_WIDTH = 'An automatic width is one carriageway width from crossing to crossing, so changing only the type of a split part may not widen it; setting the width by hand does.'
/** A road value: read from the road (at each end in turn, to see whether they agree), set on the whole road. */
function road(key: string, params: Record<string, unknown>, hint: string, read: (r: Road) => unknown, set: (r: Road, v: any) => Road): Field {
  return { key, name: key, hint, params, read: (f) => read(f as unknown as Road), write: (f, v) => set(f as unknown as Road, v) as unknown as Feature }
}

/** Kerb to kerb at an end where both sides are set, else 0 (automatic). */
const widthAt = (e: { left?: number; right?: number } | undefined) => (e?.left !== undefined && e.right !== undefined ? Math.round((e.left + e.right) * 10) / 10 : 0)

const FIELDS: Partial<Record<LayerName, Field[]>> = {
  buildings: [
    plain('h', { min: 1, max: 150, step: 0.5 }),
    plain('style', { min: 0, max: 6, step: 1 }),
    plain('tint', { min: 0, max: 9, step: 1 }),
    optional('family', FAMILY_OPTIONS),
  ],
  areas: [
    {
      key: 'kind',
      name: 'kind',
      params: { label: 'kind', options: options(AREA_KINDS) },
      read: (f) => f.kind,
      write: (f, v) => {
        if (v !== 'water') return { ...f, kind: v }
        const { trees: _t, species: _s, ...rest } = f
        return { ...rest, kind: v } as Feature
      },
    },
    {
      key: 'trees',
      name: 'trees',
      params: { label: 'trees /ha', min: 0, max: 600, step: 10 },
      read: (f) => f.trees ?? 0,
      write: (f, v) => {
        if (f.kind === 'water') return f
        const { trees: _t, ...rest } = f
        return v > 0 ? { ...rest, trees: Math.round(v) } : (rest as Feature)
      },
    },
    optional('species', SPECIES_OPTIONS),
    { key: 'seed', name: 'seed', params: { label: 'seed', min: 0, max: 99999, step: 1 }, read: (f) => f.seed ?? idNumber(f.id), write: (f, v) => ({ ...f, seed: Math.round(v) }) },
  ],
  trees: [plain('park', {}), optional('species', SPECIES_OPTIONS)],
  zones: [
    { key: 'floorsMin', name: 'floors', params: { label: 'floors min', min: 1, max: 24, step: 1 }, read: (f) => f.floors[0], write: (f, v) => ({ ...f, floors: [Math.round(v), Math.max(Math.round(v), f.floors[1])] }) },
    { key: 'floorsMax', name: 'floors', params: { label: 'floors max', min: 1, max: 24, step: 1 }, read: (f) => f.floors[1], write: (f, v) => ({ ...f, floors: [Math.min(f.floors[0], Math.round(v)), Math.round(v)] }) },
    plain('density', { min: 0, max: 1, step: 0.05 }),
    { key: 'lotW', name: 'lot', params: { label: 'lot width', min: 4, max: 60, step: 0.5 }, read: (f) => f.lot[0], write: (f, v) => ({ ...f, lot: [v, f.lot[1]] }) },
    { key: 'lotD', name: 'lot', params: { label: 'lot depth', min: 4, max: 60, step: 0.5 }, read: (f) => f.lot[1], write: (f, v) => ({ ...f, lot: [f.lot[0], v] }) },
    plain('gap', { min: 0, max: 5, step: 0.5 }),
    {
      key: 'styles',
      name: 'styles',
      params: { label: 'styles' },
      read: (f) => (f.styles as number[]).join(','),
      write: (f, v) => {
        const styles = parseStyles(String(v))
        return styles ? { ...f, styles } : f
      },
    },
    { key: 'seed', name: 'seed', params: { label: 'seed', min: 0, max: 99999, step: 1 }, read: (f) => f.seed, write: (f, v) => ({ ...f, seed: Math.round(v) }) },
  ],
  footbridges: [
    plain('width', { min: 2.4, max: 3.8, step: 0.1 }),
    plain('left', { min: 2, max: 20, step: 0.5 }),
    plain('right', { min: 2, max: 20, step: 0.5 }),
    plain('median', { min: 0, max: 10, step: 0.5 }),
    plain('footLeft', { min: 0.5, max: 8, step: 0.5 }),
    plain('footRight', { min: 0.5, max: 8, step: 0.5 }),
    plain('stairsLeft', { options: options(STAIRS) }),
    plain('stairsRight', { options: options(STAIRS) }),
    plain('roof', {}),
  ],
  roads: [
    road('type', { label: 'type', options: ROAD_TYPE_OPTIONS }, `${AUTO_WIDTH} Internal is a private road inside a compound: no traffic (after Save and Bake), footpath or lane lines. It keeps the size it had. For a yard that is not road-shaped, draw an area of concrete.`, kindOf, setKind),
    road('width', { label: 'whole road (0 = auto)', min: 0, max: 50, step: 0.5 }, `One width for all of the road, kerb to kerb in metres, any median included. It takes the place of the widths of its points. To set the width at one point, select that point. ${AUTO_WIDTH}`, (r) => widthAt(r.ends?.a), setWidth),
    road('foot', { label: 'footpath (-1 = auto)', min: -1, max: 8, step: 0.5 }, 'Footpath on each side in metres, 0 for none. Buildings may still narrow it.', (r) => r.ends?.a?.foot ?? -1, setFoot),
    road('middle', { label: 'middle', options: options(MIDDLES) }, 'What parts the two directions: a painted line, a fence, or a raised median. The road is two-way with any of them, and the kerbs stay where they are. A fence and a median run on past side roads; at a crossing they open.', middleOfRoad, setMiddle),
    road('median', { label: 'median m (0 = none)', min: 0, max: 8, step: 0.1 }, "Width of the raised median; under 0.8 m there is none. The kerbs stay where they are; only on a narrow road do they move out, to leave 2.5 m to drive on each side. Not used on the metro's own road, whose median comes from the solver.", (r) => r.median ?? 0, setMedian),
    road('surface', { label: 'surface', options: { asphalt: 'asphalt', concrete: 'concrete' } }, 'What the carriageway is made of. Concrete is plain, without lane lines, and goes with the concrete ground type.', (r) => r.surface ?? 'asphalt', (r, v) => setSurface(r, String(v))),
    road('barrier', { label: 'barrier at entrances' }, 'A boom barrier where an internal road opens on a public one. Leave it off where the place has gates of its own.', (r) => !!r.barrier, setBarrier),
    road('oneway', { label: 'one-way' }, '', (r) => !!r.oneway, setOneway),
    road('name', { label: 'name' }, '', (r) => r.name ?? '', (r, v) => setName(r, String(v))),
  ],
  corners: [
    {
      key: 'r',
      name: 'radius',
      // No step here: it would show a radius dragged on the map as the nearest half metre.
      params: { label: 'radius m', min: CORNER_RADIUS_RANGE[0], max: CORNER_RADIUS_RANGE[1], format: (v: number) => v.toFixed(1) },
      read: (f) => f.r,
      write: (f, v) => ({ ...f, r: Math.max(CORNER_RADIUS_RANGE[0], Math.round(v * 2) / 2) }),
    },
  ],
  islands: [plain('r', { label: 'rounding m', min: ISLAND_ROUND_RANGE[0], max: ISLAND_ROUND_RANGE[1], step: 0.5 }, 'rounding')],
  walls: [
    { key: 'type', name: 'type', params: { label: 'type', options: options(WALL_TYPES) }, read: (f) => f.type, write: (f, v) => ({ ...f, type: v }) },
    { key: 'h', name: 'h', params: { label: 'h', min: WALL_LIMITS.h[0], max: WALL_LIMITS.h[1], step: 0.1 }, read: (f) => f.h, write: (f, v) => ({ ...f, h: Math.round(v * 10) / 10 }) },
    { key: 't', name: 't', params: { label: 't', min: WALL_LIMITS.t[0], max: WALL_LIMITS.t[1], step: 0.01 }, read: (f) => f.t, write: (f, v) => ({ ...f, t: Math.round(v * 100) / 100 }) },
    { key: 'seed', name: 'seed', params: { label: 'seed', min: 0, max: 99999, step: 1 }, read: (f) => f.seed, write: (f, v) => ({ ...f, seed: Math.round(v) }) },
    { key: 'overlays', name: 'overlays', params: { label: 'overlays', min: 0, max: 1, step: 0.05 }, read: (f) => f.overlays, write: (f, v) => ({ ...f, overlays: Math.round(v * 100) / 100 }) },
  ],
}

/** The fields of a junction footbridge; the arms have their own list. */
const JUNCTION_FIELDS: Field[] = [
  { key: 'seed', name: 'seed', params: { label: 'seed', min: 0, max: 99999, step: 1 }, read: (f) => f.seed, write: (f, v) => ({ ...f, seed: Math.round(v) }) },
  plain('width', { min: 2.4, max: 3.8, step: 0.1 }, 'deck width'),
  plain('footpath', { min: 1, max: 8, step: 0.5 }),
  plain('island', { min: 0, max: 20, step: 0.5 }),
  plain('roof', {}),
  {
    key: 'rotation',
    name: 'rotation',
    params: { label: 'rotation °', min: -180, max: 180, step: 1 },
    read: (f) => Math.round((f.dir * 180) / Math.PI),
    write: (f, v) => ({ ...f, dir: Math.round(((v * Math.PI) / 180) * 1000) / 1000 }),
  },
]
const COMMON_BRIDGE_FIELDS = ['width', 'roof']

const deg = (rad: number) => Math.round(((rad * 180) / Math.PI) * 10) / 10
const rad = (d: number) => Math.round(((d * Math.PI) / 180) * 1000) / 1000
const parseHeadings = (text: string): number[] =>
  String(text)
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)
    .filter(Number.isFinite)
    .map(rad)

const POLYGON_LAYERS = new Set<LayerName>(['buildings', 'areas', 'zones'])

/** What the selection can be converted to: polygons to other polygons or a tree row, three or more trees to a tree region. */
function convertOptions(sel: readonly Target[]): Record<string, string> | null {
  if (!sel.length) return null
  if (sel.every((t) => POLYGON_LAYERS.has(t.layer))) {
    const out: Record<string, string> = { 'Convert to…': '' }
    for (const t of TYPES) if (t.shape === 'polygon') out[t.label] = t.id
    out['Tree row (longest edge)'] = 'row-edge'
    out['Tree row (whole outline)'] = 'row-outline'
    return out
  }
  if (sel.length >= 3 && sel.every((t) => t.layer === 'trees')) return { 'Convert to…': '', 'Tree region (hull of the trees)': 'tree-region' }
  return null
}

const KIND: Partial<Record<LayerName, string>> = { buildings: 'building', areas: 'area', trees: 'tree', zones: 'zone', footbridges: 'footbridge', metroStations: 'station', metroPillars: 'pillar', metroSpans: 'span', metroPoints: 'metro point', roads: 'road', roadNodes: 'road node', corners: 'corner', islands: 'island', walls: 'wall', metroTracks: 'track', metroLinks: 'link' }

/** The opening a median gets when it is given one, metres. */
const GAP = 12

/** The fields of the defaults of a new feature of the type: group of Factory.defaults, key, binding params. */
function defaultFields(type: string): { group: string; key: string; params: Record<string, unknown> }[] {
  const species = { label: 'species', options: SPECIES_OPTIONS }
  switch (type) {
    case 'road':
      return [{ group: 'road', key: 'type', params: { label: 'type', options: ROAD_TYPE_OPTIONS } }]
    case 'building':
      return [
        { group: 'building', key: 'h', params: { label: 'h', min: 1, max: 150, step: 0.5 } },
        { group: 'building', key: 'style', params: { label: 'style', min: 0, max: 6, step: 1 } },
        { group: 'building', key: 'tint', params: { label: 'tint', min: 0, max: 9, step: 1 } },
        { group: 'building', key: 'family', params: { label: 'family', options: FAMILY_OPTIONS } },
      ]
    case 'tree-region':
      return [
        { group: 'region', key: 'trees', params: { label: 'trees /ha', min: 0, max: 600, step: 10 } },
        { group: 'region', key: 'species', params: species },
      ]
    case 'area-water':
      return []
    case 'island':
      return [{ group: 'island', key: 'r', params: { label: 'rounding m', min: ISLAND_ROUND_RANGE[0], max: ISLAND_ROUND_RANGE[1], step: 0.5 } }]
    case 'zone':
      return [
        { group: 'zone', key: 'floorsMin', params: { label: 'floors min', min: 1, max: 24, step: 1 } },
        { group: 'zone', key: 'floorsMax', params: { label: 'floors max', min: 1, max: 24, step: 1 } },
        { group: 'zone', key: 'density', params: { label: 'density', min: 0, max: 1, step: 0.05 } },
        { group: 'zone', key: 'lotW', params: { label: 'lot width', min: 4, max: 60, step: 0.5 } },
        { group: 'zone', key: 'lotD', params: { label: 'lot depth', min: 4, max: 60, step: 0.5 } },
        { group: 'zone', key: 'gap', params: { label: 'gap', min: 0, max: 5, step: 0.5 } },
        { group: 'zone', key: 'styles', params: { label: 'styles' } },
      ]
    case 'tree':
      return [
        { group: 'tree', key: 'park', params: { label: 'park' } },
        { group: 'tree', key: 'species', params: species },
      ]
    case 'wall':
      return [
        { group: 'wall', key: 'type', params: { label: 'type', options: WALL_TYPE_OPTIONS } },
        { group: 'wall', key: 'h', params: { label: 'h', min: WALL_LIMITS.h[0], max: WALL_LIMITS.h[1], step: 0.1 } },
        { group: 'wall', key: 't', params: { label: 't', min: WALL_LIMITS.t[0], max: WALL_LIMITS.t[1], step: 0.01 } },
        { group: 'wall', key: 'overlays', params: { label: 'overlays', min: 0, max: 1, step: 0.05 } },
      ]
    case 'tree-row':
      return [
        { group: 'row', key: 'spacing', params: { label: 'spacing m', min: 2, max: 40, step: 0.5 } },
        { group: 'tree', key: 'park', params: { label: 'park' } },
        { group: 'tree', key: 'species', params: species },
      ]
    default:
      return [
        { group: 'area', key: 'trees', params: { label: 'trees /ha', min: 0, max: 600, step: 10 } },
        { group: 'area', key: 'species', params: species },
      ]
  }
}

export type PropertiesContext = {
  previews: Previews
  roads: RoadIndex
  junctions: JunctionIndex
  /** The finished roads as shown. */
  network(): RoadNetwork
  /** Shows the layer of a type that is hidden (what a conversion made would not be seen otherwise); a reason when it is locked. */
  reveal(type: FeatureType): string
  /** The supports the planner put in a section and how many are the type it asks for; null while it has not run. */
  say(text: string, bad?: boolean): void
  /** Draws the map again after something is put on trial. */
  redraw(): void
  /** Other widths of roads are on trial, or no longer. */
  tried(): void
}

export function createProperties(panel: FolderApi, store: MapStore, select: SelectTool, factory: Factory, ctx: PropertiesContext) {
  const folder = panel.addFolder({ title: 'Properties', expanded: true })
  let applying = false
  let alive = true
  let model: Record<string, unknown> = {}
  let rows: Row[] = []
  let layer: LayerName | null = null
  /** The features the fields were built for: a value typed for them is theirs, whatever is selected by the time it arrives. */
  let targets: Target[] = []
  /** Read-only lines under the fields: what the bake will make of the feature, and what the checks say. */
  const info = { preview: '', issues: '', length: '', built: '' }
  let infoFor: Target | null = null

  /** Builds the folder anew a moment later: a field may not go in the middle of its own change. */
  let waiting = 0
  const later = () => {
    waiting ||= window.setTimeout(() => {
      waiting = 0
      if (alive) build()
    })
  }

  /** Why these layers cannot be changed now has been said; false when they can. */
  function refused(layers: Iterable<LayerName>): boolean {
    const why = select.refusal(layers)
    if (why) ctx.say(why, true)
    return !!why
  }

  /** Every edit made here: one undoable step, unless a layer of it is locked. */
  function apply(label: string, edits: Edit[]): boolean {
    if (!refused(edits.map((e) => e.layer))) return store.commit(label, edits)
    // Show what the data says again.
    later()
    return false
  }

  /** "42.0 m · 15 posts · 1 gate": what the generator will make of the wall, joined to its neighbours. */
  function wallInfo(id: string): string {
    const all = store.state.walls.features
    const f = all.find((w) => w.id === id)
    if (!f || f.line.length < 4) return ''
    try {
      const ends = planJoints(all).get(id)
      const free = { post: true, ext: 0, t: f.t, h: f.h }
      const spec: WallSpec = { id: f.id, type: f.type, h: f.h, t: f.t, seed: f.seed, overlays: f.overlays, line: f.line, gates: f.gates ?? [], ends: ends ?? [free, free] }
      const p = (wallParams.types as Record<string, WallTypeParams>)[f.type] ?? (wallParams.types['plastered-concrete'] as WallTypeParams)
      const plan = planWall(spec, p, wallParams.maxPiece)
      const gates = spec.gates.length
      return `${plan.len.toFixed(1)} m · ${plan.posts.length} posts${gates ? ` · ${gates} gate${gates === 1 ? '' : 's'}` : ''}`
    } catch {
      return ''
    }
  }

  function trackInfo(id: string): string {
    const yard = yardOf(store)
    const t = yard.tracks.get(id)
    if (!t) return 'no track: it needs two points apart'
    const radius = t.radius > 5000 ? 'straight' : `least radius ${Math.round(t.radius)} m`
    const warnings = [...yard.warnings.filter((w) => w.id === id), ...structureWarnings(yard, decksOf(yard), onRoad, id)]
    return [`${t.curve.length.toFixed(1)} m · ${radius}`, ...new Set(warnings.map((w) => w.text))].join('\n')
  }

  const decks = new WeakMap<object, ReturnType<typeof planDecks>>()
  function decksOf(yard: ReturnType<typeof yardOf>) {
    let d = decks.get(yard)
    if (!d) decks.set(yard, (d = planDecks(yard)))
    return d
  }

  /** Is a carriageway within r of the place? The median is free. */
  function onRoad(x: number, z: number, r: number) {
    const net = ctx.network()
    const road = builtAt(net, x, z, 40)
    if (!road || !builtAt(net, x, z, road.width / 2 + r)) return false
    return !(road.median / 2 > r && builtAt(net, x, z, road.median / 2 - r))
  }

  /** The rail's height above the ground at the held point of a track, or at all of them. */
  function addTrackHeight(id: string) {
    const f = store.get('metroTracks', id) as unknown as MetroTrack | undefined
    if (!f) return
    const n = f.line.length / 2
    const i = select.activeVertex?.vertex
    const points = i === undefined || i >= n ? Array.from({ length: n }, (_, k) => k) : [i]
    const all = fillHeights(f.line, f.h)
    const mixed = points.some((k) => all[k] !== all[points[0]])
    const own = points.some((k) => typeof f.h?.[k] === 'number')
    const set = (h: number | null) => {
      select.trackHeights(() => h)
      later()
    }
    const [lo, hi] = METRO_LIMITS.height
    const what = points.length === 1 ? `point ${points[0] + 1} of ${n}` : 'all points'
    const row = folder.addBinding({ h: all[points[0]] }, 'h', { label: `height m, ${what}${mixed ? ' (mixed)' : own ? '' : ' (inherited)'}`, min: lo, max: hi, step: 0.1, format: (v: number) => v.toFixed(1) })
    row.element.title = `Rail above the ground. Under ${BANK_UNDER} m a ballast bank, up to ${PILLAR_FROM} m a girder on a solid ramp, above that on piers. Click a point of the track to set it alone. Page Up / Page Down raise and lower by 0.5 m (Shift 0.1).`
    row.on('change', (ev: { value: number; last?: boolean }) => {
      if (!applying && ev.last !== false) set(Math.round(ev.value * 10) / 10)
    })
    if (own) folder.addButton({ title: points.length === 1 ? 'Inherit from its neighbours' : 'Back on the ground' }).on('click', () => set(null))
  }

  function linkInfo(id: string): string {
    const yard = yardOf(store)
    const link = yard.links.get(id)
    if (!link) return 'no link'
    const warnings = [...new Set(yard.warnings.filter((w) => w.id === id).map((w) => w.text))]
    return [link.routes.length ? `${linkName(link.from)} and ${linkName(link.to)}, ${link.length.toFixed(1)} m` : 'not built', ...warnings].join('\n')
  }

  function addLink(id: string) {
    const f = store.get('metroLinks', id) as unknown as MetroLink | undefined
    if (!f) return
    const laid = yardOf(store).links.get(id)
    const put = (label: string, next: MetroLink) => {
      apply(label, [{ layer: 'metroLinks', id, after: next as unknown as Edit['after'] }])
      later()
    }
    const type = folder.addBinding({ kind: f.kind }, 'kind', { label: 'type', options: { Crossover: 'crossover', Scissors: 'scissors' } })
    type.on('change', (ev: { value: MetroLink['kind'] }) => {
      if (!applying) put(`Make ${id} a ${ev.value}`, { ...f, kind: ev.value })
    })
    const [min, max] = LINK_LIMITS.length
    const row = folder.addBinding({ length: f.length ?? laid?.length ?? min }, 'length', { label: f.length === undefined ? 'length m (standard)' : 'length m', min, max, step: 0.1, format: (v: number) => v.toFixed(1) })
    row.on('change', (ev: { value: number; last?: boolean }) => {
      if (!applying && ev.last !== false) put(`Set the length of ${id}`, { ...f, length: Math.round(ev.value * 100) / 100 })
    })
    if (f.length !== undefined)
      folder.addButton({ title: 'Standard length (1:9)' }).on('click', () => {
        const { length: _, ...plain } = f
        put(`Set ${id} to the standard length`, plain)
      })
    folder.addButton({ title: 'Flip direction' }).on('click', () => {
      const on = linkTrack(yardOf(store), store.trackLine(), f.from)
      if (on && laid?.length) put(`Flip ${id}`, flipLink(f, on, laid.length))
    })
  }

  function infoText() {
    const t = infoFor
    if (!t) return
    if (t.layer === 'zones') {
      const lots = ctx.previews.zoneLots(t.id)
      info.preview = lots ? `${lots.length} lots` : 'working out the lots…'
    } else if (t.layer === 'areas') {
      const f = store.get('areas', t.id) as Feature | undefined
      const on = !!f && (f.trees ?? 0) > 0
      const n = on ? ctx.previews.treeCount(t.id) : 0
      info.preview = !on ? '' : n === null ? 'working out the trees…' : `about ${n} scattered trees`
    }
    if (t.layer === 'roads') {
      info.length = lengthText([t])
      info.built = builtText(t.id)
    }
    if (t.layer === 'corners') {
      const f = store.get('corners', t.id) as unknown as Corner | undefined
      const most = f ? largestRadius(f) : null
      info.preview = !f ? '' : most === null ? 'the kerbs do not meet' : `${most.toFixed(1)} m`
    }
    if (t.layer === 'walls') info.preview = wallInfo(t.id)
    if (t.layer === 'metroTracks') info.preview = trackInfo(t.id)
    if (t.layer === 'metroLinks') info.preview = linkInfo(t.id)
    const issues = store.issuesFor(t.id)
    info.issues = issues.length ? issues.map((i) => `${i.level}: ${i.msg}`).join('\n') : 'no problems'
  }

  /** The width the solver gave the middle of the road, which the automatic values do not show. */
  function builtText(id: string) {
    const r = store.net.road(id)
    const line = r && lineOf(store.net, r)
    if (!line) return ''
    const mid = placeAt(line, chain(line), lengthOf(line) / 2)
    const b = builtAt(ctx.network(), mid.x, mid.z)
    return !b ? 'inside a crossing' : `${b.width.toFixed(1)} m wide, ${b.median ? `median ${b.median.toFixed(1)} m` : 'no median'}`
  }

  /** Gives the other selected roads the shape of the first. */
  function match(sel: readonly Target[]) {
    const model = store.net.road(sel[0].id)
    if (!model) return
    const edits: Edit[] = sel.slice(1).flatMap((t) => {
      const r = store.net.road(t.id)
      const next = r && likeRoad(r, model)
      return next && JSON.stringify(next) !== JSON.stringify(r) ? [{ layer: 'roads' as const, id: t.id, after: next }] : []
    })
    if (!edits.length) return void ctx.say('They are the same already.')
    apply(edits.length === 1 ? `Make ${edits[0].id} like ${model.id}` : `Make ${edits.length} roads like ${model.id}`, edits)
  }

  function lengthText(sel: readonly Target[]) {
    let total = 0
    for (const t of sel) {
      const r = store.net.road(t.id)
      const line = r && lineOf(store.net, r)
      if (line) total += lengthOf(line)
    }
    return `${total.toFixed(1)} m`
  }

  /** The length and the crossing settings under the fields of roads and road nodes. */
  function addRoad(sel: readonly Target[]) {
    const roads = sel.every((t) => t.layer === 'roads')
    if (roads) {
      info.length = lengthText(sel)
      folder.addBinding(info, 'length', { label: 'length', readonly: true })
      if (sel.length === 1) {
        info.built = builtText(sel[0].id)
        folder.addBinding(info, 'built', { label: 'as built', readonly: true })
      } else {
        const like = folder.addButton({ title: `Make like ${sel[0].id} (first)` })
        like.element.title = 'Gives the other selected roads the type, widths, median or fence, and surface of the one you selected first.'
        like.on('click', () => match(select.selection))
      }
    }
    if (sel.length === 1 && sel[0].layer === 'roadNodes') {
      addPoint(sel[0])
      if (!sel[0].arm) {
        addRoundabout(sel[0].id)
        addGap(sel[0].id)
      }
    }
    addClip()
    if (roads) return
    if (sel.every((t) => t.arm)) folder.addButton({ title: sel.length > 1 ? 'Automatic mouth points' : 'Automatic mouth point' }).on('click', () => select.deleteSelected())
    else folder.addButton({ title: sel.length > 1 ? 'Merge / dissolve points' : 'Dissolve point' }).on('click', () => select.deleteSelected())
  }

  /** The measures of a road point: one between two roads, at a dead end, or a mouth point of a crossing. */
  function addPoint(t: Target) {
    const place = select.points.placeFor(t)
    if (!place) return
    const { ref } = place.writes[0]
    const at = store.net.road(ref.road)?.ends?.[ref.end]
    const [road, end] = (t.arm?.split(':') ?? []) as [string?, ('a' | 'b')?]
    const from = road && end ? store.net.road(road)?.ends?.[end]?.at : undefined
    const node = place.bend ? store.net.node(place.bend) : undefined
    const m = { radius: node?.r ?? -1, width: widthAt(at), left: at?.left ?? 0, right: at?.right ?? 0, foot: at?.foot ?? -1, mouth: from ?? -1 }
    const add = (key: keyof typeof m, label: string, range: readonly [number, number], step: number, hint: string, set: (v: number) => void) => {
      const row = folder.addBinding(m, key, { label, min: range[0], max: range[1], step })
      row.element.title = hint
      row.on('change', (ev: { last?: boolean; value: number }) => {
        if (!applying && ev.last !== false) set(ev.value)
      })
    }
    const name = t.arm ? `the mouth of ${road}` : t.id
    const point = (values: PointValues) => {
      const now = select.points.placeFor(t)
      const edits = now ? writePoint(store.net, now.writes, values) : []
      if (edits.length) apply(`Set the road at ${name}`, edits as unknown as Edit[])
    }
    if (place.bend)
      add('radius', 'bend radius (-1 = auto)', [-1, BEND_RADIUS_RANGE[1]], 0.5, 'How round the road turns here, metres; 0 is a sharp corner.', (v) => {
        const now = store.net.node(t.id)!
        apply(`Bend at ${t.id}`, [setBend(now, v < 0 ? undefined : v)])
      })
    add('width', 'width here (0 = auto)', [0, ROAD_WIDTH_RANGE[1]], 0.1, 'Kerb to kerb at this point; up to the next point with a width the road changes evenly.', (v) => point({ left: v > 0 ? v / 2 : null, right: v > 0 ? v / 2 : null }))
    for (const side of ['left', 'right'] as const)
      add(side, `${side} kerb m (0 = auto)`, [0, ROAD_SIDE_RANGE[1]], 0.1, `From the middle line to the ${side} kerb, as ${ref.road} runs.`, (v) => point({ [side]: v > 0 ? v : null }))
    add('foot', 'footpath here (-1 = auto)', [-1, ROAD_FOOT_RANGE[1]], 0.5, 'Footpath on each side at this point, metres, 0 for none.', (v) => point({ foot: v < 0 ? null : v }))
    if (place.dead) {
      const end = { cap: (store.net.node(t.id)?.cap ?? 'square') as EndCap }
      const row = folder.addBinding(end, 'cap', { label: 'dead end', options: { square: 'square', round: 'round', open: 'open' } })
      row.element.title = 'Square: the kerb across and the footpath round behind it. Round: a half circle. Open: cut off, for a road that goes on off the map.'
      row.on('change', () => {
        const now = store.net.node(t.id)
        if (!applying && now) apply(`${end.cap[0].toUpperCase()}${end.cap.slice(1)} end at ${t.id}`, [setCap(now, end.cap)])
      })
    }
    if (road && end)
      add('mouth', 'mouth m (-1 = auto)', [-1, 90], 0.5, "Metres from the crossing's point to where the road begins, or nearer than that to where its median ends.", (v) => {
        const now = store.net.road(road)
        if (now) apply(`Move ${name}`, [{ layer: 'roads', id: road, after: setMouth(now, end, v < 0 ? undefined : v) as unknown as Edit['after'] }])
      })
  }

  /** Copy and paste of the properties of roads and points. */
  function addClip() {
    const copy = folder.addButton({ title: 'Copy properties' })
    copy.element.title = 'Ctrl+Shift+C. A road: type, link, surface, one-way, name, median, fence, barrier, internal. A point: widths, footpath, bend radius and dead end.'
    copy.on('click', () => select.copyProperties())
    const paste = folder.addButton({ title: 'Paste properties' })
    paste.element.title = 'Ctrl+Shift+V. On every selected road or point, as one step.'
    paste.on('click', () => select.pasteProperties())
  }

  /** Whether the crossing is a roundabout, and its measures. The map shows it while a slider moves. */
  function addRoundabout(id: string) {
    const node = store.net.node(id)
    if (!node || (store.net.at(id).length < 2 && !node.roundabout)) return
    const set = (change: Parameters<typeof setRoundabout>[1]) => apply(change ? `Roundabout at ${id}` : `No roundabout at ${id}`, [setRoundabout(store.net.node(id)!, change)])
    const m = { on: !!node.roundabout, ...node.roundabout }
    const on = folder.addBinding(m, 'on', { label: 'roundabout' })
    on.element.title = 'A round island with its middle on this point, and a road round it that every road here opens into. Drag the point to the middle of the circle on the satellite picture.'
    on.on('change', () => void (!applying && set(m.on ? {} : undefined)))
    store.setTrial(null)
    if (!node.roundabout) return
    for (const [key, label, hint] of [
      ['r', 'island radius m', 'From the middle to the kerb of the island.'],
      ['ring', 'road round it m', 'Width of the road between the island and the outer kerb.'],
      ['foot', 'island footpath m', 'A footpath along the edge of the island, 0 for none.'],
    ] as const) {
      const [min, max] = ROUNDABOUT_RANGE[key]
      const row = folder.addBinding(m as Record<typeof key, number>, key, { label, min, max, step: 0.5 })
      row.element.title = hint
      row.on('change', (ev: { value: number; last?: boolean }) => {
        const at = store.net.node(id)
        if (applying || !at) return
        const next = setRoundabout(at, { [key]: ev.value })
        store.setTrial(ev.last === false ? { id, roundabout: (next.after as RoadNode).roundabout! } : null)
        ctx.redraw()
        if (ev.last !== false) apply(`Roundabout at ${id}`, [next])
      })
    }
  }

  /** The opening in the median at a crossing. */
  function addGap(id: string) {
    const roads = new Set(clusterOf(store.net, id).flatMap((n) => store.net.at(n).map((r) => r.id)))
    if (roads.size < 3 || store.net.node(id)?.roundabout) return
    const now = gapOf(store.net, id)
    const m = { median: now === undefined ? 'auto' : now ? 'gap' : 'closed', gap: now || GAP }
    const set = (gap: number | undefined) => {
      const edits = setGap(store.net, id, gap)
      if (edits.length) apply(gap === undefined ? `Automatic median at ${id}` : gap ? `Median gap at ${id}` : `Close median at ${id}`, edits)
    }
    folder
      .addBinding(m, 'median', { label: 'median here', options: { 'automatic (closed at a T)': 'auto', closed: 'closed', gap: 'gap' } })
      .on('change', () => {
        if (applying) return
        set(m.median === 'auto' ? undefined : m.median === 'gap' ? m.gap : 0)
      })
    if (now)
      folder.addBinding(m, 'gap', { label: 'gap m', min: 4, max: 40, step: 1 }).on('change', (ev: { last?: boolean }) => {
        if (!applying && ev.last !== false) set(m.gap)
      })
  }

  function refreshInfo() {
    if (!infoFor) return
    applying = true
    try {
      infoText()
      folder.refresh()
    } finally {
      applying = false
    }
  }

  function convertZone(t: Target) {
    const zone = store.get('zones', t.id)
    if (!zone) return
    const lots = ctx.previews.lotsNow(t.id)
    if (!lots.length) return void ctx.say('No lot fits in this zone, so there is nothing to convert.', true)
    const edits: Edit[] = [
      { layer: 'zones', id: t.id, after: null },
      ...lots.map((lot) => {
        const id = store.newId('buildings')
        return { layer: 'buildings' as const, id, after: { id, h: lot.h, style: lot.style, tint: lot.tint, rings: lot.rings } }
      }),
    ]
    if (refused(['zones'])) return
    const locked = ctx.reveal(TYPES.find((x) => x.id === 'building')!)
    if (locked) return void ctx.say(locked, true)
    select.cancel()
    if (!apply(`Convert zone ${t.id} to ${lots.length} buildings`, edits)) return
    select.select(edits.filter((e) => e.after).map((e) => ({ layer: e.layer, id: e.id })))
    ctx.say(`Converted zone ${t.id} to ${lots.length} buildings.`)
  }

  function refit(t: Target) {
    const f = store.get('footbridges', t.id) as Feature | undefined
    if (!f) return
    const fit = ctx.roads.fitAt(f.x, f.z, 30)
    if (!fit) return void ctx.say('No road within 30 m of this footbridge.', true)
    if (apply(`Re-fit ${t.id} to road`, [{ layer: 'footbridges', id: t.id, after: { ...f, ...fit } }])) ctx.say(`Re-fitted ${t.id} to the road.`)
  }

  // --- Convert to ... ---

  /** Whether the feature already is what `to` would make of it. */
  function already(t: Target, f: Feature, to: string): boolean {
    if (t.layer === 'buildings') return to === 'building'
    if (t.layer === 'zones') return to === 'zone'
    if (t.layer === 'areas') {
      const type = TYPES.find((x) => x.id === to)
      return !!type && type.layer === 'areas' && f.kind === type.kind && (to === 'tree-region' ? (f.trees ?? 0) > 0 : !((f.trees ?? 0) > 0))
    }
    return false
  }

  function convertSelection(to: string) {
    const sel = [...select.selection]
    if (!to || !sel.length || refused(sel.map((t) => t.layer))) return
    const edits: Edit[] = []
    let label = ''
    let note = ''
    if (sel.every((t) => t.layer === 'trees')) {
      const pts: number[] = []
      for (const t of sel) {
        const f = store.get('trees', t.id) as Feature | undefined
        if (f) pts.push(f.x, f.z)
      }
      const hull = convexHull(pts)
      if (!hull) return void ctx.say('The trees need to make an area: at least 3 that are not in a line.', true)
      edits.push(...sel.map((t) => ({ layer: 'trees' as const, id: t.id, after: null })), ...factory.create('tree-region', { ring: hull }))
      label = `Convert ${sel.length} trees to a tree region`
      note = `Made a tree region from ${sel.length} trees (convex hull).`
    } else {
      const row = to === 'row-edge' || to === 'row-outline'
      // Trees may not stand on a road or the line, or in a building (other than the one being converted).
      const gone = new Set(sel.filter((t) => t.layer === 'buildings').map((t) => t.id))
      const site = row ? makeSite({ ...store.state, buildings: { ...store.state.buildings, features: store.state.buildings.features.filter((b) => !gone.has(b.id)) } }) : null
      const ok = (x: number, z: number) => !treeOnLine(x, z) && !site!.onRoad(x, z, 0) && !site!.blocked([x - 0.2, z - 0.2, x - 0.2, z + 0.2, x + 0.2, z + 0.2, x + 0.2, z - 0.2])
      let made = 0,
        skipped = 0,
        kept = 0,
        done = 0
      for (const t of sel) {
        const f = store.get(t.layer, t.id) as Feature | undefined
        const rings = f ? ringsOf(t.layer, f) : []
        if (!f || !rings.length || rings[0].length < 6) continue
        if (row) {
          const r = rowFromPolygon(clockwise(rings[0]), to === 'row-edge' ? ('edge' as RowMode) : ('outline' as RowMode), factory.defaults.row.spacing, ok)
          skipped += r.skipped
          made += r.points.length
          for (const p of r.points) edits.push(...factory.create('tree', { point: p }))
          edits.push({ layer: t.layer, id: t.id, after: null })
        } else if (already(t, f, to)) kept++
        else {
          done++
          edits.push(...factory.create(to, { ring: rings[0], rings: t.layer === 'zones' ? [rings[0]] : rings }), { layer: t.layer, id: t.id, after: null })
        }
      }
      const type = TYPES.find((x) => x.id === to)
      if (row) {
        if (!made) return void ctx.say(`No tree fits: all ${skipped} places fail the checks (road, building or the line).`, true)
        label = `Convert ${sel.length === 1 ? sel[0].id : sel.length + ' features'} to a tree row`
        note = `Made ${made} trees${skipped ? `, skipped ${skipped} that fail the checks` : ''} (every ${factory.defaults.row.spacing} m).`
      } else {
        if (!edits.length) return void ctx.say(kept ? 'Already that type.' : 'Nothing to convert.', true)
        label = `Convert ${sel.length === 1 ? sel[0].id : sel.length + ' features'} to ${type?.label.toLowerCase() ?? to}`
        note = `Converted ${done} to ${type?.label.toLowerCase() ?? to}${kept ? `, ${kept} already were` : ''}.`
      }
    }
    select.cancel()
    const made = edits.find((e) => e.after)
    const madeType = made ? (made.layer === 'trees' ? TYPES.find((x) => x.id === 'tree') : to === 'tree-region' ? TYPES.find((x) => x.id === 'tree-region') : TYPES.find((x) => x.id === to)) : undefined
    if (madeType) {
      const why = ctx.reveal(madeType)
      if (why) return void ctx.say(why, true)
    }
    if (!apply(label, edits)) return
    select.select(edits.filter((e) => e.after && !(e.layer === 'trees' && sel.some((t) => t.id === e.id))).map((e) => ({ layer: e.layer, id: e.id })))
    ctx.say(note)
  }

  // --- Junction footbridge arms ---

  const junctionOf = (t: Target) => {
    const f = store.get('footbridges', t.id) as Feature | undefined
    return f && f.kind === 'junction' ? f : undefined
  }
  function setArms(t: Target, label: string, change: (f: Feature, arms: JunctionArm[]) => Partial<Feature>): boolean {
    const f = junctionOf(t)
    if (!f) return false
    const arms = (f.arms as JunctionArm[]).map((a) => ({ ...a, stairs: [...a.stairs] }))
    return apply(label, [{ layer: 'footbridges', id: t.id, after: { ...f, ...change(f, arms) } }])
  }
  function addArm(t: Target) {
    setArms(t, `Add an arm to ${t.id}`, (_f, arms) => {
      if (arms.length >= 8) return {}
      // Into the middle of the widest gap.
      const sorted = arms.map((a) => a.angle).sort((a, b) => a - b)
      let best = 0,
        at = sorted[0] ?? 0
      sorted.forEach((a, i) => {
        const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2
        if (next - a > best) {
          best = next - a
          at = a + (next - a) / 2
        }
      })
      const len = arms.length ? arms.reduce((s, a) => s + a.length, 0) / arms.length : 20
      arms.push({ angle: Math.round((((at + Math.PI) % (Math.PI * 2)) - Math.PI) * 1000) / 1000, length: Math.round(len * 10) / 10, stairs: [Math.round(at * 1000) / 1000] })
      return { arms }
    })
  }
  function removeArm(t: Target, k: number) {
    setArms(t, `Remove arm ${k + 1} of ${t.id}`, (_f, arms) => (arms.length > 2 ? { arms: arms.filter((_, i) => i !== k) } : {}))
  }
  function rebuildArms(t: Target) {
    const f = junctionOf(t)
    if (!f) return
    const hit = ctx.junctions.nearest(f.x, f.z, 60)
    const found = hit ? ctx.junctions.armsAt(hit, { x: f.x, z: f.z }) : null
    if (!found) return void ctx.say('No junction with two or more roads within 60 m of the centre.', true)
    if (setArms(t, `Rebuild arms of ${t.id} from roads`, () => ({ arms: found.arms, dir: 0, footpath: found.foot }))) ctx.say(`Rebuilt ${found.arms.length} arms from the roads at the junction.`)
  }

  const clear = () => {
    // A value typed but not entered is set now, while its field and features are still known.
    const typing = document.activeElement
    if (typing instanceof HTMLElement && folder.element.contains(typing)) typing.blur()
    for (const child of [...folder.children]) folder.remove(child)
    trying([])
  }

  const featuresOf = () => targets.map((t) => store.get(t.layer, t.id) as Feature | undefined).filter((f): f is Feature => !!f)

  /** A road as seen from each of its ends, for the values that may differ between them. */
  const partsOf = (r: Road) => (['a', 'b'] as const).map((end) => ({ ...r, ends: { a: r.ends?.[end], b: r.ends?.[end] } }) as unknown as Feature)
  /** The value the features have, the first one's when they do not all have the same. */
  function valueOf(field: Field): { value: unknown; mixed: boolean } | null {
    let first: { value: unknown; text: string } | null = null
    for (const f of featuresOf())
      for (const part of layer === 'roads' ? partsOf(f as unknown as Road) : [f]) {
        const value = field.read(part)
        const text = String(JSON.stringify(value))
        if (!first) first = { value, text }
        else if (first.text !== text) return { value: first.value, mixed: true }
      }
    return first && { value: first.value, mixed: false }
  }

  /** Puts in a field what the features have now. When they differ it holds a value none of them has, so that any choice is a change. */
  function show(row: Row) {
    const now = valueOf(row.field)
    if (!now) return
    const { key, params } = row.field
    const list = params.options as Record<string, unknown> | undefined
    const offer = (mixed: boolean) => ((row.binding as unknown as { options: unknown }).options = choices(list!, mixed))
    const onOff = typeof now.value === 'boolean'
    // The value has to be in the list while it is shown.
    if (list && now.mixed && !row.mixed) offer(true)
    model[key] = !now.mixed ? now.value : onOff ? false : typeof now.value === 'number' ? NaN : MIXED
    row.binding.refresh()
    if (list && !now.mixed && row.mixed) offer(false)
    if (onOff) {
      row.binding.label = `${params.label}${now.mixed ? ` (${MIXED})` : ''}`
      const box = row.binding.element.querySelector('input')
      if (box) box.indeterminate = now.mixed
    }
    row.mixed = now.mixed
  }

  function values() {
    for (const row of rows) show(row)
  }

  function addField(field: Field) {
    const params = { ...field.params }
    const now = valueOf(field)
    // Built with a real value: the library takes its steps from the first one.
    model[field.key] = now?.value
    if (typeof now?.value === 'number' && !params.options) {
      const own = params.format as ((v: number) => string) | undefined
      params.format = (v: number) => (isBlank(v) ? MIXED : own ? own(v) : v.toFixed(decimals(params.step)))
    }
    const binding = folder.addBinding(model, field.key, params)
    const row: Row = { field, binding, mixed: false, blank: false }
    // The whole panel is refreshed now and then. NaN is never equal to itself, so that would wipe what is being typed over it.
    const fetch = binding.refresh.bind(binding)
    binding.refresh = () => {
      if (!row.blank || !isBlank(model[field.key])) fetch()
    }
    if (field.hint) binding.element.title = field.hint
    binding.on('change', (ev: { last?: boolean; value: unknown }) => {
      row.blank = isBlank(ev.value)
      if (applying) return
      if (ev.last === false) return attempt(field, ev.value)
      commit(field, ev.value)
      if (layer === 'roads') trying([])
    })
    rows.push(row)
  }

  /** Roads as they would be, shown until the slider is let go; the crossings are blended after that. */
  function trying(roads: Road[]) {
    if (!roads.length && !store.trialRoads.size) return
    store.setTrialRoads(roads)
    ctx.tried()
  }
  function attempt(field: Field, value: unknown) {
    if (layer !== 'roads' || value === MIXED || isBlank(value)) return
    trying(featuresOf().map((f) => field.write(f, value) as unknown as Road))
  }

  /** Only an internal road has a barrier. */
  const takesBarrier = () => featuresOf().every((f) => !!(f as unknown as Road).internal)

  function refresh() {
    if (!layer) return
    applying = true
    try {
      values()
      if (layer === 'roads' && select.selection.length > 1) info.length = lengthText(select.selection.filter((t) => t.layer === 'roads'))
      folder.refresh()
    } finally {
      applying = false
    }
  }

  function commit(field: Field, value: unknown) {
    if (!layer || value === MIXED || isBlank(value)) return
    const L = layer
    const edits = targets
      .map((t) => {
        const f = store.get(t.layer, t.id) as Feature | undefined
        return f ? { layer: L, id: t.id, before: f, after: field.write(f, value) } : null
      })
      .filter((e): e is NonNullable<typeof e> => !!e && JSON.stringify(e.after) !== JSON.stringify(e.before))
    if (edits.length) apply(edits.length === 1 ? `Set ${field.name} of ${edits[0].id}` : `Set ${field.name} of ${edits.length} ${KIND[L]}s`, edits.map(({ layer: l, id, after }) => ({ layer: l, id, after })))
    // The value may have been adjusted (a rule refused it): show what the data says.
    refresh()
  }

  function build() {
    clear()
    model = {}
    layer = null
    rows = []
    targets = []
    infoFor = null
    const sel = select.selection
    if (!sel.length) {
      folder.title = `New: ${factory.type.label}`
      const list = defaultFields(factory.type.id)
      for (const d of list) {
        const group = (factory.defaults as unknown as Record<string, Record<string, unknown>>)[d.group]
        folder.addBinding(group, d.key, d.params).on('change', (ev: { last?: boolean; value: unknown }) => {
          // A new wall takes the height and thickness its type comes with (a fence is lower than a wall).
          if (d.group === 'wall' && d.key === 'type') {
            const def = WALL_TYPE_DEFS[ev.value as keyof typeof WALL_TYPE_DEFS]
            Object.assign(group, def?.defaults ?? { h: 2.4, t: 0.25 })
            folder.refresh()
          }
          if (ev.last !== false) factory.save()
        })
      }
      return
    }
    const layers = new Set(sel.map((t) => t.layer))
    if (layers.size > 1) {
      folder.title = `Properties: ${sel.length} features`
      addConvert(sel)
      return
    }
    const only = sel[0].layer
    if (only === 'metroStations' || only === 'metroPillars' || only === 'metroSpans' || only === 'metroPoints') return addMetro(sel)
    let list = EDITABLE.has(only) || only === 'roads' ? (FIELDS[only] ?? []) : []
    if (only === 'footbridges') {
      const kinds = new Set(sel.map((t) => (store.get('footbridges', t.id) as Feature | undefined)?.kind === 'junction'))
      if (kinds.size > 1) list = (FIELDS.footbridges ?? []).filter((f) => COMMON_BRIDGE_FIELDS.includes(f.key))
      else if (kinds.has(true)) list = JUNCTION_FIELDS
    }
    folder.title = sel.length === 1 ? `Properties: ${sel[0].id}${sel[0].arm ? `, mouth of ${sel[0].arm.split(':')[0]}` : ''}` : `Properties: ${sel.length} ${KIND[only] ?? only}s`
    if (list.length) {
      layer = only
      targets = [...sel]
      for (const field of list) {
        if (field.key !== 'barrier' || takesBarrier()) addField(field)
      }
      applying = true
      try {
        values()
      } finally {
        applying = false
      }
    }
    if (only === 'roads' || only === 'roadNodes') addRoad(sel)
    if (sel.length !== 1) {
      addConvert(sel)
      return
    }
    const t = sel[0]
    infoFor = t
    infoText()
    if (t.layer === 'zones') {
      folder.addBinding(info, 'preview', { label: 'preview', readonly: true })
      folder.addButton({ title: 'Convert to buildings' }).on('click', () => convertZone(t))
    } else if (t.layer === 'areas' && info.preview) folder.addBinding(info, 'preview', { label: 'preview', readonly: true })
    else if (t.layer === 'metroTracks') {
      folder.addBinding(info, 'preview', { label: 'track', readonly: true, multiline: true, rows: 3 })
      addTrackHeight(t.id)
    }
    else if (t.layer === 'metroLinks') {
      folder.addBinding(info, 'preview', { label: 'link', readonly: true, multiline: true, rows: 3 })
      addLink(t.id)
    }
    else if (t.layer === 'walls') {
      folder.addBinding(info, 'preview', { label: 'wall', readonly: true })
      folder.addButton({ title: 'Add a gate' }).on('click', () => {
        const wall = store.get('walls', t.id) as unknown as Wall | undefined
        const next = wall && addGate(wall)
        if (!wall) return
        if (!next) return ctx.say('There is no room for a gate in this wall.', true)
        apply(`Add a gate to ${t.id}`, [{ layer: 'walls', id: t.id, after: next as unknown as Edit['after'] }])
      })
    }
    if (t.layer === 'corners') {
      folder.addBinding(info, 'preview', { label: 'fits up to', readonly: true })
      folder.addButton({ title: 'Delete' }).on('click', () => select.deleteSelected())
    }
    if (t.layer === 'footbridges' && junctionOf(t)) addArms(t)
    else if (t.layer === 'footbridges') folder.addButton({ title: 'Re-fit to road' }).on('click', () => refit(t))
    addConvert(sel)
    if (EDITABLE.has(t.layer) || t.layer === 'roads' || t.layer === 'roadNodes') folder.addBinding(info, 'issues', { label: 'checks', readonly: true, multiline: true, rows: 3 })
  }

  const metro = createMetroActions(store, ctx.network)

  /** A number that is set when it is let go. */
  function addNumber(label: string, value: number, step: number, set: (v: number) => void, hint = '') {
    const m = { value }
    const row = folder.addBinding(m, 'value', { label, step, format: (v: number) => v.toFixed(decimals(step)) })
    if (hint) row.element.title = hint
    row.on('change', (ev: { last?: boolean; value: number }) => {
      if (applying || ev.last === false || !Number.isFinite(ev.value)) return
      if (!refused(['metroPillars'])) set(ev.value)
      later()
    })
  }
  function addChoice<V extends string | number>(label: string, value: V, list: Record<string, V>, set: (v: V) => void) {
    const m = { value }
    folder.addBinding(m, 'value', { label, options: list }).on('change', (ev: { value: V }) => {
      if (applying) return
      if (!refused(['metroSpans'])) set(ev.value)
      later()
    })
  }
  function addAction(title: string, act: () => void) {
    folder.addButton({ title }).on('click', () => {
      if (refused(['metroPillars'])) return
      act()
      later()
    })
  }
  /** Selects the pillar that was added, or says why there is none. */
  function added(id: string | null) {
    if (id) select.select({ layer: 'metroPillars', id })
    else ctx.say('There is no room for another pillar there.', true)
  }

  /** Pillars and spans: a change to a span's spacing lays its pillars out again. */
  function addMetro(sel: readonly Target[]) {
    const t = sel[0]
    if (sel.length > 1) {
      folder.title = `Properties: ${sel.length} ${KIND[t.layer]}s`
      if (t.layer === 'metroPillars') {
        const types = sel.map((v) => (store.get('metroPillars', v.id) as MetroPillar | undefined)?.type)
        const same = types.every((v) => v === types[0]) ? types[0]! : ''
        addChoice('type', same, { ...(!same && { Mixed: '' }), ...Object.fromEntries(PILLAR_TYPES.map((v) => [TYPE_NAME[v], v])) }, (v) => {
          if (v && !refused(['metroPillars'])) metro.types(sel.map((p) => p.id), v as MetroPillar['type'])
        })
        addAction('Delete', () => select.deleteSelected())
      }
      if (t.layer === 'metroPoints') {
        addHeight(sel.map((v) => v.id))
        if (sel.length === 2)
          folder.addButton({ title: 'Slope evenly between them' }).on('click', () => {
            if (refused(['metroPoints'])) return
            metro.slope(sel[0].id, sel[1].id)
            later()
          })
        folder.addButton({ title: 'Remove points' }).on('click', () => select.deleteSelected())
      }
      return
    }
    folder.title = `Properties: ${t.id}`
    if (t.layer === 'metroStations' && t.arm) addEntrance(t)
    else if (t.layer === 'metroStations') addStation(t)
    else if (t.layer === 'metroPillars') addPillar(t)
    else if (t.layer === 'metroSpans') addSpan(t)
    else addControlPoint(t)
  }
  function addControlPoint(t: Target) {
    const p = store.get('metroPoints', t.id) as MetroPoint | undefined
    if (!p) return
    folder.addBinding({ at: `x ${p.x.toFixed(2)}, z ${p.z.toFixed(2)}` }, 'at', { label: 'at', readonly: true })
    addHeight([p.id])
    if (isEnd(metroData(store), p.id))
      folder.addButton({ title: 'Extend the line from here' }).on('click', () => {
        if (refused(['metroPoints', 'metroSpans'])) return
        const id = metro.extend(p.id)
        if (id) select.select({ layer: 'metroPoints', id })
      })
    folder.addButton({ title: 'Remove point' }).on('click', () => select.deleteSelected())
    addChecks(t)
  }
  /** The rail's height above the ground at control points. */
  function addHeight(ids: string[]) {
    const all = ids.map((id) => heightOf(store.get('metroPoints', id) as MetroPoint))
    const set = (h: number) => {
      if (refused(['metroPoints'])) return
      metro.height(ids, h)
      later()
    }
    const [lo, hi] = METRO_LIMITS.height
    const mixed = all.some((h) => h !== all[0])
    const row = folder.addBinding({ h: all[0] }, 'h', { label: mixed ? 'height m (mixed)' : 'height m', min: lo, max: hi, step: 0.1, format: (v: number) => v.toFixed(1) })
    row.element.title = `Rail above the ground here. Under ${PILLAR_FROM} m the deck stands on a solid ramp without pillars; ${lo} m is on the ground. The curve eases between points. Page Up / Page Down raise and lower by 0.5 m (Shift 0.1).`
    row.on('change', (ev: { value: number; last?: boolean }) => {
      if (!applying && ev.last !== false) set(Math.round(ev.value * 10) / 10)
    })
    folder.addButton({ title: 'On the ground' }).on('click', () => set(lo))
    folder.addButton({ title: `Viaduct height (${RAIL_HEIGHT} m)` }).on('click', () => set(RAIL_HEIGHT))
  }
  function addChecks(t: Target) {
    infoFor = t
    infoText()
    folder.addBinding(info, 'issues', { label: 'checks', readonly: true, multiline: true, rows: 3 })
  }

  function addStation(t: Target) {
    const st = store.get('metroStations', t.id) as MetroStation | undefined
    if (!st) return
    const set = (patch: Partial<MetroStation>) => {
      if (!refused(['metroStations'])) metro.stationSet(st.id, patch)
    }
    const name = (label: string, key: 'en' | 'bn') => {
      const m = { value: st[key] }
      folder.addBinding(m, 'value', { label }).on('change', (ev: { value: string; last?: boolean }) => {
        if (applying || ev.last === false) return
        const value = ev.value.trim()
        if (!value) ctx.say('A station needs a name.', true)
        else if (value !== st[key]) set({ [key]: value })
        later()
      })
    }
    name('name', 'en')
    name('name (Bangla)', 'bn')
    const [short, long] = METRO_LIMITS.length
    addNumber('length m', st.length, 1, (v) => {
      if (!refused(['metroStations'])) metro.station(st.id, `Set the length of ${st.en}`, { length: v })
    }, `${short} to ${long} m, the middle stays. The platforms stay as long as the six-car train needs.`)
    // a station with its own model brings its roof with it
    if (st.model) folder.addBinding({ model: st.model }, 'model', { readonly: true })
    else {
      addChoice('roof', st.roof, { 'Green vault': 'vault', 'Green and red shells': 'shells' }, (roof) => set({ roof: roof as MetroStation['roof'] }))
      addChoice('roof edge', st.edge, { Red: 'red', Green: 'green' }, (edge) => set({ edge: edge as MetroStation['edge'] }))
    }
    folder.addBinding({ at: `x ${st.x.toFixed(1)}, z ${st.z.toFixed(1)}` }, 'at', { label: 'middle', readonly: true })
    const d = metroData(store)
    const g = geometryOf(d)
    const mid = stationArc(g, st)
    const own = lineBend(g, mid - st.length / 2, mid + st.length / 2)
    folder.addBinding({ line: `turns ${own.turn.toFixed(1)}°, least radius ${own.radius > 20000 ? 'straight' : `${Math.round(own.radius)} m`}` }, 'line', { label: 'line', readonly: true })
    if (!st.model) addPlatform(st, set)
    for (const e of st.entrances)
      folder.addButton({ title: `Exit ${e.id}: ${ENTRANCE_NAME[entranceKind(e)]}, ${e.side < 0 ? 'west' : 'east'}` }).on('click', () => select.select({ layer: 'metroStations', id: st.id, arm: e.id }))
    for (const side of [-1, 1] as const)
      folder.addButton({ title: `Add entrance ${side < 0 ? 'west' : 'east'}` }).on('click', () => {
        if (refused(['metroStations'])) return
        const made = metro.addEntrance(st.id, side)
        if (typeof made === 'string') ctx.say(made, true)
        else select.select({ layer: 'metroStations', id: st.id, arm: made.letter })
      })
    addChecks(t)
  }

  /** Side or island platforms, and on an island how the tracks come apart towards each end. */
  function addPlatform(st: MetroStation, set: (patch: Partial<MetroStation>) => void) {
    addChoice('platform', st.kind, { Side: 'side', Island: 'island' }, (kind) => {
      set({ kind: kind as MetroStation['kind'], ...(kind === 'island' && !(st.split?.north || st.split?.south) && { split: { north: { ...DEFAULT_SPLIT }, south: { ...DEFAULT_SPLIT } } }) })
    })
    if (st.kind !== 'island') return
    const d = metroData(store)
    const g = geometryOf(d)
    const mid = stationArc(g, st)
    const split = splitsOf(d, st)
    for (const [side, k] of [['north', -1], ['south', 1]] as const) {
      const v = split[side]
      const end = !d.stations.some((s) => s.id !== st.id && (stationArc(g, s) - mid) * k > 0)
      const put = (next: { length: number; apart: number } | undefined) => {
        const { [side]: _old, ...rest } = st.split ?? {}
        set({ split: { ...rest, ...(next && { [side]: next }) } })
      }
      if (end)
        folder.addBinding({ apart: !v }, 'apart', { label: `${side}: apart to the line's end` }).on('change', (ev: { value: boolean }) => {
          if (applying) return
          put(ev.value ? undefined : { ...DEFAULT_SPLIT })
          later()
        })
      if (!v) continue
      const within = (n: number, [lo, hi]: readonly [number, number]) => Math.round(Math.min(hi, Math.max(lo, n)))
      addNumber(`${side} approach m`, v.length, 1, (n) => put({ ...v, length: within(n, METRO_LIMITS.approach) }), `Over this the tracks ease together, ${METRO_LIMITS.approach.join(' to ')} m.`)
      addNumber(`${side} apart m`, v.apart, 1, (n) => put({ ...v, apart: within(n, METRO_LIMITS.apart) }), 'From the station end the tracks stay at full spread this far.')
      const from = mid + k * (st.length / 2 + v.apart),
        to = from + k * v.length
      const radius = 1 / (1 / minRadius(v.length) + 1 / lineBend(g, Math.min(from, to), Math.max(from, to)).radius)
      const speed = Math.min(80, Math.floor((Math.sqrt(radius) * 3.6) / 5) * 5)
      folder.addBinding({ curve: `radius ${Math.round(radius)} m, ${speed} km/h` }, 'curve', { label: `${side} curve`, readonly: true })
    }
  }

  function addEntrance(t: Target) {
    const st = store.get('metroStations', t.id) as MetroStation | undefined
    const e = st?.entrances.find((v) => v.id === t.arm)
    if (!st || !e) return
    folder.title = `Properties: exit ${e.id}, ${st.en}`
    const set = (patch: Partial<MetroEntrance>) => {
      if (!refused(['metroStations'])) metro.entrance(st.id, e.id, patch)
    }
    const number = (label: string, value: number, step: number, patch: (v: number) => Partial<MetroEntrance>, hint: string) => {
      const row = folder.addBinding({ value }, 'value', { label, step, format: (v: number) => v.toFixed(decimals(step)) })
      row.element.title = hint
      row.on('change', (ev: { last?: boolean; value: number }) => {
        if (applying || ev.last === false || !Number.isFinite(ev.value)) return
        set(patch(ev.value))
        later()
      })
    }
    const choice = <V extends string | number>(label: string, value: V, list: Record<string, V>, patch: (v: V) => Partial<MetroEntrance>) =>
      folder.addBinding({ value }, 'value', { label, options: list }).on('change', (ev: { value: V }) => {
        if (applying) return
        set(patch(ev.value))
        later()
      })
    const kind = entranceKind(e)
    choice('type', kind, Object.fromEntries(Object.entries(ENTRANCE_NAME).map(([k, v]) => [v, k])) as Record<string, EntranceKind>, (v) =>
      v === 'stair-lift'
        ? { type: 'stair', lifts: Math.max(1, e.lifts) }
        : { type: v, lifts: v === 'stair' ? 0 : v === 'lift' ? 1 : Math.min(1, e.lifts) },
    )
    if (kind !== 'stair' && kind !== 'lift') choice('lifts', e.lifts, kind === 'stair-lift' ? { One: 1, Two: 2 } : { None: 0, One: 1 }, (lifts) => ({ lifts }))
    choice('side', e.side, { West: -1, East: 1 }, (side) => ({ side: side as -1 | 1 }))
    number('out m', e.out, 0.1, (out) => ({ out }), `From the station's centre line to the middle of the stairs, ${METRO_LIMITS.out.join(' to ')} m.`)
    number('along m', e.along, 0.1, (along) => ({ along }), 'From the middle of the station, towards Motijheel. It goes to the middle of a bay, between two piers.')
    if (kind !== 'lift' && kind !== 'double-stair') {
      const ends = store.state.metroStations.features as unknown as MetroStation[]
      choice('foot towards', e.dir, { [ends[0].en]: 1, [ends[ends.length - 1].en]: -1 }, (dir) => ({ dir: dir as -1 | 1 }))
    }
    folder.addButton({ title: 'Remove entrance' }).on('click', () => select.deleteSelected())
    folder.addButton({ title: `Back to ${st.en}` }).on('click', () => select.select({ layer: 'metroStations', id: st.id }))
    addChecks({ layer: t.layer, id: t.id })
  }

  function addPillar(t: Target) {
    const p = store.get('metroPillars', t.id) as MetroPillar | undefined
    if (!p) return
    addChoice('type', p.type, Object.fromEntries(PILLAR_TYPES.map((v) => [TYPE_NAME[v], v])), (v) => metro.type(p.id, v))
    folder.addBinding({ at: `${pillarText(metroData(store), p)} · span ${p.span}` }, 'at', { label: 'stands', readonly: true })
    addNumber('along m', p.along, 0.1, (v) => metro.move(p.id, v), 'Metres of the viaduct centre from the start of its span. It stays between its neighbours and out of the stations.')
    const part = (label: string, key: PillarPart, value: number, hint: string) => addNumber(label, value, 0.1, (v) => metro.part(p.id, key, v), hint)
    if (p.left !== undefined && p.right !== undefined) {
      addNumber('left leg m', p.left, 0.1, (v) => metro.part(p.id, 'left', -v), 'From the line centre to the outer leg on the left.')
      p.mid?.forEach((u, i) => {
        part(`middle leg ${i + 1} m`, i, u, 'Right of the line centre; left of it below 0.')
        addAction(`Remove middle leg ${i + 1}`, () => metro.mid(p.id, p.mid!.filter((_, j) => j !== i)))
      })
      addAction('Add a middle leg', () => {
        // half way across the widest gap
        const legs = [-p.left!, ...(p.mid ?? []), p.right!].sort((a, b) => a - b)
        const gap = legs.slice(1).reduce((best, v, i) => (v - legs[i] > legs[best + 1] - legs[best] ? i : best), 0)
        metro.mid(p.id, [...(p.mid ?? []), Math.round((legs[gap] + legs[gap + 1]) * 5) / 10])
      })
      addNumber('right leg m', p.right, 0.1, (v) => metro.part(p.id, 'right', v), 'From the line centre to the outer leg on the right.')
      if (p.type === 'heavy') addAction('Make one block', () => metro.frame(p.id, false))
    } else if (p.type === 'L') {
      addChoice('column side', p.side ?? 1, { Left: -1, Right: 1 }, (side) => metro.set(p.id, { side: side as -1 | 1 }))
      addNumber('column m', p.dist ?? 0, 0.1, (v) => metro.set(p.id, { dist: Math.min(METRO_LIMITS.offset[1], Math.max(0, v)) }), 'From the line centre to the column.')
    } else {
      part('offset m', 'x', p.x ?? 0, 'Right of the line centre; left of it below 0.')
      if (p.type === 'heavy') {
        addNumber('width m', p.width ?? 4.6, 0.1, (v) => metro.set(p.id, { width: Math.max(1, v) }))
        addAction('Stand on two legs', () => metro.frame(p.id, true))
      }
    }
    addAction('Add pillar after', () => added(metro.addAfter(p.id)))
    addAction('Delete', () => select.deleteSelected())
    addChecks(t)
  }

  function addSpan(t: Target) {
    const v = store.get('metroSpans', t.id) as MetroSpan | undefined
    if (!v) return
    const own = metroData(store).pillars.filter((p) => p.span === v.id).length
    const names = { pier: 'Pier', portal: 'Portal', heavy: 'Heavy', L: 'L pillar', bridge: 'Heavy with girder' }
    addChoice('new pillars', v.pier ?? '', { Pier: '', ...Object.fromEntries(METRO_PIERS.filter((k) => k !== 'pier').map((k) => [names[k], k])) }, (k) => metro.span(v.id, 'pier', (k || undefined) as MetroSpan['pier']))
    addNumber('spacing m', v.spacing ?? SPACING, 1, (n) => metro.spacing(v.id, Math.min(METRO_LIMITS.spacing[1], Math.max(METRO_LIMITS.spacing[0], n))), 'Lays the pillars of this span out again at exactly this spacing; they keep their types in order.')
    addChoice('pier style', v.pierStyle ?? '', { Street: '', Plain: 'plain' }, (k) => metro.span(v.id, 'pierStyle', (k || undefined) as MetroSpan['pierStyle']))
    addChoice('catenary', v.ohe ?? '', { Cantilever: '', Portal: 'portal', None: 'none' }, (k) => metro.span(v.id, 'ohe', (k || undefined) as MetroSpan['ohe']))
    addNumber('mast spacing m', v.oheSpacing ?? 0, 1, (n) => metro.span(v.id, 'oheSpacing', n <= 0 ? undefined : Math.min(METRO_LIMITS.oheSpacing[1], Math.max(METRO_LIMITS.oheSpacing[0], n))), '0: a mast at every pillar, as the kit has it.')
    folder.addBinding({ count: String(own) }, 'count', { label: 'pillars', readonly: true })
    addAction('Lay pillars at this spacing', () => metro.spacing(v.id, v.spacing ?? SPACING))
    addAction('Add pillar', () => added(metro.add(v.id)))
    addChecks(t)
  }

  /** The "Convert to" list and button, when the selection can be converted. */
  function addConvert(sel: readonly Target[]) {
    const opts = convertOptions(sel)
    if (!opts) return
    const pick = { to: '' }
    folder.addBinding(pick, 'to', { label: 'convert to', options: opts })
    folder.addButton({ title: 'Convert' }).on('click', () => {
      if (!pick.to) return void ctx.say('Choose what to convert to first.', true)
      convertSelection(pick.to)
    })
  }

  /** The arms of a junction footbridge: one folder each with angle, length and stair headings, and add, remove, rebuild. */
  function addArms(t: Target) {
    const f = junctionOf(t)
    if (!f) return
    const arms = f.arms as JunctionArm[]
    arms.forEach((a, k) => {
      const m = { angle: deg(a.angle), length: a.length, stairs: a.stairs.map(deg).join(', ') }
      const sub = folder.addFolder({ title: `Arm ${k + 1}`, expanded: arms.length <= 4 })
      const edit = (what: string, change: (arm: JunctionArm) => JunctionArm) => (ev: { last?: boolean }) => {
        if (applying || ev.last === false) return
        setArms(t, `Set ${what} of arm ${k + 1} of ${t.id}`, (_f, list) => ({ arms: list.map((x, i) => (i === k ? change(x) : x)) }))
      }
      sub.addBinding(m, 'angle', { label: 'angle °', min: -180, max: 360, step: 1 }).on('change', edit('angle', (x) => ({ ...x, angle: rad(m.angle) })))
      sub.addBinding(m, 'length', { label: 'length m', min: 8, max: 80, step: 0.5 }).on('change', edit('length', (x) => ({ ...x, length: Math.round(m.length * 10) / 10 })))
      sub.addBinding(m, 'stairs', { label: 'stairs °' }).on('change', edit('stairs', (x) => ({ ...x, stairs: parseHeadings(m.stairs) })))
      sub.addButton({ title: `Remove arm ${k + 1}` }).on('click', () => removeArm(t, k))
    })
    folder.addButton({ title: 'Add arm' }).on('click', () => addArm(t))
    folder.addButton({ title: 'Rebuild arms from roads' }).on('click', () => rebuildArms(t))
  }

  const unsubSelect = select.onSelect(() => build())
  const unsubVertex = select.onVertex(() => {
    if (select.selection.length === 1 && select.selection[0].layer === 'metroTracks') later()
  })
  const unsubFactory = factory.onChange(() => {
    if (!select.selection.length) build()
  })
  const unsubStore = store.subscribe(({ reset, touched }) => {
    if (!select.selection.length) return
    const only = select.selection.length === 1 ? select.selection[0] : null
    // The measures of a point are kept on its roads.
    const roadHere = only?.layer === 'roadNodes' && touched.some((t) => t.layer === 'roads' && store.net.at(only.id).some((r) => r.id === t.id))
    const spanPillars = only?.layer === 'metroSpans' && touched.some((t) => t.layer === 'metroPillars')
    if (only && (only.layer === 'metroStations' || only.layer === 'metroPillars' || only.layer === 'metroSpans' || only.layer === 'metroPoints') && (reset || spanPillars || touched.some((t) => t.layer === only.layer && t.id === only.id))) return later()
    if (reset || roadHere || touched.some((t) => select.selection.some((s) => s.layer === t.layer && s.id === t.id))) {
      // The gap of the median comes and goes with its setting, and the arms of a junction are fields of their own.
      if (only?.layer === 'roadNodes' || only?.layer === 'metroTracks' || only?.layer === 'metroLinks' || (only && junctionOf(only))) return later()
      refresh()
      // A new preview line may be needed (trees set on an area): rebuild when its presence changed.
      if (infoFor?.layer === 'areas' && !!info.preview !== ((store.get('areas', infoFor.id) as Feature | undefined)?.trees ?? 0) > 0) later()
      else if (layer === 'roads' && rows.some((r) => r.field.key === 'barrier') !== takesBarrier()) later()
      else refreshInfo()
    }
  })
  const unsubPreviews = ctx.previews.onChange(() => refreshInfo())
  build()

  return {
    folder,
    refreshInfo,
    dispose() {
      alive = false
      unsubSelect()
      unsubVertex()
      unsubFactory()
      unsubStore()
      unsubPreviews()
      folder.dispose()
    },
  }
}
