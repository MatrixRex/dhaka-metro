import assert from 'node:assert/strict'
import test from 'node:test'
import { createSyncBus, getSyncStatus, publishPatch, startSync, subscribeSync } from './sync.ts'
import type { SyncTransport } from './sync.ts'
import {
  acceptConfigHmr,
  getConfig,
  getSaved,
  isDirty,
  reloadFromDisk,
  resetConfig,
  saveConfig,
  subscribe,
  updateConfig,
} from './store.ts'
import { registerLiveHandler, registerLiveObject } from './live.ts'
import {
  attachHotCompile,
  registerShaderMaterial,
  reloadShaderScope,
  reloadShaderSource,
} from './shader-hot.ts'
import type { PatchMsg } from './types.ts'

function createMockTransport() {
  const listeners = new Set<(msg: PatchMsg) => void>()
  const sent: PatchMsg[] = []
  let disposed = false
  const transport: SyncTransport = {
    send(msg) {
      sent.push(msg)
    },
    subscribe(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    dispose() {
      disposed = true
      listeners.clear()
    },
  }
  return {
    transport,
    sent,
    emit(msg: any) {
      for (const cb of listeners) cb(msg)
    },
    isDisposed: () => disposed,
    listenerCount: () => listeners.size,
  }
}

test('createSyncBus suppresses echo, dedupes recent messages, and filters malformed payloads', () => {
  const mock = createMockTransport()
  const bus = createSyncBus('tab-a', mock.transport, { dedupeSize: 3 })
  const received: PatchMsg[] = []
  const unsub = bus.onMessage((msg) => received.push(msg))

  const ownMsg: PatchMsg = {
    type: 'patch',
    config: 'glass',
    patch: { reflectivity: 0.5 },
    originId: 'tab-a',
    ts: 100,
  }
  bus.send(ownMsg)
  assert.equal(mock.sent.length, 1)

  // Echo from same origin is ignored
  mock.emit(ownMsg)
  assert.equal(received.length, 0)

  // Malformed payload is ignored
  mock.emit(null)
  mock.emit({ type: 'unknown', config: 'glass', originId: 'tab-b', ts: 1 })
  assert.equal(received.length, 0)

  // Remote message delivered once even if repeated
  const remote1: PatchMsg = {
    type: 'patch',
    config: 'water',
    patch: { wind: 1.5 },
    originId: 'tab-b',
    ts: 200,
  }
  mock.emit(remote1)
  mock.emit(remote1)
  assert.equal(received.length, 1)
  assert.deepEqual(received[0], remote1)

  // Ring buffer eviction (dedupeSize = 3)
  mock.emit({ type: 'patch', config: 'env', patch: { daySun: 1 }, originId: 'tab-b', ts: 201 })
  mock.emit({ type: 'patch', config: 'env', patch: { daySun: 1.1 }, originId: 'tab-b', ts: 202 })
  mock.emit({ type: 'patch', config: 'env', patch: { daySun: 1.2 }, originId: 'tab-b', ts: 203 })
  // remote1 should now be evicted and accepted again
  mock.emit(remote1)
  assert.equal(received.length, 5)

  unsub()
  mock.emit({ type: 'reset', config: 'water', originId: 'tab-b', ts: 300 })
  assert.equal(received.length, 5)

  bus.dispose()
  assert.equal(mock.isDisposed(), true)
  assert.equal(mock.listenerCount(), 0)
})

test('singleton sync helpers work safely in Node without Vite', () => {
  const unsub = subscribeSync(() => {})
  const stop = startSync()
  const status = getSyncStatus()
  assert.equal(typeof status.channel, 'boolean')
  assert.equal(status.ws, false)
  publishPatch({ type: 'reset', config: 'water', originId: 'node-test', ts: 1 })
  unsub()
  stop()
  assert.deepEqual(getSyncStatus(), { channel: false, ws: false })
})

test('store supports dot-path and nested patches, reset, HMR reload, and saveConfig', async () => {
  const savedLod = getSaved('lodClasses')
  const calls: number[] = []
  const unsub = subscribe('lodClasses', (data) => calls.push(data.overrides.trees.mango.near))

  // Dot-path patch
  updateConfig('lodClasses', { 'overrides.trees.mango.near': 900 }, { broadcast: false })
  assert.equal(getConfig('lodClasses').overrides.trees.mango.near, 900)
  assert.equal(isDirty('lodClasses'), true)
  assert.deepEqual(calls, [900])

  // Nested partial patch + clamping
  updateConfig('lodClasses', { overrides: { trees: { mango: { near: 9999 } } } }, { broadcast: false })
  assert.equal(getConfig('lodClasses').overrides.trees.mango.near, 2500)

  // Array dot-path patch on lodClasses
  const origFar0 = getSaved('lodClasses').overrides.buildings.far[0]
  updateConfig('lodClasses', { 'overrides.buildings.far.0': 800 }, { broadcast: false })
  assert.equal(getConfig('lodClasses').overrides.buildings.far[0], 800)
  resetConfig('lodClasses', { broadcast: false })
  assert.equal(getConfig('lodClasses').overrides.buildings.far[0], origFar0)
  assert.equal(getConfig('lodClasses').overrides.trees.mango.near, savedLod.overrides.trees.mango.near)
  assert.equal(isDirty('lodClasses'), false)

  // saveConfig POSTs to /__editor/configs/:name
  const origFetch = globalThis.fetch
  let fetchedUrl = ''
  let fetchedBody = ''
  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchedUrl = String(input)
      fetchedBody = String(init?.body ?? '')
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch

    updateConfig('water', { wind: 1.75 }, { broadcast: false })
    assert.equal(isDirty('water'), true)
    await saveConfig('water')
    assert.equal(fetchedUrl, '/__editor/configs/water')
    assert.equal(JSON.parse(fetchedBody).wind, 1.75)
    assert.equal(isDirty('water'), false)
    assert.equal(getSaved('water').wind, 1.75)

    // Non-OK response throws and leaves dirty state intact
    globalThis.fetch = (async () => new Response('boom', { status: 500 })) as typeof fetch
    updateConfig('water', { wind: 2.0 }, { broadcast: false })
    await assert.rejects(() => saveConfig('water'), /500/)
    assert.equal(isDirty('water'), true)
  } finally {
    globalThis.fetch = origFetch
  }

  // reloadFromDisk & acceptConfigHmr
  const origWater = { color: '#4d5640', wind: 1.0, sunk: 1.5 }
  acceptConfigHmr('water', { default: origWater })
  // Was dirty, so current stays 2.0 while saved updates to 1.0
  assert.equal(getSaved('water').wind, 1.0)
  assert.equal(getConfig('water').wind, 2.0)
  resetConfig('water', { broadcast: false })
  assert.equal(getConfig('water').wind, 1.0)

  // Clean reload updates both saved and current
  reloadFromDisk('water', { color: '#4d5640', wind: 0.75, sunk: 1.5 })
  assert.equal(getConfig('water').wind, 0.75)
  reloadFromDisk('water', origWater)

  unsub()
})

test('live handlers invoke immediately and follow store updates', () => {
  const seen: number[] = []
  const unsubHandler = registerLiveHandler('env', (d) => seen.push(d.daySun))
  assert.equal(seen.length, 1)

  const target = { val: 0 }
  const unsubObj = registerLiveObject('env', target, (ref, d) => {
    ref.val = d.daySun
  })
  assert.equal(target.val, seen[0])

  updateConfig('env', { daySun: 1.8 }, { broadcast: false })
  assert.equal(seen[seen.length - 1], 1.8)
  assert.equal(target.val, 1.8)

  unsubHandler()
  unsubObj()
  resetConfig('env', { broadcast: false })
  assert.equal(seen[seen.length - 1], 1.8)
})

test('shader-hot wraps onBeforeCompile/customProgramCacheKey and reloads ShaderMaterials', () => {
  const calls: string[] = []
  const fakeMat: any = {
    needsUpdate: false,
    customProgramCacheKey: () => 'orig',
    onBeforeCompile: () => {},
  }

  attachHotCompile('test-scope', fakeMat, 'my-mat', () => {
    calls.push('v1')
  })

  // Simulate nightlight.patch() wrapping our hook afterwards
  const prevCompile = fakeMat.onBeforeCompile
  fakeMat.onBeforeCompile = (shader: any, renderer: any) => {
    calls.push('nightlight')
    prevCompile(shader, renderer)
  }

  assert.equal(fakeMat.customProgramCacheKey(), 'my-mat#r0')
  fakeMat.onBeforeCompile({}, {})
  assert.deepEqual(calls, ['nightlight', 'v1'])

  calls.length = 0
  reloadShaderScope('test-scope', () => {
    calls.push('v2')
  })
  assert.equal(fakeMat.needsUpdate, true)
  assert.equal(fakeMat.customProgramCacheKey(), 'my-mat#r1')
  fakeMat.onBeforeCompile({}, {})
  assert.deepEqual(calls, ['nightlight', 'v2'])

  const fakeShaderMat: any = {
    needsUpdate: false,
    vertexShader: 'old-v',
    fragmentShader: 'old-f',
  }
  registerShaderMaterial('test-shader-scope', fakeShaderMat)
  reloadShaderSource('test-shader-scope', { fragmentShader: 'new-f' })
  assert.equal(fakeShaderMat.vertexShader, 'old-v')
  assert.equal(fakeShaderMat.fragmentShader, 'new-f')
  assert.equal(fakeShaderMat.needsUpdate, true)
})
