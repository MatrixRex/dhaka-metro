// A big mobile or electronics showroom: a whole bay of clear glass, the room behind it drawn by the shader.
import type { BayModule } from '../types.ts'
import { block, building, glass, GLASS, paint, piers, slab } from './common.ts'

export const showroomFloor: BayModule = (c) => {
  const k = c.kit
  const r = building(c.style, 'showroom')
  const brand = r.pick(['#1b55c4', '#d4202c', '#0d8f6a', '#f07c14', '#6a2bb0'])
  const clad = r.pick(['#e4e3de', '#2b2f36', '#b9bdc0'])
  const w = c.width / 2
  const h = c.height
  const [y0, y1] = [0.2, 2.68]
  const [x0, x1] = [-w + 0.09, w - 0.09]
  const z = k.near ? -0.06 : 0.02
  if (!k.near) k.wall(-w, w, 0, h, 0, 'plaster', clad, { lit: 0 })
  glass(c, x0, x1, y0, y1, z, GLASS.showroom, brand)
  slab(c, clad, 0.1, y0)
  block(c, -w, w, y1, h, -0.06, 0.1, clad, 'fb')
  piers(c, 0.09, 0.08, clad, y0, y1)
  // the brand's stripe along the head, and a cove that shows after dark
  k.b.card(-w, w, y1 + 0.1, y1 + 0.27, 0.106, paint(c, brand, { inner: 'cool' }))
  if (!k.near) return
  k.b.card(x0, x1, y1 + 0.015, y1 + 0.05, 0.104, paint(c, '#dfe4e8', { inner: 'cool' }))
  const metal = paint(c, '#c8ccce')
  const n = Math.max(1, Math.round((x1 - x0) / 1.25))
  for (let i = 1; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    k.b.box(x - 0.015, x + 0.015, y0, y1, z, z + 0.03, metal, ['front', 'left', 'right'])
  }
  for (const [a, b] of [[y0, y0 + 0.05], [y1 - 0.05, y1]]) k.b.card(x0, x1, a, b, z + 0.02, metal)
}
