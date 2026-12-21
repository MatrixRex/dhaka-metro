// The map data in the browser: every mapdata/ layer loaded from the dev server, the edits made to
// it with undo and redo, the issues the checks find, a draft kept in localStorage, and saving.
// Data is only ever fetched, never imported, so saving a layer does not hot-reload anything.
import { History, applyDraft, applyOps, diffSinceSave, invertOps } from '../../../src/worldmap/edits.ts'
import type { Draft, Op } from '../../../src/worldmap/edits.ts'
import { formatLayer, parseLayer } from '../../../src/worldmap/format.ts'
import { SpatialHash, boxOf, fillHash, key } from '../../../src/worldmap/spatial.ts'
import type { Box, Target } from '../../../src/worldmap/spatial.ts'
import { LAYERS, LAYER_NAMES } from '../../../src/worldmap/types.ts'
import type { Layers, LayerName } from '../../../src/worldmap/types.ts'
import { validateAll } from '../../../src/worldmap/validate.ts'
import type { Issue } from '../../../src/worldmap/validate.ts'

export const DRAFT_KEY = 'dhaka-studio.worldmap-draft.v1'
const URL_MAP = '/__editor/mapdata'
const SAVE_DELAY = 500

type AnyFeature = { id: string } & Record<string, unknown>
type Revs = Partial<Record<LayerName, string>>

/** One feature a change touched, with where it was and where it is now (null when it was not or is not there). */
export type Touched = { layer: LayerName; id: string; before: Box | null; after: Box | null }
/** reset: everything was replaced (discard, save). A change with nothing touched only asks for a redraw. */
export type Change = { touched: Touched[]; reset: boolean }

/** A save the server refused (stale base, 422) or that failed; message is for a toast. */
export class SaveError extends Error {
  issues: Issue[]
  constructor(message: string, issues: Issue[] = []) {
    super(message)
    this.issues = issues
  }
}

/** A feature to set, or null to delete it. */
export type Edit = { layer: LayerName; id: string; after: AnyFeature | null }

async function fetchLayer(name: LayerName) {
  const res = await fetch(`${URL_MAP}/${name}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Could not read mapdata/${LAYERS[name].file} (${res.status})`)
  const rev = res.headers.get('x-map-rev') ?? ''
  const text = await res.text()
  return { name, rev, text }
}

export async function createMapStore() {
  const loaded = await Promise.all(LAYER_NAMES.map(fetchLayer))
  const state = {} as Layers
  const base = {} as Layers
  const revs: Revs = {}
  for (const { name, rev, text } of loaded) {
    ;(state as Record<string, unknown>)[name] = parseLayer(text, name)
    ;(base as Record<string, unknown>)[name] = parseLayer(text, name)
    revs[name] = rev
  }

  const index = {} as Record<LayerName, Map<string, AnyFeature>>
  for (const name of LAYER_NAMES) index[name] = new Map((state[name].features as AnyFeature[]).map((f) => [f.id, f]))
  const nodes = new Map(state.roadNodes.features.map((n) => [n.id, n]))
  const boxFor = (layer: LayerName, f: unknown) => boxOf(layer, f, nodes)

  const hash: SpatialHash = new SpatialHash()
  const history = new History()
  const listeners = new Set<(c: Change) => void>()
  /** Layers whose unsaved changes came from a restored draft and have no undo history. */
  const restoredLayers = new Set<LayerName>()
  let preview: { target: Target; feature: AnyFeature } | null = null
  let restored = ''
  let draftError = ''

  const emit = (c: Change) => {
    for (const fn of listeners) fn(c)
  }
  const dirtyLayers = () => LAYER_NAMES.filter((name) => history.dirty(name) || restoredLayers.has(name))

  // --- Draft ---

  let draftTimer = 0
  function writeDraft() {
    draftTimer = 0
    const layers = dirtyLayers()
    try {
      if (!layers.length) {
        localStorage.removeItem(DRAFT_KEY)
        draftError = ''
        return
      }
      const changes: Draft = diffSinceSave(base, state, layers)
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ revs, changes }))
      draftError = ''
    } catch {
      draftError = 'The unsaved edits are too big to keep in the browser. Save before closing this tab.'
      try {
        localStorage.removeItem(DRAFT_KEY)
      } catch {
        // Nothing more to do.
      }
    }
    emit({ touched: [], reset: false })
  }
  const scheduleDraft = () => {
    window.clearTimeout(draftTimer)
    draftTimer = window.setTimeout(writeDraft, SAVE_DELAY)
  }

  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as { revs?: Revs; changes?: Draft } | null
    if (draft?.changes && typeof draft.changes === 'object') {
      const { applied, skipped, layers } = applyDraft(state, draft.changes)
      for (const name of layers) restoredLayers.add(name)
      const moved = LAYER_NAMES.filter((name) => draft.revs?.[name] && draft.revs[name] !== revs[name])
      if (applied || skipped) {
        restored = applied ? 'Unsaved changes from last time were restored.' : 'The saved draft no longer applies.'
        if (moved.length)
          restored += ` ${moved.join(', ')} changed on disk since${skipped ? `, so ${skipped} ${skipped === 1 ? 'edit was' : 'edits were'} dropped` : ''}.`
        else if (skipped) restored += ` ${skipped} ${skipped === 1 ? 'edit' : 'edits'} no longer applied and ${skipped === 1 ? 'was' : 'were'} dropped.`
      }
      for (const name of LAYER_NAMES) index[name] = new Map((state[name].features as AnyFeature[]).map((f) => [f.id, f]))
    }
  } catch {
    // A broken draft is ignored.
  }
  fillHash(hash, state)

  // --- Issues ---

  let issues: Issue[] = validateAll(state)
  const issueKey = (i: Issue) => `${i.layer}\0${i.id}\0${i.msg}`
  function revalidate(ids: Set<string>) {
    const kept = issues.filter((i) => i.id !== '-' && !ids.has(i.id))
    const merged = new Map<string, Issue>()
    for (const i of [...kept, ...validateAll(state, ids)]) merged.set(issueKey(i), i)
    issues = [...merged.values()]
  }
  const sortedIssues = () =>
    [...issues]
      .filter((i) => Number.isFinite(i.x) && Number.isFinite(i.z))
      .sort((a, b) => (a.level === b.level ? a.x - b.x || a.z - b.z : a.level === 'error' ? -1 : 1))

  // --- Applying ---

  /** Keeps the id index, the spatial hash and the issues in step with ops that were just applied. */
  function applied(ops: readonly Op[]) {
    const touched: Touched[] = []
    const ids = new Set<string>()
    for (const op of ops) {
      const k = key(op.layer, op.id)
      const before = op.before ? boxFor(op.layer, op.before) : null
      const after = op.after ? boxFor(op.layer, op.after) : null
      if (op.after) index[op.layer].set(op.id, op.after as AnyFeature)
      else index[op.layer].delete(op.id)
      if (after) hash.insert(k, after)
      else hash.remove(k)
      ids.add(op.id)
      touched.push({ layer: op.layer, id: op.id, before, after })
    }
    revalidate(ids)
    scheduleDraft()
    emit({ touched, reset: false })
  }

  function setPreview(target: Target | null, feature: AnyFeature | null) {
    const was = preview
    preview = target && feature ? { target, feature } : null
    const boxes: Touched[] = []
    const involved = [was?.target, preview?.target].filter((t, i, all): t is Target => !!t && all.findIndex((u) => u && u.id === t.id && u.layer === t.layer) === i)
    if (!was !== !preview || (was && preview && (was.target.id !== preview.target.id || was.target.layer !== preview.target.layer)))
      for (const t of involved) {
        const f = index[t.layer].get(t.id)
        boxes.push({ layer: t.layer, id: t.id, before: f ? boxFor(t.layer, f) : null, after: f ? boxFor(t.layer, f) : null })
      }
    emit({ touched: boxes, reset: false })
  }

  const api = {
    state,
    base,
    hash,
    history,
    index,
    nodes,
    get(layer: LayerName, id: string) {
      return index[layer].get(id)
    },
    get issues() {
      return issues
    },
    get errors() {
      return issues.filter((i) => i.level === 'error')
    },
    sortedIssues,
    get preview() {
      return preview
    },
    setPreview,
    /** Whether the feature is hidden from the drawing because a preview is drawn instead. */
    hidden(layer: LayerName, id: string) {
      return !!preview && preview.target.layer === layer && preview.target.id === id
    },
    get restored() {
      return restored
    },
    get draftError() {
      return draftError
    },
    dirtyLayers,
    /** Writes the draft now if a write is waiting. */
    flush() {
      if (draftTimer) {
        window.clearTimeout(draftTimer)
        writeDraft()
      }
    },
    get dirty() {
      return dirtyLayers().length > 0
    },
    subscribe(fn: (c: Change) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },

    /** Applies edits as one undoable step. Each edit sets a feature or, with after null, deletes it. */
    commit(label: string, edits: Edit[]) {
      const ops: Op[] = []
      for (const e of edits) {
        const features = state[e.layer].features as AnyFeature[]
        const at = features.findIndex((f) => f.id === e.id)
        if (at < 0) continue
        const op: Op = { layer: e.layer, id: e.id, at, before: features[at], after: e.after }
        applyOps(state, [op])
        ops.push(op)
      }
      if (!ops.length) return false
      history.push(label, ops)
      applied(ops)
      return true
    },
    undo(): string | null {
      const txn = history.undo()
      if (!txn) return null
      const ops = invertOps(txn.ops)
      applyOps(state, ops)
      applied(ops)
      return txn.label
    },
    redo(): string | null {
      const txn = history.redo()
      if (!txn) return null
      applyOps(state, txn.ops)
      applied(txn.ops)
      return txn.label
    },

    /** Throws away every unsaved change. */
    discard() {
      const layers = dirtyLayers()
      for (const name of layers) {
        ;(state as Record<string, unknown>)[name] = parseLayer(formatLayer(base[name]), name)
        index[name] = new Map((state[name].features as AnyFeature[]).map((f) => [f.id, f]))
      }
      history.clear()
      restoredLayers.clear()
      preview = null
      restored = ''
      hash.clear()
      fillHash(hash, state)
      issues = validateAll(state)
      window.clearTimeout(draftTimer)
      writeDraft()
      emit({ touched: [], reset: true })
    },

    /** Sends the unsaved layers; false when there was nothing to save. Throws SaveError when refused. */
    async save(): Promise<boolean> {
      const layers = dirtyLayers()
      if (!layers.length) return false
      const body = { layers: Object.fromEntries(layers.map((name) => [name, { base: revs[name], file: state[name] }])) }
      let res: Response
      try {
        res = await fetch(URL_MAP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      } catch (err) {
        throw new SaveError(`Save failed: ${err instanceof Error ? err.message : String(err)}`)
      }
      const reply = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; issues?: Issue[]; revs?: Revs } | null
      if (!res.ok || !reply?.ok) {
        const fallback = res.status === 409 ? 'busy or changed on disk' : `HTTP ${res.status}`
        throw new SaveError(reply?.error ?? `Save failed: ${fallback}`, reply?.issues ?? [])
      }
      for (const name of layers) {
        revs[name] = reply.revs?.[name] ?? revs[name]
        ;(base as Record<string, unknown>)[name] = parseLayer(formatLayer(state[name]), name)
        restoredLayers.delete(name)
      }
      history.markSaved(layers)
      window.clearTimeout(draftTimer)
      writeDraft()
      return true
    },
  }

  return api
}

export type MapStore = Awaited<ReturnType<typeof createMapStore>>
