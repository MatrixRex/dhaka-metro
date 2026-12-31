import { line6 } from './route.ts'
import { Sim } from './sim.ts'

/** Drives to the next marker: P4 to limit - 3, coast, then B5 into the station. */
export function referenceDriver(s: Sim) {
  let stopping = false
  return () => {
    if (stopping && !s.speed && !s.berthed) stopping = false
    if (!stopping && s.distance <= s.brakingDistance) stopping = true
    if (stopping) return s.setNotch(-5)
    // m/s allowed now, so that the tail has cleared the last curve and the next one needs only B4.
    let cap = Infinity
    for (let d = -120; d <= 400; d += 10)
      cap = Math.min(cap, Math.hypot((line6.limitAt(s.position + d) - 3) / 3.6, Math.sqrt(Math.max(0, d - 30))))
    const v = s.speed / 3.6
    if (v > cap + 0.3) s.setNotch(-4)
    else if (v >= cap || s.notch < 0) s.setNotch(0)
    else if (v < cap - 1.4) s.setNotch(4)
  }
}

/** Target seconds for each leg, indexed by arrival station: the reference run plus a margin. */
export function legTargets(from: number, to: number) {
  const s = new Sim(from, to)
  s.assisted = false
  const targets: number[] = new Array(to + 1).fill(0)
  const dt = 1 / 30
  for (let leg = from + 1; leg <= to; leg++) {
    const drive = referenceDriver(s)
    let time = 0
    while (!s.berthed) {
      drive()
      s.step(dt)
      time += dt
      if (time > 900) throw new Error('Reference driver missed station ' + leg)
    }
    targets[leg] = Math.ceil(time * 1.1 + 2)
    s.toggleDoors()
    s.step(15)
    s.toggleDoors()
    s.step(2.5)
  }
  return targets
}
