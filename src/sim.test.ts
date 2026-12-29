import assert from 'node:assert/strict'
import test from 'node:test'
import { Sim, stations } from './sim.ts'
import { legTargets, referenceDriver } from './timetable.ts'
import { Service } from './service.ts'

// Already running on the straight before Uttara Center.
function rolling() {
  const s = new Sim(0, 2)
  s.position = 620
  s.speed = 42
  return s
}

function driveUntil(s: Sim, predicate: () => boolean) {
  for (let frame = 0; frame < 180 * 30; frame++) {
    if (predicate()) return
    s.step(1 / 30)
  }
  assert.fail('Train did not reach the expected state within 180 seconds')
}

test('coasting, traction and stopping are independent of display refresh rate', () => {
  function run(fps: number) {
    const s = rolling()
    for (const notch of [0, 3, -5]) {
      const startSpeed = s.speed
      s.setNotch(notch)
      for (let i = 0; i < 7 * fps; i++) s.step(1 / fps)
      assert.ok(notch > 0 ? s.speed > startSpeed : s.speed < startSpeed)
    }
    return s
  }
  const slow = run(20)
  const fast = run(144)
  assert.ok(Math.abs(slow.position - fast.position) < 0.5)
  assert.ok(Math.abs(slow.speed - fast.speed) < 0.1)
})

test('moving train stays locked in direction with doors closed, emergency stops sooner', () => {
  const emergency = rolling()
  emergency.setReverser(-1)
  emergency.toggleDoors()
  emergency.step(1)
  assert.equal(emergency.reverser, 1)
  assert.equal(emergency.doors, 0)
  const service = rolling()
  service.step(1)
  emergency.setNotch(-8)
  service.setNotch(-7)
  emergency.step(20)
  service.step(20)
  assert.equal(emergency.speed, 0)
  assert.equal(service.speed, 0)
  assert.ok(emergency.position < service.position)
  emergency.toggleDoors()
  emergency.setReverser(0)
  emergency.setNotch(1)
  emergency.step(1)
  assert.equal(emergency.doors, 0)
  assert.equal(emergency.speed, 0)
})

test('overspeed warning precedes automatic brake intervention', () => {
  const s = rolling()
  s.setNotch(4)
  driveUntil(s, () => s.overspeed)
  assert.match(s.message, /limit/)
  assert.equal(s.atpBraking, false)
  driveUntil(s, () => s.notch === 0)
  assert.match(s.message, /Automatic braking/)
  assert.equal(s.atpBraking, true)
  s.setNotch(4)
  assert.equal(s.notch, 0)
  driveUntil(s, () => !s.overspeed)
  assert.equal(s.atpBraking, true)
  driveUntil(s, () => !s.atpBraking)
  assert.ok(s.speed < s.limit - 2)
  assert.ok(s.speed > 0)
})

test('braking guidance accounts for the transition from full power', () => {
  const s = rolling()
  s.setNotch(4)
  driveUntil(s, () => s.speed > 76)
  const prediction = s.position + s.brakingDistance
  s.setNotch(-5)
  driveUntil(s, () => s.speed === 0)
  assert.ok(Math.abs(prediction - s.position) < 1)
})

test('an overshot marker can be recovered by reversing at low speed', () => {
  const s = rolling()
  driveUntil(s, () => s.distance < -7)
  s.setNotch(-8)
  driveUntil(s, () => s.speed === 0)
  assert.equal(s.berthed, false)
  s.setReverser(-1)
  s.setNotch(2)
  driveUntil(s, () => s.speed > 10)
  s.setNotch(0)
  driveUntil(s, () => -s.distance <= s.brakingDistance)
  s.setNotch(-5)
  driveUntil(s, () => s.speed === 0)
  assert.ok(s.berthed)
  assert.equal(s.next, 1)
})

test('both passenger stops, door interlocks, dwell, completion and restart', () => {
  const s = new Sim(0, 2)
  assert.equal(s.speed, 0)
  assert.equal(s.position, stations[0].at)
  for (let i = 1; i <= 2; i++) {
    const drive = referenceDriver(s)
    driveUntil(s, () => {
      drive()
      return s.berthed
    })
    assert.ok(Math.abs(s.distance) < 1)
    const stoppedAt = s.position
    s.toggleDoors()
    s.setNotch(4)
    s.step(1.3)
    assert.equal(s.doors, 0)
    s.step(3.7)
    assert.equal(s.doors, 1)
    assert.equal(s.dwell, 9)
    s.toggleDoors()
    s.step(9)
    assert.equal(s.dwell, 0)
    assert.equal(s.doors, 1)
    s.toggleDoors()
    s.step(1)
    s.setNotch(4)
    assert.equal(s.next, i)
    assert.equal(s.complete, false)
    s.step(1.5)
    assert.equal(s.position, stoppedAt)
    assert.equal(s.doors, 0)
  }
  assert.ok(s.complete)
  s.reset()
  assert.deepEqual(s, new Sim(0, 2))
})

test('a run can start and end part way down the line', () => {
  const s = new Sim(3, 8)
  assert.equal(s.position, stations[3].at)
  assert.equal(s.next, 4)
  s.setNotch(4)
  s.position = stations[8].at + 249
  s.speed = 30
  s.step(1)
  assert.equal(s.position, stations[8].at + 250)
  assert.match(s.message, /End of track/)
})

test('a curve limit applies until the tail has cleared it', () => {
  // The curve south of Farmgate.
  const s = new Sim()
  s.position = 12960
  assert.equal(s.limit, 80)
  assert.equal(s.upcoming!.limit, 45)
  s.position = 13200
  assert.equal(s.limit, 45)
  s.position = 13400
  assert.equal(s.limit, 45)
  assert.equal(s.upcoming!.limit, 80)
  s.position = 13460
  assert.equal(s.limit, 80)
})

test('B5 trims early and late braking for platform alignment', () => {
  for (const offset of [-4.8, 4.8]) {
    const s = rolling()
    driveUntil(s, () => s.distance <= s.brakingDistance + offset)
    s.setNotch(-5)
    driveUntil(s, () => s.speed === 0)
    assert.ok(Math.abs(s.distance) < 0.1)
  }
})

test('Timetable targets can be met with manual braking on every leg of the line', () => {
  const to = stations.length - 1
  const targets = legTargets(0, to)
  const s = new Sim()
  const run = new Service(targets)
  s.assisted = false
  const dt = 1 / 30
  const step = () => {
    s.step(dt)
    run.step(s, dt)
  }
  for (let leg = 1; leg <= to; leg++) {
    // Wait out the margin at the platform, then drive the reference run.
    const wait = targets[leg] - (targets[leg] - 2) / 1.1
    for (let i = 0; i < wait / dt; i++) step()
    const drive = referenceDriver(s)
    for (let i = 0; !s.berthed; i++) {
      assert.ok(i < 900 / dt, 'leg ' + leg)
      drive()
      step()
    }
    s.toggleDoors()
    for (let i = 0; i < 15 / dt; i++) step()
    s.toggleDoors()
    for (let i = 0; i < 2.5 / dt; i++) step()
  }
  assert.equal(s.complete, true)
  assert.equal(run.results.length, to)
  assert.ok(run.results.every((r) => r.timing === 35 && r.comfort === 25 && r.accuracy >= 33))
})

test('Missed stops, emergencies, and speeding cost points. Dwell cannot earn a second score.', () => {
  const s = new Sim(0, 2)
  const run = new Service(legTargets(0, 2))
  s.position = stations[1].at + 10
  s.speed = 87
  s.notch = -8
  run.step(s, 1)
  s.speed = 0
  s.position = stations[1].at
  s.toggleDoors()
  // Long enough for the doors to beep and start to slide.
  for (let i = 0; i < 20; i++) {
    s.step(0.1)
    run.step(s, 0.1)
  }
  assert.equal(run.results.length, 1)
  assert.equal(run.results[0].accuracy, 25)
  assert.equal(run.results[0].comfort, 11)
  assert.equal(run.results[0].timing, 0)
})
