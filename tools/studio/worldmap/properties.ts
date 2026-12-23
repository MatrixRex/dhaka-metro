// The properties of what is selected, as a Tweakpane folder rebuilt when the selection changes.
// An edit is one undoable step on every selected feature of the layer; with several features selected
// only fields they all have are shown. With nothing selected the folder edits the defaults of the
// "New" feature type instead.
import type { FolderApi } from 'tweakpane'
import { AREA_KINDS, STAIRS, VIADUCT_TYPES, WALL_LIMITS, WALL_TYPES } from '../../../src/worldmap/types.ts'
import type { JunctionArm, LayerName } from '../../../src/worldmap/types.ts'
import { clockwise, convexHull, rowFromPolygon } from '../../../src/worldmap/convert.ts'
import type { RowMode } from '../../../src/worldmap/convert.ts'
import { treeOnLine, makeSite } from '../../../src/worldmap/site.ts'
import { ringsOf } from '../../../src/worldmap/spatial.ts'
import { moveBoundary } from '../../../src/worldmap/viaduct.ts'
import { planJoints } from '../../../src/worldmap/walls.ts'
import { planWall } from '../../../src/wallgen/plan.ts'
import wallParams from '../../../src/wallgen/params.json'
import { WALL_TYPE_DEFS, type WallSpec, type WallTypeParams } from '../../../src/wallgen/types.ts'
import { FAMILY_OPTIONS, SPECIES_OPTIONS, TYPES, WALL_TYPE_OPTIONS, parseStyles } from './factory'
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
  read(f: Feature): unknown
  write(f: Feature, v: any): Feature
}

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
  viaductSections: [{ key: 'type', name: 'type', params: { label: 'type', options: options(VIADUCT_TYPES) }, read: (f) => f.type, write: (f, v) => ({ ...f, type: v }) }],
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

const KIND: Partial<Record<LayerName, string>> = { buildings: 'building', areas: 'area', trees: 'tree', zones: 'zone', footbridges: 'footbridge', viaductSections: 'viaduct section', walls: 'wall' }

/** The fields of the defaults of a new feature of the type: group of Factory.defaults, key, binding params. */
function defaultFields(type: string): { group: string; key: string; params: Record<string, unknown> }[] {
  const species = { label: 'species', options: SPECIES_OPTIONS }
  switch (type) {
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
  /** Shows the layer of a type that is hidden (what a conversion made would not be seen otherwise); a reason when it is locked. */
  reveal(type: FeatureType): string
  /** The supports the planner put in a section and how many are the type it asks for; null while it has not run. */
  supportsOf(id: string): { supports: number; asMarked: number } | null
  say(text: string, bad?: boolean): void
}

export function createProperties(panel: FolderApi, store: MapStore, select: SelectTool, factory: Factory, ctx: PropertiesContext) {
  const folder = panel.addFolder({ title: 'Properties', expanded: true })
  let applying = false
  let model: Record<string, unknown> = {}
  let fields: Field[] = []
  let layer: LayerName | null = null
  /** Read-only lines under the fields: what the bake will make of the feature, and what the checks say. */
  const info = { preview: '', issues: '' }
  let infoFor: Target | null = null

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
    if (t.layer === 'viaductSections') {
      const f = store.get('viaductSections', t.id) as Feature | undefined
      const c = ctx.supportsOf(t.id)
      info.preview = !f ? '' : `${(f.end - f.start).toFixed(1)} m` + (f.type === 'bridge' ? ' · not built yet: automatic supports' : c ? ` · ${c.supports} supports, ${c.asMarked} as marked` : ' · working out the supports…')
    }
    if (t.layer === 'walls') info.preview = wallInfo(t.id)
    const issues = store.issuesFor(t.id)
    info.issues = issues.length ? issues.map((i) => `${i.level}: ${i.msg}`).join('\n') : 'no problems'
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
    select.cancel()
    if (!store.commit(`Convert zone ${t.id} to ${lots.length} buildings`, edits)) return
    select.select(edits.filter((e) => e.after).map((e) => ({ layer: e.layer, id: e.id })))
    ctx.say(`Converted zone ${t.id} to ${lots.length} buildings.`)
  }

  function refit(t: Target) {
    const f = store.get('footbridges', t.id) as Feature | undefined
    if (!f) return
    const fit = ctx.roads.fitAt(f.x, f.z, 30)
    if (!fit) return void ctx.say('No road within 30 m of this footbridge.', true)
    if (store.commit(`Re-fit ${t.id} to road`, [{ layer: 'footbridges', id: t.id, after: { ...f, ...fit } }])) ctx.say(`Re-fitted ${t.id} to the road.`)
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
    if (!to || !sel.length) return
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
    if (!store.commit(label, edits)) return
    select.select(edits.filter((e) => e.after && !(e.layer === 'trees' && sel.some((t) => t.id === e.id))).map((e) => ({ layer: e.layer, id: e.id })))
    ctx.say(note)
  }

  // --- Junction footbridge arms ---

  const junctionOf = (t: Target) => {
    const f = store.get('footbridges', t.id) as Feature | undefined
    return f && f.kind === 'junction' ? f : undefined
  }
  function setArms(t: Target, label: string, change: (f: Feature, arms: JunctionArm[]) => Partial<Feature>) {
    const f = junctionOf(t)
    if (!f) return
    const arms = (f.arms as JunctionArm[]).map((a) => ({ ...a, stairs: [...a.stairs] }))
    store.commit(label, [{ layer: 'footbridges', id: t.id, after: { ...f, ...change(f, arms) } }])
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
    const found = hit ? ctx.junctions.armsAt(hit) : null
    if (!found) return void ctx.say('No junction with two or more roads within 60 m of the centre.', true)
    setArms(t, `Rebuild arms of ${t.id} from roads`, () => ({ arms: found.arms, dir: 0, footpath: found.foot }))
    ctx.say(`Rebuilt ${found.arms.length} arms from the roads at the junction.`)
  }
  let builtArms = -1

  const clear = () => {
    for (const child of [...folder.children]) folder.remove(child)
  }

  function values() {
    const primary = select.selected
    const f = primary ? (store.get(primary.layer, primary.id) as Feature | undefined) : undefined
    if (f) for (const field of fields) model[field.key] = field.read(f)
    if (f && primary?.layer === 'viaductSections') {
      model.start = f.start
      model.end = f.end
    }
  }

  function refresh() {
    if (!layer) return
    applying = true
    try {
      values()
      folder.refresh()
    } finally {
      applying = false
    }
  }

  function commit(field: Field, value: unknown) {
    if (!layer) return
    const L = layer
    const edits = select.selection
      .filter((t) => t.layer === L)
      .map((t) => {
        const f = store.get(t.layer, t.id) as Feature | undefined
        return f ? { layer: L, id: t.id, before: f, after: field.write(f, value) } : null
      })
      .filter((e): e is NonNullable<typeof e> => !!e && JSON.stringify(e.after) !== JSON.stringify(e.before))
    if (edits.length) store.commit(edits.length === 1 ? `Set ${field.name} of ${edits[0].id}` : `Set ${field.name} of ${edits.length} ${KIND[L]}s`, edits.map(({ layer: l, id, after }) => ({ layer: l, id, after })))
    // The value may have been adjusted (a rule refused it): show what the data says.
    refresh()
  }

  function build() {
    clear()
    model = {}
    layer = null
    fields = []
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
    let list = EDITABLE.has(only) ? (FIELDS[only] ?? []) : []
    if (only === 'footbridges') {
      const kinds = new Set(sel.map((t) => (store.get('footbridges', t.id) as Feature | undefined)?.kind === 'junction'))
      if (kinds.size > 1) list = (FIELDS.footbridges ?? []).filter((f) => COMMON_BRIDGE_FIELDS.includes(f.key))
      else if (kinds.has(true)) list = JUNCTION_FIELDS
    }
    folder.title = sel.length === 1 ? `Properties: ${sel[0].id}` : `Properties: ${sel.length} ${KIND[only] ?? only}s`
    if (list.length) {
      layer = only
      fields = list
      values()
      for (const field of list)
        folder.addBinding(model, field.key, field.params).on('change', (ev: { last?: boolean; value: unknown }) => {
          if (applying || ev.last === false) return
          commit(field, ev.value)
        })
    }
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
    else if (t.layer === 'walls') folder.addBinding(info, 'preview', { label: 'wall', readonly: true })
    if (t.layer === 'viaductSections') {
      for (const edge of ['start', 'end'] as const)
        folder.addBinding(model, edge, { label: `${edge} m`, step: 0.1 }).on('change', (ev: { last?: boolean; value: number }) => {
          if (applying || ev.last === false) return
          const edits = moveBoundary(store.state.viaductSections.features, t.id, edge, ev.value)
          if (edits.length) store.commit(`Move ${edge} of ${t.id}${edits.length > 1 ? ' and its neighbour' : ''}`, edits)
          else ctx.say(`${edge} ${ev.value} m is not allowed here: sections stay between stations and at least 10 m long.`, true)
          refresh()
        })
      folder.addBinding(info, 'preview', { label: 'supports', readonly: true })
    }
    if (t.layer === 'footbridges' && junctionOf(t)) addArms(t)
    else if (t.layer === 'footbridges') folder.addButton({ title: 'Re-fit to road' }).on('click', () => refit(t))
    addConvert(sel)
    if (EDITABLE.has(t.layer)) folder.addBinding(info, 'issues', { label: 'checks', readonly: true, multiline: true, rows: 3 })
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
    builtArms = arms.length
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
  const unsubFactory = factory.onChange(() => {
    if (!select.selection.length) build()
  })
  const unsubStore = store.subscribe((change) => {
    if (!select.selection.length) return
    if (change.reset || change.touched.some((t) => select.selection.some((s) => s.layer === t.layer && s.id === t.id))) {
      const only = select.selection.length === 1 ? select.selection[0] : null
      const jf = only ? junctionOf(only) : undefined
      // The list of arms is rebuilt when an arm was added or removed, and the values shown when they changed.
      if (jf && (jf.arms as JunctionArm[]).length !== builtArms) return void build()
      if (jf) return void build()
      refresh()
      // A new preview line may be needed (trees set on an area): rebuild when its presence changed.
      if (infoFor?.layer === 'areas' && !!info.preview !== ((store.get('areas', infoFor.id) as Feature | undefined)?.trees ?? 0) > 0) build()
      else refreshInfo()
    }
  })
  const unsubPreviews = ctx.previews.onChange(() => refreshInfo())
  build()

  return {
    folder,
    refreshInfo,
    dispose() {
      unsubSelect()
      unsubFactory()
      unsubStore()
      unsubPreviews()
      folder.dispose()
    },
  }
}
