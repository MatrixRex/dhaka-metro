// The live 3D view's side of viaduct-build.worker.ts: two workers, one for the viaduct's segments and one
// for the stations and the cells of the drawn tracks. A segment or a station is taken only when its
// worker has none under way, so what is asked for next is always what is wanted then.
import { packTable, type RoadSections } from '../../../src/roads/section.ts'
import { line6 } from '../../../src/route.ts'
import type { StationMade, StationSource } from '../../../src/stationmeshes'
import { wireOf, type SegmentSource } from '../../../src/viaductgen/build-parts'
import type { ChunkParts } from '../../../src/viaductgen/lod'
import type { YardAnswer, YardSource } from '../../../src/viaductgen/yard'
import type { BuildReply, BuildRequest } from './viaduct-build.worker'

export function createViaductBuilder() {
  let token = 0
  let broken = false
  function open(onReply: (data: BuildReply) => void, onBroken: () => void) {
    const worker = new Worker(new URL('./viaduct-build.worker.ts', import.meta.url), { type: 'module' })
    let line = ''
    worker.onmessage = ({ data }: MessageEvent<BuildReply>) => onReply(data)
    worker.onerror = (e) => {
      console.error('[viaduct build]', e.message || 'the worker stopped')
      broken = true
      onBroken()
    }
    const post = (request: BuildRequest) => worker.postMessage(request)
    return {
      /** The line first, when it is another than the worker has. */
      post(request: BuildRequest) {
        if (line !== line6.sign()) {
          line = line6.sign()
          post({ kind: 'line', line: line6.data() })
        }
        post(request)
      },
      dispose: () => worker.terminate(),
    }
  }

  let segmentJob: { token: number; done: (parts: ChunkParts[] | null) => void } | undefined
  let stationJob: { token: number; done: (made: StationMade | null) => void } | undefined
  let yardJob: { token: number; answer: (a: YardAnswer) => void } | undefined

  const segments = open(
    (data) => {
      if (data.kind !== 'segment' || data.token !== segmentJob?.token) return
      const { done } = segmentJob
      segmentJob = undefined
      done(data.parts)
    },
    () => {
      segmentJob?.done(null)
      segmentJob = undefined
    },
  )
  const others = open(
    (data) => {
      if (data.kind === 'station' && data.token === stationJob?.token) {
        const { done } = stationJob
        stationJob = undefined
        done(data.made)
      } else if (data.kind === 'yard' && data.token === yardJob?.token) yardJob.answer(data.answer)
    },
    () => {
      stationJob?.done(null)
      stationJob = undefined
      yardJob?.answer({ failed: true })
      yardJob = undefined
    },
  )

  /** The sections the segment worker has. */
  let sent: RoadSections | undefined | null = null

  const segment: SegmentSource = (seg, sections, slot, key, done) => {
    if (segmentJob) return false
    // A worker that stopped builds nothing: what is asked for is built on the page.
    if (broken) {
      queueMicrotask(() => done(null))
      return true
    }
    if (sent !== sections) {
      sent = sections
      segments.post({ kind: 'sections', table: sections ? packTable(sections.table) : null })
    }
    segmentJob = { token: ++token, done }
    segments.post({ kind: 'segment', token, wire: wireOf(seg), slot, key })
    return true
  }
  const station: StationSource = (index, origin, done) => {
    if (stationJob) return false
    if (broken) {
      queueMicrotask(() => done(null))
      return true
    }
    stationJob = { token: ++token, done }
    others.post({ kind: 'station', token, index, origin: [origin.x, origin.y, origin.z] })
    return true
  }
  const yard: YardSource = (request, answer) => {
    if (broken) return queueMicrotask(() => answer({ failed: true }))
    yardJob = { token: ++token, answer }
    others.post({ kind: 'yard', token, ...request })
  }

  return {
    segment,
    station,
    yard,
    dispose() {
      segments.dispose()
      others.dispose()
    },
  }
}
