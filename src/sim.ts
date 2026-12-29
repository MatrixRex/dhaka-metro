import { line6 } from './route.ts'

/** Southbound, with chainages in metres along the track. */
export const stations = line6.stations

// The doors beep before they move: seconds of that, then of sliding. The door sounds are built to
// the same timing (tools/audio/doors.py).
const OPEN_WAIT = 1.3
const OPEN_TIME = 3.7
const CLOSE_WAIT = 0.9
const CLOSE_TIME = 1.5
export const DOOR_TIMING = { openWait: OPEN_WAIT, openTime: OPEN_TIME, closeWait: CLOSE_WAIT, closeTime: CLOSE_TIME }
/** Seconds the doors stay fully open before they may be closed. */
export const DWELL_TIME = 9
const STOP_TOLERANCE = 6
const TRAIN_LENGTH = 120
const BRAKE_STEP = 0.15 // m/s² per service brake notch
const JERK = 0.8
const ROLLING = 0.017
const DRAG = 0.00011

function approach(value: number, target: number, delta: number) {
  if (Math.abs(target - value) <= delta + 1e-10) return target
  return value + Math.max(-delta, Math.min(delta, target - value))
}

export class Sim {
  from: number
  to: number
  position: number
  speed = 0 // km/h, always positive while moving in either direction
  notch = 0
  reverser = 1
  doors = 0
  dwell = 0
  doorWait = 0
  next: number
  complete = false
  assisted = true
  message = ''

  private effort = 0 // signed motor/brake acceleration before resistance
  openRequested = false
  private messageTime = 0
  private speedProtection = false

  constructor(from = 0, to = stations.length - 1) {
    this.from = from
    this.to = to
    this.position = stations[from].at
    this.next = from + 1
  }

  // A curve's limit holds until the tail of the train has cleared it.
  get limit() {
    if (this.reverser < 0) return 15
    return Math.min(line6.limitAt(this.position - TRAIN_LENGTH), line6.limitAt(this.position))
  }
  /** The next different limit ahead of a train running forward. */
  get upcoming() {
    if (this.reverser < 0) return undefined
    const limit = this.limit
    const changes = line6.limits
      .flatMap(([at]) => [at, at + TRAIN_LENGTH])
      .filter((at) => at > this.position)
      .sort((a, b) => a - b)
    for (const at of changes) {
      const next = Math.min(line6.limitAt(at + 0.1 - TRAIN_LENGTH), line6.limitAt(at + 0.1))
      if (next !== limit) return { limit: next, distance: at - this.position }
    }
  }
  get overspeed() {
    return this.speed > this.limit
  }
  /** Protection can remain active after speed drops below the limit. */
  get atpBraking() {
    return this.speedProtection
  }
  get distance() {
    return stations[this.next].at - this.position
  }
  get berthed() {
    return this.speed === 0 && Math.abs(this.distance) <= STOP_TOLERANCE
  }
  get brakingDistance() {
    // Prediction for switching to B5 now. Integrate the jerk-limited transition
    // first, then solve for distance under constant braking and quadratic drag.
    const v = this.speed / 3.6
    if (!v) return 0
    const brake = 5 * BRAKE_STEP
    const change = -brake - this.effort
    const j = Math.sign(change) * JERK
    const a = this.effort - ROLLING - DRAG * v * v
    let t = Math.abs(change) / JERK
    if (v + a * t + (j * t * t) / 2 < 0) {
      t = (2 * v) / (Math.sqrt(a * a - 2 * j * v) - a)
    }
    const ramp = v * t + (a * t * t) / 2 + (j * t ** 3) / 6
    const after = v + a * t + (j * t * t) / 2
    return ramp + Math.log1p((DRAG * after * after) / (brake + ROLLING)) / (2 * DRAG)
  }

  reset() {
    Object.assign(this, new Sim(this.from, this.to))
  }

  private alert(text: string, seconds = 2.5) {
    this.message = text
    this.messageTime = seconds
  }

  setNotch(value: number) {
    if (this.complete || !Number.isFinite(value)) return
    value = Math.min(4, Math.max(-8, Math.round(value)))
    if (value > 0) {
      if (this.openRequested || this.doors > 0) return this.alert('Close doors before departing')
      if (!this.reverser) return this.alert('Select a direction first')
      if (this.speedProtection) return this.alert('Automatic braking active')
    }
    this.notch = value
  }

  setReverser(value: number) {
    if (this.complete || ![-1, 0, 1].includes(value) || this.reverser === value) return
    if (this.speed > 0) return this.alert('Stop before changing direction')
    if (this.notch > 0) return this.alert('Cut power first')
    if (this.openRequested || this.doors > 0) return this.alert('Close doors first')
    this.reverser = value
    this.effort = 0
    this.alert(['Reverse selected', 'Neutral selected', 'Forward selected'][value + 1])
  }

  toggleDoors() {
    if (this.complete) return
    if (this.speed > 0) return this.alert('Stop before opening doors')
    if (!this.berthed) return this.alert('Stop within 6 m of the marker')
    if (this.notch > 0) return this.alert('Cut power first')
    if (this.openRequested) {
      if (this.doors < 1) return this.alert('Doors opening')
      if (this.dwell > 0) return this.alert('Passengers boarding', 1)
      this.openRequested = false
      this.doorWait = CLOSE_WAIT
      this.alert('Doors closing', CLOSE_WAIT + CLOSE_TIME)
    } else {
      this.openRequested = true
      this.dwell = DWELL_TIME
      this.doorWait = OPEN_WAIT
      this.alert('Doors opening', OPEN_WAIT + OPEN_TIME)
    }
  }

  step(dt: number) {
    if (!Number.isFinite(dt) || dt <= 0) return
    // Short steps keep braking and door timing consistent across frame rates.
    const count = Math.ceil(dt * 60)
    for (let i = 0; i < count; i++) this.advance(dt / count)
  }

  private advance(dt: number) {
    this.messageTime -= dt
    if (this.messageTime <= 0) this.message = ''
    if (this.complete) return

    if (this.openRequested || this.doors > 0) {
      if (this.doors === 1 && this.dwell > 0) {
        this.dwell = approach(this.dwell, 0, dt)
        if (!this.dwell) this.alert('Boarding complete · Close doors')
      }
      if (this.doorWait > 0) {
        this.doorWait = approach(this.doorWait, 0, dt)
        return
      }
      this.doors = approach(this.doors, this.openRequested ? 1 : 0, dt / (this.openRequested ? OPEN_TIME : CLOSE_TIME))
      if (this.doors === 0) {
        if (this.next === this.to) {
          this.complete = true
          this.message = ''
        } else {
          this.next++
          this.alert(this.reverser === 1 ? 'Doors locked · Ready to depart' : 'Select forward to depart')
        }
      }
      return
    }

    const wasOver = this.overspeed
    const previousDistance = this.distance
    const v = this.speed / 3.6
    const resistance = ROLLING + DRAG * v * v
    // Constant tractive force below 40 km/h, then limited by available motor power.
    const power = (Math.min(0.99, 11 / Math.max(1, v)) * this.notch) / 4
    const brake = this.notch === -8 ? -1.4 : this.notch * BRAKE_STEP
    let target = this.notch > 0 ? power : brake
    // A small service-brake trim aligns the sliding doors when the driver
    // applies B5 inside the approach window. It never applies traction.
    const remaining = this.reverser * previousDistance
    if (
      this.assisted &&
      this.notch === -5 &&
      v > 0 &&
      remaining > 0.02 &&
      remaining < 60 &&
      Math.abs(remaining - this.brakingDistance) <= STOP_TOLERANCE
    ) {
      target = Math.min(-0.47, Math.max(-1.05, resistance - (v * v) / (2 * remaining)))
    }
    if (this.speedProtection) target = Math.min(target, -0.9)
    const jerk = this.notch === -8 ? 3.5 : JERK
    this.effort = approach(this.effort, target, jerk * dt)
    const newV = Math.max(0, v + (this.effort - resistance) * dt)
    this.position += this.reverser * (v + newV) * 0.5 * dt
    this.speed = newV * 3.6
    if (!newV && target <= 0) this.effort = 0

    if (this.speed > this.limit + 5 && !this.speedProtection) {
      this.speedProtection = true
      this.notch = Math.min(this.notch, 0)
      this.alert('Overspeed · Automatic braking')
    } else if (this.speedProtection && this.speed < this.limit - 2) {
      this.speedProtection = false
    } else if (this.overspeed && !wasOver) {
      this.alert('Speed limit exceeded · Brake')
    }
    if (previousDistance >= -STOP_TOLERANCE && this.distance < -STOP_TOLERANCE) {
      this.alert('Stop and reverse to the marker', 5)
    }
    const end = stations[this.to].at + 250
    if (this.position > end || this.position < 0) {
      this.position = Math.max(0, Math.min(end, this.position))
      this.speed = this.notch = this.effort = 0
      this.speedProtection = false
      this.alert(this.position ? 'End of track · Select reverse' : 'End of track · Select forward', 5)
    }
  }
}
