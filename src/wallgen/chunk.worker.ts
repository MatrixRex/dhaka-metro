// Builds and merges one chunk of walls at a time off the main thread (see chunks.ts buildChunk).
import { buildChunk, type ChunkJob, type ChunkReply } from './chunks.ts'

onmessage = ({ data }: MessageEvent<ChunkJob>) => {
  const buffers: ArrayBuffer[] = []
  let reply: ChunkReply
  try {
    reply = buildChunk(data, buffers)
  } catch (e) {
    reply = { id: data.id, classes: [], panels: [], ms: 0, error: String((e as Error)?.stack ?? e) }
    buffers.length = 0
  }
  postMessage(reply, { transfer: [...new Set(buffers)] })
}
