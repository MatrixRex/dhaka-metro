// The live 3D view's side of live-roads.worker.ts: hands it every new network, and what comes back to
// the world. A network that arrives while one is being worked out waits; only the latest is kept.
import { line6 } from '../../../src/route'
import type { RoadSource } from '../../../src/roads/game'
import { createRoadSections, unpackTable, type RoadSections } from '../../../src/roads/section.ts'
import type { MedianSpot } from '../../../src/roads/props.ts'
import type { RoadLayout } from '../../../src/roads/chunks'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import type { Lamp } from '../../../src/placement.ts'
import type { MetroPlanInput } from '../../../src/metro/plan-input.ts'
import type { LiveReply, LiveRequest } from './live-roads.worker'

/** Chunks asked for and not answered yet, at most: a new network should not wait behind many. */
const AT_ONCE = 2

export type LiveNetwork = { network: RoadNetwork; sections: RoadSections; layout: RoadLayout; changed: Set<number>; marks: MetroPlanInput; planKey: string }
/** Bushes and lamps follow when the roads are up; `changed` are the road chunks touched since the last ones. */
export type LiveExtras = { sections: RoadSections; bushes: MedianSpot[]; lamps: Lamp[]; changed: Set<number> }

export type LiveListener = {
  network(next: LiveNetwork): void
  meshes: (id: number, lod: 'near' | 'mid' | 'far', meshes?: Parameters<import('../../../src/roads/game').GameRoads['supply']>[2]) => void
  extras(next: LiveExtras): void
}

export function createLiveRoads(first: { network: RoadNetwork; marks: MetroPlanInput; houses: Float32Array[] }, onError: (message: string) => void) {
  const worker = new Worker(new URL('./live-roads.worker.ts', import.meta.url), { type: 'module' })
  const post = (request: LiveRequest) => worker.postMessage(request)
  let listener: LiveListener | undefined
  let version = 0
  type Next = { network: RoadNetwork; marks: MetroPlanInput; trial?: boolean }
  let sent: Next | undefined
  let waiting: Next | undefined
  let current: LiveNetwork | undefined
  let chunks = 0
  /** Touched since the last extras. */
  let since = new Set<number>()
  let extrasDue = false,
    extrasAsked = false
  let ready!: (first: LiveNetwork) => void, failed!: (e: Error) => void
  const started = new Promise<LiveNetwork>((resolve, reject) => {
    ready = resolve
    failed = reject
  })
  started.catch(() => undefined)

  function send(next: Next, houses?: Float32Array[]) {
    sent = next
    post({ kind: 'network', version: ++version, network: next.network, marks: next.marks, line: line6.data(), houses, trial: next.trial })
  }
  /** The ground of the new roads is being indexed, a slice a task, before they are shown. */
  let warming = false
  let warm = 0
  function show(next: LiveNetwork) {
    const work = next.sections.warm()
    warming = true
    const slice = () => {
      const began = performance.now()
      let step = work.next()
      while (!step.done && performance.now() - began < 8) step = work.next()
      if (!step.done) return void (warm = window.setTimeout(slice))
      warming = false
      listener?.network(next)
      while (!warming && backlog.length) take(backlog.shift()!)
    }
    slice()
  }
  function askExtras() {
    if (!extrasDue || extrasAsked || chunks || sent || warming || !listener) return
    extrasDue = false
    extrasAsked = true
    post({ kind: 'extras', version })
  }

  /** What came back while the world was still being built or the ground indexed, in order. */
  const backlog: LiveReply[] = []
  worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
    if (warming || (current && !listener)) backlog.push(data)
    else take(data)
  }
  function take(data: LiveReply) {
    if (data.kind === 'network') {
      const { network, marks, trial } = sent!
      sent = undefined
      current = { network, marks, sections: createRoadSections(network, unpackTable(data.table)), layout: data.layout, changed: new Set(data.changed), planKey: data.planKey }
      for (const id of data.changed) since.add(id)
      if (since.size && !trial) extrasDue = true
      ready(current)
      if (listener) show(current)
      if (waiting) {
        const next = waiting
        waiting = undefined
        send(next)
      }
    } else if (data.kind === 'chunk') {
      chunks--
      listener?.meshes(data.id, data.lod, data.meshes)
    } else if (data.kind === 'extras') {
      extrasAsked = false
      // Worked out for roads that have been replaced since: those bring their own.
      if (current && data.version === version && !sent) {
        const changed = since
        since = new Set()
        listener?.extras({ sections: current.sections, bushes: data.bushes, lamps: data.lamps, changed })
      } else extrasDue = true
    } else {
      onError(data.error)
      if (data.of === 'network') {
        sent = undefined
        failed(new Error(data.error))
        if (waiting) {
          const next = waiting
          waiting = undefined
          send(next)
        }
      } else if (data.of === 'extras') extrasAsked = false
    }
  }
  worker.onerror = (e) => {
    const message = e.message || 'The live road worker stopped.'
    failed(new Error(message))
    onError(message)
  }
  send(first, first.houses)

  const request: RoadSource['request'] = (id, lod) => {
    // Not for roads that are about to be replaced: a reply in the old layout would only be thrown away.
    if (chunks >= AT_ONCE || sent || warming) return false
    chunks++
    post({ kind: 'chunk', id, lod })
    return true
  }

  return {
    /** The first network, worked out. */
    started,
    request,
    listen(next: LiveListener) {
      listener = next
      extrasDue = true
      while (!warming && backlog.length) take(backlog.shift()!)
    },
    /** Shows another network (or other pillars and spans) as soon as it is worked out; for one on `trial` the bushes and lamps stay. */
    set(network: RoadNetwork, marks: MetroPlanInput, trial = false) {
      if (sent) waiting = { network, marks, trial }
      else send({ network, marks, trial })
    },
    /** The buildings changed: the lamps keep off them. */
    setHouses(houses: Float32Array[]) {
      post({ kind: 'houses', houses })
      extrasDue = true
    },
    /** Call every frame: bushes and lamps are asked for when nothing else is under way. */
    update: askExtras,
    get busy() {
      return !!sent || !!waiting || warming
    },
    get pending() {
      return chunks
    },
    dispose() {
      window.clearTimeout(warm)
      failed(new Error('closed'))
      worker.terminate()
    },
  }
}
export type LiveRoads = ReturnType<typeof createLiveRoads>
