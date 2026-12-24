// The city's models and materials (vehicles, trees, building materials) take seconds to build and
// hold GPU textures, so every World 3D mount shares one set. A mount leases it: its building
// workers are lent through a queue whose answers are dropped once the lease is closed.
import * as T from 'three'
import { loadKits, type FleetKit } from '../../../src/kits'
import { keepIn } from '../../../src/keep.ts'
import type { StudioStage } from '../adapters/types'
import { openKeeper } from '../keep-db'

let cached: Promise<FleetKit> | null = null
/** The models and textures that always come out the same are kept between page loads. */
let keeping: Promise<void> | undefined

type Builder = FleetKit['builders'][number]
type Reply = Awaited<ReturnType<Builder>>

/** Marks everything the kit owns as shared, so that clearing a world leaves it alone. */
export function markShared(root: unknown, depth = 0, seen = new Set<unknown>()) {
  if (!root || typeof root !== 'object' || depth > 7 || seen.has(root) || ArrayBuffer.isView(root)) return
  seen.add(root)
  if (root instanceof T.Material || root instanceof T.BufferGeometry || root instanceof T.Texture) {
    root.userData.shared = true
    if (root instanceof T.Texture) return
  }
  if (root instanceof T.Object3D) {
    root.traverse((o) => {
      const mesh = o as T.Mesh
      if (mesh.geometry) markShared(mesh.geometry, depth + 1, seen)
      if (mesh.material) markShared(mesh.material, depth + 1, seen)
    })
    return
  }
  if (root instanceof Node || root instanceof Window) return
  for (const value of Array.isArray(root) ? root : Object.values(root)) markShared(value, depth + 1, seen)
}

/** One request at a time per worker, across every lease: a worker keeps only one answer slot. */
const tails = new WeakMap<Builder, Promise<unknown>>()

export type KitLease = { kit: FleetKit; close(): void }

export async function leaseKit(
  stage: StudioStage,
  mark?: (step: string, parallel?: boolean) => void,
): Promise<KitLease> {
  await (keeping ??= openKeeper('world').then(keepIn))
  const loading = (cached ??= loadKits(stage.getDayState().light, stage.renderer, mark).then(async (kit) => {
    mark?.('leaseKit: loadKits (cold)')
    await kit.prebuild(68)
    mark?.('leaseKit: prebuild vehicle batches')
    markShared(kit)
    return kit
  }))
  let kit: FleetKit
  try {
    kit = await loading
  } catch (error) {
    if (cached === loading) cached = null
    throw error
  }
  let closed = false
  const builders = kit.builders.map((build): Builder => {
    return (request) => {
      const run = (tails.get(build) ?? Promise.resolve()).then(() => (closed ? undefined : build(request)))
      tails.set(
        build,
        run.then(
          () => undefined,
          () => undefined,
        ),
      )
      return new Promise<Reply>((resolve, reject) => {
        run.then(
          (reply) => closed || resolve(reply as Reply),
          (error) => closed || reject(error),
        )
      })
    }
  })
  return {
    kit: { ...kit, builders },
    close() {
      closed = true
      // Things the world made from the kit lazily are the kit's too.
      markShared(kit)
    },
  }
}
