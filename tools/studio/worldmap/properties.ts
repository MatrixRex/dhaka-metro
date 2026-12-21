// The properties of what is selected, as a Tweakpane folder rebuilt when the selection changes.
// An edit is one undoable step on every selected feature of the layer; with several features selected
// only fields they all have are shown. With nothing selected the folder edits the defaults of the
// "New" feature type instead.
import type { FolderApi } from 'tweakpane'
import { AREA_KINDS, STAIRS } from '../../../src/worldmap/types.ts'
import type { LayerName } from '../../../src/worldmap/types.ts'
import { FAMILY_OPTIONS, SPECIES_OPTIONS, parseStyles } from './factory'
import type { Factory } from './factory'
import { EDITABLE } from './clipboard'
import type { RoadIndex } from './footbridge-geom'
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
}

const KIND: Partial<Record<LayerName, string>> = { buildings: 'building', areas: 'area', trees: 'tree', zones: 'zone', footbridges: 'footbridge' }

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

  const clear = () => {
    for (const child of [...folder.children]) folder.remove(child)
  }

  function values() {
    const primary = select.selected
    const f = primary ? (store.get(primary.layer, primary.id) as Feature | undefined) : undefined
    if (f) for (const field of fields) model[field.key] = field.read(f)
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
        folder.addBinding(group, d.key, d.params).on('change', (ev: { last?: boolean }) => {
          if (ev.last !== false) factory.save()
        })
      }
      return
    }
    const layers = new Set(sel.map((t) => t.layer))
    if (layers.size > 1) {
      folder.title = `Properties: ${sel.length} features`
      return
    }
    const only = sel[0].layer
    const list = EDITABLE.has(only) ? (FIELDS[only] ?? []) : []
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
    if (sel.length !== 1) return
    const t = sel[0]
    infoFor = t
    infoText()
    if (t.layer === 'zones') {
      folder.addBinding(info, 'preview', { label: 'preview', readonly: true })
      folder.addButton({ title: 'Convert to buildings' }).on('click', () => convertZone(t))
    } else if (t.layer === 'areas' && info.preview) folder.addBinding(info, 'preview', { label: 'preview', readonly: true })
    if (t.layer === 'footbridges') folder.addButton({ title: 'Re-fit to road' }).on('click', () => refit(t))
    if (EDITABLE.has(t.layer)) folder.addBinding(info, 'issues', { label: 'checks', readonly: true, multiline: true, rows: 3 })
  }

  const unsubSelect = select.onSelect(() => build())
  const unsubFactory = factory.onChange(() => {
    if (!select.selection.length) build()
  })
  const unsubStore = store.subscribe((change) => {
    if (!select.selection.length) return
    if (change.reset || change.touched.some((t) => select.selection.some((s) => s.layer === t.layer && s.id === t.id))) {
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
    dispose() {
      unsubSelect()
      unsubFactory()
      unsubStore()
      unsubPreviews()
      folder.dispose()
    },
  }
}
