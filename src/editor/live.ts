import type { ConfigMap } from './schemas.ts'
import { getConfig, subscribe } from './store.ts'
import type { ConfigName } from './types.ts'

const noop = () => {}

function isProdBuild(): boolean {
  const env = (import.meta as unknown as { env?: { DEV?: boolean } }).env
  return env !== undefined && !env.DEV
}

/**
 * Registers a live handler for a config. In Vite production builds this is a
 * zero-cost no-op; in dev and Node tests it invokes `apply` immediately and
 * subscribes to future store updates.
 */
export function registerLiveHandler<K extends ConfigName>(
  config: K,
  apply: (data: ConfigMap[K]) => void,
): () => void {
  if (isProdBuild()) return noop
  apply(getConfig(config))
  return subscribe(config, apply)
}

/**
 * Binds a config to a target object via WeakRef so detached scene objects can
 * be garbage-collected and auto-pruned from the subscription list.
 */
export function registerLiveObject<K extends ConfigName, T extends object>(
  config: K,
  ref: T,
  apply: (ref: T, data: ConfigMap[K]) => void,
): () => void {
  if (isProdBuild()) return noop
  const weak = new WeakRef(ref)
  apply(ref, getConfig(config))
  let unsub: () => void = noop
  unsub = subscribe(config, (data) => {
    const target = weak.deref()
    if (!target) {
      unsub()
      return
    }
    apply(target, data)
  })
  return unsub
}
