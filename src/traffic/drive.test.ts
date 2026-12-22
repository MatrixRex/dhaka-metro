import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gameDrive, plan, stepSim, type DriveFrame } from './drive.ts'
import type { Focus, Link } from './types.ts'

function recorder() {
  const calls: { dt: number; t: number; focus: Focus }[] = []
  return { calls, step: (dt: number, t: number, focus: Focus) => void calls.push({ dt, t, focus }) }
}

const seen: unknown[][] = []
const sight = Object.assign((...args: unknown[]) => (seen.push(args), true), { ever: () => false })
const hidden = () => false
const frame: DriveFrame = { t: 56000.123, train: { x: 10, z: 20 }, at: 6900, camera: 4, radius: 500, hidden, sight }

test('the game drive is one step of the real time, as the game did before', () => {
  for (const dt of [0, 0.0133, 0.0166666, 0.05, 0.1]) {
    const drive = gameDrive()
    const planned = plan(dt, drive)
    assert.deepEqual(planned, { dt, steps: 1 })
    const sim = recorder()
    stepSim(sim, drive, planned, frame)
    assert.equal(sim.calls.length, 1)
    const [call] = sim.calls
    assert.equal(call.dt, dt)
    assert.equal(call.t, frame.t)
    assert.deepEqual([call.focus.x, call.focus.z, call.focus.radius], [10, 20, 500])
    assert.equal(call.focus.hidden, hidden)
    const link = {} as Link
    seen.length = 0
    call.focus.sees!(link)
    assert.deepEqual(seen, [[link, 6900, 4]])
  }
})

test('without sight every road is seen', () => {
  const sim = recorder()
  stepSim(sim, gameDrive(), { dt: 0.01, steps: 1 }, { ...frame, sight: undefined })
  assert.equal(sim.calls[0].focus.sees, undefined)
})

test('paused runs the single step once, then nothing', () => {
  const drive = { ...gameDrive(), paused: true, stepOnce: 0.1 }
  assert.deepEqual(plan(0.016, drive), { dt: 0.1, steps: 2 })
  assert.equal(drive.stepOnce, 0)
  assert.deepEqual(plan(0.016, drive), { dt: 0, steps: 0 })
  const sim = recorder()
  stepSim(sim, drive, { dt: 0, steps: 0 }, frame)
  assert.equal(sim.calls.length, 0)
})

test('a time scale is sub-stepped, at most twelve times', () => {
  assert.deepEqual(plan(0.1, { ...gameDrive(), scale: 4 }), { dt: 0.4, steps: 8 })
  assert.equal(plan(0.1, { ...gameDrive(), scale: 8 }).steps, 12)
  assert.equal(plan(0.01, { ...gameDrive(), scale: 0.25 }).steps, 1)
  const sim = recorder()
  stepSim(sim, gameDrive(), { dt: 0.4, steps: 8 }, frame)
  assert.equal(sim.calls.length, 8)
  assert.ok(Math.abs(sim.calls.reduce((a, c) => a + c.dt, 0) - 0.4) < 1e-12)
  assert.equal(sim.calls[7].t, frame.t)
  assert.ok(Math.abs(sim.calls[0].t - (frame.t - 0.35)) < 1e-9)
})

test('the focus and the roads can be overridden', () => {
  const sim = recorder()
  stepSim(sim, { ...gameDrive(), focusAt: () => ({ x: -5, z: 7 }), sees: 'ever' }, { dt: 0.02, steps: 1 }, frame)
  stepSim(sim, { ...gameDrive(), sees: 'all' }, { dt: 0.02, steps: 1 }, frame)
  assert.deepEqual([sim.calls[0].focus.x, sim.calls[0].focus.z], [-5, 7])
  assert.equal(sim.calls[0].focus.sees, sight.ever)
  assert.equal(sim.calls[1].focus.sees, undefined)
})
