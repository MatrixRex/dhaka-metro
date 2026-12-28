// Editing the map data in memory: operations on single features, undo and redo, dirty state per
// layer and the draft kept between sessions. Pure and independent of the DOM, so it is tested here.
import { LAYER_NAMES, LAYERS } from './types.ts'
import type { Layers, LayerName, RoadNode } from './types.ts'

type AnyFeature = { id: string }

/**
 * One feature changed: before is null for a new feature, after is null for a deleted one. `at` is
 * the feature's index in its layer at the moment the op was applied.
 */
export type Op = { layer: LayerName; id: string; at: number; before: unknown | null; after: unknown | null }
/** Everything one user action changed; undone and redone as a whole. */
export type Txn = { serial: number; label: string; ops: Op[] }

const list = (state: Layers, layer: LayerName) => state[layer].features as AnyFeature[]

function indexOf(features: AnyFeature[], id: string, hint: number) {
  return features[hint]?.id === id ? hint : features.findIndex((f) => f.id === id)
}

/** Applies the ops in order. Features are replaced, never changed in place. */
export function applyOps(state: Layers, ops: readonly Op[]): void {
  for (const op of ops) {
    const features = list(state, op.layer)
    if (op.before === null) {
      if (op.after !== null) features.splice(Math.min(op.at, features.length), 0, op.after as AnyFeature)
      continue
    }
    const i = indexOf(features, op.id, op.at)
    if (i < 0) throw new Error(`${op.layer} ${op.id} is not there to change`)
    if (op.after === null) features.splice(i, 1)
    else features[i] = op.after as AnyFeature
  }
}

/**
 * Turns the wanted state of features into ops, applying them in order: a feature not in the layer is
 * created (at the end), one that is there is set, and after null deletes it.
 */
export function applyEdits(state: Layers, edits: readonly { layer: LayerName; id: string; after: unknown | null }[]): Op[] {
  const ops: Op[] = []
  for (const e of edits) {
    const features = list(state, e.layer)
    const at = features.findIndex((f) => f.id === e.id)
    const op: Op =
      at < 0
        ? { layer: e.layer, id: e.id, at: features.length, before: null, after: e.after }
        : { layer: e.layer, id: e.id, at, before: features[at], after: e.after }
    if (op.before === null && op.after === null) continue
    applyOps(state, [op])
    ops.push(op)
  }
  return ops
}

/** The ops that undo these: reversed, with before and after swapped. */
export function invertOps(ops: readonly Op[]): Op[] {
  return ops
    .map((op) => ({ layer: op.layer, id: op.id, at: op.at, before: op.after, after: op.before }))
    .reverse()
}

export const MAX_TXNS = 200

/** The undo and redo stacks, and per layer whether what is applied is what was last saved. */
export class History {
  readonly max: number
  private undoStack: Txn[] = []
  private redoStack: Txn[] = []
  private serial = 0
  /** Newest serial of a layer that fell off the end of the undo stack: it can no longer be undone. */
  private floor: Partial<Record<LayerName, number>> = {}
  private saved: Partial<Record<LayerName, number>> = {}

  constructor(max = MAX_TXNS) {
    this.max = max
  }

  get canUndo() {
    return this.undoStack.length > 0
  }
  get canRedo() {
    return this.redoStack.length > 0
  }
  get size() {
    return this.undoStack.length
  }
  get nextUndo() {
    return this.undoStack[this.undoStack.length - 1]
  }
  get nextRedo() {
    return this.redoStack[this.redoStack.length - 1]
  }

  /** Records a transaction that has just been applied. Anything that could be redone is dropped. */
  push(label: string, ops: Op[]): Txn {
    const txn: Txn = { serial: ++this.serial, label, ops }
    this.undoStack.push(txn)
    this.redoStack.length = 0
    while (this.undoStack.length > this.max) {
      const old = this.undoStack.shift()!
      for (const op of old.ops) this.floor[op.layer] = Math.max(this.floor[op.layer] ?? 0, old.serial)
    }
    return txn
  }

  /** Takes the newest transaction off; the caller applies invertOps(txn.ops). */
  undo(): Txn | undefined {
    const txn = this.undoStack.pop()
    if (txn) this.redoStack.push(txn)
    return txn
  }

  /** Brings the last undone transaction back; the caller applies txn.ops. */
  redo(): Txn | undefined {
    const txn = this.redoStack.pop()
    if (txn) this.undoStack.push(txn)
    return txn
  }

  /** The serial of the newest applied transaction that touches the layer. */
  applied(layer: LayerName): number {
    for (let i = this.undoStack.length - 1; i >= 0; i--)
      if (this.undoStack[i].ops.some((op) => op.layer === layer)) return this.undoStack[i].serial
    return this.floor[layer] ?? 0
  }

  dirty(layer: LayerName): boolean {
    return this.applied(layer) !== (this.saved[layer] ?? 0)
  }

  dirtyLayers(): LayerName[] {
    return LAYER_NAMES.filter((layer) => this.dirty(layer))
  }

  /** `serial` is what `applied` said when the text was taken, when that was a while ago. */
  markSaved(layers: readonly LayerName[], serial?: number) {
    for (const layer of layers) this.saved[layer] = serial ?? this.applied(layer)
  }

  /** Forgets everything: the state was replaced by the disk copy. */
  clear() {
    this.undoStack = []
    this.redoStack = []
    this.floor = {}
    this.saved = {}
  }
}

// --- Draft: what differs from the disk copy, kept in localStorage between sessions ---

/** Per layer and feature id: the feature as it was on disk (null if new) and as it is now (null if deleted). */
export type Draft = Partial<Record<LayerName, Record<string, { base: unknown | null; now: unknown | null }>>>

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The features of `layers` that differ between the disk copy and the current state. */
export function diffSinceSave(base: Layers, state: Layers, layers: readonly LayerName[] = LAYER_NAMES): Draft {
  const draft: Draft = {}
  for (const layer of layers) {
    const before = new Map((base[layer].features as AnyFeature[]).map((f) => [f.id, f]))
    const out: Record<string, { base: unknown; now: unknown }> = {}
    const seen = new Set<string>()
    for (const f of list(state, layer)) {
      seen.add(f.id)
      const was = before.get(f.id)
      if (was !== f && !same(was, f)) out[f.id] = { base: was ?? null, now: f }
    }
    for (const [id, was] of before) if (!seen.has(id)) out[id] = { base: was, now: null }
    if (Object.keys(out).length) draft[layer] = out
  }
  return draft
}

/**
 * A change of a feature that was saved over since: the fields changed here on top of what is on disk, or null
 * when there is no telling (one side is gone, or both changed the same field).
 */
function merge(disk: unknown, base: unknown, now: unknown): AnyFeature | null {
  if (!disk || !base || !now) return null
  const [d, b, n] = [disk, base, now] as Record<string, unknown>[]
  const out = { ...d }
  for (const key of new Set([...Object.keys(b), ...Object.keys(n)])) {
    if (same(b[key], n[key])) continue
    if (!same(d[key], b[key]) && !same(d[key], n[key])) return null
    if (key in n) out[key] = n[key]
    else delete out[key]
  }
  return out as unknown as AnyFeature
}

/**
 * Applies a draft to the disk copy. Where somebody saved over a feature since the draft was made, the two
 * changes are merged field by field, and the draft's is skipped only when they clash.
 */
export function applyDraft(state: Layers, draft: Draft): { applied: number; skipped: number; layers: LayerName[] } {
  let applied = 0,
    skipped = 0
  const layers: LayerName[] = []
  for (const layer of LAYER_NAMES) {
    const changes = draft[layer]
    if (!changes) continue
    const features = list(state, layer)
    const at = new Map(features.map((f, i) => [f.id, i]))
    const removed = new Set<string>()
    const added: AnyFeature[] = []
    let touched = false
    for (const [id, change] of Object.entries(changes)) {
      const i = at.get(id)
      let now = change.now
      if (!same(i === undefined ? null : features[i], change.base)) {
        now = merge(i === undefined ? null : features[i], change.base, now)
        if (!now) {
          skipped++
          continue
        }
      }
      applied++
      touched = true
      if (now === null) {
        if (i !== undefined) removed.add(id)
      } else if (i === undefined) added.push(now as AnyFeature)
      else features[i] = now as AnyFeature
    }
    if (removed.size) {
      const keep = features.filter((f) => !removed.has(f.id))
      features.length = 0
      features.push(...keep)
    }
    features.push(...added)
    // New ids must stay below nextId.
    for (const f of added) {
      const n = Number(/(\d+)$/.exec(f.id)?.[1])
      if (Number.isFinite(n) && LAYERS[layer].prefix !== 'lm') state[layer].nextId = Math.max(state[layer].nextId, n + 1)
    }
    if (touched) layers.push(layer)
  }
  return { applied, skipped, layers }
}

/**
 * Gives a road whose end point is gone that point back, where it was (`known`) or else a metre from its other
 * end; such a road cannot be built or picked. It happens when a draft removes a road and its end, and the
 * road was changed on disk since, so that only the point goes. Returns the roads that were mended.
 */
export function mendRoads(state: Layers, known: readonly RoadNode[] = []): string[] {
  const nodes = new Map(state.roadNodes.features.map((n) => [n.id, n]))
  const mended: string[] = []
  for (const road of state.roads.features) {
    for (const end of ['a', 'b'] as const) {
      const id = road[end]
      if (nodes.has(id)) continue
      const was = known.find((k) => k.id === id),
        other = nodes.get(road[end === 'a' ? 'b' : 'a'])
      if (!was && !other) continue
      const { gap: _gap, roundabout: _round, ...plain } = was ?? { id, x: Math.round((other!.x + 1) * 1000) / 1000, z: other!.z }
      state.roadNodes.features.push(plain)
      nodes.set(id, plain)
      if (!mended.includes(road.id)) mended.push(road.id)
    }
  }
  return mended
}
