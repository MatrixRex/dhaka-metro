// Trains that run themselves: the player's southbound train, and the service on the other track.
import { line6 } from './route.ts'
import type { Sim } from './sim.ts'
import { referenceDriver } from './timetable.ts'

/** Returns a function to call every frame, which works the controller and doors of `sim`. */
export function autopilot(sim: Sim) {
  let drive = referenceDriver(sim),
    leg = sim.next,
    asked = false
  return () => {
    if (sim.complete) return
    if (sim.next !== leg) {
      leg = sim.next
      drive = referenceDriver(sim)
      asked = false
    }
    // Doors open: wait for boarding, then close them.
    if (sim.doors > 0) {
      if (sim.openRequested && sim.doors === 1 && !sim.dwell) sim.toggleDoors()
      return
    }
    if (sim.berthed) {
      if (sim.notch > 0) return sim.setNotch(0)
      if (!asked) {
        asked = true
        sim.toggleDoors()
      }
      return
    }
    const past = -sim.distance
    // Ran past the marker: stop, back up to it, and select forward again.
    if (past > 6 || sim.reverser < 0) {
      if (sim.reverser >= 0) {
        if (sim.speed) return sim.setNotch(-5)
        sim.setNotch(0)
        return sim.setReverser(-1)
      }
      if (past > 2 && sim.brakingDistance < past - 1) return sim.setNotch(sim.speed < 8 ? 1 : 0)
      sim.setNotch(-5)
      if (!sim.speed && past <= 2) {
        sim.setReverser(1)
        drive = referenceDriver(sim)
      }
      return
    }
    if (sim.reverser !== 1) return sim.setReverser(1)
    drive()
  }
}

const ACCEL = 0.8,
  BRAKE = 0.75,
  DWELL = 20,
  STEP = 0.5,
  HEADWAY = 150

/** One northbound run from the last station to the first: chainage and doors every half second. */
function northboundRun() {
  const at: number[] = [],
    open: number[] = []
  // Northbound the front is the other end of the platform: a train's length short of the stop mark.
  const stops = line6.stations.map((s) => s.at - 120).reverse()
  let s = stops[0],
    v = 0
  const record = (doors: number) => {
    at.push(s)
    open.push(doors)
  }
  for (const stop of stops.slice(1)) {
    for (let t = 0; t < DWELL; t += STEP) record(t > 1 && t < DWELL - 3 ? 1 : 0)
    while (s > stop) {
      const cap = Math.min(line6.limitAt(s, true) / 3.6, Math.sqrt(2 * BRAKE * (s - stop)) + 0.4)
      v = Math.min(cap, v + ACCEL * STEP)
      s = Math.max(stop, s - v * STEP)
      record(0)
    }
    v = 0
  }
  for (let t = 0; t < DWELL; t += STEP) record(t > 1 && t < DWELL - 3 ? 1 : 0)
  return { at, open }
}

/** The northbound service: trains follow each other at a fixed headway, forever. */
export function northbound() {
  const run = northboundRun()
  const period = run.at.length * STEP
  const trains = Math.floor(period / HEADWAY)
  return {
    period,
    /** The train closest to `near` at this time. */
    nearest(time: number, near: number) {
      let best = { s: 0, doors: 0 },
        gap = Infinity
      for (let k = 0; k < trains; k++) {
        const phase = (time + (k * period) / trains) % period
        const i = Math.floor(phase / STEP),
          j = Math.min(run.at.length - 1, i + 1),
          f = phase / STEP - i
        const s = run.at[i] + (run.at[j] - run.at[i]) * f
        if (Math.abs(s - near) < gap) {
          gap = Math.abs(s - near)
          best = { s, doors: run.open[i] }
        }
      }
      return best
    },
  }
}
