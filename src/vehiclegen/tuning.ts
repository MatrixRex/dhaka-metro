// Eye-tuned numbers of the vehicle shader (params.json) as uniforms every vehicle material shares.
import * as T from 'three'
import defaults from './params.json' with { type: 'json' }
import { registerLiveHandler } from '../editor/live.ts'
import { acceptConfigHmr } from '../editor/store.ts'

export type VehicleParams = typeof defaults

export const tuning = {
  /** Strength of a mirror finish, the falloff towards matte, and the reflections face on and, added, at grazing angles. */
  glossLevel: { value: new T.Vector4() },
  /** Highlight exponent as a power of two for matte and for mirror finish, and the sun's strength. */
  glossSharp: { value: new T.Vector3() },
  /** Rust, chips and scrapes, repaint, dents: how much of each at full damage. */
  wearLevel: { value: new T.Vector4() },
  /** Dust and its spread between vehicles, then the spread of paint lightness and of saturation. */
  dustLevel: { value: new T.Vector4() },
  interiorTint: { value: new T.Color() },
  /** Strength, variation between vehicles, and the share of vehicles that light up at all. */
  interiorLight: { value: new T.Vector3() },
  signalColour: { value: new T.Color() },
  /** Where all turn signals are in their cycle, 0..1. Each vehicle adds its own phase. */
  blink: { value: 0 },
}
/** The CNG's own cabin light, in place of the bus's: one small bulb that most drivers leave off. */
export const cngInterior = { interiorTint: { value: new T.Color() }, interiorLight: { value: new T.Vector3() } }
/** The truck's own cabin light, in place of the bus's: a dim roof lamp that few drivers leave on. */
export const truckInterior = { interiorTint: { value: new T.Color() }, interiorLight: { value: new T.Vector3() } }
let rate = defaults.signal.rate

export function applyVehicleParams({ gloss, wear, interior, cngInterior: cng, truckInterior: truck, signal }: VehicleParams) {
  tuning.wearLevel.value.set(wear.rust, wear.chips, wear.repaint, wear.dents)
  tuning.dustLevel.value.set(wear.dust, wear.dustSpread, wear.fadeLightness, wear.fadeSaturation)
  tuning.glossLevel.value.set(gloss.strength, gloss.curve, gloss.facing, gloss.grazing)
  tuning.glossSharp.value.set(gloss.sharpMatte, gloss.sharpGloss, gloss.sun)
  tuning.interiorTint.value.set(interior.tint)
  tuning.interiorLight.value.set(interior.strength, interior.variation, interior.shareLit)
  cngInterior.interiorTint.value.set(cng.tint)
  cngInterior.interiorLight.value.set(cng.strength, interior.variation, cng.shareLit)
  truckInterior.interiorTint.value.set(truck.tint)
  truckInterior.interiorLight.value.set(truck.strength, interior.variation, truck.shareLit)
  tuning.signalColour.value.set(signal.color).multiplyScalar(signal.strength)
  rate = signal.rate
}
applyVehicleParams(defaults)
registerLiveHandler('vehicles', applyVehicleParams)
if (import.meta.hot) {
  import.meta.hot.accept('./params.json', (m) => m && acceptConfigHmr('vehicles', m))
}

/** Sets the turn signals by the clock, so that they keep time at any frame rate. */
export function setBlink(seconds = performance.now() / 1000) {
  tuning.blink.value = (seconds * rate) % 1
}
