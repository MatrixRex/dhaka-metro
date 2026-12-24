// How far along a road a drag bends it, kept between sessions.
import { REACH } from '../../../src/worldmap/roadedit.ts'

const KEY = 'dhaka-studio.worldmap-reach.v1'

function load(): number {
  try {
    const v = Number(localStorage.getItem(KEY) ?? REACH.value)
    return v >= REACH.min && v <= REACH.max ? v : REACH.value
  } catch {
    return REACH.value
  }
}

const CURVE_KEY = 'dhaka-studio.worldmap-curve.v1'
function loadCurve(): boolean {
  try {
    return localStorage.getItem(CURVE_KEY) !== 'false'
  } catch {
    return true
  }
}

/** reach: how far along a road a drag works; curve: it lays that stretch anew as a smooth curve, else it shifts the points there. */
export const roadSettings = { reach: load(), curve: loadCurve() }

export function saveReach() {
  try {
    localStorage.setItem(KEY, String(roadSettings.reach))
    localStorage.setItem(CURVE_KEY, String(roadSettings.curve))
  } catch {
    // Not essential.
  }
}
