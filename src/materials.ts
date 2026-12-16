import * as T from 'three'

const maps = new T.TextureLoader()
async function surface(
  name: string,
  metres: number,
  relief: number,
  roughness: number,
  gain: number,
  metalness = 0,
) {
  const [map, normalMap, roughnessMap] = await Promise.all(
    [0, 1, 2].map((i) => maps.loadAsync('./materials/' + name + '-' + i + '.webp')),
  )
  for (const t of [map, normalMap, roughnessMap]) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = t === map ? 4 : 2
    t.repeat.setScalar(1 / metres)
  }
  map.colorSpace = T.SRGBColorSpace
  // Poly Haven ARM packs occlusion in red and roughness in green.
  const material = new T.MeshStandardMaterial({
    map,
    normalMap,
    roughnessMap,
    roughness,
    metalness,
    aoMap: metalness ? null : roughnessMap,
    aoMapIntensity: 0.65,
    normalScale: new T.Vector2(relief, relief),
  })
  material.color.setScalar(gain)
  material.name = name
  material.userData.metric = true
  return material
}
export async function loadSurfaces() {
  const [concrete, track, platform, asphalt, steel, plaster] = await Promise.all([
    surface('concrete', 3.5, 1, 0.94, 1.58),
    surface('track', 3, 0.83, 1, 1.23),
    surface('platform', 3, 0.88, 0.76, 1.9),
    surface('asphalt', 5, 0.82, 1, 0.94),
    surface('steel', 2.45, 0.38, 0.8, 2.33, 0.57),
    surface('plaster', 0.38, 0.48, 1, 1),
  ])
  return { concrete, track, platform, asphalt, steel, plaster }
}

// The geometry stays unit-sized for instancing. UVs are in metres on all six faces.
const boxes = new Map<string, T.BoxGeometry>()
export function tiledBox(w: number, h: number, d: number) {
  const key = [w, h, d].join(',')
  if (!boxes.has(key)) {
    const g = new T.BoxGeometry()
    const uv = g.attributes.uv
    for (let i = 0; i < 24; i++) {
      const axis = Math.floor(i / 8)
      uv.setXY(i, uv.getX(i) * (axis === 0 ? d : w), uv.getY(i) * (axis === 1 ? d : h))
    }
    boxes.set(key, g)
  }
  return boxes.get(key)!
}
