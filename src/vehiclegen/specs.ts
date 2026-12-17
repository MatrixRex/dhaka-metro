// Dimensions (mm in SPEC.md, stored here in metres), wheels, palettes and wear classes
// for the nine Dhaka road-vehicle presets.
import type { VehicleSpec, VehicleType, Palette } from './types.ts'

export const COLORS = {
  rubber: '#202124',
  glass: '#18232B',
  metal: '#B2B5B3',
}

export const SPECS: Record<VehicleType, VehicleSpec> = {
  'city-bus': {
    type: 'city-bus',
    label: 'City bus',
    dims: { L: 10.5, W: 2.5, H: 3.18, wb: 5.33, F: 2.21, wheelD: 1.01, wheelW: 0.275, rimD: 0.5715 },
    frontWheel: 'heavy',
    rearWheel: 'heavy',
    dualRear: true,
    maxDamage: 1,
    defaultWeather: 0.62,
    palettes: [
      { body: '#087D79', stripe: '#E9DFC1', trim: '#D64529' },
      { body: '#193B67', stripe: '#5094BF', trim: '#F4BC26' },
    ],
  },
  sedan: {
    type: 'sedan',
    label: 'Sedan',
    dims: { L: 4.36, W: 1.695, H: 1.46, wb: 2.6, F: 0.895, wheelD: 0.61, wheelW: 0.175, rimD: 0.381 },
    frontWheel: 'alloy',
    rearWheel: 'alloy',
    dualRear: false,
    maxDamage: 0.32,
    defaultWeather: 0.22,
    palettes: [
      { body: '#ECEBE4', stripe: '#ECEBE4', trim: '#202328' },
      { body: '#AAB0B4', stripe: '#AAB0B4', trim: '#202328' },
      { body: '#45484C', stripe: '#45484C', trim: '#202328' },
      { body: '#191B20', stripe: '#191B20', trim: '#2E3238' },
    ],
  },
  microbus: {
    type: 'microbus',
    label: 'Microbus',
    dims: { L: 4.695, W: 1.695, H: 1.98, wb: 2.57, F: 1.05, wheelD: 0.693, wheelW: 0.195, rimD: 0.381 },
    frontWheel: 'steel',
    rearWheel: 'steel',
    dualRear: false,
    maxDamage: 0.34,
    defaultWeather: 0.3,
    palettes: [
      { body: '#F0F0E9', stripe: '#757F8D', trim: '#35383A' },
      { body: '#BBC1C4', stripe: '#757F8D', trim: '#35383A' },
      { body: '#303740', stripe: '#757F8D', trim: '#35383A' },
    ],
  },
  cng: {
    type: 'cng',
    label: 'CNG auto-rickshaw',
    dims: { L: 2.635, W: 1.3, H: 1.7, wb: 2.0, F: 0.32, wheelD: 0.457, wheelW: 0.1, rimD: 0.254 },
    frontWheel: 'steel',
    rearWheel: 'steel',
    dualRear: false,
    maxDamage: 0.55,
    defaultWeather: 0.42,
    palettes: [
      { body: '#06834B', stripe: '#151919', trim: '#F2D784' },
      { body: '#007344', stripe: '#151919', trim: '#F2D784' },
    ],
  },
  'cycle-rickshaw': {
    type: 'cycle-rickshaw',
    label: 'Cycle rickshaw',
    dims: { L: 2.5, W: 1.12, H: 1.83, wb: 1.61, F: 0.36, wheelD: 0.71, wheelW: 0.044, rimD: 0.69 },
    frontWheel: 'wire',
    rearWheel: 'wire',
    dualRear: false,
    maxDamage: 0.45,
    defaultWeather: 0.38,
    palettes: [
      { body: '#B12526', stripe: '#C6223E', trim: '#FFD349' },
      { body: '#146856', stripe: '#1465A1', trim: '#39AD83' },
    ],
  },
  'cycle-van': {
    type: 'cycle-van',
    label: 'Cycle van',
    dims: { L: 2.79, W: 1.21, H: 1.11, wb: 1.79, F: 0.36, wheelD: 0.71, wheelW: 0.044, rimD: 0.69 },
    frontWheel: 'wire',
    rearWheel: 'wire',
    dualRear: false,
    maxDamage: 0.6,
    defaultWeather: 0.5,
    palettes: [
      { body: '#17564A', stripe: '#9A714A', trim: '#42484B' },
      { body: '#87382C', stripe: '#756047', trim: '#42484B' },
    ],
  },
  truck: {
    type: 'truck',
    label: 'Truck',
    dims: { L: 7.15, W: 2.28, H: 2.91, wb: 3.8, F: 1.27, wheelD: 0.91, wheelW: 0.235, rimD: 0.508 },
    frontWheel: 'heavy',
    rearWheel: 'heavy',
    dualRear: true,
    maxDamage: 1,
    defaultWeather: 0.7,
    palettes: [
      { body: '#EDAC21', stripe: '#1663A2', trim: '#F7E7BA' },
      { body: '#DD6926', stripe: '#207052', trim: '#F7E7BA' },
    ],
  },
  motorcycle: {
    type: 'motorcycle',
    label: 'Motorcycle',
    dims: { L: 2.02, W: 0.785, H: 1.08, wb: 1.285, F: 0.355, wheelD: 0.618, wheelW: 0.09, rimD: 0.4318 },
    frontWheel: 'moto',
    rearWheel: 'moto',
    dualRear: false,
    maxDamage: 0.35,
    defaultWeather: 0.25,
    palettes: [
      { body: '#A92324', stripe: '#CBCED1', trim: '#202328' },
      { body: '#244C89', stripe: '#CBCED1', trim: '#202328' },
      { body: '#202328', stripe: '#8E9399', trim: '#15171A' },
    ],
  },
  pickup: {
    type: 'pickup',
    label: 'Pickup',
    dims: { L: 5.26, W: 1.835, H: 1.81, wb: 3.085, F: 0.895, wheelD: 0.744, wheelW: 0.245, rimD: 0.4064 },
    frontWheel: 'steel',
    rearWheel: 'steel',
    dualRear: false,
    maxDamage: 0.4,
    defaultWeather: 0.36,
    palettes: [
      { body: '#F0F0E8', stripe: '#B4BBC1', trim: '#393C40' },
      { body: '#B4BBC1', stripe: '#B4BBC1', trim: '#393C40' },
      { body: '#285887', stripe: '#B4BBC1', trim: '#393C40' },
    ],
  },
}

/** derived axle geometry */
export function axles(spec: VehicleSpec) {
  const { L, wb, F, wheelD } = spec.dims
  const frontZ = L / 2 - F
  const rearZ = frontZ - wb
  return { frontZ, rearZ, wheelR: wheelD / 2 }
}

// ---- colour utilities -------------------------------------------------------
export function hexToLinear(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16) / 255
  const g = parseInt(h.slice(2, 4), 16) / 255
  const b = parseInt(h.slice(4, 6), 16) / 255
  const f = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  return [f(r), f(g), f(b)]
}

export function linearToCss(c: [number, number, number]) {
  const f = (v: number) => {
    const s = Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055))
    return Math.round(s * 255)
  }
  return `rgb(${f(c[0])},${f(c[1])},${f(c[2])})`
}

export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** pick palette + small per-instance tint jitter */
export function samplePalette(spec: VehicleSpec, seed: number): Palette {
  const rng = mulberry32(seed * 2654435761 + 17)
  const base = spec.palettes[Math.floor(rng() * spec.palettes.length) % spec.palettes.length]
  const jitter = (hex: string, amt: number) => {
    const c = hexToLinear(hex)
    const k = 1 + (rng() - 0.5) * amt
    const h = (rng() - 0.5) * amt * 0.25
    return linearToCss([Math.min(1, (c[0] + h) * k), Math.min(1, c[1] * k), Math.min(1, (c[2] - h) * k)])
  }
  // buses/trucks vary body / stripe / trim independently, pale roof comes from atlas
  const j = spec.type === 'city-bus' ? 0.22 : spec.type === 'truck' ? 0.16 : 0.1
  return {
    body: jitter(base.body, j),
    stripe: jitter(base.stripe, j),
    trim: jitter(base.trim, j),
  }
}
