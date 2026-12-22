type OnRoad = (x: number, z: number, radius?: number) => boolean

const CELL = 1
const MARGIN = 14
const SPACING = 1.2
/** The ends keep their original line this far: vehicles line up with the arms there, offset sideways from the path. */
const KEEP = 4

/**
 * Crossing centre paths are drawn as simple curves, which cut over kerbs and medians in long bent junctions.
 * Returns `path` untouched when it stays on the road, otherwise a smoothed way over the asphalt that hugs the
 * original line, so opposite directions keep to their own sides. Called once per movement, so it may take a few milliseconds.
 */
export function pathOnRoad(path: Float32Array, onRoad: OnRoad): Float32Array {
  const n = path.length >> 1
  let ok = true
  for (let i = 1; i < n - 1 && ok; i++) ok = onRoad(path[i * 2], path[i * 2 + 1], 0.9)
  if (ok) return path
  const along = [0]
  for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(path[i * 2] - path[i * 2 - 2], path[i * 2 + 1] - path[i * 2 - 1]))
  const keep = Math.min(KEEP, along[n - 1] * 0.2)
  let head = 1,
    tail0 = n - 2
  while (head < n - 2 && along[head] < keep) head++
  while (tail0 > head + 1 && along[n - 1] - along[tail0] < keep) tail0--
  if (tail0 <= head) return path

  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, path[i * 2] - MARGIN)
    x1 = Math.max(x1, path[i * 2] + MARGIN)
    z0 = Math.min(z0, path[i * 2 + 1] - MARGIN)
    z1 = Math.max(z1, path[i * 2 + 1] + MARGIN)
  }
  const w = Math.ceil((x1 - x0) / CELL) + 1,
    h = Math.ceil((z1 - z0) / CELL) + 1
  const cost = new Float32Array(w * h).fill(-1)
  const dist = new Float32Array(w * h).fill(Infinity)
  const from = new Int32Array(w * h).fill(-1)
  const at = (x: number, z: number) => Math.round((z - z0) / CELL) * w + Math.round((x - x0) / CELL)
  const price = (i: number) => {
    if (cost[i] >= 0) return cost[i]
    const x = x0 + (i % w) * CELL,
      z = z0 + Math.floor(i / w) * CELL
    let away = Infinity
    for (let k = 0; k < n; k++) away = Math.min(away, (path[k * 2] - x) ** 2 + (path[k * 2 + 1] - z) ** 2)
    return (cost[i] = (onRoad(x, z, 1.4) ? 1 : onRoad(x, z, 0.8) ? 3 : onRoad(x, z) ? 9 : 80) + Math.sqrt(away) * 0.35)
  }
  const start = at(path[head * 2], path[head * 2 + 1]),
    goal = at(path[tail0 * 2], path[tail0 * 2 + 1])
  const gx = goal % w,
    gz = Math.floor(goal / w)
  // Binary heap of (priority, cell)
  const heap: [number, number][] = [[0, start]]
  dist[start] = 0
  while (heap.length) {
    const [, i] = heap[0]
    const tail = heap.pop()!
    if (heap.length) {
      let k = 0
      for (;;) {
        let c = k * 2 + 1
        if (c >= heap.length) break
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++
        if (heap[c][0] >= tail[0]) break
        heap[k] = heap[c]
        k = c
      }
      heap[k] = tail
    }
    if (i === goal) break
    const cx = i % w,
      cz = Math.floor(i / w)
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx,
          nz = cz + dz
        if ((!dx && !dz) || nx < 0 || nz < 0 || nx >= w || nz >= h) continue
        const o = nz * w + nx
        const d = dist[i] + price(o) * (dx && dz ? 1.4142 : 1)
        if (d >= dist[o] - 1e-6) continue
        dist[o] = d
        from[o] = i
        const f = d + Math.hypot(nx - gx, nz - gz)
        let k = heap.length
        heap.push([f, o])
        while (k > 0) {
          const p = (k - 1) >> 1
          if (heap[p][0] <= f) break
          heap[k] = heap[p]
          k = p
        }
        heap[k] = [f, o]
      }
  }
  if (from[goal] < 0) return path

  let px: number[] = [],
    pz: number[] = []
  for (let i = goal; i >= 0; i = from[i]) {
    px.push(x0 + (i % w) * CELL)
    pz.push(z0 + Math.floor(i / w) * CELL)
  }
  px.reverse()
  pz.reverse()
  px.shift()
  pz.shift()
  px.pop()
  pz.pop()
  for (let i = head; i >= 0; i--) {
    px.unshift(path[i * 2])
    pz.unshift(path[i * 2 + 1])
  }
  for (let i = tail0; i < n; i++) {
    px.push(path[i * 2])
    pz.push(path[i * 2 + 1])
  }
  const last = px.length - 1
  // Smooth out the grid staircase, never moving a point off the road
  for (let pass = 0; pass < 24; pass++) {
    const sx = px.slice(),
      sz = pz.slice()
    for (let i = 2; i < last - 1; i++) {
      const x = (px[i - 1] + px[i] * 2 + px[i + 1]) / 4,
        z = (pz[i - 1] + pz[i] * 2 + pz[i + 1]) / 4
      if (onRoad(x, z, 1.1) || !onRoad(px[i], pz[i], 1.1)) {
        sx[i] = x
        sz[i] = z
      }
    }
    px = sx
    pz = sz
  }
  const cum = [0]
  for (let i = 1; i <= last; i++) cum.push(cum[i - 1] + Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]))
  const count = Math.max(2, Math.ceil(cum[last] / SPACING) + 1)
  const out = new Float32Array(count * 2)
  for (let k = 0, i = 1; k < count; k++) {
    const s = (cum[last] * k) / (count - 1)
    while (i < last && cum[i] < s) i++
    const f = Math.min(1, Math.max(0, (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)))
    out[k * 2] = px[i - 1] + (px[i] - px[i - 1]) * f
    out[k * 2 + 1] = pz[i - 1] + (pz[i] - pz[i - 1]) * f
  }
  return out
}
