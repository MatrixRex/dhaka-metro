/** Run with Studio started. node tools/train/check.mjs [http://localhost:5173] */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  await page.goto((process.argv[2] ?? 'http://localhost:5173') + '/tools/studio/index.html?adapter=train', {
    waitUntil: 'commit',
  })
  const result = await page.evaluate(async () => {
    const T = await import('/node_modules/three/build/three.module.js')
    const { line6 } = await import('/src/route.ts')
    const { returnFrame, returnDistance, surveyAtReturn, southbound } = await import('/src/return-track.ts')
    const { metroPlanData } = await import('/src/metro/pillars.data.ts')
    const { planLine6 } = await import('/src/viaductgen/plan.ts')
    const { contactLine, pantograph } = await import('/src/pantograph.ts')
    const { createTrain } = await import('/src/train.ts')
    const { BOGIES } = await import('/src/consist.ts')
    const wire = contactLine(planLine6(undefined, metroPlanData))
    const rig = pantograph()
    const train = createTrain(new T.MeshStandardMaterial(), new T.MeshBasicMaterial({ transparent: true }))
    const camera = new T.PerspectiveCamera()
    for (const level of [0, 1, 2]) {
      const shell = train.exterior.getObjectByName('Cab_Enamel_LOD' + level)
      const { color, normal } = shell.geometry.attributes
      let green = 0,
        red = 0
      for (let i = 0; i < normal.count; i++) {
        const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))
        if (!(Math.abs(1 - length) < 0.001)) throw Error('Missing or invalid exported normal')
        if (color.getY(i) > color.getX(i) + 0.05) green++
        if (color.getX(i) > color.getY(i) + 0.2) red++
      }
      if (!green || !red) throw Error('GLB lost cap or skirt colours')
      const steel = train.exterior.getObjectByName('Cab_Stainless_LOD' + level).material
      if (!steel.normalMap || !steel.roughnessMap) throw Error('Missing rolled steel maps')
    }
    const plant = train.exterior.getObjectByName('Chassis_Plant_LOD0').material
    if (!plant.normalMap || !plant.map) throw Error('Missing equipment relief maps')
    const maps = new Map()
    train.group.traverse((o) => {
      if (!o.material) return
      const m = o.material
      for (const t of [m.map, m.normalMap, m.metalnessMap, m.roughnessMap]) {
        if (t) maps.set(t.source.uuid, [t.image.width, t.image.height])
      }
    })
    let bytes = 0
    for (let [w, h] of maps.values()) {
      while (true) {
        bytes += w * h * 4
        if (w === 1 && h === 1) break
        w = Math.max(w >> 1, 1)
        h = Math.max(h >> 1, 1)
      }
    }
    const stats = []
    for (const lod of [0, 1, 2]) {
      train.controller.forceLod = lod
      train.updateLod(camera)
      let triangles = 0,
        draws = 0
      train.group.traverseVisible((o) => {
        if (!o.isMesh || o.count === 0) return
        draws++
        triangles += ((o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3) * (o.count ?? 1)
      })
      stats.push({ lod, triangles, draws })
    }
    train.controller.forceLod = null
    const switches = []
    for (const x of [0, 142, 165, 450, 535, 472, 140]) {
      camera.position.set(x, 2, 10)
      camera.updateMatrixWorld()
      train.updateLod(camera)
      switches.push([x, train.controller.stats().byLevel])
    }
    const m = new T.Matrix4()
    // At an island station the leaves open on +X: the door batches turned about the car's centre.
    train.setDoors(1, 1)
    let turned
    train.exterior.traverseVisible((o) => {
      if (!o.isInstancedMesh || !/^SlideA_Stainless/.test(o.name) || turned) return
      o.getMatrixAt(0, m)
      turned = { x: m.elements[0], z: m.elements[14] }
    })
    train.setDoors(0, -1)
    train.setDoors(1)
    const slides = {}
    // Read back the actual exported red door strips, independent of the animation offsets.
    const strip = train.exterior.getObjectByName('SlideA_Enamel_LOD0')
    const pos = strip.geometry.getAttribute('position')
    const centres = new Set()
    for (let i = 0; i < pos.count; i++) {
      if (pos.getX(i) >= 0) throw Error('Sliding leaf is on the wrong platform side')
      centres.add(Math.round((pos.getZ(i) + 0.074) * 4) / 4)
    }
    train.exterior.traverseVisible((o) => {
      if (o.isInstancedMesh && /^(SlideA|SlideB|Fixed)_Stainless/.test(o.name)) {
        o.getMatrixAt(0, m)
        slides[o.name] = m.elements[14] - 20 * Math.round(m.elements[14] / 20)
      }
    })
    const inverse = new T.Matrix4()
    let maxGap = 0,
      maxStagger = 0,
      maxMiss = 0,
      samples = 0,
      stations = 0
    for (const k of [0, 1]) {
      function check(s) {
        const centre = k ? returnDistance(s) : southbound.distance(s)
        const track = k ? returnFrame : southbound.frame
        const survey = k ? surveyAtReturn : southbound.surveyAt
        if (Math.abs(survey(centre) - s) > 1e-6) throw Error('Running track drift')
        const [a, b] = BOGIES.map((z) => {
          const p = track(centre + 10.19 - z)
          return new T.Vector3(p.x, 0, p.z)
        })
        inverse.makeRotationY(Math.atan2(b.x - a.x, b.z - a.z)).setPosition(a.lerp(b, 0.5))
        inverse.multiply(m.makeTranslation(0, 0, -10)).invert()
        const hit = wire(s, inverse, 10.19, k).clone()
        rig.pose(hit.y, hit.x)
        maxStagger = Math.max(maxStagger, Math.abs(hit.x))
        maxMiss = Math.max(maxMiss, Math.abs(hit.x - rig.carbon.position.x) - 0.77)
        maxGap = Math.max(maxGap, Math.abs(hit.y - rig.carbon.position.y - 0.017), Math.abs(hit.z - 10.19))
        for (const dz of [-0.109, 0.109]) {
          const actual = wire(survey(centre - dz), inverse, 10.19 + dz, k)
          maxGap = Math.max(maxGap, Math.abs(actual.y - rig.carbon.position.y - 0.017))
          maxMiss = Math.max(maxMiss, Math.abs(actual.x - rig.carbon.position.x) - 0.77)
        }
        samples++
      }
      for (let s = -180; s < line6.stations.at(-1).at + 140; s += 1) check(s)
      for (const station of line6.stations) {
        for (const dz of [30.19, 90.19])
          check(k ? surveyAtReturn(returnDistance(station.at) - dz) : southbound.surveyAt(southbound.distance(station.at) - dz))
        stations++
      }
    }
    // Exercise the real assembly, including the two car transforms and a floating origin.
    for (const height of [4.85, 5.25, 5.65]) {
      train.setWire((s, inverse, z) => new T.Vector3(0.2, height, z))
      train.place((s) => ({ x: 5200, z: 8600 - s }), 120, { x: 5200, z: 8600 })
      train.group.updateMatrixWorld(true)
      for (const i of [1, 4]) {
        const collector = train.cars[i].getObjectByName('Collector links').parent
        const shoe = collector.children.find((o) => o.name === 'Carbon contact pair')
        const top = new T.Box3().setFromObject(shoe).max.y
        maxGap = Math.max(maxGap, Math.abs(top - height))
        if (Math.abs(shoe.getWorldPosition(new T.Vector3()).z - (i * 20 + 10.19 - 120)) > 1e-5)
          throw Error('Collector moved away from its roof mount')
      }
    }
    // Body ends stand 0.4 m either side of each 20 m pitch line (src/gangways.ts GAP).
    // Sweep the same two bogie chords and track offsets as world.ts. Check
    // the inner and outer extents against both end planes, then inspect the
    // actual skinned vertices on the most compressed and sharpest poses.
    const curves = []
    const bellows = train.bellows.mesh
    for (const reverse of [false, true]) {
      const path = reverse ? returnFrame : southbound.frame
      function car(s) {
        const a = path(s - 3.25),
          b = path(s - 16.75)
        const dx = b.x - a.x,
          dz = b.z - a.z,
          d = Math.hypot(dx, dz)
        return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, dx: dx / d, dz: dz / d }
      }
      let yaw = 0,
        sharp = 0,
        minGap = Infinity,
        tight = 0,
        maxGap = 0
      for (let s = 0; s <= line6.length; s += 0.25) {
        const a = car(s),
          b = car(s - 20)
        const ang = Math.abs(Math.asin(a.dx * b.dz - a.dz * b.dx))
        if (ang > yaw) {
          yaw = ang
          sharp = s
        }
        for (const side of [-1.435, 1.435]) {
          const dx = b.x - a.x - (b.dx + a.dx) * 9.6 + side * (b.dz - a.dz)
          const dz = b.z - a.z - (b.dz + a.dz) * 9.6 - side * (b.dx - a.dx)
          const gap = Math.min(a.dx * dx + a.dz * dz, b.dx * dx + b.dz * dz)
          if (gap < minGap) {
            minGap = gap
            tight = s
          }
          maxGap = Math.max(gap, maxGap)
        }
      }
      if (!Number.isFinite(minGap) || !yaw || minGap <= 0.05) throw Error('Insufficient bellows clearance')
      let embedded = 0,
        inside = 0
      for (const s of new Set([sharp, tight])) {
        train.place(path, s, path(s - 20))
        train.group.updateMatrixWorld(true)
        const [a, b] = train.cars.map((c) => c.matrix.clone().invert())
        for (const level of [0, 1, 2]) {
          train.bellows.select(level)
          const p = bellows.geometry.attributes.position
          for (let i = 0; i < p.count && p.getZ(i) < 21; i++) {
            const q = bellows.getVertexPosition(i, new T.Vector3())
            const from = q.clone().applyMatrix4(a).z - 19.6
            const to = 20.4 - q.applyMatrix4(b).z
            if (Math.abs(p.getZ(i) - 20) > 0.4) {
              if (Math.abs(Math.min(from, to) + 0.012) > 1e-5) throw Error('Retaining flange not seated')
              embedded++
            } else {
              if (!Number.isFinite(from + to) || Math.min(from, to) < 0)
                throw Error('Convolution crossed end plate')
              inside++
            }
          }
        }
      }
      curves.push({ reverse, sharp, degrees: (yaw * 180) / Math.PI, tight, minGap, maxGap, embedded, inside })
    }
    train.dispose()
    return {
      stats,
      curves,
      textureMiB: bytes / 2 ** 20,
      textures: [...maps.values()],
      switches,
      slides,
      turned,
      centres: [...centres].sort((a, b) => a - b),
      samples,
      stations,
      maxStagger,
      maxGap,
      maxMiss,
    }
  })
  console.log(JSON.stringify(result, null, 2))
  assert.ok(result.maxGap < 0.00001 && result.maxMiss < 0.00001)
  assert.equal(result.stations, 32)
  assert.ok(Math.abs(result.turned.x + 1) < 1e-5 && Math.abs(result.turned.z - 20.751) < 1e-5)
  assert.deepEqual(result.centres, [3.25, 7.75, 12.25, 16.75])
  assert.ok(Object.keys(result.slides).length >= 3)
  for (const [index, level] of [
    [0, 0],
    [2, 1],
    [4, 2],
  ])
    assert.equal(result.switches[index][1][level], 6)
  assert.ok(
    Object.entries(result.slides).every(
      ([key, z]) =>
        Math.abs(z - (key.startsWith('Fixed') ? 0 : key.startsWith('SlideA') ? -0.751 : 0.751)) < 1e-5,
    ),
  )
  for (let i = 1; i < 3; i++) assert.ok(result.stats[i].triangles / result.stats[i - 1].triangles < 0.4)
} finally {
  await browser.close()
}
