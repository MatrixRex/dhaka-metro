import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BUILDING, loadCorridor } from './corridor.ts'
import { line6 } from './route.ts'

const files = {
  './route/corridor.bin.gz':
    'data:application/octet-stream;base64,' +
    readFileSync(new URL('../public/route/corridor.bin.gz', import.meta.url)).toString('base64'),
}
;(globalThis as { metroFiles?: Record<string, string> }).metroFiles = files

test('no mapped building stands on the viaduct or in a station', async () => {
  const corridor = await loadCorridor()
  // The viaduct centre, 2.15 m right of the surveyed track, every metre.
  const cells = new Map<string, { x: number; z: number; s: number }[]>()
  for (let s = line6.start; s <= line6.length; s++) {
    const f = line6.frame(s)
    const x = f.x - f.dirZ * 2.15,
      z = f.z + f.dirX * 2.15
    const key = Math.floor(x / 32) + ',' + Math.floor(z / 32)
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push({ x, z, s })
  }
  let buildings = 0
  for (let j = 0; j < corridor.count; j++)
    for (const { kind, height, rings } of corridor.features(j)) {
      if (kind !== BUILDING) continue
      buildings++
      const ring = rings[0]
      for (let i = 0; i < ring.length; i += 2) {
        const k = (i + 2) % ring.length
        const n = Math.max(1, Math.ceil(Math.hypot(ring[k] - ring[i], ring[k + 1] - ring[i + 1])))
        for (let q = 0; q < n; q++) {
          const x = ring[i] + ((ring[k] - ring[i]) * q) / n,
            z = ring[i + 1] + ((ring[k + 1] - ring[i + 1]) * q) / n
          for (let a = -1; a <= 1; a++)
            for (let b = -1; b <= 1; b++)
              for (const p of cells.get(Math.floor(x / 32) + a + ',' + (Math.floor(z / 32) + b)) ?? []) {
                const d = Math.hypot(p.x - x, p.z - z)
                // Coordinates are stored to 0.1 m.
                assert.ok(d > 8.8, 'building ' + d.toFixed(1) + ' m from the viaduct at ' + p.s)
                if (d < 10.4 && height > 10.1)
                  assert.ok(
                    !line6.stations.some((st) => p.s > st.at - 130 && p.s < st.at + 10),
                    'building in a station at ' + p.s,
                  )
              }
        }
      }
    }
  assert.ok(buildings > 1000, 'only ' + buildings)
})
