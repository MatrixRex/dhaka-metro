import {
  CONFIG_SCHEMAS,
  deepClone,
  isEqual,
  setAt,
  validateConfig,
  type ConfigMap,
} from './schemas.ts'
import { getOriginId, onSyncStart, publishPatch, subscribeSync } from './sync.ts'
import type { ConfigName, ConfigSchema, PatchMsg } from './types.ts'

type Listener<K extends ConfigName> = (data: ConfigMap[K]) => void

const savedState: { [K in ConfigName]: ConfigMap[K] } = {
  glass: deepClone(CONFIG_SCHEMAS.glass.defaults),
  water: deepClone(CONFIG_SCHEMAS.water.defaults),
  terrain: deepClone(CONFIG_SCHEMAS.terrain.defaults),
  architecture: deepClone(CONFIG_SCHEMAS.architecture.defaults),
  bevel: deepClone(CONFIG_SCHEMAS.bevel.defaults),
  env: deepClone(CONFIG_SCHEMAS.env.defaults),
  reflections: deepClone(CONFIG_SCHEMAS.reflections.defaults),
  lodClasses: deepClone(CONFIG_SCHEMAS.lodClasses.defaults),
  lodQuality: deepClone(CONFIG_SCHEMAS.lodQuality.defaults),
  traffic: deepClone(CONFIG_SCHEMAS.traffic.defaults),
  microbus: deepClone(CONFIG_SCHEMAS.microbus.defaults),
  motorcycle: deepClone(CONFIG_SCHEMAS.motorcycle.defaults),
  vehicles: deepClone(CONFIG_SCHEMAS.vehicles.defaults),
  sedan: deepClone(CONFIG_SCHEMAS.sedan.defaults),
  rickshaw: deepClone(CONFIG_SCHEMAS.rickshaw.defaults),
  wallgen: deepClone(CONFIG_SCHEMAS.wallgen.defaults),
  shopgen: deepClone(CONFIG_SCHEMAS.shopgen.defaults),
  soundMix: deepClone(CONFIG_SCHEMAS.soundMix.defaults),
  horizon: deepClone(CONFIG_SCHEMAS.horizon.defaults),
}

const currentState: { [K in ConfigName]: ConfigMap[K] } = {
  glass: deepClone(CONFIG_SCHEMAS.glass.defaults),
  water: deepClone(CONFIG_SCHEMAS.water.defaults),
  terrain: deepClone(CONFIG_SCHEMAS.terrain.defaults),
  architecture: deepClone(CONFIG_SCHEMAS.architecture.defaults),
  bevel: deepClone(CONFIG_SCHEMAS.bevel.defaults),
  env: deepClone(CONFIG_SCHEMAS.env.defaults),
  reflections: deepClone(CONFIG_SCHEMAS.reflections.defaults),
  lodClasses: deepClone(CONFIG_SCHEMAS.lodClasses.defaults),
  lodQuality: deepClone(CONFIG_SCHEMAS.lodQuality.defaults),
  traffic: deepClone(CONFIG_SCHEMAS.traffic.defaults),
  microbus: deepClone(CONFIG_SCHEMAS.microbus.defaults),
  motorcycle: deepClone(CONFIG_SCHEMAS.motorcycle.defaults),
  vehicles: deepClone(CONFIG_SCHEMAS.vehicles.defaults),
  sedan: deepClone(CONFIG_SCHEMAS.sedan.defaults),
  rickshaw: deepClone(CONFIG_SCHEMAS.rickshaw.defaults),
  wallgen: deepClone(CONFIG_SCHEMAS.wallgen.defaults),
  shopgen: deepClone(CONFIG_SCHEMAS.shopgen.defaults),
  soundMix: deepClone(CONFIG_SCHEMAS.soundMix.defaults),
  horizon: deepClone(CONFIG_SCHEMAS.horizon.defaults),
}

const subscribers = new Map<ConfigName, Set<(data: any) => void>>()
let lastTs = 0
let syncWired = false

function nextTs(): number {
  const now = Date.now()
  lastTs = now > lastTs ? now : lastTs + 1
  return lastTs
}

function notify<K extends ConfigName>(name: K): void {
  const set = subscribers.get(name)
  if (!set || set.size === 0) return
  for (const cb of set) {
    cb(deepClone(currentState[name]))
  }
}

function flattenPatch(patch: Record<string, any>, prefix = ''): Array<[string, unknown]> {
  const entries: Array<[string, unknown]> = []
  for (const [key, value] of Object.entries(patch)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (
      !key.includes('.') &&
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      entries.push(...flattenPatch(value, path))
    } else {
      entries.push([path, value])
    }
  }
  return entries
}

function applyRemoteMsg(msg: PatchMsg): void {
  if (!(msg.config in CONFIG_SCHEMAS)) return
  switch (msg.type) {
    case 'patch':
      updateConfig(msg.config, msg.patch, { broadcast: false })
      break
    case 'reset':
      resetConfig(msg.config, { broadcast: false })
      break
    case 'saved': {
      const schema = CONFIG_SCHEMAS[msg.config] as ConfigSchema<Record<string, any>>
      const validated = validateConfig(schema, msg.data)
      savedState[msg.config] = deepClone(validated) as any
      currentState[msg.config] = deepClone(validated) as any
      notify(msg.config)
      break
    }
  }
}

// Lazily wire store sync listener only when startSync() runs.
onSyncStart(() => {
  if (syncWired) return
  syncWired = true
  subscribeSync(applyRemoteMsg)
})

export function getConfig<K extends ConfigName>(name: K): ConfigMap[K] {
  return deepClone(currentState[name])
}

export function getSaved<K extends ConfigName>(name: K): ConfigMap[K] {
  return deepClone(savedState[name])
}

export function isDirty(name: ConfigName): boolean {
  return !isEqual(currentState[name], savedState[name])
}

export function updateConfig<K extends ConfigName>(
  name: K,
  patch: Record<string, any>,
  opts?: { broadcast?: boolean },
): ConfigMap[K] {
  const schema = CONFIG_SCHEMAS[name]
  let merged: any = deepClone(currentState[name])
  for (const [path, value] of flattenPatch(patch)) {
    merged = setAt(merged, path, value)
  }
  const validated = validateConfig(schema, merged)
  const changed = !isEqual(currentState[name], validated)
  currentState[name] = validated
  if (changed) {
    notify(name)
    if (opts?.broadcast !== false) {
      publishPatch({
        type: 'patch',
        config: name,
        patch: deepClone(patch),
        originId: getOriginId(),
        ts: nextTs(),
      })
    }
  }
  return deepClone(currentState[name])
}

export function resetConfig<K extends ConfigName>(
  name: K,
  opts?: { broadcast?: boolean },
): ConfigMap[K] {
  const changed = !isEqual(currentState[name], savedState[name])
  currentState[name] = deepClone(savedState[name])
  if (changed) {
    notify(name)
    if (opts?.broadcast !== false) {
      publishPatch({
        type: 'reset',
        config: name,
        originId: getOriginId(),
        ts: nextTs(),
      })
    }
  }
  return deepClone(currentState[name])
}

export async function saveConfig<K extends ConfigName>(name: K): Promise<ConfigMap[K]> {
  const data = deepClone(currentState[name])
  const res = await fetch(`/__editor/configs/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to save config "${name}" (${res.status}): ${text}`)
  }
  savedState[name] = deepClone(data)
  notify(name)
  publishPatch({
    type: 'saved',
    config: name,
    data: deepClone(savedState[name]) as Record<string, any>,
    originId: getOriginId(),
    ts: nextTs(),
  })
  return deepClone(savedState[name])
}

export function reloadFromDisk<K extends ConfigName>(name: K, fresh: unknown): ConfigMap[K] {
  const schema = CONFIG_SCHEMAS[name]
  const validated = validateConfig(schema, fresh)
  const wasDirty = isDirty(name)
  savedState[name] = deepClone(validated)
  if (!wasDirty || isEqual(currentState[name], validated)) {
    const changed = !isEqual(currentState[name], validated)
    currentState[name] = deepClone(validated)
    if (changed || wasDirty) notify(name)
  } else {
    notify(name)
  }
  return deepClone(currentState[name])
}

export function subscribe<K extends ConfigName>(name: K, cb: Listener<K>): () => void {
  let set = subscribers.get(name)
  if (!set) {
    set = new Set()
    subscribers.set(name, set)
  }
  set.add(cb)
  return () => {
    set!.delete(cb)
  }
}

export function acceptConfigHmr<K extends ConfigName>(
  name: K,
  mod: { default?: unknown } | unknown,
): void {
  const fresh =
    mod !== null && typeof mod === 'object' && 'default' in mod
      ? (mod as { default?: unknown }).default
      : mod
  reloadFromDisk(name, fresh)
}
