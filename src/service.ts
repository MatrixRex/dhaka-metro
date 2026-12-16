import type { Sim } from './sim.ts'

export type Result = {
  stop: number
  offset: number
  delta: number
  accuracy: number
  timing: number
  comfort: number
  total: number
}

export class Service {
  results: Result[] = []
  elapsed = 0
  leg: number
  targets: number[]
  private penalty = 0
  private emergency = false
  private missed = false
  private arrival: number | null = null
  /** Targets are seconds per leg, indexed by the arrival station. */
  constructor(targets: number[], from = 0) {
    this.targets = targets
    this.leg = from + 1
  }
  get due() {
    return this.targets[this.leg] - this.elapsed
  }
  get score() {
    return this.results.reduce((sum, r) => sum + r.total, 0)
  }

  step(s: Sim, dt: number) {
    if (s.complete) return
    if (s.next !== this.leg) {
      this.leg = s.next
      this.elapsed = 0
      this.penalty = 0
      this.emergency = this.missed = false
      this.arrival = null
    }
    if (!s.berthed) this.arrival = null
    if (this.arrival === null && s.berthed) this.arrival = this.elapsed
    if (s.speed > 0) {
      // Time-based deductions keep scoring consistent across display refresh rates.
      if (s.overspeed) this.penalty += dt * 2
      if (s.notch === -8 && !this.emergency) this.penalty += 12
      if (s.notch === -7) this.penalty += dt * 1.25
      if (s.notch === -6) this.penalty += dt * 0.4
      this.emergency = s.notch === -8
    }
    if (s.distance < -6) this.missed = true
    if (s.doors > 0 && this.results.at(-1)?.stop !== this.leg) {
      const delta = (this.arrival ?? this.elapsed) - this.targets[this.leg]
      const accuracy = Math.max(0, Math.round(40 - 7 * Math.abs(s.distance)) - (this.missed ? 15 : 0))
      const timing = Math.max(0, 35 - Math.ceil(Math.max(0, Math.abs(delta) - 3) * 2))
      const comfort = Math.max(0, 25 - Math.round(this.penalty))
      this.results.push({
        stop: this.leg,
        offset: s.distance,
        delta,
        accuracy,
        timing,
        comfort,
        total: accuracy + timing + comfort,
      })
    }
    this.elapsed += dt
  }
}
