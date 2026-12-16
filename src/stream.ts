// Keeps the mapped city around the train: full detail close by, plain blocks beyond.
import * as T from 'three'
import { cityMeshes } from './city'
import type { Corridor } from './corridor'
import { createLandmarks } from './landmarks'
import { createTraffic } from './traffic'
import { createTrees } from './trees'

// Chainage behind and ahead of the train, and how far past that a chunk is kept.
const NEAR = [300, 700, 100],
  FAR = [600, 1500, 200],
  BLOCK = 5

type Chunk = {
  s: number
  near?: T.Group
  far?: { group: T.Group; blocks?: T.Mesh; roads: T.Group }
}

export function cityStream(scene: T.Object3D, corridor: Corridor, plaster: T.MeshStandardMaterial, asphalt: T.Material) {
  const build = cityMeshes(corridor, plaster, asphalt)
  createLandmarks(scene)
  const trees = createTrees(scene, corridor)
  const traffic = createTraffic(scene, corridor)
  const chunks: Chunk[] = Array.from({ length: corridor.count }, (_, j) => ({ s: corridor.middle(j) }))
  const blocks = Array.from({ length: Math.ceil(corridor.count / BLOCK) }, (_, i) => {
    const from = i * BLOCK,
      to = Math.min(corridor.count, from + BLOCK)
    const group = build.areas(from, to)
    scene.add(group)
    return { s: (corridor.middle(from) + corridor.middle(to - 1)) / 2, group }
  })

  const within = (c: Chunk, at: number, [behind, ahead]: number[], slack = 0) =>
    c.s >= at - behind - slack && c.s <= at + ahead + slack

  function dispose(group: T.Group) {
    scene.remove(group)
    group.traverse((child) => (child as T.Mesh).geometry?.dispose())
  }

  type Job = { chunk: Chunk; far: boolean; work: Generator<unknown, unknown> }
  let job: Job | undefined

  /** The nearest missing piece, plain blocks before detail at the same distance. */
  function next(at: number): Job | undefined {
    let best: { chunk: Chunk; far: boolean; j: number } | undefined,
      gap = Infinity
    chunks.forEach((chunk, j) => {
      for (const far of [true, false]) {
        if (far ? chunk.far : chunk.near) continue
        if (!within(chunk, at, far ? FAR : NEAR)) continue
        const d = Math.abs(chunk.s - at) + (far ? 0 : 1)
        if (d < gap) {
          gap = d
          best = { chunk, far, j }
        }
      }
    })
    if (best) return { chunk: best.chunk, far: best.far, work: best.far ? build.far(best.j) : build.near(best.j) }
  }

  const pending = (at: number) =>
    chunks.reduce((n, c) => n + +(!c.far && within(c, at, FAR)) + +(!c.near && within(c, at, NEAR)), 0)

  /** Builds for at most the budget in milliseconds. A zero budget advances one step. */
  function step(at: number, budget: number) {
    if (job && !within(job.chunk, at, job.far ? FAR : NEAR, job.far ? FAR[2] : NEAR[2])) job = undefined
    const start = performance.now()
    do {
      job ??= next(at)
      if (!job) return
      const result = job.work.next()
      if (result.done) {
        if (job.far) {
          job.chunk.far = result.value as Chunk['far']
          scene.add(job.chunk.far!.group)
        } else {
          job.chunk.near = result.value as T.Group
          scene.add(job.chunk.near)
        }
        job = undefined
      }
    } while (performance.now() - start < budget)
  }

  function update(at: number, view: number, budget: number) {
    for (const c of chunks) {
      if (c.near && !within(c, at, NEAR, NEAR[2])) {
        dispose(c.near)
        c.near = undefined
      }
      if (c.far && !within(c, at, FAR, FAR[2])) {
        dispose(c.far.group)
        c.far = undefined
      }
    }
    step(at, budget)
    for (const c of chunks) {
      const visible = Math.abs(c.s - at) < view + 150
      if (c.near) {
        c.near.visible = visible
        build.detail(c.near, Math.abs(c.s - at) < 250)
      }
      if (c.far) {
        c.far.group.visible = visible
        // With the detail present, the blocks only serve the reflection probes.
        if (c.far.blocks) {
          c.far.blocks.layers.set(7)
          if (!c.near) c.far.blocks.layers.enable(0)
        }
        c.far.roads.visible = !c.near
      }
    }
    // A lake can reach well beyond the chunk that holds it.
    for (const b of blocks) b.group.visible = Math.abs(b.s - at) < view + 1500
    trees.update(at, view)
    traffic.update(at)
  }

  return { update, pending }
}
