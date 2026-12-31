// The surveyed line: s is chainage in metres from Uttara North, x east, z south.
import { signOf } from './keep.ts'
import type { RoofEdge, RoofType, StationModel } from './stationgen/types.ts'
import type { MetroEntrance, MetroStation } from './worldmap/types.ts'
import { data } from './route/line6.data.ts'

/** A stop: `at` is the stop mark's chainage, the rest how its station is built. */
export type Station = { en: string; bn: string; at: number; side: number; length: number; roof: RoofType; edge: RoofEdge; lifts: number; entrances?: MetroEntrance[]; model?: StationModel; kind?: 'island'; split?: MetroStation['split'] }
export type Frame = { x: number; z: number; dirX: number; dirZ: number; heading: number }
/** The line as line6.data.ts has it. */
export type RouteData = { step: number; start: number; xz: string; y?: string; stations: Station[]; limits: [number, number, number][]; limitsNorth?: [number, number, number][] }

const baked = data as unknown as RouteData

export class Route {
  // Copies: set() changes them in place, for those who hold on to them.
  readonly stations: Station[] = baked.stations.map((s) => ({ ...s }))
  readonly limits: [number, number, number][] = [...baked.limits]
  /** The northbound track's own, where islands make them differ; empty: `limits`. */
  readonly limitsNorth: [number, number, number][] = [...(baked.limitsNorth ?? [])]
  step: number = baked.step
  start: number = baked.start
  /** Chainage of the last sample, past the end of the passenger line. */
  length = 0
  private xz!: Float32Array
  /** Rail level at each sample, from the usual one; absent: level throughout. */
  private y?: Float32Array
  private raw = ''
  private rawY?: string
  private signed = ''
  private listeners: (() => void)[] = []

  constructor() {
    this.read(baked)
  }

  private read(from: RouteData) {
    this.raw = from.xz
    this.signed = ''
    const floats = (text: string) => new Float32Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer)
    this.xz = floats(from.xz)
    this.rawY = from.y
    this.y = from.y === undefined ? undefined : floats(from.y)
    this.step = from.step
    this.start = from.start
    this.length = from.start + (this.xz.length / 2 - 1) * from.step
  }

  /** Replaces the line while the program runs (the Studio, when the map's line is edited). */
  set(next: RouteData): boolean {
    if (next.xz === this.raw && next.y === this.rawY && JSON.stringify([next.stations, next.limits, next.limitsNorth ?? []]) === JSON.stringify([this.stations, this.limits, this.limitsNorth])) return false
    this.read(next)
    this.stations.splice(0, this.stations.length, ...next.stations.map((s) => ({ ...s })))
    this.limits.splice(0, this.limits.length, ...next.limits)
    this.limitsNorth.splice(0, this.limitsNorth.length, ...(next.limitsNorth ?? []))
    for (const fn of this.listeners) fn()
    return true
  }

  /** The present line, to set it elsewhere (a worker). */
  data(): RouteData {
    return { step: this.step, start: this.start, xz: this.raw, ...(this.rawY !== undefined && { y: this.rawY }), stations: this.stations.map((s) => ({ ...s })), limits: [...this.limits], ...(this.limitsNorth.length && { limitsNorth: [...this.limitsNorth] }) }
  }

  /** A short text that is another for another line. */
  sign() {
    return (this.signed ||= signOf(this.xz, this.y, this.stations, this.limits, this.limitsNorth))
  }

  /** For what is worked out from the line once and kept. */
  onChange(fn: () => void) {
    this.listeners.push(fn)
  }

  /** Position and heading at s. Right of travel is (-dirZ, dirX). */
  frame(s: number, out: Frame = { x: 0, z: 0, dirX: 0, dirZ: 0, heading: 0 }) {
    const last = this.xz.length / 2 - 1
    const u = (s - this.start) / this.step
    const i = Math.max(0, Math.min(last - 1, Math.floor(u)))
    // Past either end of the survey the track carries straight on.
    const f = u - i
    const dx = this.xz[i * 2 + 2] - this.xz[i * 2],
      dz = this.xz[i * 2 + 3] - this.xz[i * 2 + 1]
    const d = Math.hypot(dx, dz)
    out.x = this.xz[i * 2] + dx * f
    out.z = this.xz[i * 2 + 1] + dz * f
    out.dirX = dx / d
    out.dirZ = dz / d
    out.heading = Math.atan2(-out.dirX, -out.dirZ)
    return out
  }

  /** Whether the line leaves the usual rail level anywhere. */
  get graded() {
    return this.y !== undefined
  }

  /** Rail level at s, metres from the usual one (negative: lower, -14 is the ground); past an end, the end's. */
  grade(s: number) {
    if (!this.y) return 0
    const u = Math.max(0, Math.min(this.y.length - 1, (s - this.start) / this.step))
    const i = Math.max(0, Math.min(this.y.length - 2, Math.floor(u)))
    return this.y[i] + (this.y[i + 1] - this.y[i]) * (u - i)
  }

  limitAt(s: number, northbound = false) {
    const limits = northbound && this.limitsNorth.length ? this.limitsNorth : this.limits
    const segment = limits.find((l) => s < l[1]) ?? limits[limits.length - 1]
    return segment[2]
  }

  /** The next change of limit beyond s. */
  nextLimit(s: number) {
    const i = this.limits.findIndex((l) => l[0] > s)
    return i < 0 ? undefined : { at: this.limits[i][0], limit: this.limits[i][2] }
  }
}

export const line6 = new Route()
