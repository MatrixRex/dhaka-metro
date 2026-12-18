// The real lights: a headlight on each train and a few in the station hall around the camera.
// The set is made once, at load, and only intensities change after that: a light added,
// hidden or given a shadow would make every lit shader compile again.
// See Docs/Features/lighting/NOTES.md.
import * as T from 'three'
import { bend } from './guideway'
import { night } from './nightlight'
import { emptyMap } from './shadows'
import { stations } from './sim'

export type LightLevel = { head: number; station: number; headShadow: boolean; stationShadows: number }
const balanced: LightLevel = { head: 2, station: 4, headShadow: false, stationShadows: 2 }
export const lightLevels: Record<string, LightLevel> = {
  Low: { head: 1, station: 0, headShadow: false, stationShadows: 0 },
  Balanced: balanced,
  Auto: balanced,
  High: { head: 2, station: 6, headShadow: true, stationShadows: 2 },
}

/** Candelas. The headlight burns all day and counts for more as it gets dark. */
const HEAD_DAY = 700,
  HEAD_NIGHT = 1700,
  STATION = 95
/** Seconds a station light takes to go out, or to come up again in its new place. */
const FADE = 0.4

/**
 * Where a real light may hang in the hall of the station at chainage `at`: along both
 * platforms, under the fittings. In the straight-line layout (x across the line,
 * z = -chainage), aiming down and a little towards the train. This is all that knows the
 * station's shape; remap it when the stations change.
 */
export function stationLightSpots(at: number) {
  const centre = 60 - at
  return [-1, 1].flatMap((side) =>
    Array.from({ length: 10 }, (_, k) => ({
      side,
      x: 2.15 + side * 6.3,
      y: 5.2,
      z: centre + (k - 4.5) * 12.5,
      aim: { x: 2.15 + side * 4.9, y: 1.1 },
    })),
  )
}

export type LightView = {
  camera: T.PerspectiveCamera
  /** Where render space sits in the surveyed world. */
  origin: T.Vector3
  /** Chainage of the front of the driven train, and its leading car in render space. */
  position: number
  car: T.Matrix4
  /** The northbound train, while there is one: its leading car and the chainage of its front. */
  other?: { car: T.Matrix4; position: number }
  /** How far the lamps are up, from 0 by day to 1 at night. */
  lamps: number
}

type Spot = { x: number; y: number; z: number; aimX: number; aimZ: number; aimY: number; s: number; key: string; side: number }

export function createLights(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  world: T.Object3D,
  quality: string,
) {
  const built = lightLevels[quality] ?? balanced
  /** What the current setting asks for; never more than was built. */
  let allowed = built

  // three r182 hands the shadow maps texture units twice when it refreshes a material's lights, so
  // with four spot shadows the ground materials reach unit 18 and it warns every frame against the
  // per-shader count (16). The shader samples only 12; unit numbers run up to the combined limit.
  const gl = renderer.getContext()
  renderer.capabilities.maxTextures = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)

  function spot(colour: number, angle: number, penumbra: number, distance: number, map: number, kind: string) {
    const light = new T.SpotLight(colour, 0, distance, angle, penumbra, 2)
    // The reflection probes look through layer 7 and must count the same lights.
    light.layers.enable(7)
    scene.add(light, light.target)
    if (map) {
      light.castShadow = true
      const shadow = light.shadow
      shadow.autoUpdate = false
      shadow.mapSize.setScalar(map)
      shadow.map = emptyMap(renderer, map)
      shadow.camera.near = 0.6
      // Trains cast as their boxes, and vehicles and trees not at all (casters.ts).
      Object.assign(shadow.camera.userData, { texel: 1, reach: 0, spot: kind })
      shadow.radius = 2
      shadow.bias = kind === 'head' ? -0.0002 : -0.0008
      shadow.normalBias = kind === 'head' ? 0.06 : 0.03
      shadow.needsUpdate = true
    }
    return light
  }
  const heads = Array.from({ length: built.head }, (_, i) => {
    const light = spot(0xfff0d6, T.MathUtils.degToRad(20), 0.5, 120, built.headShadow ? 1024 : 0, 'head')
    light.name = i ? 'Headlight, northbound' : 'Headlight'
    return light
  })
  // Slots take the two platforms in turn, and the first ones hold the shadows.
  const slots = Array.from({ length: built.station }, (_, i) => {
    const light = spot(
      0xffedd0,
      T.MathUtils.degToRad(60),
      0.65,
      14,
      i < built.stationShadows ? 1024 : 0,
      'station',
    )
    light.name = 'Station light ' + i
    return { light, side: i % 2 ? 1 : -1, at: undefined as Spot | undefined, level: 0, stale: true }
  })

  // ---------------------------------------------------------------- shadow passes
  // Spot maps are drawn one at a time, with everything that has no business in them hidden.
  const map = renderer.shadowMap,
    draw = map.render
  map.render = function (...args: Parameters<typeof draw>) {
    const [lights, inScene, camera] = args
    const spots = lights.filter((l) => (l as T.SpotLight).isSpotLight)
    if (!spots.length) return draw.apply(map, args)
    draw.call(map, lights.filter((l) => !(l as T.SpotLight).isSpotLight), inScene, camera)
    if (!map.autoUpdate) return
    for (const light of spots) {
      const shadow = (light as T.SpotLight).shadow
      if (!shadow.needsUpdate) continue
      const hidden = [...scene.children, ...world.children].filter((o) => o.userData.noSpot && o.visible)
      // Passengers and fittings cast only into the station's own lights.
      const extra =
        shadow.camera.userData.spot === 'station'
          ? world.children.flatMap((o) => (o.userData.station ? o.children.filter((c) => c.userData.spotCaster) : []))
          : []
      for (const o of hidden) o.visible = false
      for (const o of extra) o.castShadow = true
      try {
        draw.call(map, [light], inScene, camera)
      } finally {
        for (const o of hidden) o.visible = true
        for (const o of extra) o.castShadow = false
      }
    }
  }

  // ---------------------------------------------------------------- headlights
  const was = [new T.Matrix4(), new T.Matrix4()]
  let stale = true

  // ---------------------------------------------------------------- station lights
  const halls = stations.map(({ at }) => {
    const centre = bend(2.15, 60 - at)
    return { at, x: centre.x, z: centre.z, spots: undefined as Spot[] | undefined }
  })
  function spotsOf(hall: (typeof halls)[number]) {
    return (hall.spots ??= stationLightSpots(hall.at).map((s, i) => {
      const here = bend(s.x, s.z),
        aim = bend(s.aim.x, s.z)
      return {
        x: here.x,
        y: s.y,
        z: here.z,
        aimX: aim.x,
        aimY: s.aim.y,
        aimZ: aim.z,
        s: -s.z,
        key: hall.at + ':' + i,
        side: s.side,
      }
    }))
  }
  const eye = new T.Vector3(),
    focus = new T.Vector3(),
    forward = new T.Vector3()
  let busy = false,
    previous = NaN,
    previousOther = NaN

  /** The places the lights should be: nearest to what the camera looks at, per platform. */
  function wanted(view: LightView) {
    eye.copy(view.camera.position).add(view.origin)
    forward.set(0, 0, -1).applyQuaternion(view.camera.quaternion).setY(0).normalize()
    focus.copy(eye).addScaledVector(forward, 10)
    let best = halls[0],
      gap = Infinity
    for (const hall of halls) {
      const d = Math.hypot(hall.x - eye.x, hall.z - eye.z)
      if (d < gap) {
        gap = d
        best = hall
      }
    }
    if (gap > 230) return []
    const held = new Set(slots.map((s) => s.at?.key))
    // A light already there counts as nearer, so that two places do not trade it back and forth.
    const near = (s: Spot) => Math.hypot(s.x - focus.x, s.z - focus.z) - (held.has(s.key) ? 4 : 0)
    return [-1, 1].flatMap((side) =>
      spotsOf(best)
        .filter((s) => s.side === side)
        .sort((a, b) => near(a) - near(b))
        .slice(0, slots.filter((s, i) => s.side === side && i < allowed.station).length),
    )
  }

  function placeSlots(view: LightView, dt: number) {
    const want = wanted(view)
    const keys = new Set(want.map((s) => s.key))
    const dark = view.lamps <= 0.001
    // Nothing to fade while the lights are off, or for a still frame.
    const snap = !(dt > 0) || dark
    const moved = view.position !== previous,
      other = view.other?.position ?? NaN,
      otherMoved = !Object.is(other, previousOther)
    busy = false
    slots.forEach((slot, i) => {
      const keep = slot.at && keys.has(slot.at.key)
      if (!keep && (slot.level <= 0 || snap)) {
        const free = want.find((s) => s.side === slot.side && !slots.some((o) => o.at?.key === s.key))
        if (free && i < allowed.station) {
          slot.at = free
          slot.level = 0
          slot.stale = true
        } else slot.level = 0
      }
      const target = slot.at && keys.has(slot.at.key) && i < allowed.station ? 1 : 0
      slot.level = snap ? target : T.MathUtils.clamp(slot.level + (target ? dt : -dt) / FADE, 0, 1)
      if (slot.level !== target || (!target && want.length > 0 && i < allowed.station && !dark)) busy = true
      const at = slot.at
      const light = slot.light
      light.intensity = at ? STATION * slot.level * view.lamps : 0
      const lit = night.uStationLit.value[i]
      if (!at) return void lit.set(0, 0, 0, 0)
      light.position.set(at.x - view.origin.x, at.y, at.z - view.origin.z)
      light.target.position.set(at.aimX - view.origin.x, at.aimY, at.aimZ - view.origin.z)
      lit.set(light.position.x, at.y, light.position.z, slot.level)
      if (!light.castShadow) return
      // A train beside the light casts into its map, and must be redrawn as it moves.
      const beside = (front: number, behind: boolean) =>
        behind ? at.s > front - 15 && at.s < front + 135 : at.s > front - 135 && at.s < front + 15
      if (moved && (beside(view.position, false) || beside(previous, false))) slot.stale = true
      if (otherMoved && (beside(other, true) || beside(previousOther, true))) slot.stale = true
      if (slot.stale && light.intensity > 0) {
        light.shadow.needsUpdate = true
        slot.stale = false
      }
    })
    previousOther = other
  }

  function update(view: LightView, dt: number) {
    const cars = [view.car, view.other?.car]
    const changed = stale || cars.some((car, i) => !!car && !car.equals(was[i]))
    cars.forEach((car, i) => car && was[i].copy(car))
    heads.forEach((light, i) => {
      const car = cars[i]
      light.intensity = car && i < allowed.head ? T.MathUtils.lerp(HEAD_DAY, HEAD_NIGHT, view.lamps) : 0
      if (!car) return
      // Just ahead of the nose, between the lamps, tipped to reach the rails some way out.
      light.position.set(0, 1.55, -0.35).applyMatrix4(car)
      light.target.position.set(0, 0.2, -36).applyMatrix4(car)
      if (light.castShadow && changed && light.intensity > 0) light.shadow.needsUpdate = true
    })
    if (stale) for (const slot of slots) slot.stale = true
    stale = false
    placeSlots(view, dt)
    previous = view.position
  }

  return {
    update,
    /** The scenery or the drawing origin has changed: every shadow map is out of date. */
    invalidate: () => void (stale = true),
    /** A lower setting puts lights out at once; a higher one takes effect at the next load. */
    setQuality(q: string) {
      const next = lightLevels[q] ?? balanced
      allowed = {
        ...built,
        head: Math.min(next.head, built.head),
        station: Math.min(next.station, built.station),
      }
      stale = true
    },
    /** Lights are still on their way, so a parked game has to go on drawing. */
    get busy() {
      return busy
    },
  }
}
export type Lights = ReturnType<typeof createLights>
