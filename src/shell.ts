import * as T from 'three'
import { trainReflect } from './reflections/shared'

// Closed, counterclockwise paths. The same openings drive the cut, the
// elastomer gasket, and the transparent pane to keep their edges registered.
export function rounded(x: number, y: number, w: number, h: number, r: number) {
  const a = x - w / 2,
    b = y - h / 2,
    c = x + w / 2,
    d = y + h / 2
  const shape = new T.Shape()
  shape.moveTo(a + r, b)
  shape.lineTo(c - r, b)
  shape.quadraticCurveTo(c, b, c, b + r)
  shape.lineTo(c, d - r)
  shape.quadraticCurveTo(c, d, c - r, d)
  shape.lineTo(a + r, d)
  shape.quadraticCurveTo(a, d, a, d - r)
  shape.lineTo(a, b + r)
  shape.quadraticCurveTo(a, b, a + r, b)
  return shape
}

export function sideWalls(steel: T.Material, glass: T.Material, root: T.Group, sliding: T.Group[]) {
  const gasket = new T.MeshStandardMaterial({ color: 0x101b20, roughness: 0.64, side: T.DoubleSide })
  const metal = trainReflect(steel.clone() as T.MeshStandardMaterial, 'steel')
  metal.side = T.DoubleSide
  const liner = new T.MeshStandardMaterial({ color: 0xc7cdc8, roughness: 0.64, side: T.DoubleSide })
  function aperture(
    wall: T.Shape,
    z: number,
    y: number,
    w: number,
    h: number,
    r: number,
    trims: T.Shape[],
    glassList: T.Shape[],
    rim: number,
  ) {
    const outer = rounded(z, y, w, h, r)
    const inner = rounded(z, y, w - rim * 2, h - rim * 2, r * 0.75)
    wall.holes.push(rounded(z, y, w - 0.008, h - 0.008, r))
    outer.holes.push(inner)
    trims.push(outer)
    glassList.push(inner)
  }
  function surface(shapes: T.Shape[], x: number, material: T.Material, slide?: number) {
    const g = new T.ShapeGeometry(shapes, 5)
    g.rotateY(-Math.PI / 2)
    for (const side of [-1, 1]) {
      const m = new T.Mesh(g, material)
      m.userData.interior = material === liner
      m.position.x = x * side
      m.receiveShadow = m.castShadow = material !== glass
      const parent = side === -1 && slide !== undefined ? sliding[slide] : root
      parent.add(m)
    }
  }
  // Each car gets its own walls, so that it can turn on its bogies.
  for (let i = 0; i < 6; i++) {
    const shell: T.Shape[] = [],
      frames: T.Shape[] = [],
      panes: T.Shape[] = []
    const leaves = [0, 1].map(() => ({ sheet: [] as T.Shape[], frame: [] as T.Shape[], pane: [] as T.Shape[] }))
    const start = i * 20 + (i === 0 ? 1 : 0.4), // body ends 0.4 m off the pitch line (gangways.ts GAP)
      end = i * 20 + (i === 5 ? 19 : 19.6)
    const wall = rounded((start + end) / 2, 2.15, end - start, 2.32, 0.012)
    shell.push(wall)
    for (const dz of [5.5, 10, 14.5])
      aperture(wall, 20 * i + dz, 2.518, 2.025, 0.984, 0.103, frames, panes, 0.046)
    for (const dz of [1.25, 18.75]) {
      const driver = (i === 0 && dz === 1.25) || (i === 5 && dz === 18.75)
      if (driver) aperture(wall, i === 0 ? 1.486 : 118.514, 2.556, 0.493, 1.02, 0.07, frames, panes, 0.032)
      else aperture(wall, 20 * i + dz, 2.518, 1.372, 0.984, 0.096, frames, panes, 0.044)
    }
    for (const dz of [3.25, 7.75, 12.25, 16.75]) {
      const z = i * 20 + dz
      const seal = rounded(z, 2.15, 1.603, 2.216, 0.086)
      seal.holes.push(rounded(z, 2.15, 1.515, 2.09, 0.061))
      frames.push(seal)
      wall.holes.push(rounded(z, 2.15, 1.55, 2.147, 0.075))
      for (const [id, d] of [-1, 1].entries()) {
        const leaf = leaves[id]
        const sheet = rounded(z + 0.381 * d, 2.148, 0.754, 2.105, 0.032)
        leaf.sheet.push(sheet)
        aperture(sheet, z + 0.399 * d, 2.51, 0.54, 1.008, 0.087, leaf.frame, leaf.pane, 0.033)
      }
    }
    surface(shell, 1.475, metal)
    surface(shell, 1.424, liner)
    surface(frames, 1.48, gasket)
    surface(frames, 1.42, gasket)
    surface(panes, 1.45, glass)
    for (const [i, leaf] of leaves.entries()) {
      surface(leaf.sheet, 1.498, metal, i)
      surface(leaf.frame, 1.504, gasket, i)
      surface(leaf.pane, 1.501, glass, i)
    }
  }
}
