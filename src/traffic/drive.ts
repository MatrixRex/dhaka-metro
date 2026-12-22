// How the traffic sim is driven. The game uses gameDrive(); the Studio's World 3D changes the
// values to pause, slow or speed up the sim, centre it elsewhere or give other roads traffic.
import type { Focus, Link, Sim } from './types.ts'

export type TrafficDrive = {
  paused: boolean
  scale: number
  /** Simulated seconds to run once while paused. */
  stepOnce: number
  /** Where the sim is centred; the train when null. */
  focusAt: (() => { x: number; z: number }) | null
  /** Which roads get traffic: those the train sees now, every road ever seen from the line, or all. */
  sees: 'game' | 'ever' | 'all'
}

export const gameDrive = (): TrafficDrive => ({ paused: false, scale: 1, stepOnce: 0, focusAt: null, sees: 'game' })

/** Small steps keep the follow-the-leader model stable at high time scales. */
const SUBSTEP = 0.05
const MAX_STEPS = 12

/** How much to simulate this frame, in how many steps. Takes the pending single step. */
export function plan(dtReal: number, drive: TrafficDrive): { dt: number; steps: number } {
  if (!drive.paused && drive.scale === 1) return { dt: dtReal, steps: 1 }
  let dt = dtReal * drive.scale
  if (drive.paused) {
    dt = drive.stepOnce
    drive.stepOnce = 0
    if (!dt) return { dt: 0, steps: 0 }
  }
  return { dt, steps: Math.max(1, Math.min(MAX_STEPS, Math.ceil(dt / SUBSTEP - 1e-9))) }
}

export type DriveFrame = {
  /** Sim time at the end of this frame, in seconds of the day. */
  t: number
  /** Where the train is, its chainage and how high its camera is over the rails. */
  train: { x: number; z: number }
  at: number
  camera: number
  radius: number
  hidden: Focus['hidden']
  sight?: ((link: Link, at: number, camera: number) => boolean) & { ever(link: Link): boolean }
}

/** Runs the planned steps and returns the point the sim was centred on. */
export function stepSim(sim: Pick<Sim, 'step'>, drive: TrafficDrive, planned: { dt: number; steps: number }, frame: DriveFrame) {
  const { t, train, at, camera, radius, hidden, sight } = frame
  const { x, z } = drive.focusAt?.() ?? train
  const sees =
    drive.sees === 'all' ? undefined : drive.sees === 'ever' ? sight?.ever : sight && ((link: Link) => sight(link, at, camera))
  const focus: Focus = { x, z, radius, sees, hidden }
  const { dt, steps } = planned
  for (let i = 1; i <= steps; i++)
    sim.step(dt / steps, i === steps ? t : (t - dt + (dt * i) / steps + 86400) % 86400, focus)
  return focus
}
