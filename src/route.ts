// The surveyed line: s is chainage in metres from Uttara North, x east, z south.
import { data } from './route/line6.data.ts'

export type Station = { en: string; bn: string; at: number; side: number }
export type Frame = { x: number; z: number; dirX: number; dirZ: number; heading: number }

export class Route {
  readonly stations: Station[] = data.stations
  readonly limits = data.limits
  readonly step = data.step
  readonly start = data.start
  /** Chainage of the last sample, past the end of the passenger line. */
  readonly length: number
  private xz: Float32Array

  constructor() {
    this.xz = new Float32Array(Uint8Array.from(atob(data.xz), (c) => c.charCodeAt(0)).buffer)
    this.length = data.start + (this.xz.length / 2 - 1) * data.step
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

  limitAt(s: number) {
    const segment = this.limits.find((l) => s < l[1]) ?? this.limits[this.limits.length - 1]
    return segment[2]
  }

  /** The next change of limit beyond s. */
  nextLimit(s: number) {
    const i = this.limits.findIndex((l) => l[0] > s)
    return i < 0 ? undefined : { at: this.limits[i][0], limit: this.limits[i][2] }
  }
}

export const line6 = new Route()
