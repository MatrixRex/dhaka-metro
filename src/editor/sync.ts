import type { PatchMsg } from './types.ts'

export interface SyncTransport {
  send(msg: PatchMsg): void
  subscribe(cb: (msg: PatchMsg) => void): () => void
  dispose?(): void
}

export interface SyncBus {
  originId: string
  send(msg: PatchMsg): void
  onMessage(cb: (msg: PatchMsg) => void): () => void
  dispose(): void
}

const CHANNEL_NAME = 'dhaka-metro-editor'
const HOT_EVENT = 'editor:patch'
const DEFAULT_DEDUPE_SIZE = 128

function dedupeKey(msg: PatchMsg): string {
  return `${msg.originId}|${msg.ts}|${msg.config}|${msg.type}`
}

function isPatchMsg(value: unknown): value is PatchMsg {
  if (!value || typeof value !== 'object') return false
  const m = value as Record<string, any>
  return (
    (m.type === 'patch' || m.type === 'reset' || m.type === 'saved') &&
    typeof m.config === 'string' &&
    typeof m.originId === 'string' &&
    typeof m.ts === 'number'
  )
}

export function createSyncBus(
  originId: string,
  transport: SyncTransport,
  options?: { dedupeSize?: number },
): SyncBus {
  const maxSeen = options?.dedupeSize ?? DEFAULT_DEDUPE_SIZE
  const seenSet = new Set<string>()
  const seenRing: string[] = []
  const listeners = new Set<(msg: PatchMsg) => void>()

  const markSeen = (key: string): boolean => {
    if (seenSet.has(key)) return false
    seenSet.add(key)
    seenRing.push(key)
    if (seenRing.length > maxSeen) {
      const oldest = seenRing.shift()!
      seenSet.delete(oldest)
    }
    return true
  }

  const unsubTransport = transport.subscribe((msg) => {
    if (!isPatchMsg(msg)) return
    if (msg.originId === originId) return
    if (!markSeen(dedupeKey(msg))) return
    for (const cb of listeners) cb(msg)
  })

  return {
    originId,
    send(msg: PatchMsg) {
      markSeen(dedupeKey(msg))
      transport.send(msg)
    },
    onMessage(cb: (msg: PatchMsg) => void) {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    dispose() {
      unsubTransport()
      listeners.clear()
      transport.dispose?.()
    },
  }
}

export function createOriginId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const singletonOriginId = createOriginId()
let singletonBus: SyncBus | null = null
let activeChannel = false
let activeWs = false
let busUnsub: (() => void) | null = null
const syncSubscribers = new Set<(msg: PatchMsg) => void>()
const startHooks = new Set<() => void>()

interface HotLike {
  send?: (event: string, data?: unknown) => void
  on?: (event: string, cb: (data: unknown) => void) => void
  off?: (event: string, cb: (data: unknown) => void) => void
}

function getHot(): HotLike | undefined {
  try {
    const hot = import.meta.hot as unknown as HotLike | undefined
    if (hot && typeof hot.on === 'function' && typeof hot.send === 'function') return hot
  } catch {
    // Not running under Vite
  }
  return undefined
}

export function getOriginId(): string {
  return singletonOriginId
}

export function onSyncStart(cb: () => void): () => void {
  startHooks.add(cb)
  if (singletonBus) cb()
  return () => {
    startHooks.delete(cb)
  }
}

export function startSync(): () => void {
  if (!singletonBus) {
    const incomingListeners = new Set<(msg: PatchMsg) => void>()
    const deliver = (data: unknown) => {
      if (!isPatchMsg(data)) return
      for (const cb of incomingListeners) cb(data)
    }

    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(CHANNEL_NAME)
        channel.addEventListener('message', (ev: MessageEvent) => deliver(ev.data))
        activeChannel = true
      } catch {
        channel = null
        activeChannel = false
      }
    }

    const hot = getHot()
    const onHotMsg = (data: unknown) => deliver(data)
    if (hot?.on && hot?.send) {
      hot.on(HOT_EVENT, onHotMsg)
      activeWs = true
    }

    const transport: SyncTransport = {
      send(msg: PatchMsg) {
        if (channel) {
          try {
            channel.postMessage(msg)
          } catch {
            // Channel may be closed
          }
        }
        if (hot?.send) {
          try {
            hot.send(HOT_EVENT, msg)
          } catch {
            // WS may be disconnected
          }
        }
      },
      subscribe(cb: (msg: PatchMsg) => void) {
        incomingListeners.add(cb)
        return () => {
          incomingListeners.delete(cb)
        }
      },
      dispose() {
        incomingListeners.clear()
        if (channel) {
          channel.close()
          channel = null
        }
        if (hot?.off) {
          hot.off(HOT_EVENT, onHotMsg)
        }
        activeChannel = false
        activeWs = false
      },
    }

    singletonBus = createSyncBus(singletonOriginId, transport)
    busUnsub = singletonBus.onMessage((msg) => {
      for (const cb of syncSubscribers) cb(msg)
    })

    for (const hook of startHooks) hook()
  }

  return () => {
    busUnsub?.()
    busUnsub = null
    singletonBus?.dispose()
    singletonBus = null
  }
}

export function publishPatch(msg: PatchMsg): void {
  singletonBus?.send(msg)
}

export function subscribeSync(cb: (msg: PatchMsg) => void): () => void {
  syncSubscribers.add(cb)
  return () => {
    syncSubscribers.delete(cb)
  }
}

export function getSyncStatus(): { channel: boolean; ws: boolean } {
  return { channel: activeChannel, ws: activeWs }
}
