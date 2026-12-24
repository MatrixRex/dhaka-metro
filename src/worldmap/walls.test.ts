import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SHARED_END, T_SLACK, lineCrosses, lineLength, openRuns, planJoints, pointAt, turnsDeg, vertexS, type WallEnd, type WallLine } from './walls.ts'

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps

test('length, arc length at points and the point at a distance', () => {
  const line = [0, 0, 10, 0, 10, 5]
  assert.equal(lineLength(line), 15)
  assert.deepEqual(vertexS(line), [0, 10, 15])
  const p = pointAt(line, 12)
  assert.ok(near(p.x, 10) && near(p.z, 2) && near(p.dirX, 0) && near(p.dirZ, 1))
  const q = pointAt(line, 99)
  assert.ok(near(q.x, 10) && near(q.z, 5), 'clamped to the end')
})

test('turns are signed degrees, 0 at the ends', () => {
  const t = turnsDeg([0, 0, 10, 0, 10, 5, 0, 5])
  assert.equal(t.length, 4)
  assert.equal(t[0], 0)
  assert.equal(t[3], 0)
  assert.ok(near(t[1], 90) && near(t[2], 90))
  assert.ok(near(turnsDeg([0, 0, 10, 0, 20, -10])[1], -45))
})

test('open runs leave the gate openings out', () => {
  assert.deepEqual(openRuns([0, 0, 24, 0], undefined), [[0, 24]])
  assert.deepEqual(openRuns([0, 0, 24, 0], [{ at: 12, width: 4, kind: 'opening' }]), [
    [0, 10],
    [14, 24],
  ])
  const two = openRuns([0, 0, 30, 0], [
    { at: 20, width: 2, kind: 'opening' },
    { at: 5, width: 2, kind: 'opening' },
  ])
  assert.deepEqual(two, [
    [0, 4],
    [6, 19],
    [21, 30],
  ])
})

test('self crossing of an open line', () => {
  assert.equal(lineCrosses([0, 0, 10, 0, 10, 10]), false)
  assert.equal(lineCrosses([0, 0, 10, 0, 10, 5, 5, -5]), true)
})

test('free ends build their own posts', () => {
  const j = planJoints([{ id: 'w1', h: 2.4, t: 0.25, line: [0, 0, 10, 0] }])
  assert.deepEqual(j.get('w1'), [
    { post: true, ext: 0, t: 0.25, h: 2.4 },
    { post: true, ext: 0, t: 0.25, h: 2.4 },
  ])
})

test('ends that meet share one post: the tallest wall keeps it, sized for both', () => {
  const j = planJoints([
    { id: 'w2', h: 2.4, t: 0.3, line: [10, 0.05, 10, 10] },
    { id: 'w1', h: 3, t: 0.25, line: [0, 0, 10, 0] },
  ])
  assert.deepEqual(j.get('w1')![1], { post: true, ext: 0, t: 0.3, h: 3 })
  assert.deepEqual(j.get('w2')![0], { post: false, ext: 0, t: 0.3, h: 3 })
  assert.equal(j.get('w1')![0].post, true)
  assert.equal(j.get('w2')![1].post, true)
  // Same height and thickness: the lower id number keeps it.
  const k = planJoints([
    { id: 'w9', h: 2.4, t: 0.25, line: [10, 0, 10, 10] },
    { id: 'w3', h: 2.4, t: 0.25, line: [0, 0, 10, 0] },
  ])
  assert.equal(k.get('w3')![1].post, true)
  assert.equal(k.get('w9')![0].post, false)
})

test('an end that stops on another wall is a T join running on to its centre line', () => {
  const j = planJoints([
    { id: 'w1', h: 2.4, t: 0.3, line: [0, 0, 20, 0] },
    // Drawn up to the face of w1 (0.15 m off its centre line).
    { id: 'w2', h: 2.4, t: 0.25, line: [10, 8, 10, 0.15] },
  ])
  const end = j.get('w2')![1]
  assert.equal(end.post, false)
  assert.ok(near(end.ext, 0.15, 1e-6), String(end.ext))
  assert.equal(j.get('w2')![0].post, true)
  assert.deepEqual(j.get('w1')!.map((e) => e.post), [true, true])
  // Too far from the face: free.
  const far = planJoints([
    { id: 'w1', h: 2.4, t: 0.3, line: [0, 0, 20, 0] },
    { id: 'w2', h: 2.4, t: 0.25, line: [10, 8, 10, 0.4] },
  ])
  assert.equal(far.get('w2')![1].post, true)
})

const count = (line: number[]) => line.length >> 1
const idNumber = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? Infinity)

/** planJoints as it was: every end against every wall. */
function bruteJoints(walls: readonly WallLine[]): Map<string, [WallEnd, WallEnd]> {
  type Tip = { w: number; k: 0 | 1; x: number; z: number; dx: number; dz: number }
  const tips: Tip[] = []
  walls.forEach((wall, w) => {
    const n = count(wall.line)
    if (n < 2) return
    for (const k of [0, 1] as const) {
      const i = k === 0 ? 0 : n - 1
      const j = k === 0 ? 1 : n - 2
      const x = wall.line[2 * i],
        z = wall.line[2 * i + 1]
      const ox = x - wall.line[2 * j],
        oz = z - wall.line[2 * j + 1]
      const len = Math.hypot(ox, oz) || 1
      // Outward direction at this end.
      tips.push({ w, k, x, z, dx: ox / len, dz: oz / len })
    }
  })
  const out = new Map<string, [WallEnd, WallEnd]>()
  for (const wall of walls) {
    const free = (): WallEnd => ({ post: true, ext: 0, t: wall.t, h: wall.h })
    out.set(wall.id, [free(), free()])
  }
  const done = new Set<Tip>()
  for (const tip of tips) {
    if (done.has(tip)) continue
    const group = tips.filter((o) => !done.has(o) && Math.hypot(o.x - tip.x, o.z - tip.z) < SHARED_END)
    if (group.length < 2) continue
    for (const o of group) done.add(o)
    const rank = (o: Tip) => walls[o.w]
    group.sort((a, b) => {
      const wa = rank(a),
        wb = rank(b)
      return wb.h - wa.h || wb.t - wa.t || idNumber(wa.id) - idNumber(wb.id) || a.k - b.k
    })
    const t = Math.max(...group.map((o) => walls[o.w].t))
    const h = Math.max(...group.map((o) => walls[o.w].h))
    group.forEach((o, i) => {
      out.get(walls[o.w].id)![o.k] = { post: i === 0, ext: 0, t, h }
    })
  }
  for (const tip of tips) {
    if (done.has(tip)) continue
    const self = walls[tip.w]
    let best: { ext: number; d: number } | undefined
    walls.forEach((other, w) => {
      if (w === tip.w) return
      const n = count(other.line)
      for (let i = 0; i < n - 1; i++) {
        const ax = other.line[2 * i],
          az = other.line[2 * i + 1]
        const sx = other.line[2 * i + 2] - ax,
          sz = other.line[2 * i + 3] - az
        const len2 = sx * sx + sz * sz
        if (len2 < 1e-12) continue
        const f = Math.max(0, Math.min(1, ((tip.x - ax) * sx + (tip.z - az) * sz) / len2))
        const px = ax + sx * f,
          pz = az + sz * f
        const d = Math.hypot(tip.x - px, tip.z - pz)
        if (d > other.t / 2 + T_SLACK) continue
        // A wall taller than the one it stops on would show its open end above it: it keeps its post.
        if (self.h > other.h + 0.01) continue
        // Run on along the wall's own direction until it reaches the other wall's centre line.
        const len = Math.sqrt(len2)
        const nx = -sz / len,
          nz = sx / len
        const side = (tip.x - ax) * nx + (tip.z - az) * nz
        const toward = -(tip.dx * nx + tip.dz * nz) * Math.sign(side || 1)
        const ext = toward > 0.2 ? Math.max(0, Math.abs(side) / toward) : 0
        if (!best || d < best.d) best = { ext: Math.min(ext, other.t / 2 + T_SLACK + 0.1), d }
      }
    })
    if (best) out.get(self.id)![tip.k] = { post: false, ext: best.ext, t: self.t, h: self.h }
  }
  return out
}

test('the grid finds the joints that asking every wall does, on the map', () => {
  const { features } = JSON.parse(readFileSync(new URL('../../mapdata/walls.json', import.meta.url), 'utf8')) as { features: WallLine[] }
  assert.ok(features.length > 1000)
  assert.deepEqual([...planJoints(features)], [...bruteJoints(features)])
})

test('and among walls crammed together, with ends that meet, nearly meet and lie on cell borders', () => {
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  let shared = 0,
    onto = 0
  for (let round = 0; round < 400; round++) {
    const size = [0.5, 3, 20, 60][round % 4],
      at = round % 3 ? 0 : -2000
    const spots = Array.from({ length: 6 }, () => [at + Math.round((random() - 0.5) * size * 10) / 10, at + Math.round((random() - 0.5) * size * 10) / 10])
    const walls = Array.from({ length: 14 }, (_, i): WallLine => {
      const line = Array.from({ length: 2 + Math.floor(random() * 3) }, () => {
        const [x, z] = spots[Math.floor(random() * spots.length)]
        return random() < 0.5 ? [x, z] : [x + (random() - 0.5) * 0.3, z + (random() - 0.5) * 0.3]
      })
      return { id: 'w' + ((i * 5) % 14), h: 2 + Math.floor(random() * 3) / 2, t: 0.1 + Math.floor(random() * 3) / 4, line: line.flat() }
    })
    const joints = planJoints(walls)
    assert.deepEqual([...joints], [...bruteJoints(walls)], 'round ' + round)
    for (const ends of joints.values()) for (const e of ends) e.post || (e.ext ? onto++ : shared++)
  }
  assert.ok(shared > 100 && onto > 100, `${shared} shared, ${onto} on another wall`)
})
